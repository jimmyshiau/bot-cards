import { assert, test } from 'orca/testing'
import { createComputer } from './computer'
import { createGraphics, parseIoreg, parseNvidia } from './graphics'
import { MAC_TEMP_SCRIPT, parseMacTemps, smcKeyList, smcKeysFor } from './mac-temperature'

const MB = 1024 ** 2
/** One made-up accelerator, as `ioreg` prints it. */
const accelerator = (stats: string) => `+-o AGXAccelerator  <class AGXAccelerator>\n    {\n      "model" = "Apple M4 Pro"\n      "PerformanceStatistics" = {${stats}}\n    }\n`
const settled = () => new Promise((done) => setTimeout(done, 0))

test('a Mac GPU: use and memory, each left out when missing, the busiest of several', () => {
  const one = accelerator('"In use system memory (driver)"=0,"Alloc system memory"=99,"Device Utilization %"=8,"In use system memory"=734003200')
  assert.deepEqual(parseIoreg(one), { percent: 8, used: 700 * MB, total: null, temp: null, shared: true })
  assert.deepEqual(parseIoreg(one + accelerator('"Device Utilization %"=60,"In use system memory"=5')), { percent: 60, used: 5, total: null, temp: null, shared: true })
  assert.equal(parseIoreg(accelerator('"Device Utilization %"=8'))!.used, null)
  assert.equal(parseIoreg(accelerator('"In use system memory"=5'))!.percent, null)
  assert.equal(parseIoreg(accelerator('"Device Utilization %"=400')), null)
  assert.deepEqual([parseIoreg(accelerator('')), parseIoreg('')], [null, null])
})

test('NVIDIA: all figures from the busiest GPU, and a cell it does not support left out', () => {
  assert.deepEqual(parseNvidia('8, 6349, 24564, 45\r\n'), { percent: 8, used: 6349 * MB, total: 24564 * MB, temp: 45, shared: false })
  assert.deepEqual(parseNvidia('8, 100, 200, 90\n71, 300, 400, 60\n[N/A], 500, 600, 99\n'), { percent: 71, used: 300 * MB, total: 400 * MB, temp: 60, shared: false })
  assert.deepEqual(parseNvidia('[N/A], 500, [N/A], [Not Supported]'), { percent: null, used: 500 * MB, total: null, temp: null, shared: false })
  assert.equal(parseNvidia('5, 1, 2, 0')!.temp, null)
  for (const text of ['', '[N/A], [N/A], 24564, [N/A]', 'NVIDIA-SMI has failed because it could not communicate', '1, 2, 3']) assert.equal(parseNvidia(text), null, text)
})

test('Mac temperatures: the hottest real one, sleeping cores dropped, spares only when needed', () => {
  const keys = { cpu: ['Aa01', 'Aa02', 'Aa03'], cpuSpare: ['As01'], gpu: ['Ag01', 'Ag02'] }
  const temps = (answer: object) => parseMacTemps(JSON.stringify(answer), keys)
  assert.deepEqual(temps({ Aa01: 0, Aa02: 50.6, Aa03: 48, As01: 70, Ag01: 3, Ag02: 45 }), { cpu: 51, gpu: 45 })
  assert.deepEqual(temps({ Aa01: 2, Aa02: 3, As01: 36, Ag01: 0.4 }), { cpu: 36, gpu: null })
  assert.deepEqual([temps({ Aa01: 1, Ag01: 2 }), temps({ Aa01: 300 }), temps({ Aa01: '50' }), temps({}), parseMacTemps('null', keys)], [null, null, null, null, null])
})

test('the sensors belong to the chip; one that is not listed has none', () => {
  assert.ok(smcKeysFor('Apple M4 Pro')!.gpu.includes('Tg1U'))
  assert.ok(smcKeysFor('Apple M4')!.gpu.includes('Tg0G'))
  assert.ok(smcKeysFor('Intel(R) Core(TM) i9-9980HK CPU @ 2.40GHz')!.cpu.includes('TC0C'))
  for (const model of ['Apple M99', 'Apple M5 Nano', 'AMD Ryzen', '', undefined]) assert.equal(smcKeysFor(model), null, String(model))
  // The script takes at most 64 keys of four letters.
  for (const model of ['Apple M1', 'Apple M2', 'Apple M3', 'Apple M4', 'Apple M4 Max', 'Apple M5', 'Apple M6', 'Apple A18 Pro', 'Intel']) {
    const list = smcKeyList(smcKeysFor(model)!)
    assert.ok(list.length <= 64 && list.every((key) => /^[A-Za-z0-9]{4}$/.test(key)), model)
  }
})

