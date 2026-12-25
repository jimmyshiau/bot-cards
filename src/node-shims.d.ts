// The few Node APIs the worker uses, so type-checking needs no @types/node install.
declare namespace NodeJS {
  type ProcessEnv = Record<string, string | undefined>
}
declare const process: {
  env: NodeJS.ProcessEnv
  platform: string
  execPath: string
  /** Set by Electron. */
  resourcesPath?: string
}
declare module 'node:fs' {
  export function existsSync(path: string): boolean
  export function statSync(path: string): { size: number; isFile(): boolean }
  export function readdirSync(path: string): string[]
  export function readFileSync(path: string, encoding: 'utf8'): string
  export function readFileSync(path: string): { toString(encoding: 'base64'): string }
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void
  export function writeFileSync(path: string, text: string): void
  export function mkdtempSync(prefix: string): string
  export function rmSync(path: string, options?: { recursive?: boolean; force?: boolean }): void
}
declare module 'node:path' {
  export function join(...parts: string[]): string
  export function dirname(path: string): string
  type Paths = { join(...parts: string[]): string; dirname(path: string): string }
  export const posix: Paths
  export const win32: Paths
}
declare module 'node:os' {
  export function tmpdir(): string
  export function homedir(): string
  export function cpus(): Array<{ model: string }>
  export function totalmem(): number
  export function freemem(): number
}
declare module 'node:child_process' {
  export function execFile(
    file: string,
    args: string[],
    options: { env?: NodeJS.ProcessEnv; timeout?: number; maxBuffer?: number; cwd?: string; windowsHide?: boolean },
    callback: (error: (Error & { code?: unknown }) | null, stdout: string, stderr: string) => void
  ): unknown
}
