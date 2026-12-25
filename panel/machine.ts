// The two cards at the top: the whole computer's CPU and memory now, and over the last 15 minutes.
import type { Machine } from '../src/protocol'
import { cpuFigure, linePath, memoryFigure } from '../src/machine'

const WIDTH = 100
const HEIGHT = 24

const card = (id: string, label: string) =>
  `<div class="gauge" id="${id}" title="${label} of this computer, last 15 minutes"><span class="gauge-label">${label}</span><span class="gauge-size"></span>` +
  `<span class="gauge-now">–</span><svg viewBox="0 0 ${WIDTH} ${HEIGHT}" preserveAspectRatio="none" aria-hidden="true"><path/></svg></div>`

/** Returns what draws a reading. Null: there is no current one, and the lines stay as they were. */
export function createGauges(root: HTMLElement): (machine: Machine | null) => void {
  root.innerHTML = card('gauge-cpu', 'CPU') + card('gauge-memory', 'Memory')
  const [cpu, memory] = [...root.children]
  const set = (el: Element, text: string, high: boolean, size: string) => {
    const now = el.querySelector('.gauge-now')!
    now.textContent = text
    now.classList.toggle('high', high)
    el.querySelector('.gauge-size')!.textContent = size
  }
  return (machine) => {
    const c = cpuFigure(machine)
    const m = memoryFigure(machine)
    set(cpu, c.text, c.high, '')
    set(memory, m.text, m.high, m.size)
    if (!machine) return
    cpu.querySelector('path')!.setAttribute('d', linePath(machine, 'cpu', WIDTH, HEIGHT))
    memory.querySelector('path')!.setAttribute('d', linePath(machine, 'used', WIDTH, HEIGHT))
  }
}
