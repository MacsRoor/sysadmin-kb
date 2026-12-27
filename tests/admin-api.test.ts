import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { tokensMatch } from '../src/auth/compare'
import app from '../src/index'
import type { Env } from '../src/types'
import { OWNER, ownerHeaders, call, createTestEnv } from './helpers'

let env: Env
let dispose: () => Promise<void>

const article = {
  slug: 'test-article',
  section: 'linux',
  kind: 'article',
  severity: 'low',
  title: 'Тестова стаття ✓',
  summary: 'Перевірка CRUD',
  body: '## Привіт\n\n```bash\necho ok\n```',
  tags: ['Linux', ' Test ', 'linux', '???'],
}

beforeAll(async () => {
  ({ env, dispose } = await createTestEnv())
}, 60_000)
afterAll(async () => dispose?.())

describe('admin auth', () => {
  it.each([[undefined], ['wrong-cookie'], [OWNER.slice(1) + 'x']])('rejects session cookie %s with 401', async (cookie) => {
    const res = await call(env, '/api/admin/session', { cookie })
    expect(res.status).toBe(401)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
  })

  it('there is no Bearer / URL token any more: only the session cookie authenticates', async () => {
    for (const token of [OWNER, 'test-admin-token-0123456789']) {
      const bearer = await app.request('/api/admin/session', { headers: { Authorization: `Bearer ${token}` } }, env)
      expect(bearer.status).toBe(401)
      expect(bearer.headers.get('www-authenticate')).toBeNull()
      expect((await call(env, `/api/admin/session?token=${token}`)).status).toBe(401)
    }
    // A stray Authorization header neither replaces nor breaks a valid cookie.
    const both = await app.request('/api/admin/session', { headers: { ...ownerHeaders(), Authorization: 'Bearer nope' } }, env)
    expect(both.status).toBe(200)
  })

  it('accepts a live session', async () => {
    expect(await call(env, '/api/admin/session', { cookie: OWNER })).toMatchObject({ status: 200, body: { data: { role: 'super_admin', email: 'owner@example.test' } } })
  })

  it('returns 503 only when no way to sign in is configured (neither Google nor break-glass)', async () => {
    const none = { ...env, GOOGLE_CLIENT_ID: undefined, GOOGLE_CLIENT_SECRET: undefined, BREAK_GLASS_TOKEN_HASH: undefined }
    expect((await call(none, '/api/admin/session', { cookie: OWNER })).status).toBe(503)
    expect((await call({ ...none, BREAK_GLASS_TOKEN_HASH: 'not-a-hash' }, '/api/admin/session', { cookie: OWNER })).status).toBe(503)
    expect((await call({ ...none, BREAK_GLASS_TOKEN_HASH: 'a'.repeat(64) }, '/api/admin/session', { cookie: OWNER })).status).toBe(200)
  })

  it('rate limits admin requests before auth', async () => {
    const limit = vi.fn(async () => ({ success: false }))
    expect((await call({ ...env, ADMIN_RATE_LIMIT: { limit } }, '/api/admin/session', { cookie: OWNER })).status).toBe(429)
  })

  it('tokensMatch compares exactly', () => {
    expect(tokensMatch('abc', 'abc')).toBe(true)
    expect(tokensMatch('abc', 'abd')).toBe(false)
    expect(tokensMatch('abc', 'abcd')).toBe(false)
    expect(tokensMatch('', 'a')).toBe(false)
  })
})

