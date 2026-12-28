// Builds the board from what Orca reports. Pure: no IO, so every status rule is testable.
import type { Since } from './since'
import { plainLine } from './talk'
import {
  STATUS_RANK,
  type Board,
  type BotCard,
  type ChatCard,
  type ItemCard,
  type OpenRequest,
  type Status,
  type TalkInfo,
  type WorkerCard
} from './protocol'

export type RawBot = { id: string; name: string; paused?: boolean }

/** A row of `orca bot chats --all`. */
export type RawChat = {
  id: string
  title?: string | null
  lastActivityAt?: number | null
  lastAsked?: string | null
  lastSaid?: string | null
  home?: boolean
  closed?: boolean
}

/** A row of `orca agent list`: one per open pane (chat or terminal agent). */
export type RawAgent = {
  orcaSessionId?: string | null
  kind?: string
  agent?: string | null
  state?: string | null
  worktreeId?: string | null
  workspace?: string | null
  title?: string | null
  lastAssistantMessage?: string | null
  updatedAt?: number | null
  paneKey?: string | null
}

/** A row of the host's `workspace.list`. */
export type RawWorkspace = {
  id: string
  kind: string
  name: string
  project?: string | null
  path: string
  hostId?: string | null
}

/** A supervised worker, joined with its Dispatch record and its task's title. */
export type RawWorker = {
  dispatchId: string
  state?: string | null
  liveness?: string | null
  /** `<repoId>::<path>` or `folder:<id>`. */
  worktreeId?: string | null
  title?: string | null
  /** The chat or agent that started it. */
  creatorSessionId?: string | null
  /** The worker that started it, when one did. */
  creatorDispatchId?: string | null
  /** The earlier Dispatch of the same worker, when this is a follow-up task. */
  followUpOf?: string | null
  /** The item it was started for, as Orca recorded it. */
  originItemUid?: string | null
  /** The worker's own agent. */
  assigneeSessionId?: string | null
  assigneePaneKey?: string | null
  startedAt?: number | null
  completedAt?: number | null
}

export type RawItemLink = { ref: string; state: string | null; name: string | null }

/** An open work item. */
export type RawItem = {
  uid: string | null
  number: number
  title: string
  status: string
  /** The open question, for Needs you. */
  question: string | null
  /** The event that asked it. */
  questionEvent: string | null
  /** The chat that asked it. */
  askedBy?: string | null
  /** What it waits for, for Waiting. */
  waitFor: string | null
  /** The chat that made it. It stays the same when another chat takes the item over. */
  chatId: string | null
  chatTitle?: string | null
  lastActivityAt: number | null
  /** Its worker (dispatch) links. */
  links: RawItemLink[]
}

/** The last outcome an `agent.status.changed` event reported for a session, when it failed. */
export type Outcome = { outcome: string; at: number }

export type BoardInputs = {
  now: number
  bots: RawBot[]
  chatsByBot: Record<string, RawChat[]>
  itemsByBot: Record<string, RawItem[]>
  agents: RawAgent[]
  workspaces: RawWorkspace[]
  /** Newest first. */
  workers: RawWorker[]
  /** Workers Orca no longer lists, kept only to follow who started whom. */
  lineage?: RawWorker[]
  outcomes: Record<string, Outcome>
  /** Chats a new message came into, as far as that is certain. */
  since?: Record<string, Since>
  errors: string[]
  old?: { since: number | null }
}

/** Finished within this long reads as Done and keeps its card. */
export const DONE_WINDOW_MS = 30 * 60_000
/** Older workers an item in Needs you still shows, so that you can get to the workspaces you have to review. */
export const REVIEW_CARDS = 4

/** What Orca calls the runs it does on its own in a bot's home. They are never chats and cannot be opened. */
const OWN_RUNS = new Set(['Look around', 'Tidy-up'])
const isOwnRun = (agent: RawAgent): boolean => OWN_RUNS.has(agent.title ?? '')

const SUCCEEDED = new Set(['succeeded', 'completed'])
const FAILED = new Set(['failed', 'abandoned'])
const SETTLED = new Set([...SUCCEEDED, ...FAILED, 'stopped', 'cancelled', 'canceled'])

