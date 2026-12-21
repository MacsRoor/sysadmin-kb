import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type FetchHandler = (url: string, init?: RequestInit) => Response

function installBrowserStubs() {
  const store = new Map<string, string>()
  const sessionStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v) },
    removeItem: (k: string) => { store.delete(k) },
  }
  const events: CustomEvent[] = []
  vi.stubGlobal('sessionStorage', sessionStorage)
  vi.stubGlobal('localStorage', sessionStorage)
  vi.stubGlobal('document', { documentElement: { dataset: {} as Record<string, string> } })
  vi.stubGlobal('window', { dispatchEvent: (e: CustomEvent) => events.push(e) })
  return { store, events }
}

function mockApi(handler: FetchHandler) {
  const calls: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => { calls.push(`${init?.method ?? 'GET'} ${url}`); return handler(url, init) }))
  return calls
}

async function freshModule() {
  vi.resetModules()
  // @ts-expect-error plain JS module without types
  return import('../public/js/auth-state.js')
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe('auth-state (admin UI visibility)', () => {
  let env: ReturnType<typeof installBrowserStubs>
  beforeEach(() => { env = installBrowserStubs() })
  afterEach(() => vi.unstubAllGlobals())

  it('guest: no session, no token -> admin UI stays hidden, only the silent status probe is made', async () => {
    const calls = mockApi(() => json({ success: true, data: { authenticated: false, google: true } }))
    const { checkAuth, isAdmin } = await freshModule()
    const identity = await checkAuth()
    expect(identity).toMatchObject({ ok: false, google: true })
    expect(isAdmin()).toBe(false)
    expect((document.documentElement as unknown as { dataset: Record<string, string> }).dataset.admin).toBe('false')
    expect(calls).toEqual(['GET /api/auth/status'])
  })

  it('Google session -> admin, and a stale token is dropped so it cannot shadow the cookie', async () => {
    env.store.set('kb.admin.token', JSON.stringify('stale'))
    mockApi(() => json({ success: true, data: { authenticated: true, email: 'me@gmail.com', google: true } }))
    const { checkAuth, isAdmin } = await freshModule()
    expect(await checkAuth()).toMatchObject({ ok: true, kind: 'google', email: 'me@gmail.com' })
    expect(isAdmin()).toBe(true)
    expect((document.documentElement as unknown as { dataset: Record<string, string> }).dataset.admin).toBe('true')
    expect(env.store.has('kb.admin.token')).toBe(false)
    expect(env.events.at(-1)?.type).toBe('kb:auth')
  })

  it('valid token in sessionStorage -> admin; invalid token -> cleared and hidden', async () => {
    env.store.set('kb.admin.token', JSON.stringify('good'))
    mockApi((url, init) => {
      if (url === '/api/auth/status') return json({ success: true, data: { authenticated: false, google: false } })
      const auth = (init?.headers as Record<string, string>)?.Authorization
      return auth === 'Bearer good' ? json({ success: true, data: {} }) : json({ success: false, error: 'no' }, 401)
    })
    const { checkAuth, isAdmin } = await freshModule()
    expect(await checkAuth()).toMatchObject({ ok: true, kind: 'token' })
    expect(isAdmin()).toBe(true)
    env.store.set('kb.admin.token', JSON.stringify('bad'))
    expect(await checkAuth({ force: true })).toMatchObject({ ok: false, message: 'Невірний токен.' })
    expect(isAdmin()).toBe(false)
    expect(env.store.has('kb.admin.token')).toBe(false)
  })

  it('caches the startup check and setLoggedOut hides admin UI immediately', async () => {
    const calls = mockApi(() => json({ success: true, data: { authenticated: true, email: 'me@gmail.com', google: true } }))
    const { checkAuth, isAdmin, setLoggedOut } = await freshModule()
    await checkAuth()
    await checkAuth()
    expect(calls).toHaveLength(1)
    setLoggedOut()
    expect(isAdmin()).toBe(false)
    expect((document.documentElement as unknown as { dataset: Record<string, string> }).dataset.admin).toBe('false')
    expect(await checkAuth()).toMatchObject({ ok: false })
    expect(calls).toHaveLength(1) // logout result is cached; no extra probe
  })

  it('network failure never throws and keeps admin UI hidden', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline') }))
    const { checkAuth, isAdmin } = await freshModule()
    expect(await checkAuth()).toMatchObject({ ok: false })
    expect(isAdmin()).toBe(false)
  })
})
