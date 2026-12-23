import { describe, expect, it, vi } from 'vitest'
// @ts-expect-error plain JS module without types
import { claimPopover, closeOpenPopover, computePlacement, opensModal, releasePopover } from '../public/js/views/popover-core.js'
// @ts-expect-error plain JS module without types
import { dotHtml, listKeyAction, renderOptions } from '../public/js/views/select-popover.js'

const severityOptions = [
  { value: '', label: 'Будь-яка', dot: 'any' },
  { value: 'critical', label: 'Critical', dot: 'critical' },
  { value: 'high', label: 'High', dot: 'high' },
  { value: 'low', label: 'Low', dot: 'low' },
]

describe('select popover: keyboard', () => {
  it('↑ / ↓ move within bounds, Home / End jump to the ends', () => {
    expect(listKeyAction('ArrowDown', 0, 4)).toEqual({ type: 'move', index: 1 })
    expect(listKeyAction('ArrowDown', 3, 4)).toEqual({ type: 'move', index: 3 }) // no wrap past the last row
    expect(listKeyAction('ArrowUp', 0, 4)).toEqual({ type: 'move', index: 0 })
    expect(listKeyAction('ArrowUp', 2, 4)).toEqual({ type: 'move', index: 1 })
    expect(listKeyAction('Home', 3, 4)).toEqual({ type: 'move', index: 0 })
    expect(listKeyAction('End', 0, 4)).toEqual({ type: 'move', index: 3 })
  })

  it('Enter and Space choose the highlighted option; other keys pass through', () => {
    expect(listKeyAction('Enter', 2, 4)).toEqual({ type: 'choose', index: 2 })
    expect(listKeyAction(' ', 1, 4)).toEqual({ type: 'choose', index: 1 })
    expect(listKeyAction('Tab', 1, 4)).toBeNull()
    expect(listKeyAction('a', 1, 4)).toBeNull()
    expect(listKeyAction('Enter', 0, 0)).toBeNull() // empty list: nothing to choose
  })
})

describe('select popover: options', () => {
  it('marks exactly the chosen value as selected and the highlighted row as active', () => {
    const html = renderOptions(severityOptions, 'high', 1, 'sp-1')
    expect(html.match(/aria-selected="true"/g)).toHaveLength(1)
    expect(html).toMatch(/id="sp-1-2" data-index="2" aria-selected="true"/)
    expect(html).toMatch(/id="sp-1-1" data-index="1" aria-selected="false" class="is-active"/)
    expect(html.match(/role="option"/g)).toHaveLength(4)
  })

  it('shows severity dots (hollow one for "any") and escapes labels', () => {
    const html = renderOptions(severityOptions, '', 0, 'sp-2')
    for (const level of ['any', 'critical', 'high', 'low']) expect(html).toContain(`sev-dot sev-${level}`)
    expect(dotHtml(undefined)).toBe('')
    expect(renderOptions([{ value: 'x', label: '<b>' }], 'x', 0, 'p')).toContain('&lt;b&gt;')
  })
})

describe('popover core', () => {
  it('only one popover is open: opening another closes the previous one', () => {
    const tags = { close: vi.fn() }
    const kind = { close: vi.fn() }
    claimPopover(tags)
    claimPopover(kind)
    expect(tags.close).toHaveBeenCalledTimes(1)
    expect(kind.close).not.toHaveBeenCalled()
    claimPopover(kind) // re-claiming itself is a no-op
    expect(kind.close).not.toHaveBeenCalled()
    closeOpenPopover({ apply: false })
    expect(kind.close).toHaveBeenCalledWith({ apply: false })
    releasePopover(kind)
    closeOpenPopover()
    expect(kind.close).toHaveBeenCalledTimes(1) // released: nothing left to close
  })

  it('Ctrl/⌘+K always closes; "/" and "?" only outside text fields', () => {
    expect(opensModal({ key: 'k', ctrlKey: true })).toBe(true)
    expect(opensModal({ key: 'K', metaKey: true })).toBe(true)
    expect(opensModal({ key: '/', target: { tagName: 'UL' } })).toBe(true)
    expect(opensModal({ key: '?', target: { tagName: 'BUTTON' } })).toBe(true)
    expect(opensModal({ key: '/', target: { tagName: 'INPUT' } })).toBe(false) // typing in the tag search
    expect(opensModal({ key: 'k' })).toBe(false)
    expect(opensModal({ key: '/', ctrlKey: true })).toBe(false)
  })

  it('placement stays inside the viewport on phones (375px, landscape 667×375)', () => {
    const narrow = computePlacement({ left: 300, bottom: 150 }, 375, 812, { width: 300, maxHeight: 420 })
    expect(narrow.left + narrow.width).toBeLessThanOrEqual(375 - 8) // pulled back from the right edge
    expect(narrow.left).toBeGreaterThanOrEqual(8)
    const landscape = computePlacement({ left: 40, bottom: 151 }, 667, 375, { width: 190, maxHeight: 360 })
    expect(landscape.top + landscape.maxHeight).toBeLessThanOrEqual(375 - 8) // never past the bottom edge
    const tiny = computePlacement({ left: -20, bottom: 10 }, 300, 900, { width: 400, maxHeight: 420 })
    expect(tiny).toEqual({ left: 8, top: 16, width: 284, maxHeight: 420 })
  })
})
