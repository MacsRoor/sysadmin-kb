# Handoff: the project state at `v1.2.5`

A short technical snapshot for picking the code up again later. For *why* things are built this way, see
[`docs/adr/`](adr/); for *what is defended and how*, see [`THREAT-MODEL.md`](THREAT-MODEL.md).

## Status

| | |
|---|---|
| Version | **`v1.2.5`** (git tag `v1.2.5`) |
| Mode | **Maintenance / portfolio.** Feature-complete, no active development. Security fixes and dependency updates only (Dependabot opens the PRs). |
| Live | https://opornyk.fyi (Cloudflare Workers Free + D1, custom domain only, `workers.dev` off) |
| Repository | https://github.com/MacsRoor/sysadmin-kb (MIT code, CC BY-SA 4.0 content: see [`LICENSE`](../LICENSE) and [`THIRD-PARTY-LICENSES.md`](../THIRD-PARTY-LICENSES.md)) |
| OPEX | $0/mo. Every workload fits the Free-plan limits ([ADR 001](adr/001-zero-opex-cloudflare-edge.md)). |
| CI | `.github/workflows/ci.yml`: Node job (audit → typecheck → tests → dry-run) and Lean 4 job (build → matrix diff). CI never deploys. |

## Architecture and key files

```
src/                     Cloudflare Worker (TypeScript, Hono). Runs only for /api/*, /entry/*, /sitemap.xml, /robots.txt
  index.ts               app wiring, security headers, /api/health (no-store)
  http.ts                CSP, HSTS, cache-control constants, PRIVATE_PREFIXES (private API areas)
  rbac.ts                role → permission matrix, the single source of RBAC truth
  schemas.ts             zod strict schemas for every request body
  site.ts                VERSION, SITE_ORIGIN, WORKER_PAGES
  edge-cache.ts          versioned edge cache for public pages (key carries ?v=VERSION)
  auth/                  Google OIDC, server sessions (SHA-256 hashed tokens), emergency access, constant-time compare
  db/                    D1 queries: entries, CMS lifecycle, FTS5 search, users, sessions, audit
  mail/                  Mailtrap invite mail + per-recipient throttle
  middleware/auth.ts     session → user → permission checks
  routes/                public API, admin CMS, IAM (users/sessions/audit), auth, SSR entry pages, SEO
public/                  Static Assets SPA: own code only, native ES modules, no bundler, 0 third-party JS
  index.html             app shell (footer legal links, version badge)
  sw.js                  service worker: VERSION, install/activate/fetch wiring only
  js/sw-policy.js        what the SW may cache (unit-tested; mirrored in Lean as swCachePolicy)
  js/router.js           clean-URL route table (shared with the SW)
  js/main.js             route → lazy view loader
  js/views/              pages: home, entry, tools, guides, legal (/privacy, /terms, /licenses), admin-*
  js/tools/              pure, DOM-free tool logic (chmod, CIDR, cron, systemd, nginx, tar/rsync/find, ASN.1/X.509)
  _headers               CSP and security headers for static assets
migrations/              D1 schema: 0001 entries + FTS5, 0002 RBAC + append-only audit triggers, 0003 emergency access
formal/                  Lean 4 spec: OpornykSpec.lean (model + theorems), Export.lean, spec-matrix.json
tests/                   Vitest: API, RBAC/IAM, SW policy + runtime, client views, formal conformance vs. real local D1
seed/ + seed.sql         knowledge-base content (Markdown → SQL via `npm run seed:build`)
.github/workflows/ci.yml CI, actions pinned by full commit SHA; .github/dependabot.yml monthly grouped npm + actions, grouped security PRs
```

## Critical invariants: do not break these

1. **Bump `VERSION` in all six places for any change under `public/`.** Static assets are served **cache-first**
   by the service worker, so returning users only get new JS/CSS when the versioned cache name changes. The six
   places are:
   - `package.json` (`version`);
   - `package-lock.json` (both root `version` fields);
   - `public/sw.js` (`const VERSION`);
   - `src/site.ts` (`VERSION`, also part of edge-cache keys and `/api/health`);
   - `public/index.html` (`brand-tag`);
   - the version line and badges in `README.md` / `README.uk.md`.

   Tests fail if `sw.js`, `site.ts` or `index.html` drift from `package.json`.
2. **Keep the formal model and the code in lockstep.** Change `formal/OpornykSpec.lean`, then regenerate
   `formal/spec-matrix.json` (`lake exe export-spec`). `tests/formal-conformance.test.ts` replays every matrix row
   against the real RBAC, SW policy and local D1. CI fails if the Lean build or the matrix diff fails, or if any
   row disagrees with the code.
3. **Never cache private data.** `PRIVATE_PREFIXES` in `src/http.ts` (`/api/admin`, `/api/auth`, `/api/users`,
   `/api/sessions`, `/api/audit`) answer `private, no-store`. `/api/health` answers `no-store`. The SW allow-list
   (`PUBLIC_API` in `public/js/sw-policy.js`) covers only `/api/meta`, `/api/entries` and `/api/entries/:slug`, and
   navigation responses are never stored. Do not widen any of these.
4. **No `innerHTML`, and no weaker CSP, RBAC or audit triggers.**
   - Views build DOM nodes (`h()` in `public/js/dom.js`) or escape every interpolated value.
   - Tests grep the sources for `innerHTML` / `insertAdjacentHTML` / `outerHTML` where a module must not use them.
   - CSP stays `script-src 'self'` with no inline scripts and no CDNs.
   - `src/rbac.ts` stays deny-by-default.
   - The `audit_logs` triggers (`no_update`, `no_delete`, `no_replace`) keep the audit log append-only.

## Commands

```bash
# quick start (Node 22+, npm 11)
npm ci
cp .dev.vars.example .dev.vars        # local secrets; never commit .dev.vars
npm run db:migrate:local && npm run db:seed:local
npm run dev                           # http://localhost:8787

# test and verify
npm run typecheck
npm test                              # full Vitest suite incl. formal conformance
npm audit --omit=dev --audit-level=high
npx wrangler deploy --dry-run --outdir dist
cd formal && lake build && lake exe export-spec | diff - spec-matrix.json

# release (manual; CI never deploys)
# 1) bump VERSION in the six places above  2) npm run typecheck && npm test
git tag -a vX.Y.Z -m "vX.Y.Z" && npx wrangler deploy
curl -s https://opornyk.fyi/api/health   # {"ok":true,"version":"X.Y.Z"}
git push --follow-tags
npm run db:migrate:remote                # only when migrations/ changed
npm run db:seed:remote                   # only when seed content changed
```

Production secrets are set with `npx wrangler secret put <NAME>`. The list of names is in `README.md` →
*Secrets*. No secret values live in the repository.

## Frozen backlog (if development resumes: `v1.3.0`)

- **Article version history in D1:** an append-only `entry_revisions` table written on every CMS save, a diff
  view and "restore revision" behind the existing editor permissions, all audited.
- **Export the knowledge base to Markdown:** an admin-only archive of all entries (front-matter + body), reusing
  the `seed/content` format so an export can be re-imported with `npm run seed:build`.
- **SSR meta tags for `/tools/*`:** Worker-rendered `<title>`, description, canonical and OpenGraph tags for tool
  pages (today only `/entry/*` is server-rendered). This needs `run_worker_first` and `WORKER_PAGES` updated
  together.
