-- Persistent state store for the INZAN Management OS (exact owner prototype UI/UX).
CREATE TABLE IF NOT EXISTS ops_workspace_state (
  id TEXT PRIMARY KEY,
  state_json TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT,
  updated_at TEXT NOT NULL
);
