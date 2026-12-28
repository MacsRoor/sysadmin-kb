// Invite-mail limits in the shared `auth_throttle` table (fixed windows, atomic upserts — no read-then-write race):
// - per user: 1 delivered invite per 5 minutes (a failed send releases the slot, so «Повторити» works at once);
// - site-wide: 20 per hour and 100 per day. Mailtrap Free allows 150/day (hard limit), 150/hour and 4 000/month;
//   100/day caps a month at ≤ 3 100, so a stuck UI or a burst of invites can never burn the provider quota.
// Buckets hold only numeric user ids (no email / PII).
import { isoSeconds } from '../db/sessions'

export const USER_COOLDOWN_SECONDS = 5 * 60
export const HOURLY_LIMIT = 20
export const DAILY_LIMIT = 100
const HOUR = 60 * 60
const DAY = 24 * HOUR

export const userBucket = (userId: number) => `mail:user:${userId}`
export const HOUR_BUCKET = 'mail:hour'
export const DAY_BUCKET = 'mail:day'

/** +1 in `bucket`; a window older than `seconds` restarts at 1. Returns the count and when the window opened. */
function bump(db: D1Database, bucket: string, seconds: number, now: number) {
  const cutoff = isoSeconds(now - seconds * 1000)
  return db.prepare(`INSERT INTO auth_throttle (bucket, window_start, attempts) VALUES (?, ?, 1)
    ON CONFLICT(bucket) DO UPDATE SET
      attempts = CASE WHEN auth_throttle.window_start <= ? THEN 1 ELSE auth_throttle.attempts + 1 END,
      window_start = CASE WHEN auth_throttle.window_start <= ? THEN excluded.window_start ELSE auth_throttle.window_start END
    RETURNING attempts, window_start`).bind(bucket, isoSeconds(now), cutoff, cutoff)
}

type Counted = { attempts: number; window_start: string }

/** Seconds until a window that opened at `start` closes (≥ 1). */
export function retryAfter(start: string, seconds: number, now: number): number {
  return Math.max(1, Math.ceil((Date.parse(start) + seconds * 1000 - now) / 1000))
}

export type Reservation = { ok: true } | { ok: false; scope: 'user' | 'site'; retryAfter: number }

/**
 * Reserves one invite mail for `userId`: the per-user slot first, then the site-wide hour/day counters.
 * Stale mail buckets (> 1 day) are dropped in the same batch so the table stays tiny.
 */
export async function reserveInviteMail(db: D1Database, userId: number, now = Date.now()): Promise<Reservation> {
  const [, user] = await db.batch<Counted>([
    db.prepare("DELETE FROM auth_throttle WHERE bucket LIKE 'mail:user:%' AND window_start <= ?").bind(isoSeconds(now - DAY * 1000)),
    bump(db, userBucket(userId), USER_COOLDOWN_SECONDS, now),
  ])
  const own = user.results[0]
  if (!own || own.attempts > 1) {
    return { ok: false, scope: 'user', retryAfter: own ? retryAfter(own.window_start, USER_COOLDOWN_SECONDS, now) : USER_COOLDOWN_SECONDS }
  }
  const [hour, day] = await db.batch<Counted>([bump(db, HOUR_BUCKET, HOUR, now), bump(db, DAY_BUCKET, DAY, now)])
  const h = hour.results[0]
  const d = day.results[0]
  const overHour = !h || h.attempts > HOURLY_LIMIT
  const overDay = !d || d.attempts > DAILY_LIMIT
  if (overHour || overDay) {
    await releaseInviteMail(db, userId) // the person didn't get a mail: don't make them wait for the cooldown too
    const wait = overDay ? (d ? retryAfter(d.window_start, DAY, now) : DAY) : (h ? retryAfter(h.window_start, HOUR, now) : HOUR)
    return { ok: false, scope: 'site', retryAfter: wait }
  }
  return { ok: true }
}

/** Gives the per-user slot back (the send failed: nothing reached the inbox). Site-wide counters keep the attempt. */
export async function releaseInviteMail(db: D1Database, userId: number): Promise<void> {
  await db.prepare('DELETE FROM auth_throttle WHERE bucket = ?').bind(userBucket(userId)).run()
}
