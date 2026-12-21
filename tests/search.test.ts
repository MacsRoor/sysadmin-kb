import { describe, expect, it } from 'vitest'
import { toFtsQuery } from '../src/db/search'

describe('toFtsQuery', () => {
  it('quotes and prefix-matches every term', () => {
    expect(toFtsQuery('Nginx 502')).toBe('"nginx"* "502"*')
    expect(toFtsQuery('ДИСК повний')).toBe('"диск"* "повний"*')
  })
  it('neutralises FTS operators and punctuation', () => {
    expect(toFtsQuery('ssh OR "x" NEAR(*) col:val')).toBe('"ssh"* "or"* "near"* "col"* "val"*')
    expect(toFtsQuery('%%% ---')).toBeNull()
  })
  it('deduplicates and caps the number of terms', () => {
    expect(toFtsQuery('ssh ssh SSH')).toBe('"ssh"*')
    expect(toFtsQuery('a1 b2 c3 d4 e5 f6 g7 h8 i9 j10')?.split(' ')).toHaveLength(8)
  })
  it('drops single-character terms that would match every row', () => {
    expect(toFtsQuery('a b c')).toBeNull()
    expect(toFtsQuery('nginx 5 x')).toBe('"nginx"*')
  })
})
