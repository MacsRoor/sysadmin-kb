// 404 view: built only from DOM nodes + textContent (a hostile path can never become markup), noindex, quick actions.
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'

/** Minimal DOM: enough for the view; any innerHTML write throws (the view must never use it). */
class FakeElement {
  children: Array<FakeElement | string> = []
  attributes = new Map<string, string>()
  listeners: Record<string, () => void> = {}
  className = ''
  private text = ''
  constructor(public tag: string, public ownerDocument: FakeDocument) {}
  set textContent(value: string) { this.text = value; this.children = [] }
  get textContent(): string { return this.text + this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join('') }
  set innerHTML(_value: string) { throw new Error('innerHTML must not be used by the 404 view') }
  setAttribute(name: string, value: string) { this.attributes.set(name, value) }
  getAttribute(name: string) { return this.attributes.get(name) ?? null }
  append(...nodes: Array<FakeElement | string>) { this.children.push(...nodes) }
  replaceChildren(...nodes: Array<FakeElement | string>) { this.text = ''; this.children = nodes }
  addEventListener(type: string, fn: () => void) { this.listeners[type] = fn }
  all(): FakeElement[] { return this.children.flatMap((c) => (typeof c === 'string' ? [] : [c, ...c.all()])) }
  find(tag: string, cls?: string) { return this.all().find((e) => e.tag === tag && (!cls || e.className.split(' ').includes(cls))) }
}

class FakeDocument {
  title = 'Опорник'
  created: string[] = []
  head = { meta: [] as Array<{ name: string; content: string }>, querySelectorAll: () => [], append: (m: { name: string; content: string }) => { this.head.meta.push(m) } }
  createElement(tag: string) { this.created.push(tag); return tag === 'meta' ? { name: '', content: '', remove() {} } : new FakeElement(tag, this) }
}

async function render(options: Record<string, unknown>) {
  const doc = new FakeDocument()
  vi.stubGlobal('document', doc)
  vi.stubGlobal('location', { pathname: '/fallback' })
  vi.resetModules()
  // @ts-expect-error plain JS module without types
  const { renderNotFound, MAX_SHOWN_PATH } = await import('../public/js/views/not-found.js')
  const main = new FakeElement('main', doc)
  const cleanup = renderNotFound(main, options)
  return { doc, main, cleanup, MAX_SHOWN_PATH }
}

afterEach(() => vi.unstubAllGlobals())

describe('404 view', () => {
  it('a hostile path is shown as plain text: no <img>, no handler, exact characters', async () => {
    const hostile = '/<img src=x onerror=alert(1)>"\'</code><script>alert(2)</script>'
    const { doc, main } = await render({ path: hostile })
    const path = main.find('code')!
    expect(path.textContent).toBe(hostile)
    expect(doc.created).not.toContain('img')
    expect(doc.created).not.toContain('script')
    expect(main.all().every((e) => [...e.attributes.keys()].every((name) => !name.startsWith('on')))).toBe(true)
  })

  it('URL-encoded paths are shown decoded (still as text); malformed escapes and very long paths are safe', async () => {
    expect((await render({ path: '/%3Cimg%20src=x%20onerror=alert(1)%3E' })).main.find('code')!.textContent).toBe('/<img src=x onerror=alert(1)>')
    expect((await render({ path: '/bad%E0%A4%A' })).main.find('code')!.textContent).toBe('/bad%E0%A4%A')
    const long = await render({ path: `/${'a'.repeat(5000)}` })
    expect(long.main.find('code')!.textContent).toHaveLength(long.MAX_SHOWN_PATH + 1)
  })

  it('terminal-style card: 404 code, ENOENT label, page vs entry wording, noindex, title restored by cleanup', async () => {
    const page = await render({ path: '/nope' })
    expect(page.main.find('p', 'nf-code')!.textContent).toBe('404')
    expect(page.main.find('p', 'nf-errno')!.textContent).toBe('ENOENT · ресурс не знайдено')
    expect(page.main.find('h1')!.textContent).toBe('Сторінку не знайдено')
    expect(page.doc.head.meta).toEqual([expect.objectContaining({ name: 'robots', content: 'noindex' })])
    expect(page.doc.title).toBe('Сторінку не знайдено — Опорник')
    page.cleanup()
    expect(page.doc.title).toBe('Опорник')
    const entry = await render({ path: '/entry/wrong-slug', kind: 'entry' })
    expect(entry.main.find('h1')!.textContent).toBe('Запис не знайдено')
    expect(entry.main.find('p', 'nf-hint')!.textContent).toMatch(/ще не опублікований/)
  })

  it('quick actions: home, search (opens the palette), tools, guides', async () => {
    const openSearch = vi.fn()
    const { main } = await render({ path: '/x', openSearch })
    const links = main.all().filter((e) => e.tag === 'a').map((a) => [a.textContent, a.getAttribute('href')])
    expect(links).toEqual([['На головну', '/'], ['Інструменти', '/tools'], ['Довідники', '/guides']])
    const search = main.find('button')!
    expect(search.textContent).toBe('Пошук Ctrl+K')
    search.listeners.click()
    expect(openSearch).toHaveBeenCalledOnce()
  })

  it('every 404 path uses this view; the module makes no API request and is precached', () => {
    const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
    const view = read('public/js/views/not-found.js')
    expect(view).not.toMatch(/innerHTML|insertAdjacentHTML|\bfetch\(|\bapi\./)
    const mainJs = read('public/js/main.js')
    expect(mainJs).toMatch(/const run = found \? \(\) => VIEWS\[found\.name\]\(signal, found\.params, query\) : \(\) => VIEWS\.notFound\(signal, path\)/)
    expect(mainJs).toContain("notFound: lazyView(lazyModule(() => import('./views/not-found.js')), (m, path) => m.renderNotFound(main, { path }))")
    expect(read('public/js/views/entry.js')).toMatch(/error\.status === 404\) return renderNotFound\(main, \{ path: `\/entry\/\$\{slug\}`, kind: 'entry' \}\)/)
    expect(read('public/js/views/admin-access.js')).toMatch(/failure\.status === 404\) \{\n\s*renderNotFound\(main/)
    expect(read('public/js/sw-policy.js')).toContain("'/js/views/not-found.js'")
    expect(read('public/css/app.css')).toMatch(/\.nf-path \{[^}]*overflow-wrap: anywhere/)
  })
})
