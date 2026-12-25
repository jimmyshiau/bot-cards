import { assert, test } from 'orca/testing'
import { createComputer } from './computer'
import { cpuFigure, cpuTimes, levelOf, lineParts, machineCpu, memoryFigure, SPAN_MS } from './machine'
import { orcaMemory } from './memory'
import type { Machine, MachineSample } from './protocol'

const GB = 1024 ** 3
const core = (busy: number, idle: number) => ({ times: { user: busy, nice: 0, sys: 0, irq: 0, idle } })
const machine = (samples: MachineSample[], at = samples.at(-1)!.at): Machine => ({ at, cores: 12, total: 24 * GB, samples })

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
    memory: async () => {
      if (!f.host) throw new Error('down')
      return orcaMemory({ host: f.host })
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
  assert.equal(lineParts(after, 'cpu', 100, 28).line.ok.split('M').length - 1, 2)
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
  assert.deepEqual(memoryFigure(old), { text: '–', level: null, size: '', more: [] })
  assert.equal(cpuFigure(old).text, '25%')
})

const at = (s: number, cpu: number | null): MachineSample => ({ at: SPAN_MS + s * 1000, cpu, used: null })
/** One second is a tenth of a unit wide, one percent a tenth high. */
const parts = (...samples: MachineSample[]) => lineParts(machine(samples, SPAN_MS + 900_000), 'cpu', 90, 14)

test('the line breaks where nothing was read, and a lone reading is a dot', () => {
  assert.equal(parts(at(0, 0), at(10, 50), at(20, 60)).line.ok, 'M0 12L1 7L2 6')
  assert.equal(parts(at(0, 0), at(10, null), at(20, 0)).line.ok, 'M0 12L0 12M2 12L2 12')
  assert.equal(parts(at(0, 0), at(100, 0), at(110, 0)).line.ok, 'M0 12L0 12M10 12L11 12')
  const lone = parts(at(0, 10), at(10, null))
  assert.deepEqual([lone.line.ok, lone.area.ok, lone.dot], ['M0 11L0 11', '', 'M0 11L0 11'])
  assert.deepEqual([parts(at(0, null)).line.ok, parts(at(0, null)).dot], ['', ''])
})

test('each part of the line has the level it was at, cut where it crosses a limit', () => {
  const up = parts(at(0, 59.5), at(20, 79.5))
  assert.equal(up.line.ok, 'M0 6.1L1 5.1')
  assert.equal(up.line.busy, 'M1 5.1L2 4.1')
  assert.equal(up.area.busy, 'M1 5.1L2 4.1L2 14L1 14Z')
  assert.equal(up.dot, 'M2 4.1L2 4.1')
  const jump = parts(at(0, 10), at(20, 100), at(40, 10)).line
  assert.deepEqual(Object.values(jump).map((d) => d.split('M').length - 1), [2, 2, 2, 1])
  // Every part begins where the one before it ends.
  const ends = (d: string) => d.slice(1).split('M').map((p) => p.split('L'))
  assert.equal(ends(jump.ok)[0].at(-1), ends(jump.busy)[0][0])
  assert.equal(ends(jump.critical)[0].at(-1), ends(jump.strained)[1][0])
  assert.equal(ends(jump.busy)[1].at(-1), ends(jump.ok)[1][0])
  const flat = parts(at(0, 70), at(10, 70), at(20, 69)).line
  assert.deepEqual([flat.busy.startsWith('M0 5L1 5L'), flat.ok.endsWith('L2 5.1')], [true, true])
})

test('levels, from the limits as shown', () => {
  const cpu = (n: number) => levelOf(n, 'cpu')
  assert.deepEqual([0, 69.4, 69.5, 84.4, 85, 94, 95, 100].map(cpu), ['ok', 'ok', 'busy', 'busy', 'strained', 'strained', 'critical', 'critical'])
  assert.deepEqual([74, 75, 87, 88, 94, 95].map((n) => levelOf(n, 'used')), ['ok', 'busy', 'busy', 'strained', 'strained', 'critical'])
})

test('cores, and memory in GB', () => {
  const now = (cpu: number, used = 1) => machine([{ at: 1, cpu, used: used * GB }])
  assert.deepEqual(cpuFigure(now(12)), { text: '12%', level: 'ok', size: '12 cores', more: [] })
  assert.equal(cpuFigure({ ...now(12), cores: 1 }).size, '1 core')
  assert.equal(cpuFigure({ ...now(12), cores: 0 }).size, '')
  assert.deepEqual(memoryFigure(now(0, 14.4)), { text: '60%', level: 'ok', size: '14.4 / 24 GB', more: [] })
  assert.deepEqual(memoryFigure(now(0, 21.2)), { text: '88%', level: 'strained', size: '21.2 / 24 GB', more: [] })
  assert.equal(memoryFigure({ ...now(0, 8), total: 31.7 * GB }).size, '8.0 / 31.7 GB')
  assert.deepEqual([cpuFigure(null).text, memoryFigure(null).size], ['–', ''])
})

test('on a Mac the level follows the kernel, and a full memory alone is only Busy', () => {
  const mac = (n: number, pressure: 'normal' | 'warning' | 'critical') => levelOf(n, 'used', pressure)
  assert.deepEqual([68, 89, 90, 99].map((n) => mac(n, 'normal')), ['ok', 'ok', 'busy', 'busy'])
  assert.deepEqual([mac(30, 'warning'), mac(95, 'warning'), mac(30, 'critical')], ['strained', 'strained', 'critical'])
  const now = machine([{ at: 1, cpu: 0, used: 16.4 * GB, pressure: 'normal', swap: 3.52 * GB }])
  assert.deepEqual(memoryFigure(now), { text: '68%', level: 'ok', size: '16.4 / 24 GB', more: ['Swap used: 3.5 GB', 'Memory pressure: normal'] })
  const s = (n: number, pressure: 'normal' | 'warning'): MachineSample => ({ at: SPAN_MS + n * 1000, cpu: null, used: 12 * GB, pressure })
  const { line } = lineParts(machine([s(0, 'normal'), s(10, 'normal'), s(20, 'warning'), s(30, 'normal')], SPAN_MS + 900_000), 'used', 90, 14)
  assert.deepEqual([line.ok, line.strained], ['M0 7L1 7M2 7L3 7', 'M1 7L2 7'])
})
