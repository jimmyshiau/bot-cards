// CPU and memory per bot, from `orca diagnostics memory`. Pure and without node, so the panel can use it too.
import type { Owners } from './model'
import type { BotUsage, Usage } from './protocol'

const list = (value: unknown): any[] => (Array.isArray(value) ? value : [])
const amount = (value: unknown): number => (typeof value === 'number' && value > 0 ? value : 0)

/**
 * Adds up what each bot runs: its chats, the terminals in its home folder, and its workers. Each figure in
 * the reading already covers everything its chat or terminal started. By bot id; a bot running nothing is absent.
 */
export function usageOf(reading: any, owners: Owners): Usage {
  const cores = amount(reading?.host?.cpuCoreCount)
  if (!cores || !Array.isArray(reading.worktrees)) throw new Error('no usable figures')
  const usage: Usage = {}
  const seen = new Set<string>()
  const add = (id: string, row: any, bot: string | undefined, name: string) => {
    const cpu = amount(row.cpu) / cores
    const memory = amount(row.memory)
    if (!bot || seen.has(id) || (!cpu && !memory)) return
    seen.add(id)
    const total = (usage[bot] ??= { cpu: 0, memory: 0, parts: [] })
    total.cpu += cpu
    total.memory += memory
    total.parts.push({ name, cpu, memory })
  }
  for (const place of list(reading.worktrees)) {
    const home = owners.folders.get(place?.worktreeId)
    for (const chat of list(place?.chats)) {
      const session = String(chat?.agentSessionId ?? '').toLowerCase()
      const owner = owners.sessions.get(session)
      if (session) add(`chat:${session}`, chat, owner?.bot ?? home, owner?.name ?? 'Chat')
    }
    // A terminal has only its pty id, which no worker record names: outside a bot's home its owner is unknown.
    for (const terminal of list(place?.sessions)) if (terminal?.sessionId) add(`terminal:${terminal.sessionId}`, terminal, home, 'Terminal')
  }
  for (const { parts } of Object.values(usage)) parts.sort((a, b) => b.memory - a.memory)
  return usage
}

const MB = 1024 * 1024

/** "CPU 8% · 478 MB". `cpu` is percent of the whole machine. */
export function usageText({ cpu, memory }: { cpu: number; memory: number }): string {
  const mb = Math.round(memory / MB)
  const size = mb >= 1000 ? `${(memory / MB / 1024).toFixed(1)} GB` : mb < 1 ? '<1 MB' : `${mb} MB`
  return `CPU ${cpu < 1 ? '<1' : Math.min(100, Math.round(cpu))}% · ${size}`
}

export const usageTip = (usage: BotUsage): string => usage.parts.map((part) => `${part.name}: ${usageText(part)}`).join('\n')
