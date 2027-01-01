import { Hono } from 'hono'
import { listSitemapEntries } from '../db/entries'
import { withPageCache } from '../edge-cache'
import { SITE_ORIGIN } from '../site'
import type { AppEnv } from '../types'

/** GET /robots.txt and /sitemap.xml — edge-cached; the sitemap is purged on every admin mutation. */
export const seoRoutes = new Hono<AppEnv>()

/** Tool tabs, in the same order as TOOL_TABS in public/js/views/tools.js (a test keeps them in sync). */
export const TOOL_IDS = ['chmod', 'cidr', 'cron', 'systemd', 'nginx', 'commands', 'x509'] as const
/** Last meaningful change of the static pages: tools (bump when a tool changes), guides and legal (= UPDATED in legal.js). */
export const TOOLS_UPDATED = '2026-12-26'
export const LEGAL_UPDATED = '2027-01-01'
export const GUIDES_UPDATED = '2026-12-26'

export const ROBOTS_CACHE = 'public, max-age=3600, s-maxage=86400'
export const SITEMAP_CACHE = 'public, max-age=300, s-maxage=3600'

export const ROBOTS_TXT = [
  'User-agent: *',
  'Allow: /',
  'Disallow: /api/',
  'Disallow: /admin',
  '',
  `Sitemap: ${SITE_ORIGIN}/sitemap.xml`,
  '',
].join('\n')

const XML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }
export const escapeXml = (value: string) => value.replace(/[&<>"']/g, (ch) => XML_ESCAPES[ch])

/** W3C datetime as D1 stores it (`2026-12-26T09:00:00Z`) or a plain date; anything else is left out. */
const LASTMOD = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}Z)?$/

export interface SitemapUrl { path: string; lastmod?: string }

export function sitemapXml(urls: SitemapUrl[]): string {
  const items = urls.map(({ path, lastmod }) => {
    const mod = lastmod && LASTMOD.test(lastmod) ? `<lastmod>${lastmod}</lastmod>` : ''
    return `  <url><loc>${escapeXml(`${SITE_ORIGIN}${path}`)}</loc>${mod}</url>`
  })
  return ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', ...items, '</urlset>', ''].join('\n')
}

/** Home (lastmod = newest entry), tools, guides, legal pages, then every public entry. */
export function sitemapUrls(entries: { slug: string; updatedAt: string }[]): SitemapUrl[] {
  const newest = entries.reduce((max, e) => (e.updatedAt > max ? e.updatedAt : max), TOOLS_UPDATED)
  return [
    { path: '/', lastmod: newest },
    { path: '/tools', lastmod: TOOLS_UPDATED },
    ...TOOL_IDS.map((id) => ({ path: `/tools/${id}`, lastmod: TOOLS_UPDATED })),
    { path: '/guides', lastmod: GUIDES_UPDATED },
    { path: '/privacy', lastmod: LEGAL_UPDATED },
    { path: '/terms', lastmod: LEGAL_UPDATED },
    { path: '/licenses', lastmod: LEGAL_UPDATED },
    ...entries.map((e) => ({ path: `/entry/${encodeURIComponent(e.slug)}`, lastmod: e.updatedAt })),
  ]
}

seoRoutes.get('/robots.txt', (c) => withPageCache(c, async () =>
  c.body(ROBOTS_TXT, 200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': ROBOTS_CACHE })))

seoRoutes.get('/sitemap.xml', (c) => withPageCache(c, async () => {
  const xml = sitemapXml(sitemapUrls(await listSitemapEntries(c.env.DB)))
  return c.body(xml, 200, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': SITEMAP_CACHE })
}))
