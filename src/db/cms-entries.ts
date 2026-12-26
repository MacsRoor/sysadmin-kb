import type { EntryStatus } from '../rbac'
import type { AdminListQuery, EntryInput } from '../schemas'
import type { EntryDetail, EntrySummary, RunbookStep } from '../types'
import { NOW, PRUNE_ORPHAN_TAGS, SUMMARY_COLUMNS, type SummaryRow, assertSection, childStatements, runWrite, toSummary } from './entries'
import { toFtsQuery } from './search'
import { type AuditRecord, auditOf } from './audit'

/** CMS view of an entry: content + lifecycle + ownership. Never served by public routes. */
export interface CmsEntrySummary extends EntrySummary {
  id: number
  status: EntryStatus
  authorId: number | null
  authorName: string
  deletedAt: string | null
  publishedAt: string | null
}

export interface CmsEntryDetail extends CmsEntrySummary, Omit<EntryDetail, keyof EntrySummary> {}

interface CmsRow extends SummaryRow {
  id: number
  status: EntryStatus
  author_id: number | null
  author_name: string | null
  deleted_at: string | null
  published_at: string | null
}

const CMS_COLUMNS = `${SUMMARY_COLUMNS}, e.id, e.status, e.author_id, e.deleted_at, e.published_at,
  (SELECT CASE WHEN u.status = 'anonymized' THEN 'Анонімізований користувач' WHEN u.display_name <> '' THEN u.display_name ELSE u.email END
     FROM users u WHERE u.id = e.author_id) AS author_name`

const toCms = (row: CmsRow): CmsEntrySummary => ({
  ...toSummary(row),
  id: row.id,
  status: row.status,
  authorId: row.author_id,
  authorName: row.author_name ?? '',
  deletedAt: row.deleted_at,
  publishedAt: row.published_at,
})

/**
 * CMS list. `ownerId` (set by the route for roles without entry.read.any) limits unpublished entries to the
 * actor's own — published ones stay visible to every CMS role, as they are public anyway.
 */
export async function listCmsEntries(db: D1Database, query: AdminListQuery, ownerId: number | null | undefined): Promise<{ items: CmsEntrySummary[]; hasMore: boolean }> {
  const where: string[] = []
  const params: unknown[] = []
  let from = 'entries e'
  if (query.view === 'trash') where.push('e.deleted_at IS NOT NULL')
  else where.push('e.deleted_at IS NULL')
  if (query.view !== 'all' && query.view !== 'trash') { where.push('e.status = ?'); params.push(query.view) }
  if (ownerId !== undefined) { where.push("(e.author_id IS ? OR (e.status = 'published' AND e.deleted_at IS NULL))"); params.push(ownerId) }
  if (query.q) {
    const fts = toFtsQuery(query.q)
    if (!fts) return { items: [], hasMore: false }
    from = 'entries_fts JOIN entries e ON e.id = entries_fts.rowid'
    where.push('entries_fts MATCH ?')
    params.push(fts)
  }
  const sql = `SELECT ${CMS_COLUMNS} FROM ${from} WHERE ${where.join(' AND ')} ORDER BY e.updated_at DESC, e.id DESC LIMIT ? OFFSET ?`
  const { results } = await db.prepare(sql).bind(...params, query.limit + 1, (query.page - 1) * query.limit).all<CmsRow>()
  return { items: results.slice(0, query.limit).map(toCms), hasMore: results.length > query.limit }
}

/** Counters for the status tabs (same ownership scope as the list). */
export async function countCmsEntries(db: D1Database, ownerId: number | null | undefined): Promise<Record<string, number>> {
  const scope = ownerId !== undefined ? "WHERE (author_id IS ? OR (status = 'published' AND deleted_at IS NULL))" : ''
  const stmt = db.prepare(`SELECT CASE WHEN deleted_at IS NOT NULL THEN 'trash' ELSE status END AS view, COUNT(*) AS n FROM entries ${scope} GROUP BY view`)
  const { results } = await (ownerId !== undefined ? stmt.bind(ownerId) : stmt).all<{ view: string; n: number }>()
  const counts: Record<string, number> = { all: 0, draft: 0, in_review: 0, published: 0, archived: 0, trash: 0 }
  for (const r of results) {
    counts[r.view] = r.n
    if (r.view !== 'trash') counts.all += r.n
  }
  return counts
}

export async function getCmsEntry(db: D1Database, slug: string): Promise<CmsEntryDetail | null> {
  const [entryResult, stepsResult] = await db.batch([
    db.prepare(`SELECT ${CMS_COLUMNS}, e.body, e.created_at FROM entries e WHERE e.slug = ?`).bind(slug),
    db.prepare('SELECT s.position, s.title, s.details, s.command FROM runbook_steps s JOIN entries e ON e.id = s.entry_id WHERE e.slug = ? ORDER BY s.position').bind(slug),
  ])
  const row = (entryResult.results as (CmsRow & { body: string; created_at: string })[])[0]
  if (!row) return null
  return { ...toCms(row), body: row.body, createdAt: row.created_at, steps: stepsResult.results as RunbookStep[] }
}

