import { assert, test } from 'orca/testing'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAnswers } from './answers'
import { mascotAssets } from './avatars'
import { OrcaError, createCli, startFailure } from './cli'
import { createFinder, pathFolders, withoutName, type Disk } from './finder'
import { createReader } from './reader'
import type { Place } from './resources'
import { keepBots, oldNote } from './view'

// Made-up folders of a made-up person; no real file is looked at.
const LOCAL = 'C:\\Users\\Ada Example\\AppData\\Local'
const APP = `${LOCAL}\\Programs\\orca`
const TOOL = `${APP}\\resources\\bin\\orca.exe`
const RUNTIME = `${APP}\\resources\\runtime\\bun-aot\\orca-runtime.exe`
const DOWNLOADED = 'C:\\Users\\Ada Example\\AppData\\Roaming\\orca\\runtime\\bun-aot\\1.4.322\\orca-runtime.exe'

const windows = (more: Partial<Place> = {}, path = ''): Place => ({ windows: true, mac: false, execPath: RUNTIME, env: { Path: path, LOCALAPPDATA: LOCAL, USERPROFILE: 'C:\\Users\\Ada Example' }, ...more })
/** Files by path, with their sizes. Like Windows, it does not mind upper and lower case. */
function disk(files: Record<string, number>): Disk & { files: Record<string, number>; looked: string[] } {
  const looked: string[] = []
  return {
    files,
    looked,
    size(path) {
      looked.push(path)
      const key = Object.keys(files).find((f) => f.toLowerCase() === path.toLowerCase())
      return key ? files[key] : null
    },
    names: (dir) => [...new Set(Object.keys(files).filter((f) => f.toLowerCase().startsWith(`${dir.toLowerCase().replace(/\\$/, '')}\\`)).map((f) => f.slice(dir.replace(/\\$/, '').length + 1).split('\\')[0]))]
  }
}
const find = (place: Place, files: Record<string, number>) => createFinder(place, disk(files)).find()

test('Windows: the tool is found from Orca, from its own runtime, and from a runtime it downloaded', () => {
  for (const execPath of [`${APP}\\Orca.exe`, RUNTIME, DOWNLOADED]) assert.equal(find(windows({ execPath }), { [TOOL]: 9 }), TOOL, execPath)
  const other = 'D:\\Apps\\Orca\\resources'
  assert.equal(find(windows({ execPath: `${other}\\runtime\\bun-aot\\orca-runtime.exe` }), { [TOOL]: 9, [`${other}\\bin\\orca.exe`]: 9 }), `${other}\\bin\\orca.exe`, 'the Orca that runs comes first')
  assert.equal(find(windows({ env: {}, execPath: DOWNLOADED }), { [TOOL]: 9 }), null)
})

test('the folder Orca names comes first; without a good one the others are used', () => {
  const custom = 'D:\\Apps\\Orca\\resources'
  const at = (told: string | undefined, files: Record<string, number>, execPath = DOWNLOADED) => find(windows({ execPath, env: { LOCALAPPDATA: LOCAL, ORCA_APP_RESOURCES_PATH: told } }), files)
  const both = { [`${custom}\\bin\\orca.exe`]: 9, [TOOL]: 9 }
  assert.equal(at(custom, both), `${custom}\\bin\\orca.exe`)
  assert.equal(at(custom, both, RUNTIME), `${custom}\\bin\\orca.exe`)
  for (const told of [undefined, '', 'resources', '.\\resources', '\\resources', 'D:resources']) assert.equal(at(told, both), TOOL, told)
  assert.equal(at(custom, { [`${custom}\\app.asar`]: 9, [TOOL]: 9 }), TOOL, 'a folder without the tool')
  assert.equal(at('resources', { 'resources\\bin\\orca.exe': 9 }), null)
  const mac = (told?: string) => createFinder({ windows: false, mac: true, execPath: '/Users/ada/x/orca-runtime', env: { ORCA_APP_RESOURCES_PATH: told } }, { size: (p) => (p === '/Volumes/Work/Orca.app/Contents/Resources/bin/orca' || p.startsWith('/Applications/') ? 9 : null), names: () => [] }).find()
  assert.equal(mac('/Volumes/Work/Orca.app/Contents/Resources'), '/Volumes/Work/Orca.app/Contents/Resources/bin/orca')
  assert.equal(mac(), '/Applications/Orca.app/Contents/Resources/bin/orca')
  assert.equal(mac('Resources'), '/Applications/Orca.app/Contents/Resources/bin/orca')
})

