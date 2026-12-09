-- INZAN Ops Management OS 10x Upgrades:
-- Dashboard Cache, Mobile Photo Proofs, Loyalty Ledger & Daily Executive Briefs

CREATE TABLE IF NOT EXISTS master_dashboard_cache (
  cache_key TEXT PRIMARY KEY,
  payload_json TEXT NOT NULL,
  computed_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ops_photo_proofs (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('incident', 'checklist_run', 'open_case')),
  entity_id TEXT NOT NULL,
  caption TEXT NOT NULL DEFAULT '',
  mime_type TEXT NOT NULL,
  data_url TEXT NOT NULL,
  uploaded_by_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ops_proofs_entity ON ops_photo_proofs (entity_type, entity_id);

CREATE TABLE IF NOT EXISTS loyalty_action_ledger (
  id TEXT PRIMARY KEY,
  dedupe_key TEXT UNIQUE,
  member_id TEXT NOT NULL,
  member_name TEXT NOT NULL,
  action_key TEXT NOT NULL,
  points INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  awarded_by_id TEXT NOT NULL,
  awarded_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_loyalty_ledger_member ON loyalty_action_ledger (member_id, awarded_at DESC);

CREATE TABLE IF NOT EXISTS executive_brief_logs (
  id TEXT PRIMARY KEY,
  brief_date TEXT NOT NULL,
  subject TEXT NOT NULL,
  markdown_text TEXT NOT NULL,
  html_text TEXT NOT NULL,
  recipients_json TEXT NOT NULL DEFAULT '[]',
  delivery_status TEXT NOT NULL DEFAULT 'generated',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_exec_brief_date ON executive_brief_logs (brief_date DESC);