/** A computer whose programs answer from `answers`, by the last part of their path. */
function fake(platform: string, answers: Record<string, string>, more: object = {}) {
  const f = { now: 1_000_000, calls: [] as string[][], envs: [] as unknown[], answers }
  const graphics = createGraphics({
    platform,
    model: 'Apple M4 Pro',
    env: { systemroot: 'D:\\Win', Path: 'x' },
    exists: () => true,
    now: () => f.now,
    exec: async (file, args, { env }) => {
      f.calls.push([file, ...args])
      f.envs.push(env)
      const answer = f.answers[file.split(/[\\/]/).at(-1)!]
      if (answer === undefined) throw new Error('down')
      return answer
    },
    ...more
  })
  const read = async (ms = 0) => {
    f.now += ms
    graphics.refresh()
    await settled()
    return graphics.latest()
  }
  return { f, read, graphics }
}
const IOREG = accelerator('"Device Utilization %"=8,"In use system memory"=1048576')

test('a Mac runs two fixed programs, about every 30 seconds', async () => {
  const { f, read } = fake('darwin', { ioreg: IOREG, osascript: '{"Tp01":51.2,"Tg1U":45}' })
  assert.deepEqual(await read(), { cpuTemp: 51, gpu: { percent: 8, used: MB, total: null, temp: 45, shared: true } })
  assert.deepEqual(f.calls[0], ['/usr/sbin/ioreg', '-r', '-d', '1', '-w', '0', '-c', 'IOAccelerator'])
  assert.deepEqual(f.calls[1].slice(0, 5), ['/usr/bin/osascript', '-l', 'JavaScript', '-e', MAC_TEMP_SCRIPT])
  await read(10_000)
  await read(10_000)
  assert.equal(f.calls.length, 2)
  await read(10_000)
  assert.equal(f.calls.length, 4)
})

test('a failed read keeps the last value for a while, then drops it, and is asked less often', async () => {
  const { f, read } = fake('darwin', { ioreg: IOREG, osascript: '{"Tp01":51,"Tg1U":45}' })
  await read()
  f.answers = { osascript: '{"Tp01":52,"Tg1U":46}' }
  assert.equal((await read(30_000)).gpu!.percent, 8)
  assert.equal((await read(30_000)).gpu!.percent, 8)
  assert.deepEqual(await read(30_000), { cpuTemp: 52, gpu: { percent: null, used: null, total: null, temp: 46, shared: true } })
  const asked = () => f.calls.filter(([file]) => file.endsWith('ioreg')).length
  assert.equal(asked(), 4)
  await read(30_000)
  assert.equal(asked(), 4)
  await read(600_000)
  assert.equal(asked(), 5)
  f.answers = {}
  assert.deepEqual(await read(100_000), { cpuTemp: null, gpu: null })
})

test('nothing for a chip that is not listed, and nothing on Linux', async () => {
  const other = fake('darwin', { ioreg: '' }, { model: 'Apple M99' })
  assert.deepEqual(await other.read(), { cpuTemp: null, gpu: null })
  assert.deepEqual(other.f.calls.map(([file]) => file), ['/usr/sbin/ioreg'])
  const linux = fake('linux', {})
  assert.deepEqual([await linux.read(), linux.f.calls], [{ cpuTemp: null, gpu: null }, []])
})

