export type ClientStatus = 'Lead' | 'Active' | 'Nearly Expired' | 'Expired' | 'Hold' | 'Merged';
export type LeadInterest = 'Interested' | 'Not Interested' | 'Pending';
export type LeadCategory = 'Out of area zone' | 'Social class' | 'Price' | 'No answer' | 'Ladies only' | 'Morning session' | 'Other' | 'None';
export type LeadSource = 'Call in' | 'Walk-in' | 'Word Of Mouth' | 'Instagram' | 'ADS' | 'Facebook' | 'Website' | 'Google' | 'WhatsApp' | 'TikTok' | 'Other';
export type LeadStage = 'New' | 'Contacted' | 'Qualified' | 'Trial' | 'Trial/Visit' | 'Proposal' | 'Won' | 'Converted' | 'Lost' | 'Follow Up';
export type PackageType = 'Private' | 'Group';
export type UserRole = 'manager' | 'rep' | 'admin' | 'super_admin' | 'crm_admin' | 'coach' | 'instructor' | 'fitness_manager' | 'studio_manager' | 'sgf_owner' | 'kitchen' | 'client';
export type UiModePolicy = 'simple_only' | 'allow_advanced';
export type UiDisplayMode = 'simple' | 'advanced';

// INZAN Athletics Commercial Gym Departmental Taxonomy
export type InzanDepartment = 'Executive' | 'Operations' | 'Marketing' | 'Experience' | 'Fitness' | 'Finance' | 'Sales' | 'Legal';
export type InzanJobTitle =
  | 'Chairman' | 'CEO' | 'Executive Assistant / Business Development' | 'General Manager' | 'Marketing Director' | 'Finance Director' | 'HR Director'
  | 'Operations Manager' | 'Floor Manager I' | 'Floor Manager II' | 'Maintenance' | 'Male Housekeeping' | 'Female Housekeeping' | 'Housekeeping' | 'Kitchen'
  | 'Marketing Manager' | 'Content Creator' | 'Graphic Designer'
  | 'Experience Manager' | 'Front Desk'
  | 'Fitness Manager' | 'Assistant Fitness Manager' | 'Studio Manager' | 'Nutritionist' | 'SGF Academy Owner' | 'Zone Head' | 'Full-Time Trainer' | 'Part-Time Trainer' | 'Group Class Instructor'
  | 'Financial Manager' | 'Accountant'
  | 'Sales Manager' | 'Assistant Sales Manager' | 'Client Relationship Manager'
  | 'Legal Counsel';
export type InteractionType = 'Call' | 'WhatsApp' | 'Email' | 'Visit';
export type InteractionOutcome = 'Interested' | 'Not Answered' | 'Scheduled Trial' | 'Not Interested' | 'Rejected' | 'Other';
/** Canonical ordered list of activity outcomes for filters / composers ("Not Interested" is distinct from "Rejected"). */
export const INTERACTION_OUTCOMES: readonly InteractionOutcome[] = ['Interested', 'Scheduled Trial', 'Not Answered', 'Not Interested', 'Rejected', 'Other'];
import { PaymentCategory } from './utils/paymentCategories';
export * from './types/payout';
export * from './types/approval';
export * from './types/attendance';

export type Branch = string;

export type PackageHierarchy = 'Primary' | 'Secondary';
export type PackageTargetTeam = 'Sales' | 'PT' | 'Class Instructors' | 'Nutrition';

export interface PackageCategoryItem {
  id: string;
  name: string;
  description?: string;
  isSystem?: boolean;
  createdAt: string;
  createdBy?: string;
}

export interface PackageBenefits {
  freePtSessions?: number;
  freezeAllowanceDays?: number;
  minFreezeDays?: number;
  maxFreezeDays?: number;
  guestInvitations?: number;
  freeClassTrials?: number;
  paidClassesIncluded?: number;
  paidClassDiscountPct?: number;
  privateGroupSessionsIncluded?: number;
  freeTrainerAssessments?: number;
  freePhysioAssessments?: number;
  recoveryDiscountPct?: number;
  freeNutritionAssessments?: number;
  nutritionDiscountPct?: number;
  invitationBreakdown?: string;
  partnerDiscounts?: string[];
}

export interface PackageVersion {
  version: number;
  packageId: string;
  name: string;
  benefitSubtitle?: string;
  price: number;
  sessions: number;
  expiryDays: number;
  hierarchy?: PackageHierarchy;
  benefits: PackageBenefits;
  freePtSessions?: number;
  freezeAllowanceDays?: number;
  minFreezeDays?: number;
  maxFreezeDays?: number;
  guestInvitations?: number;
  freeClassTrials?: number;
  isTimeRestricted?: boolean;
  allowedStartTime?: string;
  allowedEndTime?: string;
  effectiveFrom: string;
  effectiveUntil?: string;
  createdBy?: string;
  createdByName?: string;
  changeNotes?: string;
}

export interface Package {
  id: string;
  name: string;
  benefitSubtitle?: string;
  version?: number;
  versionHistory?: PackageVersion[];
  price: number;
  listPrice?: number;
  memberPrice?: number;
  outsiderPrice?: number;
  withPtPrice?: number;
  withoutPtPrice?: number;
  allowAsStandalonePrimary?: boolean;
  recommendedAccountPrefix?: 'Q' | 'O' | 'C' | 'P';
  sessions: number; // Keep field name for now but logic uses as packages
  expiryDays: number;
  branch: Branch | 'ALL';
  branch_id?: string;
  branchId?: string;
  tier?: string;
  category?: string;
  is_all_branches?: boolean;
  is_active?: boolean;
  isActive?: boolean;
  status?: 'Active' | 'Hold';
  /** Soft-archive fields. archivedAt set => archived. */
  archivedAt?: string;
  archivedBy?: string;
  archivedReason?: string;
  type: 'Private' | 'Group' | 'Other';
  imageUrl?: string;
  // Inzan Athletics Package Enhancements
  hierarchy?: PackageHierarchy;
  benefits?: PackageBenefits;
  freePtSessions?: number;
  freezeAllowanceDays?: number;
  minFreezeDays?: number;
  maxFreezeDays?: number;
  guestInvitations?: number;
  freeClassTrials?: number;
  isTimeRestricted?: boolean;
  allowedStartTime?: string; // HH:mm e.g. "06:00"
  allowedEndTime?: string;   // HH:mm e.g. "14:00"
  targetTeam?: PackageTargetTeam;
  targetAmount?: number;
  createdAt?: string;
  updatedAt?: string;
  createdBy?: string;
  createdByName?: string;
}

