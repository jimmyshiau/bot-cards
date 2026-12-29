import { assert, test } from 'orca/testing'
import { isAllowed } from './cli'
import type { Board, TalkInfo } from './protocol'
import { TALK_POLL_MS, blocksOf, dueToRead, mergeEntries, pickTalk, piecesOf, plainLine } from './talk'
import { readTalk } from './talks'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const said = (text: string, role = 'assistant') => ({ kind: 'message', role, text })
const tool = (name: string, state = 'completed') => ({ kind: 'tool', name, state, input: 'secret in', output: 'secret out' })

test('tool calls fold to one quiet line, by name only', () => {
  const { entries } = pickTalk({ entries: [said('Start'), tool('Bash'), tool('Bash'), { ...said('NO_REPLY'), tools: [tool('Bash')] }, tool('Read'), said('Done'), tool('Edit', 'running')] })
  assert.deepEqual(blocksOf(entries), [{ who: '', text: 'Start' }, { tools: 'Bash ×3 · Read' }, { who: '', text: 'Done' }, { tools: 'Edit …' }])
  assert.ok(!JSON.stringify(entries).includes('secret'))
})

test('a permission prompt does not show the command it is about', () => {
  const { entries } = pickTalk({ entries: [{ kind: 'approval', pending: true, text: 'Run rm -rf build?' }] })
  assert.equal(entries.length, 1)
  assert.ok(!JSON.stringify(entries).includes('rm -rf'))
})

test('mail from another agent is told apart from your own words', () => {
  const mail = `──── From: ADA (orca_session_id:${id(1)}) (status) ────\nSubject: Width\nCheck the phone.\n\n[Reply: orca orchestration reply --id msg_1 --body '...']\n${'─'.repeat(60)}\n\n[Agent mail. Status never wakes.]\n\nAnd this is mine`
  assert.deepEqual(pickTalk({ entries: [said(mail, 'user')] }, () => 'Ada').entries, [
    { who: 'From Ada', text: '**Width**\nCheck the phone.' },
    { who: 'You', text: 'And this is mine' }
  ])
})

test('simple formatting only; HTML, images and links stay text', () => {
  assert.deepEqual(piecesOf('## Title\n- **b** and `c`\n<img src=x onerror=1> ![p](http://x/y.png) [docs](javascript:1)'), [
    { text: 'Title', bold: true },
    { text: '\n• ' },
    { text: 'b', bold: true },
    { text: ' and ' },
    { text: 'c', code: true },
    { text: '\n<img src=x onerror=1> ' },
    { text: 'p (http://x/y.png)' },
    { text: ' ' },
    { text: 'docs (javascript:1)' }
  ])
  assert.deepEqual(piecesOf('a\n```ts\n**x**\n\n<b>\n```\nz'), [{ text: 'a' }, { text: '**x**\n\n<b>', code: true, block: true }, { text: 'z' }])
})

test('a newer read adds to what is shown', () => {
  const m = (text: string) => ({ who: '', text })
  assert.deepEqual(mergeEntries([m('a'), m('b'), m('c')], [m('b'), m('c, longer'), m('d')]), [m('a'), m('b'), m('c, longer'), m('d')])
  assert.deepEqual(mergeEntries([m('a'), m('b'), m('question')], [m('b'), m('answer')]), [m('a'), m('b'), m('answer')])
  assert.deepEqual(mergeEntries([m('a')], [m('x')]), [m('x')])
})

test('read at once, on a new status, and every few seconds only while the agent works', () => {
  const info = (busy: boolean, rev = 'r1'): TalkInfo => ({ session: id(1), busy, rev })
  const read = { reading: false, readAt: 1000, rev: 'r1' }
  assert.ok(dueToRead({ ...read, rev: '' }, info(false), 1000))
  assert.ok(!dueToRead(read, info(false), 1e9))
  assert.ok(dueToRead(read, info(false, 'r2'), 1000))
  assert.ok(!dueToRead(read, info(true), 1000 + TALK_POLL_MS - 1))
  assert.ok(dueToRead(read, info(true), 1000 + TALK_POLL_MS))
  assert.ok(!dueToRead({ ...read, reading: true }, info(true, 'r2'), 1e9))
  assert.ok(!dueToRead(read, { ...info(true, 'r2'), session: null }, 1e9))
})

test('only an agent on the board is read, and a failed read is an error', async () => {
  const board = { bots: [{ name: 'Ada', chats: [{ talk: { session: id(1) }, workers: [], items: [] }] }] } as unknown as Board
  const calls: string[][] = []
  const run = async (args: string[]): Promise<any> => {
    calls.push(args)
    return { entries: [said('Hi')], limited: true }
  }
  assert.deepEqual(await readTalk(id(1), board, run), { entries: [{ who: '', text: 'Hi' }], older: true })
  assert.deepEqual(calls, [['agent', 'read', `orca_session_id:${id(1)}`, '--limit', '60']])
  assert.ok(isAllowed(calls[0]))
  assert.ok(!isAllowed(['agent', 'read', '--limit', '--limit', '60']))
  await assert.rejects(readTalk(id(2), board, run))
  await assert.rejects(readTalk(id(1), null, run))
  assert.equal(calls.length, 1)
  await assert.rejects(readTalk(id(1), board, async () => { throw new Error('down') }))
})

test('a reply on one line loses its marks, also when it is cut off, and keeps everything else', () => {
  for (const [from, to] of [
    ['**Done.** The `**x**` stays, 2 * 3 too', 'Done. The **x** stays, 2 * 3 too'],
    ['1. **`npm test`** passes\n2) next\n* [x](http://a/b)', 'npm test passes next x'],
    // Bold Chinese words right before a full-width colon.
    ['Ready ## Next - **\u770b\u9019\u88e1**\uff1a\u597d', 'Ready Next - \u770b\u9019\u88e1\uff1a\u597d'],
    ['```sh npm test ``` works', 'npm test works'],
    ['See **the last', 'See the last'],
    ['See `src/a', 'See src/a'],
    ['See [the notes](https://exam', 'See the notes'],
    ['x**2 and issue #12 - fine', 'x**2 and issue #12 - fine']
  ]) assert.equal(plainLine(from), to)
})
