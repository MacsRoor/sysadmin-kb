# Opornyk — a sysadmin knowledge base on a $0 edge stack

**English** | [Українська](README.uk.md)

Runbooks, cheat sheets and offline tools for sysadmins, built on Cloudflare Workers + D1. It ships with an
invite-only RBAC CMS, an append-only audit log, and security rules proved in Lean 4.

**v1.2.5** · live: **https://opornyk.fyi** · [![CI](https://github.com/MacsRoor/sysadmin-kb/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/MacsRoor/sysadmin-kb/actions/workflows/ci.yml)

![Version](https://img.shields.io/badge/version-1.2.5-blue)
![Tests](https://img.shields.io/badge/tests-584%20passing-brightgreen)
![Formal verification](https://img.shields.io/badge/formal%20verification-Lean%204-7b3fe4)
![OPEX](https://img.shields.io/badge/OPEX-%240%2Fmo-success)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
![Runtime deps](https://img.shields.io/badge/runtime%20deps-2-informational)

**Licensing:** code under [MIT](LICENSE) · knowledge-base content under CC BY-SA 4.0 · third-party attribution in
[`THIRD-PARTY-LICENSES.md`](THIRD-PARTY-LICENSES.md) · live page: https://opornyk.fyi/licenses ·
project snapshot for future maintainers: [`docs/HANDOFF.md`](docs/HANDOFF.md)

## Architecture & Security Boundaries

```mermaid
flowchart LR
  subgraph Client["Browser / Offline PWA"]
    SPA["Native ES modules<br/>lazy import()"]
    SW["Service worker<br/>cache-first shell, allow-listed public API"]
  end
  subgraph Edge["Cloudflare Edge"]
    HDR["HSTS · strict CSP · X-Frame-Options DENY"]
    SA["Static Assets<br/>(never invokes the Worker)"]
    EC["Edge cache<br/>(keys carry VERSION)"]
  end
  subgraph Worker["Hono Worker"]
    RL["Rate limit 120 / 60 req/min"]
    AUTH["Google OIDC (PKCE, state, nonce)<br/>__Host- sessions · Origin check"]
    RBAC["RBAC deny-by-default<br/>BOLA 404 · BFLA 403 · strict zod"]
  end
  subgraph Data["D1 (SQLite)"]
    DB["Entries + FTS5"]
    AUD["audit_logs<br/>append-only triggers"]
  end
  MT["Mailtrap API<br/>region allow-list + quotas"]
  subgraph CI["GitHub Actions CI (no secrets, SHA-pinned)"]
    VT["Vitest 584 · typecheck · npm audit"]
    LN["Lean 4 proofs · axiom-audit<br/>spec-matrix.json diff"]
  end
  SPA --> SW --> HDR
  HDR --> SA
  HDR --> EC --> RL --> AUTH --> RBAC
  RBAC --> DB
  RBAC --> AUD
  RBAC --> MT
  LN -. "spec-matrix.json" .-> VT
  VT -. "conformance vs real code + D1" .-> RBAC
```

Only `/api/*`, `/entry/*`, `/sitemap.xml` and `/robots.txt` reach the Worker (`run_worker_first`). Everything else is
static. Private API areas (`/api/admin/*`, `/api/auth/*`, `/api/users/*`, `/api/sessions/*`, `/api/audit*`,
`/api/health`) are always `private, no-store` and are never cached by the service worker.

## Key DevSecOps Highlights

- **Threat model with traceability.** The [STRIDE + OWASP API Top 10 threat model](docs/THREAT-MODEL.md) maps
  every threat to the file that enforces the control and to the test or Lean theorem that fails if the control
  regresses. It covers BOLA / BFLA / BOPLA, XSS, cache poisoning, audit tampering, break-glass brute force, mail
  quota exhaustion and SSRF.
- **Formal verification, not just tests.** [`formal/`](formal/) proves the following in pure Lean 4, with no
  Mathlib and no `sorry`, `axiom` or `native_decide`:
  - the RBAC matrix;
  - the last-`super_admin` guard;
  - public visibility rules and no-store / no-cache rules;
  - append-only audit;
  - mail quotas.

  The exported `spec-matrix.json` is compared against the real TypeScript and a real local D1 on every `npm test`.
  See [ADR 002](docs/adr/002-lean4-formal-conformance.md).
- **IAM without passwords.** Google OIDC is invite-only, and sessions are server-side (`__Host-` cookie, SHA-256 in
  D1). A role change revokes sessions instantly. An SQL-level guard keeps the last owner, and SQLite triggers make
  `audit_logs` immutable. The optional break-glass access uses a hash-only secret, is throttled per IPv6 `/64` and
  gives a 30-minute JIT session. See [ADR 003](docs/adr/003-iam-break-glass-and-append-only-audit.md).
- **Supply chain.** There are two runtime dependencies (`hono`, `zod`) and no bundler.
  - CI actions are pinned to full commit SHAs, and CI runs `npm audit --omit=dev --audit-level=high` and has no
    secrets.
  - [Dependabot](.github/dependabot.yml) checks npm and GitHub Actions monthly in grouped PRs (no major bumps); security fixes arrive as one grouped PR.
  - Releases are verified by SHA-256 of the served files against the git tag.

  See [`SECURITY.md`](SECURITY.md).
- **$0 OPEX by design.** The architecture is shaped by the Workers Free and D1 Free limits: static-first serving,
  edge cache, `LIMIT n+1` pagination, FTS5 instead of `LIKE`, and rate limits applied before any D1 read. See
  [ADR 001](docs/adr/001-zero-opex-cloudflare-edge.md).

## Measured Performance Optimization (`v1.2.2`)

Native `import()` per route, tool and admin tab replaced static imports. A versioned cache-first service worker
with a parallel precache (batches of 6) replaced stale-while-revalidate. See
[ADR 004](docs/adr/004-native-esm-and-cache-first-sw.md).

| Metric (local, Chrome) | v1.2.1 | v1.2.2 |
|---|---|---|
| Cold `/`: requests before `load` | 61 | **21** |
| Cold `/`: JavaScript | 52 modules / 132 KB | **16 modules / 39 KB** |
| Cold `/`: API request starts at | ~2208 ms | **~446 ms** |
| Repeat visit: requests to the server | 62 | **5** |
| Repeat visit: network requests for static JS / CSS | 55 (`304`) | **0** |

Offline, all of these still work: the home page, all 7 tools (including ones never opened online), guides, legal
pages and visited entries.

## Visual Tour

| | |
|---|---|
| ![Interactive runbook with live variable substitution, dark theme](docs/screenshots/home-runbook.png) | ![Client-side X.509 / ASN.1 decoder](docs/screenshots/x509-tool.png) |
| **Interactive runbook.** `{{domain}}` and other variables are substituted into every command live, via `textContent` only. | **X.509 decoder.** Pure-JS DER / PEM parsing in the browser, with depth / size limits and nothing sent to the server. |
| ![Private admin: users and roles (RBAC)](docs/screenshots/admin-rbac.png) | ![Append-only audit log](docs/screenshots/admin-audit.png) |
| **RBAC admin** (`super_admin` only). Invite, change role, block and anonymize users. The last owner is protected. | **Audit log.** Append-only, enforced by SQLite triggers. It stores actor ids, not emails. |

The screenshots use synthetic accounts only (`owner@example.com`, `editor@example.com`, `author@example.com`).

## Local Development, Testing & Verification

```bash
npm install
cp .dev.vars.example .dev.vars      # fill in values; never committed
npm run db:migrate:local            # D1 schema (FTS5, triggers)
npm run db:seed:local               # starter content
npm run dev                         # wrangler dev → http://localhost:8787
```

```bash
npm run typecheck                   # tsc --noEmit
npm test                            # 584 Vitest tests, incl. formal conformance against a real local D1
npm run coverage
npx wrangler deploy --dry-run --outdir dist
cd formal && lake build && lake exe export-spec | diff - spec-matrix.json   # Lean 4 proofs + matrix
```

After editing `seed/content/*.md`, run `npm run seed:build`.

## Stack

| Layer | Technology |
|---|---|
| Backend | Cloudflare Workers, TypeScript, [Hono](https://hono.dev), zod |
| Database | Cloudflare D1 (SQLite) + FTS5 |
| Frontend | Static HTML / CSS / native ES modules, no build step, Workers Static Assets, PWA |
| Auth | Google OIDC (PKCE + state + nonce) → server-side sessions in D1 + RBAC matrix (`src/rbac.ts`) |
| Verification | Vitest + `getPlatformProxy` (real local D1), Lean 4 (`formal/`) |

## Secrets

Template: [`.dev.vars.example`](.dev.vars.example). In production every secret is set with
`npx wrangler secret put <NAME>`.

| Variable | Purpose |
|---|---|
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google OAuth client (Web application) |
| `ALLOWED_ADMIN_EMAIL` | Bootstrap only: addresses that may become the first `super_admin` while none is active |
| `MAILTRAP_API_TOKEN` | Optional: invite mail via Mailtrap Email Sending (unset = invites without mail) |
| `BREAK_GLASS_TOKEN_HASH` | Optional: SHA-256 of the owner's emergency token (unset = disabled) |

## Deploy and operations

Releases are manual; CI never deploys.

```bash
npm run typecheck && npm test
npx wrangler deploy
curl -s https://opornyk.fyi/api/health      # {"ok":true,"version":"<new version>"}
```

Bump `VERSION` in `public/sw.js` with every release. Returning users get new JS / CSS only through new versioned
caches, and the tests tie it to `package.json`.

**D1 backup.** A full `d1 export` does not support FTS5 virtual tables, so only regular tables are exported. The
migration recreates the schema and the search index. Sessions and throttle counters are deliberately left out.

```bash
mkdir -p backups
npx wrangler d1 export sysadmin-kb --remote --no-schema \
  --table users --table sections --table entries --table tags --table entry_tags --table runbook_steps \
  --table audit_logs \
  --output backups/sysadmin-kb-$(date +%F).sql
```

For a full production restore, use D1 Time Travel (`npx wrangler d1 time-travel restore sysadmin-kb --timestamp=…`).
For code, use `npx wrangler rollback <VERSION_ID>`.

The full Ukrainian documentation covers the repository layout, CI, backup / restore checks, rollback notes and
emergency access setup: [README.uk.md](README.uk.md).

## License

Source code: [MIT](LICENSE), © 2026-2027 MacsRoor. Knowledge-base texts:
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Third-party components and their licenses are listed in
[`THIRD-PARTY-LICENSES.md`](THIRD-PARTY-LICENSES.md); the same summary is on the site at https://opornyk.fyi/licenses.
