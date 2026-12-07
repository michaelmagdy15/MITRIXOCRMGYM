-- Dedicated FTS5 full-text search index strictly for the clients collection
-- Avoids write amplification on payments/attendance/auditLogs while making member lookups sub-10ms.
CREATE VIRTUAL TABLE IF NOT EXISTS clients_search_fts USING fts5(
  doc_id UNINDEXED,
  name,
  phone,
  member_id,
  identifiers,
  email,
  packages_text,
  tokenize = 'unicode61 remove_diacritics 2'
);
