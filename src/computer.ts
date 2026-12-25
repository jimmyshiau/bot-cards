// Reads the computer's CPU and memory for the panel, and keeps the last 15 minutes in memory only.
import { cpus } from 'node:os'
import { FRESH_MS, cpuTimes, keepRecent, machineCpu, type CpuTimes } from './machine'
import type { Memory } from './memory'
import type { Machine } from './protocol'

const FIRST_WAIT_MS = 1_000
/** Panels ask every 10 seconds; a second open panel gets the same reading. */
const SHARED_MS = 9_000

export type ComputerDeps = {
  memory: () => Promise<Memory | null>
  cores?: () => readonly unknown[]
  now?: () => number
  wait?: (ms: number) => Promise<void>
}

export function createComputer({ memory: readMemory, cores = cpus, now = Date.now, wait = (ms) => new Promise((done) => void setTimeout(done, ms)) }: ComputerDeps) {
  let machine: Machine = { at: 0, cores: 0, total: null, samples: [] }
  let before: (CpuTimes & { at: number }) | null = null
  let inflight: Promise<Machine> | null = null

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
    const [cpu, memory] = await Promise.all([readCpu().catch(() => null), readMemory().catch(() => null)])
    const at = now()
    const { used = null, total = machine.total, ...mac } = memory ?? {}
    machine = {
      at,
      cores: cores().length,
      total,
      samples: keepRecent([...machine.samples, { at, cpu, used, ...mac }], at)
    }
    return machine
  }

  return {
    read(): Promise<Machine> {
      if (machine.at && now() - machine.at < SHARED_MS) return Promise.resolve(machine)
      return (inflight ??= sample().finally(() => (inflight = null)))
    }
  }
}
