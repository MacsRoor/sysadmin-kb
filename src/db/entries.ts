import type { EntryInput, ListQuery } from '../schemas'
import type { EntryDetail, EntrySummary, Kind, RunbookStep, Section, Severity } from '../types'
import { toFtsQuery } from './search'

export class ConflictError extends Error {}
export class UnknownSectionError extends Error {}

interface SummaryRow {
  slug: string
  section_id: string
  kind: Kind
  severity: Severity
  title: string
  summary: string
  tags: string | null
  updated_at: string
}

interface DetailRow extends SummaryRow {
  body: string
  created_at: string
}

const SUMMARY_COLUMNS = `e.slug, e.section_id, e.kind, e.severity, e.title, e.summary, e.updated_at,
  (SELECT group_concat(t.name, ',') FROM entry_tags et JOIN tags t ON t.id = et.tag_id WHERE et.entry_id = e.id) AS tags`

const SEVERITY_RANK = `CASE e.severity WHEN 'critical' THEN 5 WHEN 'high' THEN 4 WHEN 'medium' THEN 3 WHEN 'low' THEN 2 ELSE 1 END`

const ORDER_BY: Record<ListQuery['sort'], string> = {
  recent: 'e.updated_at DESC, e.id DESC',
  severity: `${SEVERITY_RANK} DESC, e.updated_at DESC, e.id DESC`,
  title: 'e.title COLLATE NOCASE ASC, e.id ASC',
}

const PRUNE_ORPHAN_TAGS = 'DELETE FROM tags WHERE NOT EXISTS (SELECT 1 FROM entry_tags et WHERE et.tag_id = tags.id)'
const NOW = "strftime('%Y-%m-%dT%H:%M:%SZ', 'now')"

function toSummary(row: SummaryRow): EntrySummary {
  return {
    slug: row.slug,
    section: row.section_id,
    kind: row.kind,
    severity: row.severity,
    title: row.title,
    summary: row.summary,
    tags: row.tags ? row.tags.split(',').sort() : [],
    updatedAt: row.updated_at,
  }
}

/** Paginates with LIMIT n+1 instead of COUNT(*): no extra full scan just to know "is there more". */
export async function listEntries(db: D1Database, query: ListQuery): Promise<{ items: EntrySummary[]; hasMore: boolean }> {
  const where: string[] = []
  const params: unknown[] = []
  let from = 'entries e'
  let orderBy = ORDER_BY[query.sort]

  if (query.q) {
    const fts = toFtsQuery(query.q)
    if (!fts) return { items: [], hasMore: false }
    from = 'entries_fts JOIN entries e ON e.id = entries_fts.rowid'
    where.push('entries_fts MATCH ?')
    params.push(fts)
    if (query.sort === 'recent') orderBy = 'bm25(entries_fts, 10.0, 4.0, 1.0), e.id'
  }
  if (query.section) { where.push('e.section_id = ?'); params.push(query.section) }
  if (query.kind) { where.push('e.kind = ?'); params.push(query.kind) }
  if (query.severity) { where.push('e.severity = ?'); params.push(query.severity) }
  if (query.tag?.length) {
    // AND across tags in one indexed subquery: entries that carry *all* requested tags.
    // (entry_tags has PK (entry_id, tag_id) and the tag list is deduped, so COUNT(*) = number of tags.)
    const placeholders = query.tag.map(() => '?').join(', ')
    where.push(`e.id IN (SELECT et.entry_id FROM entry_tags et JOIN tags t ON t.id = et.tag_id WHERE t.name IN (${placeholders}) GROUP BY et.entry_id HAVING COUNT(*) = ?)`)
    params.push(...query.tag, query.tag.length)
  }

  const sql = `SELECT ${SUMMARY_COLUMNS} FROM ${from} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY ${orderBy} LIMIT ? OFFSET ?`
  const { results } = await db.prepare(sql).bind(...params, query.limit + 1, (query.page - 1) * query.limit).all<SummaryRow>()
  return { items: results.slice(0, query.limit).map(toSummary), hasMore: results.length > query.limit }
}

export async function getEntry(db: D1Database, slug: string): Promise<EntryDetail | null> {
  const [entryResult, stepsResult] = await db.batch([
    db.prepare(`SELECT ${SUMMARY_COLUMNS}, e.body, e.created_at FROM entries e WHERE e.slug = ?`).bind(slug),
    db.prepare('SELECT s.position, s.title, s.details, s.command FROM runbook_steps s JOIN entries e ON e.id = s.entry_id WHERE e.slug = ? ORDER BY s.position').bind(slug),
  ])
  const row = (entryResult.results as DetailRow[])[0]
  if (!row) return null
  return { ...toSummary(row), body: row.body, createdAt: row.created_at, steps: stepsResult.results as RunbookStep[] }
}

/** Sitemaps hold at most 50 000 URLs; stay well below it. */
export const SITEMAP_LIMIT = 45_000

/**
 * Every public entry for /sitemap.xml, newest first (idx_entries_updated). All entries are public today;
 * once private drafts exist (Phase 5) they must be filtered out right here.
 */
