// Entry page: article/cheatsheet body + interactive runbook panel + related entries.
import { api } from '../api.js'
import { esc, formatDate, kindBadge, severityBadge } from '../dom.js'
import { renderMarkdown } from '../markdown.js'
import { entryList } from './entry-item.js'
import { mountRunbook } from './runbook.js'

function related(items, current, sectionsById) {
  const others = items.filter((e) => e.slug !== current).slice(0, 4)
  if (!others.length) return ''
  return `<h2 class="related-title">Поруч у розділі</h2>${entryList(others, sectionsById, 'list')}`
}

export async function renderEntry(main, slug, query, ctx) {
  main.innerHTML = '<div class="skeleton"></div>'
  const fresh = query.get('fresh') === '1'
  const { signal } = ctx
  let entry
  try {
    entry = await api.entry(slug, { fresh })
  } catch (error) {
    if (!signal?.aborted) main.innerHTML = `<div class="empty"><b>${error.status === 404 ? '404' : 'ERR'}</b>${esc(error.message)} <a href="#/">До бібліотеки</a></div>`
    return null
  }
  const meta = await ctx.meta(fresh)
  if (signal?.aborted) return null
  const section = meta.sections.find((s) => s.id === entry.section)
  const isRunbook = entry.kind === 'runbook' && entry.steps.length > 0
  document.title = `${entry.title} — Опорник`

  main.innerHTML = `<article>
    <nav class="crumbs" aria-label="Шлях"><a href="#/">Бібліотека</a><span aria-hidden="true">/</span><a href="#/?section=${esc(entry.section)}">${esc(section?.title ?? entry.section)}</a></nav>
    <header class="entry-head">
      <h1>${esc(entry.title)}</h1>
      ${entry.summary ? `<p class="entry-summary">${esc(entry.summary)}</p>` : ''}
      <div class="entry-meta">${kindBadge(entry.kind)}${severityBadge(entry.severity)}
        <time class="meta-date" datetime="${esc(entry.updatedAt)}">оновлено ${esc(formatDate(entry.updatedAt))}</time>
        <span class="entry-tags">${entry.tags.map((t) => `<a class="chip" href="#/?tag=${encodeURIComponent(t)}">${esc(t)}</a>`).join('')}</span>
      </div>
    </header>
    <div class="entry-layout ${isRunbook ? 'with-runbook' : ''}">
      <div class="prose">${renderMarkdown(entry.body)}</div>
      ${isRunbook ? '<div id="runbook-host"></div>' : ''}
    </div>
    <a class="edit-link" href="#/admin/edit/${esc(entry.slug)}" data-admin-only>Редагувати в адмінці</a>
    <div id="related"></div>
  </article>`

  const stopRunbook = isRunbook ? mountRunbook(main.querySelector('#runbook-host'), entry) : null
  api.list({ section: entry.section, limit: 5 })
    .then((r) => {
      const host = main.querySelector('#related')
      const sectionsById = Object.fromEntries(meta.sections.map((s) => [s.id, s]))
      if (host && !signal?.aborted) host.innerHTML = related(r.data, entry.slug, sectionsById)
    })
    .catch(() => {})

  return () => {
    stopRunbook?.()
    document.title = 'Опорник — база знань сисадміна'
  }
}
