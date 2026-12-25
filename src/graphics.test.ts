import { assert, test } from 'orca/testing'
import { createComputer } from './computer'
import { createGraphics, parseIoreg, parseNvidia } from './graphics'
import type { Graphics } from './protocol'
import { runProgram } from './run'
import { MAC_TEMP_SCRIPT, parseMacTemps, smcKeyList, smcKeysFor } from './mac-temperature'

const MB = 1024 ** 2
/** One made-up accelerator, as `ioreg` prints it. */
const accelerator = (stats: string, model = '"Apple M4 Pro"') =>
  `+-o AGXAccelerator  <class AGXAccelerator>\n    {\n      "PerformanceStatistics" = {${stats}}\n${model && `      "model" = ${model}\n`}      "IOClass" = "AGXAccelerator"\n    }\n`
const settled = () => new Promise((done) => setTimeout(done, 0))

const mac = { index: 0, name: 'Apple M4 Pro', total: null, temp: null, shared: true }
test('a Mac GPU: name, use and memory, each left out when missing', () => {
  const one = accelerator('"In use system memory (driver)"=0,"Alloc system memory"=99,"Device Utilization %"=8,"In use system memory"=734003200')
  assert.deepEqual(parseIoreg(one), [{ ...mac, percent: 8, used: 700 * MB }])
  assert.equal(parseIoreg(accelerator('"Device Utilization %"=8'))[0].used, null)
  assert.equal(parseIoreg(accelerator('"In use system memory"=5'))[0].percent, null)
  for (const text of [accelerator('"Device Utilization %"=400'), accelerator(''), '']) assert.deepEqual(parseIoreg(text), [])
})

test('several Mac GPUs: each has its own name and figures, and its place in the list', () => {
  const [idle, busy, silent] = [accelerator('"Device Utilization %"=1,"In use system memory"=5', '"Intel UHD Graphics 630"'), accelerator('"Device Utilization %"=60', '<"AMD Radeon Pro 5500M">'), accelerator('')]
  assert.deepEqual(parseIoreg(idle + busy), [
    { ...mac, name: 'Intel UHD Graphics 630', percent: 1, used: 5 },
    { ...mac, index: 1, name: 'AMD Radeon Pro 5500M', percent: 60, used: null }
  ])
  assert.deepEqual(parseIoreg(silent + busy).map((g) => g.index), [1])
  // A missing name is not taken from the next one.
  assert.deepEqual(parseIoreg(accelerator('"Device Utilization %"=1', '') + busy).map((g) => g.name), [null, 'AMD Radeon Pro 5500M'])
})

const RTX = 'NVIDIA GeForce RTX 4090'
const nvidia = { index: 0, name: RTX, percent: 8, used: 6349 * MB, total: 24564 * MB, temp: 45, shared: false }
test('NVIDIA: every GPU by index, and a cell it does not support left out', () => {
  assert.deepEqual(parseNvidia(`0, 8, 6349, 24564, 45, ${RTX}\r\n`), [nvidia])
  assert.deepEqual(parseNvidia(`1, 71, 300, 400, 60, Quadro RTX 8000\n0, 8, 6349, 24564, 45, ${RTX}\n`), [nvidia, { index: 1, name: 'Quadro RTX 8000', percent: 71, used: 300 * MB, total: 400 * MB, temp: 60, shared: false }])
  assert.deepEqual(parseNvidia('0, [N/A], 500, [N/A], [Not Supported], [N/A]'), [{ index: 0, name: null, percent: null, used: 500 * MB, total: null, temp: null, shared: false }])
  assert.equal(parseNvidia('0, 5, 1, 2, 0, X')[0].temp, null)
  const eight = Array.from({ length: 8 }, (_, i) => `${i}, ${i * 10}, ${i}, 100, 50, Card ${i}`)
  assert.deepEqual(parseNvidia(eight.join('\n')).map((g) => [g.index, g.percent, g.name]), eight.map((_, i) => [i, i * 10, `Card ${i}`]))
  // One lost: its line is an error, or has no figure.
  assert.deepEqual(parseNvidia([eight[0], 'Unable to determine the device handle for GPU0000:02:00.0: GPU is lost.', '2, [GPU is lost], [GPU is lost], [GPU is lost], [GPU is lost], Card 2', eight[3]].join('\n')).map((g) => g.index), [0, 3])
  for (const text of ['', '0, [N/A], [N/A], 24564, [N/A], X', 'NVIDIA-SMI has failed because it could not communicate', '0, 1, 2, 3, 40', '[N/A], 1, 2, 3, 40, X', '4000, 1, 2, 3, 40, X']) assert.deepEqual(parseNvidia(text), [], text)
})

