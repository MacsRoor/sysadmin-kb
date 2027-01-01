// Small DOM/string helpers shared by all views. Everything that reaches innerHTML goes through esc().

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ESCAPES[ch])
}

export const $ = (selector, root = document) => root.querySelector(selector)
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)]

export function debounce(fn, ms) {
  let timer
  return (...args) => {
    clearTimeout(timer)
    timer = setTimeout(() => fn(...args), ms)
  }
}

/** Storage that never throws (private mode, blocked site data). */
export const store = {
  get(key, fallback = null, area = localStorage) {
    try {
      const raw = area.getItem(key)
      return raw === null ? fallback : JSON.parse(raw)
    } catch {
      return fallback
    }
  },
  set(key, value, area = localStorage) {
    try {
      if (value === null || value === undefined) area.removeItem(key)
      else area.setItem(key, JSON.stringify(value))
    } catch { /* storage unavailable */ }
  },
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.className = 'offscreen'
    document.body.append(area)
    area.select()
    const okCopy = document.execCommand('copy')
    area.remove()
    return okCopy
  }
}

let toastTimer
export function toast(message, kind = 'ok') {
  const el = $('#toast')
  el.textContent = message
  el.dataset.kind = kind
  el.hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { el.hidden = true }, 2200)
}

export const KIND_LABEL = { article: 'Стаття', cheatsheet: 'Шпаргалка', runbook: 'Runbook' }
export const KIND_ICON = { article: '¶', cheatsheet: '≡', runbook: '☑' }
export const SEVERITY_LABEL = { info: 'Info', low: 'Low', medium: 'Medium', high: 'High', critical: 'Critical' }
export const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info']

/** Compact severity: a small coloured dot + neutral text (colour never carries the meaning alone). */
export function severityBadge(severity) {
  return `<span class="sev sev-${esc(severity)}"><span class="sev-dot" aria-hidden="true"></span>${esc(SEVERITY_LABEL[severity] ?? severity)}</span>`
}

export function kindBadge(kind) {
  return `<span class="kind kind-${esc(kind)}">${esc(KIND_LABEL[kind] ?? kind)}</span>`
}

/** The server's FTS ignores terms shorter than this, so such queries are never worth a request. */
export const MIN_SEARCH_TERM = 2

/** True when the text has at least one term the server will actually search for. */
export function hasSearchableTerm(text) {
  return (String(text ?? '').toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []).some((term) => term.length >= MIN_SEARCH_TERM)
}

/** Ukrainian plural: plural(1, ['запис','записи','записів']) -> 'запис', 2 -> 'записи', 5 -> 'записів'. */
export function plural(n, [one, few, many]) {
  const mod10 = n % 10
  const mod100 = n % 100
  if (mod10 === 1 && mod100 !== 11) return one
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few
  return many
}

export function formatDate(iso) {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('uk-UA', { day: '2-digit', month: 'short', year: 'numeric' })
}

/** Dense date for list rows, e.g. "21.12.26". */
export function formatDateShort(iso) {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('uk-UA', { day: '2-digit', month: '2-digit', year: '2-digit' })
}

/** Transliterates Ukrainian to a URL slug (КМУ 2010 rules, simplified). Must match the server's SLUG_RE + length. */
const TRANSLIT = {
  а: 'a', б: 'b', в: 'v', г: 'h', ґ: 'g', д: 'd', е: 'e', є: 'ie', ж: 'zh', з: 'z', и: 'y', і: 'i', ї: 'i', й: 'i',
  к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts',
  ч: 'ch', ш: 'sh', щ: 'shch', ь: '', ю: 'iu', я: 'ia', ы: 'y', э: 'e', ё: 'io', ъ: '',
}
export const SLUG_MAX = 80
export function slugify(text) {
  return String(text).toLowerCase().split('').map((ch) => TRANSLIT[ch] ?? ch).join('')
    .replace(/[^a-z0-9]+/g, '-') // also collapses runs: never "--"
    .slice(0, SLUG_MAX)
    .replace(/^-+|-+$/g, '') // AFTER the cut: a long title must not leave a dangling "-"
}

/**
 * <meta name="robots" content="noindex…"> for a page rendered in the browser (client 404, unlisted pages):
 * crawlers that run JS must not index it. The router drops it on the next navigation; also returns a remover.
 */
export function addNoindex(content = 'noindex') {
  document.head.querySelectorAll('meta[name="robots"]').forEach((el) => el.remove())
  const meta = document.createElement('meta')
  meta.name = 'robots'
  meta.content = content
  document.head.append(meta)
  return () => meta.remove()
}

/**
 * Builds an element from DOM nodes only (strict CSP, no markup strings): `attrs.class` → className, `attrs.text` →
 * textContent, everything else → setAttribute (null / undefined / false skipped, true → empty value). String
 * children become text nodes, so untrusted values are never parsed as HTML. Event handlers are attached by the caller.
 */
export function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag)
  for (const [name, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue
    if (name === 'class') node.className = value
    else if (name === 'text') node.textContent = value
    else node.setAttribute(name, value === true ? '' : String(value))
  }
  node.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false))
  return node
}

/** A link to another site: new tab, no opener, no Referer. */
export const externalLink = (href, text) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text)

/** First year of the project and the release year: a client clock set to the past never shows an older range. */
export const COPYRIGHT_START_YEAR = 2026
export const COPYRIGHT_MIN_YEAR = 2027
/** `2026` in the start year (or a clock before it), `2026–2030` later (en dash). Mirrored by src/site.ts (a test keeps them equal). */
export function formatCopyrightYears(currentYear, startYear = COPYRIGHT_START_YEAR) {
  const year = Math.trunc(Number(currentYear))
  return Number.isFinite(year) && year > startYear ? `${startYear}–${year}` : String(startYear)
}
