import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
// @ts-expect-error plain JS module without types
import { COPYRIGHT_MIN_YEAR as CLIENT_MIN_YEAR, formatCopyrightYears as clientFormat } from '../public/js/dom.js'
import { renderEntryPage } from '../src/routes/pages'
import { COPYRIGHT_MIN_YEAR, COPYRIGHT_START_YEAR, currentCopyrightYears, formatCopyrightYears } from '../src/site'

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const SPAN = /<span id="copyright-years">([^<]*)<\/span>/g

afterEach(() => vi.useRealTimers())

describe('formatCopyrightYears (client and server)', () => {
  it.each([
    [2025, '2026'],
    [2026, '2026'],
    [2027, '2026–2027'],
    [2030, '2026–2030'],
  ])('%i → %s, identical in public/js/dom.js and src/site.ts', (year, expected) => {
    expect(formatCopyrightYears(year)).toBe(expected)
    expect(clientFormat(year)).toBe(expected)
  })

  it('uses an en dash (U+2013), a custom start year, and falls back to the start year on junk input', () => {
    expect(formatCopyrightYears(2028)).toContain('\u2013')
    expect(formatCopyrightYears(2030, 2028)).toBe('2028–2030')
    for (const junk of [Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(formatCopyrightYears(junk)).toBe('2026')
      expect(clientFormat(junk)).toBe('2026')
    }
    expect(clientFormat('2031')).toBe('2026–2031')
    expect([COPYRIGHT_START_YEAR, COPYRIGHT_MIN_YEAR, CLIENT_MIN_YEAR]).toEqual([2026, 2027, 2027])
  })

  it('a clock set to the past never renders less than the release range; the future moves it forward', () => {
    expect(currentCopyrightYears(new Date('2024-03-01T00:00:00Z'))).toBe('2026–2027')
    expect(currentCopyrightYears(new Date('2027-01-01T00:00:00Z'))).toBe('2026–2027')
    expect(currentCopyrightYears(new Date('2029-12-31T23:59:59Z'))).toBe('2026–2029')
    expect(currentCopyrightYears(new Date('2030-01-01T00:00:00Z'))).toBe('2026–2030')
  })
})

describe('footer copyright rendering', () => {
  it('index.html ships the current range as a no-JS fallback, inside the one span the scripts update', () => {
    const html = read('public/index.html')
    expect(html).toContain('<span>© <span id="copyright-years">2026–2027</span> Опорник</span>')
    expect([...html.matchAll(SPAN)]).toHaveLength(1)
    expect(html).not.toMatch(/© 2026 Опорник/)
  })

  it('the client sets the range with textContent (no markup strings), clamped to the release year, at startup', () => {
    const main = read('public/js/main.js')
    const fn = main.match(/function initCopyright\(\) \{[\s\S]*?\n\}/)?.[0] ?? ''
    expect(fn).toContain("$('#copyright-years')")
    expect(fn).toContain('.textContent = formatCopyrightYears(Math.max(COPYRIGHT_MIN_YEAR, new Date().getFullYear()))')
    expect(fn).not.toMatch(/innerHTML|insertAdjacentHTML|outerHTML/)
    expect(main).toMatch(/^initCopyright\(\)$/m)
  })

  it('SSR entry pages refresh the range on every render (fake clock), escaped, the rest of the shell untouched', () => {
    const template = read('public/index.html')
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2031-05-05T12:00:00Z'))
    const later = renderEntryPage(template, null)
    expect([...later.matchAll(SPAN)].map((m) => m[1])).toEqual(['2026–2031'])
    expect(later).toContain('<span class="brand-tag">v')
    vi.setSystemTime(new Date('2020-01-01T00:00:00Z'))
    expect([...renderEntryPage(template, null).matchAll(SPAN)].map((m) => m[1])).toEqual(['2026–2027'])
    expect(renderEntryPage(template, null, '<b>x</b>')).toContain('<span id="copyright-years">&lt;b&gt;x&lt;/b&gt;</span>')
  })

  it('no other file in src/ or public/ hard-codes a single-year «© 2026» footer', () => {
    for (const file of ['public/index.html', 'public/js/main.js', 'src/routes/pages.ts', 'src/site.ts', 'public/js/views/legal.js', 'public/js/views/guides.js']) {
      expect(read(file), file).not.toMatch(/© 2026(?!–)/)
    }
  })
})
