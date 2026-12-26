import type { Context } from 'hono'
import type { AppEnv } from '../types'
import { base64url } from './session'

export const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token'
const GOOGLE_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com'])

export const redirectUri = (c: Context) => `${new URL(c.req.url).origin}/api/auth/google/callback`

export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return base64url(new Uint8Array(digest))
}

export interface Identity { email: string; verified: boolean }

function decodeJwtPayload(jwt: string): Record<string, unknown> | null {
  const parts = jwt.split('.')
  if (parts.length !== 3 || !parts[1]) return null
  try {
    const normalized = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const bytes = Uint8Array.from(atob(normalized + '='.repeat((4 - (normalized.length % 4)) % 4)), (ch) => ch.charCodeAt(0))
    const payload = JSON.parse(new TextDecoder().decode(bytes))
    return payload && typeof payload === 'object' ? payload : null
  } catch {
    return null
  }
}

/**
 * OIDC checks on the ID token. It comes straight from Google's token endpoint over TLS, authenticated with our
 * client secret, so (per OIDC Core §3.1.3.7) TLS replaces the signature check; the claims are still verified:
 * issuer, audience, expiry and — against replay/injection — the nonce we put into the authorization request.
 */
export function identityFromIdToken(idToken: string, { clientId, nonce, nowSeconds = Date.now() / 1000 }: { clientId: string; nonce: string; nowSeconds?: number }): Identity | null {
  const claims = decodeJwtPayload(idToken)
  if (!claims) return null
  if (!GOOGLE_ISSUERS.has(String(claims.iss))) return null
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud]
  if (!audience.includes(clientId)) return null
  if (typeof claims.exp !== 'number' || claims.exp <= nowSeconds) return null
  if (typeof claims.nonce !== 'string' || !nonce || claims.nonce !== nonce) return null
  if (typeof claims.email !== 'string' || !claims.email.includes('@')) return null
  return { email: claims.email.trim().toLowerCase(), verified: claims.email_verified === true }
}

/** Exchanges the code (PKCE verifier + client secret) and returns the verified identity from the ID token. */
export async function fetchIdentity(c: Context<AppEnv>, code: string, verifier: string, nonce: string): Promise<Identity | null> {
  const response = await fetch(GOOGLE_TOKEN_URL, {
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
  if (!response.ok) {
    console.error(`Google token exchange failed: HTTP ${response.status}`)
    return null
  }
  const { id_token: idToken } = (await response.json()) as { id_token?: unknown }
  if (typeof idToken !== 'string') return null
  return identityFromIdToken(idToken, { clientId: c.env.GOOGLE_CLIENT_ID as string, nonce })
}
