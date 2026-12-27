import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
// @ts-expect-error plain JS module without types
import { classifyRequest } from '../public/js/sw-policy.js'
// @ts-expect-error plain JS module without types
import { bannerText, isBreakGlass } from '../public/js/views/admin-access.js'
// @ts-expect-error plain JS module without types
import { matchRoute } from '../public/js/router.js'
import { RECOVERY_AUDIT_MAX_FAILURES, breakGlassHash, clientBucket, clientKey, tokenMatchesHash } from '../src/auth/break-glass'
import { SESSION_COOKIE } from '../src/auth/session'
import { BREAK_GLASS_TTL_SECONDS } from '../src/db/sessions'
import { createUser } from '../src/db/users'
import app from '../src/index'
import type { Env } from '../src/types'
import { ORIGIN, call, createTestEnv, entryBody, signIn } from './helpers'

const BG_TOKEN = 'bg-Ke7m1Zt0pQ4vX9sR2nL8aW5yB3cD6fG0hJ1kM4qT7uV'
const BG_HASH = createHash('sha256').update(BG_TOKEN).digest('hex')
const OWNER = 'owner@example.com'

let base: Env
let env: Env
let dispose: () => Promise<void>
let ipCounter = 0
const freshIp = () => `198.51.100.${++ipCounter}`

beforeAll(async () => {
  ({ env: base, dispose } = await createTestEnv({ owner: false }))
  // Upper case + whitespace: the configured hash is normalised (a copy-paste from a terminal must still work).
  env = { ...base, BREAK_GLASS_TOKEN_HASH: ` ${BG_HASH.toUpperCase()}\n`, ALLOWED_ADMIN_EMAIL: `${OWNER}, second-owner@example.com` }
}, 60_000)
afterAll(async () => dispose?.())
// The site-wide failed-attempt audit budget lasts a 15-minute window; every test starts with a fresh one.
beforeEach(async () => { await base.DB.prepare("UPDATE auth_throttle SET window_start = '2000-01-01T00:00:00Z' WHERE bucket = 'recovery-audit:global'").run() })

interface RecoverInit { env?: Env; ip?: string; origin?: string | null; cookie?: string; method?: string; path?: string }

async function recover(body: unknown, init: RecoverInit = {}) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'CF-Connecting-IP': init.ip ?? freshIp(), 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) Firefox/133.0' }
  if (init.origin !== null) headers.Origin = init.origin ?? ORIGIN
  if (init.cookie) headers.Cookie = `${SESSION_COOKIE}=${init.cookie}`
  const response = await app.request(init.path ?? '/api/auth/recovery', {
    method: init.method ?? 'POST',
    headers,
    body: init.method === 'GET' ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  }, init.env ?? env)
  const text = await response.text()
  return { status: response.status, headers: response.headers, text, body: text ? JSON.parse(text) : {} }
}

const one = <T>(sql: string, ...params: unknown[]) => env.DB.prepare(sql).bind(...params).first<T>()
const count = async (sql: string, ...params: unknown[]) => (await one<{ n: number }>(sql, ...params))?.n ?? 0
const failures = () => count("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'auth.break_glass_failed'")
const cookieOf = (headers: Headers) => /__Host-kb_session=([^;]+)/.exec(headers.get('Set-Cookie') ?? '')?.[1] ?? ''
const isoAgo = (ms: number) => new Date(Date.now() - ms).toISOString().replace(/\.\d{3}Z$/, 'Z')

