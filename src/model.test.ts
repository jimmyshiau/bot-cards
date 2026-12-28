import { assert, test } from 'orca/testing'
import {
  buildBoard,
  pathKey,
  sessionIdOfPane,
  type BoardInputs,
  type RawAgent,
  type RawChat,
  type RawItem,
  type RawWorker
} from './model'
import type { Board } from './protocol'
import { countStatuses, mergePrefs, visibleBots } from './view'

const NOW = 1_800_000_000_000
const MIN = 60_000
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ago = (min: number) => NOW - min * MIN

const chat = (n: number, extra: Partial<RawChat> = {}): RawChat => ({ id: id(n), title: `Chat ${n}`, lastActivityAt: ago(300 + n), ...extra })
const pane = (n: number, bot: string, extra: Partial<RawAgent> = {}): RawAgent => ({
  orcaSessionId: id(n),
  kind: 'chat',
  state: 'done',
  worktreeId: `folder:${bot}`,
  workspace: bot,
  updatedAt: ago(300 + n),
  ...extra
})
/** An agent in the shop repository's "cart" worktree unless told otherwise. */
const agent = (n: number, extra: Partial<RawAgent> = {}): RawAgent => ({
  orcaSessionId: id(n),
  state: 'working',
  worktreeId: 'repo::/w/cart',
  title: `Agent ${n}`,
  updatedAt: ago(1),
  ...extra
})
const worker = (n: number, extra: Partial<RawWorker> = {}): RawWorker => ({
  dispatchId: `ctx_${n}`,
  state: 'ready',
  liveness: 'live',
  worktreeId: 'repo::/w/cart',
  title: `Task ${n}`,
  startedAt: ago(20),
  ...extra
})
const item = (n: number, status: string, extra: Partial<RawItem> = {}): RawItem => ({
  uid: `uid-${n}`,
  number: n,
  title: `Item ${n}`,
  status,
  question: null,
  questionEvent: null,
  waitFor: null,
  chatId: id(1),
  lastActivityAt: ago(10 + n),
  links: [],
  ...extra
})
const link = (n: number, state: string | null = null) => ({ ref: `ctx_${n}`, state, name: null })

/** Two bots, Ada (chats 1 Home, 2, 3 closed) and Bo (chat 20 Home), all idle. */
function build(over: Partial<BoardInputs> = {}): Board {
  return buildBoard({
    now: NOW,
    bots: [
      { id: 'ada', name: 'Ada' },
      { id: 'bo', name: 'Bo' }
    ],
    chatsByBot: { Ada: [chat(1, { home: true }), chat(2), chat(3, { closed: true })], Bo: [chat(20, { home: true })] },
    itemsByBot: {},
    agents: [pane(1, 'Ada'), pane(2, 'Ada'), pane(20, 'Bo')],
    workspaces: [
      { id: 'folder:Ada', kind: 'folder', name: 'Ada', path: '/b/ada' },
      { id: 'folder:Bo', kind: 'folder', name: 'Bo', path: '/b/bo' },
      { id: 'ws-cart', kind: 'worktree', name: 'cart', project: 'shop', path: '/w/cart' }
    ],
    workers: [],
    outcomes: {},
    errors: [],
    ...over
  })
}
const panes = [pane(1, 'Ada'), pane(2, 'Ada'), pane(20, 'Bo')]
const chatOf = (b: Board, n: number) => b.bots.flatMap((x) => x.chats).find((c) => c.id === id(n))
const workerIds = (b: Board) =>
  b.bots.flatMap((x) => x.chats).flatMap((c) => [...c.workers, ...c.items.flatMap((i) => i.workers)]).map((w) => w.id).sort()
const total = (b: Board) => Object.values(countStatuses(b)).reduce((a, n) => a + n, 0)

test('a worker sits under the item that links it, and nowhere else', () => {
  const b = build({
    itemsByBot: { Ada: [item(1, 'in_progress'), item(2, 'in_progress', { links: [link(1)] })] },
    agents: [...panes, agent(50)],
    workers: [worker(1, { creatorSessionId: id(1), assigneeSessionId: id(50) })]
  })
  const home = chatOf(b, 1)!
  assert.deepEqual(home.items.map((i) => [i.number, i.workers.map((w) => w.title)]), [[1, []], [2, ['Task 1']]])
  assert.deepEqual(workerIds(b), ['ctx_1'])
  const card = home.items[1].workers[0]
  assert.equal(card.workspace, 'cart')
  assert.deepEqual(card.open, { kind: 'workspace', workspaceId: 'ws-cart' })
})

/** Which chat of Ada has item 1, and what its button opens. */
const placeOf = (b: Board) => {
  const found = b.bots.flatMap((x) => x.chats).filter((c) => c.items.some((i) => i.number === 1))
  assert.equal(found.length, 1)
  const card = found[0].items.find((i) => i.number === 1)!
  return { chat: found[0].id, opens: card.open?.kind === 'bot-chat' ? card.open.chatId : null, madeIn: card.madeIn, card }
}