export interface Coach {
  id: string;
  name: string;
  active: boolean;
  coachId?: string; // e.g. 'COACH-001'
  email?: string;
  userId?: string; // links to users collection when coach has a login account
  phone?: string;
  secondaryPhone?: string;
  emailAliases?: string[];
  recoveryEmail?: string;
  recoveryPinSet?: boolean;
  isFitnessManager?: boolean;
  specialties?: string[];
  academyScope?: 'sgf' | 'inzan';
  isSgfInstructor?: boolean;
  department?: string;
  specialty?: string;
  status?: string;
}

export interface PendingAccount {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  message?: string;
  requestedAt: string;
  status: 'pending' | 'approved' | 'denied';
}

export interface PasswordResetRequest {
  id: string;
  email: string;
  name?: string;
  memberId?: string;  // set for client/member reset requests
  phone?: string;     // set for client/member reset requests
  requestedAt: string;
  status: 'pending' | 'sent' | 'denied';
}

export type SessionType = '1-on-1' | 'Partner' | 'Small Group' | 'Class' | 'Nutrition';
export const PT_CAPACITY_LIMITS: Record<SessionType, { min: number; max: number }> = {
  '1-on-1': { min: 1, max: 1 },
  'Partner': { min: 2, max: 2 },
  'Small Group': { min: 3, max: 5 },
  'Class': { min: 1, max: 30 },
  'Nutrition': { min: 1, max: 1 }
};
export type SessionStatus = 'Scheduled' | 'Completed' | 'Attended' | 'No Show' | 'Coach No Show' | 'Rescheduled' | 'Cancelled';

export interface CoachSlotRule {
  type: SessionType | 'Break' | 'Any';
  capacity: number;
}

export interface CoachSchedule {
  coachId: string; // userId
  days: Record<string, { 
    enabled: boolean; 
    startTime: string; 
    endTime: string; 
    capacities?: Partial<Record<SessionType, number>>;
    slotDurationMinutes?: number;
    blockedSlots?: string[];
    slotRules?: Record<string, CoachSlotRule>; // keyed by startTime "HH:mm" or "HH:mm-HH:mm"
  }>;
  updatedAt: string;
}

export interface Session {
  id: string;
  clientId: string;
  clientName?: string;
  coachId: string;
  coachName?: string;
  type: SessionType;
  date: string; // ISO string YYYY-MM-DD
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  status: SessionStatus;
  packageId?: string;
  notes?: string;
  branch?: Branch;
  createdAt: string;
  rating?: number;
  ratedAt?: string;
  feedback?: string;
  coachNoShowCompensatedDays?: number;
  cancellationRequest?: {
    status: 'Pending' | 'Approved' | 'Rejected';
    requestedBy: string;
    requestedByName?: string;
    requestedAt: string;
    reason?: string;
    reviewedBy?: string;
    reviewedByName?: string;
    reviewedAt?: string;
  };
}

export type AssessmentStatus = 'Pending' | 'Contacted' | 'Scheduled' | 'Completed';
export type AssessmentTimePeriod = 'Morning [8AM - 4PM]' | 'Night [4PM - 11PM]' | string;
export type AssessmentAgeGroup = 'Under 16' | '16 to 21' | '21 to 30' | '30 to 45' | 'Above 45' | string;
export type AssessmentMembershipType = 'Premium Annual' | 'Basic Annual' | '6 Months' | '3 Months' | '1 Month' | 'Youth [Under 16]' | 'Guest' | string;
export type AssessmentReferralSource = 'Social Media' | 'Floor Service' | 'A Friend' | 'Sales person' | string;

export interface Assessment {
  id: string;
  clientId: string;
  clientName: string;
  phone?: string;
  email?: string;
  source?: string;
  membershipId?: string;
  timePeriod?: AssessmentTimePeriod;
  preferredHour?: string;
  ageGroup?: AssessmentAgeGroup;
  membershipType?: AssessmentMembershipType;
  preferredCoachId?: string | null;
  preferredCoachName?: string;
  hasCoachPreference?: boolean;
  coachName?: string;
  referralSource?: AssessmentReferralSource;
  preferredDate?: string; // e.g., 'Mondays and Wednesdays' or specific date
  preferredTime?: string; // e.g., 'Morning', 'Evening'
  injuries?: string;
  notes?: string;
  goals?: string;
  status: AssessmentStatus;
  createdAt: string;
  updatedAt: string;
  tenantId?: string;
  assignedCoachId?: string | null;
  assignedCoachName?: string;
  assignedBy?: string;
  assignedAt?: string;
  coachOutcomeNotes?: string;
  recommendedPackage?: string;
  completedAt?: string;
}

export interface ImportBatch {
  id: string;
  date: string;
  fileName: string;
  importedCount: number;
  failedCount: number;
  errors: { row: number; reason: string }[];
  status: 'Completed' | 'Rolled Back';
}

export type PermissionCategory = 
  | 'dashboard'
  | 'payments'
  | 'finance'
  | 'members'
  | 'leads'
  | 'attendance'
  | 'classes'
  | 'coaches'
  | 'packages'
  | 'reports'
  | 'operations'
  | 'settings';

export interface PermissionDefinition {
  key: string;
  label: string;
  description: string;
  category: PermissionCategory;
}

