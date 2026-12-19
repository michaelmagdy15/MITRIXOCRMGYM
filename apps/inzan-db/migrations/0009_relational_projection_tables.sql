-- RedGITS Relational Projection Engine for Cloudflare D1
-- Replaces expensive full-table json_extract() scans with true indexed SQL columns
-- for clients_idx (32k+ rows), payments_idx, and attendance_idx.

CREATE TABLE IF NOT EXISTS clients_idx (
  doc_id TEXT PRIMARY KEY,
  member_id TEXT,
  barcode TEXT,
  card_id TEXT,
  redgits_id TEXT,
  lead_id TEXT,
  name TEXT,
  name_lower TEXT,
  phone TEXT,
  normalized_phone TEXT,
  email_lower TEXT,
  status TEXT,
  status_lower TEXT,
  branch TEXT,
  sales_rep TEXT,
  sales_name_lower TEXT,
  category TEXT,
  gender_lower TEXT,
  coach_name_lower TEXT,
  portal_user_id TEXT,
  parent_id TEXT,
  membership_expiry TEXT,
  is_nearly_expired INTEGER NOT NULL DEFAULT 0,
  is_deleted INTEGER NOT NULL DEFAULT 0,
  merged_into TEXT,
  has_pending_confirmation INTEGER NOT NULL DEFAULT 0,
  created_at_iso TEXT,
  updated_at INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_clients_idx_status_updated
  ON clients_idx (status_lower, updated_at DESC)
  WHERE is_deleted = 0 AND merged_into IS NULL;

CREATE INDEX IF NOT EXISTS idx_clients_idx_branch_status
  ON clients_idx (branch, status_lower, updated_at DESC)
  WHERE is_deleted = 0 AND merged_into IS NULL;

CREATE INDEX IF NOT EXISTS idx_clients_idx_sales
  ON clients_idx (sales_name_lower, status_lower);

CREATE INDEX IF NOT EXISTS idx_clients_idx_member_id
  ON clients_idx (member_id);

CREATE INDEX IF NOT EXISTS idx_clients_idx_barcode
  ON clients_idx (barcode);

CREATE INDEX IF NOT EXISTS idx_clients_idx_norm_phone
  ON clients_idx (normalized_phone);

CREATE INDEX IF NOT EXISTS idx_clients_idx_portal_uid
  ON clients_idx (portal_user_id);

CREATE INDEX IF NOT EXISTS idx_clients_idx_parent_id
  ON clients_idx (parent_id);

CREATE TABLE IF NOT EXISTS payments_idx (
  doc_id TEXT PRIMARY KEY,
  client_id TEXT,
  client_name TEXT,
  member_id TEXT,
  date_iso TEXT,
  month_prefix TEXT,
  branch TEXT,
  method_lower TEXT,
  status_lower TEXT,
  package_type TEXT,
  package_category TEXT,
  sales_rep_id TEXT,
  sales_name_lower TEXT,
  coach_name_lower TEXT,
  amount REAL NOT NULL DEFAULT 0,
  amount_paid REAL NOT NULL DEFAULT 0,
  collected REAL NOT NULL DEFAULT 0,
  remaining REAL NOT NULL DEFAULT 0,
  is_on_hold INTEGER NOT NULL DEFAULT 0,
  is_deleted INTEGER NOT NULL DEFAULT 0,
  receipt_number TEXT,
  updated_at INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_payments_idx_date_desc
  ON payments_idx (date_iso DESC, updated_at DESC)
  WHERE is_deleted = 0;

CREATE INDEX IF NOT EXISTS idx_payments_idx_month_status
  ON payments_idx (month_prefix, status_lower, is_deleted);

CREATE INDEX IF NOT EXISTS idx_payments_idx_debtors
  ON payments_idx (remaining DESC, date_iso DESC)
  WHERE remaining > 0 AND is_deleted = 0 AND status_lower != 'refunded';

CREATE INDEX IF NOT EXISTS idx_payments_idx_client_date
  ON payments_idx (client_id, date_iso DESC);

CREATE INDEX IF NOT EXISTS idx_payments_idx_branch_date
  ON payments_idx (branch, date_iso DESC);

CREATE TABLE IF NOT EXISTS attendance_idx (
  doc_id TEXT PRIMARY KEY,
  client_id TEXT,
  member_id TEXT,
  client_name TEXT,
  date_iso TEXT,
  branch TEXT,
  timestamp_iso TEXT,
  updated_at INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_attendance_idx_date_desc
  ON attendance_idx (date_iso DESC, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_attendance_idx_client_updated
  ON attendance_idx (client_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_attendance_idx_branch_date
  ON attendance_idx (branch, date_iso DESC);

-- Initial idempotent SQLite backfill from fs_docs
INSERT OR REPLACE INTO clients_idx (
  doc_id, member_id, barcode, card_id, redgits_id, lead_id,
  name, name_lower, phone, normalized_phone, email_lower,
  status, status_lower, branch, sales_rep, sales_name_lower,
  category, gender_lower, coach_name_lower, portal_user_id, parent_id,
  membership_expiry, is_nearly_expired, is_deleted, merged_into,
  has_pending_confirmation, created_at_iso, updated_at
)
SELECT
  doc_id,
  TRIM(COALESCE(CAST(json_extract(data, '$.memberId') AS TEXT), '')),
  TRIM(COALESCE(CAST(json_extract(data, '$.barcode') AS TEXT), '')),
  TRIM(COALESCE(CAST(json_extract(data, '$.cardId') AS TEXT), '')),
  TRIM(COALESCE(CAST(json_extract(data, '$.redgitsId') AS TEXT), '')),
  TRIM(COALESCE(CAST(json_extract(data, '$.leadId') AS TEXT), '')),
  COALESCE(CAST(json_extract(data, '$.name') AS TEXT), ''),
  LOWER(TRIM(COALESCE(CAST(json_extract(data, '$.name') AS TEXT), ''))),
  COALESCE(CAST(json_extract(data, '$.phone') AS TEXT), ''),
  COALESCE(CAST(json_extract(data, '$.normalized_phone') AS TEXT), ''),
  LOWER(TRIM(COALESCE(CAST(json_extract(data, '$.email') AS TEXT), ''))),
  COALESCE(CAST(json_extract(data, '$.status') AS TEXT), ''),
  LOWER(TRIM(COALESCE(CAST(json_extract(data, '$.status') AS TEXT), ''))),
  COALESCE(CAST(json_extract(data, '$.branch') AS TEXT), ''),
  COALESCE(NULLIF(TRIM(CAST(json_extract(data, '$.salesName') AS TEXT)), ''), NULLIF(TRIM(CAST(json_extract(data, '$.salesRep') AS TEXT)), ''), NULLIF(TRIM(CAST(json_extract(data, '$.assignedTo') AS TEXT)), ''), ''),
  LOWER(COALESCE(NULLIF(TRIM(CAST(json_extract(data, '$.salesName') AS TEXT)), ''), NULLIF(TRIM(CAST(json_extract(data, '$.salesRep') AS TEXT)), ''), NULLIF(TRIM(CAST(json_extract(data, '$.assignedTo') AS TEXT)), ''), '')),
  LOWER(TRIM(COALESCE(CAST(json_extract(data, '$.category') AS TEXT), ''))),
  LOWER(TRIM(COALESCE(CAST(json_extract(data, '$.gender') AS TEXT), ''))),
  LOWER(TRIM(COALESCE(CAST(json_extract(data, '$.coachName') AS TEXT), CAST(json_extract(data, '$.coach') AS TEXT), ''))),
  NULLIF(TRIM(COALESCE(CAST(json_extract(data, '$.portalUserId') AS TEXT), '')), ''),
  NULLIF(TRIM(COALESCE(CAST(json_extract(data, '$.parentId') AS TEXT), '')), ''),
  substr(COALESCE(CAST(json_extract(data, '$.membershipExpiry') AS TEXT), ''), 1, 10),
  CASE WHEN json_extract(data, '$.isNearlyExpired') IN (1, 'true') THEN 1 ELSE 0 END,
  CASE WHEN json_extract(data, '$.isDeleted') IN (1, 'true') THEN 1 ELSE 0 END,
  NULLIF(TRIM(COALESCE(CAST(json_extract(data, '$.mergedInto') AS TEXT), '')), ''),
  CASE WHEN instr(data, '"isPendingConfirmation":true') > 0 THEN 1 ELSE 0 END,
  substr(COALESCE(NULLIF(CAST(json_extract(data, '$.createdAt') AS TEXT), ''), NULLIF(CAST(json_extract(data, '$.startDate') AS TEXT), ''), ''), 1, 10),
  updated_at
FROM fs_docs
WHERE col_path = 'clients';

INSERT OR REPLACE INTO payments_idx (
  doc_id, client_id, client_name, member_id, date_iso, month_prefix,
  branch, method_lower, status_lower, package_type, package_category,
  sales_rep_id, sales_name_lower, coach_name_lower,
  amount, amount_paid, collected, remaining,
  is_on_hold, is_deleted, receipt_number, updated_at
)
SELECT
  doc_id,
  COALESCE(CAST(json_extract(data, '$.clientId') AS TEXT), ''),
  COALESCE(NULLIF(CAST(json_extract(data, '$.clientName') AS TEXT), ''), NULLIF(CAST(json_extract(data, '$.client_name') AS TEXT), ''), ''),
  COALESCE(NULLIF(CAST(json_extract(data, '$.memberId') AS TEXT), ''), NULLIF(CAST(json_extract(data, '$.member_id') AS TEXT), ''), ''),
  substr(COALESCE(CAST(json_extract(data, '$.date') AS TEXT), ''), 1, 10),
  substr(COALESCE(CAST(json_extract(data, '$.date') AS TEXT), ''), 1, 7),
  COALESCE(CAST(json_extract(data, '$.branch') AS TEXT), ''),
  LOWER(TRIM(COALESCE(CAST(json_extract(data, '$.method') AS TEXT), ''))),
  LOWER(COALESCE(NULLIF(TRIM(CAST(json_extract(data, '$.status') AS TEXT)), ''), 'paid')),
  COALESCE(CAST(json_extract(data, '$.packageType') AS TEXT), ''),
  COALESCE(NULLIF(CAST(json_extract(data, '$.packageCategory') AS TEXT), ''), NULLIF(CAST(json_extract(data, '$.package_category_type') AS TEXT), ''), ''),
  COALESCE(CAST(json_extract(data, '$.sales_rep_id') AS TEXT), ''),
  LOWER(TRIM(COALESCE(NULLIF(CAST(json_extract(data, '$.salesName') AS TEXT), ''), NULLIF(CAST(json_extract(data, '$.assigned_sales_name') AS TEXT), ''), ''))),
  LOWER(TRIM(COALESCE(CAST(json_extract(data, '$.coachName') AS TEXT), ''))),
  COALESCE(CAST(json_extract(data, '$.amount') AS REAL), 0),
  COALESCE(CAST(json_extract(data, '$.amount_paid') AS REAL), CAST(json_extract(data, '$.amount') AS REAL), 0),
  MIN(
    COALESCE(CAST(json_extract(data, '$.amount_paid') AS REAL), CAST(json_extract(data, '$.amount') AS REAL), 0),
    COALESCE(CAST(json_extract(data, '$.amount') AS REAL), CAST(json_extract(data, '$.amount_paid') AS REAL), 0)
  ),
  MAX(
    0,
    COALESCE(CAST(json_extract(data, '$.amount') AS REAL), 0) - COALESCE(CAST(json_extract(data, '$.amount_paid') AS REAL), CAST(json_extract(data, '$.amount') AS REAL), 0)
  ),
  CASE WHEN json_extract(data, '$.isOnHold') IN (1, 'true') THEN 1 ELSE 0 END,
  CASE WHEN json_extract(data, '$.deleted_at') IS NOT NULL THEN 1 ELSE 0 END,
  COALESCE(CAST(json_extract(data, '$.receiptNumber') AS TEXT), ''),
  updated_at
FROM fs_docs
WHERE col_path = 'payments';

INSERT OR REPLACE INTO attendance_idx (
  doc_id, client_id, member_id, client_name, date_iso, branch, timestamp_iso, updated_at
)
SELECT
  doc_id,
  COALESCE(CAST(json_extract(data, '$.clientId') AS TEXT), ''),
  COALESCE(CAST(json_extract(data, '$.memberId') AS TEXT), ''),
  COALESCE(CAST(json_extract(data, '$.clientName') AS TEXT), ''),
  substr(COALESCE(NULLIF(CAST(json_extract(data, '$.date') AS TEXT), ''), NULLIF(CAST(json_extract(data, '$.timestamp') AS TEXT), ''), ''), 1, 10),
  COALESCE(CAST(json_extract(data, '$.branch') AS TEXT), ''),
  COALESCE(CAST(json_extract(data, '$.timestamp') AS TEXT), CAST(json_extract(data, '$.date') AS TEXT), ''),
  updated_at
FROM fs_docs
WHERE col_path = 'attendance';
