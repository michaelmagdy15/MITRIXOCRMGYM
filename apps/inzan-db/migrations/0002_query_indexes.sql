CREATE INDEX IF NOT EXISTS idx_fs_docs_phone ON fs_docs(col_path, json_extract(data, '$.phone'));
CREATE INDEX IF NOT EXISTS idx_fs_docs_norm_phone ON fs_docs(col_path, json_extract(data, '$.normalized_phone'));
CREATE INDEX IF NOT EXISTS idx_fs_docs_member_id ON fs_docs(col_path, json_extract(data, '$.memberId'));
CREATE INDEX IF NOT EXISTS idx_fs_docs_barcode ON fs_docs(col_path, json_extract(data, '$.barcode'));
CREATE INDEX IF NOT EXISTS idx_fs_docs_redgits_id ON fs_docs(col_path, json_extract(data, '$.redgitsId'));
CREATE INDEX IF NOT EXISTS idx_fs_docs_client_id ON fs_docs(col_path, json_extract(data, '$.clientId'));
CREATE INDEX IF NOT EXISTS idx_fs_docs_session_date ON fs_docs(col_path, json_extract(data, '$.sessionDate'));
CREATE INDEX IF NOT EXISTS idx_fs_docs_status ON fs_docs(col_path, json_extract(data, '$.status'));
CREATE INDEX IF NOT EXISTS idx_fs_docs_updated ON fs_docs(col_path, updated_at);
