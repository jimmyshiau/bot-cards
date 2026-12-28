import { assert, test } from 'orca/testing'
import { isAllowed } from './cli'
import type { AskView, Board, ItemCard } from './protocol'
import { createReader } from './reader'
import { createReply } from './reply'
import { isNewMessage, newMessageAfter } from './since'
import { countStatuses, keepOpen, mergePrefs, visibleBots } from './view'

const T0 = 1_800_000_000_000
const CHAT = '00000000-0000-4000-8000-000000000001'
const uid = (n: number) => `0a1b2c3d-0000-4000-8000-${String(n).padStart(12, '0')}`
const MAIL = '──── From: ORCA_SESSION_ID:00000000-0000-4000-8000-000000000009 (orca_session_id:00000000-0000-4000-8000-000000000009) (worker_done) ──── Subject: Done'

/** One made-up bot with one chat, as Orca reports it while things happen there. */
function story() {
  const s = {
    now: T0,
    state: 'done',
    asked: 'Plan the release',
    at: T0 - 60_000,
    talk: ['Plan the release'],
    items: [] as Array<{ n: number; event: string; at: number; status: string }>,
    calls: [] as string[],
    failRead: false,
    /** The chat that made the items, when it is not the one that asks. */
    madeIn: CHAT,
    /** Orca writes down what a chat was asked a moment after its turn began. */
    late: false
  }
  const run = async (args: string[]): Promise<any> => {
    assert.ok(isAllowed(args), args.join(' '))
    s.calls.push(args.slice(0, 2).join(' '))
    const line = args.join(' ')
    if (line === 'bot list') return { bots: [{ id: 'ada', name: 'Ada' }] }
    if (line === 'agent list') return { agents: [{ orcaSessionId: CHAT, state: s.state, worktreeId: 'folder:ada', workspace: 'Ada', updatedAt: s.at }] }
    if (line.startsWith('bot chats')) {
      const other = s.madeIn === CHAT ? [] : [{ id: s.madeIn, title: 'Plans', lastActivityAt: T0 - 90_000_000, lastAsked: 'Plan the year' }]
      return { chats: [{ id: CHAT, title: 'Home', home: true, lastActivityAt: s.at, lastAsked: s.asked.slice(0, 200) }, ...other] }
    }
    if (line.startsWith('agent read')) {
      if (s.failRead) throw new Error('down')
      return { entries: s.talk.map((text) => ({ kind: 'message', role: 'user', text })) }
    }
    if (line.startsWith('bot item list')) {
      return { items: s.items.map(({ n, event, at, status }) => ({ uid: uid(n), number: n, title: `Item ${n}`, status, chat: { id: s.madeIn }, lastActivityAt: at, question: { eventId: event, text: 'Ship it?', asked: { actor: { kind: 'bot', botId: 'ada', chatId: CHAT }, at } } })) }
    }
    if (line.startsWith('orchestration worker-list')) return { workers: [] }
    throw new Error(`unexpected: ${line}`)
  }
  const make = () => createReader({ run, workspaces: async () => [], now: () => s.now })
  let reader = make()
  const tell = (state: string) => reader.since.changed(CHAT, state, s.now)
  const board = async () => {
    s.now += 3000
    return reader.read()
  }
  return {
    s,
    board,
    /** The bot asks, or changes its item. */
    ask(n = 1, event = `e${n}`) {
      s.now += 1000
      s.items = [...s.items.filter((i) => i.n !== n), { n, event, at: s.now, status: 'needs_you' }]
    },
    /** Something starts a turn. Null: nothing new was said. */
    turn(words: string | null, whole = words) {
      s.now += 1000
      s.state = 'working'
      if (whole !== null) s.talk.push(whole)
      if (!s.late) Object.assign(s, { asked: words ?? s.asked, at: s.now })
      tell('working')
    },
    wait(state: string) {
      s.now += 1000
      s.state = state
      tell(state)
    },
    end() {
      s.now += 1000
      Object.assign(s, { state: 'done', at: s.now, asked: s.talk.at(-1)!.replace(/\s+/g, ' ') })
      tell('done')
    },
    restart() {
      reader = make()
    },
    async item(n = 1): Promise<ItemCard> {
      return (await board()).bots[0].chats[0].items.find((i) => i.number === n)!
    }
  }
}
const looks = (i: ItemCard) => [i.status, i.word, i.since ? (i.since.replying ? 'replying' : 'over') : 'open']
const OPEN = ['needs-you', 'Needs you', 'open']
const REPLYING = ['working', 'Working', 'replying']
const OVER = ['needs-you', 'Needs you', 'over']

/** A question that waits, in a chat at rest that the panel has seen. */
async function waiting() {
  const t = story()
  await t.board()
  t.turn('Plan the next one')
  t.ask()
  await t.board()
  t.end()
  assert.deepEqual(looks(await t.item()), OPEN, 'asked after the message that started the turn')
  return t
}

