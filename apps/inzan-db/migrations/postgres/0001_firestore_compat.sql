-- Lakebase Postgres mirror of Inzan D1 Firestore-compat schema
-- Primary keys on both tables and NO row-level security so Neon Realtime
-- live queries work natively.

CREATE TABLE IF NOT EXISTS fs_docs (
  col_path TEXT NOT NULL,
  doc_id TEXT NOT NULL,
  data JSONB NOT NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (col_path, doc_id)
);

CREATE INDEX IF NOT EXISTS idx_fs_docs_col_updated
  ON fs_docs (col_path, updated_at DESC);

CREATE TABLE IF NOT EXISTS fs_meta (
  col_path TEXT PRIMARY KEY,
  version BIGINT NOT NULL DEFAULT 1,
  updated_at BIGINT NOT NULL
);
