import { Hono, type Context } from 'hono'
import { googleLoginEnabled } from '../auth/session'
import type { AuditAction, AuditMeta, AuditRecord } from '../db/audit'
import {
  type CmsEntryDetail, createCmsEntry, getCmsEntry, listCmsEntries, countCmsEntries, purgeEntry, restoreEntry,
  setEntryAuthor, transitionEntry, trashEntry, updateCmsEntry,
} from '../db/cms-entries'
import { ConflictError, UnknownSectionError } from '../db/entries'
import { findUserById } from '../db/users'
import { purgeEdge } from '../edge-cache'
import { jsonError, ok } from '../http'
import { forbidden, requirePermission } from '../middleware/auth'
import { type Actor, type EntryAction, type EntryRef, type EntryStatus, ENTRY_STATUSES, TRANSITIONS, allowedActions, can, canOnEntry, canTransition } from '../rbac'
import { SORTS } from '../types'
import { adminListSchema, authorChangeSchema, entryCreateSchema, entryInputSchema, firstIssue, isValidSlug, transitionSchema } from '../schemas'
import type { AppEnv } from '../types'
import { identityPayload } from './auth'
import { parseJson } from './json-body'

export const adminRoutes = new Hono<AppEnv>()

/** The home page's default first pages (unfiltered, per sort, per section): purged so the change shows at once. */
const HOME_PAGE_SIZE = 25
const listKeys = (sections: string[]) => [
  '/api/entries',
  `/api/entries?limit=${HOME_PAGE_SIZE}&page=1`,
  ...SORTS.map((sort) => `/api/entries?limit=${HOME_PAGE_SIZE}&page=1&sort=${sort}`),
  ...sections.map((section) => `/api/entries?limit=${HOME_PAGE_SIZE}&page=1&section=${encodeURIComponent(section)}`),
]

/**
 * Edge copies a PUBLIC change can make stale: tag list + counters, the sitemap, each entry's JSON + HTML page and
 * the default list pages. Other filtered lists expire by TTL (120 s).
 */
export const stalePaths = (slugs: string[], sections: string[] = []) => [
  '/api/meta',
  '/sitemap.xml',
  ...[...new Set(slugs)].flatMap((slug) => [`/api/entries/${slug}`, `/entry/${slug}`]),
  ...listKeys([...new Set(sections)]),
]

const ref = (e: CmsEntryDetail): EntryRef => ({ authorId: e.authorId, status: e.status, deletedAt: e.deletedAt })
const isPublic = (status: EntryStatus, deletedAt: string | null) => status === 'published' && deletedAt === null

const NOT_FOUND = 'Запис не знайдено.'

function couldInAnyState(actor: Actor, action: EntryAction, entry: CmsEntryDetail): boolean {
  return ENTRY_STATUSES.some((status) => [null, 'trashed'].some((deletedAt) => canOnEntry(actor, action, { authorId: entry.authorId, status, deletedAt })))
}
const STALE = 'Запис щойно змінився (статус або вміст). Оновіть сторінку й повторіть дію.'

function audit(actor: Actor, action: AuditAction, entry: { id: number | string; slug: string }, meta: AuditMeta = {}): AuditRecord {
  return { actor, action, target: { type: 'entry', id: entry.id }, meta: { slug: entry.slug, ...meta } }
}

function writeError(c: Context<AppEnv>, error: unknown): Response {
  if (error instanceof ConflictError) return jsonError(c, 409, 'Запис із таким slug уже існує.')
  if (error instanceof UnknownSectionError) return jsonError(c, 400, 'section: такого розділу не існує.')
  throw error
}

/**
 * Loads an entry the actor may at least READ. Unreadable = 404, exactly like a missing one (BOLA: no existence
 * oracle for other people's drafts). Then `action` must be allowed on it, else 403.
 */
async function loadFor(c: Context<AppEnv>, action: EntryAction | 'transition'): Promise<{ entry: CmsEntryDetail } | { response: Response }> {
  const slug = c.req.param('slug') ?? ''
  if (!isValidSlug(slug)) return { response: jsonError(c, 404, NOT_FOUND) }
  const entry = await getCmsEntry(c.env.DB, slug)
  const actor = c.get('actor')
  if (!entry || !canOnEntry(actor, 'read', ref(entry))) return { response: jsonError(c, 404, NOT_FOUND) }
  if (action !== 'transition' && action !== 'read' && !canOnEntry(actor, action, ref(entry))) {
    // 409 only if THIS actor could do it in some other state of this same entry (e.g. it is already in the trash);
    // otherwise it is a missing right → 403. Either way nothing about other roles leaks.
    return { response: couldInAnyState(actor, action, entry) ? jsonError(c, 409, 'Ця дія недоступна для запису в поточному стані.') : forbidden(c) }
  }
  return { entry }
}

const withActions = (actor: Actor, entry: CmsEntryDetail) => ({ ...entry, actions: allowedActions(actor, ref(entry)) })

adminRoutes.get('/session', (c) => ok(c, identityPayload(c.get('actor'), googleLoginEnabled(c.env))))

adminRoutes.use('/entries', requirePermission('cms.access'))
adminRoutes.use('/entries/*', requirePermission('cms.access'))

adminRoutes.get('/entries', async (c) => {
  const parsed = adminListSchema.safeParse(c.req.query())
  if (!parsed.success) return jsonError(c, 400, firstIssue(parsed.error))
  const actor = c.get('actor')
  // Without entry.read.any: own entries + published ones (public anyway). Never someone else's draft.
  const ownerId = can(actor, 'entry.read.any') ? undefined : actor.userId
  const [list, counts] = await Promise.all([listCmsEntries(c.env.DB, parsed.data, ownerId), countCmsEntries(c.env.DB, ownerId)])
  const items = list.items.map((e) => ({ ...e, actions: allowedActions(actor, { authorId: e.authorId, status: e.status, deletedAt: e.deletedAt }) }))
  return ok(c, { items, counts, canCreate: can(actor, 'entry.create'), canPublish: can(actor, 'entry.publish') }, { hasMore: list.hasMore, page: parsed.data.page, limit: parsed.data.limit })
})

