import { assert, test } from 'orca/testing'
import type { Board, ChatCard, Status } from './protocol'
import { initials, mergePrefs, summary, timeAgo, toggleFilter, toggleFold, visibleBots } from './view'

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

test('the first open shows Working, Needs you and Done; an emptied choice is kept', () => {
  assert.deepEqual(mergePrefs(null).filters, ['working', 'needs-you', 'done'])
  assert.deepEqual(mergePrefs({ filters: [] }).filters, [])
  assert.deepEqual(mergePrefs({ filters: ['idle', 'nonsense'] }).filters, ['idle'])
})

test('a bot shows with its passing chats; no filter shows every bot', () => {
  const prefs = mergePrefs(null)
  assert.deepEqual(visibleBots(board, prefs).map((x) => [x.bot.id, x.chats.map((c) => c.id)]), [['a', ['1']]])
  assert.deepEqual(visibleBots(board, { ...prefs, filters: [] }).map((x) => x.chats.length), [2, 0])
})

test('filters and folds toggle', () => {
  const prefs = mergePrefs(null)
  assert.deepEqual(toggleFilter(toggleFilter(prefs, 'idle'), 'done').filters, ['working', 'needs-you', 'idle'])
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
