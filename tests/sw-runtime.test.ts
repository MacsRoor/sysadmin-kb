// public/sw.js executed for real against an in-memory Cache Storage + fetch stub: cache-first shell (0 fetches for a
// cached file), batched parallel precache with per-file isolation, and the unchanged private/public API rules.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
// @ts-expect-error plain JS module without types
import { ONLINE_ONLY_ASSETS, PRECACHE_CONCURRENCY, SHELL_ASSETS, cacheNames } from '../public/js/sw-policy.js'

const ORIGIN = 'https://opornyk.fyi'
const POLICY_URL = pathToFileURL(join(process.cwd(), 'public/js/sw-policy.js')).href
const SOURCE = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8')
const VERSION = /const VERSION = '([^']+)'/.exec(SOURCE)![1]
const SHELL = cacheNames(VERSION).shell
const API = cacheNames(VERSION).api
const workDir = mkdtempSync(join(tmpdir(), 'kb-sw-'))
let loads = 0

afterAll(() => rmSync(workDir, { recursive: true, force: true }))
afterEach(() => { vi.unstubAllGlobals() })

const keyOf = (input: string | Request) => new URL(typeof input === 'string' ? input : input.url, ORIGIN).pathname + new URL(typeof input === 'string' ? input : input.url, ORIGIN).search

/** Minimal Cache Storage: named caches of path → Response. */
function fakeCaches() {
  const stores = new Map<string, Map<string, Response>>()
  const open = async (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map())
    const store = stores.get(name)!
    return {
      match: async (req: string | Request) => store.get(keyOf(req))?.clone(),
      put: async (req: string | Request, res: Response) => { store.set(keyOf(req), res) },
      keys: async () => [...store.keys()].map((k) => new Request(`${ORIGIN}${k}`)),
      delete: async (req: string | Request) => store.delete(keyOf(req)),
    }
  }
  return {
    stores,
    api: {
      open,
      keys: async () => [...stores.keys()],
      delete: async (name: string) => stores.delete(name),
      match: async (req: string | Request, { cacheName }: { cacheName?: string } = {}) => {
        const names = cacheName ? [cacheName] : [...stores.keys()]
        for (const name of names) { const hit = stores.get(name)?.get(keyOf(req)); if (hit) return hit.clone() }
        return undefined
      },
    },
  }
}

type FetchImpl = (req: Request) => Promise<Response>
const ok = (body = 'x', cacheControl = 'public, max-age=0, must-revalidate') => new Response(body, { status: 200, headers: { 'Cache-Control': cacheControl } })

/** Loads a fresh copy of sw.js with the given fetch; returns its listeners plus the fakes. */
async function loadWorker(fetchImpl: FetchImpl, { version = VERSION, caches = fakeCaches() } = {}) {
  const listeners: Record<string, (event: unknown) => void> = {}
  const fetchLog: string[] = []
  let active = 0
  let peak = 0
  const fetchSpy = vi.fn(async (input: Request | string) => {
    const req = typeof input === 'string' ? new Request(new URL(input, ORIGIN)) : input
    fetchLog.push(keyOf(req))
    active += 1
    peak = Math.max(peak, active)
    try {
      await new Promise((resolve) => setTimeout(resolve, 1))
      return await fetchImpl(req)
    } finally {
      active -= 1
    }
  })
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, fn: (event: unknown) => void) => { listeners[type] = fn },
    skipWaiting: vi.fn(async () => {}),
    clients: { claim: vi.fn(async () => {}) },
  }
  vi.stubGlobal('self', self)
  vi.stubGlobal('caches', caches.api)
  vi.stubGlobal('fetch', fetchSpy)
  // Request() needs absolute URLs in Node; the worker uses root-relative ones like a browser would.
  const NativeRequest = globalThis.Request
  vi.stubGlobal('Request', class extends NativeRequest {
    constructor(input: RequestInfo | URL, init?: RequestInit) { super(typeof input === 'string' ? new URL(input, ORIGIN) : input, init) }
  })
  const file = join(workDir, `sw-${++loads}.mjs`)
  writeFileSync(file, SOURCE.replace("from '/js/sw-policy.js'", `from '${POLICY_URL}'`).replace(`const VERSION = '${VERSION}'`, `const VERSION = '${version}'`))
  await import(/* @vite-ignore */ pathToFileURL(file).href)
  return { listeners, caches, fetchSpy, fetchLog, peak: () => peak, self }
}