test('a message folds the older question: Working while the chat replies, then Needs you again', async () => {
  const t = await waiting()
  t.turn('Let us talk about the date first')
  const board = await t.board()
  assert.deepEqual(looks(board.bots[0].chats[0].items[0]), REPLYING)
  assert.deepEqual([board.bots[0].status, countStatuses(board).working, countStatuses(board)['needs-you']], ['working', 1, 0])
  assert.equal(visibleBots(board, { ...mergePrefs(null), filters: ['needs-you'] }).length, 0)
  t.end()
  const after = await t.board()
  assert.deepEqual(looks(after.bots[0].chats[0].items[0]), OVER)
  assert.deepEqual([countStatuses(after).working, countStatuses(after)['needs-you']], [0, 1])
  assert.equal(after.bots[0].chats[0].items[0].note, 'Ship it?')
  assert.deepEqual(looks(await t.item()), OVER, 'and stays so')
})

test('a question folds the same when another chat made its item', async () => {
  const t = story()
  t.s.madeIn = '00000000-0000-4000-8000-000000000002'
  await t.board()
  t.turn('Plan the next one')
  t.ask()
  await t.board()
  t.end()
  assert.deepEqual(looks(await t.item()), OPEN)
  t.turn('Let us talk about the date first')
  assert.deepEqual(looks(await t.item()), REPLYING)
  t.end()
  assert.deepEqual(looks(await t.item()), OVER)
  assert.equal((await t.item()).madeIn, 'Plans')
})

test('a new question, or any change to the item, opens the card', async () => {
  for (const event of ['e9', 'e1']) {
    const t = await waiting()
    t.turn('Let us talk about the date first')
    assert.deepEqual(looks(await t.item()), REPLYING)
    t.ask(1, event)
    t.s.now += 20_000
    assert.deepEqual(looks(await t.item()), OPEN)
    t.end()
    assert.deepEqual(looks(await t.item()), OPEN)
  }
})

test('of two items in one chat only the older question folds', async () => {
  const t = await waiting()
  t.turn('Let us talk about the date first')
  t.ask(2)
  t.end()
  assert.deepEqual([looks(await t.item(1)), looks(await t.item(2))], [OVER, OPEN])
})

test('a worker’s report, an item’s mail, a note, a card’s answer and a slash command are no message', async () => {
  const same = 'Ship today\n(Answer to item #7, question 1 of 3: Ship today, or wait?)'
  for (const words of [MAIL, '[Orca: 2 messages, oldest first; a later message may supersede an earlier one.]', 'You have 2 orchestration messages. Run `orca orchestration check`.', 'Orca: you were just created. Start', same, '/compact', '']) {
    const t = await waiting()
    t.turn(words)
    assert.deepEqual(looks(await t.item()), OPEN, words)
    t.end()
    assert.deepEqual(looks(await t.item()), OPEN, words)
  }
})

test('a long card’s answer, cut before the line that names the item, is known from the conversation', async () => {
  const t = await waiting()
  const long = `${'Ship it when the photos are in. '.repeat(10)}\n(Answer to item #7, question: Ship?)`
  t.turn(long.replace(/\s+/g, ' ').slice(0, 200), long)
  assert.deepEqual(looks(await t.item()), OPEN)
})

test('a report after a message leaves the question folded, and the chat is not on the message any more', async () => {
  const t = await waiting()
  t.turn('Let us talk about the date first')
  await t.board()
  t.end()
  await t.board()
  t.turn(MAIL)
  assert.deepEqual(looks(await t.item()), OVER)
  t.end()
  assert.deepEqual(looks(await t.item()), OVER)
})

test('words said before in the chat are what an automation sends again', async () => {
  const t = await waiting()
  t.s.talk.unshift('Check the build')
  t.turn('Check the build')
  assert.deepEqual(looks(await t.item()), OPEN)
  t.end()
  assert.deepEqual(looks(await t.item()), OPEN)
})

test('a turn that starts by itself is no message', async () => {
  const t = await waiting()
  t.turn(null)
  assert.deepEqual(looks(await t.item()), OPEN)
  t.end()
  assert.deepEqual(looks(await t.item()), OPEN)
})

test('a permission in the middle does not make the turn a new one', async () => {
  const t = story()
  await t.board()
  t.turn('Plan the next one')
  t.ask()
  await t.board()
  t.wait('waiting')
  await t.board()
  t.wait('working')
  assert.deepEqual(looks(await t.item()), OPEN)
  t.end()
  assert.deepEqual(looks(await t.item()), OPEN)
})

