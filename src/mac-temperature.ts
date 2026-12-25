// A Mac's CPU and GPU temperature, read without administrator rights. The script, the keys and the rules are from
// Fleet Monitor's mac-system.ts by mswdev (MIT), its keys from Stats by exelban (MIT, github.com/exelban/stats).

/** The keys of one kind of Mac; the spares are for a figure that the main keys do not give. */
export type SmcKeys = { cpu: string[]; gpu: string[]; cpuSpare?: string[]; gpuSpare?: string[] }

const digits = (pattern: string) => Array.from({ length: 10 }, (_, i) => pattern.replace('%', String(i)))

/**
 * The SMC's temperature keys for each kind of Mac, as Stats lists them (github.com/exelban/stats,
 * MIT, Modules/Sensors/values.swift, November 2026): for Apple silicon, the keys it averages for
 * "CPU" and "GPU"; for an Intel Mac, its CPU and GPU keys.
 * The SMC has others with the same letters that are not a core's (an M1 Max's Tp0I reads 8 °C
 * above its hottest core, and an Intel Mac's Tp0P is its power board), so only these are read.
 */
export const SMC_KEYS: Record<string, SmcKeys> = {
  m1: {
    cpu: ['Tp09', 'Tp0T', 'Tp01', 'Tp05', 'Tp0D', 'Tp0H', 'Tp0L', 'Tp0P', 'Tp0X', 'Tp0b'],
    gpu: ['Tg05', 'Tg0D', 'Tg0L', 'Tg0T']
  },
  // An M2 Max's cores (Mac14,6, macOS 27.2) all read under SENSOR_OFF_C while it is quiet,
  // E-cores too, and a core's figure only while it works; its Tf0 keys read the whole time and
  // follow the cores (35 °C at rest, 52 under load on every core, with the cores at 49 to 53).
  // So these are the spares. They were checked on that one Mac only.
  m2: {
    cpu: ['Tp1h', 'Tp1t', 'Tp1p', 'Tp1l', 'Tp01', 'Tp05', 'Tp09', 'Tp0D', 'Tp0X', 'Tp0b', 'Tp0f', 'Tp0j'],
    cpuSpare: ['Tf04', 'Tf08', 'Tf09', 'Tf0A', 'Tf0B', 'Tf0E'],
    gpu: ['Tg0f', 'Tg0j']
  },
  m3: {
    cpu: ['Te05', 'Te0L', 'Te0P', 'Te0S', 'Tf04', 'Tf09', 'Tf0A', 'Tf0B', 'Tf0D', 'Tf0E', 'Tf44', 'Tf49', 'Tf4A', 'Tf4B', 'Tf4D', 'Tf4E'],
    gpu: ['Tf14', 'Tf18', 'Tf19', 'Tf1A', 'Tf24', 'Tf28', 'Tf29', 'Tf2A']
  },
  m4: {
    cpu: ['Te05', 'Te0S', 'Te09', 'Te0H', 'Tp01', 'Tp05', 'Tp09', 'Tp0D', 'Tp0V', 'Tp0Y', 'Tp0b', 'Tp0e'],
    gpu: ['Tg0G', 'Tg0H', 'Tg0K', 'Tg0L', 'Tg0d', 'Tg0e', 'Tg0j', 'Tg0k']
  },
  // An M4 Pro's and an M4 Max's first two GPU keys are not a plain M4's.
  m4Pro: {
    cpu: ['Te05', 'Te0S', 'Te09', 'Te0H', 'Tp01', 'Tp05', 'Tp09', 'Tp0D', 'Tp0V', 'Tp0Y', 'Tp0b', 'Tp0e'],
    gpu: ['Tg1U', 'Tg1k', 'Tg0K', 'Tg0L', 'Tg0d', 'Tg0e', 'Tg0j', 'Tg0k']
  },
  m5: {
    cpu: ['Tp00', 'Tp04', 'Tp08', 'Tp0C', 'Tp0G', 'Tp0K', 'Tp0O', 'Tp0R', 'Tp0U', 'Tp0X', 'Tp0a', 'Tp0d', 'Tp0g', 'Tp0j', 'Tp0m', 'Tp0p', 'Tp0u', 'Tp0y'],
    gpu: ['Tg0U', 'Tg0X', 'Tg0d', 'Tg0g', 'Tg0j', 'Tg1Y', 'Tg1c', 'Tg1g']
  },
  m6: {
    cpu: ['Tp0j', 'Tp0g', 'Tp09', 'Tp07', 'Tp0m', 'Tp0L', 'Tp0I', 'Tp0d', 'Tp0E', 'Tp0G', 'Tp0b', 'Tp05', 'Te07', 'Te08', 'Te09', 'Te0c', 'Te0h', 'Te0i'],
    gpu: ['Tg1e', 'Tg0d', 'Tg0c', 'Tg0b', 'Tg1c', 'Tg1d', 'Tg07', 'Tg1f', 'Tg09', 'Tg0a', 'Tg1g', 'Tg1h']
  },
  a18Pro: {
    cpu: ['Te05', 'Te0S', 'Tp05', 'Tp0D'],
    gpu: ['Tg05', 'Tg0D', 'Tg0L', 'Tg0e']
  },
  // An Intel Mac: its cores (two CPUs' on a Mac Pro), else its package, die or proximity; Intel
  // graphics, an AMD GPU, else the GPU's diode or proximity.
  intel: {
    cpu: [...digits('TC%C'), ...digits('TC%c'), 'TCAC', 'TCBC'],
    cpuSpare: ['TCAD', 'TC0D', 'TC0E', 'TC0F', 'TC0P'],
    gpu: ['TCGC', 'TGDD', 'TG0D'],
    gpuSpare: ['TG0P']
  }
}