/** Dispatches an event the way the browser would and waits for respondWith / waitUntil. */
async function dispatch(listener: (event: unknown) => void, init: Record<string, unknown> = {}) {
  const waits: Promise<unknown>[] = []
  let response: Promise<Response> | undefined
  listener({ ...init, waitUntil: (p: Promise<unknown>) => { waits.push(p) }, respondWith: (p: Promise<Response>) => { response = p } })
  const result = response ? await response : undefined
  const settled = await Promise.allSettled(waits)
  return { response: result, settled }
}

const request = (path: string) => new Request(`${ORIGIN}${path}`)
/** Node's Request refuses mode 'navigate'; the worker only reads these fields from a page load. */
const pageLoad = (path: string) => ({ method: 'GET', url: `${ORIGIN}${path}`, headers: new Headers(), mode: 'navigate' }) as unknown as Request

describe('sw.js install: batched, parallel, isolated precache', () => {
  it('precaches every shell file, at most PRECACHE_CONCURRENCY in flight (and really in parallel), none of the CMS', async () => {
    const sw = await loadWorker(async () => ok())
    const { settled } = await dispatch(sw.listeners.install)
    expect(settled.every((s) => s.status === 'fulfilled')).toBe(true)
    expect([...sw.caches.stores.get(SHELL)!.keys()].sort()).toEqual([...SHELL_ASSETS].sort())
    expect(sw.fetchSpy).toHaveBeenCalledTimes(SHELL_ASSETS.length)
    expect(sw.peak()).toBe(PRECACHE_CONCURRENCY)
    for (const path of ONLINE_ONLY_ASSETS) expect(sw.fetchLog, path).not.toContain(path)
    expect(sw.self.skipWaiting).toHaveBeenCalledTimes(1)
    // Straight from the server: never an HTTP-cached (possibly older) copy.
    expect((sw.fetchSpy.mock.calls[0][0] as Request).cache).toBe('reload')
  })

  it('one failing file does not stop the others; it is retried once and the install then succeeds', async () => {
    let tries = 0
    const sw = await loadWorker(async (req) => {
      if (keyOf(req) === '/js/views/tools/x509.js' && ++tries === 1) throw new TypeError('network')
      return ok()
    })
    const { settled } = await dispatch(sw.listeners.install)
    expect(settled.every((s) => s.status === 'fulfilled')).toBe(true)
    expect(tries).toBe(2)
    expect(sw.caches.stores.get(SHELL)!.size).toBe(SHELL_ASSETS.length)
  })

  it('a file still missing after the retry fails the install: the previous version keeps its complete offline copy', async () => {
    const sw = await loadWorker(async (req) => (keyOf(req) === '/js/views/tools/cron.js' ? new Response('nope', { status: 404 }) : ok()))
    const { settled } = await dispatch(sw.listeners.install)
    expect(settled.some((s) => s.status === 'rejected')).toBe(true)
    expect(sw.self.skipWaiting).not.toHaveBeenCalled()
    expect(sw.fetchLog.filter((p) => p === '/js/views/tools/cron.js')).toHaveLength(2)
    expect(sw.caches.stores.get(SHELL)!.size).toBe(SHELL_ASSETS.length - 1) // the rest was still fetched
  })
})

