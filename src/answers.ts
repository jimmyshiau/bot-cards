// Answers a "Needs you" question: reads it word for word, and sends the owner's words to the chat that
// asked, once. Based on Fleet Flow's answers.js by ClayGao (MIT).
import { OrcaError, type RunOrca } from './cli'
import type { AnswerRequest, AnswerResult, Ask, AskBlock, AskQuestion, AskView, GivenList, Pick } from './protocol'
import { MAX_QUESTIONS } from './reply'
import { answeredIn, saidBy } from './view'

const MAX_OPTIONS = 8
const MAX_TEXT = 6000
const MAX_OTHER = 2000
const MAX_SEND = 24_000
const MAX_PAGES = 60
const MAX_KEPT = 200
/** Of a question that is only named as still open. */
const MAX_NAMED = 200

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const EVENT = /^e\d{1,15}$/
/** Control characters, and marks that change the direction text is read in. */
const ODD = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/

const obj = (v: any): any => (v && typeof v === 'object' && !Array.isArray(v) ? v : {})
const arr = (v: any): any[] => (Array.isArray(v) ? v : [])

type Read = {
  /** Null: nothing waits for the owner any more. */
  ask: (Ask & { chatId: string | null; number: number }) | null
  block: AskBlock | null
}

/** The open question in what `orca bot item show` printed. */
export function pickAsk(item: any, events: any[]): Read {
  if (item?.status !== 'needs_you') return { ask: null, block: null }
  const event = String(obj(item.question).eventId ?? '')
  const asked = events.find((e) => e?.id === event)
  const ask = { event, context: '', questions: [] as AskQuestion[], chatId: null as string | null, number: Number(item.number) }
  if (!EVENT.test(event) || !asked || obj(asked.actor).kind !== 'bot' || !Number.isInteger(item.number)) return { ask, block: 'unreadable' }
  if (events.some((e) => obj(e?.actor).kind === 'owner' && obj(e.data).answers === event)) return { ask: null, block: null }

  // What a button sends must be exactly what it shows, so anything unusual means no buttons.
  let exact = true
  const words = (v: any): string => {
    const text = typeof v === 'string' ? v : ''
    if (!text || text !== text.trim() || text.length > MAX_TEXT || ODD.test(text)) exact = false
    return text
  }
  const raw = obj(obj(asked.data).ask)
  // An item can also be put in Needs you with only a comment. Then there is nothing to answer here.
  if (raw.questions === undefined || (Array.isArray(raw.questions) && !raw.questions.length)) return { ask, block: 'none' }
  const questions = arr(raw.questions)
  if (!questions.length || questions.length > MAX_QUESTIONS) exact = false
  ask.questions = questions.slice(0, MAX_QUESTIONS).map((q) => {
    const options = arr(q?.options)
    if (options.length > MAX_OPTIONS) exact = false
    return {
      prompt: words(q?.prompt),
      options: options.slice(0, MAX_OPTIONS).map((o) => ({ label: words(o?.label), detail: typeof o?.detail === 'string' ? o.detail.trim() : '' })),
      recommended: Number.isInteger(q?.recommended) && q.recommended >= 0 && q.recommended < options.length ? q.recommended : null,
      multi: q?.multi === true
    }
  })
  // Attachments are written as @"/path"; the path says nothing to a reader.
  ask.context = typeof raw.context === 'string' ? raw.context.replace(/[ \t]*@"(?:~?\/|[A-Za-z]:\\)[^"\n]*"/g, '').trim().slice(0, MAX_TEXT) : ''
  const chatId = String(obj(asked.actor).chatId ?? '')
  ask.chatId = UUID.test(chatId) ? chatId : null
  if (!exact || !ask.chatId) return { ask, block: 'unreadable' }
  // An answer goes to the chat that asked, also when another chat of the bot made the item. Orca does the same, except
  // after the item was handed to a bot: then it is the item's own chat that has to act.
  const [asker, owner] = [obj(asked.actor).botId, obj(item.owner).botId]
  const handedOver = events.slice(events.indexOf(asked)).some((e) => e?.kind === 'reassigned' && obj(obj(e.data).to).kind === 'bot')
  const elsewhere = ask.chatId !== obj(item.chat).id && (handedOver || (!!asker && !!owner && asker !== owner))
  return { ask, block: elsewhere ? 'moved' : null }
}

const which = (questions: AskQuestion[], q: number) => (questions.length > 1 ? `question ${q + 1} of ${questions.length}` : 'question')

