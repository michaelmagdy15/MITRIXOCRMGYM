-- INZAN Athletics Internal Management OS — Initial Cloudflare D1 Schema

CREATE TABLE IF NOT EXISTS staff_members (
  id TEXT PRIMARY KEY,
  firebase_uid TEXT,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  department TEXT NOT NULL,
  job_title TEXT NOT NULL,
  supervisor_title TEXT,
  role_level TEXT NOT NULL CHECK (role_level IN ('executive', 'manager', 'staff')),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('systems_processes', 'commons', 'manuals', 'plans', 'reviews', 'reports')),
  department TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  source_type TEXT NOT NULL,
  external_url TEXT NOT NULL,
  embed_url TEXT,
  google_file_id TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  owner_id TEXT NOT NULL,
  approver_id TEXT,
  approval_status TEXT NOT NULL DEFAULT 'draft' CHECK (approval_status IN ('not_required', 'draft', 'pending', 'approved', 'changes_requested', 'rejected')),
  tags_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS approval_requests (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('document', 'task', 'coordination')),
  entity_id TEXT NOT NULL,
  entity_title TEXT NOT NULL,
  department TEXT NOT NULL,
  requester_id TEXT NOT NULL,
  approver_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'changes_requested', 'rejected')),
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
  submission_note TEXT NOT NULL DEFAULT '',
  decision_note TEXT NOT NULL DEFAULT '',
  sla_due_at TEXT,
  escalated_at TEXT,
  created_at TEXT NOT NULL,
  decided_at TEXT
);

CREATE TABLE IF NOT EXISTS milestones (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  department TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  linked_document_id TEXT,
  target_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'on_track' CHECK (status IN ('on_track', 'at_risk', 'delayed', 'completed')),
  manual_progress INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  department TEXT NOT NULL,
  is_urgent INTEGER NOT NULL DEFAULT 0,
  is_important INTEGER NOT NULL DEFAULT 1,
  quadrant TEXT NOT NULL CHECK (quadrant IN ('Q1', 'Q2', 'Q3', 'Q4')),
  status TEXT NOT NULL DEFAULT 'backlog' CHECK (status IN ('backlog', 'in_progress', 'in_review', 'blocked', 'completed')),
  owner_id TEXT NOT NULL,
  delegated_by_id TEXT,
  delegation_status TEXT NOT NULL DEFAULT 'none' CHECK (delegation_status IN ('none', 'pending_acceptance', 'accepted', 'clarification_needed')),
  delegation_note TEXT NOT NULL DEFAULT '',
  reviewer_id TEXT,
  approver_id TEXT,
  requires_approval INTEGER NOT NULL DEFAULT 0,
  approval_status TEXT NOT NULL DEFAULT 'not_required' CHECK (approval_status IN ('not_required', 'draft', 'pending', 'approved', 'changes_requested', 'rejected')),
  deadline_at TEXT,
  milestone_id TEXT,
  source_meeting_id TEXT,
  source_coordination_id TEXT,
  linked_doc_url TEXT,
  checklist_json TEXT NOT NULL DEFAULT '[]',
  progress INTEGER NOT NULL DEFAULT 0,
  escalated_level INTEGER NOT NULL DEFAULT 0,
  last_escalated_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS meetings (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  department TEXT NOT NULL,
  organizer_id TEXT NOT NULL,
  scheduled_at TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL DEFAULT 45,
  location TEXT NOT NULL DEFAULT '',
  meet_url TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'in_progress', 'completed', 'cancelled')),
  agenda_json TEXT NOT NULL DEFAULT '[]',
  prep_docs_json TEXT NOT NULL DEFAULT '[]',
  minutes_summary TEXT NOT NULL DEFAULT '',
  decisions_json TEXT NOT NULL DEFAULT '[]',
  action_items_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS meeting_participants (
  id TEXT PRIMARY KEY,
  meeting_id TEXT NOT NULL,
  staff_id TEXT NOT NULL,
  rsvp_status TEXT NOT NULL DEFAULT 'pending' CHECK (rsvp_status IN ('pending', 'confirmed', 'tentative', 'declined')),
  attendance_status TEXT NOT NULL DEFAULT 'pending' CHECK (attendance_status IN ('pending', 'present', 'late', 'absent', 'excused')),
  responded_at TEXT,
  UNIQUE (meeting_id, staff_id)
);

CREATE TABLE IF NOT EXISTS coordination_items (
  id TEXT PRIMARY KEY,
  track TEXT NOT NULL CHECK (track IN ('workflow', 'social_media', 'bookings', 'finance_ops')),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  source_department TEXT NOT NULL,
  target_department TEXT NOT NULL,
  requester_id TEXT NOT NULL,
  owner_id TEXT,
  approver_id TEXT,
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'in_progress', 'needs_approval', 'approved', 'scheduled', 'completed', 'rejected')),
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
  due_at TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  linked_doc_url TEXT,
  linked_task_id TEXT,
  approval_status TEXT NOT NULL DEFAULT 'not_required' CHECK (approval_status IN ('not_required', 'draft', 'pending', 'approved', 'changes_requested', 'rejected')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  recipient_id TEXT NOT NULL,
  actor_id TEXT,
  type TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'medium', 'high', 'critical')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  action_url TEXT,
  is_read INTEGER NOT NULL DEFAULT 0,
  email_status TEXT NOT NULL DEFAULT 'skipped' CHECK (email_status IN ('pending', 'sent', 'skipped', 'failed')),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS activity_logs (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  actor_id TEXT,
  actor_name TEXT NOT NULL,
  action TEXT NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Indexes for core corporate workflows & escalation sweeps
CREATE INDEX IF NOT EXISTS idx_tasks_quadrant_status ON tasks (quadrant, status);
CREATE INDEX IF NOT EXISTS idx_tasks_owner ON tasks (owner_id);
CREATE INDEX IF NOT EXISTS idx_tasks_milestone ON tasks (milestone_id);
CREATE INDEX IF NOT EXISTS idx_documents_category_dept ON documents (category, department);
CREATE INDEX IF NOT EXISTS idx_approvals_approver_status ON approval_requests (approver_id, status);
CREATE INDEX IF NOT EXISTS idx_notifications_recipient_read ON notifications (recipient_id, is_read);
CREATE INDEX IF NOT EXISTS idx_meetings_scheduled ON meetings (scheduled_at);
CREATE INDEX IF NOT EXISTS idx_coordination_track_status ON coordination_items (track, status);
