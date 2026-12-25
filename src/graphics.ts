// The GPU's use, memory and temperature, and a Mac's CPU temperature, about every 30 seconds. Nothing waits for a
// read: the 10-second recording takes what is known. The commands and their rules are from Fleet Monitor by mswdev
// (MIT). Linux gives none of these here.
import { existsSync } from 'node:fs'
import { cpus } from 'node:os'
import { MAC_TEMP_SCRIPT, TEMP_MAX_C, parseMacTemps, smcKeyList, smcKeysFor } from './mac-temperature'
import type { Gpu, Graphics } from './protocol'
import { runProgram } from './run'

const IOREG = '/usr/sbin/ioreg'
const IOREG_ARGS = ['-r', '-d', '1', '-w', '0', '-c', 'IOAccelerator']
const OSASCRIPT = '/usr/bin/osascript'
const NVIDIA_ARGS = ['--query-gpu=utilization.gpu,memory.used,memory.total,temperature.gpu', '--format=csv,noheader,nounits']
/** Prints Windows' battery status: 128 is "no battery". */
const BATTERY_ARGS = [
  '-NoLogo', '-NoProfile', '-NonInteractive', '-InputFormat', 'None', '-Command',
  'Add-Type -AssemblyName System.Windows.Forms; [int][System.Windows.Forms.SystemInformation]::PowerStatus.BatteryChargeStatus'
]
const NO_BATTERY = '128'

/** Asked on the 10-second beat, so a little under 30 seconds makes it every third time. */
const EVERY_MS = 28_000
/** Outlives one failed read. */
const HOLD_MS = 70_000
const TRIES = 3
const RETRY_MS = 10 * 60_000

const busiest = (gpus: Gpu[]): Gpu | null => gpus.reduce<Gpu | null>((best, gpu) => (best && (best.percent ?? -1) >= (gpu.percent ?? -1) ? best : gpu), null)

