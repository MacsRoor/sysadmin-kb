// Brevo Transactional Email API v3 over plain fetch (no SDK). Fail-safe by design: never throws, never leaks the
// API key or Brevo's raw response — callers get a status + a short reason code they may store in the audit log.
import type { Role } from '../rbac'
import { EMAIL_FROM_DEFAULT, EMAIL_FROM_NAME_DEFAULT, SUPPORT_EMAIL, SITE_NAME } from '../site'
import type { Env } from '../types'
import { inviteEmail } from './invite'

export const BREVO_URL = 'https://api.brevo.com/v3/smtp/email'
export const BREVO_TIMEOUT_MS = 8000

export type MailStatus = 'sent' | 'disabled' | 'failed'
/** Short, PII-free reason codes (safe for the audit log and the API response). */
export type MailFailure = 'timeout' | 'network' | 'rejected' | 'unauthorized' | 'quota' | 'upstream' | 'rate_limited'
export type MailResult =
  | { ok: true; status: 'sent' }
  | { ok: false; status: 'disabled' }
  | { ok: false; status: 'failed'; reason: MailFailure }

const SIMPLE_EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/

/** The configured key, or null when mail is off (unset / blank). */
export function brevoKey(env: Env): string | null {
  const key = (env.BREVO_API_KEY ?? '').trim()
  return key ? key : null
}

export const mailEnabled = (env: Env) => brevoKey(env) !== null

/** Sender from the env, falling back to the defaults when unset or not a plain address. */
export function sender(env: Env): { email: string; name: string } {
  const email = (env.EMAIL_FROM ?? '').trim()
  const name = (env.EMAIL_FROM_NAME ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 70)
  return { email: SIMPLE_EMAIL.test(email) ? email : EMAIL_FROM_DEFAULT, name: name || EMAIL_FROM_NAME_DEFAULT }
}

/** HTTP status → reason code (the body is never read into the result). */
export function failureOf(status: number): MailFailure {
  if (status === 401 || status === 403) return 'unauthorized'
  if (status === 402 || status === 429) return 'quota'
  if (status >= 400 && status < 500) return 'rejected'
  return 'upstream'
}

export interface InviteMail { to: string; displayName?: string; role: Role }

/**
 * Sends the invitation. `fetchImpl` is injectable for tests; production uses the global fetch.
 * Resolves (never rejects): sent | disabled (no key) | failed + reason.
 */
export async function sendInviteEmail(env: Env, mail: InviteMail, fetchImpl: typeof fetch = fetch): Promise<MailResult> {
  const key = brevoKey(env)
  if (!key) return { ok: false, status: 'disabled' }
  const content = inviteEmail({ role: mail.role, displayName: mail.displayName })
  const recipient = mail.displayName?.trim() ? { email: mail.to, name: mail.displayName.trim().slice(0, 80) } : { email: mail.to }
  const body = {
    sender: sender(env),
    to: [recipient],
    replyTo: { email: SUPPORT_EMAIL, name: SITE_NAME },
    subject: content.subject,
    htmlContent: content.html,
    textContent: content.text,
    tags: ['invite'],
  }
  try {
    const response = await fetchImpl(BREVO_URL, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json', 'api-key': key },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(BREVO_TIMEOUT_MS),
    })
    await response.body?.cancel().catch(() => {}) // the body is not needed (and must not end up anywhere)
    return response.ok ? { ok: true, status: 'sent' } : { ok: false, status: 'failed', reason: failureOf(response.status) }
  } catch (error) {
    const name = (error as { name?: string })?.name
    return { ok: false, status: 'failed', reason: name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network' }
  }
}
