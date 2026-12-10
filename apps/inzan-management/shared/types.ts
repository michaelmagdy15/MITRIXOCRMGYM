import type { InzanDepartment, InzanJobTitle, RoleLevel } from './inzanOrg';
import type { Quadrant } from './eisenhower';

export type DocumentCategory =
  | 'systems_processes'
  | 'commons'
  | 'manuals'
  | 'plans'
  | 'reviews'
  | 'reports';

export type DocumentSourceType =
  | 'google_doc'
  | 'google_sheet'
  | 'google_slide'
  | 'google_form'
  | 'google_drive_file'
  | 'google_drive_folder'
  | 'pdf'
  | 'link';

export type ApprovalStatus =
  | 'not_required'
  | 'draft'
  | 'pending'
  | 'approved'
  | 'changes_requested'
  | 'rejected';

export type ApprovalDecisionStatus = 'pending' | 'approved' | 'changes_requested' | 'rejected';

export type MilestoneStatus = 'on_track' | 'at_risk' | 'delayed' | 'completed';

export type TaskStatus = 'backlog' | 'in_progress' | 'in_review' | 'blocked' | 'completed';

export type DelegationStatus =
  | 'none'
  | 'pending_acceptance'
  | 'accepted'
  | 'clarification_needed';

export type MeetingStatus = 'scheduled' | 'in_progress' | 'completed' | 'cancelled';

export type RsvpStatus = 'pending' | 'confirmed' | 'tentative' | 'declined';

export type AttendanceStatus = 'pending' | 'present' | 'late' | 'absent' | 'excused';

export type CoordinationTrack = 'workflow' | 'social_media' | 'bookings' | 'finance_ops';

export type CoordinationStatus =
  | 'requested'
  | 'in_progress'
  | 'needs_approval'
  | 'approved'
  | 'scheduled'
  | 'completed'
  | 'rejected';

export type NotificationType =
  | 'task_assigned'
  | 'task_delegated'
  | 'delegation_response'
  | 'approval_requested'
  | 'approval_decided'
  | 'escalation'
  | 'meeting_invite'
  | 'coordination_handoff'
  | 'system';

export type NotificationSeverity = 'info' | 'medium' | 'high' | 'critical';

