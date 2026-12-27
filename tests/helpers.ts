import { readFile, readdir } from 'node:fs/promises'
import { getPlatformProxy } from 'wrangler'
import app from '../src/index'
import { SESSION_COOKIE } from '../src/auth/session'
import { createSession, createSessionStatement, hashToken } from '../src/db/sessions'
import { createUser } from '../src/db/users'
import type { Role } from '../src/rbac'
import type { Env } from '../src/types'
import { loadSeed, toStatements } from '../seed/build.mjs'

/**
 * Cookie of the owner every test env starts with (super_admin `owner@example.test`, a real D1 session): the
 * stand-in for "an authorized admin" now that the only credential is a session. 43 base64url chars like real ones.
 */
export const OWNER = 'test-owner-session-cookie-0123456789abcdefg'
export const OWNER_EMAIL = 'owner@example.test'
export const ORIGIN = 'http://localhost'

/** Every migration in order, split the same way wrangler would apply them. */
export async function migrationStatements(): Promise<string[]> {
  const dir = new URL('../migrations/', import.meta.url)
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()
  const statements: string[] = []
  for (const file of files) {
    const sql = await readFile(new URL(file, dir), 'utf8')
    statements.push(...sql.split(/;\s*\r?\n/).map((part) => part.replace(/^\s*--.*$/gm, '').trim()).filter(Boolean))
  }
  return statements
}

/**
 * Fresh in-memory local D1 with the real migrations + seed applied, plus (unless `owner: false`) the OWNER session.
 * Suites about the owner bootstrap / lock-out recovery need a DB without any super_admin: they pass `owner: false`.
 */
export async function createTestEnv({ owner: withOwner = true }: { owner?: boolean } = {}) {
  const proxy = await getPlatformProxy<Env>({ configPath: 'wrangler.jsonc', persist: false })
  const db = proxy.env.DB
  await db.batch((await migrationStatements()).map((statement) => db.prepare(statement)))
  const seed = toStatements(await loadSeed())
  for (let i = 0; i < seed.length; i += 50) {
    await db.batch(seed.slice(i, i + 50).map((statement) => db.prepare(statement)))
  }
  const owner = withOwner ? await createUser(db, { email: OWNER_EMAIL, role: 'super_admin' }) : null
  if (owner) await createSessionStatement(db, owner.id, await hashToken(OWNER), 'vitest', 'standard', Date.now()).statement.run()
  // Google "configured" (never called in tests) so the CMS API is open; break-glass tests set their own hash.
  const env: Env = { DB: db, GOOGLE_CLIENT_ID: 'test-client', GOOGLE_CLIENT_SECRET: 'test-secret' }
  return { env, ownerId: owner?.id ?? null, dispose: () => proxy.dispose() }
}

export interface ApiResult {
  status: number
  headers: Headers
  body: { success: boolean; data?: any; meta?: any; error?: string }
}

export interface CallInit {
  method?: string
  body?: unknown
  /** Session cookie value (from `signIn`). */
  cookie?: string | null
  /** Origin header; defaults to ours for cookie requests. Pass null to omit, or another origin for CSRF tests. */
  origin?: string | null
}

export async function call(env: Env, path: string, init: CallInit = {}): Promise<ApiResult> {
  const headers: Record<string, string> = {}
  if (init.cookie) headers.Cookie = `${SESSION_COOKIE}=${init.cookie}`
  const origin = init.origin === undefined ? (init.cookie ? ORIGIN : null) : init.origin
  if (origin) headers.Origin = origin
  if (init.body !== undefined) headers['Content-Type'] = 'application/json'
  const response = await app.request(path, {
    method: init.method ?? 'GET',
    headers,
    body: init.body === undefined ? undefined : typeof init.body === 'string' ? init.body : JSON.stringify(init.body),
  }, env)
  const text = await response.text()
  return { status: response.status, headers: response.headers, body: text ? JSON.parse(text) : {} }
}

let counter = 0

/** Raw headers authenticating as OWNER (for suites calling app.request directly). */
export const ownerHeaders = (): Record<string, string> => ({ Cookie: `${SESSION_COOKIE}=${OWNER}` })

/** Creates an active user with a live server session; returns its id and cookie token. */
export async function signIn(env: Env, role: Role, email = `${role}-${++counter}@example.com`): Promise<{ id: number; cookie: string; email: string; sessionId: number }> {
  const user = await createUser(env.DB, { email, role })
  const session = await createSession(env.DB, user.id, 'Mozilla/5.0 (Windows NT 10.0) Chrome/131.0 Safari/537.36')
  return { id: user.id, cookie: session.token, email: user.email, sessionId: session.id }
}

/** A valid entry body for the admin API. */
export function entryBody(slug: string, extra: Record<string, unknown> = {}) {
  return { slug, section: 'linux', kind: 'article', title: `Тестовий запис ${slug}`, summary: 'Опис', body: 'Текст', tags: ['qa-tag'], ...extra }
}