const ITEM_WORD: Record<string, string> = {
  needs_you: 'Needs you',
  in_progress: 'In progress',
  waiting: 'Waiting',
  planned: 'Planned'
}
/** Which item keeps a worker that several items link. */
const ITEM_ORDER = ['in_progress', 'needs_you', 'waiting', 'planned']

export function isSettled(state: string | null | undefined): boolean {
  return SETTLED.has(String(state ?? ''))
}

export function topStatus(statuses: Status[]): Status {
  return statuses.reduce<Status>((best, s) => (STATUS_RANK[s] > STATUS_RANK[best] ? s : best), 'idle')
}

/** One spelling per path: Windows reports the same folder with either slash and any case. */
export function pathKey(path: string): string {
  const windows = /^[a-z]:[\\/]/i.test(path) || path.startsWith('\\\\')
  const p = (windows ? path.replace(/\\/g, '/').toLowerCase() : path).replace(/\/+$/, '')
  return p || path
}

/** `agent list` names a worktree `<repoId>::<path>`, a folder `folder:<id>`. */
export function workspaceKeyOf(worktreeId: string | null | undefined): { path?: string; id?: string } {
  if (!worktreeId) return {}
  if (worktreeId.startsWith('folder:')) return { id: worktreeId }
  const at = worktreeId.indexOf('::')
  return at >= 0 ? { path: worktreeId.slice(at + 2) } : { id: worktreeId }
}

/** `structured-agent-session-<orcaSessionId>:<pane>` → the session id. */
export function sessionIdOfPane(paneKey: string | null | undefined): string | null {
  const m = /structured-agent-session-([0-9a-f-]{36})/i.exec(paneKey ?? '')
  return m ? m[1].toLowerCase() : null
}

function clean(text: string | null | undefined, max = 240): string | null {
  const t = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!t) return null
  const chars = Array.from(t)
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : t
}

/** The last reply on one line, without Markdown marks; a bot's "nothing to say" marker is not a reply. */
function reply(text: string | null | undefined): string | null {
  const t = clean(plainLine(text ?? ''))
  return t === 'NO_REPLY' ? null : t
}

function needsYouState(state: string | null | undefined): boolean {
  return state === 'blocked' || state === 'waiting'
}

function maxTime(...values: Array<number | null | undefined>): number | null {
  const known = values.filter((v): v is number => typeof v === 'number' && v > 0)
  return known.length ? Math.max(...known) : null
}

const newest = (a: { at: number | null }, b: { at: number | null }) => (b.at ?? 0) - (a.at ?? 0)

type WorkerView = {
  /** Live and recent ones get a card; old ones only count as finished. */
  phase: 'live' | 'recent' | 'old'
  card: WorkerCard
}

type Ctx = {
  inputs: BoardInputs
  agentBySession: Map<string, RawAgent>
  agentByPane: Map<string, RawAgent>
  workspaceById: Map<string, RawWorkspace>
  workspaceByPath: Map<string, RawWorkspace>
  botByChat: Map<string, RawBot>
  botByFolder: Map<string, RawBot>
  /** Workers, and those no longer listed: by Dispatch, and the newest of each session. */
  byDispatch: Map<string, RawWorker>
  bySession: Map<string, RawWorker>
}

function workspaceOf(ctx: Ctx, worktreeId: string | null | undefined): RawWorkspace | undefined {
  const key = workspaceKeyOf(worktreeId)
  if (key.id) return ctx.workspaceById.get(key.id)
  return key.path ? ctx.workspaceByPath.get(pathKey(key.path)) : undefined
}

function workspaceName(ws: RawWorkspace | undefined, worktreeId: string | null | undefined, fallback?: string | null): string | null {
  // Every project's own checkout is called "main"; its project says which one.
  if (ws) return /^(main|master)$/.test(ws.name) && ws.project ? `${ws.project} / ${ws.name}` : ws.name
  return clean(fallback) ?? (workspaceKeyOf(worktreeId).path?.split(/[\\/]/).filter(Boolean).pop() || null)
}

