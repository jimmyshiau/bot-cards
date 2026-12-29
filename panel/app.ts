// Bot Cards panel: draws the worker's board, keeps it live, and handles filters, folding, clicks
// and answers.
import { createAskCard, moved, type AskCard } from './ask'
import { createTalkBox, type TalkBox } from './talk'
import { createReply, type Memory } from '../src/reply'
import { dueToRead, type TalkRead } from '../src/talk'
import { createGauges } from './machine'
import { createConfig } from './config'
import { FRESH_MS } from '../src/machine'
import { usageText, usageTip } from '../src/usage'
import { STATUSES } from '../src/protocol'
import type {
  AnswerRequest,
  AnswerResult,
  AskView,
  Board,
  BotAvatar,
  BotCard,
  ChatCard,
  ItemCard,
  Machine,
  OpenRequest,
  OpenResult,
  Status,
  TalkInfo,
  TalkView,
  Usage,
  WorkerCard
} from '../src/protocol'
import {
  STATUS_LABEL,
  countStatuses,
  initials,
  keepBots,
  keepOpen,
  mergePrefs,
  oldNote,
  placesOf,
  summary,
  timeAgo,
  toggleFilter,
  toggleFold,
  visibleBots,
  workerKey,
  type Places,
  type Prefs,
  type VisibleChat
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
  render(true)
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
    board = keepBots(board, (await orca.plugin.request('board.get', {}, { timeoutMs: 30_000 })) as Board)
    lastOkAt = Date.now()
    render()
    showErrors(board.errors)
    loadAvatars(board)
    loadUsage()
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

const USAGE_MS = 10_000

/** Asks every 10 seconds while the panel is visible, once at a time. A failed read only lets the last one run out. */
function everyTen<T>(method: string, got: (value: T) => void, ready = () => true): () => void {
  let askedAt = 0
  let waiting = false
  return () => {
    if (document.hidden || waiting || !ready() || Date.now() - askedAt < USAGE_MS - 200) return
    waiting = true
    askedAt = Date.now()
    orca.plugin
      .request(method, {}, { timeoutMs: 20_000 })
      .then(got)
      .catch(() => {})
      .finally(() => (waiting = false))
  }
}

let usage: { at: number; value: Usage } | null = null
const loadUsage = everyTen<Usage>(
  'usage.get',
  (value) => {
    usage = { at: Date.now(), value }
    fillUsage()
  },
  () => !!board
)

let machine: { at: number; value: Machine | null } | null = null
const drawGauges = createGauges($('gauges'))
// Asked only while the cards are on screen: without background monitoring, that is what makes the worker read.
const loadMachine = everyTen<Machine | null>(
  'machine.get',
  (value) => {
    machine = { at: Date.now(), value }
    fillMachine()
  },
  () => prefs.machine && !config.isOpen()
)
const fillMachine = () => drawGauges(machine && Date.now() - machine.at < FRESH_MS ? machine.value : null)

function showGauges(): void {
  const button = $('gauges-toggle')
  const label = prefs.machine ? 'Hide computer usage' : 'Show computer usage'
  $('gauges').hidden = !prefs.machine
  button.title = label
  button.setAttribute('aria-label', label)
  button.setAttribute('aria-pressed', String(prefs.machine))
}

/** Written into the cards in place, so new figures never redraw the list. */
function fillUsage(): void {
  const now = usage && Date.now() - usage.at < FRESH_MS ? usage.value : {}
  for (const el of list.querySelectorAll<HTMLElement>('[data-usage]')) {
    const of = now[el.dataset.usage!]
    const [text, tip] = of ? [usageText(of), usageTip(of)] : ['', '']
    if (el.textContent !== text) el.textContent = text
    if (el.title !== tip) el.title = tip
  }
}

function tickPulse(): void {
  const stale = !!board?.old || Date.now() - lastOkAt > STALE_MS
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

/** The lines in sight, and how far down they are. */
function inSight(): Map<string, number> {
  const seen = new Map<string, number>()
  if (!list.scrollTop) return seen
  const box = list.getBoundingClientRect()
  for (const el of list.querySelectorAll<HTMLElement>('[data-key]')) {
    const r = el.getBoundingClientRect()
    if (r.height && r.bottom > box.top && r.top < box.bottom) seen.set(el.dataset.key!, r.top)
  }
  return seen
}

/** Scrolls so that what was in sight still is, where it was. Of lines that moved apart, the one that moved least counts. */
function stayAt(seen: Map<string, number>): void {
  let least: number | null = null
  for (const el of seen.size ? list.querySelectorAll<HTMLElement>('[data-key]') : []) {
    const was = seen.get(el.dataset.key!)
    if (was === undefined) continue
    const by = el.getBoundingClientRect().top - was
    if (least === null || Math.abs(by) < Math.abs(least)) least = by
  }
  if (least) list.scrollTop += least
}

/** Drawing replaces the nodes, so it happens only when something changed, and keeps the focus. */
function draw(el: HTMLElement, html: string): void {
  if (drawn.get(el) === html) return
  drawn.set(el, html)
  const active = el.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null
  const key = active?.dataset.key
  const putBack = el === list ? keepTalks() : null
  const seen = el === list ? inSight() : null
  el.innerHTML = html
  if (el === list) {
    placeAsks()
    putBack!()
    fillUsage()
    moved()
    // A question card is the same element before and after, text box and all.
    if (active?.isConnected) active.focus({ preventScroll: true })
    stayAt(seen!)
  }
  if (key) [...el.querySelectorAll<HTMLElement>('[data-key]')].find((x) => x.dataset.key === key)?.focus({ preventScroll: true })
}
const drawn = new Map<HTMLElement, string>()
/** Where the cards were drawn last. */
let places: Places = new Map()

/** `own`: the person asked for it. Otherwise the list waits while they are busy with a question. */
function render(own = false): void {
  tickPulse()
  // Never folds a question under someone who is answering it.
  const shown = board && keepOpen(board, isHeld)
  const counts = shown ? countStatuses(shown) : null
  draw(
    $('chips'),
    STATUSES.map((s) => {
      const on = prefs.filters.includes(s)
      return `<button class="chip${on ? ' on' : ''}${counts?.[s] ? '' : ' zero'}" data-key="${s}" data-s="${s}" aria-pressed="${on}">${dot(s)}${STATUS_LABEL[s]}<span class="n">${counts ? counts[s] : '–'}</span></button>`
    }).join('')
  )
  if (!shown) {
    draw(list, '<p class="empty">Reading Orca…</p>')
    return
  }
  list.classList.toggle('old', !!shown.old)
  if (shown.old && !shown.bots.length) {
    draw(list, '<p class="empty">Waiting for Orca…</p>')
    return
  }
  if (!own && (busyWithQuestion() || pressed)) return updateTalks(shown)
  targets = new Map()
  const bots = visibleBots(shown, prefs, mustStay() ? places : null)
  places = placesOf(bots)
  const chatCount = shown.bots.reduce((n, b) => n + b.chats.length, 0)
  draw(
    list,
    section('Bots', `${shown.bots.length} bots · ${chatCount} open${oldNote(shown, Date.now())}`) +
      (bots.map(({ bot, chats }) => botCard(bot, chats)).join('') || '<p class="empty">No bots match.</p>')
  )
  updateAsks(shown)
  updateTalks(shown)
}

function showErrors(errors: string[]): void {
  const el = $('errors')
  el.hidden = errors.length === 0
  el.textContent = errors.length ? `⚠ ${errors.slice(0, 3).join(' · ')}` : ''
}

const FAILED_MS = 15_000
let failedTimer: ReturnType<typeof setTimeout> | undefined

/** What a click could not do. It has a line of its own, because every refresh sets the board's. Null takes it away. */
function showFailed(error: string | null): void {
  clearTimeout(failedTimer)
  $('failed').hidden = !error
  $('failed-text').textContent = error ? `⚠ Open failed: ${error}` : ''
  if (error) failedTimer = setTimeout(() => showFailed(null), FAILED_MS)
}
$('failed-close').addEventListener('click', () => showFailed(null))

const dot = (s: Status) => `<span class="dot" data-s="${s}"></span>`
const state = (s: Status, word: string) => `<span class="state" data-s="${s}">${esc(word)}</span>`
const when = (at: number | null) => `<span class="when">${timeAgo(at, Date.now())}</span>`
const section = (label: string, meta: string) => `<h2 class="section">${label}<span class="meta">${esc(meta)}</span></h2>`
const finished = (n: number) => (n ? `<p class="finished">${n} finished</p>` : '')

function tip(title: string, why: string, at: number | null): string {
  return esc(`${title} — ${why}${at ? ` · ${new Date(at).toLocaleString()}` : ''}`)
}

const HOME = "the bot's workspace"

/** A line that opens something, or plain text when Orca has nothing to open. */
function opener(key: string, open: OpenRequest | null, cls: string, title: string, inner: string): string {
  if (!open) return `<div class="${cls}" title="${title}">${inner}</div>`
  targets.set(key, open)
  return `<button class="${cls}" data-key="${esc(key)}" data-act="open" title="${title}">${inner}</button>`
}

function cardHead(opts: {
  key: string
  id: string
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
  const color = picture?.color ? ` style="background:${esc(picture.color)};--tile:${esc(picture.color)}"` : ''
  const face = picture?.src ? `<img src="${esc(picture.src)}" alt="">` : `<span>${esc(initials(opts.name))}</span>`
  const inner =
    `<span class="avatar"${color} aria-hidden="true">${face}</span>` +
    `<span class="body"><span class="line1"><span class="name${opts.paused ? ' paused' : ''}">${esc(opts.name)}</span>` +
    `${dot(opts.status)}${state(opts.status, STATUS_LABEL[opts.status])}${when(opts.at)}</span>` +
    `<span class="line2"><span class="sum">${esc(opts.summary)}</span><span class="usage" data-usage="${esc(opts.id)}"></span>` +
    `${opts.foldable ? `<span class="chev${open ? ' open' : ''}" aria-hidden="true">▶</span>` : ''}</span></span>`
  return opts.foldable
    ? `<button class="card-head" data-key="${esc(opts.key)}" data-act="fold" aria-expanded="${open}">${inner}</button>`
    : `<div class="card-head">${inner}</div>`
}

let toldFailure = ''
/** One bot that cannot be drawn does not take the others with it. */
function botCard(bot: BotCard, chats: VisibleChat[]): string {
  try {
    return drawBot(bot, chats)
  } catch (e) {
    // Once, not at every refresh.
    if (toldFailure !== String(e)) console.error('A bot could not be drawn:', e)
    toldFailure = String(e)
    return `<section class="card failed"><p class="empty">${esc(bot.name)} could not be drawn.</p></section>`
  }
}

function drawBot(bot: BotCard, chats: VisibleChat[]): string {
  const key = `bot:${bot.id}`
  const head = cardHead({
    key,
    id: bot.id,
    name: bot.name,
    paused: bot.paused,
    status: bot.status,
    summary: summary(bot.chats),
    at: bot.at,
    picture: avatars[bot.name] ?? null,
    foldable: chats.length > 0
  })
  const body = chats.length && !prefs.folded[key] ? `<div class="card-body">${chats.map(chatBlock).join('')}</div>` : ''
  return `<section class="card" data-s="${bot.status}">${head}${body}</section>`
}

/** A chat's title line and last reply; a quiet one has only the line, in gray. */
function chatLine(chat: VisibleChat): string {
  return opener(
    `chat:${chat.id}`,
    chat.open,
    chat.quiet ? 'row quiet' : 'row',
    tip(chat.title, chat.why, chat.at) + (chat.open?.kind === 'workspace' ? `\nOpens ${HOME}` : ''),
    `${dot(chat.status)}<span class="body"><span class="line1"><span class="ttl">${esc(chat.title)}</span>` +
      `${state(chat.status, STATUS_LABEL[chat.status])}${when(chat.at)}</span>` +
      `${chat.preview && !chat.quiet && !talks.has(`chat:${chat.id}`) ? `<span class="preview">${esc(chat.preview)}</span>` : ''}</span>`
  )
}

function chatBlock(chat: VisibleChat): string {
  const inside =
    chat.inside.map((x) => (x.item ? itemCard(x.item, chat) : workerCard(x.worker))).join('') + finished(chat.finished)
  return `<div class="chat"><div class="chat-line">${talkButton(`chat:${chat.id}`, chat.title)}${chatLine(chat)}${chatButton(`chat-open:${chat.id}`, chat.open)}</div>${talkSlot(`chat:${chat.id}`)}${inside ? `<div class="nest">${inside}</div>` : ''}</div>`
}

/** What the button for a chat says: one that Orca does not list has only its bot's workspace to open. */
const openLabel = (open: OpenRequest) => (open.kind === 'workspace' ? `Open ${HOME}` : 'Open chat')

/** The speech bubble: opens the chat. */
function chatButton(key: string, open: OpenRequest | null): string {
  if (!open) return ''
  targets.set(key, open)
  return `<button class="chat-open" data-key="${esc(key)}" data-act="open" title="${openLabel(open)}" aria-label="${openLabel(open)}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 2.5h9A1.5 1.5 0 0 1 14 4v5.5a1.5 1.5 0 0 1-1.5 1.5H7.5L4.5 13.5V11h-1A1.5 1.5 0 0 1 2 9.5V4a1.5 1.5 0 0 1 1.5-1.5Z"/></svg></button>`
}

function itemCard(item: ItemCard, chat: ChatCard): string {
  const title = opener(
    `item:${item.id}`,
    item.open,
    'item-title',
    tip(`#${item.number} ${item.title}`, `${item.open?.kind === 'workspace' ? `opens ${HOME}` : `opens “${chat.title}”`}${item.madeIn ? `, made in “${item.madeIn}”` : ''}`, item.at),
    `<span>${esc(item.title)}</span>`
  )
  const noteKey = `item-note:${item.id}`
  if (item.open) targets.set(noteKey, item.open)
  const note = item.ask
    ? `${item.since ? foldLine(item, item.since) : ''}${item.since && !isUnfolded(item) ? '' : `<div data-ask="${esc(askKey(item.ask))}"></div>`}`
    : item.note
      ? `<p class="note${item.status === 'waiting' ? ' wait' : ''}" title="${esc(item.note)}">${esc(item.note)}</p>`
      : item.status === 'needs-you' && item.open
        ? `<div class="ask-acts"><button class="ask-act" data-key="${esc(noteKey)}" data-act="open">${openLabel(item.open)}</button></div>`
        : ''
  const inside = item.workers.map(workerCard).join('') + finished(item.finished)
  return (
    `<div class="item" data-s="${item.status}"><div class="item-head">` +
    `<div class="line1">${dot(item.status)}${state(item.status, item.word)}${when(item.at)}${chatButton(`item-open:${item.id}`, item.open)}</div>` +
    `${title}${note}</div>${inside ? `<div class="nest">${inside}</div>` : ''}</div>`
  )
}

/** The one line of a question that is older than the chat's last message; a press shows it with its buttons. */
function foldLine(item: ItemCard, since: { replying: boolean }): string {
  const open = isUnfolded(item)
  const why = since.replying ? 'New message in the chat' : 'Asked before the last message'
  return (
    `<button class="asked" data-key="asked:${esc(item.id)}" data-act="unfold" data-ask-of="${esc(askKey(item.ask!))}" aria-expanded="${open}" title="${esc(`${why}\n${item.note ?? ''}`)}">` +
    `<span class="asked-why">${why}</span><span class="asked-line"><span class="asked-q">${open ? 'Hide the question' : esc(item.note)}</span><span class="chev${open ? ' open' : ''}" aria-hidden="true">▶</span></span></button>`
  )
}

/** The arrow that opens and closes an agent's messages, and nothing else. */
function talkButton(key: string, name: string): string {
  const open = talks.has(key)
  return `<button class="talk-arrow" data-key="talk:${esc(key)}" data-act="talk" data-talk-of="${esc(key)}" aria-expanded="${open}" aria-label="${esc(`Messages of ${name}`)}" title="${open ? 'Hide' : 'Show'} messages"><span class="chev${open ? ' open' : ''}" aria-hidden="true">▶</span></button>`
}
const talkSlot = (key: string) => (talks.has(key) ? `<div class="talk-slot" data-talk="${esc(key)}"></div>` : '')

function workerCard(w: WorkerCard): string {
  const key = workerKey(w)
  const main = opener(
    key,
    w.open,
    'worker-main',
    tip(w.title, w.word, w.at) + (w.open && w.workspace ? esc(`\nOpens the workspace “${w.workspace}”`) : ''),
    `<span class="line1">${dot(w.status)}<span class="ws">${esc(w.workspace ?? 'Worker')}</span>${state(w.status, w.word)}${when(w.at)}</span>` +
      `<span class="worker-title">${esc(w.title)}</span>`
  )
  return `<div class="worker"><div class="worker-line">${talkButton(key, w.title)}${main}</div>${talkSlot(key)}</div>`
}

// ------------------------------------------------------------------------------------------------
// Questions. Each keeps one element for as long as its item asks it, so a redraw loses nothing.

const ANSWERS_KEY = 'bot-cards.answers.v1'
const MAX_REMEMBERED = 200
/** Someone who stopped moving and typing this long ago is not busy with a question any more. */
const BUSY_MS = 60_000

/** `unfolded`: the time of the message this question was opened again after. */
type AskEntry = { card: AskCard; item: ItemCard; readFor: string; unfolded: number }
const asks = new Map<string, AskEntry>()
let touchedAt = 0

const askKey = (ask: { uid: string; event: string }) => `${ask.uid}|${ask.event}`

const entryOf = (item: ItemCard) => (item.ask ? asks.get(askKey(item.ask)) : undefined)
const isUnfolded = (item: ItemCard) => !!item.since && entryOf(item)?.unfolded === item.since.at
const isHeld = (item: ItemCard) => {
  const card = entryOf(item)?.card
  return !!card && (card.reply.held() || !!(card.el.contains(document.activeElement) && document.activeElement!.closest('.ask-type')))
}

type Remembered = Record<string, unknown>
/** Which questions an answer went out for. Shared by every open panel, and kept when Orca restarts. */
const memory: Memory = {
  get(key) {
    return { ...remembered(), ...noted }[key] ?? null
  },
  set(key, value) {
    if (value) noted[key] = value
    else delete noted[key]
    const { [key]: _, ...rest } = remembered()
    const kept = Object.entries(rest).slice(1 - MAX_REMEMBERED)
    try {
      localStorage.setItem(ANSWERS_KEY, JSON.stringify(Object.fromEntries(value ? [...kept, [key, value]] : kept)))
    } catch {
      // Without storage this panel and the worker still remember, until both are gone.
    }
  }
}
const noted: Remembered = {}
function remembered(): Remembered {
  try {
    return JSON.parse(localStorage.getItem(ANSWERS_KEY) ?? '{}') ?? {}
  } catch {
    return {}
  }
}

function after(fn: () => void, ms: number): () => void {
  const due = Date.now() + ms
  // A computer that slept through the countdown must not send when it wakes.
  const timer = setTimeout(() => (Date.now() - due > 2000 ? undoAll() : fn()), ms)
  return () => clearTimeout(timer)
}

function undoAll(): void {
  for (const { card } of asks.values()) card.reply.undo()
}

const countingDown = () => [...asks.values()].some(({ card }) => card.reply.at.phase === 'pending' && card.el.isConnected)

/** Cards keep their places while an answer is typed or counts down, also when a press or a long pause has them drawn. */
const mustStay = () => pressed || countingDown() || (document.hasFocus() && !!document.activeElement?.closest('.ask-type'))

/** Shows what waited, once a press has done its work: a click comes after the pointer is up. */
let settling: ReturnType<typeof setTimeout> | undefined
function settleSoon(): void {
  clearTimeout(settling)
  settling = setTimeout(() => render(), 50)
}

/** Pointing at a question card, typing in it, or waiting out its countdown. */
function busyWithQuestion(): boolean {
  if (countingDown()) return true
  if (Date.now() - touchedAt > BUSY_MS) return false
  return !!list.querySelector('.item:hover .ask:not([data-phase="sent"])') || !!document.activeElement?.closest('.ask-type')
}

function createAsk(ask: { uid: string; event: string }, item: ItemCard): AskEntry {
  let counting = false
  const reply = createReply({
    ...ask,
    get: (uid) => orca.plugin.request('ask.get', { uid }, { timeoutMs: 60_000 }) as Promise<AskView>,
    answer: (req: AnswerRequest) => orca.plugin.request('ask.answer', req, { timeoutMs: 120_000 }) as Promise<AnswerResult>,
    memory,
    after,
    changed(own) {
      if (!own) return render()
      entry.card.draw()
      if (counting && reply.at.phase !== 'pending') settleSoon()
      counting = reply.at.phase === 'pending'
    },
    sent: () => void refresh()
  })
  const card = createAskCard(reply, () => entry.item.note ?? '', () => {
    const target = entry.item.open
    return target && { label: openLabel(target), press: () => void open(target) }
  })
  const entry: AskEntry = { card, item, readFor: '', unfolded: 0 }
  return entry
}

/** Puts the question elements into the freshly drawn list. */
function placeAsks(): void {
  for (const slot of list.querySelectorAll<HTMLElement>('[data-ask]')) {
    const entry = asks.get(slot.dataset.ask!)
    if (entry) slot.append(entry.card.el)
  }
}

function updateAsks(b: Board): void {
  const items = b.bots.flatMap((bot) => bot.chats).flatMap((chat) => chat.items)
  const open = new Set<string>()
  for (const item of items) {
    if (!item.ask) continue
    const key = askKey(item.ask)
    open.add(key)
    let entry = asks.get(key)
    if (!entry) asks.set(key, (entry = createAsk(item.ask, item)))
    entry.item = item
  }
  placeAsks()
  for (const [key, entry] of asks) {
    const shown = open.has(key) && entry.card.el.isConnected
    // A countdown nobody can see, or stop, does not go on.
    if (!shown) entry.card.reply.undo()
    if (!open.has(key)) asks.delete(key)
    if (!shown) continue
    entry.card.draw()
    // Read once, and again when the item changed.
    const now = JSON.stringify([entry.item.at, entry.item.open])
    if (entry.readFor !== now) {
      entry.readFor = now
      void entry.card.reply.load()
    }
  }
}

for (const type of ['pointermove', 'pointerdown', 'keydown', 'input']) {
  list.addEventListener(type, () => (touchedAt = Date.now()), { passive: true })
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return undoAll()
  fillUsage()
  fillMachine()
  loadUsage()
  loadMachine()
})
window.addEventListener('pagehide', undoAll)
window.addEventListener('resize', () => asks.forEach(({ card }) => card.fit()))

// ------------------------------------------------------------------------------------------------
// Messages. Each opened conversation keeps one element until it is closed. Which are open is not stored.

type TalkEntry = TalkRead & { box: TalkBox }
const talks = new Map<string, TalkEntry>()
/** The pointer is down: a redraw now would take away what is pressed, or end a selection. */
let pressed = false

function toggleTalk(key: string, label: string): void {
  const entry = talks.get(key)
  if (entry) {
    entry.box.close()
    talks.delete(key)
  } else talks.set(key, { box: createTalkBox(label), reading: false, readAt: 0, rev: '' })
  render(true)
}

/** Call before the list is redrawn; the result puts every conversation back, with its place and selection. */
function keepTalks(): () => void {
  for (const { box } of talks.values()) box.leave()
  const s = getSelection()
  const { anchorNode, anchorOffset, focusNode, focusOffset } = s ?? {}
  const chosen = !!s && !s.isCollapsed && [...talks.values()].some(({ box }) => box.el.contains(anchorNode!) && box.el.contains(focusNode!))
  return () => {
    for (const slot of list.querySelectorAll<HTMLElement>('[data-talk]')) {
      const box = talks.get(slot.dataset.talk!)?.box
      if (!box) continue
      slot.append(box.el)
      box.back()
    }
    if (chosen) s!.setBaseAndExtent(anchorNode!, anchorOffset!, focusNode!, focusOffset!)
  }
}

function updateTalks(b: Board): void {
  if (!talks.size) return
  const infos = new Map<string, TalkInfo>()
  for (const chat of b.bots.flatMap((bot) => bot.chats)) {
    infos.set(`chat:${chat.id}`, chat.talk)
    for (const w of [...chat.workers, ...chat.items.flatMap((i) => i.workers)]) infos.set(workerKey(w), w.talk)
  }
  for (const [key, entry] of talks) {
    const info = infos.get(key)
    if (!info) {
      if (entry.box.el.isConnected) continue
      entry.box.close()
      talks.delete(key)
    } else if (!document.hidden && entry.box.el.isConnected) {
      if (!info.session) entry.box.fail('These messages cannot be read here.')
      else if (dueToRead(entry, info, Date.now())) void readTalk(entry, info)
    }
  }
}

async function readTalk(entry: TalkEntry, info: TalkInfo): Promise<void> {
  entry.reading = true
  entry.rev = info.rev
  try {
    entry.box.show((await orca.plugin.request('talk.get', { session: info.session }, { timeoutMs: 30_000 })) as TalkView)
  } catch {
    entry.box.fail('These messages could not be read.')
  } finally {
    entry.reading = false
    entry.readAt = Date.now()
  }
}

function letGo(): void {
  if (!pressed) return
  pressed = false
  settleSoon()
}
window.addEventListener('pointerdown', () => (pressed = true), true)
for (const type of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(type, letGo)
// Let go outside the panel.
window.addEventListener('pointermove', (e) => !e.buttons && letGo(), { passive: true })
list.addEventListener('focusout', (e) => (e.target as HTMLElement).closest('.ask-type') && settleSoon())

// ------------------------------------------------------------------------------------------------
// Actions. Everything clickable is a button, so Tab, Enter and Space work without any key handling.

async function open(target: OpenRequest): Promise<void> {
  try {
    const r = (await orca.plugin.request('open', target, { timeoutMs: 20_000 })) as OpenResult
    showFailed(r.ok ? null : r.error)
    if (r.ok) void refresh()
  } catch (e: any) {
    showFailed(String(e?.message ?? e))
  }
}

list.addEventListener('click', (event) => {
  const el = (event.target as HTMLElement).closest<HTMLElement>('[data-act]')
  const key = el?.dataset.key
  if (!el || !key) return
  if (el.dataset.act === 'fold') savePrefs(toggleFold(prefs, key))
  else if (el.dataset.act === 'unfold') {
    const entry = asks.get(el.dataset.askOf!)
    if (!entry?.item.since) return
    entry.unfolded = isUnfolded(entry.item) ? 0 : entry.item.since.at
    render(true)
  } else if (el.dataset.act === 'talk') toggleTalk(el.dataset.talkOf!, el.getAttribute('aria-label')!)
  else if (targets.has(key)) void open(targets.get(key)!)
})

$('chips').addEventListener('click', (event) => {
  const el = (event.target as HTMLElement).closest<HTMLElement>('.chip')
  if (el) savePrefs(toggleFilter(prefs, el.dataset.s as Status))
})

$('gauges-toggle').addEventListener('click', () => {
  savePrefs({ ...prefs, machine: !prefs.machine })
  showGauges()
  loadMachine()
})

orca.plugin.on('board.changed', () => void refresh())
setInterval(() => {
  tickPulse()
  fillUsage()
  fillMachine()
  if (!document.hidden && !pending) void refresh()
}, POLL_MS)
setInterval(() => {
  loadUsage()
  loadMachine()
}, USAGE_MS)

// Everything in the header, the errors and the list waits underneath, so filters and scrolling are as they were.
const config = createConfig($('config'), $('config-open'), [document.querySelector<HTMLElement>('.top')!, $('errors'), $('failed'), list], orca.settings, (open) => {
  // No answer may go out while its countdown is out of sight.
  if (open) undoAll()
  else loadMachine()
})

showGauges()
loadMachine()
render()
void refresh()
