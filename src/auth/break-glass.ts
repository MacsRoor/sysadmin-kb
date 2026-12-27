import { auditStatement } from '../db/audit'
import { isoSeconds } from '../db/sessions'
import { tokensMatch } from './compare'
import type { Env } from '../types'

/**
 * Break-glass recovery login: a super_admin way in when Google OAuth is down or the owner is locked out.
 * Protection is cryptographic (a ≥ 32-byte random token whose SHA-256 is the only thing the server knows, compared
 * in constant time) plus a strict per-client attempt budget; being absent from every link is only a bonus.
 */

/** 5 attempts per client per 15-minute fixed window (successful ones included). */
export const RECOVERY_MAX_ATTEMPTS = 5
export const RECOVERY_WINDOW_SECONDS = 15 * 60
/**
 * Failed attempts written to the append-only audit log per window, across ALL clients: a botnet rotating addresses
 * can't flood audit_logs (nor the D1 write quota) — past this the 401 stays the same, only the audit row is skipped.
 */
export const RECOVERY_AUDIT_MAX_FAILURES = 20
const AUDIT_BUCKET = 'recovery-audit:global'

const SHA256_HEX = /^[0-9a-f]{64}$/

/**
 * The configured hash, normalised, or null when the feature is off. Fail-closed: unset, empty or malformed
 * (not 64 hex chars) all mean "this route does not exist".
 */
export function breakGlassHash(env: Env): string | null {
  const value = (env.BREAK_GLASS_TOKEN_HASH ?? '').trim().toLowerCase()
  return SHA256_HEX.test(value) ? value : null
}

const encoder = new TextEncoder()
const toHex = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('')

export async function sha256Hex(value: string): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', encoder.encode(value)))
}

/** Always hashes (same work for every input), then compares the fixed-length digests in constant time. */
export async function tokenMatchesHash(token: string, expectedHash: string): Promise<boolean> {
  return tokensMatch(await sha256Hex(token), expectedHash)
}

/** Full 8-hextet form of an IPv6 address, or null if it isn't one. */
function expandIPv6(ip: string): string[] | null {
  const halves = ip.split('::')
  if (halves.length > 2) return null
  const head = halves[0] ? halves[0].split(':') : []
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : []
  const missing = 8 - head.length - tail.length
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...tail]
  return groups.every((g) => /^[0-9a-f]{1,4}$/i.test(g)) ? groups.map((g) => g.toLowerCase().padStart(4, '0')) : null
}

/**
 * What one client is: an IPv4 address as is, an IPv6 one by its /64 (one subscriber/host usually owns a whole /64,
 * so per-address counting would give it 2^64 budgets). IPv4-mapped IPv6 counts as the IPv4 address.
 */
export function clientKey(ip: string): string {
  const value = ip.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '')
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(value)
  if (mapped) return mapped[1]
  if (!value.includes(':')) return value
  const groups = expandIPv6(value)
  return groups ? `${groups.slice(0, 4).join(':')}::/64` : value
}

/**
 * Throttle bucket for a client: HMAC-SHA256(clientKey(IP)) keyed with the configured hash, so D1 never holds an IP
 * address and the bucket can't be reversed by hashing the (small) IPv4 space without that secret.
 */
export async function clientBucket(ip: string, key: string): Promise<string> {
  const hmacKey = await crypto.subtle.importKey('raw', encoder.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return `recovery:${toHex(await crypto.subtle.sign('HMAC', hmacKey, encoder.encode(clientKey(ip))))}`
}

/** Only the recovery buckets (`recovery:*`, `recovery-audit:*`): the table also holds the mail limits (longer windows). */
const dropExpired = (db: D1Database, now: number) =>
  db.prepare("DELETE FROM auth_throttle WHERE bucket LIKE 'recovery%' AND window_start <= ?").bind(isoSeconds(now - RECOVERY_WINDOW_SECONDS * 1000))

const bump = (db: D1Database, bucket: string, now: number) =>
  db.prepare(`INSERT INTO auth_throttle (bucket, window_start, attempts) VALUES (?, ?, 1)
    ON CONFLICT(bucket) DO UPDATE SET attempts = attempts + 1 RETURNING attempts`).bind(bucket, isoSeconds(now))

/**
 * Counts this attempt and returns the number of attempts in the current window, atomically (one D1 batch):
 * expired windows are dropped first, so a stale bucket restarts at 1. No read-then-write race.
 */
export async function countAttempt(db: D1Database, bucket: string, now = Date.now()): Promise<number> {
  const [, counted] = await db.batch<{ attempts: number }>([dropExpired(db, now), bump(db, bucket, now)])
  return counted.results[0]?.attempts ?? RECOVERY_MAX_ATTEMPTS + 1
}

/**
 * Records a failed attempt (no PII: the reason only) — unless RECOVERY_AUDIT_MAX_FAILURES were already recorded in
 * this window. Counter + conditional insert share one batch (= transaction).
 */
export async function auditFailure(db: D1Database, reason: 'invalid' | 'malformed', now = Date.now()): Promise<void> {
  await db.batch([
    dropExpired(db, now),
    bump(db, AUDIT_BUCKET, now),
    auditStatement(db, { userId: null, role: 'anonymous' }, 'auth.break_glass_failed', { type: 'session' }, { reason }, {
      sql: '(SELECT attempts FROM auth_throttle WHERE bucket = ?) <= ?', params: [AUDIT_BUCKET, RECOVERY_AUDIT_MAX_FAILURES],
    }),
  ])
}
