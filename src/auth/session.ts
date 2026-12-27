import type { Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { SESSION_TTL_SECONDS, findSession, isSessionLive, needsTouch, touchSession, type SessionRecord } from '../db/sessions'
import type { Actor } from '../rbac'
import type { AppEnv, Env } from '../types'

/** `__Host-` prefix: browser enforces Secure + Path=/ + no Domain, so subdomains can't overwrite it. */
export const SESSION_COOKIE = '__Host-kb_session'

export function base64url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function randomToken(bytes = 32): string {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)))
}

/**
 * Owner bootstrap allow-list ("a@x.com,b@y.com", "a@x.com; b@y.com" or whitespace-separated). It is used ONLY to
 * create/promote the first super_admin while none is active; everybody else needs an invitation (users table).
 */
export function allowedEmails(env: Env): Set<string> {
  return new Set((env.ALLOWED_ADMIN_EMAIL ?? '').split(/[,;\s]+/).map((e) => e.trim().toLowerCase()).filter(Boolean))
}

export function isAllowedEmail(env: Env, email: string): boolean {
  return allowedEmails(env).has(email.trim().toLowerCase())
}

export function googleLoginEnabled(env: Env): boolean {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET)
}

/** The cookie lives as long as its session (7 days, or 30 minutes for a break-glass one). */
export function setSessionCookie(c: Context, token: string, maxAge = SESSION_TTL_SECONDS): void {
  setCookie(c, SESSION_COOKIE, token, { httpOnly: true, secure: true, sameSite: 'Lax', path: '/', maxAge })
}

export function clearSession(c: Context): void {
  deleteCookie(c, SESSION_COOKIE, { path: '/', secure: true, httpOnly: true, sameSite: 'Lax' })
}

export const readSessionToken = (c: Context) => getCookie(c, SESSION_COOKIE) ?? null

export const actorFromSession = (s: SessionRecord): Actor => ({
  userId: s.userId, role: s.role, sessionId: s.sessionId, email: s.email, session: { kind: s.kind, expiresAt: s.expiresAt },
})

/**
 * Cookie → live session → actor with the user's CURRENT role and status (a role change or block takes effect on
 * the very next request). last_seen_at is refreshed at most every 5 minutes, off the response path.
 */
export async function readSessionActor(c: Context<AppEnv>): Promise<Actor | null> {
  const token = readSessionToken(c)
  if (!token || !c.env.DB) return null
  const session = await findSession(c.env.DB, token)
  if (!session || !isSessionLive(session)) return null
  if (needsTouch(session)) {
    const touch = touchSession(c.env.DB, session.sessionId).catch(() => undefined)
    try {
      c.executionCtx.waitUntil(touch)
    } catch {
      await touch
    }
  }
  return actorFromSession(session)
}
