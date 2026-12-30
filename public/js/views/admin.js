// CMS shell: sign-in (Google), tabs by permission, routing to the tab views, sign-out.
// Every tab only renders what the server allows; the server re-checks every request anyway (deny by default).
import { api } from '../api.js'
import { checkAuth, hasPermission, setLoggedOut } from '../auth-state.js'
import { GOOGLE_LABEL, isGoogleBusy, markGoogleBusy } from '../google-login.js'
import { $, esc, h, toast } from '../dom.js'
import { clearApiCache } from '../offline.js'
import { isModuleLoadError, lazyModule } from '../lazy.js'
import { SESSION_EXPIRED, mountBreakGlassBanner, renderRecovery } from './admin-access.js'
import { ROLE_LABEL, roleBadge, setBusy } from './admin-ui.js'

/** Tab code arrives on demand: opening «Записи» never downloads the editor, users, audit or sessions modules. */
const TAB_MODULES = {
  entries: lazyModule(() => import('./admin-entries.js')),
  editor: lazyModule(() => import('./admin-editor.js')),
  users: lazyModule(() => import('./admin-users.js')),
  audit: lazyModule(() => import('./admin-audit.js')),
  sessions: lazyModule(() => import('./admin-sessions.js')),
}

const AUTH_ERRORS = {
  denied: 'Вхід через Google скасовано.',
  state: 'Сесія входу застаріла або підроблена — спробуйте ще раз.',
  google: 'Google не підтвердив вхід. Спробуйте ще раз.',
  unverified: 'Email цього Google-акаунта не підтверджено.',
  forbidden: 'Для цього Google-акаунта немає запрошення (або його заблоковано). Зверніться до адміністратора.',
  not_configured: 'Вхід через Google не налаштовано на сервері.',
}

const GOOGLE_ICON = '<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>'

/** Tabs and the permission each needs. Order = display order. */
const TABS = [
  { id: 'list', href: '/admin', label: 'Записи', permission: 'cms.access' },
  { id: 'users', href: '/admin/users', label: 'Користувачі та ролі', permission: 'users.manage' },
  { id: 'audit', href: '/admin/audit', label: 'Аудит-лог', permission: 'audit.read' },
  { id: 'sessions', href: '/admin/sessions', label: 'Мої сесії', permission: 'sessions.own' },
]
const TAB_OF_MODE = { list: 'list', new: 'list', edit: 'list', users: 'users', audit: 'audit', sessions: 'sessions' }

/** /admin sign-in: Google only. Offline it says so (instead of a misleading "not configured"). */
function renderLogin(main, retry, { message = '', google = false, offline = false } = {}) {
  const body = offline
    ? `<p class="muted small-note">Немає з’єднання з мережею — вхід в адмінку працює лише онлайн.</p>
       <div class="form-actions"><button class="btn" id="login-retry" type="button">Спробувати ще раз</button></div>`
    : google
      ? `<a class="btn google-btn" href="/api/auth/google">${GOOGLE_ICON}<span>${GOOGLE_LABEL}</span></a>
         <p class="muted small-note">Лише для запрошених користувачів. Сесія діє до 7 днів (24 год без активності).</p>`
      : '<p class="muted small-note">Вхід через Google не налаштовано на сервері.</p>'
  main.innerHTML = `<section class="panel login-panel">
    <div class="admin-head"><h1>Вхід в адмінку</h1></div>
    <div class="form-stack">
      <div class="side-title">Google-акаунт</div>
      ${body}
    </div>
    <div class="error-text" role="alert">${offline ? '' : esc(message)}</div>
  </section>`
  $('#login-retry', main)?.addEventListener('click', retry)
  $('.google-btn', main)?.addEventListener('click', (event) => {
    const link = event.currentTarget
    if (isGoogleBusy(link)) { event.preventDefault(); return } // no double navigation
    markGoogleBusy(link) // undone by the global pageshow handler if the user comes Back (bfcache)
  })
  return null
}

function shell(main, identity, active) {
  const who = `<span class="chip" title="Поточний користувач">● ${esc(identity.email ?? '')}</span>`
  const tabs = TABS.filter((t) => hasPermission(identity, t.permission))
  main.innerHTML = `<div class="admin-head"><h1>Адмінка</h1>
      <div class="form-actions">${who} ${roleBadge(identity.role)}<button class="btn" id="logout">вийти</button></div></div>
    <nav class="admin-tabs" aria-label="Розділи адмінки">${tabs.map((t) =>
      `<a href="${t.href}" class="admin-tab"${t.id === active ? ' aria-current="page"' : ''}>${esc(t.label)}</a>`).join('')}</nav>
    ${hasPermission(identity, 'cms.access') ? '' : `<p class="panel muted no-cms">Ваша роль — «${esc(ROLE_LABEL[identity.role] ?? identity.role ?? '')}»: доступу до записів немає. Якщо він потрібен, зверніться до адміністратора.</p>`}
    <div id="admin-body"></div>`
  return $('#admin-body', main)
}

