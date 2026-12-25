import { assert, test } from 'orca/testing'
import { createComputer } from './computer'
import { cpuFigure, cpuTimes, gpuFigures, levelOf, lineParts, machineCpu, memoryFigure, shortName, SPAN_MS, temperature } from './machine'
import type { Memory } from './memory'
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

const settled = () => new Promise((done) => setTimeout(done, 0))

/** A computer with two cores whose first is `load` busy, and a clock that moves only by waiting. */
function fake() {
  const f = {
    now: 1_000_000,
    load: 0.5,
    busy: 0,
    idle: 0,
    waits: [] as number[],
    memory: { used: 14.4 * GB, total: 24 * GB } as Memory | null,
    timers: 0,
    tick: () => {},
    pass(ms: number) {
      f.now += ms
      f.busy += ms * f.load
      f.idle += ms * (2 - f.load)
    }
  }
  const computer = createComputer({
    memory: async () => {
      if (!f.memory) throw new Error('down')
      return f.memory
    },
    cores: () => [core(f.busy, f.idle)],
    now: () => f.now,
    wait: async (ms) => {
      f.waits.push(ms)
      f.pass(ms)
    },
    every: (fn, ms) => {
      assert.equal(ms, 10_000)
      f.timers++
      f.tick = fn
      return () => {
        f.timers--
        f.tick = () => {}
      }
    }
  })
  /** The timer going off after `ms`, and its reading done. */
  const later = async (ms = 10_000) => {
    f.pass(ms)
    f.tick()
    await settled()
  }
  return { f, later, computer, read: computer.read }
}

