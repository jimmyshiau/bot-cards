import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { isAllowed } from './cli'
import { openTarget } from './open'
import { OPEN_COMMAND } from './status'
import * as worker from './worker'

const CAPABILITIES = ['agent:read', 'workspace:read', 'workspace:write', 'settings:own']

test('a click opens a workspace through Orca, and an unknown chat is refused', async () => {
  const host = mockHost({
    capabilities: CAPABILITIES,
    results: { 'workspace.open': { ok: true } }
  })
  const w = await mountWorker(worker as any, {
    host,
    events: ['agent.status.changed', 'workspace.created', 'workspace.removed'],
    commands: [OPEN_COMMAND]
  })
  await w.request('open', { kind: 'workspace', workspaceId: 'ws-1' })
  assert.deepEqual(host.callsOf('workspace.open'), [{ workspaceId: 'ws-1' }])
  const bad = { kind: 'bot-chat', bot: '--all', chatId: '00000000-0000-4000-8000-000000000001' }
  assert.deepEqual(await w.request('open', bad), { ok: false, error: 'unknown bot' })
  assert.deepEqual(w.refusals, [])
})

test('the speech bubble, a title and a chat line open the chat, closed or not', async () => {
  const calls: string[][] = []
  const openers = { run: async (args: string[]) => void calls.push(args) as any, hasBot: (n: string) => n === 'Ada', openWorkspace: async () => {} }
  const chatId = '00000000-0000-4000-8000-000000000001'
  assert.deepEqual(await openTarget({ kind: 'bot-chat', bot: 'Ada', chatId }, openers), { ok: true })
  assert.deepEqual(calls, [['bot', 'chats', 'open', '--chat', chatId, '--bot', 'Ada', '--focus']])
  assert.ok(isAllowed(calls[0]))
})

test('a chat or a workspace Orca does not have is told in plain words, and any other error as it came', async () => {
  const chatId = '00000000-0000-4000-8000-000000000001'
  const failing = (message: string) => ({ run: async () => Promise.reject(new Error(message)), hasBot: () => true, openWorkspace: async () => {} })
  const said = async (message: string) => openTarget({ kind: 'bot-chat', bot: 'Ada', chatId }, failing(message) as any)
  const none = `orca bot chats open: Ada has no chat ${chatId}. \`orca bot chats --bot Ada --all\` lists them.`
  assert.deepEqual(await said(none), { ok: false, error: 'Orca has no chat to open here.' })
  const gone = async (message: string) =>
    openTarget({ kind: 'workspace', workspaceId: 'ws-1' }, { ...failing(''), openWorkspace: () => Promise.reject(new Error(message)) } as any)
  for (const message of ['no workspace has this id', 'This window does not list that folder.']) {
    assert.deepEqual(await gone(message), { ok: false, error: 'Orca has no workspace to open here.' })
  }
  assert.deepEqual(await gone("Orca's window is not available"), { ok: false, error: "Orca's window is not available" })
  assert.deepEqual(await said('orca bot chats open: no readable answer'), { ok: false, error: 'orca bot chats open: no readable answer' })
})

const settled = () => new Promise((done) => setTimeout(done, 20))

/** Runs `use` with the worker's timers counted instead of started. */
async function withTimers(use: (timers: Set<unknown>) => Promise<void>): Promise<void> {
  const real = [globalThis.setInterval, globalThis.clearInterval] as const
  const timers = new Set<unknown>()
  globalThis.setInterval = ((_: unknown, ms: number) => {
    const timer = { ms }
    timers.add(timer)
    return timer
  }) as any
  globalThis.clearInterval = ((timer: unknown) => void timers.delete(timer)) as any
  try {
    await use(timers)
  } finally {
    ;[globalThis.setInterval, globalThis.clearInterval] = real
  }
}

async function start(settings: Record<string, boolean>, more: object = {}) {
  const host = mockHost({ capabilities: CAPABILITIES, settings, results: { 'statusBar.update': { ok: true } }, ...more })
  let api: any
  const activate = (orca: any) => worker.default((api = orca))
  const w = await mountWorker({ default: activate, deactivate: worker.deactivate } as any, { host, commands: [OPEN_COMMAND] })
  const items = () => host.callsOf('statusBar.update') as any[]
  // As a change in the panel or in Orca's Settings: every listener hears it.
  const change = async (key: string, value: boolean) => {
    await api.settings.set(key, value)
    await settled()
  }
  await settled()
  return { host, w, items, change }
}

test('by default the worker records, with the status bar item hidden from the first moment', () =>
  withTimers(async (timers) => {
    const { w, items } = await start({})
    assert.deepEqual([...timers], [{ ms: 10_000 }])
    const machine = (await w.request('machine.get', {})) as any
    assert.ok(machine.samples.length >= 1 && machine.cores > 0)
    assert.deepEqual(items().map(({ id, visible }) => [id, visible]), [['computer', false]])
    assert.deepEqual(w.refusals, [])
    await w.deactivate()
    assert.equal(timers.size, 0)
  }))

test('the status bar switch shows and hides the item, and leaves the recording alone', () =>
  withTimers(async (timers) => {
    const { w, items, change } = await start({})
    await w.request('machine.get', {})
    await change('statusBarItem', true)
    assert.equal(items().at(-1).visible, true)
    assert.ok(/^CPU \d+% · RAM \d+%$/.test(items().at(-1).text), items().at(-1).text)
    await change('statusBarItem', false)
    assert.equal(items().at(-1).visible, false)
    assert.equal(timers.size, 1)
    await w.deactivate()
  }))

test('monitoring off: no timer, no item, and only an open panel reads; its own value brings the item back', () =>
  withTimers(async (timers) => {
    const { w, items, change } = await start({ backgroundMonitoring: false, statusBarItem: true })
    assert.deepEqual([timers.size, items().map((i) => i.visible)], [0, [false]])
    const machine = (await w.request('machine.get', {})) as any
    assert.ok(machine.samples.length === 1 && machine.cores > 0)
    assert.deepEqual([timers.size, items().length], [0, 1])
    await change('backgroundMonitoring', true)
    assert.deepEqual([timers.size, items().at(-1).visible], [1, true])
    await change('backgroundMonitoring', false)
    assert.deepEqual([timers.size, items().at(-1).visible], [0, false])
    await w.deactivate()
  }))

test('settings that cannot be read are the defaults, and the plugin works without the capability', () =>
  withTimers(async (timers) => {
    const { w, items } = await start({}, { capabilities: CAPABILITIES.slice(0, 3) })
    assert.deepEqual([timers.size, items().map((i) => i.visible)], [1, [false]])
    assert.ok(((await w.request('machine.get', {})) as any).samples.length)
    await w.deactivate()
  }))
