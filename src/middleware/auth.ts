import type { Context, MiddlewareHandler } from 'hono'
import { readSession, sessionAuthEnabled } from '../auth/session'
import { isSameOrigin, jsonError } from '../http'
import type { AppEnv, RateLimiter } from '../types'

const encoder = new TextEncoder()

type SubtleWithTimingSafe = SubtleCrypto & { timingSafeEqual?: (a: ArrayBufferView, b: ArrayBufferView) => boolean }

/**
 * Cheap constant-time comparison (no hashing): Workers expose crypto.subtle.timingSafeEqual;
 * elsewhere (tests) fall back to an XOR loop. Only the token length can leak, never its content.
 */
export function tokensMatch(provided: string, expected: string): boolean {
  const a = encoder.encode(provided)
  const b = encoder.encode(expected)
  if (a.byteLength !== b.byteLength) return false
  const subtle = crypto.subtle as SubtleWithTimingSafe
  if (typeof subtle.timingSafeEqual === 'function') return subtle.timingSafeEqual(a, b)
  let diff = 0
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i]
  return diff === 0
}

/** Token only from the Authorization header — never from the URL, so it never lands in logs. */
function readBearer(header: string | undefined): string | null {
  const token = header?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim()
  return token || null
}

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

function unauthorized(c: Context<AppEnv>) {
  c.header('WWW-Authenticate', 'Bearer realm="sysadmin-kb"')
  return jsonError(c, 401, 'Невірний або відсутній токен доступу.')
}

/**
 * Admin access = EITHER `Authorization: Bearer <APP_ACCESS_TOKEN>` OR a valid signed Google session
 * cookie. A Bearer header, if present, must be correct (no silent fallback to the cookie).
 * Cookie-authenticated state changes must come from our own origin (CSRF defence on top of SameSite=Lax).
 */
export const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
  const expected = c.env.APP_ACCESS_TOKEN
  const sessions = sessionAuthEnabled(c.env)
  if (!expected && !sessions) return jsonError(c, 503, 'Адмінку не налаштовано: задайте APP_ACCESS_TOKEN або Google-вхід.')

  const provided = readBearer(c.req.header('Authorization'))
  if (provided) {
    if (expected && tokensMatch(provided, expected)) return next()
    return unauthorized(c)
  }

  const session = await readSession(c)
  if (!session) return unauthorized(c)
  if (UNSAFE_METHODS.has(c.req.method) && !isSameOrigin(c)) return jsonError(c, 403, 'Запит з чужого джерела відхилено.')
  await next()
}

/** Non-blocking variant of requireAdmin for public routes: is this request from an admin? (no D1 reads) */
export async function isAdminRequest(c: Context<AppEnv>): Promise<boolean> {
  const provided = readBearer(c.req.header('Authorization'))
  if (provided) return Boolean(c.env.APP_ACCESS_TOKEN && tokensMatch(provided, c.env.APP_ACCESS_TOKEN))
  return (await readSession(c)) !== null
}

export function rateLimit(pick: (env: AppEnv['Bindings']) => RateLimiter | undefined): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const limiter = pick(c.env)
    if (limiter) {
      const { success } = await limiter.limit({ key: c.req.header('CF-Connecting-IP') ?? 'unknown' })
      if (!success) {
        c.header('Retry-After', '60')
        return jsonError(c, 429, 'Забагато запитів. Спробуйте за хвилину.')
      }
    }
    await next()
  }
}
