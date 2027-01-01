import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
// @ts-expect-error plain JS module without types
import { TOOL_IDS, entryPath, legacyHashUrl, matchRoute, normalizePath, shouldIntercept } from '../public/js/router.js'
// @ts-expect-error plain JS module without types
import { classifyRequest } from '../public/js/sw-policy.js'
import { TOOL_IDS as SITEMAP_TOOLS } from '../src/routes/seo'

const ORIGIN = 'https://opornyk.fyi'
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

describe('clean URL routes', () => {
  it('maps every app page', () => {
    expect(matchRoute('/')).toEqual({ name: 'home', params: [] })
    expect(matchRoute('/entry/runbook-disk-full')).toEqual({ name: 'entry', params: ['runbook-disk-full'] })
    expect(matchRoute('/tools')).toEqual({ name: 'tools', params: [undefined] })
    for (const id of TOOL_IDS) expect(matchRoute(`/tools/${id}`)).toEqual({ name: 'tools', params: [id] })
    expect(matchRoute('/privacy')).toEqual({ name: 'legal', params: ['privacy'] })
    expect(matchRoute('/terms')).toEqual({ name: 'legal', params: ['terms'] })
    expect(matchRoute('/licenses')).toEqual({ name: 'legal', params: ['licenses'] })
    expect(matchRoute('/admin')).toEqual({ name: 'admin', params: [undefined, undefined, undefined] })
    expect(matchRoute('/admin/new')).toEqual({ name: 'admin', params: ['new', undefined, undefined] })
    for (const tab of ['users', 'audit', 'sessions']) expect(matchRoute(`/admin/${tab}`)).toEqual({ name: 'admin', params: [tab, undefined, undefined] })
    expect(matchRoute('/admin/edit/tls-cert-check')).toEqual({ name: 'admin', params: [undefined, 'edit', 'tls-cert-check'] })
  })

  it('tolerates a trailing slash, rejects everything else', () => {
    expect(matchRoute('/tools/nginx/')?.params).toEqual(['nginx'])
    expect(matchRoute('/privacy/')?.name).toBe('legal')
    expect(normalizePath('/tools/')).toBe('/tools')
    expect(normalizePath('/')).toBe('/')
    for (const path of ['/e/tls-cert-check', '/entry/', '/entry/Bad_Slug', '/entry/a/b', `/entry/${'a'.repeat(121)}`,
      '/tools/rm-rf', '/api/meta', '/sitemap.xml', '/robots.txt', '/sw.js', '/index.html', '/PRIVACY', '/admin/drop', '/admin/edit', '/admin/users/1', '/admin/new/x']) {
      expect(matchRoute(path), path).toBeNull()
    }
  })

  it('builds entry links', () => {
    expect(entryPath('runbook-nginx-502')).toBe('/entry/runbook-nginx-502')
  })
})

describe('old #/… links → clean URLs', () => {
  it('rewrites every former hash route, keeping filters', () => {
    expect(legacyHashUrl('#/e/runbook-disk-full')).toBe('/entry/runbook-disk-full')
    expect(legacyHashUrl('#/e/tls-cert-check?fresh=1')).toBe('/entry/tls-cert-check?fresh=1')
    expect(legacyHashUrl('#/entry/runbook-disk-full')).toBe('/entry/runbook-disk-full')
    expect(legacyHashUrl('#/entry/tls-cert-check?fresh=1')).toBe('/entry/tls-cert-check?fresh=1')
    expect(legacyHashUrl('#/?tag=linux,ssh&kind=runbook&sort=severity&q=nginx%20502')).toBe('/?tag=linux,ssh&kind=runbook&sort=severity&q=nginx%20502')
    expect(legacyHashUrl('#/tools/chmod')).toBe('/tools/chmod')
    expect(legacyHashUrl('#/tools')).toBe('/tools')
    expect(legacyHashUrl('#/?tag=linux,ssh')).toBe('/?tag=linux,ssh')
    expect(legacyHashUrl('#/?kind=runbook&sort=severity')).toBe('/?kind=runbook&sort=severity')
    expect(legacyHashUrl('#/')).toBe('/')
    expect(legacyHashUrl('#/?')).toBe('/')
    expect(legacyHashUrl('#/privacy')).toBe('/privacy')
    expect(legacyHashUrl('#/admin/edit/x')).toBe('/admin/edit/x')
    expect(legacyHashUrl('#/admin?auth_error=state')).toBe('/admin?auth_error=state')
  })

  it('leaves in-page anchors and empty hashes alone', () => {
    for (const hash of ['', '#', '#main', '#top', null, undefined]) expect(legacyHashUrl(hash)).toBeNull()
  })
})

