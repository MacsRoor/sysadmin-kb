import { Hono } from 'hono'
import { authRoutes } from './auth/google'
import type { MiddlewareHandler } from 'hono'
import { API_CSP, HSTS, PAGE_CSP, PERMISSIONS_POLICY, jsonError, NO_STORE } from './http'
import { rateLimit, requireAdmin } from './middleware/auth'
import { adminRoutes } from './routes/admin'
import { pageRoutes } from './routes/pages'
import { publicRoutes } from './routes/public'
import { seoRoutes } from './routes/seo'
import { VERSION, WORKER_PAGES } from './site'
import type { AppEnv } from './types'

const app = new Hono<AppEnv>()

/**
 * Non-API answers the Worker renders itself. public/_headers only covers static assets, so the same security
 * headers are set here (CSP, HSTS on HTTPS, nosniff, Referrer-Policy, framing and Permissions-Policy).
 */
const pageHeaders: MiddlewareHandler<AppEnv> = async (c, next) => {
  await next()
  c.res = new Response(c.res.body, c.res) // edge-cache hits have immutable headers
  c.header('Content-Security-Policy', PAGE_CSP)
  c.header('X-Content-Type-Options', 'nosniff')
  c.header('Referrer-Policy', 'no-referrer')
  c.header('X-Frame-Options', 'DENY')
  c.header('Permissions-Policy', PERMISSIONS_POLICY)
  if (new URL(c.req.url).protocol === 'https:') c.header('Strict-Transport-Security', HSTS)
  if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', NO_STORE)
}

for (const path of WORKER_PAGES) app.use(path, pageHeaders, rateLimit((env) => env.PUBLIC_RATE_LIMIT))

app.use('/api/*', async (c, next) => {
  await next()
  // Re-wrap so headers are mutable even for responses served from the edge cache (immutable headers).
  c.res = new Response(c.res.body, c.res)
  c.header('X-Content-Type-Options', 'nosniff')
  c.header('Content-Security-Policy', API_CSP)
  if (new URL(c.req.url).protocol === 'https:') c.header('Strict-Transport-Security', HSTS)
  if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', NO_STORE)
})

app.use('/api/admin/*', rateLimit((env) => env.ADMIN_RATE_LIMIT), requireAdmin)
app.use('/api/auth/*', rateLimit((env) => env.ADMIN_RATE_LIMIT))
app.use('/api/*', rateLimit((env) => env.PUBLIC_RATE_LIMIT))

// Uptime checks: constant answer, never touches D1, never cached, no internals beyond the release version.
app.get('/api/health', (c) => c.json({ ok: true, version: VERSION }, 200, { 'Cache-Control': NO_STORE }))
app.route('/api/auth', authRoutes)
app.route('/api/admin', adminRoutes)
app.route('/api', publicRoutes)
app.route('/entry', pageRoutes)
app.route('/', seoRoutes)

app.notFound((c) => jsonError(c, 404, 'Не знайдено.'))

app.onError((error, c) => {
  console.error('Unhandled error:', error instanceof Error ? error.message : error)
  return jsonError(c, 500, 'Внутрішня помилка сервера.')
})

export default app
