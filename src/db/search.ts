const MAX_TERMS = 8

/**
 * Turns free user input into a safe FTS5 query: letters/digits only, each term quoted
 * and prefix-matched, all terms required. Returns null when nothing searchable remains.
 * Quoting every term means FTS5 operators (OR, NEAR, *, ^, column filters) in user input
 * are treated as plain text.
 */
export function toFtsQuery(input: string): string | null {
  // Single-character prefixes ("a"*) match almost every row and force bm25 to rank everything.
  const terms = (input.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []).filter((term) => term.length >= 2)
  const unique = [...new Set(terms)].slice(0, MAX_TERMS)
  if (unique.length === 0) return null
  return unique.map((term) => `"${term}"*`).join(' ')
}
