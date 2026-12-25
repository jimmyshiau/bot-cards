// Bot Cards panel: draws the worker's board, keeps it live, and handles filters, folding and clicks.
import { STATUSES } from '../src/protocol'
import type {
  AgentRow,
  Board,
  BotAvatar,
  BotCard,
  ChatCard,
  ItemCard,
  OpenRequest,
  OpenResult,
  ProjectGroup,
  Status,
  WorkerCard
} from '../src/protocol'
import {
  STATUS_LABEL,
  countStatuses,
  initials,
  mergePrefs,
  summary,
  timeAgo,
  toggleFilter,
  toggleFold,
  visibleBots,
  visibleProjects,
  type Prefs
} from '../src/view'

declare const orca: any

const POLL_MS = 3000
const STALE_MS = 12_000
const PREFS_KEY = 'bot-cards.prefs.v1'

const $ = (id: string) => document.getElementById(id) as HTMLElement
const list = $('list')

let prefs: Prefs = loadPrefs()
let board: Board | null = null
let lastOkAt = 0
/** Bot pictures by bot name, read once per bot. */
const avatars: Record<string, BotAvatar> = {}
const avatarsAsked = new Set<string>()
/** What each drawn card opens, by its key. */
let targets = new Map<string, OpenRequest>()

// ------------------------------------------------------------------------------------------------
// Prefs

function loadPrefs(): Prefs {
  try {
    return mergePrefs(JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null'))
  } catch {
    return mergePrefs(null)
  }
}

function savePrefs(next: Prefs): void {
  prefs = next
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs))
  } catch {
    // A page without storage still works; choices last until it closes.
  }
  render()
}

// ------------------------------------------------------------------------------------------------
// Data

let pending = false
let again = false

async function refresh(): Promise<void> {
  if (pending) {
    again = true
    return
  }
  pending = true
  try {
    board = (await orca.plugin.request('board.get', {}, { timeoutMs: 30_000 })) as Board
    lastOkAt = Date.now()
    render()
    showErrors(board.errors)
    loadAvatars(board)
  } catch (e: any) {
    showErrors([`Board: ${e?.message ?? e}`])
  } finally {
    pending = false
    if (again) {
      again = false
      void refresh()
    }
  }
}

/** One request per bot, so one large picture cannot cost the others theirs. */
function loadAvatars(b: Board): void {
  for (const { name } of b.bots) {
    if (avatarsAsked.has(name)) continue
    avatarsAsked.add(name)
    orca.plugin.request('avatar.get', { name }, { timeoutMs: 20_000 }).then(
      (got: BotAvatar) => {
        avatars[name] = got
        render()
      },
      () => avatarsAsked.delete(name)
    )
  }
}

function tickPulse(): void {
  const stale = Date.now() - lastOkAt > STALE_MS
  const pulse = $('pulse')
  const label = !lastOkAt ? 'Reading Orca' : stale ? 'Not updated recently' : 'Live'
  pulse.classList.toggle('stale', stale)
  if (pulse.title !== label) {
    pulse.title = label
    pulse.setAttribute('aria-label', label)
  }
}

// ------------------------------------------------------------------------------------------------
// Drawing

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** Drawing replaces the nodes, so it happens only when something changed, and keeps the focus. */
function draw(el: HTMLElement, html: string): void {
  if (drawn.get(el) === html) return
  drawn.set(el, html)
  const key = el.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.key : undefined
  el.innerHTML = html
  if (key) [...el.querySelectorAll<HTMLElement>('[data-key]')].find((x) => x.dataset.key === key)?.focus({ preventScroll: true })
}
const drawn = new Map<HTMLElement, string>()

