import { Hono } from 'hono'
import { auditStatement, listAudit } from '../db/audit'
import { listActiveSessions, revokeSession, revokeUserSessionsStatement } from '../db/sessions'
import { jsonError, ok } from '../http'
import { requirePermission } from '../middleware/auth'
import { auditQuerySchema, firstIssue } from '../schemas'
import type { AppEnv } from '../types'
import { idParam } from './json-body'

/**
 * «Мої сесії». Only the caller's own sessions are visible or revocable: a foreign or unknown id is the same 404
 * (no BOLA, no enumeration). The break-glass token has no sessions of its own.
 */
export const sessionRoutes = new Hono<AppEnv>()
sessionRoutes.use('*', requirePermission('sessions.own'))

sessionRoutes.get('/', async (c) => {
  const actor = c.get('actor')
  if (actor.userId === null) return ok(c, { items: [], currentId: null })
  const items = await listActiveSessions(c.env.DB, actor.userId)
  return ok(c, { items: items.map((s) => ({ ...s, current: s.id === actor.sessionId })), currentId: actor.sessionId })
})

/** End every OTHER session (this browser stays signed in). */
sessionRoutes.delete('/', async (c) => {
  const actor = c.get('actor')
  if (actor.userId === null) return ok(c, { revoked: 0 })
  const db = c.env.DB
  const [result] = await db.batch([
    revokeUserSessionsStatement(db, actor.userId, actor.sessionId),
    auditStatement(db, actor, 'session.revoke_others', { type: 'user', id: actor.userId }, {}, { sql: 'changes() > 0' }),
  ])
  return ok(c, { revoked: result?.meta.changes ?? 0 })
})

sessionRoutes.delete('/:id', async (c) => {
  const actor = c.get('actor')
  const id = idParam(c.req.param('id'))
  if (id === null || actor.userId === null || !(await revokeSession(c.env.DB, id, actor.userId))) {
    return jsonError(c, 404, 'Сесію не знайдено.')
  }
  await auditStatement(c.env.DB, actor, 'session.revoke', { type: 'session', id }).run()
  return ok(c, { id, revoked: true, current: id === actor.sessionId })
})

/** Append-only CMS audit log, newest first, cursor pagination (`before` = last id seen). super_admin only. */
export const auditRoutes = new Hono<AppEnv>()
auditRoutes.use('*', requirePermission('audit.read'))

auditRoutes.get('/', async (c) => {
  const parsed = auditQuerySchema.safeParse(c.req.query())
  if (!parsed.success) return jsonError(c, 400, firstIssue(parsed.error))
  const q = parsed.data
  const result = await listAudit(c.env.DB, {
    action: q.action, actorId: q.actor, targetType: q.target_type, targetId: q.target_id, before: q.before, limit: q.limit,
  })
  const next = result.hasMore ? result.items.at(-1)?.id ?? null : null
  return ok(c, { items: result.items }, { hasMore: result.hasMore, next })
})
