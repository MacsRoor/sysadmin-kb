// Shared plumbing for the filter-bar popovers (tags + single-selects):
// only one open at a time, placement inside the viewport, outside clicks and global shortcuts.
export const VIEWPORT_GAP = 8
const ANCHOR_GAP = 6
const MIN_HEIGHT = 140

let openHandle = null
let pressedAnchor = null // the trigger of the open popover while a pointer press on it is in flight

/**
 * True while the user is pressing (pointerdown → click) the open popover's own trigger, or when focus moves onto it.
 * Focus-loss handlers must NOT close then: the trigger's click toggles the popover closed itself.
 * (Closing on that focusout made the click see "closed" and reopen it — the repeat-click bug.)
 */
export function isAnchorPress(anchor, relatedTarget = null) {
  return pressedAnchor === anchor || Boolean(relatedTarget && anchor.contains(relatedTarget))
}

/** Pure part of the press tracking (exported for tests): the pressed trigger or null. `related` = e.g. the field's <label>. */
export function pressTarget(anchor, target, related = []) {
  return target && [anchor, ...related].some((el) => el.contains(target)) ? anchor : null
}

// A press ends after its click (touch moves focus only at click time, so pointerup would be too early);
// the timer covers a press that never clicks (dragged away).
let pressTimer = 0
function endPress() { clearTimeout(pressTimer); pressTimer = setTimeout(() => { pressedAnchor = null }, 0) }
if (typeof document !== 'undefined') {
  document.addEventListener('click', endPress, true)
  document.addEventListener('pointercancel', endPress, true)
}

/** Registers a freshly opened popover; whichever one was open before is closed first. */
export function claimPopover(handle) {
  const previous = openHandle
  openHandle = handle
  if (previous && previous !== handle) previous.close()
}

export function releasePopover(handle) {
  if (openHandle === handle) openHandle = null
}

/** Closes the open popover, if any (route change, page cleanup). */
export function closeOpenPopover(options) {
  openHandle?.close(options)
}

const isTyping = (target) => Boolean(target?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName))

/** Ctrl/⌘+K — and "/" or "?" outside text fields — open a modal on top: popovers close first. */
export function opensModal(event) {
  if ((event.ctrlKey || event.metaKey) && event.key?.toLowerCase() === 'k') return true
  if (event.ctrlKey || event.metaKey || event.altKey) return false
  return (event.key === '/' || event.key === '?') && !isTyping(event.target)
}

/** Pure: where a popover of `width` goes under `rect` so it never leaves the viewport (right or bottom). */
export function computePlacement(rect, viewportWidth, viewportHeight, { width, maxHeight }) {
  const w = Math.min(width, viewportWidth - VIEWPORT_GAP * 2)
  const left = Math.min(Math.max(rect.left, VIEWPORT_GAP), viewportWidth - w - VIEWPORT_GAP)
  const top = rect.bottom + ANCHOR_GAP
  const available = viewportHeight - top - VIEWPORT_GAP
  return { left, top, width: w, maxHeight: Math.max(MIN_HEIGHT, Math.min(maxHeight, available)) }
}

/**
 * Wires a popover element to the page: positions it under `anchor` (and follows scroll/resize),
 * reports pointerdowns outside it, Esc and modal shortcuts. Returns `detach()`.
 * @param {{ pop: HTMLElement, anchor: HTMLElement, size: () => { width: number, maxHeight: number },
 *           onOutside: (event: PointerEvent) => void, onEscape: () => void, onModalShortcut: () => void,
 *           related?: HTMLElement[] }} options — `related` elements (a field's <label>) toggle like the anchor, they are not "outside"
 */
export function attachPopover({ pop, anchor, related = [], size, onOutside, onEscape, onModalShortcut }) {
  const place = () => {
    const p = computePlacement(anchor.getBoundingClientRect(), document.documentElement.clientWidth, window.innerHeight, size())
    Object.assign(pop.style, { left: `${p.left}px`, top: `${p.top}px`, width: `${p.width}px`, maxHeight: `${p.maxHeight}px` })
  }
  const outside = (event) => {
    pressedAnchor = pressTarget(anchor, event.target, related)
    if (pressedAnchor) { clearTimeout(pressTimer); pressTimer = setTimeout(() => { pressedAnchor = null }, 1500) }
    else if (!pop.contains(event.target)) onOutside(event)
  }
  const keys = (event) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onEscape() }
    else if (opensModal(event)) onModalShortcut() // the palette / help still opens: we don't stop the event
  }
  document.addEventListener('pointerdown', outside, true)
  document.addEventListener('keydown', keys, true)
  window.addEventListener('resize', place)
  window.addEventListener('scroll', place, true) // the filter bar scrolls sideways on phones
  anchor.setAttribute('aria-expanded', 'true')
  place()
  return function detach() {
    document.removeEventListener('pointerdown', outside, true)
    document.removeEventListener('keydown', keys, true)
    window.removeEventListener('resize', place)
    window.removeEventListener('scroll', place, true)
    anchor.setAttribute('aria-expanded', 'false')
  }
}
