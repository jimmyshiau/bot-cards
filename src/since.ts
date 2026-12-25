// Tells when a new message started a chat's turn, for questions asked before it. Orca marks nobody's message, so
// everything that can be told apart from the owner's words is left out, and what is not certain counts as no message.

/** Mail from bots, workers and items, the notes Orca writes itself, and Slack messages, which can be anyone's. */
const FROM_ORCA = /^(?:─{2,}|\[(?:Orca|Agent mail|Reply)\b|Orca: |You have \d+ (?:new )?orchestration message|You are working inside Orca|You are responding in the shared group|Continue where you left off\. Retry with the same models)/
/** An answer sent from a card, here or in another panel. */
const CARD_ANSWER = /\(Answer to item #\d+, question(?: \d+ of \d+)?: /
/** `bot chats` cuts what a chat was asked at 200 characters. */
const CUT = 190
/** The two clocks Orca writes a turn's start with are a few milliseconds apart. */
const SLACK_MS = 1000
const MAX_READS = 6
const MAX_CHATS = 500

const flat = (text: unknown): string => (typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '')

type Turn = {
  start: number
  /** What the chat was last asked before it, and when that was. */
  before: { words: string; at: number }
  found: boolean
  /** Words that were looked at and are no new message. */
  not: string | null
  reads: number
}
type Chat = {
  state: string
  /** Null: its start was not seen, or not what came before it. */
  turn: Turn | null
  /** What the chat had last been asked, read while it was at rest. */
  rest: { words: string; at: number } | null
  /** When the newest turn began that a new message started. */
  since: number | null
}

/** `at`: the message is not older than this. `replying`: the chat is still on it. */
export type Since = { at: number; replying: boolean }

/** Whether these words are in the conversation once, and are not mail, a note or a card's answer. Null: not found. */
export function isNewMessage(words: string, entries: unknown): boolean | null {
  const texts = (Array.isArray(entries) ? entries : []).filter((e) => e?.kind === 'message' && e.role === 'user').map((e) => flat(e.text))
  const start = words.replace(/(?:…|\.\.\.)$/, '').trimEnd()
  const same = texts.filter((t) => (words.length < CUT ? t === words : t.startsWith(start)))
  if (!same.length) return null
  // The same words again are what an automation sends each time it runs.
  return same.length === 1 && !FROM_ORCA.test(same[0]) && !CARD_ANSWER.test(same[0])
}

export function createSince() {
  const chats = new Map<string, Chat>()

  function start(id: string, state: string): Chat {
    const chat: Chat = { state, turn: null, rest: null, since: null }
    chats.set(id, chat)
    for (const old of chats.keys()) {
      if (chats.size <= MAX_CHATS) break
      chats.delete(old)
    }
    return chat
  }

  /** The words that began this turn, when they are new and could be a person's. */
  const candidate = (turn: Turn, words: string): boolean =>
    !turn.found && !!words && words !== turn.before.words && words !== turn.not && !words.startsWith('/') && !FROM_ORCA.test(words) && !CARD_ANSWER.test(words)

  return {
    /** From Orca's event for each change: the state of the chat's own agent, and when it began. */
    changed(id: string, state: string, at: number): void {
      const chat = chats.get(id)
      if (!chat) return void start(id, state)
      if (state === 'working' && chat.state === 'done') {
        // After a permission or a question the same turn goes on; only one that follows an ended turn is new.
        chat.turn = chat.rest && chat.rest.at < at ? { start: at, before: chat.rest, found: false, not: null, reads: 0 } : null
        chat.rest = null
      } else if (state === 'done' && chat.state !== 'done') {
        chat.rest = null
        if (chat.turn) chat.turn.reads = 0
      }
      chat.state = state
    },
    /** From the list of agents, which only says that a chat is at rest. */
    seen(id: string, state: string | null | undefined): void {
      if (state === 'done' && !chats.has(id)) start(id, state)
    },
    /** What `bot chats` says. True: the conversation has to be read to know whether this is a new message. */
    asked(id: string, lastAsked: unknown, at: number | null): boolean {
      const chat = chats.get(id)
      if (!chat || at === null) return false
      const words = flat(lastAsked)
      if (chat.state === 'done') chat.rest = { words, at }
      const { turn } = chat
      // Orca writes this down a moment after the turn begins; until then it is about the turn before.
      return !!turn && at !== turn.before.at && at >= turn.start - SLACK_MS && candidate(turn, words)
    },
    /** What reading the conversation showed for those words. */
    found(id: string, lastAsked: unknown, start: number, isNew: boolean): void {
      const chat = chats.get(id)
      const turn = chat?.turn
      if (!turn || turn.start !== start) return
      if (isNew) {
        turn.found = true
        chat!.since = turn.start
      } else turn.not = flat(lastAsked)
    },
    /** When the turn began that is still to be judged; null when there is nothing to find out. */
    open(id: string): number | null {
      const turn = chats.get(id)?.turn
      return turn && !turn.found ? turn.start : null
    },
    /** Whether to read this chat again now. Gives up after a few times. */
    again(id: string): boolean {
      const turn = chats.get(id)?.turn
      return !!turn && !turn.found && turn.not === null && turn.reads++ < MAX_READS
    },
    of(id: string): Since | null {
      const chat = chats.get(id)
      return chat?.since ? { at: chat.since, replying: chat.state === 'working' && chat.turn?.start === chat.since } : null
    }
  }
}
