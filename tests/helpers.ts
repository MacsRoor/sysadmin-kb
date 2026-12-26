import { readFile, readdir } from 'node:fs/promises'
import { getPlatformProxy } from 'wrangler'
import app from '../src/index'
import { SESSION_COOKIE } from '../src/auth/session'
import { createSession } from '../src/db/sessions'
import { createUser } from '../src/db/users'
import type { Role } from '../src/rbac'
import type { Env } from '../src/types'
import { loadSeed, toStatements } from '../seed/build.mjs'

export const TOKEN = 'test-admin-token-0123456789'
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

/** Fresh in-memory local D1 with the real migrations + seed applied. */
export async function createTestEnv() {
  const proxy = await getPlatformProxy<Env>({ configPath: 'wrangler.jsonc', persist: false })
  const db = proxy.env.DB
  await db.batch((await migrationStatements()).map((statement) => db.prepare(statement)))
  const seed = toStatements(await loadSeed())
  for (let i = 0; i < seed.length; i += 50) {
    await db.batch(seed.slice(i, i + 50).map((statement) => db.prepare(statement)))
  }
  const env: Env = { DB: db, APP_ACCESS_TOKEN: TOKEN }
  return { env, dispose: () => proxy.dispose() }
}

export interface ApiResult {
  status: number
  headers: Headers
  body: { success: boolean; data?: any; meta?: any; error?: string }
}

export interface CallInit {
  method?: string
  body?: unknown
  token?: string | null
  /** Session cookie value (from `signIn`). */
  cookie?: string | null
  /** Origin header; defaults to ours for cookie requests. Pass null to omit, or another origin for CSRF tests. */
  origin?: string | null
}

export async function call(env: Env, path: string, init: CallInit = {}): Promise<ApiResult> {
  const headers: Record<string, string> = {}
  if (init.token) headers.Authorization = `Bearer ${init.token}`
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