describe('sw.js fetch: cache-first shell', () => {
  async function installed() {
    const sw = await loadWorker(async () => ok('network'))
    await dispatch(sw.listeners.install)
    sw.fetchSpy.mockClear()
    return sw
  }

  it('a cached JS / CSS / icon / manifest file is answered from Cache Storage with 0 fetch() calls', async () => {
    const sw = await installed()
    for (const path of ['/js/main.js', '/js/views/tools/x509.js', '/css/app.css', '/icons/icon-192.png', '/favicon.svg', '/manifest.webmanifest']) {
      const { response, settled } = await dispatch(sw.listeners.fetch, { request: request(path) })
      expect(await response!.text(), path).toBe('network') // the precached body
      expect(settled, path).toEqual([]) // no background revalidation
    }
    expect(sw.fetchSpy).not.toHaveBeenCalled()
  })

  it('offline: every precached file still loads (fetch would throw)', async () => {
    const sw = await installed()
    sw.fetchSpy.mockImplementation(async () => { throw new TypeError('offline') })
    for (const path of SHELL_ASSETS.filter((p: string) => p !== '/')) {
      const { response } = await dispatch(sw.listeners.fetch, { request: request(path) })
      expect(response!.status, path).toBe(200)
    }
    expect(sw.fetchSpy).not.toHaveBeenCalled()
  })

  it('offline page loads of /privacy, /terms and /licenses get the cached shell, and legal.js comes from the cache', async () => {
    const sw = await loadWorker(async (req) => ok(keyOf(req) === '/' ? 'shell' : 'network'))
    await dispatch(sw.listeners.install)
    sw.fetchSpy.mockImplementation(async () => { throw new TypeError('offline') })
    for (const path of ['/privacy', '/terms', '/licenses']) {
      const { response } = await dispatch(sw.listeners.fetch, { request: pageLoad(path) })
      expect(response!.status, path).toBe(200)
      expect(await response!.text(), path).toBe('shell')
    }
    const { response } = await dispatch(sw.listeners.fetch, { request: request('/js/views/legal.js') })
    expect(response!.status).toBe(200)
  })

  it('a miss (CMS code) goes to the network once, is kept, and is cache-first afterwards', async () => {
    const sw = await installed()
    const first = await dispatch(sw.listeners.fetch, { request: request('/js/views/admin.js') })
    expect(first.response!.status).toBe(200)
    expect(sw.fetchSpy).toHaveBeenCalledTimes(1)
    await dispatch(sw.listeners.fetch, { request: request('/js/views/admin.js') })
    expect(sw.fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('CMS code cached on first use lands in the versioned shell cache, and the next release deletes it on activate', async () => {
    const sw = await installed()
    await dispatch(sw.listeners.fetch, { request: request('/js/views/admin-editor.js') })
    await dispatch(sw.listeners.fetch, { request: request('/js/tag-suggest.js') })
    expect(SHELL).toBe(`kb-shell-v${VERSION}`)
    expect(sw.caches.stores.get(SHELL)!.has('/js/views/admin-editor.js')).toBe(true)
    expect(sw.caches.stores.get(SHELL)!.has('/js/tag-suggest.js')).toBe(true)
    expect([...sw.caches.stores.keys()].filter((name) => name !== SHELL && name !== API)).toEqual([]) // no other cache

    // The next release (new VERSION) activates with the same Cache Storage: every old kb-* cache is gone.
    const next = await loadWorker(async () => ok('new'), { version: `${VERSION}-next`, caches: sw.caches })
    await dispatch(next.listeners.install)
    await dispatch(next.listeners.activate)
    expect(sw.caches.stores.has(SHELL)).toBe(false)
    expect([...sw.caches.stores.keys()]).toEqual([`kb-shell-v${VERSION}-next`])
    expect(sw.caches.stores.get(`kb-shell-v${VERSION}-next`)!.has('/js/views/admin-editor.js')).toBe(false)
  })

  it('a miss that is not cacheable (404, no-store) is passed through and never stored', async () => {
    const sw = await installed()
    sw.fetchSpy.mockImplementation(async () => new Response('gone', { status: 404 }))
    const { response } = await dispatch(sw.listeners.fetch, { request: request('/js/unknown.js') })
    expect(response!.status).toBe(404)
    expect(sw.caches.stores.get(SHELL)!.has('/js/unknown.js')).toBe(false)
  })
})

describe('sw.js: API isolation and self-heal are unchanged', () => {
  it('private API areas are never answered by the SW (no respondWith), public API stays network-first', async () => {
    const sw = await loadWorker(async () => ok('{"success":true}', 'public, max-age=60, stale-while-revalidate=600'))
    for (const path of ['/api/admin/entries', '/api/auth/status', '/api/users', '/api/sessions', '/api/audit', '/api/health']) {
      const { response } = await dispatch(sw.listeners.fetch, { request: request(path) })
      expect(response, path).toBeUndefined()
    }
    expect(sw.fetchSpy).not.toHaveBeenCalled()
    // Public read API: always asks the network first (and keeps a public copy for offline).
    await dispatch(sw.listeners.fetch, { request: request('/api/meta') })
    await dispatch(sw.listeners.fetch, { request: request('/api/meta') })
    expect(sw.fetchSpy).toHaveBeenCalledTimes(2)
    expect(sw.caches.stores.get(API)!.has('/api/meta')).toBe(true)
  })

  it('a wiped shell is refilled in parallel batches after an online page load, then throttled after a failure', async () => {
    const sw = await loadWorker(async (req) => (keyOf(req) === '/js/lazy.js' ? new Response('x', { status: 500 }) : ok()))
    // No install: the cache is empty, as after filtering software wiped it.
    await dispatch(sw.listeners.fetch, { request: pageLoad('/') })
    const shell = sw.caches.stores.get(SHELL)!
    expect(shell.size).toBe(SHELL_ASSETS.length - 1)
    expect(sw.peak()).toBe(PRECACHE_CONCURRENCY)
    const calls = sw.fetchSpy.mock.calls.length
    await dispatch(sw.listeners.fetch, { request: pageLoad('/') })
    expect(sw.fetchSpy.mock.calls.length).toBe(calls + 1) // only the page itself: heal is in its cooldown
  })
})