function render(): void {
  tickPulse()
  const counts = board ? countStatuses(board) : null
  draw(
    $('chips'),
    STATUSES.map((s) => {
      const on = prefs.filters.includes(s)
      return `<button class="chip${on ? ' on' : ''}${counts?.[s] ? '' : ' zero'}" data-key="${s}" data-s="${s}" aria-pressed="${on}">${dot(s)}${STATUS_LABEL[s]}<span class="n">${counts ? counts[s] : '–'}</span></button>`
    }).join('')
  )
  if (!board) {
    draw(list, '<p class="empty">Reading Orca…</p>')
    return
  }
  targets = new Map()
  const bots = visibleBots(board, prefs)
  const projects = visibleProjects(board, prefs)
  const agentCount = board.projects.reduce((n, p) => n + p.agents.length, 0)
  const chatCount = board.bots.reduce((n, b) => n + b.chats.length, 0)
  draw(
    list,
    section('Bots', `${board.bots.length} bots · ${chatCount} open`) +
      (bots.map(({ bot, chats }) => botCard(bot, chats)).join('') || '<p class="empty">No bots match.</p>') +
      section('Agents', `${agentCount} open`) +
      (projects.map(({ project, agents }) => projectCard(project, agents)).join('') ||
        `<p class="empty">${agentCount ? 'No agents match.' : 'No other agents.'}</p>`)
  )
}

function showErrors(errors: string[]): void {
  const el = $('errors')
  el.hidden = errors.length === 0
  el.textContent = errors.length ? `⚠ ${errors.slice(0, 3).join(' · ')}` : ''
}

const dot = (s: Status) => `<span class="dot" data-s="${s}"></span>`
const state = (s: Status, word: string) => `<span class="state" data-s="${s}">${esc(word)}</span>`
const when = (at: number | null) => `<span class="when">${timeAgo(at, Date.now())}</span>`
const section = (label: string, meta: string) => `<h2 class="section">${label}<span class="meta">${esc(meta)}</span></h2>`
const finished = (n: number) => (n ? `<p class="finished">${n} finished</p>` : '')

function tip(title: string, why: string, at: number | null): string {
  return esc(`${title} — ${why}${at ? ` · ${new Date(at).toLocaleString()}` : ''}`)
}

/** A line that opens something, or plain text when Orca has nothing to open. */
function opener(key: string, open: OpenRequest | null, cls: string, title: string, inner: string): string {
  if (!open) return `<div class="${cls}" title="${title}">${inner}</div>`
  targets.set(key, open)
  return `<button class="${cls}" data-key="${esc(key)}" data-act="open" title="${title}">${inner}</button>`
}

function cardHead(opts: {
  key: string
  name: string
  paused?: boolean
  status: Status
  summary: string
  at: number | null
  picture: BotAvatar | null
  foldable: boolean
}): string {
  const open = !prefs.folded[opts.key]
  const { picture } = opts
  const color = picture?.color ? ` style="background:${esc(picture.color)}"` : ''
  const face = picture?.src ? `<img src="${esc(picture.src)}" alt="">` : `<span>${esc(initials(opts.name))}</span>`
  const inner =
    `<span class="avatar"${color} aria-hidden="true">${face}</span>` +
    `<span class="body"><span class="line1"><span class="name${opts.paused ? ' paused' : ''}">${esc(opts.name)}</span>` +
    `${dot(opts.status)}${state(opts.status, STATUS_LABEL[opts.status])}${when(opts.at)}</span>` +
    `<span class="line2"><span class="sum">${esc(opts.summary)}</span>` +
    `${opts.foldable ? `<span class="chev${open ? ' open' : ''}" aria-hidden="true">▶</span>` : ''}</span></span>`
  return opts.foldable
    ? `<button class="card-head" data-key="${esc(opts.key)}" data-act="fold" aria-expanded="${open}">${inner}</button>`
    : `<div class="card-head">${inner}</div>`
}

function botCard(bot: BotCard, chats: ChatCard[]): string {
  const key = `bot:${bot.id}`
  const head = cardHead({
    key,
    name: bot.name,
    paused: bot.paused,
    status: bot.status,
    summary: summary(bot.chats, 'chat'),
    at: bot.at,
    picture: avatars[bot.name] ?? null,
    foldable: chats.length > 0
  })
  const body = chats.length && !prefs.folded[key] ? `<div class="card-body">${chats.map(chatBlock).join('')}</div>` : ''
  return `<section class="card" data-s="${bot.status}">${head}${body}</section>`
}

