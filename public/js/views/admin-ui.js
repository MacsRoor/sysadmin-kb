// Shared bits of the CMS views: labels, badges, busy buttons, two-step confirms, dates.
import { esc } from '../dom.js'

export const STATUS_LABEL = { draft: 'Чернетка', in_review: 'На рев’ю', published: 'Опубліковано', archived: 'Архів', trash: 'У кошику' }
export const ROLE_LABEL = { super_admin: 'Суперадмін', editor: 'Редактор', author: 'Автор', contributor: 'Дописувач', viewer: 'Глядач' }
export const ROLE_HINT = {
  super_admin: 'усе, включно з користувачами, аудитом і остаточним видаленням',
  editor: 'редагує та публікує будь-які записи, архів, кошик',
  author: 'власні чернетки, подає на рев’ю, свій кошик',
  contributor: 'лише власні чернетки й подання на рев’ю',
  viewer: 'без доступу до CMS (лише власні сесії)',
}
export const USER_STATUS_LABEL = { active: 'Активний', blocked: 'Заблокований', anonymized: 'Анонімізований' }

/** Button label for moving an entry to `to` (from the allowedActions list `to:<status>`). */
export const TRANSITION_LABEL = { in_review: 'На рев’ю →', published: 'Опублікувати', archived: 'В архів', draft: 'У чернетки' }

export function statusBadge(entry) {
  const key = entry.deletedAt ? 'trash' : entry.status
  return `<span class="status-badge s-${esc(key)}">${esc(STATUS_LABEL[key] ?? key)}</span>`
}

export const roleBadge = (role) => `<span class="role-badge r-${esc(role)}">${esc(ROLE_LABEL[role] ?? role)}</span>`

/** "2026-12-26T10:15:00Z" → "26.12.26, 12:15" in the visitor's timezone; "—" for null. */
export function fmtDate(iso) {
  if (!iso) return '—'
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? esc(iso) : date.toLocaleString('uk-UA', { dateStyle: 'short', timeStyle: 'short' })
}

/** Disables a button and shows a label while an async action runs (no double submit). */
export function setBusy(button, busy, label) {
  if (!button) return
  if (busy) {
    button.dataset.label = button.textContent
    button.textContent = label
    button.disabled = true
    button.setAttribute('aria-busy', 'true')
  } else {
    button.textContent = button.dataset.label ?? button.textContent
    button.disabled = false
    button.removeAttribute('aria-busy')
  }
}

const disarmTimers = new WeakMap()

/**
 * Two-step confirm for destructive buttons: the first click arms it ("так, …"), a second one within 3 s runs.
 * Returns true when the action should run now.
 */
export function confirmTwice(button, armedLabel) {
  if (button.getAttribute('aria-busy') === 'true') return false
  if (!button.classList.contains('armed')) {
    const original = button.textContent
    button.dataset.original = original
    button.classList.add('armed')
    button.textContent = armedLabel
    disarmTimers.set(button, setTimeout(() => {
      if (button.getAttribute('aria-busy') === 'true') return
      button.classList.remove('armed')
      button.textContent = original
    }, 3000))
    return false
  }
  clearTimeout(disarmTimers.get(button))
  disarmTimers.delete(button)
  return true
}

export function resetConfirm(button) {
  button.classList.remove('armed')
  if (button.dataset.original) button.textContent = button.dataset.original
}

/** What a role lets the person do, in one human sentence (same wording as the invitation mail). */
const ROLE_ABOUT = {
  super_admin: 'керувати всім сайтом, зокрема користувачами',
  editor: 'редагувати й публікувати матеріали',
  author: 'писати власні матеріали й надсилати їх на перевірку',
  contributor: 'готувати чернетки матеріалів і надсилати їх на перевірку',
  viewer: 'переглядати власні сеанси входу',
}
export const SUPPORT_EMAIL = 'support@opornyk.pp.ua'

/**
 * Plain-text invitation to paste into a messenger (mirrors the mail; no tokens, no emergency-login hints).
 * The sign-in link uses this site's own origin.
 */
export function inviteText({ role, displayName = '' }, origin = location.origin) {
  const name = String(displayName ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()
  return [
    name ? `Вітаємо, ${name}!` : 'Вітаємо!',
    '',
    'Вас запрошено до адмін-панелі «Опорник» — бази знань сисадміна.',
    `Роль: ${ROLE_LABEL[role] ?? role} — можна ${ROLE_ABOUT[role] ?? 'працювати в адмін-панелі'}.`,
    '',
    'Як увійти:',
    `1. Відкрийте адмін-панель: ${origin}/admin`,
    '2. Натисніть «Увійти через Google» й оберіть акаунт саме з цією поштою.',
    '',
    `Питання? Пишіть на ${SUPPORT_EMAIL}.`,
  ].join('\n')
}