/** `open`: the questions no answer went out for, now or before. */
export function answerText(number: number, questions: AskQuestion[], picks: Pick[], open: number[] = []): string {
  const said = saidBy(questions, picks)
  const parts = answeredIn(picks).map((q) => `${said[q]}\n(Answer to item #${number}, ${which(questions, q)}: ${questions[q].prompt.replace(/\s+/g, ' ')})`)
  if (open.length) {
    const names = open.map((q) => {
      const prompt = Array.from(questions[q].prompt.replace(/\s+/g, ' '))
      return `${which(questions, q)} (${prompt.length > MAX_NAMED ? `${prompt.slice(0, MAX_NAMED - 1).join('')}…` : prompt.join('')})`
    })
    const last = names.pop()
    parts.push(`The owner has not answered ${names.length ? `${names.join(', ')} and ` : ''}${last} of item #${number} yet.`)
  }
  return parts.join('\n\n')
}

/** One entry per question, at least one of them answered, and each answer one its question can take. */
export function validPicks(questions: AskQuestion[], picks: unknown): picks is Pick[] {
  if (!Array.isArray(picks) || picks.length !== questions.length) return false
  const fits = questions.every((q, i) => {
    const { options, other } = obj(picks[i])
    if (!Array.isArray(options) || typeof other !== 'string' || other.length > MAX_OTHER) return false
    if (new Set(options).size !== options.length) return false
    if (!options.every((at) => Number.isInteger(at) && at >= 0 && at < q.options.length)) return false
    return q.multi || options.length + (other.trim() ? 1 : 0) <= 1
  })
  return fits && answeredIn(picks).length > 0
}

type Send = {
  state: 'sending' | 'sent' | 'unsure'
  /** The questions it answers, and with what. */
  at: number[]
  said: string[]
  chatId: string
  text: string
  /** Orca's id for a send it did not confirm; replaying it never sends twice. */
  requestId: string | null
}
/** All that went out for one asking of one item. `busy`: a send is on its way. */
type Kept = { sends: Send[]; busy: Promise<unknown> | null }

function givenOf(kept: Kept | undefined, questions = 0): GivenList {
  const given: GivenList = Array(questions).fill(null)
  for (const { state, at, said } of kept?.sends ?? []) {
    if (state !== 'sending') at.forEach((q, i) => (given[q] = { state, said: said[i] }))
  }
  return Array.from(given, (g) => g ?? null)
}
const repeatable = (kept: Kept | undefined) => kept?.sends.find((s) => s.state === 'unsure' && s.requestId)

export type AnswerSources = {
  run: RunOrca
  /** The bot whose open item this is, from the board's own reads. */
  botOf: (uid: string) => string | null
  /** Whether the board last saw this chat open. */
  chatOpen: (bot: string, chatId: string) => boolean
}

