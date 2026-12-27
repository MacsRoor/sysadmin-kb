import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { isValidSlug, MAX_SLUG_LENGTH } from '../src/schemas'
import type { Env } from '../src/types'
// @ts-expect-error plain JS module without types
import { describeCron } from '../public/js/tools/cron.js'
// @ts-expect-error plain JS module without types
import { hasSearchableTerm } from '../public/js/dom.js'
// @ts-expect-error plain JS module without types
import { sanitizeFilters } from '../public/js/views/home.js'
import { OWNER, call, createTestEnv } from './helpers'

let env: Env
let dispose: () => Promise<void>

beforeAll(async () => {
  ({ env, dispose } = await createTestEnv())
}, 60_000)
afterAll(async () => dispose?.())

/** Env whose DB fails the test if touched: proves a request was rejected before any D1 read. */
function envWithoutDb(): { env: Env; prepare: ReturnType<typeof vi.fn> } {
  const prepare = vi.fn(() => { throw new Error('D1 must not be queried') })
  return { env: { ...env, DB: { prepare, batch: prepare } as unknown as D1Database }, prepare }
}

describe('slug length is checked before D1', () => {
  it('isValidSlug bounds length and pattern', () => {
    expect(isValidSlug('ab')).toBe(true)
    expect(isValidSlug('a'.repeat(MAX_SLUG_LENGTH))).toBe(true)
    expect(isValidSlug('a'.repeat(MAX_SLUG_LENGTH + 1))).toBe(false)
    expect(isValidSlug('a')).toBe(false)
    expect(isValidSlug('Bad_Slug')).toBe(false)
    expect(isValidSlug('a--b')).toBe(false)
  })

  it('GET /api/entries/:slug with an oversized slug returns 404 without reading D1', async () => {
    const { env: noDb, prepare } = envWithoutDb()
    const res = await call(noDb, `/api/entries/${'a'.repeat(MAX_SLUG_LENGTH + 1)}`)
    expect(res.status).toBe(404)
    expect(prepare).not.toHaveBeenCalled()
  })

  it('a valid-length slug still reaches D1 (and 404s when missing)', async () => {
    expect((await call(env, `/api/entries/${'a'.repeat(MAX_SLUG_LENGTH)}`)).status).toBe(404)
    expect((await call(env, '/api/entries/ssh-hardening')).status).toBe(200)
  })

  it('admin PUT/DELETE with an oversized slug return 404 without touching entries (only the session lookup runs)', async () => {
    const queries: string[] = []
    const real = env.DB
    const spyDb = { prepare: (sql: string) => { queries.push(sql); return real.prepare(sql) }, batch: real.batch.bind(real) } as unknown as D1Database
    const spied = { ...env, DB: spyDb }
    const long = 'a'.repeat(MAX_SLUG_LENGTH + 1)
    expect((await call(spied, `/api/admin/entries/${long}`, { method: 'DELETE', cookie: OWNER })).status).toBe(404)
    const body = { slug: 'ok-slug', section: 'linux', kind: 'article', title: 'Заголовок' }
    expect((await call(spied, `/api/admin/entries/${long}`, { method: 'PUT', body, cookie: OWNER })).status).toBe(404)
    expect(queries.length).toBeGreaterThan(0) // the session was checked…
    expect(queries.filter((sql) => /\bentries\b/.test(sql) && !/\bsessions\b/.test(sql))).toEqual([]) // …entries never
  })
})

describe('API responses carry a locked-down CSP', () => {
  it.each([
    ['public 200', '/api/entries?limit=1', 200],
    ['public 404', '/api/entries/no-such-entry', 404],
    ['unknown route', '/api/nope', 404],
    ['admin 401', '/api/admin/session', 401],
    ['auth status', '/api/auth/status', 200],
  ])('%s', async (_name, path, status) => {
    const res = await call(env, path)
    expect(res.status).toBe(status)
    expect(res.headers.get('content-security-policy')).toBe("default-src 'none'; frame-ancestors 'none'")
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
  })
})

describe('Ukrainian validation messages', () => {
  it('query errors are in Ukrainian', async () => {
    expect((await call(env, '/api/entries?page=0')).body.error).toBe('page: Сторінки рахуються з 1')
    expect((await call(env, '/api/entries?limit=999')).body.error).toBe('limit: Ліміт: не більше 50')
    expect((await call(env, '/api/entries?kind=wiki')).body.error).toMatch(/^kind: Невідомий тип/)
    expect((await call(env, '/api/entries?section=BAD_ID')).body.error).toMatch(/^section: Лише латинські літери/)
  })

  it('entry validation errors are in Ukrainian', async () => {
    const post = (body: unknown) => call(env, '/api/admin/entries', { method: 'POST', body, cookie: OWNER })
    expect((await post({ slug: 'x', section: 'linux', kind: 'article', title: 'Тест' })).body.error).toBe('slug: Мінімум 2 символи')
    expect((await post({ slug: 'ok-slug', section: 'linux', kind: 'article', title: 'ab' })).body.error).toBe('title: Заголовок: мінімум 3 символи')
    expect((await post({ slug: 'ok-slug', section: 'linux', kind: 'runbook', title: 'Тест' })).body.error).toBe('steps: Runbook має містити хоча б один крок')
    expect((await post(null)).body.error).toBe('Очікується JSON-обʼєкт запису')
  })
})

describe('cron: "і" vs "або" in day descriptions', () => {
  it('uses "або" when both day fields are restricted (classic OR semantics)', () => {
    expect(describeCron('15 10 1,15 * mon')).toBe('1, 15-го числа або у пн о 10:15')
  })
  it('uses "і" when one day field starts with "*" (both must match)', () => {
    expect(describeCron('0 0 */10 * mon')).toBe('1, 11, 21, 31-го числа і у пн о 00:00')
    expect(describeCron('0 0 1 * */2')).toBe('1-го числа і у нд, вт, чт, сб о 00:00')
  })
})

describe('client-side request savers', () => {
  it('hasSearchableTerm mirrors the server: needs a term of 2+ characters', () => {
    expect(hasSearchableTerm('a')).toBe(false)
    expect(hasSearchableTerm('a b %')).toBe(false)
    expect(hasSearchableTerm('дк')).toBe(true)
    expect(hasSearchableTerm(' nginx ')).toBe(true)
  })

  it('sanitizeFilters drops values the API would reject or that cannot match', () => {
    const dirty = { q: '  ssh  ', section: 'windows', tag: '#Docker!', kind: 'wiki', severity: 'urgent', sort: 'random' }
    expect(sanitizeFilters(dirty, ['linux', 'docker'])).toEqual({ q: 'ssh', section: '', tag: 'docker', kind: '', severity: '', sort: '' })
    const clean = { q: '', section: 'linux', tag: 'nginx', kind: 'runbook', severity: 'high', sort: 'severity' }
    expect(sanitizeFilters(clean, ['linux'])).toEqual(clean)
    expect(sanitizeFilters({ ...clean, tag: 'x'.repeat(40), kind: 'toString' }, ['linux'])).toMatchObject({ tag: '', kind: '' })
  })
})
