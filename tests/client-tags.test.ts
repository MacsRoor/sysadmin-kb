import { describe, expect, it } from 'vitest'
// @ts-expect-error plain JS module without types
import { MAX_FILTER_TAGS, orderForPopover, parseTagList, serializeTags, toggleTag } from '../public/js/tag-filter.js'
// @ts-expect-error plain JS module without types
import { sanitizeFilters } from '../public/js/views/home.js'

const meta = [
  { name: 'linux', count: 7 },
  { name: 'docker', count: 4 },
  { name: 'nginx', count: 2 },
  { name: 'ssh', count: 3 },
]

describe('tag filter helpers (client)', () => {
  it('parseTagList normalizes, dedupes, drops invalid and caps at 5', () => {
    expect(parseTagList('docker, #NGINX,docker,,')).toEqual(['docker', 'nginx'])
    expect(parseTagList(`linux,${'x'.repeat(40)}`)).toEqual(['linux'])
    expect(parseTagList('a1,b2,c3,d4,e5,f6,g7')).toHaveLength(MAX_FILTER_TAGS)
    expect(parseTagList('')).toEqual([])
    expect(serializeTags(['docker', 'nginx'])).toBe('docker,nginx')
  })

  it('toggleTag adds/removes immutably and refuses a 6th tag', () => {
    const one = ['docker']
    const two = toggleTag(one, '#Nginx')
    expect(two).toEqual(['docker', 'nginx'])
    expect(one).toEqual(['docker']) // not mutated
    expect(toggleTag(two, 'docker')).toEqual(['nginx'])
    const full = ['a1', 'b2', 'c3', 'd4', 'e5']
    expect(toggleTag(full, 'f6')).toBe(full) // same reference = "nothing changed"
    expect(toggleTag(full, 'c3')).toEqual(['a1', 'b2', 'd4', 'e5'])
  })

  it('orderForPopover lists selected first, then by usage, and filters by query', () => {
    const ordered = orderForPopover(meta, ['nginx'], '')
    expect(ordered.map((t: { name: string }) => t.name)).toEqual(['nginx', 'linux', 'docker', 'ssh'])
    expect(ordered[0]).toEqual({ name: 'nginx', count: 2, selected: true })
    expect(orderForPopover(meta, [], '#do').map((t: { name: string }) => t.name)).toEqual(['docker'])
    // a selected tag from a shared URL that /api/meta does not list still shows up (no count)
    expect(orderForPopover(meta, ['legacy'], '')[0]).toEqual({ name: 'legacy', count: null, selected: true })
  })

  it('sameTagSet ignores order, so re-picking the same tags is not a change (no extra request)', async () => {
    // @ts-expect-error plain JS module without types
    const { sameTagSet } = await import('../public/js/views/tag-popover.js')
    expect(sameTagSet(['linux', 'disk'], ['disk', 'linux'])).toBe(true)
    expect(sameTagSet(['linux'], ['linux', 'disk'])).toBe(false)
    expect(sameTagSet(['linux', 'ssh'], ['linux', 'disk'])).toBe(false)
    expect(sameTagSet([], [])).toBe(true)
  })

  it('sanitizeFilters keeps a valid multi-tag list and drops bad items', () => {
    const state = { q: '', section: '', tag: 'Docker,#nginx,bad tag!,docker', kind: '', severity: '', sort: '' }
    expect(sanitizeFilters(state, []).tag).toBe('docker,nginx,badtag')
  })
})
