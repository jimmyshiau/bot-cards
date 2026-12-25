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

const BOT = /^[^-\s\u0000-\u001f][^\u0000-\u001f]{0,127}$/
const ID = /^[0-9a-f][0-9a-f-]{7,63}$/i
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const CURSOR = /^[^-\s]\S{0,399}$/

/**
 * Only these commands run, word for word. All read, except the last four: `plugin open` shows this plugin's
 * own panel, `bot chats open` shows a chat you clicked, and `agent send` sends the answer you pressed or typed.
 */
const COMMANDS: ReadonlyArray<ReadonlyArray<string | RegExp>> = [
  ['bot', 'list'],
  ['bot', 'chats', '--bot', BOT, '--all'],
  ['bot', 'item', 'list', '--bot', BOT, '--limit', '100'],
  ['bot', 'item', 'list', '--bot', BOT, '--limit', '100', '--cursor', CURSOR],
  ['bot', 'item', 'show', UUID],
  ['bot', 'item', 'show', UUID, '--after', /^e\d{1,15}$/],
  ['agent', 'list'],
  ['diagnostics', 'memory'],
  ['agent', 'read', /^orca_session_id:[0-9a-f-]{36}$/, '--limit', '60'],
  ['orchestration', 'worker-list', '--limit', '100'],
  ['orchestration', 'worker-list', '--terminal-state', /^(active|retained|reclaimable)$/, '--limit', '100'],
  ['orchestration', 'dispatch-show', '--task', /^task_[\w-]{1,64}$/],
  ['orchestration', 'task-list', '--run', /^run_[\w-]{1,64}$/],
  ['plugin', 'open', /^(local|jimmyshiau)\.bot-cards$/, '--panel', 'bot-cards'],
  ['bot', 'chats', 'open', '--chat', ID, '--bot', BOT, '--focus'],
  // One argument, so the text can never become another option, and never a slash command.
  ['agent', 'send', '--id', /^orca_session_id:[0-9a-f-]{36}$/, /^--text=[^/\s]/],
  ['agent', 'send', '--id', /^orca_session_id:[0-9a-f-]{36}$/, /^--text=[^/\s]/, '--retry-request', UUID]
]

export function isAllowed(args: readonly string[]): boolean {
  return COMMANDS.some(
    (shape) =>
      shape.length === args.length && shape.every((part, i) => (typeof part === 'string' ? part === args[i] : part.test(args[i])))
  )
}

/** Why a command failed, and for a send whether it can have happened. */
export class OrcaError extends Error {
  constructor(
    message: string,
    /** Certain that nothing was sent. */
    readonly unsent: boolean,
    /** Replays this exact send without sending twice. */
    readonly requestId: string | null = null
  ) {
    super(message)
  }
}

type ExecError = (Error & { code?: unknown }) | null

/** The `result` in what the CLI printed, or an OrcaError. */
export function readOutput(name: string, error: ExecError, stdout: string): any {
  let parsed: any
  try {
    parsed = JSON.parse(stdout)
  } catch {
    const neverRan = /^(ENOENT|EACCES|E2BIG|EMFILE|EAGAIN|EINVAL)$/.test(String(error?.code))
    // Not the error's own message: it repeats the whole command line, answer included.
    throw new OrcaError(`orca ${name}: ${neverRan ? `could not start (${error!.code})` : 'no readable answer'}`, neverRan)
  }
  if (parsed?.ok !== false) return parsed?.result ?? parsed
  const { code, message, data } = parsed.error ?? {}
  const requestId = typeof data?.orchestrationRequestId === 'string' ? data.orchestrationRequestId : null
  const unsent = data?.requestSent === false || (!requestId && !/timeout|lost|disconnect/i.test(String(code)))
  throw new OrcaError(`orca ${name}: ${message ?? 'failed'}`, unsent, unsent ? null : requestId)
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
  if (!isAllowed(args)) return Promise.reject(new OrcaError(`refused: orca ${name}`, true))
  setup ??= { cli: findCli(), env: cliEnv(process.env, WINDOWS) }
  const { cli, env } = setup
  return slot(
    () =>
      new Promise<T>((resolve, reject) => {
        execFile(
          cli,
          [...args, '--json'],
          // A send waits until the chat has taken the message.
          { env, timeout: name === 'agent send' ? 75_000 : 15_000, maxBuffer: 32 * 1024 * 1024, cwd: homedir(), windowsHide: true },
          (error, stdout) => {
            try {
              resolve(readOutput(name, error, String(stdout)) as T)
            } catch (e) {
              reject(e)
            }
          }
        )
      })
  )
}
