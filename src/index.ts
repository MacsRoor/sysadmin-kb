import { Hono } from 'hono'
import { authRoutes } from './auth/google'
import { API_CSP, HSTS, jsonError, NO_STORE } from './http'
import { rateLimit, requireAdmin } from './middleware/auth'
import { adminRoutes } from './routes/admin'
import { publicRoutes } from './routes/public'
import type { AppEnv } from './types'

const app = new Hono<AppEnv>()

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

app.get('/api/health', (c) => c.json({ success: true, data: { status: 'ok' } }))
app.route('/api/auth', authRoutes)
app.route('/api/admin', adminRoutes)
app.route('/api', publicRoutes)

app.notFound((c) => jsonError(c, 404, 'Не знайдено.'))

app.onError((error, c) => {
  console.error('Unhandled error:', error instanceof Error ? error.message : error)
  return jsonError(c, 500, 'Внутрішня помилка сервера.')
})

export default app
