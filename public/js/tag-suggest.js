// Pure helpers for the editor's comma-separated tag field autocomplete (no DOM: tests/tag-suggest.test.ts).
// The field holds "nginx, http, ss" — only the token under the caret is completed.
import { normalizeTag } from './tag-filter.js'

/** The comma-separated token around `caret`: its [start, end) in `value` and its normalised text. */
export function tokenAt(value, caret = value.length) {
  const start = value.lastIndexOf(',', caret - 1) + 1
  const next = value.indexOf(',', caret)
  const end = next === -1 ? value.length : next
  return { start, end, text: normalizeTag(value.slice(start, end)) }
}

/** Tags already present in the field (normalised), except the one being typed. */
export function usedTags(value, caret = value.length) {
  const { start, end } = tokenAt(value, caret)
  return new Set((value.slice(0, start) + value.slice(end)).split(',').map(normalizeTag).filter(Boolean))
}

/**
 * Suggestions for the token under the caret: prefix matches first (by popularity), then substring matches.
 * Known tags come from /api/meta as [{ name, count }]. An exact match and already-used tags are skipped.
 */
export function suggestTags(known, value, caret = value.length, limit = 6) {
  const { text } = tokenAt(value, caret)
  if (!text) return []
  const used = usedTags(value, caret)
  const candidates = known.filter((t) => t.name !== text && !used.has(t.name))
  const byCount = (a, b) => b.count - a.count || a.name.localeCompare(b.name)
  const prefix = candidates.filter((t) => t.name.startsWith(text)).sort(byCount)
  const inner = candidates.filter((t) => !t.name.startsWith(text) && t.name.includes(text)).sort(byCount)
  return [...prefix, ...inner].slice(0, limit).map((t) => t.name)
}

/** Replaces the token under the caret with `tag` and puts the caret after ", " ready for the next one. */
export function applyTag(value, caret, tag) {
  const { start, end } = tokenAt(value, caret)
  const before = value.slice(0, start).replace(/\s*$/, '')
  const after = value.slice(end).replace(/^,?\s*/, '')
  const head = `${before ? `${before} ` : ''}${tag}, `
  return { value: head + after, caret: head.length }
}

/** Keyboard model of the suggestion list: ↓/↑ move (wrapping), Enter/Tab pick, Escape closes. */
export function nextIndex(key, index, count) {
  if (count === 0) return -1
  if (key === 'ArrowDown') return index + 1 >= count ? 0 : index + 1
  if (key === 'ArrowUp') return index <= 0 ? count - 1 : index - 1
  return index
}
