import type { Context, MiddlewareHandler } from 'hono'
import { googleLoginEnabled, readSessionActor } from '../auth/session'
import { isSameOrigin, jsonError } from '../http'
import { can, type Actor, type Permission } from '../rbac'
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

/** Break-glass access token: full owner rights, no user row; every action is audited with `via: token`. */
export const TOKEN_ACTOR: Actor = Object.freeze({ userId: null, role: 'super_admin', via: 'token', sessionId: null, email: null })

export const UNAUTHORIZED = 'Потрібен вхід.'
export const FORBIDDEN = 'Недостатньо прав для цієї дії.'

function unauthorized(c: Context<AppEnv>) {
  c.header('WWW-Authenticate', 'Bearer realm="sysadmin-kb"')
  return jsonError(c, 401, UNAUTHORIZED)
}

export const forbidden = (c: Context<AppEnv>) => jsonError(c, 403, FORBIDDEN)

type Resolved = { actor: Actor } | { invalidToken: true } | null

/** Bearer (if present, it must be right — no silent fallback to the cookie), else the session cookie. */
export async function resolveActor(c: Context<AppEnv>): Promise<Resolved> {
  const provided = readBearer(c.req.header('Authorization'))
  if (provided) {
    const expected = c.env.APP_ACCESS_TOKEN
    return expected && tokensMatch(provided, expected) ? { actor: TOKEN_ACTOR } : { invalidToken: true }
  }
  const actor = await readSessionActor(c)
  return actor ? { actor } : null
}

/**
 * Any authenticated actor (any role, incl. viewer). Cookie-authenticated state changes must come from our own
 * origin (CSRF defence on top of SameSite=Lax). Sets c.var.actor.
 */
export const requireActor: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!c.env.APP_ACCESS_TOKEN && !googleLoginEnabled(c.env)) {
    return jsonError(c, 503, 'Вхід не налаштовано: задайте APP_ACCESS_TOKEN або Google-вхід.')
  }
  const resolved = await resolveActor(c)
  if (!resolved || 'invalidToken' in resolved) return unauthorized(c)
  if (resolved.actor.via === 'session' && UNSAFE_METHODS.has(c.req.method) && !isSameOrigin(c)) {
    return jsonError(c, 403, 'Запит з чужого джерела відхилено.')
  }
  c.set('actor', resolved.actor)
  await next()
}

/** Route-level gate (deny by default); resource-level checks happen in the handler with canOnEntry. */
export const requirePermission = (permission: Permission): MiddlewareHandler<AppEnv> => async (c, next) => {
  if (!can(c.get('actor'), permission)) return forbidden(c)
  await next()
}

/** Non-blocking: may this request bypass public caches (X-KB-Fresh)? Only CMS users. */
export async function isAdminRequest(c: Context<AppEnv>): Promise<boolean> {
  const resolved = await resolveActor(c)
  return Boolean(resolved && 'actor' in resolved && can(resolved.actor, 'cms.access'))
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
