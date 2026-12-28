// What the worker hands the panel. Plain JSON, shared by both sides.

export type Status = 'working' | 'needs-you' | 'failed' | 'done' | 'waiting' | 'idle'

export const STATUSES: readonly Status[] = ['working', 'needs-you', 'done', 'waiting', 'idle', 'failed']

/** Higher wins when several things are true at once (a chat replying while its worker asks you). */
export const STATUS_RANK: Record<Status, number> = {
  'needs-you': 6,
  working: 5,
  failed: 4,
  done: 3,
  waiting: 2,
  idle: 1
}

/** What a click opens. */
export type OpenRequest =
  | { kind: 'bot-chat'; bot: string; chatId: string }
  | { kind: 'workspace'; workspaceId: string }

export type OpenResult = { ok: true } | { ok: false; error: string }

/** Whose messages a card can show, and when to read them again. */
export type TalkInfo = {
  /** The agent's session id; null when Orca does not say. */
  session: string | null
  /** It is working now. */
  busy: boolean
  /** Changes when its status does. */
  rev: string
}

/** `who` is empty for the agent's own words. */
export type TalkEntry = { who: string; text: string } | { tool: string; running: boolean }

/** An agent's newest messages, oldest first. `older`: there are more before these. */
export type TalkView = { entries: TalkEntry[]; older: boolean }

/** One supervised worker, however many tasks it was given: a card inside an item, or right under the chat that started it. */
export type WorkerCard = {
  /** The Dispatch id of its newest task. */
  id: string
  title: string
  workspace: string | null
  status: Status
  /** The word on the card: "Working", "Stopped"… */
  word: string
  at: number | null
  open: OpenRequest | null
  talk: TalkInfo
}

/** One open work item. */
export type ItemCard = {
  id: string
  number: number
  title: string
  /** How the filters read it: Waiting is a waiting or a planned item. */
  status: Status
  /** The item's own status word: "In progress", "Waiting"… */
  word: string
  at: number | null
  /** The chat that made it, when it is drawn under another one. */
  madeIn: string | null
  /** The question for you, or what a waiting item waits for. */
  note: string | null
  /** The question that can be answered on the card, for Needs you. */
  ask: { uid: string; event: string } | null
  /** A message came into the chat after its question was asked: when, and whether the chat is still on it. */
  since: { at: number; replying: boolean } | null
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
  talk: TalkInfo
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

export type Board = {
  at: number
  bots: BotCard[]
  /** Sources that failed this round; the rest of the board is still current. */
  errors: string[]
  /** Set while Orca's command line tool cannot be started: these are the last known bots, read at `since` (null: never). */
  old?: { since: number | null }
}

/** `cpu` is percent of the whole machine, `memory` is bytes. `parts`: its chats and workers, most memory first. */
export type BotUsage = { cpu: number; memory: number; parts: Array<{ name: string; cpu: number; memory: number }> }

/** By bot id; only bots with something running. */
export type Usage = Record<string, BotUsage>

/** How short of memory a Mac's kernel says it is. */
export type Pressure = 'normal' | 'warning' | 'critical'

/**
 * One reading of the whole computer: `cpu` in percent of all cores, `used` memory in bytes; null when not read.
 * Only a Mac has `pressure` and `swap` (bytes used). `gpus`: the percent of
 * each GPU at its index, where it was read.
 */
export type MachineSample = { at: number; cpu: number | null; used: number | null; pressure?: Pressure; swap?: number; gpus?: Array<number | null> }

/**
 * One GPU; null for what it does not say. `index`: its fixed place among the computer's GPUs, from 0. `name`: plain text
 * from the driver. Memory in bytes; `shared`: it is part of the computer's memory.
 */
export type Gpu = { index: number; name: string | null; percent: number | null; used: number | null; total: number | null; temp: number | null; shared: boolean }

/** Temperatures in °C. GPUs by index; `several`: more than one was seen, even if only one answers now. */
export type Graphics = { cpuTemp: number | null; gpus: Gpu[]; several: boolean }

/** The last 15 minutes, oldest first. `at`: the newest reading; `total`: all memory, in bytes. */
export type Machine = { at: number; cores: number; total: number | null; samples: MachineSample[]; graphics?: Graphics }

export type AskQuestion = {
  prompt: string
  options: Array<{ label: string; detail: string }>
  recommended: number | null
  /** Several options can be picked. */
  multi: boolean
}

/** A question for the owner, word for word. */
export type Ask = { event: string; context: string; questions: AskQuestion[] }

/** Why a question can only be answered in its chat. `moved`: the item was handed over since. `none`: a comment that asks nothing. */
export type AskBlock = 'closed' | 'moved' | 'unreadable' | 'none'

/** An answer that went out, in words. `unsure`: Orca did not confirm it. */
export type Given = { state: 'sent' | 'unsure'; said: string }

/** By question; null for one that is still open. */
export type GivenList = Array<Given | null>

export type AskView = {
  /** Null: nothing waits for the owner any more. */
  ask: Ask | null
  block: AskBlock | null
  given: GivenList
  canRetry: boolean
}

/** One question's answer: option numbers from 0, and typed words. Neither: the question is left open. */
export type Pick = { options: number[]; other: string }

/** `picks`: one per question. `before`: questions the panel knows an answer went out for. */
export type AnswerRequest = { uid: string; event: string; picks: Pick[]; before: number[]; retry: boolean }

export type AnswerResult =
  /** `given`: every answer the worker knows of. Unsure: Orca did not confirm it. */
  | { result: 'sent' | 'unsure'; given: GivenList; canRetry: boolean }
  /** Nothing was sent: the question is not the one on the card, or its chat cannot take an answer. */
  | { result: 'changed'; view: AskView }
  /** Nothing was sent. `given`: some of these questions were answered before. */
  | { result: 'failed'; error: string; given?: GivenList }

/** A bot's picture: its uploaded image, or its mascot drawn on its color. */
export type BotAvatar = { src: string | null; color: string | null }