test('after a restart nothing folds until a message is seen to arrive', async () => {
  const t = await waiting()
  t.turn('Let us talk about the date first')
  assert.deepEqual(looks(await t.item()), REPLYING)
  t.restart()
  assert.deepEqual(looks(await t.item()), OPEN, 'in the middle of the turn')
  t.end()
  assert.deepEqual(looks(await t.item()), OPEN)
  await t.board()
  t.turn('And another thing')
  assert.deepEqual(looks(await t.item()), REPLYING)
})

/** Nothing is read while no panel is open: only the events arrive. */
const later = (t: ReturnType<typeof story>) => void (t.s.now += 600_000)

test('panel closed: one message folds the older question when it opens, and nothing was read meanwhile', async () => {
  const t = await waiting()
  const before = t.s.calls.length
  t.turn('Let us talk about the date first')
  later(t)
  t.end()
  assert.equal(t.s.calls.length, before)
  assert.deepEqual(looks(await t.item()), OVER)
  assert.deepEqual(looks(await t.item()), OVER)
})

test('panel closed: a message among several turns folds the older question, whatever came last', async () => {
  const mine = 'Let us talk about the date first'
  for (const turns of [[mine, MAIL], [MAIL, mine], [mine, null], [MAIL, mine, null, MAIL], [mine, 'And the place']]) {
    const t = await waiting()
    for (const words of turns) {
      later(t)
      t.turn(words)
      t.end()
    }
    later(t)
    assert.deepEqual(looks(await t.item()), OVER, JSON.stringify(turns))
  }
})

test('panel closed: turns without a new message leave the question open', async () => {
  for (const turns of [[MAIL], [MAIL, null], [null, null], ['/compact', MAIL], ['Plan the release', MAIL]]) {
    const t = await waiting()
    for (const words of turns) {
      later(t)
      t.turn(words)
      t.end()
    }
    assert.deepEqual(looks(await t.item()), OPEN, JSON.stringify(turns))
    const reads = t.s.calls.filter((c) => c === 'agent read').length
    for (let i = 0; i < 40; i++) await t.board()
    assert.ok(t.s.calls.filter((c) => c === 'agent read').length - reads <= 6)
  }
})

test('panel closed: a conversation that does not show the last words is read a few times at most', async () => {
  const t = await waiting()
  t.turn(MAIL)
  t.end()
  t.turn(null)
  t.end()
  t.s.asked = 'hello'
  for (let i = 0; i < 100; i++) assert.deepEqual(looks(await t.item()), OPEN)
  const reads = t.s.calls.filter((c) => c === 'agent read').length
  assert.ok(reads > 1 && reads <= 6, String(reads))
})

test('panel closed: a question asked in one of those turns stays open', async () => {
  // In the message's own turn, after it in a turn that started by itself, and in an earlier turn, which cannot be told.
  for (const [turns, asks] of [[['Let us talk'], 0], [['Let us talk', null], 1], [['Let us talk', null], 0], [[MAIL, 'Let us talk'], 0]] as const) {
    const t = await waiting()
    for (const [i, words] of turns.entries()) {
      later(t)
      t.turn(words)
      if (i === asks) t.ask(2)
      t.end()
    }
    const items = (await t.board()).bots[0].chats[0].items
    assert.deepEqual(items.map((i) => [i.number, looks(i)]).sort(), [[1, OVER], [2, OPEN]], JSON.stringify([turns, asks]))
  }
})

test('panel closed: the chat still replies when it opens', async () => {
  const one = await waiting()
  one.turn('Let us talk about the date first')
  assert.deepEqual(looks(await one.item()), REPLYING)
  one.end()
  assert.deepEqual(looks(await one.item()), OVER)
  // Which turn is the message's cannot be told here, only that it is newer than the question.
  for (const turns of [['Let us talk', MAIL], [MAIL, 'Let us talk']]) {
    const t = await waiting()
    t.turn(turns[0])
    t.end()
    t.turn(turns[1])
    assert.deepEqual(looks(await t.item()), OVER)
    t.end()
    assert.deepEqual(looks(await t.item()), OVER)
  }
  const mail = await waiting()
  mail.turn(MAIL)
  mail.end()
  mail.turn(null)
  assert.deepEqual(looks(await mail.item()), OPEN)
  mail.end()
  assert.deepEqual(looks(await mail.item()), OPEN)
})

test('panel closed: a plugin restart in between leaves the question open', async () => {
  for (const when of [0, 1]) {
    const t = await waiting()
    if (!when) t.restart()
    t.turn('Let us talk about the date first')
    t.end()
    if (when) t.restart()
    t.turn(MAIL)
    t.end()
    assert.deepEqual(looks(await t.item()), OPEN)
    assert.deepEqual(looks(await t.item()), OPEN)
  }
})

