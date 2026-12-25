// The two switches. They live in Orca's settings for this plugin, so Orca's own Settings page shows the same values.
// Shared with the panel, no node.

export type Settings = {
  /** Record the computer's figures all the time; off, only while a panel shows them. */
  background: boolean
  /** Show CPU and RAM in the status bar. Has an effect only while recording in the background. */
  statusBar: boolean
}
export const DEFAULTS: Settings = { background: true, statusBar: false }
/** Their names in `contributes.settings`. */
export const SETTING_KEYS: Record<keyof Settings, string> = { background: 'backgroundMonitoring', statusBar: 'statusBarItem' }

export type SettingsSource = { get(): Promise<Record<string, unknown>>; onDidChange(listener: () => void): unknown }

const pick = (raw: Record<string, unknown>, name: keyof Settings) => {
  const value = raw?.[SETTING_KEYS[name]]
  return typeof value === 'boolean' ? value : DEFAULTS[name]
}

/**
 * Gives `use` the settings now and after every change, from wherever it came. When they cannot be read, the last
 * known ones stay, at first the defaults. Returns what reads them again.
 */
export function followSettings(source: SettingsSource, use: (settings: Settings) => void): () => Promise<void> {
  let known = DEFAULTS
  let latest = 0
  const read = async () => {
    const turn = ++latest
    try {
      const raw = await source.get()
      if (turn === latest) known = { background: pick(raw, 'background'), statusBar: pick(raw, 'statusBar') }
    } catch {
      // Not allowed, or Orca did not answer.
    }
    if (turn === latest) use(known)
  }
  try {
    source.onDidChange(() => void read())
  } catch {
    // An Orca that does not tell; the values are read once.
  }
  void read()
  return read
}
