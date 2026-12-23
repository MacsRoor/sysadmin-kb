import { Hono } from 'hono'
import { getEntry, getMeta, listEntries } from '../db/entries'
import { EDGE_TTL_SECONDS, FRESH_HEADER, edgeCache, edgeKey } from '../edge-cache'
import { PUBLIC_CACHE, jsonError, ok } from '../http'
import { isAdminRequest } from '../middleware/auth'
import { firstIssue, isValidSlug, listQuerySchema } from '../schemas'
import type { AppEnv } from '../types'

export const publicRoutes = new Hono<AppEnv>()

/**
 * Edge cache for public GETs: repeat requests are served from the Cloudflare colo without touching D1.
 * An admin who just changed content sends FRESH_HEADER: their request skips the (possibly stale) copy
 * and stores the fresh one for everybody. Anonymous FRESH_HEADER is ignored, so visitors keep the cache.
 */
publicRoutes.use('*', async (c, next) => {
  const cache = edgeCache()
  if (c.req.method !== 'GET' || !cache) return next()
  const key = edgeKey(c.req.url)
  const bypass = c.req.header(FRESH_HEADER) === '1' && (await isAdminRequest(c))
  if (!bypass) {
    const hit = await cache.match(key)
    if (hit) return hit
  }
  await next()
  if (c.res.status !== 200) return
  const stored = new Response(c.res.clone().body, c.res)
  stored.headers.set('Cache-Control', `public, max-age=60, s-maxage=${EDGE_TTL_SECONDS}`)
  try {
    c.executionCtx.waitUntil(cache.put(key, stored))
  } catch {
    await cache.put(key, stored)
  }
})

publicRoutes.get('/meta', async (c) => {
  const meta = await getMeta(c.env.DB)
  c.header('Cache-Control', PUBLIC_CACHE)
  return ok(c, meta)
})

publicRoutes.get('/entries', async (c) => {
  const parsed = listQuerySchema.safeParse(c.req.query())
  if (!parsed.success) return jsonError(c, 400, firstIssue(parsed.error))
  const { items, hasMore } = await listEntries(c.env.DB, parsed.data)
  c.header('Cache-Control', PUBLIC_CACHE)
  return ok(c, items, { page: parsed.data.page, limit: parsed.data.limit, hasMore })
})

publicRoutes.get('/entries/:slug', async (c) => {
  const slug = c.req.param('slug')
  // Length + pattern check first: junk/oversized slugs never cost a D1 read.
  if (!isValidSlug(slug)) return jsonError(c, 404, 'Запис не знайдено.')
  const entry = await getEntry(c.env.DB, slug)
  if (!entry) return jsonError(c, 404, 'Запис не знайдено.')
  c.header('Cache-Control', PUBLIC_CACHE)
  return ok(c, entry)
})
