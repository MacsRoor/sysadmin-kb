// CMS → «Користувачі та ролі» (super_admin): invite (Joiner) + invitation mail, change role (Mover),
// block / anonymize (Leaver), force sign-out. Every change ends the user's sessions on the server; the last owner is
// protected there too. Built from DOM nodes only (no markup strings).
import { api } from '../api.js'
import { $, copyText, h, toast } from '../dom.js'
import { ROLE_HINT, ROLE_LABEL, USER_STATUS_LABEL, confirmTwice, fmtDate, inviteText, resetConfirm, setBusy } from './admin-ui.js'

const ROLES = Object.keys(ROLE_LABEL)
/** Active and never signed in: the invitation is still pending (mail / copy actions make sense). */
export const invitePending = (u) => u.status === 'active' && !u.lastLoginAt

const roleSelect = (selected, attrs) => h('select', attrs, ...ROLES.map((r) => h('option', { value: r, selected: r === selected }, ROLE_LABEL[r])))
const roleBadge = (role) => h('span', { class: `role-badge r-${role}` }, ROLE_LABEL[role] ?? role)

const failureHint = (reason) => (reason === 'rate_limited' ? 'Ліміт листів вичерпано — спробуйте пізніше.' : 'Поштовий сервіс зараз недоступний.')

/** Status line after an invite. `status`: sent | disabled | failed (+ reason code). */
export function inviteOutcome(status, reason) {
  if (status === 'sent') return { text: 'Користувача запрошено, лист надіслано на пошту.', tone: 'ok', retry: false, copy: false }
  if (status === 'disabled') return { text: 'Користувача додано (відправка пошти не налаштована).', tone: 'muted', retry: false, copy: true }
  return { text: `Користувача додано, але лист не вдалося надіслати. ${failureHint(reason)}`, tone: 'warn', retry: true, copy: true }
}

/** Toast after «надіслати лист ще раз» / «Повторити». */
export const resendMessage = (status, reason) =>
  status === 'sent' ? 'Лист-запрошення надіслано ще раз.' : `Лист не вдалося надіслати. ${failureHint(reason)}`

function userCard(u, selfEmail, mailEnabled) {
  const self = u.email === selfEmail
  const gone = u.status === 'anonymized'
  const pending = !gone && invitePending(u)
  const name = gone ? 'Анонімізований користувач' : u.displayName || u.email
  const meta = `${gone ? `#${u.id}` : u.email} · ${USER_STATUS_LABEL[u.status] ?? u.status} · вхід: ${fmtDate(u.lastLoginAt)}`
  const main = h('div', { class: 'user-main' },
    h('strong', {}, name),
    self ? h('span', { class: 'chip' }, 'це ви') : null,
    pending && !self ? h('span', { class: 'chip chip-pending' }, 'запрошення не прийнято') : null,
    h('span', { class: 'slug' }, meta))
  const actions = h('div', { class: 'user-actions' })
  if (gone || self) actions.append(roleBadge(u.role))
  else {
    actions.append(
      h('label', { class: 'sr-only', for: `role-${u.id}` }, `Роль для ${u.email}`),
      roleSelect(u.role, { id: `role-${u.id}`, 'data-act': 'role', 'aria-label': 'Роль' }))
    if (pending) {
      actions.append(mailEnabled
        ? h('button', { type: 'button', class: 'btn small', 'data-act': 'resend' }, 'надіслати лист ще раз')
        : h('button', { type: 'button', class: 'btn small', 'data-act': 'copy-invite' }, 'скопіювати запрошення'))
    }
    actions.append(
      h('button', { type: 'button', class: 'btn small', 'data-act': 'sessions' }, 'завершити сесії'),
      u.status === 'blocked'
        ? h('button', { type: 'button', class: 'btn small', 'data-act': 'unblock' }, 'розблокувати')
        : h('button', { type: 'button', class: 'btn small danger', 'data-act': 'block' }, 'заблокувати'),
      h('button', { type: 'button', class: 'btn small danger', 'data-act': 'anonymize' }, 'анонімізувати'))
  }
  return h('li', { class: `user-card s-${u.status}`, 'data-id': u.id }, main, actions)
}

