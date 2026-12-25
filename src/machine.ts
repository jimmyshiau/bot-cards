// The whole computer's CPU and memory: the figures, 15 minutes of history, and the chart's line. Shared with
// the panel, no node. `cpuTimes`, `machineCpu` and the line are from Agent Monitor Mimamori by 0xskars (MIT).
import type { Machine, MachineSample } from './protocol'

export const SPAN_MS = 15 * 60_000
/** Samples further apart than this have a gap between them: two or more readings are missing. */
const GAP_MS = 25_000
/** A figure this old is not current any more. */
export const FRESH_MS = 30_000
export const HIGH_PERCENT = 85

export type CpuTimes = { busy: number; total: number }

const number = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0)

/** Every core's time so far, from `os.cpus()`: busy (user, nice, system, interrupts) and in total. */
export function cpuTimes(cores: readonly any[]): CpuTimes {
  let busy = 0
  let total = 0
  for (const core of cores) {
    const { user, nice, sys, irq, idle } = core?.times ?? {}
    const used = number(user) + number(nice) + number(sys) + number(irq)
    busy += used
    total += used + number(idle)
  }
  return { busy, total }
}

/** Percent of all cores busy between two readings; null when no time passed. */
export function machineCpu(before: CpuTimes, after: CpuTimes): number | null {
  const total = after.total - before.total
  if (total <= 0) return null
  return Math.min(100, Math.max(0, ((after.busy - before.busy) / total) * 100))
}

/** What `orca diagnostics memory` says of the computer's memory, in bytes. */
export function memoryOf(reading: any): { used: number; total: number } | null {
  const used = number(reading?.host?.usedMemory)
  const total = number(reading?.host?.totalMemory)
  return used > 0 && total > 0 ? { used, total } : null
}

export const keepRecent = (samples: MachineSample[], now: number): MachineSample[] => samples.filter((s) => s.at > now - SPAN_MS)

export type Figure = { text: string; high: boolean }

/** The newest value that is still current. A failed read leaves the one before it standing until then. */
function newest(machine: Machine | null, value: 'cpu' | 'used'): number | null {
  const sample = machine?.samples.filter((s) => s[value] !== null).at(-1)
  return sample && machine!.at - sample.at < FRESH_MS ? sample[value] : null
}

const figure = (percent: number | null): Figure => {
  const shown = percent === null ? null : Math.round(percent)
  return { text: shown === null ? '–' : `${shown}%`, high: shown !== null && shown >= HIGH_PERCENT }
}

export const cpuFigure = (machine: Machine | null): Figure => figure(newest(machine, 'cpu'))

/** `size` is "14.4 / 24 GB". */
export function memoryFigure(machine: Machine | null): Figure & { size: string } {
  const used = newest(machine, 'used')
  if (used === null || !machine?.total) return { ...figure(null), size: '' }
  const gb = (bytes: number) => (bytes / 1024 ** 3).toFixed(1)
  return { ...figure((used / machine.total) * 100), size: `${gb(used)} / ${gb(machine.total).replace(/\.0$/, '')} GB` }
}

/** An SVG line of the last 15 minutes, 0 to 100 percent, with a gap wherever nothing was read. */
export function linePath(machine: Machine, value: 'cpu' | 'used', width: number, height: number): string {
  const round = (n: number) => Math.round(n * 10) / 10
  let path = ''
  let last: number | null = null
  for (const sample of machine.samples) {
    const raw = sample[value]
    if (raw === null) {
      last = null
      continue
    }
    const percent = value === 'cpu' ? raw : machine.total ? (raw / machine.total) * 100 : 0
    const x = round((1 - (machine.at - sample.at) / SPAN_MS) * width)
    const y = round(1 + (1 - Math.min(100, percent) / 100) * (height - 2))
    // A line to itself is a dot, so a reading with gaps on both sides still shows.
    path += last === null || sample.at - last > GAP_MS ? `M${x} ${y}L${x} ${y}` : `L${x} ${y}`
    last = sample.at
  }
  return path
}
