// Regression tests for the independent audit (v1.0.0 release gate): one block per defect number.
import { readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
// @ts-expect-error plain JS module without types
import { SLUG_MAX, slugify } from '../public/js/dom.js'
// @ts-expect-error plain JS module without types
import { collectSteps, isValidSlug, slugAutofill, validate } from '../public/js/editor-rules.js'
// @ts-expect-error plain JS module without types
import { highlight, tokens } from '../public/js/highlight.js'
// @ts-expect-error plain JS module without types
import { isSafeUrl, renderMarkdown, unsafeLinks } from '../public/js/markdown.js'
// @ts-expect-error plain JS module without types
import { readTime } from '../public/js/tools/asn1.js'
// @ts-expect-error plain JS module without types
import { parseCidr } from '../public/js/tools/cidr.js'
// @ts-expect-error plain JS module without types
import { buildTar } from '../public/js/tools/cmd-builder.js'
// @ts-expect-error plain JS module without types
import { parseCron } from '../public/js/tools/cron.js'
import { entryInputSchema, isValidSlug as serverSlugOk } from '../src/schemas'
import app from '../src/index'
import type { Env } from '../src/types'
import { OWNER, call, createTestEnv, entryBody, signIn } from './helpers'

let env: Env
let dispose: () => Promise<void>
beforeAll(async () => { ({ env, dispose } = await createTestEnv()) }, 60_000)
afterAll(async () => dispose?.())

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

describe('#11 slug generator: always valid on client AND server', () => {
  const titles = [
    `${'Дуже довгий заголовок статті про налаштування '.repeat(3)}nginx`,
    `${'a'.repeat(79)} b`, // the cut lands right on a separator
    `${'слово '.repeat(40)}`,
    '---Привіт---світ---', 'nginx -- 502 !!! Bad   Gateway', '  Ґанок: їжак, є, щастя  ', 'TLS/SSL + SAN (x509)',
  ]
  it.each(titles)('%s', (title) => {
    const slug = slugify(title)
    expect(slug.length).toBeLessThanOrEqual(SLUG_MAX)
    expect(slug).not.toMatch(/^-|-$|--/)
    expect(isValidSlug(slug)).toBe(true)
    expect(serverSlugOk(slug)).toBe(true)
  })

  it('autofill follows the title, stops on a manual slug, resumes once the slug is emptied', () => {
    const fill = slugAutofill()
    expect(fill.onTitle('Перезапуск nginx')).toBe('perezapusk-nginx')
    fill.onSlug('my-own')
    expect(fill.onTitle('Інший заголовок')).toBeNull() // manual slug wins
    fill.onSlug('')
    expect(fill.onTitle('Інший заголовок')).toBe('inshyi-zaholovok') // cleared → follows the title again
    expect(fill.onSave('', 'Інший заголовок')).toBe('inshyi-zaholovok') // empty on save → taken from the title
    expect(slugAutofill({ manual: true }).onTitle('Новий')).toBeNull() // existing entry: its URL never changes
  })
})

describe('#1 runbook steps: only completely empty rows are dropped', () => {
  const row = (title: string, details = '', command = '') => ({ title, details, command })

  it('keeps every step with content; an untitled step with a command / explanation blocks saving, pointing at it', () => {
    const rows = [row('Перевірити диск', '', 'df -h'), row('  ', '', ''), row('', '', 'du -sh /var/*'), row('Почистити журнали')]
    expect(collectSteps(rows)).toEqual({ steps: [row('Перевірити диск', '', 'df -h'), row('', '', 'du -sh /var/*'), row('Почистити журнали')], missingTitle: 2 })
    const payload = { title: 'Runbook', slug: 'runbook-x', kind: 'runbook' }
    expect(validate(payload, rows)).toEqual({ step: { index: 2, key: 'title' }, message: expect.stringMatching(/назву кроку/) })
    expect(validate(payload, [row('', 'лише пояснення')])).toMatchObject({ step: { index: 0, key: 'title' } })
    expect(validate(payload, [row(''), row(' ')])).toMatchObject({ field: 'steps' }) // nothing left at all
    expect(validate(payload, [row('Крок', '', 'ls')])).toBeNull()
  })

  it('the server still refuses an untitled step (defence in depth)', () => {
    const parsed = entryInputSchema.safeParse(entryBody('qa-steps', { kind: 'runbook', steps: [{ title: ' ', command: 'ls' }] }))
    expect(parsed.success).toBe(false)
  })
})

describe('#3 Markdown links: no attribute injection, allow-listed schemes only', () => {
  const PAYLOAD = '[клік](https://e.com/`{{a|b}} onmouseover=alert(1) id=x `)'
  /** Every tag the renderer emits for inline text, with its only allowed attributes. */
  const SAFE_TAG = /^<(?:\/(?:p|strong|em|code|a)|p|strong|em|code(?: data-tpl="[^"<>]*")?|a href="[^"<>\s]*"(?: target="_blank" rel="noopener noreferrer")?)>$/
  /** A tag with its quoted attribute VALUES blanked: what is left are the attribute names themselves. */
  const attrNames = (tag: string) => tag.replace(/"[^"]*"/g, '""')

  it("the auditor's exact payload renders as text: no <a>, no extra attributes", () => {
    const html = renderMarkdown(PAYLOAD)
    expect(html).not.toMatch(/<a\b/)
    for (const tag of html.match(/<[^>]+>/g) ?? []) expect(tag).toMatch(SAFE_TAG)
    for (const tag of html.match(/<[^>]+>/g) ?? []) expect(attrNames(tag)).not.toMatch(/\son\w+=|\sid=/i) // only inside a quoted value
  })

  it.each([
    ['[x](javascript:alert(1))'], ['[x](JaVaScRiPt:alert(1))'], ['[x](data:text/html,<b>hi</b>)'], ['[x](vbscript:msgbox)'],
    ['[x](//evil.example/path)'], ['[x](/\\evil.example)'], ['[x](https://e.com/"onclick="x)'], ["[x](https://e.com/'x)"],
  ])('%s stays plain text', (md) => {
    const html = renderMarkdown(md)
    expect(html).not.toMatch(/<a\b/)
    for (const tag of html.match(/<[^>]+>/g) ?? []) expect(tag).toMatch(SAFE_TAG)
  })

  it('safe links still work: https / http (new tab), mailto, same-site paths, anchors', () => {
    const html = renderMarkdown('[a](https://ok.example/p?x=1&y=2) [b](http://ok.example) [c](mailto:ops@example.com) [d](/entry/nginx-502) [e](#kroky)')
    expect(html).toContain('<a href="https://ok.example/p?x=1&amp;y=2" target="_blank" rel="noopener noreferrer">a</a>')
    expect(html).toContain('<a href="mailto:ops@example.com">c</a>')
    expect(html).toContain('<a href="/entry/nginx-502">d</a>')
    expect(html).toContain('<a href="#kroky">e</a>')
    for (const tag of html.match(/<[^>]+>/g) ?? []) expect(tag).toMatch(SAFE_TAG)
  })

  it('the editor warns about every link that will not become clickable (fenced code is ignored)', () => {
    expect(unsafeLinks(PAYLOAD)).toHaveLength(1)
    expect(unsafeLinks('[a](javascript:x) [b](https://ok.example) [c](has space) [d](/ok)')).toEqual(['javascript:x', 'has space'])
    expect(unsafeLinks('```\n[a](javascript:x)\n```')).toEqual([])
    expect(isSafeUrl('https://ok.example/a')).toBe(true)
    expect(isSafeUrl('https://ok.example/a\u0000b')).toBe(false)
  })
})

describe('#12 audit_logs: INSERT OR REPLACE cannot overwrite a row', () => {
  it('reusing an existing id is refused; normal appends still work', async () => {
    await call(env, '/api/admin/entries', { method: 'POST', body: entryBody('qa-audit-replace'), cookie: OWNER })
    const row = await env.DB.prepare("SELECT id, action FROM audit_logs WHERE target_id = 'qa-audit-replace'").first<{ id: number; action: string }>()
    expect(row?.action).toBe('entry.create')
    const replace = env.DB.prepare("INSERT OR REPLACE INTO audit_logs (id, actor_id, actor_role, action, target_type, target_id, meta) VALUES (?, NULL, 'anonymous', 'entry.create', 'entry', 'forged', '{}')").bind(row!.id)
    await expect(replace.run()).rejects.toThrow(/append-only/)
    expect(await env.DB.prepare('SELECT target_id FROM audit_logs WHERE id = ?').bind(row!.id).first()).toEqual({ target_id: 'qa-audit-replace' })
    await env.DB.prepare("INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, meta) VALUES (NULL, 'anonymous', 'entry.create', 'entry', 'qa-append', '{}')").run()
  })
})

describe('#13 highlighter: linear time on huge blank inputs', () => {
  it.each(['ini', 'yaml', 'nginx', 'bash'])('%s: 20 000 empty lines in well under a second, text preserved', (lang) => {
    const code = '\n'.repeat(20_000)
    const started = performance.now()
    const html = highlight(code, lang)
    expect(performance.now() - started).toBeLessThan(250) // was ~1.9 s for ini (quadratic)
    expect(html).toBe(code)
    const mixed = ' \n\t\n[x]\n'.repeat(5_000)
    expect(tokens(mixed, lang).map((t: { text: string }) => t.text).join('')).toBe(mixed)
  })

  it('sections and keys still highlight', () => {
    expect(highlight('[Unit]\n  Description=x', 'ini')).toBe('<span class="tk-sec">[Unit]</span>\n<span class="tk-key">  Description</span>=x')
  })
})

describe('#15 control characters are refused in title, summary and tags', () => {
  it.each([
    ['title', { title: 'Заголовок\u0007з дзвінком' }], ['title', { title: 'Заголовок\nз переносом' }],
    ['summary', { summary: 'Опис\u0000' }], ['summary', { summary: 'Опис\u001b[31m' }], ['tags', { tags: ['ok', 'bad\u0001tag'] }],
  ])('%s %j → 400', async (_field, extra) => {
    const res = await call(env, '/api/admin/entries', { method: 'POST', body: entryBody(`qa-ctl-${Math.random().toString(36).slice(2, 8)}`, extra), cookie: OWNER })
    expect(res.status).toBe(400)
    expect(res.body.error).toMatch(/керівні символи/)
  })

  it('a multi-line summary (\\n, \\r\\n) and tabs in it are fine', async () => {
    const res = await call(env, '/api/admin/entries', { method: 'POST', body: entryBody('qa-ctl-ok', { summary: 'Рядок 1\nРядок 2\r\n\tРядок 3' }), cookie: OWNER })
    expect(res.status).toBe(201)
  })
})

describe('#16 a taken slug: neutral 409', () => {
  it('says only that the slug is taken: nothing about the other entry, its author or status', async () => {
    const author = await signIn(env, 'author')
    expect((await call(env, '/api/admin/entries', { method: 'POST', body: entryBody('qa-taken-slug'), cookie: author.cookie })).status).toBe(201)
    const other = await signIn(env, 'author')
    const res = await call(env, '/api/admin/entries', { method: 'POST', body: entryBody('qa-taken-slug', { title: 'Чужа спроба' }), cookie: other.cookie })
    expect(res.status).toBe(409)
    expect(res.body).toEqual({ success: false, error: 'Запис із таким slug уже існує.' })
  })
})

describe('#18 tools', () => {
  const time = (text: string, tag = 23) => readTime(new TextEncoder().encode(text), { tag, start: 0, header: 0, end: text.length })

  it('x509: impossible calendar dates are rejected (no silent roll-over)', () => {
    expect(time('261227120000Z').toISOString()).toBe('2026-12-27T12:00:00.000Z')
    expect(time('20280229235959Z', 24).toISOString()).toBe('2028-02-29T23:59:59.000Z') // leap year
    for (const bad of ['269927120000Z', '260230120000Z', '270229120000Z', '261200120000Z', '261227250000Z', '261227126000Z', '261227120060Z']) {
      expect(() => time(bad), bad).toThrow(/Некоректна дата/)
    }
  })

  it('CIDR: 240.0.0.0/4 is reserved (Class E), not public; broadcast and 0/8 are labelled too', () => {
    expect(parseCidr('240.1.2.3/24').type).toBe('Зарезервована (Class E, RFC 1112)')
    expect(parseCidr('254.255.0.1').type).toBe('Зарезервована (Class E, RFC 1112)')
    expect(parseCidr('255.255.255.255').type).toBe('Broadcast (обмежений)')
    expect(parseCidr('0.1.2.3').type).toBe('Ця мережа (RFC 1122)')
    expect(parseCidr('8.8.8.8').type).toBe('Публічна')
    expect(parseCidr('239.255.255.255').type).toBe('Multicast')
  })

  it('cron: malformed ranges like 1-5-7 or 5- are errors, normal ranges still work', () => {
    for (const bad of ['1-5-7 * * * *', '5- * * * *', '-5 * * * *', '* * * * 1-2-3']) expect(() => parseCron(bad), bad).toThrow(/діапазон/)
    expect(() => parseCron('*/5 1-3 * * 1-5')).not.toThrow()
  })

  it('tar: an archive name with ":" gets --force-local (else GNU tar treats it as host:path) and a note', () => {
    const base = { compression: 'gzip', source: 'site', directory: '', excludes: '', verbose: false }
    const created = buildTar({ ...base, mode: 'create', archive: 'backup-2026-12-27T10:00.tar.gz' })
    expect(created.command).toMatch(/^tar --force-local -czf /)
    expect(created.warnings.join(' ')).toMatch(/--force-local/)
    expect(buildTar({ ...base, mode: 'extract', archive: 'a:b.tar.gz', directory: '/srv' }).command).toContain('--force-local')
    expect(buildTar({ ...base, mode: 'create', archive: 'plain.tar.gz' }).command).not.toContain('--force-local')
  })
})

describe('#19 API responses carry anti-framing and referrer headers', () => {
  it.each(['/api/health', '/api/entries?limit=1', '/api/auth/status', '/api/admin/session', '/api/nope'])('%s', async (path) => {
    const res = await app.request(path, {}, env)
    expect(res.headers.get('x-frame-options')).toBe('DENY')
    expect(res.headers.get('referrer-policy')).toBe('no-referrer')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
  })
})

describe('#17 client-rendered 404 and offline admin', () => {
  it('the router adds noindex to a client 404 and to a missing entry; /admin offline says "no network"', () => {
    expect(read('public/js/main.js')).toMatch(/const run = found \? \(\) => VIEWS\[found\.name\]\(signal, found\.params, query\) : \(\) => VIEWS\.notFound\(signal, path\)/)
    expect(read('public/js/views/not-found.js')).toMatch(/addNoindex\(\)/) // details: tests/not-found.test.ts
    expect(read('public/js/views/entry.js')).toMatch(/error\.status === 404\) return renderNotFound\(/)
    const admin = read('public/js/views/admin.js')
    expect(admin).toMatch(/offline\s*\?\s*`<p class="muted small-note">Немає з’єднання з мережею/)
  })

  it('a view that rewrites its URL (filters) tells the router, so «Адмінка» / «Бібліотека» re-render', () => {
    for (const file of ['public/js/views/admin-entries.js', 'public/js/views/home.js', 'public/js/views/admin.js']) {
      expect(read(file), file).not.toMatch(/history\.replaceState/)
    }
    expect(read('public/js/main.js')).toMatch(/function replaceUrl\(url\) \{\n\s*history\.replaceState\(null, '', url\)\n\s*renderedUrl = currentUrl\(\)/)
  })

  it('addNoindex replaces any previous robots meta', async () => {
    const appended: Array<{ name: string; content: string }> = []
    const removed: string[] = []
    vi.stubGlobal('document', {
      head: {
        querySelectorAll: () => appended.filter((m) => m.name === 'robots').map((m) => ({ remove: () => { removed.push(m.content); appended.splice(appended.indexOf(m), 1) } })),
        append: (m: { name: string; content: string }) => appended.push(m),
      },
      createElement: () => ({ name: '', content: '', remove() {} }),
    })
    // @ts-expect-error plain JS module without types
    const { addNoindex } = await import('../public/js/dom.js')
    addNoindex('noindex, nofollow')
    addNoindex()
    expect(appended.map((m) => m.content)).toEqual(['noindex'])
    expect(removed).toEqual(['noindex, nofollow'])
    vi.unstubAllGlobals()
  })
})

describe('#9 palette: a fast Enter never opens the stale default item', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

  it('Enter while the search is debouncing / in flight waits for the fresh results', async () => {
    vi.useFakeTimers()
    let answer: (value: Response) => void = () => {}
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { answer = resolve })))
    const handlers: Record<string, (event?: unknown) => void> = {}
    const dialog = { open: false, showModal() { this.open = true }, close() { this.open = false }, addEventListener() {} }
    const input = { value: '', focus() {}, select() {}, addEventListener: (type: string, fn: (event?: unknown) => void) => { handlers[type] = fn } }
    const list = { innerHTML: '', addEventListener() {}, querySelectorAll: () => [] }
    const nodes: Record<string, unknown> = { '#palette': dialog, '#palette-input': input, '#palette-results': list }
    vi.stubGlobal('document', { querySelector: (s: string) => nodes[s], documentElement: { dataset: {} } })
    vi.stubGlobal('window', { dispatchEvent() {}, addEventListener() {} })
    vi.stubGlobal('sessionStorage', { getItem: () => null, setItem() {}, removeItem() {} })
    vi.resetModules()
    // @ts-expect-error plain JS module without types
    const { initPalette, openPalette } = await import('../public/js/palette.js')
    const navigate = vi.fn()
    initPalette({ navigate })
    openPalette()
    input.value = 'nginx 502'
    handlers.input()
    handlers.keydown({ key: 'Enter', preventDefault() {} })
    expect(navigate).not.toHaveBeenCalled() // the "Усі runbook'и" default would have opened here
    await vi.advanceTimersByTimeAsync(200)
    expect(navigate).not.toHaveBeenCalled() // request still in flight
    answer(new Response(JSON.stringify({ success: true, data: [{ slug: 'nginx-502', title: '502 Bad Gateway', kind: 'runbook', severity: 'high' }] }), { status: 200 }))
    await vi.advanceTimersByTimeAsync(10)
    expect(navigate).toHaveBeenCalledWith('/entry/nginx-502')
  })
})

describe('APP_ACCESS_TOKEN is gone everywhere', () => {
  it.each([
    'src/index.ts', 'src/types.ts', 'src/rbac.ts', 'src/middleware/auth.ts', 'src/routes/auth.ts', 'src/routes/sessions.ts', 'src/db/audit.ts',
    'public/js/api.js', 'public/js/auth-state.js', 'public/js/views/admin.js', 'public/js/views/admin-sessions.js', 'public/js/views/guides.js',
    'README.md', '.dev.vars.example', 'wrangler.jsonc',
  ])('%s', (file) => {
    expect(read(file)).not.toMatch(/APP_ACCESS_TOKEN|adminToken|kb\.admin\.token|Bearer\s+\$\{/)
  })

  it('the Worker ignores Authorization: Bearer entirely', async () => {
    const res = await app.request('/api/admin/entries', { headers: { Authorization: 'Bearer anything' } }, env)
    expect(res.status).toBe(401)
    expect(res.headers.get('www-authenticate')).toBeNull()
  })
})
