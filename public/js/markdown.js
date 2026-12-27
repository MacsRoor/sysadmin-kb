// Minimal, XSS-safe Markdown: headings, paragraphs, lists, quotes (callouts), fenced code
// (highlighted, with copy button), inline code, bold, italics and links (allow-listed schemes only).
import { esc } from './dom.js'
import { highlight } from './highlight.js'
import { defaultsOf, entryVars, hasVars, substitute } from './template-vars.js'

/** Code with `{{var}}` placeholders keeps its template (escaped) for the live substitution panel. */
const tplAttr = (code) => (hasVars(code) ? ` data-tpl="${esc(code)}"` : '')

/**
 * Characters a link target may contain: no whitespace / control chars (incl. the \u0000 code-span placeholders —
 * a code span inside `(…)` must never be expanded INSIDE an attribute), no quotes, angle brackets, backslashes
 * (`/\\host` = `//host`) or backticks. Applied to the already-escaped text.
 */
const URL_CHARS = '[^\\s)\\u0000-\\u001f\\u007f"\'<>\\\\`]+'
const LINK_RE = new RegExp(`\\[([^\\]]+)\\]\\((${URL_CHARS})\\)`, 'g')
/** Allow-list: http(s) with a host, mailto, same-site paths (not `//host`) and in-page anchors. Nothing else. */
const SAFE_URL_RE = /^(?:https?:\/\/[^/?#\s]+|mailto:[^\s]+|\/(?![/\\])|#)/i

export const isSafeUrl = (url) => SAFE_URL_RE.test(url) && new RegExp(`^${URL_CHARS}$`).test(url)

/** Quotes / angle brackets arrive here already escaped as entities: still not allowed in a link target. */
const ESCAPED_FORBIDDEN = /&(?:quot|#39|#x27|lt|gt);/i

function link(_, label, url) {
  // Blocked scheme (javascript:, data:, …) or forbidden characters: stays plain (escaped) text, never an <a>.
  if (!SAFE_URL_RE.test(url) || ESCAPED_FORBIDDEN.test(url)) return _
  const external = /^https?:/i.test(url)
  return `<a href="${url}"${external ? ' target="_blank" rel="noopener noreferrer"' : ''}>${label}</a>`
}

/**
 * Links the renderer will NOT turn into <a> (for the editor's warning): unsafe scheme or forbidden characters.
 * Fenced code is ignored (it is never linked).
 */
export function unsafeLinks(markdown) {
  const text = String(markdown ?? '').replace(/```[\s\S]*?(```|$)/g, '')
  return [...text.matchAll(/\[([^\]\n]+)\]\(([^)\n]*)\)?/g)]
    .map((m) => m[2].trim())
    .filter((url) => !isSafeUrl(url))
}

function inline(text, defaults = {}) {
  const codes = []
  // Code spans are cut out of the RAW text (escaped once, on output), so templates keep their exact source.
  let html = esc(String(text ?? '').replace(/\u0000/g, '').replace(/`([^`]+)`/g, (_, code) => {
    codes.push(code)
    return `\u0000${codes.length - 1}\u0000`
  }))
  html = html
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
    .replace(LINK_RE, link)
  return html.replace(/\u0000(\d+)\u0000/g, (_, i) => {
    const code = codes[Number(i)]
    return `<code${tplAttr(code)}>${esc(substitute(code, {}, defaults))}</code>`
  })
}

export function codeBlock(code, lang = '', defaults = {}) {
  const label = lang || 'text'
  const longest = Math.max(0, ...code.split('\n').map((line) => line.length))
  // The wrap toggle only appears when a line is long enough to need horizontal scrolling.
  const wrap = longest > 60 ? '<button type="button" class="copy wrap-toggle" data-wrap aria-pressed="false" title="Переносити довгі рядки">⤶ перенос</button>' : ''
  return `<figure class="code" data-lang="${esc(label)}">` +
    `<figcaption><span>${esc(label)}</span><span class="code-actions">${wrap}<button type="button" class="copy" data-copy aria-label="Копіювати код ${esc(label)}">копіювати</button></span></figcaption>` +
    `<pre tabindex="0" aria-label="Код ${esc(label)}"><code${tplAttr(code)}>${highlight(substitute(code, {}, defaults), lang)}</code></pre></figure>`
}

function renderBlocks(text, defaults) {
  const inl = (line) => inline(line, defaults)
  const out = []
  let list = null
  let quote = []
  const closeList = () => { if (list) { out.push(`</${list}>`); list = null } }
  const closeQuote = () => {
    if (quote.length) { out.push(`<blockquote class="callout">${quote.map(inl).join('<br>')}</blockquote>`); quote = [] }
  }
  for (const line of text.split('\n')) {
    const heading = line.match(/^(#{1,4})\s+(.*)$/)
    const bullet = line.match(/^\s*[-*]\s+(.*)$/)
    const numbered = line.match(/^\s*\d+[.)]\s+(.*)$/)
    const quoted = line.match(/^>\s?(.*)$/)
    if (quoted) { closeList(); quote.push(quoted[1]); continue }
    closeQuote()
    if (heading) {
      closeList()
      const level = Math.min(heading[1].length + 1, 4)
      out.push(`<h${level}>${inl(heading[2])}</h${level}>`)
    } else if (bullet || numbered) {
      const tag = bullet ? 'ul' : 'ol'
      if (list !== tag) { closeList(); out.push(`<${tag}>`); list = tag }
      out.push(`<li>${inl((bullet ?? numbered)[1])}</li>`)
    } else if (line.trim() === '') {
      closeList()
    } else {
      closeList()
      out.push(`<p>${inl(line)}</p>`)
    }
  }
  closeList()
  closeQuote()
  return out.join('')
}

export function renderMarkdown(source = '') {
  const text = source.replace(/\r\n/g, '\n')
  const defaults = defaultsOf(entryVars({ markdown: [text] }))
  const parts = text.split(/^```/m)
  return parts.map((part, i) => {
    if (i % 2 === 0) return renderBlocks(part, defaults)
    const newline = part.indexOf('\n')
    const lang = newline === -1 ? part.trim() : part.slice(0, newline).trim()
    const code = newline === -1 ? '' : part.slice(newline + 1).replace(/\n$/, '')
    return codeBlock(code, lang, defaults)
  }).join('')
}

export { inline as renderInline }
