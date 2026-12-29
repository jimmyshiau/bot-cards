// Draws the panel in a headless Chrome with made-up data, checks clicks and keys, and saves PNGs.
//   Without a folder, the pictures of the README go to docs and those of the plugin directory to media.
//   node dev/shots.mjs [out-folder] [--only=panel|machine|gpus|usage|answer|answers|parts|since|messages|messages2|lost|failed|taken|plain|order|order2|wide|scrollbar|config|initials|listing]      CHROME=<path to a Chrome or Chromium binary>
// Needs Node 22.13 or newer. Development only; Orca never loads this file.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { stripTypeScriptTypes } from 'node:module'
import { tmpdir } from 'node:os'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7)
const part = (name) => !only || only === name
const folder = process.argv.slice(2).find((a) => !a.startsWith('--'))
const out = folder ?? join(root, 'docs')

// Without --only every part runs in a process of its own, four at a time: one after the other they take over 5 minutes.
if (!only) {
  const parts = ['since', 'order', 'machine', 'messages', 'failed', 'config', 'listing', 'initials', 'order2', 'plain', 'gpus', 'messages2', 'answers', 'answer', 'parts', 'taken', 'lost', 'panel', 'usage', 'scrollbar', 'wide']
  const running = new Set()
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => (parts.splice(0), running.forEach((child) => child.kill(signal))))
  let failed = 0
  const next = async () => {
    for (let name; (name = parts.shift()); ) {
      const child = spawn(process.execPath, ['--no-warnings', fileURLToPath(import.meta.url), ...process.argv.slice(2), `--only=${name}`], { stdio: ['ignore', 'pipe', 'inherit'] })
      running.add(child)
      let said = ''
      child.stdout.setEncoding('utf8').on('data', (text) => (said += text))
      const code = await new Promise((resolve) => child.on('close', resolve))
      running.delete(child)
      if (code !== 0) failed++
      console.log(`${code === 0 ? '' : 'FAIL '}${name}\n${said}`)
    }
  }
  await Promise.all([next(), next(), next(), next()])
  process.exit(failed ? 1 : 0)
}
const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

const THEMES = {
  dark: { background: '#0a0a0a', foreground: '#fafafa', card: '#171717', 'muted-foreground': '#a1a1a1', accent: '#262626', border: '#2a2a2a', ring: '#737373', destructive: '#ff6568' },
  light: { background: '#ffffff', foreground: '#0a0a0a', card: '#ffffff', 'muted-foreground': '#737373', accent: '#f5f5f5', border: '#e5e5e5', ring: '#a1a1a1', destructive: '#e40014' }
}
/** CPU Busy, memory Strained and GPU Critical, as `sampleMachine` takes them. */
const UNDER_LOAD = `[74,19.7,'warning',{percent:98,temp:101,used:${9.6 * 1024 ** 3}},82]`
const stub = (theme, set) => `<style>:root{${Object.entries(THEMES[theme]).map(([k, v]) => `--orca-${k}:${v}`).join(';')}}</style>
<script>document.documentElement.className='${theme}';window.opened=[];window.answered=[];window.reads=[];window.more=0;window.failRead=false;window.usageReads=0;window.failUsage=false;window.machineReads=0;window.busyNow=${set === 'listing-busy' ? UNDER_LOAD : '[12,14.4]'};window.beat=()=>{};window.messages={};window.given={};window.saved={backgroundMonitoring:true,statusBarItem:false};window.settingReads=0;window.failSettings=false;window.failSave=false;window.heard=[];
const data=import('/dev/fixtures.ts');const start=Date.now();window.shift=0;
window.orca={settings:{async get(){window.settingReads++;if(window.failSettings)throw new Error('down');return{...window.saved}},async set(k,v){if(window.failSave)throw new Error('refused');window.saved[k]=v;window.heard.forEach(f=>f({key:k}))},onDidChange(f){window.heard.push(f);return{dispose(){}}}},plugin:{on(_,f){window.push=f},async request(name,input){
  const m=await data;
  if('${set}'.startsWith('listing')){const a=m.listingAnswer(name,input,start,window.busyNow);if(a!==undefined)return a}
  if(name==='board.get'){if(window.lost)return m.lostBoard(start,window.lost==='known');const b=m.sampleBoard(start,window.messages,window.taken);if(window.shift){b.bots.unshift({...b.bots[3],id:'new',name:'New bot'})}window.alter?.(b);return b}
  if(name==='ask.get'){const a=structuredClone(window.asks?.[input.uid.slice(-2)]??m.sampleAsks[input.uid]);return{...a,given:window.given[input.uid]??a.ask.questions.map(()=>null)}}
  if(name==='ask.answer'){window.answered.push(input);const v=await import('/src/view.ts');const qs=m.sampleAsks[input.uid].ask.questions;const said=v.saidBy(qs,input.picks);const g=window.given[input.uid]??=qs.map(()=>null);said.forEach((s,q)=>{if(s)g[q]={state:'sent',said:s}});return{result:'sent',given:structuredClone(g),canRetry:false}}
  if(name==='talk.get'){window.reads.push(input.session);if(window.failRead)throw new Error('down');return (await import('/src/talk.ts')).pickTalk(m.sampleTalk(input.session,window.more),()=>'Support Desk')}
  if(name==='usage.get'){window.usageReads++;if(window.failUsage)throw new Error('down');return m.sampleUsage(start)}
  if(name==='machine.get'){window.machineReads++;if(window.failUsage)throw new Error('down');return m.sampleMachine(Date.now(),...window.busyNow)}
  if(name==='open'){window.opened.push(input);if(window.failOpen==='throw')throw new Error('timed out');return window.failOpen?{ok:false,error:window.failOpen}:{ok:true}}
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
  if (path.endsWith('.html')) body = body.replace('<head>', `<head>${stub(url.searchParams.get('theme') ?? 'dark', url.searchParams.get('set'))}`)
  res.writeHead(200, { 'content-type': `${TYPES[extname(path)]}; charset=utf-8` }).end(body)
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${server.address().port}/panel/index.html`

const profile = mkdtempSync(join(tmpdir(), 'bot-cards-shots-'))
// Chrome is driven through a pipe: when this script ends in whatever way, even killed, the pipe closes and Chrome quits.
const browser = spawn(chrome, ['--headless', '--remote-debugging-pipe', `--user-data-dir=${profile}`, '--no-first-run', ...(only === 'scrollbar' ? [] : ['--hide-scrollbars']), 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] })
const removeProfile = () => rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
const stopNow = (why) => {
  console.log(`FAIL ${why}`)
  browser.kill('SIGKILL')
  // Its helpers may still write for a moment.
  setTimeout(() => {
    try {
      removeProfile()
    } finally {
      process.exit(1)
    }
  }, 500)
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => stopNow(`stopped by ${signal}`))
browser.on('error', (error) => stopNow(`Chrome did not start: ${error.message}`))
const onExit = () => stopNow('Chrome stopped')
browser.on('exit', onExit)
setTimeout(() => stopNow('not done after 5 minutes'), 5 * 60_000).unref()
const [, , , toChrome, fromChrome] = browser.stdio
toChrome.on('error', () => {})
let seq = 0
const waiting = new Map()
const problems = []
/** What the page wrote to the console as an error. */
const complaints = []
const heard = (m) => {
  if (m.id) {
    waiting.get(m.id)?.(m)
    waiting.delete(m.id)
  } else if (m.method === 'Runtime.exceptionThrown') problems.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text)
  else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') complaints.push(m.params.args.map((a) => a.description ?? a.value).join(' '))
}
let partial = []
fromChrome.on('data', (chunk) => {
  for (let end; (end = chunk.indexOf(0)) >= 0; chunk = chunk.subarray(end + 1)) {
    heard(JSON.parse(Buffer.concat([...partial, chunk.subarray(0, end)]).toString()))
    partial = []
  }
  partial.push(chunk)
})
let sessionId
const cdp = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = ++seq
    waiting.set(id, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)))
    toChrome.write(`${JSON.stringify({ id, method, params, sessionId })}\0`)
  })
const js = async (expression) => {
  const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description)
  return r.result.value
}
const settle = () => js('new Promise(r=>setTimeout(r,300))')
const middle = (selector) =>
  js(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`)
const mouse = async (type, at) => cdp('Input.dispatchMouseEvent', { type, ...at, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 })
const point = async (selector) => {
  const at = await middle(selector)
  await mouse('mouseMoved', at)
  return at
}
const click = async (selector) => {
  await wait(450)
  const at = await point(selector)
  await mouse('mousePressed', at)
  await mouse('mouseReleased', at)
  await wait(100)
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const key = async (k, code) => {
  for (const type of ['keyDown', 'keyUp']) {
    await cdp('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: { Enter: 13, Escape: 27, Tab: 9 }[k] ?? 32, ...(type === 'keyDown' && k.length !== 3 && k !== 'Escape' ? { text: k === 'Enter' ? '\r' : ' ' } : {}) })
  }
}
/** Typed as an answer: Chinese for “let us talk tomorrow”, because words that are not ASCII must survive too. No picture shows it. */
const TYPED = '\u660e\u5929\u518d\u8aaa'
const failures = []
/** OK, Busy, Strained and Critical, as `sampleMachine` takes them. */
const LEVELS = `[[12,14.4],[74,22.1,'normal',{percent:76,temp:81},82],[88,19.7,'warning',{percent:89,temp:92},93],[97,23.2,'critical',{percent:98,temp:101},102]]`
const check = (name, ok, got) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` — got ${JSON.stringify(got)}`}`)
  if (!ok) failures.push(name)
}

/** Until the new page has its bots and, unless they are hidden, its computer cards; however busy the computer is. */
async function drawn() {
  for (let i = 0; i < 100; i++) {
    const ready = await js(`!window.leaving&&!!document.querySelector('.card')&&(document.getElementById('gauges').hidden||document.querySelectorAll('.gauge').length>2)`).catch(() => false)
    if (ready) break
    await wait(100)
  }
  await settle()
}

