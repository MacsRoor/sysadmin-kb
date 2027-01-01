import { Hono, type Context } from 'hono'
import { getEntry } from '../db/entries'
import { withPageCache } from '../edge-cache'
import { NO_STORE } from '../http'
import { isValidSlug } from '../schemas'
import { SITE_DESCRIPTION, SITE_NAME, SITE_ORIGIN, currentCopyrightYears } from '../site'
import type { AppEnv, EntryDetail } from '../types'

/**
 * GET /entry/:slug — the SPA shell (public/index.html via the ASSETS binding) with per-entry SEO tags, so
 * crawlers and link previews see the real title/description. The page itself is still rendered by the SPA.
 */
export const pageRoutes = new Hono<AppEnv>()

/** Edge TTL of a rendered entry page; admin mutations purge it immediately (see stalePaths). */
export const PAGE_TTL_SECONDS = 600
export const PAGE_CACHE = `public, max-age=60, s-maxage=${PAGE_TTL_SECONDS}`

const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch])

/** JSON for <script type="application/ld+json">: `</script>`, `<!--` and JS line separators can't break out. */
export const jsonLd = (data: unknown) =>
  JSON.stringify(data).replace(/[<>&\u2028\u2029]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`)

/** One line, at most `max` characters (with an ellipsis when cut). */
export function clip(text: string, max: number): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line
}

export const entryUrl = (slug: string) => `${SITE_ORIGIN}/entry/${slug}`

function structuredData(entry: EntryDetail, description: string) {
  const common = {
    '@context': 'https://schema.org',
    description,
    inLanguage: 'uk',
    url: entryUrl(entry.slug),
    datePublished: entry.createdAt,
    dateModified: entry.updatedAt,
    isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: `${SITE_ORIGIN}/` },
  }
  if (entry.kind === 'runbook') {
    return {
      ...common,
      '@type': 'HowTo',
      name: clip(entry.title, 110),
      step: entry.steps.map((step) => ({ '@type': 'HowToStep', position: step.position, name: clip(step.title, 110), text: clip(step.details || step.title, 300) })),
    }
  }
  return { ...common, '@type': 'TechArticle', headline: clip(entry.title, 110), keywords: entry.tags.join(', ') }
}

/** Tags injected into <head> (everything already escaped). `null` entry → the 404 variant. */
export function entryHead(entry: EntryDetail | null): { title: string; description: string; extra: string } {
  if (!entry) {
    return { title: `Запис не знайдено — ${SITE_NAME}`, description: SITE_DESCRIPTION, extra: '<meta name="robots" content="noindex">' }
  }
  const title = `${clip(entry.title, 160)} — ${SITE_NAME}`
  const description = clip(entry.summary || SITE_DESCRIPTION, 300)
  const url = entryUrl(entry.slug)
  const meta = (property: string, content: string) => `<meta property="${property}" content="${escapeHtml(content)}">`
  const extra = [
    `<link rel="canonical" href="${escapeHtml(url)}">`,
    meta('og:type', 'article'),
    meta('og:site_name', SITE_NAME),
    meta('og:locale', 'uk_UA'),
    meta('og:title', clip(entry.title, 160)),
    meta('og:description', description),
    meta('og:url', url),
    `<script type="application/ld+json">${jsonLd(structuredData(entry, description))}</script>`,
  ].join('\n  ')
  return { title, description, extra }
}

const TITLE_TAG = /<title>[^<]*<\/title>/
const DESCRIPTION_TAG = /<meta name="description" content="[^"]*">/
/** The footer year range in the shell (public/index.html): refreshed on every render, so SSR pages never lag a year. */
const COPYRIGHT_YEARS = /<span id="copyright-years">[^<]*<\/span>/

/** Puts the head tags into the shell. Function replacers: `$&`, `$'`… in a title stay literal text. */
export function renderEntryPage(template: string, entry: EntryDetail | null, years = currentCopyrightYears()): string {
  if (!TITLE_TAG.test(template) || !DESCRIPTION_TAG.test(template) || !template.includes('</head>')) {
    throw new Error('index.html template is missing <title>, the description meta or </head>')
  }
  const head = entryHead(entry)
  return template
    .replace(TITLE_TAG, () => `<title>${escapeHtml(head.title)}</title>`)
    .replace(DESCRIPTION_TAG, () => `<meta name="description" content="${escapeHtml(head.description)}">`)
    .replace('</head>', () => `  ${head.extra}\n</head>`)
    .replace(COPYRIGHT_YEARS, () => `<span id="copyright-years">${escapeHtml(years)}</span>`)
}

async function loadTemplate(c: Context<AppEnv>): Promise<string> {
  const assets = c.env.ASSETS
  if (!assets) throw new Error('ASSETS binding is not configured')
  // `/` (not /index.html, which redirects) is the shell the SPA fallback serves for every other page.
  const response = await assets.fetch(new Request(new URL('/', c.req.url), { method: 'GET' }))
  if (!response.ok) throw new Error(`index.html template: HTTP ${response.status}`)
  return response.text()
}

async function renderPage(c: Context<AppEnv>, slug: string | null): Promise<Response> {
  // Pattern + length check first: junk slugs never cost a D1 read.
  const entry = slug && isValidSlug(slug) ? await getEntry(c.env.DB, slug) : null
  const html = renderEntryPage(await loadTemplate(c), entry)
  return c.html(html, entry ? 200 : 404, { 'Cache-Control': entry ? PAGE_CACHE : NO_STORE })
}

// A real 404 status (no soft-404 in search engines), but still the working SPA shell with its own 404 view.
pageRoutes.get('/:slug', (c) => withPageCache(c, () => renderPage(c, c.req.param('slug'))))
pageRoutes.get('*', (c) => renderPage(c, null))
