import { assert, test } from 'orca/testing'
import { createAnswers } from './answers'
import { OrcaError, isAllowed } from './cli'
import type { AskView, Pick } from './protocol'
import { UNDO_MS, createReply, type Memory } from './reply'

// Everything here talks to a made-up Orca; no test can reach a real chat.
const UID = '0a1b2c3d-0000-4000-8000-000000000031'
const CHAT = '11111111-1111-4111-8111-111111111111'
const REQUEST = '0a1b2c3d-0000-4000-8000-0000000000ff'
const pick = (...options: number[]): Pick => ({ options, other: '' })
const say = (other: string): Pick => ({ options: [], other })

const SHIP = { prompt: 'Ship today,\nor wait?', options: [{ label: 'Ship today', detail: 'Old photos stay' }, { label: 'Wait' }, { label: 'Never' }], recommended: 0 }
const WHEN = { prompt: 'When?', options: [{ label: 'Today' }, { label: 'Monday' }] }
const WHO = { prompt: 'Who tells\nthe team?', options: [{ label: 'You' }, { label: 'Sam' }], recommended: 1 }
const THREE = [SHIP, WHEN, WHO]
const sent = (said: string) => ({ state: 'sent', said })

function fake(questions: any[] = [SHIP]) {
  const o = {
    sends: [] as string[][],
    calls: [] as string[],
    outcome: 'ok' as 'ok' | 'refused' | 'timeout' | 'killed',
    closed: false,
    old: [] as any[],
    item: { uid: UID, number: 31, status: 'needs_you', question: { eventId: 'e31' }, chat: { id: CHAT } } as any,
    asked: { id: 'e31', kind: 'commented', actor: { kind: 'bot', chatId: CHAT }, data: { ask: { context: 'Ready.', questions } } } as any,
    later: [] as any[],
    run: async (args: string[]): Promise<any> => {
      assert.ok(isAllowed(args), args.join(' '))
      o.calls.push(args.slice(0, 3).join(' '))
      if (args[1] === 'chats') return { chats: [{ id: CHAT, closed: o.closed }] }
      if (args[1] === 'item') {
        const events = [...o.old, o.asked, ...o.later]
        const from = args[5] ? events.findIndex((e) => e.id === args[5]) + 1 : 0
        const page = events.slice(from, from + 50)
        return { item: o.item, events: page, nextCursor: from + 50 < events.length ? page[49].id : null }
      }
      o.sends.push(args)
      if (o.outcome === 'ok') return { status: 'accepted' }
      if (o.outcome === 'refused') throw new OrcaError('the chat is not running', true)
      throw new OrcaError('no answer', false, o.outcome === 'timeout' ? REQUEST : null)
    }
  }
  return o
}
const workerFor = (o: ReturnType<typeof fake>) =>
  createAnswers({ run: o.run as any, botOf: (uid) => (uid === UID ? 'Ada' : null), chatOpen: (_, id) => id === CHAT && !o.closed })
const textOf = (args: string[]) => args[4].slice('--text='.length)
const request = (...picks: Pick[]) => ({ uid: UID, event: 'e31', picks, before: [] as number[], retry: false })

/** A panel's card on that worker, with a clock the test moves. */
function panel(answers: ReturnType<typeof createAnswers>, memory: Memory = store(), event = 'e31') {
  const timers = new Set<{ fn: () => void }>()
  const reply = createReply({
    uid: UID,
    event,
    get: (uid) => answers.get({ uid }),
    answer: answers.answer,
    memory,
    after(fn, ms) {
      assert.equal(ms, UNDO_MS)
      const timer = { fn }
      timers.add(timer)
      return () => timers.delete(timer)
    },
    changed() {}
  })
  return {
    reply,
    at: reply.at,
    counting: () => timers.size,
    async wait() {
      for (const timer of [...timers]) {
        timers.delete(timer)
        timer.fn()
      }
      for (let i = 0; i < 50; i++) await Promise.resolve()
      await new Promise<void>((r) => setTimeout(r, 0))
    }
  }
}
function store(): Memory {
  const map = new Map<string, any>()
  return { get: (k) => map.get(k) ?? null, set: (k, v) => void (v ? map.set(k, v) : map.delete(k)) }
}
async function ready(o = fake(), memory?: Memory) {
  const p = panel(workerFor(o), memory)
  await p.reply.load()
  return { o, ...p }
}

