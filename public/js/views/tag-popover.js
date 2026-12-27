// "Теги" popover (GitHub Issues / Linear style): search box, checkable list with counts,
// keyboard navigation, reset, close on outside click. Changes are applied once, on close,
// so picking three tags costs one API request instead of three.
import { esc } from '../dom.js'
import { MAX_FILTER_TAGS, orderForPopover, toggleTag } from '../tag-filter.js'
import { attachPopover, claimPopover, isAnchorPress, releasePopover } from './popover-core.js'

const POPOVER_WIDTH = 300
const MAX_HEIGHT = 420
const CLICK_WAIT_MS = 500
/** Outside targets that have their own click action: let that click land before applying. */
const ACTIONABLE = 'a[href], button, input, select, textarea, label, [data-tag]'

/** Same tags in any order count as "no change" (avoids a request that returns the same list). */
export function sameTagSet(a, b) {
  return a.length === b.length && a.every((t) => b.includes(t))
}

/**
 * @param {{ anchor: HTMLElement, allTags: {name: string, count: number}[], selected: string[],
 *           onChange?: (tags: string[]) => void, onApply: (tags: string[]) => void, onClose?: () => void }} options
 * @returns {{ close: (opts?: { apply?: boolean, focusAnchor?: boolean, revert?: boolean }) => void }}
 */
