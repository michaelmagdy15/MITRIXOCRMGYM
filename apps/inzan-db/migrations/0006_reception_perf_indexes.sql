-- Reception performance partial & delta-sync indexes on fs_docs
-- 1. Partial index for active/hold/lead status queries on clients (avoids 58.9MB full-table scan)
CREATE INDEX IF NOT EXISTS idx_fs_docs_clients_status
  ON fs_docs(json_extract(data, '$.status'))
  WHERE col_path = 'clients';

-- 2. Composite index for fast delta-sync queries (WHERE col_path = ? AND updated_at > ?)
CREATE INDEX IF NOT EXISTS idx_fs_docs_col_updated
  ON fs_docs(col_path, updated_at);