test('an item goes under the chat that started its newest worker, with its workers, status and button', () => {
  const b = build({
    itemsByBot: { Ada: [item(1, 'in_progress', { links: [link(1), link(2), link(3, 'completed')] })] },
    workers: [
      worker(2, { creatorSessionId: id(2), startedAt: ago(5) }),
      worker(1, { creatorSessionId: id(1), startedAt: ago(90) }),
      worker(3, { creatorSessionId: id(1), startedAt: ago(200), completedAt: ago(190), state: 'succeeded', liveness: 'exited' })
    ]
  })
  const { chat, opens, madeIn, card } = placeOf(b)
  assert.deepEqual([chat, opens, madeIn], [id(2), id(2), 'Home'])
  assert.deepEqual([card.workers.length, card.finished, card.status], [2, 1, 'working'])
  assert.deepEqual([chatOf(b, 2)!.status, chatOf(b, 1)!.status, chatOf(b, 1)!.items.length], ['working', 'idle', 0])
  assert.deepEqual(chatOf(b, 1)!.workers, [])
})

test('the starter is followed up through a worker, and a worker started for the item counts too', () => {
  const agents = [...panes, agent(50)]
  const top = worker(1, { creatorSessionId: id(2), assigneeSessionId: id(50), startedAt: ago(30) })
  const below = worker(2, { creatorSessionId: id(50), creatorDispatchId: 'ctx_1', startedAt: ago(5) })
  assert.equal(placeOf(build({ agents, itemsByBot: { Ada: [item(1, 'in_progress', { links: [link(2)] })] }, workers: [below, top] })).chat, id(2))
  const started = worker(3, { creatorSessionId: id(2), originItemUid: 'uid-1' })
  assert.equal(placeOf(build({ itemsByBot: { Ada: [item(1, 'in_progress')] }, workers: [started] })).chat, id(2))
})

test('without an open chat of the bot that started the newest worker, an item stays under its own', () => {
  const place = (over: Partial<RawWorker> | null, more: Partial<BoardInputs> = {}) =>
    placeOf(build({ itemsByBot: { Ada: [item(1, 'in_progress', { links: [link(1), link(2)] })] }, workers: over ? [worker(1, { startedAt: ago(5), ...over }), worker(2, { creatorSessionId: id(2), startedAt: ago(50) })] : [], ...more }))
  const own = (p: ReturnType<typeof placeOf>) => assert.deepEqual([p.chat, p.opens, p.madeIn], [id(1), id(1), null])
  own(place(null))
  // Not known, closed, another bot's, and not listed: the older worker does not decide then.
  own(place({ creatorSessionId: null }))
  own(place({ creatorSessionId: id(99) }))
  own(place({ creatorSessionId: id(3) }))
  own(place({ creatorSessionId: id(20) }))
  own(place({ creatorSessionId: id(77) }, { agents: [...panes, pane(77, 'Ada')] }))
})

test('a worker that is not looked up yet moves nothing', () => {
  const known = worker(1, { creatorSessionId: id(2), startedAt: ago(50) })
  const place = (...workers: RawWorker[]) =>
    placeOf(build({ itemsByBot: { Ada: [item(1, 'in_progress', { links: [link(1), link(2), link(3)] })] }, workers })).chat
  const pending: RawWorker = { dispatchId: 'ctx_2', state: 'ready', liveness: 'live', worktreeId: 'repo::/w/cart' }
  assert.equal(place(pending), id(1))
  assert.equal(place(pending, known), id(2))
  // Its own starter is a worker that is not looked up yet.
  assert.equal(place(worker(3, { creatorDispatchId: 'ctx_2', creatorSessionId: null, startedAt: ago(3) }), pending, known), id(2))
  assert.equal(place({ ...pending, creatorSessionId: id(1), startedAt: ago(1) }, known), id(1))
})

test('a question puts its item under the chat that asked it, before any worker', () => {
  const place = (askedBy: string | null, status = 'needs_you', chatId: string | null = id(1)) =>
    placeOf(
      build({
        chatsByBot: { Ada: [chat(1, { home: true }), chat(2), chat(3, { closed: true }), chat(4)], Bo: [chat(20, { home: true })] },
        itemsByBot: { Ada: [item(1, status, { chatId, chatTitle: 'Old plans', askedBy, question: 'Which one?', questionEvent: 'e9', links: [link(1)] })] },
        workers: [worker(1, { creatorSessionId: id(4) })]
      })
    )
  assert.deepEqual([place(id(2)).chat, place(id(2)).opens, place(id(2)).madeIn], [id(2), id(2), 'Home'])
  assert.equal(place(id(1)).chat, id(1))
  // Closed, another bot's, or not said: the worker decides.
  for (const askedBy of [id(3), id(20), id(99), null]) assert.equal(place(askedBy).chat, id(4))
  assert.equal(place(id(2), 'in_progress').chat, id(4))
  // The chat that made it is gone: Orca still has its name.
  assert.deepEqual([place(id(2), 'needs_you', id(99)).opens, place(id(2), 'needs_you', id(99)).madeIn], [id(2), 'Old plans'])
})

test('a question folds by the messages of the chat its item is under', () => {
  const since = (n: number) => ({ [id(n)]: { at: ago(1), replying: false } })
  const fold = (n: number) =>
    placeOf(build({ itemsByBot: { Ada: [item(1, 'needs_you', { askedBy: id(2), question: 'Which one?', questionEvent: 'e9' })] }, since: since(n) })).card.since
  assert.equal(fold(1), null)
  assert.deepEqual(fold(2), { at: ago(1), replying: false })
})