test('a name is one short line of text, whatever it holds, and never shifts a figure', () => {
  const both = (name: string) => {
    const [a] = parseNvidia(`0, 8, 6349, 24564, 45, ${name}`)
    const [b] = parseIoreg(accelerator('"Device Utilization %"=8', `"${name}"`))
    assert.deepEqual([{ ...a, name: null }, b.percent], [{ ...nvidia, name: null }, 8], name)
    assert.equal(a.name, b.name)
    return a.name
  }
  assert.equal(both('Card, 12, 99, <b>'), 'Card, 12, 99, <b>')
  assert.equal(both('A\u0000\u202e  B\tC'), 'A B C')
  assert.equal(both('😀'.repeat(500)), '😀'.repeat(80))
  for (const none of ['', '  ', '[N/A]', 'N/A', '[Unknown Error]']) assert.equal(both(none), null, none)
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
  assert.deepEqual(await read(), { cpuTemp: 51, gpus: [{ ...mac, percent: 8, used: MB, temp: 45 }], several: false })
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
  assert.equal((await read(30_000)).gpus[0].percent, 8)
  assert.equal((await read(30_000)).gpus[0].percent, 8)
  assert.deepEqual(await read(30_000), { cpuTemp: 52, gpus: [{ ...mac, name: null, percent: null, used: null, temp: 46 }], several: false })
  const asked = () => f.calls.filter(([file]) => file.endsWith('ioreg')).length
  assert.equal(asked(), 4)
  await read(30_000)
  assert.equal(asked(), 4)
  await read(600_000)
  assert.equal(asked(), 5)
  f.answers = {}
  assert.deepEqual(await read(100_000), { cpuTemp: null, gpus: [], several: false })
})

test('nothing for a chip that is not listed, and nothing on Linux', async () => {
  const other = fake('darwin', { ioreg: '' }, { model: 'Apple M99' })
  assert.deepEqual(await other.read(), { cpuTemp: null, gpus: [], several: false })
  assert.deepEqual(other.f.calls.map(([file]) => file), ['/usr/sbin/ioreg'])
  const linux = fake('linux', {})
  assert.deepEqual([await linux.read(), linux.f.calls], [{ cpuTemp: null, gpus: [], several: false }, []])
})

test('Windows: NVIDIA only without a battery, which is asked once', async () => {
  const pc = fake('win32', { 'powershell.exe': '128\r\n', 'nvidia-smi.exe': `0, 8, 6349, 24564, 45, ${RTX}\r\n` })
  assert.deepEqual(await pc.read(), { cpuTemp: null, gpus: [nvidia], several: false })
  await pc.read(30_000)
  assert.deepEqual(pc.f.calls.map(([file]) => file), ['D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', 'D:\\Win\\System32\\nvidia-smi.exe', 'D:\\Win\\System32\\nvidia-smi.exe'])
  assert.deepEqual(pc.f.calls[1].slice(1), ['--query-gpu=index,utilization.gpu,memory.used,memory.total,temperature.gpu,name', '--format=csv,noheader,nounits'])
  assert.deepEqual(pc.f.envs[1], { ProgramFiles: 'C:\\Program Files', systemroot: 'D:\\Win', Path: 'x' })
  // 1: a charged laptop. 255: Windows does not know.
  for (const status of ['1', '255', '']) {
    const laptop = fake('win32', { 'powershell.exe': status, 'nvidia-smi.exe': '0, 8, 1, 2, 45, X' })
    await laptop.read()
    assert.equal((await laptop.read(30_000)).gpus.length, 0)
    assert.deepEqual(laptop.f.calls.map(([file]) => file.split('\\').at(-1)), ['powershell.exe'], status)
  }
  // The battery could not be asked: the GPU is not either.
  const unsure = fake('win32', { 'nvidia-smi.exe': '0, 8, 1, 2, 45, X' })
  assert.equal((await unsure.read()).gpus.length, 0)
  assert.ok(unsure.f.calls.every(([file]) => file.endsWith('powershell.exe')))
})

