// The two cards at the top: the whole computer's CPU and memory now, and over the last 15 minutes. The look
// follows Fleet Monitor's charts by mswdev (MIT).
import type { Machine } from '../src/protocol'
import { LEVELS, LEVEL_WORD, cpuFigure, lineParts, memoryFigure, type Figure } from '../src/machine'

const WIDTH = 100
const HEIGHT = 28
let drawn = 0

function card(label: string): string {
  const id = `gauge-fill-${++drawn}`
  const fades = LEVELS.map(
    (level) => `<linearGradient id="${id}-${level}" data-level="${level}" x1="0" y1="0" x2="0" y2="1"><stop offset="0"/><stop offset="1" stop-opacity="0"/></linearGradient>`
  )
  const parts = LEVELS.map((level) => `<path class="gauge-area" data-area="${level}" fill="url(#${id}-${level})"/>`).concat(
    LEVELS.map((level) => `<path class="gauge-line" data-line="${level}" data-level="${level}"/>`)
  )
  return (
    `<div class="gauge" role="img"><span class="gauge-label">${label}</span>` +
    `<span class="gauge-value"><span class="gauge-now">–</span><span class="gauge-size"></span></span>` +
    `<svg viewBox="0 0 ${WIDTH} ${HEIGHT}" preserveAspectRatio="none"><defs>${fades.join('')}</defs>${parts.join('')}<path class="gauge-dot"/></svg></div>`
  )
}

function setAttr(el: Element, name: string, value: string): void {
  if (el.getAttribute(name) !== value) el.setAttribute(name, value)
}

/** Returns what draws a reading. Null: there is no current one, and the lines stay as they were. */
export function createGauges(root: HTMLElement): (machine: Machine | null) => void {
  root.innerHTML = card('CPU') + card('Memory')
  const [cpu, memory] = [...root.children]

  function fill(el: Element, label: string, { text, level, size, more }: Figure, machine: Machine | null, value: 'cpu' | 'used'): void {
    el.querySelector('.gauge-now')!.textContent = text
    el.querySelector('.gauge-size')!.textContent = size
    setAttr(el, 'data-level', level ?? '')
    const now = level ? `${text}, ${LEVEL_WORD[level]}${size ? `, ${size}` : ''}` : 'no current reading'
    setAttr(el, 'aria-label', [`${label} of this computer: ${now}`, ...more].join('. '))
    setAttr(el, 'title', [`${label} of this computer: ${now}`, ...more, 'The line is the last 15 minutes'].join('\n'))
    const parts = machine && lineParts(machine, value, WIDTH, HEIGHT)
    setAttr(el.querySelector('.gauge-dot')!, 'd', (level && parts?.dot) || '')
    if (!parts) return
    for (const of of LEVELS) {
      setAttr(el.querySelector(`[data-line="${of}"]`)!, 'd', parts.line[of])
      setAttr(el.querySelector(`[data-area="${of}"]`)!, 'd', parts.area[of])
    }
  }

  const draw = (machine: Machine | null) => {
    fill(cpu, 'CPU', cpuFigure(machine), machine, 'cpu')
    fill(memory, 'Memory', memoryFigure(machine), machine, 'used')
  }
  draw(null)
  return draw
}
