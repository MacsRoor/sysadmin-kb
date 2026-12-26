// CMS → «Мої сесії»: every device signed in to this account; end one, or all others. Available to every role.
import { api } from '../api.js'
import { $, esc, toast } from '../dom.js'
import { confirmTwice, fmtDate, resetConfirm, setBusy } from './admin-ui.js'

const row = (s) => `<li data-id="${s.id}" class="${s.current ? 'current' : ''}">
  <div class="user-main">
    <strong>${esc(s.userAgent || 'невідомий пристрій')}</strong>${s.current ? ' <span class="chip">цей пристрій</span>' : ''}
    <span class="slug">вхід: ${fmtDate(s.createdAt)} · активність: ${fmtDate(s.lastSeenAt)} · діє до ${fmtDate(s.expiresAt)}</span>
  </div>
  <div class="user-actions">${s.current ? '' : '<button class="btn small danger" data-act="end">завершити</button>'}</div>
</li>`

export async function renderSessions(host, ctx, identity, { onSignedOut } = {}) {
  if (identity.kind === 'token') {
    host.innerHTML = '<section class="panel"><p>Ви увійшли аварійним токеном: у нього немає серверних сесій. Він діє, доки відкрита ця вкладка.</p></section>'
    return null
  }
  host.innerHTML = `<div class="admin-subhead"><p class="muted">Сесія завершується через 24 год без активності або через 7 днів після входу.</p>
      <button class="btn danger" id="end-others" hidden>завершити всі інші</button></div>
    <ul class="user-list" id="session-list" aria-live="polite"><li class="muted">Завантажую…</li></ul>`
  const list = $('#session-list', host)

  async function load() {
    try {
      const { items } = await api.sessions()
      list.innerHTML = items.map(row).join('') || '<li class="muted">Активних сесій немає</li>'
      $('#end-others', host).hidden = items.filter((s) => !s.current).length === 0
    } catch (error) {
      list.innerHTML = `<li class="error-text" role="alert">${esc(error.message)}</li>`
    }
  }

  list.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-act="end"]')
    if (!button) return
    setBusy(button, true, '…')
    try {
      const result = await api.endSession(button.closest('li').dataset.id)
      toast('Сесію завершено')
      if (result.current) return onSignedOut?.()
      await load()
    } catch (error) {
      toast(error.message, 'error')
      setBusy(button, false)
    }
  })
  $('#end-others', host).addEventListener('click', async (event) => {
    const button = event.currentTarget
    if (!confirmTwice(button, 'так, завершити всі інші')) return
    setBusy(button, true, '…')
    try {
      const { revoked } = await api.endOtherSessions()
      toast(revoked ? `Завершено сесій: ${revoked}` : 'Інших сесій немає')
      await load()
    } catch (error) {
      toast(error.message, 'error')
    } finally {
      setBusy(button, false)
      resetConfirm(button)
    }
  })

  await load()
  return null
}
