// What the panel shows from a board and the person's choices. Pure, so filters and counts are testable.
import { STATUSES, type Board, type BotCard, type ChatCard, type AgentRow, type ProjectGroup, type Status } from './protocol'

export type Prefs = {
  /** Empty: every status. */
  filters: Status[]
  /** Folded cards by key (`bot:<id>`, `project:<name>`); every card starts open. */
  folded: Record<string, boolean>
}

export const FIRST_FILTERS: readonly Status[] = ['working', 'needs-you', 'done']

export function mergePrefs(saved: unknown): Prefs {
  const s = (saved && typeof saved === 'object' ? saved : {}) as Partial<Prefs>
  return {
    // A saved empty list is a choice (show everything); only a first open gets the defaults.
    filters: Array.isArray(s.filters) ? STATUSES.filter((f) => s.filters!.includes(f)) : [...FIRST_FILTERS],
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

/** Chats and standalone agents, once each; a nested item or worker never counts by itself. */
export function countStatuses(board: Board): Record<Status, number> {
  const counts: Record<Status, number> = { working: 0, 'needs-you': 0, done: 0, idle: 0, failed: 0 }
  for (const bot of board.bots) for (const chat of bot.chats) counts[chat.status]++
  for (const project of board.projects) for (const agent of project.agents) counts[agent.status]++
  return counts
}

export function visibleBots(board: Board, prefs: Prefs): Array<{ bot: BotCard; chats: ChatCard[] }> {
  return board.bots
    .map((bot) => ({ bot, chats: bot.chats.filter((c) => passes(prefs, c.status)) }))
    .filter(({ chats }) => prefs.filters.length === 0 || chats.length > 0)
}

export function visibleProjects(board: Board, prefs: Prefs): Array<{ project: ProjectGroup; agents: AgentRow[] }> {
  return board.projects
    .map((project) => ({ project, agents: project.agents.filter((a) => passes(prefs, a.status)) }))
    .filter(({ agents }) => agents.length > 0)
}

export const STATUS_LABEL: Record<Status, string> = {
  working: 'Working',
  'needs-you': 'Needs you',
  done: 'Done',
  idle: 'Idle',
  failed: 'Failed'
}

/** "3 chats · 1 needs you · 1 working" */
export function summary(rows: Array<{ status: Status }>, noun: string): string {
  if (!rows.length) return `no open ${noun}s`
  const parts = [`${rows.length} ${noun}${rows.length === 1 ? '' : 's'}`]
  for (const s of ['needs-you', 'working', 'failed', 'done'] as Status[]) {
    const n = rows.filter((r) => r.status === s).length
    if (n) parts.push(`${n} ${STATUS_LABEL[s].toLowerCase()}`)
  }
  return parts.join(' · ')
}

/** One or two letters for a bot or project with no picture. */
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
