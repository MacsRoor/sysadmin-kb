import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
// @ts-expect-error plain JS module without types
import { CLEAR_API_MESSAGE, HEAL_COOLDOWN_MS, MAX_API_ENTRIES, ONLINE_ONLY_ASSETS, canHeal, SHELL_ASSETS, apiCaches, cacheNames, classifyRequest, isCacheableResponse, keysToTrim, messageAction, missingAssets, staleCaches } from '../public/js/sw-policy.js'
import { PRIVATE_PREFIXES } from '../src/http'

const ORIGIN = 'https://opornyk.fyi'
const PUBLIC_DIR = new URL('../public/', import.meta.url)
const read = (path: string) => readFileSync(new URL(path, PUBLIC_DIR), 'utf8')
const get = (path: string, extra: Record<string, unknown> = {}) => classifyRequest({ method: 'GET', url: `${ORIGIN}${path}`, headers: {}, mode: 'cors', ...extra }, ORIGIN)
const res = (cacheControl: string | null, status = 200, type = 'basic') => ({ status, type, headers: new Headers(cacheControl === null ? {} : { 'Cache-Control': cacheControl }) })

describe('service worker: what may be cached', () => {
  it('allow-listed public GET API routes go through the API cache', () => {
    expect(get('/api/meta')).toBe('api')
    expect(get('/api/entries')).toBe('api')
    expect(get('/api/entries?section=linux&tag=docker&tag=nginx&sort=severity')).toBe('api')
    expect(get('/api/entries/tls-cert-check')).toBe('api')
  })

  it('admin, auth, health, unknown API routes and odd slugs are never touched', () => {
    for (const path of ['/api/admin/entries', '/api/admin/session', '/api/admin', '/api/auth/me', '/api/auth/status', '/api/auth/google',
      '/api/auth/google/callback?code=x', '/api/health', '/api/entries/a/b', '/api/entries/Bad_Slug', '/api/entries/..%2Fadmin', '/api', '/api/']) {
      expect(get(path), path).toBe('bypass')
    }
  })

  it('every private API area of the Worker (CMS, users, sessions, audit, auth) is bypassed, sub-paths and queries too', () => {
    for (const prefix of PRIVATE_PREFIXES) {
      for (const path of [prefix, `${prefix}/`, `${prefix}/1`, `${prefix}/1/role?x=1`, `${prefix}?limit=5`]) expect(get(path), path).toBe('bypass')
    }
    for (const path of ['/api/users', '/api/users/3/role', '/api/sessions', '/api/sessions/7', '/api/audit?action=user.role']) expect(get(path), path).toBe('bypass')
  })

  it('requests with Authorization or X-KB-Fresh are never touched (Headers object or plain object, any case)', () => {
    expect(get('/api/meta', { headers: new Headers({ Authorization: 'Bearer t' }) })).toBe('bypass')
    expect(get('/api/entries', { headers: new Headers({ 'X-KB-Fresh': '1' }) })).toBe('bypass')
    expect(get('/api/entries/x', { headers: { 'x-kb-fresh': '1' } })).toBe('bypass')
    expect(get('/js/main.js', { headers: { authorization: 'Bearer t' } })).toBe('bypass')
  })

  it.each(['POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS'])('%s is never touched', (method) => {
    expect(classifyRequest({ method, url: `${ORIGIN}/api/entries`, headers: {} }, ORIGIN)).toBe('bypass')
    expect(classifyRequest({ method, url: `${ORIGIN}/api/admin/entries/x`, headers: {} }, ORIGIN)).toBe('bypass')
  })

  it('other origins, the SW itself and unknown paths are bypassed; the shell and navigations are handled', () => {
    expect(classifyRequest({ method: 'GET', url: 'https://accounts.google.com/o/oauth2/v2/auth', headers: {} }, ORIGIN)).toBe('bypass')
    expect(classifyRequest({ method: 'GET', url: 'not a url', headers: {} }, ORIGIN)).toBe('bypass')
    expect(get('/sw.js')).toBe('bypass')
    expect(get('/robots.txt')).toBe('bypass')
    expect(get('/')).toBe('shell')
    expect(get('/js/views/tools/x509.js')).toBe('shell')
    expect(get('/css/app.css')).toBe('shell')
    expect(get('/icons/icon-192.png')).toBe('shell')
    expect(get('/manifest.webmanifest')).toBe('shell')
    expect(get('/privacy', { mode: 'navigate' })).toBe('navigate')
    expect(get('/', { mode: 'navigate' })).toBe('navigate')
  })

  it('responses: only 200 + public, never private / no-store; shell needs no explicit public', () => {
    expect(isCacheableResponse(res('public, max-age=60, stale-while-revalidate=600'))).toBe(true)
    expect(isCacheableResponse(res('public, max-age=60, s-maxage=120'))).toBe(true)
    expect(isCacheableResponse(res('Public'))).toBe(true)
    expect(isCacheableResponse(res('no-store'))).toBe(false)
    expect(isCacheableResponse(res('private, max-age=60'))).toBe(false)
    expect(isCacheableResponse(res('public, private'))).toBe(false)
    expect(isCacheableResponse(res('public, no-store'))).toBe(false)
    expect(isCacheableResponse(res('max-age=60'))).toBe(false) // unmarked API answer = treated as private
    expect(isCacheableResponse(res(null))).toBe(false)
    expect(isCacheableResponse(res('public', 404))).toBe(false)
    expect(isCacheableResponse(res('public', 206))).toBe(false)
    expect(isCacheableResponse(res('public', 200, 'opaque'))).toBe(false)
    expect(isCacheableResponse(res('public', 200, 'opaqueredirect'))).toBe(false)
    expect(isCacheableResponse(res('max-age=0, must-revalidate'), { requirePublic: false })).toBe(true)
    expect(isCacheableResponse(res(null), { requirePublic: false })).toBe(true)
    expect(isCacheableResponse(res('no-store'), { requirePublic: false })).toBe(false)
    expect(isCacheableResponse(res('private'), { requirePublic: false })).toBe(false)
  })
})

