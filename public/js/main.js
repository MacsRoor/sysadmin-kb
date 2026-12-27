// App shell: clean-URL router (History API), sidebar, theme, global shortcuts and copy buttons.
import { api } from './api.js'
import { checkAuth } from './auth-state.js'
import { installGoogleButtonReset } from './google-login.js'
import { $, $$, copyText, esc, store, toast } from './dom.js'
import { initPalette, openPalette } from './palette.js'
import { renderAdmin } from './views/admin.js'
import { renderEntry } from './views/entry.js'
import { renderHome } from './views/home.js'
import { renderGuides } from './views/guides.js'
import { renderLegal } from './views/legal.js'
import { renderNotFound } from './views/not-found.js'
import { enhanceSelects } from './views/select-field.js'
import { TOOL_TABS, renderTools } from './views/tools.js'
import { initOffline, isOfflineError, offlineNoticeHtml } from './offline.js'
import { legacyHashUrl, matchRoute, normalizePath, shouldIntercept } from './router.js'

const main = $('#main')
let cleanup = null
let metaPromise = null

/** The part of the URL a page depends on (the hash is only in-page anchors like #main). */
const currentUrl = () => `${location.pathname}${location.search}`

/** In-app navigation: a new history entry (or a replaced one) and a re-render; same URL → nothing to do,
 *  unless `force` (re-render the current page, e.g. after a status change in the CMS). */
function navigate(url, { replace = false, force = false } = {}) {
  const target = new URL(url, location.origin)
  const next = `${target.pathname}${target.search}`
  if (next === currentUrl() && !replace && !force) return
  if (!mayLeave()) return
  if (force) renderedUrl = null
  history[replace ? 'replaceState' : 'pushState'](null, '', next)
  onLocationChange({ approved: true }) // already asked: don't prompt twice
}

/**
 * A view with unsaved work (the CMS editor) registers a guard: in-app navigation, Back/Forward and the palette all
 * ask it first. The guard returns true to allow leaving.
 */
let leaveGuard = null
const mayLeave = () => !leaveGuard || leaveGuard()

/** A view rewrote its own URL (filters): the page shown IS this URL now, so a link back to it must re-render. */
function replaceUrl(url) {
  history.replaceState(null, '', url)
  renderedUrl = currentUrl()
}

export const ctx = {
  setLeaveGuard(guard) { leaveGuard = guard },
  replaceUrl,
  meta(fresh = false) {
    if (!metaPromise || fresh) metaPromise = api.meta({ fresh }).catch((error) => { metaPromise = null; throw error })
    return metaPromise
  },
  navigate,
  async refreshSidebar() { await renderSidebar(true) },
}

const VIEWS = {
  home: (p, q) => renderHome(main, q, ctx),
  entry: (p, q) => renderEntry(main, p[0], q, ctx),
  tools: (p) => renderTools(main, p[0] ?? 'chmod'),
  legal: (p) => renderLegal(main, p[0]),
  guides: () => renderGuides(main),
  admin: (p, q) => renderAdmin(main, { mode: p[0] ?? p[1] ?? 'list', slug: p[2], query: q }, ctx),
}

function parseLocation() {
  return { path: normalizePath(location.pathname), query: new URLSearchParams(location.search) }
}

function markNav(path, query) {
  const section = path === '/' && query.get('kind') === 'runbook' ? 'runbooks' : path.startsWith('/tools') ? 'tools' : path.startsWith('/admin') ? 'admin' : path === '/guides' ? 'guides' : path === '/' ? 'home' : ''
  $$('.nav a').forEach((a) => a.classList.toggle('active', a.dataset.nav === section))
  $$('.side-list a').forEach((a) => a.classList.toggle('active', a.getAttribute('href') === currentUrl()))
}

let routeController = null
let lastPath = null
let renderedUrl = null

/**
 * Old `#/…` links become clean URLs in place (no reload, no extra history entry); `/tools/` loses its slash.
 * Returns true when the URL was rewritten.
 */
function upgradeUrl() {
  const legacy = legacyHashUrl(location.hash)
  const clean = legacy ?? `${normalizePath(location.pathname)}${location.search}${location.hash}`
  if (clean === `${location.pathname}${location.search}${location.hash}`) return false
  history.replaceState(null, '', clean)
  return true
}

