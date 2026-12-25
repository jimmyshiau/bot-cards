// Draws the panel in a headless Chrome with made-up data, checks clicks and keys, and saves PNGs.
//   node dev/shots.mjs [out-folder]      CHROME=<path to a Chrome or Chromium binary>
// Needs Node 22.13 or newer. Development only; Orca never loads this file.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { stripTypeScriptTypes } from 'node:module'
import { tmpdir } from 'node:os'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const out = process.argv[2] ?? join(root, 'docs')
const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

const THEMES = {
  dark: { background: '#0a0a0a', foreground: '#fafafa', card: '#171717', 'muted-foreground': '#a1a1a1', accent: '#262626', border: '#2a2a2a', ring: '#737373', destructive: '#ff6568' },
  light: { background: '#ffffff', foreground: '#0a0a0a', card: '#ffffff', 'muted-foreground': '#737373', accent: '#f5f5f5', border: '#e5e5e5', ring: '#a1a1a1', destructive: '#e40014' }
}
const stub = (theme) => `<style>:root{${Object.entries(THEMES[theme]).map(([k, v]) => `--orca-${k}:${v}`).join(';')}}</style>
<script>document.documentElement.className='${theme}';window.opened=[];
const board=import('/dev/fixtures.ts').then((m)=>m.sampleBoard(Date.now()));
window.orca={plugin:{on(){},async request(name,input){
  if(name==='board.get')return board;
  if(name==='open'){window.opened.push(input);return{ok:true}}
  const hue=[...input.name].reduce((n,c)=>n+c.codePointAt(0)*7,0)%360;
  return{src:null,color:'hsl('+hue+' 35% 32%)'}}}}</script>`

const TYPES = { '.html': 'text/html', '.css': 'text/css', '.ts': 'text/javascript' }
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x')
  let path = join(root, normalize(url.pathname))
  if (!extname(path)) path += '.ts'
  if (!path.startsWith(root) || !existsSync(path)) return void res.writeHead(404).end()
  let body = readFileSync(path, 'utf8')
  if (path.endsWith('.ts')) body = stripTypeScriptTypes(body)
  if (path.endsWith('.html')) body = body.replace('<head>', `<head>${stub(url.searchParams.get('theme') ?? 'dark')}`)
  res.writeHead(200, { 'content-type': `${TYPES[extname(path)]}; charset=utf-8` }).end(body)
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${server.address().port}/panel/index.html`

const profile = mkdtempSync(join(tmpdir(), 'bot-cards-shots-'))
const browser = spawn(chrome, ['--headless', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--hide-scrollbars', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
const endpoint = await new Promise((resolve, reject) => {
  let log = ''
  browser.on('error', reject)
  browser.on('exit', () => reject(new Error(`Chrome stopped: ${log}`)))
  browser.stderr.on('data', (d) => {
    log += d
    const m = /ws:\/\/\S+/.exec(log)
    if (m) resolve(m[0])
  })
})
const pages = await (await fetch(`http://${new URL(endpoint).host}/json`)).json()
const ws = new WebSocket(pages.find((p) => p.type === 'page').webSocketDebuggerUrl)
await new Promise((resolve) => (ws.onopen = resolve))
let seq = 0
const waiting = new Map()
const problems = []
ws.onmessage = ({ data }) => {
  const m = JSON.parse(data)
  if (m.id) waiting.get(m.id)?.(m)
  else if (m.method === 'Runtime.exceptionThrown') problems.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text)
}
const cdp = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = ++seq
    waiting.set(id, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)))
    ws.send(JSON.stringify({ id, method, params }))
  })
const js = async (expression) => {
  const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description)
  return r.result.value
}
const settle = () => js('new Promise(r=>setTimeout(r,300))')
const key = async (k, code) => {
  for (const type of ['keyDown', 'keyUp']) {
    await cdp('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: k === 'Enter' ? 13 : 32, ...(type === 'keyDown' ? { text: k === 'Enter' ? '\r' : ' ' } : {}) })
  }
}
const failures = []
const check = (name, ok, got) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` — got ${JSON.stringify(got)}`}`)
  if (!ok) failures.push(name)
}

async function show(width, theme, prefs) {
  await cdp('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 2, mobile: false })
  await cdp('Page.navigate', { url: `${base}?theme=${theme}` })
  await settle()
  await js(prefs ? `localStorage.setItem('bot-cards.prefs.v1', ${JSON.stringify(JSON.stringify(prefs))})` : 'localStorage.clear()')
  await cdp('Page.reload')
  await settle()
  const wide = await js(`[...document.querySelectorAll('*')].filter(e=>e.getBoundingClientRect().right>innerWidth+0.5).map(e=>e.className).slice(0,3)`)
  check(`${width}px ${theme}: nothing runs past the edge`, wide.length === 0, wide)
}

async function shoot(name) {
  // As tall as the whole list, so one picture shows everything.
  const height = await js(`document.querySelector('header').offsetHeight + document.getElementById('list').scrollHeight`)
  const width = await js('innerWidth')
  await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false })
  await settle()
  const { data } = await cdp('Page.captureScreenshot', { format: 'png' })
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, name), Buffer.from(data, 'base64'))
  console.log(`     ${join(out, name)} (${width}×${height})`)
}

try {
  await cdp('Page.enable')
  await cdp('Runtime.enable')
  await show(380, 'dark', null)
  check('first open: three filters on', (await js(`[...document.querySelectorAll('.chip.on')].map(e=>e.dataset.s).join()`)) === 'working,needs-you,done')
  await shoot('panel-380-dark.png')

  await js(`document.querySelector('.card-head').focus()`)
  const openRows = () => js(`document.querySelector('.card').querySelectorAll('.row').length`)
  const before = await openRows()
  await key('Enter', 'Enter')
  check('Enter folds a card and keeps the focus', (await openRows()) === 0 && (await js(`document.activeElement.className`)) === 'card-head', before)
  await cdp('Page.reload')
  await settle()
  check('the fold is remembered', (await openRows()) === 0)
  await js(`document.querySelector('.card-head').focus()`)
  await key(' ', 'Space')
  check('Space opens it again', (await openRows()) === before)
  for (const cls of ['.row', 'button.item-head', 'button.worker']) await js(`document.querySelector('${cls}').click()`)
  const opened = await js('window.opened.map(o=>o.kind)')
  check('a chat and an item open a chat, a worker its workspace', opened.join() === 'bot-chat,bot-chat,workspace', opened)
  check('no button sits inside another', (await js(`document.querySelectorAll('button button').length`)) === 0)

  await show(640, 'dark', { filters: [], folded: {} })
  await shoot('panel-640-dark.png')
  if (process.argv[2]) {
    await show(380, 'dark', { filters: [], folded: {} })
    await shoot('all-380-dark.png')
    await show(380, 'light', null)
    await shoot('panel-380-light.png')
  }
  check('no errors in the page', problems.length === 0, problems)
} finally {
  browser.removeAllListeners('exit')
  const gone = new Promise((resolve) => browser.once('exit', resolve))
  browser.kill()
  await gone
  server.close()
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
process.exit(failures.length ? 1 : 0)
