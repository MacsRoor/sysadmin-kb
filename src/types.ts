/** Minimal shape of the Workers Rate Limiting binding. */
export interface RateLimiter {
  limit: (options: { key: string }) => Promise<{ success: boolean }>
}

export interface Env {
  DB: D1Database
  /** Secret: admin token (wrangler secret put APP_ACCESS_TOKEN). */
  APP_ACCESS_TOKEN?: string
  /** Secrets for "Sign in with Google" (all optional; login is enabled only when all are set). */
  GOOGLE_CLIENT_ID?: string
  GOOGLE_CLIENT_SECRET?: string
  /** ≥32 random chars; signs the session cookie with HMAC-SHA256. Rotating it logs everyone out. */
  SESSION_SECRET?: string
  /** Comma-separated list of Google emails allowed into the admin. */
  ALLOWED_ADMIN_EMAIL?: string
  ASSETS?: Fetcher
  PUBLIC_RATE_LIMIT?: RateLimiter
  ADMIN_RATE_LIMIT?: RateLimiter
}

export type AppEnv = { Bindings: Env }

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
