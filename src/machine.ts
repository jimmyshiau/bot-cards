// The whole computer's CPU, memory and GPU: the figures, 15 minutes of history, and the chart's line. Shared with
// the panel, no node. `cpuTimes`, `machineCpu` and the line are from Agent Monitor Mimamori by 0xskars (MIT);
// the levels and their limits from Fleet Monitor by mswdev (MIT).
import type { Machine, MachineSample, Pressure } from './protocol'

export const SPAN_MS = 15 * 60_000
/** Samples further apart than this have a gap between them: two or more readings are missing. */
const GAP_MS = 25_000
/** A figure this old is not current any more. */
export const FRESH_MS = 30_000

export type Level = 'ok' | 'busy' | 'strained' | 'critical'
export const LEVELS: readonly Level[] = ['ok', 'busy', 'strained', 'critical']
export const LEVEL_WORD: Record<Level, string> = { ok: 'OK', busy: 'Busy', strained: 'Strained', critical: 'Critical' }
/** The percent from which each level counts, in the order of LEVELS. */
const LIMITS = { cpu: [0, 70, 85, 95], used: [0, 75, 88, 95], gpu: [0, 70, 85, 95], temp: [0, 80, 90, 100] }
export type Charted = 'cpu' | 'used' | 'gpu'
/** A Mac fills its memory on purpose, so its kernel says when that is a problem; the percentage only says Busy. */
const MAC_LIMITS = [0, 90]
const PRESSURE_LEVEL: Record<Pressure, number> = { normal: 0, warning: 2, critical: 3 }
const limitsOf = (value: keyof typeof LIMITS, pressure?: Pressure) => (value === 'used' && pressure ? MAC_LIMITS : LIMITS[value])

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

export const keepRecent = (samples: MachineSample[], now: number): MachineSample[] => samples.filter((s) => s.at > now - SPAN_MS)

/** The level of a percentage, or of °C, as it is shown, so 69.6 is 70% and Busy. */
export function levelOf(percent: number, value: keyof typeof LIMITS, pressure?: Pressure): Level {
  const reached = limitsOf(value, pressure).filter((limit) => Math.round(percent) >= limit).length - 1
  return LEVELS[Math.max(0, reached, value === 'used' && pressure ? PRESSURE_LEVEL[pressure] : 0)]
}

/** `level` is null without a current reading. `size` is the quiet part: "12 cores", "14.4 / 24 GB". */
export type Figure = { text: string; level: Level | null; size: string; more: string[] }

/** The newest sample that has the value and is still current. A failed read leaves it standing until then. */
function newest(machine: Machine | null, value: 'cpu' | 'used'): MachineSample | null {
  const sample = machine?.samples.filter((s) => s[value] !== null).at(-1)
  return sample && machine!.at - sample.at < FRESH_MS ? sample : null
}

const gb = (bytes: number) => (bytes / 1024 ** 3).toFixed(1)
const gbOf = (used: number, total: number | null) => `${gb(used)}${total ? ` / ${gb(total).replace(/\.0$/, '')}` : ''} GB`

const NO_FIGURE: Figure = { text: '–', level: null, size: '', more: [] }

export function cpuFigure(machine: Machine | null): Figure {
  const sample = newest(machine, 'cpu')
  if (!sample) return NO_FIGURE
  const cores = machine!.cores
  return { text: `${Math.round(sample.cpu!)}%`, level: levelOf(sample.cpu!, 'cpu'), size: cores ? `${cores} core${cores === 1 ? '' : 's'}` : '', more: [] }
}

export function memoryFigure(machine: Machine | null): Figure {
  const sample = newest(machine, 'used')
  if (!sample || !machine?.total) return NO_FIGURE
  const percent = (sample.used! / machine.total) * 100
  return {
    text: `${Math.round(percent)}%`,
    level: levelOf(percent, 'used', sample.pressure),
    size: gbOf(sample.used!, machine.total),
    more: [...(sample.swap === undefined ? [] : [`Swap used: ${gb(sample.swap)} GB`]), ...(sample.pressure ? [`Memory pressure: ${sample.pressure}`] : [])]
  }
}

/** Without the maker's words, for the card: "NVIDIA GeForce RTX 4090" is "RTX 4090". */
export function shortName(name: string | null): string {
  const rest = (name ?? '').split(' ').filter((word) => !/^(nvidia|geforce|apple)$/i.test(word))
  return rest.join(' ') || (name ?? '')
}

