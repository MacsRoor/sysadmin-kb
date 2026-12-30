// Service-worker caching rules as pure functions (unit-tested; imported by /sw.js).
// Fail-closed: anything not explicitly allow-listed is passed straight to the network and never stored.
// Authenticated / private / no-store traffic (CMS, users, sessions, audit, auth) is never cached: only the explicit
// public read API below is. Drafts never reach a public route, so they cannot land in the offline copy either.

import { matchRoute } from './router.js'

export const CACHE_PREFIX = 'kb-'
export const API_CACHE_PREFIX = 'kb-api-'
export const MAX_API_ENTRIES = 150
export const NETWORK_TIMEOUT_MS = 4000
/** Response header the SW adds when it answers an API call from its offline copy. */
export const OFFLINE_HEADER = 'X-KB-Offline'
export const CLEAR_API_MESSAGE = 'kb:clear-api'

export const cacheNames = (version) => ({ shell: `kb-shell-v${version}`, api: `kb-api-v${version}` })

/**
 * App shell: everything the public UI and all 7 tools need without network — precached on install, served
 * cache-first (no revalidation: a release bumps VERSION, which means new caches). A test keeps it in sync with public/.
 */
export const SHELL_ASSETS = [
  '/', '/manifest.webmanifest', '/favicon.svg', '/css/app.css',
  '/icons/icon.svg', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/icon-maskable-512.png', '/icons/apple-touch-icon.png',
  '/js/api.js', '/js/auth-state.js', '/js/dom.js', '/js/google-login.js', '/js/highlight.js', '/js/lazy.js', '/js/main.js', '/js/markdown.js',
  '/js/offline.js', '/js/palette.js', '/js/router.js', '/js/sw-policy.js', '/js/tag-filter.js', '/js/template-vars.js',
  '/js/tools/asn1.js', '/js/tools/chmod.js', '/js/tools/cidr.js', '/js/tools/cmd-builder.js', '/js/tools/config-fields.js',
  '/js/tools/cron.js', '/js/tools/nginx-proxy.js', '/js/tools/systemd-unit.js', '/js/tools/x509.js',
  '/js/views/entry-item.js', '/js/views/entry.js', '/js/views/guides.js', '/js/views/home.js', '/js/views/legal.js', '/js/views/not-found.js',
  '/js/views/popover-core.js', '/js/views/runbook.js', '/js/views/select-field.js', '/js/views/select-popover.js', '/js/views/tag-popover.js',
  '/js/views/tools.js', '/js/views/tools/chmod.js', '/js/views/tools/cidr.js', '/js/views/tools/commands.js',
  '/js/views/tools/cron.js', '/js/views/tools/nginx.js', '/js/views/tools/systemd.js', '/js/views/tools/ui.js',
  '/js/views/tools/x509.js', '/js/views/vars-panel.js',
]

/**
 * CMS code: not precached (sign-in and every admin API call need the network anyway, so offline it could not do
 * anything). Still 'shell' requests: cached on first online use, cache-first after that, dropped with the version.
 */
export const ONLINE_ONLY_ASSETS = [
  '/js/editor-rules.js', '/js/tag-suggest.js',
  '/js/views/admin.js', '/js/views/admin-access.js', '/js/views/admin-audit.js', '/js/views/admin-editor.js', '/js/views/admin-entries.js',
  '/js/views/admin-sessions.js', '/js/views/admin-ui.js', '/js/views/admin-users.js',
]

/** Parallel downloads for precache / self-heal: a few at a time, like a browser's per-host limit. */
export const PRECACHE_CONCURRENCY = 6

/**
 * Runs `task` for every item, at most `limit` at once. Each item is on its own: a rejection is collected, never
 * aborts the others. Resolves to the items whose task failed (in input order).
 */
export async function eachLimited(items, limit, task) {
  const failed = new Set()
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++]
      try {
        await task(item)
      } catch {
        failed.add(item)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker))
  return items.filter((item) => failed.has(item))
}

