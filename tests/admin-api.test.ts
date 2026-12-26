import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { tokensMatch } from '../src/middleware/auth'
import type { Env } from '../src/types'
import { TOKEN, call, createTestEnv } from './helpers'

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
  it.each([[undefined], ['wrong-token'], [TOKEN + 'x']])('rejects token %s with 401 + WWW-Authenticate', async (token) => {
    const res = await call(env, '/api/admin/session', { token })
    expect(res.status).toBe(401)
    expect(res.headers.get('www-authenticate')).toMatch(/Bearer/)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
  })

  it('does not accept the token from the URL', async () => {
    expect((await call(env, `/api/admin/session?token=${TOKEN}`)).status).toBe(401)
  })

  it('accepts the right token', async () => {
    expect(await call(env, '/api/admin/session', { token: TOKEN })).toMatchObject({ status: 200 })
  })

  it('returns 503 when APP_ACCESS_TOKEN is not configured', async () => {
    expect((await call({ ...env, APP_ACCESS_TOKEN: undefined }, '/api/admin/session', { token: TOKEN })).status).toBe(503)
  })

  it('rate limits admin requests before auth', async () => {
    const limit = vi.fn(async () => ({ success: false }))
    expect((await call({ ...env, ADMIN_RATE_LIMIT: { limit } }, '/api/admin/session', { token: TOKEN })).status).toBe(429)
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
    const created = await call(env, '/api/admin/entries', { method: 'POST', body: { ...article, status: 'published' }, token: TOKEN })
    expect(created).toMatchObject({ status: 201, body: { data: { slug: 'test-article' } } })

    const read = await call(env, '/api/entries/test-article')
    expect(read.body.data).toMatchObject({ title: article.title, tags: ['linux', 'test'], steps: [] })

    const found = await call(env, '/api/entries?q=тестова')
    expect(found.body.data.map((e: { slug: string }) => e.slug)).toContain('test-article')

    const runbook = { ...article, slug: 'test-runbook', kind: 'runbook', severity: 'critical', tags: ['incident'], steps: [{ title: 'Крок 1', command: 'uptime' }, { title: 'Крок 2' }] }
    const updated = await call(env, '/api/admin/entries/test-article', { method: 'PUT', body: runbook, token: TOKEN })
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

    expect((await call(env, '/api/admin/entries/test-runbook', { method: 'DELETE', token: TOKEN })).status).toBe(200)
    expect((await call(env, '/api/entries/test-runbook')).status).toBe(404)
    // DELETE = soft delete (trash): gone publicly, still restorable; a second DELETE is a state conflict.
    expect((await call(env, '/api/admin/entries/test-runbook', { method: 'DELETE', token: TOKEN })).status).toBe(409)
    expect((await call(env, '/api/admin/entries/test-runbook/purge', { method: 'DELETE', token: TOKEN })).status).toBe(200)
    expect((await call(env, '/api/admin/entries/test-runbook', { method: 'DELETE', token: TOKEN })).status).toBe(404)
    expect((await call(env, '/api/entries?q=тестова')).body.data).toEqual([])
  })

  it('keeps Cyrillic tags and does not resurrect admin-removed tags/steps when the seed re-runs', async () => {
    const { loadSeed, toStatements } = await import('../seed/build.mjs')
    const original = (await call(env, '/api/entries/runbook-disk-full')).body.data
    const edited = { slug: original.slug, section: original.section, kind: 'runbook', severity: original.severity, title: original.title, summary: original.summary, body: original.body, tags: ['Диск', 'linux'], steps: [{ title: 'Єдиний крок' }] }
    expect((await call(env, '/api/admin/entries/runbook-disk-full', { method: 'PUT', body: edited, token: TOKEN })).status).toBe(200)
    const seed = toStatements(await loadSeed())
    for (let i = 0; i < seed.length; i += 50) await env.DB.batch(seed.slice(i, i + 50).map((s: string) => env.DB.prepare(s)))
    const after = (await call(env, '/api/entries/runbook-disk-full?fresh=1')).body.data
    expect(after.tags).toEqual(['linux', 'диск'])
    expect(after.steps).toHaveLength(1)
    expect((await call(env, '/api/entries?tag=%D0%94%D0%98%D0%A1%D0%9A')).body.data.map((e: { slug: string }) => e.slug)).toEqual(['runbook-disk-full'])
  })

  it('returns 409 on duplicate slug and leaves no partial writes', async () => {
    const res = await call(env, '/api/admin/entries', { method: 'POST', body: { ...article, slug: 'ssh-hardening', tags: ['brand-new-tag'] }, token: TOKEN })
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
    const res = await call(env, '/api/admin/entries', { method: 'POST', body, token: TOKEN })
    expect(res.status).toBe(400)
    expect(res.body.success).toBe(false)
  })

  it('rejects malformed JSON, wrong content type, oversized body and unknown update target', async () => {
    expect((await call(env, '/api/admin/entries', { method: 'POST', body: '{oops', token: TOKEN })).status).toBe(400)
    expect((await call(env, '/api/admin/entries/does-not-exist', { method: 'PUT', body: article, token: TOKEN })).status).toBe(404)
    const big = await call(env, '/api/admin/entries', { method: 'POST', body: { ...article, body: 'я'.repeat(70_000) }, token: TOKEN })
    expect(big.status).toBe(413)
    const app = (await import('../src/index')).default
    const res = await app.request('/api/admin/entries', { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'text/plain' }, body: 'x' }, env)
    expect(res.status).toBe(415)
  })
})
