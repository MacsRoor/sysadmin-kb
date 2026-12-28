import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import app from '../src/index'
import type { Env } from '../src/types'
import { call, createTestEnv, entryBody, signIn } from './helpers'

let env: Env
let dispose: () => Promise<void>
type Who = { cookie: string; id: number; email: string; sessionId: number }
let owner: Who

beforeAll(async () => {
  ({ env, dispose } = await createTestEnv())
  owner = await signIn(env, 'super_admin', 'owner@example.com')
}, 60_000)
afterAll(async () => dispose?.())

const as = (who: Who, path: string, method = 'GET', body?: unknown) => call(env, path, { method, body, cookie: who.cookie })
const alive = async (who: Who) => (await as(who, '/api/auth/me')).status === 200
const one = <T>(sql: string, ...params: unknown[]) => env.DB.prepare(sql).bind(...params).first<T>()

describe('Joiner: invite-only accounts', () => {
  it('super_admin invites by email + role; duplicates are 409; bad input 400; audit has no PII', async () => {
    const res = await as(owner, '/api/users', 'POST', { email: 'New.Writer@Example.com', role: 'author', displayName: 'Нова авторка' })
    expect(res.status).toBe(201)
    expect(res.body.data.user).toMatchObject({ email: 'new.writer@example.com', role: 'author', status: 'active', lastLoginAt: null })
    expect(res.body.data.email).toEqual({ status: 'disabled' }) // no MAILTRAP_API_TOKEN in tests: created, no mail
    expect((await as(owner, '/api/users', 'POST', { email: 'new.writer@example.com', role: 'editor' })).status).toBe(409)
    for (const body of [{ email: 'not-an-email', role: 'author' }, { email: 'a@b.cd', role: 'root' }, { email: 'a@b.cd', role: 'author', status: 'blocked' }, {}]) {
      expect((await as(owner, '/api/users', 'POST', body)).status, JSON.stringify(body)).toBe(400)
    }
    const audit = await one<{ meta: string; target_id: string }>("SELECT meta, target_id FROM audit_logs WHERE action = 'user.invite' ORDER BY id DESC")
    expect(audit?.target_id).toBe(String(res.body.data.user.id))
    expect(audit?.meta).not.toMatch(/@|Нова/)
    const list = await as(owner, '/api/users')
    expect(list.body.data.items.map((u: { email: string }) => u.email)).toContain('new.writer@example.com')
  })
})

describe('Mover: role change revokes every session at once', () => {
  it('editor → author: old sessions die on the next request; the new role applies on next login', async () => {
    const user = await signIn(env, 'editor')
    const laptop = await signIn(env, 'viewer') // unrelated user keeps working
    expect(await alive(user)).toBe(true)
    const res = await as(owner, `/api/users/${user.id}/role`, 'PUT', { role: 'author' })
    expect(res.body.data).toMatchObject({ role: 'author' })
    expect(res.body.data.permissions).not.toContain('entry.publish')
    expect(await alive(user)).toBe(false)
    expect(await alive(laptop)).toBe(true)
    expect((await one<{ role: string }>('SELECT role FROM users WHERE id = ?', user.id))?.role).toBe('author')
    const audit = await one<{ meta: string }>("SELECT meta FROM audit_logs WHERE action = 'user.role' AND target_id = ?", String(user.id))
    expect(JSON.parse(audit!.meta)).toEqual({ from: 'editor', to: 'author' })
  })

  it('even without revocation the role is re-read per request (no stale privileges in a cookie)', async () => {
    const user = await signIn(env, 'editor')
    await env.DB.prepare("UPDATE users SET role = 'viewer' WHERE id = ?").bind(user.id).run() // direct DB change
    expect((await as(user, '/api/admin/entries')).status).toBe(403)
  })

  it('self role change is refused; unknown user 404; strict body', async () => {
    expect((await as(owner, `/api/users/${owner.id}/role`, 'PUT', { role: 'editor' })).status).toBe(409)
    expect((await as(owner, '/api/users/999999/role', 'PUT', { role: 'editor' })).status).toBe(404)
    expect((await as(owner, '/api/users/abc/role', 'PUT', { role: 'editor' })).status).toBe(404)
    const user = await signIn(env, 'author')
    expect((await as(owner, `/api/users/${user.id}/role`, 'PUT', { role: 'editor', status: 'active' })).status).toBe(400)
  })
})

