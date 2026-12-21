import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import app from '../src/index'
import { SESSION_COOKIE, signSession, verifySession } from '../src/auth/session'
import type { Env } from '../src/types'
import { TOKEN, createTestEnv } from './helpers'

const SECRET = 's'.repeat(40)
const ORIGIN = 'http://localhost'
let base: Env
let env: Env
let dispose: () => Promise<void>

beforeAll(async () => {
  ({ env: base, dispose } = await createTestEnv())
  env = { ...base, GOOGLE_CLIENT_ID: 'cid.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'csecret', SESSION_SECRET: SECRET, ALLOWED_ADMIN_EMAIL: ' Admin@Example.com , ops@example.com ' }
}, 60_000)
afterAll(async () => dispose?.())
afterEach(() => vi.restoreAllMocks())

const cookiesOf = (res: Response) => res.headers.getSetCookie()
const cookieValue = (res: Response, name: string) => cookiesOf(res).find((c) => c.startsWith(`${name}=`))?.split(';')[0].slice(name.length + 1)

function mockGoogle(userinfo: Record<string, unknown> | null, tokenStatus = 200) {
  const realFetch = globalThis.fetch
  const calls: { url: string; body?: string }[] = []
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (url === 'https://oauth2.googleapis.com/token') {
      calls.push({ url, body: String(init?.body) })
      return new Response(JSON.stringify({ access_token: 'at-123', id_token: 'x' }), { status: tokenStatus })
    }
    if (url === 'https://openidconnect.googleapis.com/v1/userinfo') {
      calls.push({ url })
      return userinfo ? Response.json(userinfo) : new Response('nope', { status: 401 })
    }
    return realFetch(input as RequestInfo, init)
  })
  return calls
}

async function startLogin() {
  const res = await app.request('/api/auth/google', {}, env)
  const location = new URL(res.headers.get('location') ?? '')
  return { res, location, stateCookie: cookieValue(res, 'kb_oauth_state') ?? '' }
}

async function callback(query: string, stateCookie: string) {
  return app.request(`/api/auth/google/callback?${query}`, { headers: { Cookie: `kb_oauth_state=${stateCookie}` } }, env)
}

async function loginAs(email: string, verified = true) {
  mockGoogle({ email, email_verified: verified })
  const { location, stateCookie } = await startLogin()
  return callback(`code=abc&state=${location.searchParams.get('state')}`, stateCookie)
}

describe('session tokens', () => {
  it('round-trips and rejects tampering, wrong secret and expiry', async () => {
    const token = await signSession({ email: 'a@b.c', exp: 2_000_000_000 }, SECRET)
    expect(await verifySession(token, SECRET, 1_000)).toEqual({ email: 'a@b.c', exp: 2_000_000_000 })
    const [body, sig] = token.split('.')
    const forged = Buffer.from(JSON.stringify({ email: 'evil@x.y', exp: 2_000_000_000 })).toString('base64url')
    expect(await verifySession(`${forged}.${sig}`, SECRET, 1_000)).toBeNull()
    expect(await verifySession(`${body}.${sig}x`, SECRET, 1_000)).toBeNull()
    expect(await verifySession(token, 'x'.repeat(40), 1_000)).toBeNull()
    expect(await verifySession(token, SECRET, 2_000_000_001)).toBeNull()
    expect(await verifySession('garbage', SECRET)).toBeNull()
  })
})