/** The keys for a Mac whose CPU is `model` (`os.cpus()[0].model`, as "Apple M1 Max" or
 *  "Intel(R) Core(TM) i9-9980HK CPU @ 2.40GHz"); null for a chip SMC_KEYS does not have. */
export function smcKeysFor(model: unknown): SmcKeys | null {
  if (typeof model !== 'string') return null
  const text = model.trim()
  if (/\bIntel\b/i.test(text)) return SMC_KEYS.intel
  if (/^Apple A18 Pro$/.test(text)) return SMC_KEYS.a18Pro
  const apple = /^Apple M(\d{1,2})(?: (Pro|Max|Ultra))?$/.exec(text)
  if (!apple) return null
  const generation = `m${apple[1]}`
  if (generation === 'm4' && apple[2]) return SMC_KEYS.m4Pro
  return SMC_KEYS[generation] ?? null
}

/** Every key to ask for, each once. */
export const smcKeyList = (keys: SmcKeys): string[] => [...new Set([...keys.cpu, ...keys.gpu, ...(keys.cpuSpare ?? []), ...(keys.gpuSpare ?? [])])]

/** Below this a sensor is off, not cold: a sleeping core reads 0 to 3 °C. */
const SENSOR_OFF_C = 10
export const TEMP_MAX_C = 125

/** The hottest CPU core and GPU sensor in the script's answer; null when it gives neither. */
export function parseMacTemps(text: string, keys: SmcKeys): { cpu: number | null; gpu: number | null } | null {
  const answer = JSON.parse(text)
  const hottest = (list: string[] = []) => {
    const real = list.map((key) => answer?.[key]).filter((c) => typeof c === 'number' && c >= SENSOR_OFF_C && c <= TEMP_MAX_C)
    return real.length ? Math.round(Math.max(...real)) : null
  }
  const cpu = hottest(keys.cpu) ?? hottest(keys.cpuSpare)
  const gpu = hottest(keys.gpu) ?? hottest(keys.gpuSpare)
  return cpu === null && gpu === null ? null : { cpu, gpu }
}

/**
 * Reads SMC keys without privileges, as JavaScript for Automation (macOS 10.10 and later) through
 * IOKit: `IOServiceOpen` on AppleSMC, then `IOConnectCallStructMethod` with the 80-byte
 * SMCKeyData_t (key at 0, key info at 28, result at 40, command at 42, value at 48). It asks the
 * SMC only two things, a key's type and size (command 9) and its value (command 5), for each key
 * in its first argument, a JSON list of at most 64. Prints `{ key: °C }`; a key the SMC does not
 * have, or of a type that is not a temperature's (`flt ` on Apple silicon, `sp78` on Intel), is
 * left out.
 */
