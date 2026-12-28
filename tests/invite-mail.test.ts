// v1.1.0: invitation mail via Brevo (mocked fetch — no network). Fail-safe (the user is always created),
// HTML escaping, no key / PII leaks, resend endpoint RBAC + 409 + cooldown / site-wide limits.
import { readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { BREVO_TIMEOUT_MS, BREVO_URL, failureOf, sendInviteEmail, sender } from '../src/mail/brevo'
import { INVITE_SUBJECT, escapeHtml, inviteEmail } from '../src/mail/invite'
import { DAILY_LIMIT, HOURLY_LIMIT, USER_COOLDOWN_SECONDS, retryAfter } from '../src/mail/throttle'
import { ADMIN_URL, SUPPORT_EMAIL } from '../src/site'
import type { Env } from '../src/types'
import { call, createTestEnv, signIn } from './helpers'

const KEY = 'fake-brevo-key-for-tests-0123456789-SECRET'
const XSS = '<img src=x onerror=alert(1)>"&\''

type Sent = { url: string; init: RequestInit; body: Record<string, any> }

/** fetch for Brevo only; anything else (the local D1 proxy) goes to the real fetch. */
function mockBrevo(reply: (n: number) => Response | Error) {
  const real = globalThis.fetch
  const sent: Sent[] = []
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input instanceof Request ? input.url : input)
    if (!url.startsWith('https://api.brevo.com/')) return real(input, init)
    sent.push({ url, init, body: JSON.parse(String(init.body)) })
    const r = reply(sent.length)
    if (r instanceof Error) throw r
    return r
  })
  return sent
}
const created = () => new Response(JSON.stringify({ messageId: '<abc@smtp-relay>' }), { status: 201 })