export function openTagPopover({ anchor, allTags, selected, onChange = () => {}, onApply, onClose = () => {} }) {
  const initial = [...selected]
  let current = [...selected]
  let query = ''
  let active = 0
  let options = []
  let closed = false

  const pop = document.createElement('div')
  pop.className = 'popover tag-popover'
  pop.setAttribute('role', 'dialog')
  pop.setAttribute('aria-label', 'Фільтр за тегами')
  pop.innerHTML = `
    <div class="tp-search">
      <svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3 3"/></svg>
      <input type="text" class="tp-input" name="tag-search" placeholder="Знайти тег…" autocomplete="off" spellcheck="false"
        role="combobox" aria-expanded="true" aria-controls="tp-list" aria-autocomplete="list" aria-label="Знайти тег">
    </div>
    <ul class="pop-list tp-list" id="tp-list" role="listbox" aria-multiselectable="true" aria-label="Теги" tabindex="-1"></ul>
    <div class="tp-foot"><span class="tp-status" aria-live="polite"></span><button type="button" class="tp-reset">Скинути</button></div>`
  document.body.append(pop)
  const input = pop.querySelector('.tp-input')
  const list = pop.querySelector('.tp-list')
  const status = pop.querySelector('.tp-status')
  const reset = pop.querySelector('.tp-reset')

  const changed = () => !sameTagSet(current, initial)
  const handle = { close }
  // Esc / Ctrl+K work wherever focus is (even after clicking the footer); Ctrl+K applies, the palette opens on top.
  const detach = attachPopover({
    pop,
    anchor,
    size: () => ({ width: POPOVER_WIDTH, maxHeight: MAX_HEIGHT }),
    onOutside,
    onEscape: () => close({ focusAnchor: true }),
    onModalShortcut: () => close(),
  })

  function paint() {
    options = orderForPopover(allTags, current, query)
    active = Math.min(active, Math.max(options.length - 1, 0))
    const full = current.length >= MAX_FILTER_TAGS
    list.innerHTML = options.length
      ? options.map((t, i) => {
        const disabled = full && !t.selected
        return `<li role="option" id="tp-opt-${i}" data-tag="${esc(t.name)}" aria-selected="${t.selected}"${disabled ? ' aria-disabled="true"' : ''} class="${i === active ? 'is-active' : ''}">
          <span class="tp-check" aria-hidden="true"></span><span class="tp-name">#${esc(t.name)}</span><span class="tp-count">${t.count ?? ''}</span></li>`
      }).join('')
      : '<li class="tp-empty" role="presentation">Тег не знайдено</li>'
    input.setAttribute('aria-activedescendant', options.length ? `tp-opt-${active}` : '')
    status.textContent = full ? `Максимум ${MAX_FILTER_TAGS} тегів` : current.length ? `Вибрано: ${current.length} з ${MAX_FILTER_TAGS}` : 'Усі записи мають містити вибрані теги'
    reset.hidden = current.length === 0
    list.querySelector('.is-active')?.scrollIntoView({ block: 'nearest' })
  }

  function toggle(name) {
    const next = toggleTag(current, name)
    if (next === current) return // at the limit: nothing to add
    current = next
    // Selected tags move to the top: keep the highlight on the tag that was just toggled,
    // so a second Enter undoes the first instead of hitting whatever slid into the old slot.
    const reordered = orderForPopover(allTags, current, query)
    active = Math.max(0, reordered.findIndex((t) => t.name === name))
    onChange(current)
    paint()
  }

  /** revert=false keeps the pending selection visible to the page (a deferred apply follows). */
  function close({ apply = true, focusAnchor = false, revert = !apply } = {}) {
    if (closed) return
    closed = true
    detach()
    pop.remove()
    releasePopover(handle)
    if (focusAnchor) anchor.focus()
    onClose()
    if (apply && changed()) onApply(current)
    else if (revert) onChange(initial)
  }

  function onOutside(event) {
    if (!event.target.closest?.(ACTIONABLE)) { close(); return }
    // A chip ×, a tag in a row, an entry link, the search button…: close now but apply only after
    // that click has run — otherwise our re-render would swallow it (the old "second click" bug).
    const urlAtPointerDown = location.pathname + location.search
    close({ apply: false, revert: false })
    let timer = 0
    const finish = (clickEvent) => {
      clearTimeout(timer)
      document.removeEventListener('click', finish)
      const navigatingAway = clickEvent && !clickEvent.defaultPrevented && clickEvent.target.closest?.('a[href]')
      const alreadyHandled = location.pathname + location.search !== urlAtPointerDown // e.g. the chip × applied pending tags itself
      if (!navigatingAway && !alreadyHandled && changed()) onApply(current)
    }
    document.addEventListener('click', finish) // bubble phase: after the target's own handlers
    timer = setTimeout(() => finish(null), CLICK_WAIT_MS) // pointer moved away, no click fired
  }

  input.addEventListener('input', () => { query = input.value; active = 0; paint() })
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') { event.preventDefault(); active = Math.min(active + 1, options.length - 1); paint() }
    else if (event.key === 'ArrowUp') { event.preventDefault(); active = Math.max(active - 1, 0); paint() }
    else if (event.key === 'Enter') { event.preventDefault(); if (options[active]) toggle(options[active].name) }
  })
  // Keep focus inside unless the user clicks the input or a button (so footer clicks don't blur everything).
  pop.addEventListener('pointerdown', (event) => { if (!event.target.closest('input, button')) event.preventDefault() })
  // Tab moves input → «Скинути»; tabbing (or Shift+Tab) out of the popover closes and applies it.
  pop.addEventListener('focusout', (event) => {
    if (event.relatedTarget && pop.contains(event.relatedTarget)) return
    if (isAnchorPress(anchor, event.relatedTarget)) return // the trigger's own click closes (and applies) it
    if (event.relatedTarget) close()
    else queueMicrotask(() => { if (!closed && !pop.contains(document.activeElement) && !isAnchorPress(anchor)) close() })
  })
  list.addEventListener('click', (event) => {
    const option = event.target.closest('[role="option"]')
    if (!option || option.getAttribute('aria-disabled') === 'true') return
    toggle(option.dataset.tag)
  })
  reset.addEventListener('click', () => { current = []; active = 0; onChange(current); paint(); input.focus() })

  claimPopover(handle) // closes an open single-select filter, if any
  paint()
  input.focus()
  return handle
}
