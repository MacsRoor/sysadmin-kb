# Threat Model

Scope: the production Worker at `https://opornyk.fyi`, its D1 database, the static SPA / service worker, and the
CI pipeline. Each control points at the file that enforces it and at the test or Lean theorem that fails if the
control regresses. Lean theorems live in [`formal/OpornykSpec.lean`](../formal/OpornykSpec.lean); the bridge
[`tests/formal-conformance.test.ts`](../tests/formal-conformance.test.ts) checks every row of
`formal/spec-matrix.json` against the real TypeScript functions, HTTP headers, SQL guards and D1 triggers.
Test references use the form `file › describe / it` (substring of the test title).

## System and trust boundaries

| # | Boundary | What crosses it | Trust |
|---|---|---|---|
| B1 | Internet → Cloudflare edge | Any client | Untrusted |
| B2 | Edge → Static Assets | GET for HTML / JS / CSS / icons | Public, immutable per release |
| B3 | Edge → Hono Worker | `/api/*`, `/entry/*`, `/sitemap.xml`, `/robots.txt` (`run_worker_first`) | Untrusted input, rate-limited |
| B4 | Worker → D1 | Parameterized SQL only | Trusted; triggers are the last line of defence |
| B5 | Worker → Google / Mailtrap | Fixed HTTPS endpoints | Third-party, fail-safe |
| B6 | Browser → service worker cache | Cached public responses | Must never hold private data |
| B7 | GitHub → CI runner | Repository code, SHA-pinned actions | No secrets, `contents: read` |

Roles (deny by default): anonymous, `viewer`, `contributor`, `author`, `editor`, `super_admin`.

## STRIDE summary

| STRIDE | Main threats | Sections |
|---|---|---|
| **S**poofing | Forged login, session theft, login CSRF, break-glass guessing | T1, T8 |
| **T**ampering | Mass assignment, XSS payloads in content, audit rewrite, cache poisoning | T3, T5, T6, T7 |
| **R**epudiation | Actions without an accountable actor, deleted audit rows | T7 |
| **I**nformation disclosure | Drafts leaking publicly, private responses cached, BOLA | T2, T6 |
| **D**enial of service | Quota exhaustion (Worker, D1, Mailtrap), parser bombs, audit flooding | T7, T9, T10 |
| **E**levation of privilege | BFLA, demoting the last owner, stale roles | T4 |

## OWASP API Security Top 10 (2023) mapping

| OWASP | Threat here | Section |
|---|---|---|
| API1 Broken Object Level Authorization | Reading / editing another author's draft or session | T2 |
| API2 Broken Authentication | OIDC validation, session handling, break-glass | T1, T8 |
| API3 Broken Object Property Level Authorization | Setting `status`, author or trash fields through an update | T3 |
| API4 Unrestricted Resource Consumption | Rate limits, oversized bodies, FTS queries, hostile PEM | T10 |
| API5 Broken Function Level Authorization | Calling editor / owner functions from a lower role | T4 |
| API6 Unrestricted Access to Sensitive Business Flows | Invite mail bombing, resend loops | T9 |
| API7 Server-Side Request Forgery | User-controlled outbound URLs | T11 |
| API8 Security Misconfiguration | Headers, CSP, caching of private responses | T5, T6 |
| API9 Improper Inventory Management | Hidden / legacy auth paths | T1, T8 |
| API10 Unsafe Consumption of APIs | Trusting Google / Mailtrap responses | T1, T9 |

## Threats, controls and verification

### T1. Authentication spoofing (OIDC, sessions, CSRF)