describe('break-glass: configuration is fail-closed', () => {
  it('reads only a well-formed 64-hex SHA-256 (normalised); anything else means "off"', () => {
    expect(breakGlassHash({ ...base, BREAK_GLASS_TOKEN_HASH: ` ${BG_HASH.toUpperCase()} ` })).toBe(BG_HASH)
    for (const value of [undefined, '', '   ', 'abc', BG_HASH.slice(1), `${BG_HASH}0`, BG_HASH.replace(/./, 'g'), BG_TOKEN]) {
      expect(breakGlassHash({ ...base, BREAK_GLASS_TOKEN_HASH: value }), String(value)).toBeNull()
    }
  })

  it('without (or with a malformed) secret the route answers exactly like an unknown route: 404, nothing written', async () => {
    const before = await count('SELECT COUNT(*) AS n FROM audit_logs')
    const unknown = await recover({ email: OWNER, token: BG_TOKEN }, { env: base, path: '/api/auth/definitely-not-here' })
    for (const value of [undefined, '', 'not-a-hash']) {
      const res = await recover({ email: OWNER, token: BG_TOKEN }, { env: { ...base, BREAK_GLASS_TOKEN_HASH: value } })
      expect(res.status, String(value)).toBe(404)
      expect(res.text).toBe(unknown.text)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      expect(res.headers.get('Set-Cookie')).toBeNull()
    }
    expect(await count('SELECT COUNT(*) AS n FROM audit_logs')).toBe(before)
    expect(await count('SELECT COUNT(*) AS n FROM auth_throttle')).toBe(0)
  })

  it('only POST exists: GET (with the token in the query) is a plain 404 and never logs anyone in', async () => {
    const res = await recover(null, { method: 'GET', path: `/api/auth/recovery?email=${OWNER}&token=${BG_TOKEN}` })
    expect(res.status).toBe(404)
    expect(res.headers.get('Set-Cookie')).toBeNull()
  })
})

describe('break-glass: crypto checks', () => {
  it('compares SHA-256(token) with the configured hash (exact match only)', async () => {
    expect(await tokenMatchesHash(BG_TOKEN, BG_HASH)).toBe(true)
    expect(await tokenMatchesHash(`${BG_TOKEN}x`, BG_HASH)).toBe(false)
    expect(await tokenMatchesHash(BG_TOKEN.toUpperCase(), BG_HASH)).toBe(false)
  })

  it('throttle buckets are keyed HMACs: no IP address is stored, the same IP maps to the same bucket', async () => {
    const a = await clientBucket('203.0.113.7', BG_HASH)
    expect(a).toBe(await clientBucket('203.0.113.7', BG_HASH))
    expect(a).not.toBe(await clientBucket('203.0.113.8', BG_HASH))
    expect(a).not.toBe(await clientBucket('203.0.113.7', 'other-key'))
    expect(a).toMatch(/^recovery:[0-9a-f]{64}$/)
    expect(a).not.toContain('203.0.113.7')
  })
})

describe('break-glass: every mismatch gets the same 401, audited without PII', () => {
  let ownerId: number
  beforeAll(async () => {
    ownerId = (await createUser(env.DB, { email: OWNER, role: 'super_admin' })).id
  })

  it('wrong token, unknown email, non-owner account, anonymized owner: identical generic answers', async () => {
    const editor = await signIn(env, 'editor')
    const gone = await createUser(env.DB, { email: 'second-owner@example.com', role: 'super_admin' })
    await env.DB.prepare("UPDATE users SET status = 'anonymized' WHERE id = ?").bind(gone.id).run()
    const before = await failures()
    const attempts = [
      { email: OWNER, token: `${BG_TOKEN}-wrong` },
      { email: 'stranger@example.com', token: BG_TOKEN },
      { email: editor.email, token: BG_TOKEN },
      { email: 'second-owner@example.com', token: BG_TOKEN },
      { email: OWNER.toUpperCase(), token: 'x'.repeat(64) },
    ]
    const texts = new Set<string>()
    for (const body of attempts) {
      const res = await recover(body)
      expect(res.status, JSON.stringify(body)).toBe(401)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      expect(res.headers.get('Set-Cookie')).toBeNull()
      texts.add(res.text)
    }
    expect(texts.size).toBe(1)
    expect([...texts][0]).not.toMatch(/token|email|super_admin|існує|exist/i)
    expect(await failures()).toBe(before + attempts.length)
    const rows = await env.DB.prepare("SELECT actor_id, actor_role, meta FROM audit_logs WHERE action = 'auth.break_glass_failed'").all<{ actor_id: number | null; actor_role: string; meta: string }>()
    for (const row of rows.results) {
      expect(row).toMatchObject({ actor_id: null, actor_role: 'anonymous' })
      expect(row.meta).not.toMatch(/@|bg-|198\.51|token|[0-9a-f]{32}/i)
    }
    expect(await count("SELECT COUNT(*) AS n FROM sessions WHERE kind = 'break_glass'")).toBe(0)
    expect(await one('SELECT role, status FROM users WHERE id = ?', ownerId)).toEqual({ role: 'super_admin', status: 'active' })
  })

  it('BOPLA: unknown fields, missing fields, non-objects and too-short tokens are rejected with 400 and audited', async () => {
    const before = await failures()
    const bodies = [{ email: OWNER, token: BG_TOKEN, role: 'super_admin' }, { email: OWNER, token: BG_TOKEN, kind: 'standard' }, { email: OWNER }, { token: BG_TOKEN }, [], null, 'nope', { email: OWNER, token: 'short' }]
    for (const body of bodies) {
      const res = await recover(body)
      expect(res.status, JSON.stringify(body)).toBe(400)
      expect(res.headers.get('Set-Cookie')).toBeNull()
    }
    expect((await recover({ email: OWNER, token: BG_TOKEN, role: 'super_admin' })).body.error).toMatch(/Поле не дозволене: role/)
    expect(await failures()).toBe(before + bodies.length + 1)
    expect(await count("SELECT COUNT(*) AS n FROM sessions WHERE kind = 'break_glass'")).toBe(0)
  })

  it('cross-site browser requests are refused before anything is counted (no login CSRF)', async () => {
    const before = await count('SELECT COALESCE(SUM(attempts), 0) AS n FROM auth_throttle')
    expect((await recover({ email: OWNER, token: BG_TOKEN }, { origin: 'https://evil.example' })).status).toBe(403)
    // No Origin (curl, a non-browser client) is not a CSRF vector: browsers always send Origin on cross-site POSTs.
    expect(await count('SELECT COALESCE(SUM(attempts), 0) AS n FROM auth_throttle')).toBe(before)
  })
})

