import { Hono } from 'hono'
import { authRoutes } from './routes/auth'
import { recoveryRoutes } from './routes/recovery'
import type { MiddlewareHandler } from 'hono'
import { API_CSP, HSTS, PAGE_CSP, PERMISSIONS_POLICY, PRIVATE_NO_STORE, PRIVATE_PREFIXES, jsonError, NO_STORE } from './http'
import { rateLimit, requireActor } from './middleware/auth'
import { adminRoutes } from './routes/admin'
import { pageRoutes } from './routes/pages'
import { publicRoutes } from './routes/public'
import { auditRoutes, sessionRoutes } from './routes/sessions'
import { userRoutes } from './routes/users'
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
  // JSON is never meant to be framed or to leak the API URL (with its query) as a Referer.
  c.header('X-Frame-Options', 'DENY')
  c.header('Referrer-Policy', 'no-referrer')
  if (new URL(c.req.url).protocol === 'https:') c.header('Strict-Transport-Security', HSTS)
  if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', NO_STORE)
})

/** Everything behind a login: `private, no-store` (overrides any handler value) — never in a shared or browser cache. */
const privateNoStore: MiddlewareHandler<AppEnv> = async (c, next) => {
  await next()
  c.header('Cache-Control', PRIVATE_NO_STORE)
}
for (const prefix of PRIVATE_PREFIXES) app.use(prefix, privateNoStore).use(`${prefix}/*`, privateNoStore)

const adminLimit = rateLimit((env) => env.ADMIN_RATE_LIMIT)
// Auth (who are you) for every IAM/CMS area; WHAT you may do is checked per route (requirePermission / canOnEntry).
for (const prefix of ['/api/admin', '/api/users', '/api/sessions', '/api/audit']) {
  app.use(prefix, adminLimit, requireActor).use(`${prefix}/*`, adminLimit, requireActor)
}
app.use('/api/auth/*', adminLimit)
app.use('/api/*', rateLimit((env) => env.PUBLIC_RATE_LIMIT))

// Uptime checks: constant answer, never touches D1, never cached, no internals beyond the release version.
app.get('/api/health', (c) => c.json({ ok: true, version: VERSION }, 200, { 'Cache-Control': NO_STORE }))
app.route('/api/auth', recoveryRoutes)
app.route('/api/auth', authRoutes)
app.route('/api/admin', adminRoutes)
app.route('/api/users', userRoutes)
app.route('/api/sessions', sessionRoutes)
app.route('/api/audit', auditRoutes)
app.route('/api', publicRoutes)
app.route('/entry', pageRoutes)
app.route('/', seoRoutes)

app.notFound((c) => jsonError(c, 404, 'Не знайдено.'))

app.onError((error, c) => {
  console.error('Unhandled error:', error instanceof Error ? error.message : error)
  return jsonError(c, 500, 'Внутрішня помилка сервера.')
})

export default app
