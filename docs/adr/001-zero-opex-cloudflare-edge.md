# ADR 001: Zero-OPEX hosting on Cloudflare Workers, D1 and Static Assets

- Status: Accepted (in force at v1.2.2)

## Context

A knowledge base for sysadmins: mostly anonymous reads, a handful of CMS writers, full-text search, and an offline
PWA. The budget is $0/month and there is no one on call. It has to be patch-free: no VM, no OS to update, no
database server to back up by hand. The hard limits of the free tiers therefore shape the architecture:

| Resource (Free tier) | Limit | Pressure point |
|---|---|---|
| Worker requests | 100 000 / day | Every request that reaches the Worker |
| Worker CPU | 10 ms / request | JSON, SQL and HTML rewriting per request |
| D1 rows read | 5 000 000 / day | Lists, counters, search |
| D1 rows written | 100 000 / day | CMS edits, sessions, audit, throttles |
| D1 storage | 5 GB | Entries, FTS index, audit log |
| Mailtrap Free | 150 / day, 4 000 / month | Invite mail |

## Decision

Run everything on Cloudflare Workers Free + D1 + Workers Static Assets, one Worker, no other paid or stateful
service.

- **Static first.** HTML, JS, CSS and icons are served by Static Assets and never invoke the Worker.
  `run_worker_first` lists only `/api/*`, `/entry/*`, `/sitemap.xml` and `/robots.txt` (`wrangler.jsonc`,
  `src/site.ts`, checked by `tests/pages-seo.test.ts` › *run_worker_first lists exactly*).
- **Edge cache** for public GETs, entry pages (10 min), sitemap (1 h) and robots (1 day). Keys carry the release
  `VERSION`; admin mutations purge them (`src/edge-cache.ts`). Repeat visits cost 0 D1 reads.
- **Cheap SQL.** Pagination uses `LIMIT n+1` instead of `COUNT(*)`; search uses SQLite FTS5 instead of
  `LIKE '%…%'` (`src/db/entries.ts`, `src/db/search.ts`). `/api/health` does not touch D1.
- **Quota guards.** Per-IP rate limits before any D1 access (120 / min public, 60 / min admin). Mail quotas sit below
  Mailtrap Free, and the Lean model proves they do (`src/mail/throttle.ts`, ADR 002).
- **Offline PWA.** The service worker keeps the shell and visited public entries, so repeat visits hit the network
  only for the API (ADR 004).
- **Operations via platform features.** D1 Time Travel (7 days on Free) for point-in-time restore, `wrangler rollback`
  for the code, manual `npx wrangler deploy` (CI never deploys and holds no secrets).

## Consequences / Trade-offs

- $0 OPEX, no servers to patch, TLS and DDoS protection from the edge, global latency.
- Vendor lock-in: Hono keeps the HTTP layer portable, but D1 bindings, rate-limit bindings and Static Assets are
  Cloudflare-specific.
- The 10 ms CPU budget rules out heavy server-side work (no server-side Markdown rendering of large documents, no
  image processing). Markdown is rendered in the browser; the Worker only escapes SEO fields.
- D1 is a single-region SQLite: writes are serialised. That is fine for a handful of editors, and the TOCTOU-safe
  conditional `UPDATE`s rely on it.
- Per-IP rate limits are best effort across Cloudflare locations, not a global counter.
