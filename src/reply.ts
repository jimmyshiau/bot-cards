// One question card's state: what is picked, the countdown, and what became of the answers. No DOM, so
// every rule about when something is sent is testable.
import type { AnswerRequest, AnswerResult, Ask, AskBlock, AskView, Given, GivenList, Pick } from './protocol'
import { answeredIn, saidBy } from './view'

export const UNDO_MS = 3000
/** The most questions one item asks at once that can be answered here. */
export const MAX_QUESTIONS = 5

export type ReplyState = {
  /**
   * open: a question can be answered · pending: counting down · sent, unsure: every question has an answer that
   * went out, or may have · gone: nothing waits for an answer · unread: the question could not be read
   */
  phase: 'loading' | 'open' | 'pending' | 'sending' | 'sent' | 'unsure' | 'gone' | 'unread'
  ask: Ask | null
  block: AskBlock | null
  picks: Pick[]
  /** Questions whose "Other…" box is open. */
  typing: boolean[]
  /** The answers that went out. */
  given: GivenList
  /** What is counting down or on its way. */
  said: string[]
  canRetry: boolean
  note: string
}

/** What is stored for one asking. Versions before 0.6 kept `{ state, said }`, for all its questions at once. */
export type Memory = { get: (key: string) => unknown; set: (key: string, value: { given: GivenList } | null) => void }

export type ReplyDeps = {
  uid: string
  event: string
  get: (uid: string) => Promise<AskView>
  answer: (req: AnswerRequest) => Promise<AnswerResult>
  /** Outlives the panel and the worker, so an answer is never forgotten and sent again. */
  memory: Memory
  after: (fn: () => void, ms: number) => () => void
  /** `own`: the person did it, so draw at once; otherwise it may wait until they stop pointing. */
  changed: (own: boolean) => void
  /** An answer went out. */
  sent?: () => void
}

export function readGiven(value: unknown, questions: number): GivenList {
  const v = (value && typeof value === 'object' ? value : {}) as { given?: unknown; state?: unknown; said?: unknown }
  const one = (state: unknown, said: unknown): Given | null => (state === 'sent' || state === 'unsure' ? { state, said: typeof said === 'string' ? said : '' } : null)
  return Array.from({ length: questions }, (_, q) => {
    if (!Array.isArray(v.given)) return one(v.state, Array.isArray(v.said) ? v.said[q] : '')
    return one(v.given[q]?.state, v.given[q]?.said)
  })
}

const merge = (a: GivenList, b: GivenList): GivenList => a.map((x, q) => (x?.state === 'sent' ? x : (b[q] ?? x)))

