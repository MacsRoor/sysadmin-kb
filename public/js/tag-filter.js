// Pure helpers for the multi-tag (AND) filter. No DOM: unit-tested in tests/client-tags.test.ts.
// Mirrors the server rules (src/schemas.ts): ≤ 5 distinct tags, each 1–32 chars of letters/digits/.+-

export const MAX_FILTER_TAGS = 5
export const MAX_TAG_LENGTH = 32

/** Lenient client-side normalization: "#Docker!" → "docker" (same as the admin form does). */
export function normalizeTag(tag) {
  return String(tag ?? '').trim().replace(/^#/, '').toLowerCase().replace(/[^\p{L}\p{N}.+-]/gu, '')
}

/** "docker, #NGINX,docker,,x…x(40)" → ['docker', 'nginx'] — deduped, valid, capped at 5. */
export function parseTagList(value) {
  const tags = String(value ?? '').split(',').map(normalizeTag).filter((t) => t.length >= 1 && t.length <= MAX_TAG_LENGTH)
  return [...new Set(tags)].slice(0, MAX_FILTER_TAGS)
}

export function serializeTags(tags) {
  return tags.join(',')
}

/** Adds or removes a tag; returns a new array. Adding beyond the limit returns the list unchanged. */
export function toggleTag(tags, tag) {
  const name = normalizeTag(tag)
  if (!name) return tags
  if (tags.includes(name)) return tags.filter((t) => t !== name)
  return tags.length >= MAX_FILTER_TAGS ? tags : [...tags, name]
}

/**
 * Popover order: selected tags first (in the order they were picked), then the rest as given
 * (meta.tags is already "most used first"). `query` filters by substring, ignoring a leading "#".
 * Selected tags missing from `allTags` (e.g. from a shared URL) are still listed, with no count.
 */
export function orderForPopover(allTags, selected, query = '') {
  const needle = normalizeTag(query)
  const counts = new Map(allTags.map((t) => [t.name, t.count]))
  const picked = selected.map((name) => ({ name, count: counts.get(name) ?? null, selected: true }))
  const rest = allTags.filter((t) => !selected.includes(t.name)).map((t) => ({ name: t.name, count: t.count, selected: false }))
  return [...picked, ...rest].filter((t) => !needle || t.name.includes(needle))
}
