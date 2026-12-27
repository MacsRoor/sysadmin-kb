// Break-glass recovery: the unlisted sign-in form (/admin/recovery) and the countdown banner of a recovery session.
// Nothing links here; the protection is the server side (hashed one-off token, 5 attempts / 15 min, 30-minute session).
import { api } from '../api.js'
import { checkAuth } from '../auth-state.js'
import { $, addNoindex, esc } from '../dom.js'
import { setBusy } from './admin-ui.js'
import { renderNotFound } from './not-found.js'

const ERRORS = {
  400: 'Перевірте email і токен.',
  401: 'Невірні дані для входу.',
  403: 'Запит відхилено.',
  429: 'Забагато спроб. Спробуйте пізніше (до 15 хвилин).',
}


export function renderRecovery(main, ctx) {
  // Robots must not index this page, whatever the response headers say (the SW may serve the shell).
  const removeMeta = addNoindex('noindex, nofollow')
  const previousTitle = document.title
  document.title = 'Вхід — Опорник'
  main.innerHTML = `<section class="panel login-panel recovery-panel">
    <div class="admin-head"><h1>Аварійний вхід</h1></div>
    <p class="muted small-note">Лише для суперадміністратора, коли звичайний вхід недоступний. Сесія діє 30 хвилин і не продовжується.</p>
    <form id="recovery" class="form-stack" autocomplete="off" novalidate>
      <label class="field">Email суперадміністратора<input name="email" type="email" required maxlength="254" autocomplete="username" spellcheck="false"></label>
      <label class="field">Аварійний токен<input name="token" type="password" required minlength="32" maxlength="512" autocomplete="off" spellcheck="false"></label>
      <div class="form-actions"><button class="btn primary">Увійти</button><a class="btn" href="/admin">Скасувати</a></div>
      <div class="error-text" id="recovery-error" role="alert"></div>
    </form>
  </section>`
  const form = $('#recovery', main)
  const error = $('#recovery-error', main)
  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    const email = form.elements.email.value.trim()
    const token = form.elements.token.value.trim()
    form.elements.email.setAttribute('aria-invalid', String(!email))
    form.elements.token.setAttribute('aria-invalid', String(token.length < 32))
    if (!email || token.length < 32) { error.textContent = ERRORS[400]; return }
    const button = event.submitter ?? $('button', form)
    setBusy(button, true, 'Перевіряю…')
    error.textContent = ''
    try {
      await api.recover({ email, token })
      form.reset() // the token never stays in the DOM
      await checkAuth({ force: true })
      ctx.navigate('/admin', { replace: true, force: true })
    } catch (failure) {
      form.elements.token.value = ''
      if (failure.status === 404) {
        renderNotFound(main, { path: location.pathname }) // switched off: exactly like any unknown page
        return
      }
      error.textContent = ERRORS[failure.status] ?? failure.message ?? 'Не вдалося увійти.'
      setBusy(button, false)
      form.elements.token.focus()
    }
  })
  form.elements.email.focus()
  return () => { removeMeta(); document.title = previousTitle }
}

const minutesLeft = (expiresAt, now = Date.now()) => Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 60_000))

/** Text of the banner for a session ending at `expiresAt` (exported for tests). */
export function bannerText(expiresAt, now = Date.now()) {
  const left = minutesLeft(expiresAt, now)
  return left > 0 ? `Аварійна сесія · автоматичне завершення через ${left} хв` : 'Аварійна сесія завершилась'
}

export const SESSION_EXPIRED = 'Аварійну сесію завершено. Увійдіть знову.'

export const isBreakGlass = (identity) => identity?.session?.kind === 'break_glass' && typeof identity.session.expiresAt === 'string'

/**
 * Mounts the warning banner above the admin tabs; ticks every 15 s and calls `onExpired` once time is up.
 * Returns a cleanup function (or null when this is not a break-glass session).
 */
export function mountBreakGlassBanner(host, identity, { onLogout, onExpired }) {
  if (!isBreakGlass(identity)) return null
  const { expiresAt } = identity.session
  host.insertAdjacentHTML('afterbegin', `<div class="bg-banner" role="alert">
    <span class="bg-banner-text" id="bg-banner-text" aria-live="polite">${esc(bannerText(expiresAt))}</span>
    <button class="btn danger" type="button" id="bg-logout">Вийти зараз</button>
  </div>`)
  const text = $('#bg-banner-text', host)
  $('#bg-logout', host).addEventListener('click', onLogout)
  const timer = setInterval(() => {
    text.textContent = bannerText(expiresAt)
    if (minutesLeft(expiresAt) === 0) { clearInterval(timer); onExpired() }
  }, 15_000)
  return () => clearInterval(timer)
}
