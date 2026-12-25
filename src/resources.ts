// Where the running Orca keeps its own files. Orca says so itself; the folders around the program this worker runs in
// are next, and the usual places last.
import { posix, win32 } from 'node:path'
import { folderOf } from './graphics'

/** What the search needs to know of the computer. Paths are read by the rules of `windows`, whatever runs the tests. */
export type Place = {
  windows: boolean
  mac: boolean
  /** The program this worker runs in: Orca itself, or a runtime of its own that Orca ships or downloads. */
  execPath: string
  resourcesPath?: string
  env: NodeJS.ProcessEnv
}

export const thisPlace = (): Place => ({
  windows: process.platform === 'win32',
  mac: process.platform === 'darwin',
  execPath: process.execPath,
  resourcesPath: process.resourcesPath,
  env: process.env
})

/** A variable by its name; Windows does not mind upper and lower case. */
export function variable({ env, windows }: Place, name: string): string {
  const key = windows ? Object.keys(env).find((k) => k.toUpperCase() === name) : name
  return (key && env[key]) || ''
}

/** A full path with a drive on Windows: not `\folder`, `C:folder` or a network share, which can hang. */
export const isFull = (path: string, windows: boolean): boolean => windows ? /^[A-Za-z]:[\\/]/.test(path) : path.startsWith('/')

/** From the folder of the worker's program: `runtime`, `resources` and Orca's own folder. */
const LEVELS_UP = 3

export function resourceDirs(place: Place = thisPlace()): string[] {
  const { windows, mac, execPath, resourcesPath, env } = place
  const { dirname, join } = windows ? win32 : posix
  const own = dirname(execPath)
  // <Orca>\resources\runtime\bun-aot\orca-runtime.exe → <Orca>\resources. Never up to a drive itself, where anyone may
  // put a folder.
  const around: string[] = []
  for (let dir = own; around.length <= LEVELS_UP && dirname(dir) !== dir; dir = dirname(dir)) around.push(dir)
  const local = windows ? variable(place, 'LOCALAPPDATA') : ''
  const told = variable(place, 'ORCA_APP_RESOURCES_PATH')
  const dirs = [
    // Since Orca 1.4.322 workers run in a program of their own, which can be in another folder than Orca.
    isFull(told, windows) || (windows && told.startsWith('\\\\')) ? told : undefined,
    // Set by Electron, for a worker that runs in Orca itself.
    resourcesPath,
    // <Orca>\Orca.exe → <Orca>\resources; Orca.app/Contents/MacOS/Orca → Contents/Resources
    join(own, 'resources'),
    windows ? undefined : join(own, '..', 'Resources'),
    ...around,
    mac ? '/Applications/Orca.app/Contents/Resources' : undefined,
    // Where Orca is installed by default, for one person or for all; a runtime it downloaded is somewhere else.
    isFull(local, true) ? join(local, 'Programs', 'orca', 'resources') : undefined,
    windows ? join(folderOf(env, ['ProgramW6432', 'ProgramFiles'], 'C:\\Program Files'), 'orca', 'resources') : undefined
  ]
  return [...new Set(dirs.filter((d): d is string => !!d))]
}
