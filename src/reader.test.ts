import { assert, test } from 'orca/testing'
import { mascotFileFor } from './avatars'
import { cliEnv, isAllowed } from './cli'
import { LOOKUPS_PER_ROUND, OLD_READS_PER_ROUND, createReader, parseTime, pickItem } from './reader'

const T0 = 1_800_000_000_000
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const names = Array.from({ length: 16 }, (_, i) => `Bot ${i + 1}`)

/** A made-up Orca with 16 bots, one worker for an item of the first, and 40 long-finished ones. */
function fakeOrca() {
  const calls: string[] = []
  const o = {
    calls,
    state: 'done',
    workerState: 'ready',
    fail: new Set<string>(),
    now: T0,
    count: (prefix: string) => calls.filter((c) => c.startsWith(prefix)).length,
    run: async (args: string[]): Promise<any> => {
      assert.ok(isAllowed(args), args.join(' '))
      const line = args.join(' ')
      calls.push(line)
      if ([...o.fail].some((f) => line.startsWith(f))) throw new Error(`orca ${line}: down`)
      const bot = args[args.indexOf('--bot') + 1]
      const n = names.indexOf(bot) + 1
      if (line === 'bot list') return { bots: names.map((name) => ({ id: name, name })) }
      if (line.startsWith('bot chats')) return { chats: [{ id: id(n), title: 'Home', home: true, lastActivityAt: T0 - n * 60_000 }] }
      if (line.startsWith('bot item list')) {
        const row = { number: 1, uid: 'u1', title: 'Fix the cart', status: 'in_progress', chat: { id: id(1) }, links: [{ kind: 'dispatch', ref: 'ctx_live', state: 'working' }] }
        if (n !== 1) return { items: [], nextCursor: null }
        return args.includes('--cursor') ? { items: [{ ...row, number: 2, links: [] }], nextCursor: null } : { items: [row], nextCursor: '1:1' }
      }
      if (line === 'agent list') return { agents: names.map((name, i) => ({ orcaSessionId: id(i + 1), state: i ? 'done' : o.state, worktreeId: `folder:${i}`, workspace: name })) }
      if (line.startsWith('orchestration worker-list')) {
        const live = { dispatchId: 'ctx_live', taskId: 'task_live', state: o.workerState, liveness: o.workerState === 'ready' ? 'live' : 'exited', workspace: 'r::/w/cart' }
        const old = Array.from({ length: 40 }, (_, i) => ({ dispatchId: `ctx_${i}`, taskId: `task_${i}`, state: 'succeeded', liveness: 'exited' }))
        return { workers: args.includes('--terminal-state') ? (args.includes('active') ? [live] : []) : [live, ...old] }
      }
      if (line.startsWith('orchestration dispatch-show')) {
        const task = args[3]
        const live = task === 'task_live'
        return { dispatch: { id: task.replace('task', 'ctx'), run_id: 'run_1', creator_orca_session_id: id(1), completed_at: live && o.workerState === 'ready' ? null : live ? '2027-01-15 08:00:00' : '2026-12-13 12:01:22' } }
      }
      if (line.startsWith('orchestration task-list')) return { tasks: [{ id: 'task_live', title: 'Fix the cart total' }] }
      throw new Error(`unexpected: ${line}`)
    }
  }
  return o
}
const reader = (o: ReturnType<typeof fakeOrca>) => createReader({ run: o.run, workspaces: async () => [], now: () => o.now })

test('every bot is read, items page by page, and the worker gets its task title', async () => {
  const o = fakeOrca()
  const board = await reader(o).read()
  assert.equal(board.bots.length, 16)
  assert.equal(o.count('bot chats'), 16)
  assert.equal(o.count('bot item list'), 17)
  const items = board.bots.find((b) => b.name === 'Bot 1')!.chats[0].items
  assert.deepEqual(items.map((i) => i.number).sort(), [1, 2])
  assert.equal(items.find((i) => i.number === 1)!.workers[0].title, 'Fix the cart total')
  assert.deepEqual(board.errors, [])
})

