import { readFile } from 'node:fs/promises'
import { getPlatformProxy } from 'wrangler'
import app from '../src/index'
import type { Env } from '../src/types'
import { loadSeed, toStatements } from '../seed/build.mjs'

export const TOKEN = 'test-admin-token-0123456789'

/** Fresh in-memory local D1 with the real migration + seed applied. */
export async function createTestEnv() {
  const proxy = await getPlatformProxy<Env>({ configPath: 'wrangler.jsonc', persist: false })
  const db = proxy.env.DB
  const migration = await readFile(new URL('../migrations/0001_initial.sql', import.meta.url), 'utf8')
  const ddl = migration
    .split(/;\s*\r?\n/)
    .map((part) => part.replace(/^\s*--.*$/gm, '').trim())
    .filter(Boolean)
  await db.batch(ddl.map((statement) => db.prepare(statement)))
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

export async function call(env: Env, path: string, init: { method?: string; body?: unknown; token?: string | null } = {}): Promise<ApiResult> {
  const headers: Record<string, string> = {}
  if (init.token) headers.Authorization = `Bearer ${init.token}`
  if (init.body !== undefined) headers['Content-Type'] = 'application/json'
  const response = await app.request(path, {
    method: init.method ?? 'GET',
    headers,
    body: init.body === undefined ? undefined : typeof init.body === 'string' ? init.body : JSON.stringify(init.body),
  }, env)
  return { status: response.status, headers: response.headers, body: await response.json() }
}