test('an item under another chat counts once, and the filters go by that chat', () => {
  const make = (creator: number) =>
    build({
      itemsByBot: { Ada: [item(1, 'waiting', { links: [link(1)] })] },
      workers: [worker(1, { creatorSessionId: id(creator), state: 'succeeded', liveness: 'exited', completedAt: ago(5) })]
    })
  for (const n of [1, 2]) {
    const b = make(n)
    assert.equal(countStatuses(b).waiting, 1)
    assert.deepEqual(visibleBots(b, { ...mergePrefs(null), filters: ['waiting'] }).flatMap((x) => x.chats).map((c) => [c.id, c.items.length]), [[id(n), 1]])
    assert.deepEqual(visibleBots(b, { ...mergePrefs(null), filters: ['done'] }).flatMap((x) => x.chats).map((c) => c.id), [id(n)])
  }
})

test('a worker two items link shows once, under the one in progress', () => {
  const b = build({
    itemsByBot: { Ada: [item(1, 'waiting', { links: [link(1)] }), item(2, 'in_progress', { links: [link(1)] })] },
    workers: [worker(1, { creatorSessionId: id(1) })]
  })
  assert.deepEqual(chatOf(b, 1)!.items.map((i) => [i.number, i.workers.length]), [[1, 0], [2, 1]])
})

test('a waiting item can have a worker at work, and then shows with Waiting off', () => {
  const b = build({
    itemsByBot: { Ada: [item(1, 'waiting', { links: [link(1)] }), item(2, 'planned')] },
    agents: [pane(1, 'Ada')],
    workers: [worker(1, { creatorSessionId: id(1) })]
  })
  const chat = chatOf(b, 1)!
  const worked = chat.items.find((i) => i.number === 1)!
  assert.deepEqual([worked.status, worked.workers.length], ['waiting', 1])
  const status = worked.workers[0].status
  assert.equal(chat.status, status)
  const seen = visibleBots(b, { ...mergePrefs(null), filters: [status] })[0].chats[0].inside
  assert.deepEqual(seen.map((x) => x.item?.number), [1])
})

test('a worker started for an item goes there before the item links it', () => {
  const b = build({
    itemsByBot: { Ada: [item(4, 'in_progress')] },
    workers: [worker(1, { creatorSessionId: id(2), originItemUid: 'uid-4' })]
  })
  assert.equal(chatOf(b, 2)!.items[0].workers.length, 1)
})

test('a worker with no item sits right under the chat that started it', () => {
  const b = build({
    itemsByBot: { Ada: [item(1, 'planned', { chatId: id(2) })] },
    workers: [worker(1, { creatorSessionId: id(2) })]
  })
  const c = chatOf(b, 2)!
  assert.deepEqual(c.workers.map((w) => w.id), ['ctx_1'])
  assert.deepEqual(c.items[0].workers, [])
  assert.equal(c.status, 'working')
})

test('a worker in a shared workspace follows only its own agent', () => {
  const b = build({
    agents: [...panes, agent(51, { state: 'blocked' }), agent(50), agent(52, { orcaSessionId: null, paneKey: 'tab:leaf', state: 'blocked' })],
    workers: [worker(1, { creatorSessionId: id(1), assigneeSessionId: id(50) })]
  })
  assert.deepEqual(chatOf(b, 1)!.workers.map((w) => w.status), ['working'])
  assert.deepEqual(workerIds(b), ['ctx_1'])
})

test('a terminal worker is matched by its pane', () => {
  const b = build({
    agents: [...panes, agent(52, { orcaSessionId: null, paneKey: 'tab:leaf', state: 'blocked' })],
    workers: [worker(1, { creatorSessionId: id(1), assigneePaneKey: 'tab:leaf' })]
  })
  assert.equal(chatOf(b, 1)!.workers[0].status, 'needs-you')
})

test('a worker started by a worker goes under the same chat, not deeper', () => {
  const b = build({
    itemsByBot: { Ada: [item(1, 'in_progress', { links: [link(1)] })] },
    agents: [...panes, agent(50), agent(51), agent(52)],
    workers: [
      worker(3, { creatorDispatchId: 'ctx_2', assigneeSessionId: id(52) }),
      worker(2, { creatorSessionId: id(50), assigneeSessionId: id(51) }),
      worker(1, { creatorSessionId: id(1), assigneeSessionId: id(50) })
    ]
  })
  const home = chatOf(b, 1)!
  assert.deepEqual(home.items[0].workers.map((w) => w.id), ['ctx_1'])
  assert.deepEqual(home.workers.map((w) => w.id).sort(), ['ctx_2', 'ctx_3'])
})

test('who started whom is followed through workers Orca no longer lists', () => {
  const b = build({
    workers: [worker(2, { creatorSessionId: id(50) })],
    lineage: [worker(1, { creatorSessionId: id(2), assigneeSessionId: id(50) })]
  })
  assert.equal(chatOf(b, 2)!.workers.length, 1)
})

