-- ============================================================================
-- Migration 0002: Multi-Tenant Normalized PostgreSQL Architecture (Hyperdrive)
-- Target Scale: 3,000+ active members per gym, 1M+ rows, strict RLS isolation
-- ============================================================================

-- 1. Extensions
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- 2. Tenants & Branches Registry
CREATE TABLE IF NOT EXISTS tenants (
  tenant_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  firebase_project_id TEXT NOT NULL,
  custom_domain TEXT,
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_tenants_custom_domain
  ON tenants (LOWER(custom_domain))
  WHERE custom_domain IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_tenants_firebase_project
  ON tenants (firebase_project_id);

CREATE TABLE IF NOT EXISTS branches (
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  branch_id TEXT NOT NULL,
  name TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'Africa/Cairo',
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, branch_id)
);

-- Seed INZAN Athletics tenant & Garden 8 flagship branch idempotently
INSERT INTO tenants (tenant_id, name, firebase_project_id, custom_domain, config)
VALUES (
  'inzanathletics',
  'INZAN Athletics',
  'inzan-crm-spark-26',
  'admin.inzanathletics.com',
  '{"currency":"EGP","vatPercent":14,"defaultBranch":"Garden 8","hostAliases":["admin.inzanathletics.com","app.inzanathletics.com","portal.inzanathletics.com","db.inzanathletics.com","inzanathletics.mitrixo.com","inzan-crm.pages.dev"]}'::jsonb
)
ON CONFLICT (tenant_id) DO UPDATE SET
  firebase_project_id = EXCLUDED.firebase_project_id,
  custom_domain = COALESCE(tenants.custom_domain, EXCLUDED.custom_domain),
  updated_at = NOW();

INSERT INTO branches (tenant_id, branch_id, name, timezone)
VALUES ('inzanathletics', 'Garden 8', 'Garden 8', 'Africa/Cairo')
ON CONFLICT (tenant_id, branch_id) DO UPDATE SET
  name = EXCLUDED.name,
  timezone = EXCLUDED.timezone,
  updated_at = NOW();

-- 3A. Normalized Multi-Tenant Clients (replaces clients + clients_idx + clients_search_fts)
CREATE TABLE IF NOT EXISTS clients (
  tenant_id TEXT NOT NULL,
  doc_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'Garden 8',
  member_id TEXT NOT NULL DEFAULT '',
  barcode TEXT NOT NULL DEFAULT '',
  card_id TEXT NOT NULL DEFAULT '',
  redgits_id TEXT NOT NULL DEFAULT '',
  lead_id TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT '',
  name_lower TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  normalized_phone TEXT NOT NULL DEFAULT '',
  email_lower TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Lead',
  status_lower TEXT NOT NULL DEFAULT 'lead',
  sales_rep TEXT NOT NULL DEFAULT '',
  sales_name_lower TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  gender_lower TEXT NOT NULL DEFAULT '',
  coach_name_lower TEXT NOT NULL DEFAULT '',
  portal_user_id TEXT,
  parent_id TEXT,
  membership_expiry TEXT NOT NULL DEFAULT '',
  is_nearly_expired BOOLEAN NOT NULL DEFAULT FALSE,
  is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
  merged_into TEXT,
  has_pending_confirmation BOOLEAN NOT NULL DEFAULT FALSE,
  come_from TEXT NOT NULL DEFAULT 'Other',
  has_last_call BOOLEAN NOT NULL DEFAULT FALSE,
  packages JSONB NOT NULL DEFAULT '[]'::jsonb,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at_iso TEXT NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (tenant_id, doc_id)
);