test('the question is read word for word, and reading sends nothing', async () => {
  const { o, at } = await ready()
  assert.equal(at.phase, 'open')
  assert.deepEqual(at.ask!.questions[0].options[0], { label: 'Ship today', detail: 'Old photos stay' })
  assert.equal(at.ask!.questions[0].recommended, 0)
  assert.equal(o.sends.length, 0)
})

test('single choice: a press counts down, then sends the words and one line naming the question', async () => {
  const { o, reply, at, wait } = await ready()
  reply.pick(0, 1)
  assert.equal(at.phase, 'pending')
  assert.equal(o.sends.length, 0)
  await wait()
  assert.deepEqual(o.sends, [['agent', 'send', '--id', `orca_session_id:${CHAT}`, '--text=Wait\n(Answer to item #31, question: Ship today, or wait?)']])
  assert.deepEqual([at.phase, at.given], ['sent', [sent('Wait')]])
  assert.equal(o.calls.slice(-2).join(), `bot item show,agent send --id`, 'the item is read right before the send')
})

test('Undo sends nothing, and the question can still be answered', async () => {
  const { o, reply, at, wait, counting } = await ready()
  reply.pick(0, 0)
  reply.undo()
  assert.deepEqual([at.phase, counting(), at.picks], ['open', 0, [pick()]])
  await wait()
  assert.equal(o.sends.length, 0)
  reply.pick(0, 1)
  await wait()
  assert.equal(textOf(o.sends[0]).split('\n')[0], 'Wait')
})

test('several questions wait for Send and go out in one message', async () => {
  const { o, reply, at, wait } = await ready(fake([SHIP, WHEN]))
  reply.pick(0, 0)
  reply.enter()
  assert.equal(at.phase, 'open', 'Enter is only the end of the last answer')
  reply.pick(1, 0)
  reply.pick(1, 1)
  assert.equal(at.phase, 'open')
  reply.submit()
  await wait()
  assert.equal(o.sends.length, 1)
  assert.equal(textOf(o.sends[0]), 'Ship today\n(Answer to item #31, question 1 of 2: Ship today, or wait?)\n\nMonday\n(Answer to item #31, question 2 of 2: When?)')
})

test('one of three goes out alone, and the message names the two left open', async () => {
  const { o, reply, at, wait } = await ready(fake(THREE))
  assert.equal(reply.ready(), false)
  reply.submit()
  assert.equal(at.phase, 'open', 'nothing answered, nothing to send')
  reply.pick(0, 0)
  assert.deepEqual([reply.answered(), reply.ready()], [1, true])
  reply.submit()
  assert.deepEqual([at.phase, at.said, o.sends.length], ['pending', ['Ship today'], 0])
  await wait()
  assert.deepEqual(o.sends.map(textOf), [
    'Ship today\n(Answer to item #31, question 1 of 3: Ship today, or wait?)\n\nThe owner has not answered question 2 of 3 (When?) and question 3 of 3 (Who tells the team?) of item #31 yet.'
  ])
  assert.ok(!textOf(o.sends[0]).includes('Sam'), 'a recommended option is no answer')
  assert.deepEqual([at.phase, at.given, reply.answered()], ['open', [sent('Ship today'), null, null], 1])
})

test('the rest is sent afterwards, and no question twice', async () => {
  const { o, reply, at, wait } = await ready(fake(THREE))
  reply.pick(1, 1)
  reply.submit()
  await wait()
  reply.submit()
  reply.pick(1, 0)
  reply.openOther(1)
  reply.type(1, 'x')
  assert.deepEqual([at.phase, reply.ready(), at.typing[1]], ['open', false, false], 'the one that is out is closed')
  await reply.load()
  assert.deepEqual(at.given, [null, sent('Monday'), null])
  reply.pick(2, 1)
  reply.submit()
  await wait()
  assert.equal(textOf(o.sends[1]), 'Sam\n(Answer to item #31, question 3 of 3: Who tells the team?)\n\nThe owner has not answered question 1 of 3 (Ship today, or wait?) of item #31 yet.')
  reply.pick(0, 1)
  reply.submit()
  await wait()
  assert.equal(textOf(o.sends[2]), 'Wait\n(Answer to item #31, question 1 of 3: Ship today, or wait?)')
  assert.deepEqual([at.phase, at.given, o.sends.length], ['sent', [sent('Wait'), sent('Monday'), sent('Sam')], 3])
})