describe('invite mail content', () => {
  it('Ukrainian subject, role name, the sign-in link and support; no tokens or emergency-login hints', () => {
    const { subject, text, html } = inviteEmail({ role: 'editor', displayName: 'Олена' })
    expect(subject).toBe(INVITE_SUBJECT)
    for (const part of [text, html]) {
      expect(part).toContain('Редактор')
      expect(part).toContain(ADMIN_URL)
      expect(part).toContain(SUPPORT_EMAIL)
      expect(part).toContain('Google')
      expect(part).not.toMatch(/recovery|аварійн|break.?glass|token|токен|super_admin|\beditor\b/i)
    }
    expect(text).toContain('Вітаємо, Олена!')
  })

  it('every variable is HTML-escaped; CR/LF in the name never reach the body', () => {
    const { html, text } = inviteEmail({ role: 'author', displayName: `${XSS}\r\nBcc: x@evil.test` })
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;&quot;&amp;&#39;')
    expect(text).not.toMatch(/\r|\nBcc/)
    expect(escapeHtml(`<a href="x">'&`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;')
  })

  // Brevo Free wraps every https:// <a> into its click-tracking redirect: only the button may be such a link.
  const stripTags = (html: string) => html.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&')
  const anchors = (html: string) => [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].map(([, attrs, inner]) => ({ href: /href="([^"]*)"/.exec(attrs)?.[1] ?? '', text: stripTags(inner).trim() }))
  const INVISIBLE = /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff]/

  it('the button says «Відкрити адмін-панель» and is the only https:// link; support stays a mailto', () => {
    const { html } = inviteEmail({ role: 'editor' })
    const links = anchors(html)
    expect(links.filter((a) => a.href.startsWith('https://'))).toEqual([{ href: ADMIN_URL, text: 'Відкрити адмін-панель' }])
    expect(links.filter((a) => !a.href.startsWith('https://'))).toEqual([{ href: `mailto:${SUPPORT_EMAIL}`, text: SUPPORT_EMAIL }])
    expect(links.some((a) => a.text.includes('Увійти через Google'))).toBe(false)
    expect(html).toMatch(/<ol\b[\s\S]*Відкрийте адмін-панель[\s\S]*«Увійти через Google»[\s\S]*<\/ol>/)
  })

  it('the manual address is not a link, cannot be auto-linked, and copies as exactly https://opornyk.pp.ua/admin', () => {
    const { html } = inviteEmail({ role: 'author' })
    const block = /<!--admin-url-->([\s\S]*?)<!--\/admin-url-->/.exec(html)?.[1] ?? ''
    expect(block).not.toBe('')
    expect(block).not.toMatch(/<a\b/i)
    expect(block).toMatch(/ui-monospace, SFMono-Regular, Menlo, Consolas, monospace/)
    expect(block).not.toContain('https://') // split by neutral spans, so no client/Brevo autolinker sees a URL
    expect(block).not.toContain('opornyk.pp.ua')
    const copied = stripTags(block).replace(/\s+/g, '')
    expect(copied).toBe(ADMIN_URL)
    expect(copied).toBe('https://opornyk.pp.ua/admin')
    expect(html).not.toMatch(INVISIBLE) // no zero-width tricks anywhere in the mail
    expect(stripTags(html)).toContain('поштовий сервіс доставки може додавати технічне перенаправлення')
  })

  it('a hidden preheader, the site header and a role card; the text part has the same 2 steps', () => {
    const { html, text } = inviteEmail({ role: 'editor', displayName: '<b>Олена</b>' })
    expect(html).toMatch(/<div[^>]*display:none[^>]*>Вас запрошено до Опорника з роллю Редактор\. Вхід через Google-акаунт\./)
    expect(html).toContain('&gt;_')
    expect(html).toContain('База знань сисадміна')
    expect(html).toMatch(/background:#f8fafc[^"]*border-left:3px solid/)
    expect(html).toContain('Вітаємо, &lt;b&gt;Олена&lt;/b&gt;!')
    expect(html).not.toContain('<b>Олена')
    expect(text).toContain('Вітаємо, <b>Олена</b>!') // plain text is not HTML: shown literally, never rendered
    expect(text).toMatch(/1\. Відкрийте адмін-панель: https:\/\/opornyk\.pp\.ua\/admin\n2\. Натисніть «Увійти через Google»/)
    expect(text).toContain('Роль: Редактор')
    expect(text).toContain(SUPPORT_EMAIL)
    expect(text).not.toMatch(INVISIBLE)
  })
})

describe('Brevo transport (sendInviteEmail)', () => {
  const env = (extra: Partial<Env> = {}) => ({ DB: {} as D1Database, BREVO_API_KEY: KEY, ...extra }) as Env

  it('no key (unset or blank) → disabled, fetch never called', async () => {
    const fetchSpy = vi.fn()
    for (const key of [undefined, '', '   ']) {
      expect(await sendInviteEmail(env({ BREVO_API_KEY: key }), { to: 'a@b.cd', role: 'author' }, fetchSpy)).toEqual({ ok: false, status: 'disabled' })
    }
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('201 → sent; exact URL, headers, sender, to, replyTo, subject, escaped HTML + text', async () => {
    const fetchSpy = vi.fn(async () => created())
    const result = await sendInviteEmail(env(), { to: 'new@example.com', displayName: XSS, role: 'author' }, fetchSpy as unknown as typeof fetch)
    expect(result).toEqual({ ok: true, status: 'sent' })
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.brevo.com/v3/smtp/email')
    expect(init.method).toBe('POST')
    expect(init.headers).toEqual({ accept: 'application/json', 'content-type': 'application/json', 'api-key': KEY })
    expect(init.signal).toBeInstanceOf(AbortSignal)
    const body = JSON.parse(String(init.body))
    expect(body.sender).toEqual({ email: 'support@opornyk.pp.ua', name: 'Опорник' })
    expect(body.replyTo).toEqual({ email: 'support@opornyk.pp.ua', name: 'Опорник' })
    expect(body.to).toEqual([{ email: 'new@example.com', name: XSS }]) // a JSON field, not markup
    expect(body.subject).toBe('Запрошення до адмін-панелі Опорник')
    expect(body.htmlContent).not.toContain('<img')
    expect(body.htmlContent).toContain('&lt;img')
    expect(body.textContent).toContain(ADMIN_URL)
    expect(JSON.stringify(body)).not.toContain(KEY) // the key travels in the header only
  })

  it('EMAIL_FROM / EMAIL_FROM_NAME override the sender; junk falls back to the defaults', () => {
    expect(sender(env({ EMAIL_FROM: 'noreply@opornyk.pp.ua', EMAIL_FROM_NAME: 'Опорник CMS' }))).toEqual({ email: 'noreply@opornyk.pp.ua', name: 'Опорник CMS' })
    expect(sender(env({ EMAIL_FROM: 'not an address\r\nBcc: x', EMAIL_FROM_NAME: '\r\n' }))).toEqual({ email: 'support@opornyk.pp.ua', name: 'Опорник' })
  })

  it('4xx / 5xx / network / timeout → failed with a short code; never throws, never echoes the key or body', async () => {
    const cases: Array<[() => Promise<Response>, string]> = [
      [async () => new Response(JSON.stringify({ message: `bad key ${KEY}` }), { status: 401 }), 'unauthorized'],
      [async () => new Response('{"code":"invalid_parameter"}', { status: 400 }), 'rejected'],
      [async () => new Response('slow down', { status: 429 }), 'quota'],
      [async () => new Response('boom', { status: 500 }), 'upstream'],
      [async () => { throw new TypeError('fetch failed') }, 'network'],
      [async () => { throw new DOMException('The operation timed out.', 'TimeoutError') }, 'timeout'],
    ]
    for (const [reply, reason] of cases) {
      const result = await sendInviteEmail(env(), { to: 'a@b.cd', role: 'viewer' }, reply as unknown as typeof fetch)
      expect(result).toEqual({ ok: false, status: 'failed', reason })
      expect(JSON.stringify(result)).not.toContain(KEY)
    }
    expect(failureOf(503)).toBe('upstream')
  })

  it('a hanging Brevo is cut by the 8 s AbortSignal.timeout', async () => {
    expect(BREVO_TIMEOUT_MS).toBe(8000)
    const spy = vi.spyOn(AbortSignal, 'timeout')
    const hang = (_url: string, init: RequestInit) => new Promise<Response>((_, reject) => {
      if (init.signal?.aborted) reject(init.signal.reason) // like fetch: an already-fired timeout rejects at once
      init.signal?.addEventListener('abort', () => reject(init.signal?.reason))
    })
    spy.mockImplementation(() => AbortSignal.abort(new DOMException('timed out', 'TimeoutError')))
    try {
      const result = await sendInviteEmail(env(), { to: 'a@b.cd', role: 'author' }, hang as unknown as typeof fetch)
      expect(result).toEqual({ ok: false, status: 'failed', reason: 'timeout' })
      expect(spy).toHaveBeenCalledWith(8000)
    } finally {
      spy.mockRestore()
    }
  })

  it('retryAfter counts down from the window start', () => {
    const start = '2026-12-27T10:00:00Z'
    expect(retryAfter(start, USER_COOLDOWN_SECONDS, Date.parse(start) + 60_000)).toBe(240)
    expect(retryAfter(start, 60, Date.parse(start) + 120_000)).toBe(1)
    expect(HOURLY_LIMIT).toBeLessThan(DAILY_LIMIT)
    expect(DAILY_LIMIT).toBeLessThan(300) // Brevo free plan: 300 mails / day
  })
})

describe('IAM API: invite + mail', () => {
  let env: Env
  let dispose: () => Promise<void>
  let owner: { cookie: string; id: number }
  beforeAll(async () => {
    ({ env, dispose } = await createTestEnv())
    owner = await signIn(env, 'super_admin', 'mail-owner@example.com')
  }, 60_000)
  afterAll(async () => dispose?.())
  afterEach(() => { vi.unstubAllGlobals(); delete env.BREVO_API_KEY })
  // Each test starts with fresh mail windows (the counters live in D1, like in production).
  beforeEach(async () => { await env.DB.prepare("UPDATE auth_throttle SET window_start = '2000-01-01T00:00:00Z' WHERE bucket LIKE 'mail:%'").run() })

  const as = (cookie: string | null, path: string, method = 'GET', body?: unknown) => call(env, path, { method, body, cookie })
  const invite = (email: string, extra: Record<string, unknown> = {}) => as(owner.cookie, '/api/users', 'POST', { email, role: 'author', ...extra })
  const resend = (id: number, cookie: string | null = owner.cookie) => as(cookie, `/api/users/${id}/resend-invite`, 'POST')
  const auditFor = (id: number, action: string) =>
    env.DB.prepare('SELECT meta, target_id FROM audit_logs WHERE action = ? AND target_id = ? ORDER BY id DESC').bind(action, String(id)).first<{ meta: string; target_id: string }>()
  const auditCount = async (action: string) => (await env.DB.prepare('SELECT COUNT(*) AS n FROM audit_logs WHERE action = ?').bind(action).first<{ n: number }>())!.n
  const clean = (text: string) => { expect(text).not.toContain(KEY); expect(text).not.toMatch(/@/) }

  it('no BREVO_API_KEY → user created, email.status "disabled", Brevo never called, list says mail is off', async () => {
    const sent = mockBrevo(created)
    const res = await invite('nomail@example.com')
    expect(res.status).toBe(201)
    expect(res.body.data.user).toMatchObject({ email: 'nomail@example.com', status: 'active', lastLoginAt: null })
    expect(res.body.data.email).toEqual({ status: 'disabled' })
    expect(sent).toHaveLength(0)
    expect(await auditFor(res.body.data.user.id, 'user.invite')).not.toBeNull()
    expect(await auditFor(res.body.data.user.id, 'user.invite_email_failed')).toBeNull()
    expect((await as(owner.cookie, '/api/users')).body.data.mailEnabled).toBe(false)
    expect((await resend(res.body.data.user.id)).status).toBe(409) // nothing to resend with
  })

  it('Brevo 201 → "sent": the mail goes to the invited address; audit user.invite_email_sent without PII', async () => {
    env.BREVO_API_KEY = KEY
    const sent = mockBrevo(created)
    const res = await invite('sent@example.com', { displayName: XSS })
    expect(res.status).toBe(201)
    expect(res.body.data.email).toEqual({ status: 'sent' })
    expect(sent).toHaveLength(1)
    expect(sent[0].url).toBe(BREVO_URL)
    expect((sent[0].init.headers as Record<string, string>)['api-key']).toBe(KEY)
    expect(sent[0].body.to[0].email).toBe('sent@example.com')
    expect(sent[0].body.htmlContent).not.toContain('<img')
    const audit = await auditFor(res.body.data.user.id, 'user.invite_email_sent')
    expect(audit?.target_id).toBe(String(res.body.data.user.id))
    expect(JSON.parse(audit!.meta)).toEqual({})
    expect(JSON.stringify(res.body)).not.toContain(KEY)
    expect((await as(owner.cookie, '/api/users')).body.data.mailEnabled).toBe(true)
  })

  it('Brevo 500 or a timeout → the user is still in D1, email.status "failed" (+ code), nothing leaks', async () => {
    env.BREVO_API_KEY = KEY
    for (const [address, reply, reason] of [
      ['down@example.com', () => new Response(`internal ${KEY}`, { status: 500 }), 'upstream'],
      ['slow@example.com', () => new DOMException('timed out', 'TimeoutError'), 'timeout'],
    ] as const) {
      mockBrevo(reply)
      const res = await invite(address)
      expect(res.status, address).toBe(201)
      expect(res.body.data.email).toEqual({ status: 'failed', reason })
      expect((await env.DB.prepare('SELECT status FROM users WHERE email = ?').bind(address).first<{ status: string }>())?.status).toBe('active')
      const audit = await auditFor(res.body.data.user.id, 'user.invite_email_failed')
      expect(JSON.parse(audit!.meta)).toEqual({ reason })
      clean(audit!.meta)
      expect(JSON.stringify(res.body)).not.toMatch(new RegExp(`${KEY}|internal`))
      // A failed send gives the cooldown slot back: «Повторити» works right away.
      mockBrevo(created)
      const retry = await resend(res.body.data.user.id)
      expect(retry.status).toBe(200)
      expect(retry.body.data.email).toEqual({ status: 'sent' })
    }
  })

  it('resend: super_admin only (editor / author / viewer 403, anonymous 401); private, no-store + security headers', async () => {
    env.BREVO_API_KEY = KEY
    mockBrevo(created)
    const pending = (await invite('rbac@example.com')).body.data.user.id
    for (const role of ['editor', 'author', 'viewer'] as const) {
      expect((await resend(pending, (await signIn(env, role)).cookie)).status, role).toBe(403)
    }
    const anon = await resend(pending, null)
    expect(anon.status).toBe(401)
    await env.DB.prepare("UPDATE auth_throttle SET window_start = '2000-01-01T00:00:00Z' WHERE bucket LIKE 'mail:%'").run()
    const res = await resend(pending)
    expect(res.status).toBe(200)
    for (const r of [res, anon]) {
      expect(r.headers.get('Cache-Control')).toBe('private, no-store')
      expect(r.headers.get('X-Frame-Options')).toBe('DENY')
      expect(r.headers.get('Referrer-Policy')).toBe('no-referrer')
      expect(r.headers.get('Content-Security-Policy')).toContain("default-src 'none'")
    }
  })

  it('resend: 409 once the user has signed in, is blocked or anonymized; 404 for unknown ids', async () => {
    env.BREVO_API_KEY = KEY
    const sent = mockBrevo(created)
    const joined = await signIn(env, 'author') // signIn = a real login (last_login_at set)
    await env.DB.prepare("UPDATE users SET last_login_at = strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE id = ?").bind(joined.id).run()
    expect((await resend(joined.id)).status).toBe(409)
    const blocked = (await invite('blocked@example.com')).body.data.user.id
    expect((await as(owner.cookie, `/api/users/${blocked}/status`, 'PUT', { status: 'blocked' })).status).toBe(200)
    expect((await resend(blocked)).status).toBe(409)
    const gone = (await invite('gone@example.com')).body.data.user.id
    await as(owner.cookie, `/api/users/${gone}/anonymize`, 'POST')
    expect((await resend(gone)).status).toBe(404) // anonymized accounts don't exist for the IAM API any more
    expect((await resend(999999)).status).toBe(404)
    const before = sent.length
    for (const id of [joined.id, blocked, gone]) await resend(id)
    expect(sent.length).toBe(before) // no mail to joined / blocked / anonymized accounts
  })

  it('cooldown: a second resend within 5 min → 429 + Retry-After; nothing is sent', async () => {
    env.BREVO_API_KEY = KEY
    const sent = mockBrevo(created)
    const id = (await invite('cool@example.com')).body.data.user.id // the invite itself is mail #1
    const again = await resend(id)
    expect(again.status).toBe(429)
    expect(Number(again.headers.get('Retry-After'))).toBeGreaterThan(0)
    expect(Number(again.headers.get('Retry-After'))).toBeLessThanOrEqual(USER_COOLDOWN_SECONDS)
    expect(sent).toHaveLength(1)
    const failedBefore = await auditCount('user.invite_email_failed')
    await resend(id)
    expect(await auditCount('user.invite_email_failed')).toBe(failedBefore + 1) // reason rate_limited, still no PII
  })

  it('site-wide hourly limit: past it, new invites are created with email "failed / rate_limited" and resend is 429', async () => {
    env.BREVO_API_KEY = KEY
    const sent = mockBrevo(created)
    await env.DB.prepare("INSERT INTO auth_throttle (bucket, window_start, attempts) VALUES ('mail:hour', strftime('%Y-%m-%dT%H:%M:%SZ','now'), ?) ON CONFLICT(bucket) DO UPDATE SET window_start = excluded.window_start, attempts = excluded.attempts").bind(HOURLY_LIMIT).run()
    const res = await invite('limited@example.com')
    expect(res.status).toBe(201)
    expect(res.body.data.email).toEqual({ status: 'failed', reason: 'rate_limited' })
    expect(sent).toHaveLength(0)
    const again = await resend(res.body.data.user.id)
    expect(again.status).toBe(429) // the per-user slot was released, the site limit still holds
  })
})

describe('admin UI: invite status and copyable text', () => {
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

  it('status messages for sent / disabled / failed (+ retry and copy actions where they help)', async () => {
    vi.stubGlobal('document', { createElement: () => ({}) })
    // @ts-expect-error plain JS module without types
    const { inviteOutcome, resendMessage, invitePending } = await import('../public/js/views/admin-users.js')
    expect(inviteOutcome('sent')).toMatchObject({ text: 'Користувача запрошено, лист надіслано на пошту.', retry: false, copy: false })
    expect(inviteOutcome('disabled')).toMatchObject({ text: 'Користувача додано (відправка пошти не налаштована).', retry: false, copy: true })
    expect(inviteOutcome('failed', 'upstream')).toMatchObject({ retry: true, copy: true })
    expect(inviteOutcome('failed', 'upstream').text).toMatch(/^Користувача додано, але лист не вдалося надіслати\./)
    expect(inviteOutcome('failed', 'rate_limited').text).toMatch(/Ліміт листів/)
    expect(resendMessage('sent')).toBe('Лист-запрошення надіслано ще раз.')
    expect(invitePending({ status: 'active', lastLoginAt: null })).toBe(true)
    expect(invitePending({ status: 'active', lastLoginAt: '2026-12-27T10:00:00Z' })).toBe(false)
    expect(invitePending({ status: 'blocked', lastLoginAt: null })).toBe(false)
    vi.unstubAllGlobals()
  })

  it('copyable invitation: role, the sign-in link of this site, support; no secrets; control chars dropped', async () => {
    // @ts-expect-error plain JS module without types
    const { inviteText } = await import('../public/js/views/admin-ui.js')
    const text = inviteText({ role: 'editor', displayName: 'Олена\r\nBcc: x' }, 'https://opornyk.pp.ua')
    expect(text).toContain('Вітаємо, Олена Bcc: x!')
    expect(text).toContain('Роль: Редактор')
    expect(text).toContain('https://opornyk.pp.ua/admin')
    expect(text).toContain(SUPPORT_EMAIL)
    expect(text).not.toMatch(/\r|recovery|аварійн|token|токен/i)
  })

  it('the users view builds DOM nodes only; /api/users (incl. resend-invite) never goes through the SW cache', async () => {
    expect(read('public/js/views/admin-users.js')).not.toMatch(/innerHTML|insertAdjacentHTML|outerHTML/)
    // @ts-expect-error plain JS module without types
    const { classifyRequest } = await import('../public/js/sw-policy.js')
    const origin = 'https://opornyk.pp.ua'
    for (const [method, path] of [['GET', '/api/users'], ['POST', '/api/users'], ['POST', '/api/users/7/resend-invite']]) {
      expect(classifyRequest({ method, url: `${origin}${path}`, headers: {}, mode: 'cors' }, origin), `${method} ${path}`).toBe('bypass')
    }
  })
})
