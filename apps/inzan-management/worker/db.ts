import type { Quadrant } from '../shared/eisenhower';
import { parseGoogleResourceUrl } from '../shared/googleUrls';
import type { InzanDepartment, InzanJobTitle, RoleLevel } from '../shared/inzanOrg';
import type {
  ActivityLog,
  AppSettings,
  ApprovalDecisionStatus,
  ApprovalRequest,
  ApprovalStatus,
  CoordinationItem,
  CoordinationStatus,
  CoordinationTrack,
  DelegationStatus,
  DocumentCategory,
  DocumentRecord,
  DocumentSourceType,
  Meeting,
  MeetingActionItem,
  MeetingAgendaItem,
  MeetingParticipant,
  MeetingPrepDoc,
  MeetingStatus,
  Milestone,
  MilestoneStatus,
  NotificationItem,
  NotificationSeverity,
  NotificationType,
  StaffMember,
  TaskChecklistItem,
  TaskItem,
  TaskStatus,
} from '../shared/types';
import { getConfiguredEmailProvider } from './email';
import { safeJsonParse, type Env } from './env';

export function mapStaffRow(row: Record<string, unknown>): StaffMember {
  return {
    id: String(row.id),
    firebaseUid: row.firebase_uid ? String(row.firebase_uid) : null,
    email: String(row.email),
    fullName: String(row.full_name),
    department: String(row.department) as InzanDepartment,
    jobTitle: String(row.job_title) as InzanJobTitle,
    supervisorTitle: row.supervisor_title ? (String(row.supervisor_title) as InzanJobTitle) : null,
    roleLevel: String(row.role_level) as RoleLevel,
    active: Number(row.active) === 1,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export async function loadAllStaff(env: Env): Promise<{
  list: StaffMember[];
  byId: Map<string, StaffMember>;
}> {
  const result = await env.DB.prepare(
    'SELECT * FROM staff_members ORDER BY department ASC, role_level ASC, full_name ASC'
  ).all<Record<string, unknown>>();
  const list = (result.results ?? []).map(mapStaffRow);
  const byId = new Map(list.map((s) => [s.id, s]));
  return { list, byId };
}

export function mapDocumentRow(
  row: Record<string, unknown>,
  staffById: Map<string, StaffMember>
): DocumentRecord {
  const ownerId = String(row.owner_id);
  const approverId = row.approver_id ? String(row.approver_id) : null;
  return {
    id: String(row.id),
    title: String(row.title),
    category: String(row.category) as DocumentCategory,
    department: String(row.department) as InzanDepartment,
    description: String(row.description ?? ''),
    sourceType: String(row.source_type) as DocumentSourceType,
    externalUrl: String(row.external_url),
    embedUrl: row.embed_url ? String(row.embed_url) : null,
    googleFileId: row.google_file_id ? String(row.google_file_id) : null,
    version: Number(row.version ?? 1),
    ownerId,
    ownerName: staffById.get(ownerId)?.fullName ?? 'Unknown',
    approverId,
    approverName: approverId ? staffById.get(approverId)?.fullName ?? 'Unknown' : null,
    approvalStatus: String(row.approval_status) as ApprovalStatus,
    tags: safeJsonParse<string[]>(String(row.tags_json ?? '[]'), []),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function mapApprovalRow(
  row: Record<string, unknown>,
  staffById: Map<string, StaffMember>,
  docUrlsById?: Map<string, { externalUrl: string; embedUrl: string | null }>
): ApprovalRequest {
  const requesterId = String(row.requester_id);
  const approverId = String(row.approver_id);
  const entityId = String(row.entity_id);
  const entityType = String(row.entity_type) as ApprovalRequest['entityType'];
  const docMeta = entityType === 'document' ? docUrlsById?.get(entityId) : undefined;
  return {
    id: String(row.id),
    entityType,
    entityId,
    entityTitle: String(row.entity_title),
    department: String(row.department) as InzanDepartment,
    requesterId,
    requesterName: staffById.get(requesterId)?.fullName ?? 'Unknown',
    approverId,
    approverName: staffById.get(approverId)?.fullName ?? 'Unknown',
    status: String(row.status) as ApprovalDecisionStatus,
    priority: String(row.priority) as ApprovalRequest['priority'],
    submissionNote: String(row.submission_note ?? ''),
    decisionNote: String(row.decision_note ?? ''),
    slaDueAt: row.sla_due_at ? String(row.sla_due_at) : null,
    escalatedAt: row.escalated_at ? String(row.escalated_at) : null,
    createdAt: String(row.created_at),
    decidedAt: row.decided_at ? String(row.decided_at) : null,
    externalUrl: docMeta?.externalUrl ?? null,
    embedUrl: docMeta?.embedUrl ?? null,
  };
}

export function mapTaskRow(
  row: Record<string, unknown>,
  staffById: Map<string, StaffMember>,
  milestoneTitlesById?: Map<string, string>
): TaskItem {
  const ownerId = String(row.owner_id);
  const delegatedById = row.delegated_by_id ? String(row.delegated_by_id) : null;
  const reviewerId = row.reviewer_id ? String(row.reviewer_id) : null;
  const approverId = row.approver_id ? String(row.approver_id) : null;
  const milestoneId = row.milestone_id ? String(row.milestone_id) : null;
  const linkedDocUrl = row.linked_doc_url ? String(row.linked_doc_url) : null;
  const parsedUrl = linkedDocUrl ? parseGoogleResourceUrl(linkedDocUrl) : null;

  return {
    id: String(row.id),
    title: String(row.title),
    description: String(row.description ?? ''),
    department: String(row.department) as InzanDepartment,
    isUrgent: Number(row.is_urgent) === 1,
    isImportant: Number(row.is_important) === 1,
    quadrant: String(row.quadrant) as Quadrant,
    status: String(row.status) as TaskStatus,
    ownerId,
    ownerName: staffById.get(ownerId)?.fullName ?? 'Unknown',
    delegatedById,
    delegatedByName: delegatedById ? staffById.get(delegatedById)?.fullName ?? 'Unknown' : null,
    delegationStatus: String(row.delegation_status ?? 'none') as DelegationStatus,
    delegationNote: String(row.delegation_note ?? ''),
    reviewerId,
    reviewerName: reviewerId ? staffById.get(reviewerId)?.fullName ?? 'Unknown' : null,
    approverId,
    approverName: approverId ? staffById.get(approverId)?.fullName ?? 'Unknown' : null,
    requiresApproval: Number(row.requires_approval) === 1,
    approvalStatus: String(row.approval_status ?? 'not_required') as ApprovalStatus,
    deadlineAt: row.deadline_at ? String(row.deadline_at) : null,
    milestoneId,
    milestoneTitle: milestoneId ? milestoneTitlesById?.get(milestoneId) ?? null : null,
    sourceMeetingId: row.source_meeting_id ? String(row.source_meeting_id) : null,
    sourceCoordinationId: row.source_coordination_id ? String(row.source_coordination_id) : null,
    linkedDocUrl,
    linkedDocEmbedUrl: parsedUrl?.valid ? parsedUrl.embedUrl : null,
    checklist: safeJsonParse<TaskChecklistItem[]>(String(row.checklist_json ?? '[]'), []),
    progress: Number(row.progress ?? 0),
    escalatedLevel: Number(row.escalated_level ?? 0),
    lastEscalatedAt: row.last_escalated_at ? String(row.last_escalated_at) : null,
    completedAt: row.completed_at ? String(row.completed_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function mapMilestoneRow(
  row: Record<string, unknown>,
  staffById: Map<string, StaffMember>,
  docsById: Map<string, { title: string; externalUrl: string }>,
  taskCountsByMilestone: Map<string, { total: number; completed: number }>
): Milestone {
  const id = String(row.id);
  const ownerId = String(row.owner_id);
  const linkedDocId = row.linked_document_id ? String(row.linked_document_id) : null;
  const doc = linkedDocId ? docsById.get(linkedDocId) : undefined;
  const counts = taskCountsByMilestone.get(id) ?? { total: 0, completed: 0 };
  const manualProgress =
    row.manual_progress !== null && row.manual_progress !== undefined
      ? Number(row.manual_progress)
      : null;

  const computedProgress =
    counts.total > 0
      ? Math.round((counts.completed / counts.total) * 100)
      : manualProgress ?? (String(row.status) === 'completed' ? 100 : 0);

  return {
    id,
    title: String(row.title),
    description: String(row.description ?? ''),
    department: String(row.department) as InzanDepartment,
    ownerId,
    ownerName: staffById.get(ownerId)?.fullName ?? 'Unknown',
    linkedDocumentId: linkedDocId,
    linkedDocumentTitle: doc?.title ?? null,
    linkedDocumentUrl: doc?.externalUrl ?? null,
    targetDate: String(row.target_date),
    status: String(row.status) as MilestoneStatus,
    manualProgress,
    totalTasks: counts.total,
    completedTasks: counts.completed,
    computedProgress,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function mapMeetingParticipantRow(
  row: Record<string, unknown>,
  staffById: Map<string, StaffMember>
): MeetingParticipant {
  const staffId = String(row.staff_id);
  const staff = staffById.get(staffId);
  return {
    id: String(row.id),
    meetingId: String(row.meeting_id),
    staffId,
    staffName: staff?.fullName ?? 'Unknown',
    department: staff?.department,
    jobTitle: staff?.jobTitle,
    rsvpStatus: String(row.rsvp_status) as MeetingParticipant['rsvpStatus'],
    attendanceStatus: String(row.attendance_status) as MeetingParticipant['attendanceStatus'],
    respondedAt: row.responded_at ? String(row.responded_at) : null,
  };
}

export function mapMeetingRow(
  row: Record<string, unknown>,
  staffById: Map<string, StaffMember>,
  participants: MeetingParticipant[]
): Meeting {
  const organizerId = String(row.organizer_id);
  return {
    id: String(row.id),
    title: String(row.title),
    department: String(row.department) as InzanDepartment,
    organizerId,
    organizerName: staffById.get(organizerId)?.fullName ?? 'Unknown',
    scheduledAt: String(row.scheduled_at),
    durationMinutes: Number(row.duration_minutes ?? 45),
    location: String(row.location ?? ''),
    meetUrl: String(row.meet_url ?? ''),
    status: String(row.status) as MeetingStatus,
    agenda: safeJsonParse<MeetingAgendaItem[]>(String(row.agenda_json ?? '[]'), []),
    prepDocs: safeJsonParse<MeetingPrepDoc[]>(String(row.prep_docs_json ?? '[]'), []),
    minutesSummary: String(row.minutes_summary ?? ''),
    decisions: safeJsonParse<string[]>(String(row.decisions_json ?? '[]'), []),
    actionItems: safeJsonParse<MeetingActionItem[]>(String(row.action_items_json ?? '[]'), []),
    participants,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function mapCoordinationRow(
  row: Record<string, unknown>,
  staffById: Map<string, StaffMember>
): CoordinationItem {
  const requesterId = String(row.requester_id);
  const ownerId = row.owner_id ? String(row.owner_id) : null;
  const approverId = row.approver_id ? String(row.approver_id) : null;
  const linkedDocUrl = row.linked_doc_url ? String(row.linked_doc_url) : null;
  const parsedUrl = linkedDocUrl ? parseGoogleResourceUrl(linkedDocUrl) : null;

  return {
    id: String(row.id),
    track: String(row.track) as CoordinationTrack,
    title: String(row.title),
    description: String(row.description ?? ''),
    sourceDepartment: String(row.source_department) as InzanDepartment,
    targetDepartment: String(row.target_department) as InzanDepartment,
    requesterId,
    requesterName: staffById.get(requesterId)?.fullName ?? 'Unknown',
    ownerId,
    ownerName: ownerId ? staffById.get(ownerId)?.fullName ?? 'Unknown' : null,
    approverId,
    approverName: approverId ? staffById.get(approverId)?.fullName ?? 'Unknown' : null,
    status: String(row.status) as CoordinationStatus,
    priority: String(row.priority) as CoordinationItem['priority'],
    dueAt: row.due_at ? String(row.due_at) : null,
    metadata: safeJsonParse<Record<string, string | number | boolean | null>>(
      String(row.metadata_json ?? '{}'),
      {}
    ),
    linkedDocUrl,
    linkedDocEmbedUrl: parsedUrl?.valid ? parsedUrl.embedUrl : null,
    linkedTaskId: row.linked_task_id ? String(row.linked_task_id) : null,
    approvalStatus: String(row.approval_status ?? 'not_required') as ApprovalStatus,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function mapNotificationRow(
  row: Record<string, unknown>,
  staffById: Map<string, StaffMember>
): NotificationItem {
  const actorId = row.actor_id ? String(row.actor_id) : null;
  return {
    id: String(row.id),
    recipientId: String(row.recipient_id),
    actorId,
    actorName: actorId ? staffById.get(actorId)?.fullName ?? null : null,
    type: String(row.type) as NotificationType,
    severity: String(row.severity) as NotificationSeverity,
    title: String(row.title),
    message: String(row.message),
    entityType: row.entity_type ? String(row.entity_type) : null,
    entityId: row.entity_id ? String(row.entity_id) : null,
    actionUrl: row.action_url ? String(row.action_url) : null,
    isRead: Number(row.is_read) === 1,
    emailStatus: String(row.email_status ?? 'skipped') as NotificationItem['emailStatus'],
    createdAt: String(row.created_at),
  };
}

export function mapActivityRow(row: Record<string, unknown>): ActivityLog {
  return {
    id: String(row.id),
    entityType: String(row.entity_type),
    entityId: String(row.entity_id),
    actorId: row.actor_id ? String(row.actor_id) : null,
    actorName: String(row.actor_name),
    action: String(row.action),
    details: safeJsonParse<Record<string, unknown>>(String(row.details_json ?? '{}'), {}),
    createdAt: String(row.created_at),
  };
}

export async function loadWorkspaceSettings(env: Env): Promise<AppSettings> {
  const row = await env.DB.prepare("SELECT value_json FROM app_settings WHERE key = 'workspace' LIMIT 1").first<{
    value_json: string;
  }>();
  const parsed = safeJsonParse<Partial<AppSettings>>(row?.value_json, {});
  const emailProviderName = getConfiguredEmailProvider(env);
  return {
    companyName: parsed.companyName || 'INZAN Athletics',
    googleClientId: parsed.googleClientId || '',
    googleApiKey: parsed.googleApiKey || '',
    driveRootFolderUrl: parsed.driveRootFolderUrl || '',
    escalationQ1Hours: Number(parsed.escalationQ1Hours ?? 2),
    escalationQ2Hours: Number(parsed.escalationQ2Hours ?? 24),
    approvalSlaHours: Number(parsed.approvalSlaHours ?? 24),
    emailProviderConfigured: emailProviderName !== 'none',
    emailProviderName,
  };
}
