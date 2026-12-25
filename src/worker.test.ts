import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { isAllowed } from './cli'
import { openTarget } from './open'
import * as worker from './worker'

test('a click opens a workspace through Orca, and an unknown chat is refused', async () => {
  const host = mockHost({
    capabilities: ['agent:read', 'workspace:read', 'workspace:write'],
    results: { 'workspace.open': { ok: true } }
  })
  const w = await mountWorker(worker as any, {
    host,
    events: ['agent.status.changed', 'workspace.created', 'workspace.removed']
  })
  await w.request('open', { kind: 'workspace', workspaceId: 'ws-1' })
  assert.deepEqual(host.callsOf('workspace.open'), [{ workspaceId: 'ws-1' }])
  const bad = { kind: 'bot-chat', bot: '--all', chatId: '00000000-0000-4000-8000-000000000001' }
  assert.deepEqual(await w.request('open', bad), { ok: false, error: 'unknown bot' })
  assert.deepEqual(w.refusals, [])
})

test('the speech bubble, a title and a chat line open the chat, closed or not', async () => {
  const calls: string[][] = []
  const openers = { run: async (args: string[]) => void calls.push(args) as any, hasBot: (n: string) => n === 'Ada', openWorkspace: async () => {} }
  const chatId = '00000000-0000-4000-8000-000000000001'
  assert.deepEqual(await openTarget({ kind: 'bot-chat', bot: 'Ada', chatId }, openers), { ok: true })
  assert.deepEqual(calls, [['bot', 'chats', 'open', '--chat', chatId, '--bot', 'Ada', '--focus']])
  assert.ok(isAllowed(calls[0]))
})
