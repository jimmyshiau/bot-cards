import { assert, test } from 'orca/testing'
import { STATUSES, STATUS_RANK, type Board, type BotCard, type ChatCard, type ItemCard, type Status, type WorkerCard } from './protocol'
import { countStatuses, initials, keepOpen, mergePrefs, placesOf, summary, timeAgo, toggleFilter, toggleFold, visibleBots } from './view'

const chat = (id: string, status: Status): ChatCard => ({
  id, title: id, status, why: '', at: null, preview: null, items: [], workers: [], finished: 0, open: null, talk: { session: null, busy: false, rev: '' }
})
const board: Board = {
  at: 0,
  bots: [
    { id: 'a', name: 'A', paused: false, status: 'working', chats: [chat('1', 'working'), chat('2', 'idle')], at: 0 },
    { id: 'b', name: 'B', paused: false, status: 'idle', chats: [], at: 0 }
  ],
  errors: []
}

test('the first open shows Working, Needs you, Done and Waiting; an emptied choice is kept', () => {
  assert.deepEqual(mergePrefs(null).filters, ['working', 'needs-you', 'done', 'waiting'])
  assert.deepEqual(mergePrefs({ filters: [] }).filters, [])
  assert.deepEqual(mergePrefs({ version: 2, filters: ['idle', 'nonsense'] }).filters, ['idle'])
})

test('a choice from before Waiting is kept, and gets Waiting once', () => {
  const old = mergePrefs({ filters: ['failed', 'idle'], folded: { 'bot:a': true } })
  assert.deepEqual([old.filters, old.folded], [['waiting', 'idle', 'failed'], { 'bot:a': true }])
  const off = JSON.parse(JSON.stringify(toggleFilter(old, 'waiting')))
  assert.deepEqual(mergePrefs(off).filters, ['idle', 'failed'])
})

test('Waiting lets a chat pass for its waiting items, and then shows only those', () => {
  const item = (id: string, status: Status) => ({ id, status, workers: [] as WorkerCard[] }) as ItemCard
  const items = [item('w', 'waiting'), item('p', 'waiting'), item('i', 'idle')]
  const b: Board = {
    ...board,
    bots: [{ ...board.bots[0], chats: [{ ...chat('failed', 'failed'), items, finished: 2 }, { ...chat('waits', 'waiting'), items: [item('x', 'waiting')] }, chat('idle', 'idle')] }]
  }
  assert.equal(countStatuses(b).waiting, 3)
  assert.equal(countStatuses(b).idle, 1)
  const seen = (...filters: Status[]) => (visibleBots(b, { ...mergePrefs(null), filters })[0]?.chats ?? []).map((c) => [c.id, c.quiet, c.items.map((i) => i.id).join(''), c.finished])
  assert.deepEqual(seen('waiting'), [['failed', true, 'wp', 0], ['waits', true, 'x', 0]])
  assert.deepEqual(seen('waiting', 'failed'), [['failed', false, 'wpi', 2], ['waits', true, 'x', 0]])
  assert.deepEqual(seen('idle'), [['idle', false, '', 0]])
  assert.equal(seen().length, 3)
})

test('a bot shows with its passing chats; no filter shows every bot', () => {
  const prefs = mergePrefs(null)
  assert.deepEqual(visibleBots(board, prefs).map((x) => [x.bot.id, x.chats.map((c) => c.id)]), [['a', ['1']]])
  assert.deepEqual(visibleBots(board, { ...prefs, filters: [] }).map((x) => x.chats.length), [2, 0])
})

test('filters and folds toggle', () => {
  const prefs = mergePrefs(null)
  assert.deepEqual(toggleFilter(toggleFilter(prefs, 'idle'), 'done').filters, ['working', 'needs-you', 'waiting', 'idle'])
  const folded = toggleFold(prefs, 'bot:a')
  assert.deepEqual(mergePrefs(JSON.parse(JSON.stringify(folded))).folded, { 'bot:a': true })
  assert.deepEqual(toggleFold(folded, 'bot:a').folded, {})
})

test('small words', () => {
  assert.equal(summary(board.bots[0].chats), '2 chats · 1 working')
  assert.equal(summary([]), 'no open chats')
  assert.equal(initials('Daily report'), 'DR')
  // A Chinese name has no spaces: its first two characters.
  assert.equal(initials('\u65e5\u5831'), '\u65e5\u5831')
  assert.equal(timeAgo(0, 1), '')
  assert.equal(timeAgo(1, 5 * 60_000), '5m')
})

