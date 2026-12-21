import type { Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import type { Env } from '../types'

/** `__Host-` prefix: browser enforces Secure + Path=/ + no Domain, so subdomains can't overwrite it. */
export const SESSION_COOKIE = '__Host-kb_session'
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60
export const MIN_SECRET_LENGTH = 32

const encoder = new TextEncoder()
const decoder = new TextDecoder()

export interface Session {
  email: string
  exp: number // unix seconds
}

export function base64url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64url(text: string): Uint8Array<ArrayBuffer> {
  const normalized = text.replace(/-/g, '+').replace(/_/g, '/')
  const binary = atob(normalized + '='.repeat((4 - (normalized.length % 4)) % 4))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

export function randomToken(bytes = 32): string {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)))
}

function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
}

/** Token format: base64url(JSON payload) + "." + base64url(HMAC-SHA256(payload)). */
export async function signSession(session: Session, secret: string): Promise<string> {
  const body = base64url(encoder.encode(JSON.stringify(session)))
  const signature = await crypto.subtle.sign('HMAC', await hmacKey(secret), encoder.encode(body))
  return `${body}.${base64url(new Uint8Array(signature))}`
}

/** crypto.subtle.verify compares the MAC in constant time. Returns null for anything invalid/expired. */
export async function verifySession(token: string, secret: string, nowSeconds = Date.now() / 1000): Promise<Session | null> {
  const parts = token.split('.')
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null
  try {
    const valid = await crypto.subtle.verify('HMAC', await hmacKey(secret), fromBase64url(parts[1]), encoder.encode(parts[0]))
    if (!valid) return null
    const data = JSON.parse(decoder.decode(fromBase64url(parts[0]))) as Partial<Session>
    if (typeof data.email !== 'string' || typeof data.exp !== 'number' || data.exp <= nowSeconds) return null
    return { email: data.email, exp: data.exp }
  } catch {
    return null
  }
}

export function allowedEmails(env: Env): Set<string> {
  // Accepts "a@x.com,b@y.com", "a@x.com; b@y.com" or whitespace-separated lists.
  return new Set((env.ALLOWED_ADMIN_EMAIL ?? '').split(/[,;\s]+/).map((e) => e.trim().toLowerCase()).filter(Boolean))
}

export function isAllowedEmail(env: Env, email: string): boolean {
  return allowedEmails(env).has(email.trim().toLowerCase())
}

/** Cookie sessions work only with a strong SESSION_SECRET and at least one allowed email. */
export function sessionAuthEnabled(env: Env): boolean {
  return (env.SESSION_SECRET?.length ?? 0) >= MIN_SECRET_LENGTH && allowedEmails(env).size > 0
}

export function googleLoginEnabled(env: Env): boolean {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) && sessionAuthEnabled(env)
}

/** Valid, unexpired, correctly signed AND still on the allow-list (removing an email revokes access). */
export async function readSession(c: Context<{ Bindings: Env }>): Promise<Session | null> {
  if (!sessionAuthEnabled(c.env)) return null
  const token = getCookie(c, SESSION_COOKIE)
  if (!token) return null
  const session = await verifySession(token, c.env.SESSION_SECRET as string)
  return session && isAllowedEmail(c.env, session.email) ? session : null
}

export async function issueSession(c: Context<{ Bindings: Env }>, email: string): Promise<void> {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS
  const token = await signSession({ email: email.toLowerCase(), exp }, c.env.SESSION_SECRET as string)
  setCookie(c, SESSION_COOKIE, token, { httpOnly: true, secure: true, sameSite: 'Lax', path: '/', maxAge: SESSION_TTL_SECONDS })
}

export function clearSession(c: Context): void {
  deleteCookie(c, SESSION_COOKIE, { path: '/', secure: true, httpOnly: true, sameSite: 'Lax' })
}
