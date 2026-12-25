// Bot Cards' worker: builds the board and answers the panel. It never types into a terminal or changes
// an agent; the only actions are showing a chat or a workspace you clicked.
import type { OrcaWorkerApi } from 'orca/worker'
import { botAvatar } from './avatars'
import { orcaJson } from './cli'
import { sessionIdOfPane, type RawWorkspace } from './model'
import type { Board, OpenRequest, OpenResult } from './protocol'
import { createReader } from './reader'

const BOARD_TTL = 1_000
const PANEL_IDLE_MS = 60_000

export default function activate(orca: OrcaWorkerApi): void {
  const reader = createReader({
    run: orcaJson,
    workspaces: async () => (await orca.host.call('workspace.list', {})).workspaces as RawWorkspace[]
  })
  let board: { at: number; value: Board } | undefined
  let inflight: Promise<Board> | null = null
  let panelSeenAt = 0
  let pushTimer: ReturnType<typeof setTimeout> | null = null

  function getBoard(): Promise<Board> {
    if (board && Date.now() - board.at < BOARD_TTL) return Promise.resolve(board.value)
    inflight ??= reader
      .read()
      .then((value) => {
        board = { at: Date.now(), value }
        return value
      })
      .finally(() => {
        inflight = null
      })
    return inflight
  }

  // Something changed in Orca: tell open panels to ask again. The board itself can be larger than a post.
  function schedulePush(): void {
    if (pushTimer || Date.now() - panelSeenAt > PANEL_IDLE_MS) return
    pushTimer = setTimeout(() => {
      pushTimer = null
      board = undefined
      orca.panels.post('board.changed', {})
    }, 250)
  }

  orca.events.on('agent.status.changed', (event) => {
    const id = sessionIdOfPane(event.paneKey)
    const outcome = event.mainAgent?.outcome
    if (id) {
      if (event.state === 'done' && outcome === 'failure') reader.outcomes[id] = { outcome, at: event.receivedAt }
      else if (event.state === 'working' || event.state === 'done') delete reader.outcomes[id]
    }
    schedulePush()
  })
  orca.events.on('workspace.created', () => schedulePush())
  orca.events.on('workspace.removed', () => schedulePush())

  orca.panels.handle('board.get', () => {
    panelSeenAt = Date.now()
    return getBoard() as any
  })

  orca.panels.handle('avatar.get', (input) => botAvatar(String((input as any)?.name ?? '')) as any)

  orca.panels.handle('open', async (input): Promise<OpenResult> => {
    const req = (input ?? {}) as OpenRequest
    try {
      if (req.kind === 'bot-chat') {
        if (!/^[0-9a-f-]{8,}$/i.test(req.chatId) || req.chatId.startsWith('-') || !reader.hasBot(req.bot)) {
          return { ok: false, error: 'unknown chat' }
        }
        await orcaJson(['bot', 'chats', 'open', '--chat', req.chatId, '--bot', req.bot, '--focus'])
        reader.forget(req.bot)
        board = undefined
        return { ok: true }
      }
      if (req.kind === 'workspace') {
        await orca.host.call('workspace.open', { workspaceId: String(req.workspaceId) })
        return { ok: true }
      }
      return { ok: false, error: 'nothing to open' }
    } catch (e) {
      return { ok: false, error: (e as Error).message }
    }
  })
}