describe('Leaver: block / unblock', () => {
  it('block disables login and kills sessions instantly; unblock restores the same role', async () => {
    const user = await signIn(env, 'author')
    expect(await alive(user)).toBe(true)
    expect((await as(owner, `/api/users/${user.id}/status`, 'PUT', { status: 'blocked' })).body.data.status).toBe('blocked')
    expect(await alive(user)).toBe(false)
    // a session created somehow after the block is still refused (status is checked on every request)
    const { createSession } = await import('../src/db/sessions')
    const late = await createSession(env.DB, user.id, 'x')
    expect((await call(env, '/api/auth/me', { cookie: late.token })).status).toBe(401)
    expect((await as(owner, `/api/users/${user.id}/status`, 'PUT', { status: 'active' })).body.data.status).toBe('active')
    expect((await one<{ role: string; status: string }>('SELECT role, status FROM users WHERE id = ?', user.id))).toEqual({ role: 'author', status: 'active' })
    expect((await call(env, '/api/auth/me', { cookie: late.token })).status).toBe(401) // revoked by the unblock as well
  })

  it('super_admin can force-revoke all sessions of a user', async () => {
    const user = await signIn(env, 'editor')
    expect((await as(owner, `/api/users/${user.id}/sessions`, 'DELETE')).status).toBe(200)
    expect(await alive(user)).toBe(false)
    expect((await one<{ status: string }>('SELECT status FROM users WHERE id = ?', user.id))?.status).toBe('active')
  })
})

describe('last active super_admin guard', () => {
  let solo: { env: Env; dispose: () => Promise<void> }
  let only: Who
  beforeAll(async () => {
    solo = await createTestEnv({ owner: false })
    only = await signIn(solo.env, 'super_admin', 'only@example.com')
  }, 60_000)
  afterAll(async () => solo?.dispose())
  const asOnly = (path: string, method: string, body?: unknown) => call(solo.env, path, { method, body, cookie: only.cookie })

  it('the last owner cannot demote, block or anonymize themselves through the API', async () => {
    expect((await asOnly(`/api/users/${only.id}/role`, 'PUT', { role: 'editor' })).status).toBe(409)
    expect((await asOnly(`/api/users/${only.id}/status`, 'PUT', { status: 'blocked' })).status).toBe(409)
    expect((await asOnly(`/api/users/${only.id}/anonymize`, 'POST')).status).toBe(409)
    const row = await solo.env.DB.prepare('SELECT role, status FROM users WHERE id = ?').bind(only.id).first()
    expect(row).toEqual({ role: 'super_admin', status: 'active' })
    expect((await call(solo.env, '/api/auth/me', { cookie: only.cookie })).status).toBe(200) // sessions untouched
  })

  it('the guard lives in the UPDATE itself: the last active super_admin survives any direct change (race-safe)', async () => {
    const { LastOwnerError, anonymizeUser, setUserRole, setUserStatus } = await import('../src/db/users')
    await expect(setUserRole(solo.env.DB, only.id, 'editor')).rejects.toBeInstanceOf(LastOwnerError)
    await expect(setUserStatus(solo.env.DB, only.id, 'blocked')).rejects.toBeInstanceOf(LastOwnerError)
    await expect(anonymizeUser(solo.env.DB, only.id)).rejects.toBeInstanceOf(LastOwnerError)
    const row = await solo.env.DB.prepare('SELECT role, status FROM users WHERE id = ?').bind(only.id).first()
    expect(row).toEqual({ role: 'super_admin', status: 'active' })
  })

  it('with a second owner, either can demote the other — but never the last one standing', async () => {
    const second = await signIn(solo.env, 'editor', 'second@example.com')
    expect((await asOnly(`/api/users/${second.id}/role`, 'PUT', { role: 'super_admin' })).status).toBe(200)
    const { createSession } = await import('../src/db/sessions')
    const relogged = await createSession(solo.env.DB, second.id, 'vitest') // a role change ends the user's sessions
    const asSecond = (path: string, method: string, body?: unknown) => call(solo.env, path, { method, body, cookie: relogged.token })
    expect((await asSecond(`/api/users/${only.id}/role`, 'PUT', { role: 'editor' })).status).toBe(200)
    const { LastOwnerError, setUserStatus } = await import('../src/db/users')
    await expect(setUserStatus(solo.env.DB, second.id, 'blocked')).rejects.toBeInstanceOf(LastOwnerError) // now the last one
  })
})

