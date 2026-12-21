// Library view: hero, inline search, filters (kind / severity / tag / section / sort), cards, pagination.
import { api } from '../api.js'
import { $, $$, debounce, esc, formatDate, KIND_LABEL, kindBadge, plural, severityBadge } from '../dom.js'

const PAGE_SIZE = 18
const FILTER_KEYS = ['q', 'section', 'tag', 'kind', 'severity', 'sort']
const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info']

function stateFromQuery(query) {
  return Object.fromEntries(FILTER_KEYS.map((key) => [key, query.get(key) ?? '']))
}

function toHash(state) {
  const params = new URLSearchParams()
  for (const key of FILTER_KEYS) if (state[key] && !(key === 'sort' && state[key] === 'recent')) params.set(key, state[key])
  const text = params.toString()
  return text ? `#/?${text}` : '#/'
}

function card(entry, sectionsById) {
  const section = sectionsById[entry.section]
  return `<a class="card sev-edge-${esc(entry.severity)}" href="#/e/${esc(entry.slug)}">
    <div class="card-top">${kindBadge(entry.kind)} ${entry.severity !== 'info' ? severityBadge(entry.severity) : ''}<span class="section">${esc(section?.icon ?? '')} ${esc(section?.title ?? entry.section)}</span></div>
    <h3>${esc(entry.title)}</h3>
    <p>${esc(entry.summary)}</p>
    <div class="card-tags">${entry.tags.slice(0, 5).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}<span class="muted">${esc(formatDate(entry.updatedAt))}</span></div>
  </a>`
}

function hero(meta) {
  const { totals } = meta
  return `<section class="hero">
    <div class="hero-cmd"><b>$</b> kb --status</div>
    <h1>Менше гуглити під час аварії. <em>Більше вирішувати.</em></h1>
    <p>Шпаргалки, перевірені конфіги та покрокові runbook'и для Linux, мереж, Docker і безпеки.<span class="kbd-hint"> Натисніть <kbd>Ctrl</kbd> <kbd>K</kbd> і почніть друкувати.</span></p>
    <div class="stats">
      <a class="stat" href="#/?kind=cheatsheet"><b>${totals.cheatsheet}</b>${plural(totals.cheatsheet, ['шпаргалка', 'шпаргалки', 'шпаргалок'])}</a>
      <a class="stat" href="#/?kind=article"><b>${totals.article}</b>${plural(totals.article, ['стаття', 'статті', 'статей'])}</a>
      <a class="stat" href="#/?kind=runbook&sort=severity"><b>${totals.runbook}</b>${plural(totals.runbook, ["runbook", "runbook'и", "runbook'ів"])}</a>
      <a class="stat" href="#/tools"><b>3</b>міні-інструменти</a>
    </div>
  </section>`
}

function toolbar(state, meta) {
  const kinds = [['', 'Усе'], ...Object.entries(KIND_LABEL)]
  const strip = `<nav class="section-strip" aria-label="Розділи">
      <a class="chip" href="#/" aria-pressed="${!state.section}">Усі</a>
      ${meta.sections.map((s) => `<a class="chip" href="#/?section=${esc(s.id)}" aria-pressed="${state.section === s.id}"${state.section === s.id ? ' aria-current="page"' : ''}>${esc(s.icon)} ${esc(s.title)} <span class="muted">${s.count}</span></a>`).join('')}
    </nav>`
  return `${strip}<div class="toolbar">
    <div class="toolbar-row">
      <label class="inline-search"><span aria-hidden="true">⌕</span><input id="home-search" type="search" value="${esc(state.q)}" placeholder="Фільтр: nginx, диск, ssh…" aria-label="Пошук у базі" autocomplete="off"></label>
      <div class="segmented" role="group" aria-label="Тип">${kinds.map(([v, l]) => `<button type="button" data-kind="${v}" aria-pressed="${state.kind === v}">${esc(l)}</button>`).join('')}</div>
      <select id="home-sort" aria-label="Сортування">
        <option value="recent" ${state.sort !== 'severity' && state.sort !== 'title' ? 'selected' : ''}>${state.q ? 'релевантність' : 'нові спершу'}</option>
        <option value="severity" ${state.sort === 'severity' ? 'selected' : ''}>критичність</option>
        <option value="title" ${state.sort === 'title' ? 'selected' : ''}>за назвою</option>
      </select>
    </div>
    <div class="toolbar-row" role="group" aria-label="Критичність">
      ${SEVERITIES.map((s) => `<button type="button" class="chip" data-severity="${s}" aria-pressed="${state.severity === s}">${severityBadge(s)}</button>`).join('')}
      <button type="button" class="chip" id="toggle-tags" aria-expanded="${Boolean(state.tag)}"># теги</button>
      ${state.section ? `<button type="button" class="chip" data-clear="section" aria-pressed="true">${esc(meta.sections.find((s) => s.id === state.section)?.title ?? state.section)} <span class="x">×</span></button>` : ''}
      ${state.tag ? `<button type="button" class="chip" data-clear="tag" aria-pressed="true">#${esc(state.tag)} <span class="x">×</span></button>` : ''}
    </div>
    <div class="tag-cloud" id="tag-cloud" ${state.tag ? '' : 'hidden'}>
      ${meta.tags.slice(0, 40).map((t) => `<button type="button" class="chip" data-tag="${esc(t.name)}" aria-pressed="${state.tag === t.name}">#${esc(t.name)} <span class="muted">${t.count}</span></button>`).join('')}
    </div>
  </div>`
}

function emptyState(state, meta) {
  const what = state.q ? `за запитом <span class="query">«${esc(state.q)}»</span>` : 'за цими фільтрами'
  const suggestions = meta.tags.slice(0, 6).map((t) => `<a class="chip" href="#/?tag=${encodeURIComponent(t.name)}">#${esc(t.name)}</a>`).join('')
  return `<b>∅</b>Нічого не знайдено ${what}.<br>Перевірте написання, приберіть частину фільтрів або <a href="#/">скиньте все</a>.
    <div class="suggest">${suggestions}</div>`
}