test('the computer cards show at first, and hiding them is remembered', () => {
  assert.equal(mergePrefs(null).machine, true)
  assert.equal(mergePrefs({ version: 2, filters: [] }).machine, true)
  assert.equal(mergePrefs(JSON.parse(JSON.stringify({ ...mergePrefs(null), machine: false }))).machine, false)
})

// The order of the cards, and what a filter leaves of them.
const ALL = { ...mergePrefs(null), filters: [] as Status[] }
const RANKED: Status[] = ['needs-you', 'working', 'failed', 'done', 'waiting', 'idle']
const talk = (session: string | null = null) => ({ session, busy: false, rev: '' })
const aWorker = (id: string, status: Status, at = 0): WorkerCard => ({ id, title: id, workspace: null, status, word: '', at, open: null, talk: talk() })
const anItem = (id: string, status: Status, at = 0, workers: WorkerCard[] = []): ItemCard => ({ id, number: 1, title: id, status, word: '', at, madeIn: null, note: null, ask: null, since: null, workers, finished: 0, open: null })
const aChat = (id: string, status: Status, at = 0, more: Partial<ChatCard> = {}): ChatCard => ({ ...chat(id, status), at, ...more })
const aBot = (id: string, chats: ChatCard[], at = 0, name = id): BotCard => ({ id, name, paused: false, status: 'idle', chats, at })
const aBoard = (...bots: BotCard[]): Board => ({ at: 0, bots, errors: [] })
const botIds = (b: Board, prefs = ALL, places?: Map<string, number>) => visibleBots(b, prefs, places).map((x) => x.bot.id).join('')
const insides = (c: ChatCard, prefs = ALL) => visibleBots(aBoard(aBot('b', [c])), prefs)[0].chats[0].inside.map((x) => (x.item ?? x.worker!).id).join('')

test('each status goes before the next one, however old it is: bots, chats, items and workers', () => {
  assert.deepEqual([...STATUSES].sort((a, b) => STATUS_RANK[b] - STATUS_RANK[a]), RANKED)
  for (let i = 1; i < RANKED.length; i++) {
    const [first, second] = [RANKED[i - 1], RANKED[i]]
    const said = `${first} before ${second}`
    assert.equal(botIds(aBoard(aBot('x', [aChat('1', second, 9)], 9), aBot('y', [aChat('2', first, 1)], 1))), 'yx', said)
    assert.deepEqual(visibleBots(aBoard(aBot('b', [aChat('x', second, 9), aChat('y', first, 1)])), ALL)[0].chats.map((c) => c.id), ['y', 'x'], said)
    assert.equal(insides(aChat('c', first, 0, { items: [anItem('x', second, 9), anItem('y', first, 1)] })), 'yx', said)
    assert.equal(insides(aChat('c', first, 0, { workers: [aWorker('x', second, 9), aWorker('y', first, 1)] })), 'yx', said)
    assert.equal(insides(aChat('c', first, 0, { items: [anItem('x', second, 9)], workers: [aWorker('y', first, 1)] })), 'yx', `${said}, an item and a worker`)
    const [{ chats }] = visibleBots(aBoard(aBot('b', [aChat('c', first, 0, { items: [anItem('i', first, 0, [aWorker('x', second, 9), aWorker('y', first, 1)])] })])), ALL)
    assert.deepEqual(chats[0].inside[0].item!.workers.map((w) => w.id), ['y', 'x'], `${said}, workers of an item`)
  }
})

test('the same status goes by newest activity, and the same time by name or id, however they come in', () => {
  const [a, b, c, d] = [aBot('1', [aChat('p', 'done')], 5, 'Bo'), aBot('2', [aChat('q', 'done')], 7, 'Cy'), aBot('3', [aChat('r', 'done')], 5, 'Ada'), aBot('4', [aChat('s', 'done')], 5, 'Bo')]
  for (const bots of [[a, b, c, d], [d, c, b, a], [c, a, d, b]]) assert.equal(botIds(aBoard(...bots)), '2314')
  const items = [anItem('m', 'waiting', 3), anItem('k', 'waiting', 3), anItem('n', 'waiting', 4)]
  assert.deepEqual([insides(aChat('c', 'waiting', 0, { items })), insides(aChat('c', 'waiting', 0, { items: [...items].reverse() }))], ['nkm', 'nkm'])
  const none = [aChat('z', 'idle'), aChat('y', 'idle')].map((x) => ({ ...x, at: null }))
  assert.deepEqual(visibleBots(aBoard(aBot('b', none)), ALL)[0].chats.map((x) => x.id), ['y', 'z'])
})