| Threat | Control (code) | Verification |
|---|---|---|
| Forged / replayed ID token | `iss`, `aud`, `exp`, `nonce`, `email_verified === true` — `src/auth/google.ts` | `tests/auth.test.ts` › *ID token checks (OIDC)* |
| Login CSRF / fixation on the callback | Single-use state cookie (state + PKCE verifier + nonce), constant-time compare — `src/routes/auth.ts`, `src/auth/compare.ts` | `tests/auth.test.ts` › *rejects a callback without the state cookie* |
| Self-registration | Invite-only; the bootstrap allow-list works only while no active `super_admin` exists — `src/routes/auth.ts` | `tests/auth.test.ts` › *a random Google account cannot sign in*, *a second allow-listed email is NOT auto-promoted* |
| Session theft from the DB | Only SHA-256 of the session token is stored; `__Host-` cookie, `HttpOnly`, `Secure`, `SameSite=Lax` — `src/auth/session.ts`, `src/db/sessions.ts` | `tests/auth.test.ts` › *expired, idle, revoked, unknown and malformed cookies are all rejected* |
| Cross-site state change with a valid cookie | `isSameOrigin` check for unsafe methods in `requireActor` — `src/middleware/auth.ts` | `tests/auth.test.ts` › *cookie sessions can write only from the same origin*; `tests/iam.test.ts` › *cross-origin DELETE with a cookie is refused* |
| Legacy bearer-token path | Removed; `Authorization` is ignored — `src/middleware/auth.ts` | `tests/audit-fixes.test.ts` › *APP_ACCESS_TOKEN is gone everywhere*; `tests/admin-api.test.ts` › *there is no Bearer / URL token any more* |

### T2. BOLA — object-level access

| Threat | Control (code) | Verification |
|---|---|---|
| An author reads / edits another author's draft | Ownership in `can(role, permission, owns)`; a foreign non-public entry is indistinguishable from a missing one (`404`) — `src/rbac.ts`, `src/routes/admin.ts` | `tests/cms-lifecycle.test.ts` › *BOLA / IDOR*; Lean `ownership_required` |
| Ending another user's session | Every session query is bound to `user_id = ?` of the caller — `src/db/sessions.ts` | `tests/iam.test.ts` › *another user's session id is 404 (BOLA)* |

### T3. BOPLA — property-level access / mass assignment

| Threat | Control (code) | Verification |
|---|---|---|
| Update body carries `status`, author or trash fields | `z.strictObject` schemas; lifecycle changes only through dedicated endpoints — `src/schemas.ts` | `tests/cms-lifecycle.test.ts` › *BOPLA / mass assignment* (incl. `__proto__`) |
| A concurrent publish bypasses the check (TOCTOU) | Conditional `UPDATE … WHERE` on the authorised status, in the same batch as the audit row — `src/db/cms-entries.ts` | `tests/cms-lifecycle.test.ts` › *concurrency guard (TOCTOU)* |

### T4. BFLA and privilege escalation

| Threat | Control (code) | Verification |
|---|---|---|
| A lower role calls editor / owner functions | `requirePermission` on every admin route; one matrix — `src/rbac.ts`, `src/middleware/auth.ts` | `tests/cms-lifecycle.test.ts` › *BFLA*; `tests/rbac.test.ts`; Lean `critical_actions_only_super_admin`, `unknown_role_denied`, `unknown_permission_denied`, `anonymous_has_no_permission` |
| Removing the last `super_admin` (lock-out) | Guard inside the SQL `UPDATE` itself (race-safe) — `src/db/users.ts` | `tests/iam.test.ts` › *last active super_admin guard*; Lean `last_super_admin_kept`, `last_super_admin_cannot_be_demoted`; conformance › *240 cells* vs the SQL guard |
| Stale privileges after a role change | Role re-read per request; role change / block revokes all sessions — `src/auth/session.ts`, `src/routes/users.ts` | `tests/iam.test.ts` › *Mover*, *Leaver* |

### T5. XSS and content injection

| Threat | Control (code) | Verification |
|---|---|---|
| Script via Markdown links / attributes | Escape first, then allow-listed link schemes — `public/js/markdown.js` | `tests/audit-fixes.test.ts` › *#3 Markdown links: no attribute injection* |
| Breakout from SEO `<title>` / JSON-LD | HTML and JSON-LD escaping in Worker pages — `src/routes/pages.ts` | `tests/pages-seo.test.ts` › *escapes hostile titles/summaries* |
| Inline script execution at all | CSP `script-src 'self'`, `object-src 'none'`, `base-uri 'none'`, `frame-ancestors 'none'` — `public/_headers`, `src/index.ts` | `tests/hardening.test.ts` › *API responses carry a locked-down CSP*; `tests/pages-seo.test.ts` › *full security header set* |
| `{{var}}` values / tool output rendered as HTML | Values written only through `textContent` — `public/js/views/vars-panel.js`, `public/js/views/tools/ui.js` | `tests/template-vars.test.ts` |
| Directive / shell injection in generated configs | Field allow-lists, `shellQuote`, newline rejection — `public/js/tools/config-fields.js`, `public/js/tools/cmd-builder.js` | `tests/tools-generators.test.ts` |

