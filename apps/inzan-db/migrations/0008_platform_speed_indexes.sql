-- Platform-wide RedGITS speed indexes for Payments, Attendance, and Member Mobile App bootstrap
CREATE INDEX IF NOT EXISTS idx_fs_docs_payments_date_desc
  ON fs_docs (json_extract(data, '$.date') DESC, updated_at DESC)
  WHERE col_path = 'payments';

CREATE INDEX IF NOT EXISTS idx_fs_docs_attendance_date
  ON fs_docs (json_extract(data, '$.date') DESC)
  WHERE col_path = 'attendance';

CREATE INDEX IF NOT EXISTS idx_fs_docs_clients_portal_uid
  ON fs_docs (json_extract(data, '$.portalUserId'))
  WHERE col_path = 'clients';

CREATE INDEX IF NOT EXISTS idx_fs_docs_clients_parent_id
  ON fs_docs (json_extract(data, '$.parentId'))
  WHERE col_path = 'clients';

CREATE INDEX IF NOT EXISTS idx_fs_docs_clients_norm_phone
  ON fs_docs (json_extract(data, '$.normalized_phone'))
  WHERE col_path = 'clients';
