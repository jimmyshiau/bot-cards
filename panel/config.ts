// The config view: two switches over the board, which stays as it is underneath.
import { DEFAULTS, SETTING_KEYS, followSettings, type Settings, type SettingsSource } from '../src/settings'

type Writable = SettingsSource & { set(key: string, value: boolean): Promise<void> }

const ROWS: Array<{ name: keyof Settings; title: string; says: string }> = [
  { name: 'background', title: 'Background monitoring', says: 'Records the charts while the panel is closed' },
  { name: 'statusBar', title: 'Status bar item', says: 'Shows CPU and RAM in the status bar' }
]
const BLOCKED = 'Needs background monitoring'

/** `under`: what the view covers. `changed` is told when it opens or closes. */
export function createConfig(root: HTMLElement, opener: HTMLElement, under: HTMLElement[], settings: Writable, changed: (open: boolean) => void) {
  root.innerHTML =
    `<div class="title-row"><button class="icon-button" type="button" data-back aria-label="Back to the bots" title="Back">` +
    `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3 5 8l5 5"/></svg></button><h1 class="title" id="config-title">Settings</h1></div>` +
    ROWS.map(
      ({ name, title }) =>
        `<button class="switch-row" type="button" role="switch" data-switch="${name}" aria-labelledby="config-${name}" aria-describedby="config-${name}-says">` +
        `<span class="switch-words"><span id="config-${name}">${title}</span><span class="switch-says" id="config-${name}-says"></span></span><span class="switch" aria-hidden="true"></span></button>`
    ).join('') +
    `<p class="config-error" role="status"></p>`
  const error = root.querySelector('.config-error')!
  let now = DEFAULTS

  function draw(): void {
    for (const { name, says } of ROWS) {
      const row = root.querySelector(`[data-switch="${name}"]`)!
      // Its own value stays visible while it has no effect. Not `disabled`: the reason must be reachable by keyboard.
      const blocked = name === 'statusBar' && !now.background
      row.setAttribute('aria-checked', String(now[name]))
      row.setAttribute('aria-disabled', String(blocked))
      row.querySelector('.switch-says')!.textContent = blocked ? BLOCKED : says
    }
  }
  const read = followSettings(settings, (next) => {
    now = next
    draw()
  })
  draw()

  function show(open: boolean): void {
    if (open !== root.hidden) return
    root.hidden = !open
    for (const el of under) el.inert = open
    error.textContent = ''
    changed(open)
    ;(open ? root.querySelector<HTMLElement>('[data-back]')! : opener).focus()
  }

  async function toggle(name: keyof Settings): Promise<void> {
    now = { ...now, [name]: !now[name] }
    draw()
    error.textContent = ''
    try {
      await settings.set(SETTING_KEYS[name], now[name])
    } catch {
      error.textContent = 'This could not be saved.'
    }
    // What Orca holds now, also after a failure.
    await read()
  }

  opener.addEventListener('click', () => show(true))
  root.addEventListener('click', (event) => {
    const el = (event.target as HTMLElement).closest<HTMLElement>('button')
    if (el?.hasAttribute('data-back')) show(false)
    else if (el?.getAttribute('aria-disabled') === 'false') void toggle(el.dataset.switch as keyof Settings)
  })
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !root.hidden) show(false)
  })
  return { isOpen: () => !root.hidden }
}
