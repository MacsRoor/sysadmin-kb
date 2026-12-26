// Library view: one-line filter bar (section · type · severity · tags · sort popovers · list/grid) + dense entry list.
// Search lives only in the header (Ctrl K); a ?q= coming from it is shown here as a removable chip.
import { api } from '../api.js'
import { $, esc, hasSearchableTerm, KIND_LABEL, MIN_SEARCH_TERM, plural, SEVERITIES, SEVERITY_LABEL, store, toast } from '../dom.js'
import { MAX_FILTER_TAGS, parseTagList, serializeTags, toggleTag } from '../tag-filter.js'
import { entryItem } from './entry-item.js'
import { isOfflineError, offlineNoticeHtml } from '../offline.js'
import { closeOpenPopover } from './popover-core.js'
import { dotHtml, openSelectPopover } from './select-popover.js'
import { openTagPopover, sameTagSet } from './tag-popover.js'

const PAGE_SIZE = 25
// After a filter change re-renders the page, put keyboard focus back on that filter's button ('tags' or a select name).
let refocusFilter = ''
// Clicking another filter while «Теги» has a pending selection: the tags apply first, then that filter opens.
let reopenFilter = ''
// The filter bar scrolls sideways on phones; keep its position across the re-render a filter change causes.
let filterBarScroll = null
// A tag change scrolls the bar so «Теги» + its chips are in view.
let revealTags = false
const FILTER_KEYS = ['q', 'section', 'tag', 'kind', 'severity', 'sort']
const VIEW_KEY = 'kb.view'
const SORTS = [['recent', 'Нові спершу'], ['severity', 'За критичністю'], ['title', 'За назвою']]

function stateFromQuery(query) {
  return Object.fromEntries(FILTER_KEYS.map((key) => [key, query.get(key) ?? '']))
}

const MAX_QUERY = 100

/**
 * Drops filter values the API would reject (400) or that can only match nothing (unknown section),
 * so a hand-edited or stale URL never costs a Worker request + D1 read. Pure: returns a new object.
 */
export function sanitizeFilters(state, sectionIds) {
  return {
    q: state.q ? state.q.trim().slice(0, MAX_QUERY) : '',
    section: state.section && sectionIds.includes(state.section) ? state.section : '',
    tag: serializeTags(parseTagList(state.tag)), // "a,b" — deduped, valid, ≤ 5 (AND filter)
    kind: Object.hasOwn(KIND_LABEL, state.kind) ? state.kind : '',
    severity: SEVERITIES.includes(state.severity) ? state.severity : '',
    sort: SORTS.some(([value]) => value === state.sort) ? state.sort : '',
  }
}

function toHash(state) {
  const params = new URLSearchParams()
  for (const key of FILTER_KEYS) if (state[key] && !(key === 'sort' && state[key] === 'recent')) params.set(key, state[key])
  const text = params.toString()
  return text ? `#/?${text}` : '#/'
}

const CHEVRON = '<svg class="icon chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="m4.5 6.5 3.5 3.5 3.5-3.5"/></svg>'

/**
 * Single-select filters, described once: the bar renders a button per filter and the popover lists `options`.
 * `placeholder` is the button text while the default ("no filter") value is chosen.
 */
function selectFilters(state, meta) {
  return {
    section: { label: 'Розділ', placeholder: 'Усі розділи', extraClass: 'fb-section', defaultValue: '',
      options: [{ value: '', label: 'Усі розділи' }, ...meta.sections.map((s) => ({ value: s.id, label: s.title }))] },
    kind: { label: 'Тип', placeholder: 'Усі типи', defaultValue: '',
      options: [{ value: '', label: 'Усі типи' }, ...Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label }))] },
    severity: { label: 'Критичність', placeholder: 'Критичність', defaultValue: '',
      options: [{ value: '', label: 'Будь-яка', dot: 'any' }, ...SEVERITIES.map((s) => ({ value: s, label: SEVERITY_LABEL[s], dot: s }))] },
    sort: { label: 'Сортування', defaultValue: 'recent',
      options: SORTS.map(([value, label]) => ({ value, label: value === 'recent' && state.q ? 'Релевантність' : label })) },
  }
}