test('workers that name each other do not loop', () => {
  const b = build({
    workers: [worker(1, { creatorDispatchId: 'ctx_2' }), worker(2, { creatorDispatchId: 'ctx_1' })]
  })
  assert.deepEqual(workerIds(b), [])
})

test('a closed chat stays while its worker runs, and goes when nothing is left', () => {
  const running = build({ workers: [worker(1, { creatorSessionId: id(3) })] })
  assert.equal(chatOf(running, 3)!.status, 'working')
  const old = build({ workers: [worker(1, { creatorSessionId: id(3), state: 'succeeded', liveness: 'exited', completedAt: ago(90) })] })
  assert.equal(chatOf(old, 3), undefined)
})

test('waiting and planned items count as Waiting and keep their own word', () => {
  const b = build({
    itemsByBot: { Ada: [item(1, 'waiting', { waitFor: 'Sam looks at it at 10:00' }), item(2, 'planned')] }
  })
  const home = chatOf(b, 1)!
  assert.deepEqual(home.items.map((i) => [i.status, i.word, i.note]), [['waiting', 'Waiting', 'Sam looks at it at 10:00'], ['waiting', 'Planned', null]])
  assert.equal(home.status, 'waiting')
  assert.deepEqual([countStatuses(b).waiting, countStatuses(b).idle], [2, 2])
})

test('an item in progress is Working only with a live worker or a replying chat', () => {
  const one = (over: Partial<BoardInputs>) => chatOf(build({ itemsByBot: { Ada: [item(1, 'in_progress', { links: [link(1)] })] }, ...over }), 1)!.items[0]
  assert.equal(one({}).status, 'idle')
  assert.equal(one({}).word, 'In progress')
  assert.equal(one({ workers: [worker(1)] }).status, 'working')
  assert.equal(one({ workers: [worker(1, { state: 'succeeded', liveness: 'exited', completedAt: ago(5) })] }).status, 'idle')
  assert.equal(one({ agents: [pane(1, 'Ada', { state: 'working' })] }).status, 'working')
})

test('an item that needs you wins over a running worker', () => {
  const b = build({
    itemsByBot: { Ada: [item(1, 'needs_you', { question: 'Ship it?' })] },
    workers: [worker(1, { creatorSessionId: id(1) })]
  })
  assert.equal(chatOf(b, 1)!.status, 'needs-you')
  assert.equal(chatOf(b, 1)!.items[0].note, 'Ship it?')
  assert.equal(b.bots.find((x) => x.name === 'Ada')!.status, 'needs-you')
})

test('only an open question can be answered on its card', () => {
  const b = build({ itemsByBot: { Ada: [item(1, 'needs_you', { questionEvent: 'e9' }), item(2, 'needs_you'), item(3, 'waiting', { questionEvent: 'e8' })] } })
  assert.deepEqual(chatOf(b, 1)!.items.map((i) => i.ask), [{ uid: 'uid-1', event: 'e9' }, null, null])
})

test('Waiting is weaker than Done and stronger than Idle, for a chat', () => {
  const home = (at: number, extra: RawItem[] = []) =>
    chatOf(build({ agents: [pane(1, 'Ada', { updatedAt: ago(at) })], chatsByBot: { Ada: [chat(1, { home: true })] }, itemsByBot: { Ada: [item(1, 'waiting'), ...extra] } }), 1)!.status
  assert.equal(home(5), 'done')
  assert.equal(home(50), 'waiting')
  assert.equal(home(50, [item(2, 'in_progress')]), 'waiting')
  assert.equal(home(5, [item(2, 'needs_you')]), 'needs-you')
})

test('every open item has a place: chat without a tab, closed chat, no chat, a chat nobody lists', () => {
  const rows = [
    item(1, 'waiting', { chatId: id(2) }),
    item(2, 'planned', { chatId: id(3) }),
    item(3, 'planned', { chatId: null }),
    item(4, 'waiting', { chatId: id(99) }),
    item(5, 'in_progress', { chatId: id(3) })
  ]
  const placed = (b: Board) => b.bots.flatMap((x) => x.chats).flatMap((c) => c.items.map((i) => [i.number, c.id])).sort()
  const b = build({ agents: [], itemsByBot: { Ada: rows } })
  assert.deepEqual(placed(b), [[1, id(2)], [2, id(3)], [3, id(1)], [4, id(1)], [5, id(3)]])
  assert.equal(countStatuses(b).waiting, 4)
  // A bot whose chats could not be read, or that has none.
  const none = build({ agents: [], chatsByBot: {}, itemsByBot: { Ada: rows, Bo: [item(1, 'planned', { chatId: null })] } })
  assert.equal(placed(none).length, 6)
  assert.equal(countStatuses(none).waiting, 5)
})

test('what an item waits for is kept whole for the tooltip', () => {
  const waitFor = 'Sam '.repeat(300).trim()
  assert.equal(chatOf(build({ itemsByBot: { Ada: [item(1, 'waiting', { waitFor })] } }), 1)!.items[0].note, waitFor)
})