describe('break-glass: 5 attempts per 15 minutes per client', () => {
  it('the 6th attempt is 429 even with the right token; another client is unaffected; the window expires', async () => {
    const ip = freshIp()
    for (let i = 0; i < 5; i += 1) expect((await recover({ email: OWNER, token: `${BG_TOKEN}-${i}` }, { ip })).status).toBe(401)
    const blocked = await recover({ email: OWNER, token: BG_TOKEN }, { ip })
    expect(blocked.status).toBe(429)
    expect(blocked.headers.get('Retry-After')).toBe('900')
    expect(blocked.headers.get('Set-Cookie')).toBeNull()
    expect((await recover({ email: OWNER, token: `${BG_TOKEN}-z` }, { ip: freshIp() })).status).toBe(401)
    // Throttled attempts are not audited (nothing to flood the append-only log with).
    const audited = await failures()
    await recover({ email: OWNER, token: BG_TOKEN }, { ip })
    expect(await failures()).toBe(audited)
    // 15 minutes later the bucket is gone and the client may try again.
    await env.DB.prepare("UPDATE auth_throttle SET window_start = '2000-01-01T00:00:00Z'").run()
    expect((await recover({ email: OWNER, token: BG_TOKEN }, { ip })).status).toBe(200)
    const buckets = await env.DB.prepare('SELECT bucket FROM auth_throttle').all<{ bucket: string }>()
    for (const { bucket } of buckets.results) expect(bucket).toMatch(/^recovery:[0-9a-f]{64}$|^recovery-audit:global$/)
  })
})

