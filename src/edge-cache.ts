import type { Context } from 'hono'
import { VERSION } from './site'
import type { AppEnv } from './types'

/**
 * Edge cache for public GETs (Workers Cache API), per Cloudflare data center, on the custom domain.
 * Where `caches` is missing or a no-op (some local/test setups) everything here silently falls through.
 */
export const EDGE_TTL_SECONDS = 120
/** Sent by the admin UI for a while after a create/update/delete: "skip the edge copy, I just changed it". */
export const FRESH_HEADER = 'X-KB-Fresh'

export function edgeCache(): Cache | undefined {
  return (globalThis as { caches?: { default?: Cache } }).caches?.default
}

/** Cache key = URL with sorted query params, so `?a=1&b=2` and `?b=2&a=1` share one entry. */
export function edgeKey(url: string | URL): Request {
  const key = new URL(url)
  key.searchParams.sort()
  return new Request(key.toString(), { method: 'GET' })
}

/**
 * Worker-rendered pages (/entry/:slug, /sitemap.xml, /robots.txt): the query string never changes the output
 * (so `?utm=…` can't bloat the cache), the release does — the version keeps a new template from being shadowed.
 */
export function pageKey(url: string | URL): Request {
  const key = new URL(url)
  key.search = ''
  key.hash = ''
  key.searchParams.set('v', VERSION)
  return new Request(key.toString(), { method: 'GET' })
}

const keyFor = (url: URL) => (url.pathname.startsWith('/api/') ? edgeKey(url) : pageKey(url))

/**
 * Serves a Worker-rendered page from the edge, or renders and stores it. Only 200s are stored; `render`
 * sets Cache-Control (its s-maxage is the edge TTL). A cache failure never breaks the page.
 */
export async function withPageCache(c: Context<AppEnv>, render: () => Promise<Response>): Promise<Response> {
  const cache = edgeCache()
  const key = pageKey(c.req.url)
  const hit = cache ? await cache.match(key).catch(() => undefined) : undefined
  if (hit) return hit
  const response = await render()
  if (cache && response.status === 200) {
    const put = cache.put(key, response.clone()).catch(() => undefined)
    try {
      c.executionCtx.waitUntil(put)
    } catch {
      await put
    }
  }
  return response
}

/**
 * Drops edge copies a mutation made stale (meta: tag list + counters; the entry JSON and its HTML page;
 * the sitemap). Lists with arbitrary filters can't be enumerated: they expire on their own (TTL) and the
 * admin who made the change bypasses them with FRESH_HEADER. Never fails the mutation.
 */
export async function purgeEdge(c: Context<AppEnv>, paths: string[]): Promise<void> {
  const cache = edgeCache()
  if (!cache) return
  // Awaited, not waitUntil: the admin UI re-reads /api/meta right after the response.
  await Promise.all(paths.map((path) => cache.delete(keyFor(new URL(path, c.req.url))))).catch(() => undefined)
}
