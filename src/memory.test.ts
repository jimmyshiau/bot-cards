import { assert, test } from 'orca/testing'
import { createMemory, parseSysctl, parseVmStat } from './memory'

const GB = 1024 ** 3
/** Made-up counts, in GB, printed the way `vm_stat` does. */
function vmStat(page: number, gb: Record<string, number>): string {
  const lines = Object.entries(gb).map(([label, n]) => `${`${label}:`.padEnd(40)}${Math.round((n * GB) / page)}.`)
  return [`Mach Virtual Memory Statistics: (page size of ${page} bytes)`, ...lines, '"Translation faults":        1234567.', 'Pages stored in compressor:     99999999.', ''].join('\n')
}
const COUNTS = {
  'Pages free': 1, 'Pages active': 5, 'Pages inactive': 5, 'Pages speculative': 0.5, 'Pages throttled': 0, 'Pages wired down': 2,
  'Anonymous pages': 6, 'File-backed pages': 4.5, 'Pages occupied by compressor': 2
}
const names = (level: number) => `${16 * GB}\ntotal = 5120.00M  used = 3584.00M  free = 1536.00M  (encrypted)\n${level}\n`

test('a Mac counts apps, wired, compressed and what no page count covers, with either page size', () => {
  for (const page of [16384, 4096]) assert.ok(Math.abs(parseVmStat(vmStat(page, COUNTS), 16 * GB)! / GB - 10.5) < 0.001, String(page))
})

test('a missing line, or counts that cannot be right, give nothing', () => {
  for (const label of Object.keys(COUNTS).filter((l) => !/throttled|File/.test(l))) {
    const { [label as keyof typeof COUNTS]: _, ...rest } = COUNTS
    assert.equal(parseVmStat(vmStat(4096, rest), 16 * GB), null, label)
  }
  assert.equal(parseVmStat(vmStat(4096, COUNTS).replace(/page size.*bytes/, ''), 16 * GB), null)
  assert.equal(parseVmStat(vmStat(4096, COUNTS), 8 * GB), null)
  assert.equal(parseVmStat('', 16 * GB), null)
})

test('memory size, swap and each pressure level', () => {
  assert.deepEqual(parseSysctl(names(1)), { total: 16 * GB, swap: 3.5 * GB, pressure: 'normal' })
  assert.equal(parseSysctl(names(2))!.pressure, 'warning')
  assert.equal(parseSysctl(names(4))!.pressure, 'critical')
  assert.equal(parseSysctl(names(3)), null)
  const lines = names(1).split('\n')
  for (const at of [0, 1, 2]) assert.equal(parseSysctl(lines.filter((_, i) => i !== at).join('\n')), null)
})

test('a Mac runs two fixed programs, never Orca, and one that fails means no reading', async () => {
  const calls: string[] = []
  let broken = ''
  const read = createMemory({
    platform: 'darwin',
    reading: async () => assert.ok(false, 'asked Orca'),
    exec: async (file, args) => {
      calls.push([file, ...args].join(' '))
      if (file === broken) throw new Error('down')
      return file.endsWith('vm_stat') ? vmStat(16384, COUNTS) : names(2)
    }
  })
  const memory = (await read())!
  assert.deepEqual([(memory.used / GB).toFixed(1), memory.total / GB, memory.pressure, memory.swap! / GB], ['10.5', 16, 'warning', 3.5])
  assert.deepEqual(calls, ['/usr/bin/vm_stat', '/usr/sbin/sysctl -n hw.memsize vm.swapusage kern.memorystatus_vm_pressure_level'])
  for (broken of ['/usr/bin/vm_stat', '/usr/sbin/sysctl']) assert.equal(await read(), null)
  broken = ''
  assert.ok(await read())
})

test('a program that hangs is not started again until it ends', async () => {
  let runs = 0
  let end = (_: string) => {}
  const read = createMemory({
    platform: 'darwin',
    reading: async () => null,
    exec: () => {
      runs++
      return new Promise((resolve) => (end = resolve))
    }
  })
  const first = read()
  assert.equal(await read(), null)
  assert.equal(runs, 2)
  assert.equal(await first, null)
  end('')
})

test('elsewhere Orca says it; Windows has its own count when Orca has none', async () => {
  const os = { totalmem: () => 32 * GB, freemem: () => 20 * GB }
  const exec = async () => assert.ok(false, 'ran a program') as never
  const read = (platform: string, reading: () => Promise<unknown>) => createMemory({ platform, reading, os, exec })()
  const full = async () => ({ host: { usedMemory: 8 * GB, totalMemory: 32 * GB } })
  assert.deepEqual(await read('win32', full), { used: 8 * GB, total: 32 * GB })
  assert.deepEqual(await read('linux', full), { used: 8 * GB, total: 32 * GB })
  assert.deepEqual(await read('win32', async () => ({ host: {} })), { used: 12 * GB, total: 32 * GB })
  assert.equal(await read('linux', async () => ({ host: {} })), null)
  // A failed call is a failed read, not a reason to count another way.
  await assert.rejects(read('win32', async () => { throw new Error('down') }))
})