function inviteForm() {
  return h('form', { id: 'invite', class: 'invite-form', novalidate: true },
    h('label', { class: 'field' }, 'Google-email', h('input', { name: 'email', type: 'email', required: true, autocomplete: 'off', placeholder: 'name@gmail.com', maxlength: 254 })),
    h('label', { class: 'field' }, 'Ім’я (необов’язково)', h('input', { name: 'displayName', type: 'text', autocomplete: 'off', maxlength: 80, placeholder: 'Олена' })),
    h('label', { class: 'field' }, 'Роль', roleSelect('author', { name: 'role' })),
    h('div', { class: 'form-actions' }, h('button', { class: 'btn primary' }, 'Запросити')),
    h('p', { class: 'muted small-note', id: 'role-hint' }),
    h('div', { class: 'error-text', id: 'invite-error', role: 'alert' }))
}

export async function renderUsers(host, ctx, identity) {
  const list = h('ul', { class: 'user-list', id: 'user-list', 'aria-live': 'polite' }, h('li', { class: 'muted' }, 'Завантажую…'))
  const form = inviteForm()
  const result = h('div', { class: 'invite-result', id: 'invite-result', role: 'status', hidden: true })
  host.replaceChildren(
    h('section', { class: 'panel' }, h('h2', { class: 'panel-title' }, 'Запросити користувача'), form, result),
    h('h2', { class: 'panel-title' }, 'Користувачі'),
    list,
    h('p', { class: 'muted small-note' }, 'Зміна ролі, блокування й анонімізація миттєво завершують усі сесії користувача. Останнього активного суперадміна змінити не можна.'))

  let users = []
  let mailEnabled = false
  const hint = () => { $('#role-hint', host).textContent = `${ROLE_LABEL[form.elements.role.value]}: ${ROLE_HINT[form.elements.role.value]}` }
  form.elements.role.addEventListener('change', hint)
  hint()

  async function load() {
    try {
      ({ items: users, mailEnabled } = await api.users())
      list.replaceChildren(...(users.length ? users.map((u) => userCard(u, identity.email, mailEnabled)) : [h('li', { class: 'muted' }, 'Поки нікого')]))
    } catch (error) {
      list.replaceChildren(h('li', { class: 'error-text', role: 'alert' }, error.message))
    }
  }

  async function copyInvite(user) {
    const copied = await copyText(inviteText(user))
    toast(copied ? 'Текст запрошення скопійовано' : 'Не вдалося скопіювати', copied ? 'ok' : 'error')
  }

  /** The panel under the form: what happened to the mail + the follow-up buttons. */
  function showOutcome(user, email) {
    const outcome = inviteOutcome(email.status, email.reason)
    const buttons = []
    if (outcome.retry) {
      const retry = h('button', { type: 'button', class: 'btn small', 'data-act': 'retry' }, 'Повторити')
      retry.addEventListener('click', async () => {
        setBusy(retry, true, 'Надсилаю…')
        try {
          const { email: again } = await api.resendInvite(user.id)
          showOutcome(user, again)
          toast(resendMessage(again.status, again.reason), again.status === 'sent' ? 'ok' : 'error')
        } catch (error) {
          toast(error.message, 'error')
          setBusy(retry, false)
        }
      })
      buttons.push(retry)
    }
    if (outcome.copy) {
      const copy = h('button', { type: 'button', class: 'btn small', 'data-act': 'copy' }, 'Скопіювати текст запрошення')
      copy.addEventListener('click', () => copyInvite(user))
      buttons.push(copy)
    }
    result.replaceChildren(
      h('p', { class: `invite-result-text t-${outcome.tone}` }, outcome.text),
      ...(buttons.length ? [h('div', { class: 'invite-result-actions' }, ...buttons)] : []))
    result.hidden = false
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    const email = form.elements.email.value.trim()
    const displayName = form.elements.displayName.value.trim()
    const error = $('#invite-error', host)
    if (!form.elements.email.checkValidity() || !email) { error.textContent = 'Вкажіть коректний email.'; form.elements.email.focus(); return }
    const button = event.submitter ?? $('button.primary', form)
    setBusy(button, true, 'Запрошую…')
    error.textContent = ''
    result.hidden = true
    try {
      const created = await api.invite({ email, role: form.elements.role.value, displayName })
      showOutcome(created.user, created.email)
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
    const user = users.find((u) => String(u.id) === id)
    if (act === 'copy-invite') { if (user) await copyInvite(user); return }
    const confirm = { block: 'так, заблокувати', anonymize: 'так, назавжди', sessions: 'так, завершити' }[act]
    if (confirm && !confirmTwice(button, confirm)) return
    setBusy(button, true, '…')
    try {
      if (act === 'resend') {
        const { email } = await api.resendInvite(id)
        toast(resendMessage(email.status, email.reason), email.status === 'sent' ? 'ok' : 'error')
        setBusy(button, false)
        return
      }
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