test('the first number takes a second, later ones cover the time since the last', async () => {
  const { f, read } = fake()
  const first = await read()
  assert.deepEqual([f.waits, cpuFigure(first).text, memoryFigure(first).text], [[1000], '25%', '60%'])
  f.load = 1
  f.pass(15_000)
  assert.equal(cpuFigure(await read()).text, '50%')
  assert.equal(f.waits.length, 1)
  // A second open panel, or one between two readings, is no extra reading.
  f.pass(7_000)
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

test('it records with no panel, and the first open gets the history at once', async () => {
  const { f, later, computer, read } = fake()
  computer.start()
  await settled()
  for (let i = 0; i < 30; i++) await later()
  f.pass(4_000)
  const at = f.now
  const opened = await read()
  assert.deepEqual([opened.samples.length, opened.at, f.now], [31, at - 4_000, at])
  assert.equal(lineParts(opened, 'cpu', 100, 28).line.ok.split('M').length - 1, 1)
  assert.deepEqual([f.waits.length, f.timers], [1, 1])
})

test('switched off it stops, switched on it goes on with one timer', async () => {
  const { f, later, computer, read } = fake()
  computer.start()
  await settled()
  computer.stop()
  assert.equal(f.timers, 0)
  await later(60_000)
  computer.start()
  computer.start()
  assert.equal(f.timers, 1)
  const again = await read()
  assert.equal(again.samples.length, 2)
  assert.equal(lineParts(again, 'cpu', 100, 28).line.ok.split('M').length - 1, 2)
  // Off and on again within seconds: no extra reading.
  computer.stop()
  f.pass(3_000)
  computer.start()
  assert.equal((await read()).samples.length, 2)
})

test('without the recording, each ask of an open panel is a reading, shared, and nothing else reads', async () => {
  const { f, later, read } = fake()
  await later(60_000)
  await later(60_000)
  assert.deepEqual([f.timers, f.waits], [0, []])
  assert.equal((await read()).samples.length, 1)
  f.pass(1_000)
  assert.equal((await read()).samples.length, 1)
  f.pass(9_000)
  const second = await read()
  assert.deepEqual([second.samples.length, cpuFigure(second).text, f.waits.length, f.timers], [2, '25%', 1, 0])
})

test('sleep leaves a gap, and nothing is caught up', async () => {
  const { f, later, computer, read } = fake()
  computer.start()
  await settled()
  await later()
  f.load = 2
  f.pass(500_000)
  f.load = 0.2
  await later(0)
  const awake = await read()
  assert.deepEqual([awake.samples.length, cpuFigure(awake).text, f.waits.length], [3, '10%', 2])
  assert.equal(lineParts(awake, 'cpu', 100, 28).line.ok.split('M').length - 1, 2)
})

test('never two readings at once', async () => {
  let reads = 0
  let end = () => {}
  let tick = () => {}
  const slow = createComputer({
    memory: () => {
      reads++
      return new Promise((done) => (end = () => done(null)))
    },
    cores: () => [core(1, 1)],
    wait: async () => {},
    every: (fn) => {
      tick = fn
      return () => {}
    }
  })
  slow.start()
  tick()
  const opened = slow.read()
  tick()
  assert.equal(reads, 1)
  end()
  assert.equal((await opened).samples.length, 1)
  tick()
  assert.equal(reads, 2)
  end()
})

test('only the last 15 minutes are kept', async () => {
  const { f, later, computer, read } = fake()
  computer.start()
  await settled()
  for (let i = 0; i < 200; i++) await later()
  const { samples } = await read()
  assert.ok(samples.length >= 90 && samples.length <= 91, String(samples.length))
  assert.ok(f.now - samples[0].at <= SPAN_MS)
})

test('a failed memory read leaves a gap; the figure stands for 30 seconds, and CPU goes on', async () => {
  const { f, read } = fake()
  await read()
  f.memory = null
  f.pass(15_000)
  const failed = await read()
  assert.equal(failed.samples.at(-1)!.used, null)
  assert.deepEqual([memoryFigure(failed).text, cpuFigure(failed).text], ['60%', '25%'])
  f.pass(15_000)
  await read()
  f.pass(15_000)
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

test('GPU and temperature figures: only what is known, colored like the others', () => {
  const gpu = { index: 0, name: 'Apple M4 Pro', percent: 8, used: 0.7 * GB, total: null, temp: 45, shared: true }
  const now = (parts: object[], several = parts.length > 1) => ({ ...machine([{ at: 1, cpu: 1, used: 1 }]), graphics: { cpuTemp: null, gpus: parts.map((part) => ({ ...gpu, ...part })), several } })
  const [figure] = gpuFigures(now([{}]))
  assert.deepEqual([figure.label, figure.name, figure.text, figure.level, figure.size, figure.temp, figure.more.length], ['GPU', 'Apple M4 Pro', '8%', 'ok', '0.7 GB', 45, 1])
  const [own] = gpuFigures(now([{ percent: 97, used: 6.2 * GB, total: 23.99 * GB, shared: false }]))
  assert.deepEqual([own.text, own.level, own.size, own.more], ['97%', 'critical', '6.2 / 24 GB', []])
  const [hot] = gpuFigures(now([{ percent: null, used: null }]))
  assert.deepEqual([hot.text, hot.level, hot.size, hot.more], ['', null, '', []])
  const labels = (parts: object[], several?: boolean) => gpuFigures(now(parts, several)).map((f) => f.label)
  assert.deepEqual([labels([{}, { index: 1 }]), labels([{ index: 1 }], true), labels([{ index: 1 }])], [['GPU 1', 'GPU 2'], ['GPU 2'], ['GPU']])
  assert.deepEqual([gpuFigures(now([])), gpuFigures(null), gpuFigures(machine([{ at: 1, cpu: 1, used: 1 }]))], [[], [], []])
  assert.deepEqual([79, 80, 90, 100].map((c) => temperature(c)!.level), ['ok', 'busy', 'strained', 'critical'])
  assert.deepEqual([temperature(51), temperature(null), temperature(undefined)], [{ text: '51 °C', level: 'ok' }, null, null])
})

test('the card drops only the maker’s words from a name', () => {
  const names = { 'NVIDIA GeForce RTX 4090': 'RTX 4090', 'Apple M4 Pro': 'M4 Pro', 'Quadro RTX 8000': 'Quadro RTX 8000', 'NVIDIA RTX 6000 Ada Generation': 'RTX 6000 Ada Generation', 'AMD Radeon Pro 5500M': 'AMD Radeon Pro 5500M', NVIDIA: 'NVIDIA', Applesauce: 'Applesauce' }
  assert.deepEqual(Object.keys(names).map(shortName), Object.values(names))
  assert.equal(shortName(null), '')
})

test('each GPU has its own line, by index', () => {
  const m = machine([{ at: 0, cpu: 1, used: 1, gpus: [0, null, 100] }, { at: 10_000, cpu: 1, used: 1, gpus: [0, 50, 100] }, { at: 20_000, cpu: 1, used: 1 }])
  const line = (gpu: number) => Object.entries(lineParts(m, 'gpu', 100, 28, gpu).line).filter(([, d]) => d).map(([level, d]) => `${level} ${d.split('L').length}`)
  assert.deepEqual([line(0), line(1), line(2), line(3)], [['ok 2'], ['ok 2'], ['critical 2'], []])
  assert.equal(lineParts(m, 'gpu', 100, 28).line.ok, lineParts(m, 'gpu', 100, 28, 0).line.ok)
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
