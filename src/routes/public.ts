import { Hono } from 'hono'
import { getEntry, getMeta, listEntries } from '../db/entries'
import { PUBLIC_CACHE, jsonError, ok } from '../http'
import { firstIssue, isValidSlug, listQuerySchema } from '../schemas'
import type { AppEnv } from '../types'

export const publicRoutes = new Hono<AppEnv>()

const EDGE_TTL_SECONDS = 120

/**
 * Edge cache for public GETs via the Workers Cache API: repeat requests are served from the
 * Cloudflare colo without touching D1. Active on a custom domain; on *.workers.dev the Cache API
 * is a no-op, so this silently falls through. Key = URL with sorted query params.
 */
publicRoutes.use('*', async (c, next) => {
  const cache = (globalThis as { caches?: { default?: Cache } }).caches?.default
  if (c.req.method !== 'GET' || !cache) return next()
  const url = new URL(c.req.url)
  url.searchParams.sort()
  const key = new Request(url.toString(), { method: 'GET' })
  const hit = await cache.match(key)
  if (hit) return hit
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
