-- Sysadmin knowledge base schema (Cloudflare D1 / SQLite).
-- NOTE: keep every statement terminated by ";" + newline, and trigger bodies on ONE line —
-- the test harness splits on ";\n".

CREATE TABLE sections (
  id          TEXT PRIMARY KEY,               -- slug, e.g. 'linux'
  title       TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  icon        TEXT NOT NULL DEFAULT '',
  sort_order  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE entries (
  id          INTEGER PRIMARY KEY,            -- rowid, used by FTS5 external content
  slug        TEXT NOT NULL UNIQUE,
  section_id  TEXT NOT NULL REFERENCES sections(id) ON DELETE RESTRICT,
  kind        TEXT NOT NULL CHECK (kind IN ('article', 'cheatsheet', 'runbook')),
  severity    TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'low', 'medium', 'high', 'critical')),
  title       TEXT NOT NULL,
  summary     TEXT NOT NULL DEFAULT '',
  body        TEXT NOT NULL DEFAULT '',       -- Markdown
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- Listing pages filter by section/kind/severity and sort by recency.
CREATE INDEX idx_entries_section_updated ON entries (section_id, updated_at DESC);
CREATE INDEX idx_entries_kind_updated ON entries (kind, updated_at DESC);
CREATE INDEX idx_entries_severity ON entries (severity);
CREATE INDEX idx_entries_updated ON entries (updated_at DESC);

CREATE TABLE tags (
  id   INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE                   -- normalized: lowercase, [a-z0-9.+-]
);

CREATE TABLE entry_tags (
  entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  tag_id   INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (entry_id, tag_id)
) WITHOUT ROWID;

CREATE INDEX idx_entry_tags_tag ON entry_tags (tag_id, entry_id);

CREATE TABLE runbook_steps (
  id       INTEGER PRIMARY KEY,
  entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  title    TEXT NOT NULL,
  details  TEXT NOT NULL DEFAULT '',
  command  TEXT NOT NULL DEFAULT '',
  UNIQUE (entry_id, position)
);

-- Full-text search: indexed lookups instead of LIKE '%...%' full scans (saves D1 row reads).
CREATE VIRTUAL TABLE entries_fts USING fts5 (
  title, summary, body,
  content = 'entries', content_rowid = 'id',
  tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TRIGGER entries_ai AFTER INSERT ON entries BEGIN INSERT INTO entries_fts (rowid, title, summary, body) VALUES (new.id, new.title, new.summary, new.body); END;
CREATE TRIGGER entries_ad AFTER DELETE ON entries BEGIN INSERT INTO entries_fts (entries_fts, rowid, title, summary, body) VALUES ('delete', old.id, old.title, old.summary, old.body); END;
CREATE TRIGGER entries_au AFTER UPDATE ON entries BEGIN INSERT INTO entries_fts (entries_fts, rowid, title, summary, body) VALUES ('delete', old.id, old.title, old.summary, old.body); INSERT INTO entries_fts (rowid, title, summary, body) VALUES (new.id, new.title, new.summary, new.body); END;
