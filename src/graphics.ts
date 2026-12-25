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
const NVIDIA_ARGS = ['--query-gpu=index,utilization.gpu,memory.used,memory.total,temperature.gpu,name', '--format=csv,noheader,nounits']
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

/** More than any one computer has; it bounds what is kept. */
const MAX_GPUS = 16
const NAME_LENGTH = 80

/** A driver's name for its GPU as one line of plain text; null for none, or for a word like `[N/A]`. */
function nameOf(raw: string | undefined): string | null {
  const text = [...(raw ?? '').replace(/[\p{C}\s]+/gu, ' ').trim()].slice(0, NAME_LENGTH).join('').trim()
  return !text || /^(\[.*\]|N\/A)$/i.test(text) ? null : text
}

/** Every GPU `ioreg` lists that has a figure, each with its own memory. Its index is its place in the whole list. */
export function parseIoreg(text: string): Gpu[] {
  const gpus: Gpu[] = []
  for (const [index, entry] of text.split(/^\+-o /m).slice(1, MAX_GPUS + 1).entries()) {
    const stats = /^\s*"PerformanceStatistics" = \{.*/m.exec(entry)?.[0] ?? ''
    const percent = Number(/"Device Utilization %"=(\d{1,3})\b/.exec(stats)?.[1] ?? NaN)
    const used = Number(/"In use system memory"=(\d{1,15})\b/.exec(stats)?.[1] ?? NaN)
    // Text, or on some Intel Macs the same text as data: <"…">.
    const name = nameOf(/^\s*"model" = <?"(.*)">?\s*$/m.exec(entry)?.[1])
    const gpu = { index, name, percent: percent <= 100 ? percent : null, used: used >= 0 ? used : null, total: null, temp: null, shared: true }
    if (gpu.percent !== null || gpu.used !== null) gpus.push(gpu)
  }
  return gpus
}

/** Every GPU of `nvidia-smi` that has a figure; a cell like `[N/A]` leaves only its own figure out. */
export function parseNvidia(text: string): Gpu[] {
  const gpus: Gpu[] = []
  for (const line of text.split('\n')) {
    // The name is last, so a comma in it moves nothing.
    const [index, percent, used, total, temp] = line.split(',', 5).map((cell) => (/^\d{1,7}$/.test(cell.trim()) ? Number(cell) : null))
    const name = line.split(',').slice(5)
    if (!name.length || index === null || index >= MAX_GPUS || gpus.some((gpu) => gpu.index === index)) continue
    const mib = (n: number | null) => (n === null ? null : n * 1024 ** 2)
    const gpu = {
      index,
      name: nameOf(name.join(',')),
      percent: percent !== null && percent <= 100 ? percent : null,
      used: mib(used),
      total: total ? mib(total) : null,
      temp: temp !== null && temp > 0 && temp <= TEMP_MAX_C ? temp : null,
      shared: false
    }
    if (gpu.percent !== null || gpu.used !== null || gpu.temp !== null) gpus.push(gpu)
  }
  return gpus.sort((a, b) => a.index - b.index)
}

/** A Windows variable in whatever case, when it is a plain folder on a lettered drive. */
export function folderOf(env: NodeJS.ProcessEnv, names: string[], fallback: string): string {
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

/** A reader of GPUs that holds each one by itself, so one that stops answering takes no other with it. */
function gpuReader(read: () => Promise<Gpu[]>, now: () => number) {
  const seen = new Map<number, { gpu: Gpu; at: number }>()
  const { refresh } = reader(async () => {
    const found = await read()
    for (const gpu of found) seen.set(gpu.index, { gpu, at: now() })
    return found.length ? found : null
  }, now)
  return {
    refresh,
    latest: (): Gpu[] => [...seen.values()].filter(({ at }) => now() - at <= HOLD_MS).map(({ gpu }) => gpu).sort((a, b) => a.index - b.index),
    several: () => seen.size > 1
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
    const gpu = gpuReader(async () => parseIoreg(await exec(IOREG, IOREG_ARGS, { timeout: 2_000 })), now)
    const temps = keys && reader(async () => parseMacTemps(await exec(OSASCRIPT, ['-l', 'JavaScript', '-e', MAC_TEMP_SCRIPT, JSON.stringify(smcKeyList(keys))], { timeout: 2_000 }), keys), now)
    return {
      refresh(): void {
        void gpu.refresh()
        void temps?.refresh()
      },
      latest(): Graphics {
        const temp = temps?.latest()
        const hot = temp?.gpu ?? null
        const several = gpu.several()
        let gpus = gpu.latest()
        // The sensors do not say which of several GPUs they belong to.
        if (hot !== null && !several) gpus = [{ ...(gpus[0] ?? { index: 0, name: null, percent: null, used: null, total: null, shared: true }), temp: hot }]
        return { cpuTemp: temp?.cpu ?? null, gpus, several }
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
    const nvidia = gpuReader(async () => {
      const smi = [`${system32}\\nvidia-smi.exe`, `${programs}\\NVIDIA Corporation\\NVSMI\\nvidia-smi.exe`].find(exists)
      if (!smi) return []
      // Asking would wake a laptop's sleeping GPU. Known once, it does not change while the worker runs.
      battery ??= (await exec(`${system32}\\WindowsPowerShell\\v1.0\\powershell.exe`, BATTERY_ARGS, { timeout: 15_000, env: own })).trim() !== NO_BATTERY
      if (battery) return []
      // With one GPU lost it can end with an error and still have printed the others.
      return parseNvidia(await exec(smi, NVIDIA_ARGS, { timeout: 5_000, env: own }).catch((error) => String(error?.stdout ?? '')))
    }, now)
    return { refresh: () => void nvidia.refresh(), latest: (): Graphics => ({ cpuTemp: null, gpus: nvidia.latest(), several: nvidia.several() }) }
  }
  return { refresh() {}, latest: (): Graphics => ({ cpuTemp: null, gpus: [], several: false }) }
}
