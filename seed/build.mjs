// Builds seed.sql from seed/sections.json + seed/content/*.md.
// Usage: node seed/build.mjs            (writes ./seed.sql)
// Statements are idempotent (INSERT OR IGNORE keyed by slug/name, guarded UPDATEs), so re-running the seed never
// duplicates anything and never overwrites content created or edited through the admin UI; it only refreshes
// the text of seed entries that were never edited (created_at = updated_at).
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const STEPS_MARKER = '<!-- steps -->'
// Child rows are (re)seeded only for entries never edited in the admin UI, so a re-run never
// resurrects tags or steps an admin removed. (A seed entry deleted in the admin IS restored.)
const UNEDITED = 'e.created_at = e.updated_at'

export const sql = (value) => `'${String(value).replace(/'/g, "''")}'`

export function normalizeTag(tag) {
  return tag.trim().toLowerCase().replace(/[^\p{L}\p{N}.+-]/gu, '')
}

function parseFrontmatter(source, file) {
  const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/)
  if (!match) throw new Error(`${file}: missing frontmatter`)
  const meta = Object.fromEntries(
    match[1].split(/\r?\n/).filter(Boolean).map((line) => {
      const i = line.indexOf(':')
      return [line.slice(0, i).trim(), line.slice(i + 1).trim()]
    }),
  )
  for (const key of ['slug', 'section', 'kind', 'severity', 'title', 'summary']) {
    if (!meta[key]) throw new Error(`${file}: frontmatter field "${key}" is required`)
  }
  return { meta, content: match[2].replace(/\r\n/g, '\n') }
}

function parseSteps(text) {
  return text.split(/^### /m).slice(1).map((chunk, index) => {
    const [titleLine, ...rest] = chunk.split('\n')
    const body = rest.join('\n')
    const fence = body.match(/```[\w-]*\n([\s\S]*?)\n```/)
    return {
      position: index + 1,
      title: titleLine.trim(),
      details: body.replace(/```[\w-]*\n[\s\S]*?\n```/, '').trim(),
      command: fence ? fence[1].trim() : '',
    }
  })
}

export async function loadSeed() {
  const sections = JSON.parse(await readFile(path.join(here, 'sections.json'), 'utf8'))
  const files = (await readdir(path.join(here, 'content'))).filter((f) => f.endsWith('.md')).sort()
  const entries = await Promise.all(files.map(async (file) => {
    const { meta, content } = parseFrontmatter(await readFile(path.join(here, 'content', file), 'utf8'), file)
    const [body, stepsText = ''] = content.split(STEPS_MARKER)
    return {
      ...meta,
      tags: (meta.tags ?? '').split(',').map(normalizeTag).filter(Boolean),
      body: body.trim(),
      steps: meta.kind === 'runbook' ? parseSteps(stepsText) : [],
    }
  }))
  return { sections, entries }
}

export function toStatements({ sections, entries }) {
  const stmts = sections.map((s) =>
    `INSERT OR IGNORE INTO sections (id, title, description, icon, sort_order) VALUES (${sql(s.id)}, ${sql(s.title)}, ${sql(s.description)}, ${sql(s.icon)}, ${Number(s.sort_order)});`)
  for (const e of entries) {
    stmts.push(`INSERT OR IGNORE INTO entries (slug, section_id, kind, severity, title, summary, body) VALUES (${sql(e.slug)}, ${sql(e.section)}, ${sql(e.kind)}, ${sql(e.severity)}, ${sql(e.title)}, ${sql(e.summary)}, ${sql(e.body)});`)
    // Refresh text of seed entries nobody edited (timestamps untouched, so they stay "unedited"). The IS NOT
    // guard skips no-op writes: a re-run on current data writes 0 rows.
    stmts.push(`UPDATE entries SET title = ${sql(e.title)}, summary = ${sql(e.summary)}, body = ${sql(e.body)} WHERE slug = ${sql(e.slug)} AND created_at = updated_at AND (title IS NOT ${sql(e.title)} OR summary IS NOT ${sql(e.summary)} OR body IS NOT ${sql(e.body)});`)
    for (const tag of e.tags) {
      stmts.push(`INSERT OR IGNORE INTO tags (name) VALUES (${sql(tag)});`)
      stmts.push(`INSERT OR IGNORE INTO entry_tags (entry_id, tag_id) SELECT e.id, t.id FROM entries e, tags t WHERE e.slug = ${sql(e.slug)} AND t.name = ${sql(tag)} AND ${UNEDITED};`)
    }
    for (const step of e.steps) {
      stmts.push(`INSERT OR IGNORE INTO runbook_steps (entry_id, position, title, details, command) SELECT e.id, ${step.position}, ${sql(step.title)}, ${sql(step.details)}, ${sql(step.command)} FROM entries e WHERE e.slug = ${sql(e.slug)} AND ${UNEDITED};`)
      stmts.push(`UPDATE runbook_steps SET title = ${sql(step.title)}, details = ${sql(step.details)}, command = ${sql(step.command)} WHERE position = ${step.position} AND entry_id = (SELECT e.id FROM entries e WHERE e.slug = ${sql(e.slug)} AND ${UNEDITED}) AND (title IS NOT ${sql(step.title)} OR details IS NOT ${sql(step.details)} OR command IS NOT ${sql(step.command)});`)
    }
  }
  return stmts
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const seed = await loadSeed()
  const out = path.join(here, '..', 'seed.sql')
  const header = '-- GENERATED by seed/build.mjs from seed/content/*.md — edit the Markdown, not this file.\n'
  await writeFile(out, header + toStatements(seed).join('\n') + '\n', 'utf8')
  process.stdout.write(`seed.sql: ${seed.sections.length} sections, ${seed.entries.length} entries, ${seed.entries.reduce((n, e) => n + e.steps.length, 0)} runbook steps\n`)
}
