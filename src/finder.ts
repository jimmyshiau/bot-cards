// Finds Orca's command line tool. Asked again whenever it cannot be started, because an update replaces Orca's files
// while this worker runs, and because Orca can run the worker in a program of another folder.
import { readdirSync, statSync } from 'node:fs'
import { posix, win32 } from 'node:path'
import { isFull, resourceDirs, thisPlace, variable, type Place } from './resources'

/** The two looks at the disk, so tests can use made-up folders. */
export type Disk = {
  /** Null: no such file. */
  size: (path: string) => number | null
  names: (dir: string) => string[]
}

const realDisk: Disk = {
  size(path) {
    try {
      const file = statSync(path)
      return file.isFile() ? file.size : null
    } catch {
      return null
    }
  },
  names(dir) {
    try {
      return readdirSync(dir)
    } catch {
      return []
    }
  }
}

/** The folders on PATH that are full paths. A quoted one can have a `;` in its name. */
export function pathFolders(place: Place): string[] {
  const parts = variable(place, 'PATH').match(/(?:"[^"]*"|[^;"])+/g) ?? []
  return [...new Set(parts.map((part) => part.replace(/"/g, '').trim()).filter((dir) => isFull(dir, true)))]
}

/** Without the person's name, which Windows and macOS put into the path of nearly every folder. */
export function withoutName(text: string, place: Place): string {
  const local = place.windows ? variable(place, 'LOCALAPPDATA') : ''
  const plain = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  let out = local ? text.replace(new RegExp(plain(local), 'gi'), () => '%LOCALAPPDATA%') : text
  out = out.replace(/([\\/](?:Users|home)[\\/])[^\\/;\n]+/gi, '$1…')
  for (const key of ['USERPROFILE', 'HOME', 'USERNAME', 'USER', 'LOGNAME']) {
    const name = variable(place, key).split(/[\\/]/).filter(Boolean).pop()
    if (name) out = out.replace(new RegExp(`(?<=[\\\\/])${plain(name)}(?=[\\\\/,;\\s]|$)`, 'gi'), '…')
  }
  return out
}

export function createFinder(place: Place = thisPlace(), disk: Disk = realDisk) {
  const { windows } = place
  const { join } = windows ? win32 : posix

  const shipped = () => resourceDirs(place).map((dir) => join(dir, 'bin', windows ? 'orca.exe' : 'orca'))

  /** `Orca.exe` in Orca's own folder is the app, and starting it opens Orca. An update can take away the rest for a moment. */
  function isTool(dir: string): boolean {
    if (!disk.size(join(dir, 'orca.exe'))) return false
    const names = disk.names(dir)
    return names.includes('orca.exe') && !names.some((n) => /^(resources|icudtl\.dat|uninstall orca\.exe)$/i.test(n))
  }

  return {
    /** Null: nowhere. An empty file is one an update has not finished. */
    find(): string | null {
      const path = shipped().find((p) => disk.size(p))
      if (path) return path
      // The bare name is no use on Windows: it would also be looked for in the current folder.
      if (!windows) return 'orca'
      const dir = pathFolders(place).find(isTool)
      return dir ? join(dir, 'orca.exe') : null
    },
    /** For the log: where it looked. */
    report(): string {
      const state = (path: string) => {
        const size = disk.size(path)
        return `${path} (${size === null ? 'missing' : size ? 'there' : 'empty'})`
      }
      const rest = windows ? `, and orca.exe in ${pathFolders(place).length} folders on PATH` : ', and orca on PATH'
      return withoutName(`Looked for ${shipped().map(state).join(', ')}${rest}. This worker runs in ${place.execPath}`, place)
    }
  }
}