describe('GET /api/auth/google', () => {
  it('redirects to Google with state, PKCE and a dynamic redirect_uri, setting a short-lived state cookie', async () => {
    const { res, location, stateCookie } = await startLogin()
    expect(res.status).toBe(302)
    expect(location.origin + location.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(Object.fromEntries(location.searchParams)).toMatchObject({
      client_id: 'cid.apps.googleusercontent.com',
      redirect_uri: `${ORIGIN}/api/auth/google/callback`,
      response_type: 'code',
      scope: 'openid email',
      code_challenge_method: 'S256',
    })
    expect(location.searchParams.get('state')?.length).toBeGreaterThan(30)
    expect(stateCookie.startsWith(`${location.searchParams.get('state')}.`)).toBe(true)
    const raw = cookiesOf(res).find((c) => c.startsWith('kb_oauth_state='))!
    expect(raw).toMatch(/HttpOnly/i)
    expect(raw).toMatch(/SameSite=Lax/i)
    expect(raw).toMatch(/Max-Age=600/)
    expect(res.headers.get('cache-control')).toBe('no-store')
  })

  it('returns 503 when Google login is not fully configured', async () => {
    expect((await app.request('/api/auth/google', {}, base)).status).toBe(503)
    expect((await app.request('/api/auth/google', {}, { ...env, SESSION_SECRET: 'short' })).status).toBe(503)
  })
})

describe('GET /api/auth/google/callback', () => {
  it('logs in an allowed, verified email and issues a signed 7-day session cookie', async () => {
    const calls = mockGoogle({ email: 'ADMIN@example.com', email_verified: true })
    const { location, stateCookie } = await startLogin()
    const res = await callback(`code=the-code&state=${location.searchParams.get('state')}`, stateCookie)
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('/#/admin')
    const raw = cookiesOf(res).find((c) => c.startsWith(`${SESSION_COOKIE}=`))!
    expect(raw).toMatch(/HttpOnly/i)
    expect(raw).toMatch(/Secure/i)
    expect(raw).toMatch(/SameSite=Lax/i)
    expect(raw).toMatch(/Path=\//)
    expect(raw).toMatch(/Max-Age=604800/)
    expect(cookiesOf(res).some((c) => c.startsWith('kb_oauth_state=;') || /kb_oauth_state=.*Max-Age=0/.test(c))).toBe(true)
    const tokenBody = new URLSearchParams(calls[0].body)
    expect(Object.fromEntries(tokenBody)).toMatchObject({ code: 'the-code', grant_type: 'authorization_code', redirect_uri: `${ORIGIN}/api/auth/google/callback`, client_secret: 'csecret' })
    expect(tokenBody.get('code_verifier')).toBe(stateCookie.split('.')[1])
    const session = await verifySession(cookieValue(res, SESSION_COOKIE)!, SECRET)
    expect(session?.email).toBe('admin@example.com')
  })

  it.each([
    ['state mismatch', 'code=c&state=WRONG', 'state'],
    ['missing code', 'state=STATE', 'state'],
    ['user cancelled', 'error=access_denied&state=STATE', 'denied'],
  ])('rejects %s', async (_name, query, code) => {
    mockGoogle({ email: 'admin@example.com', email_verified: true })
    const { location, stateCookie } = await startLogin()
    const res = await callback(query.replace('STATE', location.searchParams.get('state')!), stateCookie)
    expect(res.headers.get('location')).toBe(`/#/admin?auth_error=${code}`)
    expect(cookieValue(res, SESSION_COOKIE)).toBeUndefined()
  })

  it('rejects a callback without the state cookie (CSRF / login fixation)', async () => {
    const { location } = await startLogin()
    const res = await app.request(`/api/auth/google/callback?code=c&state=${location.searchParams.get('state')}`, {}, env)
    expect(res.headers.get('location')).toBe('/#/admin?auth_error=state')
  })

  it.each([
    ['unverified email', { email: 'admin@example.com', email_verified: false }, 'unverified'],
    ['email_verified as string is not trusted', { email: 'admin@example.com', email_verified: 'true' }, 'unverified'],
    ['email not on the allow-list', { email: 'intruder@gmail.com', email_verified: true }, 'forbidden'],
    ['no email from userinfo', {}, 'google'],
  ])('rejects %s', async (_name, info, code) => {
    mockGoogle(info)
    const { location, stateCookie } = await startLogin()
    const res = await callback(`code=c&state=${location.searchParams.get('state')}`, stateCookie)
    expect(res.headers.get('location')).toBe(`/#/admin?auth_error=${code}`)
    expect(cookieValue(res, SESSION_COOKIE)).toBeUndefined()
  })

  it('handles a failed token exchange', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    mockGoogle({ email: 'admin@example.com', email_verified: true }, 400)
    const { location, stateCookie } = await startLogin()
    const res = await callback(`code=c&state=${location.searchParams.get('state')}`, stateCookie)
    expect(res.headers.get('location')).toBe('/#/admin?auth_error=google')
  })
})

describe('session usage', () => {
  async function sessionCookie(email = 'ops@example.com') {
    const res = await loginAs(email)
    vi.restoreAllMocks()
    return `${SESSION_COOKIE}=${cookieValue(res, SESSION_COOKIE)}`
  }

  it('GET /api/auth/me reports the email, or 401 with the google flag', async () => {
    const cookie = await sessionCookie()
    const me = await app.request('/api/auth/me', { headers: { Cookie: cookie } }, env)
    expect(await me.json()).toMatchObject({ success: true, data: { authenticated: true, email: 'ops@example.com' } })
    const anon = await app.request('/api/auth/me', {}, env)
    expect(anon.status).toBe(401)
    expect(await anon.json()).toMatchObject({ success: false, google: true })
    expect(await (await app.request('/api/auth/me', {}, base)).json()).toMatchObject({ google: false })
  })

  it('GET /api/auth/status is always 200 (no console noise) and mirrors the session', async () => {
    const cookie = await sessionCookie()
    const anon = await app.request('/api/auth/status', {}, env)
    expect(anon.status).toBe(200)
    expect(await anon.json()).toMatchObject({ data: { authenticated: false, google: true } })
    const authed = await app.request('/api/auth/status', { headers: { Cookie: cookie } }, env)
    expect(await authed.json()).toMatchObject({ data: { authenticated: true, email: 'ops@example.com', google: true } })
    expect(authed.headers.get('cache-control')).toBe('no-store')
  })

  it('admin middleware accepts the session cookie, and still accepts the Bearer token', async () => {
    const cookie = await sessionCookie()
    expect((await app.request('/api/admin/session', { headers: { Cookie: cookie } }, env)).status).toBe(200)
    expect((await app.request('/api/admin/session', { headers: { Authorization: `Bearer ${TOKEN}` } }, env)).status).toBe(200)
    // a wrong Bearer header is rejected even if a valid cookie is present
    expect((await app.request('/api/admin/session', { headers: { Cookie: cookie, Authorization: 'Bearer nope' } }, env)).status).toBe(401)
  })

  it('cookie sessions can write only from the same origin (CSRF guard)', async () => {
    const cookie = await sessionCookie()
    const body = JSON.stringify({ slug: 'oauth-made', section: 'linux', kind: 'cheatsheet', title: 'Створено через Google' })
    const headers = { Cookie: cookie, 'Content-Type': 'application/json' }
    const evil = await app.request('/api/admin/entries', { method: 'POST', body, headers: { ...headers, Origin: 'https://evil.example' } }, env)
    expect(evil.status).toBe(403)
    const crossSite = await app.request('/api/admin/entries', { method: 'POST', body, headers: { ...headers, 'Sec-Fetch-Site': 'cross-site' } }, env)
    expect(crossSite.status).toBe(403)
    const same = await app.request('/api/admin/entries', { method: 'POST', body, headers: { ...headers, Origin: ORIGIN } }, env)
    expect(same.status).toBe(201)
    expect((await app.request('/api/admin/entries/oauth-made', { method: 'DELETE', headers: { Cookie: cookie, Origin: ORIGIN } }, env)).status).toBe(200)
  })

  it('accepts ";" as well as "," in ALLOWED_ADMIN_EMAIL', async () => {
    const cookie = await sessionCookie('ops@example.com')
    const semicolons = { ...env, ALLOWED_ADMIN_EMAIL: 'admin@example.com;OPS@example.com' }
    expect((await app.request('/api/admin/session', { headers: { Cookie: cookie } }, semicolons)).status).toBe(200)
  })

  it('removing an email from ALLOWED_ADMIN_EMAIL revokes existing sessions', async () => {
    const cookie = await sessionCookie('ops@example.com')
    const revoked = { ...env, ALLOWED_ADMIN_EMAIL: 'admin@example.com' }
    expect((await app.request('/api/admin/session', { headers: { Cookie: cookie } }, revoked)).status).toBe(401)
  })

  it('forged or expired cookies are rejected', async () => {
    const expired = await signSession({ email: 'ops@example.com', exp: 1 }, SECRET)
    const forged = await signSession({ email: 'ops@example.com', exp: 2_000_000_000 }, 'z'.repeat(40))
    for (const value of [expired, forged, 'junk']) {
      expect((await app.request('/api/admin/session', { headers: { Cookie: `${SESSION_COOKIE}=${value}` } }, env)).status).toBe(401)
    }
  })

  it('POST /api/auth/logout clears the cookie, and refuses cross-origin calls', async () => {
    expect((await app.request('/api/auth/logout', { method: 'POST', headers: { Origin: 'https://evil.example' } }, env)).status).toBe(403)
    const res = await app.request('/api/auth/logout', { method: 'POST', headers: { Origin: ORIGIN } }, env)
    expect(res.status).toBe(200)
    const raw = cookiesOf(res).find((c) => c.startsWith(`${SESSION_COOKIE}=`))!
    expect(raw).toMatch(/Max-Age=0/)
  })

  it('keeps returning 503 when neither APP_ACCESS_TOKEN nor Google login is configured', async () => {
    expect((await app.request('/api/admin/session', {}, { ...base, APP_ACCESS_TOKEN: undefined })).status).toBe(503)
    expect((await app.request('/api/admin/session', {}, { ...env, APP_ACCESS_TOKEN: undefined })).status).toBe(401)
  })
})