describe('break-glass: success = a 30-minute JIT super_admin session', () => {
  it('active super_admin: __Host- cookie for 30 min, session kind break_glass, audit break_glass_login (no PII)', async () => {
    const started = Date.now()
    const res = await recover({ email: OWNER, token: BG_TOKEN })
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    const setCookie = res.headers.get('Set-Cookie') ?? ''
    expect(setCookie).toMatch(/^__Host-kb_session=/)
    expect(setCookie).toContain(`Max-Age=${BREAK_GLASS_TTL_SECONDS}`)
    for (const flag of [/HttpOnly/, /Secure/, /SameSite=Lax/, /Path=\//]) expect(setCookie).toMatch(flag)
    expect(res.text).not.toContain(BG_TOKEN)
    const cookie = cookieOf(res.headers)
    const session = await one<{ id: number; kind: string; expires_at: string }>('SELECT id, kind, expires_at FROM sessions ORDER BY id DESC')
    expect(session?.kind).toBe('break_glass')
    const ttl = (Date.parse(session!.expires_at) - started) / 1000
    expect(ttl).toBeGreaterThan(BREAK_GLASS_TTL_SECONDS - 5)
    expect(ttl).toBeLessThanOrEqual(BREAK_GLASS_TTL_SECONDS + 1)
    expect(res.body.data.expiresAt).toBe(session!.expires_at)

    const status = await call(env, '/api/auth/status', { cookie })
    expect(status.body.data).toMatchObject({ authenticated: true, role: 'super_admin', session: { kind: 'break_glass', expiresAt: session!.expires_at } })
    expect((await call(env, '/api/users', { cookie })).status).toBe(200)
    const listed = await call(env, '/api/sessions', { cookie })
    expect(listed.body.data.items.find((s: { current: boolean }) => s.current)).toMatchObject({ kind: 'break_glass' })

    const audit = await one<{ actor_role: string; target_id: string; meta: string }>("SELECT actor_role, target_id, meta FROM audit_logs WHERE action = 'auth.break_glass_login' ORDER BY id DESC")
    expect(audit).toMatchObject({ actor_role: 'super_admin', target_id: String(session!.id) })
    expect(JSON.parse(audit!.meta)).toEqual({ promoted: false })
    expect(audit!.meta).not.toMatch(/@|bg-|token/)
  })

  it('a normal Google-style session reports kind "standard" (no banner)', async () => {
    const editor = await signIn(env, 'editor')
    expect((await call(env, '/api/auth/status', { cookie: editor.cookie })).body.data.session).toMatchObject({ kind: 'standard' })
  })

  it('the session is never extended: activity leaves expires_at alone, and it is dead after 30 minutes', async () => {
    const cookie = cookieOf((await recover({ email: OWNER, token: BG_TOKEN })).headers)
    const id = (await one<{ id: number }>('SELECT id FROM sessions ORDER BY id DESC'))!.id
    const expires = (await one<{ expires_at: string }>('SELECT expires_at FROM sessions WHERE id = ?', id))!.expires_at
    await env.DB.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').bind(isoAgo(10 * 60_000), id).run()
    expect((await call(env, '/api/auth/me', { cookie })).status).toBe(200) // refreshes last_seen_at
    const after = await one<{ expires_at: string; last_seen_at: string }>('SELECT expires_at, last_seen_at FROM sessions WHERE id = ?', id)
    expect(after!.expires_at).toBe(expires)
    await env.DB.prepare("UPDATE sessions SET expires_at = '2000-01-01T00:00:00Z' WHERE id = ?").bind(id).run()
    expect((await call(env, '/api/auth/me', { cookie })).status).toBe(401)
    expect((await call(env, '/api/users', { cookie })).status).toBe(401)
  })

  it('logout ends it immediately; a previous session of the same browser is rotated out on login', async () => {
    const first = cookieOf((await recover({ email: OWNER, token: BG_TOKEN })).headers)
    const second = cookieOf((await recover({ email: OWNER, token: BG_TOKEN }, { cookie: first })).headers)
    expect((await call(env, '/api/auth/me', { cookie: first })).status).toBe(401)
    expect((await call(env, '/api/auth/me', { cookie: second })).status).toBe(200)
    expect((await call(env, '/api/auth/logout', { method: 'POST', cookie: second })).status).toBe(200)
    expect((await call(env, '/api/auth/me', { cookie: second })).status).toBe(401)
  })

  it('lock-out recovery: an allow-listed owner who was blocked (or never existed) comes back as super_admin', async () => {
    const blocked = await createUser(env.DB, { email: 'locked-owner@example.com', role: 'editor' })
    await env.DB.prepare("UPDATE users SET status = 'blocked' WHERE id = ?").bind(blocked.id).run()
    const allow = { ...env, ALLOWED_ADMIN_EMAIL: 'locked-owner@example.com, brand-new-owner@example.com' }
    expect((await recover({ email: 'locked-owner@example.com', token: BG_TOKEN }, { env: allow })).status).toBe(200)
    expect(await one('SELECT role, status FROM users WHERE id = ?', blocked.id)).toEqual({ role: 'super_admin', status: 'active' })
    const audit = await one<{ meta: string }>("SELECT meta FROM audit_logs WHERE action = 'auth.break_glass_login' ORDER BY id DESC")
    expect(JSON.parse(audit!.meta)).toEqual({ promoted: true })

    expect((await recover({ email: 'brand-new-owner@example.com', token: BG_TOKEN }, { env: allow })).status).toBe(200)
    expect(await one('SELECT role, status FROM users WHERE email = ?', 'brand-new-owner@example.com')).toEqual({ role: 'super_admin', status: 'active' })
  })
})

describe('break-glass: hidden from every public surface', () => {
  it('sitemap, robots, the shell, footer, palette, guides and the admin shell never mention the recovery login', async () => {
    const sitemap = await (await app.request('/sitemap.xml', {}, env)).text()
    const robots = await (await app.request('/robots.txt', {}, env)).text()
    expect(robots).toContain('Disallow: /admin')
    const read = (file: string) => readFileSync(new URL(`../public/${file}`, import.meta.url), 'utf8')
    // Pages a visitor sees: not a word about it.
    for (const [name, text] of [['sitemap', sitemap], ['robots', robots], ...['index.html', 'js/palette.js', 'js/views/guides.js', 'js/views/legal.js', 'js/main.js'].map((f) => [f, read(f)])]) {
      expect(text, name).not.toMatch(/recovery|break.?glass|аварійн/i)
    }
    // The admin shell dispatches the route (code identifiers are unavoidable) but never links to it or names it on screen.
    const admin = read('js/views/admin.js')
    expect(admin).not.toMatch(/href=["'`][^"'`]*recovery/i)
    expect(admin).not.toMatch(/аварійн/i)
  })

  it('the /admin pages are never indexed or cached (static asset headers)', () => {
    const headers = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8')
    for (const rule of ['/admin', '/admin/*']) {
      expect(headers).toMatch(new RegExp(`^${rule.replace('*', '\\*')}\\r?\\n  X-Robots-Tag: noindex, nofollow\\r?\\n  Cache-Control: no-store`, 'm'))
    }
    expect(headers).not.toMatch(/recovery/i)
  })

  it('the service worker never touches the recovery API, whatever the method', () => {
    for (const method of ['GET', 'POST']) {
      expect(classifyRequest({ method, url: 'https://opornyk.pp.ua/api/auth/recovery', headers: {}, mode: 'cors' }, 'https://opornyk.pp.ua')).toBe('bypass')
    }
  })
})

describe('break-glass: the admin banner', () => {
  it('counts down whole minutes (rounded up) and says when the session is over', () => {
    const end = '2026-12-26T12:30:00Z'
    expect(bannerText(end, Date.parse('2026-12-26T12:00:00Z'))).toBe('Аварійна сесія · автоматичне завершення через 30 хв')
    expect(bannerText(end, Date.parse('2026-12-26T12:29:01Z'))).toBe('Аварійна сесія · автоматичне завершення через 1 хв')
    expect(bannerText(end, Date.parse('2026-12-26T12:30:00Z'))).toBe('Аварійна сесія завершилась')
  })

  it('is shown only for break-glass sessions', () => {
    expect(isBreakGlass({ session: { kind: 'break_glass', expiresAt: '2026-12-26T12:30:00Z' } })).toBe(true)
    for (const identity of [null, {}, { session: null }, { session: { kind: 'standard', expiresAt: 'x' } }, { session: { kind: 'break_glass' } }]) {
      expect(isBreakGlass(identity)).toBe(false)
    }
  })
})

describe('break-glass: the form page', () => {
  it('/admin/recovery is an admin sub-page of the SPA (served like any /admin page, not a new public route)', () => {
    expect(matchRoute('/admin/recovery')).toEqual({ name: 'admin', params: ['recovery', undefined, undefined] })
    expect(matchRoute('/recovery')).toBeNull()
  })

  it('backups never export sessions or the throttle table (short-lived secrets / counters)', () => {
    const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
    const exportCommand = /d1 export sysadmin-kb --remote[\s\S]*?--output/.exec(readme)?.[0] ?? ''
    expect(exportCommand).toContain('--table audit_logs')
    expect(exportCommand).not.toMatch(/--table (sessions|auth_throttle)/)
  })
})

describe('break-glass: IPv6 clients are counted per /64', () => {
  it('normalises addresses: IPv4 as is, IPv6 by its /64 prefix, IPv4-mapped IPv6 as IPv4', () => {
    expect(clientKey('203.0.113.7')).toBe('203.0.113.7')
    expect(clientKey('2001:db8:abcd:12:1::7')).toBe('2001:0db8:abcd:0012::/64')
    expect(clientKey('2001:DB8:ABCD:12:ffff:ffff:ffff:ffff')).toBe('2001:0db8:abcd:0012::/64')
    expect(clientKey('[2001:db8::1]')).toBe('2001:0db8:0000:0000::/64')
    expect(clientKey('fe80::1%eth0')).toBe('fe80:0000:0000:0000::/64')
    expect(clientKey('::ffff:198.51.100.9')).toBe('198.51.100.9')
    expect(clientKey('::1')).toBe('0000:0000:0000:0000::/64')
    expect(clientKey('unknown')).toBe('unknown')
  })

  it('6+ attempts from different addresses of ONE /64 hit 429; a neighbouring /64 is unaffected', async () => {
    const statuses = []
    for (let i = 1; i <= 6; i += 1) statuses.push((await recover({ email: OWNER, token: 'x'.repeat(40) }, { ip: `2001:db8:77:1::${i.toString(16)}` })).status)
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429])
    expect((await recover({ email: OWNER, token: 'x'.repeat(40) }, { ip: '2001:db8:77:1:ffff:ffff:ffff:ffff' })).status).toBe(429)
    expect((await recover({ email: OWNER, token: 'x'.repeat(40) }, { ip: '2001:db8:77:2::1' })).status).toBe(401)
  })
})

describe('break-glass: failed attempts cannot flood the append-only audit log', () => {
  it(`at most ${RECOVERY_AUDIT_MAX_FAILURES} failures are recorded per window site-wide; the answers stay identical`, async () => {
    const before = await failures()
    const statuses = new Set<number>()
    for (let i = 0; i < RECOVERY_AUDIT_MAX_FAILURES + 6; i += 1) statuses.add((await recover({ email: OWNER, token: 'y'.repeat(40) }, { ip: `192.0.2.${i + 1}` })).status)
    expect([...statuses]).toEqual([401])
    expect(await failures()).toBe(before + RECOVERY_AUDIT_MAX_FAILURES)
    // A successful login is always audited, whatever the failure budget.
    const logins = () => count("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'auth.break_glass_login'")
    const loginsBefore = await logins()
    expect((await recover({ email: OWNER, token: BG_TOKEN })).status).toBe(200)
    expect(await logins()).toBe(loginsBefore + 1)
    // The budget refills with the window.
    await env.DB.prepare("UPDATE auth_throttle SET window_start = '2000-01-01T00:00:00Z' WHERE bucket = 'recovery-audit:global'").run()
    await recover({ email: OWNER, token: 'y'.repeat(40) }, { ip: '192.0.2.250' })
    expect(await failures()).toBe(before + RECOVERY_AUDIT_MAX_FAILURES + 1)
  })
})

describe('break-glass works without Google OAuth (defect #7)', () => {
  it('only BREAK_GLASS_TOKEN_HASH (+ ALLOWED_ADMIN_EMAIL) set: login → the whole CMS works (not 503) → logout ends it', async () => {
    const noGoogle: Env = { ...env, GOOGLE_CLIENT_ID: undefined, GOOGLE_CLIENT_SECRET: undefined }
    expect((await call(noGoogle, '/api/admin/session')).status).toBe(401) // configured, just not signed in
    const res = await recover({ email: OWNER, token: BG_TOKEN }, { env: noGoogle })
    expect(res.status).toBe(200)
    const cookie = cookieOf(res.headers)
    const as = (path: string, method = 'GET', body?: unknown) => call(noGoogle, path, { method, body, cookie })
    expect((await as('/api/auth/status')).body.data).toMatchObject({ authenticated: true, role: 'super_admin', google: false, session: { kind: 'break_glass' } })
    for (const path of ['/api/admin/session', '/api/admin/entries', '/api/users', '/api/audit', '/api/sessions']) {
      expect((await as(path)).status, path).toBe(200)
    }
    expect((await as('/api/admin/entries', 'POST', entryBody('qa-bg-no-google'))).status).toBe(201)
    expect((await as('/api/admin/entries/qa-bg-no-google/transition', 'POST', { to: 'published' })).status).toBe(200)
    expect((await as('/api/auth/logout', 'POST')).status).toBe(200)
    expect((await as('/api/admin/session')).status).toBe(401)
    expect((await as('/api/admin/entries/qa-bg-no-google', 'PUT', entryBody('qa-bg-no-google'))).status).toBe(401)
  })

  it('with Google configured too, /admin offers Google only: no token field anywhere in the regular admin shell', () => {
    const adminJs = readFileSync(new URL('../public/js/views/admin.js', import.meta.url), 'utf8')
    expect(adminJs).not.toMatch(/type="password"|id="token"|Токен доступу|сервісн/i)
    expect(adminJs).toContain('/api/auth/google')
  })
})
