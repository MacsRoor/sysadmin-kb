// One entry rendered as a scannable row (list view) or a compact tile (grid view).
// The markup is identical for both; the container class (.entries.list / .entries.grid) decides the layout.
import { esc, formatDate, formatDateShort, kindBadge, severityBadge } from '../dom.js'

const MAX_TAGS = 3

/** `activeTags` (the current tag filter) are highlighted; clicking a tag toggles it in the filter (home.js). */
export function entryItem(entry, sectionsById = {}, activeTags = []) {
  const section = sectionsById[entry.section]
  const tags = entry.tags.slice(0, MAX_TAGS).map((t) => {
    const on = activeTags.includes(t)
    return `<span class="ei-tag${on ? ' is-active' : ''}" data-tag="${esc(t)}" title="${on ? 'Прибрати з фільтра' : 'Додати до фільтра'}: #${esc(t)}">${esc(t)}</span>`
  }).join('')
  return `<a class="entry-item" href="/entry/${esc(entry.slug)}">
    <span class="ei-main">
      <span class="ei-title">${esc(entry.title)}</span>
      <span class="ei-summary">${esc(entry.summary)}</span>
    </span>
    <span class="ei-meta">
      ${kindBadge(entry.kind)}
      <span class="ei-section">${esc(section?.title ?? '')}</span>
      <span class="ei-tags">${tags}</span>
      <span class="ei-sev">${entry.severity !== 'info' ? severityBadge(entry.severity) : ''}</span>
      <time class="ei-date" datetime="${esc(entry.updatedAt)}" title="${esc(formatDate(entry.updatedAt))}">${esc(formatDateShort(entry.updatedAt))}</time>
    </span>
  </a>`
}

export function entryList(entries, sectionsById, view = 'list') {
  return `<div class="entries ${view === 'grid' ? 'grid' : 'list'}">${entries.map((e) => entryItem(e, sectionsById)).join('')}</div>`
}