async function show(width, theme, prefs, set = '') {
  await cdp('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 2, mobile: false })
  await js('window.leaving=true')
  await cdp('Page.navigate', { url: `${base}?theme=${theme}&set=${set}` })
  await drawn()
  await js(prefs ? `localStorage.setItem('bot-cards.prefs.v1', ${JSON.stringify(JSON.stringify(prefs))})` : 'localStorage.clear()')
  await js('window.leaving=true')
  await cdp('Page.reload')
  await drawn()
  const wide = await js(`[...document.querySelectorAll('*')].filter(e=>e.getBoundingClientRect().right>innerWidth+0.5).map(e=>e.className).slice(0,3)`)
  check(`${width}px ${theme}: nothing runs past the edge`, wide.length === 0, wide)
}

async function shoot(name, selector) {
  // The scrollbar is hidden, so its place is not kept free in a picture; some versions of Chrome would leave it empty.
  await js(`(()=>{const s=document.createElement('style');s.id='no-gutter';s.textContent='main{scrollbar-gutter:auto!important}';document.head.append(s)})()`)
  // As tall as the whole list, so one picture shows everything; with a selector, only that part.
  const height = await js(`document.querySelector('header').offsetHeight + document.getElementById('list').scrollHeight`)
  const width = await js('innerWidth')
  await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false })
  await settle()
  const clip = selector
    ? { ...(await js(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).closest('.card, #levels, #gauges, #config').getBoundingClientRect();const h=document.querySelector(${JSON.stringify(selector)}).id==='config'?150:r.height+16;return{x:0,y:Math.max(0,r.y-8),width:innerWidth,height:h}})()`)), scale: 1 }
    : undefined
  const { data } = await cdp('Page.captureScreenshot', { format: 'png', ...(clip ? { clip } : {}) })
  await js(`document.getElementById('no-gutter').remove()`)
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, name), Buffer.from(data, 'base64'))
  console.log(`     ${join(out, name)} (${width}×${height})`)
}

try {
  const { targetInfos } = await cdp('Target.getTargets')
  sessionId = (await cdp('Target.attachToTarget', { targetId: targetInfos.find((t) => t.type === 'page').targetId, flatten: true })).sessionId
  await cdp('Page.enable')
  await cdp('Runtime.enable')
  if (part('panel')) {
    await show(380, 'dark', null)
    check('first open: four filters on', (await js(`[...document.querySelectorAll('.chip.on')].map(e=>e.dataset.s).join()`)) === 'working,needs-you,done,waiting')
    const chips = await js(`[...document.querySelectorAll('.chip')].map(e=>e.offsetTop)`)
    check('six filters in two rows', chips.length === 6 && new Set(chips).size === 2, chips)
    check('a chat shown only for its waiting items is quiet', await js(`(()=>{const c=[...document.querySelectorAll('.card')].find(e=>e.textContent.includes('Newsletter'));const n=c.querySelector('.note');return !!c.querySelector('.row.quiet')&&!c.querySelector('.preview')&&c.querySelectorAll('.item').length===2&&n.offsetHeight<=32&&n.title.endsWith('starts then.')})()`))
    const uses = () => js(`[...document.querySelectorAll('.usage')].map(e=>e.textContent)`)
    check('each bot shows what it uses, and one with nothing running shows nothing', (await uses()).join('|') === 'CPU 8% · 974 MB|CPU <1% · 158 MB|CPU 12% · 1.5 GB||', await uses())
    check('its tooltip lists the parts, most memory first', (await js(`document.querySelectorAll('.usage')[2].title`)).split('\n').map((l) => l.split(':')[0]).join('|') === 'Fix the rounding and add a test per currency|Home|Photo upload is slow on older phones|Terminal', await js(`document.querySelector('.usage').title`))
    check('a long summary is cut before the figures, the status and the arrow', await js(`(()=>{const c=document.querySelector('.card'),s=c.querySelector('.sum'),old=s.textContent;s.textContent='9 chats · 3 needs you · 2 working · 1 failed · 2 done';const r=e=>c.querySelector(e).getBoundingClientRect();const ok=s.scrollWidth>s.clientWidth&&r('.usage').right<=r('.chev').left&&r('.chev').right<=r('.card-head').right&&c.querySelector('.usage').scrollWidth<=c.querySelector('.usage').offsetWidth;s.textContent=old;return ok})()`))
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
    for (const cls of ['.row', 'button.item-title', '.item .chat-open', 'button.worker-main']) await js(`document.querySelector('${cls}').click()`)
    const opened = await js('window.opened.map(o=>o.kind)')
    check('a chat, an item title and its bubble open a chat, a worker its workspace', opened.join() === 'bot-chat,bot-chat,bot-chat,workspace', opened)
    const tips = await js(`[...document.querySelectorAll('button.worker-main')].map(e=>e.title.split('\\n').at(-1)===\`Opens the workspace “\${e.querySelector('.ws').textContent}”\`)`)
    check('a worker’s tooltip names the workspace it opens', tips.length > 0 && tips.every(Boolean), tips)
    check('a question keeps its old worker', (await js(`document.querySelector('.item:has([data-ask$="e12"]) .worker .ws')?.textContent`)) === 'release-notes')
    check('no button sits inside another', (await js(`document.querySelectorAll('button button').length`)) === 0)
    // Chinese bot names and long text without spaces, which breaks between any two characters. Never in a picture.
    const [NAME, LONG] = ['\u5ba2\u670d\u5c0f\u5e6b\u624b', '\u4fee\u6b63\u624b\u6a5f\u7d50\u5e33\u9801\u9762\u7684\u91d1\u984d\u986f\u793a'.repeat(4)]
    for (const width of [320, 400]) {
      await show(width, 'dark', null)
      await js(`window.alter=b=>{const x=b.bots.find(e=>e.name==='Support Desk');x.name=${JSON.stringify(NAME)};for(const c of x.chats){if(c.title!=='Home')c.title=${JSON.stringify(LONG)};for(const i of c.items){i.title=${JSON.stringify(LONG)};for(const w of i.workers)w.title=${JSON.stringify(LONG)}}}};push()`)
      await wait(500)
      const got = await js(`(()=>{const c=[...document.querySelectorAll('.card')].find(e=>e.querySelector('.name').textContent===${JSON.stringify(NAME)});if(!c)return null;const t=c.querySelector('.item-title>span')??c.querySelector('.item-title');return{initials:c.querySelector('.avatar').textContent,titles:c.textContent.split(${JSON.stringify(LONG)}).length-1,lines:Math.round(t.getBoundingClientRect().height/parseFloat(getComputedStyle(t).lineHeight)),past:[...c.querySelectorAll('*')].filter(e=>e.getBoundingClientRect().right>innerWidth+0.5).map(e=>e.className)}})()`)
      check(`${width}px: a Chinese name gives its first two characters, and long Chinese text wraps inside the card`, got?.initials === NAME.slice(0, 2) && got.titles >= 5 && got.lines > 1 && got.past.length === 0, got)
    }
  }

  // Answering. The second question card has one single-choice question; `.ask` alone is the first on screen.
  const ONE = '.item:has([data-ask$="e7"])'
  const MANY = '.item:has([data-ask$="e12"])'
  const sent = () => js('window.answered.length')
  const phase = (card) => js(`document.querySelector('${card} .ask').dataset.phase`)
  if (part('machine')) {
    const boxes = () => js(`[...document.querySelectorAll('.gauge')].map(e=>{const r=e.getBoundingClientRect();return{top:r.top,left:r.left,width:r.width,cut:[...e.querySelectorAll('span')].some(c=>{const q=c.getBoundingClientRect();return q.width&&(q.right>r.right-5||q.bottom>e.querySelector('svg').getBoundingClientRect().top+4)})}})`)
    const LEVEL_COLORS = { dark: ['#4ade80', '#facc15', '#fb923c', '#f87171'], light: ['#15803d', '#a16207', '#c2410c', '#b91c1c'] }
    const rgb = (hex) => `rgb(${[1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)).join(', ')})`
    for (const theme of ['light', 'dark']) {
      for (const width of [320, 380, 400, 640, 700]) {
        await show(width, theme, null)
        const [a, b, c] = await boxes()
        const row = width >= 700 ? c.top === a.top && c.left > b.left && Math.abs(c.width - a.width) < 1 : c.top > a.top && c.left === a.left && Math.abs(c.width - (b.left + b.width - a.left)) < 1
        check(`${width}px ${theme}: CPU and Memory side by side, GPU ${width >= 700 ? 'beside' : 'below'} them, nothing cut`, a.top === b.top && a.left < b.left && Math.abs(a.width - b.width) < 1 && row && ![a, b, c].some((e) => e.cut), [a, b, c])
        if (folder) await shoot(`gauges-${width}-${theme}.png`, '#gauges')
      }
      // The four levels under each other, drawn by the panel's own code.
      await show(380, theme, null)
      const seen = await js(`(async()=>{const{createGauges}=await import('/panel/machine.ts');const{sampleMachine}=await import('/dev/fixtures.ts');
        const g=document.getElementById('gauges');g.id='gauges-old';const box=document.createElement('div');box.id='levels';g.after(box);g.remove();
        for(const v of ${LEVELS}){const s=document.createElement('section');s.className='gauges';box.append(s);createGauges(s)(sampleMachine(Date.now(),...v))}
        return [...box.querySelectorAll('.gauge')].map(e=>({name:e.getAttribute('aria-label'),now:getComputedStyle(e.querySelector('.gauge-now')).color,temp:e.querySelector('.gauge-temp').textContent&&getComputedStyle(e.querySelector('.gauge-temp')).color,quiet:getComputedStyle(e.querySelector('.gauge-size')).color,dot:getComputedStyle(e.querySelector('.gauge-dot')).stroke,chart:e.querySelector('svg').clientHeight,wide:e.clientWidth-e.querySelector('svg').clientWidth,lines:[...e.querySelectorAll('.gauge-line')].filter(p=>p.getAttribute('d')).map(p=>getComputedStyle(p).stroke)}))})()`)
      const text = await js(`getComputedStyle(document.body).color`)
      const colors = LEVEL_COLORS[theme].map(rgb)
      const of = (i) => Math.floor(i / 3)
      check(`${theme}: each level has its color, and the number only above OK`, seen.every((e, i) => e.dot === colors[of(i)] && e.now === (i < 3 ? text : colors[of(i)]) && (i % 3 === 1 ? e.temp === '' : e.temp === (i < 3 ? e.quiet : colors[of(i)]))), seen)
      check(`${theme}: the name says the level`, seen.every((e, i) => e.name.includes(`, ${['OK', 'Busy', 'Strained', 'Critical'][of(i)]}, `)), seen.map((e) => e.name))
      check(`${theme}: on a Mac the name says swap and pressure`, seen[7].name.endsWith('Swap used: 2.1 GB. Memory pressure: warning'), seen[7].name)
      check(`${theme}: a critical line keeps the colors it went through`, seen[9].lines.join() === colors.join(), seen[9].lines)
      check(`${theme}: the chart is 28 px high and as wide as its card`, seen.every((e) => e.chart === 31 && e.wide <= 16), seen)
      await shoot(`levels-380-${theme}.png`, '#levels')
    }
    await show(380, 'dark', null)
    const words = () => js(`document.getElementById('gauges').innerText.split(/\\s*\\n\\s*/).join('|')`)
    check('CPU, memory and GPU of the computer', (await words()) === 'CPU|12%|10 cores · 51 °C|Memory|60%|14.4 / 24 GB|GPU|M4 Pro|8%|0.7 GB · 45 °C', await words())
    check('the GPU card says that its memory is the computer’s', (await js(`document.querySelector('.gauge:last-child').title`)).includes("part of this computer's memory"))
    check('the line has a gap', await js(`document.querySelector('.gauge:last-child .gauge-line').getAttribute('d').split('M').length===3`))
    check('its tooltip has the full name', (await js(`document.querySelector('.gauge:last-child').title`)).startsWith('GPU of this computer (Apple M4 Pro): 8%, OK'), await js(`document.querySelector('.gauge:last-child').title`))
    const button = () => js(`(()=>{const b=document.getElementById('gauges-toggle');return[b.title,b.getAttribute('aria-label'),b.getAttribute('aria-pressed'),document.getElementById('gauges').offsetHeight>0].join('|')})()`)
    const top = () => js(`document.getElementById('list').getBoundingClientRect().top`)
    check('the button says what it does', (await button()) === 'Hide computer usage|Hide computer usage|true|true', await button())
    const was = await top()
    await js(`document.getElementById('gauges-toggle').focus()`)
    await key('Enter', 'Enter')
    check('it hides the cards, and they take no space', (await button()) === 'Show computer usage|Show computer usage|false|false' && (await top()) < was - 40, [await button(), was, await top()])
    check('the bot cards keep their figures', (await js(`document.querySelector('.usage').textContent`)) !== '')
    await cdp('Page.reload')
    await settle()
    check('the choice is remembered', (await button()).endsWith('false|false'), await button())
    check('hidden cards ask for nothing', (await js('window.machineReads')) === 0)
    check('and the hide button leaves the settings alone', (await js('JSON.stringify(window.saved)')) === '{"backgroundMonitoring":true,"statusBarItem":false}')
    await js(`window.busyNow=[91,22.1];document.getElementById('gauges-toggle').click()`)
    check('showing them asks at once', (await js('window.machineReads')) === 1)
    await wait(10_500)
    check('a new reading changes the level', await js(`[...document.querySelectorAll('.gauge')].map(e=>e.querySelector('.gauge-now').textContent+e.dataset.level).join()`) === '91%strained,92%busy,8%ok', await words())
    // Computers that give less: only what is there, no dash and no empty place.
    const drawSparse = (...args) =>
      js(`(async()=>{const{createGauges}=await import('/panel/machine.ts');const{sampleMachine}=await import('/dev/fixtures.ts');
        document.getElementById('sparse')?.remove();const s=document.createElement('section');s.className='gauges';s.id='sparse';document.querySelector('.top').append(s);
        createGauges(s)(sampleMachine(Date.now(),12,14.4,'normal',...${JSON.stringify(args)}));
        return s.innerText.split(/\\s*\\n\\s*/).join('|')+'|svg '+[...s.querySelectorAll('svg')].filter(e=>e.getBoundingClientRect().height).length})()`)
    const rest = 'CPU|12%|10 cores|Memory|60%|14.4 / 24 GB'
    const nvidia = { used: 6.2 * 1024 ** 3, total: 24 * 1024 ** 3, shared: false }
    const sparse = [
      [[null, null], `${rest}|svg 2`],
      [[{ name: null }, null], `${rest}|GPU|8%|0.7 GB · 45 °C|svg 3`],
      [[{ temp: null }, null], `${rest}|GPU|M4 Pro|8%|0.7 GB|svg 3`],
      [[{ used: null }, null], `${rest}|GPU|M4 Pro|8%|45 °C|svg 3`],
      [[{ percent: null }, null], `${rest}|GPU|M4 Pro|0.7 GB · 45 °C|svg 2`],
      [[{ percent: null, used: null }, null], `${rest}|GPU|M4 Pro|45 °C|svg 2`],
      [[nvidia, null], `${rest}|GPU|M4 Pro|8%|6.2 / 24 GB · 45 °C|svg 3`]
    ]
    for (const [args, want] of sparse) {
      const got = await drawSparse(...args)
      check(`only what is read: ${want.slice(rest.length + 1)}`, got === want, got)
    }
    check('an NVIDIA card has memory of its own', !(await js(`document.querySelector('#sparse .gauge:last-child').title`)).includes('part of'))
    for (const width of [320, 700]) {
      await cdp('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 2, mobile: false })
      await drawSparse({ ...nvidia, percent: 100, temp: 100, used: 23.9 * 1024 ** 3 }, 100)
      const fits = await js(`[...document.querySelectorAll('#sparse .gauge')].every(e=>{const r=e.getBoundingClientRect();return[...e.querySelectorAll('span')].every(c=>c.getBoundingClientRect().right<=r.right-5)&&e.querySelector('.gauge-value').getBoundingClientRect().bottom<=e.querySelector('svg').getBoundingClientRect().top+1})`)
      check(`${width}px: the longest figures are not cut`, fits)
    }

  }
  if (part('gpus')) {
    // Several GPUs, in the panel's own place. Cards per row, the first row with CPU and Memory.
    const several = (gpus) =>
      js(`(async()=>{const{createGauges}=await import('/panel/machine.ts');const{sampleMachine,sampleGpus}=await import('/dev/fixtures.ts');
        document.getElementById('sparse')?.remove();let s=document.getElementById('gauges');if(!window.drawSeveral){const n=s.cloneNode(false);s.replaceWith(n);s=n;window.drawSeveral=createGauges(s)}
        const wanted=${JSON.stringify(gpus)};const list=typeof wanted==='number'?sampleGpus(wanted):sampleGpus(8).map((g,index)=>({...g,index,...wanted[index]})).filter(g=>wanted[g.index]);
        const m=sampleMachine(Date.now(),12,14.4,'normal',list);m.graphics.several=typeof wanted!=='number'||wanted>1;window.drawSeveral(m);
        const cards=[...s.children].map(e=>{const r=e.getBoundingClientRect();return{top:Math.round(r.top),width:r.width,right:r.right,title:e.querySelector('.gauge-title').textContent,name:e.querySelector('.gauge-name').textContent,now:e.querySelector('.gauge-now').textContent,line:e.querySelector('.gauge-line').getAttribute('d'),
          cut:[...e.querySelectorAll('.gauge-value,.gauge-value span,.gauge-label,.gauge-name')].some(c=>c.getBoundingClientRect().right>r.right-5)||e.querySelector('.gauge-value').getBoundingClientRect().bottom>e.querySelector('svg').getBoundingClientRect().top+1}});
        const rows=[...new Set(cards.map(c=>c.top))].map(t=>cards.filter(c=>c.top===t));
        return{rows:rows.map(r=>r.length).join('+'),even:rows.every(r=>r.every(c=>Math.abs(c.width-r[0].width)<1)&&Math.abs(r.at(-1).right-rows[0].at(-1).right)<1),cut:cards.some(c=>c.cut),cards:cards.slice(2),past:document.documentElement.scrollWidth>innerWidth}})()`)
    const ROWS = {
      320: { 1: '2+1', 2: '2+2', 3: '2+2+1', 4: '2+2+2', 8: '2+2+2+2+2' },
      400: { 1: '2+1', 2: '2+2', 3: '2+2+1', 4: '2+2+2', 8: '2+2+2+2+2' },
      700: { 1: '3', 2: '4', 3: '2+3', 4: '2+4', 5: '2+3+2', 6: '2+3+3', 7: '2+4+3', 8: '2+4+4' }
    }
    for (const theme of folder ? ['light', 'dark'] : ['dark']) {
      for (const width of [320, 400, 700]) {
        await show(width, theme, null)
        for (const [count, rows] of Object.entries(ROWS[width])) {
          const got = await several(Number(count))
          const titles = got.cards.map((c) => c.title).join()
          check(`${width}px ${theme}: ${count} GPU${count > 1 ? 's' : ''} in rows of ${rows}, even, nothing cut`, got.rows === rows && got.even && !got.cut && !got.past && titles === (count === '1' ? 'GPU' : Array.from({ length: count }, (_, i) => `GPU ${i + 1}`).join()), got)
          if (folder) await shoot(`gpus-${count}-${width}-${theme}.png`, '#gauges')
        }
      }
    }
    await show(380, 'dark', null)
    const calm = await several([{ percent: 5 }, { percent: 90 }, { percent: 20 }])
    await js(`window.kept=[...document.querySelectorAll('.gauge')]`)
    const moved = await several([{ percent: 95 }, { percent: 3 }, { percent: 20 }])
    const names = (got) => got.cards.map((c) => `${c.title} ${c.name}`).join('|')
    check('cards stay in place when the load moves', names(calm) === names(moved) && names(calm) === 'GPU 1 RTX 4090|GPU 2 RTX 6000 Ada Generation|GPU 3 Quadro RTX 8000' && moved.cards.map((c) => c.now).join() === '95%,3%,20%', [names(calm), names(moved)])
    check('each has a chart of its own', new Set(moved.cards.map((c) => c.line)).size === 3)
    const less = await several([{ percent: 95 }, null, { percent: 20 }])
    check('one that stops answering takes only its own card', less.cards.map((c) => `${c.title} ${c.now}`).join('|') === 'GPU 1 95%|GPU 3 20%' && less.cards[1].line === moved.cards[2].line && (await js(`[...document.querySelectorAll('.gauge')].map(e=>window.kept.indexOf(e)).join()`)) === '0,1,2,4', less.cards)
    const back = await several([{ percent: 95 }, { percent: 3 }, { percent: 20 }])
    check('and comes back to its place', names(back) === names(moved), names(back))
    const nasty = '<img src=x onerror="window.hacked=1"> NVIDIA ' + 'Very Long Name '.repeat(5)
    for (const width of [320, 700]) {
      await cdp('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 2, mobile: false })
      const long = await several([{ name: nasty, percent: 100, temp: 100, used: 23.9 * 1024 ** 3, total: 24 * 1024 ** 3 }, { name: null }])
      check(`${width}px: a long name is cut and moves nothing, and is only text`, !long.cut && !long.past && long.even && long.cards[0].name.startsWith('<img') && (await js(`(()=>{const n=document.querySelectorAll('.gauge-name')[2];return n.scrollWidth>n.clientWidth&&!document.querySelector('.gauge img')&&!window.hacked&&n.closest('.gauge').title.includes('Very Long Name')&&n.closest('.gauge').querySelector('.gauge-label').offsetHeight<20})()`)), long)
    }
    await cdp('Emulation.setDeviceMetricsOverride', { width: 380, height: 900, deviceScaleFactor: 2, mobile: false })
    await several(2)
    await shoot('gpus-380-dark.png', '#gauges')
  }

  if (part('config')) {
    const rows = () => js(`[...document.querySelectorAll('.switch-row')].map(e=>[e.getAttribute('aria-checked'),e.getAttribute('aria-disabled'),document.getElementById(e.getAttribute('aria-labelledby')).textContent,document.getElementById(e.getAttribute('aria-describedby')).textContent].join('|')).join('\\n')`)
    const ON = 'Background monitoring|Records the charts while the panel is closed'
    const BAR = 'Status bar item|Shows CPU and RAM in the status bar'
    const BLOCKED = 'Status bar item|Needs background monitoring'
    const isOpen = () => js(`!document.getElementById('config').hidden`)
    const saved = () => js(`[window.saved.backgroundMonitoring,window.saved.statusBarItem].join()`)
    const focused = () => js(`document.activeElement.id||document.activeElement.dataset.switch||Object.keys(document.activeElement.dataset).join()`)
    for (const theme of ['light', 'dark']) {
      for (const width of [320, 400, 700]) {
        await show(width, theme, null)
        const gear = await js(`(()=>{const[a,b]=['gauges-toggle','config-open'].map(i=>document.getElementById(i).getBoundingClientRect());return b.left>=a.right&&b.top===a.top&&b.right<=innerWidth-9})()`)
        check(`${width}px ${theme}: the gear is next to the button that hides the cards`, gear)
        await js(`document.getElementById('config-open').click()`)
        const fits = await js(`(()=>{const c=document.getElementById('config');const r=c.getBoundingClientRect();return r.width===innerWidth&&r.height===innerHeight&&c.scrollWidth<=c.clientWidth&&[...c.querySelectorAll('.switch-words span')].every(e=>e.scrollWidth<=e.clientWidth+1&&e.getBoundingClientRect().height<20)&&document.elementFromPoint(innerWidth/2,innerHeight-20).closest('#config')===c})()`)
        check(`${width}px ${theme}: the view covers the board, each line fits on one line`, fits)
        if (folder) await shoot(`settings-${width}-${theme}.png`, '#config')
      }
    }
    await show(380, 'dark', null)
    await js(`document.querySelector('.chip[data-s="idle"]').click();document.getElementById('list').scrollTop=300`)
    const before = await js(`[document.getElementById('list').scrollTop,[...document.querySelectorAll('.chip.on')].map(e=>e.dataset.s)].join()`)
    const asked = await js('window.machineReads')
    await js(`document.getElementById('config-open').focus()`)
    await key('Enter', 'Enter')
    check('the gear opens it by keyboard, on the way back', (await isOpen()) && (await focused()) === 'back', await focused())
    check('the defaults: monitoring on, status bar off', (await rows()) === `true|false|${ON}\nfalse|false|${BAR}`, await rows())
    check('the board under it cannot be reached', await js(`document.querySelector('.top').inert&&document.getElementById('list').inert`))
    await shoot('settings-380-dark.png', '#config')
    await cdp('Emulation.setDeviceMetricsOverride', { width: 380, height: 900, deviceScaleFactor: 2, mobile: false })
    await key('Tab', 'Tab')
    await key('Tab', 'Tab')
    check('Tab reaches the switches', (await focused()) === 'statusBar', await focused())
    await key(' ', 'Space')
    check('Space turns one on, at once', (await saved()) === 'true,true' && (await rows()) === `true|false|${ON}\ntrue|false|${BAR}`, await rows())
    await js(`document.querySelector('[data-switch="background"]').focus()`)
    await key('Enter', 'Enter')
    check('monitoring off disables the other, says why, and keeps its value', (await saved()) === 'false,true' && (await rows()) === `false|false|${ON}\ntrue|true|${BLOCKED}`, await rows())
    await js(`document.querySelector('[data-switch="statusBar"]').click()`)
    check('a disabled switch does nothing', (await saved()) === 'false,true')
    if (folder) await shoot('settings-off-380-dark.png', '#config')
    await js(`window.saved.backgroundMonitoring=true;window.heard.forEach(f=>f({key:'backgroundMonitoring'}))`)
    check('a change in Orca’s Settings shows here', (await rows()) === `true|false|${ON}\ntrue|false|${BAR}`, await rows())
    await js(`window.failSave=true;document.querySelector('[data-switch="statusBar"]').click()`)
    check('a value that cannot be saved goes back, and says so', (await saved()) === 'true,true' && (await rows()).endsWith(`true|false|${BAR}`) && (await js(`document.querySelector('.config-error').textContent`)) !== '', await rows())
    await wait(10_500)
    check('no figures are asked for while it covers the cards', (await js('window.machineReads')) === asked)
    await cdp('Emulation.setDeviceMetricsOverride', { width: 380, height: 900, deviceScaleFactor: 2, mobile: false })
    await js(`document.getElementById('list').scrollTop=300`)
    await key('Escape', 'Escape')
    const after = await js(`[document.getElementById('list').scrollTop,[...document.querySelectorAll('.chip.on')].map(e=>e.dataset.s)].join()`)
    check('Escape goes back to the gear, with filters and scrolling as before', !(await isOpen()) && (await focused()) === 'config-open' && after === before && !(await js(`document.getElementById('list').inert`)), [before, after])
    check('and the cards ask again', (await js('window.machineReads')) === asked + 1)
    // Scrolling stays even without being set again.
    await js(`document.getElementById('config-open').click()`)
    await wait(3500)
    await js(`document.querySelector('[data-back]').click()`)
    check('the back button does the same', !(await isOpen()) && (await js(`document.getElementById('list').scrollTop`)) === 300, await js(`document.getElementById('list').scrollTop`))
    await click(`${ONE} [data-option="0.1"]`)
    await js(`document.getElementById('config-open').click()`)
    await wait(3500)
    check('an answer in its countdown is not sent from under the view', (await sent()) === 0 && (await phase(ONE)) === 'open', await phase(ONE))
    await key('Escape', 'Escape')
    await js(`window.saved.backgroundMonitoring=false;window.heard.forEach(f=>f({key:'backgroundMonitoring'}))`)
    const reads = await js('window.machineReads')
    await wait(20_500)
    check('without monitoring the open panel still draws its cards', (await js('window.machineReads')) > reads && (await js(`document.querySelector('.gauge-now').textContent`)) === '12%')
    await js(`window.failSettings=true;window.saved.backgroundMonitoring=true;window.heard.forEach(f=>f({key:'x'}))`)
    check('a failed read keeps the last values', (await rows()).startsWith('false|'), await rows())
  }

  if (part('usage')) {
    await show(380, 'dark', null)
    const shown = () => js(`document.querySelector('.usage').textContent`)
    const hide = (on) => js(`Object.defineProperty(document,'hidden',{value:${on},configurable:true});document.dispatchEvent(new Event('visibilitychange'))`)
    const first = await js('window.usageReads')
    await hide(true)
    await wait(11_000)
    check('a hidden panel reads no figures', first === 1 && (await js('window.usageReads')) === 1 && (await js('window.machineReads')) === 1, await js('[window.usageReads,window.machineReads]'))
    await js('window.failUsage=true')
    await hide(false)
    await wait(12_000)
    check('it reads again every 10 seconds once visible', (await js('window.usageReads')) >= 2 && (await js('window.usageReads')) <= 3, await js('window.usageReads'))
    check('a failed read keeps the last figures', (await shown()) !== '')
    await wait(12_000)
    check('and hides them after 30 seconds, with the cards still there', (await shown()) === '' && (await js(`document.querySelectorAll('.card').length`)) === 5 && (await js(`document.querySelector('.gauge-now').textContent`)) === '–', await shown())
  }

  if (part('answer')) {
    await show(380, 'dark', null)
    await click(`${ONE} .ask-q`)
    await click(`${ONE} .item-head .line1`)
    check('a press beside the buttons opens nothing', (await js('window.opened.length')) === 0)
    const before2 = await js(`document.querySelector('${ONE} .ask').getBoundingClientRect().top`)
    const cards = () => js(`document.querySelectorAll('.card').length`)
    const cardsBefore = await cards()
    await js('window.shift=1')
    await wait(3500)
    check('a refresh leaves a card you point at where it is', (await js(`document.querySelector('${ONE} .ask').getBoundingClientRect().top`)) === before2)
    await mouse('mouseMoved', { x: 60, y: 20 })
    await wait(3500)
    check('and catches up afterwards', (await cards()) === cardsBefore + 1, await cards())
    await click(`${ONE} [data-option="0.1"]`)
    check('a press counts down first', (await phase(ONE)) === 'pending' && (await sent()) === 0, await phase(ONE))
    await click(`${ONE} [data-f="undo"]`)
    await wait(3300)
    check('Undo sends nothing', (await sent()) === 0 && (await phase(ONE)) === 'open')
    await click(`${ONE} [data-f="other0"]`)
    const typed = (type, extra) => js(`document.activeElement.dispatchEvent(new KeyboardEvent('${type}',{key:'Enter',bubbles:true,cancelable:true,${extra}}))`)
    await cdp('Input.insertText', { text: TYPED })
    await typed('keydown', 'isComposing:true')
    check('Enter while composing does not answer', (await phase(ONE)) === 'open')
    await mouse('mouseMoved', { x: 60, y: 20 })
    await js('window.shift=0')
    await wait(3500)
    check('typed words and the focus survive refreshes', (await js('document.activeElement.value')) === TYPED)
    await key('Escape', 'Escape')
    check('Esc closes the box', (await js(`document.querySelector('${ONE} textarea')`)) === null)
  }

  if (part('answers')) {
    await show(380, 'dark', null)
    await click(`${MANY} [data-option="0.0"]`)
    await click(`${MANY} [data-option="0.1"]`)
    check('Send works with one of three answered', !(await js(`document.querySelector('${MANY} [data-f="send"]').disabled`)))
    await click(`${MANY} [data-option="1.1"]`)
    await click(`${MANY} [data-f="send"]`)
    check('several questions count down too', (await phase(MANY)) === 'pending')
    await js(`Object.defineProperty(document,'hidden',{value:true,configurable:true});document.dispatchEvent(new Event('visibilitychange'));delete document.hidden`)
    await wait(3300)
    check('hiding the panel stops the countdown', (await sent()) === 0 && (await phase(MANY)) === 'open')
    await click(`${ONE} [data-option="0.0"]`)
    await wait(500)
    await shoot('answer-380-dark.png', ONE)
    await wait(3000)
    check('the answer goes out once', (await sent()) === 1 && (await phase(ONE)) === 'sent', await sent())
    await cdp('Page.reload')
    await wait(800)
    check('and is still shown after the panel opens again', (await phase(ONE)) === 'sent')
    check('answering opened no chat', (await js('window.opened.length')) === 0)

  }

  const text = (selector) => js(`document.querySelector('${selector}')?.innerText.replace(/\\s+/g,' ').trim()??null`)
  /** Nothing beside the Send button is cut or runs out of the card. */
  const fits = (selector) => js(`(()=>{const i=document.querySelector('${selector}').closest('.item').getBoundingClientRect();return[...document.querySelectorAll('${selector}, ${selector} *')].every(e=>{const r=e.getBoundingClientRect();return!r.width||r.left>=i.left&&r.right<=i.right})})()`)
  if (part('parts')) {
    for (const width of [320, 400, 700]) {
      await show(width, 'dark', null)
      check(`${width}px: nothing is answered at first, whatever is recommended`, (await text(`${MANY} .ask-count`)) === '0 of 3 answered' && (await js(`document.querySelector('${MANY} [data-f="send"]').disabled`)), await text(`${MANY} .ask-count`))
      await click(`${MANY} [data-option="1.0"]`)
      check(`${width}px: 1 of 3, beside Send`, (await text(`${MANY} .ask-count`)) === '1 of 3 answered' && (await js(`(()=>{const[a,b]=['[data-f="send"]','.ask-count'].map(s=>document.querySelector('${MANY} '+s).getBoundingClientRect());return b.left>a.right&&b.top<a.bottom&&b.bottom>a.top})()`)) && (await fits(`${MANY} .ask`)))
      await click(`${MANY} [data-f="send"]`)
      check(`${width}px: it counts down`, (await phase(MANY)) === 'pending' && (await text(`${MANY} .ask-sending`)).includes('“Today”') && (await fits(`${MANY} .ask`)))
      await wait(3300)
      check(`${width}px: the answer sent is shown, the others stay open`, (await sent()) === 1 && (await phase(MANY)) === 'open' && (await text(`${MANY} .ask-group:nth-of-type(3)`)) === 'When do they go out? You answered: Today' && (await js(`document.querySelectorAll('${MANY} [data-option]').length`)) === 4 && (await text(`${MANY} .ask-count`)) === '1 of 3 answered' && (await fits(`${MANY} .ask`)), [await phase(MANY), await js(`[...document.querySelectorAll('${MANY} .ask-group')].map(e=>e.innerText)`)])
      if (width === 400) {
        await shoot('parts-400-dark.png', MANY)
        await cdp('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 2, mobile: false })
      } else if (folder) await shoot(`parts-${width}-dark.png`, MANY)
    }
    await cdp('Page.reload')
    await drawn()
    check('after the panel opens again, the sent one is still shown', (await text(`${MANY} .ask-count`)) === '1 of 3 answered' && (await js(`document.querySelectorAll('${MANY} [data-option]').length`)) === 4)
    await click(`${MANY} [data-option="0.1"]`)
    await click(`${MANY} [data-option="2.1"]`)
    await click(`${MANY} [data-f="send"]`)
    await wait(3300)
    check('the rest goes out without the first', (await phase(MANY)) === 'sent' && (await js('JSON.stringify(window.answered.map(a=>[a.picks.map(p=>p.options.length),a.before]))')) === '[[[1,0,1],[1]]]' && (await text(`${MANY} .ask-status`)) === 'All 3 answers were sent.', [await phase(MANY), await js('JSON.stringify(window.answered)'), await text(`${MANY} .ask-status`)])
    check('one question has no count', (await js(`document.querySelector('${ONE} .ask-count')`)) === null)
  }

  if (part('order') || part('order2')) {
    const names = () => js(`[...document.querySelectorAll('.card .name')].map(e=>e.textContent).join()`)
    const RANK = `['needs-you','working','failed','done','waiting','idle']`
    const sorted = (of) => js(`(${of}).every(l=>l.every((e,i)=>!i||${RANK}.indexOf(l[i-1])<=${RANK}.indexOf(e)))`)
    const change = async (code) => {
      await js(`window.alter=(b)=>{const bot=(n)=>b.bots.find(x=>x.name===n);const set=(n,s,at=Date.now())=>{const x=bot(n);x.at=at;x.chats.forEach(c=>{c.at=at;c.status=s})};${code}};push()`)
      await wait(400)
    }
    const away = () => mouse('mouseMoved', { x: 60, y: 20 })
    const key$ = () => js(`document.activeElement.dataset.key??''`)
    for (const [width, theme] of part('order') ? [[320, 'light'], [400, 'dark'], [700, 'light']] : []) {
      await show(width, theme, { version: 2, filters: [], folded: {} })
      await js(`document.getElementById('list').scrollTop=0`)
      const all = `[[...document.querySelectorAll('.card')].map(e=>e.dataset.s),...[...document.querySelectorAll('.card-body')].map(e=>[...e.querySelectorAll('.row .dot')].map(d=>d.dataset.s)),...[...document.querySelectorAll('.nest')].map(e=>[...e.children].filter(c=>!c.matches('.finished')).map(c=>c.querySelector('.dot').dataset.s))]`
      check(`${width}px ${theme}: bots, chats, items and workers go by status`, await sorted(all), await js(all))
      check(`${width}px ${theme}: and bots of one status by time`, (await names()).startsWith('Support Desk,Release,Harbor,Tidy'), await names())
      if (folder) await shoot(`order-${width}-${theme}.png`)
    }
    const start = async () => {
      await js(`localStorage.removeItem('bot-cards.answers.v1')`)
      await show(400, 'dark', { version: 2, filters: [], folded: {} })
      await away()
      return names()
    }
    if (part('order')) {
      // A move keeps focus, messages, folded cards, picks and what is in sight.
      await start()
      await js(`(()=>{const c=[...document.querySelectorAll('.card')].find(e=>e.querySelector('.name').textContent==='Tidy');c.querySelector('.talk-arrow').click()})()`)
      await js(`(()=>{const c=[...document.querySelectorAll('.card')].find(e=>e.querySelector('.name').textContent==='Newsletter');c.querySelector('.card-head').click()})()`)
      await js(`document.querySelector('${MANY} [data-option="1.0"]').click()`)
      await wait(500)
      await js(`(()=>{const c=[...document.querySelectorAll('.card')].find(e=>e.querySelector('.name').textContent==='Tidy');window.talkBox=c.querySelector('.talk');c.querySelector('.talk-arrow').focus({preventScroll:true});const l=document.getElementById('list');l.scrollTop=700;window.seen=[...l.querySelectorAll('.card .row[data-key]')].filter(e=>{const r=e.getBoundingClientRect(),b=l.getBoundingClientRect();return r.top>b.top&&r.bottom<b.bottom&&!c.contains(e)}).map(e=>[e.dataset.key,e.getBoundingClientRect().top])})()`)
      const focused = await key$()
      await change(`set('Tidy','needs-you')`)
      check('a card that needs you moves to the top', (await names()).startsWith('Tidy,'), await names())
      check('the focus stays with it', focused.startsWith('talk:chat:') && (await key$()) === focused, [focused, await key$()])
      check('its messages stay open, in the same box', await js(`talkBox.isConnected&&talkBox===document.querySelector('.card .talk')`))
      check('a folded card stays folded', await js(`(()=>{const c=[...document.querySelectorAll('.card')].find(e=>e.querySelector('.name').textContent==='Newsletter');return !c.querySelector('.card-body')})()`))
      check('picks stay', await js(`document.querySelector('${MANY} [data-option="1.0"]').classList.contains('on')`))
      const apart = () => js(`window.seen.map(([k,t])=>Math.round(Math.abs(document.querySelector('#list [data-key="'+k+'"]').getBoundingClientRect().top-t)))`)
      check('what was in sight has not moved', (await apart()).length > 0 && Math.min(...(await apart())) <= 1, await apart())
      await js(`document.getElementById('list').scrollTop=0;window.alter=null;push()`)
      await wait(400)
      await change(`set('Tidy','needs-you')`)
      check('at the very top the list stays at the top', (await js(`document.getElementById('list').scrollTop`)) === 0 && (await names()).startsWith('Tidy,'))
    }
    if (part('order2')) {
      await show(400, 'dark', null)
      // Typing.
      let before = await start()
      await click(`${ONE} [data-f="other0"]`)
      await cdp('Input.insertText', { text: TYPED })
      await away()
      await change(`set('Tidy','needs-you')`)
      await wait(3200)
      check('nothing moves while someone types', (await names()) === before && (await js(`document.activeElement.value`)) === TYPED, await names())
      await js(`document.querySelector('.chip[data-s="needs-you"]').click()`)
      check('nor when a filter has the cards drawn meanwhile', (await names()) === 'Support Desk,Release,Tidy', await names())
      await js('document.activeElement.blur()')
      await wait(300)
      check('and the new order comes as soon as that is over', (await names()).startsWith('Tidy,') && (await js(`document.querySelector('${ONE} .ask-input').value`)) === TYPED, await names())
      // The countdown.
      before = await start()
      await click(`${ONE} [data-option="0.1"]`)
      await away()
      await change(`set('Tidy','needs-you')`)
      check('nothing moves during the countdown', (await phase(ONE)) === 'pending' && (await names()) === before, [await phase(ONE), await names()])
      await js(`document.querySelector('.chip[data-s="needs-you"]').click()`)
      check('and with only Needs you on the countdown goes on in sight', (await phase(ONE)) === 'pending' && (await names()) === 'Support Desk,Release,Tidy', await names())
      for (let i = 0; i < 80 && (await phase(ONE)) === 'pending'; i++) await wait(100)
      await wait(400)
      check('and the order comes when it is over', (await sent()) === 1 && (await names()).startsWith('Tidy,'), [await sent(), await names()])
      before = await start()
      await click(`${ONE} [data-option="0.1"]`)
      await change(`set('Tidy','needs-you')`)
      await click(`${ONE} [data-f="undo"]`)
      await away()
      for (let i = 0; i < 40 && (await names()) === before; i++) await wait(100)
      check('also after Undo', (await sent()) === 0 && (await names()).startsWith('Tidy,'), await names())
    }
    if (part('order')) {
      // The pointer.
      const before = await start()
      const at = await point('.card .row[data-key]')
      const pressedKey = await js(`document.elementFromPoint(${at.x},${at.y}).closest('[data-key]').dataset.key`)
      await mouse('mousePressed', at)
      await change(`set('Tidy','needs-you')`)
      check('nothing moves while the pointer is pressed', (await names()) === before, await names())
      await mouse('mouseReleased', at)
      await wait(300)
      check('the press still does its work, on what was pressed', (await js(`window.opened.map(o=>'chat:'+o.chatId).join()`)) === pressedKey, [pressedKey, await js('window.opened')])
      check('and then the order comes', (await names()).startsWith('Tidy,'), await names())
      // Filters, and a folded question.
      await show(400, 'dark', { version: 2, filters: ['waiting'], folded: {} })
      check('with a filter every card shows the status of what is left', await js(`[...document.querySelectorAll('.card, .card .dot')].every(e=>e.dataset.s==='waiting')&&document.querySelectorAll('.card').length>1`), await names())
      await show(400, 'dark', { version: 2, filters: ['working', 'needs-you', 'done'], folded: {} })
      const inside = () => js(`[...document.querySelectorAll('.item')].map(e=>e.dataset.s).join()`)
      check('with Waiting off no waiting item is drawn, and its button still counts them', (await inside()) === 'needs-you,working,needs-you,working' && (await js(`document.querySelector('.chip[data-s="waiting"] .n').textContent`)) === '4', await inside())
      await change(`set('Newsletter','done')`)
      const left = await js(`(()=>{const c=[...document.querySelectorAll('.card')].find(e=>e.querySelector('.name').textContent==='Newsletter');return c&&[c.dataset.s,c.querySelectorAll('.chat').length,c.querySelectorAll('.nest').length,c.querySelector('.sum').textContent].join('|')})()`)
      check('a chat with nothing else inside stays, without an empty box', left === 'done|1|0|1 chat · 1 done' && (await js(`[...document.querySelectorAll('.nest')].every(e=>e.childElementCount)`)), left)
      if (folder) await shoot('order-waiting-off.png')
      await start()
      await js(`window.messages={20:'replying'};push()`)
      await wait(400)
      check('a folded question counts as Working while the chat replies', (await names()).startsWith('Support Desk,Harbor,Release,Tidy,'), await names())
      await js(`window.messages={20:'over'};push()`)
      await wait(400)
      check('and as Needs you afterwards', (await names()).startsWith('Release,Support Desk,Harbor,'), await names())
    }
  }
  if (part('lost')) {
    const meta = () => text('.section .meta')
    const cards = () => js(`document.querySelectorAll('#list .card').length`)
    const lines = () => js(`(()=>{const e=document.querySelector('#errors');return e.hidden?'':e.textContent})()`)
    for (const [width, theme] of [[320, 'light'], [400, 'dark'], [700, 'light']]) {
      await show(width, theme, null)
      const before = await cards()
      await js(`window.lost='known'`)
      await wait(3500)
      check(`${width}px ${theme}: the last bots stay, marked as not current`, (await cards()) === before && before > 0 && (await meta()).endsWith('not current, read 3m ago') && (await js(`document.querySelector('#pulse').classList.contains('stale')`)), [before, await cards(), await meta()])
      check(`${width}px ${theme}: one plain line`, /^⚠ Bot Cards cannot find Orca's command line tool\. [^·]+$/.test(await lines()) && (await js(`['#errors','.section','.section .meta'].every(s=>{const e=document.querySelector(s);return e.scrollWidth<=e.clientWidth+1&&e.getBoundingClientRect().right<=innerWidth})&&document.querySelector('.section .meta').getClientRects().length===1&&document.querySelector('.section').offsetHeight<30`)), await lines())
      if (folder) await shoot(`lost-${width}-${theme}.png`)
      await cdp('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 2, mobile: false })
      await js(`window.lost='new'`)
      await wait(3500)
      check(`${width}px ${theme}: also when the worker restarted and knows none`, (await cards()) === before && (await meta()).includes('not current'), [await cards(), await meta()])
      await js(`window.lost=null`)
      await wait(3500)
      check(`${width}px ${theme}: and it comes back by itself`, (await cards()) === before && !(await meta()).includes('not current') && (await lines()) === '' && !(await js(`document.querySelector('.old')`)), [await meta(), await lines()])
    }
  }
  if (part('failed')) {
    const NONE = 'Orca has no chat to open here.'
    const line = (id) => js(`(()=>{const e=document.getElementById('${id}');return e.hidden?'':e.textContent.trim()})()`)
    const boards = () => js('window.boards')
    // Counts the board's refreshes.
    const start = () => js(`window.boards=0;window.alter=(b)=>{window.boards++;if(window.boardError)b.errors.push(window.boardError)}`)
    for (const [width, theme] of [[320, 'light'], [400, 'dark']]) {
      await show(width, theme, null)
      await start()
      await js(`window.failOpen=${JSON.stringify(NONE)}`)
      const since = Date.now()
      await click('.row')
      check(`${width}px ${theme}: a click that opens nothing says so`, (await line('failed')) === `⚠ Open failed: ${NONE}`, await line('failed'))
      const fits = await js(`(()=>{const r=q=>document.querySelector(q).getBoundingClientRect(),b=r('#failed-close'),t=r('#failed-text');return t.right<=b.left&&b.right<=innerWidth&&b.height>=20&&document.getElementById('failed').offsetHeight<=48})()`)
      check(`${width}px ${theme}: with a close button beside it`, fits)
      if (folder) await shoot(`failed-${width}-${theme}.png`)
      await cdp('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 2, mobile: false })
      const before = await boards()
      await js(`window.boardError='agents: down';push()`)
      await wait(3500)
      check(`${width}px ${theme}: it outlives refreshes, beside the board's own error`, (await boards()) >= before + 2 && (await line('failed')).endsWith(NONE) && (await line('errors')) === '⚠ agents: down', [before, await boards(), await line('failed'), await line('errors')])
      await js(`window.boardError=null;push()`)
      await wait(400)
      check(`${width}px ${theme}: the board's error goes by itself, this one stays`, (await line('errors')) === '' && (await line('failed')).endsWith(NONE), [await line('errors'), await line('failed')])
      if (width === 320) {
        await wait(since + 14_000 - Date.now())
        const late = await line('failed')
        await wait(since + 16_500 - Date.now())
        check('it goes after about 15 seconds', late.endsWith(NONE) && (await line('failed')) === '', [late, await line('failed')])
        continue
      }
      await click('#failed-close')
      check('the close button takes it away', (await line('failed')) === '')
      await js(`window.failOpen='throw'`)
      await click('.row')
      check('an error without an answer shows the same way', (await line('failed')) === '⚠ Open failed: timed out', await line('failed'))
      await js('window.failOpen=null')
      await click('.row')
      check('something that opens fine takes it away', (await line('failed')) === '', await line('failed'))
      // A chat Orca does not list, with an item in it whose question cannot be read.
      await js(`window.alter=(b)=>{const c=b.bots.find(x=>x.name==='Release').chats.find(x=>x.items.length);c.open=c.items[0].open={kind:'workspace',workspaceId:'folder:Release'};c.items[0].ask={uid:'none',event:'e0'}}`)
      // Off the cards: they hold still while the pointer is on a question.
      await mouse('mouseMoved', { x: 60, y: 20 })
      await js('push()')
      await wait(600)
      const RELEASE = `[...document.querySelectorAll('.card')].find(e=>e.querySelector('.name').textContent==='Release')`
      const says = await js(`(()=>{const c=[...${RELEASE}.querySelectorAll('.chat')].find(e=>e.querySelector('.item'));return [c.querySelector('.row').title.split('\\n').at(-1),c.querySelector('.item-title').title.includes("opens the bot's workspace"),...[...c.querySelectorAll('.chat-open')].map(e=>e.title+'|'+e.getAttribute('aria-label')),c.querySelector('[data-f="open"]')?.textContent].join(';')})()`)
      const WORDS = "Open the bot's workspace"
      check('a card without a chat in Orca says that it opens the workspace', says === `Opens the bot's workspace;true;${WORDS}|${WORDS};${WORDS}|${WORDS};${WORDS}`, says)
      await js(`window.opened=[];${RELEASE}.querySelectorAll('.chat-open').forEach(e=>e.click())`)
      check('and does so', (await js(`window.opened.map(o=>o.kind+' '+o.workspaceId).join()`)) === 'workspace folder:Release,workspace folder:Release', await js('window.opened'))
    }
  }
  if (part('taken')) {
    const at = (n) => js(`(()=>{const i=[...document.querySelectorAll('.item')].filter(e=>e.querySelector('[data-key$="#${n}"]'));return i.length+'|'+i[0]?.closest('.chat').querySelector('.ttl').textContent})()`)
    const typed = () => js(`document.querySelector('${MANY} [data-f^="type"]')?.value`)
    const PHOTO = 'Photo upload is slow on older phones'
    await show(400, 'dark', null)
    const waits = () => js(`document.querySelector('.chip[data-s="waiting"] .n').textContent`)
    const before = [await at(41), await at(12), await waits()]
    await js('window.taken=true;push()')
    await wait(500)
    check('an item another chat took over is drawn there, once', before.join() === '1|Home,1|Home,4' && (await at(41)) === `1|${PHOTO}` && (await waits()) === '4', [before, await at(41), await waits()])
    const tip = await js(`document.querySelector('.item-title[data-key$="#41"]').title`)
    check('its tooltip says where it opens and where it was made', tip.includes(`opens “${PHOTO}”, made in “Home”`), tip)
    check('others say nothing more', !(await js(`document.querySelector('.item-title[data-key$="#42"]').title`)).includes('made in'))
    if (folder) await shoot('taken-400-dark.png')
    await cdp('Emulation.setDeviceMetricsOverride', { width: 400, height: 900, deviceScaleFactor: 2, mobile: false })
    await js('window.opened=[]')
    await click('.item-title[data-key$="#41"]')
    await click('.chat-open[data-key$="#41"]')
    check('its title and its Open chat ask for the chat that works on it', (await js(`window.opened.map(o=>o.bot+' '+o.chatId.slice(-2)).join()`)) === 'Harbor 02,Harbor 02', await js('window.opened'))
    check('a question is under the chat that asked it', (await at(12)) === '1|Nightly build', await at(12))

    // The chat that asked becomes another one while the owner types, and while an answer counts down.
    await show(400, 'dark', null)
    await click(`${MANY} [data-f^="other"]`)
    await cdp('Input.insertText', { text: 'Only Kim' })
    await js('window.taken=true;push()')
    await wait(500)
    check('it does not move under someone who types', (await at(12)) === '1|Home' && (await typed()) === 'Only Kim', [await at(12), await typed()])
    await js('document.activeElement.blur()')
    await mouse('mouseMoved', { x: 60, y: 20 })
    await js('push()')
    await wait(500)
    check('and takes the words along afterwards', (await at(12)) === '1|Nightly build' && (await typed()) === 'Only Kim', [await at(12), await typed()])
    await click(`${MANY} [data-f="send"]`)
    await mouse('mouseMoved', { x: 60, y: 20 })
    await js('window.taken=false;push()')
    await wait(800)
    check('nor while an answer counts down', (await at(12)) === '1|Nightly build' && (await phase(MANY)) === 'pending', [await at(12), await phase(MANY)])
    await wait(3500)
    check('which then goes out once', (await sent()) === 1, await sent())
  }
  if (part('plain')) {
    // Item 7 is in Needs you again, with a comment and no question; item 12 has a new question.
    const card = (n, event) => `.item:has([data-ask$="${n}|${event}"])`
    const again = (event, note, asked) => `window.alter=b=>{for(const i of b.bots.flatMap(b=>b.chats).flatMap(c=>c.items))if(i.ask?.uid.endsWith('07')){i.ask.event='${event}';i.at+=${event.slice(1)};i.note='${note}'}else if(i.ask){i.ask.event='${asked}'}}`
    const asking = (event, ...questions) => ({ ask: { event, context: '', questions }, block: null, canRetry: false })
    const ship = { prompt: 'Ship it now?', options: [{ label: 'Yes', detail: '' }, { label: 'No', detail: '' }], recommended: null, multi: false }
    await show(320, 'light', null)
    const uids = JSON.parse(await js(`import('/dev/fixtures.ts').then(m=>JSON.stringify(Object.keys(m.sampleAsks)))`))
    const show7 = async (event, note, view, asked = 'e12') => {
      await js(`window.asks=${JSON.stringify({ [uids[0].slice(-2)]: view, [uids[1].slice(-2)]: asking(asked, ship) })};${again(event, note, asked).replace("endsWith('07')", `endsWith('${uids[0].slice(-2)}')`)};push()`)
      await wait(700)
      return card(uids[0].slice(-2), event)
    }
    for (const [width, theme] of [[320, 'light'], [400, 'dark']]) {
      await show(width, theme, null)
      for (const block of ['none', 'unreadable']) {
        const event = block === 'none' ? 'e70' : 'e71'
        const it = await show7(event, 'The draft is ready.', { ...asking(event), block })
        const says = await text(`${it} .ask`)
        check(`${width}px, ${block}: the note and Open chat, nothing to answer`, says === `The draft is ready. ${block === 'none' ? '' : 'This question cannot be answered here. '}Open chat` && (await js(`document.querySelectorAll('${it} .ask button').length`)) === 1 && (await phase(it)) === 'open', [says, await phase(it)])
        if (folder && block === 'none') {
          await shoot(`plain-${width}-${theme}.png`, it)
          await cdp('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 2, mobile: false })
        }
        await js('window.opened=[]')
        await click(`${it} [data-f="open"]`)
        check(`${width}px, ${block}: Open chat opens its chat`, (await js('window.opened.length')) === 1)
        await mouse('mouseMoved', { x: 60, y: 20 })
      }
      let it = await show7('e72', 'Ship it now?', asking('e72', ship), 'e13')
      check(`${width}px: a question asked later shows its buttons`, (await js(`document.querySelectorAll('${it} [data-option]').length`)) === 2, await text(`${it} .ask`))
      check(`${width}px: nothing failed so far`, !problems.length && !complaints.length, [problems, complaints])
    }
    await js(`window.alter=b=>{for(const i of b.bots.flatMap(b=>b.chats).flatMap(c=>c.items))if(i.status==='needs-you'){i.ask=null;i.note=null}};push()`)
    await wait(500)
    check('Needs you without any words has Open chat too', (await js(`[...document.querySelectorAll('.item[data-s="needs-you"]')].map(i=>i.querySelector('.ask-act')?.textContent).join()`)) === 'Open chat,Open chat')
    await js('window.opened=[]')
    await click('.item[data-s="needs-you"] .ask-act')
    check('which opens its chat', (await js('window.opened.length')) === 1)
    await mouse('mouseMoved', { x: 60, y: 20 })

    // A card that cannot be drawn: an option that is not one.
    const bad = await show7('e73', 'Which one?', asking('e73', { ...ship, options: [null] }), 'e14')
    const other = card(uids[1].slice(-2), 'e14')
    check('a card that fails shows its note and Open chat', (await text(`${bad} .ask`)) === 'Which one? Open chat', await text(`${bad} .ask`))
    check('the card after it is drawn', (await js(`document.querySelectorAll('${other} [data-option]').length`)) === 2, await text(`${other} .ask`))
    check('and the board has no error', await js(`document.getElementById('errors').hidden`), await text('#errors'))
    const told = complaints.length
    await js('push()')
    await wait(500)
    check('the failure is told once', told === 1 && complaints.length === 1, complaints)
    // One bot the panel cannot draw at all.
    await js(`window.alter=b=>{b.bots.find(x=>x.name==='Harbor').chats[0].items[0].title=Symbol('x')};push()`)
    await wait(500)
    check('a bot that cannot be drawn leaves the others', (await js(`[...document.querySelectorAll('.card .name')].some(e=>e.textContent==='Release')`)) && (await text('.card.failed'))?.startsWith('Harbor'), await text('.card.failed'))
    await js('window.alter=null;push()')
    await wait(500)
    check('and comes back when it can', !(await js(`!!document.querySelector('.card.failed')`)))
  }
  if (part('since')) {
    const FOLD = (n) => `[data-key$="#${n}"].asked`
    const itemState = (n) => js(`(()=>{const f=document.querySelector('${FOLD(12)}'.replace('12','${n}'));const i=f?.closest('.item');return i&&[i.dataset.s,i.querySelector('.state').textContent,f.querySelector('.asked-why').textContent,!!i.querySelector('.ask')].join('|')})()`)
    const count = (s) => js(`Number(document.querySelector('.chip[data-s="${s}"] .n').textContent)`)
    for (const theme of ['light', 'dark']) {
      for (const width of [320, 400, 700]) {
        await show(width, theme, null)
        const [working, needs] = [await count('working'), await count('needs-you')]
        await js(`window.messages={10:'replying',20:'over'}`)
        await wait(3500)
        check(`${width}px ${theme}: while the chat replies the item is Working`, (await itemState(7)) === 'working|Working|New message in the chat|false', await itemState(7))
        check(`${width}px ${theme}: afterwards it needs you, folded`, (await itemState(12)) === 'needs-you|Needs you|Asked before the last message|false', await itemState(12))
        check(`${width}px ${theme}: the filters count the first as Working`, (await count('working')) === working + 1 && (await count('needs-you')) === needs - 1, [working, needs, await count('working'), await count('needs-you')])
        const line = await js(`[7,12].map(n=>{const f=document.querySelector('.asked[data-key$="#'+n+'"]'),q=f.querySelector('.asked-q');return{high:q.offsetHeight,cut:q.scrollWidth>q.clientWidth,dots:getComputedStyle(q).textOverflow,title:f.title}})`)
        check(`${width}px ${theme}: the question is one line, cut where it is too long`, line.every((l) => l.high < 20 && l.dots === 'ellipsis' && l.title.includes('\n')) && (width > 400 || line[0].cut) && (await fits(FOLD(7))) && (await fits(FOLD(12))), line)
        if (theme === 'dark' && width === 400) {
          await shoot('since-400-dark.png', FOLD(7))
          await cdp('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 2, mobile: false })
        } else if (folder) await shoot(`since-${width}-${theme}.png`)
        await cdp('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 2, mobile: false })
      }
    }
    await show(400, 'dark', null)
    await js(`window.messages={10:'over',20:'over'}`)
    await wait(3500)
    await js(`document.querySelector('${FOLD(7)}').focus()`)
    await key('Enter', 'Enter')
    await wait(500)
    check('a press shows the question with its buttons, and keeps the focus', (await itemState(7)).endsWith('true') && (await js(`document.querySelectorAll('${ONE} [data-option]').length`)) === 3 && (await js(`document.activeElement===document.querySelector('${FOLD(7)}')&&document.activeElement.getAttribute('aria-expanded')==='true'`)), await itemState(7))
    await wait(3500)
    check('and it stays open through refreshes', (await itemState(7)).endsWith('true'))
    await click(`${ONE} [data-option="0.1"]`)
    await wait(3400)
    check('its buttons still work', (await sent()) === 1 && (await phase(ONE)) === 'sent')
    check('and the card shows the answer', (await text(`${ONE} .ask-status`)).startsWith('You answered:'))
    // Someone is typing when the message arrives.
    await show(400, 'dark', null)
    await click(`${ONE} [data-f="other0"]`)
    await cdp('Input.insertText', { text: TYPED })
    await mouse('mouseMoved', { x: 60, y: 20 })
    const needs = await count('needs-you')
    await js(`window.messages={10:'replying'}`)
    await wait(3500)
    check('no question folds under someone who types', (await js('document.activeElement.value')) === TYPED && (await js(`!document.querySelector('${FOLD(7)}')`)) && (await count('needs-you')) === needs)
    await js('document.activeElement.blur()')
    await wait(3500)
    check('nor while the words are there', (await js(`document.querySelector('${ONE} textarea')?.value`)) === TYPED)
    await js(`document.querySelector('${ONE} textarea').focus()`)
    await key('Escape', 'Escape')
    await js('document.activeElement.blur()')
    await wait(3500)
    check('it folds once they are gone', (await itemState(7)) === 'working|Working|New message in the chat|false', await itemState(7))
    await show(400, 'dark', null)
    await click(`${ONE} [data-option="0.0"]`)
    await js(`window.messages={10:'replying'}`)
    await mouse('mouseMoved', { x: 60, y: 20 })
    await wait(3600)
    check('nor under a countdown, which goes out', (await sent()) === 1 && (await phase(ONE)) === 'sent')
  }

  // Messages: the worker with a long conversation, and chats.
  const settled = () => wait(600)
  const showArrows = async () => {
    await show(380, 'dark', null)
    await js(`window.arrow=(name)=>[...document.querySelectorAll('.talk-arrow')].find(e=>e.getAttribute('aria-label').startsWith('Messages of '+name));window.box=()=>document.querySelector('.worker .talk')`)
  }
  if (part('messages')) {
    await showArrows()
    check('every worker card and chat line has a closed arrow', await js(`document.querySelectorAll('.talk-arrow[aria-expanded=false]').length===document.querySelectorAll('.worker').length+document.querySelectorAll('.chat-line').length`))
    await wait(3500)
    check('closed cards read nothing', (await js('window.reads.length')) === 0)
    await js(`arrow('Check the rounding').focus()`)
    await key('Enter', 'Enter')
    await settled()
    check('Enter opens the messages and keeps the focus', await js(`!!box()&&document.activeElement===arrow('Check the rounding')&&arrow('Check the rounding').getAttribute('aria-expanded')==='true'`))
    check('only that card is read, once', (await js('window.reads.length')) === 1, await js('window.reads'))
    check('it opens at the newest message, in a box of its own', await js(`box().offsetHeight<=260&&box().scrollHeight>box().clientHeight&&box().scrollTop+box().clientHeight>=box().scrollHeight-1`))
    check('tool calls fold', await js(`[...box().querySelectorAll('.talk-tools')].map(e=>e.textContent).join('|')`) === 'Grep · Read ×2|Edit · Bash ×3|Bash …', await js(`[...box().querySelectorAll('.talk-tools')].map(e=>e.textContent)`))
    check('markup is shown as text', await js(`box().textContent.includes('<b>not</b>')&&!box().querySelector('b,a,img')`))
    await shoot('messages-380-dark.png', '.worker .talk')
    await cdp('Emulation.setDeviceMetricsOverride', { width: 380, height: 900, deviceScaleFactor: 2, mobile: false })
    await js('window.more=2')
    await wait(7500)
    check('new messages are followed', await js(`box().textContent.includes('New message 2')&&box().scrollTop+box().clientHeight>=box().scrollHeight-1`))
    // Scrolled up, with text selected, through new messages and a redraw of the whole list.
    await js(`box().scrollTop=40;window.was=box();window.r=[...box().querySelectorAll('.talk-text span')][1].firstChild;getSelection().setBaseAndExtent(r,1,r,6);window.chosen=String(getSelection());window.more=3;window.shift=1`)
    await wait(7500)
    check('a refresh keeps the box, its place and the selection', await js(`document.querySelectorAll('.card').length===6&&box()===was&&box().scrollTop===40&&String(getSelection())===chosen&&chosen.length===5`), await js(`[document.querySelectorAll('.card').length,box()===was,box().scrollTop,String(getSelection()),chosen]`))
    await js(`getSelection().removeAllRanges()`)
    await wait(300)
    check('and shows what came meanwhile, without moving', await js(`box().textContent.includes('New message 3')&&box().scrollTop===40`))
  }

  if (part('messages2')) {
    await showArrows()
    await js(`arrow('Check the rounding').click()`)
    await settled()
    await js('window.failRead=true')
    await wait(7500)
    check('a failed read says so and keeps the arrow', await js(`box().textContent.includes('could not be read')&&!!arrow('Check the rounding')`))
    await js(`window.failRead=false;arrow('Check the rounding').click();window.reads=[]`)
    await wait(4500)
    check('closing stops the reading', (await js('window.reads.length')) === 0 && !(await js('!!box()')))
    await js(`arrow('Old branches').click()`)
    await js(`arrow('Home').click()`)
    await settled()
    check('an open chat hides its last reply', await js(`arrow('Home').closest('.chat').querySelector('.preview')===null&&document.querySelectorAll('.chat > .talk-slot .talk-text').length>0`))
    check('the arrow opens no chat or workspace', (await js('window.opened.length')) === 0)
    await js('window.reads=[]')
    await wait(7500)
    check('an idle chat is not read again', !(await js('window.reads')).includes('00000000-0000-4000-8000-000000000031'), await js('window.reads'))
    await cdp('Page.reload')
    await settled()
    check('everything starts closed again', (await js(`document.querySelectorAll('.talk').length`)) === 0)
  }

  // Only on its own: the other parts hide the scrollbar for the pictures.
  if (only === 'scrollbar') {
    for (const theme of ['dark', 'light']) {
      await show(400, theme, null)
      const bar = () => js(`(()=>{const m=document.querySelector('main'),s=getComputedStyle(m);return{width:m.offsetWidth-m.clientWidth,scheme:s.colorScheme,color:s.scrollbarColor,scrolls:m.scrollHeight>m.clientHeight,card:document.querySelector('.card').offsetWidth}})()`)
      const long = await bar()
      const { data } = await cdp('Page.captureScreenshot', { format: 'png' })
      if (folder) writeFileSync(join(out, `scrollbar-${theme}.png`), Buffer.from(data, 'base64'))
      await js(`document.querySelectorAll('.card-head').forEach((_,i)=>document.querySelectorAll('.card-head')[i].click())`)
      const short = await bar()
      check(`${theme}: the scrollbar is thin, in the theme's colors`, long.scrolls && long.width < 13 && long.scheme === theme && /(0\)|transparent)$/.test(long.color), long)
      check(`${theme}: the cards keep their width without it`, !short.scrolls && short.card === long.card, short)
    }
  }

  if (part('wide')) {
    await show(640, 'dark', { filters: [], folded: {} })
    await shoot('panel-640-dark.png')
    if (folder) {
      await show(380, 'dark', { filters: [], folded: {} })
      await shoot('all-380-dark.png')
      await show(380, 'light', null)
      await shoot('panel-380-light.png')
  }
  }
  if (part('initials')) {
    // The initials on a bot's square: Orca's swatches, no color, the preview's own colors, and a grid over every color a person can pick.
    const SWATCHES = ['#b3dbf4', '#ffffff', '#c9b8e8', '#f4c4cf', '#f8cfa8', '#f6e3a1', '#c5dfb5', '#b5e3d8', '#8fa3b8', '#3a3f4b', '#1f2126']
    for (const theme of ['light', 'dark']) {
      await show(380, theme, null)
      const least = await js(`(()=>{
        const real=document.querySelector('.avatar[style]'),own=real.style.background,ctx=document.createElement('canvas').getContext('2d',{willReadFrequently:true});
        const light=color=>{ctx.fillStyle=color;ctx.fillRect(0,0,1,1);const[r,g,b]=[...ctx.getImageData(0,0,1,1).data].map(v=>(v/=255)<=0.04045?v/12.92:((v+0.055)/1.055)**2.4);return 0.2126*r+0.7152*g+0.0722*b};
        const e=real.cloneNode(true);real.after(e);const style=real.getAttribute('style');
        const least=colors=>colors.map(c=>{c===null?e.removeAttribute('style'):e.setAttribute('style',style.replace(/(?<=:)[^;]+/g,c));const s=getComputedStyle(e.firstElementChild),[a,b]=[light(s.color),light(getComputedStyle(e).backgroundColor)].sort((x,y)=>y-x);return[Math.floor((a+0.05)/(b+0.05)*100)/100,c]}).sort((x,y)=>x[0]-y[0])[0];
        const hex=(...of)=>'#'+of.map(v=>v.toString(16).padStart(2,'0')).join(''),steps=Array.from({length:16},(_,i)=>i*17);
        const all={swatches:least(${JSON.stringify(SWATCHES)}),none:least([null]),preview:least(Array.from({length:360},(_,h)=>'hsl('+h+' 35% 32%)')),any:least([...steps.flatMap(r=>steps.flatMap(g=>steps.map(b=>hex(r,g,b)))),...Array.from({length:256},(_,v)=>hex(v,v,v))])};
        e.remove();return all})()`)
      console.log(`     ${theme}, lowest contrast of the initials: ${Object.entries(least).map(([of, [n, color]]) => `${of} ${n}${color ? ` (${color})` : ''}`).join(', ')}`)
      if (theme === 'light') check('light: the initials have a contrast of 4.5 or more on every color', Object.values(least).every(([n]) => n >= 4.5), least)
    }
  }

  if (part('listing')) {
    // The pictures of the plugin directory, 16:10: pieces of the panel side by side, from the English set.
    const ALL = { version: 2, filters: [], folded: {} }
    /** One piece: only these bots, with or without the header, `width` wide. `act` presses something first. */
    const piece = async (width, scale, { theme = 'dark', bots = [], header = false, act, set = 'listing' }) => {
      await show(width, theme, ALL, set)
      await js(`(()=>{const s=document.createElement('style');s.textContent='.dot{animation:none!important}'+(${header}?'':'.top{display:none!important}')+(${header}?'':'.section{display:none!important}main{padding-top:8px!important}')+'main .card:last-child{margin-bottom:0}main{padding-bottom:8px!important;padding-right:8px!important;scrollbar-gutter:auto!important}.hide{display:none!important}';document.head.append(s);
        const keep=${JSON.stringify(bots)};const cut=()=>{const cards=[...document.querySelectorAll('main .card')];cards.forEach(c=>c.classList.toggle('hide',!keep.includes(c.querySelector('.name').textContent)));const last=cards.filter(c=>!c.classList.contains('hide')).at(-1);if(last&&last.style.marginBottom!=='0px')last.style.marginBottom='0px'};cut();new MutationObserver(cut).observe(document.getElementById('list'),{childList:true,subtree:true})})()`)
      await act?.()
      const height = Math.ceil(await js(`(()=>{const c=[...document.querySelectorAll('main .card:not(.hide)')].at(-1);return c.getBoundingClientRect().bottom+document.querySelector('main').scrollTop+8})()`))
      await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false })
      await wait(150)
      const text = await js('document.body.innerText')
      const cut = await js(`[...document.querySelectorAll('.name,.ttl,.ws,.sum,.preview,.gauge-name,.item-title>span,.worker-title,.note,.ask-context,.talk,.talk pre')].filter(e=>e.getClientRects().length&&(e.scrollWidth>e.clientWidth+1||e.scrollHeight>e.clientHeight+1)).map(e=>e.className+': '+e.textContent.slice(0,60))`)
      check(`listing, ${bots.join(' and ')}: only English, and no text is cut`, !/[^\x20-\x7e\n\t·°×–…“”‘’★▸▾▶▼‖]/.test(text) && cut.length === 0, [cut, text.match(/[^\x20-\x7e\n\t·°×–…“”‘’★▸▾▶▼‖]/g)])
      const { data } = await cdp('Page.captureScreenshot', { format: 'png' })
      return { data, width, height, theme }
    }
    /** The pieces next to each other in the middle of a plain picture of `size` pixels, laid out `wide` px wide. */
    const picture = async (name, [w, h], wide, pieces) => {
      const scale = w / wide
      const drawn = []
      for (const p of pieces) drawn.push(await piece(p.width, scale, p))
      const high = h / scale
      const gap = (wide - drawn.reduce((n, p) => n + p.width, 0)) / (drawn.length + 1)
      check(`${name}: everything fits`, gap >= 16 && drawn.every((p) => p.height <= high - 32), [gap, high, drawn.map((p) => p.height)])
      await cdp('Emulation.setDeviceMetricsOverride', { width: wide, height: Math.round(high), deviceScaleFactor: scale, mobile: false })
      await js('window.leaving=true')
      await cdp('Page.navigate', { url: 'about:blank' })
      const top = (high - Math.max(...drawn.map((p) => p.height))) / 2
      await js(`(async()=>{document.body.style.cssText='margin:0;background:#1f1f1f;overflow:hidden';let x=${gap};
        for(const p of ${JSON.stringify(drawn)}){const i=new Image();i.src='data:image/png;base64,'+p.data;await i.decode();i.style.cssText='position:absolute;border-radius:8px;box-shadow:0 0 0 1px '+(p.theme==='light'?'#e5e5e5':'#3a3a3a')+';left:'+Math.round(x*${scale})/${scale}+'px;top:'+Math.round(${top}*${scale})/${scale}+'px;width:'+p.width+'px;height:'+p.height+'px';document.body.append(i);x+=p.width+${gap}}})()`)
      await settle()
      const { data } = await cdp('Page.captureScreenshot', { format: 'png' })
      const file = Buffer.from(data, 'base64')
      const size = [file.readUInt32BE(16), file.readUInt32BE(20)]
      const most = name === 'cover.png' ? 1024 : 1536
      check(`${name}: ${w}×${h} and at most ${most} KB`, size.join() === [w, h].join() && file.length <= most * 1024, [size, file.length])
      const to = folder ?? join(root, 'media')
      mkdirSync(to, { recursive: true })
      writeFileSync(join(to, name), file)
      console.log(`     ${join(to, name)} (${size.join('×')}, ${Math.round(file.length / 1024)} KB)`)
    }
    const LARGE = [2560, 1600]
    const opened = (words) => async () => {
      await js(`[...document.querySelectorAll('.worker')].find(e=>e.textContent.includes('${words}')).querySelector('.talk-arrow').click()`)
      for (let i = 0; i < 50 && !(await js(`!!document.querySelector('.talk .talk-msg')`)); i++) await wait(100)
      await settle()
    }
    const answered = async () => {
      for (let i = 0; i < 50 && !(await js(`!!document.querySelector('[data-option="0.0"]')`)); i++) await wait(100)
      await click('[data-option="0.0"]')
      // Nothing is pointed at in the picture.
      await mouse('mouseMoved', { x: 2, y: 2 })
    }
    await picture('cover.png', [1600, 1000], 1160, [
      { width: 520, header: true, bots: ['Support Desk'] },
      { width: 520, bots: ['Storefront', 'Release'] }
    ])
    await picture('screenshot-1-nested.png', LARGE, 1000, [
      { width: 440, bots: ['Storefront'] },
      { width: 440, bots: ['Mobile App', 'Release'] }
    ])
    await picture('screenshot-2-answer.png', LARGE, 960, [
      { width: 430, bots: ['Support Desk'] },
      { width: 430, bots: ['Support Desk'], act: answered }
    ])
    await picture('screenshot-3-messages.png', LARGE, 1120, [
      { width: 510, bots: ['Mobile App'], act: opened('settings-dark') },
      { width: 510, bots: ['Storefront'], act: opened('cart-rounding') }
    ])
    await picture('screenshot-4-computer.png', LARGE, 1160, [
      { width: 520, header: true, bots: ['Support Desk'] },
      { width: 520, header: true, bots: ['Support Desk'], theme: 'light', set: 'listing-busy' }
    ])
  }
  check('no errors in the page', problems.length === 0, problems)
} finally {
  browser.off('exit', onExit)
  const gone = new Promise((resolve) => browser.once('exit', resolve))
  browser.kill()
  await gone
  server.close()
  removeProfile()
}
process.exit(failures.length ? 1 : 0)