adminRoutes.get('/entries/:slug', async (c) => {
  const loaded = await loadFor(c, 'read')
  if ('response' in loaded) return loaded.response
  return ok(c, withActions(c.get('actor'), loaded.entry))
})

adminRoutes.post('/entries', requirePermission('entry.create'), async (c) => {
  const input = await parseJson(c, entryCreateSchema)
  if (!input.ok) return input.response
  const actor = c.get('actor')
  const { status, ...content } = input.data
  if (status === 'published' && !can(actor, 'entry.publish')) return forbidden(c)
  try {
    await createCmsEntry(c.env.DB, content, { authorId: actor.userId, status, audit: audit(actor, 'entry.create', { id: content.slug, slug: content.slug }, { status }) })
  } catch (error) {
    return writeError(c, error)
  }
  if (status === 'published') await purgeEdge(c, stalePaths([content.slug], [content.section]))
  return ok(c, { slug: content.slug, status }, undefined, 201)
})

adminRoutes.put('/entries/:slug', async (c) => {
  const loaded = await loadFor(c, 'edit')
  if ('response' in loaded) return loaded.response
  const input = await parseJson(c, entryInputSchema)
  if (!input.ok) return input.response
  const { entry } = loaded
  const actor = c.get('actor')
  const renamed = input.data.slug !== entry.slug
  if (renamed && entry.status === 'published' && !canOnEntry(actor, 'rename_published', ref(entry))) return forbidden(c)
  let changed: boolean
  try {
    changed = await updateCmsEntry(c.env.DB, entry.id, entry.status, input.data, audit(actor, 'entry.update', { id: entry.id, slug: input.data.slug }, renamed ? { from: entry.slug } : {}))
  } catch (error) {
    return writeError(c, error)
  }
  if (!changed) return jsonError(c, 409, STALE)
  if (isPublic(entry.status, entry.deletedAt)) await purgeEdge(c, stalePaths([entry.slug, input.data.slug], [entry.section, input.data.section]))
  return ok(c, { slug: input.data.slug, status: entry.status })
})

adminRoutes.post('/entries/:slug/transition', async (c) => {
  const loaded = await loadFor(c, 'transition')
  if ('response' in loaded) return loaded.response
  const input = await parseJson(c, transitionSchema)
  if (!input.ok) return input.response
  const { entry } = loaded
  const actor = c.get('actor')
  const { to } = input.data
  if (entry.deletedAt !== null || TRANSITIONS[entry.status][to] === undefined) {
    return jsonError(c, 409, `Перехід ${entry.status} → ${to} неможливий.`)
  }
  if (!canTransition(actor, ref(entry), to)) return forbidden(c)
  const changed = await transitionEntry(c.env.DB, entry.id, entry.status, to, audit(actor, 'entry.transition', entry, { from: entry.status, to }))
  if (!changed) return jsonError(c, 409, STALE)
  if (entry.status === 'published' || to === 'published') await purgeEdge(c, stalePaths([entry.slug], [entry.section]))
  return ok(c, { slug: entry.slug, status: to })
})

adminRoutes.delete('/entries/:slug', async (c) => {
  const loaded = await loadFor(c, 'trash')
  if ('response' in loaded) return loaded.response
  const { entry } = loaded
  const changed = await trashEntry(c.env.DB, entry.id, entry.status, audit(c.get('actor'), 'entry.trash', entry, { status: entry.status }))
  if (!changed) return jsonError(c, 409, STALE)
  if (entry.status === 'published') await purgeEdge(c, stalePaths([entry.slug], [entry.section]))
  return ok(c, { slug: entry.slug, trashed: true })
})

adminRoutes.post('/entries/:slug/restore', async (c) => {
  const loaded = await loadFor(c, 'restore')
  if ('response' in loaded) return loaded.response
  const { entry } = loaded
  const changed = await restoreEntry(c.env.DB, entry.id, entry.status, audit(c.get('actor'), 'entry.restore', entry, { status: entry.status }))
  if (!changed) return jsonError(c, 409, STALE)
  if (entry.status === 'published') await purgeEdge(c, stalePaths([entry.slug], [entry.section]))
  return ok(c, { slug: entry.slug, status: entry.status })
})

adminRoutes.delete('/entries/:slug/purge', async (c) => {
  const loaded = await loadFor(c, 'purge')
  if ('response' in loaded) return loaded.response
  const { entry } = loaded
  const changed = await purgeEntry(c.env.DB, entry.id, audit(c.get('actor'), 'entry.purge', entry, { status: entry.status }))
  if (!changed) return jsonError(c, 409, STALE)
  return ok(c, { slug: entry.slug, purged: true })
})

adminRoutes.put('/entries/:slug/author', async (c) => {
  const loaded = await loadFor(c, 'change_author')
  if ('response' in loaded) return loaded.response
  const input = await parseJson(c, authorChangeSchema)
  if (!input.ok) return input.response
  const { entry } = loaded
  const author = await findUserById(c.env.DB, input.data.authorId)
  if (!author || author.status === 'anonymized') return jsonError(c, 400, 'authorId: такого користувача немає.')
  const changed = await setEntryAuthor(c.env.DB, entry.id, author.id, audit(c.get('actor'), 'entry.author', entry, { from: entry.authorId, to: author.id }))
  if (!changed) return jsonError(c, 409, STALE)
  return ok(c, { slug: entry.slug, authorId: author.id })
})
