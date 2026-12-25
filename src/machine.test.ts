import { assert, test } from 'orca/testing'
import { createComputer } from './computer'
import { cpuFigure, cpuTimes, linePath, machineCpu, memoryFigure, memoryOf, SPAN_MS } from './machine'
import type { Machine, MachineSample } from './protocol'

const GB = 1024 ** 3
const core = (busy: number, idle: number) => ({ times: { user: busy, nice: 0, sys: 0, irq: 0, idle } })
const machine = (samples: MachineSample[], at = samples.at(-1)!.at): Machine => ({ at, total: 24 * GB, samples })

test('CPU is the busy share of all cores between two readings', () => {
  const before = cpuTimes([{ times: { user: 60, nice: 10, sys: 20, irq: 10, idle: 900 } }, core(0, 1000)])
  assert.deepEqual(before, { busy: 100, total: 2000 })
  assert.equal(machineCpu(before, cpuTimes([core(200, 1000), core(0, 1200)])), 25)
  assert.equal(machineCpu(before, before), null)
  // A computer that restarted its counters, or reports nothing.
  assert.equal(machineCpu(before, cpuTimes([])), null)
})

/** A computer with two cores whose first is `load` busy, and a clock that moves only by waiting. */
function fake() {
  const f = {
    now: 1_000_000,
    load: 0.5,
    busy: 0,
    idle: 0,
    waits: [] as number[],
    host: { usedMemory: 14.4 * GB, totalMemory: 24 * GB } as any,
    pass(ms: number) {
      f.now += ms
      f.busy += ms * f.load
      f.idle += ms * (2 - f.load)
    }
  }
  const computer = createComputer({
    reading: async () => {
      if (!f.host) throw new Error('down')
      return { host: f.host }
    },
    cores: () => [core(f.busy, f.idle)],
    now: () => f.now,
    wait: async (ms) => {
      f.waits.push(ms)
      f.pass(ms)
    }
  })
  return { f, read: computer.read }
}

test('the first number takes a second, later ones cover the time since the last', async () => {
  const { f, read } = fake()
  const first = await read()
  assert.deepEqual([f.waits, cpuFigure(first).text, memoryFigure(first).text], [[1000], '25%', '60%'])
  f.load = 1
  f.pass(10_000)
  assert.equal(cpuFigure(await read()).text, '50%')
  assert.equal(f.waits.length, 1)
  // A second open panel, a moment later, is no extra reading.
  f.pass(500)
  assert.equal((await read()).samples.length, 2)
})

test('after a pause the number is about now, not about the pause, and the chart has a gap', async () => {
  const { f, read } = fake()
  await read()
  f.load = 2
  f.pass(300_000)
  f.load = 0.2
  const after = await read()
  assert.equal(cpuFigure(after).text, '10%')
  assert.equal(f.waits.length, 2)
  assert.equal(linePath(after, 'cpu', 100, 24).split('M').length - 1, 2)
  f.pass(SPAN_MS)
  assert.equal((await read()).samples.length, 1)
})

test('a failed memory read leaves a gap; the figure stands for 30 seconds, and CPU goes on', async () => {
  const { f, read } = fake()
  await read()
  f.host = null
  f.pass(10_000)
  const failed = await read()
  assert.equal(failed.samples.at(-1)!.used, null)
  assert.deepEqual([memoryFigure(failed).text, cpuFigure(failed).text], ['60%', '25%'])
  f.pass(10_000)
  await read()
  f.pass(10_000)
  const old = await read()
  assert.deepEqual(memoryFigure(old), { text: '–', high: false, size: '' })
  assert.equal(cpuFigure(old).text, '25%')
})

test('the line breaks where nothing was read, and a lone reading is a dot', () => {
  const at = (s: number, cpu: number | null): MachineSample => ({ at: SPAN_MS + s * 1000, cpu, used: null })
  const path = (...samples: MachineSample[]) => linePath(machine(samples, SPAN_MS + 900_000), 'cpu', 90, 22)
  assert.equal(path(at(0, 0), at(10, 50), at(20, 100)), 'M0 21L0 21L1 11L2 1')
  assert.equal(path(at(0, 0), at(10, null), at(20, 0)), 'M0 21L0 21M2 21L2 21')
  assert.equal(path(at(0, 0), at(100, 0), at(110, 0)), 'M0 21L0 21M10 21L10 21L11 21')
  assert.equal(path(at(0, null)), '')
})

test('amber from 85% as shown, and memory in GB', () => {
  const now = (cpu: number, used = 1) => machine([{ at: 1, cpu, used: used * GB }])
  assert.deepEqual([84.4, 84.5, 85, 100].map((n) => cpuFigure(now(n)).high), [false, true, true, true])
  assert.deepEqual(memoryFigure(now(0, 14.4)), { text: '60%', high: false, size: '14.4 / 24 GB' })
  assert.deepEqual(memoryFigure(now(0, 21)), { text: '88%', high: true, size: '21.0 / 24 GB' })
  assert.equal(memoryFigure({ ...now(0, 8), total: 31.7 * GB }).size, '8.0 / 31.7 GB')
  assert.deepEqual([cpuFigure(null).text, memoryFigure(null).size], ['–', ''])
  assert.equal(memoryOf({ host: { totalMemory: 5 } }), null)
  assert.equal(memoryOf(null), null)
})