export interface StaffMember {
  id: string;
  firebaseUid: string | null;
  email: string;
  fullName: string;
  department: InzanDepartment;
  jobTitle: InzanJobTitle;
  supervisorTitle: InzanJobTitle | null;
  roleLevel: RoleLevel;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentRecord {
  id: string;
  title: string;
  category: DocumentCategory;
  department: InzanDepartment;
  description: string;
  sourceType: DocumentSourceType;
  externalUrl: string;
  embedUrl: string | null;
  googleFileId: string | null;
  version: number;
  ownerId: string;
  ownerName?: string;
  approverId: string | null;
  approverName?: string | null;
  approvalStatus: ApprovalStatus;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ApprovalRequest {
  id: string;
  entityType: 'document' | 'task' | 'coordination';
  entityId: string;
  entityTitle: string;
  department: InzanDepartment;
  requesterId: string;
  requesterName?: string;
  approverId: string;
  approverName?: string;
  status: ApprovalDecisionStatus;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  submissionNote: string;
  decisionNote: string;
  slaDueAt: string | null;
  escalatedAt: string | null;
  createdAt: string;
  decidedAt: string | null;
  externalUrl?: string | null;
  embedUrl?: string | null;
}

export interface Milestone {
  id: string;
  title: string;
  description: string;
  department: InzanDepartment;
  ownerId: string;
  ownerName?: string;
  linkedDocumentId: string | null;
  linkedDocumentTitle?: string | null;
  linkedDocumentUrl?: string | null;
  targetDate: string;
  status: MilestoneStatus;
  manualProgress: number | null;
  totalTasks: number;
  completedTasks: number;
  computedProgress: number;
  createdAt: string;
  updatedAt: string;
}

export interface TaskChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

export interface TaskItem {
  id: string;
  title: string;
  description: string;
  department: InzanDepartment;
  isUrgent: boolean;
  isImportant: boolean;
  quadrant: Quadrant;
  status: TaskStatus;
  ownerId: string;
  ownerName?: string;
  delegatedById: string | null;
  delegatedByName?: string | null;
  delegationStatus: DelegationStatus;
  delegationNote: string;
  reviewerId: string | null;
  reviewerName?: string | null;
  approverId: string | null;
  approverName?: string | null;
  requiresApproval: boolean;
  approvalStatus: ApprovalStatus;
  deadlineAt: string | null;
  milestoneId: string | null;
  milestoneTitle?: string | null;
  sourceMeetingId: string | null;
  sourceCoordinationId: string | null;
  linkedDocUrl: string | null;
  linkedDocEmbedUrl?: string | null;
  checklist: TaskChecklistItem[];
  progress: number;
  escalatedLevel: number;
  lastEscalatedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MeetingAgendaItem {
  id: string;
  topic: string;
  ownerName: string;
  durationMin: number;
  done: boolean;
}

export interface MeetingPrepDoc {
  title: string;
  url: string;
  sourceType: DocumentSourceType;
  embedUrl: string | null;
}

export interface MeetingActionItem {
  id: string;
  title: string;
  assigneeId: string;
  assigneeName?: string;
  department: InzanDepartment;
  deadlineAt: string | null;
  quadrant: Quadrant;
  convertedTaskId: string | null;
}

export interface MeetingParticipant {
  id: string;
  meetingId: string;
  staffId: string;
  staffName?: string;
  department?: InzanDepartment;
  jobTitle?: InzanJobTitle;
  rsvpStatus: RsvpStatus;
  attendanceStatus: AttendanceStatus;
  respondedAt: string | null;
}

export interface Meeting {
  id: string;
  title: string;
  department: InzanDepartment;
  organizerId: string;
  organizerName?: string;
  scheduledAt: string;
  durationMinutes: number;
  location: string;
  meetUrl: string;
  status: MeetingStatus;
  agenda: MeetingAgendaItem[];
  prepDocs: MeetingPrepDoc[];
  minutesSummary: string;
  decisions: string[];
  actionItems: MeetingActionItem[];
  participants: MeetingParticipant[];
  createdAt: string;
  updatedAt: string;
}

export interface CoordinationItem {
  id: string;
  track: CoordinationTrack;
  title: string;
  description: string;
  sourceDepartment: InzanDepartment;
  targetDepartment: InzanDepartment;
  requesterId: string;
  requesterName?: string;
  ownerId: string | null;
  ownerName?: string | null;
  approverId: string | null;
  approverName?: string | null;
  status: CoordinationStatus;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  dueAt: string | null;
  metadata: Record<string, string | number | boolean | null>;
  linkedDocUrl: string | null;
  linkedDocEmbedUrl?: string | null;
  linkedTaskId: string | null;
  approvalStatus: ApprovalStatus;
  createdAt: string;
  updatedAt: string;
}

export interface NotificationItem {
  id: string;
  recipientId: string;
  actorId: string | null;
  actorName?: string | null;
  type: NotificationType;
  severity: NotificationSeverity;
  title: string;
  message: string;
  entityType: string | null;
  entityId: string | null;
  actionUrl: string | null;
  isRead: boolean;
  emailStatus: 'pending' | 'sent' | 'skipped' | 'failed';
  createdAt: string;
}

export interface ActivityLog {
  id: string;
  entityType: string;
  entityId: string;
  actorId: string | null;
  actorName: string;
  action: string;
  details: Record<string, unknown>;
  createdAt: string;
}

export interface AppSettings {
  companyName: string;
  googleClientId: string;
  googleApiKey: string;
  driveRootFolderUrl: string;
  escalationQ1Hours: number;
  escalationQ2Hours: number;
  approvalSlaHours: number;
  emailProviderConfigured: boolean;
  emailProviderName: 'resend' | 'brevo' | 'none';
}

export interface ProductivityBalance {
  Q1: number;
  Q2: number;
  Q3: number;
  Q4: number;
  totalActive: number;
  q1Pct: number;
  q2Pct: number;
  q3Pct: number;
  q4Pct: number;
  healthMode: 'strategic_execution' | 'balanced' | 'firefighting_alert' | 'empty';
  healthNote: string;
}

export interface DepartmentHealthRow {
  department: InzanDepartment;
  openTasks: number;
  q1Urgent: number;
  overdueTasks: number;
  pendingApprovals: number;
  activeMilestones: number;
}

export interface DashboardSummary {
  kpis: {
    openTasks: number;
    q1UrgentTasks: number;
    overdueTasks: number;
    pendingApprovals: number;
    pendingMyApprovals: number;
    delegatedPendingAcceptance: number;
    activeMilestones: number;
    upcomingMeetings: number;
    openCoordination: number;
    unreadNotifications: number;
  };
  productivityBalance: ProductivityBalance;
  departmentHealth: DepartmentHealthRow[];
  myQ1Tasks: TaskItem[];
  myPendingApprovals: ApprovalRequest[];
  myDelegationsToConfirm: TaskItem[];
  upcomingMeetings: Meeting[];
  activeMilestones: Milestone[];
  recentActivity: ActivityLog[];
}

export interface RevenueBreakdownSlice {
  key: string;
  label: string;
  amount: number;
  count: number;
  pct: number;
  color: string;
}

export interface LeaderboardEntry {
  id: string;
  name: string;
  subtitle?: string;
  revenue: number;
  dealsOrSessions: number;
  secondaryMetric?: number;
  score: number;
}

export interface ZoneLeaderboardEntry {
  zone: string;
  utilizationCount: number;
  revenue: number;
  sharePct: number;
}

export interface LockerIssueSummary {
  id: string;
  lockerNumber: string;
  groupName: string;
  status: string;
  hardwareStatus: string;
  isOnline: boolean;
}

export interface MonthlyTargets {
  monthKey: string;
  totalRevenueTarget: number;
  salesRevenueTarget: number;
  fitnessRevenueTarget: number;
  acquisitionsTarget: number;
  renewalsTarget: number;
  activeMembersTarget: number;
  monthlyCheckinsTarget: number;
  dailyCheckinsTarget: number;
  updatedBy?: string | null;
  updatedAt?: string;
}

export interface WeeklyPlanGoal {
  id: string;
  text: string;
  done: boolean;
  ownerName?: string;
}

export interface WeeklyPlan {
  id: string;
  weekStart: string;
  department: InzanDepartment;
  title: string;
  focusSummary: string;
  goals: WeeklyPlanGoal[];
  ownerId: string;
  ownerName?: string;
  status: 'draft' | 'active' | 'completed' | 'archived';
  linkedDocUrl: string | null;
  progress: number;
  createdAt: string;
  updatedAt: string;
}

export type IncidentSeverity = 'low' | 'medium' | 'high' | 'critical';
export type IncidentStatus = 'open' | 'investigating' | 'resolved' | 'closed';

export interface IncidentLog {
  id: string;
  title: string;
  category: 'facility' | 'safety' | 'equipment' | 'member' | 'staff' | 'security' | 'hygiene' | 'other';
  severity: IncidentSeverity;
  zone: string;
  description: string;
  reportedById: string;
  reportedByName?: string;
  ownerId: string | null;
  ownerName?: string | null;
  status: IncidentStatus;
  resolutionNote: string;
  linkedDocUrl: string | null;
  occurredAt: string;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  proofs?: PhotoProof[];
}

export type OpenCaseType = 'complaint' | 'concern' | 'refund';
export type OpenCaseStatus = 'open' | 'in_progress' | 'awaiting_approval' | 'resolved' | 'closed';

export interface OpenCase {
  id: string;
  caseType: OpenCaseType;
  memberName: string;
  memberId: string;
  memberPhone: string;
  department: InzanDepartment;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  subject: string;
  details: string;
  amountEgp: number;
  status: OpenCaseStatus;
  ownerId: string | null;
  ownerName?: string | null;
  resolutionNote: string;
  openedAt: string;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  proofs?: PhotoProof[];
}

export interface ChecklistTemplateItem {
  id: string;
  label: string;
  critical?: boolean;
}

export interface ChecklistTemplate {
  id: string;
  title: string;
  department: InzanDepartment;
  zone: string;
  frequency: 'daily' | 'shift' | 'weekly' | 'monthly';
  items: ChecklistTemplateItem[];
  sourceDocUrl: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ChecklistRun {
  id: string;
  templateId: string;
  runDate: string;
  shift: string;
  completedItemIds: string[];
  completionPct: number;
  completedById: string | null;
  completedByName?: string | null;
  status: 'in_progress' | 'completed';
  notes: string;
  updatedAt: string;
  proofs?: PhotoProof[];
}

export type DriveSensitivity = 'public_staff' | 'department' | 'executive_only';

export interface DriveVaultItem {
  googleFileId: string;
  name: string;
  mimeType: string;
  department: InzanDepartment;
  pillar: string;
  subfolderPath: string;
  webViewLink: string;
  embedUrl: string | null;
  sizeBytes: number;
  modifiedTime: string;
  ownerEmail: string | null;
  sensitivity: DriveSensitivity;
  pinned: boolean;
  syncedAt: string;
}

export interface DriveSyncStatus {
  rootFolderId: string;
  mode: string;
  lastSyncedAt: string | null;
  itemCount: number;
  lastError: string | null;
  serviceAccountConfigured: boolean;
}

export interface HistoricalMonthTrend {
  monthKey: string;
  label: string;
  totalRevenue: number;
  salesRevenue: number;
  fitnessRevenue: number;
  checkIns: number;
  acquisitions: number;
  renewals: number;
}

export interface LoyaltyActionSpec {
  key: string;
  label: string;
  points: number;
  ownerDepartment: string;
  category: 'acquisition' | 'attendance' | 'service' | 'community';
}

export interface LoyaltyRadarMember {
  memberId: string;
  name: string;
  phone: string;
  currentTier: 'building' | 'regular' | 'resilient' | 'resident';
  nextTier: 'regular' | 'resilient' | 'resident';
  currentPoints: number;
  pointsNeeded: number;
  tenureDays: number;
  daysToTenure: number;
  proximityPct: number;
  whatsappUrl: string | null;
}

export interface LoyaltyLedgerEntry {
  id: string;
  memberId: string;
  memberName: string;
  actionKey: string;
  points: number;
  note: string;
  awardedById: string;
  awardedByName?: string;
  awardedAt: string;
}

export interface LoyaltyProgramMetrics {
  enrolledActiveMembers: number;
  totalPointsIssued: number;
  tiers: {
    resident: number;
    resilient: number;
    regular: number;
    building: number;
  };
  kpis: {
    retentionRatePct: number;
    weeklyAttendanceFreq: number;
    referralRatePct: number;
    serviceUptakePct: number;
  };
  radar: LoyaltyRadarMember[];
  topMembers: Array<{
    memberId: string;
    name: string;
    phone: string;
    points: number;
    tier: 'resident' | 'resilient' | 'regular' | 'building';
  }>;
}

export type DrilldownKind =
  | 'expiring_7d'
  | 'sales_slice'
  | 'fitness_slice'
  | 'sales_rep'
  | 'fitness_coach'
  | 'acquisitions'
  | 'renewals'
  | 'lockers_issues'
  | 'billing_anomalies'
  | 'win_back'
  | 'attendance_drop'
  | 'pt_utilisation';

export interface WinBackMemberItem {
  id: string;
  memberId: string;
  name: string;
  phone: string;
  packageName: string;
  expiryDate: string;
  daysSinceExpiry: number;
  lastVisitDate: string | null;
  coachName: string;
  loyaltyTier: 'resident' | 'resilient' | 'regular' | 'building';
  loyaltyPoints: number;
  whatsappUrl: string | null;
}

export interface AttendanceDropMemberItem {
  id: string;
  memberId: string;
  name: string;
  phone: string;
  packageName: string;
  expiryDate: string;
  coachName: string;
  recentVisits: number;
  priorVisits: number;
  dropPct: number;
  lastVisitDate: string | null;
  daysSinceLastVisit: number | null;
  whatsappUrl: string | null;
}

export interface PtUtilisationAlertItem {
  id: string;
  clientId: string;
  memberId: string;
  name: string;
  phone: string;
  packageName: string;
  coachName: string;
  totalSessions: number;
  sessionsUsed: number;
  sessionsRemaining: number;
  utilisationPct: number;
  expiryDate: string | null;
  daysToExpiry: number | null;
  lastSessionDate: string | null;
  daysSinceLastSession: number;
  alertKind: 'unused_14d' | 'expiring_with_balance' | 'both';
  reason: string;
  whatsappUrl: string | null;
}

export interface RetentionRadarSummary {
  winBackCount: number;
  winBackVipCount: number;
  attendanceDropCount: number;
  avgAttendanceDropPct: number;
  ptAlertsCount: number;
  ptUnused14dCount: number;
  ptExpiringBalanceCount: number;
  ptUnusedSessionsAtRisk: number;
}

export type BillingAnomalyType = 'high_discount' | 'upgrade_full_charge' | 'unapproved_refund';

export interface BillingAnomalyItem {
  id: string;
  paymentId: string;
  type: BillingAnomalyType;
  severity: 'high' | 'medium';
  date: string;
  clientName: string;
  packageName: string;
  amountPaid: number;
  expectedOrOriginalAmount: number;
  discountPct?: number;
  staffName: string;
  reason: string;
}

export interface BillingIntegritySummary {
  totalFlagged: number;
  highDiscountCount: number;
  upgradeFullChargeCount: number;
  unapprovedRefundCount: number;
  totalAtRiskEgp: number;
  items: BillingAnomalyItem[];
}

export interface DrilldownResponse {
  kind: DrilldownKind;
  title: string;
  subtitle: string;
  totalCount: number;
  totalAmountEgp?: number;
  rows: Array<Record<string, unknown>>;
}

export interface CrmMemberMatch {
  id: string;
  memberId: string;
  name: string;
  phone: string;
  status: string;
  packageName: string;
  expiryDate: string;
  points: number;
  loyaltyTier: 'resident' | 'resilient' | 'regular' | 'building';
}

export interface PhotoProof {
  id: string;
  entityType: 'incident' | 'checklist_run' | 'open_case';
  entityId: string;
  caption: string;
  mimeType: string;
  dataUrl: string;
  uploadedById: string;
  uploadedByName?: string;
  createdAt: string;
}

export interface ExecutiveBriefRecord {
  id: string;
  briefDate: string;
  subject: string;
  markdownText: string;
  htmlText: string;
  recipients: string[];
  deliveryStatus: string;
  createdAt: string;
}

export interface FitnessMonthlyPerformance {
  activeTrainers: number;
  ptClients: number;
  ptSessions: number;
  instructors: number;
  classSessions: number;
  classAttendance: number;
  avgClassUtilizationPct: number;
}

export interface MasterDashboardPayload {
  monthKey: string;
  todayIso: string;
  monthElapsedPct: number;
  crmConnected: boolean;
  cachedAt?: string;
  fromCache?: boolean;
  historicalTrends: HistoricalMonthTrend[];
  targets: MonthlyTargets;
  financials: {
    totalMtdRevenue: number;
    previousMonthRevenue: number;
    momDeltaPct: number;
    salesMtdRevenue: number;
    salesMtdCount: number;
    fitnessMtdRevenue: number;
    fitnessMtdCount: number;
    salesBreakdown: RevenueBreakdownSlice[];
    fitnessBreakdown: RevenueBreakdownSlice[];
  };
  memberships: {
    activeMembers: number;
    expiringIn7Days: number;
    frozenMembers: number;
    leadsCount: number;
    acquisitionsCount: number;
    acquisitionsRevenue: number;
    renewalsCount: number;
    renewalsRevenue: number;
    churnRatePct: number;
  };
  fitnessPerformance: FitnessMonthlyPerformance;
  leaderboards: {
    sales: LeaderboardEntry[];
    fitness: LeaderboardEntry[];
    zones: ZoneLeaderboardEntry[];
  };
  checkIns: {
    dailyCount: number;
    monthlyCount: number;
    prevMonthlyCount: number;
    avgVisitsPerActiveMember: number;
    peakHourLabel: string;
    dailyHourlyBins: Array<{ hour: string; count: number }>;
    monthlyDailyTrend: Array<{ day: string; count: number }>;
  };
  lockers: {
    total: number;
    assigned: number;
    available: number;
    issuesCount: number;
    occupancyPct: number;
    issues: LockerIssueSummary[];
  };
  workflows: {
    weeklyPlansCount: number;
    weeklyPlanAvgProgressPct: number;
    openTasksCount: number;
    q1TasksCount: number;
    overdueTasksCount: number;
    openRequestsCount: number;
    pendingApprovalsCount: number;
    openCasesTotal: number;
    casesByType: {
      complaints: number;
      concerns: number;
      refunds: number;
    };
    avgCaseResolutionHours: number;
    openIncidentsCount: number;
    criticalIncidentsCount: number;
    latestIncidents: IncidentLog[];
    latestCases: OpenCase[];
    todayChecklistCompletionPct: number;
    todayChecklistCompletedCount: number;
    todayChecklistTotalCount: number;
  };
  loyalty: LoyaltyProgramMetrics;
  billingIntegrity: BillingIntegritySummary;
  retentionRadar: RetentionRadarSummary;
  driveStatus: DriveSyncStatus;
}

export interface UnifiedSearchResult {
  kind: 'drive_doc' | 'task' | 'approval' | 'request' | 'weekly_plan' | 'incident' | 'case' | 'checklist' | 'staff';
  id: string;
  title: string;
  subtitle: string;
  department?: InzanDepartment;
  badge?: string;
  url?: string | null;
  embedUrl?: string | null;
}
