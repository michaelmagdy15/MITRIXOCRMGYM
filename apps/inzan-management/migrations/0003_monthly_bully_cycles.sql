-- Monthly 1st-of-month Plan & Report Bully Engine table
CREATE TABLE IF NOT EXISTS monthly_submissions (
  id TEXT PRIMARY KEY,
  cycle_month TEXT NOT NULL,
  department TEXT NOT NULL,
  head_staff_id TEXT NOT NULL,
  plan_doc_url TEXT NOT NULL DEFAULT '',
  report_doc_url TEXT NOT NULL DEFAULT '',
  plan_submitted_at TEXT,
  report_submitted_at TEXT,
  bully_pings_sent INTEGER NOT NULL DEFAULT 0,
  last_bully_ping_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (cycle_month, department)
);
