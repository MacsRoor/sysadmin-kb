// The invitation mail: Ukrainian, plain text + table/inline-styled HTML (mail clients ignore <style>; no web fonts,
// no images). Only the button is an https:// link (Brevo may wrap it in a tracking redirect); the address is shown
// as plain copyable text.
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

const FONT = "-apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'

/**
 * The address as plain, non-clickable text. Brevo (Free plan) rewrites every https:// link into its click-tracking
 * redirect, and mail clients auto-link anything that looks like a URL. Neutral <span>s around "//" and the dots
 * break that pattern for both, while a selection still copies exactly the original string (no zero-width chars).
 */
export function unlinkableUrl(url: string): string {
  const { protocol, host, pathname, search } = new URL(url)
  const span = (part: string) => `<span>${escapeHtml(part)}</span>`
  return `${escapeHtml(protocol)}${span('//')}${host.split('.').map(escapeHtml).join(span('.'))}${escapeHtml(pathname + search)}`
}

export function inviteEmail({ role, displayName = '' }: { role: Role; displayName?: string }): InviteContent {
  const name = cleanName(displayName)
  const greeting = name ? `Вітаємо, ${name}!` : 'Вітаємо!'
  const roleName = ROLE_NAME[role]
  const about = ROLE_ABOUT[role]
  const preheader = `Вас запрошено до Опорника з роллю ${roleName}. Вхід через Google-акаунт.`
  const text = [
    greeting,
    '',
    `Вас запрошено до адмін-панелі «${SITE_NAME}» — бази знань сисадміна.`,
    `Роль: ${roleName} — можна ${about}.`,
    '',
    'Як увійти:',
    `1. Відкрийте адмін-панель: ${ADMIN_URL}`,
    '2. Натисніть «Увійти через Google» й оберіть акаунт саме з цією поштою.',
    '',
    `Питання? Пишіть на ${SUPPORT_EMAIL}.`,
    'Якщо ви не чекали цього листа, просто проігноруйте його.',
  ].join('\n')

  const e = escapeHtml
  const html = `<!DOCTYPE html>
<html lang="uk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><title>${e(INVITE_SUBJECT)}</title></head>
<body style="margin:0;padding:0;background:#f4f5f7;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${e(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f4f5f7;">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;background:#ffffff;border:1px solid #e5e7eb;border-radius:8px;font-family:${FONT};color:#111827;">
<tr><td style="padding:20px 28px 16px;border-bottom:1px solid #e5e7eb;">
<span style="display:inline-block;font:600 12px/1 ${MONO};color:#ffffff;background:#111827;border-radius:4px;padding:4px 6px;vertical-align:middle;">&gt;_</span>
<span style="font:700 17px/1 ${FONT};color:#111827;vertical-align:middle;padding-left:8px;">${e(SITE_NAME)}</span>
<div style="font:13px/1.4 ${FONT};color:#6b7280;padding-top:6px;">База знань сисадміна</div>
</td></tr>
<tr><td style="padding:20px 28px 4px;font:15px/1.6 ${FONT};">
<p style="margin:0 0 10px;">${e(greeting)}</p>
<p style="margin:0 0 16px;">Вас запрошено до адмін-панелі «${e(SITE_NAME)}».</p>
</td></tr>
<tr><td style="padding:0 28px 20px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="background:#f8fafc;border-left:3px solid #2563eb;border-radius:4px;padding:12px 14px;font:14px/1.5 ${FONT};color:#374151;">
<div style="font:12px/1.4 ${FONT};color:#6b7280;text-transform:uppercase;letter-spacing:.04em;">Ваша роль</div>
<div style="font:700 16px/1.4 ${FONT};color:#111827;padding:2px 0 4px;">${e(roleName)}</div>
Можна ${e(about)}.
</td></tr></table>
</td></tr>
<tr><td style="padding:0 28px 8px;">
<a href="${e(ADMIN_URL)}" style="display:inline-block;background:#111827;color:#ffffff;text-decoration:none;font:600 15px/1 ${FONT};padding:12px 20px;border-radius:6px;">Відкрити адмін-панель</a>
</td></tr>
<tr><td style="padding:12px 28px 4px;font:14px/1.6 ${FONT};color:#374151;">
<ol style="margin:0;padding:0 0 0 20px;">
<li style="margin:0 0 4px;">Відкрийте адмін-панель (кнопкою або скопіювавши адресу нижче).</li>
<li style="margin:0;">Натисніть «Увійти через Google» й оберіть акаунт саме з цією поштою.</li>
</ol>
</td></tr>
<tr><td style="padding:12px 28px 20px;">
<!--admin-url--><div style="font:14px/1.5 ${MONO};color:#111827;background:#f8fafc;border:1px solid #e5e7eb;border-radius:4px;padding:10px 12px;word-break:break-all;">${unlinkableUrl(ADMIN_URL)}</div><!--/admin-url-->
<div style="font:12px/1.5 ${FONT};color:#6b7280;padding-top:8px;">Якщо не бажаєте переходити за кнопкою (поштовий сервіс доставки може додавати технічне перенаправлення), просто скопіюйте адресу вище в браузер.</div>
</td></tr>
<tr><td style="padding:14px 28px 22px;border-top:1px solid #e5e7eb;font:12.5px/1.6 ${FONT};color:#6b7280;">
Питання? Пишіть на <a href="mailto:${e(SUPPORT_EMAIL)}" style="color:#2563eb;">${e(SUPPORT_EMAIL)}</a>.<br>
Якщо ви не чекали цього листа, просто проігноруйте його.
</td></tr>
</table>
</td></tr>
</table>
</body></html>`
  return { subject: INVITE_SUBJECT, text, html }
}
