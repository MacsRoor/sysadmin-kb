/** Minimal shape of the Workers Rate Limiting binding. */
export interface RateLimiter {
  limit: (options: { key: string }) => Promise<{ success: boolean }>
}

export interface Env {
  DB: D1Database
  /** Secrets for "Sign in with Google" (all optional; login is enabled only when all are set). */
  GOOGLE_CLIENT_ID?: string
  GOOGLE_CLIENT_SECRET?: string
  /** Legacy (≤ v0.7: signed cookies). Sessions now live in D1; the value is no longer used. */
  SESSION_SECRET?: string
  /** Owner bootstrap: these Google emails become super_admin only while no active super_admin exists. */
  ALLOWED_ADMIN_EMAIL?: string
  /**
   * Optional secret: SHA-256 hex of the break-glass recovery token. Unset/empty/malformed → the recovery login does
   * not exist (POST /api/auth/recovery answers 404). The token itself is never stored anywhere.
   */
  BREAK_GLASS_TOKEN_HASH?: string
  /** Optional secret: Mailtrap Email Sending API token. Unset/empty → invites are created, no mail is sent ('disabled'). */
  MAILTRAP_API_TOKEN?: string
  /** Optional plain var: Mailtrap region, unset / "global" or "eu"; anything else → mail fails closed ('config'). */
  MAILTRAP_REGION?: string
  /** Optional plain vars: sender address / name of invite mail (defaults in src/site.ts). */
  EMAIL_FROM?: string
  EMAIL_FROM_NAME?: string
  ASSETS?: Fetcher
  PUBLIC_RATE_LIMIT?: RateLimiter
  ADMIN_RATE_LIMIT?: RateLimiter
}

/** Set by requireActor: who is calling (the user's current role, re-read on every request). */
export type AppEnv = { Bindings: Env; Variables: { actor: import('./rbac').Actor } }

export const KINDS = ['article', 'cheatsheet', 'runbook'] as const
export const SEVERITIES = ['info', 'low', 'medium', 'high', 'critical'] as const
export const SORTS = ['recent', 'severity', 'title'] as const

export type Kind = (typeof KINDS)[number]
export type Severity = (typeof SEVERITIES)[number]

export interface EntrySummary {
  slug: string
  section: string
  kind: Kind
  severity: Severity
  title: string
  summary: string
  tags: string[]
  updatedAt: string
}

export interface RunbookStep {
  position: number
  title: string
  details: string
  command: string
}

export interface EntryDetail extends EntrySummary {
  body: string
  createdAt: string
  steps: RunbookStep[]
}

export interface Section {
  id: string
  title: string
  description: string
  icon: string
  count: number
}
