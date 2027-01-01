import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import app from '../src/index'
import { HSTS } from '../src/http'
import type { Env } from '../src/types'
import { installFakeDom, type FakeElement } from './fake-dom'

// /api/health touches neither D1 nor a rate-limit binding, so an empty env is enough.
const env = {} as Env

describe('HSTS on API responses', () => {
  it('is sent over https', async () => {
    const response = await app.request('https://opornyk.fyi/api/health', {}, env)
    expect(response.status).toBe(200)
    expect(response.headers.get('Strict-Transport-Security')).toBe(HSTS)
    expect(HSTS).toBe('max-age=31536000; includeSubDomains')
  })

  it('is not sent over plain http (local wrangler dev)', async () => {
    const response = await app.request('http://localhost:8787/api/health', {}, env)
    expect(response.status).toBe(200)
    expect(response.headers.has('Strict-Transport-Security')).toBe(false)
  })

  it('is also sent on API errors over https', async () => {
    const response = await app.request('https://opornyk.fyi/api/nope', {}, env)
    expect(response.status).toBe(404)
    expect(response.headers.get('Strict-Transport-Security')).toBe(HSTS)
  })
})

describe('legal pages (DOM-built, no markup strings)', () => {
  afterEach(() => vi.unstubAllGlobals())

  async function load() {
    installFakeDom((name, value) => vi.stubGlobal(name, value))
    vi.resetModules()
    // @ts-expect-error plain JS module without types
    return import('../public/js/views/legal.js')
  }
  const links = (root: FakeElement) => root.querySelectorAll('a').map((a) => ({ href: a.getAttribute('href'), target: a.getAttribute('target'), rel: a.getAttribute('rel'), text: a.textContent }))

  it('renders all three pages with the contact address, cross-links and no network-bound elements', async () => {
    const { LEGAL_PAGES, legalArticle } = await load()
    expect(Object.keys(LEGAL_PAGES).sort()).toEqual(['licenses', 'privacy', 'terms'])
    for (const page of Object.keys(LEGAL_PAGES)) {
      const article = legalArticle(page) as FakeElement
      expect(links(article).map((l) => l.href)).toContain('mailto:support@opornyk.fyi')
      expect(article.querySelector('h1')).not.toBeNull()
      expect(article.querySelectorAll('img, script, iframe')).toHaveLength(0)
    }
    expect((legalArticle('privacy') as FakeElement).textContent).toContain('localStorage')
    expect((legalArticle('terms') as FakeElement).textContent).toContain('AS IS')
    expect(links(legalArticle('privacy')).map((l) => l.href)).toContain('/terms') // clean URLs, no #/ routes
    expect(links(legalArticle('terms')).map((l) => l.href)).toContain('/privacy')
  })

  it('/privacy links the official Cloudflare (privacy + cookies), Google and Mailtrap policies: https, new tab, noopener noreferrer', async () => {
    const { PROVIDER_POLICIES, legalArticle } = await load()
    expect(Object.values(PROVIDER_POLICIES)).toEqual([
      'https://www.cloudflare.com/privacypolicy/',
      'https://www.cloudflare.com/cookie-policy/',
      'https://policies.google.com/privacy?hl=uk',
      'https://mailtrap.io/privacy/',
    ])
    const privacy = links(legalArticle('privacy'))
    for (const url of Object.values(PROVIDER_POLICIES)) {
      const link = privacy.find((l) => l.href === url)
      expect(link, String(url)).toBeDefined()
      expect(link).toMatchObject({ target: '_blank', rel: 'noopener noreferrer' })
      expect(link!.text.length).toBeGreaterThan(3)
    }
    // every external link (also on /terms) is safe; internal links stay in the tab
    for (const page of ['privacy', 'terms', 'licenses']) {
      for (const l of links(legalArticle(page))) {
        if (/^https?:/.test(l.href ?? '')) {
          expect(l.href, l.href!).toMatch(/^https:\/\//)
          expect(l).toMatchObject({ target: '_blank', rel: 'noopener noreferrer' })
        } else expect(l.target).toBeNull()
      }
    }
    expect(links(legalArticle('terms')).map((l) => l.href)).toEqual(expect.arrayContaining([PROVIDER_POLICIES.cloudflarePrivacy, PROVIDER_POLICIES.googlePrivacy, PROVIDER_POLICIES.mailtrapPrivacy]))
  })

  it('the Mailtrap section says honestly what goes there and why; the module has no innerHTML', async () => {
    const { legalArticle } = await load()
    const text = (legalArticle('privacy') as FakeElement).textContent
    expect(text).toMatch(/Листи-запрошення \(Mailtrap\)/)
    expect(text).toMatch(/виключно для доставки сервісного листа-запрошення/)
    expect(text).toMatch(/не відстежуємо відкриття листів і не переписуємо посилань/)
    expect(text).toMatch(/до 3 днів/)
    expect(text).toContain('Актуально на 1 січня 2027 р.')
    const source = readFileSync(new URL('../public/js/views/legal.js', import.meta.url), 'utf8')
    expect(source).not.toMatch(/innerHTML|insertAdjacentHTML|outerHTML/)
  })

  it('renderLegal swaps the page in and restores the title on cleanup', async () => {
    const doc = installFakeDom((name, value) => vi.stubGlobal(name, value))
    vi.resetModules()
    // @ts-expect-error plain JS module without types
    const { renderLegal } = await import('../public/js/views/legal.js')
    const main = doc.createElement('main')
    const cleanup = renderLegal(main, 'terms')
    expect(main.children[0].tagName).toBe('ARTICLE')
    expect((doc as unknown as { title: string }).title).toContain('Умови використання')
    cleanup()
  })
})

describe('/licenses and the legal tab bar', () => {
  afterEach(() => vi.unstubAllGlobals())

  async function load() {
    installFakeDom((name, value) => vi.stubGlobal(name, value))
    vi.resetModules()
    // @ts-expect-error plain JS module without types
    return import('../public/js/views/legal.js')
  }
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

  it('every legal page opens with «Конфіденційність | Умови | Ліцензії», exactly the current one marked', async () => {
    const { legalArticle } = await load()
    for (const page of ['privacy', 'terms', 'licenses']) {
      const tabs = (legalArticle(page) as FakeElement).querySelector('.legal-tabs')!
      expect(tabs.tagName, page).toBe('NAV')
      const anchors = tabs.querySelectorAll('a')
      expect(anchors.map((a) => [a.getAttribute('href'), a.textContent]), page).toEqual([
        ['/privacy', 'Конфіденційність'], ['/terms', 'Умови'], ['/licenses', 'Ліцензії'],
      ])
      expect(anchors.every((a) => a.getAttribute('target') === null), page).toBe(true) // in-app navigation
      const current = tabs.querySelectorAll('[aria-current="page"]')
      expect(current.map((a) => a.getAttribute('href')), page).toEqual([`/${page}`])
    }
  })

  it('/licenses: MIT code with the repo link, CC BY-SA 4.0 content, the open stack, no third-party client JS', async () => {
    const { LICENSE_LINKS, legalArticle } = await load()
    const article = legalArticle('licenses') as FakeElement
    const text = article.textContent
    expect(article.querySelector('h1')!.textContent).toBe('Ліцензії')
    for (const heading of ['Вихідний код — MIT', 'Матеріали бази знань — CC BY-SA 4.0', 'Відкриті компоненти та стек']) {
      expect(article.querySelectorAll('h2').map((h2) => h2.textContent)).toContain(heading)
    }
    expect(text).toMatch(/Фронтенд працює без сторонніх JS-залежностей/)
    expect(text).toMatch(/Жодних CDN-скриптів, сторонніх шрифтів чи трекерів/)
    expect(text).toMatch(/парсер Markdown/)
    expect(text).toMatch(/ASN\.1 \/ X\.509/)
    expect(text).toMatch(/Hono — MIT/)
    expect(text).toMatch(/Lean 4 — Apache-2\.0/)
    expect(Object.values(LICENSE_LINKS)).toEqual([
      'https://github.com/MacsRoor/sysadmin-kb',
      'https://github.com/MacsRoor/sysadmin-kb/blob/main/LICENSE',
      'https://github.com/MacsRoor/sysadmin-kb/blob/main/THIRD-PARTY-LICENSES.md',
      'https://creativecommons.org/licenses/by-sa/4.0/deed.uk',
    ])
    const hrefs = article.querySelectorAll('a').map((a) => a.getAttribute('href'))
    expect(hrefs).toEqual(expect.arrayContaining([...Object.values(LICENSE_LINKS), '/terms', 'mailto:support@opornyk.fyi']))
    expect(article.querySelectorAll('img, script, iframe, form')).toHaveLength(0)
  })

  it('the listed runtime components are exactly the package.json dependencies, licensed as in node_modules', async () => {
    const { OPEN_COMPONENTS } = await load()
    const pkg = JSON.parse(read('package.json'))
    expect(pkg.license).toBe('MIT')
    const runtime = OPEN_COMPONENTS.runtime as [string, string, string][]
    expect(runtime.map(([name]) => name.toLowerCase()).sort()).toEqual(Object.keys(pkg.dependencies).sort())
    for (const [name, license] of runtime) {
      expect(JSON.parse(read(`node_modules/${name.toLowerCase()}/package.json`)).license, name).toBe(license)
    }
    const tooling = Object.fromEntries((OPEN_COMPONENTS.tooling as [string, string, string][]).map(([name, license]) => [name, license]))
    expect(tooling['Lean 4']).toBe('Apache-2.0')
    expect(read('formal/lean-toolchain')).toMatch(/^leanprover\/lean4:/)
  })

  it('/terms points to the CC BY-SA 4.0 licence instead of a non-commercial-only rule', async () => {
    const { legalArticle } = await load()
    const terms = legalArticle('terms') as FakeElement
    expect(terms.textContent).toMatch(/CC BY-SA 4\.0/)
    expect(terms.textContent).not.toMatch(/в некомерційних цілях/)
    expect(terms.querySelector('.legal-body')!.querySelectorAll('a').map((a) => a.getAttribute('href'))).toContain('/licenses')
  })

  it('renderLegal("licenses") sets the tab title; the footer and the Ctrl+K palette link /licenses', async () => {
    const doc = installFakeDom((name, value) => vi.stubGlobal(name, value))
    vi.resetModules()
    // @ts-expect-error plain JS module without types
    const { renderLegal } = await import('../public/js/views/legal.js')
    const main = doc.createElement('main')
    renderLegal(main, 'licenses')
    expect((doc as unknown as { title: string }).title).toBe('Ліцензії — Опорник')
    const footer = read('public/index.html').match(/<nav class="footer-links"[\s\S]*?<\/nav>/)![0]
    expect([...footer.matchAll(/href="([^"]+)"/g)].map((m) => m[1])).toEqual(['/guides', '/privacy', '/terms', '/licenses', 'mailto:support@opornyk.fyi'])
    expect(read('public/js/palette.js')).toMatch(/href: '\/licenses'/)
  })

  it('/licenses works offline: an app route served by the cached shell, legal.js precached, no network-bound code', async () => {
    // @ts-expect-error plain JS module without types
    const { SHELL_ASSETS, classifyRequest } = await import('../public/js/sw-policy.js')
    const origin = 'https://opornyk.fyi'
    expect(classifyRequest({ method: 'GET', url: `${origin}/licenses`, headers: {}, mode: 'navigate' }, origin)).toBe('navigate')
    for (const asset of ['/', '/js/main.js', '/js/router.js', '/js/dom.js', '/js/views/legal.js', '/css/app.css']) expect(SHELL_ASSETS).toContain(asset)
    const source = read('public/js/views/legal.js')
    expect(source).not.toMatch(/fetch\(|api\(|import\(/) // the page needs nothing beyond its own precached module
    expect(source).not.toMatch(/innerHTML|insertAdjacentHTML|outerHTML|document\.write/)
  })
})
