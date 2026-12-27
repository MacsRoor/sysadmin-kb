// CMS → «Записи»: status filter tabs with counters, search, per-entry actions exactly as the server allows them.
import { api } from '../api.js'
import { $, debounce, esc, kindBadge, toast } from '../dom.js'
import { STATUS_LABEL, TRANSITION_LABEL, confirmTwice, fmtDate, resetConfirm, setBusy, statusBadge } from './admin-ui.js'

const VIEWS = [['all', 'Усі'], ['draft', 'Чернетки'], ['in_review', 'На рев’ю'], ['published', 'Опубліковані'], ['archived', 'Архів'], ['trash', 'Кошик']]
const PAGE_SIZE = 30

function actionButtons(e) {
  const slug = esc(e.slug)
  const has = (a) => e.actions.includes(a)
  const buttons = []
  if (e.status === 'published' && !e.deletedAt) buttons.push(`<a class="btn small" href="/entry/${slug}?fresh=1">відкрити</a>`)
  if (has('edit')) buttons.push(`<a class="btn small" href="/admin/edit/${slug}">✎ редагувати</a>`)
  for (const action of e.actions.filter((a) => a.startsWith('to:'))) {
    const to = action.slice(3)
    const primary = to === 'published' ? ' primary' : ''
    buttons.push(`<button class="btn small${primary}" data-act="transition" data-to="${esc(to)}">${esc(TRANSITION_LABEL[to] ?? to)}</button>`)
  }
  if (has('restore')) buttons.push('<button class="btn small" data-act="restore">↺ відновити</button>')
  if (has('trash')) buttons.push('<button class="btn small danger" data-act="trash">у кошик</button>')
  if (has('purge')) buttons.push('<button class="btn small danger" data-act="purge">видалити назавжди</button>')
  return buttons.join('')
}

const row = (e) => `<li data-slug="${esc(e.slug)}">
  <div class="entry-row-main">
    <div class="badges">${statusBadge(e)} ${kindBadge(e.kind)}</div>
    <strong class="entry-row-title">${esc(e.title)}</strong>
    <span class="slug">${esc(e.slug)} · ${esc(e.section)}${e.authorName ? ` · ${esc(e.authorName)}` : ''} · ${fmtDate(e.updatedAt)}</span>
  </div>
  <div class="entry-row-actions">${actionButtons(e) || '<span class="muted small-note">лише перегляд</span>'}</div>
</li>`

export async function renderEntries(host, ctx, { query } = {}) {
  let view = VIEWS.some(([v]) => v === query?.get('view')) ? query.get('view') : 'all'
  let q = ''
  let page = 1
  host.innerHTML = `<div class="admin-subhead">
      <div class="status-tabs" role="tablist" aria-label="Фільтр за статусом">${VIEWS.map(([v, label]) =>
        `<button type="button" role="tab" class="status-tab" data-view="${v}" aria-selected="${v === view}">${label} <span class="count" data-count="${v}"></span></button>`).join('')}</div>
      <a class="btn primary" href="/admin/new" id="new-entry" hidden>+ новий запис</a>
    </div>
    <div class="toolbar-row"><label class="inline-search"><span aria-hidden="true">⌕</span><input id="admin-q" type="search" placeholder="Знайти запис…" autocomplete="off" aria-label="Пошук записів"></label></div>
    <ul class="admin-list cms-list" id="admin-list" aria-live="polite"></ul>
    <div class="load-more"><button class="btn" id="admin-more" hidden>ще ↓</button></div>`
  const list = $('#admin-list', host)

  // Only the latest request may paint: a slow answer for an older filter / query must not overwrite a newer one.
  let requestId = 0
  async function load(append = false) {
    const id = ++requestId
    const result = await api.cmsList({ view, q, page, limit: PAGE_SIZE })
    if (id !== requestId || ctx.signal?.aborted) return
    const { items, counts, canCreate } = result.data
    $('#new-entry', host).hidden = !canCreate
    for (const [v] of VIEWS) $(`[data-count="${v}"]`, host).textContent = counts[v] ? String(counts[v]) : ''
    const html = items.map(row).join('')
    list.innerHTML = append ? list.innerHTML + html : html || `<li class="muted empty-row">${view === 'all' ? 'Записів немає' : `«${STATUS_LABEL[view]}»: порожньо`}</li>`
    $('#admin-more', host).hidden = !result.meta.hasMore
  }
  const showError = (error, append) => {
    if (ctx.signal?.aborted) return
    if (append) page -= 1
    else list.innerHTML = `<li class="error-text" role="alert">Не вдалося завантажити записи: ${esc(error.message)}</li>`
    toast(`Не вдалося завантажити записи: ${error.message}`, 'error')
  }
  const reload = () => { page = 1; return load().catch((error) => showError(error, false)) }

  $('.status-tabs', host).addEventListener('click', (event) => {
    const tab = event.target.closest('[data-view]')
    if (!tab || tab.dataset.view === view) return
    view = tab.dataset.view
    host.querySelectorAll('[data-view]').forEach((t) => t.setAttribute('aria-selected', String(t === tab)))
    ctx.replaceUrl(view === 'all' ? '/admin' : `/admin?view=${view}`) // the router must know: «Адмінка» re-renders
    reload()
  })
  $('.status-tabs', host).addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
    const tabs = [...host.querySelectorAll('[data-view]')]
    const i = tabs.indexOf(document.activeElement)
    const next = tabs[(i + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length]
    next.focus()
    next.click()
  })
  $('#admin-q', host).addEventListener('input', debounce((event) => { q = event.target.value.trim(); reload() }, 250))
  $('#admin-more', host).addEventListener('click', async (event) => {
    page += 1
    setBusy(event.currentTarget, true, 'завантажую…')
    try { await load(true) } catch (error) { showError(error, true) } finally { setBusy(event.currentTarget, false) }
  })

  list.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-act]')
    if (!button) return
    const slug = button.closest('li').dataset.slug
    const { act, to } = button.dataset
    if (act === 'trash' && !confirmTwice(button, 'так, у кошик')) return
    if (act === 'purge' && !confirmTwice(button, 'так, назавжди')) return
    setBusy(button, true, '…')
    try {
      if (act === 'transition') await api.transition(slug, to)
      if (act === 'trash') await api.trash(slug)
      if (act === 'restore') await api.restore(slug)
      if (act === 'purge') await api.purge(slug)
      toast({ transition: `Статус: ${STATUS_LABEL[to] ?? to}`, trash: 'Переміщено в кошик', restore: 'Відновлено', purge: 'Видалено назавжди' }[act])
      await Promise.all([reload(), ctx.meta(true).then(() => ctx.refreshSidebar())])
    } catch (error) {
      toast(error.message, 'error')
      setBusy(button, false)
      resetConfirm(button)
      if (error.status === 409) reload() // someone else changed it: show the current state
    }
  })

  await reload()
  return null
}