test('a quiet refresh costs three calls once old workers are known; old copies are spread out', async () => {
  const o = fakeOrca()
  const r = reader(o)
  await r.read()
  assert.equal(o.count('orchestration dispatch-show'), LOOKUPS_PER_ROUND)
  for (let i = 0; i < 3; i++) await r.read()
  assert.equal(o.count('orchestration dispatch-show'), 41)
  o.calls.length = 0
  o.now += 3000
  await r.read()
  assert.deepEqual([...o.calls].sort(), ['agent list', 'orchestration worker-list --limit 100', 'orchestration worker-list --terminal-state active --limit 100'])
  // Three seconds a round for two minutes, as an open panel asks.
  o.calls.length = 0
  let most = 0
  for (let i = 0; i < 40; i++) {
    const before = o.calls.length
    o.now += 3000
    await r.read()
    most = Math.max(most, o.calls.length - before)
  }
  assert.ok(most <= OLD_READS_PER_ROUND + 7, `at most ${most} in one round`)
  assert.ok(o.calls.length / 40 < 9, `${o.calls.length / 40} a round on average`)
})

test('a bot whose chat changes state is read again at once', async () => {
  const o = fakeOrca()
  const r = reader(o)
  await r.read()
  o.calls.length = 0
  o.state = 'working'
  o.now += 3000
  const board = await r.read()
  assert.equal(o.count('bot chats --bot Bot 1 '), 1)
  assert.equal(o.count('bot chats'), 1)
  assert.equal(board.bots.find((b) => b.name === 'Bot 1')!.status, 'working')
})

test('a worker is looked up again when its state changes', async () => {
  const o = fakeOrca()
  const r = reader(o)
  for (let i = 0; i < 4; i++) await r.read()
  o.calls.length = 0
  o.workerState = 'succeeded'
  o.now += 3000
  await r.read()
  assert.equal(o.count('orchestration dispatch-show --task task_live'), 1)
})

test('a failing source keeps its last answer and is named once', async () => {
  const o = fakeOrca()
  const r = reader(o)
  await r.read()
  for (const f of ['bot', 'agent', 'orchestration']) o.fail.add(f)
  o.now += 120_000
  const board = await r.read()
  assert.equal(board.bots.length, 16)
  assert.equal(board.bots.find((b) => b.name === 'Bot 1')!.chats[0].items[0].workers.length, 1)
  assert.equal(new Set(board.errors).size, board.errors.length)
  assert.ok(board.errors.length > 0)
})

test('an item keeps its question, what it waits for, and only its worker links', () => {
  const picked = pickItem({
    number: 3, uid: 'u', title: 'Ship?', status: 'needs_you', chat: null,
    question: { text: 'Long background', decisions: [{ question: 'Today?' }, { question: 'Which photo?' }] },
    links: [{ kind: 'url', ref: 'https://example.com' }, { kind: 'dispatch', ref: 'ctx_1', state: 'working' }]
  })!
  assert.equal(picked.question, 'Today? (+1 more)')
  assert.deepEqual(picked.links.map((l) => l.ref), ['ctx_1'])
  assert.equal(pickItem({ number: 4, status: 'needs_you', question: { text: 'Go?' } })!.question, 'Go?')
  assert.equal(pickItem({ title: 'no number' }), null)
})

test('only the listed commands may run', () => {
  assert.ok(isAllowed(['bot', 'item', 'list', '--bot', 'x']))
  for (const args of [['bot', 'item', 'set'], ['terminal', 'close'], ['agent', 'send'], ['bot', 'chats', 'close'], ['bot', 'chats']]) {
    assert.ok(!isAllowed(args), args.join(' '))
  }
})

test('the CLI runs without a chat identity, and Windows keeps its Path untouched', () => {
  const mac = cliEnv({ PATH: '/x', ORCA_TERMINAL_HANDLE: 't', ORCA_USER_DATA_PATH: '/d' }, false)
  assert.equal(mac.ORCA_TERMINAL_HANDLE, undefined)
  assert.equal(mac.ORCA_USER_DATA_PATH, '/d')
  assert.ok(mac.PATH!.startsWith('/x:/usr/bin'))
  assert.deepEqual(cliEnv({ Path: 'C:\\a;C:\\b' }, true), { Path: 'C:\\a;C:\\b' })
})

test('times and mascots', () => {
  assert.equal(parseTime('2026-12-13 12:01:22'), Date.UTC(2026, 11, 13, 12, 1, 22))
  assert.equal(parseTime(null), null)
  const files = ['M1-cut-CvGk81fy.webp', 'M1-rim-BEEC6PM6.webp', 'M1-sDbSwTCj.svg', 'M1-Rn-rG_Np.webp', 'M10-x.webp']
  assert.equal(mascotFileFor('M1', files), 'M1-Rn-rG_Np.webp')
  assert.equal(mascotFileFor('../x', files), null)
})
