// Single source of truth for "is the current visitor an admin?".
// Admin-only UI is marked with [data-admin-only] and hidden by CSS unless <html data-admin="true">,
// so nothing flashes while the check is in flight or for anonymous visitors.
import { adminToken, api } from './api.js'

let current = { ok: false, google: false }
let pending = null

function apply(identity) {
  current = identity
  if (typeof document !== 'undefined') document.documentElement.dataset.admin = identity.ok ? 'true' : 'false'
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('kb:auth', { detail: identity }))
  return identity
}

/** Google cookie session first (/api/auth/status, always 200), then the token from sessionStorage. */
async function resolve() {
  const status = await api.authStatus()
  const google = Boolean(status.google)
  if (status.authenticated) {
    adminToken.set('') // a stale Bearer header would override the valid cookie
    return { ok: true, kind: 'google', email: status.email, google }
  }
  if (!adminToken.get()) return { ok: false, google }
  try {
    await api.checkSession()
    return { ok: true, kind: 'token', google }
  } catch (error) {
    if (error.status === 401) { adminToken.set(''); return { ok: false, google, message: 'Невірний токен.' } }
    if (error.status === 503) return { ok: false, google, message: 'На сервері не налаштовано жодного способу входу.' }
    throw error
  }
}

export const isAdmin = () => current.ok === true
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

/** Immediately hides admin UI (called after "Вийти"). */
export function setLoggedOut() {
  adminToken.set('')
  const identity = apply({ ok: false, google: current.google })
  pending = Promise.resolve(identity)
  return identity
}
