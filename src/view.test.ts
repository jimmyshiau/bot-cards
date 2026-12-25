import { assert, test } from 'orca/testing'
import type { Board, ChatCard, ItemCard, Status } from './protocol'
import { countStatuses, initials, mergePrefs, summary, timeAgo, toggleFilter, toggleFold, visibleBots } from './view'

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
  const item = (id: string, status: Status) => ({ id, status }) as ItemCard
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
  assert.equal(initials('日報'), '日報')
  assert.equal(timeAgo(0, 1), '')
  assert.equal(timeAgo(1, 5 * 60_000), '5m')
})

test('the computer cards show at first, and hiding them is remembered', () => {
  assert.equal(mergePrefs(null).machine, true)
  assert.equal(mergePrefs({ version: 2, filters: [] }).machine, true)
  assert.equal(mergePrefs(JSON.parse(JSON.stringify({ ...mergePrefs(null), machine: false }))).machine, false)
})