test('Windows: from its own runtime the tool is found with and without the variable, in any install folder', () => {
  for (const app of [APP, 'D:\\My Apps\\Orca 2', 'C:\\Orca']) {
    const tool = `${app}\\resources\\bin\\orca.exe`
    for (const told of [undefined, `${app}\\resources`]) {
      const env = told ? { ORCA_APP_RESOURCES_PATH: told } : {}
      assert.equal(find(windows({ env, execPath: `${app}\\resources\\runtime\\bun-aot\\orca-runtime.exe` }), { [tool]: 9 }), tool)
    }
  }
  const all = 'C:\\Program Files\\orca\\resources\\bin\\orca.exe'
  assert.equal(find(windows({ execPath: DOWNLOADED }), { [all]: 9 }), all, 'Orca does not pass ProgramFiles on')
  assert.equal(find(windows({ env: { ProgramFiles: 'D:\\Programs' }, execPath: DOWNLOADED }), { 'D:\\Programs\\orca\\resources\\bin\\orca.exe': 9 }), 'D:\\Programs\\orca\\resources\\bin\\orca.exe')
})

test('Windows: orca.cmd is never taken, nor anything right on a drive', () => {
  assert.equal(find(windows({}, 'E:\\bin'), { [TOOL.replace('.exe', '.cmd')]: 9, 'E:\\bin\\orca.cmd': 9 }), null)
  assert.equal(find(windows({ execPath: 'C:\\a\\b\\x.exe' }), { 'C:\\bin\\orca.exe': 9 }), null)
})

test('bot pictures are found from the runtime Orca runs workers in, with and without the variable', () => {
  const app = mkdtempSync(join(tmpdir(), 'bot-cards-'))
  try {
    const resources = join(app, 'resources')
    const assets = join(resources, 'app.asar.unpacked', 'out', 'renderer', 'assets')
    mkdirSync(assets, { recursive: true })
    writeFileSync(join(assets, 'M1-x.webp'), 'x')
    const place = (execPath: string, told?: string): Place => ({ windows: false, mac: false, execPath, env: { ORCA_APP_RESOURCES_PATH: told } })
    const runtime = join(resources, 'runtime', 'bun-aot', 'orca-runtime')
    assert.deepEqual(mascotAssets(place('/nowhere/at/all/x')), null)
    assert.deepEqual(mascotAssets(place(runtime)), { dir: assets, files: ['M1-x.webp'] })
    assert.deepEqual(mascotAssets(place('/nowhere/at/all/x', resources)), { dir: assets, files: ['M1-x.webp'] })
  } finally {
    rmSync(app, { recursive: true, force: true })
  }
})

test('Windows: PATH gives only full folders, quoted ones too', () => {
  const path = '.;tools;\\tools;C:tools;;"D:\\My; Tools";E:\\bin\\;\\\\server\\share;%NOT%\\x; "F:\\q" '
  assert.deepEqual(pathFolders(windows({}, path)), ['D:\\My; Tools', 'E:\\bin\\', 'F:\\q'])
  assert.equal(find(windows({}, path), { 'D:\\My; Tools\\orca.exe': 9 }), 'D:\\My; Tools\\orca.exe')
  const d = disk({ 'tools\\orca.exe': 9, 'orca.exe': 9, '\\\\server\\share\\orca.exe': 9 })
  assert.equal(createFinder(windows({}, path), d).find(), null)
  assert.ok(d.looked.length > 3 && d.looked.every((p) => /^[A-Z]:\\/.test(p)), 'never in the current folder')
})

