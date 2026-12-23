import type {
  AppSettings,
  ApprovalRequest,
  ChecklistRun,
  ChecklistTemplate,
  CoordinationItem,
  CrmMemberMatch,
  DashboardSummary,
  DocumentRecord,
  DrilldownKind,
  DrilldownResponse,
  DriveSyncStatus,
  DriveVaultItem,
  ExecutiveBriefRecord,
  IncidentLog,
  LoyaltyActionSpec,
  LoyaltyLedgerEntry,
  LoyaltyProgramMetrics,
  MasterDashboardPayload,
  Meeting,
  Milestone,
  MonthlyTargets,
  NotificationItem,
  OpenCase,
  PhotoProof,
  StaffMember,
  TaskItem,
  UnifiedSearchResult,
  WeeklyPlan,
} from '@shared/types';
import type { InzanDepartment } from '@shared/inzanOrg';
import type { WorkspaceFormSchema } from '@shared/g8WorkspaceCatalog';
import type { LiveActivityItem, PresenceRecord } from '@shared/presence';
import { auth } from './firebase';

const DEV_EMAIL_STORAGE_KEY = 'inzan_ops_dev_email';

export function getStoredDevEmail(): string | null {
  try {
    return localStorage.getItem(DEV_EMAIL_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredDevEmail(email: string | null): void {
  try {
    if (email) localStorage.setItem(DEV_EMAIL_STORAGE_KEY, email);
    else localStorage.removeItem(DEV_EMAIL_STORAGE_KEY);
  } catch {
    // ignore storage failures
  }
}

export class ApiRequestError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  const fbUser = auth.currentUser;
  if (fbUser) {
    const token = await fbUser.getIdToken();
    headers.Authorization = `Bearer ${token}`;
  } else {
    const devEmail = getStoredDevEmail();
    if (devEmail) {
      headers['x-dev-user-email'] = devEmail;
    }
  }
  return headers;
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const authHeaders = await getAuthHeaders();
  const headers: Record<string, string> = {
    ...authHeaders,
    ...(init.headers as Record<string, string> | undefined),
  };
  if (init.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(path, { ...init, headers });
  const payload = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      (payload && typeof payload.error === 'string' && payload.error) ||
      `Request failed (${res.status})`;
    throw new ApiRequestError(res.status, message);
  }
  return payload as T;
}

export interface AuthModeResponse {
  devMode: boolean;
  firebaseProjectId: string;
  devUsers: Array<{
    id: string;
    email: string;
    fullName: string;
    department: StaffMember['department'];
    jobTitle: StaffMember['jobTitle'];
    roleLevel: StaffMember['roleLevel'];
  }>;
}

export interface MeResponse {
  user: StaffMember;
  isDevMode: boolean;
  unreadNotifications: number;
  pendingMyApprovals: number;
}

export const api = {
  getAuthMode: () => apiFetch<AuthModeResponse>('/api/auth/mode'),
  getMe: () => apiFetch<MeResponse>('/api/me'),
  getDashboard: () => apiFetch<DashboardSummary>('/api/dashboard'),

  getStaff: () => apiFetch<{ staff: StaffMember[] }>('/api/staff'),
  createStaff: (data: { email: string; fullName: string; jobTitle: string }) =>
    apiFetch<{ staff: StaffMember }>('/api/staff', { method: 'POST', body: JSON.stringify(data) }),
  updateStaff: (id: string, data: { fullName?: string; jobTitle?: string; active?: boolean }) =>
    apiFetch<{ staff: StaffMember }>(`/api/staff/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  getDocuments: (params?: { category?: string; department?: string; approvalStatus?: string; q?: string }) => {
    const qs = new URLSearchParams();
    if (params?.category) qs.set('category', params.category);
    if (params?.department) qs.set('department', params.department);
    if (params?.approvalStatus) qs.set('approvalStatus', params.approvalStatus);
    if (params?.q) qs.set('q', params.q);
    return apiFetch<{ documents: DocumentRecord[] }>(`/api/documents?${qs.toString()}`);
  },
  createDocument: (data: {
    title: string;
    category: string;
    department: string;
    description: string;
    externalUrl: string;
    approverId?: string | null;
    submitForApproval?: boolean;
    submissionNote?: string;
    tags?: string[];
  }) => apiFetch<{ document: DocumentRecord; approvalRequestId: string | null }>('/api/documents', {
    method: 'POST',
    body: JSON.stringify(data),
  }),
  updateDocument: (id: string, data: Record<string, unknown>) =>
    apiFetch<{ document: DocumentRecord }>(`/api/documents/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  submitDocumentApproval: (id: string, data: { approverId?: string; submissionNote?: string; priority?: string }) =>
    apiFetch<{ document: DocumentRecord; approvalRequestId: string }>(
      `/api/documents/${encodeURIComponent(id)}/submit`,
      { method: 'POST', body: JSON.stringify(data) }
    ),
  deleteDocument: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/documents/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getApprovals: (params?: { scope?: string; status?: string }) => {
    const qs = new URLSearchParams();
    if (params?.scope) qs.set('scope', params.scope);
    if (params?.status) qs.set('status', params.status);
    return apiFetch<{ approvals: ApprovalRequest[] }>(`/api/approvals?${qs.toString()}`);
  },
  decideApproval: (id: string, data: { decision: 'approved' | 'changes_requested' | 'rejected'; decisionNote: string }) =>
    apiFetch<{ approval: ApprovalRequest }>(`/api/approvals/${encodeURIComponent(id)}/decide`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  getTasks: (params?: {
    quadrant?: string;
    status?: string;
    department?: string;
    ownerId?: string;
    delegatedById?: string;
    milestoneId?: string;
    q?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params?.quadrant) qs.set('quadrant', params.quadrant);
    if (params?.status) qs.set('status', params.status);
    if (params?.department) qs.set('department', params.department);
    if (params?.ownerId) qs.set('ownerId', params.ownerId);
    if (params?.delegatedById) qs.set('delegatedById', params.delegatedById);
    if (params?.milestoneId) qs.set('milestoneId', params.milestoneId);
    if (params?.q) qs.set('q', params.q);
    return apiFetch<{ tasks: TaskItem[] }>(`/api/tasks?${qs.toString()}`);
  },
  createTask: (data: Record<string, unknown>) =>
    apiFetch<{ task: TaskItem }>('/api/tasks', { method: 'POST', body: JSON.stringify(data) }),
  updateTask: (id: string, data: Record<string, unknown>) =>
    apiFetch<{ task: TaskItem }>(`/api/tasks/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  delegateTask: (id: string, data: { ownerId: string; delegationNote?: string; deadlineAt?: string | null }) =>
    apiFetch<{ task: TaskItem }>(`/api/tasks/${encodeURIComponent(id)}/delegate`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  respondDelegation: (id: string, data: { response: 'accepted' | 'clarification_needed'; note?: string }) =>
    apiFetch<{ task: TaskItem }>(`/api/tasks/${encodeURIComponent(id)}/delegation-response`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  submitTaskApproval: (id: string, data: { approverId?: string; submissionNote?: string }) =>
    apiFetch<{ task: TaskItem; approvalRequestId: string }>(
      `/api/tasks/${encodeURIComponent(id)}/submit-approval`,
      { method: 'POST', body: JSON.stringify(data) }
    ),
  deleteTask: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/tasks/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getMilestones: (params?: { department?: string; status?: string }) => {
    const qs = new URLSearchParams();
    if (params?.department) qs.set('department', params.department);
    if (params?.status) qs.set('status', params.status);
    return apiFetch<{ milestones: Milestone[] }>(`/api/milestones?${qs.toString()}`);
  },
  createMilestone: (data: Record<string, unknown>) =>
    apiFetch<{ milestone: Milestone }>('/api/milestones', { method: 'POST', body: JSON.stringify(data) }),
  updateMilestone: (id: string, data: Record<string, unknown>) =>
    apiFetch<{ milestone: Milestone }>(`/api/milestones/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  deleteMilestone: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/milestones/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getMeetings: (params?: { department?: string; status?: string }) => {
    const qs = new URLSearchParams();
    if (params?.department) qs.set('department', params.department);
    if (params?.status) qs.set('status', params.status);
    return apiFetch<{ meetings: Meeting[] }>(`/api/meetings?${qs.toString()}`);
  },
  createMeeting: (data: Record<string, unknown>) =>
    apiFetch<{ meeting: Meeting }>('/api/meetings', { method: 'POST', body: JSON.stringify(data) }),
  updateMeeting: (id: string, data: Record<string, unknown>) =>
    apiFetch<{ meeting: Meeting }>(`/api/meetings/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  rsvpMeeting: (id: string, rsvpStatus: 'confirmed' | 'tentative' | 'declined' | 'pending') =>
    apiFetch<{ meeting: Meeting }>(`/api/meetings/${encodeURIComponent(id)}/rsvp`, {
      method: 'POST',
      body: JSON.stringify({ rsvpStatus }),
    }),
  updateMeetingAttendance: (
    id: string,
    records: Array<{ staffId: string; attendanceStatus: string }>
  ) =>
    apiFetch<{ meeting: Meeting }>(`/api/meetings/${encodeURIComponent(id)}/attendance`, {
      method: 'POST',
      body: JSON.stringify({ records }),
    }),
  spawnMeetingTasks: (id: string) =>
    apiFetch<{ meeting: Meeting; createdTaskIds: string[] }>(
      `/api/meetings/${encodeURIComponent(id)}/spawn-tasks`,
      { method: 'POST' }
    ),

  getCoordination: (params?: { track?: string; department?: string; status?: string }) => {
    const qs = new URLSearchParams();
    if (params?.track) qs.set('track', params.track);
    if (params?.department) qs.set('department', params.department);
    if (params?.status) qs.set('status', params.status);
    return apiFetch<{ items: CoordinationItem[] }>(`/api/coordination?${qs.toString()}`);
  },
  createCoordination: (data: Record<string, unknown>) =>
    apiFetch<{ item: CoordinationItem }>('/api/coordination', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateCoordination: (id: string, data: Record<string, unknown>) =>
    apiFetch<{ item: CoordinationItem }>(`/api/coordination/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  createTaskFromCoordination: (id: string, data: { ownerId?: string; quadrant?: string }) =>
    apiFetch<{ item: CoordinationItem; taskId: string }>(
      `/api/coordination/${encodeURIComponent(id)}/create-task`,
      { method: 'POST', body: JSON.stringify(data) }
    ),
  deleteCoordination: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/coordination/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getNotifications: () => apiFetch<{ notifications: NotificationItem[] }>('/api/notifications'),
  markNotificationRead: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/notifications/${encodeURIComponent(id)}/read`, { method: 'POST' }),
  markAllNotificationsRead: () =>
    apiFetch<{ ok: boolean }>('/api/notifications/read-all', { method: 'POST' }),
  runEscalationsNow: () =>
    apiFetch<{ taskEscalations: number; approvalEscalations: number; checkedAt: string }>(
      '/api/admin/run-escalations',
      { method: 'POST' }
    ),

  getSettings: () => apiFetch<{ settings: AppSettings }>('/api/settings'),
  updateSettings: (data: Partial<AppSettings>) =>
    apiFetch<{ settings: AppSettings }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  seedStarterTemplates: () =>
    apiFetch<{ ok: boolean; inserted: number }>('/api/admin/seed-templates', { method: 'POST' }),

  sendPresenceHeartbeat: (data: { activeView: string; entityTitle?: string; logOpen?: boolean }) =>
    apiFetch<{ ok: boolean; lastSeenAt: string }>('/api/presence/heartbeat', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  getLivePresence: () =>
    apiFetch<{
      activeStaff: PresenceRecord[];
      recentActivity: LiveActivityItem[];
      serverTime: string;
    }>('/api/presence/live'),

  getMasterDashboard: (month?: string, refresh?: boolean) => {
    const qs = new URLSearchParams();
    if (month) qs.set('month', month);
    if (refresh) qs.set('refresh', '1');
    const s = qs.toString();
    return apiFetch<MasterDashboardPayload>(`/api/master-dashboard${s ? `?${s}` : ''}`);
  },
  getMasterDrilldown: (params: { month?: string; kind: DrilldownKind; key?: string }) => {
    const qs = new URLSearchParams();
    if (params.month) qs.set('month', params.month);
    qs.set('kind', params.kind);
    if (params.key) qs.set('key', params.key);
    return apiFetch<DrilldownResponse>(`/api/master-dashboard/drilldown?${qs.toString()}`);
  },
  searchCrmMembers: (q: string) =>
    apiFetch<{ members: CrmMemberMatch[] }>(
      `/api/crm/members/search?q=${encodeURIComponent(q)}`
    ),
  getLoyaltyOverview: () =>
    apiFetch<{
      loyalty: LoyaltyProgramMetrics;
      actions: LoyaltyActionSpec[];
      recentAwards: LoyaltyLedgerEntry[];
    }>('/api/loyalty/overview'),
  awardLoyaltyPoints: (data: {
    memberId: string;
    memberName?: string;
    actionKey: string;
    note?: string;
  }) =>
    apiFetch<{ ok: boolean; id: string; points: number; newBalance: number }>('/api/loyalty/award', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  syncLoyaltyCrm: () =>
    apiFetch<{ ok: boolean; monthKey: string; creditsApplied: number; walletsUpdated: number }>(
      '/api/loyalty/sync-crm',
      { method: 'POST' }
    ),
  getExecutiveBrief: () => apiFetch<{ brief: ExecutiveBriefRecord }>('/api/executive-brief/latest'),
  sendExecutiveBrief: () =>
    apiFetch<{ brief: ExecutiveBriefRecord }>('/api/executive-brief/send', { method: 'POST' }),
  runRenewalSweep: () =>
    apiFetch<{
      sweep: {
        scannedActive: number;
        candidatesFound: number;
        tasksCreated: number;
        skippedExisting: number;
        buckets: { d1: number; d7: number; d14: number; d30: number };
      };
    }>('/api/renewals/run-sweep', { method: 'POST' }),
  updateMonthlyTargets: (data: Partial<MonthlyTargets> & { monthKey?: string }) =>
    apiFetch<{ targets: MonthlyTargets }>('/api/master-dashboard/targets', {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  unifiedSearch: (q: string) =>
    apiFetch<{ results: UnifiedSearchResult[] }>(
      `/api/search/unified?q=${encodeURIComponent(q)}`
    ),

  getWeeklyPlans: (params?: { weekStart?: string; department?: string }) => {
    const qs = new URLSearchParams();
    if (params?.weekStart) qs.set('weekStart', params.weekStart);
    if (params?.department) qs.set('department', params.department);
    const s = qs.toString();
    return apiFetch<{ weekStart: string; plans: WeeklyPlan[] }>(`/api/weekly-plans${s ? `?${s}` : ''}`);
  },
  createWeeklyPlan: (data: Record<string, unknown>) =>
    apiFetch<{ plan: WeeklyPlan }>('/api/weekly-plans', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateWeeklyPlan: (id: string, data: Record<string, unknown>) =>
    apiFetch<{ plan: WeeklyPlan }>(`/api/weekly-plans/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  deleteWeeklyPlan: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/weekly-plans/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getIncidents: (params?: { status?: string; severity?: string }) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.severity) qs.set('severity', params.severity);
    const s = qs.toString();
    return apiFetch<{ incidents: IncidentLog[] }>(`/api/incidents${s ? `?${s}` : ''}`);
  },
  createIncident: (data: Record<string, unknown>) =>
    apiFetch<{ incident: IncidentLog; spawnedTaskId?: string | null }>('/api/incidents', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  escalateIncidentToTask: (id: string) =>
    apiFetch<{ ok: boolean; taskId: string }>(`/api/incidents/${encodeURIComponent(id)}/escalate-task`, {
      method: 'POST',
    }),
  updateIncident: (id: string, data: Record<string, unknown>) =>
    apiFetch<{ incident: IncidentLog }>(`/api/incidents/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  deleteIncident: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/incidents/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getCases: (params?: { caseType?: string; status?: string }) => {
    const qs = new URLSearchParams();
    if (params?.caseType) qs.set('caseType', params.caseType);
    if (params?.status) qs.set('status', params.status);
    const s = qs.toString();
    return apiFetch<{ cases: OpenCase[] }>(`/api/cases${s ? `?${s}` : ''}`);
  },
  createCase: (data: Record<string, unknown>) =>
    apiFetch<{ caseItem: OpenCase; approvalId?: string | null }>('/api/cases', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateCase: (id: string, data: Record<string, unknown>) =>
    apiFetch<{ caseItem: OpenCase }>(`/api/cases/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  deleteCase: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/cases/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getChecklists: (date?: string) =>
    apiFetch<{
      runDate: string;
      templates: ChecklistTemplate[];
      runs: ChecklistRun[];
    }>(`/api/checklists${date ? `?date=${encodeURIComponent(date)}` : ''}`),
  createChecklistTemplate: (data: Record<string, unknown>) =>
    apiFetch<{ template: ChecklistTemplate }>('/api/checklists/templates', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  saveChecklistRun: (data: {
    templateId: string;
    runDate?: string;
    shift?: string;
    completedItemIds: string[];
    notes?: string;
  }) =>
    apiFetch<{ run: ChecklistRun }>('/api/checklists/runs', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  getDriveVault: (params?: { department?: string; pillar?: string; q?: string; pinned?: boolean }) => {
    const qs = new URLSearchParams();
    if (params?.department && params.department !== 'all') qs.set('department', params.department);
    if (params?.pillar && params.pillar !== 'all') qs.set('pillar', params.pillar);
    if (params?.q) qs.set('q', params.q);
    if (params?.pinned) qs.set('pinned', 'true');
    const s = qs.toString();
    return apiFetch<{
      items: DriveVaultItem[];
      pinnedItems: DriveVaultItem[];
      departmentCounts: Record<string, number>;
      pillarCounts: Record<string, number>;
      planCompliance: Array<{
        department: InzanDepartment;
        planFileName: string | null;
        webViewLink: string | null;
        modifiedTime: string | null;
        updatedThisMonth: boolean;
      }>;
      status: DriveSyncStatus;
    }>(`/api/drive/vault${s ? `?${s}` : ''}`);
  },
  triggerDriveSync: () =>
    apiFetch<{ configured: boolean; mode: string; syncedCount: number; error?: string }>(
      '/api/drive/sync',
      { method: 'POST' }
    ),
  getContextualDriveSops: (context: string) =>
    apiFetch<{ items: DriveVaultItem[] }>(
      `/api/drive/contextual?context=${encodeURIComponent(context)}`
    ),
  uploadPhotoProof: (data: {
    entityType: PhotoProof['entityType'];
    entityId: string;
    caption?: string;
    mimeType?: string;
    dataUrl: string;
  }) =>
    apiFetch<{ proof: PhotoProof }>('/api/proofs', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  deletePhotoProof: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/proofs/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Native 8-Department G8 Workspace APIs (zero embeds)
  getWorkspaceOverview: () =>
    apiFetch<{
      departments: Array<{
        department: InzanDepartment;
        restricted: boolean;
        datasetsCount: number;
        docsCount: number;
        formsCount: number;
        submissionsCount: number;
      }>;
    }>('/api/workspace/overview'),

  getWorkspaceDepartment: (dept: InzanDepartment) =>
    apiFetch<{
      department: InzanDepartment;
      datasets: Array<{
        datasetKey: string;
        department: string;
        title: string;
        sourceFile: string;
        category: string;
        columns: string[];
        summary: Record<string, unknown>;
        updatedAt: string;
      }>;
      docs: Array<{
        docKey: string;
        department: string;
        pillar: string;
        title: string;
        sourceFile: string;
        summary: string;
        updatedAt: string;
      }>;
      forms: WorkspaceFormSchema[];
      submissions: Array<{
        id: string;
        department: string;
        formKey: string;
        formTitle: string;
        recordDate: string;
        subjectName: string;
        status: string;
        score: number | null;
        amountEgp: number;
        payload: Record<string, unknown>;
        submittedById: string;
        submittedByName: string;
        createdAt: string;
        updatedAt: string;
      }>;
    }>(`/api/workspace/department/${encodeURIComponent(dept)}`),

  getWorkspaceDataset: (datasetKey: string) =>
    apiFetch<{
      dataset: {
        datasetKey: string;
        department: InzanDepartment;
        title: string;
        sourceFile: string;
        category: string;
        columns: string[];
        rows: Array<Record<string, string>>;
        summary: Record<string, unknown>;
        updatedAt: string;
      };
    }>(`/api/workspace/datasets/${encodeURIComponent(datasetKey)}`),

  updateWorkspaceDataset: (
    datasetKey: string,
    data: { rows?: Array<Record<string, string>>; addRow?: Record<string, string> }
  ) =>
    apiFetch<{ ok: boolean; rowCount: number; updatedAt: string }>(
      `/api/workspace/datasets/${encodeURIComponent(datasetKey)}`,
      { method: 'PUT', body: JSON.stringify(data) }
    ),

  getWorkspaceDoc: (docKey: string) =>
    apiFetch<{
      doc: {
        docKey: string;
        department: InzanDepartment;
        pillar: string;
        title: string;
        sourceFile: string;
        summary: string;
        sections: Array<{
          title: string;
          summary?: string;
          bullets?: string[];
          table?: { headers: string[]; rows: string[][] };
        }>;
        updatedAt: string;
      };
    }>(`/api/workspace/docs/${encodeURIComponent(docKey)}`),

  searchWorkspace: (q: string) =>
    apiFetch<{
      docs: Array<{
        docKey: string;
        department: string;
        pillar: string;
        title: string;
        sourceFile: string;
        summary: string;
      }>;
      datasets: Array<{
        datasetKey: string;
        department: string;
        title: string;
        sourceFile: string;
        category: string;
      }>;
    }>(`/api/workspace/search?q=${encodeURIComponent(q)}`),

  submitWorkspaceForm: (data: {
    formKey: string;
    department?: InzanDepartment;
    recordDate?: string;
    subjectName?: string;
    payload: Record<string, unknown>;
  }) => apiFetch<{ submission: any }>('/api/workspace/forms', { method: 'POST', body: JSON.stringify(data) }),

  deleteWorkspaceFormSubmission: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/workspace/forms/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getOpsWorkspaceState: () =>
    apiFetch<{
      seeded: boolean;
      state: Record<string, unknown> | null;
      version: number;
      updatedAt: string | null;
      updatedBy: string | null;
      crmStaff: Array<{
        uid: string;
        name: string;
        email: string;
        role: string;
        jobTitle: string | null;
        department: string | null;
        staffId: string | null;
        coachId: string | null;
        phone: string | null;
      }>;
      driveDocs: Array<{
        id: string;
        title: string;
        category: string;
        department: string;
        externalUrl: string;
        sensitivity?: string;
        source?: 'drive' | 'd1';
      }>;
      liveDocs: Array<{
        id: string;
        title: string;
        category: string;
        department: string;
        externalUrl: string;
      }>;
    }>('/api/ops-os/state'),

  saveOpsWorkspaceState: async (state: unknown, expectedVersion?: number): Promise<{
    ok: boolean;
    conflict?: boolean;
    version: number;
    updatedAt?: string;
    updatedBy?: string;
    state?: Record<string, unknown> | null;
  }> => {
    const authHeaders = await getAuthHeaders();
    const res = await fetch('/api/ops-os/state', {
      method: 'PUT',
      headers: {
        ...authHeaders,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ state, expectedVersion }),
    });
    const payload = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (res.status === 409 && payload) {
      return {
        ok: false,
        conflict: true,
        version: Number(payload.version) || 0,
        state: (payload.state as Record<string, unknown> | null) ?? null,
      };
    }
    if (!res.ok) {
      const msg = (payload && typeof payload.error === 'string' && payload.error) || `Save failed (${res.status})`;
      throw new ApiRequestError(res.status, msg);
    }
    return {
      ok: true,
      version: Number(payload?.version) || 1,
      updatedAt: typeof payload?.updatedAt === 'string' ? payload.updatedAt : undefined,
      updatedBy: typeof payload?.updatedBy === 'string' ? payload.updatedBy : undefined,
    };
  },
};