export function createReply({ uid, event, get, answer, memory, after, changed, sent }: ReplyDeps) {
  const key = `${uid}|${event}`
  const at: ReplyState = { phase: 'loading', ask: null, block: null, picks: [], typing: [], given: [], said: [], canRetry: false, note: '' }
  let cancel: (() => void) | null = null
  let reading = false
  /** Known before the question itself is read. */
  const answeredBefore = readGiven(memory.get(key), MAX_QUESTIONS).some(Boolean)

  const single = () => at.ask?.questions.length === 1 && !at.ask.questions[0].multi
  /** Something is picked or typed that has not gone out. */
  const ready = () => answeredIn(at.picks).length > 0
  /** How many questions have an answer, sent or not. */
  const answered = () => new Set([...answeredIn(at.picks), ...at.given.flatMap((g, q) => (g ? [q] : []))]).size
  const remembered = () => readGiven(memory.get(`${uid}|${at.ask!.event}`), at.ask!.questions.length)

  /** Takes in answers that went out, and says where that leaves the card. */
  function settle(given: GivenList): void {
    at.given = merge(at.given, given)
    at.given.forEach((g, q) => {
      if (!g) return
      at.picks[q] = { options: [], other: '' }
      at.typing[q] = false
    })
    // Without a question nothing can have been answered.
    at.phase = !at.given.length || at.given.includes(null) ? 'open' : at.given.some((g) => g!.state === 'unsure') ? 'unsure' : 'sent'
  }

  function show(view: AskView): void {
    if (view.ask && (view.ask.event !== at.ask?.event || view.ask.questions.length !== at.ask.questions.length)) {
      at.picks = view.ask.questions.map(() => ({ options: [], other: '' }))
      at.typing = view.ask.questions.map((q) => q.options.length === 0)
      at.given = view.ask.questions.map(() => null)
    }
    at.ask = view.ask
    at.block = view.block
    at.said = []
    at.canRetry = view.canRetry
    if (view.ask) settle(merge(readGiven(view, view.ask.questions.length), remembered()))
    else at.phase = 'gone'
  }

  /** Writes down what is known about some questions, and leaves what another panel wrote about the others. */
  function remember(questions: number[], of: (q: number) => Given | null): void {
    const given = remembered()
    for (const q of questions) given[q] = of(q)
    memory.set(`${uid}|${at.ask!.event}`, given.some(Boolean) ? { given } : null)
  }

  /** Reads the question again, unless an answer is on its way or all are out. */
  async function load(own = false): Promise<void> {
    const busy = () => at.phase === 'pending' || at.phase === 'sending' || at.phase === 'sent'
    if (reading || busy()) return
    reading = true
    try {
      const view = await get(uid)
      if (!busy()) {
        show(view)
        at.note = ''
      }
    } catch (e: any) {
      if (!busy() && at.phase !== 'unsure') Object.assign(at, { phase: 'unread', note: String(e?.message ?? e) })
    } finally {
      reading = false
    }
    changed(own)
  }

  function countDown(): void {
    at.phase = 'pending'
    at.note = ''
    at.said = saidBy(at.ask!.questions, at.picks).filter(Boolean)
    cancel = after(() => {
      cancel = null
      void send(false)
    }, UNDO_MS)
    changed(true)
  }

  async function send(retry: boolean): Promise<void> {
    if (!at.ask) return
    const mine = retry ? [] : answeredIn(at.picks)
    // Another panel may have answered since this one drew the question.
    const known = remembered()
    if (mine.some((q) => known[q])) {
      const all = mine.every((q) => known[q])
      settle(known)
      at.note = all ? '' : 'One of these questions was answered already. Nothing was sent.'
      return changed(true)
    }
    const said = saidBy(at.ask.questions, at.picks)
    const before = merge(at.given, known).flatMap((g, q) => (g ? [q] : []))
    if (retry) at.said = at.given.flatMap((g) => (g?.state === 'unsure' ? [g.said] : []))
    at.phase = 'sending'
    // Written before the send: if everything stops here, the card later says it may have been sent.
    remember(mine, (q) => ({ state: 'unsure', said: said[q] }))
    changed(true)
    let out: AnswerResult
    try {
      out = await answer({ uid, event: at.ask.event, picks: at.picks.map((p) => ({ ...p })), before, retry })
    } catch {
      out = { result: 'unsure', given: [], canRetry: false }
    }
    at.note = ''
    if (out.result !== 'changed' && out.result !== 'failed') {
      at.canRetry = out.canRetry
      settle(merge(readGiven(out, at.given.length), known.map((g, q) => (mine.includes(q) ? { state: 'unsure', said: said[q] } : g))))
      const now = at.given
      remember(now.flatMap((g, q) => (g ? [q] : [])), (q) => now[q])
    } else {
      if (!retry) remember(mine, () => null)
      if (out.result === 'changed') {
        const other = out.view.ask?.event !== at.ask.event
        // The first send stays in doubt whatever happened to this one.
        if (!retry || other) show(out.view)
        else settle([])
        if (!retry) at.note = 'The question changed. Nothing was sent.'
      } else {
        settle(out.given ? readGiven(out, at.given.length) : [])
        at.note = out.error
      }
    }
    changed(true)
    if (out.result === 'sent') sent?.()
  }

  const open = (q?: number) => at.phase === 'open' && !at.block && !!at.given.length && (q === undefined || !at.given[q])

  function submit(): void {
    if (open() && ready()) countDown()
  }

  return {
    key,
    at,
    single,
    ready,
    answered,
    load,
    submit,
    /** Someone is answering here, or has: the card stays as it is until the bot changes the question. */
    held: () =>
      at.phase === 'pending' || at.phase === 'sending' || answeredBefore || at.given.some(Boolean) || ready() || at.typing.some((on, q) => on && !!at.ask?.questions[q]?.options.length),
    pick(q: number, option: number): void {
      if (!open(q)) return
      const pick = at.picks[q]
      const on = pick.options.includes(option)
      if (at.ask!.questions[q].multi) pick.options = on ? pick.options.filter((o) => o !== option) : [...pick.options, option]
      else {
        // One answer: an option takes the place of typed words.
        at.picks[q] = { options: on && !single() ? [] : [option], other: '' }
        at.typing[q] = at.ask!.questions[q].options.length === 0
      }
      if (single()) countDown()
      else changed(true)
    },
    openOther(q: number): void {
      if (!open(q)) return
      at.typing[q] = true
      changed(true)
    },
    closeOther(q: number): void {
      if (!open(q)) return
      at.typing[q] = false
      at.picks[q].other = ''
      changed(true)
    },
    /** Does not redraw: the text box already shows it. */
    type(q: number, text: string): void {
      if (!open(q)) return
      at.picks[q].other = text
      if (text.trim() && !at.ask!.questions[q].multi) at.picks[q].options = []
    },
    /** Enter in a text box: the end of the last answer, not of the first of several. */
    enter(): void {
      if (answered() === at.ask?.questions.length) submit()
    },
    /** Also called when the card goes away or the panel is hidden: no countdown runs unseen. */
    undo(): void {
      if (at.phase !== 'pending') return
      cancel?.()
      cancel = null
      at.phase = 'open'
      at.said = []
      if (single() && at.picks[0].options.length) at.picks[0].options = []
      changed(true)
    },
    retry(): void {
      if ((at.phase === 'unsure' || open()) && at.canRetry) void send(true)
      else if (at.phase === 'unread') void load(true)
    }
  }
}

export type Reply = ReturnType<typeof createReply>
