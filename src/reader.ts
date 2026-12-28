// Reads bots, chats, items, agents and workers, with a cache per source so a refresh costs few `orca`
// calls: three every round, a handful of bots whose copy is old or whose chats just changed, and one
// lookup per worker the first time it is seen or its state changes.
import type { OrcaError, RunOrca } from './cli'
import {
  askedBefore,
  buildBoard,
  ownersOf,
  type BoardInputs,
  isSettled,
  type Outcome,
  type RawAgent,
  type RawBot,
  type RawChat,
  type RawItem,
  type RawWorker,
  type RawWorkspace
} from './model'
import type { Board, Usage } from './protocol'
import { createSince, isNewMessage, newMessageAfter } from './since'
import { usageOf } from './usage'

const BOTS_TTL = 60_000
const CHATS_TTL = 30_000
const ITEMS_TTL = 20_000
const KEPT_WORKERS_TTL = 60_000
const RETRY_MS = 60_000
const USAGE_TTL = 9_000
/** Old copies refreshed in one round; a bot never read, or whose chats just changed, does not wait. */
export const OLD_READS_PER_ROUND = 6
export const LOOKUPS_PER_ROUND = 16
const MAX_ITEM_PAGES = 5
const MAX_LINEAGE = 1000

type Cached<T> = { at: number; value: T }

/** sqlite datetime ("2026-12-13 12:01:22", UTC) or ISO, to epoch ms. */
export function parseTime(value: unknown): number | null {
  if (typeof value === 'number') return value
  if (typeof value !== 'string' || !value) return null
  const iso = /[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : `${value.replace(' ', 'T')}Z`
  const t = Date.parse(iso)
  return Number.isFinite(t) ? t : null
}

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null)
const list = (value: unknown): any[] => (Array.isArray(value) ? value : [])

/** One row of `orca bot item list`. */
export function pickItem(row: any): RawItem | null {
  if (!Number.isInteger(row?.number)) return null
  const q = row.question ?? {}
  const asker = q.asked?.actor
  const asked = list(q.decisions).map((d) => text(d?.question)).filter((x): x is string => !!x)
  const more = asked.length > 1 ? ` (+${asked.length - 1} more)` : ''
  return {
    uid: text(row.uid),
    number: row.number,
    title: String(row.title ?? ''),
    status: String(row.status ?? ''),
    question: asked.length ? asked[0] + more : (text(q.gist) ?? text(q.text)),
    questionEvent: text(q.eventId),
    askedBy: asker?.kind === 'bot' ? text(asker.chatId) : null,
    waitFor: text(row.wait?.text),
    chatId: text(row.chat?.id),
    chatTitle: text(row.chat?.title),
    lastActivityAt: parseTime(row.lastActivityAt),
    links: list(row.links)
      .filter((l) => l?.kind === 'dispatch' && text(l.ref))
      .map((l) => ({ ref: l.ref, state: text(l.state), name: text(l.name) }))
  }
}

type Row = { dispatchId: string; taskId: string | null; state: string | null; liveness: string | null; worktreeId: string | null }

type Dispatch = {
  state: string | null
  at: number
  tries: number
  /** Null when the last read failed. */
  record: Omit<RawWorker, 'dispatchId' | 'state' | 'liveness' | 'worktreeId' | 'title'> | null
  runId: string | null
}

export type Sources = {
  run: RunOrca
  workspaces: () => Promise<RawWorkspace[]>
  now?: () => number
}