export const MAC_TEMP_SCRIPT = `function run(argv) {
ObjC.import('Foundation'); ObjC.import('IOKit');
ObjC.bindFunction('mach_task_self', ['unsigned int', []]);
ObjC.bindFunction('IOServiceMatching', ['id', ['char *']]);
ObjC.bindFunction('IOServiceGetMatchingService', ['unsigned int', ['unsigned int', 'id']]);
ObjC.bindFunction('IOServiceOpen', ['int', ['unsigned int', 'unsigned int', 'unsigned int', 'void *']]);
ObjC.bindFunction('IOServiceClose', ['int', ['unsigned int']]);
ObjC.bindFunction('IOObjectRelease', ['int', ['unsigned int']]);
ObjC.bindFunction('IOConnectCallStructMethod', ['int', ['unsigned int', 'unsigned int', 'void *', 'unsigned long', 'void *', 'void *']]);
var keys = [];
try { keys = JSON.parse(argv[0]); } catch (e) { return '{}'; }
if (!Array.isArray(keys)) return '{}';
var A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function enc(a) { var s = ''; for (var i = 0; i < a.length; i += 3) { var n = (a[i] << 16) | ((a[i + 1] || 0) << 8) | (a[i + 2] || 0); s += A[n >> 18 & 63] + A[n >> 12 & 63] + (i + 1 < a.length ? A[n >> 6 & 63] : '=') + (i + 2 < a.length ? A[n & 63] : '='); } return s; }
function dec(s) { var o = []; s = s.replace(/=+$/, ''); for (var i = 0; i < s.length; i += 4) { var n = 0; for (var j = 0; j < 4; j++) n = (n << 6) | (i + j < s.length ? A.indexOf(s[i + j]) : 0); o.push(n >> 16 & 255); if (i + 2 < s.length) o.push(n >> 8 & 255); if (i + 3 < s.length) o.push(n & 255); } return o; }
function data(bytes) { return $.NSData.alloc.initWithBase64EncodedStringOptions($(enc(bytes)), 0).mutableCopy; }
function bytes(d) { return dec(ObjC.unwrap(d.base64EncodedStringWithOptions(0))); }
function u32(a, at) { return (a[at] | a[at + 1] << 8 | a[at + 2] << 16 | a[at + 3] << 24) >>> 0; }
function fcc(n) { return String.fromCharCode(n >>> 24 & 255, n >>> 16 & 255, n >>> 8 & 255, n & 255); }
var svc = $.IOServiceGetMatchingService(0, $.IOServiceMatching('AppleSMC'));
if (!svc) return '{}';
var cd = data([0, 0, 0, 0]);
var opened = $.IOServiceOpen(svc, $.mach_task_self(), 0, cd.mutableBytes);
$.IOObjectRelease(svc);
if (opened !== 0) return '{}';
var conn = u32(bytes(cd), 0);
function call(cmd, key, size) {
  var a = []; for (var i = 0; i < 80; i++) a.push(0);
  for (var k = 0; k < 4; k++) a[3 - k] = key.charCodeAt(k) & 255;
  a[28] = size; a[42] = cmd;
  var input = data(a); var output = data(a); var length = data([80, 0, 0, 0, 0, 0, 0, 0]);
  if ($.IOConnectCallStructMethod(conn, 2, input.mutableBytes, 80, output.mutableBytes, length.mutableBytes) !== 0) return null;
  var r = bytes(output); return r[40] === 0 ? r : null;
}
function read(key) {
  var info = call(9, key, 0); if (!info) return null;
  var size = u32(info, 28); var type = fcc(u32(info, 32));
  if (!(type === 'flt ' && size === 4) && !(type === 'sp78' && size === 2)) return null;
  var r = call(5, key, size); if (!r) return null;
  if (size === 2) return ((r[48] << 8 | r[49]) << 16 >> 16) / 256;
  var v = new DataView(new ArrayBuffer(4)); for (var q = 0; q < 4; q++) v.setUint8(q, r[48 + q]); return v.getFloat32(0, true);
}
var out = {};
for (var y = 0; y < keys.length && y < 64; y++) {
  var key = String(keys[y]); if (!/^[A-Za-z0-9#]{4}$/.test(key)) continue;
  var value = read(key); if (value !== null && isFinite(value)) out[key] = Math.round(value * 10) / 10;
}
$.IOServiceClose(conn);
return JSON.stringify(out);
}`
