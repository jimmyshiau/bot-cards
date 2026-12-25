// A bot's picture, from the files Orca keeps on this machine. Read-only, except that shrinking an
// uploaded picture on a Mac writes a copy in the system temp folder and removes it.
import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { resourceDirs, type Place } from './resources'
import type { BotAvatar } from './protocol'

const SIPS = '/usr/bin/sips'
/** A worker's answer to the panel holds 1 MiB at most. */
const MAX_BASE64 = 900_000

const cache = new Map<string, { key: string; value: BotAvatar }>()

type BotFile = { name?: string; avatar?: string | null; avatarColor?: string | null; avatarRevision?: number | null }

function botFolder(name: string): { dir: string; file: BotFile } | null {
  const root = join(homedir(), '.orca', 'bots')
  let entries: string[] = []
  try {
    entries = readdirSync(root)
  } catch {
    return null
  }
  for (const entry of entries) {
    const dir = join(root, entry)
    try {
      const file = JSON.parse(readFileSync(join(dir, 'bot.json'), 'utf8')) as BotFile
      if (file.name === name) return { dir, file }
    } catch {
      // not a bot folder
    }
  }
  return null
}

/** `M1-Rn-rG_Np.webp`: the mascot's transparent render, as Orca's mobile app draws it on the bot's color. */
export function mascotFileFor(id: string, files: readonly string[]): string | null {
  if (!/^[A-Z]\d$/.test(id)) return null
  return files.find((f) => f.startsWith(`${id}-`) && f.endsWith('.webp') && !/^..-(rim|cut)-/.test(f)) ?? null
}

let assets: { dir: string; files: string[] } | null = null

export function mascotAssets(place?: Place): { dir: string; files: string[] } | null {
  if (assets && !place) return assets
  for (const root of resourceDirs(place)) {
    const dir = join(root, 'app.asar.unpacked', 'out', 'renderer', 'assets')
    if (!existsSync(dir)) continue
    const found = { dir, files: readdirSync(dir) }
    if (!place) assets = found
    return found
  }
  return null
}

/** A small copy where macOS `sips` can make one; elsewhere the picture as it is. */
function shrinkPng(path: string): Promise<string> {
  const whole = () => readFileSync(path).toString('base64')
  if (!existsSync(SIPS)) return Promise.resolve(whole())
  const dir = mkdtempSync(join(tmpdir(), 'bot-cards-'))
  const out = join(dir, 'a.png')
  return new Promise<string>((resolve, reject) => {
    execFile(SIPS, ['-Z', '96', path, '--out', out], { timeout: 5000 }, (error) => {
      try {
        resolve(error ? whole() : readFileSync(out).toString('base64'))
      } catch (e) {
        reject(e)
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })
  })
}

export async function botAvatar(name: string): Promise<BotAvatar> {
  const bot = botFolder(name)
  if (!bot) return { src: null, color: null }
  const { dir, file } = bot
  const avatar = String(file.avatar ?? '')
  const key = `${avatar}:${file.avatarRevision ?? ''}:${file.avatarColor ?? ''}`
  const cached = cache.get(name)
  if (cached && cached.key === key) return cached.value
  let value: BotAvatar = { src: null, color: file.avatarColor ?? null }
  try {
    if (avatar.startsWith('upload:')) {
      const data = await shrinkPng(join(dir, 'avatar.png'))
      if (data.length <= MAX_BASE64) value = { src: `data:image/png;base64,${data}`, color: null }
    } else if (avatar.startsWith('mascot:')) {
      const found = mascotAssets()
      const webp = found && mascotFileFor(avatar.slice('mascot:'.length), found.files)
      if (found && webp) value.src = `data:image/webp;base64,${readFileSync(join(found.dir, webp)).toString('base64')}`
    }
  } catch {
    // no picture; the panel draws the initials
  }
  cache.set(name, { key, value })
  return value
}
