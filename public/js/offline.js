// Offline support on the page side: registers /sw.js, shows a small offline indicator, clears the SW API cache
// after admin mutations / logout, and renders a friendly notice when something is not available offline.
import { esc } from './dom.js'

const CLEAR_API_MESSAGE = 'kb:clear-api' // same value as sw-policy.js (kept out of the page bundle import graph)
const API_CACHE_PREFIX = 'kb-api-'

let failed = false // a request failed for network reasons (or came from the offline copy) since the last success
let pill = null

/** Service workers need a secure context; localhost counts as secure for local QA. */
export function canUseServiceWorker(nav = globalThis.navigator, loc = globalThis.location) {
  if (!nav || !('serviceWorker' in nav) || !loc) return false
  return loc.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(loc.hostname)
}

export const shouldShowOffline = ({ online, networkFailed }) => online === false || networkFailed === true

function paint() {
  if (!pill) return
  pill.hidden = !shouldShowOffline({ online: globalThis.navigator?.onLine, networkFailed: failed })
}

/** api.js reports every request outcome: ok = fresh from the network, false = offline copy or network error. */
export function reportNetwork(ok) {
  if (failed === !ok) return
  failed = !ok
  paint()
}

/** `wrap: false` returns only the content, for a container that already is an `.empty` box. */
export function offlineNoticeHtml(what = 'Цей запис', { wrap = true } = {}) {
  const inner = `<b>Офлайн</b>
    <p>${esc(what)} ще не відкривали на цьому пристрої, тому збереженої копії немає. Підключіться до мережі й спробуйте ще раз.</p>
    <p class="muted">Без мережі доступні раніше відкриті записи й усі інструменти.</p>
    <div class="suggest"><a class="btn" href="/">До бібліотеки</a><a class="btn" href="/tools">Інструменти</a></div>`
  return wrap ? `<div class="empty offline-notice" role="status">${inner}</div>` : inner
}

/** True when an ApiError means "no network" (not 404 / 5xx from a live server). */
export const isOfflineError = (error) => Boolean(error) && error.status === 0

/**
 * Drops every cached public API answer (kb-api-*): via the service worker (it also stops in-flight responses
 * from being stored) and directly through the Cache API, so it works even before a SW controls the page.
 */
export async function clearApiCache() {
  try {
    globalThis.navigator?.serviceWorker?.controller?.postMessage({ type: CLEAR_API_MESSAGE })
  } catch { /* no SW: nothing to tell */ }
  try {
    if (!globalThis.caches) return
    const keys = await caches.keys()
    await Promise.all(keys.filter((key) => key.startsWith(API_CACHE_PREFIX)).map((key) => caches.delete(key)))
  } catch { /* storage blocked (private mode): nothing cached either */ }
}

export function initOffline() {
  pill = document.createElement('div')
  pill.className = 'offline-pill'
  pill.id = 'offline-pill'
  pill.setAttribute('role', 'status')
  pill.hidden = true
  pill.innerHTML = '<span class="offline-dot" aria-hidden="true"></span><span>Офлайн · показано збережені дані</span>'
  document.body.append(pill)
  window.addEventListener('online', () => { failed = false; paint() })
  window.addEventListener('offline', paint)
  paint()
  if (!canUseServiceWorker()) return
  // After `load`: the first visit's precache must not compete with the page's own first render for bandwidth.
  whenLoaded(registerWorker)
}

/** Runs `fn` once the page has finished loading (right away if it already has). */
export function whenLoaded(fn, doc = document, win = window) {
  if (doc.readyState === 'complete') fn()
  else win.addEventListener('load', () => fn(), { once: true })
}

function registerWorker() {
  // Registration problems (unsupported module workers, blocked storage) only mean "no offline mode".
  navigator.serviceWorker.register('/sw.js', { type: 'module', scope: '/', updateViaCache: 'none' }).catch(() => {})
}
