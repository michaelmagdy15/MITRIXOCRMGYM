-- FinOps & latency expression indexes for frequent date/member/portal/notification queries
CREATE INDEX IF NOT EXISTS idx_fs_docs_date ON fs_docs(col_path, json_extract(data, '$.date'));
CREATE INDEX IF NOT EXISTS idx_fs_docs_portal_user ON fs_docs(col_path, json_extract(data, '$.portalUserId'));
CREATE INDEX IF NOT EXISTS idx_fs_docs_email ON fs_docs(col_path, json_extract(data, '$.email'));
CREATE INDEX IF NOT EXISTS idx_fs_docs_recipient_uid ON fs_docs(col_path, json_extract(data, '$.recipientUid'));
CREATE INDEX IF NOT EXISTS idx_fs_docs_assigned_to ON fs_docs(col_path, json_extract(data, '$.assignedTo'));