export async function renderHome(main, query, ctx) {
  const state = stateFromQuery(query)
  const isLanding = FILTER_KEYS.every((key) => !state[key])
  // Skeleton mirrors the final layout (hero + cards) so nothing jumps when data arrives.
  main.innerHTML = `${isLanding ? '<div class="skeleton hero-skel"></div>' : ''}<div class="cards">${'<div class="skeleton"></div>'.repeat(6)}</div>`
  const { signal } = ctx
  const meta = await ctx.meta()
  if (signal?.aborted) return null
  const sectionsById = Object.fromEntries(meta.sections.map((s) => [s.id, s]))

  main.innerHTML = `${isLanding ? hero(meta) : ''}${toolbar(state, meta)}
    <div class="result-head"><span id="result-label"></span><button type="button" class="btn small" id="reset" ${isLanding ? 'hidden' : ''}>скинути фільтри</button></div>
    <div class="cards" id="cards"></div>
    <div class="empty" id="empty" role="status" hidden></div>
    <div class="load-more"><button type="button" class="btn" id="more" hidden>Завантажити ще ↓</button></div>`

  let page = 1
  let requestId = 0

  async function load(append = false) {
    const id = ++requestId
    const more = $('#more', main)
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
    const cards = $('#cards', main)
    const html = result.data.map((e) => card(e, sectionsById)).join('')
    cards.innerHTML = append ? cards.innerHTML + html : html
    const count = cards.children.length
    const empty = $('#empty', main)
    empty.hidden = count > 0
    if (!count) empty.innerHTML = emptyState(state, meta)
    more.hidden = !result.meta.hasMore
    const section = state.section ? ` у «${sectionsById[state.section]?.title ?? state.section}»` : ''
    $('#result-label', main).textContent = `${count}${result.meta.hasMore ? '+' : ''} ${plural(count, ['запис', 'записи', 'записів'])}${section}`
  }

  function apply(patch, { rerender = true } = {}) {
    Object.assign(state, patch)
    page = 1
    if (rerender) { ctx.navigate(toHash(state)); return }
    history.replaceState(null, '', toHash(state))
    load().catch(showError)
  }

  function showError(error) {
    $('#cards', main).innerHTML = `<div class="empty"><b>ERR</b>${esc(error.message)}</div>`
  }

  $('#home-search', main).addEventListener('input', debounce((e) => apply({ q: e.target.value.trim() }, { rerender: false }), 250))
  $('#home-sort', main).addEventListener('change', (e) => apply({ sort: e.target.value }))
  $('#toggle-tags', main).addEventListener('click', (e) => {
    const cloud = $('#tag-cloud', main)
    cloud.hidden = !cloud.hidden
    e.currentTarget.setAttribute('aria-expanded', String(!cloud.hidden))
  })
  $('#reset', main).addEventListener('click', () => ctx.navigate('#/'))
  $('#more', main).addEventListener('click', () => { page += 1; load(true).catch(showError) })
  $('.toolbar', main).addEventListener('click', (event) => {
    const button = event.target.closest('button[data-kind], button[data-severity], button[data-tag], button[data-clear]')
    if (!button) return
    const { kind, severity, tag, clear } = button.dataset
    if (kind !== undefined) apply({ kind })
    else if (severity !== undefined) apply({ severity: state.severity === severity ? '' : severity })
    else if (tag !== undefined) apply({ tag: state.tag === tag ? '' : tag })
    else if (clear) apply({ [clear]: '' })
  })

  await load().catch(showError)
  if (state.q) $('#home-search', main).focus()
}
