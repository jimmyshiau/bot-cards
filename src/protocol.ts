// What the worker hands the panel. Plain JSON, shared by both sides.

export type Status = 'working' | 'needs-you' | 'failed' | 'done' | 'idle'

export const STATUSES: readonly Status[] = ['working', 'needs-you', 'done', 'idle', 'failed']

/** Higher wins when several things are true at once (a chat replying while its worker asks you). */
export const STATUS_RANK: Record<Status, number> = {
  'needs-you': 5,
  working: 4,
  failed: 3,
  done: 2,
  idle: 1
}

/** What a click opens. */
export type OpenRequest =
  | { kind: 'bot-chat'; bot: string; chatId: string }
  | { kind: 'workspace'; workspaceId: string }

export type OpenResult = { ok: true } | { ok: false; error: string }

/** One supervised worker: a card inside an item, or right under the chat that started it. */
export type WorkerCard = {
  /** Its Dispatch id. */
  id: string
  title: string
  workspace: string | null
  status: Status
  /** The word on the card: "Working", "Stopped"… */
  word: string
  at: number | null
  open: OpenRequest | null
}

/** One open work item. */
export type ItemCard = {
  id: string
  number: number
  title: string
  /** How the filters read it. */
  status: Status
  /** The item's own status word: "In progress", "Waiting"… */
  word: string
  at: number | null
  /** The question for you, or what a waiting item waits for. */
  note: string | null
  workers: WorkerCard[]
  /** Linked workers that ended more than 30 minutes ago. */
  finished: number
  open: OpenRequest | null
}

export type ChatCard = {
  id: string
  title: string
  /** The strongest among the chat, its items and its workers. */
  status: Status
  /** One short phrase on why the status is what it is, for the tooltip. */
  why: string
  at: number | null
  preview: string | null
  items: ItemCard[]
  /** Workers with no open item. */
  workers: WorkerCard[]
  finished: number
  open: OpenRequest | null
}

export type BotCard = {
  id: string
  name: string
  paused: boolean
  status: Status
  /** Chats with an open pane, an open item, or a worker still showing. */
  chats: ChatCard[]
  /** The newest activity of any of its chats, closed ones too. */
  at: number | null
}

/** An agent no bot started. */
export type AgentRow = {
  id: string
  title: string
  status: Status
  why: string
  at: number | null
  preview: string | null
  workspace: string | null
  open: OpenRequest | null
}

export type ProjectGroup = {
  id: string
  name: string
  status: Status
  agents: AgentRow[]
  at: number | null
}

export type Board = {
  at: number
  bots: BotCard[]
  projects: ProjectGroup[]
  /** Sources that failed this round; the rest of the board is still current. */
  errors: string[]
}

/** A bot's picture: its uploaded image, or its mascot drawn on its color. */
export type BotAvatar = { src: string | null; color: string | null }
