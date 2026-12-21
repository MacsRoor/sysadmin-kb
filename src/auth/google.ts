import { Hono, type Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { NO_STORE, isSameOrigin, jsonError, ok } from '../http'
import { tokensMatch } from '../middleware/auth'
import type { AppEnv } from '../types'
import { base64url, clearSession, googleLoginEnabled, isAllowedEmail, issueSession, randomToken, readSession } from './session'

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token'
const GOOGLE_USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo'
const STATE_COOKIE = 'kb_oauth_state'
const STATE_PATH = '/api/auth'
const STATE_TTL_SECONDS = 600

export type AuthErrorCode = 'not_configured' | 'denied' | 'state' | 'google' | 'unverified' | 'forbidden'

export const authRoutes = new Hono<AppEnv>()

const redirectUri = (c: Context) => `${new URL(c.req.url).origin}/api/auth/google/callback`

async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return base64url(new Uint8Array(digest))
}

function fail(c: Context, code: AuthErrorCode) {
  c.header('Cache-Control', NO_STORE)
  return c.redirect(`/#/admin?auth_error=${code}`, 302)
}

interface Identity { email: string; verified: boolean }

/** Exchanges the code (with PKCE verifier) and reads the verified email from Google's userinfo. */
async function fetchIdentity(c: Context<AppEnv>, code: string, verifier: string): Promise<Identity | null> {
  const tokenResponse = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: c.env.GOOGLE_CLIENT_ID as string,
      client_secret: c.env.GOOGLE_CLIENT_SECRET as string,
      redirect_uri: redirectUri(c),
      grant_type: 'authorization_code',
      code_verifier: verifier,
    }),
  })
  if (!tokenResponse.ok) {
    console.error(`Google token exchange failed: HTTP ${tokenResponse.status}`)
    return null
  }
  const { access_token: accessToken } = (await tokenResponse.json()) as { access_token?: string }
  if (!accessToken) return null
  const infoResponse = await fetch(GOOGLE_USERINFO_URL, { headers: { Authorization: `Bearer ${accessToken}` } })
  if (!infoResponse.ok) {
    console.error(`Google userinfo failed: HTTP ${infoResponse.status}`)
    return null
  }
  const info = (await infoResponse.json()) as { email?: unknown; email_verified?: unknown }
  if (typeof info.email !== 'string') return null
  return { email: info.email.toLowerCase(), verified: info.email_verified === true }
}

authRoutes.get('/google', async (c) => {
  if (!googleLoginEnabled(c.env)) return jsonError(c, 503, 'Вхід через Google не налаштовано на сервері.')
  const state = randomToken(32)
  const verifier = randomToken(48)
  setCookie(c, STATE_COOKIE, `${state}.${verifier}`, { httpOnly: true, secure: true, sameSite: 'Lax', path: STATE_PATH, maxAge: STATE_TTL_SECONDS })
  const url = new URL(GOOGLE_AUTH_URL)
  url.search = new URLSearchParams({
    client_id: c.env.GOOGLE_CLIENT_ID as string,
    redirect_uri: redirectUri(c),
    response_type: 'code',
    scope: 'openid email',
    state,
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
  const [expectedState, verifier] = stored.split('.')
  if (!code || !state || !expectedState || !verifier || !tokensMatch(state, expectedState)) return fail(c, 'state')

  let identity: Identity | null
  try {
    identity = await fetchIdentity(c, code, verifier)
  } catch (err) {
    console.error('Google OAuth network error:', err instanceof Error ? err.message : err)
    identity = null
  }
  if (!identity) return fail(c, 'google')
  if (!identity.verified) return fail(c, 'unverified')
  if (!isAllowedEmail(c.env, identity.email)) return fail(c, 'forbidden')

  await issueSession(c, identity.email)
  c.header('Cache-Control', NO_STORE)
  return c.redirect('/#/admin', 302)
})

authRoutes.get('/me', async (c) => {
  const session = await readSession(c)
  if (!session) {
    c.header('Cache-Control', NO_STORE)
    return c.json({ success: false, error: 'Не автентифіковано.', google: googleLoginEnabled(c.env) }, 401)
  }
  return ok(c, { authenticated: true, email: session.email, expiresAt: new Date(session.exp * 1000).toISOString() })
})

/**
 * Same information as /me but always 200, so the admin page can probe the session on load
 * without the browser logging a "401 Unauthorized" error for every anonymous visitor.
 */
authRoutes.get('/status', async (c) => {
  const session = await readSession(c)
  c.header('Cache-Control', NO_STORE)
  const google = googleLoginEnabled(c.env)
  return ok(c, session ? { authenticated: true, email: session.email, google } : { authenticated: false, google })
})

authRoutes.post('/logout', (c) => {
  if (!isSameOrigin(c)) return jsonError(c, 403, 'Запит з чужого джерела відхилено.')
  clearSession(c)
  return ok(c, { authenticated: false })
})
