// Ctrl+K command palette: instant FTS search + quick commands, fully keyboard-driven.
import { api } from './api.js'
import { isAdmin } from './auth-state.js'
import { $, debounce, esc, hasSearchableTerm, KIND_LABEL, MIN_SEARCH_TERM, SEVERITY_LABEL } from './dom.js'

const COMMANDS = [
  { title: 'Усі runbook\'и (за критичністю)', hint: 'g r', href: '/?kind=runbook&sort=severity', keys: 'runbook інцидент incident' },
  { title: 'Калькулятор chmod', hint: 'інструмент', href: '/tools/chmod', keys: 'chmod права permissions rwx' },
  { title: 'Калькулятор підмереж CIDR', hint: 'інструмент', href: '/tools/cidr', keys: 'cidr subnet підмережа маска ip' },
  { title: 'Конструктор cron', hint: 'інструмент', href: '/tools/cron', keys: 'cron crontab розклад таймер' },
  { title: 'Генератор systemd-юніта', hint: 'інструмент', href: '/tools/systemd', keys: 'systemd unit service юніт сервіс daemon hardening' },
  { title: 'Генератор nginx reverse proxy', hint: 'інструмент', href: '/tools/nginx', keys: 'nginx proxy проксі reverse server_name https hsts websocket' },
  { title: 'Конструктор tar / rsync / find', hint: 'інструмент', href: '/tools/commands', keys: 'tar rsync find архів бекап backup синхронізація пошук команда' },
  { title: 'Декодер TLS-сертифіката (PEM)', hint: 'інструмент', href: '/tools/x509', keys: 'tls ssl x509 pem сертифікат certificate openssl san fingerprint' },
  { title: 'Адмінка: новий запис', hint: 'g a', href: '/admin/new', keys: 'admin адмін новий створити', adminOnly: true },
  { title: 'Головна', hint: 'g h', href: '/', keys: 'home головна база' },
  { title: 'Довідники', hint: 'сторінка', href: '/guides', keys: 'довідники довідка допомога інструкція help guide docs ролі права runbook markdown' },
  { title: 'Політика конфіденційності', hint: 'сторінка', href: '/privacy', keys: 'privacy конфіденційність приватність cookie дані' },
  { title: 'Умови використання', hint: 'сторінка', href: '/terms', keys: 'terms умови відповідальність disclaimer' },
  { title: 'Ліцензії', hint: 'сторінка', href: '/licenses', keys: 'licenses license ліцензія ліцензії mit cc by-sa open source відкритий код' },
]

let dialog
let input
let list
let items = []
let selected = 0
let searchId = 0
/**
 * The results on screen don't belong to the typed text yet (debounce running or request in flight). An Enter pressed
 * meanwhile is queued and applied to the fresh results — never to the stale first item.
 */
let stale = false
let enterQueued = false
let goTo = (href) => { location.href = href }

/** `notice` is an informational line above the results (too-short query, offline, …). */
function render(groups, notice = '') {
  items = groups.flatMap((g) => g.items)
  selected = Math.min(selected, Math.max(items.length - 1, 0))
  let index = -1
  const head = notice ? `<li class="p-notice" role="status">${esc(notice)}</li>` : ''
  list.innerHTML = head + groups.filter((g) => g.items.length).map((g) => `
    <li class="p-group" role="presentation">${esc(g.title)}</li>
    ${g.items.map((item) => {
      index += 1
      return `<li role="option" data-index="${index}" aria-selected="${index === selected}">
        <span aria-hidden="true">${esc(item.icon ?? '')}</span><span class="p-title">${esc(item.title)}</span><span class="p-hint">${esc(item.hint ?? '')}</span></li>`
    }).join('')}`).join('') || (notice ? '' : '<li class="p-group">Нічого не знайдено</li>')
}

function matchCommands(text) {
  const needle = text.trim().toLowerCase()
  return COMMANDS.filter((c) => (!c.adminOnly || isAdmin()) && (!needle || `${c.title} ${c.keys}`.toLowerCase().includes(needle)))
}

/** Results for the CURRENT text are on screen: a queued Enter can act now. */
function settle(groups, notice) {
  render(groups, notice)
  stale = false
  if (enterQueued) { enterQueued = false; if (dialog?.open) choose(selected) } // closed meanwhile: nothing to open
}

const runSearch = debounce(async (text) => {
  const id = ++searchId
  const commands = { title: 'Команди', items: matchCommands(text) }
  if (!text.trim()) { settle([commands]); return }
  // One-character queries are dropped by the server anyway: don't spend a Worker request on them.
  if (!hasSearchableTerm(text)) { settle([commands], `Введіть щонайменше ${MIN_SEARCH_TERM} символи для пошуку записів`); return }
  try {
    const result = await api.list({ q: text, limit: 8 })
    if (id !== searchId) return   // a newer query is in flight; drop this stale response
    const entries = result.data.map((e) => ({ title: e.title, hint: [KIND_LABEL[e.kind], e.severity === 'info' ? '' : SEVERITY_LABEL[e.severity]].filter(Boolean).join(' · '), href: `/entry/${e.slug}` }))
    // Last resort: open the library filtered by this query (the header search is the only search UI).
    const all = { title: `Показати всі результати для «${text.trim()}»`, hint: '', icon: '↵', href: `/?q=${encodeURIComponent(text.trim())}` }
    settle([{ title: 'Записи', items: entries }, { title: 'Пошук', items: [all] }, commands])
  } catch (error) {
    if (id !== searchId) return
    const offline = error?.status === 0 || (typeof navigator !== 'undefined' && navigator.onLine === false)
    settle([commands], offline ? 'Немає з’єднання з сервером. Пошук записів недоступний, команди працюють.' : `Не вдалося виконати пошук: ${error?.message ?? 'помилка'}`)
  }
}, 140)

function search(text) {
  stale = true
  enterQueued = false
  runSearch(text)
}

/** Enter: open the selected item — or, while the results are still coming, as soon as they are there. */
export function onEnter() {
  if (stale) { enterQueued = true; return }
  choose(selected)
}

function choose(index) {
  const item = items[index]
  if (!item) return
  dialog.close()
  goTo(item.href)
}

function highlightSelected() {
  list.querySelectorAll('[role="option"]').forEach((li) => {
    const on = Number(li.dataset.index) === selected
    li.setAttribute('aria-selected', String(on))
    if (on) li.scrollIntoView({ block: 'nearest' })
  })
}

export function openPalette(initial = '') {
  if (dialog.open) { input.select(); return }
  input.value = initial
  selected = 0
  render([{ title: 'Команди', items: matchCommands('') }])
  dialog.showModal()
  input.focus()
  if (initial) search(initial)
}

export function initPalette(ctx) {
  goTo = ctx.navigate
  dialog = $('#palette')
  input = $('#palette-input')
  list = $('#palette-results')
  input.addEventListener('input', () => { selected = 0; search(input.value) })
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') { event.preventDefault(); selected = Math.min(selected + 1, items.length - 1); highlightSelected() }
    else if (event.key === 'ArrowUp') { event.preventDefault(); selected = Math.max(selected - 1, 0); highlightSelected() }
    else if (event.key === 'Enter') { event.preventDefault(); onEnter() }
    else if (event.key === 'Escape') { event.preventDefault(); enterQueued = false; dialog.close() }   // search inputs would only clear on Esc
  })
  list.addEventListener('click', (event) => {
    const option = event.target.closest('[role="option"]')
    if (option) choose(Number(option.dataset.index))
  })
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close() })
}