export interface PermissionTemplate {
  id: string;
  name: string;
  description?: string;
  isSystem?: boolean;
  baseRole?: UserRole;
  permissions: Record<string, boolean>;
  createdAt: string;
  updatedAt: string;
  createdBy?: string;
  tenantId?: string;
}

export interface User {
  id: string;
  name: string;
  role: UserRole;
  email: string;
  branch?: Branch;
  salesTarget?: number;
  can_delete_payments?: boolean;
  can_view_global_dashboard?: boolean;
  can_access_settings_and_history?: boolean;
  can_delete_records?: boolean;
  can_assign_leads?: boolean;
  can_transfer_leads?: boolean;
  can_blacklist_members?: boolean;
  permissionTemplateId?: string; // ID of assigned PermissionTemplate
  customPermissions?: Record<string, boolean>; // Explicit user-level overrides (key -> boolean)
  lastSeen?: string;
  isPending?: boolean; // true = invited or transferred from RedGITS but hasn't logged in / been activated yet
  authActivated?: boolean; // true = Firebase Auth account has been provisioned
  sourceSystem?: string;
  coachId?: string;    // e.g. 'COACH-001', only for role='coach' | 'fitness_manager'
  staffId?: string;    // e.g. 'STAFF-001', sequential login ID for non-coach staff
  clientRecordId?: string; // links to clients collection for role='client'
  clientDocId?: string;    // Firestore client document ID for role='client'
  phone?: string;
  secondaryPhone?: string;
  emailAliases?: string[];
  recoveryEmail?: string;
  recoveryPinSet?: boolean;
  realEmailAttached?: boolean;
  mustChangePassword?: boolean; // true = forced change on next login
  photoURL?: string;           // avatar image URL
  dismissedNotifications?: string[];
  dismissedNotificationHistory?: DismissedNotificationRecord[];
  readNotifications?: string[];
  status?: 'working' | 'nonworking';
  archivedAt?: string;
  archivedBy?: string;
  archivedByName?: string;
  archivedReason?: string;
  isFitnessManager?: boolean;
  academyScope?: 'sgf' | 'inzan';
  isSgfInstructor?: boolean;
  // INZAN Athletics Org & UX Mode Fields
  department?: InzanDepartment;
  jobTitle?: InzanJobTitle | string;
  trainerType?: 'Full-Time' | 'Part-Time';
  reportsTo?: string; // userId of supervisor/manager
  uiModePolicy?: UiModePolicy; // 'simple_only' (locked to Simple Mode) vs 'allow_advanced'
  preferredUiMode?: UiDisplayMode; // Last toggled display mode for users allowed into Advanced Mode
  includeInSalesLeaderboard?: boolean;
  excludeFromSalesLeaderboard?: boolean;
  notificationPreferences?: NotificationPreferences;
  // Rich Coach Profile fields
  bio?: string;
  headline?: string;
  specialties?: string[];
  certifications?: string[];
  languages?: string[];
  yearsExperience?: number;
  instagramHandle?: string;
  customId?: string;
  coachDocId?: string;
  // Coach KPI & Commission Step-down fields
  minAthletesTarget?: number;
  kpiConsecutiveLowMonths?: number;
  kpiLastEvaluatedMonth?: string;
  kpiPenaltyPercent?: number;
  kpiEffectiveCommissionRate?: number;
}

export interface NotificationPreferences {
  pushNotifications: boolean;
  classReminders: boolean;
  sessionUpdates: boolean;
}

export interface DismissedNotificationRecord {
  id: string;
  type: string;
  title: string;
  description: string;
  date: string;
  dismissedAt: string;
  recordName: string;
  recordId: string;
  source?: 'generated' | 'system';
  data?: Record<string, any>;
}

export interface PTPackageRecord {
  id: string;
  clientId: string;
  clientIds?: string[];
  date: string; // ISO string
  status: 'Scheduled' | 'Attended' | 'No Show' | 'Cancelled' | 'Rescheduled';
  sessionType?: SessionType;
  notes?: string;
  trainerId?: string; // userId
  branch?: Branch;
  pinVerified?: boolean;
  pinVerifiedAt?: string;
}

export interface CRMComment {
  id: string;
  text: string;
  date: string; // ISO string
  author: string;
}

export interface InteractionLog {
  id: string;
  date: string; // ISO string
  type: InteractionType;
  outcome: InteractionOutcome;
  notes: string;
  nextFollowUp?: string; // ISO string
  author: string;
  objectionsRaised?: string[];
  ctaLockedType?: string;
  ctaScheduledAt?: string;
  channel?: string;
}

export interface AuditDiff {
  field: string;
  oldValue: any;
  newValue: any;
}

export interface AuditLog {
  id: string;
  userId: string;
  userName?: string;
  action: 'CREATE' | 'UPDATE' | 'DELETE' | 'EXPORT' | 'APPROVE' | 'REJECT' | 'OVERRIDE' | 'ADJUSTMENT' | 'CANCEL_CLASS';
  entityType: 'CLIENT' | 'PAYMENT' | 'PACKAGE_RECORD' | 'LEAD' | 'TARGET' | 'ATTENDANCE' | 'COACH' | 'SYSTEM' | 'BRANCH' | 'SESSION' | 'PAYOUT' | 'ASSESSMENT' | 'SHIFT_HANDOVER' | 'USER' | 'SETTINGS' | 'CLASS';
  entityId: string;
  details: string;
  diff?: AuditDiff[];
  reason?: string;
  timestamp: string;
  branch?: Branch;
}

