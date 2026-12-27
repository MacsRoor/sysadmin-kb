// Dropdowns (v1.0.1): a repeat click on the open trigger closes it; one open at a time; picking a value
// updates the native <select> and fires input + change (editor dirty tracking); Esc / outside / keyboard;
// every <select> on the site is upgraded to the filter-style dropdown.
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { click, FakeDocument, FakeElement, installFakeDom, key, makeSelect } from './fake-dom'

let doc: FakeDocument
let enhanceSelect: (select: unknown) => FakeElement
let openSelectPopover: (options: Record<string, unknown>) => { close: () => void }

beforeEach(async () => {
  doc = installFakeDom((name, value) => vi.stubGlobal(name, value))
  vi.resetModules() // popover-core registers its document listeners on import: use this test's document
  // @ts-expect-error plain JS module without types
  ;({ enhanceSelect } = await import('../public/js/views/select-field.js'))
  // @ts-expect-error plain JS module without types
  ;({ openSelectPopover } = await import('../public/js/views/select-popover.js'))
})
afterEach(() => vi.unstubAllGlobals())

const popovers = () => doc.body.children.filter((c) => c.classList.contains('select-popover'))
const field = (name = 'kind', value = 'note') =>
  makeSelect(doc, { name, label: 'Тип', value, options: [['note', 'Нотатка'], ['runbook', 'Runbook'], ['cheatsheet', 'Шпаргалка']] })

describe('dropdown toggle (repeat-click bug)', () => {
  it('open → closed → open on repeated clicks of the same trigger (focus moving to the trigger does not close it first)', () => {
    const { select } = field()
    const trigger = enhanceSelect(select)
    click(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    expect(popovers()).toHaveLength(1)
    click(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(popovers()).toHaveLength(0)
    click(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    expect(popovers()).toHaveLength(1)
  })

  it('the filter-bar popover (home filters) closes on a repeat click too', () => {
    const anchor = doc.createElement('button')
    doc.body.append(anchor)
    let open: { close: () => void } | null = null
    anchor.addEventListener('click', () => {
      if (open) { open.close(); return }
      open = openSelectPopover({ anchor, label: 'Тип', value: '', options: [{ value: '', label: 'Усі' }, { value: 'note', label: 'Нотатки' }], onSelect() {}, onClose: () => { open = null } })
    })
    click(anchor)
    expect(open).not.toBeNull()
    click(anchor)
    expect(open).toBeNull()
    expect(popovers()).toHaveLength(0)
  })

  it('clicking a second dropdown closes the first and opens the second', () => {
    const a = enhanceSelect(field('kind').select)
    const b = enhanceSelect(field('severity').select)
    click(a)
    click(b)
    expect(a.getAttribute('aria-expanded')).toBe('false')
    expect(b.getAttribute('aria-expanded')).toBe('true')
    expect(popovers()).toHaveLength(1)
  })

  it('an outside click closes it; Esc closes it and returns focus to the trigger', () => {
    const trigger = enhanceSelect(field().select)
    const outside = doc.createElement('button')
    doc.body.append(outside)
    click(trigger)
    click(outside)
    expect(popovers()).toHaveLength(0)
    click(trigger)
    key(doc.activeElement!, 'Escape')
    expect(popovers()).toHaveLength(0)
    expect(doc.activeElement).toBe(trigger)
  })

  it('clicking the field label toggles it as well', () => {
    const { select, label } = field()
    const trigger = enhanceSelect(select)
    click(label)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    click(label)
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
  })
})

describe('dropdown value ↔ native <select>', () => {
  it('picking an option sets select.value and fires bubbling input + change (editor dirty tracking)', () => {
    const { form, select } = field()
    const events: string[] = []
    form.addEventListener('input', () => events.push('input'))
    form.addEventListener('change', () => events.push('change'))
    const trigger = enhanceSelect(select)
    click(trigger)
    const row = popovers()[0].querySelectorAll('[role="option"]')[1]
    click(row)
    expect(select.value).toBe('runbook')
    expect(events).toEqual(['input', 'change'])
    expect(trigger.textContent).toBe('Runbook')
    expect(trigger.getAttribute('aria-label')).toBe('Тип: Runbook')
    expect(popovers()).toHaveLength(0)
    expect(doc.activeElement).toBe(trigger)
  })

  it('re-picking the current value fires nothing (no false "unsaved changes")', () => {
    const { form, select } = field()
    const events: string[] = []
    form.addEventListener('change', () => events.push('change'))
    const trigger = enhanceSelect(select)
    click(trigger)
    click(popovers()[0].querySelectorAll('[role="option"]')[0])
    expect(events).toEqual([])
  })

  it('keyboard: ↓ on the closed trigger opens it; ↓ + Enter picks; the native name stays in the form', () => {
    const { select } = field()
    const trigger = enhanceSelect(select)
    trigger.focus()
    key(trigger, 'ArrowDown')
    const list = popovers()[0].querySelector('[role="listbox"]')!
    expect(doc.activeElement).toBe(list)
    key(list, 'ArrowDown')
    key(list, 'ArrowDown')
    key(list, 'Enter')
    expect(select.value).toBe('cheatsheet')
    expect(select.getAttribute('name')).toBe('kind')
    expect(select.classList.contains('select-native')).toBe(true)
  })

  it('code that sets select.value updates the trigger; focus() on the select lands on the trigger; idempotent', () => {
    const { select } = field()
    const trigger = enhanceSelect(select)
    select.value = 'cheatsheet'
    expect(trigger.textContent).toBe('Шпаргалка')
    select.focus()
    expect(doc.activeElement).toBe(trigger)
    expect(enhanceSelect(select)).toBe(trigger)
    expect(select.parent!.children.filter((c) => c.classList.contains('select-trigger'))).toHaveLength(1)
  })

  it('a disabled select (role change in flight) disables the trigger and cannot open', () => {
    const { select } = field()
    select.disabled = true
    const trigger = enhanceSelect(select)
    expect(trigger.disabled).toBe(true)
    click(trigger)
    expect(popovers()).toHaveLength(0)
  })
})

describe('one dropdown style site-wide', () => {
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

  it('every <select> is upgraded on render (admin forms, audit filters, roles, tools) and the component uses no markup strings', () => {
    expect(read('public/js/main.js')).toMatch(/enhanceSelects\(document\.body\)/)
    const component = read('public/js/views/select-field.js') + read('public/js/views/select-popover.js').replace(/export const dotHtml[^\n]*\n/, '')
    expect(component).not.toMatch(/innerHTML|insertAdjacentHTML|outerHTML/)
    expect(read('public/css/app.css')).toMatch(/\.select-native \{ display: none !important; \}/)
    expect(read('public/css/app.css')).toMatch(/\.select-trigger \{[^}]*width: 100%/)
  })

  it('both dropdown kinds ignore focus loss caused by pressing their own trigger', () => {
    for (const file of ['select-popover.js', 'tag-popover.js']) expect(read(`public/js/views/${file}`), file).toMatch(/isAnchorPress\(anchor, event\.relatedTarget\)\) return/)
    expect(read('public/js/sw-policy.js')).toContain("'/js/views/select-field.js'")
  })
})

describe('dropdown trigger look', () => {
  it('the trigger chevron is the filter-bar glyph (icon chevron)', () => {
    const { select } = field()
    const trigger = enhanceSelect(select)
    expect(trigger.children[1].getAttribute('class')).toBe('icon chevron')
    expect(trigger.className).toBe('fb-btn select-trigger')
  })
})
