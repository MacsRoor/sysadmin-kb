import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
// @ts-expect-error plain JS module without types
import { GRANTS, GUIDES_TITLE, ROLES, ROLE_TABLE, SECTIONS, guidesPageHtml } from '../public/js/views/guides.js'
// @ts-expect-error plain JS module without types
import { legacyHashUrl, matchRoute, shouldIntercept } from '../public/js/router.js'
// @ts-expect-error plain JS module without types
import { SHELL_ASSETS, classifyRequest } from '../public/js/sw-policy.js'
import { GUIDES_UPDATED, sitemapUrls } from '../src/routes/seo'
import { MATRIX, PERMISSIONS, ROLES as SERVER_ROLES } from '../src/rbac'

const ORIGIN = 'https://opornyk.pp.ua'
const read = (file: string) => readFileSync(new URL(`../public/${file}`, import.meta.url), 'utf8')
const click = { button: 0, defaultPrevented: false, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false }
const link = (href: string) => ({ getAttribute: (name: string) => (name === 'href' ? href : null), hasAttribute: () => false })

describe('«Довідники»: routing', () => {
  it('/guides is an app page; old #/guides links become /guides; in-app links are intercepted', () => {
    expect(matchRoute('/guides')).toEqual({ name: 'guides', params: [] })
    expect(matchRoute('/guides/')).toEqual({ name: 'guides', params: [] })
    expect(matchRoute('/guides/x')).toBeNull()
    expect(legacyHashUrl('#/guides')).toBe('/guides')
    expect(shouldIntercept(click, link('/guides'), ORIGIN)).toBe(true)
    expect(shouldIntercept(click, link('#for-users'), ORIGIN)).toBe(false) // in-page contents = a plain anchor scroll
  })

  it('is listed in the sitemap and precached for offline use; its navigation gets the offline shell', () => {
    const paths = sitemapUrls([]).map((u: { path: string }) => u.path)
    expect(paths).toContain('/guides')
    expect(sitemapUrls([]).find((u: { path: string }) => u.path === '/guides')).toEqual({ path: '/guides', lastmod: GUIDES_UPDATED })
    expect(SHELL_ASSETS).toContain('/js/views/guides.js')
    expect(classifyRequest({ method: 'GET', url: `${ORIGIN}/guides`, headers: {}, mode: 'navigate' }, ORIGIN)).toBe('navigate')
  })

  it('is linked from the header, the footer and the Ctrl+K palette, named «Довідники» everywhere', () => {
    const index = read('index.html')
    expect(index).toMatch(/<a href="\/guides" data-nav="guides">Довідники<\/a>/)
    expect(index.match(/href="\/guides"/g)).toHaveLength(2) // header nav + footer
    expect(read('js/palette.js')).toMatch(/title: 'Довідники', hint: 'сторінка', href: '\/guides'/)
    expect(GUIDES_TITLE).toBe('Довідники')
    for (const text of [index, read('js/palette.js'), read('js/views/guides.js')]) expect(text).not.toMatch(/Довідка|Домівка/)
  })
})

describe('«Довідники»: static page, 0 requests to the Worker / D1', () => {
  it('imports nothing that talks to the network', () => {
    const source = read('js/views/guides.js')
    const imports = [...source.matchAll(/from '([^']+)'/g)].map((m) => m[1])
    expect(imports.sort()).toEqual(['../dom.js', '../markdown.js'])
    expect(source).not.toMatch(/\bfetch\(|\bapi\.\w+\(|XMLHttpRequest|navigator\.sendBeacon/)
  })

  it('three sections with a table of contents that links to each of them', () => {
    const html = guidesPageHtml()
    expect(SECTIONS.map(([id]: string[]) => id)).toEqual(['for-users', 'for-authors', 'for-admins'])
    for (const [id, title] of SECTIONS) {
      expect(html).toContain(`<a href="#${id}">`)
      expect(html).toContain(`<section class="guide-section" id="${id}"`)
      expect(html).toContain(`<h2 id="${id}-title">${title}</h2>`)
    }
    expect(html).toContain('<h1>Довідники</h1>')
  })

  it('covers what each audience needs: search, tags, variables, runbooks, all 7 tools, offline, lifecycle, JML, sessions, audit, backup, rollback', () => {
    const html = guidesPageHtml()
    const text = html.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>') // code blocks are syntax-highlighted
    for (const needle of ['Ctrl', 'AND', '{{domain|example.com}}', 'Звіт інциденту', 'Офлайн', 'Чернетка', 'На рев’ю', 'Опубліковано', 'Архів', 'Кошик',
      'Запрошення', 'Зміна ролі', 'Блокування', 'Анонімізація', 'Мої сесії', 'Аудит-лог', 'd1 export', 'rollback', 'v0.8.0']) {
      expect(text, needle).toContain(needle)
    }
    for (const id of ['chmod', 'cidr', 'cron', 'systemd', 'nginx', 'commands', 'x509']) expect(html).toContain(`href="/tools/${id}"`)
    expect(html).not.toMatch(/<script|on\w+=/i)
  })

  it('never mentions the unlisted recovery login', () => {
    expect(guidesPageHtml()).not.toMatch(/recovery|break.?glass|аварійн|BREAK_GLASS/i)
  })
})

describe('«Довідники»: the role table says exactly what the server enforces', () => {
  it('lists all 5 roles in server order', () => {
    expect(ROLES.map(([role]: string[]) => role)).toEqual([...SERVER_ROLES])
  })

  it('every cell matches src/rbac.ts MATRIX (a ✓ only where the role really has the permission)', () => {
    for (const [, permission] of ROLE_TABLE) {
      expect(PERMISSIONS as readonly string[]).toContain(permission)
      for (const role of SERVER_ROLES) {
        expect(GRANTS[role].includes(permission), `${role} / ${permission}`).toBe((MATRIX[role] as readonly string[]).includes(permission))
      }
    }
  })

  it('renders one row per permission with an accessible yes/no for every role', () => {
    const html = guidesPageHtml()
    expect(html.match(/<th scope="row">/g)).toHaveLength(ROLE_TABLE.length)
    expect(html.match(/<td class="(yes|no)">/g)).toHaveLength(ROLE_TABLE.length * 5)
    expect(html).toContain('<span class="sr-only">Суперадмін: так</span>')
    expect(html).toContain('<span class="sr-only">Глядач: ні</span>')
  })
})
