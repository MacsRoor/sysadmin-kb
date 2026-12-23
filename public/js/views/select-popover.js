// Single-select filter popover (type, severity, section, sort): same look as the «Теги» popover,
// no search — a click, Enter or Space applies the value and closes the menu.
import { esc } from '../dom.js'
import { attachPopover, claimPopover, releasePopover } from './popover-core.js'

const MIN_WIDTH = 190
const MAX_WIDTH = 280
const MAX_HEIGHT = 360
const CHECK = '<svg class="sp-check" viewBox="0 0 16 16" aria-hidden="true"><path d="m3.5 8.5 3 3 6-7"/></svg>'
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

/** Pure: the listbox rows. `options` = [{ value, label, dot? }]. */
export function renderOptions(options, value, active, idPrefix) {
  return options.map((o, i) => `<li role="option" id="${idPrefix}-${i}" data-index="${i}" aria-selected="${o.value === value}"${i === active ? ' class="is-active"' : ''}>
    ${dotHtml(o.dot)}<span class="sp-label">${esc(o.label)}</span>${CHECK}</li>`).join('')
}

/**
 * @param {{ anchor: HTMLElement, label: string, options: {value: string, label: string, dot?: string}[],
 *           value: string, onSelect: (value: string) => void, onClose?: () => void }} options
 * @returns {{ close: (opts?: { focusAnchor?: boolean }) => void }}
 */
export function openSelectPopover({ anchor, label, options, value, onSelect, onClose = () => {} }) {
  const idPrefix = `sp-${++instances}`
  let active = Math.max(0, options.findIndex((o) => o.value === value))
  let closed = false

  const pop = document.createElement('div')
  pop.className = 'popover select-popover'
  pop.innerHTML = `<ul class="pop-list" id="${idPrefix}" role="listbox" tabindex="0" aria-label="${esc(label)}">${renderOptions(options, value, active, idPrefix)}</ul>`
  document.body.append(pop)
  const list = pop.querySelector('.pop-list')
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
    size: () => ({ width: Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, anchor.offsetWidth)), maxHeight: MAX_HEIGHT }),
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
    if (!option) return
    close({ focusAnchor: true })
    if (option.value !== value) onSelect(option.value)
  }

  list.addEventListener('keydown', (event) => {
    if (event.key === 'Tab') { close({ focusAnchor: true }); return } // Tab continues from the trigger
    const action = listKeyAction(event.key, active, options.length)
    if (!action) return
    event.preventDefault()
    if (action.type === 'move') setActive(action.index)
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
    if (!pop.contains(event.relatedTarget)) close() // focus went elsewhere (another window, a click…)
  })

  claimPopover(handle) // closes the «Теги» popover or another select, if one is open
  setActive(active)
  list.focus({ preventScroll: true })
  return handle
}