### T6. Cache poisoning and private data in caches

| Threat | Control (code) | Verification |
|---|---|---|
| A private API response stored by the browser / edge | `private, no-store` forced on every authenticated route — `src/index.ts`, `src/http.ts` | `tests/iam.test.ts` › *private responses are never cacheable*; Lean `sensitive_routes_no_store` |
| The service worker caches admin / auth data | `classifyRequest` allow-list; `Authorization` / `X-KB-Fresh` bypass; only `200` + `public` stored — `public/js/sw-policy.js` | `tests/sw-policy.test.ts` › *what may be cached*; Lean `sensitive_routes_never_cached`, `no_store_never_cached` |
| Stale or cross-release edge copies | Edge cache keys include `VERSION`; admin mutations purge entry, list, meta, page and sitemap copies — `src/edge-cache.ts` | `tests/edge-cache.test.ts`; `tests/pages-seo.test.ts` › *admin create / edit / rename / delete purge* |
| Drafts visible on public surfaces | One `PUBLIC_WHERE` filter for API, search, pages, sitemap and counters — `src/db/entries.ts` | `tests/cms-lifecycle.test.ts` › *public isolation*; Lean `public_iff_published_and_not_trashed`, `unpublished_never_public`, `trashed_never_public` |
| Old JS served after a release | Versioned `kb-shell-v<VERSION>` caches; activate deletes older `kb-*` caches — `public/sw.js` | `tests/sw-runtime.test.ts`; `tests/sw-policy.test.ts` › *sw.js VERSION equals package.json* |

### T7. Repudiation and audit tampering

| Threat | Control (code) | Verification |
|---|---|---|
| Deleting or editing audit rows | `BEFORE UPDATE` / `BEFORE DELETE` triggers abort — `migrations/0002_rbac.sql` | `tests/iam.test.ts` › *audit_logs is append-only*; Lean `audit_update_rejected`, `audit_delete_rejected`, `audit_append_only` |
| Overwriting a row via `INSERT OR REPLACE` | `audit_logs_no_replace` trigger — `migrations/0003_break_glass.sql` | `tests/audit-fixes.test.ts` › *#12 audit_logs*; Lean `audit_replace_rejected` |
| An action without an accountable actor | Audit row in the same D1 batch as the action, with the real user id and no PII — `src/db/audit.ts` | `tests/cms-lifecycle.test.ts` › *every audited action has a real user behind it* |
| Flooding the append-only log with failed logins | At most `RECOVERY_AUDIT_MAX_FAILURES` (20) failure rows per window site-wide — `src/auth/break-glass.ts` | `tests/break-glass.test.ts` › *failed attempts cannot flood the append-only audit log* |

### T8. Brute force on break-glass access

The optional owner emergency login is disabled unless `BREAK_GLASS_TOKEN_HASH` is set. It is not linked from any
public surface, but secrecy is not the control; the controls are:

| Threat | Control (code) | Verification |
|---|---|---|
| Endpoint discovery / probing | Without a well-formed secret the route answers exactly like an unknown route (`404`); only `POST` exists — `src/routes/recovery.ts` | `tests/break-glass.test.ts` › *configuration is fail-closed* |
| Online guessing | 256-bit random token; the server stores SHA-256 only; constant-time compare — `src/auth/break-glass.ts`, `src/auth/compare.ts` | `tests/break-glass.test.ts` › *crypto checks* |
| Distributed guessing from one IPv6 allocation | 5 attempts / 15 min per client, IPv6 keyed by `/64`, buckets stored as HMACs (no raw IP) — `src/auth/break-glass.ts` | `tests/break-glass.test.ts` › *IPv6 clients are counted per /64*, *5 attempts per 15 minutes per client* |
| Oracle on which field was wrong | Identical `401` for every mismatch — `src/routes/recovery.ts` | `tests/break-glass.test.ts` › *every mismatch gets the same 401* |
| A long-lived privileged session | Hard 30-minute expiry, never extended, visible banner — `src/auth/session.ts` | `tests/break-glass.test.ts` › *success = a 30-minute JIT super_admin session* |

### T9. Quota exhaustion on transactional mail