test('what a chat was asked counts as known only once Orca has written down the end of its turn', async () => {
  const t = await waiting()
  t.turn('First')
  await t.board()
  const early = { asked: t.s.asked, at: t.s.at }
  later(t)
  t.s.talk.push('Sent in the middle')
  t.ask(2)
  t.end()
  const ended = { asked: t.s.asked, at: t.s.at }
  Object.assign(t.s, early)
  await t.board()
  Object.assign(t.s, ended)
  t.turn(null)
  t.end()
  assert.deepEqual(looks(await t.item(2)), OPEN)
})

test('a message counts as newer only below the last known words, when their place is certain', () => {
  const user = (...texts: string[]) => texts.map((text) => ({ kind: 'message', role: 'user', text }))
  assert.equal(newMessageAfter('Go on', user('Old', 'Go on', 'New', MAIL)), true)
  assert.equal(newMessageAfter('Go on', user('Old', 'Go on', MAIL)), false)
  assert.equal(newMessageAfter('Go on', user('Old', 'New')), null, 'too far up')
  assert.equal(newMessageAfter('Go on', user('Go on', 'New', 'Go on')), null, 'twice')
  assert.equal(newMessageAfter('Go on', user('Go on', 'New', '[Orca: Slack · #team · from Sam] <<< Go on >>>')), null)
  assert.equal(newMessageAfter('', user('New')), null)
  assert.equal(newMessageAfter('Go on', user('Check the build', 'Go on', 'Check the build')), false, 'an automation')
})

test('what the chat was asked can be written down late, and reading it can fail', async () => {
  const t = await waiting()
  t.s.late = true
  t.turn('Let us talk about the date first')
  assert.deepEqual(looks(await t.item()), OPEN)
  Object.assign(t.s, { late: false, asked: 'Let us talk about the date first', at: t.s.now - 3000, failRead: true })
  assert.deepEqual(looks(await t.item()), OPEN)
  t.s.failRead = false
  assert.deepEqual(looks(await t.item()), REPLYING)
})

test('conversations are read only for an older question, and a few times at most', async () => {
  const t = await waiting()
  const reads = () => t.s.calls.filter((c) => c === 'agent read').length
  assert.equal(reads(), 0)
  t.s.failRead = true
  t.turn('Let us talk about the date first')
  for (let i = 0; i < 9; i++) await t.board()
  assert.ok(reads() > 1 && reads() < 9, String(reads()))
  t.s.items = []
  t.end()
  t.s.now += 60_000
  await t.board()
  const before = reads()
  t.turn('One more')
  await t.board()
  assert.equal(reads(), before)
})

test('the words are looked for whole, or by their start when Orca cut them', () => {
  const user = (...texts: string[]) => texts.map((text) => ({ kind: 'message', role: 'user', text }))
  const long = 'word '.repeat(60).trim()
  assert.equal(isNewMessage('ok', user('ok, go', 'ok')), true)
  assert.equal(isNewMessage('ok', user('ok', 'ok')), false)
  assert.equal(isNewMessage(long.slice(0, 199) + '…', user('x', long)), true)
  assert.equal(isNewMessage('hello', user('[Orca: Slack · #team · from Sam] <<< hello >>>')), null)
  assert.equal(isNewMessage('hello', undefined), null)
})

test('a question someone is answering stays open and in Needs you', async () => {
  const t = await waiting()
  const ask = { event: 'e1', context: '', questions: ['A?', 'B?'].map((prompt) => ({ prompt, options: [{ label: 'Yes', detail: '' }], recommended: 0, multi: false })) }
  const reply = createReply({
    uid: uid(1), event: 'e1', memory: { get: () => null, set() {} }, after: () => () => {}, changed() {},
    get: async (): Promise<AskView> => ({ ask, block: null, given: [null, null], canRetry: false }),
    answer: async () => ({ result: 'sent', given: [{ state: 'sent', said: 'Yes' }, null], canRetry: false })
  })
  await reply.load()
  t.turn('Let us talk about the date first')
  const board = await t.board()
  const seen = (b: Board) => [looks(b.bots[0].chats[0].items[0]), b.bots[0].chats[0].status, b.bots[0].status, countStatuses(b)['needs-you']]
  const now = () => seen(keepOpen(board, () => reply.held()))
  const folded = [REPLYING, 'working', 'working', 0]
  const kept = [OPEN, 'needs-you', 'needs-you', 1]
  assert.deepEqual(now(), folded)
  reply.openOther(0)
  assert.deepEqual(now(), kept, 'the box is open')
  reply.type(0, 'Not y')
  assert.deepEqual(now(), kept, 'typing')
  reply.closeOther(0)
  assert.deepEqual(now(), folded)
  reply.pick(1, 0)
  assert.deepEqual(now(), kept, 'picked')
  reply.submit()
  assert.deepEqual([reply.at.phase, now()], ['pending', kept])
})