test('all three at once have no line about open ones', async () => {
  const { o, reply, at, wait } = await ready(fake(THREE))
  for (const q of [0, 1, 2]) reply.pick(q, 0)
  reply.enter()
  await wait()
  assert.deepEqual([at.phase, o.sends.length, textOf(o.sends[0]).includes('has not answered')], ['sent', 1, false])
})

test('own words alone are an answer; spaces are not', async () => {
  const { o, reply, at, wait } = await ready(fake(THREE))
  reply.openOther(1)
  reply.type(1, '  ')
  reply.submit()
  assert.equal(at.phase, 'open')
  reply.type(1, 'Next year')
  reply.submit()
  await wait()
  assert.ok(textOf(o.sends[0]).startsWith('Next year\n(Answer to item #31, question 2 of 3: When?)\n\nThe owner has not answered question 1 of 3'))
})

test('Undo of a part sends nothing and keeps what was picked', async () => {
  const { o, reply, at, wait } = await ready(fake(THREE))
  reply.pick(0, 1)
  reply.submit()
  reply.undo()
  await wait()
  assert.deepEqual([at.phase, at.picks[0], at.given, o.sends.length], ['open', pick(1), [null, null, null], 0])
})

test('a new question during the undo time stops a part too', async () => {
  const { o, reply, at, wait } = await ready(fake(THREE))
  reply.pick(0, 1)
  reply.submit()
  o.later = [{ ...o.asked, id: 'e40', data: { ask: { questions: [WHEN, WHO] } } }]
  o.item.question.eventId = 'e40'
  await wait()
  assert.deepEqual([at.phase, at.ask!.event, at.given, at.picks, o.sends.length], ['open', 'e40', [null, null], [pick(), pick()], 0])
})

test('two panels answer different questions; one that is out is not sent again', async () => {
  const o = fake(THREE)
  const answers = workerFor(o)
  const [a, b] = [panel(answers), panel(answers)]
  await Promise.all([a.reply.load(), b.reply.load()])
  a.reply.pick(0, 0)
  a.reply.submit()
  b.reply.pick(0, 1)
  b.reply.pick(1, 1)
  b.reply.submit()
  await Promise.all([a.wait(), b.wait()])
  await b.wait()
  assert.equal(o.sends.length, 1)
  assert.deepEqual([b.at.phase, b.at.given, b.at.picks[1]], ['open', [sent('Ship today'), null, null], pick(1)])
  assert.ok(b.at.note.includes('Nothing was sent'))
  b.reply.submit()
  await b.wait()
  assert.ok(textOf(o.sends[1]).startsWith('Monday\n'))
  assert.ok(!textOf(o.sends[1]).includes('question 1 of 3'))
})

test('after the worker starts over, a part that is out is neither sent again nor called open', async () => {
  const o = fake(THREE)
  const memory = store()
  const first = await ready(o, memory)
  first.reply.pick(0, 0)
  first.reply.submit()
  await first.wait()
  const { reply, at, wait } = panel(workerFor(o), memory)
  assert.ok(reply.held(), 'known before it is read')
  await reply.load()
  assert.deepEqual([at.phase, at.given], ['open', [sent('Ship today'), null, null]])
  reply.pick(1, 0)
  reply.submit()
  await wait()
  assert.ok(textOf(o.sends[1]).endsWith('The owner has not answered question 3 of 3 (Who tells the team?) of item #31 yet.'))
})

test('what an earlier version stored counts for every question', async () => {
  const memory = store()
  memory.set(`${UID}|e31`, { state: 'sent', said: ['Ship today', 'Monday', 'Sam'] } as any)
  const { o, reply, at, wait } = await ready(fake(THREE), memory)
  assert.deepEqual([at.phase, at.given[2]], ['sent', sent('Sam')])
  reply.pick(0, 0)
  reply.submit()
  await wait()
  assert.equal(o.sends.length, 0)
})

test('a part that is in doubt can be tried again, and the rest answered', async () => {
  const o = fake(THREE)
  o.outcome = 'timeout'
  const { reply, at, wait } = await ready(o)
  reply.pick(0, 0)
  reply.submit()
  await wait()
  assert.deepEqual([at.phase, at.given[0]?.state, at.canRetry], ['open', 'unsure', true])
  o.outcome = 'ok'
  reply.pick(1, 0)
  reply.submit()
  await wait()
  assert.ok(!textOf(o.sends[1]).includes('question 1 of 3'))
  assert.deepEqual([at.given.map((g) => g?.state), at.canRetry], [['unsure', 'sent', undefined], true])
  reply.retry()
  await wait()
  assert.deepEqual(o.sends[2], [...o.sends[0], '--retry-request', REQUEST])
  assert.deepEqual([at.given.map((g) => g?.state), at.canRetry], [['sent', 'sent', undefined], false])
})

