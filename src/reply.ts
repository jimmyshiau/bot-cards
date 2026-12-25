// One question card's state: what is picked, the countdown, and what became of the answer. No DOM, so
// every rule about when something is sent is testable.
import type { AnswerRequest, AnswerResult, Ask, AskBlock, AskView, Pick } from './protocol'
import { saidBy } from './view'

export const UNDO_MS = 3000

export type ReplyState = {
  /**
   * open: can be answered · pending: counting down · sent, unsure: an answer went out, or may have ·
   * gone: nothing waits for an answer · unread: the question could not be read
   */
  phase: 'loading' | 'open' | 'pending' | 'sending' | 'sent' | 'unsure' | 'gone' | 'unread'
  ask: Ask | null
  block: AskBlock | null
  picks: Pick[]
  /** Questions whose "Other…" box is open. */
  typing: boolean[]
  said: string[]
  canRetry: boolean
  note: string
}

export type Memory = {
  get: (key: string) => { state: 'sent' | 'unsure'; said: string[] } | null
  set: (key: string, value: { state: 'sent' | 'unsure'; said: string[] } | null) => void
}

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
}

export function createReply({ uid, event, get, answer, memory, after, changed }: ReplyDeps) {
  const key = `${uid}|${event}`
  const at: ReplyState = { phase: 'loading', ask: null, block: null, picks: [], typing: [], said: [], canRetry: false, note: '' }
  let cancel: (() => void) | null = null
  let reading = false

  const single = () => at.ask?.questions.length === 1 && !at.ask.questions[0].multi
  const ready = () => !!at.ask && at.picks.every((p) => p.options.length > 0 || p.other.trim() !== '')

  function show(view: AskView): void {
    if (view.ask && view.ask.event !== at.ask?.event) {
      at.picks = view.ask.questions.map(() => ({ options: [], other: '' }))
      at.typing = view.ask.questions.map((q) => q.options.length === 0)
    }
    at.ask = view.ask
    at.block = view.block
    at.said = view.said
    at.canRetry = view.canRetry
    at.phase = view.ask ? view.state : 'gone'
    const known = view.ask && view.state === 'open' ? memory.get(`${uid}|${view.ask.event}`) : null
    if (known) Object.assign(at, { phase: known.state, said: known.said, canRetry: false })
  }

  /** Reads the question again, unless an answer is on its way or already out. */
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
    at.said = saidBy(at.ask!.questions, at.picks)
    cancel = after(() => {
      cancel = null
      void send(false)
    }, UNDO_MS)
    changed(true)
  }

  async function send(retry: boolean): Promise<void> {
    if (!at.ask) return
    // Another panel may have answered since this one drew the question.
    const known = retry ? null : memory.get(`${uid}|${at.ask.event}`)
    if (known) {
      Object.assign(at, { phase: known.state, said: known.said, canRetry: false })
      return changed(true)
    }
    const sentKey = `${uid}|${at.ask.event}`
    at.phase = 'sending'
    // Written before the send: if everything stops here, the card later says it may have been sent.
    memory.set(sentKey, { state: 'unsure', said: at.said })
    changed(true)
    let out: AnswerResult
    try {
      out = await answer({ uid, event: at.ask.event, picks: at.picks, retry })
    } catch {
      out = { result: 'unsure', said: at.said, canRetry: false }
    }
    if (out.result === 'sent' || out.result === 'unsure') {
      at.phase = out.result
      if (out.said.length) at.said = out.said
      at.canRetry = out.result === 'unsure' && out.canRetry
      memory.set(sentKey, { state: out.result, said: at.said })
    } else if (retry) {
      // The first send stays in doubt whatever happened to this one.
      if (out.result === 'changed' && out.view.ask?.event !== at.ask.event) show(out.view)
      else at.phase = 'unsure'
      at.note = out.result === 'failed' ? out.error : ''
    } else {
      memory.set(sentKey, null)
      if (out.result === 'changed') {
        show(out.view)
        at.note = 'The question changed. Nothing was sent.'
      } else {
        at.phase = 'open'
        at.note = out.error
      }
    }
    changed(true)
  }

  const open = () => at.phase === 'open' && !at.block

  return {
    key,
    at,
    single,
    ready,
    load,
    pick(q: number, option: number): void {
      if (!open()) return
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
      if (!open()) return
      at.typing[q] = true
      changed(true)
    },
    closeOther(q: number): void {
      if (!open()) return
      at.typing[q] = false
      at.picks[q].other = ''
      changed(true)
    },
    /** Does not redraw: the text box already shows it. */
    type(q: number, text: string): void {
      if (!open()) return
      at.picks[q].other = text
      if (text.trim() && !at.ask!.questions[q].multi) at.picks[q].options = []
    },
    submit(): void {
      if (open() && ready()) countDown()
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
      if (at.phase === 'unsure' && at.canRetry) void send(true)
      else if (at.phase === 'unread') void load(true)
    }
  }
}

export type Reply = ReturnType<typeof createReply>