export async function listSitemapEntries(db: D1Database): Promise<{ slug: string; updatedAt: string }[]> {
  const { results } = await db
    .prepare('SELECT slug, updated_at FROM entries ORDER BY updated_at DESC LIMIT ?')
    .bind(SITEMAP_LIMIT)
    .all<{ slug: string; updated_at: string }>()
  return results.map((row) => ({ slug: row.slug, updatedAt: row.updated_at }))
}

export async function getMeta(db: D1Database) {
  const [sections, tags, totals] = await db.batch([
    db.prepare('SELECT s.id, s.title, s.description, s.icon, (SELECT COUNT(*) FROM entries e WHERE e.section_id = s.id) AS count FROM sections s ORDER BY s.sort_order, s.id'),
    db.prepare('SELECT t.name, COUNT(*) AS count FROM tags t JOIN entry_tags et ON et.tag_id = t.id GROUP BY t.id ORDER BY count DESC, t.name LIMIT 80'),
    db.prepare('SELECT kind, COUNT(*) AS count FROM entries GROUP BY kind'),
  ])
  const byKind = Object.fromEntries((totals.results as { kind: Kind; count: number }[]).map((r) => [r.kind, r.count]))
  return {
    sections: sections.results as Section[],
    tags: tags.results as { name: string; count: number }[],
    totals: { article: byKind.article ?? 0, cheatsheet: byKind.cheatsheet ?? 0, runbook: byKind.runbook ?? 0 },
  }
}

function childStatements(db: D1Database, input: EntryInput): D1PreparedStatement[] {
  const tags = input.tags.flatMap((tag) => [
    db.prepare('INSERT OR IGNORE INTO tags (name) VALUES (?)').bind(tag),
    db.prepare('INSERT INTO entry_tags (entry_id, tag_id) SELECT e.id, t.id FROM entries e, tags t WHERE e.slug = ? AND t.name = ?').bind(input.slug, tag),
  ])
  const steps = input.steps.map((step, i) =>
    db.prepare('INSERT INTO runbook_steps (entry_id, position, title, details, command) SELECT id, ?, ?, ?, ? FROM entries WHERE slug = ?')
      .bind(i + 1, step.title, step.details, step.command, input.slug))
  return [...tags, ...steps]
}

async function assertSection(db: D1Database, section: string): Promise<void> {
  const found = await db.prepare('SELECT 1 AS ok FROM sections WHERE id = ?').bind(section).first()
  if (!found) throw new UnknownSectionError(section)
}

async function runWrite(work: () => Promise<unknown>): Promise<void> {
  try {
    await work()
  } catch (error) {
    if (error instanceof Error && /UNIQUE constraint failed: entries\.slug/i.test(error.message)) throw new ConflictError()
    throw error
  }
}

/** All statements of a write run in one D1 batch = one transaction. */
export async function createEntry(db: D1Database, input: EntryInput): Promise<void> {
  await assertSection(db, input.section)
  await runWrite(() => db.batch([
    db.prepare('INSERT INTO entries (slug, section_id, kind, severity, title, summary, body) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(input.slug, input.section, input.kind, input.severity, input.title, input.summary, input.body),
    ...childStatements(db, input),
  ]))
}

export async function updateEntry(db: D1Database, currentSlug: string, input: EntryInput): Promise<boolean> {
  const existing = await db.prepare('SELECT id FROM entries WHERE slug = ?').bind(currentSlug).first<{ id: number }>()
  if (!existing) return false
  await assertSection(db, input.section)
  let updated = true
  await runWrite(async () => {
    const results = await db.batch([
    db.prepare(`UPDATE entries SET slug = ?, section_id = ?, kind = ?, severity = ?, title = ?, summary = ?, body = ?, updated_at = ${NOW} WHERE id = ?`)
      .bind(input.slug, input.section, input.kind, input.severity, input.title, input.summary, input.body, existing.id),
    db.prepare('DELETE FROM entry_tags WHERE entry_id = ?').bind(existing.id),
    db.prepare('DELETE FROM runbook_steps WHERE entry_id = ?').bind(existing.id),
    ...childStatements(db, input),
    db.prepare(PRUNE_ORPHAN_TAGS),
    ])
    updated = (results[0]?.meta.changes ?? 0) > 0   // entry deleted concurrently -> 404
  })
  return updated
}

export async function deleteEntry(db: D1Database, slug: string): Promise<boolean> {
  const results = await db.batch([
    db.prepare('DELETE FROM entry_tags WHERE entry_id = (SELECT id FROM entries WHERE slug = ?)').bind(slug),
    db.prepare('DELETE FROM runbook_steps WHERE entry_id = (SELECT id FROM entries WHERE slug = ?)').bind(slug),
    db.prepare('DELETE FROM entries WHERE slug = ?').bind(slug),
    db.prepare(PRUNE_ORPHAN_TAGS),
  ])
  return (results[2]?.meta.changes ?? 0) > 0
}