const openWorkspace = (ws: RawWorkspace | undefined): OpenRequest | null =>
  ws ? { kind: 'workspace', workspaceId: ws.id } : null

/** The worker's own agent, found by session or pane, never by a workspace it may share. */
function agentOfWorker(ctx: Ctx, w: RawWorker): RawAgent | undefined {
  const session = w.assigneeSessionId ?? sessionIdOfPane(w.assigneePaneKey)
  return (
    (session ? ctx.agentBySession.get(session) : undefined) ??
    (w.assigneePaneKey ? ctx.agentByPane.get(w.assigneePaneKey) : undefined)
  )
}

const talkOf = (session: string | null | undefined, agent: RawAgent | undefined): TalkInfo => ({
  session: session ?? null,
  busy: agent?.state === 'working',
  rev: `${agent?.state ?? ''} ${agent?.updatedAt ?? ''}`
})

/** For an agent in a bot's home that `bot chats` does not list. */
const unlistedName = (agent: RawAgent | undefined, max: number): string =>
  agent?.kind === 'terminal' ? (clean(agent.title, max) ?? 'Terminal') : 'New chat'

/** One status for a session on its own, without its items and workers. */
function ownStatus(ctx: Ctx, id: string, agent: RawAgent | undefined, at: number | null): { status: Status; why: string } {
  const { now, outcomes } = ctx.inputs
  if (needsYouState(agent?.state)) return { status: 'needs-you', why: 'Waiting for your answer' }
  if (agent?.state === 'working') return { status: 'working', why: 'Replying now' }
  // After a /clear the chat keeps its id, while its pane and Orca's events name the session that runs it now.
  for (const key of [id, sessionIdOfPane(agent?.paneKey)]) {
    const outcome = key ? outcomes[key] : undefined
    if (outcome?.outcome === 'failure' && (at === null || outcome.at >= at - 5_000)) return { status: 'failed', why: 'Last turn failed' }
  }
  if (agent?.state === 'done' && at !== null && now - at < DONE_WINDOW_MS) return { status: 'done', why: 'Finished recently' }
  return { status: 'idle', why: agent ? 'Idle' : 'No open tab' }
}

const sessionOf = (ctx: Ctx, w: RawWorker): string | null =>
  w.assigneeSessionId ?? sessionIdOfPane(w.assigneePaneKey) ?? agentOfWorker(ctx, w)?.orcaSessionId ?? null

/**
 * Every task a worker was given is a Dispatch of its own. This tells which ones are the same worker: they
 * share its session or its terminal, or one names the other as the task it follows up.
 */
function sameWorker(ctx: Ctx, workers: RawWorker[]): (dispatchId: string) => string {
  const parent = new Map<string, string>()
  const find = (key: string): string => {
    let at = key
    for (let up = parent.get(at); up; up = parent.get(at)) at = up
    return at
  }
  const join = (a: string, b: string) => {
    const [x, y] = [find(a), find(b)]
    if (x !== y) parent.set(x, y)
  }
  const sessions = new Map(workers.map((w) => [w.dispatchId, sessionOf(ctx, w)]))
  for (const w of workers) {
    const session = sessions.get(w.dispatchId)
    if (session) join(`dispatch:${w.dispatchId}`, `session:${session}`)
    else if (w.assigneePaneKey) join(`dispatch:${w.dispatchId}`, `pane:${w.assigneePaneKey}`)
    if (!w.followUpOf) continue
    const before = sessions.get(w.followUpOf)
    if (!session || !before || session === before) join(`dispatch:${w.dispatchId}`, `dispatch:${w.followUpOf}`)
  }
  return (dispatchId) => find(`dispatch:${dispatchId}`)
}

/** The agent keeps the title of its first task, so it cannot stand in for a follow-up's. */
const titleOf = (w: RawWorker, agent: RawAgent | undefined, max: number): string =>
  clean(w.title, max) ?? (w.followUpOf ? 'Follow-up task' : clean(agent?.title, max)) ?? 'Worker'