/** The only API routes whose answers may be stored: public, read-only, identical for every visitor. */
const PUBLIC_API = [/^\/api\/meta$/, /^\/api\/entries$/, /^\/api\/entries\/[a-z0-9-]{1,120}$/]
const SHELL_PATH = /^\/(?:$|manifest\.webmanifest$|favicon\.svg$|(?:css|js|icons)\/[A-Za-z0-9_./-]+$)/
const NEVER_HEADERS = ['authorization', 'x-kb-fresh']

const headerValue = (headers, name) => {
  if (!headers) return null
  if (typeof headers.get === 'function') return headers.get(name)
  const key = Object.keys(headers).find((k) => k.toLowerCase() === name.toLowerCase())
  return key === undefined ? null : headers[key]
}

/**
 * What the SW does with a request: 'api' (network-first + offline copy), 'shell' (cache-first, versioned),
 * 'navigate' (network-first, cached app shell offline) or 'bypass' (not touched at all).
 */
export function classifyRequest({ method, url, headers, mode }, origin) {
  if (String(method).toUpperCase() !== 'GET') return 'bypass'
  let parsed
  try { parsed = new URL(url) } catch { return 'bypass' }
  if (parsed.origin !== origin) return 'bypass'
  if (NEVER_HEADERS.some((name) => headerValue(headers, name) !== null)) return 'bypass'
  const path = parsed.pathname
  if (path === '/api' || path.startsWith('/api/')) {
    return PUBLIC_API.some((re) => re.test(path)) ? 'api' : 'bypass'
  }
  if (path === '/sw.js') return 'bypass'
  // Only app pages get the offline shell; /sitemap.xml, /robots.txt, unknown paths go straight to the network.
  // A navigation's own response is never stored (only `/` refreshes the shell), so /admin* and 404s never land in a cache.
  if (mode === 'navigate') return matchRoute(path) ? 'navigate' : 'bypass'
  return SHELL_PATH.test(path) && !path.includes('..') ? 'shell' : 'bypass'
}

function cacheDirectives(headers) {
  return String(headerValue(headers, 'cache-control') ?? '').toLowerCase().split(',').map((part) => part.trim().split('=')[0])
}

/**
 * May this response be stored? Always: 200, same-origin, no `private` / `no-store`.
 * API answers must also say `public` explicitly (an unmarked answer is treated as private).
 */
export function isCacheableResponse({ status, type, headers }, { requirePublic = true } = {}) {
  if (status !== 200) return false
  if (type && !['basic', 'default'].includes(type)) return false
  const directives = cacheDirectives(headers)
  if (directives.includes('private') || directives.includes('no-store')) return false
  return !requirePublic || directives.includes('public')
}

/** Cache names from older versions (or unknown kb-* names) to delete on activate. */
export function staleCaches(keys, version) {
  const keep = Object.values(cacheNames(version))
  return keys.filter((key) => key.startsWith(CACHE_PREFIX) && !keep.includes(key))
}

/** Shell files not (or no longer) in the cache, given the cached request paths. */
export const missingAssets = (cachedPaths) => {
  const have = new Set(cachedPaths)
  return SHELL_ASSETS.filter((path) => !have.has(path))
}

export const HEAL_COOLDOWN_MS = 10 * 60 * 1000

/** Self-heal throttle: never retry within the cooldown after a failure (no background traffic storm on 404s). */
export const canHeal = (lastFailureAt, now) => !lastFailureAt || now - lastFailureAt >= HEAL_COOLDOWN_MS

export const apiCaches = (keys) => keys.filter((key) => key.startsWith(API_CACHE_PREFIX))

/** Oldest-first request keys to evict so at most `max` remain (Cache.keys() keeps insertion order). */
export const keysToTrim = (keys, max = MAX_API_ENTRIES) => (keys.length > max ? keys.slice(0, keys.length - max) : [])

/** Messages from pages: only our own origin, only known types. → 'clear-api' | null */
export function messageAction(data, sourceOrigin, origin) {
  if (sourceOrigin !== undefined && sourceOrigin !== '' && sourceOrigin !== origin) return null
  return data && typeof data === 'object' && data.type === CLEAR_API_MESSAGE ? 'clear-api' : null
}