-- Trigram GIN indexes on name, normalized_phone, member_id, and barcode
CREATE INDEX IF NOT EXISTS idx_pg_clients_trgm_name
  ON clients USING GIN (name gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_pg_clients_trgm_norm_phone
  ON clients USING GIN (normalized_phone gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_pg_clients_trgm_member_id
  ON clients USING GIN (member_id gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_pg_clients_trgm_barcode
  ON clients USING GIN (barcode gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_pg_clients_trgm_combined
  ON clients USING GIN (
    (COALESCE(name, '') || ' ' || COALESCE(normalized_phone, '') || ' ' || COALESCE(member_id, '') || ' ' || COALESCE(barcode, ''))
    gin_trgm_ops
  );

-- High-selectivity multi-tenant B-Tree & covering indexes
CREATE INDEX IF NOT EXISTS idx_pg_clients_status_updated
  ON clients (tenant_id, status_lower, updated_at DESC)
  WHERE NOT is_deleted AND merged_into IS NULL;

CREATE INDEX IF NOT EXISTS idx_pg_clients_kpi_cover
  ON clients (tenant_id, status_lower, is_nearly_expired)
  WHERE NOT is_deleted AND merged_into IS NULL;

CREATE INDEX IF NOT EXISTS idx_pg_clients_branch_status
  ON clients (tenant_id, branch_id, status_lower, updated_at DESC)
  WHERE NOT is_deleted AND merged_into IS NULL;

CREATE INDEX IF NOT EXISTS idx_pg_clients_member_id
  ON clients (tenant_id, member_id)
  WHERE member_id <> '';

CREATE INDEX IF NOT EXISTS idx_pg_clients_barcode
  ON clients (tenant_id, barcode)
  WHERE barcode <> '';

CREATE INDEX IF NOT EXISTS idx_pg_clients_norm_phone
  ON clients (tenant_id, normalized_phone)
  WHERE normalized_phone <> '';

CREATE INDEX IF NOT EXISTS idx_pg_clients_portal_uid
  ON clients (tenant_id, portal_user_id)
  WHERE portal_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_pg_clients_sales
  ON clients (tenant_id, sales_name_lower, status_lower);

-- 3B. Partitioned Attendance Logs (absorbs attendance + clients/*/attendance_history)
CREATE TABLE IF NOT EXISTS attendance_logs (
  tenant_id TEXT NOT NULL,
  doc_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  member_id TEXT NOT NULL DEFAULT '',
  client_name TEXT NOT NULL DEFAULT '',
  branch_id TEXT NOT NULL DEFAULT 'Garden 8',
  source_type TEXT NOT NULL DEFAULT 'attendance',
  date_iso TEXT NOT NULL,
  check_in_at TIMESTAMPTZ NOT NULL,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (tenant_id, doc_id, check_in_at)
) PARTITION BY RANGE (check_in_at);

CREATE TABLE IF NOT EXISTS attendance_logs_pre2025
  PARTITION OF attendance_logs FOR VALUES FROM ('1970-01-01 00:00:00+00') TO ('2025-01-01 00:00:00+00');
CREATE TABLE IF NOT EXISTS attendance_logs_2025
  PARTITION OF attendance_logs FOR VALUES FROM ('2025-01-01 00:00:00+00') TO ('2026-01-01 00:00:00+00');
CREATE TABLE IF NOT EXISTS attendance_logs_2026
  PARTITION OF attendance_logs FOR VALUES FROM ('2026-01-01 00:00:00+00') TO ('2027-01-01 00:00:00+00');
CREATE TABLE IF NOT EXISTS attendance_logs_2027
  PARTITION OF attendance_logs FOR VALUES FROM ('2027-01-01 00:00:00+00') TO ('2028-01-01 00:00:00+00');
CREATE TABLE IF NOT EXISTS attendance_logs_2028
  PARTITION OF attendance_logs FOR VALUES FROM ('2028-01-01 00:00:00+00') TO ('2029-01-01 00:00:00+00');
CREATE TABLE IF NOT EXISTS attendance_logs_default
  PARTITION OF attendance_logs DEFAULT;

CREATE INDEX IF NOT EXISTS idx_pg_attendance_tenant_time
  ON attendance_logs (tenant_id, check_in_at DESC);

CREATE INDEX IF NOT EXISTS idx_pg_attendance_client_time
  ON attendance_logs (tenant_id, client_id, check_in_at DESC);

CREATE INDEX IF NOT EXISTS idx_pg_attendance_branch_date
  ON attendance_logs (tenant_id, branch_id, date_iso DESC);

-- 3C. Class Schedules (strict 1:6 platform capacity CHECK) & Class Bookings
CREATE TABLE IF NOT EXISTS class_schedules (
  tenant_id TEXT NOT NULL,
  class_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'Garden 8',
  title TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  instructor_id TEXT,
  instructor_name TEXT,
  date_iso TEXT NOT NULL DEFAULT '',
  start_time TIMESTAMPTZ,
  end_time TIMESTAMPTZ,
  capacity INTEGER NOT NULL DEFAULT 6 CHECK (capacity >= 0),
  booked_count INTEGER NOT NULL DEFAULT 0 CHECK (booked_count >= 0),
  waitlist_count INTEGER NOT NULL DEFAULT 0 CHECK (waitlist_count >= 0),
  attendees JSONB NOT NULL DEFAULT '[]'::jsonb,
  waitlist JSONB NOT NULL DEFAULT '[]'::jsonb,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  CONSTRAINT chk_class_schedules_booked_le_capacity CHECK (booked_count <= capacity),
  PRIMARY KEY (tenant_id, class_id)
);

CREATE INDEX IF NOT EXISTS idx_pg_class_schedules_date
  ON class_schedules (tenant_id, date_iso DESC, start_time ASC);

CREATE TABLE IF NOT EXISTS class_bookings (
  tenant_id TEXT NOT NULL,
  booking_id TEXT NOT NULL,
  class_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  member_id TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'booked',
  waitlist_position INTEGER,
  booked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  cancelled_at TIMESTAMPTZ,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (tenant_id, booking_id),
  UNIQUE (tenant_id, class_id, client_id),
  FOREIGN KEY (tenant_id, class_id) REFERENCES class_schedules (tenant_id, class_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_pg_class_bookings_class_status
  ON class_bookings (tenant_id, class_id, status, booked_at ASC);

CREATE INDEX IF NOT EXISTS idx_pg_class_bookings_client
  ON class_bookings (tenant_id, client_id, booked_at DESC);

-- 3D. Payments (with partial debtor index WHERE remaining > 0)
CREATE TABLE IF NOT EXISTS payments (
  tenant_id TEXT NOT NULL,
  doc_id TEXT NOT NULL,
  client_id TEXT NOT NULL DEFAULT '',
  client_name TEXT NOT NULL DEFAULT '',
  member_id TEXT NOT NULL DEFAULT '',
  branch_id TEXT NOT NULL DEFAULT 'Garden 8',
  date_iso TEXT NOT NULL DEFAULT '',
  month_prefix TEXT NOT NULL DEFAULT '',
  method_lower TEXT NOT NULL DEFAULT '',
  status_lower TEXT NOT NULL DEFAULT 'paid',
  package_type TEXT NOT NULL DEFAULT '',
  package_category TEXT NOT NULL DEFAULT '',
  sales_rep_id TEXT NOT NULL DEFAULT '',
  sales_name_lower TEXT NOT NULL DEFAULT '',
  coach_name_lower TEXT NOT NULL DEFAULT '',
  amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  amount_paid NUMERIC(12, 2) NOT NULL DEFAULT 0,
  collected NUMERIC(12, 2) NOT NULL DEFAULT 0,
  remaining NUMERIC(12, 2) NOT NULL DEFAULT 0,
  is_on_hold BOOLEAN NOT NULL DEFAULT FALSE,
  is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
  receipt_number TEXT NOT NULL DEFAULT '',
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (tenant_id, doc_id)
);

CREATE INDEX IF NOT EXISTS idx_pg_payments_date_desc
  ON payments (tenant_id, date_iso DESC, updated_at DESC)
  WHERE NOT is_deleted;

CREATE INDEX IF NOT EXISTS idx_pg_payments_month_status
  ON payments (tenant_id, month_prefix, status_lower)
  WHERE NOT is_deleted;

CREATE INDEX IF NOT EXISTS idx_pg_payments_client_date
  ON payments (tenant_id, client_id, date_iso DESC);

CREATE INDEX IF NOT EXISTS idx_pg_payments_debtors
  ON payments (tenant_id, remaining DESC, date_iso DESC)
  WHERE remaining > 0 AND NOT is_deleted AND status_lower <> 'refunded';

-- 3E. Partitioned CRM Activity Logs (absorbs callCenterLog + clients/*/interactions + clients/*/comments)
CREATE TABLE IF NOT EXISTS crm_activity_logs (
  tenant_id TEXT NOT NULL,
  log_id TEXT NOT NULL,
  activity_kind TEXT NOT NULL,
  client_id TEXT NOT NULL DEFAULT '',
  member_id TEXT NOT NULL DEFAULT '',
  member_phone TEXT NOT NULL DEFAULT '',
  call_type TEXT NOT NULL DEFAULT '',
  author TEXT NOT NULL DEFAULT '',
  branch_id TEXT NOT NULL DEFAULT 'Garden 8',
  summary_text TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at_ms BIGINT NOT NULL,
  updated_at_ms BIGINT NOT NULL,
  PRIMARY KEY (tenant_id, log_id, created_at)
) PARTITION BY RANGE (created_at);

CREATE TABLE IF NOT EXISTS crm_activity_logs_pre2025
  PARTITION OF crm_activity_logs FOR VALUES FROM ('1970-01-01 00:00:00+00') TO ('2025-01-01 00:00:00+00');
CREATE TABLE IF NOT EXISTS crm_activity_logs_2025
  PARTITION OF crm_activity_logs FOR VALUES FROM ('2025-01-01 00:00:00+00') TO ('2026-01-01 00:00:00+00');
CREATE TABLE IF NOT EXISTS crm_activity_logs_2026
  PARTITION OF crm_activity_logs FOR VALUES FROM ('2026-01-01 00:00:00+00') TO ('2027-01-01 00:00:00+00');
CREATE TABLE IF NOT EXISTS crm_activity_logs_2027
  PARTITION OF crm_activity_logs FOR VALUES FROM ('2027-01-01 00:00:00+00') TO ('2028-01-01 00:00:00+00');
CREATE TABLE IF NOT EXISTS crm_activity_logs_2028
  PARTITION OF crm_activity_logs FOR VALUES FROM ('2028-01-01 00:00:00+00') TO ('2029-01-01 00:00:00+00');
CREATE TABLE IF NOT EXISTS crm_activity_logs_default
  PARTITION OF crm_activity_logs DEFAULT;

CREATE INDEX IF NOT EXISTS idx_pg_crm_activity_client_time
  ON crm_activity_logs (tenant_id, client_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pg_crm_activity_kind_time
  ON crm_activity_logs (tenant_id, activity_kind, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pg_crm_activity_author_time
  ON crm_activity_logs (tenant_id, author, created_at DESC);

-- 3F. Multi-Tenant Document Store & Version Metadata for Low-Volume Collections
CREATE TABLE IF NOT EXISTS fs_docs_mt (
  tenant_id TEXT NOT NULL,
  col_path TEXT NOT NULL,
  doc_id TEXT NOT NULL,
  data JSONB NOT NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (tenant_id, col_path, doc_id)
);

CREATE INDEX IF NOT EXISTS idx_pg_fs_docs_mt_col_updated
  ON fs_docs_mt (tenant_id, col_path, updated_at DESC);

CREATE TABLE IF NOT EXISTS fs_meta_mt (
  tenant_id TEXT NOT NULL,
  col_path TEXT NOT NULL,
  version BIGINT NOT NULL DEFAULT 1,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (tenant_id, col_path)
);

-- 4. Application Role (NOBYPASSRLS) & Row-Level Security (RLS) across all multi-tenant tables
-- Note: Managed Postgres default roles (e.g. Neon's `neondb_owner`) carry `BYPASSRLS`.
-- `withTenantTx` executes `SET LOCAL ROLE mitrixo_tenant_app` so RLS is strictly enforced at the kernel level.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mitrixo_tenant_app') THEN
    CREATE ROLE mitrixo_tenant_app NOLOGIN NOBYPASSRLS;
  ELSE
    ALTER ROLE mitrixo_tenant_app NOBYPASSRLS;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO mitrixo_tenant_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO mitrixo_tenant_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO mitrixo_tenant_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO mitrixo_tenant_app;
GRANT mitrixo_tenant_app TO CURRENT_USER;

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'tenants',
    'branches',
    'clients',
    'attendance_logs',
    'attendance_logs_pre2025',
    'attendance_logs_2025',
    'attendance_logs_2026',
    'attendance_logs_2027',
    'attendance_logs_2028',
    'attendance_logs_default',
    'class_schedules',
    'class_bookings',
    'payments',
    'crm_activity_logs',
    'crm_activity_logs_pre2025',
    'crm_activity_logs_2025',
    'crm_activity_logs_2026',
    'crm_activity_logs_2027',
    'crm_activity_logs_2028',
    'crm_activity_logs_default',
    'fs_docs_mt',
    'fs_meta_mt'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_policy ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_policy ON %I FOR ALL
       USING (tenant_id = current_setting(''app.current_tenant'', true))
       WITH CHECK (tenant_id = current_setting(''app.current_tenant'', true))',
      tbl
    );
  END LOOP;
END
$$;
