import { describe, expect, it } from 'vitest'
// @ts-expect-error plain browser module
import { applyTag, nextIndex, suggestTags, tokenAt, usedTags } from '../public/js/tag-suggest.js'

const known = [
  { name: 'nginx', count: 9 }, { name: 'network', count: 4 }, { name: 'linux', count: 12 }, { name: 'nftables', count: 2 },
  { name: 'tls', count: 5 }, { name: 'http', count: 3 }, { name: 'ssh', count: 7 }, { name: 'докер', count: 1 },
]

describe('tag autocomplete (pure)', () => {
  it('finds the token under the caret', () => {
    expect(tokenAt('nginx, ht', 9)).toEqual({ start: 6, end: 9, text: 'ht' })
    expect(tokenAt('nginx, ht, ssh', 8)).toEqual({ start: 6, end: 9, text: 'ht' })
    expect(tokenAt('', 0)).toEqual({ start: 0, end: 0, text: '' })
    expect(usedTags('nginx, ht, ssh', 8)).toEqual(new Set(['nginx', 'ssh']))
  })

  it('suggests prefix matches by popularity, then substring matches; skips used and exact tags', () => {
    expect(suggestTags(known, 'n')).toEqual(['nginx', 'network', 'nftables', 'linux'])
    expect(suggestTags(known, 'nginx, n')).toEqual(['network', 'nftables', 'linux'])
    expect(suggestTags(known, 'tls')).toEqual([])
    expect(suggestTags(known, 'NG')).toEqual(['nginx'])
    expect(suggestTags(known, 'до')).toEqual(['докер'])
    expect(suggestTags(known, 'nginx, ')).toEqual([])
    expect(suggestTags(known, 'x')).toEqual(['linux', 'nginx']) // substring matches, by popularity
    expect(suggestTags(known, 'zz')).toEqual([])
    expect(suggestTags(known, 'n', 1, 2)).toHaveLength(2)
  })

  it('applies a suggestion in place and leaves the caret ready for the next tag', () => {
    expect(applyTag('ng', 2, 'nginx')).toEqual({ value: 'nginx, ', caret: 7 })
    expect(applyTag('linux, ng', 9, 'nginx')).toEqual({ value: 'linux, nginx, ', caret: 14 })
    expect(applyTag('linux, ng, ssh', 9, 'nginx')).toEqual({ value: 'linux, nginx, ssh', caret: 14 })
  })

  it('keyboard: arrows wrap, nothing to move in an empty list', () => {
    expect(nextIndex('ArrowDown', -1, 3)).toBe(0)
    expect(nextIndex('ArrowDown', 2, 3)).toBe(0)
    expect(nextIndex('ArrowUp', 0, 3)).toBe(2)
    expect(nextIndex('ArrowUp', -1, 3)).toBe(2)
    expect(nextIndex('ArrowDown', 0, 0)).toBe(-1)
  })
})
