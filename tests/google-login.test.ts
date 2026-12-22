import { describe, expect, it } from 'vitest'
import {
  GOOGLE_BUSY_LABEL,
  GOOGLE_LABEL,
  installGoogleButtonReset,
  isGoogleBusy,
  markGoogleBusy,
  resetGoogleButton,
  // @ts-expect-error plain JS module without types
} from '../public/js/google-login.js'

/** Just enough of an <a class="google-btn"><span>…</span></a> for the module (no DOM library needed). */
function fakeGoogleButton() {
  const attrs = new Map<string, string>()
  const span = { textContent: GOOGLE_LABEL }
  return {
    span,
    attrs,
    getAttribute: (name: string) => attrs.get(name) ?? null,
    setAttribute: (name: string, value: string) => { attrs.set(name, value) },
    removeAttribute: (name: string) => { attrs.delete(name) },
    querySelector: (sel: string) => (sel === 'span' ? span : null),
  }
}

function fakeRoot(buttons: ReturnType<typeof fakeGoogleButton>[]) {
  return { querySelectorAll: (sel: string) => (sel === '.google-btn' ? buttons : []) }
}

function pageshow(persisted: boolean) {
  const event = new Event('pageshow')
  Object.defineProperty(event, 'persisted', { value: persisted })
  return event
}

describe('Google login button (bfcache)', () => {
  it('click puts the button into a busy, locked state', () => {
    const button = fakeGoogleButton()
    markGoogleBusy(button)
    expect(isGoogleBusy(button)).toBe(true)
    expect(button.getAttribute('aria-disabled')).toBe('true')
    expect(button.span.textContent).toBe(GOOGLE_BUSY_LABEL)
  })

  it('pageshow from bfcache (persisted) restores the normal, clickable button', () => {
    const button = fakeGoogleButton()
    const target = new EventTarget()
    const uninstall = installGoogleButtonReset(target, fakeRoot([button]))
    markGoogleBusy(button)

    target.dispatchEvent(pageshow(true)) // user pressed Back after "Переходжу до Google…"

    expect(isGoogleBusy(button)).toBe(false)
    expect(button.getAttribute('aria-busy')).toBeNull()
    expect(button.getAttribute('aria-disabled')).toBeNull()
    expect(button.span.textContent).toBe(GOOGLE_LABEL)
    uninstall()
  })

  it('resets every Google button and is a harmless no-op on a normal load', () => {
    const busy = fakeGoogleButton()
    const idle = fakeGoogleButton()
    const target = new EventTarget()
    const uninstall = installGoogleButtonReset(target, fakeRoot([busy, idle]))
    markGoogleBusy(busy)

    target.dispatchEvent(pageshow(false))

    for (const button of [busy, idle]) {
      expect(isGoogleBusy(button)).toBe(false)
      expect(button.span.textContent).toBe(GOOGLE_LABEL)
    }
    uninstall()
  })

  it('uninstall stops the reset', () => {
    const button = fakeGoogleButton()
    const target = new EventTarget()
    installGoogleButtonReset(target, fakeRoot([button]))()
    markGoogleBusy(button)
    target.dispatchEvent(pageshow(true))
    expect(isGoogleBusy(button)).toBe(true)
    resetGoogleButton(button)
    expect(isGoogleBusy(button)).toBe(false)
  })
})
