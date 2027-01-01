/** Release version: must equal package.json (a test enforces it). Reported by /api/health and part of page cache keys. */
export const VERSION = '1.2.4'

/** Canonical origin for SEO links (canonical, og:url, sitemap, robots) — the same on every host, incl. local dev. */
export const SITE_ORIGIN = 'https://opornyk.fyi'
export const SITE_NAME = 'Опорник'
export const SITE_DESCRIPTION = 'Опорник — база знань сисадміна: шпаргалки, конфіги та інтерактивні runbook\'и для інцидентів.'

/** Non-API paths the Worker answers itself; must match `run_worker_first` in wrangler.jsonc (a test checks it). */
export const WORKER_PAGES = ['/entry/*', '/sitemap.xml', '/robots.txt'] as const

/** Transactional mail (Mailtrap). Sender defaults; EMAIL_FROM / EMAIL_FROM_NAME (plain vars) may override them. */
export const SUPPORT_EMAIL = 'support@opornyk.fyi'
export const EMAIL_FROM_DEFAULT = SUPPORT_EMAIL
export const EMAIL_FROM_NAME_DEFAULT = SITE_NAME
/** Where an invited person signs in (Google, with the invited address). */
export const ADMIN_URL = `${SITE_ORIGIN}/admin`

/** Footer copyright range; mirrors formatCopyrightYears in public/js/dom.js (a test keeps them equal). */
export const COPYRIGHT_START_YEAR = 2026
/** The release year: a wrong server/client clock never renders an older range than the one shipped in index.html. */
export const COPYRIGHT_MIN_YEAR = 2027
export function formatCopyrightYears(currentYear: number, startYear = COPYRIGHT_START_YEAR): string {
  const year = Math.trunc(Number(currentYear))
  return Number.isFinite(year) && year > startYear ? `${startYear}–${year}` : String(startYear)
}
export const currentCopyrightYears = (now = new Date()) => formatCopyrightYears(Math.max(COPYRIGHT_MIN_YEAR, now.getUTCFullYear()))