describe('service worker: cache housekeeping and messages', () => {
  it('versioned names; activate deletes every older kb-* cache but nothing foreign', () => {
    expect(cacheNames('0.6.0')).toEqual({ shell: 'kb-shell-v0.6.0', api: 'kb-api-v0.6.0' })
    const keys = ['kb-shell-v0.5.0', 'kb-api-v0.5.0', 'kb-shell-v0.6.0', 'kb-api-v0.6.0', 'kb-old', 'other-app']
    expect(staleCaches(keys, '0.6.0')).toEqual(['kb-shell-v0.5.0', 'kb-api-v0.5.0', 'kb-old'])
    expect(apiCaches(keys)).toEqual(['kb-api-v0.5.0', 'kb-api-v0.6.0'])
  })

  it('self-heal: lists exactly the shell files missing from a (partly) wiped cache', () => {
    expect(missingAssets([])).toEqual(SHELL_ASSETS)
    expect(missingAssets(SHELL_ASSETS)).toEqual([])
    expect(missingAssets(SHELL_ASSETS.filter((p: string) => p !== '/js/main.js' && p !== '/'))).toEqual(['/', '/js/main.js'])
  })

  it('self-heal throttle: free when nothing failed, paused for the cooldown after a failure', () => {
    const now = Date.UTC(2026, 11, 26, 12)
    expect(canHeal(0, now)).toBe(true)
    expect(canHeal(now - 1000, now)).toBe(false)
    expect(canHeal(now - HEAL_COOLDOWN_MS + 1, now)).toBe(false)
    expect(canHeal(now - HEAL_COOLDOWN_MS, now)).toBe(true)
  })

  it('sw.js self-heal: per-file fetch (no atomic addAll), guarded by canHeal and a single in-flight run', () => {
    const sw = read('sw.js')
    const heal = sw.slice(sw.indexOf('function ensureShell'), sw.indexOf('const timeout'))
    expect(heal).toContain('canHeal(healFailedAt, Date.now())')
    expect(heal).toMatch(/if \(healing \|\|/)
    expect(sw).not.toContain('addAll')
    expect(heal).toContain('await fetchAssets(cache, missing)')
    const store = sw.slice(sw.indexOf('async function storeAsset'), sw.indexOf('const fetchAssets'))
    expect(store).toContain('isCacheableResponse(response, { requirePublic: false })')
    // Only an online page load triggers it — never a fetch/API/shell request (no self-feeding loop).
    expect(sw.match(/(?<!function )ensureShell\(\)/g)).toHaveLength(1)
    expect(sw.slice(sw.indexOf('async function navigate'))).toContain('event.waitUntil(ensureShell())')
  })

  it('API cache is capped: oldest entries are evicted first', () => {
    const keys = Array.from({ length: MAX_API_ENTRIES + 3 }, (_, i) => `k${i}`)
    expect(keysToTrim(keys)).toEqual(['k0', 'k1', 'k2'])
    expect(keysToTrim(keys.slice(0, 10))).toEqual([])
  })

  it('clear message: only the known type, only from our origin', () => {
    expect(messageAction({ type: CLEAR_API_MESSAGE }, ORIGIN, ORIGIN)).toBe('clear-api')
    expect(messageAction({ type: CLEAR_API_MESSAGE }, undefined, ORIGIN)).toBe('clear-api')
    expect(messageAction({ type: CLEAR_API_MESSAGE }, 'https://evil.example', ORIGIN)).toBeNull()
    expect(messageAction({ type: 'kb:other' }, ORIGIN, ORIGIN)).toBeNull()
    expect(messageAction(CLEAR_API_MESSAGE, ORIGIN, ORIGIN)).toBeNull()
    expect(messageAction(null, ORIGIN, ORIGIN)).toBeNull()
  })
})

describe('service worker: shell list, version, headers and manifest stay in sync with public/', () => {
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    return statSync(full).isDirectory() ? walk(full) : [full]
  })

  it('precache lists every JS/CSS/icon file (a new module can never be missing offline) except the CMS code', () => {
    const root = PUBLIC_DIR.pathname.replace(/^\/([A-Za-z]:)/, '$1')
    const files = walk(root).map((f) => `/${relative(root, f).replace(/\\/g, '/')}`)
      .filter((f) => /\.(js|css|svg|png|webmanifest)$/.test(f) && f !== '/sw.js')
    expect([...SHELL_ASSETS, ...ONLINE_ONLY_ASSETS].sort()).toEqual(['/', ...files].sort())
    expect(new Set([...SHELL_ASSETS, ...ONLINE_ONLY_ASSETS]).size).toBe(SHELL_ASSETS.length + ONLINE_ONLY_ASSETS.length)
    // Online-only = exactly the CMS: the admin views and the two modules only the editor uses.
    expect(ONLINE_ONLY_ASSETS.every((p: string) => /^\/js\/views\/admin(-[a-z]+)?\.js$/.test(p) || ['/js/editor-rules.js', '/js/tag-suggest.js'].includes(p))).toBe(true)
    expect(files.filter((f) => /^\/js\/views\/admin/.test(f)).every((f) => ONLINE_ONLY_ASSETS.includes(f))).toBe(true)
  })

  it('every module a public page can reach (static or import()) is precached: offline never hits a missing file', () => {
    const seen = new Set<string>()
    const visit = (path: string) => {
      if (seen.has(path)) return
      seen.add(path)
      const source = read(path.slice(1))
      for (const [, spec] of source.matchAll(/(?:from|import\()\s*'(\.{1,2}\/[^']+\.js)'/g)) {
        const next = new URL(spec, `https://x${path}`).pathname
        if (next !== '/js/views/admin.js') visit(next) // the CMS route itself is online-only
      }
    }
    visit('/js/main.js')
    for (const path of seen) expect(SHELL_ASSETS, path).toContain(path)
    for (const id of ['chmod', 'cidr', 'cron', 'systemd', 'nginx', 'commands', 'x509']) expect(seen.has(`/js/views/tools/${id}.js`), id).toBe(true)
    for (const page of ['entry', 'guides', 'legal', 'not-found', 'tools']) expect(seen.has(`/js/views/${page}.js`), page).toBe(true)
    expect([...seen].filter((p) => ONLINE_ONLY_ASSETS.includes(p))).toEqual([])
  })

  it('sw.js VERSION equals package.json (bumped with every release, so old caches get deleted)', () => {
    const version = /const VERSION = '([^']+)'/.exec(read('sw.js'))?.[1]
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    expect(version).toBe(pkg.version)
    expect(read('index.html')).toContain(`<span class="brand-tag">v${version}</span>`)
  })

  it('_headers: CSP allows our own worker + manifest only; /sw.js is never served from the HTTP cache', () => {
    const headers = read('_headers')
    const csp = /Content-Security-Policy: (.+)/.exec(headers)?.[1] ?? ''
    expect(csp).toContain("worker-src 'self'")
    expect(csp).toContain("manifest-src 'self'")
    expect(csp).toContain("script-src 'self';")
    expect(csp).not.toMatch(/unsafe-(inline|eval)/)
    expect(headers).toMatch(/^\/sw\.js\r?\n\s+Cache-Control: no-cache\s*$/m)
  })

  it('manifest: standalone, start_url /, Ukrainian, icons exist with the declared PNG sizes (incl. maskable)', () => {
    const manifest = JSON.parse(read('manifest.webmanifest'))
    expect(manifest).toMatchObject({ start_url: '/', scope: '/', display: 'standalone', lang: 'uk', short_name: 'Опорник' })
    expect(manifest.icons.some((i: { purpose: string }) => i.purpose === 'maskable')).toBe(true)
    for (const icon of manifest.icons as { src: string, sizes: string, type: string }[]) {
      const bytes = readFileSync(new URL(`.${icon.src}`, PUBLIC_DIR))
      if (icon.type === 'image/png') {
        const [w, h] = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)]
        expect(`${w}x${h}`, icon.src).toBe(icon.sizes)
      }
      expect(SHELL_ASSETS).toContain(icon.src)
    }
    expect(read('index.html')).toContain('<link rel="manifest" href="/manifest.webmanifest">')
  })
})

