// Reads the computer's CPU and memory for the panel, and keeps the last 15 minutes in memory only.
import { cpus } from 'node:os'
import { FRESH_MS, cpuTimes, keepRecent, machineCpu, memoryOf, type CpuTimes } from './machine'
import type { Machine } from './protocol'

const FIRST_WAIT_MS = 1_000
/** Panels ask every 10 seconds; a second open panel gets the same reading. */
const SHARED_MS = 9_000

export type ComputerDeps = {
  /** The `diagnostics memory` reading, shared with the figures on the bot cards. */
  reading: () => Promise<unknown>
  cores?: () => readonly unknown[]
  now?: () => number
  wait?: (ms: number) => Promise<void>
}

export function createComputer({ reading, cores = cpus, now = Date.now, wait = (ms) => new Promise((done) => void setTimeout(done, ms)) }: ComputerDeps) {
  let machine: Machine = { at: 0, total: null, samples: [] }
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
    const [cpu, memory] = await Promise.all([readCpu().catch(() => null), reading().then(memoryOf, () => null)])
    const at = now()
    machine = {
      at,
      total: memory?.total ?? machine.total,
      samples: keepRecent([...machine.samples, { at, cpu, used: memory?.used ?? null }], at)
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
