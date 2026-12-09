-- Live staff presence & "Google Sheets effect" active view tracking
CREATE TABLE IF NOT EXISTS staff_presence (
  staff_id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  department TEXT NOT NULL,
  job_title TEXT NOT NULL DEFAULT '',
  active_view TEXT NOT NULL DEFAULT 'dashboard',
  entity_title TEXT NOT NULL DEFAULT '',
  last_seen_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_staff_presence_last_seen ON staff_presence (last_seen_at);
