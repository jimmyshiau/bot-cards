// An agent's messages: what is kept of `orca agent read`, how it is grouped, and when it is read again.
// Shared with the panel, no DOM. Based on Fleet Flow's pick.js, talk.js and words.js by ClayGao (MIT).
import type { TalkEntry, TalkInfo, TalkView } from './protocol'

const MAX_TEXT = 8000
const MAX_KEPT = 400
/** How often an open conversation is read while its agent works. */
export const TALK_POLL_MS = 4000

const list = (value: unknown): any[] => (Array.isArray(value) ? value : [])

function words(value: unknown): string {
  if (typeof value !== 'string') return ''
  const clean = value
    .replace(/\r\n?/g, '\n')
    // Control characters, and the ones that turn the reading direction around.
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]+/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return clean.length > MAX_TEXT ? `${clean.slice(0, MAX_TEXT)}…` : clean
}

const MAIL_HEAD = /^─{2,} From: [^\n]*?\(([\w:-]{1,120})\)[^\n]*─{2,}[ \t]*$/m
const MAIL_END = /^─{20,}[ \t]*$/m
const MAIL_NOTE = /^(?:\s*\[(?:Agent mail\.|Orca:) [^\n]*\](?=\s|$)\s*)+/

/** Mail from other agents arrives as the user's words. Splits it off, without the notes Orca adds to it. */
function splitMail(text: string): { mail: Array<{ from: string; text: string }>; rest: string } {
  const mail: Array<{ from: string; text: string }> = []
  let rest = text.replace(/\r\n?/g, '\n').trimStart()
  for (let head = MAIL_HEAD.exec(rest); head?.index === 0; head = MAIL_HEAD.exec(rest)) {
    const inside = rest.slice(head[0].length)
    const end = MAIL_END.exec(inside)
    const lines = (end ? inside.slice(0, end.index) : inside)
      .split('\n')
      .filter((line) => !/^\[Reply: orca orchestration reply [^\n]*\]\s*$/.test(line))
      .map((line) => line.replace(/^Subject: (.+)$/, '**$1**'))
    mail.push({ from: head[1].toLowerCase(), text: lines.join('\n').replace(MAIL_NOTE, '') })
    rest = end ? inside.slice(end.index + end[0].length).replace(MAIL_NOTE, '').trimStart() : ''
  }
  return { mail, rest }
}

/** What the panel may show of `orca agent read`. Of a tool only its name; never what went in or came out. */
export function pickTalk(result: any, nameOf: (address: string) => string | null = () => null): TalkView {
  const entries: TalkEntry[] = []
  const say = (who: string, raw: unknown) => {
    const text = words(raw)
    if (text) entries.push({ who, text })
  }
  const tool = (t: any) => {
    const name = words(t?.name).slice(0, 80)
    if (name) entries.push({ tool: name, running: t.state === 'running' || t.state === 'pending' })
  }
  for (const e of list(result?.entries)) {
    if (e?.kind === 'tool') tool(e)
    else if (e?.kind === 'message') {
      if (e.role === 'user' && typeof e.text === 'string') {
        const { mail, rest } = splitMail(e.text)
        for (const m of mail) say(`From ${nameOf(m.from) ?? 'another agent'}`, m.text)
        say('You', rest)
      } else if (words(e.text) !== 'NO_REPLY') say(e.role === 'assistant' ? '' : 'System', e.text)
      list(e.tools).forEach(tool)
    } else if (e?.kind === 'question') say(e.pending ? 'Waiting for your answer' : 'Asked you', e.text)
    // Its text can be the command it wants to run, which is tool input.
    else if (e?.kind === 'approval' && e.pending) say('Permission', 'Waiting for your answer in the chat')
    else if (e?.kind === 'error') say('Error', e.text)
  }
  return { entries, older: result?.limited === true }
}

const same = (a: TalkEntry, b: TalkEntry) => ('tool' in a ? 'tool' in b && a.tool === b.tool : 'text' in b && a.who === b.who && a.text === b.text)
const grown = (a: TalkEntry, b: TalkEntry) => same(a, b) || ('text' in a && 'text' in b && a.who === b.who && b.text.startsWith(a.text))

/** Adds a newer read to what is shown, so messages above do not vanish while someone reads them. */
export function mergeEntries(old: TalkEntry[], next: TalkEntry[], again = true): TalkEntry[] {
  for (let from = Math.max(0, old.length - next.length); from < old.length; from++) {
    const tail = old.slice(from)
    if (tail.every((e, i) => (i === tail.length - 1 ? grown(e, next[i]) : same(e, next[i])))) {
      return [...old.slice(0, from), ...next].slice(-MAX_KEPT)
    }
  }
  // A question that was answered is gone from the end; what came before it still fits.
  return again && old.length > 1 ? mergeEntries(old.slice(0, -1), next, false) : next
}

