import type { Actor } from '../rbac'

/** Every action the CMS records. Unknown names can't be written (typo-safe, filterable in the UI). */
export const AUDIT_ACTIONS = [
  'auth.login', 'auth.bootstrap', 'auth.logout', 'auth.denied',
  'user.invite', 'user.role', 'user.block', 'user.unblock', 'user.anonymize', 'user.sessions_revoke',
  'session.revoke', 'session.revoke_others',
  'entry.create', 'entry.update', 'entry.transition', 'entry.trash', 'entry.restore', 'entry.purge', 'entry.author',
] as const
export type AuditAction = (typeof AUDIT_ACTIONS)[number]

export const MAX_META_LENGTH = 500

export interface AuditEvent {
  id: number
  at: string
  actorId: number | null
  actorRole: string
  action: string
  targetType: string
  targetId: string
  meta: Record<string, unknown>
}

/**
 * Builds the INSERT as a statement so it can share a D1 batch (= transaction) with the change it records.
 * `meta` must hold ids/slugs/statuses only — never emails, names or tokens.
 */
export type AuditMeta = Record<string, string | number | boolean | null>

export interface AuditRecord {
  actor: Pick<Actor, 'userId' | 'role' | 'via'>
  action: AuditAction
  target?: { type?: string; id?: string | number }
  meta?: AuditMeta
}

/** Optional SQL condition: the audit row is only written when it holds (e.g. `changes() > 0`). */
export interface AuditWhen { sql: string; params?: unknown[] }

export function auditStatement(
  db: D1Database,
  actor: Pick<Actor, 'userId' | 'role' | 'via'>,
  action: AuditAction,
  target: { type?: string; id?: string | number } = {},
  meta: AuditMeta = {},
  when: AuditWhen = { sql: '1' },
): D1PreparedStatement {
  const details = actor.via === 'token' ? { ...meta, via: 'token' } : meta
  const full = JSON.stringify(details)
  const json = full.length <= MAX_META_LENGTH ? full : JSON.stringify({ truncated: true }) // never store broken JSON
  return db
    .prepare(`INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, meta) SELECT ?, ?, ?, ?, ?, ? WHERE ${when.sql}`)
    .bind(actor.userId, actor.role, action, target.type ?? '', String(target.id ?? ''), json, ...(when.params ?? []))
}

export const auditOf = (db: D1Database, record: AuditRecord, when?: AuditWhen) =>
  auditStatement(db, record.actor, record.action, record.target, record.meta, when)

export async function writeAudit(...args: Parameters<typeof auditStatement>): Promise<void> {
  await auditStatement(...args).run()
}

export interface AuditQuery {
  action?: string
  actorId?: number
  targetType?: string
  targetId?: string
  before?: number // id cursor
  limit: number
}

export async function listAudit(db: D1Database, query: AuditQuery): Promise<{ items: AuditEvent[]; hasMore: boolean }> {
  const where: string[] = []
  const params: unknown[] = []
  if (query.action) { where.push('action = ?'); params.push(query.action) }
  if (query.actorId !== undefined) { where.push('actor_id = ?'); params.push(query.actorId) }
  if (query.targetType) { where.push('target_type = ?'); params.push(query.targetType) }
  if (query.targetId) { where.push('target_id = ?'); params.push(query.targetId) }
  if (query.before) { where.push('id < ?'); params.push(query.before) }
  const sql = `SELECT id, at, actor_id, actor_role, action, target_type, target_id, meta FROM audit_logs
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`
  const { results } = await db.prepare(sql).bind(...params, query.limit + 1).all<{
    id: number; at: string; actor_id: number | null; actor_role: string; action: string; target_type: string; target_id: string; meta: string
  }>()
  const items = results.slice(0, query.limit).map((r) => {
    let meta: Record<string, unknown> = {}
    try { meta = JSON.parse(r.meta) } catch { meta = {} }
    return { id: r.id, at: r.at, actorId: r.actor_id, actorRole: r.actor_role, action: r.action, targetType: r.target_type, targetId: r.target_id, meta }
  })
  return { items, hasMore: results.length > query.limit }
}