describe('link interception (SPA navigation without reload)', () => {
  const click = (extra: Record<string, unknown> = {}) => ({ button: 0, defaultPrevented: false, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...extra })
  const link = (href: string | null, attrs: Record<string, string> = {}) => ({
    getAttribute: (name: string) => (name === 'href' ? href : attrs[name] ?? null),
    hasAttribute: (name: string) => name in attrs,
  })

  it('takes over plain clicks on app links', () => {
    for (const href of ['/', '/entry/tls-cert-check', '/tools/x509', '/?tag=linux,ssh', '/privacy', '/admin/new', `${ORIGIN}/terms`]) {
      expect(shouldIntercept(click(), link(href), ORIGIN), href).toBe(true)
    }
  })

  it('respects modifier keys, other buttons, targets and downloads', () => {
    for (const key of ['metaKey', 'ctrlKey', 'shiftKey', 'altKey']) expect(shouldIntercept(click({ [key]: true }), link('/tools'), ORIGIN)).toBe(false)
    expect(shouldIntercept(click({ button: 1 }), link('/tools'), ORIGIN)).toBe(false)
    expect(shouldIntercept(click({ defaultPrevented: true }), link('/tools'), ORIGIN)).toBe(false)
    expect(shouldIntercept(click(), link('/tools', { target: '_blank' }), ORIGIN)).toBe(false)
    expect(shouldIntercept(click(), link('/tools', { target: '_self' }), ORIGIN)).toBe(true)
    expect(shouldIntercept(click(), link('/tools', { download: '' }), ORIGIN)).toBe(false)
  })

  it('leaves external sites, anchors, files and the API to the browser', () => {
    for (const href of ['https://example.com/', '//evil.example/entry/x', 'mailto:support@opornyk.fyi', '#main', '', null,
      '/sitemap.xml', '/robots.txt', '/api/health', '/sw.js', 'javascript:alert(1)']) {
      expect(shouldIntercept(click(), link(href), ORIGIN), String(href)).toBe(false)
    }
    expect(shouldIntercept(click(), null, ORIGIN)).toBe(false)
  })
})

describe('service worker and clean URLs', () => {
  const nav = (path: string) => classifyRequest({ method: 'GET', url: `${ORIGIN}${path}`, headers: {}, mode: 'navigate' }, ORIGIN)

  it('serves the offline shell for app pages only', () => {
    for (const path of ['/', '/entry/tls-cert-check', '/tools/nginx', '/privacy', '/terms', '/licenses', '/admin']) expect(nav(path), path).toBe('navigate')
    for (const path of ['/sitemap.xml', '/robots.txt', '/no-such-page', '/api/admin/entries', '/api/auth/me']) expect(nav(path), path).toBe('bypass')
  })

  it('stores a navigation response only for `/` (never /admin*, never a 404)', () => {
    const sw = read('public/sw.js')
    const navigate = sw.slice(sw.indexOf('async function navigate'), sw.indexOf("self.addEventListener('fetch'"))
    expect(navigate.match(/cache\.put\(/g)).toHaveLength(1)
    expect(navigate).toContain("new URL(request.url).pathname === '/' && isCacheableResponse(response")
  })
})

describe('no hash routes left in the client', () => {
  const files = [
    'public/index.html',
    'public/manifest.webmanifest',
    ...readdirSync(new URL('../public/js', import.meta.url), { recursive: true })
      .map(String)
      .filter((f) => f.endsWith('.js'))
      .map((f) => join('public/js', f).replace(/\\/g, '/')),
  ]

  it('links and navigation use clean URLs', () => {
    for (const file of files) {
      const source = read(file)
      expect(source, file).not.toMatch(/href=["'`]\/?#\//)
      expect(source, file).not.toMatch(/location\.hash\s*=/)
      if (!file.endsWith('/router.js')) expect(source, file).not.toMatch(/["'`]#\/(e|tools|admin|privacy|terms|\?)/) // router.js documents the old forms
    }
  })

  it('the incident report links to the clean entry URL', () => {
    expect(read('public/js/views/runbook.js')).toContain('`${location.origin}/entry/${encodeURIComponent(entry.slug)}`')
  })

  it('tool ids agree between the router, the tools page and the sitemap', () => {
    const labels = [...read('public/js/router.js').matchAll(/^\s+\['([a-z0-9]+)', '/gm)].map((m) => m[1])
    expect(labels).toEqual(TOOL_IDS)
    // One lazy loader per tool, same order, each importing its own view module.
    const loaders = [...read('public/js/views/tools.js').matchAll(/^\s+\['([a-z0-9]+)', lazyModule\(\(\) => import\('\.\/tools\/([a-z0-9]+)\.js'\)/gm)]
    expect(loaders.map((m) => m[1])).toEqual(TOOL_IDS)
    expect(loaders.every((m) => m[1] === m[2])).toBe(true)
    expect([...SITEMAP_TOOLS]).toEqual(TOOL_IDS)
  })
})
