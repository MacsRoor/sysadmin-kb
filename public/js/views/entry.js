// Entry page: article/cheatsheet body + interactive runbook panel + related entries.
import { api } from '../api.js'
import { esc, formatDate, kindBadge, severityBadge } from '../dom.js'
import { renderMarkdown } from '../markdown.js'
import { mountRunbook } from './runbook.js'

function related(items, current) {
  const others = items.filter((e) => e.slug !== current).slice(0, 4)
  if (!others.length) return ''
  return `<h2 class="side-title">Поруч у розділі</h2><div class="cards">${others.map((e) => `
    <a class="card" href="#/e/${esc(e.slug)}"><div class="card-top">${kindBadge(e.kind)}</div><h3>${esc(e.title)}</h3><p>${esc(e.summary)}</p></a>`).join('')}</div>`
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
    <div class="crumbs"><a href="#/">~/kb</a> / <a href="#/?section=${esc(entry.section)}">${esc(section?.title ?? entry.section)}</a> / ${esc(entry.slug)}</div>
    <header class="entry-head">
      <div class="entry-meta">${kindBadge(entry.kind)} ${severityBadge(entry.severity)}
        <span>оновлено ${esc(formatDate(entry.updatedAt))}</span>
        ${entry.tags.map((t) => `<a class="chip" href="#/?tag=${encodeURIComponent(t)}">#${esc(t)}</a>`).join('')}
      </div>
      <h1>${esc(entry.title)}</h1>
      ${entry.summary ? `<p class="entry-summary">${esc(entry.summary)}</p>` : ''}
    </header>
    <div class="entry-layout ${isRunbook ? 'with-runbook' : ''}">
      <div class="prose">${renderMarkdown(entry.body)}</div>
      ${isRunbook ? '<div id="runbook-host"></div>' : ''}
    </div>
    <a class="edit-link" href="#/admin/edit/${esc(entry.slug)}" data-admin-only>✎ Редагувати в адмінці</a>
    <div id="related"></div>
  </article>`

  const stopRunbook = isRunbook ? mountRunbook(main.querySelector('#runbook-host'), entry) : null
  api.list({ section: entry.section, limit: 5 })
    .then((r) => {
      const host = main.querySelector('#related')
      if (host && !signal?.aborted) host.innerHTML = related(r.data, entry.slug)
    })
    .catch(() => {})

  return () => {
    stopRunbook?.()
    document.title = 'Опорник — база знань сисадміна'
  }
}
