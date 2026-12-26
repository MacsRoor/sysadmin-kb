-- Phase 5 (v0.8.0): IAM + RBAC CMS. Safe for existing data: every current entry stays published and public.
-- D1 applies each migration once (tracked in d1_migrations); CREATE … IF NOT EXISTS keeps re-runs of the DDL harmless.
-- NOTE: keep every statement terminated by ";" + newline, and trigger bodies on ONE line —
-- the test harness splits on ";\n".

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,                 -- lowercase; replaced by a placeholder on anonymization
  display_name  TEXT NOT NULL DEFAULT '',
  role          TEXT NOT NULL DEFAULT 'viewer' CHECK (role IN ('super_admin', 'editor', 'author', 'contributor', 'viewer')),
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'blocked', 'anonymized')),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  last_login_at TEXT
);

-- "Is there still an active super_admin?" (bootstrap + last-owner guard) without a scan.
CREATE INDEX IF NOT EXISTS idx_users_role_status ON users (role, status);

-- Server-side sessions: only the SHA-256 of the cookie token is stored.
CREATE TABLE IF NOT EXISTS sessions (
  id           INTEGER PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash   TEXT NOT NULL UNIQUE,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  last_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  expires_at   TEXT NOT NULL,
  revoked_at   TEXT,
  user_agent   TEXT NOT NULL DEFAULT ''                -- browser family/OS only, cut to 120 chars
);

CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions (token_hash);
CREATE INDEX IF NOT EXISTS idx_sessions_user_revoked ON sessions (user_id, revoked_at);

-- Append-only audit trail (no PII: users are referenced by id, meta is a short JSON).
CREATE TABLE IF NOT EXISTS audit_logs (
  id          INTEGER PRIMARY KEY,
  at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  actor_id    INTEGER,                                 -- NULL = break-glass access token
  actor_role  TEXT NOT NULL,
  action      TEXT NOT NULL,
  target_type TEXT NOT NULL DEFAULT '',
  target_id   TEXT NOT NULL DEFAULT '',
  meta        TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_logs (at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_actor_at ON audit_logs (actor_id, at);
CREATE INDEX IF NOT EXISTS idx_audit_target ON audit_logs (target_type, target_id);

CREATE TRIGGER IF NOT EXISTS audit_logs_no_update BEFORE UPDATE ON audit_logs BEGIN SELECT RAISE(ABORT, 'audit_logs is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_logs_no_delete BEFORE DELETE ON audit_logs BEGIN SELECT RAISE(ABORT, 'audit_logs is append-only'); END;

-- Content lifecycle. DEFAULT 'published' keeps all existing entries public exactly as before.
ALTER TABLE entries ADD COLUMN status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'in_review', 'published', 'archived'));
ALTER TABLE entries ADD COLUMN author_id INTEGER REFERENCES users(id);
ALTER TABLE entries ADD COLUMN deleted_at TEXT;
ALTER TABLE entries ADD COLUMN published_at TEXT;

UPDATE entries SET published_at = created_at WHERE status = 'published' AND published_at IS NULL;

-- Public reads only ever touch published, non-deleted rows: partial indexes keep them indexed and small.
-- (Queries must use the literal condition `status = 'published' AND deleted_at IS NULL` for SQLite to pick them.)
CREATE INDEX IF NOT EXISTS idx_entries_public_updated ON entries (updated_at DESC) WHERE status = 'published' AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_entries_public_section ON entries (section_id, updated_at DESC) WHERE status = 'published' AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_entries_public_kind ON entries (kind, updated_at DESC) WHERE status = 'published' AND deleted_at IS NULL;
-- CMS lists: by status (incl. trash) and "my entries".
CREATE INDEX IF NOT EXISTS idx_entries_status_updated ON entries (status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_entries_author_updated ON entries (author_id, updated_at DESC);