test('Windows: Orca.exe in the app’s own folder is never taken', () => {
  const at = (files: Record<string, number>) => find(windows({ execPath: DOWNLOADED }, `${APP};E:\\bin`), files)
  assert.equal(at({ [`${APP}\\Orca.exe`]: 9 }), null, 'also when an update has taken away the rest')
  assert.equal(at({ [`${APP}\\orca.exe`]: 9, [`${APP}\\resources\\app.asar`]: 9 }), null)
  assert.equal(at({ [`${APP}\\Orca.exe`]: 9, 'E:\\bin\\orca.exe': 9 }), 'E:\\bin\\orca.exe')
})

test('an empty file is left out', () => {
  assert.equal(find(windows({}, 'E:\\bin'), { [TOOL]: 0, 'E:\\bin\\orca.exe': 0 }), null)
  assert.equal(find(windows({}, 'E:\\bin'), { [TOOL]: 0, 'E:\\bin\\orca.exe': 9 }), 'E:\\bin\\orca.exe')
})

test('Mac: the tool in Orca’s app, else the one on PATH', () => {
  const resources = '/Applications/Orca.app/Contents/Resources'
  const mac = (execPath: string): Place => ({ windows: false, mac: true, execPath, env: { PATH: '/x', HOME: '/Users/ada' } })
  const files = (...paths: string[]): Disk => ({ size: (p) => (paths.includes(p) ? 9 : null), names: () => [] })
  for (const execPath of ['/Applications/Orca.app/Contents/MacOS/Orca', `${resources}/runtime/bun-aot/orca-runtime`, '/opt/bin/node']) {
    assert.equal(createFinder(mac(execPath), files(`${resources}/bin/orca`)).find(), `${resources}/bin/orca`)
    assert.equal(createFinder(mac(execPath), files()).find(), 'orca')
  }
})

test('the log says where it looked, without the person’s name', () => {
  const said = createFinder(windows({ execPath: DOWNLOADED }, 'E:\\bin'), disk({ [TOOL]: 0 })).report()
  assert.ok(said.includes('%LOCALAPPDATA%\\Programs\\orca\\resources\\bin\\orca.exe (empty)') && said.includes('C:\\Users\\…\\AppData\\Roaming\\orca\\runtime') && said.includes('1 folders on PATH'), said)
  assert.ok(!/ada|example/i.test(said), said)
  assert.equal(withoutName('D:\\Homes\\ADA EXAMPLE\\x', windows()), 'D:\\Homes\\…\\x')
})

/** A made-up Windows computer: the program runs when its file is there and not empty. */
function computer(files: Record<string, number> = {}, path = '') {
  const c = { now: 1_000_000, ran: [] as string[][], from: [] as string[], logs: [] as string[], fail: null as null | (() => Error), thrown: false, disk: disk(files), reply: (_: string[]): unknown => ({ ok: true, result: { bots: [{ id: 'ada', name: 'Ada' }], agents: [], workers: [], chats: [], items: [] } }) }
  const exec: any = (cli: string, args: string[], _: unknown, back: (e: unknown, out: string) => void) => {
    c.from.push(cli)
    c.ran.push(args)
    const error = c.fail?.() ?? (c.disk.size(cli) ? null : Object.assign(new Error('spawn'), { code: 'ENOENT', syscall: `spawn ${cli}` }))
    if (error && c.thrown) throw error
    const out = error ? '' : c.reply(args)
    queueMicrotask(() => back(error, typeof out === 'string' ? out : JSON.stringify(out)))
  }
  const run = createCli({ exec, finder: createFinder(windows({}, path), c.disk), env: {}, now: () => c.now, log: (line) => c.logs.push(line) })
  return Object.assign(c, { run })
}
const why = (p: Promise<unknown>): Promise<OrcaError> => p.then(() => assert.fail('it ran'), (e) => e)
const LINE = "Bot Cards cannot find Orca's command line tool. It keeps trying; if Orca was just updated, this can take a moment."

