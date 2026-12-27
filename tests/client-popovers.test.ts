import { describe, expect, it, vi } from 'vitest'
// @ts-expect-error plain JS module without types
import { claimPopover, closeOpenPopover, computePlacement, opensModal, releasePopover } from '../public/js/views/popover-core.js'
// @ts-expect-error plain JS module without types
import { buildOptions, dotHtml, listKeyAction, nextEnabled } from '../public/js/views/select-popover.js'
import { FakeDocument } from './fake-dom'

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
  const doc = new FakeDocument()
  it('marks exactly the chosen value as selected and the highlighted row as active', () => {
    const rows = buildOptions(doc, severityOptions, 'high', 1, 'sp-1')
    expect(rows).toHaveLength(4)
    expect(rows.filter((r: { getAttribute: (n: string) => string }) => r.getAttribute('aria-selected') === 'true').map((r: { id: string }) => r.id)).toEqual(['sp-1-2'])
    expect(rows[1].className).toBe('is-active')
    expect(rows.map((r: { getAttribute: (n: string) => string }) => r.getAttribute('role'))).toEqual(Array(4).fill('option'))
  })

  it('shows severity dots (hollow one for "any"); labels are text, never markup', () => {
    const rows = buildOptions(doc, severityOptions, '', 0, 'sp-2')
    for (const [i, level] of ['any', 'critical', 'high', 'low'].entries()) expect(rows[i].children[0].className).toBe(`sev-dot sev-${level}`)
    expect(dotHtml(undefined)).toBe('')
    const [row] = buildOptions(doc, [{ value: 'x', label: '<img src=x onerror=alert(1)>' }], 'x', 0, 'p')
    expect(row.textContent).toBe('<img src=x onerror=alert(1)>')
    expect(row.all().map((e: { tagName: string }) => e.tagName)).toEqual(['SPAN', 'svg', 'path'])
  })

  it('disabled options are marked and skipped by the keyboard', () => {
    const opts = [{ value: 'a', label: 'A' }, { value: 'b', label: 'B', disabled: true }, { value: 'c', label: 'C' }]
    expect(buildOptions(doc, opts, 'a', 0, 'd')[1].getAttribute('aria-disabled')).toBe('true')
    expect(nextEnabled(opts, 1, 1)).toBe(2)
    expect(nextEnabled(opts, 1, -1)).toBe(0)
    expect(nextEnabled([{ disabled: true }], 0, 1)).toBeNull()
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
