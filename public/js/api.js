// Thin fetch wrapper around the Worker API. Admin calls never hit the HTTP cache.
// After an admin create/update/delete, this tab reads public data fresh for a while (see markContentChanged);
// ordinary visitors keep the normal browser + edge caching.
import { store } from './dom.js'
import { clearApiCache, reportNetwork } from './offline.js'

const TOKEN_KEY = 'kb.admin.token'
const CHANGED_KEY = 'kb.content-changed-at'
/** Public GETs are cached `max-age=60, stale-while-revalidate=600` (+ 120 s at the edge): cover all of it. */
export const FRESH_WINDOW_MS = 11 * 60 * 1000
export const FRESH_HEADER = 'X-KB-Fresh'

/** Called after an admin mutation: older cached copies of lists / meta / entries are now stale for this tab. */
export function markContentChanged(now = Date.now()) {
  store.set(CHANGED_KEY, now, sessionStorage)
}

export function contentRecentlyChanged(now = Date.now()) {
  const at = Number(store.get(CHANGED_KEY, 0, sessionStorage))
  return at > 0 && now - at < FRESH_WINDOW_MS
}

export class ApiError extends Error {
  constructor(status, message, details = {}) {
    super(message)
    this.status = status
    this.details = details
  }
}

export const adminToken = {
  get: () => store.get(TOKEN_KEY, '', sessionStorage),
  set: (token) => store.set(TOKEN_KEY, token || null, sessionStorage),
}

async function request(path, { method = 'GET', body, admin = false, fresh = false } = {}) {
  const headers = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  // Right after this tab changed content: skip the browser copy ('reload' also stores the fresh answer)
  // and ask the Worker to skip its edge copy (honoured for admins only).
  const refresh = !admin && method === 'GET' && contentRecentlyChanged()
  if (refresh) headers[FRESH_HEADER] = '1'
  // Token login sends a Bearer header; Google login relies on the HttpOnly session cookie (sent automatically).
  if ((admin || refresh) && adminToken.get()) headers.Authorization = `Bearer ${adminToken.get()}`
  let response
  try {
    response = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: admin || fresh ? 'no-store' : refresh ? 'reload' : 'default',
    })
  } catch {
    reportNetwork(false)
    throw new ApiError(0, 'Немає з’єднання з сервером.')
  }
  // The service worker marks answers it served from its offline copy.
  reportNetwork(response.headers.get('X-KB-Offline') !== '1')
  const json = await response.json().catch(() => ({}))
  if (!response.ok || json.success === false) {
    throw new ApiError(response.status, json.error ?? `HTTP ${response.status}`, json)
  }
  return json
}

async function mutate(path, method, body) {
  const result = await request(path, { method, body, admin: true })
  markContentChanged()
  await clearApiCache() // the offline copies of lists / meta / entries are stale now
  return result
}

function query(params) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value))
  }
  const text = search.toString()
  return text ? `?${text}` : ''
}

const enc = encodeURIComponent

export const api = {
  meta: (opts = {}) => request('/api/meta', opts).then((r) => r.data),
  list: (params, opts = {}) => request(`/api/entries${query(params)}`, opts),
  entry: (slug, opts = {}) => request(`/api/entries/${enc(slug)}`, opts).then((r) => r.data),
  checkSession: () => request('/api/admin/session', { admin: true }),
  me: () => request('/api/auth/me', { fresh: true }).then((r) => r.data),
  authStatus: () => request('/api/auth/status', { fresh: true }).then((r) => r.data),
  logout: () => request('/api/auth/logout', { method: 'POST', fresh: true }),
  // CMS entries (drafts are only ever served here, never by the public routes above)
  cmsList: (params) => request(`/api/admin/entries${query(params)}`, { admin: true }),
  cmsEntry: (slug) => request(`/api/admin/entries/${enc(slug)}`, { admin: true }).then((r) => r.data),
  create: (entry) => mutate('/api/admin/entries', 'POST', entry).then((r) => r.data),
  update: (slug, entry) => mutate(`/api/admin/entries/${enc(slug)}`, 'PUT', entry).then((r) => r.data),
  transition: (slug, to) => mutate(`/api/admin/entries/${enc(slug)}/transition`, 'POST', { to }).then((r) => r.data),
  trash: (slug) => mutate(`/api/admin/entries/${enc(slug)}`, 'DELETE').then((r) => r.data),
  restore: (slug) => mutate(`/api/admin/entries/${enc(slug)}/restore`, 'POST').then((r) => r.data),
  purge: (slug) => mutate(`/api/admin/entries/${enc(slug)}/purge`, 'DELETE').then((r) => r.data),
  // IAM (super_admin) and own sessions
  users: () => request('/api/users', { admin: true }).then((r) => r.data.items),
  invite: (body) => request('/api/users', { method: 'POST', body, admin: true }).then((r) => r.data),
  setRole: (id, role) => request(`/api/users/${id}/role`, { method: 'PUT', body: { role }, admin: true }).then((r) => r.data),
  setStatus: (id, status) => request(`/api/users/${id}/status`, { method: 'PUT', body: { status }, admin: true }).then((r) => r.data),
  anonymize: (id) => request(`/api/users/${id}/anonymize`, { method: 'POST', admin: true }).then((r) => r.data),
  revokeUserSessions: (id) => request(`/api/users/${id}/sessions`, { method: 'DELETE', admin: true }).then((r) => r.data),
  audit: (params) => request(`/api/audit${query(params)}`, { admin: true }),
  sessions: () => request('/api/sessions', { admin: true }).then((r) => r.data),
  endSession: (id) => request(`/api/sessions/${id}`, { method: 'DELETE', admin: true }).then((r) => r.data),
  endOtherSessions: () => request('/api/sessions', { method: 'DELETE', admin: true }).then((r) => r.data),
}