export function createAnswers({ run, botOf, chatOpen }: AnswerSources) {
  /** By item and asking. Every panel asks this one worker, so a second press finds the first. */
  const kept = new Map<string, Kept>()
  /** Where in a long history the open question was found, so later reads start there. */
  const starts = new Map<string, string>()

  async function read(uid: string): Promise<Read> {
    const start = starts.get(uid) ?? null
    starts.delete(uid)
    const events: any[] = []
    let after = start
    let found = false
    for (let page = 0; page < MAX_PAGES; page++) {
      const r = await run(['bot', 'item', 'show', uid, ...(after ? ['--after', after] : [])])
      const item = obj(r.item)
      events.push(...arr(r.events))
      if (item.status !== 'needs_you') return { ask: null, block: null }
      if (arr(r.events).some((e) => e?.id === item.question?.eventId)) {
        found = true
        if (after) starts.set(uid, after)
      }
      const next = r.nextCursor
      if (!next) return found || !start ? pickAsk(item, events) : read(uid)
      if (!EVENT.test(next) || next === after) break
      after = next
    }
    throw new Error('its history could not be read to the end')
  }

  function view(uid: string, { ask, block }: Read, closed: boolean): AskView {
    if (!ask) return { ask: null, block: null, given: [], canRetry: false }
    const { event, context, questions } = ask
    const old = kept.get(`${uid}|${event}`)
    return { ask: { event, context, questions }, block: block ?? (closed ? 'closed' : null), given: givenOf(old, questions.length), canRetry: !!repeatable(old) }
  }

  async function get(input: { uid: string }): Promise<AskView> {
    const { uid } = input
    const bot = UUID.test(String(uid)) ? botOf(uid) : null
    if (!bot) throw new Error('this item is no longer open')
    const got = await read(uid)
    if (got.ask) await kept.get(`${uid}|${got.ask.event}`)?.busy
    return view(uid, got, !!got.ask?.chatId && !chatOpen(bot, got.ask.chatId))
  }

  /** Sends, and says what became of it. Null: nothing went out, for the reason in `why`. */
  async function deliver(uid: string, bot: string, req: AnswerRequest, given: GivenList, send: Send, retry: boolean): Promise<{ state: 'sent' | 'unsure' } | { state: null; why: AnswerResult }> {
    const no = (error: string) => ({ state: null, why: { result: 'failed' as const, error } })
    let got: Read
    let closed = false
    try {
      const chats = arr((await run(['bot', 'chats', '--bot', bot, '--all'])).chats)
      got = await read(uid)
      closed = !chats.some((c) => c?.id === got.ask?.chatId && !c.closed)
    } catch (e) {
      return no(`The question could not be checked, so nothing was sent: ${(e as Error).message}`)
    }
    const { ask } = got
    if (!ask || ask.event !== req.event || got.block || closed) return { state: null, why: { result: 'changed', view: view(uid, got, closed) } }
    if (!retry) {
      if (!validPicks(ask.questions, req.picks)) return no('That answer does not fit the question. Nothing was sent.')
      send.at = answeredIn(req.picks)
      const before = arr(req.before)
      const open = ask.questions.map((_, q) => q).filter((q) => !send.at.includes(q) && !given[q] && !before.includes(q))
      const said = saidBy(ask.questions, req.picks)
      send.said = send.at.map((q) => said[q])
      send.text = answerText(ask.number, ask.questions, req.picks, open)
      send.chatId = ask.chatId!
      if (send.text.startsWith('/')) return no('An answer cannot start with “/”. Nothing was sent.')
      if (ODD.test(send.text) || send.text.length > MAX_SEND) return no('This text cannot be sent. Nothing was sent.')
    }
    try {
      const again = retry ? ['--retry-request', send.requestId!] : []
      const r = await run(['agent', 'send', '--id', `orca_session_id:${send.chatId}`, `--text=${send.text}`, ...again])
      if (obj(r).status === 'accepted') return { state: 'sent' }
    } catch (e) {
      const error = e instanceof OrcaError ? e : null
      if (!retry && error?.unsent) return no(error.lost ? `Nothing was sent. ${error.message}` : `Orca refused it, so nothing was sent: ${error.message}`)
      if (!retry && error?.requestId && UUID.test(error.requestId)) send.requestId = error.requestId
    }
    return { state: 'unsure' }
  }

  /** Sends the answers given in one message. No question is ever answered twice, whatever is pressed. */
  async function answer(req: AnswerRequest): Promise<AnswerResult> {
    const key = `${req.uid}|${req.event}`
    // Checked again after each wait, with nothing in between: of two presses at once, one waits for the other.
    while (kept.get(key)?.busy) await kept.get(key)!.busy
    const old = kept.get(key)
    const given = givenOf(old)
    const known = (result: 'sent' | 'unsure'): AnswerResult => ({ result, given: givenOf(kept.get(key)), canRetry: !!repeatable(kept.get(key)) })
    const again = req.retry ? repeatable(old) : undefined
    // Only a press on "Try again" repeats a send, and only one Orca gave an id for.
    if (req.retry && !again) return known('unsure')
    if (!req.retry) {
      const asked = answeredIn(arr(req.picks))
      if (asked.length && asked.every((q) => given[q])) return known(asked.every((q) => given[q]!.state === 'sent') ? 'sent' : 'unsure')
      if (asked.some((q) => given[q] || arr(req.before).includes(q))) return { result: 'failed', error: 'One of these questions was answered already. Nothing was sent.', given }
    }
    const bot = UUID.test(String(req.uid)) ? botOf(req.uid) : null
    if (!bot) return again ? known('unsure') : { result: 'failed', error: 'This item is no longer open. Nothing was sent.' }
    const entry: Kept = old ?? { sends: [], busy: null }
    const send: Send = again ?? { state: 'sending', at: [], said: [], chatId: '', text: '', requestId: null }
    if (!again) entry.sends.push(send)
    kept.set(key, entry)
    const work = deliver(req.uid, bot, req, given, send, !!again).then((out): AnswerResult => {
      entry.busy = null
      if (out.state) send.state = out.state
      // A first send that stays in doubt does so whatever happened to this one.
      else if (!again) entry.sends.splice(entry.sends.indexOf(send), 1)
      if (!entry.sends.length) kept.delete(key)
      return out.state ? known(out.state) : out.why
    })
    entry.busy = work
    for (const [k, { busy }] of kept) {
      if (kept.size <= MAX_KEPT) break
      if (!busy) kept.delete(k)
    }
    return work
  }

  return { get, answer }
}