test('the worker checks parts itself', async () => {
  const o = fake(THREE)
  const answers = workerFor(o)
  for (const picks of [[pick(), pick(), pick()], [pick(0)], [pick(0), pick(), pick(), pick(0)], [pick(0), pick(7), pick()], [pick(0), null, pick()], [pick(0), pick(0, 1), pick()]]) {
    assert.equal((await answers.answer(request(...(picks as Pick[])))).result, 'failed', JSON.stringify(picks))
  }
  assert.equal(o.sends.length, 0)
  assert.equal((await answers.answer(request(pick(0), pick(), pick()))).result, 'sent')
  assert.equal((await answers.answer(request(pick(1), pick(), pick()))).result, 'sent', 'as already sent')
  assert.equal((await answers.answer(request(pick(1), pick(1), pick()))).result, 'failed')
  assert.equal((await answers.answer({ ...request(pick(), pick(1), pick()), before: [1] })).result, 'failed')
  assert.equal(o.sends.length, 1)
})

test('several picks go out in the order shown, with typed words last', async () => {
  const { o, reply, wait } = await ready(fake([{ ...SHIP, multi: true }]))
  reply.submit()
  for (const i of [2, 1, 0, 1]) reply.pick(0, i)
  reply.openOther(0)
  reply.type(0, ' and tell Sam ')
  reply.submit()
  await wait()
  assert.equal(textOf(o.sends[0]).split('\n')[0], 'Ship today, Never, and tell Sam')
})

test('Other: typed words are the answer; Esc drops them; a slash command is refused', async () => {
  const { o, reply, at, wait } = await ready()
  reply.openOther(0)
  reply.type(0, 'x')
  reply.closeOther(0)
  assert.deepEqual([at.typing, at.picks], [[false], [say('')]])
  reply.openOther(0)
  reply.type(0, '/clear')
  reply.submit()
  await wait()
  assert.deepEqual([at.phase, o.sends.length], ['open', 0])
  assert.ok(at.note.includes('Nothing was sent'))
  // An answer typed in Chinese, on two lines, with quotes and signs a shell would read.
  reply.type(0, '\u660e\u5929\u518d\u8aaa\n\u7b2c\u4e8c\u884c "\u5f15\u865f" & %PATH%')
  reply.submit()
  await wait()
  assert.ok(textOf(o.sends[0]).startsWith('\u660e\u5929\u518d\u8aaa\n\u7b2c\u4e8c\u884c "\u5f15\u865f" & %PATH%\n(Answer'))
})

test('a question that changed before sending is shown, and nothing is sent', async () => {
  const { o, reply, at, wait } = await ready()
  reply.pick(0, 0)
  o.later = [{ ...o.asked, id: 'e40', data: { ask: { questions: [WHEN] } } }]
  o.item.question.eventId = 'e40'
  await wait()
  assert.deepEqual([at.phase, at.ask!.event, o.sends.length], ['open', 'e40', 0])
  assert.deepEqual(at.picks, [pick()])
})

test('an item already answered or closed sends nothing', async () => {
  for (const settle of [
    (o: any) => (o.later = [{ id: 'e32', actor: { kind: 'owner' }, data: { answers: 'e31' } }]),
    (o: any) => (o.item.status = 'in_progress')
  ]) {
    const { o, reply, at, wait } = await ready()
    reply.pick(0, 0)
    settle(o)
    await wait()
    assert.deepEqual([at.phase, o.sends.length], ['gone', 0])
  }
})

test('an answer goes to the chat that asked, and only there, also when another chat made the item', async () => {
  const o = fake()
  o.item.chat = { id: REQUEST }
  o.item.owner = { botId: 'ada' }
  o.asked.actor.botId = 'ada'
  const { reply, at, wait } = await ready(o)
  assert.equal(at.block, null)
  reply.pick(0, 0)
  await wait()
  assert.equal(at.phase, 'sent')
  assert.deepEqual(o.sends.map((s) => s[3]), [`orca_session_id:${CHAT}`])
})