test('with a filter on, the order and the status shown are of what is left', () => {
  const failed = aBot('f', [aChat('1', 'failed', 9, { items: [anItem('w', 'waiting', 1)] })], 9)
  const done = aBot('d', [aChat('2', 'done', 1), aChat('3', 'needs-you', 1)], 1)
  const b = aBoard(failed, done)
  const seen = (...filters: Status[]) => visibleBots(b, { ...ALL, filters }).map((x) => [x.bot.id, x.bot.status, ...x.chats.map((c) => c.status)])
  assert.deepEqual(seen(), [['d', 'needs-you', 'needs-you', 'done'], ['f', 'failed', 'failed']])
  assert.deepEqual(seen('failed', 'done'), [['f', 'failed', 'failed'], ['d', 'done', 'done']])
  assert.deepEqual(seen('waiting', 'done'), [['d', 'done', 'done'], ['f', 'waiting', 'waiting']])
})

test('a folded question is in the place of a working item while the chat replies, and of an open one when someone answers it', () => {
  const asked = (replying: boolean): ItemCard => ({ ...anItem('q', replying ? 'working' : 'needs-you', 1), since: { at: 5, replying } })
  const board = (replying: boolean) => aBoard(aBot('x', [aChat('1', replying ? 'working' : 'needs-you', 1, { items: [asked(replying)] })], 1), aBot('y', [aChat('2', 'needs-you', 0)], 0), aBot('z', [aChat('3', 'working', 0)], 0))
  assert.equal(botIds(board(true)), 'yxz')
  assert.equal(botIds(board(false)), 'xyz')
  assert.equal(botIds(keepOpen({ ...board(true), bots: board(true).bots.map((b) => ({ ...b, status: b.chats[0].status })) }, () => true)), 'xyz')
})

test('while cards must stay they keep their places, and a new one comes after them', () => {
  const at = (x: Status, y: Status) => aBoard(aBot('x', [aChat('1', x, 0, { items: [anItem('i', x), anItem('j', y)] })]), aBot('y', [aChat('2', y)]))
  const places = placesOf(visibleBots(at('working', 'done'), ALL))
  const now = at('done', 'needs-you')
  assert.equal(botIds(now, ALL, places), 'xy')
  assert.deepEqual(visibleBots(now, ALL, places)[0].chats[0].inside.map((x) => x.item!.id), ['i', 'j'])
  assert.equal(botIds({ ...now, bots: [aBot('new', [aChat('9', 'needs-you', 99)], 99), ...now.bots] }, ALL, places), 'xynew')
  assert.equal(botIds(now), 'yx')
})

test('with Waiting off, a chat that passes leaves out its waiting items and nothing else', () => {
  const items = [anItem('n', 'needs-you'), anItem('w', 'waiting'), anItem('p', 'waiting'), anItem('i', 'idle')]
  const c = aChat('c', 'needs-you', 0, { items, workers: [aWorker('d', 'done')], finished: 2 })
  const with_ = (...filters: Status[]) => insides(c, { ...ALL, filters })
  assert.equal(with_('needs-you'), 'ndi', 'the done worker stays: the other filters go by the chat')
  assert.equal(with_('needs-you', 'waiting'), 'ndpwi')
  assert.equal(with_(), 'ndpwi')
  const b = aBoard(aBot('b', [c]))
  assert.equal(countStatuses(b).waiting, 2)
  assert.equal(visibleBots(b, { ...ALL, filters: ['needs-you'] })[0].chats[0].finished, 2, 'the chat’s own count')
})

test('with Waiting off, a waiting item stays for a worker whose status is on', () => {
  const c = aChat('c', 'working', 0, { items: [anItem('r', 'waiting', 0, [aWorker('1', 'working'), aWorker('2', 'done')]), anItem('d', 'waiting', 0, [aWorker('3', 'done')])] })
  assert.equal(insides(c, { ...ALL, filters: ['working'] }), 'r')
  assert.equal(insides(c, { ...ALL, filters: ['working', 'done'] }), 'dr')
  assert.deepEqual(visibleBots(aBoard(aBot('b', [c])), { ...ALL, filters: ['working'] })[0].chats[0].inside[0].item!.workers.map((w) => w.id), ['1', '2'], 'whole')
})

test('with Waiting off, a chat with only waiting items stays when its own status is on', () => {
  const b = aBoard(aBot('b', [aChat('c', 'done', 0, { items: [anItem('w', 'waiting')] }), aChat('x', 'waiting', 0, { items: [anItem('y', 'waiting')] })]))
  const [{ bot, chats }] = visibleBots(b, { ...ALL, filters: ['done'] })
  assert.deepEqual([bot.status, chats.map((c) => [c.id, c.quiet, c.inside.length])], ['done', [['c', false, 0]]])
})