describe('Anonymization', () => {
  it('wipes PII, kills sessions, keeps audit rows and published articles intact', async () => {
    const leaver = await signIn(env, 'author', 'leaver@example.com')
    await env.DB.prepare("UPDATE users SET display_name = 'Олена Тестова' WHERE id = ?").bind(leaver.id).run()
    await as(leaver, '/api/admin/entries', 'POST', entryBody('qa-anon-article'))
    await as(owner, '/api/admin/entries/qa-anon-article/transition', 'POST', { to: 'published' })
    const auditBefore = (await one<{ n: number }>('SELECT COUNT(*) AS n FROM audit_logs WHERE actor_id = ?', leaver.id))!.n
    expect(auditBefore).toBeGreaterThan(0)

    expect((await as(owner, `/api/users/${leaver.id}/anonymize`, 'POST')).body.data).toMatchObject({ status: 'anonymized' })
    const row = await one<Record<string, unknown>>('SELECT email, display_name, status, last_login_at FROM users WHERE id = ?', leaver.id)
    expect(row).toEqual({ email: `anonymized-${leaver.id}@users.invalid`, display_name: '', status: 'anonymized', last_login_at: null })
    expect(await alive(leaver)).toBe(false)
    expect((await one<{ n: number }>('SELECT COUNT(*) AS n FROM audit_logs WHERE actor_id = ?', leaver.id))!.n).toBe(auditBefore)
    expect((await call(env, '/api/entries/qa-anon-article')).status).toBe(200)
    const cms = await as(owner, '/api/admin/entries/qa-anon-article')
    expect(cms.body.data).toMatchObject({ authorId: leaver.id, authorName: 'Анонімізований користувач' })
    expect(JSON.stringify(cms.body)).not.toMatch(/leaver@|Олена/)
    // gone for good: not in the list as a person, can't be re-activated, and the old email isn't reserved
    expect((await as(owner, `/api/users/${leaver.id}/status`, 'PUT', { status: 'active' })).status).toBe(404)
    expect((await as(owner, '/api/users', 'POST', { email: 'leaver@example.com', role: 'viewer' })).status).toBe(201)
  })
})

describe('audit_logs is append-only', () => {
  it('UPDATE and DELETE are aborted by triggers', async () => {
    await expect(env.DB.prepare("UPDATE audit_logs SET action = 'x'").run()).rejects.toThrow(/append-only|abort/i)
    await expect(env.DB.prepare('DELETE FROM audit_logs').run()).rejects.toThrow(/append-only|abort/i)
    expect((await one<{ n: number }>('SELECT COUNT(*) AS n FROM audit_logs'))!.n).toBeGreaterThan(0)
  })

  it('GET /api/audit: super_admin only, filters, cursor pagination', async () => {
    const all = await as(owner, '/api/audit?limit=3')
    expect(all.status).toBe(200)
    expect(all.body.data.items).toHaveLength(3)
    expect(all.body.meta.hasMore).toBe(true)
    const next = await as(owner, `/api/audit?limit=3&before=${all.body.meta.next}`)
    expect(next.body.data.items[0].id).toBeLessThan(all.body.data.items[2].id)
    const roles = await as(owner, '/api/audit?action=user.role')
    expect(roles.body.data.items.every((e: { action: string }) => e.action === 'user.role')).toBe(true)
    const byTarget = await as(owner, '/api/audit?target_type=entry&target_id=nope')
    expect(byTarget.body.data.items).toEqual([])
    expect((await as(owner, '/api/audit?action=DROP%20TABLE')).status).toBe(400)
    expect((await as(owner, '/api/audit?limit=1000')).status).toBe(400)
    const editor = await signIn(env, 'editor')
    expect((await as(editor, '/api/audit')).status).toBe(403)
  })
})

