// Thin fetch wrapper around the Worker API. Admin calls never hit the HTTP cache.
import { store } from './dom.js'

const TOKEN_KEY = 'kb.admin.token'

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
  // Token login sends a Bearer header; Google login relies on the HttpOnly session cookie (sent automatically).
  if (admin && adminToken.get()) headers.Authorization = `Bearer ${adminToken.get()}`
  let response
  try {
    response = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: admin || fresh ? 'no-store' : 'default',
    })
  } catch {
    throw new ApiError(0, 'Немає з’єднання з сервером.')
  }
  const json = await response.json().catch(() => ({}))
  if (!response.ok || json.success === false) {
    throw new ApiError(response.status, json.error ?? `HTTP ${response.status}`, json)
  }
  return json
}

function query(params) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value))
  }
  const text = search.toString()
  return text ? `?${text}` : ''
}

export const api = {
  meta: (opts = {}) => request('/api/meta', opts).then((r) => r.data),
  list: (params, opts = {}) => request(`/api/entries${query(params)}`, opts),
  entry: (slug, opts = {}) => request(`/api/entries/${encodeURIComponent(slug)}`, opts).then((r) => r.data),
  checkSession: () => request('/api/admin/session', { admin: true }),
  me: () => request('/api/auth/me', { fresh: true }).then((r) => r.data),
  authStatus: () => request('/api/auth/status', { fresh: true }).then((r) => r.data),
  logout: () => request('/api/auth/logout', { method: 'POST', fresh: true }),
  create: (entry) => request('/api/admin/entries', { method: 'POST', body: entry, admin: true }).then((r) => r.data),
  update: (slug, entry) => request(`/api/admin/entries/${encodeURIComponent(slug)}`, { method: 'PUT', body: entry, admin: true }).then((r) => r.data),
  remove: (slug) => request(`/api/admin/entries/${encodeURIComponent(slug)}`, { method: 'DELETE', admin: true }),
}
