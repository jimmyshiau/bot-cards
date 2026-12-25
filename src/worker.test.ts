import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { isAllowed } from './cli'
import { openTarget } from './open'
import { OPEN_COMMAND } from './status'
import * as worker from './worker'

test('a click opens a workspace through Orca, and an unknown chat is refused', async () => {
  const host = mockHost({
    capabilities: ['agent:read', 'workspace:read', 'workspace:write'],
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

test('the worker records from its start, until a panel says the cards are hidden or Orca stops it', async () => {
  const real = [globalThis.setInterval, globalThis.clearInterval] as const
  const timers = new Set<unknown>()
  globalThis.setInterval = ((_: unknown, ms: number) => {
    const timer = { ms }
    timers.add(timer)
    return timer
  }) as any
  globalThis.clearInterval = ((timer: unknown) => void timers.delete(timer)) as any
  try {
    const host = mockHost({ capabilities: ['agent:read', 'workspace:read', 'workspace:write'], results: { 'statusBar.update': { ok: true } } })
    const items = () => host.callsOf('statusBar.update') as any[]
    const w = await mountWorker(worker as any, { host, commands: [OPEN_COMMAND] })
    assert.deepEqual([items()[0].id, items()[0].text, items()[0].visible], ['computer', 'CPU – · RAM –', true])
    assert.deepEqual([...timers], [{ ms: 10_000 }])
    assert.equal(await w.request('machine.get', { shown: false }), null)
    assert.equal(timers.size, 0)
    assert.equal(items().at(-1).visible, false)
    // Said again every 10 seconds; nothing changes, nothing is sent.
    await w.request('machine.get', { shown: false })
    assert.equal(items().filter((i) => i.visible === false).length, 1)
    const shown = (await w.request('machine.get', { shown: true })) as any
    assert.ok(shown.samples.length >= 1 && shown.cores > 0)
    await w.request('machine.get', { shown: true })
    assert.equal(timers.size, 1)
    assert.equal(items().at(-1).visible, true)
    assert.ok(/^CPU \d+% · RAM \d+%$/.test(items().at(-1).text), items().at(-1).text)
    assert.deepEqual(w.refusals, [])
    await w.deactivate()
    assert.equal(timers.size, 0)
  } finally {
    ;[globalThis.setInterval, globalThis.clearInterval] = real
  }
})