const filterValue = (state, name, filter) => state[name] || filter.defaultValue

/** Trigger button: a non-default value is highlighted (like «Теги · N») and shows its label (+ severity dot). */
function selectButton(name, filter, value) {
  const option = filter.options.find((o) => o.value === value) ?? filter.options[0]
  const isSet = value !== filter.defaultValue
  const text = isSet || !filter.placeholder ? option.label : filter.placeholder
  return `<button type="button" class="fb-btn ${filter.extraClass ?? ''} ${isSet ? 'is-set' : ''}" data-filter="${name}"
    aria-haspopup="listbox" aria-expanded="false" aria-label="${esc(`${filter.label}: ${option.label}`)}">
    ${isSet ? dotHtml(option.dot) : ''}<span class="fb-btn-label">${esc(text)}</span>${CHEVRON}</button>`
}

const tagsLabel = (count) => (count ? `Теги · ${count}` : 'Теги')

function tagChips(tags) {
  return tags.map((t) => `<button type="button" class="fb-chip fb-tag-chip" data-remove-tag="${esc(t)}" title="Прибрати #${esc(t)} з фільтра" aria-label="Прибрати тег ${esc(t)}">#${esc(t)}<span aria-hidden="true">×</span></button>`).join('')
}

function filterBar(state, filters, view) {
  const tags = parseTagList(state.tag)
  const button = (name) => selectButton(name, filters[name], filterValue(state, name, filters[name]))
  const active = FILTER_KEYS.some((k) => state[k] && k !== 'sort')
  return `<div class="filterbar" role="toolbar" aria-label="Фільтри">
    ${state.q ? `<button type="button" class="fb-chip" data-clear="q" title="Прибрати пошук">Пошук: <b>${esc(state.q)}</b><span aria-hidden="true">×</span></button>` : ''}
    ${button('section')}
    ${button('kind')}
    ${button('severity')}
    <button type="button" class="fb-btn fb-tags-btn ${tags.length ? 'is-set' : ''}" id="tags-btn" aria-haspopup="dialog" aria-expanded="false">
      <svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 8.6V3.5a1 1 0 0 1 1-1h5.1l5 5a1 1 0 0 1 0 1.4l-4.6 4.6a1 1 0 0 1-1.4 0z"/><circle cx="5.5" cy="5.5" r=".9"/></svg>
      <span class="fb-tags-label">${tagsLabel(tags.length)}</span>${CHEVRON}
    </button>
    ${tagChips(tags)}
    ${button('sort')}
    ${active ? '<button type="button" class="fb-reset" id="reset">Скинути</button>' : ''}
    <span class="fb-spacer"></span>
    <span class="fb-count" id="result-label" aria-live="polite"></span>
    <div class="view-toggle" role="group" aria-label="Вигляд">
      <button type="button" data-view="list" aria-pressed="${view === 'list'}" title="Список" aria-label="Список"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4h12M2 8h12M2 12h12"/></svg></button>
      <button type="button" data-view="grid" aria-pressed="${view === 'grid'}" title="Сітка" aria-label="Сітка"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 2.5h4.5v4.5H2.5zM9 2.5h4.5v4.5H9zM2.5 9h4.5v4.5H2.5zM9 9h4.5v4.5H9z"/></svg></button>
    </div>
  </div>`
}

function pageTitle(state, sectionsById) {
  if (state.section) return sectionsById[state.section]?.title ?? state.section
  if (state.kind === 'runbook') return 'Runbooks'
  return 'Усі записи'
}

function emptyState(state, meta) {
  const what = state.q ? `за запитом «${esc(state.q)}»` : 'за цими фільтрами'
  const suggestions = meta.tags.slice(0, 6).map((t) => `<a class="chip" href="#/?tag=${encodeURIComponent(t.name)}">#${esc(t.name)}</a>`).join('')
  return `<p>Нічого не знайдено ${what}.</p>
    <p class="muted">Перевірте написання, приберіть частину фільтрів або <a href="#/">скиньте все</a>.</p>
    <div class="suggest">${suggestions}</div>`
}

