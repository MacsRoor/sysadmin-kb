import type { Role } from '../rbac'
import { NOW_SQL, type UserStatus } from './users'

/** Absolute lifetime of a session, whatever the activity. */
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60
/** Break-glass (recovery) sessions: hard absolute lifetime, never extended by activity. */
export const BREAK_GLASS_TTL_SECONDS = 30 * 60
export const SESSION_KINDS = ['standard', 'break_glass'] as const
export type SessionKind = (typeof SESSION_KINDS)[number]
/** A session unused for this long is dead (idle timeout). */
export const SESSION_IDLE_SECONDS = 24 * 60 * 60
/** last_seen_at is written at most this often (saves D1 writes on busy admin tabs). */
export const TOUCH_INTERVAL_SECONDS = 5 * 60
export const MAX_USER_AGENT = 120

/** Cookie tokens are 32 random bytes, base64url: anything else is rejected before touching D1. */
export const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/

export const isoSeconds = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z')

function base64url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function newSessionToken(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(32)))
}

/** Only this hex digest is stored: a leaked sessions table can't be replayed as cookies. */
export async function hashToken(token: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)))
  return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** "Chrome 131 · Windows": enough to recognise a device in «Мої сесії», no full fingerprint stored. */
export function shortUserAgent(ua: string | undefined): string {
  const text = String(ua ?? '')
  const browser = /\b(Edg|OPR|Firefox|Chrome|Version)\/(\d+)/.exec(text)
  const name = browser ? ({ Edg: 'Edge', OPR: 'Opera', Version: 'Safari' } as Record<string, string>)[browser[1]] ?? browser[1] : ''
  // Priority order, not first match: Android UAs also say "Linux", iPhone ones "Mac OS X".
  const os = ([['Android', 'Android'], ['iPhone', 'iPhone'], ['iPad', 'iPad'], ['CrOS', 'ChromeOS'], ['Windows', 'Windows'], ['Mac OS X', 'macOS'], ['Linux', 'Linux']] as const)
    .find(([needle]) => text.includes(needle))?.[1] ?? ''
  const label = [name && `${name} ${browser?.[2]}`, os].filter(Boolean).join(' · ')
  return (label || (text ? 'інший клієнт' : '')).slice(0, MAX_USER_AGENT)
}

export interface SessionRecord {
  sessionId: number
  userId: number
  email: string
  role: Role
  userStatus: UserStatus
  kind: SessionKind
  lastSeenAt: string
  expiresAt: string
  revokedAt: string | null
}

export interface SessionInfo {
  id: number
  kind: SessionKind
  createdAt: string
  lastSeenAt: string
  expiresAt: string
  userAgent: string
}

export interface NewSession { token: string; id: number; expiresAt: string }

/** `break_glass` sessions get the short hard TTL; the kind is fixed for the session's whole life. */
export function createSessionStatement(db: D1Database, userId: number, tokenHash: string, userAgent: string | undefined, kind: SessionKind, now: number): { statement: D1PreparedStatement; expiresAt: string } {
  const ttl = kind === 'break_glass' ? BREAK_GLASS_TTL_SECONDS : SESSION_TTL_SECONDS
  const expiresAt = isoSeconds(now + ttl * 1000)
  const statement = db
    .prepare('INSERT INTO sessions (user_id, token_hash, created_at, last_seen_at, expires_at, user_agent, kind) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id')
    .bind(userId, tokenHash, isoSeconds(now), isoSeconds(now), expiresAt, shortUserAgent(userAgent), kind)
  return { statement, expiresAt }
}

export async function createSession(db: D1Database, userId: number, userAgent: string | undefined, now = Date.now(), kind: SessionKind = 'standard'): Promise<NewSession> {
  const token = newSessionToken()
  const { statement, expiresAt } = createSessionStatement(db, userId, await hashToken(token), userAgent, kind, now)
  const row = await statement.first<{ id: number }>()
  return { token, id: row?.id ?? 0, expiresAt }
}

/** One indexed lookup (token_hash) + the user's current role and status. */
export async function findSession(db: D1Database, token: string): Promise<SessionRecord | null> {
  if (!TOKEN_RE.test(token)) return null
  const row = await db
    .prepare(`SELECT s.id AS session_id, s.user_id, s.kind, s.last_seen_at, s.expires_at, s.revoked_at, u.email, u.role, u.status
      FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`)
    .bind(await hashToken(token))
    .first<{ session_id: number; user_id: number; kind: SessionKind; last_seen_at: string; expires_at: string; revoked_at: string | null; email: string; role: Role; status: UserStatus }>()
  if (!row) return null
  return {
    sessionId: row.session_id,
    userId: row.user_id,
    email: row.email,
    role: row.role,
    userStatus: row.status,
    kind: row.kind,
    lastSeenAt: row.last_seen_at,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
  }
}

/** Valid = not revoked, not past its absolute expiry, not idle too long, and the account is active. */
export function isSessionLive(session: SessionRecord, now = Date.now()): boolean {
  return session.revokedAt === null
    && session.userStatus === 'active'
    && session.expiresAt > isoSeconds(now)
    && session.lastSeenAt > isoSeconds(now - SESSION_IDLE_SECONDS * 1000)
}

export const needsTouch = (session: SessionRecord, now = Date.now()) => session.lastSeenAt <= isoSeconds(now - TOUCH_INTERVAL_SECONDS * 1000)

export async function touchSession(db: D1Database, sessionId: number, now = Date.now()): Promise<void> {
  await db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ? AND revoked_at IS NULL').bind(isoSeconds(now), sessionId).run()
}

/** Revokes one session of this user (no cross-user ids: BOLA-safe). Returns false if nothing matched. */
export async function revokeSession(db: D1Database, sessionId: number, userId: number): Promise<boolean> {
  const result = await db.prepare(`UPDATE sessions SET revoked_at = ${NOW_SQL} WHERE id = ? AND user_id = ? AND revoked_at IS NULL`).bind(sessionId, userId).run()
  return (result.meta.changes ?? 0) > 0
}

/** Statement form, so callers can put it in the same batch as the audit record. */
export function revokeUserSessionsStatement(db: D1Database, userId: number, exceptSessionId: number | null = null): D1PreparedStatement {
  return db
    .prepare(`UPDATE sessions SET revoked_at = ${NOW_SQL} WHERE user_id = ? AND revoked_at IS NULL AND id IS NOT ?`)
    .bind(userId, exceptSessionId)
}

export async function listActiveSessions(db: D1Database, userId: number, now = Date.now()): Promise<SessionInfo[]> {
  const { results } = await db
    .prepare(`SELECT id, kind, created_at, last_seen_at, expires_at, user_agent FROM sessions
      WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ? AND last_seen_at > ? ORDER BY last_seen_at DESC LIMIT 50`)
    .bind(userId, isoSeconds(now), isoSeconds(now - SESSION_IDLE_SECONDS * 1000))
    .all<{ id: number; kind: SessionKind; created_at: string; last_seen_at: string; expires_at: string; user_agent: string }>()
  return results.map((r) => ({ id: r.id, kind: r.kind, createdAt: r.created_at, lastSeenAt: r.last_seen_at, expiresAt: r.expires_at, userAgent: r.user_agent }))
}
