// The invitation mail: Ukrainian, plain text + minimal table/inline-styled HTML (mail clients ignore <style>).
// Every variable is HTML-escaped. No tokens, no session data, no mention of the emergency login — only the public
// sign-in page, the role and the support address.
import type { Role } from '../rbac'
import { ADMIN_URL, SITE_NAME, SUPPORT_EMAIL } from '../site'

export const INVITE_SUBJECT = 'Запрошення до адмін-панелі Опорник'

/** Plain Ukrainian names (the same as the CMS shows). */
export const ROLE_NAME: Readonly<Record<Role, string>> = Object.freeze({
  super_admin: 'Суперадмін',
  editor: 'Редактор',
  author: 'Автор',
  contributor: 'Дописувач',
  viewer: 'Глядач',
})

/** What the role lets the person do, in one human sentence (no permission names). */
const ROLE_ABOUT: Readonly<Record<Role, string>> = Object.freeze({
  super_admin: 'керувати всім сайтом, зокрема користувачами',
  editor: 'редагувати й публікувати матеріали',
  author: 'писати власні матеріали й надсилати їх на перевірку',
  contributor: 'готувати чернетки матеріалів і надсилати їх на перевірку',
  viewer: 'переглядати власні сеанси входу',
})

const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch])

/** Control characters (incl. CR/LF) never reach a mail body; long names are cut. */
const cleanName = (name: string) => name.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)

export interface InviteContent { subject: string; text: string; html: string }

export function inviteEmail({ role, displayName = '' }: { role: Role; displayName?: string }): InviteContent {
  const name = cleanName(displayName)
  const greeting = name ? `Вітаємо, ${name}!` : 'Вітаємо!'
  const roleName = ROLE_NAME[role]
  const about = ROLE_ABOUT[role]
  const text = [
    greeting,
    '',
    `Вас запрошено до адмін-панелі «${SITE_NAME}» — бази знань сисадміна.`,
    `Роль: ${roleName} — можна ${about}.`,
    '',
    `Щоб увійти, відкрийте ${ADMIN_URL} і натисніть «Увійти через Google»,`,
    'обравши Google-акаунт саме з цією адресою пошти.',
    '',
    `Питання? Пишіть на ${SUPPORT_EMAIL}.`,
    '',
    `Якщо ви не чекали цього листа, просто проігноруйте його.`,
  ].join('\n')

  const e = escapeHtml
  const html = `<!DOCTYPE html>
<html lang="uk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${e(INVITE_SUBJECT)}</title></head>
<body style="margin:0;padding:0;background:#f4f5f7;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5f7;padding:24px 12px;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #e5e7eb;border-radius:8px;font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif;color:#111827;">
<tr><td style="padding:24px 28px 8px;font:700 18px/1.3 -apple-system,'Segoe UI',Roboto,Arial,sans-serif;">${e(SITE_NAME)}</td></tr>
<tr><td style="padding:8px 28px;font-size:15px;line-height:1.6;">
<p style="margin:0 0 12px;">${e(greeting)}</p>
<p style="margin:0 0 12px;">Вас запрошено до адмін-панелі «${e(SITE_NAME)}» — бази знань сисадміна.</p>
<p style="margin:0 0 16px;">Роль: <strong>${e(roleName)}</strong> — можна ${e(about)}.</p>
</td></tr>
<tr><td style="padding:0 28px 16px;">
<a href="${e(ADMIN_URL)}" style="display:inline-block;background:#111827;color:#ffffff;text-decoration:none;font-weight:600;font-size:15px;padding:10px 18px;border-radius:6px;">Увійти через Google</a>
</td></tr>
<tr><td style="padding:0 28px 16px;font-size:13px;line-height:1.6;color:#4b5563;">
Оберіть Google-акаунт саме з цією адресою пошти. Посилання: <a href="${e(ADMIN_URL)}" style="color:#2563eb;">${e(ADMIN_URL)}</a>
</td></tr>
<tr><td style="padding:12px 28px 24px;border-top:1px solid #e5e7eb;font-size:12.5px;line-height:1.6;color:#6b7280;">
Питання? Пишіть на <a href="mailto:${e(SUPPORT_EMAIL)}" style="color:#2563eb;">${e(SUPPORT_EMAIL)}</a>.<br>
Якщо ви не чекали цього листа, просто проігноруйте його.
</td></tr>
</table>
</td></tr>
</table>
</body></html>`
  return { subject: INVITE_SUBJECT, text, html }
}
