-- INZAN Management OS: Native 8-Department Workspace Recreation (Zero Embeds)
-- Recreates every document, spreadsheet, PDF, presentation, and form from C:\I _ A G8 Workspace

CREATE TABLE IF NOT EXISTS workspace_native_datasets (
  dataset_key TEXT PRIMARY KEY,
  department TEXT NOT NULL,
  title TEXT NOT NULL,
  source_file TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'table',
  columns_json TEXT NOT NULL DEFAULT '[]',
  rows_json TEXT NOT NULL DEFAULT '[]',
  summary_json TEXT NOT NULL DEFAULT '{}',
  updated_by TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ws_datasets_dept ON workspace_native_datasets(department, category);

CREATE TABLE IF NOT EXISTS workspace_knowledge_docs (
  doc_key TEXT PRIMARY KEY,
  department TEXT NOT NULL,
  pillar TEXT NOT NULL DEFAULT 'Documentation',
  title TEXT NOT NULL,
  source_file TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  sections_json TEXT NOT NULL DEFAULT '[]',
  searchable_text TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ws_docs_dept ON workspace_knowledge_docs(department, pillar);

CREATE TABLE IF NOT EXISTS workspace_form_submissions (
  id TEXT PRIMARY KEY,
  department TEXT NOT NULL,
  form_key TEXT NOT NULL,
  form_title TEXT NOT NULL,
  record_date TEXT NOT NULL,
  subject_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'submitted',
  score REAL,
  amount_egp REAL NOT NULL DEFAULT 0,
  payload_json TEXT NOT NULL DEFAULT '{}',
  submitted_by_id TEXT NOT NULL,
  submitted_by_name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ws_forms_dept ON workspace_form_submissions(department, form_key, created_at DESC);