function projectCard(project: ProjectGroup, agents: AgentRow[]): string {
  const key = `project:${project.id}`
  const head = cardHead({
    key,
    name: project.name,
    status: project.status,
    summary: summary(project.agents, 'agent'),
    at: project.at,
    picture: null,
    foldable: true
  })
  const body = prefs.folded[key]
    ? ''
    : `<div class="card-body">${agents.map((a) => line(`agent:${a.id}`, a, a.workspace)).join('')}</div>`
  return `<section class="card project" data-s="${project.status}">${head}${body}</section>`
}

/** A chat or agent: its title line and last reply. */
function line(
  key: string,
  row: Pick<ChatCard, 'title' | 'status' | 'why' | 'at' | 'preview' | 'open'>,
  where: string | null = null
): string {
  return opener(
    key,
    row.open,
    'row',
    tip(row.title, row.why, row.at),
    `${dot(row.status)}<span class="body"><span class="line1"><span class="ttl">${esc(row.title)}</span>` +
      `${state(row.status, STATUS_LABEL[row.status])}${when(row.at)}</span>` +
      `${where ? `<span class="where">${esc(where)}</span>` : ''}` +
      `${row.preview ? `<span class="preview">${esc(row.preview)}</span>` : ''}</span>`
  )
}

function chatBlock(chat: ChatCard): string {
  const inside =
    chat.items.map((i) => itemCard(i, chat)).join('') + chat.workers.map(workerCard).join('') + finished(chat.finished)
  return `<div class="chat">${line(`chat:${chat.id}`, chat)}${inside ? `<div class="nest">${inside}</div>` : ''}</div>`
}

function itemCard(item: ItemCard, chat: ChatCard): string {
  const head = opener(
    `item:${item.id}`,
    item.open,
    'item-head',
    tip(`#${item.number} ${item.title}`, `opens “${chat.title}”`, item.at),
    `<span class="line1">${dot(item.status)}${state(item.status, item.word)}${when(item.at)}</span>` +
      `<span class="item-title">${esc(item.title)}</span>` +
      `${item.note ? `<span class="note">${esc(item.note)}</span>` : ''}`
  )
  const inside = item.workers.map(workerCard).join('') + finished(item.finished)
  return `<div class="item" data-s="${item.status}">${head}${inside ? `<div class="nest">${inside}</div>` : ''}</div>`
}

function workerCard(w: WorkerCard): string {
  return opener(
    `worker:${w.id}`,
    w.open,
    'worker',
    tip(w.title, w.word, w.at),
    `<span class="line1">${dot(w.status)}<span class="ws">${esc(w.workspace ?? 'Worker')}</span>${state(w.status, w.word)}${when(w.at)}</span>` +
      `<span class="worker-title">${esc(w.title)}</span>`
  )
}

// ------------------------------------------------------------------------------------------------
// Actions. Everything clickable is a button, so Tab, Enter and Space work without any key handling.

async function open(target: OpenRequest): Promise<void> {
  try {
    const r = (await orca.plugin.request('open', target, { timeoutMs: 20_000 })) as OpenResult
    if (!r.ok) showErrors([`Open failed: ${r.error}`])
    else void refresh()
  } catch (e: any) {
    showErrors([`Open failed: ${e?.message ?? e}`])
  }
}

list.addEventListener('click', (event) => {
  const el = (event.target as HTMLElement).closest<HTMLElement>('[data-act]')
  const key = el?.dataset.key
  if (!el || !key) return
  if (el.dataset.act === 'fold') savePrefs(toggleFold(prefs, key))
  else if (targets.has(key)) void open(targets.get(key)!)
})

$('chips').addEventListener('click', (event) => {
  const el = (event.target as HTMLElement).closest<HTMLElement>('.chip')
  if (el) savePrefs(toggleFilter(prefs, el.dataset.s as Status))
})

orca.plugin.on('board.changed', () => void refresh())
setInterval(() => {
  tickPulse()
  if (!document.hidden && !pending) void refresh()
}, POLL_MS)
render()
void refresh()
