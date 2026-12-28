import { assert, test } from 'orca/testing'
import { ownersOf, type BoardInputs, type RawAgent, type RawWorker } from './model'
import { usageOf, usageText, usageTip } from './usage'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const MB = 1024 * 1024
const agent = (n: number, worktreeId: string): RawAgent => ({ orcaSessionId: id(n), state: 'working', worktreeId })
const worker = (n: number, session: number, extra: Partial<RawWorker>): RawWorker => ({
  dispatchId: `ctx_${n}`, state: 'ready', liveness: 'live', title: `Task ${n}`, assigneeSessionId: id(session), startedAt: n, ...extra
})
const chat = (n: number, cpu: number, mb: number) => ({ agentSessionId: id(n), cpu, memory: mb * MB })
const place = (worktreeId: string, chats: unknown[], sessions: unknown[] = []) => ({ worktreeId, chats, sessions })

/** Ada has chats 1 and 2, Bo has chat 20, Cy has nothing running. */
const owners = (workers: RawWorker[] = [], over: Partial<BoardInputs> = {}) =>
  ownersOf({
    now: 1000,
    bots: ['Ada', 'Bo', 'Cy'].map((name) => ({ id: name.toLowerCase(), name })),
    chatsByBot: { Ada: [{ id: id(1), home: true }, { id: id(2), title: 'Cart' }], Bo: [{ id: id(20), home: true }], Cy: [{ id: id(30), home: true }] },
    itemsByBot: {},
    agents: [agent(1, 'folder:a'), agent(2, 'folder:a'), agent(20, 'folder:b')],
    workspaces: [],
    workers,
    outcomes: {},
    errors: [],
    ...over
  })
const read = (worktrees: unknown[], own = owners(), cores = 10) => usageOf({ host: { cpuCoreCount: cores }, worktrees }, own)

test('a bot is the sum of its chats, its terminals and its workers, also those its workers started', () => {
  const own = owners([
    worker(1, 50, { creatorSessionId: id(1) }),
    worker(2, 51, { creatorSessionId: id(50), creatorDispatchId: 'ctx_1' }),
    worker(3, 60, { creatorSessionId: id(20) })
  ])
  const usage = read(
    [
      place('folder:a', [chat(1, 10, 100), chat(2, 20, 200)], [{ sessionId: 'pty', cpu: 5, memory: 50 * MB }]),
      place('r::/w/cart', [chat(50, 30, 300), chat(51, 40, 400), chat(60, 50, 500)]),
      place('folder:b', [chat(20, 1, 10)])
    ],
    own
  )
  assert.equal(usage.ada.cpu, 10.5)
  assert.equal(usage.ada.memory, 1050 * MB)
  assert.deepEqual(usage.ada.parts.map((p) => p.name), ['Task 2', 'Task 1', 'Cart', 'Home', 'Terminal'])
  assert.equal(usage.bo.memory, 510 * MB)
  assert.equal(usage.cy, undefined)
})

test("what Orca's own runs in a bot home use counts for the bot", () => {
  const own = owners([], { agents: [agent(1, 'folder:a'), { ...agent(40, 'folder:a'), title: 'Look around' }, { ...agent(41, 'folder:a'), title: 'Tidy-up' }] })
  const usage = read([place('folder:a', [chat(1, 10, 100), chat(40, 10, 30), chat(41, 10, 20)])], own)
  assert.deepEqual([usage.ada.cpu, usage.ada.memory], [3, 150 * MB])
  assert.deepEqual(usage.ada.parts.map((p) => p.name), ['Home', 'Look around', 'Tidy-up'])
})

