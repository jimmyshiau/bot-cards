// How much of the computer's memory is used. The only place that decides what counts: the card's figure, its
// level and its line all follow it.
// - Mac: as Activity Monitor counts it, with the kernel's own pressure level. The formula and its checks are from
//   Fleet Monitor's mac-memory.ts by mswdev (MIT): anonymous, wired and compressor pages, and what no count covers.
// - Elsewhere: Orca's figure, or on Windows, when Orca has none, what Task Manager calls in use.
import { execFile } from 'node:child_process'
import { freemem, totalmem } from 'node:os'
import type { Pressure } from './protocol'

export type Memory = { used: number; total: number; pressure?: Pressure; swap?: number }

const VM_STAT = '/usr/bin/vm_stat'
const SYSCTL = '/usr/sbin/sysctl'
const SYSCTL_ARGS = ['-n', 'hw.memsize', 'vm.swapusage', 'kern.memorystatus_vm_pressure_level']
const TIMEOUT_MS = 2_000

/** Bytes in use from `vm_stat`, or null when a count is missing or cannot be right for this much memory. */
export function parseVmStat(text: string, total: number): number | null {
  const page = Number(/page size of (\d+) bytes/.exec(text)?.[1])
  const pages = (label: string) => Number(new RegExp(`^${label}:\\s+(\\d+)\\.?\\s*$`, 'm').exec(text)?.[1])
  const [anonymous, wired, compressor] = ['Anonymous pages', 'Pages wired down', 'Pages occupied by compressor'].map(pages)
  const rest = ['Pages free', 'Pages active', 'Pages inactive', 'Pages speculative'].map(pages)
  const counted = (rest.reduce((sum, n) => sum + n, 0) + wired + compressor) * page
  const used = (anonymous + wired + compressor) * page + Math.max(0, total - counted)
  // A missing line makes the sums NaN.
  return page > 0 && Number.isFinite(used) && counted <= total * 1.02 ? Math.min(total, used) : null
}

const UNIT: Record<string, number> = { K: 2 ** 10, M: 2 ** 20, G: 2 ** 30, T: 2 ** 40 }
const PRESSURE: Record<string, Pressure> = { 1: 'normal', 2: 'warning', 4: 'critical' }

/** The three lines of `sysctl -n`, which carry no names: all in place, or null. */
export function parseSysctl(text: string): { total: number; swap: number; pressure: Pressure } | null {
  const lines = text.trim().split('\n')
  const swap = /^total = \S+\s+used = ([\d.]+)([KMGT]?)\s/.exec(lines[1] ?? '')
  const pressure = PRESSURE[lines[2]?.trim()]
  if (lines.length !== 3 || !/^\d{8,16}\s*$/.test(lines[0]) || !swap || !pressure) return null
  return { total: Number(lines[0]), swap: Number(swap[1]) * (UNIT[swap[2]] ?? 1), pressure }
}

/** Orca's figure from `orca diagnostics memory`. */
export function orcaMemory(reading: any): Memory | null {
  const { usedMemory: used, totalMemory: total } = reading?.host ?? {}
  return used > 0 && total > 0 ? { used, total } : null
}

export type MemoryDeps = {
  /** The `diagnostics memory` reading, shared with the figures on the bot cards. Not used on a Mac. */
  reading: () => Promise<unknown>
  platform?: string
  /** Runs a program and gives what it printed. */
  exec?: (file: string, args: string[]) => Promise<string>
  os?: { totalmem: () => number; freemem: () => number }
}

const execute = (file: string, args: string[]): Promise<string> =>
  new Promise((resolve, reject) => {
    // The C locale, so numbers always have a point.
    execFile(file, args, { timeout: TIMEOUT_MS, env: { LC_ALL: 'C' } }, (error, stdout) => (error ? reject(error) : resolve(String(stdout))))
  })

export function createMemory({ reading, platform = process.platform, exec = execute, os = { totalmem, freemem } }: MemoryDeps): () => Promise<Memory | null> {
  let running: Promise<Memory | null> | null = null

  async function readMac(): Promise<Memory | null> {
    const [pages, names] = await Promise.all([exec(VM_STAT, []), exec(SYSCTL, SYSCTL_ARGS)])
    const system = parseSysctl(names)
    const used = system && parseVmStat(pages, system.total)
    return system && used !== null ? { ...system, used: used! } : null
  }

  if (platform === 'darwin') {
    return () => {
      // A Mac short of memory can leave a program hanging past its timeout; no second one is started then.
      if (running) return Promise.resolve(null)
      const read = (running = readMac()
        .catch(() => null)
        .finally(() => (running = null)))
      return new Promise((resolve) => {
        const timer = setTimeout(() => resolve(null), TIMEOUT_MS + 500)
        void read.then((memory) => {
          clearTimeout(timer)
          resolve(memory)
        })
      })
    }
  }
  return async () => {
    const memory = orcaMemory(await reading())
    if (memory || platform !== 'win32') return memory
    const total = os.totalmem()
    return total > 0 ? { total, used: total - os.freemem() } : null
  }
}
