import { readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import app from '../src/index'
import { API_CSP, HSTS, PAGE_CSP } from '../src/http'
import { renderEntryPage } from '../src/routes/pages'
import { LEGAL_UPDATED, escapeXml } from '../src/routes/seo'
import { SITE_ORIGIN, VERSION, WORKER_PAGES, currentCopyrightYears } from '../src/site'
import type { Env } from '../src/types'
import { OWNER, ownerHeaders, createTestEnv } from './helpers'

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const TEMPLATE = read('public/index.html')

/** Stand-in for the Static Assets binding: `/` is the SPA shell. */
const assets = { fetch: async (req: Request) => (new URL(req.url).pathname === '/' ? new Response(TEMPLATE, { headers: { 'Content-Type': 'text/html' } }) : new Response('nope', { status: 404 })) } as unknown as Fetcher

/** Minimal Workers Cache API (`caches.default`). */
function fakeEdge() {
  const store = new Map<string, Response>()
  vi.stubGlobal('caches', {
    default: {
      match: async (req: Request) => store.get(req.url)?.clone(),
      put: async (req: Request, res: Response) => { store.set(req.url, res.clone()) },
      delete: async (req: Request) => store.delete(req.url),
    },
  })
  return store
}

/** Counts D1 statements so "served from the edge" is provable. */
function countingDb(db: D1Database) {
  const counter = { prepares: 0 }
  const wrapped = new Proxy(db, {
    get(target, prop, receiver) {
      if (prop === 'prepare') return (sql: string) => { counter.prepares += 1; return target.prepare(sql) }
      const value = Reflect.get(target, prop, receiver)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
  return { db: wrapped, counter }
}

/** An env whose D1 explodes on any use: proves an endpoint never reads the database. */
const noDbEnv = () => ({
  ASSETS: assets,
  get DB(): D1Database { throw new Error('D1 must not be touched') },
}) as unknown as Env

const ldJson = (html: string) => {
  const start = html.indexOf('<script type="application/ld+json">')
  expect(start).toBeGreaterThan(-1)
  const body = html.slice(start + '<script type="application/ld+json">'.length, html.indexOf('</script>', start))
  return JSON.parse(body)
}
const attr = (html: string, re: RegExp) => html.match(re)?.[1]

const write = (env: Env, path: string, method: string, body?: unknown) => app.request(`${SITE_ORIGIN}${path}`, {
  method,
  headers: { ...ownerHeaders(), 'Content-Type': 'application/json' },
  // New entries start as drafts since v0.8; these suites test the public side, so they publish on create.
  body: body === undefined ? undefined : JSON.stringify(method === 'POST' && path === '/api/admin/entries' ? { status: 'published', ...(body as object) } : body),
}, env)

const draft = (slug: string, title: string, summary = 'перевірка SEO') => ({
  slug, title, summary, body: 'текст', section: 'linux', kind: 'article', severity: 'info', tags: ['qa'], steps: [],
})

describe('Worker pages: /entry/:slug, /sitemap.xml, /robots.txt', () => {
  let env: Env
  let dispose: () => Promise<void>
  let counter: { prepares: number }

  beforeAll(async () => {
    const created = await createTestEnv()
    dispose = created.dispose
    const counting = countingDb(created.env.DB)
    counter = counting.counter
    env = { ...created.env, DB: counting.db, ASSETS: assets }
  }, 60_000)
  afterAll(async () => dispose?.())
  afterEach(() => vi.unstubAllGlobals())

  const page = (path: string, base = SITE_ORIGIN) => app.request(`${base}${path}`, {}, env)

  it('an article page carries title, description, canonical, Open Graph and TechArticle JSON-LD', async () => {
    const res = await page('/entry/tls-cert-check')
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toMatch(/^text\/html/)
    const html = await res.text()
    expect(html).toContain(`<span id="copyright-years">${currentCopyrightYears()}</span> Опорник`) // SSR footer range
    const api = (await (await app.request('/api/entries/tls-cert-check', {}, env)).json()) as { data: { title: string; summary: string } }
    expect(attr(html, /<title>([^<]*)<\/title>/)).toBe(`${api.data.title} — Опорник`)
    expect(attr(html, /<meta name="description" content="([^"]*)">/)).toBe(api.data.summary)
    expect(html).toContain(`<link rel="canonical" href="${SITE_ORIGIN}/entry/tls-cert-check">`)
    for (const property of ['og:type', 'og:title', 'og:description', 'og:url', 'og:site_name']) expect(html).toContain(`<meta property="${property}" content="`)
    expect(html).toContain(`<meta property="og:url" content="${SITE_ORIGIN}/entry/tls-cert-check">`)
    const ld = ldJson(html)
    expect(ld['@type']).toBe('TechArticle')
    expect(ld.headline).toBe(api.data.title)
    expect(ld.url).toBe(`${SITE_ORIGIN}/entry/tls-cert-check`)
    expect(ld.inLanguage).toBe('uk')
    // Still the working SPA shell: exactly one title/description, scripts and styles untouched, no noindex.
    expect(html.match(/<title>/g)).toHaveLength(1)
    expect(html.match(/<meta name="description"/g)).toHaveLength(1)
    expect(html).toContain('<script type="module" src="/js/main.js"></script>')
    expect(html).not.toContain('noindex')
  })

  it('a runbook page is described as HowTo with its steps', async () => {
    const ld = ldJson(await (await page('/entry/runbook-disk-full')).text())
    expect(ld['@type']).toBe('HowTo')
    expect(ld.step.length).toBeGreaterThan(0)
    expect(ld.step[0]).toMatchObject({ '@type': 'HowToStep', position: 1 })
  })

  it('escapes hostile titles/summaries in HTML and JSON-LD (no tag or </script> breakout)', async () => {
    const title = '</script><script>alert(1)</script> "q" & $\' $& <b>'
    const summary = '<img src=x onerror=alert(1)> \u2028 --> <!--'
    expect((await write(env, '/api/admin/entries', 'POST', draft('qa-seo-xss', title, summary))).status).toBe(201)
    const html = await (await page('/entry/qa-seo-xss')).text()
    const head = html.slice(0, html.indexOf('</head>'))
    expect(head).not.toContain('<script>alert')
    expect(head).not.toContain('<img')
    expect(head).not.toContain('<b>')
    expect(head.match(/<\/script>/g)).toHaveLength(2) // the module script + the JSON-LD block, nothing injected
    expect(attr(html, /<title>([^<]*)<\/title>/)).toBe('&lt;/script&gt;&lt;script&gt;alert(1)&lt;/script&gt; &quot;q&quot; &amp; $&#39; $&amp; &lt;b&gt; — Опорник')
    const ld = ldJson(html)
    expect(ld.headline).toBe(title) // JSON stays exact after the \u003c… escapes
    expect(ld.description).toBe(summary.replace(/\s+/g, ' ').trim())
    expect(html).not.toMatch(/<script type="application\/ld\+json">[^]*?<\/script>[^]*?alert/) // nothing after the block
    await write(env, '/api/admin/entries/qa-seo-xss', 'DELETE')
  })

  it('a template without the expected tags fails loudly instead of serving a broken page', () => {
    expect(() => renderEntryPage('<html><head></head></html>', null)).toThrow(/template/)
  })

  it('missing or invalid entries get a real 404 with noindex — and the SPA shell', async () => {
    for (const path of ['/entry/no-such-entry', '/entry/Bad_Slug', '/entry/%3Cscript%3E', '/entry/a/b', `/entry/${'a'.repeat(200)}`]) {
      const res = await page(path)
      expect(res.status, path).toBe(404)
      expect(res.headers.get('Cache-Control'), path).toBe('no-store')
      expect(res.headers.get('Content-Security-Policy'), path).toBe(PAGE_CSP)
      const html = await res.text()
      expect(html, path).toContain('<meta name="robots" content="noindex">')
      expect(html, path).not.toContain('rel="canonical"')
      expect(html, path).toContain('<script type="module" src="/js/main.js"></script>')
      expect(html, path).not.toContain('<script>')
    }
  })

  it('invalid slugs never reach D1', async () => {
    const res = await app.request(`${SITE_ORIGIN}/entry/Bad_Slug`, {}, noDbEnv())
    expect(res.status).toBe(404)
  })

  it('Worker pages carry the full security header set (public/_headers does not apply to them)', async () => {
    const headersFile = read('public/_headers')
    expect(headersFile).toContain(`Content-Security-Policy: ${PAGE_CSP}\n`)
    expect(PAGE_CSP).toContain("worker-src 'self'")
    expect(PAGE_CSP).toContain("manifest-src 'self'")
    for (const path of ['/entry/tls-cert-check', '/entry/no-such-entry', '/sitemap.xml', '/robots.txt']) {
      const res = await page(path)
      expect(res.headers.get('Content-Security-Policy'), path).toBe(PAGE_CSP)
      expect(res.headers.get('Strict-Transport-Security'), path).toBe(HSTS)
      expect(res.headers.get('X-Content-Type-Options'), path).toBe('nosniff')
      expect(res.headers.get('Referrer-Policy'), path).toBe('no-referrer')
      expect(res.headers.get('X-Frame-Options'), path).toBe('DENY')
      expect(res.headers.get('Permissions-Policy'), path).toBe('camera=(), microphone=(), geolocation=()')
    }
    // HSTS never over plain http (local wrangler dev).
    expect((await page('/entry/tls-cert-check', 'http://localhost:8787')).headers.has('Strict-Transport-Security')).toBe(false)
  })

  it('robots.txt allows public pages, hides /api/ and /admin, points to the sitemap', async () => {
    const res = await page('/robots.txt')
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('text/plain; charset=utf-8')
    const lines = (await res.text()).split('\n')
    expect(lines).toEqual(expect.arrayContaining(['User-agent: *', 'Allow: /', 'Disallow: /api/', 'Disallow: /admin', `Sitemap: ${SITE_ORIGIN}/sitemap.xml`]))
  })

  it('sitemap.xml is valid and lists home, tools, legal pages and every entry', async () => {
    const res = await page('/sitemap.xml')
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('application/xml; charset=utf-8')
    const xml = await res.text()
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">')).toBe(true)
    expect(xml.trim().endsWith('</urlset>')).toBe(true)
    const urls = [...xml.matchAll(/<url><loc>([^<]+)<\/loc><lastmod>([^<]+)<\/lastmod><\/url>/g)]
    expect(urls.length).toBe(xml.match(/<url>/g)?.length) // every <url> has a <loc> and a <lastmod>
    const locs = urls.map((m) => m[1])
    for (const path of ['/', '/tools', '/tools/chmod', '/tools/cidr', '/tools/cron', '/tools/systemd', '/tools/nginx', '/tools/commands', '/tools/x509', '/privacy', '/terms', '/licenses', '/entry/tls-cert-check', '/entry/runbook-disk-full']) {
      expect(locs, path).toContain(`${SITE_ORIGIN}${path}`)
    }
    const entries = (await (await app.request('/api/entries?limit=50', {}, env)).json()) as { data: unknown[] }
    expect(locs.filter((l) => l.includes('/entry/'))).toHaveLength(entries.data.length)
    for (const [, , lastmod] of urls) expect(lastmod).toMatch(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}Z)?$/)
    expect(new Set(locs).size).toBe(locs.length)
    expect(escapeXml(`a&b<c>"d"'e`)).toBe('a&amp;b&lt;c&gt;&quot;d&quot;&apos;e')
    expect(LEGAL_UPDATED).toBe(read('public/js/views/legal.js').match(/UPDATED = \{ iso: '([\d-]+)'/)?.[1])
  })

  it('pages, sitemap and robots come from the edge cache on repeat (0 D1 reads)', async () => {
    const store = fakeEdge()
    for (const path of ['/entry/tls-cert-check', '/sitemap.xml', '/robots.txt']) {
      const first = await page(path)
      expect(first.status).toBe(200)
      const before = counter.prepares
      const again = await page(`${path}?utm_source=x`) // the query never splits the cache
      expect(again.status).toBe(200)
      expect(await again.text()).toBe(await first.text())
      expect(counter.prepares, path).toBe(before)
      expect(again.headers.get('Content-Security-Policy')).toBe(PAGE_CSP) // headers re-applied on hits
    }
    expect([...store.keys()].every((key) => key.endsWith(`?v=${VERSION}`))).toBe(true)
    expect((await page('/entry/tls-cert-check')).headers.get('Cache-Control')).toBe('public, max-age=60, s-maxage=600')
    expect([...store.keys()].some((key) => key.includes('no-such-entry'))).toBe(false)
    await page('/entry/no-such-entry')
    expect([...store.keys()].some((key) => key.includes('no-such-entry'))).toBe(false) // 404s are never cached
  })

  it('admin create / edit / rename / delete purge the cached entry page and the sitemap', async () => {
    fakeEdge()
    const title = async (path: string) => attr(await (await page(path)).text(), /<title>([^<]*)<\/title>/)
    const sitemap = async () => (await page('/sitemap.xml')).text()

    expect((await page('/entry/qa-seo-cache')).status).toBe(404)
    expect(await sitemap()).not.toContain('/entry/qa-seo-cache<')
    expect((await write(env, '/api/admin/entries', 'POST', draft('qa-seo-cache', 'Перша версія'))).status).toBe(201)
    expect(await title('/entry/qa-seo-cache')).toBe('Перша версія — Опорник')
    expect(await sitemap()).toContain(`${SITE_ORIGIN}/entry/qa-seo-cache<`)

    expect((await write(env, '/api/admin/entries/qa-seo-cache', 'PUT', draft('qa-seo-cache', 'Друга версія'))).status).toBe(200)
    expect(await title('/entry/qa-seo-cache')).toBe('Друга версія — Опорник')

    expect((await write(env, '/api/admin/entries/qa-seo-cache', 'PUT', draft('qa-seo-renamed', 'Перейменований'))).status).toBe(200)
    expect((await page('/entry/qa-seo-cache')).status).toBe(404)
    expect(await title('/entry/qa-seo-renamed')).toBe('Перейменований — Опорник')
    const renamed = await sitemap()
    expect(renamed).toContain(`${SITE_ORIGIN}/entry/qa-seo-renamed<`)
    expect(renamed).not.toContain('/entry/qa-seo-cache<')

    expect((await write(env, '/api/admin/entries/qa-seo-renamed', 'DELETE')).status).toBe(200)
    expect((await page('/entry/qa-seo-renamed')).status).toBe(404)
    expect(await sitemap()).not.toContain('qa-seo-renamed')
  })
})

describe('/api/health', () => {
  it('answers { ok, version } without touching D1, never cached, with API CSP and HSTS', async () => {
    const res = await app.request(`${SITE_ORIGIN}/api/health`, {}, noDbEnv())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, version: VERSION })
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(res.headers.get('Content-Security-Policy')).toBe(API_CSP)
    expect(res.headers.get('Strict-Transport-Security')).toBe(HSTS)
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff')
  })
})

describe('release and config consistency', () => {
  it('src/site.ts VERSION equals package.json', () => {
    expect(VERSION).toBe(JSON.parse(read('package.json')).version)
  })

  it('run_worker_first lists exactly /api/* plus the Worker pages (everything else stays on Static Assets)', () => {
    const config = read('wrangler.jsonc')
    const list = JSON.parse(config.match(/"run_worker_first":\s*(\[[^\]]*\])/)?.[1] ?? '[]')
    expect(list).toEqual(['/api/*', ...WORKER_PAGES])
  })
})
