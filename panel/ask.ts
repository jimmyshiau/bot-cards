// Draws one question on its item card: background, options, "Other…", the countdown and what was sent.
// Based on Fleet Flow's ask.js by ClayGao (MIT).
import type { AskBlock } from '../src/protocol'
import { UNDO_MS, type Reply } from '../src/reply'

const SETTLE_MS = 400
const BLOCKED: Record<Exclude<AskBlock, 'none'>, string> = {
  closed: 'The chat that asked is closed.',
  moved: 'This item was handed over after the question was asked.',
  unreadable: 'This question cannot be answered here.'
}

let movedAt = 0
/** Things just moved under the pointer: a press in the next moment was meant for what was there before. */
export function moved(): void {
  movedAt = performance.now()
}

function el(tag: string, cls: string, text = ''): HTMLElement {
  const node = document.createElement(tag)
  node.className = cls
  node.textContent = text
  return node
}

/** A button for one deliberate press: not the second half of a double click, nor a held key. */
function button(id: string, cls: string, text: string, press: () => void): HTMLButtonElement {
  const b = el('button', cls, text) as HTMLButtonElement
  b.type = 'button'
  b.dataset.f = id
  b.addEventListener('click', (e) => {
    if (e.detail > 1 || (e.detail === 1 && performance.now() - movedAt < SETTLE_MS)) return
    press()
  })
  b.addEventListener('keydown', (e) => {
    if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault()
  })
  return b
}

const note = (text: string, cls = '') => el('div', `ask-note ${cls}`, text)

export type AskCard = { el: HTMLElement; reply: Reply; draw: () => void; fit: () => void }

