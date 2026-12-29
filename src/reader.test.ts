import { assert, test } from 'orca/testing'
import { mascotFileFor } from './avatars'
import { cliEnv, isAllowed, readOutput, type OrcaError } from './cli'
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
const reader = (o: ReturnType<typeof fakeOrca>) => createReader({ run: (args) => o.run(args), workspaces: async () => [], now: () => o.now })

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

test('an item stays under the chat that started its worker while Orca does not answer', async () => {
  const o = fakeOrca()
  const run = o.run
  let starter = id(40)
  o.run = async (args) => {
    const line = args.join(' ')
    const r = await run(args)
    if (line === 'bot chats --bot Bot 1 --all') r.chats.push({ id: id(40), title: 'Cart' })
    if (line.startsWith('orchestration dispatch-show') && args[3] === 'task_live') Object.assign(r.dispatch, { creator_orca_session_id: starter, dispatched_at: '2027-01-15 07:00:00' })
    return r
  }
  const r = reader(o)
  const under = async () => (await r.read()).bots.find((b) => b.name === 'Bot 1')!.chats.find((c) => c.items.some((i) => i.number === 1))!.id
  assert.equal(await under(), id(40))
  o.workerState = 'succeeded'
  for (const down of ['orchestration dispatch-show', 'orchestration', 'bot chats', 'bot item', 'agent list']) {
    o.fail = new Set([down])
    o.now += 61_000
    assert.equal(await under(), id(40), down)
  }
  o.fail.clear()
  o.now += 61_000
  assert.equal(await under(), id(40))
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

test('a follow-up task gets its own title at once, not a minute later', async () => {
  const o = fakeOrca()
  const r = reader(o)
  await r.read()
  const run = o.run
  o.run = async (args) => {
    if (args[1] === 'worker-list') {
      const row = { liveness: 'live', state: 'ready' }
      return { workers: [{ ...row, dispatchId: 'ctx_next', taskId: 'task_next' }, { ...row, dispatchId: 'ctx_live', taskId: 'task_live', state: 'succeeded', liveness: 'exited' }] }
    }
    if (args[3] === 'task_next') {
      return { dispatch: { id: 'ctx_next', run_id: 'run_1', assignee_orca_session_id: id(90), follow_up_of_dispatch_id: 'ctx_live', dispatched_at: '2027-01-15 08:00:00' } }
    }
    if (args[1] === 'task-list') return { tasks: [{ id: 'task_next', title: 'Then the coupons' }] }
    return run(args)
  }
  o.now += 3000
  const board = await r.read()
  const item = board.bots.find((b) => b.name === 'Bot 1')!.chats[0].items.find((i) => i.number === 1)!
  assert.deepEqual(item.workers.map((w) => w.title), ['Then the coupons'])
})

test('figures are read once at a time, shared for a few seconds, and a failed read is tried again', async () => {
  const o = fakeOrca()
  const r = reader(o)
  await assert.rejects(r.readUsage())
  await r.read()
  const run = o.run
  const reading = { host: { cpuCoreCount: 4 }, worktrees: [{ worktreeId: 'folder:0', chats: [{ agentSessionId: id(1), cpu: 40, memory: 5 }], sessions: [] }] }
  let reads = 0
  let down = false
  o.run = async (args) => {
    if (args[0] !== 'diagnostics') return run(args)
    assert.ok(isAllowed(args))
    reads++
    if (down) throw new Error('down')
    return reading
  }
  const [a, b] = await Promise.all([r.readUsage(), r.readUsage()])
  assert.deepEqual([a['Bot 1'].cpu, b['Bot 1'].cpu, reads], [10, 10, 1])
  await r.readUsage()
  assert.equal(reads, 1)
  o.now += 10_000
  down = true
  await assert.rejects(r.readUsage())
  assert.equal((await r.read()).bots.length, 16)
  // Not again at once.
  await assert.rejects(r.readUsage())
  assert.equal(reads, 2)
  o.now += 10_000
  down = false
  await Promise.all([r.readUsage(), r.readUsage()])
  assert.equal(reads, 3)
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

test('only the listed commands may run, word for word', () => {
  const uid = id(1)
  const send = ['agent', 'send', '--id', `orca_session_id:${uid}`]
  for (const args of [
    // A Chinese bot name with a space.
    ['bot', 'item', 'list', '--bot', '\u5ba2\u670d 1', '--limit', '100'],
    ['bot', 'item', 'show', uid],
    ['bot', 'item', 'show', uid, '--after', 'e41'],
    [...send, '--text=Yes & "no" %PATH%\n(Answer)'],
    [...send, '--text=Yes', '--retry-request', uid]
  ]) assert.ok(isAllowed(args), args.join(' '))
  for (const args of [
    ['bot', 'item', 'set', uid],
    ['bot', 'item', 'list', '--bot', '--all', '--limit', '100'],
    ['bot', 'item', 'show', '--all'],
    ['terminal', 'close'],
    ['bot', 'chats'],
    ['bot', 'chats', '--bot', 'x', '--all', '--on', 'y'],
    [...send, 'Yes'],
    [...send, '--text=/clear'],
    [...send, '--text=Yes', '--now'],
    ['agent', 'send', '--id', 'x', '--text=Yes']
  ]) assert.ok(!isAllowed(args), args.join(' '))
})

test('a failed command says whether a send can have happened, and never repeats the text', () => {
  const failure = (error: any, out: unknown) => {
    try {
      readOutput('agent send', error, typeof out === 'string' ? out : JSON.stringify(out))
    } catch (e) {
      return e as OrcaError
    }
    throw new Error('it did not fail')
  }
  const of = (e: OrcaError) => [e.unsent, e.requestId]
  assert.deepEqual(of(failure({ code: 'ENOENT' }, '')), [true, null])
  const killed = failure({ killed: true, message: 'Command failed: orca agent send --text=secret' }, '')
  assert.deepEqual(of(killed), [false, null])
  assert.ok(!killed.message.includes('secret'))
  assert.deepEqual(of(failure({ code: 1 }, { ok: false, error: { code: 'agent_unavailable', message: 'gone' } })), [true, null])
  assert.deepEqual(of(failure({ code: 1 }, { ok: false, error: { code: 'runtime_timeout', data: { orchestrationRequestId: id(5) } } })), [false, id(5)])
  assert.deepEqual(of(failure({ code: 1 }, { ok: false, error: { code: 'x', data: { orchestrationRequestId: id(5), requestSent: false } } })), [true, null])
  assert.deepEqual(readOutput('x', null, '{"ok":true,"result":{"a":1}}'), { a: 1 })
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

test('an old worker is asked for its title only for an item in Needs you', async () => {
  for (const status of ['needs_you', 'in_progress']) {
    const o = fakeOrca()
    const run = async (args: string[]) => {
      const out = await o.run(args)
      if (args[1] === 'item') for (const row of out.items) Object.assign(row, { status, links: [{ kind: 'dispatch', ref: 'ctx_0', state: 'completed' }] })
      if (args[1] === 'task-list') out.tasks.push({ id: 'task_0', title: 'Old work' })
      return out
    }
    o.workerState = 'succeeded'
    o.now += 24 * 3600_000 * 60
    const r = createReader({ run: run as any, workspaces: async () => [], now: () => o.now })
    for (let i = 0; i < 4; i++) {
      await r.read()
      o.now += 3000
    }
    assert.equal(o.count('orchestration task-list'), status === 'needs_you' ? 1 : 0, status)
  }
})
