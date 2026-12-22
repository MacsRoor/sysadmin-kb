// Library view: one-line filter bar (section · type · severity · tags popover · sort · list/grid) + dense entry list.
// Search lives only in the header (Ctrl K); a ?q= coming from it is shown here as a removable chip.
import { api } from '../api.js'
import { $, esc, hasSearchableTerm, KIND_LABEL, MIN_SEARCH_TERM, plural, SEVERITIES, SEVERITY_LABEL, store, toast } from '../dom.js'
import { MAX_FILTER_TAGS, parseTagList, serializeTags, toggleTag } from '../tag-filter.js'
import { entryItem } from './entry-item.js'
import { openTagPopover } from './tag-popover.js'

const PAGE_SIZE = 25
// After a tag change re-renders the page, put keyboard focus back on the «Теги» button.
let refocusTagsButton = false
// The filter bar scrolls sideways on phones; keep its position across the re-render a filter change causes.
let filterBarScroll = null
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

/** `defaultValue` is the "no filter" option; anything else is highlighted as an active filter. */
function select(name, label, options, value, { extraClass = '', defaultValue = '' } = {}) {
  const opts = options.map(([v, l]) => `<option value="${esc(v)}" ${v === value ? 'selected' : ''}>${esc(l)}</option>`).join('')
  return `<label class="fb-field ${extraClass}"><span class="sr-only">${esc(label)}</span>
    <select data-filter="${name}" class="${value !== defaultValue ? 'is-set' : ''}" aria-label="${esc(label)}">${opts}</select></label>`
}

const tagsLabel = (count) => (count ? `Теги · ${count}` : 'Теги')

function tagChips(tags) {
  return tags.map((t) => `<button type="button" class="fb-chip fb-tag-chip" data-remove-tag="${esc(t)}" title="Прибрати #${esc(t)} з фільтра" aria-label="Прибрати тег ${esc(t)}">#${esc(t)}<span aria-hidden="true">×</span></button>`).join('')
}

function filterBar(state, meta, view) {
  const tags = parseTagList(state.tag)
  const sortOptions = SORTS.map(([v, l]) => [v, v === 'recent' && state.q ? 'Релевантність' : l])
  const active = FILTER_KEYS.some((k) => state[k] && k !== 'sort')
  return `<div class="filterbar" role="toolbar" aria-label="Фільтри">
    ${state.q ? `<button type="button" class="fb-chip" data-clear="q" title="Прибрати пошук">Пошук: <b>${esc(state.q)}</b><span aria-hidden="true">×</span></button>` : ''}
    ${select('section', 'Розділ', [['', 'Усі розділи'], ...meta.sections.map((s) => [s.id, s.title])], state.section, { extraClass: 'fb-section' })}
    ${select('kind', 'Тип', [['', 'Усі типи'], ...Object.entries(KIND_LABEL)], state.kind)}
    ${select('severity', 'Критичність', [['', 'Критичність'], ...SEVERITIES.map((s) => [s, SEVERITY_LABEL[s]])], state.severity)}
    <button type="button" class="fb-tags-btn ${tags.length ? 'is-set' : ''}" id="tags-btn" aria-haspopup="dialog" aria-expanded="false">
      <svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 8.6V3.5a1 1 0 0 1 1-1h5.1l5 5a1 1 0 0 1 0 1.4l-4.6 4.6a1 1 0 0 1-1.4 0z"/><circle cx="5.5" cy="5.5" r=".9"/></svg>
      <span class="fb-tags-label">${tagsLabel(tags.length)}</span>
      <svg class="icon chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="m4.5 6.5 3.5 3.5 3.5-3.5"/></svg>
    </button>
    ${tagChips(tags)}
    ${select('sort', 'Сортування', sortOptions, state.sort || 'recent', { defaultValue: 'recent' })}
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

  main.innerHTML = `<div class="page-head"><h1>${esc(pageTitle(state, sectionsById))}</h1></div>
    ${filterBar(state, meta, view)}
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
    empty.innerHTML = `<p>Не вдалося завантажити записи: ${esc(error.message)}</p>`
  }

  const bar = $('.filterbar', main)
  bar.addEventListener('change', (event) => {
    const name = event.target.dataset.filter
    if (name) apply({ [name]: event.target.value })
  })
  // ---- tags: popover, removable chips, click-to-filter on rows ----
  let popover = null
  let pendingTags = null // selection inside an open (or just-closed, not yet applied) popover
  const baseTags = () => pendingTags ?? activeTags
  const tagsBtn = $('#tags-btn', main)
  const applyTags = (tags, { refocus = false } = {}) => {
    refocusTagsButton = refocus
    apply({ tag: serializeTags(tags) })
  }
  tagsBtn.addEventListener('click', () => {
    if (popover) { popover.close(); return }
    popover = openTagPopover({
      anchor: tagsBtn,
      allTags: meta.tags,
      selected: activeTags,
      onChange: (tags) => { pendingTags = tags; $('.fb-tags-label', tagsBtn).textContent = tagsLabel(tags.length) },
      onApply: (tags) => applyTags(tags, { refocus: true }),
      onClose: () => { popover = null }, // also fires when it closes itself (outside click / Esc / Tab)
    })
  })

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

  // Phones: the bar scrolls sideways — restore where the user was, or reveal «Теги» + chips for a ?tag= link.
  if (activeTags.length) bar.scrollLeft = Math.max(0, tagsBtn.offsetLeft - 12) // «Теги» + chips in view
  else if (filterBarScroll !== null) bar.scrollLeft = filterBarScroll
  filterBarScroll = null
  if (refocusTagsButton) { refocusTagsButton = false; tagsBtn.focus({ preventScroll: true }) }
  await load().catch(showError)
  return () => popover?.close({ apply: false }) // leaving the page discards an unapplied selection
}
