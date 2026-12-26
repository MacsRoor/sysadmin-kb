import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { identityFromIdToken } from '../src/auth/google'
import { SESSION_COOKIE } from '../src/auth/session'
import { hashToken } from '../src/db/sessions'
import app from '../src/index'
import type { Env } from '../src/types'
import { ORIGIN, TOKEN, createTestEnv, signIn } from './helpers'

const CLIENT_ID = 'cid.apps.googleusercontent.com'
let base: Env
let env: Env
let dispose: () => Promise<void>

beforeAll(async () => {
  ({ env: base, dispose } = await createTestEnv())
  env = { ...base, GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: 'csecret', ALLOWED_ADMIN_EMAIL: ' Admin@Example.com , owner2@example.com ' }
}, 60_000)
afterAll(async () => dispose?.())
afterEach(() => vi.restoreAllMocks())

const cookiesOf = (res: Response) => res.headers.getSetCookie()
const cookieValue = (res: Response, name: string) => cookiesOf(res).find((c) => c.startsWith(`${name}=`))?.split(';')[0].slice(name.length + 1)
const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
const jwt = (claims: Record<string, unknown>) => `${b64({ alg: 'RS256' })}.${b64(claims)}.c2ln`

type Claims = Record<string, unknown> | ((nonce: string) => Record<string, unknown>)

/** The nonce Google would echo: taken from the state cookie set by /api/auth/google. */
let pendingNonce = ''

function claimsFor(email: string, verified: unknown = true, extra: Record<string, unknown> = {}): Claims {
  return (nonce) => ({ iss: 'https://accounts.google.com', aud: CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 300, nonce, email, email_verified: verified, ...extra })
}

function mockGoogle(claims: Claims | null, tokenStatus = 200) {
  const realFetch = globalThis.fetch
  const calls: { url: string; body?: string }[] = []
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (url === 'https://oauth2.googleapis.com/token') {
      calls.push({ url, body: String(init?.body) })
      const resolved = typeof claims === 'function' ? claims(pendingNonce) : claims
      return new Response(JSON.stringify({ access_token: 'at-123', ...(resolved ? { id_token: jwt(resolved) } : {}) }), { status: tokenStatus })
    }
    return realFetch(input as RequestInfo, init)
  })
  return calls
}

async function startLogin() {
  const res = await app.request('/api/auth/google', {}, env)
  const location = new URL(res.headers.get('location') ?? '')
  const stateCookie = cookieValue(res, 'kb_oauth_state') ?? ''
  pendingNonce = stateCookie.split('.')[2] ?? ''
  return { res, location, stateCookie }
}

async function callback(query: string, stateCookie: string, extraCookie = '') {
  const cookie = [`kb_oauth_state=${stateCookie}`, extraCookie].filter(Boolean).join('; ')
  return app.request(`/api/auth/google/callback?${query}`, { headers: { Cookie: cookie } }, env)
}

async function loginAs(email: string, verified: unknown = true, extraCookie = '') {
  mockGoogle(claimsFor(email, verified))
  const { location, stateCookie } = await startLogin()
  const res = await callback(`code=abc&state=${location.searchParams.get('state')}`, stateCookie, extraCookie)
  vi.restoreAllMocks()
  return res
}

const get = (path: string, cookie?: string, e: Env = env) => app.request(path, { headers: cookie ? { Cookie: `${SESSION_COOKIE}=${cookie}` } : {} }, e)
const countRows = async (sql: string, ...params: unknown[]) => (await env.DB.prepare(sql).bind(...params).first<{ n: number }>())?.n ?? 0

