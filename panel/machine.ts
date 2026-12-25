// The cards at the top: the whole computer's CPU, memory and GPU now, and over the last 15 minutes. The look
// follows Fleet Monitor's charts by mswdev (MIT).
import type { Machine } from '../src/protocol'
import { LEVELS, LEVEL_WORD, cpuFigure, gpuFigure, lineParts, memoryFigure, temperature, type Charted, type Figure } from '../src/machine'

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
    `<span class="gauge-value"><span class="gauge-now">–</span><span class="gauge-size"><span class="gauge-info"></span><span class="gauge-temp"></span></span></span>` +
    `<svg viewBox="0 0 ${WIDTH} ${HEIGHT}" preserveAspectRatio="none"><defs>${fades.join('')}</defs>${parts.join('')}<path class="gauge-dot"/></svg></div>`
  )
}

function setAttr(el: Element, name: string, value: string): void {
  if (el.getAttribute(name) !== value) el.setAttribute(name, value)
}

/** Returns what draws a reading. Null: there is no current one, and the lines stay as they were. */
export function createGauges(root: HTMLElement): (machine: Machine | null) => void {
  root.innerHTML = card('CPU') + card('Memory') + card('GPU')
  const [cpu, memory, gpu] = [...root.children]

  function fill(el: Element, label: string, { text, level, size, more }: Figure, machine: Machine | null, value: Charted, celsius?: number | null): void {
    const temp = temperature(celsius)
    el.querySelector('.gauge-now')!.textContent = text
    el.querySelector('.gauge-info')!.textContent = temp && size ? `${size} · ` : size
    const hot = el.querySelector('.gauge-temp')!
    hot.textContent = temp?.text ?? ''
    setAttr(hot, 'data-level', temp?.level ?? '')
    setAttr(el, 'data-level', level ?? '')
    const now = [level && `${text}, ${LEVEL_WORD[level]}`, size].filter(Boolean).join(', ') || (temp ? '' : 'no current reading')
    const words = [`${label} of this computer${now && `: ${now}`}`, ...more, ...(temp ? [`Temperature: ${temp.text}, ${LEVEL_WORD[temp.level]}`] : [])]
    setAttr(el, 'aria-label', words.join('. '))
    setAttr(el, 'title', [...words, ...(value === 'gpu' && !level ? [] : ['The line is the last 15 minutes'])].join('\n'))
    const parts = machine && lineParts(machine, value, WIDTH, HEIGHT)
    setAttr(el.querySelector('.gauge-dot')!, 'd', (level && parts?.dot) || '')
    if (!parts) return
    for (const of of LEVELS) {
      setAttr(el.querySelector(`[data-line="${of}"]`)!, 'd', parts.line[of])
      setAttr(el.querySelector(`[data-area="${of}"]`)!, 'd', parts.area[of])
    }
  }

  const draw = (machine: Machine | null) => {
    fill(cpu, 'CPU', cpuFigure(machine), machine, 'cpu', machine?.graphics?.cpuTemp)
    fill(memory, 'Memory', memoryFigure(machine), machine, 'used')
    // Only what the computer gives: no figure at all, no card; no use, no number and no line.
    const figure = gpuFigure(machine)
    ;(gpu as HTMLElement).hidden = !figure
    if (!figure) return
    fill(gpu, 'GPU', figure, machine, 'gpu', machine!.graphics!.gpu!.temp)
    gpu.toggleAttribute('data-plain', !figure.level)
  }
  draw(null)
  return draw
}
