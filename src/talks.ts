// Reads one agent's messages, only for a card on the board.
import type { RunOrca } from './cli'
import type { Board, TalkView } from './protocol'
import { pickTalk } from './talk'

/** Every agent on the board by session id, with the name its mail is shown under. */
function agentsOn(board: Board): Map<string, string> {
  const names = new Map<string, string>()
  for (const bot of board.bots) {
    for (const chat of bot.chats) {
      if (chat.talk.session) names.set(chat.talk.session, bot.name)
      for (const w of [...chat.workers, ...chat.items.flatMap((i) => i.workers)]) {
        if (w.talk.session) names.set(w.talk.session, w.workspace ?? w.title)
      }
    }
  }
  return names
}

export async function readTalk(session: string, board: Board | null, run: RunOrca): Promise<TalkView> {
  const names = board ? agentsOn(board) : new Map<string, string>()
  if (!names.has(session)) throw new Error('not an agent on the board')
  const result = await run(['agent', 'read', `orca_session_id:${session}`, '--limit', '60'])
  return pickTalk(result, (address) => names.get(address.replace(/^orca_session_id:/, '')) ?? null)
}