describe('ID token checks (OIDC)', () => {
  const ok = { iss: 'https://accounts.google.com', aud: CLIENT_ID, exp: 2_000_000_000, nonce: 'n-1', email: 'A@B.cd', email_verified: true }
  const check = (claims: Record<string, unknown>, nonce = 'n-1') => identityFromIdToken(jwt(claims), { clientId: CLIENT_ID, nonce, nowSeconds: 1_900_000_000 })

  it('accepts a valid token and normalises the email', () => {
    expect(check(ok)).toEqual({ email: 'a@b.cd', verified: true })
    expect(check({ ...ok, aud: ['other', CLIENT_ID] })?.email).toBe('a@b.cd')
  })

  it.each([
    ['wrong issuer', { ...ok, iss: 'https://evil.example' }],
    ['wrong audience', { ...ok, aud: 'someone-else' }],
    ['expired', { ...ok, exp: 1_800_000_000 }],
    ['nonce mismatch (replayed token)', { ...ok, nonce: 'other' }],
    ['missing nonce', { ...ok, nonce: undefined }],
    ['no email', { ...ok, email: undefined }],
  ])('rejects %s', (_name, claims) => {
    expect(check(claims)).toBeNull()
  })

  it('rejects garbage and an empty expected nonce', () => {
    expect(identityFromIdToken('not-a-jwt', { clientId: CLIENT_ID, nonce: 'n-1' })).toBeNull()
    expect(identityFromIdToken('a.!!!.c', { clientId: CLIENT_ID, nonce: 'n-1' })).toBeNull()
    expect(check({ ...ok, nonce: '' }, '')).toBeNull()
  })

  it('email_verified must be the boolean true', () => {
    expect(check({ ...ok, email_verified: 'true' })?.verified).toBe(false)
  })
})