export async function renderAdmin(main, { mode = 'list', slug, query } = {}, ctx) {
  // The unlisted break-glass form: no session probe, no tabs, nothing that links to it.
  if (mode === 'recovery') return renderRecovery(main, ctx)
  const retry = () => renderAdmin(main, { mode, slug }, ctx)
  const authError = query?.get('auth_error')
  if (authError) ctx.replaceUrl('/admin') // don't keep the error in the URL
  main.innerHTML = '<div class="skeleton"></div>'
  const identity = await checkAuth({ force: true })
  if (ctx.signal?.aborted) return null
  if (!identity.ok) {
    const message = authError ? AUTH_ERRORS[authError] ?? 'Не вдалося увійти.' : identity.message
    return renderLogin(main, retry, { message, google: identity.google, offline: identity.offline })
  }

  const signedOut = async (message) => {
    setLoggedOut() // hides «Адмінка» + «Редагувати» immediately
    await clearApiCache() // nothing seen during the admin session stays in the offline cache
    toast(message)
    ctx.navigate('/admin', { replace: true, force: true }) // same URL when signing out from /admin: still re-render
  }
  const onLogout = async () => {
    try {
      await api.logout() // ends the D1 session server-side (Google and recovery sessions alike)
    } catch (error) {
      toast(error.message, 'error')
    }
    await signedOut('Ви вийшли з адмінки')
  }

  // Deny by default: a tab without its permission falls back to the first allowed one.
  const wanted = TABS.find((t) => t.id === TAB_OF_MODE[mode]) ?? TABS[0]
  const tab = hasPermission(identity, wanted.permission) ? wanted : TABS.find((t) => hasPermission(identity, t.permission))
  if (!tab) return renderLogin(main, retry, { message: 'Для цього облікового запису немає доступних розділів.', google: identity.google })
  if (tab !== wanted) ctx.replaceUrl(tab.href)
  const body = shell(main, identity, tab.id)
  $('#logout', main).addEventListener('click', onLogout)
  // Short-lived recovery sessions get a countdown banner with a one-click exit (no-op for normal sessions).
  const stopBanner = mountBreakGlassBanner(main, identity, { onLogout, onExpired: () => signedOut(SESSION_EXPIRED) })

  const stopTab = await renderTab(tab, body, { mode, slug, query, identity, ctx, signedOut })
  return () => {
    stopBanner?.()
    if (typeof stopTab === 'function') stopTab()
  }
}

/** Which tab module renders this mode, and how. Pure dispatch: the permission checks stay in renderTab. */
function tabView(tab, { mode, slug, query, identity, ctx, signedOut }) {
  if (tab.id === 'users') return ['users', (m, body) => m.renderUsers(body, ctx, identity)]
  if (tab.id === 'audit') return ['audit', (m, body) => m.renderAudit(body, ctx, identity)]
  if (tab.id === 'sessions') return ['sessions', (m, body) => m.renderSessions(body, ctx, identity, { onSignedOut: () => signedOut('Сесію на цьому пристрої завершено') })]
  if (mode === 'new' && !hasPermission(identity, 'entry.create')) {
    ctx.replaceUrl('/admin')
    return ['entries', (m, body) => m.renderEntries(body, ctx, { query })]
  }
  if (mode === 'new' || (mode === 'edit' && slug)) return ['editor', (m, body) => m.renderEditor(body, mode === 'edit' ? slug : null, ctx)]
  return ['entries', (m, body) => m.renderEntries(body, ctx, { query })]
}

async function renderTab(tab, body, options) {
  const { ctx, signedOut } = options
  try {
    const [name, render] = tabView(tab, options)
    body.innerHTML = '<div class="skeleton"></div>'
    const module = await TAB_MODULES[name]()
    if (ctx.signal?.aborted) return null // left /admin (or switched tab) while the tab code was downloading
    return await render(module, body)
  } catch (error) {
    if (ctx.signal?.aborted) return null
    // The session was revoked meanwhile (role change, block, "end all sessions"): back to sign-in.
    if (error.status === 401) { await signedOut('Сесію завершено. Увійдіть знову.'); return null }
    if (isModuleLoadError(error)) {
      const text = navigator.onLine === false ? 'Немає з’єднання з мережею — адмінка працює лише онлайн.' : 'Не вдалося завантажити розділ адмінки. Оновіть сторінку.'
      body.replaceChildren(h('p', { class: 'error-text', role: 'alert', text }))
      return null
    }
    body.innerHTML = `<p class="error-text" role="alert">${esc(error.status === 404 ? 'Запис не знайдено.' : error.message)}</p><p><a class="btn" href="/admin">← до списку</a></p>`
    return null
  }
}
