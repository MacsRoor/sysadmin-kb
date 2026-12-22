// "Увійти через Google" button state.
// Clicking it navigates away to Google, so we show a busy state. If the user presses Back, the browser
// may restore the page from the back/forward cache (bfcache) exactly as it was left — busy and locked.
// The `pageshow` handler below puts every Google button back into its normal, clickable state.

export const GOOGLE_LABEL = 'Увійти через Google'
export const GOOGLE_BUSY_LABEL = 'Переходжу до Google…'

export function isGoogleBusy(link) {
  return link.getAttribute('aria-busy') === 'true'
}

export function markGoogleBusy(link) {
  link.setAttribute('aria-busy', 'true')
  link.setAttribute('aria-disabled', 'true')
  const label = link.querySelector('span')
  if (label) label.textContent = GOOGLE_BUSY_LABEL
}

export function resetGoogleButton(link) {
  link.removeAttribute('aria-busy')
  link.removeAttribute('aria-disabled')
  const label = link.querySelector('span')
  if (label) label.textContent = GOOGLE_LABEL
}

export function resetGoogleButtons(root) {
  root.querySelectorAll('.google-btn').forEach(resetGoogleButton)
}

/**
 * Resets on every `pageshow` — that covers bfcache restores (`event.persisted === true`) and is a
 * harmless no-op on a normal load, where the button is rendered fresh anyway. Returns an uninstall function.
 */
export function installGoogleButtonReset(target = window, root = document) {
  const onPageShow = () => resetGoogleButtons(root)
  target.addEventListener('pageshow', onPageShow)
  return () => target.removeEventListener('pageshow', onPageShow)
}