/** Create + its audit record in one D1 batch (= one transaction). */
export async function createCmsEntry(db: D1Database, input: EntryInput, opts: { authorId: number | null; status: 'draft' | 'published'; audit: AuditRecord }): Promise<void> {
  await assertSection(db, input.section)
  await runWrite(() => db.batch([
    db.prepare(`INSERT INTO entries (slug, section_id, kind, severity, title, summary, body, status, author_id, published_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CASE WHEN ? = 'published' THEN ${NOW} END)`)
      .bind(input.slug, input.section, input.kind, input.severity, input.title, input.summary, input.body, opts.status, opts.authorId, opts.status),
    ...childStatements(db, input),
    auditOf(db, opts.audit),
  ]))
}

/**
 * "The entry is still in the state the route authorised": id + status + not trashed. Every statement of a
 * multi-statement write carries it, so if the entry changed meanwhile (e.g. got published while an author was
 * saving), the whole batch is a no-op — no TOCTOU privilege bypass, no half-written children, no false audit row.
 */
const STILL = 'EXISTS (SELECT 1 FROM entries WHERE id = ? AND status = ? AND deleted_at IS NULL)'

export async function updateCmsEntry(db: D1Database, id: number, expectStatus: EntryStatus, input: EntryInput, audit: AuditRecord): Promise<boolean> {
  await assertSection(db, input.section)
  const still = [id, expectStatus]
  let changed = 0
  await runWrite(async () => {
    const results = await db.batch([
      db.prepare(`UPDATE entries SET slug = ?, section_id = ?, kind = ?, severity = ?, title = ?, summary = ?, body = ?, updated_at = ${NOW}
        WHERE id = ? AND status = ? AND deleted_at IS NULL`)
        .bind(input.slug, input.section, input.kind, input.severity, input.title, input.summary, input.body, id, expectStatus),
      db.prepare(`DELETE FROM entry_tags WHERE entry_id = ? AND ${STILL}`).bind(id, ...still),
      db.prepare(`DELETE FROM runbook_steps WHERE entry_id = ? AND ${STILL}`).bind(id, ...still),
      ...input.tags.flatMap((tag) => [
        db.prepare('INSERT OR IGNORE INTO tags (name) VALUES (?)').bind(tag),
        db.prepare(`INSERT INTO entry_tags (entry_id, tag_id) SELECT ?, t.id FROM tags t WHERE t.name = ? AND ${STILL}`).bind(id, tag, ...still),
      ]),
      ...input.steps.map((step, i) =>
        db.prepare(`INSERT INTO runbook_steps (entry_id, position, title, details, command) SELECT ?, ?, ?, ?, ? WHERE ${STILL}`)
          .bind(id, i + 1, step.title, step.details, step.command, ...still)),
      db.prepare(PRUNE_ORPHAN_TAGS),
      auditOf(db, audit, { sql: STILL, params: still }),
    ])
    changed = results[0]?.meta.changes ?? 0
  })
  return changed > 0
}

/** Single-statement change + an audit row that only exists if the change applied (changes() of the previous statement). */
async function guarded(db: D1Database, sql: string, params: unknown[], audit: AuditRecord): Promise<boolean> {
  const results = await db.batch([db.prepare(sql).bind(...params), auditOf(db, audit, { sql: 'changes() > 0' })])
  return (results[0]?.meta.changes ?? 0) > 0
}

export function transitionEntry(db: D1Database, id: number, from: EntryStatus, to: EntryStatus, audit: AuditRecord): Promise<boolean> {
  return guarded(db,
    `UPDATE entries SET status = ?, updated_at = ${NOW}, published_at = CASE WHEN ? = 'published' THEN COALESCE(published_at, ${NOW}) ELSE published_at END
      WHERE id = ? AND status = ? AND deleted_at IS NULL`,
    [to, to, id, from], audit)
}

export function trashEntry(db: D1Database, id: number, status: EntryStatus, audit: AuditRecord): Promise<boolean> {
  return guarded(db, `UPDATE entries SET deleted_at = ${NOW} WHERE id = ? AND status = ? AND deleted_at IS NULL`, [id, status], audit)
}

export function restoreEntry(db: D1Database, id: number, status: EntryStatus, audit: AuditRecord): Promise<boolean> {
  return guarded(db, 'UPDATE entries SET deleted_at = NULL WHERE id = ? AND status = ? AND deleted_at IS NOT NULL', [id, status], audit)
}

export function setEntryAuthor(db: D1Database, id: number, authorId: number, audit: AuditRecord): Promise<boolean> {
  return guarded(db, `UPDATE entries SET author_id = ?, updated_at = ${NOW} WHERE id = ? AND deleted_at IS NULL`, [authorId, id], audit)
}

/** Irreversible; only entries already in the trash. FTS rows go via the entries_ad trigger. */
export async function purgeEntry(db: D1Database, id: number, audit: AuditRecord): Promise<boolean> {
  const trashed = { sql: 'EXISTS (SELECT 1 FROM entries WHERE id = ? AND deleted_at IS NOT NULL)', params: [id] }
  const results = await db.batch([
    auditOf(db, audit, trashed), // before the DELETE, while the condition can still be checked
    db.prepare(`DELETE FROM entry_tags WHERE entry_id = ? AND ${trashed.sql}`).bind(id, id),
    db.prepare(`DELETE FROM runbook_steps WHERE entry_id = ? AND ${trashed.sql}`).bind(id, id),
    db.prepare('DELETE FROM entries WHERE id = ? AND deleted_at IS NOT NULL').bind(id),
    db.prepare(PRUNE_ORPHAN_TAGS),
  ])
  return (results[3]?.meta.changes ?? 0) > 0
}
