import { execFile } from 'node:child_process'

type Options = { timeout: number; env?: Record<string, string> }

/** Runs a system program by its full path, without a shell, and gives what it printed; when it fails, the error has it as `stdout`. */
export const runProgram = (file: string, args: string[], { timeout, env }: Options): Promise<string> =>
  new Promise((resolve, reject) => {
    // The C locale, so numbers always have a point.
    execFile(file, args, { timeout, windowsHide: true, env: env ?? { LC_ALL: 'C' } }, (error, stdout) => (error ? reject(Object.assign(error, { stdout: String(stdout) })) : resolve(String(stdout))))
  })