describe('admin CRUD', () => {
  it('creates, reads, updates (incl. slug rename) and deletes an entry', async () => {
    const created = await call(env, '/api/admin/entries', { method: 'POST', body: { ...article, status: 'published' }, cookie: OWNER })
    expect(created).toMatchObject({ status: 201, body: { data: { slug: 'test-article' } } })

    const read = await call(env, '/api/entries/test-article')
    expect(read.body.data).toMatchObject({ title: article.title, tags: ['linux', 'test'], steps: [] })

    const found = await call(env, '/api/entries?q=тестова')
    expect(found.body.data.map((e: { slug: string }) => e.slug)).toContain('test-article')

    const runbook = { ...article, slug: 'test-runbook', kind: 'runbook', severity: 'critical', tags: ['incident'], steps: [{ title: 'Крок 1', command: 'uptime' }, { title: 'Крок 2' }] }
    const updated = await call(env, '/api/admin/entries/test-article', { method: 'PUT', body: runbook, cookie: OWNER })
    expect(updated).toMatchObject({ status: 200, body: { data: { slug: 'test-runbook' } } })
    expect((await call(env, '/api/entries/test-article')).status).toBe(404)
    const after = (await call(env, '/api/entries/test-runbook')).body.data
    expect(after).toMatchObject({ kind: 'runbook', severity: 'critical', tags: ['incident'] })
    expect(after.steps).toEqual([
      { position: 1, title: 'Крок 1', details: '', command: 'uptime' },
      { position: 2, title: 'Крок 2', details: '', command: '' },
    ])
    expect((await call(env, '/api/entries?q=тестова')).body.data.map((e: { slug: string }) => e.slug)).toEqual(['test-runbook'])

    const meta = (await call(env, '/api/meta')).body.data
    expect(meta.tags.map((t: { name: string }) => t.name)).not.toContain('test')

    expect((await call(env, '/api/admin/entries/test-runbook', { method: 'DELETE', cookie: OWNER })).status).toBe(200)
    expect((await call(env, '/api/entries/test-runbook')).status).toBe(404)
    // DELETE = soft delete (trash): gone publicly, still restorable; a second DELETE is a state conflict.
    expect((await call(env, '/api/admin/entries/test-runbook', { method: 'DELETE', cookie: OWNER })).status).toBe(409)
    expect((await call(env, '/api/admin/entries/test-runbook/purge', { method: 'DELETE', cookie: OWNER })).status).toBe(200)
    expect((await call(env, '/api/admin/entries/test-runbook', { method: 'DELETE', cookie: OWNER })).status).toBe(404)
    expect((await call(env, '/api/entries?q=тестова')).body.data).toEqual([])
  })

  it('keeps Cyrillic tags and does not resurrect admin-removed tags/steps when the seed re-runs', async () => {
    const { loadSeed, toStatements } = await import('../seed/build.mjs')
    const original = (await call(env, '/api/entries/runbook-disk-full')).body.data
    const edited = { slug: original.slug, section: original.section, kind: 'runbook', severity: original.severity, title: original.title, summary: original.summary, body: original.body, tags: ['Диск', 'linux'], steps: [{ title: 'Єдиний крок' }] }
    expect((await call(env, '/api/admin/entries/runbook-disk-full', { method: 'PUT', body: edited, cookie: OWNER })).status).toBe(200)
    const seed = toStatements(await loadSeed())
    for (let i = 0; i < seed.length; i += 50) await env.DB.batch(seed.slice(i, i + 50).map((s: string) => env.DB.prepare(s)))
    const after = (await call(env, '/api/entries/runbook-disk-full?fresh=1')).body.data
    expect(after.tags).toEqual(['linux', 'диск'])
    expect(after.steps).toHaveLength(1)
    expect((await call(env, '/api/entries?tag=%D0%94%D0%98%D0%A1%D0%9A')).body.data.map((e: { slug: string }) => e.slug)).toEqual(['runbook-disk-full'])
  })

  it('returns 409 on duplicate slug and leaves no partial writes', async () => {
    const res = await call(env, '/api/admin/entries', { method: 'POST', body: { ...article, slug: 'ssh-hardening', tags: ['brand-new-tag'] }, cookie: OWNER })
    expect(res.status).toBe(409)
    const meta = (await call(env, '/api/meta')).body.data
    expect(meta.tags.map((t: { name: string }) => t.name)).not.toContain('brand-new-tag')
  })

  it.each([
    ['runbook without steps', { ...article, kind: 'runbook' }],
    ['bad slug', { ...article, slug: 'Bad Slug' }],
    ['unknown kind', { ...article, kind: 'wiki' }],
    ['short title', { ...article, title: 'x' }],
    ['unknown section', { ...article, section: 'windows' }],
    ['null body', null],
  ])('rejects %s with 400', async (_name, body) => {
    const res = await call(env, '/api/admin/entries', { method: 'POST', body, cookie: OWNER })
    expect(res.status).toBe(400)
    expect(res.body.success).toBe(false)
  })

  it('rejects malformed JSON, wrong content type, oversized body and unknown update target', async () => {
    expect((await call(env, '/api/admin/entries', { method: 'POST', body: '{oops', cookie: OWNER })).status).toBe(400)
    expect((await call(env, '/api/admin/entries/does-not-exist', { method: 'PUT', body: article, cookie: OWNER })).status).toBe(404)
    const big = await call(env, '/api/admin/entries', { method: 'POST', body: { ...article, body: 'я'.repeat(70_000) }, cookie: OWNER })
    expect(big.status).toBe(413)
    const res = await app.request('/api/admin/entries', { method: 'POST', headers: { ...ownerHeaders(), 'Content-Type': 'text/plain' }, body: 'x' }, env)
    expect(res.status).toBe(415)
  })
})
