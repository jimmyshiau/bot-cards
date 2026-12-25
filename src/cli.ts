// Calls to the local `orca` CLI, for what the plugin host API does not offer (bots, their chats and
// items, chat ids of open panes, supervised workers). Arguments go as an array, never a shell line.
import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { createFinder } from './finder'

const WINDOWS = process.platform === 'win32'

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
    readonly requestId: string | null = null,
    /** Orca's command line tool cannot be started at the moment, so this is about every command, not about this one. */
    readonly lost = false
  ) {
    super(message)
  }
}

type ExecError = (Error & { code?: unknown; syscall?: unknown }) | null

/** Why a command never started; null when it may have. A failure to stop one has such a code too, so not every code says so. */
export function startFailure(error: ExecError): string | null {
  const code = String(error?.code)
  if (/^(ENOENT|EACCES|E2BIG|EMFILE|EAGAIN|EINVAL)$/.test(code)) return code
  return /^E[A-Z0-9]+$|^UNKNOWN$/.test(code) && /spawn/.test(String(error?.syscall)) ? code : null
}
/** Of those, the ones that say nothing about the program: too long a command, or a computer that is out of something. */
const NOT_THE_PROGRAM = /^(E2BIG|ENAMETOOLONG|EMFILE|ENFILE|EAGAIN|ENOMEM|EINVAL)$/

/** The `result` in what the CLI printed, or an OrcaError. */
export function readOutput(name: string, error: ExecError, stdout: string): any {
  let parsed: any
  try {
    parsed = JSON.parse(stdout)
  } catch {
    const code = startFailure(error)
    // Not the error's own message: it repeats the whole command line, answer included.
    throw new OrcaError(`orca ${name}: ${code ? `could not start (${code})` : 'no readable answer'}`, !!code)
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

type Exec = typeof execFile
/** After a start failure it is tried again after 1, 2, 4 and 8 seconds, then every 10. */
const FIRST_WAIT_MS = 1_000
const LONGEST_WAIT_MS = 10_000

export type CliSources = {
  exec: Exec
  finder: ReturnType<typeof createFinder>
  env: NodeJS.ProcessEnv
  now?: () => number
  log?: (line: string) => void
}

/** Gives the function that runs `orca <args> --json` and resolves with its `result`. */
export function createCli({ exec, finder, env, now = Date.now, log = (line) => console.error(line) }: CliSources): RunOrca {
  /** Only a program that has answered is kept. */
  let kept: string | null = null
  let outage: { tries: number; nextAt: number; message: string } | null = null

  const lostError = () => new OrcaError(outage!.message, true, null, true)

  /** `at`: when the attempt was made. Of several that fail together, the first one counts. */
  function lose(at: number, path: string | null, code: string): OrcaError {
    if (kept === path) kept = null
    if (!outage || at >= outage.nextAt) {
      const tries = (outage?.tries ?? 0) + 1
      const first = !outage
      const message = `Bot Cards cannot ${path && code !== 'ENOENT' ? 'start' : 'find'} Orca's command line tool. It keeps trying; if Orca was just updated, this can take a moment.`
      outage = { tries, nextAt: now() + Math.min(FIRST_WAIT_MS * 2 ** (tries - 1), LONGEST_WAIT_MS), message }
      if (first) log(`Orca's command line tool could not start (${code}). ${finder.report()}`)
    }
    return lostError()
  }

  return <T = any>(args: string[]): Promise<T> => {
    const name = args.slice(0, args[1] === 'item' ? 3 : 2).join(' ')
    if (!isAllowed(args)) return Promise.reject(new OrcaError(`refused: orca ${name}`, true))
    return slot(
      () =>
        new Promise<T>((resolve, reject) => {
          const at = now()
          if (outage && at < outage.nextAt) return reject(lostError())
          const cli = kept ?? finder.find()
          if (!cli) return reject(lose(at, null, 'ENOENT'))
          const done = (error: ExecError, stdout: unknown) => {
            const code = startFailure(error)
            if (code && !NOT_THE_PROGRAM.test(code)) return reject(lose(at, cli, code))
            const answer = () => {
              kept = cli
              outage = null
            }
            try {
              const result = readOutput(name, error, String(stdout))
              answer()
              resolve(result as T)
            } catch (e) {
              // Orca's own refusal is an answer too.
              if (/^\s*\{/.test(String(stdout))) answer()
              reject(e)
            }
          }
          try {
            exec(
              cli,
              [...args, '--json'],
              // A send waits until the chat has taken the message.
              { env, timeout: name === 'agent send' ? 75_000 : 15_000, maxBuffer: 32 * 1024 * 1024, cwd: homedir(), windowsHide: true },
              done
            )
          } catch (e) {
            // Some start failures are thrown instead of handed over, a half-written program on Windows for one.
            done(Object.assign(new Error('not started'), { code: startFailure(e as ExecError) ?? 'EINVAL', syscall: 'spawn' }), '')
          }
        })
    )
  }
}

export const orcaJson = createCli({ exec: execFile, finder: createFinder(), env: cliEnv(process.env, WINDOWS) })
