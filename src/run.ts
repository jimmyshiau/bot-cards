import { execFile } from 'node:child_process'

type Options = { timeout: number; env?: Record<string, string> }

/** Runs a system program by its full path, without a shell, and gives what it printed. */
export const runProgram = (file: string, args: string[], { timeout, env }: Options): Promise<string> =>
  new Promise((resolve, reject) => {
    // The C locale, so numbers always have a point.
    execFile(file, args, { timeout, windowsHide: true, env: env ?? { LC_ALL: 'C' } }, (error, stdout) => (error ? reject(error) : resolve(String(stdout))))
  })