export function createReader({ run: runOrca, workspaces, now: clock = Date.now }: Sources) {
  /** What to say while Orca's tool cannot be started. Nothing was read then, so no copy counts as read either. */
  let lost: string | null = null
  /** When everything was last read. */
  let goodAt: number | null = null
  const run: RunOrca = (args) =>
    runOrca(args).catch((e: OrcaError) => {
      if (e?.lost) lost = e.message
      throw e
    }) as any

  let bots: Cached<RawBot[]> | undefined
  const chats = new Map<string, Cached<RawChat[]>>()
  const items = new Map<string, Cached<RawItem[]>>()
  /** What each bot's panes were doing when its chats and items were last read. */
  const paneStates = new Map<string, string>()
  let agents: RawAgent[] = []
  let places: RawWorkspace[] = []
  let rows: Row[] = []
  let kept: Cached<Row[]> | undefined
  const dispatches = new Map<string, Dispatch>()
  const titles = new Map<string, string>()
  const titlesAskedAt = new Map<string, number>()
  const lineage = new Map<string, RawWorker>()
  const outcomes: Record<string, Outcome> = {}
  const since = createSince()
  /** Under which chat the newest board has each item with a question, by the item's id. */
  let drawnIn = new Map<string, string>()
  /** What the newest board was built from. */
  let known: BoardInputs | null = null
  let usage: Cached<Promise<unknown>> | null = null

  async function readBots(now: number, errors: Set<string>): Promise<RawBot[]> {
    if (bots && now - bots.at < BOTS_TTL) return bots.value
    try {
      const r = await run<{ bots: any[] }>(['bot', 'list'])
      bots = { at: now, value: list(r.bots).map((b) => ({ id: String(b.id), name: String(b.name), paused: !!b.paused })) }
      const names = new Set(bots.value.map((b) => b.name))
      for (const cache of [chats, items, paneStates]) for (const name of cache.keys()) if (!names.has(name)) cache.delete(name)
    } catch (e) {
      errors.add((e as Error).message)
    }
    return bots?.value ?? []
  }

  /** A copy that could not be read again is good for its usual time, unless no command starts at all. */
  function failed<T>(cache: Map<string, Cached<T[]>>, bot: string, now: number): void {
    const value = cache.get(bot)?.value
    if (!lost) cache.set(bot, { at: now, value: value ?? [] })
    else if (value) cache.set(bot, { at: 0, value })
  }

  async function readChats(bot: string, now: number, errors: Set<string>): Promise<void> {
    try {
      const r = await run<{ chats: any[] }>(['bot', 'chats', '--bot', bot, '--all'])
      const value = list(r.chats).map((c): RawChat => ({
        id: String(c.id),
        title: text(c.title),
        lastActivityAt: parseTime(c.lastActivityAt),
        lastAsked: text(c.lastAsked),
        lastSaid: text(c.lastSaid),
        home: !!c.home,
        closed: !!c.closed
      }))
      chats.set(bot, { at: now, value })
      await Promise.all(value.map((c) => findMessage(bot, c)))
    } catch (e) {
      errors.add((e as Error).message)
      failed(chats, bot, now)
    }
  }

  /** Does this chat have a question that is older than its turn? Only then does it matter who began the turn. */
  const waits = (bot: string, chatId: string, start: number | null): boolean =>
    start !== null && !!items.get(bot)?.value.some((item) => (drawnIn.get(item.uid ?? '') ?? item.askedBy ?? item.chatId) === chatId && askedBefore(item, start))

  /** Reads a conversation, once a turn at most when that answers it, to know whether a new message came. */
  async function findMessage(bot: string, chat: RawChat): Promise<void> {
    const unsure = since.asked(chat.id, chat.lastAsked, chat.lastActivityAt ?? null)
    const start = since.open(chat.id)
    const one = unsure && waits(bot, chat.id, start)
    const gap = since.gap(chat.id)
    const several = gap !== null && waits(bot, chat.id, gap.start)
    if (!one && !several) return
    try {
      const { entries } = await run<{ entries: unknown }>(['agent', 'read', `orca_session_id:${chat.id}`, '--limit', '60'])
      const isNew = isNewMessage(String(chat.lastAsked).replace(/\s+/g, ' ').trim(), entries)
      if (one && start !== null && isNew !== null) since.found(chat.id, chat.lastAsked, start, isNew)
      if (several) {
        const passed = newMessageAfter(gap.after, entries)
        since.passed(chat.id, gap.start, passed, passed === null || isNew !== null)
      }
    } catch {
      if (several) since.passed(chat.id, gap.start, null, false)
      // Not known, so its questions stay as they are.
    }
  }

  async function readItems(bot: string, now: number, errors: Set<string>): Promise<void> {
    try {
      const value: RawItem[] = []
      let cursor: string | null = null
      for (let page = 0; page < MAX_ITEM_PAGES; page++) {
        const more: string[] = cursor ? ['--cursor', cursor] : []
        const r: { items: any[]; nextCursor?: unknown } = await run(['bot', 'item', 'list', '--bot', bot, '--limit', '100', ...more])
        for (const row of list(r.items)) {
          const item = pickItem(row)
          if (item) value.push(item)
        }
        cursor = text(r.nextCursor)
        if (!cursor) break
      }
      if (cursor) errors.add(`${bot} has more open items than the ${value.length} shown`)
      items.set(bot, { at: now, value })
    } catch (e) {
      errors.add((e as Error).message)
      failed(items, bot, now)
    }
  }

  /** Reads the bots that need it: never read, just changed, or the oldest copies past their age. */
  async function readBotData(names: string[], now: number, errors: Set<string>): Promise<void> {
    const botOf = new Map<string, string>()
    for (const [name, entry] of chats) for (const chat of entry.value) botOf.set(chat.id, name)
    const states = new Map<string, string[]>()
    for (const a of agents) {
      if (!a.orcaSessionId) continue
      const folderBot = a.worktreeId?.startsWith('folder:') && a.workspace ? a.workspace : undefined
      const name = botOf.get(a.orcaSessionId) ?? folderBot
      if (name) states.set(name, [...(states.get(name) ?? []), `${a.orcaSessionId}:${a.state}`])
    }
    const reads: Array<Promise<void>> = []
    const old: Array<{ at: number; read: () => Promise<void> }> = []
    for (const name of names) {
      const state = (states.get(name) ?? []).sort().join(' ')
      const known = chats.get(name)?.value ?? []
      const unsure = known.filter((c) => {
        const turn = waits(name, c.id, since.open(c.id)) && since.again(c.id)
        const gap = waits(name, c.id, since.gap(c.id)?.start ?? null) && since.againGap(c.id)
        return turn || gap
      }).length > 0
      const changed = unsure || (paneStates.has(name) && paneStates.get(name) !== state)
      paneStates.set(name, state)
      const c = chats.get(name)
      const i = items.get(name)
      if (!c || changed) reads.push(readChats(name, now, errors))
      else if (now - c.at >= CHATS_TTL) old.push({ at: c.at, read: () => readChats(name, now, errors) })
      if (!i || changed) reads.push(readItems(name, now, errors))
      else if (now - i.at >= ITEMS_TTL) old.push({ at: i.at, read: () => readItems(name, now, errors) })
    }
    old.sort((a, b) => a.at - b.at)
    for (const { read } of old.slice(0, OLD_READS_PER_ROUND)) reads.push(read())
    await Promise.all(reads)
  }

  const workerList = async (...args: string[]): Promise<Row[]> => {
    const r = await run<{ workers: any[] }>(['orchestration', 'worker-list', ...args, '--limit', '100'])
    return list(r.workers)
      .filter((w) => text(w?.dispatchId))
      .map((w) => ({
        dispatchId: w.dispatchId,
        taskId: text(w.taskId),
        state: text(w.state),
        liveness: text(w.liveness),
        worktreeId: text(w.workspace)
      }))
  }

  async function readRows(now: number, errors: Set<string>): Promise<void> {
    const keptDue = !kept || now - kept.at >= KEPT_WORKERS_TTL
    try {
      const [recent, active, ...open] = await Promise.all([
        workerList(),
        workerList('--terminal-state', 'active'),
        // Finished workers whose tab is still open: someone can go on with one long after it left the newest 100.
        ...(keptDue ? ['retained', 'reclaimable'].map((s) => workerList('--terminal-state', s)) : [])
      ])
      if (keptDue) kept = { at: now, value: open.flat() }
      const byId = new Map<string, Row>()
      for (const row of [...recent, ...active, ...(kept?.value ?? [])]) if (!byId.has(row.dispatchId)) byId.set(row.dispatchId, row)
      rows = [...byId.values()]
    } catch (e) {
      errors.add((e as Error).message)
    }
  }

  async function lookUp(row: Row, now: number): Promise<void> {
    const before = dispatches.get(row.dispatchId)
    const same = before?.state === row.state
    const entry: Dispatch = {
      state: row.state,
      at: now,
      tries: same ? before!.tries + 1 : 1,
      record: before?.record ?? null,
      runId: before?.runId ?? null
    }
    dispatches.set(row.dispatchId, entry)
    try {
      const r = await run<{ dispatch: any }>(['orchestration', 'dispatch-show', '--task', row.taskId!])
      const d = r.dispatch
      if (!d) return
      // The command answers with the task's newest Dispatch. A retry has the same starter, but its
      // agent and times are its own.
      const own = d.id === row.dispatchId
      entry.runId = text(d.run_id)
      entry.record = {
        creatorSessionId: text(d.creator_orca_session_id),
        creatorDispatchId: text(d.creator_dispatch_id),
        followUpOf: own ? text(d.follow_up_of_dispatch_id) : null,
        originItemUid: /^bot-item:(.+)$/.exec(String(d.origin_ref ?? ''))?.[1] ?? null,
        assigneeSessionId: own ? text(d.assignee_orca_session_id) : null,
        assigneePaneKey: own ? text(d.assignee_pane_key) : null,
        startedAt: own ? parseTime(d.dispatched_at) : (before?.record?.startedAt ?? null),
        completedAt: own ? parseTime(d.completed_at) : null
      }
    } catch {
      // Tried again later; until then only an item that links it can show it.
      if (!lost) return
      if (before) dispatches.set(row.dispatchId, before)
      else dispatches.delete(row.dispatchId)
    }
  }

  function needsLookUp(row: Row, now: number): boolean {
    if (!row.taskId) return false
    const entry = dispatches.get(row.dispatchId)
    if (!entry || entry.state !== row.state) return true
    const missing = !entry.record || (isSettled(row.state) && !entry.record.completedAt && entry.tries < 2)
    return missing && now - entry.at >= RETRY_MS
  }

  async function readWorkers(now: number, errors: Set<string>): Promise<RawWorker[]> {
    await readRows(now, errors)
    const keptIds = new Set((kept?.value ?? []).map((r) => r.dispatchId))
    // Those of open items next: who started them says under which chat the item goes.
    const linked = new Set([...items.values()].flatMap((entry) => entry.value).flatMap((item) => item.links.map((link) => link.ref)))
    const urgency = (row: Row) => (row.liveness === 'live' ? 0 : linked.has(row.dispatchId) ? 1 : keptIds.has(row.dispatchId) ? 2 : 3)
    const due = rows.filter((row) => needsLookUp(row, now)).sort((a, b) => urgency(a) - urgency(b))
    if (!lost) await Promise.all(due.slice(0, LOOKUPS_PER_ROUND).map((row) => lookUp(row, now)))

    // Titles come per run. A task with none yet is asked for at once, then once a minute.
    const runs = new Map<string, string[]>()
    // An item in Needs you shows its old workers too.
    const asking = [...items.values()].flatMap((entry) => entry.value).filter((item) => item.status === 'needs_you')
    const asked = new Set(asking.flatMap((item) => [item.uid, ...item.links.map((link) => link.ref)]))
    for (const row of rows) {
      const entry = dispatches.get(row.dispatchId)
      if (!row.taskId || titles.has(row.taskId) || !entry?.runId) continue
      const ended = entry.record?.completedAt
      const review = asked.has(row.dispatchId) || (!!entry.record?.originItemUid && asked.has(entry.record.originItemUid))
      const shown = review || (ended ? now - ended < 30 * 60_000 : row.liveness === 'live')
      if (shown && now - (titlesAskedAt.get(row.taskId) ?? -Infinity) >= RETRY_MS) runs.set(entry.runId, [...(runs.get(entry.runId) ?? []), row.taskId])
    }
    if (!lost) await Promise.all(
      [...runs].map(async ([id, taskIds]) => {
        for (const taskId of taskIds) titlesAskedAt.set(taskId, now)
        try {
          const r = await run<{ tasks: any[] }>(['orchestration', 'task-list', '--run', id])
          for (const t of list(r.tasks)) if (text(t?.id) && text(t?.title)) titles.set(t.id, t.title)
        } catch {
          // Until then the card has another name.
          if (lost) for (const taskId of taskIds) titlesAskedAt.delete(taskId)
        }
      })
    )

    const workers = rows.map((row): RawWorker => {
      const entry = dispatches.get(row.dispatchId)
      return {
        dispatchId: row.dispatchId,
        state: row.state,
        liveness: row.liveness,
        worktreeId: row.worktreeId,
        title: row.taskId ? titles.get(row.taskId) : null,
        ...entry?.record
      }
    })
    for (const w of workers) {
      if (!dispatches.get(w.dispatchId)?.record) continue
      lineage.delete(w.dispatchId)
      lineage.set(w.dispatchId, w)
    }
    for (const id of lineage.keys()) {
      if (lineage.size <= MAX_LINEAGE) break
      lineage.delete(id)
      dispatches.delete(id)
    }
    return workers
  }

  async function read(): Promise<Board> {
    const now = clock()
    lost = null
    const errors = new Set<string>()
    const other = new Set<string>()
    const [botList, , , workers] = await Promise.all([
      readBots(now, errors),
      run<{ agents: RawAgent[] }>(['agent', 'list']).then(
        (r) => {
          agents = list(r.agents)
          for (const a of agents) if (a.orcaSessionId) since.seen(a.orcaSessionId, a.state)
        },
        (e: Error) => void errors.add(e.message)
      ),
      workspaces().then(
        (value) => void (places = value),
        (e: Error) => void other.add(`workspaces: ${e.message}`)
      ),
      readWorkers(now, errors)
    ])
    if (!lost) await readBotData(botList.map((b) => b.name).filter((n) => !n.startsWith('-')), now, errors)
    const pick = <T>(cache: Map<string, Cached<T>>) => Object.fromEntries([...cache].map(([name, entry]) => [name, entry.value]))
    if (!lost) goodAt = now
    known = {
      now,
      ...(lost ? { old: { since: goodAt } } : {}),
      bots: botList,
      chatsByBot: pick(chats),
      itemsByBot: pick(items),
      agents,
      workspaces: places,
      workers,
      lineage: [...lineage.values()].reverse(),
      outcomes,
      since: Object.fromEntries(Object.values(pick(chats)).flat().flatMap((c) => {
        const found = since.of(c.id)
        return found ? [[c.id, found]] : []
      })),
      // One reason for all of them, so one line.
      errors: [...(lost ? [lost] : errors), ...other]
    }
    const board = buildBoard(known)
    drawnIn = new Map(board.bots.flatMap((b) => b.chats).flatMap((c) => c.items.flatMap((i) => (i.ask ? [[i.ask.uid, c.id] as const] : []))))
    return board
  }

  /** `orca diagnostics memory`: one at a time, shared by every open panel. */
  function readDiagnostics(): Promise<unknown> {
    if (usage && clock() - usage.at < USAGE_TTL) return usage.value
    const value = run(['diagnostics', 'memory'])
    const entry = (usage = { at: Infinity, value })
    // A failed one is not asked for again sooner either.
    const done = () => void (entry.at = clock())
    value.then(done, done)
    return value
  }

  /** What each bot uses now. */
  async function readUsage(): Promise<Usage> {
    if (!known) throw new Error('no board yet')
    const reading = await readDiagnostics()
    return usageOf(reading, ownersOf(known))
  }

  return {
    read,
    readUsage,
    outcomes,
    since,
    hasBot: (name: string) => !!bots?.value.some((b) => b.name === name),
    botOfItem(uid: string): string | null {
      for (const [bot, entry] of items) if (entry.value.some((i) => i.uid === uid)) return bot
      return null
    },
    chatOpen: (bot: string, chatId: string) => !!chats.get(bot)?.value.some((c) => c.id === chatId && !c.closed),
    /** Read this bot's chats and items again in the next round. */
    forget(bot: string): void {
      paneStates.set(bot, 'changed')
    }
  }
}
