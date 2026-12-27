// One dropdown look for the whole site: every native <select> (admin forms, audit filters, roles, the tools)
// gets the filter-bar trigger + listbox popover. The <select> itself stays in the form, hidden: `name`,
// FormData, `form.elements.x.value`, `change` / `input` listeners and dirty tracking keep working untouched.
// DOM nodes + textContent only (strict CSP, no markup strings).
import { openSelectPopover } from './select-popover.js'

const SVG_NS = 'http://www.w3.org/2000/svg'
const FIELD_MAX_WIDTH = 480
const enhanced = new WeakMap() // <select> → { trigger, sync }

function chevron(doc) {
  const svg = doc.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('class', 'icon chevron') // same glyph and stroke as the filter bar's CHEVRON
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('aria-hidden', 'true')
  const path = doc.createElementNS(SVG_NS, 'path')
  path.setAttribute('d', 'm4.5 6.5 3.5 3.5 3.5-3.5')
  svg.append(path)
  return svg
}

/**
 * Pure: the field's name for screen readers — its aria-label, else its <label>'s own text (not the options').
 * `labels` must be read BEFORE the trigger goes in: a wrapping <label> then labels the button, not the <select>.
 */
export function fieldName(select, labels = [...(select.labels ?? [])]) {
  const own = select.getAttribute('aria-label')
  if (own) return own
  const label = labels[0]
  if (!label) return ''
  return [...label.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' ').replace(/\s+/g, ' ').trim()
}

/** Pure: <select> options → popover options. */
export function optionsOf(select) {
  return [...select.options].map((o) => ({ value: o.value, label: o.textContent.trim(), disabled: o.disabled }))
}

/** Re-renders the trigger whenever the value changes — also for `select.value = …` / `selectedIndex = …` in code. */
function watchValue(select, sync) {
  for (const key of ['value', 'selectedIndex']) {
    const proto = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(select), key)
    if (!proto?.set) continue
    Object.defineProperty(select, key, {
      configurable: true,
      get() { return proto.get.call(this) },
      set(next) { proto.set.call(this, next); sync() },
    })
  }
}

/** Upgrades one <select>. Idempotent; multi-selects and list boxes (size > 1) stay native. Returns the trigger. */
export function enhanceSelect(select) {
  if (enhanced.has(select)) return enhanced.get(select).trigger
  if (select.multiple || select.size > 1) return null
  const doc = select.ownerDocument
  const labels = [...(select.labels ?? [])] // before the trigger is inserted (see fieldName)
  const name = () => fieldName(select, labels)
  const trigger = doc.createElement('button')
  trigger.type = 'button'
  trigger.className = 'fb-btn select-trigger'
  trigger.setAttribute('aria-haspopup', 'listbox')
  trigger.setAttribute('aria-expanded', 'false')
  const text = doc.createElement('span')
  text.className = 'fb-btn-label'
  trigger.append(text, chevron(doc))

  let popover = null
  const sync = () => {
    const option = select.options[select.selectedIndex]
    text.textContent = option ? option.textContent.trim() : ''
    trigger.disabled = select.disabled
    trigger.setAttribute('aria-label', [name(), text.textContent].filter(Boolean).join(': '))
    const invalid = select.getAttribute('aria-invalid')
    if (invalid) trigger.setAttribute('aria-invalid', invalid)
    else trigger.removeAttribute('aria-invalid')
    if (popover && (!trigger.isConnected || select.disabled)) popover.close()
  }

  function choose(value) {
    if (select.value === value) return
    select.value = value
    select.dispatchEvent(new Event('input', { bubbles: true }))
    select.dispatchEvent(new Event('change', { bubbles: true }))
  }

  function open() {
    if (select.disabled) return
    popover = openSelectPopover({
      anchor: trigger,
      label: name() || 'Вибір',
      options: optionsOf(select),
      value: select.value,
      maxWidth: FIELD_MAX_WIDTH,
      related: labels, // a press on the label toggles like the trigger (not an outside click)
      onSelect: choose,
      onClose: () => { popover = null },
    })
  }
  /** Click on the trigger (or its <label>): open ↔ close. */
  const toggle = () => { if (popover) popover.close(); else open() }

  trigger.addEventListener('click', toggle)
  trigger.addEventListener('keydown', (event) => {
    if (popover || !['ArrowDown', 'ArrowUp'].includes(event.key)) return
    event.preventDefault() // ↓ / ↑ on a closed field opens it, like a native <select>
    open()
  })
  for (const label of labels) {
    label.addEventListener('click', (event) => {
      if (trigger.contains(event.target)) return // the button handles its own clicks
      event.preventDefault() // the hidden <select> can't take the click: route it to the trigger
      trigger.focus()
      toggle()
    })
  }

  select.classList.add('select-native')
  select.tabIndex = -1
  select.setAttribute('aria-hidden', 'true')
  select.before(trigger)
  select.focus = (options) => trigger.focus(options) // code that focuses a field (validation errors) lands on the trigger
  select.addEventListener('change', sync)
  select.form?.addEventListener('reset', () => setTimeout(sync))
  watchValue(select, sync)
  new MutationObserver(sync).observe(select, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['disabled', 'aria-invalid', 'aria-label', 'selected'] })
  enhanced.set(select, { trigger, sync })
  sync()
  return trigger
}

/** Upgrades every <select> under `root` now and whenever views render new ones. Returns `stop()`. */
export function enhanceSelects(root) {
  const scan = (node) => {
    if (node.nodeType !== 1) return
    if (node.tagName === 'SELECT') enhanceSelect(node)
    else node.querySelectorAll?.('select').forEach(enhanceSelect)
  }
  scan(root)
  const observer = new MutationObserver((records) => records.forEach((r) => r.addedNodes.forEach(scan)))
  observer.observe(root, { childList: true, subtree: true })
  return () => observer.disconnect()
}
