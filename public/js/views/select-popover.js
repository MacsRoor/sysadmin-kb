// Single-select filter popover (type, severity, section, sort): same look as the «Теги» popover,
// no search — a click, Enter or Space applies the value and closes the menu.
import { esc } from '../dom.js' // dotHtml only: the filter-bar trigger is still a template
import { attachPopover, claimPopover, isAnchorPress, releasePopover } from './popover-core.js'

const MIN_WIDTH = 190
const MAX_WIDTH = 280
const MAX_HEIGHT = 360
let instances = 0

/** Pure: keyboard → action for the open list. `null` = let the key through. */
export function listKeyAction(key, active, count) {
  if (!count) return null
  switch (key) {
    case 'ArrowDown': return { type: 'move', index: Math.min(active + 1, count - 1) }
    case 'ArrowUp': return { type: 'move', index: Math.max(active - 1, 0) }
    case 'Home': case 'PageUp': return { type: 'move', index: 0 }
    case 'End': case 'PageDown': return { type: 'move', index: count - 1 }
    case 'Enter': case ' ': return { type: 'choose', index: active }
    default: return null
  }
}

/** A severity-style coloured dot; `dot: 'any'` is the hollow "no level" marker. */
export const dotHtml = (dot) => (dot ? `<span class="sev-dot sev-${esc(dot)}" aria-hidden="true"></span>` : '')

const SVG_NS = 'http://www.w3.org/2000/svg'

/** The ✓ mark of the chosen row (DOM, no markup strings). */
function checkNode(doc) {
  const svg = doc.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('class', 'sp-check')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('aria-hidden', 'true')
  const path = doc.createElementNS(SVG_NS, 'path')
  path.setAttribute('d', 'm3.5 8.5 3 3 6-7')
  svg.append(path)
  return svg
}

/**
 * Pure (given a document): the listbox rows as DOM nodes; labels only ever go through textContent.
 * `options` = [{ value, label, dot?, disabled? }].
 */
export function buildOptions(doc, options, value, active, idPrefix) {
  return options.map((o, i) => {
    const li = doc.createElement('li')
    li.setAttribute('role', 'option')
    li.id = `${idPrefix}-${i}`
    li.dataset.index = String(i)
    li.setAttribute('aria-selected', String(o.value === value))
    if (o.disabled) li.setAttribute('aria-disabled', 'true')
    if (i === active) li.className = 'is-active'
    if (o.dot) {
      const dot = doc.createElement('span')
      dot.className = `sev-dot sev-${o.dot}`
      dot.setAttribute('aria-hidden', 'true')
      li.append(dot)
    }
    const label = doc.createElement('span')
    label.className = 'sp-label'
    label.textContent = o.label
    li.append(label, checkNode(doc))
    return li
  })
}

/** First enabled row at or after `index` going `step` (±1); stays put when there is none. */
export function nextEnabled(options, index, step) {
  for (let i = index; i >= 0 && i < options.length; i += step) if (!options[i].disabled) return i
  return null
}

/**
 * @param {{ anchor: HTMLElement, label: string, options: {value: string, label: string, dot?: string, disabled?: boolean}[],
 *           value: string, onSelect: (value: string) => void, onClose?: () => void, maxWidth?: number, related?: HTMLElement[] }} options
 * @returns {{ close: (opts?: { focusAnchor?: boolean }) => void }}
 */
export function openSelectPopover({ anchor, label, options, value, onSelect, onClose = () => {}, maxWidth = MAX_WIDTH, related = [] }) {
  const doc = anchor.ownerDocument
  const idPrefix = `sp-${++instances}`
  let active = Math.max(0, options.findIndex((o) => o.value === value))
  let closed = false

  const pop = doc.createElement('div')
  pop.className = 'popover select-popover'
  const list = doc.createElement('ul')
  list.className = 'pop-list'
  list.id = idPrefix
  list.setAttribute('role', 'listbox')
  list.tabIndex = 0
  list.setAttribute('aria-label', label)
  list.append(...buildOptions(doc, options, value, active, idPrefix))
  pop.append(list)
  doc.body.append(pop)
  anchor.setAttribute('aria-controls', idPrefix)

  function setActive(index) {
    active = index
    list.querySelectorAll('[role="option"]').forEach((li, i) => li.classList.toggle('is-active', i === index))
    list.setAttribute('aria-activedescendant', `${idPrefix}-${index}`)
    list.children[index]?.scrollIntoView({ block: 'nearest' })
  }

  const handle = { close }
  const detach = attachPopover({
    pop,
    anchor,
    related,
    size: () => ({ width: Math.min(maxWidth, Math.max(MIN_WIDTH, anchor.offsetWidth)), maxHeight: MAX_HEIGHT }),
    onOutside: () => close(), // nothing pending here, so the click that closed us lands as usual
    onEscape: () => close({ focusAnchor: true }),
    onModalShortcut: () => close(),
  })

  function close({ focusAnchor = false } = {}) {
    if (closed) return
    closed = true
    detach()
    pop.remove()
    anchor.removeAttribute('aria-controls')
    releasePopover(handle)
    if (focusAnchor) anchor.focus()
    onClose()
  }

  function choose(index) {
    const option = options[index]
    if (!option || option.disabled) return
    close({ focusAnchor: true })
    if (option.value !== value) onSelect(option.value)
  }

  list.addEventListener('keydown', (event) => {
    if (event.key === 'Tab') { close({ focusAnchor: true }); return } // Tab continues from the trigger
    const action = listKeyAction(event.key, active, options.length)
    if (!action) return
    event.preventDefault()
    if (action.type === 'move') {
      const step = action.index >= active ? 1 : -1
      const index = nextEnabled(options, action.index, step) ?? nextEnabled(options, action.index, -step)
      if (index !== null) setActive(index)
    }
    else choose(action.index)
  })
  list.addEventListener('pointermove', (event) => {
    const li = event.target.closest('[role="option"]')
    if (li && Number(li.dataset.index) !== active) setActive(Number(li.dataset.index))
  })
  list.addEventListener('click', (event) => {
    const li = event.target.closest('[role="option"]')
    if (li) choose(Number(li.dataset.index))
  })
  pop.addEventListener('pointerdown', (event) => event.preventDefault()) // keep focus on the list
  list.addEventListener('focusout', (event) => {
    if (pop.contains(event.relatedTarget)) return
    if (isAnchorPress(anchor, event.relatedTarget)) return // a press on our own trigger: its click toggles us closed
    close() // focus went elsewhere (another window, a click…)
  })

  claimPopover(handle) // closes the «Теги» popover or another select, if one is open
  setActive(active)
  list.focus({ preventScroll: true })
  return handle
}