/** `current`: this is its agent's newest Dispatch, so what the agent does now is about it. */
function viewWorker(ctx: Ctx, w: RawWorker, current: boolean): WorkerView {
  const found = agentOfWorker(ctx, w)
  const agent = current ? found : undefined
  const ws = workspaceOf(ctx, w.worktreeId ?? found?.worktreeId)
  const card = (status: Status, word: string, at: number | null): WorkerCard => ({
    id: w.dispatchId,
    title: titleOf(w, found, 160),
    workspace: workspaceName(ws, w.worktreeId, found?.workspace),
    status,
    word,
    at,
    open: openWorkspace(ws),
    talk: talkOf(w.assigneeSessionId ?? sessionIdOfPane(w.assigneePaneKey) ?? found?.orcaSessionId, found)
  })
  const at = maxTime(agent?.updatedAt) ?? w.startedAt ?? null
  // The agent's own state first: a person can go on with a worker after its task was reported done.
  if (needsYouState(agent?.state)) return { phase: 'live', card: card('needs-you', 'Needs you', at) }
  if (agent?.state === 'working') return { phase: 'live', card: card('working', 'Working', at) }

  if (!isSettled(w.state) && w.liveness !== 'exited') {
    // Its turn is over while its task is not: it waits on the chat that started it.
    if (agent) return { phase: 'live', card: card('idle', 'Idle', at) }
    if (w.liveness === 'live' || w.state === 'starting') return { phase: 'live', card: card('working', 'Working', at) }
  }
  const endedAt = w.completedAt ?? maxTime(agent?.updatedAt)
  const phase = endedAt !== null && ctx.inputs.now - endedAt < DONE_WINDOW_MS ? 'recent' : 'old'
  if (SUCCEEDED.has(String(w.state))) return { phase, card: card('done', 'Done', endedAt) }
  if (FAILED.has(String(w.state))) return { phase, card: card('failed', 'Failed', endedAt) }
  return { phase, card: card('idle', 'Stopped', endedAt) }
}

/** Was its Dispatch record read? Until then nothing is known about who started it. */
const isKnown = (w: RawWorker): boolean => w.startedAt !== undefined || w.creatorSessionId !== undefined

/** Follows who started whom up to a bot's chat. Undefined: that takes a Dispatch that is still to be read. */
function chatThatStarted(ctx: Ctx, worker: RawWorker): string | null | undefined {
  const { byDispatch, bySession } = ctx
  const seen = new Set<string>()
  let w: RawWorker | undefined = worker
  while (w && !seen.has(w.dispatchId)) {
    seen.add(w.dispatchId)
    if (!isKnown(w)) return undefined
    const session: string | null = w.creatorSessionId ?? null
    if (session && ctx.botByChat.has(session)) return session
    w = (w.creatorDispatchId ? byDispatch.get(w.creatorDispatchId) : undefined) ?? (session ? bySession.get(session) : undefined)
  }
  return null
}

function firstOf<T, R>(all: T[], pick: (one: T) => R | null | undefined): R | null {
  for (const one of all) {
    const found = pick(one)
    if (found) return found
  }
  return null
}

/** `old`: finished longer ago, in `finished` too. */
type Placed = { workers: WorkerCard[]; old: WorkerCard[]; live: boolean; finished: number }
const nothing = (): Placed => ({ workers: [], old: [], live: false, finished: 0 })

function place(into: Placed, view: WorkerView): void {
  if (view.phase === 'old') {
    into.finished++
    into.old.push(view.card)
  } else into.workers.push(view.card)
  if (view.phase === 'live') into.live = true
}

/** Brings back the newest old worker of each workspace that no other card opens. */
function keepForReview(placed: Placed): void {
  const workspaceIn = (card: WorkerCard) => (card.open?.kind === 'workspace' ? card.open.workspaceId : null)
  const shown = new Set(placed.workers.map(workspaceIn))
  let kept = 0
  for (const card of placed.old.sort(newest)) {
    const workspace = workspaceIn(card)
    if (!workspace || shown.has(workspace)) continue
    if (kept++ === REVIEW_CARDS) return
    shown.add(workspace)
    placed.workers.push(card)
    placed.finished--
  }
}

