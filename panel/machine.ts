// The cards at the top: the whole computer's CPU, memory and GPU now, and over the last 15 minutes. The look
// follows Fleet Monitor's charts by mswdev (MIT).
import type { Machine } from '../src/protocol'
import { LEVELS, LEVEL_WORD, cpuFigure, gpuFigures, lineParts, memoryFigure, shortName, temperature, type Charted, type Figure } from '../src/machine'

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
    `<div class="gauge" role="img"><span class="gauge-label"><span class="gauge-title">${label}</span><span class="gauge-name"></span></span>` +
    `<span class="gauge-value"><span class="gauge-now">–</span><span class="gauge-size"><span class="gauge-info"></span><span class="gauge-temp"></span></span></span>` +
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
  /** By index. */
  const gpus = new Map<number, HTMLElement>()

  function fill(el: Element, label: string, { text, level, size, more }: Figure, machine: Machine | null, value: Charted, celsius?: number | null, index = 0, name: string | null = null): void {
    const temp = temperature(celsius)
    el.querySelector('.gauge-now')!.textContent = text
    el.querySelector('.gauge-info')!.textContent = temp && size ? `${size} · ` : size
    const hot = el.querySelector('.gauge-temp')!
    hot.textContent = temp?.text ?? ''
    setAttr(hot, 'data-level', temp?.level ?? '')
    setAttr(el, 'data-level', level ?? '')
    const now = [level && `${text}, ${LEVEL_WORD[level]}`, size].filter(Boolean).join(', ') || (temp ? '' : 'no current reading')
    const words = [`${label} of this computer${name ? ` (${name})` : ''}${now && `: ${now}`}`, ...more, ...(temp ? [`Temperature: ${temp.text}, ${LEVEL_WORD[temp.level]}`] : [])]
    setAttr(el, 'aria-label', words.join('. '))
    setAttr(el, 'title', [...words, ...(value === 'gpu' && !level ? [] : ['The line is the last 15 minutes'])].join('\n'))
    const parts = machine && lineParts(machine, value, WIDTH, HEIGHT, index)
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
    const figures = gpuFigures(machine)
    for (const [index, el] of gpus) {
      if (figures.some((figure) => figure.index === index)) continue
      el.remove()
      gpus.delete(index)
    }
    setAttr(root, 'data-gpus', String(figures.length))
    let before: Element = memory
    for (const figure of figures) {
      let el = gpus.get(figure.index)
      if (!el) {
        before.insertAdjacentHTML('afterend', card('GPU'))
        el = before.nextElementSibling as HTMLElement
        gpus.set(figure.index, el)
      }
      before = el
      el.querySelector('.gauge-title')!.textContent = figure.label
      // The driver's words: only ever text.
      el.querySelector('.gauge-name')!.textContent = shortName(figure.name)
      fill(el, figure.label, figure, machine, 'gpu', figure.temp, figure.index, figure.name)
      el.toggleAttribute('data-plain', !figure.level)
    }
  }
  draw(null)
  return draw
}
