-- INZAN Athletics Management OS v2 — Master Dashboard, Ops Modules & Google Drive Vault

CREATE TABLE IF NOT EXISTS monthly_targets (
  month_key TEXT PRIMARY KEY,
  total_revenue_target REAL NOT NULL DEFAULT 1500000,
  sales_revenue_target REAL NOT NULL DEFAULT 950000,
  fitness_revenue_target REAL NOT NULL DEFAULT 550000,
  acquisitions_target INTEGER NOT NULL DEFAULT 60,
  renewals_target INTEGER NOT NULL DEFAULT 90,
  active_members_target INTEGER NOT NULL DEFAULT 1200,
  monthly_checkins_target INTEGER NOT NULL DEFAULT 14000,
  daily_checkins_target INTEGER NOT NULL DEFAULT 500,
  updated_by TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS weekly_plans (
  id TEXT PRIMARY KEY,
  week_start TEXT NOT NULL,
  department TEXT NOT NULL,
  title TEXT NOT NULL,
  focus_summary TEXT NOT NULL DEFAULT '',
  goals_json TEXT NOT NULL DEFAULT '[]',
  owner_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('draft', 'active', 'completed', 'archived')),
  linked_doc_url TEXT,
  progress INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_weekly_plans_week ON weekly_plans(week_start, department);

CREATE TABLE IF NOT EXISTS incident_logs (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'facility' CHECK (category IN ('facility', 'safety', 'equipment', 'member', 'staff', 'security', 'hygiene', 'other')),
  severity TEXT NOT NULL DEFAULT 'medium' CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  zone TEXT NOT NULL DEFAULT 'Main Floor',
  description TEXT NOT NULL DEFAULT '',
  reported_by_id TEXT NOT NULL,
  owner_id TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'investigating', 'resolved', 'closed')),
  resolution_note TEXT NOT NULL DEFAULT '',
  linked_doc_url TEXT,
  occurred_at TEXT NOT NULL,
  resolved_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_incident_logs_status ON incident_logs(status, severity, occurred_at DESC);

CREATE TABLE IF NOT EXISTS open_cases (
  id TEXT PRIMARY KEY,
  case_type TEXT NOT NULL CHECK (case_type IN ('complaint', 'concern', 'refund')),
  member_name TEXT NOT NULL DEFAULT '',
  member_id TEXT NOT NULL DEFAULT '',
  member_phone TEXT NOT NULL DEFAULT '',
  department TEXT NOT NULL DEFAULT 'Experience',
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
  subject TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  amount_egp REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'awaiting_approval', 'resolved', 'closed')),
  owner_id TEXT,
  resolution_note TEXT NOT NULL DEFAULT '',
  opened_at TEXT NOT NULL,
  resolved_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_open_cases_type_status ON open_cases(case_type, status, opened_at DESC);

CREATE TABLE IF NOT EXISTS checklist_templates (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  department TEXT NOT NULL,
  zone TEXT NOT NULL DEFAULT 'General',
  frequency TEXT NOT NULL DEFAULT 'daily' CHECK (frequency IN ('daily', 'shift', 'weekly', 'monthly')),
  items_json TEXT NOT NULL DEFAULT '[]',
  source_doc_url TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS checklist_runs (
  id TEXT PRIMARY KEY,
  template_id TEXT NOT NULL,
  run_date TEXT NOT NULL,
  shift TEXT NOT NULL DEFAULT 'Morning',
  completed_items_json TEXT NOT NULL DEFAULT '[]',
  completion_pct INTEGER NOT NULL DEFAULT 0,
  completed_by_id TEXT,
  status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'completed')),
  notes TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  UNIQUE (template_id, run_date, shift)
);

CREATE INDEX IF NOT EXISTS idx_checklist_runs_date ON checklist_runs(run_date, template_id);

