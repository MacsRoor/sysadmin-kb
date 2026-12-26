// Single source of truth for "who is the visitor and what may they do?" (the server re-checks every action).
// CMS-only UI is marked [data-admin-only] and hidden by CSS unless <html data-admin="true"> (= cms.access);
// "edit any entry" links use [data-edit-any-only] + <html data-edit-any="true">. Nothing flashes while checking.
import { adminToken, api } from './api.js'

let current = { ok: false, google: false, permissions: [] }
let pending = null

/** Does the identity carry this permission? Unknown / missing → false (deny by default). */
export const hasPermission = (identity, permission) => Array.isArray(identity?.permissions) && identity.permissions.includes(permission)

function apply(identity) {
  current = { permissions: [], ...identity }
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.admin = hasPermission(current, 'cms.access') ? 'true' : 'false'
    document.documentElement.dataset.editAny = hasPermission(current, 'entry.edit.any') ? 'true' : 'false'
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('kb:auth', { detail: current }))
  return current
}

const fromPayload = (data, kind, google) => ({
  ok: true, kind, google, email: data.email ?? null, role: data.role ?? null,
  permissions: Array.isArray(data.permissions) ? data.permissions : [],
})

/** Google cookie session first (/api/auth/status, always 200), then the token from sessionStorage. */
async function resolve() {
  const status = await api.authStatus()
  const google = Boolean(status.google)
  if (status.authenticated) {
    adminToken.set('') // a stale Bearer header would override the valid cookie
    return fromPayload(status, 'google', google)
  }
  if (!adminToken.get()) return { ok: false, google }
  try {
    const session = await api.checkSession()
    return fromPayload(session.data ?? {}, 'token', google)
  } catch (error) {
    if (error.status === 401) { adminToken.set(''); return { ok: false, google, message: 'Невірний токен.' } }
    if (error.status === 503) return { ok: false, google, message: 'На сервері не налаштовано жодного способу входу.' }
    throw error
  }
}

/** "May open the CMS" — not merely "signed in" (a viewer is signed in but has no CMS). */
export const isAdmin = () => hasPermission(current, 'cms.access')
export const can = (permission) => hasPermission(current, permission)
export const getIdentity = () => current

/** Cached check; `force` re-asks the server (e.g. right after a token was entered). Never rejects. */
export function checkAuth({ force = false } = {}) {
  if (!pending || force) {
    pending = resolve()
      .then(apply)
      .catch(() => {
        pending = null // network trouble: stay logged-out in the UI, retry on next call
        return apply({ ok: false, google: current.google, message: 'Не вдалося перевірити вхід. Спробуйте ще раз.' })
      })
  }
  return pending
}

/** Immediately hides admin UI (called after "Вийти" or when the server says the session is gone). */
export function setLoggedOut() {
  adminToken.set('')
  const identity = apply({ ok: false, google: current.google })
  pending = Promise.resolve(identity)
  return identity
}