export interface ShiftHandover {
  id: string;
  shiftDate: string; // YYYY-MM-DD
  shiftType: 'Morning' | 'Evening' | 'Night';
  branch: Branch;
  outgoingStaffId: string;
  outgoingStaffName: string;
  incomingStaffId?: string;
  incomingStaffName?: string;
  openingFloat?: number;
  cashInDrawer: number;
  cashCollected: number;
  expectedCash?: number;
  cashDiscrepancy?: number;
  countedCard?: number;
  expectedCard?: number;
  cardDiscrepancy?: number;
  countedInstapay?: number;
  expectedInstapay?: number;
  instapayDiscrepancy?: number;
  unresolvedIssues?: string;
  lostAndFoundCount?: number;
  status: 'Pending Acknowledgment' | 'Acknowledged';
  createdAt: string;
  acknowledgedAt?: string;
}

export type PaymentMethodType =
  | 'Cash'
  | 'Credit Card'
  | 'Bank Transfer'
  | 'Instapay'
  | 'Wallet Balance'
  | 'Points'
  | 'ValU'
  | 'Sympl'
  | 'Souhoola'
  | 'Fawry'
  | 'Other';

export interface PaymentTenderLeg {
  method: PaymentMethodType;
  amount: number;
  instapayRef?: string;
  notes?: string;
}

export interface Payment {
  id: string;
  clientId: string;
  client_name: string;
  clientName?: string;
  guestName?: string;
  memberId?: string;
  amount: number;
  amount_paid: number;
  /** Original catalogue/gross amount before discount (additive; legacy records may omit). */
  originalAmount?: number;
  remainingBalance?: number;
  isPartialPayment?: boolean;
  isComplimentary?: boolean;
  date: string; // ISO string
  method: PaymentMethodType;
  secondaryMethod?: PaymentMethodType;
  primaryTenderAmount?: number;
  secondaryTenderAmount?: number;
  paymentTenders?: PaymentTenderLeg[];
  cashAmount?: number;
  cardAmount?: number;
  instapayAmount?: number;
  otherTenderAmount?: number;
  status?: 'paid' | 'pending' | 'refunded' | 'failed';
  refundMethod?: string;
  refundAmount?: number;
  refundedAt?: string;
  refundedBy?: string;
  instapayRef?: string; // 12 digits or IPN code
  instapayVerified?: boolean;
  instapayVerifiedBy?: string;
  instapayVerifiedAt?: string;
  instapayProofUrl?: string;
  bnplMonths?: number;
  packageType: string;
  package_category_type: PaymentCategory;
  coachName?: string; // Optional coach name for PT packages
  coach_name?: string; // Aligning with requested schema
  notes?: string;
  recordedBy?: string; // userId
  sales_rep_id: string;
  salesName?: string;
  branch?: Branch; // Branch where payment was recorded
  branchId?: string; // Canonical branch ID (e.g. strike_maxim, impact)
  clientBranch?: string; // Branch associated with client at payment time
  discountType?: 'percentage' | 'amount'; // Type of discount
  discountValue?: number; // Discount percentage (0-100) or fixed amount
  discountedAmount?: number; // Final amount after discount
  isUpgradePayment?: boolean; // True if this payment resulted from member upgrade (not manual entry)
  upgradeCredit?: number; // Value/prorated credit carried over from the previous package during upgrade
  previousPackageName?: string; // Package name before upgrade
  wasTransferredDueToUpgrade?: boolean; // True if payment was transferred from an old package due to upgrade
  transferredFromPackageName?: string; // Name of the package it was originally paid for
  transferredAt?: string; // Timestamp of the transfer
  isOnHold?: boolean; // True if payment/package is temporarily paused
  holdReason?: string; // Reason for holding the payment/package
  holdDate?: string; // ISO string - when the hold was placed
  heldBy?: string; // userId - who placed the hold
  created_at: string; // ISO string
  deleted_at?: string | null; // ISO string (soft delete)
  currency?: string;
  receiptSerial?: string;
  linkedEntitlementId?: string; // Link to an entitlement record
  corporateProofUrl?: string; // Attachment URL for corporate discount verification
  discountReason?: string; // Reason or category of discount (Corporate, Referral, Promotional)
  discountExplanation?: string; // Mandatory explanation to the team why the discount was applied
  discountReasonText?: string; // Mandatory written justification for applied discount
  corporateCompanyId?: string; // Linked Corporate Company ID (e.g. corp-cib)
  corporateCompanyName?: string; // Linked Corporate Company Name (e.g. CIB)
  /** Client-generated idempotency key. If a payment with this key exists, the transaction is not re-run. */
  operationId?: string;
  issueDate?: string; // Immutable creation timestamp used for Issue Date audit & rep commission cutoffs
  accountingConfirmed?: boolean;
  accountingConfirmedBy?: string;
  accountingConfirmedByName?: string;
  accountingConfirmedAt?: string;
  discountApprovalStatus?: 'not_required' | 'pending_gm' | 'approved' | 'rejected';
  discountApprovedBy?: string;
  discountApprovedByName?: string;
  discountApprovedAt?: string;
  discountRejectionReason?: string;
  reconciled?: boolean;
  reconciledAt?: string;
  reconciledBy?: string;
  bankBatchId?: string;
  settlementFee?: number;
}

