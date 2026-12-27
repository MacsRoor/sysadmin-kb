-- Phase 6 (v1.0.0): break-glass recovery login. Additive only: existing sessions become 'standard', nothing else changes.
-- D1 applies each migration once (tracked in d1_migrations); CREATE … IF NOT EXISTS keeps re-runs of the DDL harmless.
-- NOTE: keep every statement terminated by ";" + newline — the test harness splits on ";\n".

-- Which login created the session: a break-glass one has a hard 30-minute lifetime and is flagged in the UI.
ALTER TABLE sessions ADD COLUMN kind TEXT NOT NULL DEFAULT 'standard' CHECK (kind IN ('standard', 'break_glass'));

-- Fixed-window attempt counter for /api/auth/recovery (5 per 15 minutes per client). The Workers rate-limit binding
-- only supports 10 s / 60 s windows. `bucket` is an HMAC of the client IP (never the IP itself); rows older than the
-- window are deleted on the next attempt, so the table stays tiny.
CREATE TABLE IF NOT EXISTS auth_throttle (
  bucket       TEXT PRIMARY KEY,
  window_start TEXT NOT NULL,
  attempts     INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_auth_throttle_window ON auth_throttle (window_start);

-- audit_logs is append-only (0002 blocks UPDATE / DELETE), but `INSERT OR REPLACE` with an existing id would still
-- overwrite a row (REPLACE deletes without firing DELETE triggers). Refuse any insert that reuses an id.
CREATE TRIGGER IF NOT EXISTS audit_logs_no_replace BEFORE INSERT ON audit_logs WHEN NEW.id IS NOT NULL AND EXISTS (SELECT 1 FROM audit_logs WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'audit_logs is append-only'); END;
