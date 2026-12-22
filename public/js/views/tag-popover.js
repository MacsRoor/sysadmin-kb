// "Теги" popover (GitHub Issues / Linear style): search box, checkable list with counts,
// keyboard navigation, reset, close on outside click. Changes are applied once, on close,
// so picking three tags costs one API request instead of three.
import { esc } from '../dom.js'
import { MAX_FILTER_TAGS, orderForPopover, toggleTag } from '../tag-filter.js'

const VIEWPORT_GAP = 8
const POPOVER_WIDTH = 300
const MAX_HEIGHT = 420

/**
 * @param {{ anchor: HTMLElement, allTags: {name: string, count: number}[], selected: string[],
 *           onChange?: (tags: string[]) => void, onApply: (tags: string[]) => void, onClose?: () => void }} options
 * @returns {{ close: (opts?: { apply?: boolean, focusAnchor?: boolean }) => void }}
 */
export function openTagPopover({ anchor, allTags, selected, onChange = () => {}, onApply, onClose = () => {} }) {
  const initial = [...selected]
  let current = [...selected]
  let query = ''
  let active = 0
  let options = []
  let closed = false

  const pop = document.createElement('div')
  pop.className = 'tag-popover'
  pop.setAttribute('role', 'dialog')
  pop.setAttribute('aria-label', 'Фільтр за тегами')
  pop.innerHTML = `
    <div class="tp-search">
      <svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3 3"/></svg>
      <input type="text" class="tp-input" placeholder="Знайти тег…" autocomplete="off" spellcheck="false"
        role="combobox" aria-expanded="true" aria-controls="tp-list" aria-autocomplete="list" aria-label="Знайти тег">
    </div>
    <ul class="tp-list" id="tp-list" role="listbox" aria-multiselectable="true" aria-label="Теги"></ul>
    <div class="tp-foot"><span class="tp-status" aria-live="polite"></span><button type="button" class="tp-reset">Скинути</button></div>`
  document.body.append(pop)
  const input = pop.querySelector('.tp-input')
  const list = pop.querySelector('.tp-list')
  const status = pop.querySelector('.tp-status')
  const reset = pop.querySelector('.tp-reset')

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

  function position() {
    const rect = anchor.getBoundingClientRect()
    const vw = document.documentElement.clientWidth
    const width = Math.min(POPOVER_WIDTH, vw - VIEWPORT_GAP * 2)
    const left = Math.min(Math.max(rect.left, VIEWPORT_GAP), vw - width - VIEWPORT_GAP)
    const top = rect.bottom + 6
    pop.style.width = `${width}px`
    pop.style.left = `${left}px`
    pop.style.top = `${top}px`
    pop.style.maxHeight = `${Math.min(MAX_HEIGHT, Math.max(220, window.innerHeight - top - 12))}px`
  }

  function toggle(name) {
    const next = toggleTag(current, name)
    if (next === current) return // at the limit: nothing to add
    current = next
    onChange(current)
    paint()
  }

  function close({ apply = true, focusAnchor = false } = {}) {
    if (closed) return
    closed = true
    document.removeEventListener('pointerdown', onOutside, true)
    window.removeEventListener('resize', position)
    window.removeEventListener('scroll', position, true)
    pop.remove()
    anchor.setAttribute('aria-expanded', 'false')
    if (focusAnchor) anchor.focus()
    onClose()
    const changed = current.length !== initial.length || current.some((t, i) => t !== initial[i])
    if (apply && changed) onApply(current)
    else if (!apply) onChange(initial)
  }

  function onOutside(event) {
    if (!pop.contains(event.target) && !anchor.contains(event.target)) close()
  }

  input.addEventListener('input', () => { query = input.value; active = 0; paint() })
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') { event.preventDefault(); active = Math.min(active + 1, options.length - 1); paint() }
    else if (event.key === 'ArrowUp') { event.preventDefault(); active = Math.max(active - 1, 0); paint() }
    else if (event.key === 'Enter') { event.preventDefault(); if (options[active]) toggle(options[active].name) }
    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close({ focusAnchor: true }) }
    else if (event.key === 'Tab') close()
  })
  list.addEventListener('pointerdown', (event) => event.preventDefault()) // keep focus in the search box
  list.addEventListener('click', (event) => {
    const option = event.target.closest('[role="option"]')
    if (!option || option.getAttribute('aria-disabled') === 'true') return
    active = options.findIndex((t) => t.name === option.dataset.tag)
    toggle(option.dataset.tag)
  })
  reset.addEventListener('click', () => { current = []; onChange(current); paint(); input.focus() })
  document.addEventListener('pointerdown', onOutside, true)
  window.addEventListener('resize', position)
  window.addEventListener('scroll', position, true)

  anchor.setAttribute('aria-expanded', 'true')
  paint()
  position()
  input.focus()
  return { close }
}