/** A linked worker Orca's lists do not have: long finished, or running on another server. `seen`: when they had it. */
function placeUnlisted(into: Placed, link: RawItemLink, seen: WorkerCard | null): void {
  if (!link.state || isSettled(link.state)) {
    into.finished++
    if (seen) into.old.push(seen)
    return
  }
  const working = link.state === 'working' || link.state === 'running'
  into.workers.push({
    id: link.ref,
    title: clean(link.name, 160) ?? 'Worker',
    workspace: null,
    status: working ? 'working' : 'idle',
    word: working ? 'Working' : 'Idle',
    at: null,
    open: null,
    talk: talkOf(null, undefined)
  })
  if (working) into.live = true
}

/** Is there an open question that is older than the message? Any change to the item since makes it a new one. */
export const askedBefore = (item: RawItem, at: number): boolean =>
  item.status === 'needs_you' && !!item.uid && !!item.questionEvent && item.lastActivityAt !== null && item.lastActivityAt < at

function itemCard(item: RawItem, key: string, placed: Placed, chatReplying: boolean, wrote: Since | undefined, open: OpenRequest | null, madeIn: string | null): ItemCard {
  if (item.status === 'needs_you') keepForReview(placed)
  const since = wrote && askedBefore(item, wrote.at) ? { at: wrote.at, replying: wrote.replying && chatReplying } : null
  const status: Status =
    item.status === 'needs_you'
      ? since?.replying
        ? 'working'
        : 'needs-you'
      : item.status === 'in_progress' && (placed.live || chatReplying)
        ? 'working'
        : item.status === 'waiting' || item.status === 'planned'
          ? 'waiting'
          : 'idle'
  // What it waits for goes whole into the tooltip; the card cuts it.
  const note = item.status === 'needs_you' ? clean(item.question, 400) : item.status === 'waiting' ? clean(item.waitFor, 4000) : null
  return {
    id: key,
    number: item.number,
    title: clean(item.title, 200) ?? `Item ${item.number}`,
    status,
    word: since?.replying ? 'Working' : ITEM_WORD[item.status] ?? clean(item.status.replace(/_/g, ' ')) ?? 'Open',
    at: item.lastActivityAt,
    madeIn,
    note,
    ask: item.status === 'needs_you' && item.uid && item.questionEvent ? { uid: item.uid, event: item.questionEvent } : null,
    since,
    workers: placed.workers.sort(newest),
    finished: placed.finished,
    open
  }
}

function whyOf(own: { status: Status; why: string }, status: Status, items: ItemCard[], workers: WorkerCard[]): string {
  if (own.status === status) return own.why
  const item = items.find((i) => i.status === status)
  if (item) return `Item #${item.number}: ${item.word.toLowerCase()}`
  const worker = [...workers, ...items.flatMap((i) => i.workers)].find((w) => w.status === status)
  return worker ? `Worker: ${worker.word.toLowerCase()}` : own.why
}