CREATE TABLE IF NOT EXISTS drive_sync_items (
  google_file_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  department TEXT NOT NULL,
  pillar TEXT NOT NULL DEFAULT 'Documentation',
  subfolder_path TEXT NOT NULL DEFAULT '',
  web_view_link TEXT NOT NULL,
  embed_url TEXT,
  size_bytes INTEGER DEFAULT 0,
  modified_time TEXT NOT NULL,
  owner_email TEXT,
  sensitivity TEXT NOT NULL DEFAULT 'department' CHECK (sensitivity IN ('public_staff', 'department', 'executive_only')),
  pinned INTEGER NOT NULL DEFAULT 0,
  synced_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_drive_items_dept ON drive_sync_items(department, pillar, pinned DESC, modified_time DESC);

CREATE TABLE IF NOT EXISTS drive_sync_state (
  id TEXT PRIMARY KEY,
  root_folder_id TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'seeded_catalog',
  last_synced_at TEXT,
  item_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  updated_at TEXT NOT NULL
);

-- Default Operational Checklists derived from I | A G8 Experience & Operations Manuals
INSERT OR IGNORE INTO checklist_templates (id, title, department, zone, frequency, items_json, source_doc_url, active, created_at, updated_at)
VALUES
  (
    'chk-fd-opening',
    'Front Desk Opening & Shift Handover',
    'Experience',
    'Reception Desk',
    'shift',
    '[{"id":"fd-1","label":"Verify POS cash float, Visa terminal paper roll, and InstaPay readiness","critical":true},{"id":"fd-2","label":"Inspect reception lobby, coffee station, and digital entrance turnstile sync","critical":true},{"id":"fd-3","label":"Confirm today group classes roster & trial guest list","critical":false},{"id":"fd-4","label":"Review pending renewals & expiring memberships within 7 days","critical":false},{"id":"fd-5","label":"Check WhatsApp official desk phone & unanswered member inquiries","critical":false}]',
    'https://drive.google.com/drive/folders/1yc5HZDgD68BLhMuGiuRU8joG25E1x5aL',
    1,
    '2026-12-09T00:00:00.000Z',
    '2026-12-09T00:00:00.000Z'
  ),
  (
    'chk-fd-closing',
    'Front Desk Closing & Daily Cash Reconciliation',
    'Experience',
    'Reception Desk',
    'shift',
    '[{"id":"fdc-1","label":"Reconcile Cash / Credit Card / InstaPay totals against CRM Payments ledger","critical":true},{"id":"fdc-2","label":"Review loyalty tier upgrades unlocked today and prepare welcome messages","critical":false},{"id":"fdc-3","label":"Verify all open complaints / concerns / refund requests are logged","critical":true},{"id":"fdc-4","label":"Secure cash safe and lock reception cabinets","critical":true}]',
    'https://drive.google.com/drive/folders/1yc5HZDgD68BLhMuGiuRU8joG25E1x5aL',
    1,
    '2026-12-09T00:00:00.000Z',
    '2026-12-09T00:00:00.000Z'
  ),
  (
    'chk-bathrooms-lockers',
    'Bathrooms & Smart Lockers Audit',
    'Operations',
    'Lockers & Showers',
    'shift',
    '[{"id":"bl-1","label":"Check men & women locker relays for unresponsive or stuck locks","critical":true},{"id":"bl-2","label":"Inspect shower drainage, water temperature, and vanity cleanliness","critical":true},{"id":"bl-3","label":"Replenish towels, soap dispensers, tissues, and amenities","critical":false},{"id":"bl-4","label":"Log any hardware locker fault in CRM Lockers & Incident Log","critical":true}]',
    'https://drive.google.com/file/d/1EzpOgXMy9UUv2h7a0-PLBmmDGY8-OlC3/view',
    1,
    '2026-12-09T00:00:00.000Z',
    '2026-12-09T00:00:00.000Z'
  ),
  (
    'chk-gym-floor',
    'Gym Floor & Equipment Safety Inspection',
    'Operations',
    'Main Gym Floor',
    'daily',
    '[{"id":"gf-1","label":"Inspect cables, pins, benches, and barbell collars for wear or loose bolts","critical":true},{"id":"gf-2","label":"Verify dumbbells, plates, and turf sleds are racked in designated zones","critical":false},{"id":"gf-3","label":"Check cardio screens, AC zones, lighting, and background audio levels","critical":false},{"id":"gf-4","label":"Confirm first-aid kit and emergency exits are unobstructed","critical":true}]',
    'https://drive.google.com/file/d/1jjmuNK4ntEMxj0Ww2lKOTdpaxK4x9zLY/view',
    1,
    '2026-12-09T00:00:00.000Z',
    '2026-12-09T00:00:00.000Z'
  ),
  (
    'chk-fitness-studios',
    'Studios, PT Zone & Trainer Readiness',
    'Fitness',
    'Group Studio & PT Zone',
    'daily',
    '[{"id":"fs-1","label":"Confirm all PT coaches & group instructors signed in 15 min before sessions","critical":true},{"id":"fs-2","label":"Verify class attendance marked in CRM and all PT sessions deducted accurately","critical":true},{"id":"fs-3","label":"Inspect Studio A/B mats, kettlebells, and Gymnastics/SGF apparatus","critical":false}]',
    'https://drive.google.com/drive/folders/1HbwTym03GaXZTOVgqavyk3MG-AlCacwL',
    1,
    '2026-12-09T00:00:00.000Z',
    '2026-12-09T00:00:00.000Z'
  ),
  (
    'chk-weekly-gm',
    'Weekly Management Walk & KPI Review',
    'Executive',
    'Whole Facility',
    'weekly',
    '[{"id":"wg-1","label":"Review Master Dashboard Sales MTD vs Fitness MTD pacing against target","critical":true},{"id":"wg-2","label":"Audit all 8 department Google Drive Monthly Plans & updated reporting","critical":true},{"id":"wg-3","label":"Clear aging Approvals Queue & escalated Q1 tasks","critical":true},{"id":"wg-4","label":"Review open cases (complaints, concerns, refunds) and incident resolutions","critical":true}]',
    'https://docs.google.com/document/d/18ha1sFg7ZDRGM6uoBYHWRuhJjwSwwBbATqcE7tzMeCU/edit',
    1,
    '2026-12-09T00:00:00.000Z',
    '2026-12-09T00:00:00.000Z'
  );

INSERT OR IGNORE INTO drive_sync_state (id, root_folder_id, mode, last_synced_at, item_count, last_error, updated_at)
VALUES ('workspace', '1Iz02lM9nf0-Ir8Q5dDXmEdcNHxBPrLPj', 'seeded_catalog', NULL, 0, NULL, '2026-12-09T00:00:00.000Z');
