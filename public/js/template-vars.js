// Command placeholders: `{{name}}` and `{{name|default}}` inside code. Pure string logic, no DOM.
// Go/Docker templates like `{{.Names}}` or `{{json .State}}` never match (a name must start with a letter or _).

export const MAX_VARS = 12
export const MAX_VALUE_LENGTH = 200
const VAR_RE = /\{\{\s*([A-Za-z_][A-Za-z0-9_]{0,31})\s*(?:\|([^{}\n]{0,200}))?\}\}/g
const CONTROL_RUN = /[\u0000-\u001f\u007f]+/g

export const hasVars = (text) => typeof text === 'string' && new RegExp(VAR_RE.source).test(text)

/** Unique variables across `texts`, in order of first appearance; the first non-empty default wins. */
export function extractVars(texts) {
  const found = new Map()
  for (const text of texts) {
    if (typeof text !== 'string') continue
    for (const [, name, fallback = ''] of text.matchAll(VAR_RE)) {
      const known = found.get(name)
      if (!known && found.size < MAX_VARS) found.set(name, { name, fallback: fallback.trim() })
      else if (known && !known.fallback && fallback.trim()) found.set(name, { name, fallback: fallback.trim() })
    }
  }
  return [...found.values()]
}

/**
 * The code parts of Markdown (fenced blocks + inline `code`): the only places placeholders are substituted,
 * so the only places they are collected from. Mirrors the fence/backtick splitting in markdown.js.
 */
export function codeSegments(markdown) {
  if (typeof markdown !== 'string') return []
  return markdown.replace(/\r\n/g, '\n').split(/^```/m).flatMap((part, i) => {
    if (i % 2 === 1) return part.includes('\n') ? [part.slice(part.indexOf('\n') + 1)] : []
    return [...part.matchAll(/`([^`\n]+)`/g)].map((m) => m[1])
  })
}

/** Variables of an entry: Markdown texts (body, step details) contribute only their code; `code` is raw code. */
export function entryVars({ markdown = [], code = [] }) {
  return extractVars([...markdown.flatMap(codeSegments), ...code])
}

/** A typed value is plain text on one line: control characters (incl. newlines) collapse to a space. */
export function cleanValue(value) {
  return String(value ?? '').replace(CONTROL_RUN, ' ').trim().slice(0, MAX_VALUE_LENGTH)
}

/** { name: default } for the whole document, so `{{domain|example.com}}` once also fills a later `{{domain}}`. */
export function defaultsOf(vars) {
  return Object.fromEntries(vars.filter((v) => v.fallback).map((v) => [v.name, v.fallback]))
}

/**
 * Typed value → this placeholder's own default → document-wide default → placeholder left visible,
 * so an unfilled command is obviously incomplete.
 */
export function substitute(text, values = {}, defaults = {}) {
  if (typeof text !== 'string') return ''
  return text.replace(VAR_RE, (match, name, fallback = '') => {
    const value = cleanValue(Object.hasOwn(values, name) ? values[name] : '')
    return value || fallback.trim() || (Object.hasOwn(defaults, name) ? defaults[name] : '') || match
  })
}
