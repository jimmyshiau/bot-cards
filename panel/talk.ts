// Draws one agent's messages in a box that scrolls by itself. Every word goes in as text, never as HTML.
// Based on Fleet Flow's talk.js by ClayGao (MIT).
import type { TalkEntry, TalkView } from '../src/protocol'
import { blocksOf, mergeEntries, piecesOf, type Block } from '../src/talk'

const NEAR_END = 24

function el(tag: string, cls: string, text = ''): HTMLElement {
  const node = document.createElement(tag)
  node.className = cls
  node.textContent = text
  return node
}

function drawBlock(block: Block): HTMLElement {
  if ('tools' in block) return el('div', 'talk-tools', block.tools)
  const box = el('div', `talk-msg${block.who ? ' other' : ''}`)
  if (block.who) box.append(el('div', 'talk-who', block.who))
  const text = el('div', 'talk-text')
  for (const piece of piecesOf(block.text)) {
    const node = el(piece.block ? 'pre' : piece.code ? 'code' : piece.bold ? 'strong' : 'span', '', piece.text)
    text.append(node)
  }
  box.append(text)
  return box
}

export type TalkBox = ReturnType<typeof createTalkBox>

export function createTalkBox(label: string) {
  const root = el('div', 'talk')
  const older = el('div', 'talk-note', 'Older messages are in the chat')
  const list = el('div', 'talk-list')
  const note = el('div', 'talk-note', 'Reading…')
  older.hidden = true
  root.tabIndex = 0
  root.setAttribute('role', 'log')
  root.setAttribute('aria-live', 'off')
  root.setAttribute('aria-label', label)
  root.append(older, list, note)

  let entries: TalkEntry[] = []
  let drawn: string[] = []
  let waiting: (() => void) | null = null
  /** At the newest message, and staying there; otherwise the place the reader scrolled to. */
  let follow = true
  let top = 0

  const look = () => {
    if (!root.isConnected || !root.clientHeight) return
    top = root.scrollTop
    follow = root.scrollHeight - top - root.clientHeight < NEAR_END
  }
  const settle = () => {
    root.scrollTop = follow ? root.scrollHeight : top
  }
  root.addEventListener('scroll', look, { passive: true })
  const sizes = new ResizeObserver(() => follow && settle())
  sizes.observe(root)

  const selecting = () => {
    const s = getSelection()
    return !!s && !s.isCollapsed && root.contains(s.anchorNode)
  }

  /** Changes the box now, or once the reader's text selection in it is gone. */
  function change(fn: () => void): void {
    if (selecting()) {
      waiting = fn
      return
    }
    waiting = null
    look()
    fn()
    settle()
  }
  const unselected = () => waiting && !selecting() && change(waiting)
  document.addEventListener('selectionchange', unselected)

  const say = (text: string, bad = false) => {
    note.textContent = text
    note.hidden = !text
    note.classList.toggle('bad', bad)
  }

  return {
    el: root,
    show(view: TalkView): void {
      change(() => {
        entries = mergeEntries(entries, view.entries)
        const blocks = blocksOf(entries)
        const next = blocks.map((b) => JSON.stringify(b))
        let keep = 0
        while (keep < drawn.length && drawn[keep] === next[keep]) keep++
        while (list.childNodes.length > keep) list.lastChild!.remove()
        list.append(...blocks.slice(keep).map(drawBlock))
        drawn = next
        older.hidden = !view.older
        say(blocks.length ? '' : 'No messages yet')
      })
    },
    fail(text: string): void {
      change(() => say(text, true))
    },
    /** Before and after the card around it is redrawn: moving the box would lose its place. */
    leave: look,
    back: settle,
    close(): void {
      sizes.disconnect()
      document.removeEventListener('selectionchange', unselected)
    }
  }
}