describe('page side: offline.js and api.js', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules() })

  function stubBrowser() {
    const deleted: string[] = []
    const posted: unknown[] = []
    const store = new Map<string, string>()
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) }, removeItem: (k: string) => { store.delete(k) } }
    vi.stubGlobal('sessionStorage', storage)
    vi.stubGlobal('localStorage', storage)
    vi.stubGlobal('caches', {
      keys: async () => ['kb-shell-v0.6.0', 'kb-api-v0.6.0', 'kb-api-v0.5.0', 'other'],
      delete: async (key: string) => { deleted.push(key); return true },
    })
    vi.stubGlobal('navigator', { onLine: true, serviceWorker: { controller: { postMessage: (m: unknown) => posted.push(m) } } })
    return { deleted, posted }
  }

  it('clearApiCache tells the SW and deletes only kb-api-* caches', async () => {
    const { deleted, posted } = stubBrowser()
    // @ts-expect-error plain JS module without types
    const { clearApiCache } = await import('../public/js/offline.js')
    await clearApiCache()
    expect(posted).toEqual([{ type: CLEAR_API_MESSAGE }])
    expect(deleted.sort()).toEqual(['kb-api-v0.5.0', 'kb-api-v0.6.0'])
  })

  it('clearApiCache never throws without a SW / Cache API (old browsers, blocked storage)', async () => {
    vi.stubGlobal('navigator', {})
    vi.stubGlobal('caches', { keys: async () => { throw new Error('SecurityError') } })
    // @ts-expect-error plain JS module without types
    const { clearApiCache } = await import('../public/js/offline.js')
    await expect(clearApiCache()).resolves.toBeUndefined()
  })

  it.each([['POST', 'create'], ['PUT', 'update'], ['DELETE', 'trash'], ['POST', 'transition']])('a successful admin %s clears the offline API cache', async (_method, call) => {
    const { deleted, posted } = stubBrowser()
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: true, data: {} }), { status: 200 })))
    // @ts-expect-error plain JS module without types
    const { api } = await import('../public/js/api.js')
    const args = call === 'create' ? [{ slug: 'x' }] : call === 'update' ? ['x', { slug: 'x' }] : ['x']
    await api[call](...args)
    expect(posted).toEqual([{ type: CLEAR_API_MESSAGE }])
    expect(deleted).toContain('kb-api-v0.6.0')
  })

  it('a failed admin mutation keeps the cache (nothing changed on the server)', async () => {
    const { deleted, posted } = stubBrowser()
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: false, error: 'Forbidden' }), { status: 403 })))
    // @ts-expect-error plain JS module without types
    const { api } = await import('../public/js/api.js')
    await expect(api.trash('x')).rejects.toMatchObject({ status: 403 })
    expect(posted).toEqual([])
    expect(deleted).toEqual([])
  })

  it('offline helpers: secure-context check, indicator rule, escaped notice, offline error detection', async () => {
    // @ts-expect-error plain JS module without types
    const { canUseServiceWorker, isOfflineError, offlineNoticeHtml, shouldShowOffline } = await import('../public/js/offline.js')
    const sw = { serviceWorker: {} }
    expect(canUseServiceWorker(sw, { protocol: 'https:', hostname: 'opornyk.fyi' })).toBe(true)
    expect(canUseServiceWorker(sw, { protocol: 'http:', hostname: '127.0.0.1' })).toBe(true)
    expect(canUseServiceWorker(sw, { protocol: 'http:', hostname: 'example.com' })).toBe(false)
    expect(canUseServiceWorker({}, { protocol: 'https:', hostname: 'opornyk.fyi' })).toBe(false)
    expect(shouldShowOffline({ online: false, networkFailed: false })).toBe(true)
    expect(shouldShowOffline({ online: true, networkFailed: true })).toBe(true)
    expect(shouldShowOffline({ online: true, networkFailed: false })).toBe(false)
    expect(offlineNoticeHtml('<img src=x onerror=alert(1)>')).not.toContain('<img')
    expect(offlineNoticeHtml()).toContain('href="/tools"')
    expect(offlineNoticeHtml('x', { wrap: false })).not.toContain('class="empty')
    expect(isOfflineError({ status: 0 })).toBe(true)
    expect(isOfflineError({ status: 404 })).toBe(false)
    expect(isOfflineError(null)).toBe(false)
  })
})
