// Field validation shared by the config generators (systemd, nginx). Allow-lists, not deny-lists:
// a value either matches its pattern exactly or is rejected — so no newline, ';', '{', '#' or quote can
// smuggle an extra directive into the generated file. Pure logic, no DOM.

const CONTROL = /[\u0000-\u001f\u007f]/

export const FIELD_RULES = {
  unitName: { re: /^[A-Za-z0-9][A-Za-z0-9_.@-]{0,63}$/, hint: 'латиниця, цифри та _ . @ -, до 64 символів' },
  user: { re: /^[a-z_][a-z0-9_-]{0,31}$/, hint: 'системне імʼя: a-z, 0-9, _ і -, до 32 символів' },
  absPath: { re: /^\/[A-Za-z0-9_.@+\/-]{0,250}$/, hint: 'абсолютний шлях без пробілів, напр. /opt/app' },
  optPath: { re: /^-?\/[A-Za-z0-9_.@+\/-]{0,250}$/, hint: 'абсолютний шлях; «-» на початку = необовʼязковий файл' },
  hostname: { re: /^(?=.{1,253}$)(\*\.)?(?!-)[A-Za-z0-9-]{1,63}(?<!-)(\.(?!-)[A-Za-z0-9-]{1,63}(?<!-))*$/, hint: 'домен на кшталт app.example.com' },
  upstream: { re: /^(unix:\/[A-Za-z0-9_.@+\/-]{1,200}|\[[0-9A-Fa-f:.]{2,45}\]:\d{1,5}|[A-Za-z0-9.-]{1,253}:\d{1,5})$/, hint: 'host:port, [::1]:port або unix:/run/app.sock' },
  text: { re: /^[^\u0000-\u001f\u007f\\]{1,120}$/, hint: 'один рядок без зворотної скісної риски, до 120 символів' },
  command: { re: /^[-@:+!]{0,3}\/[^\u0000-\u001f\u007f]{1,500}$/, hint: 'абсолютний шлях до програми й аргументи в одному рядку' },
}

/**
 * Checks `value` against FIELD_RULES[rule]. Returns '' when valid (or empty and optional),
 * otherwise a Ukrainian error message. Line breaks get their own, explicit message.
 */
export function fieldError(value, rule, { label, required = false } = {}) {
  const text = String(value ?? '')
  if (!text) return required ? `${label}: обовʼязкове поле.` : ''
  if (CONTROL.test(text)) return `${label}: переноси рядка й керівні символи заборонені.`
  if (text !== text.trim()) return `${label}: приберіть пробіли на початку чи в кінці.`
  const { re, hint } = FIELD_RULES[rule]
  return re.test(text) ? '' : `${label}: ${hint}.`
}

export function intError(value, { label, min, max }) {
  const text = String(value ?? '').trim()
  if (!/^\d{1,6}$/.test(text)) return `${label}: ціле число.`
  const n = Number(text)
  return n < min || n > max ? `${label}: від ${min} до ${max}.` : ''
}

/** Collects non-empty messages into [{ field, message }]. */
export function collectErrors(checks) {
  return Object.entries(checks).filter(([, message]) => message).map(([field, message]) => ({ field, message }))
}
