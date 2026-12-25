import { assert, test } from 'orca/testing'
import { isAllowed } from './cli'
import type { Machine, MachineSample } from './protocol'
import { openPanel, statusItem } from './status'

const GB = 1024 ** 3
const machine = (sample: Partial<MachineSample>): Machine => ({ at: 1, cores: 10, total: 24 * GB, samples: [{ at: 1, cpu: 19, used: 16.5 * GB, ...sample }] })

test('text, tone and tooltip', () => {
  assert.deepEqual(statusItem(machine({ pressure: 'normal', swap: 3.52 * GB })), {
    text: 'CPU 19% · RAM 69%',
    tone: 'neutral',
    tooltip: 'This computer\nCPU: 19%, OK, 10 cores\nMemory: 69%, OK, 16.5 / 24 GB\nSwap used: 3.5 GB\nMemory pressure: normal'
  })
  assert.equal(statusItem(machine({})).tooltip, 'This computer\nCPU: 19%, OK, 10 cores\nMemory: 69%, OK, 16.5 / 24 GB')
})

test('GPU and temperatures change nothing in the status bar', () => {
  const plain = machine({ pressure: 'normal', swap: 3.52 * GB })
  const hot = { ...machine({ pressure: 'normal', swap: 3.52 * GB, gpus: [99] }), graphics: { cpuTemp: 104, gpus: [{ index: 0, name: 'X', percent: 99, used: GB, total: GB, temp: 104, shared: false }], several: false } }
  assert.deepEqual(statusItem(hot), statusItem(plain))
})

test('the tone follows the worse of the two levels', () => {
  const tone = (cpu: number | null, percent: number | null, pressure?: 'normal' | 'warning' | 'critical') =>
    statusItem(machine({ cpu, used: percent === null ? null : (percent / 100) * 24 * GB, pressure })).tone
  assert.deepEqual([tone(69, 74), tone(70, 10), tone(10, 75), tone(85, 10), tone(10, 88)], ['neutral', 'warning', 'warning', 'warning', 'warning'])
  assert.deepEqual([tone(95, 10), tone(10, 95), tone(70, 95), tone(95, null), tone(null, 95)], ['danger', 'danger', 'danger', 'danger', 'danger'])
  assert.deepEqual([tone(10, 80, 'normal'), tone(10, 50, 'warning'), tone(10, 50, 'critical')], ['neutral', 'warning', 'danger'])
})

test('a dash for what was not read', () => {
  assert.deepEqual(statusItem(null), { text: 'CPU – · RAM –', tone: 'neutral', tooltip: 'This computer\nCPU: –\nMemory: –' })
  assert.equal(statusItem(machine({ cpu: null })).text, 'CPU – · RAM 69%')
  assert.equal(statusItem(machine({ used: null })).text, 'CPU 19% · RAM –')
})

test('the command opens this copy of Bot Cards, and no other plugin', async () => {
  const calls: string[][] = []
  const run = async (args: string[]) => void calls.push(args) as any
  await openPanel(run, 'file:///Users/me/prj/bot-cards/src/worker.ts')
  await openPanel(run, 'file:///Users/me/Library/Application%20Support/orca/plugins/jimmyshiau.bot-cards/01ab/src/worker.ts')
  await openPanel(run, 'file:///C:/Users/me/AppData/Roaming/orca/plugins/jimmyshiau.bot-cards/current/src/worker.ts')
  assert.deepEqual(calls.map((c) => c.join(' ')), ['local', 'jimmyshiau', 'jimmyshiau'].map((who) => `plugin open ${who}.bot-cards --panel bot-cards`))
  assert.ok(calls.every(isAllowed))
  const refused = ['plugin open other.bot-cards --panel bot-cards', 'plugin open local.bot-cards', 'plugin open local.bot-cards --panel x', 'plugin open local.bot-cards --editor a', 'plugin list']
  for (const line of refused) assert.equal(isAllowed(line.split(' ')), false, line)
})