/** popstate / hashchange / navigate: re-render only when the page URL really changed (#main is just a scroll). */
function onLocationChange({ approved = false } = {}) {
  upgradeUrl()
  if (currentUrl() === renderedUrl) return
  if (!approved && !mayLeave()) { history.pushState(null, '', renderedUrl); return } // Back/Forward cancelled: stay put
  // SEO tags the Worker put into <head> (canonical, Open Graph, JSON-LD, noindex) describe only the page it served.
  $$('link[rel="canonical"], meta[property^="og:"], meta[name="robots"], script[type="application/ld+json"]').forEach((el) => el.remove())
  route()
  main.focus({ preventScroll: true })
}

function initLinks() {
  document.addEventListener('click', (event) => {
    const anchor = event.target.closest?.('a[href]')
    if (!shouldIntercept(event, anchor, location.origin)) return
    event.preventDefault()
    closeMenu()
    const url = new URL(anchor.getAttribute('href'), location.origin)
    navigate(`${url.pathname}${url.search}`)
  })
  window.addEventListener('popstate', onLocationChange)
  window.addEventListener('hashchange', onLocationChange) // a pasted old #/… link while the app is open
}

function closeMenu() {
  $('#main-nav').classList.remove('open')
  $('#menu-toggle').setAttribute('aria-expanded', 'false')
}

function initMenu() {
  const toggle = $('#menu-toggle')
  toggle.addEventListener('click', (event) => {
    event.stopPropagation()
    const open = $('#main-nav').classList.toggle('open')
    toggle.setAttribute('aria-expanded', String(open))
  })
  document.addEventListener('click', (event) => { if (!event.target.closest('#main-nav')) closeMenu() })
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeMenu() })
}

/** Each navigation gets its own AbortSignal; views bail out after an await if it fired. */
async function route() {
  if (typeof cleanup === 'function') cleanup()
  cleanup = null
  leaveGuard = null // the guard belongs to the page being left
  routeController?.abort()
  routeController = new AbortController()
  const { signal } = routeController
  ctx.signal = signal
  const { path, query } = parseLocation()
  renderedUrl = currentUrl()
  closeMenu()
  if (path !== lastPath) window.scrollTo(0, 0) // new page starts at the top; filter tweaks keep position
  lastPath = path
  markNav(path, query)
  const found = matchRoute(path)
  if (!found) {
    cleanup = renderNotFound(main, { path }) // noindex too: the Worker 404s real misses itself, this covers the SPA
    return
  }
  try {
    const result = await VIEWS[found.name](found.params, query)
    if (signal.aborted) { if (typeof result === 'function') result(); return }
    cleanup = result
  } catch (error) {
    if (!signal.aborted) main.innerHTML = isOfflineError(error) ? offlineNoticeHtml('Ця сторінка') : `<div class="empty"><b>ERR</b>${esc(error.message)}</div>`
  }
}

// The sidebar is display:none below 961px (CSS). Don't spend Worker requests filling a hidden panel:
// render it only while it's visible, and catch up the first time the viewport grows past the breakpoint.
const sidebarVisible = window.matchMedia('(min-width: 961px)')
let sidebarPending = false
sidebarVisible.addEventListener?.('change', (event) => { if (event.matches && sidebarPending) renderSidebar() })

async function renderSidebar(fresh = false) {
  if (!sidebarVisible.matches) { sidebarPending = true; return }
  sidebarPending = false
  const side = $('#sidebar')
  try {
    const [meta, incidents] = await Promise.all([
      ctx.meta(fresh),
      api.list({ kind: 'runbook', sort: 'severity', limit: 8 }, { fresh }),
    ])
    side.innerHTML = `
      <ul class="side-list">
        <li><a href="/">Усі записи<span class="side-count">${meta.sections.reduce((n, s) => n + s.count, 0)}</span></a></li>
      </ul>
      <div class="side-title">Розділи</div>
      <ul class="side-list">
        ${meta.sections.map((s) => `<li><a href="/?section=${esc(s.id)}">${esc(s.title)}<span class="side-count">${s.count}</span></a></li>`).join('')}
      </ul>
      <div class="side-title">Runbooks</div>
      <ul class="side-list">
        ${incidents.data.map((e) => `<li><a class="side-incident" href="/entry/${esc(e.slug)}" title="${esc(e.title)}"><span class="sev-dot sev-${esc(e.severity)}" aria-hidden="true"></span><span class="side-text">${esc(e.title)}</span></a></li>`).join('')}
      </ul>
      <div class="side-title">Інструменти</div>
      <ul class="side-list">
        ${TOOL_TABS.map(([id, label]) => `<li><a href="/tools/${id}">${esc(label)}</a></li>`).join('')}
      </ul>`
    markNav(parseLocation().path, parseLocation().query)
  } catch {
    side.innerHTML = '<p class="muted">Не вдалося завантажити розділи.</p>'
  }
}

