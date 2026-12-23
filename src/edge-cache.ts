import type { Context } from 'hono'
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
 * Drops edge copies a mutation made stale (meta: tag list + counters; the entry itself).
 * Lists with arbitrary filters can't be enumerated: they expire on their own (TTL) and the
 * admin who made the change bypasses them with FRESH_HEADER. Never fails the mutation.
 */
export async function purgeEdge(c: Context<AppEnv>, paths: string[]): Promise<void> {
  const cache = edgeCache()
  if (!cache) return
  // Awaited, not waitUntil: the admin UI re-reads /api/meta right after the response.
  await Promise.all(paths.map((path) => cache.delete(edgeKey(new URL(path, c.req.url))))).catch(() => undefined)
}