| Threat | Control (code) | Verification |
|---|---|---|
| Invite / resend loops burn the Mailtrap Free quota | 1 mail / 5 min per person, 20 / hour and 100 / day site-wide, atomic D1 counters — `src/mail/throttle.ts` | `tests/invite-mail.test.ts` › *cooldown*, *site-wide hourly limit*; Lean `hourly_below_provider`, `daily_below_provider`, `month_of_31_days_fits` |
| A mail failure breaks user management | Send after commit; fail-safe result (`sent` / `disabled` / `failed`); 8 s timeout; token and body never echoed — `src/mail/mailtrap.ts` | `tests/invite-mail.test.ts` › *Mailtrap transport* |

### T10. Resource consumption on the Worker and in the browser

| Threat | Control (code) | Verification |
|---|---|---|
| Request floods burning the Workers Free quota | Per-IP rate limits before D1; static assets never invoke the Worker — `wrangler.jsonc`, `src/middleware/auth.ts` | `tests/public-api.test.ts` › *returns 429 before touching the database*; `tests/admin-api.test.ts` › *rate limits admin requests before auth* |
| Oversized bodies / slugs | `413` / `415` body checks; `isValidSlug` before any D1 read — `src/routes/json-body.ts`, `src/schemas.ts` | `tests/admin-api.test.ts` › *rejects malformed JSON, wrong content type, oversized body*; `tests/hardening.test.ts` › *slug length is checked before D1* |
| FTS5 query injection | Search terms quoted as plain text — `src/db/search.ts` | `tests/public-api.test.ts` › *treats FTS operators and junk as plain text* |
| Hostile PEM / ASN.1 (deep nesting, huge lengths) | Depth, node, size and block limits in the client decoder — `public/js/tools/asn1.js`, `public/js/tools/x509.js` | `tests/tools-x509.test.ts` › *hostile input fails fast* |

### T11. SSRF

| Threat | Control (code) | Verification |
|---|---|---|
| A user-controlled outbound URL from the Worker | No such input exists: the Worker calls only the constant `GOOGLE_TOKEN_URL` and a Mailtrap endpoint from a two-entry region allow-list; an unknown region sends nothing — `src/auth/google.ts`, `src/mail/mailtrap.ts` | `tests/invite-mail.test.ts` › *region allow-list*; Lean `mailtrap_endpoint_allow_list`; conformance › *Mailtrap allow-list and quotas* |
| Client tools fetching remote URLs | The X.509 decoder works on pasted PEM only (Web Crypto, no network); CSP `connect-src 'self'` — `public/js/tools/x509.js`, `public/_headers` | `tests/tools-x509.test.ts` |

### T12. Supply chain and CI

| Threat | Control (code) | Verification |
|---|---|---|
| A moved / hijacked action tag | Third-party actions pinned to full 40-char commit SHAs — `.github/workflows/ci.yml` | `uses:` lines; Dependabot proposes SHA bumps as PRs |
| A vulnerable runtime dependency | Two runtime deps; `npm audit --omit=dev --audit-level=high`; monthly grouped Dependabot + grouped security updates — `.github/workflows/ci.yml`, `.github/dependabot.yml` | CI step *Production dependency audit* |
| Secrets committed or exposed in CI | No secrets in CI, `contents: read`, `persist-credentials: false`; hygiene step rejects `.dev.vars`, `.wrangler/`, `backups/` — `.github/workflows/ci.yml` | CI step *Repository hygiene* |
| The formal model drifting from the code | `lake exe export-spec` must equal `formal/spec-matrix.json`; axiom audit — `.github/workflows/ci.yml` | CI job *Lean 4 proofs and spec matrix*; `tests/formal-conformance.test.ts` |

## Accepted risks

- Per-IP limits can be bypassed with many addresses; Cloudflare's network-level DDoS protection is relied upon.
- A compromised Google account of an invited user yields that user's role. Role scoping, instant revocation
  (block / anonymize) and the audit trail limit the impact; they do not prevent it.
- The service worker keeps public content offline; an unpublished entry may stay visible on a device that cached it
  until its next online visit or the next release.
- Development-only tooling (`wrangler` / `miniflare` → `ws`) can carry advisories that never reach the deployed
  Worker or the browser. The production gate (`npm audit --omit=dev --audit-level=high`) covers what ships;
  Dependabot security updates for the rest arrive as one grouped PR. Since `v1.2.5` (`hono` 4.13.28) the production
  audit reports no advisories.