test('an item with no listed chat goes to Home, or still shows when there is none', () => {
  const b = build({ itemsByBot: { Ada: [item(1, 'planned', { chatId: null }), item(2, 'planned', { chatId: id(999) })] } })
  assert.equal(chatOf(b, 1)!.items.length, 2)
  const bare = build({ chatsByBot: {}, agents: [], itemsByBot: { Bo: [item(3, 'planned', { chatId: null })] } })
  assert.equal(bare.bots.find((x) => x.name === 'Bo')!.chats[0].items.length, 1)
})

test('counts take bot chats once, never the cards inside or an agent of your own', () => {
  const b = build({
    itemsByBot: { Ada: [item(1, 'needs_you'), item(2, 'in_progress', { links: [link(1)] })] },
    agents: [...panes, agent(50), agent(51), agent(60)],
    workers: [
      worker(1, { creatorSessionId: id(1), assigneeSessionId: id(50) }),
      worker(2, { creatorSessionId: id(2), assigneeSessionId: id(51) })
    ]
  })
  assert.deepEqual(countStatuses(b), { working: 1, 'needs-you': 1, done: 0, waiting: 0, idle: 1, failed: 0 })
  assert.equal(total(b), 3)
})

test('the board itself goes by newest chat activity, closed chats too; the panel puts status first', () => {
  const chatsByBot = { Ada: [chat(1, { home: true, lastActivityAt: ago(50) })], Bo: [chat(20, { home: true, lastActivityAt: ago(900) })] }
  const quiet = { agents: [], itemsByBot: { Bo: [item(1, 'needs_you', { chatId: id(20), lastActivityAt: ago(1) })] } }
  assert.deepEqual(build({ ...quiet, chatsByBot }).bots.map((x) => x.name), ['Ada', 'Bo'])
  chatsByBot.Bo.push(chat(21, { closed: true, lastActivityAt: ago(5) }))
  assert.deepEqual(build({ ...quiet, chatsByBot }).bots.map((x) => x.name), ['Bo', 'Ada'])
})

test('a finished worker keeps its card for 30 minutes, then only counts', () => {
  const at = (min: number) =>
    chatOf(build({ workers: [worker(1, { creatorSessionId: id(1), state: 'succeeded', liveness: 'exited', completedAt: ago(min) })] }), 1)!
  assert.equal(at(29).workers[0].status, 'done')
  assert.equal(at(29).status, 'done')
  assert.deepEqual([at(31).workers.length, at(31).finished, at(31).status], [0, 1, 'idle'])
})

test('a failed worker reads Failed, a stopped one Idle', () => {
  const as = (state: string) => chatOf(build({ workers: [worker(1, { creatorSessionId: id(1), state, liveness: 'exited', completedAt: ago(3) })] }), 1)!
  assert.equal(as('failed').status, 'failed')
  assert.deepEqual([as('stopped').status, as('stopped').workers[0].word], ['idle', 'Stopped'])
})

test('links to workers Orca no longer lists count as finished on their item', () => {
  const b = build({ itemsByBot: { Ada: [item(1, 'in_progress', { links: [link(7, 'completed'), link(8, 'stopped'), link(9, 'working')] })] } })
  const card = chatOf(b, 1)!.items[0]
  assert.deepEqual([card.finished, card.workers.length, card.status], [2, 1, 'working'])
})

test('a finished worker someone goes on with is live again, and is not counted for its older task', () => {
  const b = build({
    agents: [...panes, agent(50)],
    workers: [
      worker(2, { creatorSessionId: id(1), assigneeSessionId: id(50), state: 'succeeded', liveness: 'exited', completedAt: ago(60) }),
      worker(1, { creatorSessionId: id(1), assigneeSessionId: id(50), state: 'succeeded', liveness: 'exited', completedAt: ago(200) })
    ]
  })
  const home = chatOf(b, 1)!
  assert.deepEqual(home.workers.map((w) => [w.id, w.status]), [['ctx_2', 'working']])
  assert.equal(home.finished, 0)
})

/** One worker given three tasks for item 1: only the first two are linked to it. */
function followUps(newest: Partial<RawWorker>, agents: RawAgent[] = panes): Board {
  const task = (n: number, extra: Partial<RawWorker>) =>
    worker(n, { creatorSessionId: id(1), assigneeSessionId: id(50), assigneePaneKey: 'p:50', state: 'succeeded', liveness: 'exited', followUpOf: n > 1 ? `ctx_${n - 1}` : null, ...extra })
  return build({
    agents,
    itemsByBot: { Ada: [item(1, 'in_progress', { links: [link(1), link(2)] })] },
    workers: [
      // Not in order: the start time decides which is newest.
      task(2, { startedAt: ago(28), completedAt: ago(22) }),
      task(3, { startedAt: ago(20), ...newest }),
      task(1, { startedAt: ago(40), completedAt: ago(29) })
    ]
  })
}

test('a worker with follow-up tasks is one card, about the newest', () => {
  const done = chatOf(followUps({ completedAt: ago(5) }), 1)!
  assert.deepEqual(done.items[0].workers.map((w) => [w.id, w.title, w.word, w.at]), [['ctx_3', 'Task 3', 'Done', ago(5)]])
  assert.deepEqual([done.items[0].finished, done.workers.length, done.finished], [0, 0, 0])
  const live = chatOf(followUps({ state: 'ready', liveness: 'live' }, [...panes, agent(50, { title: 'Task 1' })]), 1)!
  assert.deepEqual(live.items[0].workers.map((w) => [w.title, w.word]), [['Task 3', 'Working']])
})

