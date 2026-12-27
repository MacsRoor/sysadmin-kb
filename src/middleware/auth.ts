import type { Context, MiddlewareHandler } from 'hono'
import { breakGlassHash } from '../auth/break-glass'
import { googleLoginEnabled, readSessionActor } from '../auth/session'
import { isSameOrigin, jsonError } from '../http'
import { can, type Actor, type Permission } from '../rbac'
import type { AppEnv, Env, RateLimiter } from '../types'

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

export const UNAUTHORIZED = 'Потрібен вхід.'
export const FORBIDDEN = 'Недостатньо прав для цієї дії.'

export const forbidden = (c: Context<AppEnv>) => jsonError(c, 403, FORBIDDEN)

/** A way to obtain a session exists: Google OAuth, or the break-glass recovery login (works without Google). */
export const loginConfigured = (env: Env) => googleLoginEnabled(env) || breakGlassHash(env) !== null

/** The only credential is the HttpOnly session cookie (Google or break-glass login); there is no Bearer token. */
export const resolveActor = (c: Context<AppEnv>): Promise<Actor | null> => readSessionActor(c)

/**
 * Any authenticated actor (any role, incl. viewer). State changes must come from our own origin
 * (CSRF defence on top of SameSite=Lax). Sets c.var.actor.
 */
export const requireActor: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!loginConfigured(c.env)) return jsonError(c, 503, 'Вхід не налаштовано на сервері.')
  const actor = await resolveActor(c)
  if (!actor) return jsonError(c, 401, UNAUTHORIZED)
  if (UNSAFE_METHODS.has(c.req.method) && !isSameOrigin(c)) return jsonError(c, 403, 'Запит з чужого джерела відхилено.')
  c.set('actor', actor)
  await next()
}

/** Route-level gate (deny by default); resource-level checks happen in the handler with canOnEntry. */
export const requirePermission = (permission: Permission): MiddlewareHandler<AppEnv> => async (c, next) => {
  if (!can(c.get('actor'), permission)) return forbidden(c)
  await next()
}

/** Non-blocking: may this request bypass public caches (X-KB-Fresh)? Only CMS users. */
export async function isAdminRequest(c: Context<AppEnv>): Promise<boolean> {
  const actor = await resolveActor(c)
  return Boolean(actor && can(actor, 'cms.access'))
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
