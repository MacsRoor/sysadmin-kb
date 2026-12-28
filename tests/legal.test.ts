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
    const response = await app.request('https://opornyk.pp.ua/api/health', {}, env)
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
    const response = await app.request('https://opornyk.pp.ua/api/nope', {}, env)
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

  it('renders both pages with the contact address, cross-links and no network-bound elements', async () => {
    const { LEGAL_PAGES, legalArticle } = await load()
    expect(Object.keys(LEGAL_PAGES).sort()).toEqual(['privacy', 'terms'])
    for (const page of Object.keys(LEGAL_PAGES)) {
      const article = legalArticle(page) as FakeElement
      expect(links(article).map((l) => l.href)).toContain('mailto:support@opornyk.pp.ua')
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
    for (const page of ['privacy', 'terms']) {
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
    expect(text).toContain('Актуально на 28 грудня 2026 р.')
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