test('no buttons when the chat closed, the item moved, or the question is not exact', async () => {
  const cases: Array<[string, (o: ReturnType<typeof fake>) => unknown]> = [
    ['closed', (o) => (o.closed = true)],
    // Handed to another bot, and handed on and back again.
    ['moved', (o) => Object.assign(o.item, { chat: { id: REQUEST }, owner: { botId: 'bo' } }) && (o.asked.actor.botId = 'ada')],
    ['moved', (o) => (o.item.chat = { id: REQUEST }) && o.later.push({ id: 'e32', kind: 'reassigned', actor: { kind: 'owner' }, data: { to: { kind: 'bot' } } })],
    // Made elsewhere, and the chat that asked is gone.
    ['closed', (o) => (o.item.chat = { id: REQUEST }) && (o.closed = true)],
    ['unreadable', (o) => (o.asked.data.ask.questions = [{ prompt: 'A\u202eB', options: [] }])],
    ['unreadable', (o) => (o.asked.data.ask.questions = 'Ship?')],
    ['unreadable', (o) => (o.asked.data.ask.questions = [null])],
    ['unreadable', (o) => (o.item.question = null)],
    ['none', (o) => (o.asked.data.ask.questions = [])],
    ['none', (o) => (o.asked.data = { text: 'It is ready.' })],
    ['unreadable', (o) => delete o.asked.actor.chatId]
  ]
  for (const [block, change] of cases) {
    const o = fake()
    change(o)
    const { reply, at, wait } = await ready(o)
    assert.equal(at.block, block)
    reply.pick(0, 0)
    reply.submit()
    await wait()
    assert.equal(o.sends.length, 0)
  }
})

test('an item without a question is never sent or answered, and is read again', async () => {
  const o = fake()
  const { ask } = o.asked.data
  for (const data of [{ text: 'It is ready.' }, { text: '', ask: { questions: [] } }, { text: '', ask: 'broken' }]) {
    o.asked.data = data
    const { reply, at, wait, counting } = await ready(o)
    assert.equal(at.phase, 'open')
    assert.equal(reply.held(), false)
    assert.equal(reply.answered(), 0)
    reply.pick(0, 0)
    reply.openOther(0)
    reply.type(0, 'x')
    reply.enter()
    reply.submit()
    reply.retry()
    assert.equal(counting(), 0)
    await wait()
    assert.equal((await workerFor(o).answer(request())).result, 'changed')
    assert.equal(o.sends.length, 0)
    // A question that comes later on the same card gets its buttons.
    o.asked.data = { ask }
    await reply.load()
    assert.equal(at.block, null)
    assert.deepEqual([at.picks.length, at.typing.length, at.given], [1, 1, [null]])
    reply.pick(0, 1)
    await wait()
    assert.equal(at.phase, 'sent')
    assert.equal(textOf(o.sends[0]).split('\n')[0], 'Wait')
    o.sends = []
  }
})

test('a later question of an item is open, whatever was answered before it', async () => {
  const memory = store()
  const first = await ready(fake(), memory)
  first.reply.pick(0, 0)
  await first.wait()
  assert.equal(first.at.phase, 'sent')
  const { o, at } = first
  o.old = [o.asked, { id: 'e32', kind: 'commented', actor: { kind: 'owner' }, data: { answers: 'e31' } }]
  const next = async (data: any) => {
    o.asked = { ...o.asked, id: 'e33', data }
    o.item.question = { eventId: 'e33' }
    const p = panel(workerFor(o), memory, 'e33')
    await p.reply.load()
    return p.at
  }
  assert.deepEqual([(await next({ text: 'It is ready.' })).phase, at.phase], ['open', 'sent'])
  const asked = await next({ ask: { questions: [WHEN] } })
  assert.deepEqual([asked.phase, asked.block, asked.given], ['open', null, [null]])
  // The same event again: what went out stays out.
  o.item.question = { eventId: 'e31' }
  o.asked = o.old[0]
  o.old = []
  assert.equal((await ready(o, memory)).at.phase, 'sent')
})

test('a chat that closes during the countdown gets nothing', async () => {
  const { o, reply, at, wait } = await ready()
  reply.pick(0, 0)
  o.closed = true
  await wait()
  assert.deepEqual([at.block, o.sends.length], ['closed', 0])
})

