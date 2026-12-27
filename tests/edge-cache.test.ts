import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import app from '../src/index'
import type { Env } from '../src/types'
import { OWNER, ownerHeaders, createTestEnv } from './helpers'

/** Minimal stand-in for the Workers Cache API (`caches.default`): one shared copy per URL. */
function fakeEdge() {
  const store = new Map<string, Response>()
  const cache = {
    match: async (req: Request) => store.get(req.url)?.clone(),
    put: async (req: Request, res: Response) => { store.set(req.url, res.clone()) },
    delete: async (req: Request) => store.delete(req.url),
  }
  vi.stubGlobal('caches', { default: cache })
  return store
}

async function get(env: Env, path: string, headers: Record<string, string> = {}) {
  const res = await app.request(path, { headers }, env)
  return res.json() as Promise<{ data: any }>
}

const write = (env: Env, path: string, method: string, body?: unknown) => app.request(path, {
  method,
  headers: { ...ownerHeaders(), 'Content-Type': 'application/json' },
  // New entries start as drafts since v0.8; these suites test the public side, so they publish on create.
  body: body === undefined ? undefined : JSON.stringify(method === 'POST' && path === '/api/admin/entries' ? { status: 'published', ...(body as object) } : body),
}, env)

const entry = (slug: string, tags: string[]) => ({
  slug, title: 'Свіжий тестовий запис', summary: 'перевірка кешу', body: 'текст',
  section: 'linux', kind: 'article', severity: 'info', tags, steps: [],
})

const tagNames = (meta: { tags: { name: string }[] }) => meta.tags.map((t) => t.name)

describe('edge cache stays honest after admin changes', () => {
  let env: Env
  let dispose: () => Promise<void>
  beforeAll(async () => ({ env, dispose } = await createTestEnv()), 60_000)
  afterAll(async () => dispose())
  afterEach(() => vi.unstubAllGlobals())

  it('create / rename / delete purge the edge copy of /api/meta', async () => {
    fakeEdge()
    expect(tagNames((await get(env, '/api/meta')).data)).not.toContain('test-fresh-tag') // now cached at the edge

    expect((await write(env, '/api/admin/entries', 'POST', entry('edge-fresh', ['test-fresh-tag']))).status).toBe(201)
    const afterCreate = (await get(env, '/api/meta')).data
    expect(afterCreate.tags).toContainEqual({ name: 'test-fresh-tag', count: 1 })
    expect((await get(env, '/api/entries/edge-fresh')).data.slug).toBe('edge-fresh') // cached under the old slug

    expect((await write(env, '/api/admin/entries/edge-fresh', 'PUT', entry('edge-fresh-2', ['test-fresh-tag-2']))).status).toBe(200)
    expect(tagNames((await get(env, '/api/meta')).data)).toEqual(expect.arrayContaining(['test-fresh-tag-2']))
    expect(tagNames((await get(env, '/api/meta')).data)).not.toContain('test-fresh-tag')
    expect((await app.request('/api/entries/edge-fresh', {}, env)).status).toBe(404) // old URL not served from cache

    expect((await write(env, '/api/admin/entries/edge-fresh-2', 'DELETE')).status).toBe(200)
    expect(tagNames((await get(env, '/api/meta')).data)).not.toContain('test-fresh-tag-2')
  })

  it('visitors keep cached lists; an admin with X-KB-Fresh gets (and stores) the fresh one', async () => {
    fakeEdge()
    const list = '/api/entries?limit=50'
    const before = (await get(env, list)).data.length // cached at the edge
    expect((await write(env, '/api/admin/entries', 'POST', entry('edge-list', ['edge-list-tag']))).status).toBe(201)

    expect((await get(env, list)).data).toHaveLength(before) // visitor: edge copy (lists expire by TTL)
    expect((await get(env, list, { 'X-KB-Fresh': '1' })).data).toHaveLength(before) // anonymous header is ignored
    expect((await get(env, list, { 'X-KB-Fresh': '1', Authorization: `Bearer ${OWNER}` })).data).toHaveLength(before) // no Bearer auth
    expect((await get(env, list, { 'X-KB-Fresh': '1', Cookie: '__Host-kb_session=wrong-cookie' })).data).toHaveLength(before)

    expect((await get(env, list, { 'X-KB-Fresh': '1', ...ownerHeaders() })).data).toHaveLength(before + 1)
    expect((await get(env, list)).data).toHaveLength(before + 1) // …and the fresh copy now serves everyone

    await write(env, '/api/admin/entries/edge-list', 'DELETE')
  })
})