export function createAskCard(reply: Reply, question: () => string, opens: () => { label: string; press: () => void } | null): AskCard {
  const root = el('div', 'ask')
  const { at } = reply
  let whole = false
  let was = ''
  let drawn = ''
  let tick: ReturnType<typeof setInterval> | undefined

  function context(text: string): HTMLElement[] {
    const box = el('div', `ask-context${whole ? ' whole' : ''}`, text)
    const more = button('more', 'ask-link', whole ? 'Show less' : 'Show all', () => {
      whole = !whole
      draw()
    })
    more.setAttribute('aria-expanded', String(whole))
    return [box, more]
  }

  function textBox(q: number, sendButton: boolean): HTMLElement {
    const line = el('div', 'ask-type')
    const input = el('textarea', 'ask-input') as HTMLTextAreaElement
    input.rows = 1
    input.maxLength = 2000
    input.placeholder = 'Type your answer'
    input.setAttribute('aria-label', 'Type your answer')
    input.dataset.f = `type${q}`
    input.value = at.picks[q].other
    input.disabled = at.phase !== 'open'
    input.addEventListener('input', () => {
      reply.type(q, input.value)
      marks()
    })
    input.addEventListener('keydown', (e) => {
      // Enter that only picks a word of Chinese, Japanese or Korean input is not an answer.
      if (e.isComposing || e.keyCode === 229) return
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        if (!e.repeat) reply.enter()
      } else if (e.key === 'Escape') {
        e.preventDefault()
        reply.closeOther(q)
        root.querySelector<HTMLElement>(`[data-f="other${q}"]`)?.focus({ preventScroll: true })
      }
    })
    line.append(input)
    if (sendButton) line.append(button('send', 'ask-act', 'Send', reply.submit))
    return line
  }

  function questionGroup(q: number): HTMLElement {
    const { prompt, options, recommended, multi } = at.ask!.questions[q]
    const group = el('div', 'ask-group')
    group.setAttribute('role', 'group')
    group.setAttribute('aria-label', prompt)
    group.append(el('div', 'ask-q', prompt))
    const given = at.given[q]
    if (given && at.ask!.questions.length > 1) group.append(given.state === 'sent' ? note(`You answered: ${given.said}`, 'good') : note(`Not confirmed: ${given.said}`, 'bad'))
    if (at.block || given) return group
    if (multi) group.append(el('div', 'ask-hint', 'Pick one or more'))
    options.forEach((option, i) => {
      const b = button(`o${q}.${i}`, 'ask-option', '', () => reply.pick(q, i))
      const words = el('span', 'ask-words')
      words.append(el('span', 'ask-label', option.label))
      if (recommended === i) words.append(el('span', 'ask-star', '★ Recommended'))
      if (option.detail) words.append(el('span', 'ask-detail', option.detail))
      b.append(el('span', 'ask-n', String(i + 1)), words)
      b.dataset.option = `${q}.${i}`
      group.append(b)
    })
    if (at.typing[q]) group.append(textBox(q, reply.single()))
    else if (at.phase === 'open') {
      const other = button(`other${q}`, 'ask-option ask-other', '', () => {
        reply.openOther(q)
        root.querySelector<HTMLElement>(`[data-f="type${q}"]`)?.focus({ preventScroll: true })
      })
      other.append(el('span', 'ask-n', String(options.length + 1)), el('span', 'ask-words', 'Other…'))
      group.append(other)
    }
    return group
  }

  const quote = (said: string[]) => said.map((s) => `“${s}”`).join(' · ')
  const quoted = () => quote(at.said)

  function countdown(): HTMLElement {
    const row = el('div', 'ask-sending')
    const left = el('span', 'ask-left')
    const until = performance.now() + UNDO_MS
    const count = () => (left.textContent = `Sending in ${Math.max(1, Math.ceil((until - performance.now()) / 1000))}`)
    count()
    tick = setInterval(count, 200)
    const bar = el('i', 'ask-bar')
    bar.style.animationDuration = `${UNDO_MS}ms`
    row.append(left, el('span', 'ask-words', quoted()), button('undo', 'ask-act', 'Undo', reply.undo), bar)
    return row
  }

  function status(): HTMLElement[] {
    const acts = (...buttons: HTMLElement[]) => {
      const row = el('div', 'ask-acts')
      row.append(...buttons)
      return row
    }
    const open = () => {
      const to = opens()
      return to ? [button('open', 'ask-act', to.label, to.press)] : []
    }
    const again = () => button('retry', 'ask-act', 'Try again', reply.retry)
    const notes = at.note ? [note(at.note, 'bad')] : []
    if (at.phase === 'pending') return [countdown()]
    if (at.phase === 'sending') return [note(`Sending ${quoted()}…`)]
    const questions = at.ask?.questions.length ?? 0
    const given = at.given.flatMap((g) => (g ? [g] : []))
    if (at.phase === 'sent') return [note(questions > 1 ? `All ${questions} answers were sent.` : `You answered: ${given[0].said}`, 'good')]
    const doubt = given.filter((g) => g.state === 'unsure').map((g) => g.said)
    const unsure = doubt.length ? [note(`Orca did not confirm it. It may have been sent: ${quote(doubt)}`, 'bad'), acts(...(at.canRetry ? [again()] : []), ...open())] : []
    if (at.phase === 'unsure') return [...notes, ...unsure]
    if (at.phase === 'gone') return [note('This no longer waits for your answer.')]
    if (at.phase === 'unread') return [note('This question could not be read.', 'bad'), acts(again(), ...open())]
    if (at.block === 'none') return [...notes, acts(...open())]
    if (at.block) return [...notes, note(BLOCKED[at.block]), acts(...open())]
    if (!questions) return [...notes, acts(...open())]
    if (at.phase === 'open' && !reply.single()) {
      const out = given.length && !doubt.length ? [note('Sent. What is left open can still be answered.', 'good')] : []
      return [...notes, ...unsure, ...out, acts(button('send', 'ask-act', 'Send', reply.submit), ...(questions > 1 ? [el('span', 'ask-count')] : []))]
    }
    return notes
  }

  /** What changes without rebuilding, so typing never loses its place. */
  function marks(): void {
    for (const b of root.querySelectorAll<HTMLButtonElement>('[data-option]')) {
      const [q, i] = b.dataset.option!.split('.').map(Number)
      const on = at.picks[q].options.includes(i)
      b.classList.toggle('on', on)
      b.setAttribute('aria-pressed', String(on))
      b.disabled = at.phase !== 'open'
    }
    const send = root.querySelector<HTMLButtonElement>('[data-f="send"]')
    if (send) send.disabled = !reply.ready()
    const count = root.querySelector('.ask-count')
    if (count) count.textContent = `${reply.answered()} of ${at.ask!.questions.length} answered`
  }

  /** "Show all" only when there is more than the two lines. */
  function fit(): void {
    const box = root.querySelector<HTMLElement>('.ask-context')
    const more = root.querySelector<HTMLElement>('[data-f="more"]')
    if (box?.clientHeight && more) more.hidden = !whole && box.scrollHeight <= box.clientHeight + 1
  }

  function draw(): void {
    try {
      build()
    } catch (e) {
      console.error('A question could not be drawn:', e)
      // No answer goes out that nobody can see or stop. Undo draws again.
      if (at.phase === 'pending') return reply.undo()
      clearInterval(tick)
      const to = opens()
      const acts = el('div', 'ask-acts')
      if (to) acts.append(button('open', 'ask-act', to.label, to.press))
      root.replaceChildren(el('div', 'ask-q', question()), acts)
      root.dataset.phase = 'failed'
    }
  }

  function build(): void {
    // Rebuilt only when it says something new: a running countdown and a text box stay as they are.
    const { picks: _, ...says } = at
    const now = JSON.stringify([says, whole, question(), opens()?.label])
    if (now === drawn) {
      marks()
      return fit()
    }
    drawn = now
    clearInterval(tick)
    const focused = root.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.f : undefined
    const answered = at.phase === 'sent' || at.phase === 'unsure'
    const parts: HTMLElement[] = []
    if (!at.ask || !at.ask.questions.some((q) => q.prompt)) parts.push(el('div', 'ask-q', question()))
    else {
      if (at.ask.context && !answered) parts.push(...context(at.ask.context))
      parts.push(...at.ask.questions.map((_, q) => questionGroup(q)))
    }
    const live = el('div', 'ask-status')
    live.setAttribute('role', 'status')
    live.append(...status())
    root.replaceChildren(...parts, ...(live.childElementCount ? [live] : []))
    root.dataset.phase = at.phase
    marks()
    fit()
    if (at.phase !== was) {
      if (was === 'pending' || at.phase === 'pending') moved()
      was = at.phase
    }
    if (focused) {
      const same = root.querySelector<HTMLButtonElement>(`[data-f="${focused}"]:not(:disabled)`)
      ;(same ?? root.querySelector<HTMLElement>('[data-f="undo"]'))?.focus({ preventScroll: true })
    }
  }

  return { el: root, reply, draw, fit }
}
