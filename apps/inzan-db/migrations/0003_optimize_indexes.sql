-- Replace 9 full-table indexes from 0002_query_indexes.sql (which amplified every write 10x)
-- with 2 lean partial indexes strictly on clients for member/phone lookups.
DROP INDEX IF EXISTS idx_fs_docs_phone;
DROP INDEX IF EXISTS idx_fs_docs_norm_phone;
DROP INDEX IF EXISTS idx_fs_docs_member_id;
DROP INDEX IF EXISTS idx_fs_docs_barcode;
DROP INDEX IF EXISTS idx_fs_docs_redgits_id;
DROP INDEX IF EXISTS idx_fs_docs_client_id;
DROP INDEX IF EXISTS idx_fs_docs_session_date;
DROP INDEX IF EXISTS idx_fs_docs_status;
DROP INDEX IF EXISTS idx_fs_docs_updated;

CREATE INDEX IF NOT EXISTS idx_fs_docs_clients_phone
  ON fs_docs(json_extract(data, '$.phone'))
  WHERE col_path = 'clients';

CREATE INDEX IF NOT EXISTS idx_fs_docs_clients_member_id
  ON fs_docs(json_extract(data, '$.memberId'))
  WHERE col_path = 'clients';
