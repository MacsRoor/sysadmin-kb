import { describe, expect, it } from 'vitest'
import app from '../src/index'
import { HSTS } from '../src/http'
import type { Env } from '../src/types'
// @ts-expect-error plain JS module without types
import { LEGAL_PAGES, legalPageHtml } from '../public/js/views/legal.js'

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

describe('legal pages', () => {
  it('renders both pages with the contact address and no network-bound markup', () => {
    expect(Object.keys(LEGAL_PAGES).sort()).toEqual(['privacy', 'terms'])
    for (const page of Object.keys(LEGAL_PAGES)) {
      const html = legalPageHtml(page)
      expect(html).toContain('mailto:support@opornyk.pp.ua')
      expect(html).toContain('<h1')
      expect(html).not.toMatch(/<(img|script|iframe)\b/i)
    }
    expect(legalPageHtml('privacy')).toContain('localStorage')
    expect(legalPageHtml('terms')).toContain('AS IS')
    // Cross-links use clean URLs (no #/ hash routes any more).
    expect(legalPageHtml('privacy')).toContain('href="/terms"')
    expect(legalPageHtml('terms')).toContain('href="/privacy"')
  })
})
