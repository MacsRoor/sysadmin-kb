import { Hono, type Context } from 'hono'
import { ConflictError, UnknownSectionError, createEntry, deleteEntry, updateEntry } from '../db/entries'
import { purgeEdge } from '../edge-cache'
import { jsonError, ok } from '../http'
import { type EntryInput, entryInputSchema, firstIssue, isValidSlug } from '../schemas'
import type { AppEnv } from '../types'

const MAX_BODY_BYTES = 128 * 1024

export const adminRoutes = new Hono<AppEnv>()

type ParseResult = { ok: true; data: EntryInput } | { ok: false; response: Response }

async function parseEntry(c: Context<AppEnv>): Promise<ParseResult> {
  if (!c.req.header('Content-Type')?.toLowerCase().startsWith('application/json')) {
    return { ok: false, response: jsonError(c, 415, 'Очікується Content-Type: application/json.') }
  }
  if (Number(c.req.header('Content-Length') ?? 0) > MAX_BODY_BYTES) {
    return { ok: false, response: jsonError(c, 413, 'Запит завеликий (максимум 128 КБ).') }
  }
  const text = await c.req.text()
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) {
    return { ok: false, response: jsonError(c, 413, 'Запит завеликий (максимум 128 КБ).') }
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, response: jsonError(c, 400, 'Некоректний JSON.') }
  }
  const parsed = entryInputSchema.safeParse(raw)
  if (!parsed.success) return { ok: false, response: jsonError(c, 400, firstIssue(parsed.error)) }
  return { ok: true, data: parsed.data }
}

/** Edge copies every mutation can make stale: tag list + counters, the sitemap, and each entry's JSON + HTML page. */
export const stalePaths = (...slugs: string[]) => [
  '/api/meta',
  '/sitemap.xml',
  ...[...new Set(slugs)].flatMap((slug) => [`/api/entries/${slug}`, `/entry/${slug}`]),
]

function writeError(c: Context<AppEnv>, error: unknown): Response {
  if (error instanceof ConflictError) return jsonError(c, 409, 'Запис із таким slug уже існує.')
  if (error instanceof UnknownSectionError) return jsonError(c, 400, 'section: такого розділу не існує.')
  throw error
}

adminRoutes.get('/session', (c) => ok(c, { authenticated: true }))

adminRoutes.post('/entries', async (c) => {
  const input = await parseEntry(c)
  if (!input.ok) return input.response
  try {
    await createEntry(c.env.DB, input.data)
  } catch (error) {
    return writeError(c, error)
  }
  await purgeEdge(c, stalePaths(input.data.slug))
  return ok(c, { slug: input.data.slug }, undefined, 201)
})

adminRoutes.put('/entries/:slug', async (c) => {
  const slug = c.req.param('slug')
  if (!isValidSlug(slug)) return jsonError(c, 404, 'Запис не знайдено.')
  const input = await parseEntry(c)
  if (!input.ok) return input.response
  try {
    const found = await updateEntry(c.env.DB, slug, input.data)
    if (!found) return jsonError(c, 404, 'Запис не знайдено.')
  } catch (error) {
    return writeError(c, error)
  }
  await purgeEdge(c, stalePaths(slug, input.data.slug)) // a renamed entry: old and new URL
  return ok(c, { slug: input.data.slug })
})

adminRoutes.delete('/entries/:slug', async (c) => {
  const slug = c.req.param('slug')
  if (!isValidSlug(slug) || !(await deleteEntry(c.env.DB, slug))) return jsonError(c, 404, 'Запис не знайдено.')
  await purgeEdge(c, stalePaths(slug))
  return ok(c, { slug })
})