test('Windows: NVIDIA only without a battery, which is asked once', async () => {
  const pc = fake('win32', { 'powershell.exe': '128\r\n', 'nvidia-smi.exe': '8, 6349, 24564, 45\r\n' })
  assert.deepEqual(await pc.read(), { cpuTemp: null, gpu: { percent: 8, used: 6349 * MB, total: 24564 * MB, temp: 45, shared: false } })
  await pc.read(30_000)
  assert.deepEqual(pc.f.calls.map(([file]) => file), ['D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', 'D:\\Win\\System32\\nvidia-smi.exe', 'D:\\Win\\System32\\nvidia-smi.exe'])
  assert.deepEqual(pc.f.calls[1].slice(1), ['--query-gpu=utilization.gpu,memory.used,memory.total,temperature.gpu', '--format=csv,noheader,nounits'])
  assert.deepEqual(pc.f.envs[1], { ProgramFiles: 'C:\\Program Files', systemroot: 'D:\\Win', Path: 'x' })
  // 1: a charged laptop. 255: Windows does not know.
  for (const status of ['1', '255', '']) {
    const laptop = fake('win32', { 'powershell.exe': status, 'nvidia-smi.exe': '8, 1, 2, 45' })
    await laptop.read()
    assert.equal((await laptop.read(30_000)).gpu, null)
    assert.deepEqual(laptop.f.calls.map(([file]) => file.split('\\').at(-1)), ['powershell.exe'], status)
  }
  // The battery could not be asked: the GPU is not either.
  const unsure = fake('win32', { 'nvidia-smi.exe': '8, 1, 2, 45' })
  assert.equal((await unsure.read()).gpu, null)
  assert.ok(unsure.f.calls.every(([file]) => file.endsWith('powershell.exe')))
})

test('Windows: the older place, and no program at all without NVIDIA', async () => {
  const old = 'C:\\Program Files\\NVIDIA Corporation\\NVSMI\\nvidia-smi.exe'
  const pc = fake('win32', { 'powershell.exe': '128', 'nvidia-smi.exe': '1, 2, 3, 40' }, { exists: (path: string) => path === old })
  await pc.read()
  assert.equal(pc.f.calls[1][0], old)
  const none = fake('win32', {}, { exists: () => false })
  assert.deepEqual([(await none.read()).gpu, none.f.calls], [null, []])
})

test('a GPU read that hangs delays nothing, is not started twice, and is never waited for', async () => {
  let runs = 0
  let clock = 1_000_000
  let tick = () => {}
  const graphics = createGraphics({ platform: 'darwin', model: 'Apple M4 Pro', now: () => clock, exec: () => (runs++, new Promise(() => {})) })
  const computer = createComputer({
    memory: async () => ({ used: 1, total: 2 }),
    graphics,
    cores: () => [{ times: { user: clock, idle: clock } }],
    now: () => clock,
    wait: async (ms) => void (clock += ms),
    every: (fn) => {
      tick = fn
      return () => (tick = () => {})
    }
  })
  computer.start()
  await settled()
  for (let i = 0; i < 6; i++) {
    clock += 10_000
    tick()
    await settled()
  }
  const { samples, graphics: known } = await computer.read()
  assert.deepEqual([samples.length, samples.every((s) => s.cpu === 50 && s.used === 1 && s.gpu === undefined)], [7, true])
  assert.deepEqual([known, runs], [{ cpuTemp: null, gpu: null }, 2])
})

test('the GPU line follows the recording; switched off, nothing is read', async () => {
  const { f, graphics } = fake('darwin', { ioreg: IOREG, osascript: '{}' })
  let tick = () => {}
  const computer = createComputer({
    memory: async () => ({ used: 1, total: 2 }),
    graphics,
    cores: () => [{ times: { user: f.now, idle: f.now } }],
    now: () => f.now,
    wait: async (ms) => void ((f.now += ms), await settled()),
    every: (fn) => {
      tick = fn
      return () => (tick = () => {})
    }
  })
  const later = async (ms: number) => {
    f.now += ms
    tick()
    await settled()
  }
  computer.start()
  await settled()
  await settled()
  await later(10_000)
  assert.deepEqual((await computer.read()).samples.map((s) => s.gpu), [8, 8])
  computer.stop()
  const calls = f.calls.length
  for (let i = 0; i < 6; i++) await later(10_000)
  assert.equal(f.calls.length, calls)
  computer.start()
  await settled()
  assert.ok(f.calls.length > calls)
})
