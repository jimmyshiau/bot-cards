// Answers a "Needs you" question: reads it word for word, and sends the owner's words to the chat that
// asked, once. Based on Fleet Flow's answers.js by ClayGao (MIT).
import { OrcaError, type RunOrca } from './cli'
import type { AnswerRequest, AnswerResult, Ask, AskBlock, AskQuestion, AskView, Pick } from './protocol'
import { saidBy } from './view'

const MAX_QUESTIONS = 5
const MAX_OPTIONS = 8
const MAX_TEXT = 6000
const MAX_OTHER = 2000
const MAX_SEND = 24_000
const MAX_PAGES = 60
const MAX_KEPT = 200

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
  return { ask, block: ask.chatId === obj(item.chat).id ? null : 'moved' }
}

export function answerText(number: number, questions: AskQuestion[], picks: Pick[]): string {
  return saidBy(questions, picks)
    .map((said, i) => {
      const which = questions.length > 1 ? `question ${i + 1} of ${questions.length}` : 'question'
      return `${said}\n(Answer to item #${number}, ${which}: ${questions[i].prompt.replace(/\s+/g, ' ')})`
    })
    .join('\n\n')
}

export function validPicks(questions: AskQuestion[], picks: unknown): picks is Pick[] {
  if (!Array.isArray(picks) || picks.length !== questions.length) return false
  return questions.every((q, i) => {
    const { options, other } = obj(picks[i])
    if (!Array.isArray(options) || typeof other !== 'string' || other.length > MAX_OTHER) return false
    if (new Set(options).size !== options.length) return false
    if (!options.every((at) => Number.isInteger(at) && at >= 0 && at < q.options.length)) return false
    const count = options.length + (other.trim() ? 1 : 0)
    return q.multi ? count > 0 : count === 1
  })
}

type Kept = {
  state: 'sending' | 'sent' | 'unsure'
  said: string[]
  chatId: string
  text: string
  /** Orca's id for a send it did not confirm; replaying it never sends twice. */
  requestId: string | null
  done: Promise<AnswerResult>
}

export type AnswerSources = {
  run: RunOrca
  /** The bot whose open item this is, from the board's own reads. */
  botOf: (uid: string) => string | null
  /** Whether the board last saw this chat open. */
  chatOpen: (bot: string, chatId: string) => boolean
}

export function createAnswers({ run, botOf, chatOpen }: AnswerSources) {
  /** By item and question. Every panel asks this one worker, so a second press finds the first. */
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

  const viewKept = (k: Kept) => ({ state: k.state === 'sent' ? ('sent' as const) : ('unsure' as const), said: k.said, canRetry: !!k.requestId })

  function view(uid: string, { ask, block }: Read, closed: boolean): AskView {
    if (!ask) return { ask: null, block: null, state: 'open', said: [], canRetry: false }
    const { event, context, questions } = ask
    const old = kept.get(`${uid}|${event}`)
    return {
      ask: { event, context, questions },
      block: block ?? (closed ? 'closed' : null),
      ...(old ? viewKept(old) : { state: 'open' as const, said: [], canRetry: false })
    }
  }

  async function get(input: { uid: string }): Promise<AskView> {
    const { uid } = input
    const bot = UUID.test(String(uid)) ? botOf(uid) : null
    if (!bot) throw new Error('this item is no longer open')
    const got = await read(uid)
    if (got.ask) await kept.get(`${uid}|${got.ask.event}`)?.done
    return view(uid, got, !!got.ask?.chatId && !chatOpen(bot, got.ask.chatId))
  }

  async function deliver(uid: string, bot: string, req: AnswerRequest, entry: Kept, retry: boolean): Promise<AnswerResult> {
    let got: Read
    let closed = false
    try {
      const chats = arr((await run(['bot', 'chats', '--bot', bot, '--all'])).chats)
      got = await read(uid)
      closed = !chats.some((c) => c?.id === got.ask?.chatId && !c.closed)
    } catch (e) {
      return { result: 'failed', error: `The question could not be checked, so nothing was sent: ${(e as Error).message}` }
    }
    const { ask } = got
    if (!ask || ask.event !== req.event || got.block || closed) return { result: 'changed', view: view(uid, got, closed) }
    if (!retry) {
      if (!validPicks(ask.questions, req.picks)) return { result: 'failed', error: 'That answer does not fit the question. Nothing was sent.' }
      entry.text = answerText(ask.number, ask.questions, req.picks)
      entry.said = saidBy(ask.questions, req.picks)
      entry.chatId = ask.chatId!
      if (entry.text.startsWith('/')) return { result: 'failed', error: 'An answer cannot start with “/”. Nothing was sent.' }
      if (ODD.test(entry.text) || entry.text.length > MAX_SEND) return { result: 'failed', error: 'This text cannot be sent. Nothing was sent.' }
    }
    try {
      const again = retry ? ['--retry-request', entry.requestId!] : []
      const r = await run(['agent', 'send', '--id', `orca_session_id:${entry.chatId}`, `--text=${entry.text}`, ...again])
      if (obj(r).status === 'accepted') return { result: 'sent', said: entry.said }
    } catch (e) {
      const error = e instanceof OrcaError ? e : null
      if (!retry && error?.unsent) return { result: 'failed', error: `Orca refused it, so nothing was sent: ${error.message}` }
      if (!retry && error?.requestId && UUID.test(error.requestId)) entry.requestId = error.requestId
    }
    return { result: 'unsure', said: entry.said, canRetry: !!entry.requestId }
  }

  /** Sends one answer. The same question is never sent to twice, whatever is pressed. */
  async function answer(req: AnswerRequest): Promise<AnswerResult> {
    const key = `${req.uid}|${req.event}`
    const old = kept.get(key)
    if (old?.state === 'sending') return old.done
    if (old?.state === 'sent') return { result: 'sent', said: old.said }
    // Only a press on "Try again" repeats a send, and only the one Orca gave an id for.
    if (old ? !req.retry || !old.requestId : req.retry) {
      return { result: 'unsure', said: old?.said ?? [], canRetry: !!old?.requestId }
    }
    const bot = UUID.test(String(req.uid)) ? botOf(req.uid) : null
    if (!bot) return old ? { result: 'unsure', said: old.said, canRetry: true } : { result: 'failed', error: 'This item is no longer open. Nothing was sent.' }
    const entry: Kept = old ?? { state: 'sending', said: [], chatId: '', text: '', requestId: null, done: Promise.resolve() as any }
    entry.state = 'sending'
    entry.done = deliver(req.uid, bot, req, entry, !!old).then((out) => {
      if (out.result === 'sent') entry.state = 'sent'
      else if (old || out.result === 'unsure') entry.state = 'unsure'
      else kept.delete(key)
      return out
    })
    kept.set(key, entry)
    for (const [k, { state }] of kept) {
      if (kept.size <= MAX_KEPT) break
      if (state !== 'sending') kept.delete(k)
    }
    return entry.done
  }

  return { get, answer }
}