export interface CorporateCompany {
  id: string;
  name: string;
  code: string; // e.g. 'CIB'
  active: boolean;
  discountType: 'percentage' | 'amount';
  discountValue: number;
  extraMonths: number;
  extraDays: number;
  extraFreezeDays: number;
  extraFreePtSessions: number;
  extraInvitations: number;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export type Gender = 'Male' | 'Female' | 'Other' | 'Prefer not to say';
export type ActivityLevel = 'Sedentary' | 'Lightly Active' | 'Moderately Active' | 'Very Active' | 'Extra Active';
export type FitnessTarget = 'Weight Loss' | 'Gain Muscle' | 'Improve Lifestyle' | 'Maintenance';

export interface LeadAssignmentHistoryEntry {
  fromRep?: string;
  fromRepName?: string;
  toRep: string;
  toRepName?: string;
  assignedBy?: string;
  assignedByName?: string;
  timestamp: string;
  reason?: string;
}

export interface Client {
  id: string;
  name: string;
  phone: string;
  status: ClientStatus;
  onboardingPending?: boolean;
  assignedTo?: string; // userId
  assignedAt?: string; // ISO timestamp when lead was assigned to current rep
  transferredAt?: string; // ISO timestamp when lead was most recently transferred/assigned
  assignedBy?: string; // Staff name or userId who performed the assignment/transfer
  previousAssignedTo?: string; // Previous rep userId or name before transfer
  transferCount?: number; // Number of times lead was transferred
  assignmentHistory?: LeadAssignmentHistoryEntry[]; // Audit trail of rep assignments/transfers
  branch?: Branch;
  branchId?: string;
  branch_id?: string;
  homeBranch?: string;
  home_branch_id?: string;
  has_multi_branch_access?: boolean;
  memberId?: string; // Sequential ID strictly for converted/active/expired members
  memberCodePrefix?: 'Q' | 'O' | 'C' | 'P';
  accountOrigin?: 'member' | 'outsider_sgf' | 'youth_pt' | 'cure_clinic' | 'partner';
  accountNumber?: string; // Sequential account number assigned to every account (member, guest, or lead)
  leadId?: string; // Sequential ID strictly for leads (separate from memberId sequence)
  isNearlyExpired?: boolean;
  redgitsId?: string; // Legacy RedGITS internal row ID
  portalUserId?: string; // Link to the user portal record
  linkedClientIds?: string[]; // Array of linked client record IDs (family members)
  secondaryBarcodes?: string[]; // All barcodes/RFID cards associated with member (e.g. PT 'Q...', SGF 'o...', secondary cards)
  mergedClientIds?: string[]; // IDs of duplicate accounts merged into this master profile
  mergedInto?: string; // Master client ID if this record was merged
  mergedReason?: string;
  importBatchId?: string; // ID of the import batch this client was created in
  
  // Lead specific
  interest?: LeadInterest;
  category?: LeadCategory;
  source?: LeadSource;
  stage?: LeadStage;
  expectedVisitDate?: string; // ISO string
  trialDate?: string; // ISO string
  
  // Member specific
  packageType?: string; // e.g., "10 S GT Adults", "30 package adult"
  sessionsRemaining?: number | string; // e.g., 6, 0, -3, or "no attend"
  ptSessionsRemaining?: number | string;
  guestInvitesRemaining?: number; // Package benefit: guest invitations left
  invitationsRemaining?: number; // Inzan / Redgits guest invitations remaining
  invitationsUsed?: number; // Inzan / Redgits guest invitations used
  invitationsTotal?: number; // Inzan / Redgits total guest invitations quota
  freeClassTrialsRemaining?: number; // Package benefit: free trials of paid classes left
  startDate?: string; // ISO string
  membershipExpiry?: string; // ISO string (End Date)
  dateOfBirth?: string; // ISO string
  points?: number;
  typeOfClient?: string;
  salesName?: string;
  salesRep?: string;
  assignedCoachId?: string;
  assignedCoachName?: string;
  assignedCoachCustomId?: string;
  assignedCoachUpdatedAt?: string;
  
  // Gamified Fitness & AI Health Profile
  gender?: Gender;
  memberCategory?:
    | 'Kids Welcome'
    | 'Kids Only'
    | 'Kids Pro'
    | 'Kids Fighter'
    | 'Junior Welcome'
    | 'Junior Only'
    | 'Junior Pro'
    | 'Junior Fighter'
    | 'Junior Advanced'
    | 'Adults';
  height?: number; // in cm
  weight?: number; // in kg
  activityLevel?: ActivityLevel;
  workoutTimes?: string[]; // e.g., ["Morning", "Evening"] or ["Mon 6AM", ...]
  fitnessTarget?: FitnessTarget;
  aiTokens?: number; // Tokens available for AI Coach chat
  referralCode?: string; // User's unique invite code
  referredBy?: string; // Referral code of the person who invited them

  packages?: ClientPackage[];
  linkedAccount?: boolean; // Shares phone number with another member (family/parent)
  hasDiscount?: boolean; // Flag to indicate if member has received a discount

