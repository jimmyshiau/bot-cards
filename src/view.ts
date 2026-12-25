// What the panel shows from a board and the person's choices. Pure, so filters and counts are testable.
import { STATUSES, STATUS_RANK, type AskQuestion, type Board, type BotCard, type ChatCard, type ItemCard, type Pick, type Status } from './protocol'

/** After the number of bots, while these are the last known ones. */
export function oldNote({ old }: Board, now: number): string {
  if (!old) return ''
  const ago = timeAgo(old.since, now)
  return ` · not current${ago && ago !== 'now' ? `, read ${ago} ago` : ''}`
}

/** A worker that restarted while Orca's tool cannot be started knows no bots; the ones on screen stay, as old ones. */
export function keepBots(before: Board | null, now: Board): Board {
  if (!now.old || now.bots.length || !before?.bots.length) return now
  return { ...now, bots: before.bots, old: { since: before.old ? before.old.since : before.at } }
}

/** The board with the question of these items open, as if no message had come in since: someone is answering there. */
export function keepOpen(board: Board, held: (item: ItemCard) => boolean): Board {
  const stronger = <T extends { status: Status }>(card: T, status: Status): T => (STATUS_RANK[status] > STATUS_RANK[card.status] ? { ...card, status } : card)
  const bots = board.bots.map((bot) => {
    const chats = bot.chats.map((chat) => {
      if (!chat.items.some((item) => item.since && held(item))) return chat
      let asks = false
      const items = chat.items.map((item): ItemCard => {
        if (!item.since || !held(item)) return item
        asks = true
        return { ...item, since: null, status: 'needs-you', word: 'Needs you' }
      })
      return asks ? stronger({ ...chat, items }, 'needs-you') : chat
    })
    return chats.some((c, i) => c !== bot.chats[i]) ? stronger({ ...bot, chats }, chats.some((c) => c.status === 'needs-you') ? 'needs-you' : 'idle') : bot
  })
  return { ...board, bots }
}

export type Prefs = {
  /** Empty: every status. */
  filters: Status[]
  /** The choices this version knows: 2 added Waiting. */
  version: 2
  /** The computer's CPU and memory at the top. */
  machine: boolean
  /** Folded cards by key (`bot:<id>`); every card starts open. */
  folded: Record<string, boolean>
}

export const FIRST_FILTERS: readonly Status[] = ['working', 'needs-you', 'done', 'waiting']

export function mergePrefs(saved: unknown): Prefs {
  const s = (saved && typeof saved === 'object' ? saved : {}) as Partial<Prefs>
  // Waiting is turned on once for a choice made before it existed. An empty one shows everything already.
  const addWaiting = s.version !== 2 && !!s.filters?.length
  return {
    version: 2,
    machine: s.machine !== false,
    // A saved empty list is a choice (show everything); only a first open gets the defaults.
    filters: Array.isArray(s.filters) ? STATUSES.filter((f) => s.filters!.includes(f) || (addWaiting && f === 'waiting')) : [...FIRST_FILTERS],
    folded: Object.fromEntries(Object.entries(s.folded ?? {}).filter(([, v]) => v === true))
  }
}

export function toggleFilter(prefs: Prefs, status: Status): Prefs {
  const on = prefs.filters.includes(status)
  return { ...prefs, filters: on ? prefs.filters.filter((f) => f !== status) : [...prefs.filters, status] }
}

export function toggleFold(prefs: Prefs, key: string): Prefs {
  const { [key]: was, ...rest } = prefs.folded
  return { ...prefs, folded: was ? rest : { ...rest, [key]: true } }
}

export function passes(prefs: Prefs, status: Status): boolean {
  return prefs.filters.length === 0 || prefs.filters.includes(status)
}

const isWaiting = (item: ItemCard) => item.status === 'waiting'

/** Bot chats, once each; Waiting counts the waiting and planned items themselves. */
export function countStatuses(board: Board): Record<Status, number> {
  const counts: Record<Status, number> = { working: 0, 'needs-you': 0, done: 0, waiting: 0, idle: 0, failed: 0 }
  const chats = board.bots.flatMap((bot) => bot.chats)
  for (const chat of chats) if (chat.status !== 'waiting') counts[chat.status]++
  counts.waiting = new Set(chats.flatMap((chat) => chat.items.filter(isWaiting)).map((item) => item.id)).size
  return counts
}

/** `quiet`: the chat shows only for its waiting items. */
export type VisibleChat = ChatCard & { quiet: boolean }

function visibleChat(prefs: Prefs, chat: ChatCard): VisibleChat[] {
  if (passes(prefs, chat.status)) return [{ ...chat, quiet: chat.status === 'waiting' }]
  if (!prefs.filters.includes('waiting') || !chat.items.some(isWaiting)) return []
  return [{ ...chat, quiet: true, items: chat.items.filter(isWaiting), workers: [], finished: 0 }]
}

export function visibleBots(board: Board, prefs: Prefs): Array<{ bot: BotCard; chats: VisibleChat[] }> {
  return board.bots
    .map((bot) => ({ bot, chats: bot.chats.flatMap((c) => visibleChat(prefs, c)) }))
    .filter(({ chats }) => prefs.filters.length === 0 || chats.length > 0)
}

export const STATUS_LABEL: Record<Status, string> = {
  working: 'Working',
  'needs-you': 'Needs you',
  done: 'Done',
  waiting: 'Waiting',
  idle: 'Idle',
  failed: 'Failed'
}

/** "3 chats · 1 needs you · 1 working" */
export function summary(chats: ChatCard[]): string {
  if (!chats.length) return 'no open chats'
  const parts = [`${chats.length} chat${chats.length === 1 ? '' : 's'}`]
  for (const s of ['needs-you', 'working', 'failed', 'done'] as Status[]) {
    const n = chats.filter((c) => c.status === s).length
    if (n) parts.push(`${n} ${STATUS_LABEL[s].toLowerCase()}`)
  }
  return parts.join(' · ')
}

/** The questions these picks answer. */
export function answeredIn(picks: Pick[]): number[] {
  return picks.flatMap((p, q) => (p?.options?.length || String(p?.other ?? '').trim() ? [q] : []))
}

/** Each question's answer in words: the picked options in their order, then what was typed. Empty: not answered. */
export function saidBy(questions: AskQuestion[], picks: Pick[]): string[] {
  return questions.map((q, i) =>
    [...[...picks[i].options].sort((a, b) => a - b).map((at) => q.options[at].label), picks[i].other.trim()].filter(Boolean).join(', ')
  )
}

/** One or two letters for a bot with no picture. */
export function initials(name: string): string {
  const words = name.replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).filter(Boolean)
  if (!words.length) return '?'
  return (words.length > 1 ? words[0][0] + words[1][0] : words[0].slice(0, 2)).toUpperCase()
}

export function timeAgo(at: number | null, now: number): string {
  if (!at) return ''
  const s = Math.max(0, Math.round((now - at) / 1000))
  if (s < 45) return 'now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.round(m / 60)
  if (h < 24) return `${h}h`
  return `${Math.round(h / 24)}d`
}
