import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Call = { url: string, init: RequestInit & { headers: Record<string, string> } }

function installStubs() {
  const data = new Map<string, string>()
  const storage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => { data.set(k, v) },
    removeItem: (k: string) => { data.delete(k) },
  }
  vi.stubGlobal('sessionStorage', storage)
  vi.stubGlobal('localStorage', storage)
  const calls: Call[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: Call['init']) => {
    calls.push({ url, init })
    return new Response(JSON.stringify({ success: true, data: { slug: 'x', sections: [], tags: [] } }), { status: 200 })
  }))
  return { data, calls }
}

async function freshApi() {
  vi.resetModules()
  // @ts-expect-error plain JS module without types
  return import('../public/js/api.js')
}

describe('client: fresh reads after an admin change', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-23T10:00:00Z')) })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

  it('ordinary browsing keeps the normal HTTP cache and sends no extra headers', async () => {
    const { calls } = installStubs()
    const { api } = await freshApi()
    await api.meta()
    await api.list({ tag: 'docker' })
    for (const { init } of calls) {
      expect(init.cache).toBe('default')
      expect(init.headers).not.toHaveProperty('X-KB-Fresh')
      expect(init.headers).not.toHaveProperty('Authorization')
    }
  })

  it('after create / update / delete, public reads bypass browser + edge caches for the window', async () => {
    const { calls } = installStubs()
    const { api, adminToken, FRESH_WINDOW_MS } = await freshApi()
    adminToken.set('tok-123')
    for (const mutate of [() => api.create({}), () => api.update('a', {}), () => api.trash('a'), () => api.transition('a', 'published')]) {
      vi.setSystemTime(new Date('2026-12-23T10:00:00Z'))
      calls.length = 0
      await mutate()
      expect(calls[0].init.cache).toBe('no-store') // the mutation itself
      await api.meta()
      expect(calls[1].init.cache).toBe('reload') // skips max-age=60 and stores the fresh copy
      expect(calls[1].init.headers['X-KB-Fresh']).toBe('1')
      expect(calls[1].init.headers.Authorization).toBe('Bearer tok-123') // lets the Worker trust the header
    }
    vi.setSystemTime(Date.now() + FRESH_WINDOW_MS + 1000)
    await api.list({})
    const last = calls.at(-1)!
    expect(last.init.cache).toBe('default') // window over: back to normal caching
    expect(last.init.headers).not.toHaveProperty('X-KB-Fresh')
  })

  it('a failed mutation does not switch caching off', async () => {
    const { calls } = installStubs()
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: Call['init']) => {
      calls.push({ url, init })
      return new Response(JSON.stringify({ success: false, error: 'bad' }), { status: 400 })
    }))
    const { api, contentRecentlyChanged } = await freshApi()
    await expect(api.create({})).rejects.toThrow('bad')
    expect(contentRecentlyChanged()).toBe(false)
  })
})
