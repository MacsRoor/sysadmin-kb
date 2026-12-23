import type { Context } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'

/** Public GET responses: browsers and the edge may reuse them briefly (fewer D1 reads). */
export const PUBLIC_CACHE = 'public, max-age=60, stale-while-revalidate=600'
export const NO_STORE = 'no-store'
/** JSON API never renders HTML: forbid every resource type and framing. */
export const API_CSP = "default-src 'none'; frame-ancestors 'none'"
/** HTTPS only: over plain http (local `wrangler dev`) browsers ignore it anyway, and it must not stick to localhost. */
export const HSTS = 'max-age=31536000; includeSubDomains'

export function ok<T>(c: Context, data: T, meta?: Record<string, unknown>, status: ContentfulStatusCode = 200) {
  return c.json({ success: true, data, ...(meta ? { meta } : {}) }, status)
}

/**
 * CSRF guard for cookie-authenticated state changes: the browser's Origin must be ours.
 * If Origin is absent (non-browser client), fall back to Sec-Fetch-Site.
 */
export function isSameOrigin(c: Context): boolean {
  const origin = c.req.header('Origin')
  if (origin) return origin === new URL(c.req.url).origin
  const site = c.req.header('Sec-Fetch-Site')
  return !site || site === 'same-origin'
}

export function jsonError(c: Context, status: ContentfulStatusCode, error: string) {
  c.header('Cache-Control', NO_STORE)
  return c.json({ success: false, error }, status)
}