test('one GPU that stops answering takes no other with it, and the numbers stay', async () => {
  const row = (index: number, percent: number) => `${index}, ${percent}, 1, 2, 40, Card ${index}\n`
  const pc = fake('win32', { 'powershell.exe': '128', 'nvidia-smi.exe': row(0, 5) + row(1, 90) + row(2, 7) })
  const seen = (g: Graphics) => [g.gpus.map((gpu) => [gpu.index, gpu.percent]), g.several]
  assert.deepEqual(seen(await pc.read()), [[[0, 5], [1, 90], [2, 7]], true])
  pc.f.answers['nvidia-smi.exe'] = row(0, 95) + row(2, 8)
  // Its last figures are kept as long as those of a failed read.
  assert.deepEqual(seen(await pc.read(30_000)), [[[0, 95], [1, 90], [2, 8]], true])
  await pc.read(30_000)
  assert.deepEqual(seen(await pc.read(30_000)), [[[0, 95], [2, 8]], true])
  pc.f.answers['nvidia-smi.exe'] = row(2, 9)
  for (let i = 0; i < 3; i++) await pc.read(30_000)
  assert.deepEqual(seen(pc.graphics.latest()), [[[2, 9]], true])
  pc.f.answers['nvidia-smi.exe'] = row(0, 1) + row(1, 2) + row(2, 3)
  assert.deepEqual(seen(await pc.read(30_000)), [[[0, 1], [1, 2], [2, 3]], true])
})

test('nvidia-smi that ends with an error still gives the GPUs it printed', async () => {
  const pc = fake('win32', {}, {
    exec: async (file: string) => {
      if (file.endsWith('powershell.exe')) return '128'
      throw Object.assign(new Error('exit 15'), { stdout: '0, 5, 1, 2, 40, Card 0\nUnable to determine the device handle\n' })
    }
  })
  assert.deepEqual((await pc.read()).gpus.map((g) => g.name), ['Card 0'])
  await assert.rejects(runProgram(process.execPath, ['-e', 'console.log("some");process.exit(3)'], { timeout: 10_000 }), (error: any) => error.stdout === 'some\n')
})

test('several Mac GPUs: no temperature, for the sensors do not say whose it is', async () => {
  const { read } = fake('darwin', { ioreg: IOREG + IOREG, osascript: '{"Tp01":51,"Tg1U":45}' })
  const got = await read()
  assert.deepEqual([got.cpuTemp, got.several, got.gpus.map((g) => [g.index, g.percent, g.temp])], [51, true, [[0, 8, null], [1, 8, null]]])
})

test('the recording has the percent of each GPU at its index, and stays small', async () => {
  let now = 1_000_000
  let gone = false
  const gpus = Array.from({ length: 8 }, (_, index) => ({ ...nvidia, index, percent: index }))
  const computer = createComputer({
    memory: async () => ({ used: 1, total: 2 }),
    graphics: { refresh() {}, latest: () => ({ cpuTemp: null, gpus: gone ? [gpus[2], gpus[4]] : gpus, several: true }) },
    cores: () => [{ times: { user: now, idle: now } }],
    now: () => now,
    wait: async (ms) => void (now += ms)
  })
  for (let i = 0; i < 200; i++) {
    now += 10_000
    gone = i === 199
    await computer.read()
  }
  const machine = await computer.read()
  assert.deepEqual(machine.samples.slice(-2).map((s) => s.gpus), [[0, 1, 2, 3, 4, 5, 6, 7], [null, null, 2, null, 4]])
  assert.ok(machine.samples.length <= 90 && JSON.stringify(machine).length < 12_000, String(JSON.stringify(machine).length))
})

test('Windows: the older place, and no program at all without NVIDIA', async () => {
  const old = 'C:\\Program Files\\NVIDIA Corporation\\NVSMI\\nvidia-smi.exe'
  const pc = fake('win32', { 'powershell.exe': '128', 'nvidia-smi.exe': '0, 1, 2, 3, 40, X' }, { exists: (path: string) => path === old })
  await pc.read()
  assert.equal(pc.f.calls[1][0], old)
  const none = fake('win32', {}, { exists: () => false })
  assert.deepEqual([(await none.read()).gpus, none.f.calls], [[], []])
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
  assert.deepEqual([samples.length, samples.every((s) => s.cpu === 50 && s.used === 1 && s.gpus === undefined)], [7, true])
  assert.deepEqual([known, runs], [{ cpuTemp: null, gpus: [], several: false }, 2])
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
  assert.deepEqual((await computer.read()).samples.map((s) => s.gpus), [[8], [8]])
  computer.stop()
  const calls = f.calls.length
  for (let i = 0; i < 6; i++) await later(10_000)
  assert.equal(f.calls.length, calls)
  computer.start()
  await settled()
  assert.ok(f.calls.length > calls)
})
