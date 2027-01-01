# Security Policy

## Reporting a vulnerability

Email **support@opornyk.fyi** with the subject `SECURITY: <short title>`. Include the affected URL or file,
reproduction steps and the observed impact. Do not open a public GitHub issue for an unfixed vulnerability.

- Acknowledgement: within 72 hours.
- Triage and severity assessment: within 7 days.
- Fix target: critical / high within 14 days, medium / low in the next regular release.
- Credit in the release notes on request.

Good-faith research within the scope below will not be pursued legally. Stop and report as soon as you reach
data that is not yours. No volumetric / DoS testing, social engineering, or attacks on third-party platforms
(Cloudflare, Google, Mailtrap, GitHub).

## Scope

| In scope | Out of scope |
|---|---|
| `https://opornyk.fyi`: Worker, public API, `/admin` CMS, PWA / service worker | The Cloudflare, Google OAuth and Mailtrap platforms themselves |
| This repository: `src/`, `public/`, `migrations/`, `formal/`, `.github/workflows/` | Rate-limit exhaustion by raw volume; missing headers without a concrete exploit |
| Client-side tools (`public/js/tools/*`): parser crashes, injection into generated configs / commands | Self-XSS that requires pasting code into DevTools |

## Supported versions

Only the latest release (the version returned by `https://opornyk.fyi/api/health`) receives fixes. The project is a
single continuously deployed instance; there are no maintained older branches.

## Active controls

| Area | Control | Code |
|---|---|---|
| Authorization | One RBAC matrix, deny by default; BOLA → `404`, BFLA → `403` | `src/rbac.ts`, `src/routes/admin.ts` |
| Authentication | Invite-only Google OIDC (PKCE + state + nonce); server-side sessions, only SHA-256 of the token stored | `src/auth/google.ts`, `src/auth/session.ts` |
| Session cookie | `__Host-` prefix, `Secure`, `HttpOnly`, `SameSite=Lax`; idle + absolute expiry; rotation on login | `src/auth/session.ts` |
| CSRF | `Origin` check on every state-changing cookie request | `src/middleware/auth.ts` |
| Input | Strict zod schemas (unknown keys → `400`); JSON body type / size checks (`415` / `413`) | `src/schemas.ts`, `src/routes/json-body.ts` |
| Emergency access | Optional owner break-glass login: off by default, hash-only secret, constant-time compare, 5 attempts / 15 min per IPv4 address or IPv6 `/64`, 30-minute non-renewable session | `src/routes/recovery.ts`, `src/auth/break-glass.ts` |
| Audit | Append-only `audit_logs` enforced by SQLite triggers (no UPDATE / DELETE / id reuse); no PII in rows | `migrations/0002_rbac.sql`, `migrations/0003_break_glass.sql`, `src/db/audit.ts` |
| Browser | HSTS, strict CSP (`script-src 'self'`, no inline script), `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer` | `public/_headers`, `src/index.ts` |
| Caching | Private API areas always `no-store`; the service worker caches only allow-listed public GETs | `public/js/sw-policy.js`, `src/edge-cache.ts` |
| Rate limiting | 120 req/min public, 60 req/min admin per IP, enforced before any D1 read | `wrangler.jsonc`, `src/middleware/auth.ts` |
| Outbound mail | Mailtrap endpoint from a fixed region allow-list; quotas below the provider's free tier | `src/mail/mailtrap.ts`, `src/mail/throttle.ts` |
| Supply chain | Two runtime dependencies (`hono`, `zod`); CI actions pinned to full commit SHAs; monthly grouped Dependabot with grouped security updates; `npm audit --omit=dev --audit-level=high` in CI | `.github/workflows/ci.yml`, `.github/dependabot.yml` |
| Formal model | Lean 4 proofs of RBAC, visibility, caching and audit invariants, compared with the real code on every `npm test` | `formal/`, `tests/formal-conformance.test.ts` |

Threat-by-threat mapping to code and tests: [`docs/THREAT-MODEL.md`](docs/THREAT-MODEL.md).
Design rationale: [`docs/adr/`](docs/adr/).

## Secrets

No secrets live in the repository. Production secrets are set with `npx wrangler secret put <NAME>`; local
development uses an untracked `.dev.vars` (template: `.dev.vars.example`). CI runs without secrets and never deploys.
