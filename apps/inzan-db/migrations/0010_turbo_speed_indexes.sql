-- Migration 0010: Turbo Speed Partial/Covering Indexes, FTS5 O(1) Rowid Map,
-- and Relational Projection Tables for callCenterLog & guestInvites.

-- 1. Covering & Partial Indexes on fs_docs (activated via inline literal col_path predicates)
CREATE INDEX IF NOT EXISTS idx_fs_docs_call_center_client_upd
  ON fs_docs (json_extract(data, '$.clientDocId'), updated_at DESC)
  WHERE col_path = 'callCenterLog';

CREATE INDEX IF NOT EXISTS idx_fs_docs_call_center_created
  ON fs_docs (json_extract(data, '$.createdAt') DESC, updated_at DESC)
  WHERE col_path = 'callCenterLog';

CREATE INDEX IF NOT EXISTS idx_fs_docs_clients_status_upd
  ON fs_docs (json_extract(data, '$.status'), updated_at DESC, doc_id)
  WHERE col_path = 'clients';

CREATE INDEX IF NOT EXISTS idx_fs_docs_payments_date_upd
  ON fs_docs (json_extract(data, '$.date'), updated_at)
  WHERE col_path = 'payments';

CREATE INDEX IF NOT EXISTS idx_fs_docs_attendance_date_upd
  ON fs_docs (json_extract(data, '$.date'), updated_at)
  WHERE col_path = 'attendance';

CREATE INDEX IF NOT EXISTS idx_fs_docs_guest_invites_host
  ON fs_docs (json_extract(data, '$.hostClientId'), updated_at DESC)
  WHERE col_path = 'guestInvites';

CREATE INDEX IF NOT EXISTS idx_fs_docs_guest_invites_phone
  ON fs_docs (json_extract(data, '$.normalizedPhone'))
  WHERE col_path = 'guestInvites';

CREATE INDEX IF NOT EXISTS idx_fs_docs_guest_invites_gphone
  ON fs_docs (json_extract(data, '$.guestPhone'))
  WHERE col_path = 'guestInvites';

CREATE INDEX IF NOT EXISTS idx_fs_docs_guest_invites_code
  ON fs_docs (json_extract(data, '$.inviteCode'))
  WHERE col_path = 'guestInvites';

CREATE INDEX IF NOT EXISTS idx_fs_docs_guest_invites_natid
  ON fs_docs (json_extract(data, '$.guestNationalId'))
  WHERE col_path = 'guestInvites';

-- 2. FTS5 O(1) rowid lookup table so client updates never scan 32k+ rows during DELETE
CREATE TABLE IF NOT EXISTS clients_fts_rowids (
  doc_id TEXT PRIMARY KEY,
  fts_rowid INTEGER NOT NULL
);

-- 3. Relational Projection Table for callCenterLog (75k+ rows)
CREATE TABLE IF NOT EXISTS call_center_log_idx (
  doc_id TEXT PRIMARY KEY,
  client_doc_id TEXT,
  member_id TEXT,
  member_phone TEXT,
  call_type TEXT,
  created_by TEXT,
  branch TEXT,
  created_at_iso TEXT,
  updated_at INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_call_center_log_client_upd
  ON call_center_log_idx (client_doc_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_call_center_log_created_desc
  ON call_center_log_idx (created_at_iso DESC);

CREATE INDEX IF NOT EXISTS idx_call_center_log_creator_date
  ON call_center_log_idx (created_by, created_at_iso DESC);

-- 4. Relational Projection Table for guestInvites (19.6k+ rows)
CREATE TABLE IF NOT EXISTS guest_invites_idx (
  doc_id TEXT PRIMARY KEY,
  host_client_id TEXT,
  guest_phone TEXT,
  normalized_phone TEXT,
  guest_national_id TEXT,
  invite_code TEXT,
  status_lower TEXT,
  created_at_iso TEXT,
  updated_at INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_guest_invites_host_upd
  ON guest_invites_idx (host_client_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_guest_invites_norm_phone
  ON guest_invites_idx (normalized_phone);

CREATE INDEX IF NOT EXISTS idx_guest_invites_gphone
  ON guest_invites_idx (guest_phone);

CREATE INDEX IF NOT EXISTS idx_guest_invites_code
  ON guest_invites_idx (invite_code);

CREATE INDEX IF NOT EXISTS idx_guest_invites_natid
  ON guest_invites_idx (guest_national_id);

-- 5. Extend clients_idx so Guest/Leads reports query indexed SQL columns directly
ALTER TABLE clients_idx ADD COLUMN come_from TEXT;
ALTER TABLE clients_idx ADD COLUMN has_last_call INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_clients_idx_come_from
  ON clients_idx (come_from, status_lower)
  WHERE is_deleted = 0 AND merged_into IS NULL;