  comments?: CRMComment[];
  interactions?: InteractionLog[];
  lastCall?: {
    text: string;
    date: string;
    author: string;
    outcome?: string;
    type?: string;
    raw?: string;
  };
  lastComment?: {
    text: string;
    date: string;
    author: string;
  };
  lastCallText?: string;
  lastCallDate?: string;
  lastCallBy?: string;
  frontDeskNote?: string;
  lastContactDate?: string; // ISO string
  nextReminderDate?: string; // ISO string
  paid?: boolean;
  createdAt?: string; // ISO string — set on creation, used for sorting
  nationalId?: string;
  nationalIdPhotoUrl?: string; // Uploaded scanned image of the member's National ID
  nationalIdScanUrl?: string; // Uploaded scanned image of the member's National ID
  guardianNationalId?: string; // Guardian's Egyptian National ID for junior / under-16 members
  guardianNationalIdScanUrl?: string; // Uploaded scanned image of Guardian's National ID
  birthCertificateScanUrl?: string; // Uploaded scanned copy of birth certificate for under-16 members
  isUnder16?: boolean; // Flag indicating member is under 16 years of age
  corporateCompanyId?: string; // Corporate partnership ID (e.g. corp-cib)
  corporateCompanyName?: string; // Corporate partnership name (e.g. CIB)
  memberCodePrefix?: string; // Q, C, P, O prefix code
  memberCodeGroup?: string; // Full label for Q/C/P/O group
  email?: string;
  backupPhone?: string;
  isBlacklisted?: boolean;
  blacklistedAt?: string;
  blacklistedBy?: string;
  blacklistReason?: string;
  photoURL?: string;
  photoStatus?: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';
  pendingPhotoURL?: string; // Uploaded photo awaiting admin moderation
  pendingPhotoUploadedAt?: string;
  photoModerationStatus?: 'pending' | 'approved' | 'rejected';
  photoRejectionReason?: string;
  advertisingSource?: string;
  country?: string;
  city?: string;
  address?: string;
  homePhone?: string;
  nationality?: string;
  jobTitle?: string;
  guestSerial?: string;
  civilianOrMilitary?: 'None' | 'Civilian' | 'Military';
  referredByName?: string;
  documents?: ClientDocument[];
  emergencyContactName?: string;
  civilStatus?: string;
  barcode?: string;
  cardId?: string;
  expoPushToken?: string;
  fcmToken?: string;
  medicalInfo?: string;
  preferredTime?: 'Morning' | 'Afternoon' | 'Evening' | 'Night';
  colorLabel?: string;
  comeFromType?: string;
  invitedByType?: 'Staff' | 'Member';
  invitedById?: string;
  staffAssignments?: Record<string, { staffId: string; staffName: string }>;
  legacyNotes?: string;
  legacyMemberId?: string;
  noShowStrikes?: number;
  strikes?: number;
  bookingBlockedUntil?: string | null;
  isDeleted?: boolean;
  deletedAt?: string;
  deletedBy?: string;
  updatedAt?: string;
  memberFeedback?: string;
  primaryPackageName?: string;
  secondaryPackageType?: string;
  trainerName?: string;
  coach?: string;
  walletBalance?: number;
  daysRemaining?: number;
  // INZAN Sales Manual Copilot & Guardrail Metadata
  claimedBy?: string;
  claimedByName?: string;
  claimedAt?: string;
  claimExpiresAt?: string;
  selectedDisciplines?: string[];
  selectedZones?: string[];
  injuryTags?: string[];
  schedulePreference?: string;
  goalAuditCompletedAt?: string;
  objectionsRaised?: string[];
  ctaLockedType?: string;
  ctaScheduledAt?: string;
  tourCompletedAt?: string;
  tourRouteChecks?: string[];
  beforeCloseChecks?: string[];
  // Visbody-M60 / InBody interlinked summary
  visbodyUserId?: number;
  visbodyStudentId?: number;
  visbodyLinkedAt?: string;
  latestInBody?: {
    scanId: string;
    visbodyNumericId?: number;
    visbodyScanId?: string;
    date: string;
    weight: number;
    bodyFat?: number;
    muscleMass?: number;
    bmi?: number;
    visceralFatLevel?: number;
    bmr?: number;
    inbodyScore?: number;
    postureScore?: number;
    metabolicAge?: number;
    scanCount: number;
    source?: 'visbody' | 'manual' | 'nutrition' | 'coach';
  };
  afterCloseChecks?: string[];
  firstMonthCheckInDate?: string;
  assessmentBookedAt?: string;
  fitnessGoal?: string;
  primaryGoal?: string;
}

export interface ClientDocument {
  id: string;
  name: string;
  url: string;
  uploadDate: string;
}

export interface ClientPackage {
  id: string;
  packageId?: string;
  packageName: string;
  barcode?: string; // Specific barcode / letter code for this package (e.g. Q1421 for PT, o968 for SGF)
  type?: 'Private' | 'Group' | 'Other' | string;
  packageVersion?: number;
  benefitSubtitle?: string;
  startDate?: string;
  endDate?: string;
  sessionsTotal?: number | 'unlimited';
  totalSessions?: number | 'unlimited';
  sessionsRemaining?: number | 'unlimited';
  sessionsUsed?: number;
  status: 'Active' | 'Expired' | 'Cancelled' | 'Pending' | 'Hold' | 'Frozen' | 'Wrong Entry';
  isWrongEntry?: boolean;
  wrongEntryAt?: string;
  wrongEntryBy?: string;
  wrongEntryReason?: string;
  previousStatus?: string;
  isOnHold?: boolean; // True if package is temporarily paused
  holdReason?: string; // Reason for holding the package
  holdDate?: string; // ISO string - when the hold was placed
  freezeDaysUsed?: number; // Cumulative days frozen against the package's freeze allowance
  subscriptionType?: 'new' | 'renew' | 'renewal' | 'upgrade' | 'wrongentry';
  upgradedTo?: string;
  upgradedAt?: string;
  upgradeNote?: string;
  upgradedFrom?: string;
  isPendingConfirmation?: boolean;
  price?: number;
  salesRepId?: string;
  salesRepName?: string;
  trainerName?: string;
  createdBy?: string;
  createdByName?: string;
  createdAt?: string;
  // Immutable point-in-time benefit & rule snapshot at purchase time
  hierarchy?: PackageHierarchy;
  hierarchyType?: PackageHierarchy | string;
  packageHierarchy?: PackageHierarchy | string;
  packageCategory?: string;
  category?: string;
  benefits?: PackageBenefits & { freePtSessionsUsed?: number; freezeDaysUsed?: number };
  freePtSessions?: number;
  freezeAllowanceDays?: number;
  minFreezeDays?: number;
  maxFreezeDays?: number;
  guestInvitations?: number;
  freeClassTrials?: number;
  isTimeRestricted?: boolean;
  allowedStartTime?: string;
  allowedEndTime?: string;
  snapshotAt?: string;
}

export interface Attendance {
  id: string;
  clientId: string;
  branch: Branch;
  date: string; // ISO string
  recordedBy: string; // userId
  packageName?: string;
  sessionId?: string;
}

export type TaskStatus = 'Pending' | 'In Progress' | 'Completed';
export type TaskPriority = 'Low' | 'Medium' | 'High';

export interface TaskFeedbackEntry {
  id: string;
  authorId: string;
  authorName: string;
  message: string;
  action: 'comment' | 'submit' | 'request_revision' | 'approve_mastery';
  createdAt: string;
}

export interface Task {
  id: string;
  title: string;
  description?: string;
  dueDate: string; // ISO string
  status: TaskStatus;
  priority: TaskPriority;
  clientId?: string;
  assignedTo: string; // userId
  createdBy: string; // userId
  createdAt: string; // ISO string
  department?: string;
  quadrant?: 'Q1' | 'Q2' | 'Q3' | 'Q4';
  eisenhowerQuadrant?: 'do_now' | 'schedule' | 'delegate' | 'eliminate';
  isUrgent?: boolean;
  isImportant?: boolean;
  isTop3Daily?: boolean;
  delegatedBy?: string;
  delegatedByName?: string;
  delegationStatus?: 'assigned' | 'submitted_for_review' | 'revision_requested' | 'mastered';
  feedbackThread?: TaskFeedbackEntry[];
  linkedWeeklyGoalId?: string;
  planDayBucket?: 'sun' | 'mon' | 'tue' | 'wed_buffer' | 'thu_buffer';
}

export interface SalesTarget {
  targetAmount: number;
  ptTarget?: number;
  classesTarget?: number;
  membershipsTarget?: number;
  currentAmount: number;
  privatePackagesSold: number;
  groupPackagesSold: number;
}

export interface CommissionRates {
  ptRate: number;
  groupRate: number;
}

export interface UserSalesTarget {
  id: string;
  userId: string;
  sales_rep_id: string;
  month: string; // 'YYYY-MM'
  month_year: string; // 'YYYY-MM'
  targetAmount: number;
  ptTarget?: number;
  classesTarget?: number;
  membershipsTarget?: number;
  setBy: string; // manager userId
  createdAt: string; // ISO string
}

export interface BrandingSettings {
  companyName: string;
  logoUrl: string;
  kioskPin?: string;
  dailyCheckinPin?: string;
  currencyCode?: string;
  currencySymbol?: string;
  brandAccentColor?: string;  // NEW: gym brand accent hex e.g. "#dc2626"
  splashScreenUrl?: string;       // Custom wallpaper URL for mobile splash screen
  splashScreenLogoUrl?: string;   // Custom splash logo URL
  splashScreenTagline?: string;   // Custom subtitle / tagline for splash screen
}

export type UserId = string;
export type ClientId = string;
export type PackageId = string;
export type TaskId = string;
export type PaymentId = string;
export type SessionId = string;
export type ImportBatchId = string;

export type PrivateSession = Session; // Migrating away from PTPackageRecord
export type Comment = CRMComment;
export type UserTarget = UserSalesTarget;
export type ClientUpdates = Partial<Client>;

export const isSuperAdmin = (role?: UserRole): boolean => role === 'super_admin' || role === 'crm_admin';
export const isAdmin = (role?: UserRole): boolean => role === 'manager' || role === 'super_admin' || role === 'crm_admin';

export interface Locker {
  id: string;
  number: string;
  branch: string;
  status: 'Available' | 'Assigned' | 'Maintenance';
  assignedTo?: string; // clientId
  assignedToName?: string;
  code?: string; // lock PIN
  updatedAt: string;
}

export interface LockerRequest {
  id: string;
  clientId: string;
  clientName: string;
  branch: string;
  status: 'Pending' | 'Approved' | 'Denied';
  requestedAt: string;
}

export interface JuiceBarOrder {
  id: string;
  clientId: string;
  clientName: string;
  memberId?: string;
  clientPhone?: string;
  clientPhotoUrl?: string;
  items: {
    name: string;
    quantity: number;
    price: number;
    addons?: { name: string; price: number }[];
  }[];
  totalAmount: number;
  pickupTime: string;
  status: 'Pending' | 'Preparing' | 'Ready' | 'Completed' | 'Cancelled';
  orderedAt: string;
  completedAt?: string;
  readyAt?: string;
}

export interface GuestInvite {
  id: string;
  hostClientId: string;
  hostMemberId?: string;
  hostName: string;
  guestName: string;
  guestPhone: string;
  guestNationalId?: string;
  guestClientId?: string;
  inviteCode: string;
  status: 'Pending' | 'Attended' | 'Expired';
  createdAt: string;
  attendedAt?: string;
  attendanceDate?: string;
  confirmedBy?: string;
  branch?: string;
}

export interface FeatureFlags {
  leads?: boolean;
  ptPackages?: boolean;
  payments?: boolean;
  attendance?: boolean;
  reports?: boolean;
  quotes?: boolean;
  operations?: boolean;
  mobileApp?: boolean;
  juiceBar?: boolean;
  kitchenInventory?: boolean;
  locker?: boolean;
  inzanSmartLockers?: boolean;
  guestInvites?: boolean;
  qrCheckin?: boolean;
  pointsSystem?: boolean;
  wallet?: boolean;
  debtors?: boolean;
  unconfirmedMemberships?: boolean;
  frozenMembers?: boolean;
  // Core & Staff Modules
  workoutLibrary?: boolean;
  tasks?: boolean;
  bookings?: boolean;
  requests?: boolean;
  pendingApprovals?: boolean;
  appQrGenerator?: boolean;
  smartPwaInstaller?: boolean;
  coachPortal?: boolean;
  twilioBroadcasts?: boolean;
  redgitsMigration?: boolean;
  secondaryPackages?: boolean;
  packageBenefitsEngine?: boolean;
  clickToCall?: boolean;
  advancedPermissionMatrix?: boolean;
  splitTenderPayments?: boolean;
  webcamPhotoCapture?: boolean;
  turnstileGateControl?: boolean;
  requireNationalIdUpload?: boolean;
  requireNationalIdNumber?: boolean;
  repLocking?: boolean;
  corporateDiscounts?: boolean;
  photoComplianceAlerts?: boolean;
  // Premium Tier Modules
  callCenter?: boolean;
  lostAndFound?: boolean;
  complaints?: boolean;
  advancedReports?: boolean;
  surveys?: boolean;
  serviceCategoryTargets?: boolean;
  customMemberProfile?: boolean;
  classBookingSystem?: boolean;
  nutrition?: boolean;
  // Commercial Gym & Department Isolation Flags
  commercialGymWorkspaces?: boolean;
  salesPipelineStages?: '5-stage' | '7-stage';
  twoPersonApproval?: boolean;
  shiftHandover?: boolean;
  fitnessAssessmentQueue?: boolean;
  // Dynamic Edition Feature Toggles (toggleable per-tenant in Admin Hub)
  liveTelemetry?: boolean;
  guidedTourWizard?: boolean;
  simpleModeOtherGymTools?: boolean;
  salesHubSuite?: boolean;
  blacklistApprovalGate?: boolean;
  exactMemberSearch?: boolean;
  simpleModeSwitcher?: boolean;
  accountingHub?: boolean;
  debtorsSidebarTab?: boolean;
  dailyRevenueAudit?: boolean;
  paymentsTenderBreakdown?: boolean;
  monthFilterMembers?: boolean;
  executiveRedFlags?: boolean;
  dailyAttendanceReconciliation?: boolean;
}

export interface CallCenterLog {
  id: string;
  clientDocId?: string;
  memberId: string;
  memberName: string;
  memberPhone: string;
  memberStatus: string;
  packageData?: string;
  callType: 'Answer' | 'Not Interested' | 'No Answer' | 'Interested' | 'Social Media' | 'Follow Up' | 'Call Later';
  comment: string;
  source?: string;
  createdBy: string;
  createdByName?: string;
  createdAt: string;
  branch?: string;
  cooldownUntil?: string;
  reminderDate?: string;
  reminderTaskId?: string;
  reminderStatus?: 'pending' | 'completed';
  reminderCompletedAt?: string;
}

export interface LostFoundCategory {
  id: string;
  name: string;
  createdAt: string;
}

export interface LostFoundItem {
  id: string;
  itemName: string;
  name: string;
  description?: string;
  categoryId?: string;
  categoryName?: string;
  category?: string;
  foundDate: string;
  foundBy?: string;
  branch: string;
  photoURL?: string;
  status: 'Found' | 'Claimed' | 'Disposed';
  claimedBy?: string;
  claimedByName?: string;
  claimedDate?: string;
  disposedDate?: string;
  createdBy: string;
  createdAt: string;
}

export interface ComplaintCategory {
  id: string;
  name: string;
  createdAt: string;
}

export interface Complaint {
  id: string;
  title: string;
  description: string;
  categoryId?: string;
  categoryName?: string;
  category?: string;
  priority: 'Low' | 'Medium' | 'High' | 'Critical';
  status: 'Open' | 'In Progress' | 'Resolved' | 'Closed';
  memberId?: string;
  memberName?: string;
  branch?: string;
  resolutionNotes?: string;
  resolvedAt?: string;
  resolvedBy?: string;
  createdBy: string;
  createdByName?: string;
  createdAt: string;
  slaDeadline?: string;
  isEscalated?: boolean;
}

export interface SalesTransferLog {
  id: string;
  clientId: string;
  fromSalesId: string;
  fromSalesName: string;
  toSalesId: string;
  toSalesName: string;
  createdBy: string;
  createdByName?: string;
  createdAt: string;
}

export interface TrainerTransferLog {
  id: string;
  clientId: string;
  fromTrainerId: string;
  fromTrainerName: string;
  toTrainerId: string;
  toTrainerName: string;
  createdBy: string;
  createdByName?: string;
  createdAt: string;
}

export interface Tenant {
  id: string; // Matches subdomain
  subdomain: string;
  customDomain?: string;
  databaseId: string;
  gymName: string;
  status: 'active' | 'suspended';
  createdAt: string;
}

// ── Storefront CMS Types ──

export interface HeroSlide {
  id: string;
  title: string;
  subtitle: string;
  badgeText: string;
  badgeColor: 'white' | 'primary' | 'red' | 'green' | 'gold';
  imageUrl: string;
  ctaText: string;
  enabled: boolean;
  order: number;
}

export interface StorefrontSection {
  id: string;
  type: 'packages-kids' | 'packages-juniors' | 'packages-adults' | 'packages-all' | 'banner';
  title: string;
  subtitle?: string;
  imageUrl?: string;
  enabled: boolean;
  order: number;
}

export interface ScheduleEntry {
  id: string;
  className: string;
  coach: string;
  branch: string;
  days: string;
  time: string;
  enabled: boolean;
}

export interface OfferEntry {
  id: string;
  title: string;
  description: string;
  imageUrl?: string;
  badgeText?: string;
  validUntil?: string;
  enabled: boolean;
  order: number;
}

export interface BookingWindowConfig {
  defaultCutoffMinutes: number; // e.g., 90 or 120 minutes
  allowWalkInsViaAdminOnly: boolean; // true
}

export interface BranchLocation {
  branchName: string;
  displayName: string;
  address: string;
  mapUrl?: string;
  bookingWindow?: BookingWindowConfig;
  cutoffMinutes?: number;
}

export interface StorefrontMarketingConfig {
  metaPixelId?: string;
  metaPixelEnabled?: boolean;
  metaTestEventCode?: string;
  whatsappLeadNumber?: string;
}

export interface StorefrontConfig {
  heroSlides: HeroSlide[];
  sections: StorefrontSection[];
  tabs: {
    book: boolean;
    locations: boolean;
    schedule: boolean;
    announcements: boolean;
  };
  schedule: ScheduleEntry[];
  offers: OfferEntry[];
  packageDisplay: {
    showPrices: boolean;
    showSessionCount: boolean;
    showExpiryDays: boolean;
    allowAddToCart: boolean;
    groupBy: 'category' | 'branch' | 'none';
    categoryLabels: { kids: string; adults: string };
  };
  ctaText: string;
  ctaTextMember: string;
  branchLocations?: BranchLocation[];
  marketing?: StorefrontMarketingConfig;
}

export * from './types/corporate';