test('a finished worker counts once however many tasks it had, listed by Orca or not', () => {
  const old = (n: number, extra: Partial<RawWorker> = {}) =>
    worker(n, { assigneeSessionId: id(50), state: 'succeeded', liveness: 'exited', startedAt: ago(200 - n), completedAt: ago(100 - n), ...extra })
  const b = build({
    itemsByBot: { Ada: [item(1, 'in_progress', { links: [link(1, 'completed'), link(2, 'completed'), link(3), link(8, 'completed')] })] },
    workers: [old(3, { followUpOf: 'ctx_2' })],
    // Task 2 only by who follows it up, task 1 by its session.
    lineage: [old(1)]
  })
  assert.equal(chatOf(b, 1)!.items[0].finished, 2)
})

test('a follow-up whose title is not known yet does not take the title of the first task', () => {
  const b = followUps({ state: 'ready', liveness: 'live', title: null }, [...panes, agent(50, { title: 'Task 1' })])
  assert.equal(chatOf(b, 1)!.items[0].workers[0].title, 'Follow-up task')
})

test('a follow-up done by another session is another worker', () => {
  const b = build({
    workers: [
      worker(2, { creatorSessionId: id(1), assigneeSessionId: id(51), followUpOf: 'ctx_1' }),
      worker(1, { creatorSessionId: id(1), assigneeSessionId: id(50) })
    ]
  })
  assert.deepEqual(workerIds(b), ['ctx_1', 'ctx_2'])
})

test('the last reply is shown without Markdown marks', () => {
  const b = build({ chatsByBot: { Ada: [chat(1, { lastSaid: '## Done\n- **Cart** uses `total()`, see [notes](https://example.com/n)' })] } })
  assert.equal(chatOf(b, 1)!.preview, 'Done Cart uses total(), see notes')
})

test('a live worker whose turn is over is Idle', () => {
  const b = build({
    agents: [...panes, agent(50, { state: 'done' })],
    workers: [worker(1, { creatorSessionId: id(1), assigneeSessionId: id(50) })]
  })
  assert.equal(chatOf(b, 1)!.workers[0].status, 'idle')
})

test('a worker whose bot cannot be found is not drawn or counted', () => {
  const b = build({ agents: [...panes, agent(50)], workers: [worker(1, { creatorSessionId: id(777), assigneeSessionId: id(50) }), worker(2, { creatorSessionId: id(777) })] })
  assert.deepEqual(workerIds(b), [])
  assert.equal(countStatuses(b).working, 0)
})

test('Done lasts 30 minutes after the turn, then Idle; a failed turn reads Failed', () => {
  const at = (min: number, outcomes = {}) => chatOf(build({ agents: [pane(20, 'Bo', { updatedAt: ago(min) })], outcomes }), 20)!.status
  assert.equal(at(29), 'done')
  assert.equal(at(31), 'idle')
  assert.equal(at(60, { [id(20)]: { outcome: 'failure', at: ago(60) } }), 'failed')
})

test('a pane in a bot home that bot chats has not listed yet stays with the bot', () => {
  const b = build({ agents: [...panes, pane(77, 'Ada', { state: 'working' })] })
  assert.equal(chatOf(b, 77)!.title, 'New chat')
})

test("Orca's own runs in a bot home are not chats, unless bot chats lists one of that name", () => {
  const plain = build()
  for (const title of ['Look around', 'Tidy-up']) {
    // At work, blocked and just done: none of it reaches the bot's status, its place or the counts.
    for (const state of ['working', 'blocked', 'done']) {
      const b = build({ agents: [...panes, pane(77, 'Bo', { title, state, updatedAt: ago(1) })] })
      assert.deepEqual(b, plain)
      assert.deepEqual(countStatuses(b), countStatuses(plain))
    }
    const listed = build({
      chatsByBot: { Ada: [chat(1, { home: true })], Bo: [chat(20, { home: true }), chat(77, { title })] },
      agents: [...panes, pane(77, 'Bo', { title, state: 'working' })]
    })
    assert.deepEqual([chatOf(listed, 77)!.title, chatOf(listed, 77)!.status, listed.bots.find((x) => x.name === 'Bo')!.status], [title, 'working', 'working'])
  }
  // Only the exact names.
  const near = build({ agents: [...panes, pane(77, 'Bo', { title: 'Look around the shop' })] })
  assert.equal(chatOf(near, 77)!.title, 'New chat')
})

const HOME = { kind: 'workspace', workspaceId: 'folder:Ada' }

test('a chat Orca does not list yet opens the workspace of the bot, and itself once it is listed', () => {
  const agents = [...panes, pane(77, 'Ada', { state: 'working' })]
  assert.deepEqual(chatOf(build({ agents }), 77)!.open, HOME)
  assert.equal(chatOf(build({ agents }), 77)!.talk.session, id(77))
  const chatsByBot = { Ada: [chat(1, { home: true }), chat(77)], Bo: [] }
  assert.deepEqual(chatOf(build({ agents, chatsByBot }), 77)!.open, { kind: 'bot-chat', bot: 'Ada', chatId: id(77) })
  // Without a workspace to open there is no button.
  assert.equal(chatOf(build({ agents, workspaces: [] }), 77)!.open, null)
})