/** Light by default; follows the OS until the visitor picks a theme explicitly. */
function initTheme() {
  const systemDark = window.matchMedia?.('(prefers-color-scheme: dark)')
  const effective = () => document.documentElement.dataset.theme ?? (systemDark?.matches ? 'dark' : 'light')
  const paint = () => {
    const dark = effective() === 'dark'
    $('#theme-toggle').setAttribute('aria-pressed', String(dark))
    $('meta[name="theme-color"]').setAttribute('content', dark ? '#0e0f11' : '#ffffff')
  }
  const saved = store.get('kb.theme', null)
  if (saved === 'light' || saved === 'dark') document.documentElement.dataset.theme = saved
  paint()
  systemDark?.addEventListener?.('change', paint)
  $('#theme-toggle').addEventListener('click', () => {
    const next = effective() === 'dark' ? 'light' : 'dark'
    document.documentElement.dataset.theme = next
    store.set('kb.theme', next)
    paint()
  })
}

function isTyping(target) {
  return target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
}

function moveCardSelection(delta) {
  const cards = $$('.entry-item')
  if (!cards.length) return
  const current = cards.indexOf(document.activeElement)
  const next = cards[Math.max(0, Math.min(cards.length - 1, current === -1 ? 0 : current + delta))]
  next.focus()
  next.scrollIntoView({ block: 'nearest' })
}

function initShortcuts() {
  let pendingG = false
  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault()
      openPalette()
      return
    }
    if (event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target) || document.querySelector('dialog[open]')) return
    if (pendingG) {
      pendingG = false
      const target = { h: '/', r: '/?kind=runbook&sort=severity', t: '/tools', a: '/admin' }[event.key]
      if (target) { event.preventDefault(); navigate(target) }
      return
    }
    if (event.key === '/') { event.preventDefault(); openPalette() }
    else if (event.key === '?') { event.preventDefault(); $('#help').showModal() }
    else if (event.key === 'g') { pendingG = true; setTimeout(() => { pendingG = false }, 1200) }
    else if (event.key === 'j') moveCardSelection(1)
    else if (event.key === 'k') moveCardSelection(-1)
    else if (event.key === 'c') $('.code [data-copy]')?.click()
  })
}

function initCopyButtons() {
  document.addEventListener('click', async (event) => {
    const wrapButton = event.target.closest('[data-wrap]')
    if (wrapButton) {
      const on = wrapButton.closest('.code').classList.toggle('wrap')
      wrapButton.setAttribute('aria-pressed', String(on))
      return
    }
    const button = event.target.closest('[data-copy]')
    if (!button) return
    const code = button.closest('.code')?.querySelector('pre code')?.textContent ?? ''
    const copied = await copyText(code)
    button.textContent = copied ? 'скопійовано ✓' : 'не вдалося'
    button.classList.toggle('done', copied)
    if (copied) toast('Скопійовано ✓')
    else toast('Не вдалося скопіювати — виділіть текст вручну', 'error')
    setTimeout(() => { button.textContent = 'копіювати'; button.classList.remove('done') }, 1600)
  })
}

initTheme()
initOffline() // service worker + offline indicator (no-op where service workers are unavailable)
initMenu()
installGoogleButtonReset() // Back from Google restores a clickable button, not a stuck spinner
initShortcuts()
initCopyButtons()
enhanceSelects(document.body) // every <select> (admin, tools) → the filter-style dropdown
initPalette(ctx)
$('#open-palette').addEventListener('click', () => openPalette())
$('#help-open').addEventListener('click', () => $('#help').showModal())
initLinks()
upgradeUrl() // /#/e/slug, /#/tools/chmod… (old bookmarks, reports) → /entry/slug, /tools/chmod before the first route
checkAuth() // silent: reveals admin-only controls only if a valid session/token exists
renderSidebar()
route()
