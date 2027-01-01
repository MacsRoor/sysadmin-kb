// Clean-URL routing (History API): route table, legacy `#/…` links and link-interception rules.
// Pure (no DOM at import): main.js wires it up, the service-worker policy reuses matchRoute.

/**
 * [id, tab label] — the order of the tool tabs and of the sidebar links. Lives here (not in views/tools.js) so the
 * sidebar can list the tools without downloading any tool code; views/tools.js has one loader per id (a test keeps
 * them in sync, and the sitemap's TOOL_IDS too).
 */
export const TOOL_TABS = [
  ['chmod', 'chmod'],
  ['cidr', 'CIDR і підмережі'],
  ['cron', 'cron'],
  ['systemd', 'systemd-юніт'],
  ['nginx', 'nginx proxy'],
  ['commands', 'tar / rsync / find'],
  ['x509', 'TLS-сертифікат'],
]

export const TOOL_IDS = TOOL_TABS.map(([id]) => id)

const SLUG = '[a-z0-9-]{1,120}'

/** [name, pattern]; capture groups become `params`. */
export const ROUTES = [
  ['home', /^\/$/],
  ['entry', new RegExp(`^/entry/(${SLUG})$`)],
  ['tools', new RegExp(`^/tools(?:/(${TOOL_IDS.join('|')}))?$`)],
  ['legal', /^\/(privacy|terms|licenses)$/],
  ['guides', /^\/guides$/],
  // /admin (entries), /admin/new, /admin/edit/:slug, and the IAM tabs /admin/users | audit | sessions
  ['admin', new RegExp(`^/admin(?:/(new|users|audit|sessions|recovery)|/(edit)/(${SLUG}))?$`)],
]

/** `/tools/` → `/tools` (one canonical form per page); the root stays `/`. */
export const normalizePath = (pathname) => (pathname.length > 1 ? pathname.replace(/\/+$/, '') || '/' : pathname || '/')

/** `{ name, params }` for an app page, or null (unknown page, file, API…). */
export function matchRoute(pathname) {
  const path = normalizePath(String(pathname ?? ''))
  for (const [name, pattern] of ROUTES) {
    const match = pattern.exec(path)
    if (match) return { name, params: match.slice(1) }
  }
  return null
}

export const entryPath = (slug) => `/entry/${encodeURIComponent(slug)}`

/**
 * Old hash links (`#/e/slug`, `#/tools/chmod`, `#/?tag=a,b`, `#/privacy`…) → the clean URL, so bookmarks and
 * pasted incident reports keep working. Null when the hash is not an old route (`#main`, `#`, empty).
 */
export function legacyHashUrl(hash) {
  const raw = String(hash ?? '')
  if (!raw.startsWith('#/')) return null
  const body = raw.slice(1)
  const cut = body.indexOf('?')
  const path = (cut === -1 ? body : body.slice(0, cut)).replace(/^\/e\//, '/entry/')
  const search = cut === -1 ? '' : body.slice(cut)
  return `${normalizePath(path)}${search === '?' ? '' : search}`
}

/**
 * Should a click on this <a> become an in-app navigation? Only a plain primary click on a same-origin link to
 * an app page: Ctrl/Cmd/Shift/Alt-click, middle button, target=_blank, download, in-page `#…` anchors, external
 * sites and non-page URLs (/sitemap.xml, /api/…) keep the browser's own behaviour.
 */
export function shouldIntercept(event, anchor, origin) {
  if (!anchor || event.defaultPrevented || event.button !== 0) return false
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false
  if (anchor.hasAttribute('download')) return false
  const target = anchor.getAttribute('target')
  if (target && target !== '_self') return false
  const href = anchor.getAttribute('href')
  if (!href || href.startsWith('#')) return false
  let url
  try { url = new URL(href, origin) } catch { return false }
  return url.origin === origin && matchRoute(url.pathname) !== null
}