test('missing at first and then there: it comes back by itself, and the log has one line', async () => {
  const c = computer()
  for (let i = 0; i < 20; i++) {
    const e = await why(c.run(['bot', 'list']))
    assert.deepEqual([e.message, e.unsent, e.lost], [LINE, true, true])
    c.now += 3000
  }
  assert.deepEqual([c.ran.length, c.logs.length], [0, 1])
  assert.ok(c.logs[0].includes('ENOENT') && c.logs[0].includes('(missing)') && !c.logs[0].includes('Ada'), c.logs[0])
  c.disk.files[TOOL] = 9
  c.now += 10_000
  assert.equal((await c.run(['bot', 'list'])).bots.length, 1)
  assert.equal(c.from[0], TOOL)
})

test('there and then gone: the path is dropped, and another place is used', async () => {
  const c = computer({ [TOOL]: 9 }, 'E:\\bin')
  await c.run(['bot', 'list'])
  delete c.disk.files[TOOL]
  c.disk.files['E:\\bin\\orca.exe'] = 9
  assert.equal((await why(c.run(['bot', 'list']))).lost, true)
  c.now += 1000
  await c.run(['bot', 'list'])
  assert.deepEqual(c.from, [TOOL, TOOL, 'E:\\bin\\orca.exe'])
})

test('a path is kept only once it has answered', async () => {
  const c = computer({ 'E:\\bin\\orca.exe': 9 }, 'E:\\bin')
  c.reply = () => 'not Orca'
  assert.equal((await why(c.run(['bot', 'list']))).lost, false)
  c.disk.files[TOOL] = 9
  c.reply = () => ({ ok: false, error: { code: 'x', message: 'no' } })
  await why(c.run(['bot', 'list']))
  const looks = c.disk.looked.length
  await why(c.run(['bot', 'list']))
  assert.deepEqual([c.from, c.disk.looked.length - looks], [['E:\\bin\\orca.exe', TOOL, TOOL], 1])
})

test('tries stay few: after 1, 2, 4 and 8 seconds, then every 10, however much is asked', async () => {
  const c = computer({ [TOOL]: 9 })
  c.fail = () => Object.assign(new Error('x'), { code: 'EBUSY', syscall: 'spawn' })
  const from = c.now
  const at: number[] = []
  for (; c.now < from + 60_000; c.now += 250) {
    const before = c.ran.length
    await why(c.run(['bot', 'list']))
    if (c.ran.length > before) at.push((c.now - from) / 1000)
    await Promise.all([why(c.run(['agent', 'list'])), why(c.run(['diagnostics', 'memory']))])
    assert.ok(c.ran.length - before <= 1)
  }
  assert.deepEqual(at, [0, 1, 3, 7, 15, 25, 35, 45, 55])
  assert.equal(c.logs.length, 1)
})

test('a start failure is known also when it is thrown, and other failures are not taken for one', async () => {
  const c = computer({ [TOOL]: 9 })
  c.thrown = true
  c.fail = () => Object.assign(new Error('spawn UNKNOWN --text=secret'), { code: 'UNKNOWN', syscall: 'spawn' })
  const e = await why(c.run(['bot', 'list']))
  assert.deepEqual([e.lost, e.unsent, e.message.includes('secret'), e.message.startsWith('Bot Cards cannot start')], [true, true, false, true])
  c.now += 1000
  c.fail = () => Object.assign(new Error('x'), { code: 'E2BIG', syscall: 'spawn' })
  const long = await why(c.run(['bot', 'list']))
  assert.deepEqual([long.lost, long.unsent], [false, true])
  // Orca ran, but could not be stopped after its time was up.
  assert.equal(startFailure(Object.assign(new Error('x'), { code: 'EPERM', syscall: 'kill' })), null)
  assert.equal(startFailure(Object.assign(new Error('x'), { code: 1 })), null)
})

