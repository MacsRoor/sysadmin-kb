import { Hono, type Context } from 'hono'
import { RECOVERY_MAX_ATTEMPTS, RECOVERY_WINDOW_SECONDS, auditFailure, breakGlassHash, clientBucket, countAttempt, tokenMatchesHash } from '../auth/break-glass'
import { isAllowedEmail, readSessionToken, setSessionCookie } from '../auth/session'
import { auditStatement } from '../db/audit'
import { BREAK_GLASS_TTL_SECONDS, createSession, findSession } from '../db/sessions'
import { NOW_SQL, createUser, findUserByEmail, promoteToOwner, type User } from '../db/users'
import { PRIVATE_NO_STORE, isSameOrigin, jsonError, ok } from '../http'
import { recoverySchema } from '../schemas'
import type { AppEnv } from '../types'
import { parseJson } from './json-body'

/**
 * POST /api/auth/recovery — break-glass login (see src/auth/break-glass.ts). Order matters:
 *   1. feature off → 404, byte-for-byte the generic "not found" (nothing reveals the route exists);
 *   2. cross-site → 403 (no login CSRF);
 *   3. the attempt is counted BEFORE the body is even read: > 5 per 15 min from one client (IPv4 address or
 *      IPv6 /64) → 429;
 *   4. strict body (unknown fields → 400);
 *   5. token hash AND account are both checked every time; any mismatch → the same 401, audited without PII
 *      (at most RECOVERY_AUDIT_MAX_FAILURES rows per window globally).
 */
export const recoveryRoutes = new Hono<AppEnv>()

const NOT_FOUND = 'Не знайдено.'
const INVALID = 'Невірні дані для входу.'

const failed = (c: Context<AppEnv>, reason: 'invalid' | 'malformed') => auditFailure(c.env.DB, reason)

/**
 * Who may come in: an active super_admin, or an ALLOWED_ADMIN_EMAIL owner (created or re-activated as super_admin —
 * the lock-out recovery case). Anonymized accounts never come back. Everybody else: no.
 */
function eligible(c: Context<AppEnv>, email: string, user: User | null): boolean {
  if (user?.status === 'active' && user.role === 'super_admin') return true
  return isAllowedEmail(c.env, email) && user?.status !== 'anonymized'
}

async function ensureOwner(db: D1Database, email: string, user: User | null): Promise<{ user: User; promoted: boolean }> {
  if (user?.status === 'active' && user.role === 'super_admin') return { user, promoted: false }
  if (user) {
    await promoteToOwner(db, user.id)
    return { user: { ...user, role: 'super_admin', status: 'active' }, promoted: true }
  }
  return { user: await createUser(db, { email, role: 'super_admin' }), promoted: true }
}

recoveryRoutes.post('/recovery', async (c) => {
  c.header('Cache-Control', PRIVATE_NO_STORE)
  const expected = breakGlassHash(c.env)
  if (!expected) return jsonError(c, 404, NOT_FOUND)
  if (!isSameOrigin(c)) return jsonError(c, 403, 'Запит з чужого джерела відхилено.')

  const db = c.env.DB
  const attempts = await countAttempt(db, await clientBucket(c.req.header('CF-Connecting-IP') ?? 'unknown', expected))
  if (attempts > RECOVERY_MAX_ATTEMPTS) {
    c.header('Retry-After', String(RECOVERY_WINDOW_SECONDS))
    return jsonError(c, 429, 'Забагато спроб. Спробуйте пізніше.')
  }

  const parsed = await parseJson(c, recoverySchema)
  if (!parsed.ok) {
    await failed(c, 'malformed')
    return parsed.response
  }
  const { email, token } = parsed.data
  // Both checks always run (no early exit that would time-leak which part was wrong).
  const [tokenOk, user] = await Promise.all([tokenMatchesHash(token, expected), findUserByEmail(db, email)])
  if (!tokenOk || !eligible(c, email, user)) {
    await failed(c, 'invalid')
    return jsonError(c, 401, INVALID)
  }

  const owner = await ensureOwner(db, email, user)
  const actor = { userId: owner.user.id, role: 'super_admin' }
  const previous = readSessionToken(c)
  const old = previous ? await findSession(db, previous) : null
  const session = await createSession(db, owner.user.id, c.req.header('User-Agent'), Date.now(), 'break_glass')
  await db.batch([
    db.prepare(`UPDATE users SET last_login_at = ${NOW_SQL} WHERE id = ?`).bind(owner.user.id),
    // Rotation: the session this browser carried before (same user) ends with this login.
    ...(old && old.userId === owner.user.id ? [db.prepare(`UPDATE sessions SET revoked_at = ${NOW_SQL} WHERE id = ? AND revoked_at IS NULL`).bind(old.sessionId)] : []),
    auditStatement(db, actor, 'auth.break_glass_login', { type: 'session', id: session.id }, { promoted: owner.promoted }),
  ])
  setSessionCookie(c, session.token, BREAK_GLASS_TTL_SECONDS)
  return ok(c, { authenticated: true, expiresAt: session.expiresAt })
})