/** The busiest GPU `ioreg` lists, with its own memory; null when none says anything. */
export function parseIoreg(text: string): Gpu | null {
  const gpus: Gpu[] = []
  for (const line of text.split('\n')) {
    if (!/^\s*"PerformanceStatistics" = \{/.test(line)) continue
    const percent = Number(/"Device Utilization %"=(\d{1,3})\b/.exec(line)?.[1] ?? NaN)
    const used = Number(/"In use system memory"=(\d{1,15})\b/.exec(line)?.[1] ?? NaN)
    const gpu = { percent: percent <= 100 ? percent : null, used: used >= 0 ? used : null, total: null, temp: null, shared: true }
    if (gpu.percent !== null || gpu.used !== null) gpus.push(gpu)
  }
  return busiest(gpus)
}

/** The busiest GPU of `nvidia-smi`, all figures from that one; a cell like `[N/A]` leaves only its own figure out. */
export function parseNvidia(text: string): Gpu | null {
  const gpus: Gpu[] = []
  for (const line of text.split('\n')) {
    const cells = line.split(',').map((cell) => (/^\d{1,7}$/.test(cell.trim()) ? Number(cell) : null))
    if (cells.length !== 4) continue
    const [percent, used, total, temp] = cells
    const mib = (n: number | null) => (n === null ? null : n * 1024 ** 2)
    const gpu = {
      percent: percent !== null && percent <= 100 ? percent : null,
      used: mib(used),
      total: total ? mib(total) : null,
      temp: temp !== null && temp > 0 && temp <= TEMP_MAX_C ? temp : null,
      shared: false
    }
    if (gpu.percent !== null || gpu.used !== null || gpu.temp !== null) gpus.push(gpu)
  }
  return busiest(gpus)
}

/** A Windows variable in whatever case, when it is a plain folder on a lettered drive. */
function folderOf(env: NodeJS.ProcessEnv, names: string[], fallback: string): string {
  for (const name of names) {
    const value = Object.entries(env).find(([key]) => key.toUpperCase() === name.toUpperCase())?.[1]
    if (value && /^[A-Za-z]:\\[^/:*?"<>|\u0000-\u001f]*$/.test(value)) return value
  }
  return fallback
}

/** One reader: at most one read at a time, and after three failures in a row only every 10 minutes. */
function reader<T>(read: () => Promise<T | null>, now: () => number) {
  let triedAt = -Infinity
  let running = false
  let failures = 0
  let held: { value: T; at: number } | null = null
  return {
    async refresh(): Promise<void> {
      const at = now()
      if (running || (at >= triedAt && at - triedAt < (failures < TRIES ? EVERY_MS : RETRY_MS))) return
      running = true
      triedAt = at
      const value = await read().catch(() => null)
      running = false
      failures = value === null ? failures + 1 : 0
      if (value !== null) held = { value, at: now() }
    },
    latest: (): T | null => (held && now() - held.at <= HOLD_MS ? held.value : null)
  }
}

export type GraphicsDeps = {
  platform?: string
  /** The CPU's name, which says which sensors a Mac has. */
  model?: string
  env?: NodeJS.ProcessEnv
  exists?: (path: string) => boolean
  exec?: typeof runProgram
  now?: () => number
}

export function createGraphics({ platform = process.platform, model = cpus()[0]?.model, env = process.env, exists = existsSync, exec = runProgram, now = Date.now }: GraphicsDeps = {}) {
  if (platform === 'darwin') {
    const keys = smcKeysFor(model)
    const gpu = reader(async () => parseIoreg(await exec(IOREG, IOREG_ARGS, { timeout: 2_000 })), now)
    const temps = keys && reader(async () => parseMacTemps(await exec(OSASCRIPT, ['-l', 'JavaScript', '-e', MAC_TEMP_SCRIPT, JSON.stringify(smcKeyList(keys))], { timeout: 2_000 }), keys), now)
    return {
      refresh(): void {
        void gpu.refresh()
        void temps?.refresh()
      },
      latest(): Graphics {
        const temp = temps?.latest()
        const known = gpu.latest() ?? { percent: null, used: null, total: null, temp: null, shared: true }
        const hot = temp?.gpu ?? null
        return { cpuTemp: temp?.cpu ?? null, gpu: known.percent === null && known.used === null && hot === null ? null : { ...known, temp: hot } }
      }
    }
  }
  if (platform === 'win32') {
    const system32 = `${folderOf(env, ['SystemRoot', 'windir'], 'C:\\Windows')}\\System32`
    const programs = folderOf(env, ['ProgramW6432', 'ProgramFiles'], 'C:\\Program Files')
    // Without ProgramFiles, which Orca does not pass on, nvidia-smi cannot start its driver library.
    const own: Record<string, string> = { ProgramFiles: programs }
    for (const [key, value] of Object.entries(env)) if (value !== undefined && key.toUpperCase() !== 'PROGRAMFILES') own[key] = value
    let battery: boolean | null = null
    const nvidia = reader(async () => {
      const smi = [`${system32}\\nvidia-smi.exe`, `${programs}\\NVIDIA Corporation\\NVSMI\\nvidia-smi.exe`].find(exists)
      if (!smi) return null
      // Asking would wake a laptop's sleeping GPU. Known once, it does not change while the worker runs.
      battery ??= (await exec(`${system32}\\WindowsPowerShell\\v1.0\\powershell.exe`, BATTERY_ARGS, { timeout: 15_000, env: own })).trim() !== NO_BATTERY
      return battery ? null : parseNvidia(await exec(smi, NVIDIA_ARGS, { timeout: 5_000, env: own }))
    }, now)
    return { refresh: () => void nvidia.refresh(), latest: (): Graphics => ({ cpuTemp: null, gpu: nvidia.latest() }) }
  }
  return { refresh() {}, latest: (): Graphics => ({ cpuTemp: null, gpu: null }) }
}
