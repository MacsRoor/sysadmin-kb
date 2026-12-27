// 404 view (unknown SPA route, missing / unpublished entry, switched-off hidden pages). Pure client: no API request.
// Built with DOM nodes only — the requested path is attacker-controlled and only ever goes through textContent.
import { addNoindex } from '../dom.js'
import { openPalette } from '../palette.js'

const HINTS = {
  page: 'Сторінку могли перемістити чи видалити, або в адресі одрук.',
  entry: 'Запис не знайдено: можливо, його перейменовано, видалено або він ще не опублікований.',
}

/** Longest path shown; the rest is cut (the full URL is still in the address bar). */
export const MAX_SHOWN_PATH = 300

/** Element factory: `text` always lands in textContent (never parsed as HTML). */
function el(doc, tag, { className, text, attrs = {} } = {}, children = []) {
  const node = doc.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value)
  node.append(...children)
  return node
}

/** Readable form of the path (`%3C` → `<`); malformed escapes stay as typed. Display only, via textContent. */
export function shownPath(path) {
  let value = String(path ?? '/')
  try { value = decodeURIComponent(value) } catch { /* keep the raw form */ }
  return value.length > MAX_SHOWN_PATH ? `${value.slice(0, MAX_SHOWN_PATH)}…` : value
}

/**
 * Renders the 404 card into `main` and marks the page noindex. Returns the cleanup (restores the title).
 * @param {{ path?: string, kind?: 'page' | 'entry', openSearch?: () => void }} options
 */
export function renderNotFound(main, { path = location.pathname, kind = 'page', openSearch = () => openPalette() } = {}) {
  const doc = main.ownerDocument
  addNoindex()
  const previousTitle = doc.title
  doc.title = kind === 'entry' ? 'Запис не знайдено — Опорник' : 'Сторінку не знайдено — Опорник'
  const search = el(doc, 'button', { className: 'btn', text: 'Пошук', attrs: { type: 'button', 'aria-keyshortcuts': 'Control+K' } }, [' ', el(doc, 'kbd', { text: 'Ctrl+K' })])
  search.addEventListener('click', () => openSearch())
  const card = el(doc, 'section', { className: 'panel not-found', attrs: { 'aria-labelledby': 'nf-title' } }, [
    el(doc, 'p', { className: 'nf-code', text: '404', attrs: { 'aria-hidden': 'true' } }),
    el(doc, 'h1', { className: 'nf-title', text: kind === 'entry' ? 'Запис не знайдено' : 'Сторінку не знайдено', attrs: { id: 'nf-title' } }),
    el(doc, 'p', { className: 'nf-errno', text: 'ENOENT · ресурс не знайдено' }),
    el(doc, 'pre', { className: 'nf-path', attrs: { 'aria-label': 'Запитаний шлях' } }, [el(doc, 'code', { text: shownPath(path) })]),
    el(doc, 'p', { className: 'nf-hint', text: HINTS[kind] ?? HINTS.page }),
    el(doc, 'div', { className: 'nf-actions' }, [el(doc, 'a', { className: 'btn primary', text: 'На головну', attrs: { href: '/' } }), search]),
    el(doc, 'p', { className: 'nf-links' }, [
      el(doc, 'a', { text: 'Інструменти', attrs: { href: '/tools' } }), el(doc, 'span', { text: '·', attrs: { 'aria-hidden': 'true' } }),
      el(doc, 'a', { text: 'Довідники', attrs: { href: '/guides' } }),
    ]),
  ])
  main.replaceChildren(card)
  return () => { doc.title = previousTitle }
}