function indexOf(inputs: BoardInputs): Ctx {
  const agentBySession = new Map<string, RawAgent>()
  const agentByPane = new Map<string, RawAgent>()
  for (const a of inputs.agents) {
    if (a.orcaSessionId) agentBySession.set(a.orcaSessionId, a)
    if (a.paneKey) agentByPane.set(a.paneKey, a)
  }
  const workspaceById = new Map(inputs.workspaces.map((w) => [w.id, w]))
  const workspaceByPath = new Map<string, RawWorkspace>()
  for (const w of inputs.workspaces) {
    if (!w.path) continue
    const key = pathKey(w.path)
    // The same path can exist on another host; this machine's wins.
    if (!workspaceByPath.has(key) || !w.hostId || w.hostId === 'local') workspaceByPath.set(key, w)
  }

  // Which bot each chat is: by `bot chats`, then by the bot's home folder for panes it has not named yet.
  const botByChat = new Map<string, RawBot>()
  const botByFolder = new Map<string, RawBot>()
  for (const bot of inputs.bots) {
    for (const chat of inputs.chatsByBot[bot.name] ?? []) {
      botByChat.set(chat.id, bot)
      const folder = workspaceKeyOf(agentBySession.get(chat.id)?.worktreeId).id
      if (folder) botByFolder.set(folder, bot)
    }
  }
  for (const ws of inputs.workspaces) {
    if (ws.kind !== 'folder' || botByFolder.has(ws.id)) continue
    const bot = inputs.bots.find((b) => b.name === ws.name)
    if (bot) botByFolder.set(ws.id, bot)
  }
  const byDispatch = new Map<string, RawWorker>()
  const bySession = new Map<string, RawWorker>()
  for (const w of [...inputs.workers, ...(inputs.lineage ?? [])]) {
    if (!byDispatch.has(w.dispatchId)) byDispatch.set(w.dispatchId, w)
    const session = w.assigneeSessionId ?? sessionIdOfPane(w.assigneePaneKey)
    if (session && !bySession.has(session)) bySession.set(session, w)
  }
  const ctx = { inputs, agentBySession, agentByPane, workspaceById, workspaceByPath, botByChat, botByFolder, byDispatch, bySession }
  // A worker can run in a bot's home too. It has its own card, and what it started belongs to the chat above it.
  const workers = new Set([...byDispatch.values()].map((w) => agentOfWorker(ctx, w)))
  for (const a of inputs.agents) {
    const bot = botByFolder.get(workspaceKeyOf(a.worktreeId).id ?? '')
    if (bot && a.orcaSessionId && !botByChat.has(a.orcaSessionId) && !workers.has(a) && !isOwnRun(a)) botByChat.set(a.orcaSessionId, bot)
  }
  return ctx
}

/** Which bot each session and home folder belongs to, by bot id. */
export type Owners = { sessions: Map<string, { bot: string; name: string }>; folders: Map<string, string> }

export function ownersOf(inputs: BoardInputs): Owners {
  const ctx = indexOf(inputs)
  const sessions: Owners['sessions'] = new Map()
  const chats = new Map(Object.values(inputs.chatsByBot).flat().map((c) => [c.id, c]))
  for (const [id, bot] of ctx.botByChat) {
    const chat = chats.get(id)
    const name = chat ? (clean(chat.title, 60) ?? 'New chat') : unlistedName(ctx.agentBySession.get(id), 60)
    sessions.set(id, { bot: bot.id, name: chat?.home ? 'Home' : name })
  }
  for (const a of inputs.agents) {
    const bot = ctx.botByFolder.get(workspaceKeyOf(a.worktreeId).id ?? '')
    if (bot && a.orcaSessionId && !sessions.has(a.orcaSessionId) && isOwnRun(a)) sessions.set(a.orcaSessionId, { bot: bot.id, name: a.title! })
  }
  const botByItem = new Map(inputs.bots.flatMap((bot) => (inputs.itemsByBot[bot.name] ?? []).map((item) => [item.uid, bot] as const)))
  // The newest task first: it names the worker, and says whose it is when several bots gave it one.
  for (const w of [...ctx.byDispatch.values()].sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0))) {
    const session = sessionOf(ctx, w)
    if (!session || sessions.has(session)) continue
    const chat = chatThatStarted(ctx, w)
    const bot = chat ? ctx.botByChat.get(chat) : w.originItemUid ? botByItem.get(w.originItemUid) : undefined
    if (bot) sessions.set(session, { bot: bot.id, name: titleOf(w, agentOfWorker(ctx, w), 60) })
  }
  return { sessions, folders: new Map([...ctx.botByFolder].map(([folder, bot]) => [folder, bot.id])) }
}

