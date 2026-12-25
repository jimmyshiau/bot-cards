// Bot Cards' worker: builds the board and answers the panel. It acts only on a press: it shows a chat or
// a workspace you clicked, opens its panel, and sends the answer you gave to a question to the chat that asked it.
import type { OrcaWorkerApi } from 'orca/worker'
import { createAnswers } from './answers'
import { botAvatar } from './avatars'
import { orcaJson } from './cli'
import { createComputer } from './computer'
import { createGraphics } from './graphics'
import { createMemory } from './memory'
import { sessionIdOfPane, type RawWorkspace } from './model'
import { openTarget } from './open'
import type { AnswerRequest, Board, OpenRequest, OpenResult, TalkView } from './protocol'
import { createReader } from './reader'
import { followSettings } from './settings'
import { OPEN_COMMAND, STATUS_ID, openPanel, statusItem } from './status'
import { readTalk } from './talks'

const BOARD_TTL = 1_000
const PANEL_IDLE_MS = 60_000

let stop = () => {}

/** Orca calls it before the worker stops. */
export function deactivate(): void {
  stop()
}

export default function activate(orca: OrcaWorkerApi): void {
  const reader = createReader({
    run: orcaJson,
    workspaces: async () => (await orca.host.call('workspace.list', {})).workspaces as RawWorkspace[]
  })
  const answers = createAnswers({ run: orcaJson, botOf: reader.botOfItem, chatOpen: reader.chatOpen })
  const computer = createComputer({ memory: createMemory(), graphics: createGraphics(), onRead: () => visible && drawStatus() })
  let visible = false

  // An Orca without a window has no status bar; the panel works all the same.
  const drawStatus = () =>
    void orca.host.call('statusBar.update', { id: STATUS_ID, ...statusItem(computer.latest()), visible }).catch(() => {})
  // Orca shows the manifest's text until it hears otherwise, and the item is off unless the person wants it. The item
  // stays in the manifest in any case: a plugin that has one keeps its worker running.
  drawStatus()
  let stopped = false
  followSettings(orca.settings, ({ background, statusBar }) => {
    if (stopped) return
    if (background) computer.start()
    else computer.stop()
    const was = visible
    visible = background && statusBar
    if (visible !== was) drawStatus()
  })
  stop = () => {
    stopped = true
    computer.stop()
  }
  orca.commands.register(OPEN_COMMAND, () => openPanel(orcaJson, import.meta.url))
  let board: { at: number; value: Board } | undefined
  /** Kept when `board` is dropped: whose messages may be read, and their names. */
  let shown: Board | null = null
  let inflight: Promise<Board> | null = null
  let panelSeenAt = 0
  let pushTimer: ReturnType<typeof setTimeout> | null = null

  function getBoard(): Promise<Board> {
    if (board && Date.now() - board.at < BOARD_TTL) return Promise.resolve(board.value)
    inflight ??= reader
      .read()
      .then((value) => {
        board = { at: Date.now(), value }
        shown = value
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
      // The chat's own agent: its helpers can still work when its turn is over.
      reader.since.changed(id, event.mainAgent?.state ?? event.state, event.mainAgent?.stateStartedAt ?? event.receivedAt)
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

  orca.panels.handle('usage.get', () => reader.readUsage() as any)
  orca.panels.handle('machine.get', () => computer.read() as any)

  orca.panels.handle('avatar.get', (input) => botAvatar(String((input as any)?.name ?? '')) as any)

  orca.panels.handle('ask.get', (input) => answers.get(input as any) as any)
  orca.panels.handle('ask.answer', (input) => answers.answer(input as any as AnswerRequest) as any)

  orca.panels.handle('talk.get', (input): Promise<TalkView> => readTalk(String((input as any)?.session ?? ''), shown, orcaJson) as any)

  orca.panels.handle('open', async (input): Promise<OpenResult> => {
    const req = (input ?? {}) as OpenRequest
    const out = await openTarget(req, {
      run: orcaJson,
      hasBot: reader.hasBot,
      openWorkspace: (workspaceId) => orca.host.call('workspace.open', { workspaceId })
    })
    if (out.ok && req.kind === 'bot-chat') {
      reader.forget(req.bot)
      board = undefined
    }
    return out
  })
}
