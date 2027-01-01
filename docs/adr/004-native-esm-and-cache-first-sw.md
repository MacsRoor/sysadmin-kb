# ADR 004: Native ES modules without a bundler, and a versioned cache-first service worker

- Status: Accepted (v1.2.2)

## Context

The SPA is plain ES modules served by Static Assets. Strict CSP (`script-src 'self'`, no inline script) and a
two-dependency policy rule out CDNs and runtime loaders. By v1.2.1 three problems were measured:

1. Every page load imported the whole module graph statically: the CMS and all seven tools, 52 modules.
2. The service worker used stale-while-revalidate for static files. Combined with `Cache-Control: max-age=0,
   must-revalidate` (`public/_headers`), each repeat visit still sent one conditional request per file
   (54 × `304`).
3. The cache self-heal (`ensureShell`) refilled a wiped cache one file at a time.

A bundler (esbuild / Vite) would fix (1) but add a build step, a toolchain in the supply chain, and source maps
or hashed names to reason about under CSP.

## Decision

- **No bundler.** Route views, each tool and each admin tab load through native `import()`, wrapped by
  `public/js/lazy.js`:
  - `lazyModule` is memoised: one request per module, and the memo is cleared after a failure so the next
    navigation retries;
  - `lazyView` renders only if the navigation's `AbortSignal` is still live, so a fast click sequence renders
    only the last route.
  Only the home page is imported statically. The entry page starts its API request in parallel with its module.
- **Versioned cache-first SW** (`public/sw.js`, `public/js/sw-policy.js`):
  - Static assets are served from `kb-shell-v<VERSION>` without any network check.
  - `VERSION` is bumped every release. Activate deletes every older `kb-*` cache, so a release is the only
    invalidation event, and the tests tie `VERSION` to `package.json`.
  - API routes stay network-first with the public allow-list. The isolation of private routes is unchanged.
- **Parallel precache.** Install and `ensureShell()` fetch in batches of 6 (`PRECACHE_CONCURRENCY`) with per-file
  error isolation and one retry. A file still missing after the retry fails the install, so the previous version
  keeps its complete offline copy. CMS modules (`ONLINE_ONLY_ASSETS`) are not precached: they are cached on first
  use, into the same versioned cache.
- SW registration waits for `load`, so it never competes with the first render.

Verification:

- `tests/lazy-routes.test.ts`: race guard, retry, load error;
- `tests/sw-runtime.test.ts`: the real `sw.js` in a simulated Cache Storage, covering cache-first without a fetch,
  batches of 6, the failed-install rollback and the versioned cleanup;
- `tests/sw-policy.test.ts` › *every module a public page can reach (static or import()) is precached*.

## Measured result (local `wrangler dev`, Chrome, before → after)

| Metric | v1.2.1 | v1.2.2 |
|---|---|---|
| Cold `/`: requests before `load` | 61 | 21 |
| Cold `/`: JS modules / size | 52 / 132 KB | 16 / 39 KB |
| Cold `/`: admin + tools modules fetched | 8 + 17 | 0 + 0 |
| Cold `/`: API request start | ~2208 ms | ~446 ms |
| Repeat `/` with SW: requests to the server | 62 | 5 |
| Repeat `/`: conditional requests for JS / CSS | 55 (`304`) | 0 |

The remaining 5 requests are the navigation (`304`), 3 API calls and the browser's SW update check.

Offline (server stopped), all of these still work: the home list, every tool (including ones never opened
online), guides, legal pages and visited entries. `/admin` shows a load-error state with a retry.

## Consequences / Trade-offs

- No build step and no bundler in the supply chain. What is in `public/` is exactly what ships, which the SHA-256
  checks against the release tag rely on.
- Forgetting to bump `VERSION` would pin returning users to old JS / CSS. This is guarded by tests
  (`sw.js VERSION equals package.json`) and by the release checklist.
- More HTTP requests than a bundle on a truly cold first visit. HTTP/2 multiplexing and lazy loading keep it at
  16 modules for the home page.
- Adding a module to a public page requires adding it to `SHELL_ASSETS`. The reachability test fails otherwise, so
  offline can never hit a missing file.