/** A message, or one quiet line for a run of tool calls: "Bash ×3 · Read". */
export type Block = { who: string; text: string } | { tools: string }

export function blocksOf(entries: TalkEntry[]): Block[] {
  const blocks: Block[] = []
  let run: Array<{ name: string; n: number }> = []
  let running = false
  const close = () => {
    if (run.length) blocks.push({ tools: run.map(({ name, n }) => (n > 1 ? `${name} ×${n}` : name)).join(' · ') + (running ? ' …' : '') })
    run = []
    running = false
  }
  for (const e of entries) {
    if ('tool' in e) {
      const last = run[run.length - 1]
      if (last?.name === e.tool) last.n++
      else run.push({ name: e.tool, n: 1 })
      running ||= e.running
    } else {
      close()
      blocks.push(e)
    }
  }
  close()
  return blocks
}

export type Piece = { text: string; bold?: boolean; code?: boolean; block?: boolean }

const INLINE = /\*\*(?=\S)([^\n]{0,1000}?\S)\*\*|`([^`\n]{1,1000})`|!?\[([^\]\n]{0,200})\]\(([^\s)]{1,1000})\)/g

function inline(text: string, bold: boolean, out: Piece[]): void {
  const add = (piece: Piece) => piece.text && out.push(bold ? { ...piece, bold } : piece)
  let from = 0
  for (const m of text.matchAll(INLINE)) {
    add({ text: text.slice(from, m.index) })
    from = m.index + m[0].length
    if (m[1]) inline(m[1], true, out)
    else if (m[2]) add({ text: m[2], code: true })
    else add({ text: m[3] && m[3] !== m[4] ? `${m[3]} (${m[4]})` : m[4] })
  }
  add({ text: text.slice(from) })
}

/** Bold, code, lists and headings as plain pieces of text; everything else, HTML too, stays as typed. */
export function piecesOf(text: string): Piece[] {
  const out: Piece[] = []
  let lines: string[] = []
  let code: { fence: string; lines: string[] } | null = null
  const flush = () => {
    inline(lines.join('\n').replace(/^\n+|\n+$/g, ''), false, out)
    lines = []
  }
  const endCode = () => {
    if (code?.lines.length) out.push({ text: code.lines.join('\n'), code: true, block: true })
    code = null
  }
  for (const line of text.split('\n')) {
    const fence = /^[ \t]*(`{3,}|~{3,})/.exec(line)?.[1]
    if (code) {
      if (fence?.startsWith(code.fence)) endCode()
      else code.lines.push(line)
    } else if (fence) {
      flush()
      code = { fence, lines: [] }
    } else {
      lines.push(line.replace(/^[ \t]*#{1,6}[ \t]+(.*\S)[ \t]*$/, (_, title) => (title.includes('**') ? title : `**${title}**`)).replace(/^([ \t]*)[-*+][ \t]+/, '$1• '))
    }
  }
  endCode()
  flush()
  return out
}

const MARKS =
  /`([^`]+)`|!?\[([^\]]*)\]\([^)\s]*(?:\)|$)|\*\*(?=\S)(.*?\S)\*\*|(?<![\w)])\*\*(?=\S)([^*]*)$|`([^`]*)$/g

/** The words of a reply without its Markdown marks. It may be cut off, or already be on one line. */
export function plainLine(text: string): string {
  const bare = (s: string): string => s.replace(MARKS, (_, code, label, bold, openBold, openCode) => code ?? label ?? openCode ?? bare(bold ?? openBold))
  const lines = text
    .slice(0, MAX_TEXT)
    .replace(/`{3,}(?:\w+(?=\s))?/g, ' ')
    .split('\n')
    .map((line) => line.replace(/^\s*(?:>\s?)*(?:#{1,6}\s+)?(?:[-*+]\s+|\d{1,2}[.)]\s+)?/, '').replace(/\s#{2,6}\s+/g, ' '))
  return bare(lines.join(' ').replace(/\s+/g, ' ').trim())
}

/** One opened conversation, as far as reading it goes. */
export type TalkRead = { reading: boolean; readAt: number; rev: string }

/** Only for a card that is open and on screen: at once, when its agent's status changed, and while it works. */
export function dueToRead(read: TalkRead, info: TalkInfo, now: number): boolean {
  if (!info.session || read.reading) return false
  return read.rev !== info.rev || (info.busy && now - read.readAt >= TALK_POLL_MS)
}
