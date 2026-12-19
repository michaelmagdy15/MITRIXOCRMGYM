-- RedGITS-speed partial indexes for instant server-side member pagination,
-- call-center history lookups, and per-member payment bundles.
CREATE INDEX IF NOT EXISTS idx_fs_docs_clients_status_updated
  ON fs_docs(json_extract(data, '$.status'), updated_at DESC)
  WHERE col_path = 'clients';

CREATE INDEX IF NOT EXISTS idx_fs_docs_callcenter_clientdoc
  ON fs_docs(json_extract(data, '$.clientDocId'))
  WHERE col_path = 'callCenterLog';

CREATE INDEX IF NOT EXISTS idx_fs_docs_payments_client_id
  ON fs_docs(json_extract(data, '$.clientId'))
  WHERE col_path = 'payments';
