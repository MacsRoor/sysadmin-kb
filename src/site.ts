/** Release version: must equal package.json (a test enforces it). Reported by /api/health and part of page cache keys. */
export const VERSION = '1.2.0'

/** Canonical origin for SEO links (canonical, og:url, sitemap, robots) — the same on every host, incl. local dev. */
export const SITE_ORIGIN = 'https://opornyk.pp.ua'
export const SITE_NAME = 'Опорник'
export const SITE_DESCRIPTION = 'Опорник — база знань сисадміна: шпаргалки, конфіги та інтерактивні runbook\'и для інцидентів.'

/** Non-API paths the Worker answers itself; must match `run_worker_first` in wrangler.jsonc (a test checks it). */
export const WORKER_PAGES = ['/entry/*', '/sitemap.xml', '/robots.txt'] as const

/** Transactional mail (Mailtrap). Sender defaults; EMAIL_FROM / EMAIL_FROM_NAME (plain vars) may override them. */
export const SUPPORT_EMAIL = 'support@opornyk.pp.ua'
export const EMAIL_FROM_DEFAULT = SUPPORT_EMAIL
export const EMAIL_FROM_NAME_DEFAULT = SITE_NAME
/** Where an invited person signs in (Google, with the invited address). */
export const ADMIN_URL = `${SITE_ORIGIN}/admin`
