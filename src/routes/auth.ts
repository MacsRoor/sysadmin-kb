import { Hono, type Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { GOOGLE_AUTH_URL, fetchIdentity, pkceChallenge, redirectUri, type Identity } from '../auth/google'
import { clearSession, googleLoginEnabled, isAllowedEmail, randomToken, readSessionToken, setSessionCookie } from '../auth/session'
import { auditStatement } from '../db/audit'
import { createSession, findSession } from '../db/sessions'
import { NOW_SQL, countActiveSuperAdmins, createUser, findUserByEmail, promoteToOwner, type User } from '../db/users'
import { NO_STORE, PRIVATE_NO_STORE, isSameOrigin, jsonError, ok } from '../http'
import { tokensMatch } from '../auth/compare'
import { resolveActor } from '../middleware/auth'
import { permissionsOf, type Actor } from '../rbac'
import type { AppEnv } from '../types'

const STATE_COOKIE = 'kb_oauth_state'
const STATE_PATH = '/api/auth'
const STATE_TTL_SECONDS = 600

export type AuthErrorCode = 'not_configured' | 'denied' | 'state' | 'google' | 'unverified' | 'forbidden'

export const authRoutes = new Hono<AppEnv>()

function fail(c: Context, code: AuthErrorCode) {
  c.header('Cache-Control', PRIVATE_NO_STORE)
  return c.redirect(`/admin?auth_error=${code}`, 302)
}

/** What the UI may show: role + its permission list (the server re-checks every action anyway). */
export function identityPayload(actor: Actor, google: boolean) {
  return {
    authenticated: true,
    email: actor.email,
    role: actor.role,
    permissions: permissionsOf(actor.role),
    google,
    // Break-glass sessions: the admin shows a countdown banner until expiresAt.
    session: actor.session ?? null,
  }
}

/**
 * Invite-only: only accounts in `users` (status active) may sign in. The single exception is the owner bootstrap —
 * an ALLOWED_ADMIN_EMAIL address becomes super_admin while no active super_admin exists (fresh install, or
 * recovery after a lock-out). A random Google login writes nothing to D1.
 */
async function admit(c: Context<AppEnv>, identity: Identity): Promise<{ user: User; bootstrap: boolean } | null> {
  const db = c.env.DB
  const existing = await findUserByEmail(db, identity.email)
  if (existing?.status === 'active' && existing.role === 'super_admin') return { user: existing, bootstrap: false }
  const ownerMissing = isAllowedEmail(c.env, identity.email) && (await countActiveSuperAdmins(db)) === 0
  if (ownerMissing && existing?.status !== 'anonymized') {
    if (existing) await promoteToOwner(db, existing.id)
    const user = existing ? { ...existing, role: 'super_admin' as const, status: 'active' as const } : await createUser(db, { email: identity.email, role: 'super_admin' })
    return { user, bootstrap: true }
  }
  return existing?.status === 'active' ? { user: existing, bootstrap: false } : null
}

authRoutes.get('/google', async (c) => {
  if (!googleLoginEnabled(c.env)) return jsonError(c, 503, 'Вхід через Google не налаштовано на сервері.')
  const state = randomToken(32)
  const verifier = randomToken(48)
  const nonce = randomToken(24)
  setCookie(c, STATE_COOKIE, `${state}.${verifier}.${nonce}`, { httpOnly: true, secure: true, sameSite: 'Lax', path: STATE_PATH, maxAge: STATE_TTL_SECONDS })
  const url = new URL(GOOGLE_AUTH_URL)
  url.search = new URLSearchParams({
    client_id: c.env.GOOGLE_CLIENT_ID as string,
    redirect_uri: redirectUri(c),
    response_type: 'code',
    scope: 'openid email',
    state,
    nonce,
    code_challenge: await pkceChallenge(verifier),
    code_challenge_method: 'S256',
    prompt: 'select_account',
  }).toString()
  c.header('Cache-Control', NO_STORE)
  return c.redirect(url.toString(), 302)
})

authRoutes.get('/google/callback', async (c) => {
  if (!googleLoginEnabled(c.env)) return fail(c, 'not_configured')
  const stored = getCookie(c, STATE_COOKIE) ?? ''
  deleteCookie(c, STATE_COOKIE, { path: STATE_PATH, secure: true, httpOnly: true, sameSite: 'Lax' }) // single use
  const { code, state, error } = c.req.query()
  if (error) return fail(c, 'denied')
  const [expectedState, verifier, nonce] = stored.split('.')
  if (!code || !state || !expectedState || !verifier || !nonce || !tokensMatch(state, expectedState)) return fail(c, 'state')

  let identity: Identity | null
  try {
    identity = await fetchIdentity(c, code, verifier, nonce)
  } catch (err) {
    console.error('Google OAuth network error:', err instanceof Error ? err.message : err)
    identity = null
  }
  if (!identity) return fail(c, 'google')
  if (!identity.verified) return fail(c, 'unverified')

  const admitted = await admit(c, identity)
  if (!admitted) return fail(c, 'forbidden')
  const { user, bootstrap } = admitted
  const db = c.env.DB

  // Rotation: a session cookie the browser still carries (e.g. a previous login) dies with this login.
  const previous = readSessionToken(c)
  const old = previous ? await findSession(db, previous) : null
  const session = await createSession(db, user.id, c.req.header('User-Agent'))
  const actor = { userId: user.id, role: user.role }
  await db.batch([
    db.prepare(`UPDATE users SET last_login_at = ${NOW_SQL} WHERE id = ?`).bind(user.id),
    ...(old && old.userId === user.id ? [db.prepare(`UPDATE sessions SET revoked_at = ${NOW_SQL} WHERE id = ? AND revoked_at IS NULL`).bind(old.sessionId)] : []),
    ...(bootstrap ? [auditStatement(db, actor, 'auth.bootstrap', { type: 'user', id: user.id })] : []),
    auditStatement(db, actor, 'auth.login', { type: 'session', id: session.id }),
  ])
  setSessionCookie(c, session.token)
  c.header('Cache-Control', PRIVATE_NO_STORE)
  return c.redirect('/admin', 302)
})

authRoutes.get('/me', async (c) => {
  const actor = await resolveActor(c)
  c.header('Cache-Control', PRIVATE_NO_STORE)
  if (!actor) {
    return c.json({ success: false, error: 'Не автентифіковано.', google: googleLoginEnabled(c.env) }, 401)
  }
  return ok(c, identityPayload(actor, googleLoginEnabled(c.env)))
})

/**
 * Same information as /me but always 200, so the admin page can probe the session on load
 * without the browser logging a "401 Unauthorized" error for every anonymous visitor.
 */
authRoutes.get('/status', async (c) => {
  const actor = await resolveActor(c)
  c.header('Cache-Control', PRIVATE_NO_STORE)
  const google = googleLoginEnabled(c.env)
  return ok(c, actor ? identityPayload(actor, google) : { authenticated: false, google })
})

/** Ends THIS browser's session server-side (not just the cookie), then clears the cookie. */
authRoutes.post('/logout', async (c) => {
  if (!isSameOrigin(c)) return jsonError(c, 403, 'Запит з чужого джерела відхилено.')
  const token = readSessionToken(c)
  const session = token ? await findSession(c.env.DB, token) : null
  if (session && session.revokedAt === null) {
    const db = c.env.DB
    await db.batch([
      db.prepare(`UPDATE sessions SET revoked_at = ${NOW_SQL} WHERE id = ? AND revoked_at IS NULL`).bind(session.sessionId),
      auditStatement(db, { userId: session.userId, role: session.role }, 'auth.logout', { type: 'session', id: session.sessionId }),
    ])
  }
  clearSession(c)
  c.header('Cache-Control', PRIVATE_NO_STORE)
  return ok(c, { authenticated: false })
})
