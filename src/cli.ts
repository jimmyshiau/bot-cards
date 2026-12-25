// Calls to the local `orca` CLI, for what the plugin host API does not offer (bots, their chats and
// items, chat ids of open panes, supervised workers). Arguments go as an array, never a shell line.
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { resourceDirs } from './resources'

const WINDOWS = process.platform === 'win32'

/** The CLI this Orca ships, else the one on PATH. */
function findCli(): string {
  for (const dir of resourceDirs()) {
    const path = join(dir, 'bin', WINDOWS ? 'orca.exe' : 'orca')
    if (existsSync(path)) return path
  }
  return 'orca'
}

/** Identity variables would make the CLI answer as some chat ("your own chats"); drop them. */
export function cliEnv(from: NodeJS.ProcessEnv, windows: boolean): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(from)) {
    if (/^ORCA_(AGENT|SESSION|STRUCTURED|TERMINAL|DISPATCH|TASK|WORKER|PANE|ORCHESTRATION)/.test(k)) continue
    env[k] = v
  }
  // Windows has its own separator and variable name (`Path`), and needs nothing added.
  if (!windows) env.PATH = [env.PATH, '/usr/bin', '/bin', '/opt/homebrew/bin', '/usr/local/bin'].filter(Boolean).join(':')
  return env
}

let setup: { cli: string; env: NodeJS.ProcessEnv } | null = null

/** Only these commands run. All read, except `bot chats open`, which shows a chat you clicked. */
export const COMMANDS = [
  ['bot', 'list'],
  ['bot', 'chats', '--bot'],
  ['bot', 'chats', 'open'],
  ['bot', 'item', 'list'],
  ['agent', 'list'],
  ['orchestration', 'worker-list'],
  ['orchestration', 'dispatch-show'],
  ['orchestration', 'task-list']
] as const

export function isAllowed(args: readonly string[]): boolean {
  return COMMANDS.some((command) => command.every((word, i) => args[i] === word))
}

let running = 0
const queue: Array<() => void> = []
const MAX_PARALLEL = 6

async function slot<T>(fn: () => Promise<T>): Promise<T> {
  // A finished call hands its place to the next one in the queue, so the limit always holds.
  if (running >= MAX_PARALLEL) await new Promise<void>((resolve) => queue.push(resolve))
  else running++
  try {
    return await fn()
  } finally {
    const next = queue.shift()
    if (next) next()
    else running--
  }
}

export type RunOrca = <T = any>(args: string[]) => Promise<T>

/** Runs `orca <args> --json` and resolves with its `result`. */
export const orcaJson: RunOrca = <T = any>(args: string[]): Promise<T> => {
  const name = args.slice(0, args[1] === 'item' ? 3 : 2).join(' ')
  if (!isAllowed(args)) return Promise.reject(new Error(`refused: orca ${name}`))
  setup ??= { cli: findCli(), env: cliEnv(process.env, WINDOWS) }
  const { cli, env } = setup
  return slot(
    () =>
      new Promise<T>((resolve, reject) => {
        execFile(
          cli,
          [...args, '--json'],
          { env, timeout: 15_000, maxBuffer: 32 * 1024 * 1024, cwd: homedir(), windowsHide: true },
          (error, stdout) => {
            let parsed: any
            try {
              parsed = JSON.parse(String(stdout))
            } catch {
              reject(new Error(`orca ${name}: ${error?.message?.split('\n')[0] ?? 'unreadable output'}`))
              return
            }
            if (parsed?.ok === false) {
              reject(new Error(`orca ${name}: ${parsed.error?.message ?? 'failed'}`))
              return
            }
            resolve((parsed?.result ?? parsed) as T)
          }
        )
      })
  )
}
