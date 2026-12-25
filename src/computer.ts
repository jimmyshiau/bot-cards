// Reads the computer's CPU and memory every 10 seconds, all the time or only while a panel asks, and keeps the last
// 15 minutes in memory only.
import { cpus } from 'node:os'
import { FRESH_MS, cpuTimes, keepRecent, machineCpu, type CpuTimes } from './machine'
import type { Memory } from './memory'
import type { Graphics, Machine } from './protocol'

export const EVERY_MS = 10_000
const FIRST_WAIT_MS = 1_000
const SHARED_MS = 8_000

/** Calls `fn` every `ms` and gives what stops it. It never keeps the worker running by itself. */
function repeat(fn: () => void, ms: number): () => void {
  const timer: any = setInterval(fn, ms)
  timer.unref?.()
  return () => clearInterval(timer)
}

export type ComputerDeps = {
  memory: () => Promise<Memory | null>
  /** Never waited for: `refresh` starts what is due, `latest` is what is known. */
  graphics?: { refresh: () => void; latest: () => Graphics }
  cores?: () => readonly unknown[]
  now?: () => number
  wait?: (ms: number) => Promise<void>
  every?: (fn: () => void, ms: number) => () => void
  /** After each reading. */
  onRead?: () => unknown
}

export function createComputer({
  memory: readMemory,
  graphics,
  cores = cpus,
  now = Date.now,
  wait = (ms) => new Promise((done) => void setTimeout(done, ms)),
  every = repeat,
  onRead = () => {}
}: ComputerDeps) {
  let machine: Machine = { at: 0, cores: 0, total: null, samples: [] }
  let before: (CpuTimes & { at: number }) | null = null
  let inflight: Promise<Machine> | null = null
  let stopTimer: (() => void) | null = null

  const times = () => ({ ...cpuTimes(cores()), at: now() })

  async function readCpu(): Promise<number | null> {
    // The first reading has nothing to compare with, and one from before a pause would give the pause's average.
    if (!before || now() - before.at >= FRESH_MS) {
      before = times()
      await wait(FIRST_WAIT_MS)
    }
    const after = times()
    const cpu = machineCpu(before, after)
    before = after
    return cpu
  }

  async function sample(): Promise<Machine> {
    graphics?.refresh()
    const [cpu, memory] = await Promise.all([readCpu().catch(() => null), readMemory().catch(() => null)])
    const at = now()
    const { used = null, total = machine.total, ...mac } = memory ?? {}
    const known = graphics?.latest()
    const gpus: Array<number | null> = []
    for (const { index, percent } of known?.gpus ?? []) {
      while (gpus.length < index) gpus.push(null)
      gpus[index] = percent
    }
    machine = {
      at,
      cores: cores().length,
      total,
      samples: keepRecent([...machine.samples, { at, cpu, used, ...mac, ...(gpus.some((percent) => percent !== null) ? { gpus } : {}) }], at),
      ...(known ? { graphics: known } : {})
    }
    onRead()
    return machine
  }

  /** One reading; while one is running, that one. */
  const take = () => (inflight ??= sample().finally(() => (inflight = null)))
  const isRecent = () => now() - machine.at < EVERY_MS * 1.5

  return {
    start(): void {
      if (stopTimer) return
      const tick = () => void take().catch(() => {})
      stopTimer = every(tick, EVERY_MS)
      if (now() - machine.at >= EVERY_MS) tick()
    },
    stop(): void {
      stopTimer?.()
      stopTimer = null
    },
    /** The last reading, or null without a recent one. */
    latest: () => (isRecent() ? machine : null),
    /**
     * While recording, what was recorded, at once; only just started, or just awake, it takes a reading first. Otherwise
     * a new reading, which open panels share: they ask every 10 seconds, and nothing else reads.
     */
    read: (): Promise<Machine> => ((stopTimer ? isRecent() : now() - machine.at < SHARED_MS) ? Promise.resolve(machine) : take())
  }
}
