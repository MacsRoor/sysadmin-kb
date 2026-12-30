// Entry page: article/cheatsheet body + interactive runbook panel + related entries.
import { api } from '../api.js'
import { esc, formatDate, kindBadge, severityBadge } from '../dom.js'
import { renderMarkdown } from '../markdown.js'
import { entryVars } from '../template-vars.js'
import { entryList } from './entry-item.js'
import { mountRunbook } from './runbook.js'
import { mountVarsPanel } from './vars-panel.js'
import { renderNotFound } from './not-found.js'
import { isOfflineError, offlineNoticeHtml } from '../offline.js'

function related(items, current, sectionsById) {
  const others = items.filter((e) => e.slug !== current).slice(0, 4)
  if (!others.length) return ''
  return `<h2 class="related-title">Поруч у розділі</h2>${entryList(others, sectionsById, 'list')}`
}

/** `pending`: the entry request the router already started (in parallel with downloading this module). */
export async function renderEntry(main, slug, query, ctx, pending) {
  main.innerHTML = '<div class="skeleton"></div>'
  const fresh = query.get('fresh') === '1'
  const { signal } = ctx
  let entry
  try {
    entry = await (pending ?? api.entry(slug, { fresh }))
  } catch (error) {
    if (signal?.aborted) return null
    if (error.status === 404) return renderNotFound(main, { path: `/entry/${slug}`, kind: 'entry' })
    main.innerHTML = isOfflineError(error)
      ? offlineNoticeHtml('Цей запис')
      : `<div class="empty"><b>ERR</b>${esc(error.message)} <a href="/">До бібліотеки</a></div>`
    return null
  }
  const meta = await ctx.meta(fresh)
  if (signal?.aborted) return null
  const section = meta.sections.find((s) => s.id === entry.section)
  const isRunbook = entry.kind === 'runbook' && entry.steps.length > 0
  document.title = `${entry.title} — Опорник`

  main.innerHTML = `<article>
    <nav class="crumbs" aria-label="Шлях"><a href="/">Бібліотека</a><span aria-hidden="true">/</span><a href="/?section=${esc(entry.section)}">${esc(section?.title ?? entry.section)}</a></nav>
    <header class="entry-head">
      <h1>${esc(entry.title)}</h1>
      ${entry.summary ? `<p class="entry-summary">${esc(entry.summary)}</p>` : ''}
      <div class="entry-meta">${kindBadge(entry.kind)}${severityBadge(entry.severity)}
        <time class="meta-date" datetime="${esc(entry.updatedAt)}">оновлено ${esc(formatDate(entry.updatedAt))}</time>
        <span class="entry-tags">${entry.tags.map((t) => `<a class="chip" href="/?tag=${encodeURIComponent(t)}">${esc(t)}</a>`).join('')}</span>
      </div>
    </header>
    <div id="vars-host"></div>
    <div class="entry-layout ${isRunbook ? 'with-runbook' : ''}">
      <div class="prose">${renderMarkdown(entry.body)}</div>
      ${isRunbook ? '<div id="runbook-host"></div>' : ''}
    </div>
    <a class="edit-link" href="/admin/edit/${esc(entry.slug)}" data-edit-any-only>Редагувати в адмінці</a>
    <div id="related"></div>
  </article>`

  // Placeholders live in fenced/inline code of the body and in runbook step commands/details.
  const steps = isRunbook ? entry.steps : []
  const vars = entryVars({ markdown: [entry.body, ...steps.map((s) => s.details)], code: steps.flatMap((s) => [s.title, s.command]) })
  const article = main.querySelector('article')
  let panel = { values: () => [], cleanup: () => {} }
  const stopRunbook = isRunbook ? mountRunbook(main.querySelector('#runbook-host'), entry, { getVars: () => panel.values() }) : null
  panel = mountVarsPanel(main.querySelector('#vars-host'), article, vars)
  api.list({ section: entry.section, limit: 5 })
    .then((r) => {
      const host = main.querySelector('#related')
      const sectionsById = Object.fromEntries(meta.sections.map((s) => [s.id, s]))
      if (host && !signal?.aborted) host.innerHTML = related(r.data, entry.slug, sectionsById)
    })
    .catch(() => {})

  return () => {
    stopRunbook?.()
    panel.cleanup()
    document.title = 'Опорник — база знань сисадміна'
  }
}
