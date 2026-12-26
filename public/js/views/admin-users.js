// CMS → «Користувачі та ролі» (super_admin): invite (Joiner), change role (Mover), block / anonymize (Leaver),
// force sign-out. Every change ends the user's sessions on the server; the last owner is protected there too.
import { api } from '../api.js'
import { $, esc, toast } from '../dom.js'
import { ROLE_HINT, ROLE_LABEL, USER_STATUS_LABEL, confirmTwice, fmtDate, resetConfirm, roleBadge, setBusy } from './admin-ui.js'

const ROLES = Object.keys(ROLE_LABEL)
const roleOptions = (selected) => ROLES.map((r) => `<option value="${r}" ${r === selected ? 'selected' : ''}>${esc(ROLE_LABEL[r])}</option>`).join('')

function userCard(u, selfEmail) {
  const self = u.email === selfEmail
  const gone = u.status === 'anonymized'
  const name = gone ? 'Анонімізований користувач' : u.displayName || u.email
  return `<li class="user-card s-${esc(u.status)}" data-id="${u.id}">
    <div class="user-main">
      <strong>${esc(name)}</strong>${self ? ' <span class="chip">це ви</span>' : ''}
      <span class="slug">${gone ? `#${u.id}` : esc(u.email)} · ${esc(USER_STATUS_LABEL[u.status] ?? u.status)} · вхід: ${fmtDate(u.lastLoginAt)}</span>
    </div>
    <div class="user-actions">
      ${gone || self ? roleBadge(u.role) : `<label class="sr-only" for="role-${u.id}">Роль для ${esc(u.email)}</label>
        <select id="role-${u.id}" data-act="role" aria-label="Роль">${roleOptions(u.role)}</select>`}
      ${gone || self ? '' : `
        <button class="btn small" data-act="sessions">завершити сесії</button>
        ${u.status === 'blocked' ? '<button class="btn small" data-act="unblock">розблокувати</button>' : '<button class="btn small danger" data-act="block">заблокувати</button>'}
        <button class="btn small danger" data-act="anonymize">анонімізувати</button>`}
    </div>
  </li>`
}

export async function renderUsers(host, ctx, identity) {
  host.innerHTML = `<section class="panel">
      <h2 class="panel-title">Запросити користувача</h2>
      <form id="invite" class="invite-form" novalidate>
        <label class="field">Google-email<input name="email" type="email" required autocomplete="off" placeholder="name@gmail.com" maxlength="254"></label>
        <label class="field">Роль<select name="role">${roleOptions('author')}</select></label>
        <div class="form-actions"><button class="btn primary">Запросити</button></div>
        <p class="muted small-note" id="role-hint"></p>
        <div class="error-text" id="invite-error" role="alert"></div>
      </form>
    </section>
    <h2 class="panel-title">Користувачі</h2>
    <ul class="user-list" id="user-list" aria-live="polite"><li class="muted">Завантажую…</li></ul>
    <p class="muted small-note">Зміна ролі, блокування й анонімізація миттєво завершують усі сесії користувача. Останнього активного суперадміна змінити не можна.</p>`

  const list = $('#user-list', host)
  const form = $('#invite', host)
  const hint = () => { $('#role-hint', host).textContent = `${ROLE_LABEL[form.elements.role.value]}: ${ROLE_HINT[form.elements.role.value]}` }
  form.elements.role.addEventListener('change', hint)
  hint()

  async function load() {
    try {
      const users = await api.users()
      list.innerHTML = users.map((u) => userCard(u, identity.email)).join('') || '<li class="muted">Поки нікого</li>'
    } catch (error) {
      list.innerHTML = `<li class="error-text" role="alert">${esc(error.message)}</li>`
    }
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    const email = form.elements.email.value.trim()
    const error = $('#invite-error', host)
    if (!form.elements.email.checkValidity() || !email) { error.textContent = 'Вкажіть коректний email.'; form.elements.email.focus(); return }
    const button = event.submitter ?? $('button', form)
    setBusy(button, true, 'Запрошую…')
    error.textContent = ''
    try {
      await api.invite({ email, role: form.elements.role.value })
      toast('Запрошено: вхід через Google з цим email')
      form.reset()
      hint()
      await load()
    } catch (err) {
      error.textContent = err.message
    } finally {
      setBusy(button, false)
    }
  })

  list.addEventListener('change', async (event) => {
    const select = event.target.closest('[data-act="role"]')
    if (!select) return
    const id = select.closest('li').dataset.id
    select.disabled = true
    try {
      await api.setRole(id, select.value)
      toast(`Роль змінено: ${ROLE_LABEL[select.value]}. Сесії користувача завершено.`)
    } catch (error) {
      toast(error.message, 'error')
    }
    await load()
  })

  list.addEventListener('click', async (event) => {
    const button = event.target.closest('button[data-act]')
    if (!button) return
    const id = button.closest('li').dataset.id
    const act = button.dataset.act
    const confirm = { block: 'так, заблокувати', anonymize: 'так, назавжди', sessions: 'так, завершити' }[act]
    if (confirm && !confirmTwice(button, confirm)) return
    setBusy(button, true, '…')
    try {
      if (act === 'block') await api.setStatus(id, 'blocked')
      if (act === 'unblock') await api.setStatus(id, 'active')
      if (act === 'anonymize') await api.anonymize(id)
      if (act === 'sessions') await api.revokeUserSessions(id)
      toast({ block: 'Заблоковано, сесії завершено', unblock: 'Розблоковано', anonymize: 'Анонімізовано', sessions: 'Усі сесії завершено' }[act])
      await load()
    } catch (error) {
      toast(error.message, 'error')
      setBusy(button, false)
      resetConfirm(button)
    }
  })

  await load()
  return null
}
