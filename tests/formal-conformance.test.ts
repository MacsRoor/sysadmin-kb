// Conformance bridge: formal/spec-matrix.json is what the Lean model (formal/OpornykSpec.lean) decides; CI proves the
// model and checks that `lake exe export-spec` prints exactly this file. Here every row is compared with the REAL code
// (functions, constants, D1 triggers and SQL guards, HTTP headers), so the proofs are about the code that ships.
// Needs no Lean installation.
import { readFileSync, readdirSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import app from '../src/index'
import { ENTRY_STATUSES, PERMISSIONS, ROLES, can, canOnEntry, type Actor, type EntryRef } from '../src/rbac'
import { LastOwnerError, anonymizeUser, setUserRole, setUserStatus } from '../src/db/users'
import { MAILTRAP_ENDPOINTS, mailtrapEndpoint } from '../src/mail/mailtrap'
import { DAILY_LIMIT, HOURLY_LIMIT, USER_COOLDOWN_SECONDS } from '../src/mail/throttle'
import { inviteEmail } from '../src/mail/invite'
import { PRIVATE_PREFIXES } from '../src/http'
import { ADMIN_URL, SITE_ORIGIN } from '../src/site'
import type { Env } from '../src/types'
import { createTestEnv } from './helpers'

type Row = Record<string, string | boolean | number | null | string[]>
interface Spec {
  domain: string; siteOrigin: string; adminUrl: string; roles: string[]; permissions: string[]
  rbac: { role: string; permission: string; owner: boolean; other: boolean }[]
  criticalActions: { action: string; permission: string; roles: string[] }[]
  lastSuperAdmin: { mutation: string; role: string; status: string; anotherOwner: boolean; accepted: boolean }[]
  cmsPublicVisibility: { status: string; inTrash: boolean; visible: boolean }[]
  swCachePolicy: { route: string; sensitive: boolean; serverCacheControl: string; swClass: string; cacheControl: string; cacheable: boolean }[]
  auditLog: { op: string; allowed: boolean }[]
  mailtrap: { regions: { region: string; endpoint: string | null }[]; perUserCooldownSeconds: number; perHour: number; perDay: number
    providerHourlyLimit: number; providerDailyLimit: number; providerMonthlyLimit: number }
  invite: { href: string; trackingPixel: boolean; redirect: boolean }
}

const SPEC_FILE = new URL('../formal/spec-matrix.json', import.meta.url)
const raw = readFileSync(SPEC_FILE, 'utf8')
const spec = JSON.parse(raw) as Spec
const ORIGIN = 'https://opornyk.fyi'

const actor = (role: string): Actor => ({ userId: 1, role, sessionId: 1, email: 'conformance@example.test' })
const entry = (authorId: number, status: EntryRef['status'] = 'draft', deletedAt: string | null = null): EntryRef => ({ authorId, status, deletedAt })
const keyOf = (row: object) => JSON.stringify(row)

describe('formal model: the Lean sources and the matrix file', () => {
  const lean = readFileSync(new URL('../formal/OpornykSpec.lean', import.meta.url), 'utf8')
  const code = lean.replace(/\/-[\s\S]*?-\//g, '').replace(/--.*$/gm, '')

  it('OpornykSpec.lean has no unproved goals, home-made axioms or compiled-code evaluation', () => {
    expect(code).toMatch(/\btheorem\b/)
    for (const marker of [/\bsorry\b/, /\badmit\b/, /\bnative_decide\b/, /\baxiom\b/, /\bunsafe\b/, /implemented_by/, /\bextern\b/]) {
      expect(code, String(marker)).not.toMatch(marker)
    }
  })

  it('formal/ imports nothing outside core Lean (no Mathlib) and is pinned to Lean v4.36.0', () => {
    for (const file of readdirSync(new URL('../formal/', import.meta.url)).filter((f) => f.endsWith('.lean'))) {
      const imports = readFileSync(new URL(`../formal/${file}`, import.meta.url), 'utf8').match(/^import\s+\S+/gm) ?? []
      for (const line of imports) expect(line, file).toBe('import OpornykSpec')
    }
    expect(readFileSync(new URL('../formal/lean-toolchain', import.meta.url), 'utf8').trim()).toBe('leanprover/lean4:v4.36.0')
    expect(readFileSync(new URL('../formal/lakefile.toml', import.meta.url), 'utf8')).not.toMatch(/\[\[require\]\]/)
  })

  it('the matrix file is LF-only, ends with one newline and has no duplicate rows', () => {
    expect(raw).not.toContain('\r')
    expect(raw.endsWith('}\n') && !raw.endsWith('\n\n')).toBe(true)
    for (const table of ['rbac', 'lastSuperAdmin', 'cmsPublicVisibility', 'swCachePolicy', 'auditLog'] as const) {
      const rows = (spec[table] as object[]).map(keyOf)
      expect(new Set(rows).size, table).toBe(rows.length)
    }
  })
})

describe('conformance: domain and invite link', () => {
  it('domain, origin and admin URL equal src/site.ts', () => {
    expect(spec.domain).toBe('opornyk.fyi')
    expect(SITE_ORIGIN).toBe(spec.siteOrigin)
    expect(new URL(SITE_ORIGIN).host).toBe(spec.domain)
    expect(ADMIN_URL).toBe(spec.adminUrl)
    expect(spec.adminUrl).toBe(`${spec.siteOrigin}/admin`)
  })

  it.each(ROLES)('invite mail (%s): the only link is the admin URL itself, no tracking pixel, no redirect', (role) => {
    const { html, text } = inviteEmail({ role, displayName: 'Олена' })
    const links = [...html.matchAll(/<a\b[^>]*\bhref="([^"]*)"/gi)].map((m) => m[1])
    expect(links.filter((href) => /^https?:/i.test(href))).toEqual([spec.invite.href])
    expect(spec.invite).toEqual({ href: spec.adminUrl, trackingPixel: false, redirect: false })
    expect(html).not.toMatch(/<img\b|<iframe\b|<script\b|background=|url\(/i)
    expect(html).not.toMatch(/redirect|[?&](url|to|next|u)=/i)
    expect(text).toContain(spec.adminUrl)
  })
})

describe('conformance: RBAC (src/rbac.ts)', () => {
  it('roles and permissions are exactly the model\'s, in the same order', () => {
    expect([...ROLES]).toEqual(spec.roles)
    expect([...PERMISSIONS]).toEqual(spec.permissions)
  })

  it('the table is complete: anonymous + 5 roles + an unknown role, × 22 permissions', () => {
    expect(spec.rbac).toHaveLength((ROLES.length + 2) * PERMISSIONS.length)
    const subjects = new Set(spec.rbac.map((r) => r.role))
    expect([...subjects]).toEqual(['anonymous', ...ROLES, 'root'])
  })

  it('every (role, permission) cell matches can() for an own resource and for someone else\'s', () => {
    const mismatches = spec.rbac.filter((row) => {
      const who = row.role === 'anonymous' ? null : actor(row.role)
      return can(who, row.permission, entry(1)) !== row.owner || can(who, row.permission, entry(2)) !== row.other
    })
    expect(mismatches).toEqual([])
  })

  it('unknown permission strings are denied for every subject (deny by default)', () => {
    for (const role of [null, ...ROLES, 'root', ''] as const) {
      for (const permission of ['users.manage ', 'USERS.MANAGE', 'entry.*', 'admin', '']) {
        expect(can(role === null ? null : actor(role), permission, entry(1))).toBe(false)
      }
    }
  })

  it('critical actions: only super_admin, and the routes really check those permissions', () => {
    for (const row of spec.criticalActions) {
      expect(row.roles, row.action).toEqual(['super_admin'])
      expect(ROLES.filter((role) => can(actor(role), row.permission, entry(1))), row.action).toEqual(row.roles)
    }
    const users = readFileSync(new URL('../src/routes/users.ts', import.meta.url), 'utf8')
    const sessions = readFileSync(new URL('../src/routes/sessions.ts', import.meta.url), 'utf8')
    expect(users).toContain("userRoutes.use('*', requirePermission('users.manage'))")
    expect(sessions).toContain("auditRoutes.use('*', requirePermission('audit.read'))")
    const byAction = Object.fromEntries(spec.criticalActions.map((r) => [r.action, r.permission]))
    expect(byAction).toMatchObject({ resend_invite: 'users.manage', invite_user: 'users.manage', read_audit: 'audit.read', purge_entry: 'entry.purge', change_entry_author: 'entry.author.change' })
    for (const role of ROLES) {
      const sa = role === 'super_admin'
      expect(canOnEntry(actor(role), 'purge', entry(1, 'draft', '2026-01-01T00:00:00Z'))).toBe(sa)
      expect(canOnEntry(actor(role), 'change_author', entry(1))).toBe(sa)
    }
  })
})

describe('conformance: public visibility, last super_admin, SW caching, audit log (real D1)', () => {
  let main: Awaited<ReturnType<typeof createTestEnv>>
  let empty: Awaited<ReturnType<typeof createTestEnv>>

  // Two local D1 proxies: under a parallel full run their start-up can exceed the default 10 s hook budget.
  beforeAll(async () => {
    ;[main, empty] = await Promise.all([createTestEnv(), createTestEnv({ owner: false })])
  }, 60_000)
  afterAll(async () => {
    await Promise.all([main?.dispose(), empty?.dispose()])
  })

  it('CMS: an entry is public on every surface iff status = published and not in the trash (all 8 cells)', async () => {
    // SSR pages render into the real app shell (the ASSETS binding serves it in production).
    const shell = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8')
    const ASSETS = { fetch: async (req: Request) => new URL(req.url).pathname === '/' ? new Response(shell, { headers: { 'Content-Type': 'text/html' } }) : new Response('', { status: 404 }) } as unknown as Fetcher
    const env: Env = { ...main.env, ASSETS }
    expect(spec.cmsPublicVisibility).toHaveLength(ENTRY_STATUSES.length * 2)
    const cell = (row: Spec['cmsPublicVisibility'][number]) => `${row.status.replace('_', '')}${row.inTrash ? 'trash' : 'live'}`
    // Raw SQL skips the admin routes' edge-cache purge, so all cells are written before any public page is read.
    for (const row of spec.cmsPublicVisibility) {
      await env.DB.prepare(`INSERT INTO entries (slug, section_id, kind, title, summary, body, status, deleted_at) VALUES (?, 'linux', 'article', ?, '', '', ?, ?)`)
        .bind(`formal-${cell(row)}`, `Formal formalprobe${cell(row)}`, row.status, row.inTrash ? '2026-01-01T00:00:00Z' : null).run()
    }
    const sitemap = await (await app.request('/sitemap.xml', {}, env)).text()
    for (const row of spec.cmsPublicVisibility) {
      const slug = `formal-${cell(row)}`
      const word = `formalprobe${cell(row)}`
      const item = await app.request(`/api/entries/${slug}`, {}, env)
      const search = (await (await app.request(`/api/entries?q=${word}`, {}, env)).json()) as { data: { slug: string }[] }
      const page = await app.request(`/entry/${slug}`, {}, env)
      const seen = {
        apiEntry: item.status === 200,
        search: search.data.some((e) => e.slug === slug),
        ssrEntry: page.status === 200,
        sitemap: sitemap.includes(`/entry/${slug}<`),
      }
      expect(seen, slug).toEqual({ apiEntry: row.visible, search: row.visible, ssrEntry: row.visible, sitemap: row.visible })
    }
  })

  it('last super_admin: every (mutation, target, another owner) decision equals the SQL guard (240 cells)', async () => {
    expect(spec.lastSuperAdmin).toHaveLength(8 * 5 * 3 * 2)
    const db = empty.env.DB
    const mismatches: string[] = []
    for (const row of spec.lastSuperAdmin) {
      await db.prepare('DELETE FROM users').run()
      const target = await db.prepare('INSERT INTO users (email, role, status) VALUES (?, ?, ?) RETURNING id')
        .bind('target@example.test', row.role, row.status).first<{ id: number }>()
      if (row.anotherOwner) await db.prepare("INSERT INTO users (email, role, status) VALUES ('other@example.test', 'super_admin', 'active')").run()
      const id = target!.id
      const [kind, value] = row.mutation.split(':')
      const run = kind === 'setRole' ? setUserRole(db, id, value as (typeof ROLES)[number])
        : kind === 'setStatus' ? setUserStatus(db, id, value as 'active' | 'blocked')
          : anonymizeUser(db, id)
      const accepted = await run.then(() => true, (error) => {
        if (error instanceof LastOwnerError) return false
        throw error
      })
      const after = await db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'super_admin' AND status = 'active'").first<{ n: number }>()
      const hadOwner = row.anotherOwner || (row.role === 'super_admin' && row.status === 'active')
      if (accepted !== row.accepted || (hadOwner && after!.n < 1)) mismatches.push(keyOf(row))
    }
    expect(mismatches).toEqual([])
  }, 120_000)

  it('SW + HTTP: every (route, Cache-Control) cell matches classifyRequest / isCacheableResponse and the real header', async () => {
    // @ts-expect-error plain JS module without types
    const { classifyRequest, isCacheableResponse } = await import('../public/js/sw-policy.js')
    const routes = [...new Set(spec.swCachePolicy.map((r) => r.route))]
    expect(spec.swCachePolicy).toHaveLength(routes.length * 4)
    for (const prefix of PRIVATE_PREFIXES) expect(routes.some((r) => r === prefix || r.startsWith(`${prefix}/`)), prefix).toBe(true)
    expect(routes).toContain('/api/health')
    for (const row of spec.swCachePolicy) {
      const isPrivate = PRIVATE_PREFIXES.some((p) => row.route === p || row.route.startsWith(`${p}/`))
      expect(row.sensitive, row.route).toBe(isPrivate || row.route === '/api/health')
      const swClass = classifyRequest({ method: 'GET', url: `${ORIGIN}${row.route}`, headers: {}, mode: 'cors' }, ORIGIN)
      const headers = row.cacheControl ? { 'cache-control': row.cacheControl } : {}
      const stored = swClass === 'api' && isCacheableResponse({ status: 200, type: 'basic', headers })
      expect({ route: row.route, cc: row.cacheControl, swClass, stored }).toEqual({ route: row.route, cc: row.cacheControl, swClass: row.swClass, stored: row.cacheable })
    }
    for (const route of routes) {
      const expected = spec.swCachePolicy.find((r) => r.route === route)!.serverCacheControl
      const response = await app.request(`${ORIGIN}${route}`, {}, main.env)
      expect({ route, header: response.headers.get('Cache-Control') }).toEqual({ route, header: expected })
    }
  })

  it('audit log: update / delete / id reuse are refused by the D1 triggers; earlier rows survive unchanged', async () => {
    const db = main.env.DB
    const insert = (id: number, action: string, verb = 'INSERT') =>
      db.prepare(`${verb} INTO audit_logs (id, actor_role, action) VALUES (?, 'super_admin', ?)`).bind(id, action).run()
    await insert(1, 'user.invite')
    const before = await db.prepare('SELECT * FROM audit_logs WHERE id = 1').first()
    const outcome = async (op: () => Promise<unknown>) => op().then(() => true, () => false)
    const real: Record<string, boolean> = {
      insert_new_id: await outcome(() => insert(2, 'user.role_change')),
      insert_existing_id: (await outcome(() => insert(1, 'user.role_change'))) || (await outcome(() => insert(1, 'user.role_change', 'INSERT OR REPLACE'))),
      update: await outcome(() => db.prepare("UPDATE audit_logs SET action = 'tampered' WHERE id = 1").run()),
      delete: await outcome(() => db.prepare('DELETE FROM audit_logs WHERE id = 1').run()),
    }
    expect(real).toEqual(Object.fromEntries(spec.auditLog.map((r) => [r.op, r.allowed])))
    expect(await db.prepare('SELECT * FROM audit_logs WHERE id = 1').first()).toEqual(before)
    const migrations = readdirSync(new URL('../migrations/', import.meta.url)).map((f) => readFileSync(new URL(`../migrations/${f}`, import.meta.url), 'utf8')).join('\n')
    for (const trigger of ['audit_logs_no_update', 'audit_logs_no_delete', 'audit_logs_no_replace']) expect(migrations).toContain(`CREATE TRIGGER IF NOT EXISTS ${trigger}`)
  })
})

describe('conformance: Mailtrap allow-list and quotas', () => {
  it('every region sample maps to the same endpoint (or none) as mailtrapEndpoint()', () => {
    for (const { region, endpoint } of spec.mailtrap.regions) {
      expect({ region, endpoint: mailtrapEndpoint({ MAILTRAP_REGION: region } as Env) }).toEqual({ region, endpoint })
    }
    const allowed = new Set<string>(Object.values(MAILTRAP_ENDPOINTS))
    for (const { endpoint } of spec.mailtrap.regions) if (endpoint !== null) expect(allowed.has(endpoint)).toBe(true)
    expect(mailtrapEndpoint({} as Env)).toBe(MAILTRAP_ENDPOINTS.global)
  })

  it('throttle limits equal the model; the model proves they fit Mailtrap Free (150/h, 150/day, 4 000/month)', () => {
    expect({ cooldown: USER_COOLDOWN_SECONDS, perHour: HOURLY_LIMIT, perDay: DAILY_LIMIT })
      .toEqual({ cooldown: spec.mailtrap.perUserCooldownSeconds, perHour: spec.mailtrap.perHour, perDay: spec.mailtrap.perDay })
    expect({ hour: spec.mailtrap.providerHourlyLimit, day: spec.mailtrap.providerDailyLimit, month: spec.mailtrap.providerMonthlyLimit })
      .toEqual({ hour: 150, day: 150, month: 4000 })
    expect(HOURLY_LIMIT).toBeLessThan(spec.mailtrap.providerHourlyLimit)
    expect(DAILY_LIMIT).toBeLessThan(spec.mailtrap.providerDailyLimit)
    expect(DAILY_LIMIT * 31).toBeLessThanOrEqual(spec.mailtrap.providerMonthlyLimit)
  })
})
