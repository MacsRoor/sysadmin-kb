import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Env } from '../src/types'
import { call, createTestEnv } from './helpers'

let env: Env
let dispose: () => Promise<void>

beforeAll(async () => {
  ({ env, dispose } = await createTestEnv())
}, 60_000)
afterAll(async () => dispose?.())

const slugs = (res: Awaited<ReturnType<typeof call>>) => res.body.data.map((e: { slug: string }) => e.slug).sort()
const list = (tag: string) => call(env, `/api/entries?limit=50&tag=${encodeURIComponent(tag)}`)

describe('GET /api/entries?tag=… (multi-tag, AND)', () => {
  it('a single tag still works (backward compatible)', async () => {
    const res = await list('docker')
    expect(res.status).toBe(200)
    expect(res.body.data.length).toBeGreaterThan(2)
    expect(res.body.data.every((e: { tags: string[] }) => e.tags.includes('docker'))).toBe(true)
  })

  it('two tags return only entries that have BOTH', async () => {
    expect(slugs(await list('docker,incident'))).toEqual(['runbook-container-restart-loop'])
    expect(slugs(await list('docker,disk'))).toEqual(['docker-disk-cleanup'])
  })

  it('three tags narrow further; a tag nobody has yields an empty list', async () => {
    expect(slugs(await list('linux,disk,incident'))).toEqual(['runbook-disk-full'])
    expect(slugs(await list('docker,nope'))).toEqual([])
  })

  it('normalizes case, a leading "#", whitespace and order', async () => {
    const expected = slugs(await list('docker,incident'))
    expect(slugs(await list(' #Incident , DOCKER '))).toEqual(expected)
  })

  it('deduplicates before applying the limit (6 items, 5 unique → OK)', async () => {
    const res = await list('docker,ssh,linux,nginx,disk,docker')
    expect(res.status).toBe(200)
  })

  it('combines with other filters', async () => {
    const res = await call(env, '/api/entries?limit=50&kind=runbook&tag=incident,ssh')
    expect(slugs(res)).toEqual(['runbook-ssh-unreachable'])
  })
})

describe('tag filter validation (rejected before any D1 read)', () => {
  function envWithoutDb() {
    const prepare = vi.fn(() => { throw new Error('D1 must not be queried') })
    return { noDb: { ...env, DB: { prepare, batch: prepare } as unknown as D1Database }, prepare }
  }

  it('more than 5 distinct tags → 400 with a Ukrainian message', async () => {
    const { noDb, prepare } = envWithoutDb()
    const res = await call(noDb, '/api/entries?tag=a1,b2,c3,d4,e5,f6')
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('tag: Не більше 5 тегів одночасно (передано 6)')
    expect(prepare).not.toHaveBeenCalled()
  })

  it('an invalid tag inside the list → 400 naming that tag', async () => {
    const { noDb, prepare } = envWithoutDb()
    const res = await call(noDb, `/api/entries?tag=${encodeURIComponent('docker,bad tag!')}`)
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('tag: Тег «bad tag!»: лише літери, цифри та символи . + -')
    expect(prepare).not.toHaveBeenCalled()
  })

  it('an over-long tag → 400', async () => {
    const res = await list(`docker,${'x'.repeat(33)}`)
    expect(res.status).toBe(400)
    expect(res.body.error).toMatch(/^tag: Тег «x+»: не більше 32 символів$/)
  })

  it('an empty list (only commas) → 400', async () => {
    const res = await list(',, ,')
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('tag: Вкажіть хоча б один тег')
  })

  it('an absurdly long raw parameter is rejected by length first', async () => {
    const res = await list('a,'.repeat(200))
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('tag: Параметр tag задовгий')
  })
})
