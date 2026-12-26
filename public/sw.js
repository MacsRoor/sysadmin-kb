// Offline service worker (module). Rules live in /js/sw-policy.js (unit-tested); this file only wires events.
// Bump VERSION with every release (a test keeps it equal to package.json): new caches, old ones are deleted.
import {
  CLEAR_API_MESSAGE, NETWORK_TIMEOUT_MS, OFFLINE_HEADER, SHELL_ASSETS,
  apiCaches, cacheNames, canHeal, classifyRequest, isCacheableResponse, keysToTrim, messageAction, missingAssets, staleCaches,
} from '/js/sw-policy.js'

const VERSION = '0.6.0'
const CACHES = cacheNames(VERSION)
let apiGeneration = 0 // bumped on every clear: a response that started before a clear is never stored after it

const precache = (cache, urls) => cache.addAll(urls.map((url) => new Request(url, { cache: 'reload' })))

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHES.shell).then((cache) => precache(cache, SHELL_ASSETS)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(staleCaches(keys, VERSION).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  )
})

/**
 * Self-heal: the shell cache can be wiped behind our back (storage pressure, "clear site data", filtering
 * software that injects into service workers). After an online page load, re-fetch whatever is missing.
 */
let healing = null
let healFailedAt = 0 // after any failed file (404, offline, 5xx) wait HEAL_COOLDOWN_MS before trying again
function ensureShell() {
  if (healing || !canHeal(healFailedAt, Date.now())) return healing ?? Promise.resolve()
  healing = caches.open(CACHES.shell)
    .then(async (cache) => {
      const missing = missingAssets((await cache.keys()).map((request) => new URL(request.url).pathname))
      // One file at a time, each on its own: a single 404 never blocks the rest (no all-or-nothing precache).
      let failed = false
      for (const url of missing) {
        try {
          const response = await fetch(new Request(url, { cache: 'reload' }))
          if (isCacheableResponse(response, { requirePublic: false })) await cache.put(url, response)
          else failed = true
        } catch {
          failed = true
        }
      }
      if (failed) healFailedAt = Date.now()
    })
    .catch(() => { healFailedAt = Date.now() })
    .finally(() => { healing = null })
  return healing
}

const timeout = (promise, ms) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('timeout')), ms)
  promise.then((value) => { clearTimeout(timer); resolve(value) }, (error) => { clearTimeout(timer); reject(error) })
})

/** Same body and status, plus a marker header, so the page can tell it is looking at a saved copy. */
function markOffline(response) {
  const headers = new Headers(response.headers)
  headers.set(OFFLINE_HEADER, '1')
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

async function trimApiCache(cache) {
  const keys = await cache.keys()
  await Promise.all(keysToTrim(keys).map((request) => cache.delete(request)))
}

/** Public API: fresh from the network; on failure or after the timeout, the last public 200 copy. */
async function networkFirst(event, request) {
  const generation = apiGeneration
  const network = fetch(request).then(async (response) => {
    if (generation === apiGeneration && isCacheableResponse(response, { requirePublic: true })) {
      const cache = await caches.open(CACHES.api)
      await cache.put(request, response.clone())
      await trimApiCache(cache)
    }
    return response
  })
  event.waitUntil(network.then(() => undefined, () => undefined))
  try {
    return await timeout(network, NETWORK_TIMEOUT_MS)
  } catch {
    const saved = await caches.match(request, { cacheName: CACHES.api })
    return saved ? markOffline(saved) : network // no copy: the page sees the real network error
  }
}

/** App shell: instant from cache, refreshed in the background. */
async function staleWhileRevalidate(event, request) {
  const cache = await caches.open(CACHES.shell)
  const cached = await cache.match(request)
  const network = fetch(request).then(async (response) => {
    if (isCacheableResponse(response, { requirePublic: false })) await cache.put(request, response.clone())
    return response
  })
  if (cached) {
    event.waitUntil(network.then(() => undefined, () => undefined))
    return cached
  }
  return network
}

/** Page loads (/, /privacy, …): network first so a new release shows up; offline → the cached shell. */
async function navigate(event, request) {
  try {
    const response = await timeout(fetch(request), NETWORK_TIMEOUT_MS)
    if (new URL(request.url).pathname === '/' && isCacheableResponse(response, { requirePublic: false })) {
      const copy = response.clone()
      event.waitUntil(caches.open(CACHES.shell).then((cache) => cache.put('/', copy)))
    }
    event.waitUntil(ensureShell())
    return response
  } catch {
    const shell = await caches.match('/', { cacheName: CACHES.shell })
    return shell ?? Response.error()
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  const kind = classifyRequest(request, self.location.origin)
  if (kind === 'api') event.respondWith(networkFirst(event, request))
  else if (kind === 'shell') event.respondWith(staleWhileRevalidate(event, request))
  else if (kind === 'navigate') event.respondWith(navigate(event, request))
  // 'bypass': not handled — the browser goes to the network as if there were no service worker.
})

async function clearApi() {
  apiGeneration += 1
  const keys = await caches.keys()
  await Promise.all(apiCaches(keys).map((key) => caches.delete(key)))
}

self.addEventListener('message', (event) => {
  if (messageAction(event.data, event.origin, self.location.origin) !== 'clear-api') return
  event.waitUntil(clearApi().then(() => event.source?.postMessage({ type: `${CLEAR_API_MESSAGE}:done` })))
})
