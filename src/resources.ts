// Where the running Orca keeps its own files. Asked of the process first, so it works on Windows and
// for an Orca installed somewhere else; the usual Mac place is the fallback.
import { dirname, join } from 'node:path'

export function resourceDirs(): string[] {
  const dirs = [
    process.resourcesPath,
    // <Orca>\Orca.exe → <Orca>\resources; Orca.app/Contents/MacOS/Orca → Contents/Resources
    join(dirname(process.execPath), 'resources'),
    join(dirname(process.execPath), '..', 'Resources'),
    process.platform === 'darwin' ? '/Applications/Orca.app/Contents/Resources' : undefined
  ]
  return [...new Set(dirs.filter((d): d is string => !!d))]
}