test('a second press, a second panel and a later press send once', async () => {
  const o = fake()
  const answers = workerFor(o)
  const [a, b] = [panel(answers), panel(answers)]
  await Promise.all([a.reply.load(), b.reply.load()])
  a.reply.pick(0, 0)
  a.reply.pick(0, 1)
  assert.equal(a.counting(), 1)
  b.reply.pick(0, 1)
  await Promise.all([a.wait(), b.wait()])
  await a.wait()
  assert.equal(o.sends.length, 1)
  assert.deepEqual([a.at.given, b.at.given, b.at.phase], [[sent('Ship today')], [sent('Ship today')], 'sent'])
  assert.equal((await answers.answer(request(pick(1)))).result, 'sent')
  assert.equal(o.sends.length, 1)
  const reopened = panel(answers)
  await reopened.reply.load()
  assert.equal(reopened.at.phase, 'sent')
})

test('an answer is remembered when the worker starts over', async () => {
  const o = fake()
  const memory = store()
  const first = await ready(o, memory)
  const second = panel(workerFor(o), memory)
  await second.reply.load()
  first.reply.pick(0, 0)
  await first.wait()
  second.reply.pick(0, 1)
  await second.wait()
  assert.deepEqual([second.at.phase, second.at.given, o.sends.length], ['sent', [sent('Ship today')], 1])
})

test('an unconfirmed send repeats only on Try again, as the same request', async () => {
  const o = fake()
  o.outcome = 'timeout'
  const { reply, at, wait } = await ready(o)
  reply.pick(0, 0)
  await wait()
  assert.deepEqual([at.phase, at.canRetry, at.given], ['unsure', true, [{ state: 'unsure', said: 'Ship today' }]])
  await reply.load()
  reply.pick(0, 1)
  await wait()
  assert.equal(o.sends.length, 1, 'neither a refresh nor another pick sends')
  o.outcome = 'ok'
  reply.retry()
  await wait()
  assert.equal(at.phase, 'sent')
  assert.deepEqual(o.sends[1], [...o.sends[0], '--retry-request', REQUEST])
})

test('a lost send with no id from Orca is never repeated', async () => {
  const o = fake()
  o.outcome = 'killed'
  const answers = workerFor(o)
  const { reply, at, wait } = panel(answers)
  await reply.load()
  reply.pick(0, 0)
  await wait()
  assert.deepEqual([at.phase, at.canRetry], ['unsure', false])
  o.outcome = 'ok'
  reply.retry()
  await wait()
  await answers.answer({ ...request(pick(0)), retry: true })
  await answers.answer(request(pick(0)))
  assert.equal(o.sends.length, 1)
})

test('a retry the worker knows nothing about sends nothing', async () => {
  const o = fake()
  assert.equal((await workerFor(o).answer({ ...request(pick(0)), retry: true })).result, 'unsure')
  assert.equal(o.sends.length, 0)
})

test('a refused send reached no one, so it can be pressed again', async () => {
  const o = fake()
  o.outcome = 'refused'
  const { reply, at, wait } = await ready(o)
  reply.pick(0, 0)
  await wait()
  assert.equal(at.phase, 'open')
  assert.ok(at.note.includes('nothing was sent'))
  o.outcome = 'ok'
  reply.pick(0, 0)
  await wait()
  assert.deepEqual([at.phase, o.sends.length], ['sent', 2])
})

test('answers that do not fit and unknown items are refused', async () => {
  const o = fake()
  const answers = workerFor(o)
  for (const picks of [[], [pick()], [pick(0, 1)], [pick(9)], [pick(-1)], [{ options: [0], other: 'x' }], [pick(0), pick(0)], [{ options: '0', other: '' }]]) {
    assert.equal((await answers.answer(request(...(picks as Pick[])))).result, 'failed', JSON.stringify(picks))
  }
  assert.equal((await answers.answer({ ...request(pick(0)), uid: REQUEST })).result, 'failed')
  assert.equal(o.sends.length, 0)
})

test('a question far down a long history is found, and later reads start near it', async () => {
  const o = fake()
  o.old = Array.from({ length: 130 }, (_, i) => ({ id: `e${1000 + i}`, actor: { kind: 'bot' }, data: {} }))
  const answers = workerFor(o)
  const view: AskView = await answers.get({ uid: UID })
  assert.equal(view.ask!.event, 'e31')
  assert.equal(o.calls.length, 3)
  await answers.get({ uid: UID })
  assert.equal(o.calls.length, 4)
})