test('a worker in the home of a bot has only its worker card, and so has what it started', () => {
  const b = build({
    agents: [...panes, pane(50, 'Ada', { state: 'working' }), pane(51, 'Ada', { kind: 'terminal', state: 'working', paneKey: 'tab:leaf' }), agent(52)],
    workers: [
      worker(1, { creatorSessionId: id(2), assigneeSessionId: id(50), worktreeId: 'folder:Ada' }),
      worker(2, { creatorSessionId: id(2), assigneePaneKey: 'tab:leaf', worktreeId: 'folder:Ada' }),
      worker(3, { creatorSessionId: id(50), creatorDispatchId: 'ctx_1', assigneeSessionId: id(52) })
    ]
  })
  assert.deepEqual(b.bots.find((x) => x.name === 'Ada')!.chats.map((c) => c.id).sort(), [id(1), id(2)])
  assert.deepEqual(chatOf(b, 2)!.workers.map((w) => w.id).sort(), ['ctx_1', 'ctx_2', 'ctx_3'])
  assert.deepEqual(chatOf(b, 2)!.workers.find((w) => w.id === 'ctx_1')!.open, HOME)
})

test('after a /clear the chat keeps its one card: its id stays, only its pane names the new session', () => {
  const cleared = pane(2, 'Ada', { paneKey: `structured-agent-session-${id(90)}:x`, updatedAt: ago(1) })
  const make = (over: Partial<RawAgent>, outcomes = {}) => build({ agents: [pane(1, 'Ada'), { ...cleared, ...over }, pane(20, 'Bo')], outcomes })
  const b = make({ state: 'working' })
  assert.equal(chatOf(b, 90), undefined)
  assert.deepEqual([chatOf(b, 2)!.status, chatOf(b, 2)!.open], ['working', { kind: 'bot-chat', bot: 'Ada', chatId: id(2) }])
  // Orca's event about a failed turn names the new session.
  assert.equal(chatOf(make({}, { [id(90)]: { outcome: 'failure', at: ago(1) } }), 2)!.status, 'failed')
  assert.equal(chatOf(make({}), 2)!.status, 'done')
})

test('an agent in a terminal in the home of a bot is no chat: it has its own name and opens the workspace', () => {
  const b = build({ agents: [...panes, pane(77, 'Ada', { kind: 'terminal', title: 'Tidy the notes' }), pane(78, 'Ada', { kind: 'terminal' })] })
  assert.deepEqual([chatOf(b, 77)!.title, chatOf(b, 77)!.open], ['Tidy the notes', HOME])
  assert.deepEqual([chatOf(b, 78)!.title, chatOf(b, 78)!.open], ['Terminal', HOME])
})

test('an item whose chat is gone sits under Home and opens the workspace; the others there open Home', () => {
  const b = build({ itemsByBot: { Ada: [item(1, 'waiting', { chatId: id(99) }), item(2, 'waiting', { chatId: null }), item(3, 'waiting')] } })
  const home = chatOf(b, 1)!
  const chatOpen = { kind: 'bot-chat', bot: 'Ada', chatId: id(1) }
  assert.deepEqual(home.items.map((i) => [i.number, i.open]), [[1, HOME], [2, chatOpen], [3, chatOpen]])
  assert.deepEqual(home.open, chatOpen)
})

test('on a full board every button opens a chat Orca lists or a workspace it lists', () => {
  const inputs: Partial<BoardInputs> = {
    chatsByBot: { Ada: [chat(1, { home: true }), chat(2), chat(3, { closed: true })], Bo: [] },
    itemsByBot: {
      Ada: [item(1, 'in_progress', { links: [link(1), link(9, 'working')] }), item(2, 'waiting', { chatId: id(99) }), item(3, 'planned', { chatId: id(3) }), item(4, 'needs_you', { chatId: id(77) }), item(5, 'waiting', { chatId: null })],
      Bo: [item(6, 'waiting', { chatId: id(98) }), item(7, 'waiting', { chatId: null })]
    },
    agents: [
      pane(1, 'Ada', { state: 'working' }), pane(2, 'Ada', { paneKey: `structured-agent-session-${id(90)}:x` }), pane(20, 'Bo'), pane(77, 'Ada'),
      pane(78, 'Ada', { kind: 'terminal', title: 'Shell' }), pane(79, 'Ada', { title: 'Look around' }), pane(80, 'Bo', { title: 'Tidy-up' }), pane(50, 'Ada'), agent(51)
    ],
    workers: [
      worker(1, { creatorSessionId: id(1), assigneeSessionId: id(51) }),
      worker(2, { creatorSessionId: id(2), assigneeSessionId: id(50), worktreeId: 'folder:Ada' }),
      worker(3, { creatorSessionId: id(77), worktreeId: 'repo::/w/removed' }),
      worker(4, { creatorSessionId: id(20), state: 'succeeded', liveness: 'exited', completedAt: ago(3) })
    ]
  }
  const b = build(inputs)
  const chats = b.bots.flatMap((bot) => bot.chats)
  const cards = chats.flatMap((c) => [c, ...c.items, ...c.workers, ...c.items.flatMap((i) => i.workers)])
  const listed = new Set(Object.entries(inputs.chatsByBot!).flatMap(([bot, rows]) => rows.map((c) => `${bot} ${c.id}`)))
  const known = new Set(['folder:Ada', 'folder:Bo', 'ws-cart'])
  for (const { id, open } of cards) {
    if (open) assert.ok(open.kind === 'workspace' ? known.has(open.workspaceId) : listed.has(`${open.bot} ${open.chatId}`), id)
  }
  // Without a button: only the worker whose workspace is gone, and the one that runs on another server.
  assert.deepEqual(cards.filter((c) => !c.open).map((c) => c.id).sort(), ['ctx_3', 'ctx_9'])
  assert.deepEqual(chats.map((c) => c.id).sort(), [id(1), id(2), id(3), id(20), id(77), id(78), id(98), 'items:bo'].sort())
  assert.equal(cards.length, 20)
})

