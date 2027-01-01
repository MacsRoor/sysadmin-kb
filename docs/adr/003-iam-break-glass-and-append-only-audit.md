# ADR 003: Invite-only IAM, emergency break-glass access and an append-only audit log

- Status: Accepted (RBAC and server-side sessions since v0.8.0; break-glass added later; in force at v1.2.2)

## Context

Before v0.8 the CMS was protected by one shared bearer token: there were no identities, no revocation and no
accountable audit trail. Requirements:

- named users with least privilege;
- no passwords to store;
- instant revocation;
- a way back in when the identity provider is unavailable or the owner is locked out;
- an audit trail that even a compromised application cannot rewrite.

## Decision

**Identity.** Google OIDC (authorization code + PKCE, state + nonce, `email_verified`), **invite-only**
(`src/auth/google.ts`, `src/routes/auth.ts`):

- An unknown Google account writes nothing to D1.
- `ALLOWED_ADMIN_EMAIL` bootstraps the first `super_admin`, and only while no active `super_admin` exists.

**Sessions.** Server-side sessions in D1 (`src/auth/session.ts`, `src/db/sessions.ts`):

- D1 stores only the SHA-256 of the token.
- The cookie is `__Host-kb_session` (`Secure`, `HttpOnly`, `SameSite=Lax`, no `Domain`).
- Sessions expire after 24 h idle or 7 days absolute and are rotated on login.
- The role is re-read on every request. A role change, block or anonymization revokes all sessions of that user.
- Every unsafe method must pass a same-origin check (`src/middleware/auth.ts`).

**Last owner guard.** The condition "at least one active `super_admin` remains" is part of the `UPDATE` statement
itself (`src/db/users.ts`), so two concurrent demotions cannot both succeed. It is proved in Lean
(`last_super_admin_kept`).

**Break-glass** (`src/routes/recovery.ts`, `src/auth/break-glass.ts`). Optional and **off by default**:

- The server holds only `BREAK_GLASS_TOKEN_HASH` (SHA-256 of a 256-bit random token kept offline). Without it the
  endpoint is indistinguishable from an unknown route (`404`).
- The comparison runs in constant time, and every mismatch gets the same `401`.
- 5 attempts per 15 minutes per client. IPv6 clients are bucketed by `/64`, so one allocation cannot rotate
  addresses. D1 stores buckets as HMACs, never raw IPs.
- Success gives a just-in-time `super_admin` session with a hard 30-minute expiry, never extended, and a visible
  banner.
- The entry form is not linked from any public surface (navigation, sitemap, palette, guides). This reduces noise;
  it is not the control.

**Audit** (`migrations/0002_rbac.sql`, `migrations/0003_break_glass.sql`, `src/db/audit.ts`):

- Rows are written in the same D1 batch as the action and carry the real user id but no PII.
- SQLite triggers `audit_logs_no_update`, `audit_logs_no_delete` and `audit_logs_no_replace` abort any modification.
  Even application code with full D1 access cannot rewrite history.
- At most 20 failed break-glass attempts are recorded per window, site-wide, so the append-only table cannot be
  flooded.

Verification: `tests/auth.test.ts`, `tests/iam.test.ts`, `tests/break-glass.test.ts` and `tests/audit-fixes.test.ts`
(#12), plus the Lean theorems `audit_append_only` and `last_super_admin_kept` and the D1 rows in
`tests/formal-conformance.test.ts`. See [`docs/THREAT-MODEL.md`](../THREAT-MODEL.md) T1, T4, T7 and T8.

## Consequences / Trade-offs

- No password storage and no password resets. Availability of sign-in depends on Google; break-glass covers that
  single point of failure.
- Break-glass is a standing privileged credential. It is mitigated by hash-only storage, rate limiting, the short
  JIT session and the audit trail, and by rotating the token after every use, which makes it effectively single-use.
- Append-only triggers also block legitimate cleanup. Retention would need a new migration that drops and
  recreates the trigger, which is deliberately visible in review and in the migration history.
- Session and throttle tables are excluded from backups (short-lived secrets and counters). After a restore,
  everyone signs in again.