describe('«Мої сесії»', () => {
  it('lists only own live sessions with a short device label, marks the current one', async () => {
    const me = await signIn(env, 'author')
    const { createSession } = await import('../src/db/sessions')
    await createSession(env.DB, me.id, 'Mozilla/5.0 (Linux; Android 14) Firefox/133.0')
    const res = await as(me, '/api/sessions')
    expect(res.body.data.items).toHaveLength(2)
    expect(res.body.data.items.find((s: { current: boolean }) => s.current).id).toBe(me.sessionId)
    expect(res.body.data.items.map((s: { userAgent: string }) => s.userAgent).sort()).toEqual(['Chrome 131 · Windows', 'Firefox 133 · Android'])
    expect(JSON.stringify(res.body)).not.toMatch(/token|hash/i)
  })

  it('another user’s session id is 404 (BOLA); own other sessions can be ended; "end all others" keeps this one', async () => {
    const me = await signIn(env, 'author')
    const other = await signIn(env, 'author')
    expect((await as(me, `/api/sessions/${other.sessionId}`, 'DELETE')).status).toBe(404)
    expect(await alive(other)).toBe(true)
    const { createSession } = await import('../src/db/sessions')
    const phone = await createSession(env.DB, me.id, 'phone')
    const tablet = await createSession(env.DB, me.id, 'tablet')
    expect((await as(me, `/api/sessions/${phone.id}`, 'DELETE')).body.data).toMatchObject({ revoked: true, current: false })
    expect((await call(env, '/api/auth/me', { cookie: phone.token })).status).toBe(401)
    expect((await as(me, '/api/sessions', 'DELETE')).body.data.revoked).toBe(1)
    expect((await call(env, '/api/auth/me', { cookie: tablet.token })).status).toBe(401)
    expect(await alive(me)).toBe(true)
    expect((await as(me, `/api/sessions/${phone.id}`, 'DELETE')).status).toBe(404) // already ended
  })

  it('cross-origin DELETE with a cookie is refused (CSRF)', async () => {
    const me = await signIn(env, 'viewer')
    const res = await call(env, '/api/sessions', { method: 'DELETE', cookie: me.cookie, origin: 'https://evil.example' })
    expect(res.status).toBe(403)
  })
})

describe('private responses are never cacheable', () => {
  it.each([
    ['/api/admin/session'], ['/api/admin/entries'], ['/api/users'], ['/api/sessions'], ['/api/audit'], ['/api/auth/status'], ['/api/auth/me'],
  ])('%s → private, no-store (also on 401 / 403), with CSP and nosniff', async (path) => {
    const viewer = await signIn(env, 'viewer')
    for (const res of [
      await app.request(`https://opornyk.pp.ua${path}`, {}, env),
      await call(env, path, { cookie: viewer.cookie }),
      await call(env, path, { cookie: owner.cookie }),
    ]) {
      expect(res.headers.get('cache-control'), path).toBe('private, no-store')
      expect(res.headers.get('content-security-policy')).toContain("default-src 'none'")
      expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    }
    const https = await app.request(`https://opornyk.pp.ua${path}`, {}, env)
    expect(https.headers.get('strict-transport-security')).toMatch(/max-age=/)
  })

  it('public reads stay publicly cacheable', async () => {
    expect((await call(env, '/api/meta')).headers.get('cache-control')).toMatch(/^public/)
  })
})