export type GpuFigure = Figure & { index: number; label: string; name: string | null; temp: number | null }

/** One for each GPU that gives a figure, by index; none, no GPU card. Numbered only where there are several. */
export function gpuFigures(machine: Machine | null): GpuFigure[] {
  const { gpus = [], several = false } = machine?.graphics ?? {}
  return gpus.map(({ index, name, percent, used, total, temp, shared }) => ({
    index,
    label: several ? `GPU ${index + 1}` : 'GPU',
    name,
    temp,
    text: percent === null ? '' : `${Math.round(percent)}%`,
    level: percent === null ? null : levelOf(percent, 'gpu'),
    size: used === null ? '' : gbOf(used, total),
    more: shared && used !== null ? ["GPU memory is part of this computer's memory and is already in the Memory card"] : []
  }))
}

/** Null when it is not known. */
export function temperature(celsius: number | null | undefined): { text: string; level: Level } | null {
  return typeof celsius === 'number' ? { text: `${Math.round(celsius)} °C`, level: levelOf(celsius, 'temp') } : null
}

type Paths = Record<Level, string>
type Point = { at: number; percent: number }

/**
 * The last 15 minutes as SVG paths, 0 to 100 percent: the line and the area under it, one path per level, cut
 * where the line crosses a limit. Nothing is drawn across a gap. `dot` is the newest reading.
 * `gpu`: whose line, for 'gpu'.
 */
export function lineParts(machine: Machine, value: Charted, width: number, height: number, gpu = 0): { line: Paths; area: Paths; dot: string } {
  const empty = (): Paths => ({ ok: '', busy: '', strained: '', critical: '' })
  const [line, area] = [empty(), empty()]
  const round = (n: number) => Math.round(n * 10) / 10
  const place = ({ at, percent }: Point) => {
    const x = round((1 - (machine.at - at) / SPAN_MS) * width)
    return { x, xy: `${x} ${round(2 + (1 - Math.min(100, percent) / 100) * (height - 4))}` }
  }
  const lineTo = (points: Point[]) => {
    const [first, ...rest] = points.map((p) => place(p).xy)
    // A line to itself is a dot, so a reading with gaps on both sides still shows.
    return `M${first}${(rest.length ? rest : [first]).map((xy) => `L${xy}`).join('')}`
  }
  const add = (level: Level, points: Point[]) => {
    line[level] += lineTo(points)
    if (points.length > 1) area[level] += `${lineTo(points)}L${place(points[points.length - 1]).x} ${height}L${place(points[0]).x} ${height}Z`
  }

  let part: Point[] = []
  let last: Point | null = null
  let level: Level = 'ok'
  let pressure: Pressure | undefined
  const close = () => {
    if (part.length) add(level, part)
    part = []
  }
  for (const sample of machine.samples) {
    const raw = (value === 'gpu' ? sample.gpus?.[gpu] : sample[value]) ?? null
    if (raw === null || (last && sample.at - last.at > GAP_MS)) close()
    if (raw === null) continue
    const point = { at: sample.at, percent: value !== 'used' ? raw : machine.total ? (raw / machine.total) * 100 : 0 }
    const from: Point | undefined = part[part.length - 1]
    if (from && sample.pressure !== pressure) {
      // The kernel's word changed somewhere since the last reading: all of that stretch takes the new one.
      close()
      part = [from]
      level = levelOf(from.percent, value, sample.pressure)
    }
    pressure = sample.pressure
    if (from) {
      // Half a percent below the limit is where the shown, rounded figure reaches it.
      const crossed = limitsOf(value, pressure).map((limit) => limit - 0.5).filter((limit) => from.percent < limit !== point.percent < limit)
      if (point.percent < from.percent) crossed.reverse()
      for (const percent of crossed) {
        const cut = { at: from.at + ((percent - from.percent) / (point.percent - from.percent)) * (point.at - from.at), percent }
        part.push(cut)
        close()
        part = [cut]
        // The level on the far side of this limit.
        level = levelOf(point.percent < from.percent ? percent - 0.01 : percent, value, pressure)
      }
    } else level = levelOf(point.percent, value, pressure)
    part.push(point)
    last = point
  }
  close()
  return { line, area, dot: last ? lineTo([last]) : '' }
}
