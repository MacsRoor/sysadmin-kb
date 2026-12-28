// v1.2.1: the site lives only on opornyk.fyi. The previous domain must not appear anywhere in tracked files — no
// redirects, routes, links or mentions. The banned pattern is assembled at runtime so this file passes its own scan.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ADMIN_URL, EMAIL_FROM_DEFAULT, SITE_ORIGIN, SUPPORT_EMAIL } from '../src/site'

const OLD = ['opornyk', 'pp', 'ua']
// Plain ("a.b.c"), regex-escaped ("a\.b\.c") and split-by-markup ("a<span>.</span>b") spellings.
const BANNED = new RegExp(OLD.join('(?:\\.|\\\\\\.|<span[^>]*>\\.</span>)'), 'i')
const BINARY = /\.(png|ico|jpe?g|webp|woff2?)$/i
const REQUIRED_SCOPE = ['src/', 'public/', 'migrations/', 'tests/', 'wrangler.jsonc', 'README.md', '.dev.vars.example']

const tracked = () =>
  execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' }).split('\0').filter(Boolean)

describe('domain: opornyk.fyi only', () => {
  it('the scan covers src/, public/, migrations/, tests/, wrangler.jsonc, README.md and .dev.vars.example', () => {
    const files = tracked()
    for (const scope of REQUIRED_SCOPE) expect(files.some((f) => f === scope || f.startsWith(scope)), scope).toBe(true)
  })

  it('the banned pattern really matches every spelling of the old domain', () => {
    expect(BANNED.test(OLD.join('.'))).toBe(true)
    expect(BANNED.test(OLD.join('\\.'))).toBe(true)
    expect(BANNED.test(OLD.join('<span>.</span>'))).toBe(true)
    expect(BANNED.test('https://opornyk.fyi/admin')).toBe(false)
  })

  it('no tracked file mentions the old domain', () => {
    const hits = tracked()
      .filter((f) => !BINARY.test(f))
      .filter((f) => { try { return BANNED.test(readFileSync(f, 'utf8')) } catch { return false } })
    expect(hits).toEqual([])
  })

  it('canonical origin, admin URL and support / sender addresses use opornyk.fyi', async () => {
    // @ts-expect-error plain JS module without types
    const { CONTACT_EMAIL } = await import('../public/js/views/legal.js')
    // @ts-expect-error plain JS module without types
    const { SUPPORT_EMAIL: UI_SUPPORT_EMAIL } = await import('../public/js/views/admin-ui.js')
    expect(SITE_ORIGIN).toBe('https://opornyk.fyi')
    expect(ADMIN_URL).toBe('https://opornyk.fyi/admin')
    expect(SUPPORT_EMAIL).toBe('support@opornyk.fyi')
    expect(EMAIL_FROM_DEFAULT).toBe('support@opornyk.fyi')
    expect(CONTACT_EMAIL).toBe('support@opornyk.fyi')
    expect(UI_SUPPORT_EMAIL).toBe('support@opornyk.fyi')
  })

  it('wrangler.jsonc routes the Worker to opornyk.fyi only (custom domain, no workers.dev)', () => {
    const config = readFileSync('wrangler.jsonc', 'utf8')
    const routes = config.match(/"routes"\s*:\s*(\[[^\]]*\])/)
    expect(routes).not.toBeNull()
    expect(JSON.parse(routes![1])).toEqual([{ pattern: 'opornyk.fyi', custom_domain: true }])
    expect(config).toMatch(/"workers_dev"\s*:\s*false/)
  })
})