test('Windows paths match whatever their slashes and case', () => {
  assert.equal(pathKey('C:\\Work\\Cart\\'), pathKey('c:/work/cart'))
  assert.notEqual(pathKey('/w/Cart'), pathKey('/w/cart'))
  const b = build({
    workspaces: [{ id: 'win', kind: 'worktree', name: 'cart', project: 'shop', path: 'C:/Work/cart' }],
    workers: [worker(1, { creatorSessionId: id(1), worktreeId: 'repo::C:\\Work\\cart' })]
  })
  assert.deepEqual(chatOf(b, 1)!.workers[0].open, { kind: 'workspace', workspaceId: 'win' })
})

test('pane keys name their session', () => {
  assert.equal(sessionIdOfPane(`structured-agent-session-${id(3)}:abc`), id(3))
  assert.equal(sessionIdOfPane('tab:leaf'), null)
})

/** An item with finished workers: `[number, workspace, minutes since it ended]`. */
function review(status: string, ended: Array<[number, string, number]>, more: Partial<BoardInputs> = {}) {
  const names = ['cart', 'a', 'b', 'c', 'd', 'e']
  const b = build({
    itemsByBot: { Ada: [item(1, status, { links: ended.map(([n]) => link(n, 'completed')) })] },
    workspaces: names.map((name) => ({ id: `ws-${name}`, kind: 'worktree', name, project: 'shop', path: `/w/${name}` })),
    workers: ended.map(([n, ws, min]) => worker(n, { state: 'succeeded', liveness: 'exited', worktreeId: `repo::/w/${ws}`, creatorSessionId: id(1), startedAt: ago(min + 5), completedAt: ago(min) })),
    ...more
  })
  const card = chatOf(b, 1)!.items[0]
  return { ids: card.workers.map((w) => w.id), finished: card.finished, card, chat: chatOf(b, 1)! }
}

test('an item in Needs you keeps an old finished worker, which opens its workspace; other items do not', () => {
  const { ids, finished, card, chat } = review('needs_you', [[1, 'cart', 600]])
  assert.deepEqual([ids, finished, card.status, chat.status], [['ctx_1'], 0, 'needs-you', 'needs-you'])
  assert.deepEqual([card.workers[0].word, card.workers[0].open], ['Done', { kind: 'workspace', workspaceId: 'ws-cart' }])
  // Also once it is answered: the 30 minutes count again.
  for (const status of ['in_progress', 'waiting', 'planned']) {
    const other = review(status, [[1, 'cart', 600], [2, 'a', 10]])
    assert.deepEqual([other.ids, other.finished], [['ctx_2'], 1], status)
  }
})

test('for review, one card per workspace: its newest worker', () => {
  const two = review('needs_you', [[1, 'cart', 600], [2, 'cart', 90]])
  assert.deepEqual([two.ids, two.finished], [['ctx_2'], 1])
  // One that has its card anyway leads there already.
  const recent = review('needs_you', [[1, 'cart', 600], [2, 'cart', 10], [3, 'a', 50]])
  assert.deepEqual([recent.ids, recent.finished], [['ctx_2', 'ctx_3'], 1])
})

test('for review, at most four older workspaces, newest first; one that is gone only counts', () => {
  const five = review('needs_you', [[1, 'a', 500], [2, 'b', 100], [3, 'c', 300], [4, 'd', 200], [5, 'e', 400], [6, 'e', 450]])
  assert.deepEqual([five.ids, five.finished], [['ctx_2', 'ctx_4', 'ctx_3', 'ctx_5'], 2])
  const gone = review('needs_you', [[1, 'removed', 500]])
  assert.deepEqual([gone.ids, gone.finished], [[], 1])
})

test('for review, a worker Orca no longer lists still leads to its workspace', () => {
  const old = worker(1, { state: 'succeeded', liveness: 'exited', completedAt: ago(600) })
  const card = (status: string) => review(status, [[1, 'cart', 600]], { workers: [], lineage: [old] })
  assert.deepEqual([card('needs_you').ids, card('needs_you').finished], [['ctx_1'], 0])
  assert.deepEqual([card('in_progress').ids, card('in_progress').finished], [[], 1])
})