export async function renderHome(main, query, ctx) {
  const requested = stateFromQuery(query)
  const view = store.get(VIEW_KEY, 'list') === 'grid' ? 'grid' : 'list'
  main.innerHTML = `<div class="page-head"><div class="skeleton skeleton-title"></div></div>
    <div class="entries list">${'<div class="skeleton skeleton-row"></div>'.repeat(8)}</div>`
  const { signal } = ctx
  const meta = await ctx.meta()
  if (signal?.aborted) return null
  const sectionsById = Object.fromEntries(meta.sections.map((s) => [s.id, s]))
  const state = sanitizeFilters(requested, meta.sections.map((s) => s.id))
  const activeTags = parseTagList(state.tag)
  if (toHash(state) !== toHash(requested)) history.replaceState(null, '', toHash(state)) // keep the URL honest
  const filters = selectFilters(state, meta)

  main.innerHTML = `<div class="page-head"><h1>${esc(pageTitle(state, sectionsById))}</h1></div>
    ${filterBar(state, filters, view)}
    <div class="entries ${view}" id="entries"></div>
    <div class="empty" id="empty" role="status" hidden></div>
    <div class="load-more"><button type="button" class="btn" id="more" hidden>Показати ще</button></div>`

  let page = 1
  let requestId = 0

  async function load(append = false) {
    const id = ++requestId
    const more = $('#more', main)
    if (state.q && !hasSearchableTerm(state.q)) {
      // The server ignores 1-character terms: answer locally instead of spending a request.
      $('#entries', main).hidden = true
      more.hidden = true
      $('#result-label', main).textContent = ''
      const empty = $('#empty', main)
      empty.hidden = false
      empty.innerHTML = `<p>Пошук працює від ${MIN_SEARCH_TERM} символів.</p><p class="muted">Уточніть запит «${esc(state.q)}» у пошуку (<kbd>Ctrl</kbd> <kbd>K</kbd>) або <a href="#/">скиньте фільтри</a>.</p>`
      return
    }
    more.disabled = true
    more.setAttribute('aria-busy', 'true')
    let result
    try {
      result = await api.list({ ...state, page, limit: PAGE_SIZE })
    } finally {
      more.disabled = false
      more.removeAttribute('aria-busy')
    }
    if (id !== requestId || signal?.aborted) return
    const list = $('#entries', main)
    const html = result.data.map((e) => entryItem(e, sectionsById, activeTags)).join('')
    list.innerHTML = append ? list.innerHTML + html : html
    const count = list.children.length
    const empty = $('#empty', main)
    empty.hidden = count > 0
    list.hidden = count === 0
    if (!count) empty.innerHTML = emptyState(state, meta)
    more.hidden = !result.meta.hasMore
    $('#result-label', main).textContent = `${count}${result.meta.hasMore ? '+' : ''} ${plural(count, ['запис', 'записи', 'записів'])}`
  }

  const apply = (patch) => {
    filterBarScroll = $('.filterbar', main)?.scrollLeft ?? null
    ctx.navigate(toHash({ ...state, ...patch }))
  }
  const showError = (error) => {
    $('#entries', main).innerHTML = ''
    const empty = $('#empty', main)
    empty.hidden = false
    empty.innerHTML = isOfflineError(error)
      ? offlineNoticeHtml('Цей список (з такими фільтрами)', { wrap: false })
      : `<p>Не вдалося завантажити записи: ${esc(error.message)}</p>`
  }

  const bar = $('.filterbar', main)
  let popover = null // the open filter popover (tags or a select) and its button's filter name
  let popoverFor = ''
  let pendingTags = null // selection inside an open (or just-closed, not yet applied) tags popover
  const baseTags = () => pendingTags ?? activeTags
  const tagsPending = () => pendingTags !== null && !sameTagSet(pendingTags, activeTags)
  const forgetPopover = () => { popover = null; popoverFor = '' }

  // ---- single-select filters: type, severity, section, sort ----
  function openSelect(trigger) {
    const name = trigger.dataset.filter
    const filter = filters[name]
    popoverFor = name
    popover = openSelectPopover({
      anchor: trigger,
      label: filter.label,
      options: filter.options,
      value: filterValue(state, name, filter),
      onSelect: (value) => { refocusFilter = name; apply({ [name]: value }) },
      onClose: forgetPopover,
    })
  }
  function toggleSelect(trigger) {
    const name = trigger.dataset.filter
    if (popover && popoverFor === name) { popover.close(); return }
    // The tags popover just closed on this pointerdown with a pending selection: it re-renders the page next,
    // so ask the new page to open this filter instead of opening a menu that would vanish.
    if (tagsPending()) { reopenFilter = name; return }
    openSelect(trigger)
  }
  bar.addEventListener('keydown', (event) => {
    const trigger = event.target.closest('[data-filter]')
    if (!trigger || popover || !['ArrowDown', 'ArrowUp'].includes(event.key)) return
    event.preventDefault() // ↓ / ↑ on a closed filter opens it, like a native <select>
    openSelect(trigger)
  })

  // ---- tags: popover, removable chips, click-to-filter on rows ----
  const tagsBtn = $('#tags-btn', main)
  const applyTags = (tags, { refocus = false } = {}) => {
    if (refocus) refocusFilter = 'tags'
    revealTags = true
    apply({ tag: serializeTags(tags) })
  }
  function openTags() {
    popoverFor = 'tags'
    popover = openTagPopover({
      anchor: tagsBtn,
      allTags: meta.tags,
      selected: activeTags,
      onChange: (tags) => { pendingTags = tags; $('.fb-tags-label', tagsBtn).textContent = tagsLabel(tags.length) },
      onApply: (tags) => applyTags(tags, { refocus: true }),
      onClose: forgetPopover, // also fires when it closes itself (outside click / Esc / Tab / another filter)
    })
  }
  tagsBtn.addEventListener('click', () => { if (popover && popoverFor === 'tags') popover.close(); else openTags() })

  $('#entries', main).addEventListener('click', (event) => {
    const tagEl = event.target.closest('.ei-tag')
    if (!tagEl) return
    event.preventDefault() // the row is a link; a tag click filters instead of opening the entry
    const base = baseTags()
    const next = toggleTag(base, tagEl.dataset.tag)
    if (next === base) { toast(`Можна вибрати не більше ${MAX_FILTER_TAGS} тегів`, 'error'); return }
    applyTags(next)
  })

  bar.addEventListener('click', (event) => {
    const trigger = event.target.closest('[data-filter]')
    if (trigger) { toggleSelect(trigger); return }
    const removeTag = event.target.closest('[data-remove-tag]')
    if (removeTag) { applyTags(baseTags().filter((t) => t !== removeTag.dataset.removeTag)); return }
    const clear = event.target.closest('[data-clear]')
    if (clear) { apply({ [clear.dataset.clear]: '' }); return }
    if (event.target.closest('#reset')) { ctx.navigate('#/'); return }
    const toggle = event.target.closest('[data-view]')
    if (!toggle) return
    const next = toggle.dataset.view
    store.set(VIEW_KEY, next)
    $('#entries', main).className = `entries ${next}`
    bar.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === next)))
  })
  $('#more', main).addEventListener('click', () => { page += 1; load(true).catch(showError) })

  // Phones: the bar scrolls sideways — keep where the user was; after a tag change or for a ?tag= link
  // reveal «Теги» + chips; make sure a filter that gets focus or reopens is on screen.
  if (activeTags.length && (revealTags || filterBarScroll === null)) bar.scrollLeft = Math.max(0, tagsBtn.offsetLeft - 12)
  else if (filterBarScroll !== null) bar.scrollLeft = filterBarScroll
  filterBarScroll = null
  revealTags = false
  const focusName = reopenFilter || refocusFilter
  const focusTarget = focusName === 'tags' ? tagsBtn : focusName ? $(`[data-filter="${focusName}"]`, bar) : null
  if (focusTarget) {
    const left = focusTarget.offsetLeft // .filterbar is the offsetParent (position: relative)
    if (left < bar.scrollLeft || left + focusTarget.offsetWidth > bar.scrollLeft + bar.clientWidth) bar.scrollLeft = Math.max(0, left - 12)
    if (reopenFilter) openSelect(focusTarget)
    else focusTarget.focus({ preventScroll: true })
  }
  reopenFilter = ''
  refocusFilter = ''
  await load().catch(showError)
  return () => closeOpenPopover({ apply: false }) // leaving the page discards an unapplied tag selection
}
