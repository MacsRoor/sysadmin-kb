import { readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import app from '../src/index'
import type { Env } from '../src/types'
import { OWNER, call, createTestEnv, entryBody, signIn } from './helpers'

const TEMPLATE = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8')
const assets = { fetch: async () => new Response(TEMPLATE, { headers: { 'Content-Type': 'text/html' } }) } as unknown as Fetcher

let env: Env
let ownerId: number
let dispose: () => Promise<void>
type Who = { cookie: string; id: number }
let owner: Who, editor: Who, author: Who, author2: Who, contributor: Who, viewer: Who

beforeAll(async () => {
  const created = await createTestEnv()
  ownerId = created.ownerId!
  env = { ...created.env, ASSETS: assets }
  dispose = created.dispose
  owner = await signIn(env, 'super_admin')
  editor = await signIn(env, 'editor')
  author = await signIn(env, 'author')
  author2 = await signIn(env, 'author')
  contributor = await signIn(env, 'contributor')
  viewer = await signIn(env, 'viewer')
}, 60_000)
afterAll(async () => dispose?.())
afterEach(() => vi.unstubAllGlobals())

const as = (who: Who, path: string, method = 'GET', body?: unknown) => call(env, path, { method, body, cookie: who.cookie })
const move = (who: Who, slug: string, to: string) => as(who, `/api/admin/entries/${slug}/transition`, 'POST', { to })
const status = (slug: string) => env.DB.prepare('SELECT status, deleted_at FROM entries WHERE slug = ?').bind(slug).first<{ status: string; deleted_at: string | null }>()

/** Everything a visitor can reach: API list/search/tag/entry/meta, the SSR page and the sitemap. */
async function publicFootprint(slug: string, word: string, tag: string) {
  const [list, search, byTag, one, meta, page, sitemap] = await Promise.all([
    call(env, '/api/entries?limit=50'),
    call(env, `/api/entries?q=${encodeURIComponent(word)}`),
    call(env, `/api/entries?tag=${encodeURIComponent(tag)}`),
    call(env, `/api/entries/${slug}`),
    call(env, '/api/meta'),
    app.request(`/entry/${slug}`, {}, env),
    Promise.resolve(app.request('/sitemap.xml', {}, env)).then((r) => r.text()),
  ])
  const has = (r: { body: { data?: { slug: string }[] } }) => (r.body.data ?? []).some((e) => e.slug === slug)
  return {
    inList: has(list),
    inSearch: has(search),
    inTag: has(byTag),
    entryStatus: one.status,
    tagInMeta: meta.body.data.tags.some((t: { name: string }) => t.name === tag),
    total: meta.body.data.totals.article + meta.body.data.totals.cheatsheet + meta.body.data.totals.runbook,
    sectionCount: meta.body.data.sections.find((s: { id: string }) => s.id === 'linux').count,
    pageStatus: page.status,
    inSitemap: sitemap.includes(`/entry/${slug}<`),
  }
}

const HIDDEN = { inList: false, inSearch: false, inTag: false, entryStatus: 404, tagInMeta: false, pageStatus: 404, inSitemap: false }

describe('content lifecycle per role (positive path)', () => {
  it('contributor drafts → submits; editor publishes → archives → trash → restore; super_admin purges', async () => {
    const slug = 'qa-life-1'
    const before = await publicFootprint(slug, 'qalifeword', 'qa-life-tag')
    const created = await as(contributor, '/api/admin/entries', 'POST', entryBody(slug, { title: 'Життєвий цикл qalifeword', tags: ['qa-life-tag'] }))
    expect(created).toMatchObject({ status: 201, body: { data: { slug, status: 'draft' } } })
    expect(await publicFootprint(slug, 'qalifeword', 'qa-life-tag')).toMatchObject({ ...HIDDEN, total: before.total })

    expect((await as(contributor, `/api/admin/entries/${slug}`, 'PUT', entryBody(slug, { title: 'Життєвий цикл qalifeword v2', tags: ['qa-life-tag'] }))).status).toBe(200)
    expect((await move(contributor, slug, 'in_review')).body.data.status).toBe('in_review')
    // contributor can no longer edit it, nor publish it
    expect((await as(contributor, `/api/admin/entries/${slug}`, 'PUT', entryBody(slug, { title: 'Пізня правка' }))).status).toBe(409) // own, but not a draft any more
    expect((await move(contributor, slug, 'published')).status).toBe(403)

    expect((await move(editor, slug, 'published')).body.data.status).toBe('published')
    const live = await publicFootprint(slug, 'qalifeword', 'qa-life-tag')
    expect(live).toMatchObject({ inList: true, inSearch: true, inTag: true, entryStatus: 200, tagInMeta: true, pageStatus: 200, inSitemap: true })
    expect(live.total).toBe(before.total + 1)
    expect(live.sectionCount).toBe(before.sectionCount + 1)
    const published = await env.DB.prepare('SELECT published_at FROM entries WHERE slug = ?').bind(slug).first<{ published_at: string }>()
    expect(published?.published_at).toMatch(/^\d{4}-\d\d-\d\dT/)

    expect((await move(editor, slug, 'archived')).status).toBe(200)
    expect(await publicFootprint(slug, 'qalifeword', 'qa-life-tag')).toMatchObject({ ...HIDDEN, total: before.total })
    expect((await move(editor, slug, 'published')).status).toBe(200)

    expect((await as(editor, `/api/admin/entries/${slug}`, 'DELETE')).body.data).toMatchObject({ trashed: true })
    expect(await publicFootprint(slug, 'qalifeword', 'qa-life-tag')).toMatchObject(HIDDEN)
    const trash = await as(editor, '/api/admin/entries?view=trash')
    expect(trash.body.data.items.map((e: { slug: string }) => e.slug)).toContain(slug)
    expect(trash.body.data.counts.trash).toBeGreaterThanOrEqual(1)

    // the contributor (author of record) can't restore a published entry an editor took down
    expect((await as(contributor, `/api/admin/entries/${slug}/restore`, 'POST')).status).toBe(403)
    expect((await as(editor, `/api/admin/entries/${slug}/restore`, 'POST')).body.data.status).toBe('published')
    expect((await publicFootprint(slug, 'qalifeword', 'qa-life-tag')).entryStatus).toBe(200)

    expect((await as(editor, `/api/admin/entries/${slug}`, 'DELETE')).status).toBe(200)
    expect((await as(editor, `/api/admin/entries/${slug}/purge`, 'DELETE')).status).toBe(403)
    expect((await as(owner, `/api/admin/entries/${slug}/purge`, 'DELETE')).body.data).toMatchObject({ purged: true })
    expect(await status(slug)).toBeNull()
    expect((await call(env, '/api/meta')).body.data.tags.map((t: { name: string }) => t.name)).not.toContain('qa-life-tag')
    const actions = await env.DB.prepare("SELECT action, json_extract(meta, '$.to') AS t FROM audit_logs WHERE target_type = 'entry' AND json_extract(meta, '$.slug') = ? ORDER BY id").bind(slug).all<{ action: string; t: string | null }>()
    expect(actions.results.map((r) => r.action + (r.t ? `:${r.t}` : ''))).toEqual([
      'entry.create', 'entry.update', 'entry.transition:in_review', 'entry.transition:published', 'entry.transition:archived',
      'entry.transition:published', 'entry.trash', 'entry.restore', 'entry.trash', 'entry.purge',
    ])
  })

  it('author: own draft lifecycle incl. withdraw and own trash/restore; editor sends back from review', async () => {
    const slug = 'qa-life-2'
    expect((await as(author, '/api/admin/entries', 'POST', entryBody(slug))).status).toBe(201)
    expect((await move(author, slug, 'in_review')).status).toBe(200)
    expect((await as(author, `/api/admin/entries/${slug}`, 'PUT', entryBody(slug, { title: 'Правка на рев’ю' }))).status).toBe(200)
    expect((await move(author, slug, 'draft')).status).toBe(200)
    expect((await move(author, slug, 'in_review')).status).toBe(200)
    expect((await move(editor, slug, 'draft')).status).toBe(200) // send back
    expect((await as(author, `/api/admin/entries/${slug}`, 'DELETE')).status).toBe(200)
    expect((await as(author, `/api/admin/entries/${slug}/restore`, 'POST')).body.data.status).toBe('draft')
    expect((await as(author, `/api/admin/entries/${slug}/purge`, 'DELETE')).status).toBe(403) // purge is owner-only
    expect((await as(owner, `/api/admin/entries/${slug}/purge`, 'DELETE')).status).toBe(409) // not in the trash
  })

  it('editor creates published directly; super_admin reassigns the author', async () => {
    const slug = 'qa-life-3'
    expect((await as(editor, '/api/admin/entries', 'POST', { ...entryBody(slug), status: 'published' })).body.data.status).toBe('published')
    expect((await call(env, `/api/entries/${slug}`)).status).toBe(200)
    expect((await as(owner, `/api/admin/entries/${slug}/author`, 'PUT', { authorId: author.id })).status).toBe(200)
    expect((await as(owner, `/api/admin/entries/${slug}`)).body.data).toMatchObject({ authorId: author.id, status: 'published' })
    expect((await as(owner, `/api/admin/entries/${slug}/author`, 'PUT', { authorId: 999_999 })).status).toBe(400)
    expect((await as(editor, `/api/admin/entries/${slug}/author`, 'PUT', { authorId: editor.id })).status).toBe(403)
  })

  it('impossible transitions are 409; unknown target statuses 400', async () => {
    const slug = 'qa-life-4'
    await as(owner, '/api/admin/entries', 'POST', entryBody(slug))
    expect((await move(owner, slug, 'draft')).status).toBe(409)
    expect((await move(owner, slug, 'deleted')).status).toBe(400)
  })

  it('the CMS list returns per-entry allowed actions and status counters', async () => {
    const list = await as(contributor, '/api/admin/entries?view=all')
    expect(list.status).toBe(200)
    const own = list.body.data.items.find((e: { slug: string }) => e.slug === 'qa-life-1')
    expect(own).toBeUndefined() // purged above
    const seed = list.body.data.items.find((e: { status: string }) => e.status === 'published')
    expect(seed.actions).toEqual([]) // a contributor can't do anything with a published entry
    expect(list.body.data).toMatchObject({ canCreate: true, canPublish: false })
    expect(list.body.data.counts).toMatchObject({ published: expect.any(Number), draft: expect.any(Number) })
  })
})

describe('BOLA / IDOR: someone else’s drafts', () => {
  it('another author can neither see nor touch a draft — indistinguishable from a missing one (404)', async () => {
    const slug = 'qa-bola-1'
    expect((await as(author, '/api/admin/entries', 'POST', entryBody(slug))).status).toBe(201)
    expect((await as(author2, `/api/admin/entries/${slug}`)).status).toBe(404)
    expect((await as(author2, `/api/admin/entries/${slug}`, 'PUT', entryBody(slug, { title: 'Чужа правка' }))).status).toBe(404)
    expect((await move(author2, slug, 'in_review')).status).toBe(404)
    expect((await as(author2, `/api/admin/entries/${slug}`, 'DELETE')).status).toBe(404)
    expect((await as(contributor, `/api/admin/entries/${slug}`)).status).toBe(404)
    const list = await as(author2, '/api/admin/entries?view=draft')
    expect(list.body.data.items.map((e: { slug: string }) => e.slug)).not.toContain(slug)
    const search = await as(author2, '/api/admin/entries?q=Тестовий')
    expect(search.body.data.items.map((e: { slug: string }) => e.slug)).not.toContain(slug)
    expect((await as(editor, `/api/admin/entries/${slug}`)).status).toBe(200) // editors see everybody's drafts
    expect((await env.DB.prepare('SELECT title FROM entries WHERE slug = ?').bind(slug).first<{ title: string }>())?.title).toBe(`Тестовий запис ${slug}`)
  })

  it('an author can read published entries of others but not edit or trash them', async () => {
    const seed = 'ssh-hardening'
    expect((await as(author, `/api/admin/entries/${seed}`)).status).toBe(200)
    expect((await as(author, `/api/admin/entries/${seed}`, 'PUT', entryBody(seed))).status).toBe(403)
    expect((await as(author, `/api/admin/entries/${seed}`, 'DELETE')).status).toBe(403)
  })
})

describe('BFLA: functions above the role', () => {
  it.each(['author', 'contributor', 'viewer'] as const)('%s cannot publish/archive/purge/reassign, manage users or read the audit log', async (role) => {
    const who = { author, contributor, viewer }[role]
    const seed = 'disk-space-cheatsheet'
    for (const res of [
      await move(who, seed, 'archived'),
      await move(who, seed, 'draft'),
      await as(who, `/api/admin/entries/${seed}/purge`, 'DELETE'),
      await as(who, `/api/admin/entries/${seed}/author`, 'PUT', { authorId: who.id }),
    ]) expect(res.status).toBe(403)
    for (const [path, method, body] of [
      ['/api/users', 'GET', undefined],
      ['/api/users', 'POST', { email: 'x@example.com', role: 'super_admin' }],
      [`/api/users/${who.id}/role`, 'PUT', { role: 'super_admin' }],
      [`/api/users/${owner.id}/sessions`, 'DELETE', undefined],
      ['/api/audit', 'GET', undefined],
    ] as const) {
      const res = await as(who, path, method, body)
      expect(res.status, `${role} ${method} ${path}`).toBe(403)
      expect(res.body.error).toBe('Недостатньо прав для цієї дії.')
      expect(JSON.stringify(res.body)).not.toMatch(/super_admin|editor|users\.manage|audit\.read|at \w+ \(/)
    }
    expect((await status(seed))?.status).toBe('published')
  })

  it('viewer has no CMS at all, but can manage own sessions', async () => {
    expect((await as(viewer, '/api/admin/entries')).status).toBe(403)
    expect((await as(viewer, '/api/admin/entries', 'POST', entryBody('qa-viewer'))).status).toBe(403)
    expect((await as(viewer, '/api/sessions')).status).toBe(200)
  })
})

describe('BOPLA / mass assignment', () => {
  it.each([
    ['status: published (contributor)', 'contributor', { status: 'published' }, 403],
    ['status: published (author)', 'author', { status: 'published' }, 403],
    ['status: in_review on create', 'author', { status: 'in_review' }, 400],
    ['author_id', 'author', { author_id: 1 }, 400],
    ['authorId', 'author', { authorId: 1 }, 400],
    ['role', 'author', { role: 'super_admin' }, 400],
    ['deleted_at', 'author', { deleted_at: null }, 400],
    ['published_at', 'author', { published_at: '2020-01-01T00:00:00Z' }, 400],
    ['id', 'author', { id: 1 }, 400],
  ] as const)('create with %s is refused', async (_name, role, extra, code) => {
    const slug = `qa-bopla-${Math.random().toString(36).slice(2, 8)}`
    const res = await as({ author, contributor }[role], '/api/admin/entries', 'POST', { ...entryBody(slug), ...extra })
    expect(res.status).toBe(code)
    expect(await status(slug)).toBeNull()
  })

  it('a "__proto__" key is refused too (no prototype tricks)', async () => {
    const slug = 'qa-bopla-proto'
    const raw = `{"slug":"${slug}","section":"linux","kind":"article","title":"Прото тест","__proto__":{"status":"published"}}`
    expect((await as(author, '/api/admin/entries', 'POST', raw)).status).toBe(400)
    expect(await status(slug)).toBeNull()
  })

  it('update cannot carry status, author or trash fields (lifecycle has its own endpoints)', async () => {
    const slug = 'qa-bopla-upd'
    await as(author, '/api/admin/entries', 'POST', entryBody(slug))
    for (const extra of [{ status: 'published' }, { author_id: author2.id }, { deleted_at: '2026-01-01T00:00:00Z' }, { steps: [{ title: 'x', sudo: true }] }]) {
      const res = await as(author, `/api/admin/entries/${slug}`, 'PUT', { ...entryBody(slug), ...extra })
      expect(res.status, JSON.stringify(extra)).toBe(400)
      expect(res.body.error).toMatch(/не дозволене|Невідоме поле/)
    }
    expect(await status(slug)).toMatchObject({ status: 'draft', deleted_at: null })
  })

  it('transition / author bodies are strict as well', async () => {
    expect((await as(owner, '/api/admin/entries/qa-bopla-upd/transition', 'POST', { to: 'in_review', status: 'published' })).status).toBe(400)
    expect((await as(owner, '/api/admin/entries/qa-bopla-upd/author', 'PUT', { authorId: author.id, role: 'editor' })).status).toBe(400)
  })

  it('an author cannot touch (or rename) their published entry; an editor may rename it', async () => {
    const slug = 'qa-bopla-rename'
    await as(editor, '/api/admin/entries', 'POST', { ...entryBody(slug), status: 'published' })
    await as(owner, `/api/admin/entries/${slug}/author`, 'PUT', { authorId: author.id })
    expect((await as(author, `/api/admin/entries/${slug}`, 'PUT', entryBody(`${slug}-x`))).status).toBe(409) // own, but published: not editable by an author
    expect((await as(editor, `/api/admin/entries/${slug}`, 'PUT', entryBody(`${slug}-x`))).status).toBe(200)
  })
})

describe('public isolation of drafts / reviews / archive / trash', () => {
  it.each(['draft', 'in_review', 'archived', 'trash'] as const)('%s is invisible everywhere public (API, FTS, tags, counters, /entry, sitemap)', async (state) => {
    const key = state.replace('_', '')
    const slug = `qa-hidden-${key}`
    const word = `hiddenword${key}`
    const tag = `qa-hidden-${key}`
    const before = await publicFootprint(slug, word, tag)
    await as(owner, '/api/admin/entries', 'POST', { ...entryBody(slug, { title: `Прихований ${word}`, tags: [tag] }), status: state === 'trash' ? 'published' : 'draft' })
    if (state === 'in_review') await move(owner, slug, 'in_review')
    if (state === 'archived') await move(owner, slug, 'archived')
    if (state === 'trash') await as(owner, `/api/admin/entries/${slug}`, 'DELETE')
    expect(await publicFootprint(slug, word, tag)).toMatchObject({ ...HIDDEN, total: before.total, sectionCount: before.sectionCount })
    // even a signed-in owner gets 404 on PUBLIC routes (the CMS has its own)
    expect((await call(env, `/api/entries/${slug}`, { cookie: owner.cookie })).status).toBe(404)
  })

  it('unpublish purges edge copies at once (entry JSON, default list, meta)', async () => {
    const store = new Map<string, Response>()
    vi.stubGlobal('caches', { default: {
      match: async (req: Request) => store.get(req.url)?.clone(),
      put: async (req: Request, res: Response) => { store.set(req.url, res.clone()) },
      delete: async (req: Request) => store.delete(req.url),
    } })
    const slug = 'qa-edge-unpublish'
    await as(owner, '/api/admin/entries', 'POST', { ...entryBody(slug, { tags: ['qa-edge-tag'] }), status: 'published' })
    expect((await call(env, `/api/entries/${slug}`)).status).toBe(200)
    expect((await call(env, '/api/entries?limit=25&page=1')).body.data.map((e: { slug: string }) => e.slug)).toContain(slug)
    expect((await call(env, '/api/meta')).body.data.tags.map((t: { name: string }) => t.name)).toContain('qa-edge-tag')
    expect([...store.keys()].some((k) => k.endsWith(`/api/entries/${slug}`))).toBe(true) // really cached
    expect((await move(owner, slug, 'draft')).status).toBe(200)
    expect((await call(env, `/api/entries/${slug}`)).status).toBe(404)
    expect((await call(env, '/api/entries?page=1&limit=25')).body.data.map((e: { slug: string }) => e.slug)).not.toContain(slug)
    expect((await call(env, '/api/meta')).body.data.tags.map((t: { name: string }) => t.name)).not.toContain('qa-edge-tag')
  })
})

describe('concurrency guard (TOCTOU)', () => {
  it('a save authorised for a draft does nothing once the entry got published meanwhile', async () => {
    const slug = 'qa-toctou'
    await as(author, '/api/admin/entries', 'POST', entryBody(slug, { tags: ['qa-toctou-old'] }))
    const { updateCmsEntry } = await import('../src/db/cms-entries')
    const { entryInputSchema } = await import('../src/schemas')
    const id = (await env.DB.prepare('SELECT id FROM entries WHERE slug = ?').bind(slug).first<{ id: number }>())!.id
    await env.DB.prepare("UPDATE entries SET status = 'published' WHERE id = ?").bind(id).run() // an editor published it meanwhile
    const input = entryInputSchema.parse(entryBody(slug, { title: 'Запізніла правка автора', tags: ['qa-toctou-new'] }))
    const changed = await updateCmsEntry(env.DB, id, 'draft', input, { actor: { userId: author.id, role: 'author' }, action: 'entry.update' })
    expect(changed).toBe(false)
    const row = await env.DB.prepare('SELECT title, (SELECT group_concat(t.name) FROM entry_tags et JOIN tags t ON t.id = et.tag_id WHERE et.entry_id = entries.id) AS tags FROM entries WHERE id = ?').bind(id).first<{ title: string; tags: string }>()
    expect(row).toEqual({ title: `Тестовий запис ${slug}`, tags: 'qa-toctou-old' })
    const audits = await env.DB.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'entry.update' AND target_id = ?").bind(String(id)).first<{ n: number }>()
    expect(audits?.n).toBe(0)
  })
})

describe('every audited action has a real user behind it', () => {
  it('the owner session is audited with its user id (no anonymous "token" actor any more)', async () => {
    const res = await call(env, '/api/admin/entries', { method: 'POST', body: entryBody('qa-owner-made'), cookie: OWNER })
    expect(res.status).toBe(201)
    const row = await env.DB.prepare("SELECT actor_id, actor_role, meta FROM audit_logs WHERE action = 'entry.create' AND target_id = 'qa-owner-made'").first<{ actor_id: number | null; actor_role: string; meta: string }>()
    expect(row).toMatchObject({ actor_id: ownerId, actor_role: 'super_admin' })
    expect(JSON.parse(row!.meta)).not.toHaveProperty('via')
  })
})