export function buildBoard(inputs: BoardInputs): Board {
  const ctx = indexOf(inputs)
  const { agentBySession, botByChat, byDispatch } = ctx

  // Items, by the workers they link and by their own id.
  type Item = { key: string; raw: RawItem; placed: Placed }
  const itemsByBot = new Map<string, Item[]>()
  const byLink = new Map<string, Item[]>()
  const byUid = new Map<string, Item>()
  for (const bot of inputs.bots) {
    const list = (inputs.itemsByBot[bot.name] ?? []).map((raw) => ({ key: `${bot.id}#${raw.number}`, raw, placed: nothing() }))
    itemsByBot.set(bot.id, list)
    for (const item of list) {
      if (item.raw.uid) byUid.set(item.raw.uid, item)
      for (const link of item.raw.links) byLink.set(link.ref, [...(byLink.get(link.ref) ?? []), item])
    }
  }
  const itemOf = (w: RawWorker): Item | undefined => {
    const linked = byLink.get(w.dispatchId)
    if (!linked) return w.originItemUid ? byUid.get(w.originItemUid) : undefined
    return (
      linked.find((i) => i.raw.uid && i.raw.uid === w.originItemUid) ??
      [...linked].sort(
        (a, b) =>
          ITEM_ORDER.indexOf(a.raw.status) - ITEM_ORDER.indexOf(b.raw.status) ||
          (b.raw.lastActivityAt ?? 0) - (a.raw.lastActivityAt ?? 0)
      )[0]
    )
  }

  // Every worker has one card, about its newest task, in one place: its item, else the chat it came from.
  // With neither it is not drawn.
  const placedByChat = new Map<string, Placed>()
  const workerOf = sameWorker(ctx, [...byDispatch.values()])
  const tasksOf = new Map<string, RawWorker[]>()
  for (const w of byDispatch.values()) {
    const key = workerOf(w.dispatchId)
    tasksOf.set(key, [...(tasksOf.get(key) ?? []), w])
  }
  const listed = new Set(inputs.workers.map((w) => w.dispatchId))
  const placedWorkers = new Set<string>()
  const seenAgents = new Set<RawAgent>()
  for (const { dispatchId } of inputs.workers) {
    const key = workerOf(dispatchId)
    if (placedWorkers.has(key)) continue
    placedWorkers.add(key)
    const tasks = tasksOf.get(key)!
    if (tasks.every((t) => t.startedAt)) tasks.sort((a, b) => b.startedAt! - a.startedAt!)
    const w = tasks.find((t) => listed.has(t.dispatchId))!
    const agent = agentOfWorker(ctx, w)
    // Newest first: the first Dispatch of an agent is its current one.
    const current = !!agent && !seenAgents.has(agent)
    if (agent) seenAgents.add(agent)
    const view = viewWorker(ctx, w, current)
    const item = firstOf(tasks, itemOf)
    const chatId = item ? null : firstOf(tasks, (t) => chatThatStarted(ctx, t))
    if (item) place(item.placed, view)
    if (chatId) {
      const placed = placedByChat.get(chatId) ?? nothing()
      placedByChat.set(chatId, placed)
      place(placed, view)
    }
  }
  for (const list of itemsByBot.values()) {
    for (const item of list) {
      for (const link of item.raw.links) {
        const key = workerOf(link.ref)
        if (placedWorkers.has(key)) continue
        placedWorkers.add(key)
        const tasks = [...(tasksOf.get(key) ?? [])].sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0))
        placeUnlisted(item.placed, link, tasks.length ? viewWorker(ctx, tasks[0], false).card : null)
      }
    }
  }

  // The workers of each item: those it links, and those started for it.
  const workersOf = new Map<Item, RawWorker[]>()
  for (const w of byDispatch.values()) {
    const item = itemOf(w)
    for (const one of new Set([...(byLink.get(w.dispatchId) ?? []), ...(item ? [item] : [])])) workersOf.set(one, [...(workersOf.get(one) ?? []), w])
  }
  /** The chat that works on an item: the one that asked its open question, else the one that started its newest worker. */
  const workedOnIn = (item: Item, isOpen: (chat: string) => boolean): string | null => {
    const { status, askedBy } = item.raw
    if (status === 'needs_you' && askedBy && isOpen(askedBy)) return askedBy
    const workers = [...(workersOf.get(item) ?? [])].sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0))
    for (const w of workers) {
      const chat = chatThatStarted(ctx, w)
      // One that is still to be looked up does not count yet, so the item stays where the others put it.
      if (chat !== undefined) return chat && isOpen(chat) ? chat : null
    }
    return null
  }

  const bots = inputs.bots.map((bot): BotCard => {
    const chats = [...(inputs.chatsByBot[bot.name] ?? [])]
    const ids = new Set(chats.map((c) => c.id))
    const listed = new Set(ids)
    const openChats = new Set(chats.filter((c) => !c.closed).map((c) => c.id))
    const nameOf = (chat: RawChat): string => (chat.home ? 'Home' : (clean(chat.title, 160) ?? 'New chat'))
    const names = new Map(chats.map((c) => [c.id, nameOf(c)]))
    // For what Orca has no chat to open: the bot's own workspace, if Orca lists that.
    const home = openWorkspace([...ctx.botByFolder].flatMap(([folder, owner]) => (owner.id === bot.id && ctx.workspaceById.get(folder)) || [])[0])
    // Agents in the bot's home that `bot chats` does not list: a chat started a moment ago, or an agent in a terminal.
    for (const [session, owner] of botByChat) {
      if (owner.id === bot.id && !ids.has(session)) {
        chats.push({ id: session, title: unlistedName(agentBySession.get(session), 160) })
        ids.add(session)
      }
    }
    const itemsByChat = new Map<string, Item[]>()
    const homeId = chats.find((c) => c.home && !c.closed)?.id ?? chats.find((c) => c.home)?.id ?? null
    /** Items drawn where their chat would be if Orca still listed it. */
    const gone = new Set<Item>()
    for (const item of itemsByBot.get(bot.id) ?? []) {
      const worksOnIt = workedOnIn(item, (chat) => openChats.has(chat))
      if (!worksOnIt && item.raw.chatId && !listed.has(item.raw.chatId)) gone.add(item)
      let id = worksOnIt ?? (item.raw.chatId && ids.has(item.raw.chatId) ? item.raw.chatId : homeId)
      if (!id) {
        // An item whose chat Orca does not list still has to show somewhere.
        id = item.raw.chatId ?? `items:${bot.id}`
        chats.push({ id, title: item.raw.chatId ? 'Chat' : 'Items' })
        ids.add(id)
      }
      itemsByChat.set(id, [...(itemsByChat.get(id) ?? []), item])
    }

    const cards: ChatCard[] = []
    for (const chat of chats) {
      const agent = agentBySession.get(chat.id)
      const placed = placedByChat.get(chat.id) ?? nothing()
      const chatItems = itemsByChat.get(chat.id) ?? []
      if (!agent && !chatItems.length && !placed.workers.length) continue
      const at = maxTime(agent?.updatedAt, chat.lastActivityAt)
      const own = ownStatus(ctx, chat.id, agent, at)
      const open: OpenRequest | null = listed.has(chat.id) ? { kind: 'bot-chat', bot: bot.name, chatId: chat.id } : home
      const items = chatItems
        .map((i) => {
          const { chatId, chatTitle } = i.raw
          const madeIn = chatId && chatId !== chat.id ? (names.get(chatId) ?? clean(chatTitle, 160)) : null
          return itemCard(i.raw, i.key, i.placed, agent?.state === 'working', inputs.since?.[chat.id], gone.has(i) ? home : open, madeIn)
        })
        .sort(newest)
      const workers = placed.workers.sort(newest)
      const status = topStatus([
        own.status,
        ...workers.map((w) => w.status),
        ...items.flatMap((i) => [i.status, ...i.workers.map((w) => w.status)])
      ])
      cards.push({
        id: chat.id,
        title: nameOf(chat),
        status,
        why: whyOf(own, status, items, workers),
        at,
        preview: reply(chat.lastSaid ?? agent?.lastAssistantMessage),
        items,
        workers,
        finished: placed.finished,
        open,
        talk: talkOf(chat.id.startsWith('items:') ? null : chat.id, agent)
      })
    }
    cards.sort(newest)
    return {
      id: bot.id,
      name: bot.name,
      paused: !!bot.paused,
      status: topStatus(cards.map((c) => c.status)),
      chats: cards,
      at: maxTime(...cards.map((c) => c.at), ...chats.map((c) => c.lastActivityAt))
    }
  })
  bots.sort(newest)

  return { at: inputs.now, bots, errors: inputs.errors, ...(inputs.old ? { old: inputs.old } : {}) }
}
