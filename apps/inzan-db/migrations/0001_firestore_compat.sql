CREATE TABLE IF NOT EXISTS fs_docs (
  col_path TEXT NOT NULL,
  doc_id TEXT NOT NULL,
  data TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (CAST(strftime('%s', 'now') AS INTEGER) * 1000),
  updated_at INTEGER NOT NULL DEFAULT (CAST(strftime('%s', 'now') AS INTEGER) * 1000),
  PRIMARY KEY (col_path, doc_id)
);

CREATE INDEX IF NOT EXISTS idx_fs_docs_col ON fs_docs(col_path);

CREATE TABLE IF NOT EXISTS fs_meta (
  col_path TEXT PRIMARY KEY,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL DEFAULT (CAST(strftime('%s', 'now') AS INTEGER) * 1000)
);