const UID = '0a1b2c3d-0000-4000-8000-000000000001'
const CHAT = '00000000-0000-4000-8000-000000000001'

test('an answer during the outage is not sent, and never by itself later', async () => {
  const c = computer({ [TOOL]: 9 })
  let goes = false
  const ask = { context: '', questions: [{ prompt: 'Ship?', options: [{ label: 'Yes' }, { label: 'No' }] }] }
  c.reply = (args) => {
    if (args[1] === 'chats') return { result: { chats: [{ id: CHAT }] } }
    // The tool goes away between the last check and the send.
    if (goes && args[1] === 'item') delete c.disk.files[TOOL]
    if (args[1] === 'item') return { result: { item: { uid: UID, number: 7, status: 'needs_you', question: { eventId: 'e1' }, chat: { id: CHAT } }, events: [{ id: 'e1', kind: 'commented', actor: { kind: 'bot', chatId: CHAT }, data: { ask } }], nextCursor: null } }
    return { result: { status: 'accepted' } }
  }
  const tried = () => c.ran.filter((a) => a[1] === 'send').length
  const answers = createAnswers({ run: c.run, botOf: () => 'Ada', chatOpen: () => true })
  const press = () => answers.answer({ uid: UID, event: 'e1', picks: [{ options: [0], other: '' }], before: [], retry: false }) as Promise<any>
  goes = true
  const during = await press()
  assert.deepEqual([during.result, tried()], ['failed', 1])
  assert.ok(during.error.startsWith('Nothing was sent. Bot Cards cannot'), during.error)
  assert.equal((await press()).result, 'failed')
  assert.equal(tried(), 1)
  goes = false
  c.disk.files[TOOL] = 9
  c.now += 60_000
  await c.run(['bot', 'list'])
  assert.equal(tried(), 1, 'nothing goes out without a press')
  assert.equal((await press()).result, 'sent')
  assert.equal((await press()).result, 'sent')
  assert.equal(tried(), 2, 'and a second press does not send again')
})

test('the board: one line, the last bots stay as old ones, and all is read again at once afterwards', async () => {
  const c = computer({ [TOOL]: 9 })
  const reader = createReader({ run: c.run, workspaces: async () => [], now: () => c.now })
  const good = await reader.read()
  assert.deepEqual([good.bots.length, good.errors, good.old], [1, [], undefined])
  delete c.disk.files[TOOL]
  let bad = good
  for (let i = 0; i < 30; i++) {
    c.now += 3000
    bad = await reader.read()
    assert.deepEqual([bad.bots.map((b) => b.name), bad.errors.length, bad.old], [['Ada'], 1, { since: good.at }])
  }
  assert.equal(bad.errors[0], LINE)
  assert.equal(oldNote(bad, c.now), ' · not current, read 2m ago')
  c.disk.files[TOOL] = 9
  c.now += 10_000
  const from = c.ran.length
  const back = await reader.read()
  assert.deepEqual([back.errors, back.old], [[], undefined])
  assert.ok(['bot chats', 'bot item'].every((x) => c.ran.slice(from).some((a) => a.join(' ').startsWith(x))))
})

test('a worker that starts during the outage has no bots, and the panel keeps the ones it shows', async () => {
  const c = computer()
  const board = await createReader({ run: c.run, workspaces: async () => [], now: () => c.now }).read()
  assert.deepEqual([board.bots, board.errors, board.old], [[], [LINE], { since: null }])
  const before = { at: 5, bots: [{ name: 'Ada' }], errors: [] } as any
  const kept = keepBots(before, board)
  assert.deepEqual([kept.bots, kept.old, kept.errors], [before.bots, { since: 5 }, [LINE]])
  assert.deepEqual(keepBots(kept, board).old, { since: 5 })
  assert.equal(keepBots(null, board), board)
  const empty = { at: 9, bots: [], errors: [] }
  assert.equal(keepBots(before, empty), empty, 'no bots at all is no outage')
})
