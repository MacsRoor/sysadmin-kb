// CMS → «Аудит-лог» (super_admin): append-only history, newest first, filters + "ще" (cursor pagination).
import { api } from '../api.js'
import { $, esc, toast } from '../dom.js'
import { ROLE_LABEL, STATUS_LABEL, fmtDate, setBusy } from './admin-ui.js'

const ACTIONS = {
  'auth.login': 'Вхід', 'auth.logout': 'Вихід', 'auth.bootstrap': 'Перший суперадмін',
  'auth.break_glass_login': 'Аварійний вхід', 'auth.break_glass_failed': 'Невдалий аварійний вхід',
  'user.invite': 'Запрошення', 'user.role': 'Зміна ролі', 'user.block': 'Блокування', 'user.unblock': 'Розблокування',
  'user.anonymize': 'Анонімізація', 'user.sessions_revoke': 'Завершення сесій користувача',
  'session.revoke': 'Завершення сесії', 'session.revoke_others': 'Завершення інших сесій',
  'entry.create': 'Створення запису', 'entry.update': 'Редагування запису', 'entry.transition': 'Зміна статусу',
  'entry.trash': 'У кошик', 'entry.restore': 'Відновлення', 'entry.purge': 'Остаточне видалення', 'entry.author': 'Зміна автора',
}
const label = (map, key) => esc(map[key] ?? key ?? '')
const REASONS = { invalid: 'невірні дані', malformed: 'некоректний запит' }

/** Failed recovery attempts have no actor (anonymous); rows written before v1.0 by the old shared token have none either. */
const who = (e) => (e.actorRole === 'anonymous'
  ? '<span class="muted">невідомий</span>'
  : `${e.actorId === null ? 'токен' : `#${e.actorId}`} <span class="muted">${label(ROLE_LABEL, e.actorRole)}</span>`)

function details(e) {
  const m = e.meta ?? {}
  const parts = []
  if (m.slug) parts.push(`<code>${esc(m.slug)}</code>`)
  if (m.from && m.to) parts.push(`${label({ ...STATUS_LABEL, ...ROLE_LABEL }, m.from)} → ${label({ ...STATUS_LABEL, ...ROLE_LABEL }, m.to)}`)
  else if (m.status) parts.push(label(STATUS_LABEL, m.status))
  if (m.role) parts.push(label(ROLE_LABEL, m.role))
  if (m.via === 'token') parts.push('<span class="chip">старий токен</span>') // history only: no longer accepted
  if (m.reason) parts.push(label(REASONS, m.reason))
  if (m.promoted === true) parts.push('доступ власника відновлено')
  return parts.join(' · ')
}

const row = (e) => `<tr>
  <td data-label="Час">${fmtDate(e.at)}</td>
  <td data-label="Хто"><span>${who(e)}</span></td>
  <td data-label="Дія">${label(ACTIONS, e.action)}</td>
  <td data-label="Обʼєкт">${esc(e.targetType)}${e.targetId ? ` #${esc(e.targetId)}` : ''}</td>
  <td data-label="Деталі">${details(e)}</td>
</tr>`

export async function renderAudit(host) {
  host.innerHTML = `<form class="audit-filters" id="audit-filters">
      <label class="field">Дія<select name="action"><option value="">усі</option>${Object.entries(ACTIONS).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select></label>
      <label class="field">Обʼєкт<select name="target_type"><option value="">усі</option><option value="entry">запис</option><option value="user">користувач</option><option value="session">сесія</option></select></label>
      <label class="field">ID користувача<input name="actor" inputmode="numeric" pattern="[0-9]*" maxlength="10" placeholder="напр. 3"></label>
    </form>
    <div class="table-wrap"><table class="audit-table"><thead><tr><th>Час</th><th>Хто</th><th>Дія</th><th>Обʼєкт</th><th>Деталі</th></tr></thead>
      <tbody id="audit-rows"><tr><td colspan="5" class="muted">Завантажую…</td></tr></tbody></table></div>
    <div class="load-more"><button class="btn" id="audit-more" hidden>ще ↓</button></div>
    <p class="muted small-note">Журнал лише доповнюється: записи не можна змінити чи видалити. Email та інші персональні дані в ньому не зберігаються — лише ID.</p>`
  const form = $('#audit-filters', host)
  const rows = $('#audit-rows', host)
  let next = null

  const params = () => {
    const actor = form.elements.actor.value.trim()
    return { action: form.elements.action.value, target_type: form.elements.target_type.value, actor: /^\d+$/.test(actor) ? actor : '', limit: 50 }
  }
  async function load(append = false) {
    const result = await api.audit({ ...params(), before: append ? next : '' })
    next = result.meta.next
    const html = result.data.items.map(row).join('')
    rows.innerHTML = append ? rows.innerHTML + html : html || '<tr><td colspan="5" class="muted">Нічого не знайдено</td></tr>'
    $('#audit-more', host).hidden = !result.meta.hasMore
  }
  const reload = () => load().catch((error) => { rows.innerHTML = `<tr><td colspan="5" class="error-text" role="alert">${esc(error.message)}</td></tr>` })
  form.addEventListener('change', reload)
  form.addEventListener('submit', (event) => { event.preventDefault(); reload() })
  $('#audit-more', host).addEventListener('click', async (event) => {
    setBusy(event.currentTarget, true, 'завантажую…')
    try { await load(true) } catch (error) { toast(error.message, 'error') } finally { setBusy(event.currentTarget, false) }
  })
  await reload()
  return null
}
