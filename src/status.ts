// The status bar item: the computer's CPU and memory in a few words, and the command that opens the panel.
import type { RunOrca } from './cli'
import { LEVELS, LEVEL_WORD, cpuFigure, memoryFigure, type Figure } from './machine'
import type { Machine } from './protocol'

export const STATUS_ID = 'computer'
export const OPEN_COMMAND = 'bot-cards.open'

const TONES = { ok: 'neutral', busy: 'warning', strained: 'warning', critical: 'danger' } as const

/** What the item shows, with the same figures and levels as the two cards. `null`: nothing read yet. */
export function statusItem(machine: Machine | null) {
  const cpu = cpuFigure(machine)
  const memory = memoryFigure(machine)
  const worst = LEVELS[Math.max(0, ...[cpu, memory].map(({ level }) => (level ? LEVELS.indexOf(level) : 0)))]
  const line = (label: string, { text, level, size }: Figure) => `${label}: ${[text, level && LEVEL_WORD[level], size].filter(Boolean).join(', ')}`
  return {
    text: `CPU ${cpu.text} · RAM ${memory.text}`,
    tone: TONES[worst],
    tooltip: ['This computer', line('CPU', cpu), line('Memory', memory), ...memory.more].join('\n')
  }
}

/**
 * This copy's plugin key, which Orca does not tell a worker: an installed copy runs from
 * `plugins/<key>/<hash>/` in Orca's data folder, and a folder loaded for development is `local`.
 */
export const ownKey = (workerUrl: string): string => (/\/plugins\/jimmyshiau\.bot-cards\//.test(workerUrl) ? 'jimmyshiau.bot-cards' : 'local.bot-cards')

/** Shows Bot Cards in the right sidebar. The plugin host API has no call for it, the CLI does. */
export async function openPanel(run: RunOrca, workerUrl: string): Promise<void> {
  await run(['plugin', 'open', ownKey(workerUrl), '--panel', 'bot-cards'])
}
