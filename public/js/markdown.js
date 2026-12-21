// Minimal, XSS-safe Markdown: headings, paragraphs, lists, quotes (callouts), fenced code
// (highlighted, with copy button), inline code, bold, italics and http(s) links.
import { esc } from './dom.js'
import { highlight } from './highlight.js'

function inline(text) {
  const codes = []
  let html = esc(text).replace(/`([^`]+)`/g, (_, code) => {
    codes.push(code)
    return `\u0000${codes.length - 1}\u0000`
  })
  html = html
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
  return html.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[Number(i)]}</code>`)
}

export function codeBlock(code, lang = '') {
  const label = lang || 'text'
  const longest = Math.max(0, ...code.split('\n').map((line) => line.length))
  // The wrap toggle only appears when a line is long enough to need horizontal scrolling.
  const wrap = longest > 60 ? '<button type="button" class="copy wrap-toggle" data-wrap aria-pressed="false" title="Переносити довгі рядки">⤶ перенос</button>' : ''
  return `<figure class="code" data-lang="${esc(label)}">` +
    `<figcaption><span>${esc(label)}</span><span class="code-actions">${wrap}<button type="button" class="copy" data-copy aria-label="Копіювати код ${esc(label)}">копіювати</button></span></figcaption>` +
    `<pre tabindex="0" aria-label="Код ${esc(label)}"><code>${highlight(code, lang)}</code></pre></figure>`
}

function renderBlocks(text) {
  const out = []
  let list = null
  let quote = []
  const closeList = () => { if (list) { out.push(`</${list}>`); list = null } }
  const closeQuote = () => {
    if (quote.length) { out.push(`<blockquote class="callout">${quote.map(inline).join('<br>')}</blockquote>`); quote = [] }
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
      out.push(`<h${level}>${inline(heading[2])}</h${level}>`)
    } else if (bullet || numbered) {
      const tag = bullet ? 'ul' : 'ol'
      if (list !== tag) { closeList(); out.push(`<${tag}>`); list = tag }
      out.push(`<li>${inline((bullet ?? numbered)[1])}</li>`)
    } else if (line.trim() === '') {
      closeList()
    } else {
      closeList()
      out.push(`<p>${inline(line)}</p>`)
    }
  }
  closeList()
  closeQuote()
  return out.join('')
}

export function renderMarkdown(source = '') {
  const parts = source.replace(/\r\n/g, '\n').split(/^```/m)
  return parts.map((part, i) => {
    if (i % 2 === 0) return renderBlocks(part)
    const newline = part.indexOf('\n')
    const lang = newline === -1 ? part.trim() : part.slice(0, newline).trim()
    const code = newline === -1 ? '' : part.slice(newline + 1).replace(/\n$/, '')
    return codeBlock(code, lang)
  }).join('')
}

export { inline as renderInline }
