// Mailtrap Email Sending API (live sending) over plain fetch (no SDK). Fail-safe by design: never throws, never leaks
// the API token or Mailtrap's raw response — callers get a status + a short reason code they may store in the audit log.
// Mailtrap Free: click tracking is off and open tracking can be turned off per domain, so the invite's button keeps the
// direct https://opornyk.pp.ua/admin link.
import type { Role } from '../rbac'
import { EMAIL_FROM_DEFAULT, EMAIL_FROM_NAME_DEFAULT, SUPPORT_EMAIL } from '../site'
import type { Env } from '../types'
import { inviteEmail } from './invite'

/** Strict allow-list: the region picks one of these, nothing else is ever fetched. */
export const MAILTRAP_ENDPOINTS = Object.freeze({
  global: 'https://send.api.mailtrap.io/api/send',
  eu: 'https://send.api.eu.mailtrap.io/api/send',
})
export const MAILTRAP_TIMEOUT_MS = 8000

export type MailStatus = 'sent' | 'disabled' | 'failed'
/** Short, PII-free reason codes (safe for the audit log and the API response). */
export type MailFailure = 'timeout' | 'network' | 'rejected' | 'unauthorized' | 'quota' | 'upstream' | 'config' | 'rate_limited'
export type MailResult =
  | { ok: true; status: 'sent' }
  | { ok: false; status: 'disabled' }
  | { ok: false; status: 'failed'; reason: MailFailure }

const SIMPLE_EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/

/** The configured token, or null when mail is off (unset / blank). */
export function mailtrapToken(env: Env): string | null {
  const token = (env.MAILTRAP_API_TOKEN ?? '').trim()
  return token ? token : null
}

export const mailEnabled = (env: Env) => mailtrapToken(env) !== null

/** MAILTRAP_REGION unset / "global" → global endpoint, "eu" → EU endpoint, anything else → null (misconfigured). */
export function mailtrapEndpoint(env: Env): string | null {
  const region = (env.MAILTRAP_REGION ?? '').trim().toLowerCase()
  if (region === '' || region === 'global') return MAILTRAP_ENDPOINTS.global
  if (region === 'eu') return MAILTRAP_ENDPOINTS.eu
  return null
}

/** Sender from the env, falling back to the defaults when unset or not a plain address. */
export function sender(env: Env): { email: string; name: string } {
  const email = (env.EMAIL_FROM ?? '').trim()
  const name = (env.EMAIL_FROM_NAME ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 70)
  return { email: SIMPLE_EMAIL.test(email) ? email : EMAIL_FROM_DEFAULT, name: name || EMAIL_FROM_NAME_DEFAULT }
}

/** HTTP status → reason code (the body is never read into the result). */
export function failureOf(status: number): MailFailure {
  if (status === 401) return 'unauthorized'
  if (status === 429) return 'quota'
  if (status >= 400 && status < 500) return 'rejected' // 400 / 403 / 422 and other client errors
  return 'upstream'
}

export interface InviteMail { to: string; displayName?: string; role: Role }

/**
 * Sends the invitation. `fetchImpl` is injectable for tests; production uses the global fetch.
 * Resolves (never rejects): sent | disabled (no token) | failed + reason.
 */
export async function sendInviteEmail(env: Env, mail: InviteMail, fetchImpl: typeof fetch = fetch): Promise<MailResult> {
  const token = mailtrapToken(env)
  if (!token) return { ok: false, status: 'disabled' }
  const endpoint = mailtrapEndpoint(env)
  if (!endpoint) return { ok: false, status: 'failed', reason: 'config' }
  const content = inviteEmail({ role: mail.role, displayName: mail.displayName })
  const recipientName = mail.displayName?.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 80)
  const body = {
    from: sender(env),
    to: [{ email: mail.to, ...(recipientName ? { name: recipientName } : {}) }],
    subject: content.subject,
    text: content.text,
    html: content.html,
    headers: { 'Reply-To': SUPPORT_EMAIL },
    category: 'invite',
  }
  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(MAILTRAP_TIMEOUT_MS),
    })
    await response.body?.cancel().catch(() => {}) // the body is not needed (and must not end up anywhere)
    return response.ok ? { ok: true, status: 'sent' } : { ok: false, status: 'failed', reason: failureOf(response.status) }
  } catch (error) {
    const name = (error as { name?: string })?.name
    return { ok: false, status: 'failed', reason: name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network' }
  }
}
