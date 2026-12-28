// What a click on a chat, an item or a worker does.
import type { RunOrca } from './cli'
import type { OpenRequest, OpenResult } from './protocol'

/** Orca's words for a chat or a workspace that is gone. They hold ids, or a command to type. */
const GONE = { 'bot-chat': / has no chat /, workspace: /^no workspace has this id|does not list that folder/ }

export type Openers = {
  run: RunOrca
  hasBot: (name: string) => boolean
  openWorkspace: (workspaceId: string) => Promise<unknown>
}

export async function openTarget(req: OpenRequest, { run, hasBot, openWorkspace }: Openers): Promise<OpenResult> {
  try {
    if (req.kind === 'bot-chat') {
      if (!hasBot(req.bot)) return { ok: false, error: 'unknown bot' }
      // Also gives a closed chat its tab again.
      await run(['bot', 'chats', 'open', '--chat', String(req.chatId), '--bot', req.bot, '--focus'])
      return { ok: true }
    }
    if (req.kind === 'workspace') {
      await openWorkspace(String(req.workspaceId))
      return { ok: true }
    }
    return { ok: false, error: 'nothing to open' }
  } catch (e) {
    const { message } = e as Error
    return { ok: false, error: GONE[req.kind]?.test(message) ? `Orca has no ${req.kind === 'workspace' ? 'workspace' : 'chat'} to open here.` : message }
  }
}