test('a worker in the home of another bot counts for the bot that started it, an agent in a terminal for the home', () => {
  const own = owners([worker(1, 50, { creatorSessionId: id(20) })], { agents: [agent(1, 'folder:a'), agent(20, 'folder:b'), agent(50, 'folder:a'), { ...agent(51, 'folder:a'), kind: 'terminal', title: 'Notes' }] })
  const usage = read([place('folder:a', [chat(50, 1, 40), chat(51, 1, 7)])], own)
  assert.deepEqual([usage.bo.parts.map((p) => p.name), usage.ada.parts.map((p) => p.name)], [['Task 1'], ['Notes']])
})

test('a session counts once: twice in the reading, or with several tasks from two bots', () => {
  const own = owners([worker(1, 50, { creatorSessionId: id(1) }), worker(2, 50, { creatorSessionId: id(20), followUpOf: 'ctx_1' }), worker(3, 2, { creatorSessionId: id(20) })])
  const usage = read([place('r::/w/x', [chat(50, 10, 100), chat(2, 10, 7)]), place('folder:a', [chat(50, 10, 100), chat(2, 10, 7)])], own)
  assert.deepEqual([usage.bo.memory, usage.bo.parts.length], [100 * MB, 1])
  // A bot's own chat stays its own, whoever gave it a task.
  assert.equal(usage.ada.memory, 7 * MB)
})

test('in a workspace shared with other agents only the worker counts, and a terminal there is nobody\'s', () => {
  const own = owners([worker(1, 50, { creatorSessionId: id(1) }), worker(2, 0, { creatorSessionId: id(1), assigneeSessionId: null, assigneePaneKey: 'tab:leaf' })])
  const usage = read([place('r::/w/cart', [chat(50, 10, 100), chat(77, 90, 900)], [{ sessionId: 'pty', cpu: 90, memory: 900 * MB }])], own)
  assert.deepEqual(Object.keys(usage), ['ada'])
  assert.equal(usage.ada.memory, 100 * MB)
})

test('a worker whose starter is forgotten counts for the bot whose item it was started for', () => {
  const items = { Bo: [{ uid: 'u1', number: 1, title: '', status: 'in_progress', question: null, questionEvent: null, waitFor: null, chatId: null, lastActivityAt: null, links: [] }] }
  const own = owners([worker(1, 50, { creatorSessionId: id(99), originItemUid: 'u1' }), worker(2, 51, { creatorSessionId: id(99) })], { itemsByBot: items })
  assert.deepEqual(Object.keys(read([place('r::/w/x', [chat(50, 1, 1), chat(51, 1, 1)])], own)), ['bo'])
})

test('CPU is the share of the whole machine; nothing running is absent; a reading without cores is refused', () => {
  assert.equal(read([place('folder:a', [chat(1, 250, 1)])], owners(), 10).ada.cpu, 25)
  assert.equal(read([place('folder:a', [chat(1, 250, 1)])], owners(), 4).ada.cpu, 62.5)
  assert.deepEqual(read([place('folder:a', [chat(1, 0, 0)])]), {})
  assert.deepEqual(read([]), {})
  assert.throws(() => usageOf({ worktrees: [] }, owners()))
  assert.throws(() => usageOf(null, owners()))
})

test('rounding and units', () => {
  const text = (cpu: number, mb: number) => usageText({ cpu, memory: mb * MB })
  assert.equal(text(8.4, 478), 'CPU 8% · 478 MB')
  assert.equal(text(0, 12.6), 'CPU <1% · 13 MB')
  assert.equal(text(0.99, 999.4), 'CPU <1% · 999 MB')
  assert.equal(text(1, 1000), 'CPU 1% · 1.0 GB')
  assert.equal(text(101, 2560), 'CPU 100% · 2.5 GB')
  assert.equal(text(1.5, 0.2), 'CPU 2% · <1 MB')
  assert.equal(usageTip({ cpu: 3, memory: 0, parts: [{ name: 'Home', cpu: 3, memory: 9 * MB }, { name: 'Task', cpu: 0, memory: MB }] }), 'Home: CPU 3% · 9 MB\nTask: CPU <1% · 1 MB')
})
