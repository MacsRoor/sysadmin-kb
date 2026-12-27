import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Env } from '../src/types'
import { loadSeed, toStatements } from '../seed/build.mjs'
import { OWNER, call, createTestEnv } from './helpers'

let env: Env
let dispose: () => Promise<void>

beforeAll(async () => {
  ({ env, dispose } = await createTestEnv())
}, 60_000)
afterAll(async () => dispose?.())

async function runSeed() {
  const seed = toStatements(await loadSeed())
  for (let i = 0; i < seed.length; i += 50) await env.DB.batch(seed.slice(i, i + 50).map((s: string) => env.DB.prepare(s)))
}

describe('seed re-run refreshes content of never-edited seed entries only', () => {
  it('brings an outdated, unedited entry (body + steps) up to date without touching timestamps', async () => {
    await env.DB.batch([
      env.DB.prepare("UPDATE entries SET body = 'old body' WHERE slug = 'runbook-ssh-unreachable'"),
      env.DB.prepare("UPDATE runbook_steps SET command = 'ping -c 3 HOST' WHERE position = 1 AND entry_id = (SELECT id FROM entries WHERE slug = 'runbook-ssh-unreachable')"),
    ])
    const before = await env.DB.prepare("SELECT created_at, updated_at FROM entries WHERE slug = 'runbook-ssh-unreachable'").first<{ created_at: string; updated_at: string }>()
    await runSeed()
    const entry = (await call(env, '/api/entries/runbook-ssh-unreachable?fresh=1')).body.data
    expect(entry.body).toContain('панелі змінних')
    expect(entry.body).not.toBe('old body')
    expect(entry.steps[0].command).toContain('{{host|server.example.com}}')
    const after = await env.DB.prepare("SELECT created_at, updated_at FROM entries WHERE slug = 'runbook-ssh-unreachable'").first()
    expect(after).toEqual(before)
    // FTS follows the refreshed body.
    expect((await call(env, '/api/entries?q=old%20body')).body.data).toEqual([])
  })

  it('never overwrites an entry edited in the admin UI', async () => {
    const original = (await call(env, '/api/entries/tls-cert-check')).body.data
    await env.DB.prepare("UPDATE entries SET created_at = '2026-01-01T00:00:00Z' WHERE slug = 'tls-cert-check'").run() // edited later than created
    const edited = { slug: original.slug, section: original.section, kind: original.kind, severity: original.severity, title: original.title, summary: original.summary, body: 'Моя версія без змінних', tags: original.tags, steps: [] }
    expect((await call(env, '/api/admin/entries/tls-cert-check', { method: 'PUT', body: edited, cookie: OWNER })).status).toBe(200)
    await runSeed()
    expect((await call(env, '/api/entries/tls-cert-check?fresh=1')).body.data.body).toBe('Моя версія без змінних')
  })

  it('a second run on up-to-date data changes nothing', async () => {
    const rows = await env.DB.prepare('SELECT slug, title, summary, body FROM entries ORDER BY slug').all()
    await runSeed()
    expect((await env.DB.prepare('SELECT slug, title, summary, body FROM entries ORDER BY slug').all()).results).toEqual(rows.results)
  })
})

describe('seed content would pass the admin API validation unchanged', () => {
  it('every seed entry parses with entryInputSchema and round-trips byte-for-byte', async () => {
    const { entryInputSchema } = await import('../src/schemas')
    const { entries } = await loadSeed()
    for (const e of entries) {
      const input = { slug: e.slug, section: e.section, kind: e.kind, severity: e.severity, title: e.title, summary: e.summary, body: e.body, tags: e.tags, steps: e.steps.map(({ title, details, command }: { title: string; details: string; command: string }) => ({ title, details, command })) }
      const parsed = entryInputSchema.safeParse(input)
      expect(parsed.success, `${e.slug}: ${parsed.success ? '' : parsed.error.issues[0]?.message}`).toBe(true)
      expect(parsed.data, e.slug).toEqual(input)
    }
  })
})
