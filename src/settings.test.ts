import { assert, test } from 'orca/testing'
import { followSettings, type Settings } from './settings'

const settled = () => new Promise((done) => setTimeout(done, 0))

test('defaults for what is missing or not a switch, changes heard, a failed read keeps the last values', async () => {
  let raw: Record<string, unknown> = { statusBarItem: 'yes' }
  let down = false
  let changed = () => {}
  const seen: Settings[] = []
  followSettings(
    {
      get: async () => {
        if (down) throw new Error('down')
        return raw
      },
      onDidChange: (listener) => (changed = listener)
    },
    (settings) => seen.push(settings)
  )
  const next = async () => {
    changed()
    await settled()
    return seen.at(-1)
  }
  await settled()
  assert.deepEqual(seen, [{ background: true, statusBar: false }])
  raw = { backgroundMonitoring: false, statusBarItem: true }
  assert.deepEqual(await next(), { background: false, statusBar: true })
  down = true
  assert.deepEqual(await next(), { background: false, statusBar: true })
})

test('the first read failing gives the defaults; an older answer never wins over a newer one', async () => {
  const seen: Settings[] = []
  followSettings({ get: () => Promise.reject(new Error('no')), onDidChange: () => { throw new Error('no') } }, (s) => seen.push(s))
  await settled()
  assert.deepEqual(seen, [{ background: true, statusBar: false }])
  const answers: Array<(raw: Record<string, unknown>) => void> = []
  let changed = () => {}
  const late: Settings[] = []
  followSettings({ get: () => new Promise((done) => answers.push(done)), onDidChange: (listener) => (changed = listener) }, (s) => late.push(s))
  changed()
  answers[1]({ backgroundMonitoring: false })
  await settled()
  answers[0]({ backgroundMonitoring: true })
  await settled()
  assert.deepEqual(late, [{ background: false, statusBar: false }])
})
