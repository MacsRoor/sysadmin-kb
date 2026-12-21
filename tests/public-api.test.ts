import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import app from '../src/index'
import type { Env } from '../src/types'
import { call, createTestEnv } from './helpers'

let env: Env
let dispose: () => Promise<void>

beforeAll(async () => {
  ({ env, dispose } = await createTestEnv())
}, 60_000)
afterAll(async () => dispose?.())

describe('GET /api/meta', () => {
  it('returns sections with counts, tags and totals, cacheable', async () => {
    const res = await call(env, '/api/meta')
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toMatch(/public, max-age=60/)
    const { sections, tags, totals } = res.body.data
    expect(sections.map((s: { id: string }) => s.id)).toEqual(['linux', 'network', 'docker', 'security', 'troubleshooting'])
    expect(sections.every((s: { count: number }) => s.count > 0)).toBe(true)
    expect(tags.length).toBeGreaterThan(5)
    expect(totals.runbook).toBeGreaterThanOrEqual(5)
  })
})

describe('GET /api/entries', () => {
  it('paginates deterministically with hasMore and no overlap', async () => {
    const first = await call(env, '/api/entries?limit=5&page=1')
    const second = await call(env, '/api/entries?limit=5&page=2')
    expect(first.body.meta).toMatchObject({ page: 1, limit: 5, hasMore: true })
    expect(first.body.data).toHaveLength(5)
    const firstSlugs = first.body.data.map((e: { slug: string }) => e.slug)
    expect(second.body.data.some((e: { slug: string }) => firstSlugs.includes(e.slug))).toBe(false)
    const last = await call(env, '/api/entries?limit=50')
    expect(last.body.meta.hasMore).toBe(false)
  })

  it('full-text search finds Latin and Cyrillic terms, ranks title matches first', async () => {
    const nginx = await call(env, '/api/entries?q=nginx%20502')
    expect(nginx.body.data[0].slug).toBe('runbook-nginx-502')
    const cyr = await call(env, '/api/entries?q=ДИСК')
    expect(cyr.body.data.length).toBeGreaterThan(0)
    const prefix = await call(env, '/api/entries?q=nftab')
    expect(prefix.body.data.map((e: { slug: string }) => e.slug)).toContain('nftables-baseline')
  })

  it('treats FTS operators and junk as plain text', async () => {
    expect((await call(env, '/api/entries?q=%25%25')).body.data).toEqual([])
    const res = await call(env, '/api/entries?q=' + encodeURIComponent('ssh OR "x" NEAR(*)'))
    expect(res.status).toBe(200)
  })

  it('filters by section, kind, severity and tag', async () => {
    const runbooks = await call(env, '/api/entries?kind=runbook&limit=50')
    expect(runbooks.body.data.every((e: { kind: string }) => e.kind === 'runbook')).toBe(true)
    const critical = await call(env, '/api/entries?severity=critical')
    expect(critical.body.data.map((e: { slug: string }) => e.slug)).toEqual(['runbook-ssh-unreachable'])
    const docker = await call(env, '/api/entries?section=docker&tag=DOCKER&limit=50')
    expect(docker.body.data.length).toBeGreaterThan(2)
    expect(docker.body.data.every((e: { section: string; tags: string[] }) => e.section === 'docker' && e.tags.includes('docker'))).toBe(true)
    expect((await call(env, '/api/entries?tag=nope')).body.data).toEqual([])
  })

  it('sorts by severity', async () => {
    const res = await call(env, '/api/entries?sort=severity&limit=3')
    expect(res.body.data[0].severity).toBe('critical')
  })

  it.each(['?page=0', '?limit=51', '?page=1.5', '?kind=wiki', '?severity=urgent', '?section=BAD_ID', '?sort=random'])('rejects %s with 400', async (q) => {
    const res = await call(env, `/api/entries${q}`)
    expect(res.status).toBe(400)
    expect(res.body.success).toBe(false)
    expect(res.headers.get('cache-control')).toBe('no-store')
  })
})

describe('GET /api/entries/:slug', () => {
  it('returns a runbook with ordered steps and tags', async () => {
    const res = await call(env, '/api/entries/runbook-nginx-502')
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toMatch(/public/)
    const entry = res.body.data
    expect(entry).toMatchObject({ kind: 'runbook', severity: 'high', section: 'troubleshooting' })
    expect(entry.tags).toContain('nginx')
    expect(entry.steps.length).toBeGreaterThan(5)
    expect(entry.steps.map((s: { position: number }) => s.position)).toEqual(entry.steps.map((_: unknown, i: number) => i + 1))
    expect(entry.steps[1].command).toContain('error.log')
  })

  it('returns JSON 404 for unknown or malformed slugs and unknown routes', async () => {
    expect((await call(env, '/api/entries/no-such-entry')).status).toBe(404)
    expect((await call(env, '/api/entries/..%2Fetc')).status).toBe(404)
    const missing = await call(env, '/api/nope')
    expect(missing.status).toBe(404)
    expect(missing.body.success).toBe(false)
  })
})

describe('rate limiting', () => {
  it('returns 429 before touching the database', async () => {
    const limit = vi.fn(async () => ({ success: false }))
    const prepare = vi.fn()
    const res = await app.request('/api/entries', {}, { ...env, DB: { prepare } as unknown as D1Database, PUBLIC_RATE_LIMIT: { limit } })
    expect(res.status).toBe(429)
    expect(res.headers.get('retry-after')).toBe('60')
    expect(prepare).not.toHaveBeenCalled()
  })
})