describe('GET /api/auth/google', () => {
  it('redirects with state, nonce, PKCE and a dynamic redirect_uri; the state cookie is short-lived', async () => {
    const { res, location, stateCookie } = await startLogin()
    expect(res.status).toBe(302)
    expect(location.origin + location.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(Object.fromEntries(location.searchParams)).toMatchObject({
      client_id: CLIENT_ID,
      redirect_uri: `${ORIGIN}/api/auth/google/callback`,
      response_type: 'code',
      scope: 'openid email',
      code_challenge_method: 'S256',
    })
    const [state, verifier, nonce] = stateCookie.split('.')
    expect(location.searchParams.get('state')).toBe(state)
    expect(location.searchParams.get('nonce')).toBe(nonce)
    expect(state.length).toBeGreaterThan(30)
    expect(verifier.length).toBeGreaterThan(40)
    expect(nonce.length).toBeGreaterThan(20)
    const raw = cookiesOf(res).find((c) => c.startsWith('kb_oauth_state='))!
    expect(raw).toMatch(/HttpOnly/i)
    expect(raw).toMatch(/SameSite=Lax/i)
    expect(raw).toMatch(/Max-Age=600/)
  })

  it('returns 503 when Google login is not configured (no SESSION_SECRET needed any more)', async () => {
    expect((await app.request('/api/auth/google', {}, base)).status).toBe(503)
    expect((await app.request('/api/auth/google', {}, { ...env, GOOGLE_CLIENT_SECRET: undefined })).status).toBe(503)
  })
})

describe('GET /api/auth/google/callback', () => {
  it('bootstrap: the first allow-listed login becomes super_admin, gets a DB session and an audit trail', async () => {
    expect(await countRows("SELECT COUNT(*) AS n FROM users WHERE role = 'super_admin' AND status = 'active'")).toBe(0)
    const calls = mockGoogle(claimsFor('ADMIN@example.com'))
    const { location, stateCookie } = await startLogin()
    const res = await callback(`code=the-code&state=${location.searchParams.get('state')}`, stateCookie)
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('/admin')
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    const raw = cookiesOf(res).find((c) => c.startsWith(`${SESSION_COOKIE}=`))!
    expect(raw).toMatch(/HttpOnly/i)
    expect(raw).toMatch(/Secure/i)
    expect(raw).toMatch(/SameSite=Lax/i)
    expect(raw).toMatch(/Path=\//)
    expect(raw).toMatch(/Max-Age=604800/)
    expect(cookiesOf(res).some((c) => /kb_oauth_state=.*Max-Age=0/.test(c) || c.startsWith('kb_oauth_state=;'))).toBe(true)
    const tokenBody = new URLSearchParams(calls[0].body)
    expect(Object.fromEntries(tokenBody)).toMatchObject({ code: 'the-code', grant_type: 'authorization_code', redirect_uri: `${ORIGIN}/api/auth/google/callback`, client_secret: 'csecret' })
    expect(tokenBody.get('code_verifier')).toBe(stateCookie.split('.')[1])

    const token = cookieValue(res, SESSION_COOKIE)!
    // Only the SHA-256 of the token is stored — never the token itself.
    expect(await countRows('SELECT COUNT(*) AS n FROM sessions WHERE token_hash = ?', await hashToken(token))).toBe(1)
    expect(await countRows('SELECT COUNT(*) AS n FROM sessions WHERE token_hash = ?', token)).toBe(0)
    const owner = await env.DB.prepare("SELECT id, role, status, last_login_at FROM users WHERE email = 'admin@example.com'").first<{ id: number; role: string; status: string; last_login_at: string }>()
    expect(owner).toMatchObject({ role: 'super_admin', status: 'active' })
    expect(owner?.last_login_at).toBeTruthy()
    expect(await countRows("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'auth.bootstrap' AND target_id = ?", String(owner?.id))).toBe(1)
    const me = await (await get('/api/auth/me', token)).json() as { data: { role: string; permissions: string[]; email: string } }
    expect(me.data).toMatchObject({ role: 'super_admin', email: 'admin@example.com' })
    expect(me.data.permissions).toContain('users.manage')
  })

  it('once an owner exists, a second allow-listed email is NOT auto-promoted (invite-only)', async () => {
    const res = await loginAs('owner2@example.com')
    expect(res.headers.get('location')).toBe('/admin?auth_error=forbidden')
    expect(await countRows("SELECT COUNT(*) AS n FROM users WHERE email = 'owner2@example.com'")).toBe(0)
  })

  it('a random Google account cannot sign in and writes nothing to D1', async () => {
    const before = await countRows('SELECT COUNT(*) AS n FROM users')
    const res = await loginAs('intruder@gmail.com')
    expect(res.headers.get('location')).toBe('/admin?auth_error=forbidden')
    expect(cookieValue(res, SESSION_COOKIE)).toBeUndefined()
    expect(await countRows('SELECT COUNT(*) AS n FROM users')).toBe(before)
  })

  it('an invited user signs in with their role; a blocked one cannot', async () => {
    await env.DB.prepare("INSERT INTO users (email, role) VALUES ('writer@example.com', 'author'), ('gone@example.com', 'editor')").run()
    await env.DB.prepare("UPDATE users SET status = 'blocked' WHERE email = 'gone@example.com'").run()
    const writer = await loginAs('Writer@Example.com')
    expect(writer.headers.get('location')).toBe('/admin')
    const me = await (await get('/api/auth/me', cookieValue(writer, SESSION_COOKIE))).json() as { data: { role: string; permissions: string[] } }
    expect(me.data.role).toBe('author')
    expect(me.data.permissions).not.toContain('entry.publish')
    expect((await loginAs('gone@example.com')).headers.get('location')).toBe('/admin?auth_error=forbidden')
  })

  it('rotation: logging in again revokes the session this browser carried', async () => {
    const first = cookieValue(await loginAs('writer@example.com'), SESSION_COOKIE)!
    const second = cookieValue(await loginAs('writer@example.com', true, `${SESSION_COOKIE}=${first}`), SESSION_COOKIE)!
    expect(second).not.toBe(first)
    expect((await get('/api/auth/me', first)).status).toBe(401)
    expect((await get('/api/auth/me', second)).status).toBe(200)
  })

  it.each([
    ['state mismatch', 'code=c&state=WRONG', 'state'],
    ['missing code', 'state=STATE', 'state'],
    ['user cancelled', 'error=access_denied&state=STATE', 'denied'],
  ])('rejects %s', async (_name, query, code) => {
    mockGoogle(claimsFor('admin@example.com'))
    const { location, stateCookie } = await startLogin()
    const res = await callback(query.replace('STATE', location.searchParams.get('state')!), stateCookie)
    expect(res.headers.get('location')).toBe(`/admin?auth_error=${code}`)
    expect(cookieValue(res, SESSION_COOKIE)).toBeUndefined()
  })

  it('rejects a callback without the state cookie (CSRF / login fixation)', async () => {
    const { location } = await startLogin()
    const res = await app.request(`/api/auth/google/callback?code=c&state=${location.searchParams.get('state')}`, {}, env)
    expect(res.headers.get('location')).toBe('/admin?auth_error=state')
  })

  it.each([
    ['unverified email', claimsFor('admin@example.com', false), 'unverified'],
    ['email_verified as string is not trusted', claimsFor('admin@example.com', 'true'), 'unverified'],
    ['a token minted for another nonce (replay)', claimsFor('admin@example.com', true, { nonce: 'stolen' }), 'google'],
    ['a token for another client', claimsFor('admin@example.com', true, { aud: 'other-client' }), 'google'],
    ['no id_token at all', null, 'google'],
  ])('rejects %s', async (_name, claims, code) => {
    mockGoogle(claims as Claims | null)
    const { location, stateCookie } = await startLogin()
    const res = await callback(`code=c&state=${location.searchParams.get('state')}`, stateCookie)
    expect(res.headers.get('location')).toBe(`/admin?auth_error=${code}`)
    expect(cookieValue(res, SESSION_COOKIE)).toBeUndefined()
  })

  it('handles a failed token exchange', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    mockGoogle(claimsFor('admin@example.com'), 400)
    const { location, stateCookie } = await startLogin()
    const res = await callback(`code=c&state=${location.searchParams.get('state')}`, stateCookie)
    expect(res.headers.get('location')).toBe('/admin?auth_error=google')
  })
  it('lock-out recovery: with no ACTIVE super_admin left, the allow-listed owner gets back in as super_admin', async () => {
    await env.DB.prepare("UPDATE users SET status = 'blocked' WHERE role = 'super_admin'").run() // e.g. a bad manual DB edit
    const res = await loginAs('admin@example.com')
    expect(res.headers.get('location')).toBe('/admin')
    expect(await env.DB.prepare("SELECT role, status FROM users WHERE email = 'admin@example.com'").first()).toEqual({ role: 'super_admin', status: 'active' })
    expect(await countRows("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'auth.bootstrap'")).toBe(2)
    // …but an allow-listed address that is not the owner still needs an invitation once an owner exists again
    expect((await loginAs('owner2@example.com')).headers.get('location')).toBe('/admin?auth_error=forbidden')
  })

})

describe('session usage', () => {
  it('GET /api/auth/me reports identity, or 401 with the google flag', async () => {
    const editor = await signIn(env, 'editor')
    const me = await get('/api/auth/me', editor.cookie)
    expect(await me.json()).toMatchObject({ success: true, data: { authenticated: true, email: editor.email, role: 'editor', via: 'session' } })
    expect(me.headers.get('cache-control')).toBe('private, no-store')
    const anon = await get('/api/auth/me')
    expect(anon.status).toBe(401)
    expect(await anon.json()).toMatchObject({ success: false, google: true })
    expect(await (await get('/api/auth/me', undefined, base)).json()).toMatchObject({ google: false })
  })

  it('GET /api/auth/status is always 200 and mirrors the session', async () => {
    const viewer = await signIn(env, 'viewer')
    const anon = await get('/api/auth/status')
    expect(anon.status).toBe(200)
    expect(await anon.json()).toMatchObject({ data: { authenticated: false, google: true } })
    const authed = await get('/api/auth/status', viewer.cookie)
    expect(await authed.json()).toMatchObject({ data: { authenticated: true, role: 'viewer', permissions: ['sessions.own'] } })
    expect(authed.headers.get('cache-control')).toBe('private, no-store')
  })

  it('the Bearer token still works (break-glass super_admin); a wrong Bearer never falls back to the cookie', async () => {
    const editor = await signIn(env, 'editor')
    expect((await get('/api/admin/session', editor.cookie)).status).toBe(200)
    const viaToken = await app.request('/api/admin/session', { headers: { Authorization: `Bearer ${TOKEN}` } }, env)
    expect(await viaToken.json()).toMatchObject({ data: { role: 'super_admin', via: 'token' } })
    const mixed = await app.request('/api/admin/session', { headers: { Cookie: `${SESSION_COOKIE}=${editor.cookie}`, Authorization: 'Bearer nope' } }, env)
    expect(mixed.status).toBe(401)
  })

  it('cookie sessions can write only from the same origin (CSRF guard)', async () => {
    const editor = await signIn(env, 'editor')
    const body = JSON.stringify({ slug: 'oauth-made', section: 'linux', kind: 'cheatsheet', title: 'Створено через Google' })
    const headers = { Cookie: `${SESSION_COOKIE}=${editor.cookie}`, 'Content-Type': 'application/json' }
    expect((await app.request('/api/admin/entries', { method: 'POST', body, headers: { ...headers, Origin: 'https://evil.example' } }, env)).status).toBe(403)
    expect((await app.request('/api/admin/entries', { method: 'POST', body, headers: { ...headers, 'Sec-Fetch-Site': 'cross-site' } }, env)).status).toBe(403)
    expect((await app.request('/api/admin/entries', { method: 'POST', body, headers: { ...headers, Origin: ORIGIN } }, env)).status).toBe(201)
    const del = { headers: { Cookie: headers.Cookie, Origin: ORIGIN }, method: 'DELETE' }
    expect((await app.request('/api/admin/entries/oauth-made', del, env)).status).toBe(200)
  })

  it('expired, idle, revoked, unknown and malformed cookies are all rejected', async () => {
    const expired = await signIn(env, 'editor')
    await env.DB.prepare("UPDATE sessions SET expires_at = '2000-01-01T00:00:00Z' WHERE id = ?").bind(expired.sessionId).run()
    const idle = await signIn(env, 'editor')
    await env.DB.prepare("UPDATE sessions SET last_seen_at = '2000-01-01T00:00:00Z' WHERE id = ?").bind(idle.sessionId).run()
    const revoked = await signIn(env, 'editor')
    await env.DB.prepare("UPDATE sessions SET revoked_at = '2020-01-01T00:00:00Z' WHERE id = ?").bind(revoked.sessionId).run()
    const live = await signIn(env, 'editor')
    for (const value of [expired.cookie, idle.cookie, revoked.cookie, 'A'.repeat(43), 'junk', `${live.cookie}x`]) {
      expect((await get('/api/admin/session', value)).status, value).toBe(401)
    }
    expect((await get('/api/admin/session', live.cookie)).status).toBe(200)
  })

  it('last_seen_at is refreshed at most every 5 minutes', async () => {
    const user = await signIn(env, 'editor')
    const seen = async () => (await env.DB.prepare('SELECT last_seen_at AS t FROM sessions WHERE id = ?').bind(user.sessionId).first<{ t: string }>())?.t
    const fresh = await seen()
    await get('/api/auth/me', user.cookie)
    expect(await seen()).toBe(fresh) // no write for a session seen just now
    await env.DB.prepare("UPDATE sessions SET last_seen_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-10 minutes') WHERE id = ?").bind(user.sessionId).run()
    const old = await seen()
    await get('/api/auth/me', user.cookie)
    expect(await seen()).not.toBe(old)
  })

  it('POST /api/auth/logout ends the session server-side, clears the cookie and refuses cross-origin calls', async () => {
    const user = await signIn(env, 'author')
    expect((await app.request('/api/auth/logout', { method: 'POST', headers: { Origin: 'https://evil.example' } }, env)).status).toBe(403)
    const res = await app.request('/api/auth/logout', { method: 'POST', headers: { Origin: ORIGIN, Cookie: `${SESSION_COOKIE}=${user.cookie}` } }, env)
    expect(res.status).toBe(200)
    expect(cookiesOf(res).find((c) => c.startsWith(`${SESSION_COOKIE}=`))).toMatch(/Max-Age=0/)
    expect((await get('/api/auth/me', user.cookie)).status).toBe(401) // a copied cookie is dead too
    expect(await countRows("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'auth.logout' AND actor_id = ?", user.id)).toBe(1)
  })

  it('keeps returning 503 when neither APP_ACCESS_TOKEN nor Google login is configured', async () => {
    expect((await app.request('/api/admin/session', {}, { ...base, APP_ACCESS_TOKEN: undefined })).status).toBe(503)
    expect((await app.request('/api/admin/session', {}, { ...env, APP_ACCESS_TOKEN: undefined })).status).toBe(401)
  })
})
