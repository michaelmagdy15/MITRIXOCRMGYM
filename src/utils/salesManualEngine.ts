import type { Client, User } from '../types';
import { isClientBlacklisted } from './blacklist';
import { toValidDate } from './dateUtils';
import {
  isConvertedLead,
  isExpiredMemberForSales,
  isOutOfSelectionLead,
} from './salesPipelineBuckets';

/**
 * Official INZAN Athletics Performance Center Sales Manual (2026) Benchmarks & Policies
 */
export const INZAN_SALES_BENCHMARKS = {
  dailyContactsTarget: 45,
  weeklyToursMin: 12,
  weeklyToursStretch: 15,
  conversionRateTargetPct: 40,
  crmAccuracyTargetPct: 100,
  inboundResponseSlaMinutes: 15,
  walkInGreetSlaMinutes: 3,
  missedCallReturnSlaHours: 2,
  leadWarningDays: 45,
  leadExpiryDays: 60,
  operationStartDate: '2027-01-01',
  firstMonthRetentionDays: 30,
  vatRate: 0.14,
  quarterlyBonusThresholdPct: 120,
  consecutiveMissedMonthsTermination: 3,
  morningShiftStart: '10:00 AM',
  nightShiftEnd: '12:00 AM',
  mandatoryCta: 'Would you prefer to visit today, tomorrow, or later this week?',
  mandatoryCtaAr: 'تحب تشرفنا النهاردة ولا بكرة ولا آخر الأسبوع؟',
} as const;

export const INZAN_ROLE_PROGRESSION = [
  { role: 'Sales Team Member', requirement: 'Hit daily 45+ calls, 15m response target & 100% CRM completeness.' },
  { role: 'Senior Sales / Team Leader', requirement: '3 consecutive months ≥90% target + zero compliance violations.' },
  { role: 'Sales Manager Assistant', requirement: 'Coach pod tours, escalations & pipeline conversion ≥40%.' },
  { role: 'Sales Manager', requirement: 'Full team target achievement, Corporate B2B & policy governance.' },
] as const;

export const INZAN_FOUR_DISCIPLINES = [
  'Training',
  'Recovery',
  'Rehabilitation',
  'Nutrition',
] as const;

export const INZAN_TRAINING_ZONES = [
  'Powerlifting',
  'Russian Kettlebell',
  'Strongman',
  'Bodybuilding',
  'Cardio',
  'Mobility',
  'Track & Field',
  'Calisthenics',
  'Gymnastics',
  'Boxing Arena',
  'Studio',
] as const;

export interface ChannelScriptItem {
  id: 'walk_in' | 'call_in' | 'social_media' | 'referral' | 'invitation' | 'corporate';
  scenario: string;
  openingLine: string;
  framework: string;
  cta: string;
}

export const INZAN_CHANNEL_SCRIPTS: ChannelScriptItem[] = [
  {
    id: 'walk_in',
    scenario: 'Walk-In (Greet <= 3 min)',
    openingLine: 'Welcome to INZAN. My name is [Name]. What fitness goal are you currently working toward?',
    framework:
      'Greeting & Audit -> Transition onto the performance floor across relevant zones -> Recommend matched package.',
    cta: 'Visit today?',
  },
  {
    id: 'call_in',
    scenario: 'Call-In (Answer live / return <= 2h)',
    openingLine: 'Thank you for calling INZAN. Have you trained in a dedicated performance facility before?',
    framework:
      'Introduction & Goal Audit -> Booking Invitation ("The best way to understand INZAN is a physical walkthrough") -> Time Lock.',
    cta: 'We have times tomorrow morning or afternoon — which works best?',
  },
  {
    id: 'social_media',
    scenario: 'Social Media / DM (Reply <= 15 min)',
    openingLine: "Hi [Name], thank you for reaching out to INZAN. I'd be happy to find the perfect option for you.",
    framework:
      'Welcome -> Audit (coaching, open athletic floor access, or specialized recovery systems) -> Morning/Afternoon booking option. Never quote rates first.',
    cta: 'Morning or afternoon slot?',
  },
  {
    id: 'referral',
    scenario: 'Referral (Never Expires)',
    openingLine: 'Hi [Name], [Member Name] suggested I reach out because they train here and thought of you.',
    framework:
      'Member Reference Intro -> Complimentary facility tour & physical assessment invite -> Day Lock.',
    cta: 'What day this week would be most convenient?',
  },
  {
    id: 'invitation',
    scenario: 'Select Invitation',
    openingLine:
      "Hi [Name], we are inviting select performance-driven individuals to experience INZAN. I'd love to book you for a private consultation.",
    framework: 'Exclusive performance invite -> Audit physical goal -> Lock private 1-on-1 tour.',
    cta: 'Private consultation this week?',
  },
  {
    id: 'corporate',
    scenario: 'Corporate / B2B Proposal',
    openingLine: 'We specialize in corporate wellness that directly impacts employee focus and performance.',
    framework:
      'Route to Sales Manager / Corporate Lead -> Custom Tiers, Performance Challenges, Recovery Access -> Book B2B briefing.',
    cta: 'Request meeting',
  },
];

export const INZAN_TOUR_ACTS = [
  {
    act: 'Act I · Discovery',
    summary:
      'Welcome guest in uniform. Secure immediate goal diagnostic, injury history, and motivations; explain INZAN philosophy before stepping on the floor.',
  },
  {
    act: 'Act II · Showcase',
    summary:
      'Guided walkthrough: Open Gym -> Strength & Conditioning -> Recovery Suites -> Private Training -> Lockers -> Nutrition Services (highlighted across the 11 zones).',
  },
  {
    act: 'Act III · Solution',
    summary:
      'Recommend the exact package matched to stated goals, present pricing transparently after value alignment, handle objections, and ask clearly for the sale.',
  },
] as const;

export const INZAN_CLOSING_CHECKLIST = {
  beforeClose: [
    'Confirm package suitability against stated goals.',
    'Walk through session frequency, floor access, and value.',
    'Explain billing terms and payment options clearly.',
    'Confirm alignment on cancellation policy.',
    'Address all final objections professionally.',
    'Verify contact details and email routing are correct.',
    'Ask directly for the sale.',
  ],
  afterClose: [
    'Complete registration and input full member metadata into CRM immediately.',
    'Process payment and issue a digital receipt.',
    'Introduce the new member to Front Desk face-to-face.',
    'Schedule the first onboarding / performance assessment session.',
    'Deliver a sincere, professional thank-you — set 30-day first-month check-in.',
  ],
} as const;

export interface FollowUpTouchSpec {
  touchNumber: 1 | 2 | 3 | 4 | 5;
  dayOffset: number;
  timingLabel: string;
  objective: string;
}

export const INZAN_FOLLOWUP_SEQUENCE: FollowUpTouchSpec[] = [
  {
    touchNumber: 1,
    dayOffset: 0,
    timingLabel: 'Same Day',
    objective: 'Immediate connect and initial goal audit.',
  },
  {
    touchNumber: 2,
    dayOffset: 2,
    timingLabel: 'Day 2',
    objective: 'Address concerns / friction and reinforce value.',
  },
  {
    touchNumber: 3,
    dayOffset: 5,
    timingLabel: 'Day 5',
    objective: 'Highlight training methodology and value.',
  },
  {
    touchNumber: 4,
    dayOffset: 10,
    timingLabel: 'Day 10',
    objective: 'Offer an incentive or a targeted tour invitation.',
  },
  {
    touchNumber: 5,
    dayOffset: 15,
    timingLabel: 'Day 15',
    objective: 'Value-driven final contact and closeout.',
  },
];

export interface MandatoryCrmAuditResult {
  complete: boolean;
  filledCount: number;
  totalCount: number;
  accuracyPct: number;
  missingFields: string[];
}

/**
 * Validates the 5 Section 7 Mandatory CRM Fields before lead ownership/closing:
 * 1) Full Name & Active Phone
 * 2) Primary Fitness Goal (interest / goal)
 * 3) Preferred / Assigned Training Option (packageType / interest / askFor)
 * 4) Referral / Lead Source (source / comeFromType / advertisingSource)
 * 5) Assigned Follow-Up Task (nextFollowUpDate / nextReminderDate or scheduled follow-up)
 */
export function evaluateMandatoryCrmFields(lead: Partial<Client>): MandatoryCrmAuditResult {
  const missingFields: string[] = [];

  const hasNameAndPhone =
    String(lead.name || '').trim().length >= 2 &&
    String(lead.phone || '').replace(/\D/g, '').length >= 8;
  if (!hasNameAndPhone) missingFields.push('Full Name & Active Phone');

  const hasGoal = Boolean(
    String((lead as any).fitnessGoal || (lead as any).primaryGoal || lead.interest || '').trim() ||
      String((lead as any).notes || '').trim()
  );
  if (!hasGoal) missingFields.push('Primary Fitness Goal');

  const pkg = String(lead.packageType || '').trim();
  const hasTrainingOption = Boolean(
    (pkg && pkg !== 'None') ||
      String((lead as any).askFor || lead.interest || lead.category || '').trim()
  );
  if (!hasTrainingOption) missingFields.push('Preferred Training Option');

  const hasSource = Boolean(
    String(lead.source || lead.comeFromType || lead.advertisingSource || '').trim() ||
      String((lead as any).referredByClientId || '').trim()
  );
  if (!hasSource) missingFields.push('Referral / Lead Source');

  const hasFollowUp = Boolean(
    toValidDate((lead as any).nextFollowUpDate || lead.nextReminderDate) ||
      isConvertedLead(lead)
  );
  if (!hasFollowUp) missingFields.push('Assigned Follow-Up Task');

  const totalCount = 5;
  const filledCount = totalCount - missingFields.length;
  return {
    complete: missingFields.length === 0,
    filledCount,
    totalCount,
    accuracyPct: Math.round((filledCount / totalCount) * 100),
    missingFields,
  };
}

export interface LeadSlaStatus {
  status: 'contacted' | 'within_sla' | 'breached' | 'not_applicable';
  minutesElapsed: number;
  slaMinutes: number;
}

export interface SalesPolicyBenchmarksOverride {
  inboundSlaMinutes?: number;
  walkinSlaMinutes?: number;
  missedCallSlaMinutes?: number;
  followupCadenceDays?: number[];
  leadWarningDays?: number;
  leadExpiryDays?: number;
  autoUnassignEnabled?: boolean;
  operationStartDate?: string;
  autoUnassignSources?: string[];
  exemptReferralsFromAutoUnassign?: boolean;
}

/**
 * Evaluates uncontacted inbound lead response against INZAN SLAs:
 * - Walk-In: 3 minutes
 * - Call-In: 120 minutes (2 hours)
 * - Inbound Social / General Lead: 15 minutes
 */
export function evaluateLeadResponseSla(
  lead: Partial<Client>,
  now = new Date(),
  policy?: SalesPolicyBenchmarksOverride
): LeadSlaStatus {
  const inboundDefault = policy?.inboundSlaMinutes ?? INZAN_SALES_BENCHMARKS.inboundResponseSlaMinutes;
  const walkinDefault = policy?.walkinSlaMinutes ?? INZAN_SALES_BENCHMARKS.walkInGreetSlaMinutes;
  const callbackDefault = policy?.missedCallSlaMinutes ?? INZAN_SALES_BENCHMARKS.missedCallReturnSlaHours * 60;

  if (!lead || lead.isDeleted || isConvertedLead(lead) || isOutOfSelectionLead(lead) || isExpiredMemberForSales(lead)) {
    return { status: 'not_applicable', minutesElapsed: 0, slaMinutes: inboundDefault };
  }

  const hasContact = Boolean(
    toValidDate((lead as any).lastCalledAt || lead.lastContactDate || lead.lastCallDate) ||
      (Array.isArray(lead.interactions) && lead.interactions.length > 0) ||
      String(lead.lastCallText || lead.lastCall?.text || '').trim()
  );
  if (hasContact) {
    return { status: 'contacted', minutesElapsed: 0, slaMinutes: inboundDefault };
  }

  const createdDt = toValidDate(lead.createdAt);
  if (!createdDt) {
    return { status: 'not_applicable', minutesElapsed: 0, slaMinutes: inboundDefault };
  }

  const srcLower = String(lead.source || lead.comeFromType || '').trim().toLowerCase();
  let slaMinutes: number = inboundDefault;
  if (srcLower.includes('walk')) {
    slaMinutes = walkinDefault;
  } else if (srcLower === 'call in' || srcLower === 'calls in') {
    slaMinutes = callbackDefault;
  }

  const minutesElapsed = Math.max(0, Math.round((now.getTime() - createdDt.getTime()) / 60_000));
  return {
    status: minutesElapsed > slaMinutes ? 'breached' : 'within_sla',
    minutesElapsed,
    slaMinutes,
  };
}

export interface FollowUpTouchStatus {
  touchNumber: 1 | 2 | 3 | 4 | 5;
  timingLabel: string;
  objective: string;
  daysSinceCreated: number;
  isOverdue: boolean;
}

/**
 * Maps an open lead onto the 5-touch Day 0 / Day 2 / Day 5 / Day 10 / Day 15 cadence.
 */
export function evaluateFollowUpTouch(
  lead: Partial<Client>,
  now = new Date(),
  policy?: SalesPolicyBenchmarksOverride
): FollowUpTouchStatus {
  const createdDt = toValidDate(lead.createdAt) || now;
  const daysSinceCreated = Math.max(
    0,
    Math.floor((now.getTime() - createdDt.getTime()) / 86_400_000)
  );
  const interactionsCount = Array.isArray(lead.interactions) ? lead.interactions.length : 0;
  const completedTouches = Math.max(
    interactionsCount,
    lead.lastContactDate || (lead as any).lastCalledAt || lead.lastCallText ? 1 : 0
  );

  const nextIdx = Math.min(4, completedTouches);
  const spec = INZAN_FOLLOWUP_SEQUENCE[nextIdx] || INZAN_FOLLOWUP_SEQUENCE[4]!;
  const customOffsets = policy?.followupCadenceDays;
  const effectiveOffset =
    Array.isArray(customOffsets) && customOffsets.length === 5
      ? Number(customOffsets[nextIdx] ?? spec.dayOffset)
      : spec.dayOffset;
  const effectiveLabel = effectiveOffset === 0 ? 'Same Day' : `Day ${effectiveOffset}`;

  const isOverdue =
    !isConvertedLead(lead) &&
    !isOutOfSelectionLead(lead) &&
    !isExpiredMemberForSales(lead) &&
    daysSinceCreated > effectiveOffset;

  return {
    touchNumber: spec.touchNumber,
    timingLabel: effectiveLabel,
    objective: spec.objective,
    daysSinceCreated,
    isOverdue,
  };
}

export type LeadFollowUpExpiryStatus =
  | 'active'
  | 'warning_due'
  | 'ownership_expired'
  | 'owner_reminder_due'
  | 'pre_operation_grace'
  | 'not_applicable';

export interface LeadFollowUpExpiryResult {
  status: LeadFollowUpExpiryStatus;
  isOwnershipExpired: boolean;
  isWarningDue: boolean;
  isReminderDue: boolean;
  isPreOperationGrace: boolean;
  isReferralOrInvitation: boolean;
  anchorDateIso: string | null;
  expiresAtIso: string | null;
  operationStartDateIso: string | null;
  daysSinceLastComment: number;
  daysRemaining: number;
}

/**
 * Referrals and Invitations NEVER lose rep ownership on follow-up expiry.
 * They only raise an owner accountability reminder after 60 days without a comment.
 */
export function isReferralOrInvitationLead(lead: Partial<Client>): boolean {
  if (!lead) return false;
  const anyLead = lead as any;
  if (Boolean(anyLead.referredByClientId) || Boolean(anyLead.guestOf)) {
    return true;
  }
  const fields = [
    lead.source,
    lead.comeFromType,
    lead.advertisingSource,
    anyLead.typeOfClient,
    lead.category,
  ]
    .map((v) => String(v || '').trim().toLowerCase())
    .filter(Boolean);

  return fields.some(
    (s) =>
      s.includes('referral') ||
      s.includes('word of mouth') ||
      s.includes('wordofmouth') ||
      s.includes('word-of-mouth') ||
      s.includes('invit') ||
      s.includes('guest pass') ||
      s.includes('guest_pass')
  );
}

export function isActiveOrProtectedMemberForAutoUnassign(lead: Partial<Client>, now = new Date()): boolean {
  if (!lead) return false;
  const anyLead = lead as any;
  const statusLower = String(lead.status || '').trim().toLowerCase();
  if (
    statusLower === 'active' ||
    statusLower === 'hold' ||
    statusLower === 'frozen' ||
    statusLower === 'nearly expired' ||
    statusLower === 'nearly_expired' ||
    statusLower === 'merged' ||
    Boolean(anyLead.isFrozen) ||
    Boolean(anyLead.mergedInto)
  ) {
    return true;
  }
  const todayIso = now.toISOString().slice(0, 10);
  if (Array.isArray(lead.packages) && lead.packages.length > 0) {
    const hasLivePkg = lead.packages.some((p: any) => {
      if (!p || typeof p !== 'object') return false;
      const ps = String(p.status || '').trim().toLowerCase();
      if (ps === 'frozen' || p.isFrozen === true) return true;
      const endIso = typeof (p.endDate ?? p.expiryDate) === 'string' ? String(p.endDate ?? p.expiryDate).trim().slice(0, 10) : '';
      if (ps === 'active' && (!endIso || endIso >= todayIso)) return true;
      return false;
    });
    if (hasLivePkg) return true;
  }
  if (isConvertedLead(lead) && !isExpiredMemberForSales(lead)) {
    return true;
  }
  return false;
}

export function matchesAutoUnassignSource(lead: Partial<Client>, allowedSources?: string[]): boolean {
  if (!allowedSources || allowedSources.length === 0) return true;
  const normalizedAllowed = allowedSources.map((s) => String(s || '').trim().toLowerCase()).filter(Boolean);
  if (normalizedAllowed.length === 0 || normalizedAllowed.includes('all')) return true;

  const statusLower = String(lead.status || '').trim().toLowerCase();
  if (statusLower === 'expired' && normalizedAllowed.some((s) => s.includes('expired'))) {
    return true;
  }

  const anyLead = lead as any;
  const candidates = [
    lead.source,
    lead.comeFromType,
    lead.advertisingSource,
    lead.category,
    anyLead.typeOfClient,
  ]
    .map((v) => String(v || '').trim().toLowerCase())
    .filter(Boolean);

  if (candidates.length === 0) {
    return normalizedAllowed.includes('other') || normalizedAllowed.includes('unassigned');
  }
  return normalizedAllowed.some((allowed) =>
    candidates.some((cand) => cand === allowed || cand.includes(allowed) || allowed.includes(cand))
  );
}

/**
 * Resolves the newest logged comment / call / interaction / assignment date for the 60-day clock.
 * Falls back to `createdAt` when no comment/activity exists yet.
 * Every new comment (including No Answer / Not Interested) or fresh assignment resets the clock.
 */
export function resolveLatestCommentOrContactDate(lead: Partial<Client>): Date | null {
  if (!lead) return null;
  const anyLead = lead as any;
  const rawCandidates: unknown[] = [
    anyLead.lastComment?.createdAt,
    anyLead.lastComment?.date,
    anyLead.lastComment?.timestamp,
    anyLead.lastCommentDate,
    anyLead.lastCommentSummary?.date,
    anyLead.lastCall?.date,
    anyLead.lastCallDate,
    lead.lastContactDate,
    anyLead.lastCalledAt,
    anyLead.assignedAt,
    anyLead.transferredAt,
  ];

  if (Array.isArray(lead.comments)) {
    for (const c of lead.comments) {
      if (!c) continue;
      rawCandidates.push((c as any).createdAt || (c as any).date || (c as any).timestamp);
    }
  }
  if (Array.isArray(lead.interactions)) {
    for (const i of lead.interactions) {
      if (!i) continue;
      rawCandidates.push((i as any).date || (i as any).createdAt || (i as any).timestamp);
    }
  }

  let latestCommentMs = -Infinity;
  for (const raw of rawCandidates) {
    const dt = toValidDate(raw);
    if (dt && dt.getTime() > latestCommentMs) {
      latestCommentMs = dt.getTime();
    }
  }

  if (Number.isFinite(latestCommentMs) && latestCommentMs > 0) {
    return new Date(latestCommentMs);
  }
  return toValidDate(lead.createdAt);
}

/**
 * Evaluates the 2-month (60-day) Follow-Up Clock + 1.5-month (45-day) Warning Alarm + Operation Day Grace:
 * - Active / Hold / Frozen / Nearly Expired members are ALWAYS excluded (`not_applicable`).
 * - Before `operationStartDate`, returns `pre_operation_grace` (zero leads stripped prematurely).
 * - Clock baseline is `max(latestCommentOrAssignmentDate, operationStartDate)` so existing leads get a full
 *   45-day warning alarm (2 weeks before 60-day auto-unassign) starting from Operation Day.
 */
export function evaluateLeadFollowUpExpiry(
  lead: Partial<Client>,
  now = new Date(),
  policy?: SalesPolicyBenchmarksOverride
): LeadFollowUpExpiryResult {
  const expiryDays = Math.max(7, Number(policy?.leadExpiryDays ?? INZAN_SALES_BENCHMARKS.leadExpiryDays));
  const warningDays = Math.min(
    expiryDays - 1,
    Math.max(1, Number(policy?.leadWarningDays ?? INZAN_SALES_BENCHMARKS.leadWarningDays))
  );
  const rawOpStart =
    policy?.operationStartDate === undefined
      ? INZAN_SALES_BENCHMARKS.operationStartDate
      : policy.operationStartDate;
  const opStartStr =
    typeof rawOpStart === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawOpStart.trim())
      ? rawOpStart.trim()
      : null;

  const notApplicable: LeadFollowUpExpiryResult = {
    status: 'not_applicable',
    isOwnershipExpired: false,
    isWarningDue: false,
    isReminderDue: false,
    isPreOperationGrace: false,
    isReferralOrInvitation: false,
    anchorDateIso: null,
    expiresAtIso: null,
    operationStartDateIso: opStartStr,
    daysSinceLastComment: 0,
    daysRemaining: expiryDays,
  };

  if (policy?.autoUnassignEnabled === false) {
    return notApplicable;
  }
  if (!lead || lead.isDeleted || isClientBlacklisted(lead)) {
    return notApplicable;
  }
  if (isActiveOrProtectedMemberForAutoUnassign(lead, now)) {
    return notApplicable;
  }
  if (!matchesAutoUnassignSource(lead, policy?.autoUnassignSources)) {
    return notApplicable;
  }

  const isReferralOrInvitation = isReferralOrInvitationLead(lead);
  const exemptReferrals = policy?.exemptReferralsFromAutoUnassign !== false;

  const opStartDt = opStartStr ? new Date(`${opStartStr}T00:00:00.000Z`) : null;
  if (opStartDt && !Number.isNaN(opStartDt.getTime()) && now.getTime() < opStartDt.getTime()) {
    const graceExpiresAt = new Date(opStartDt.getTime() + expiryDays * 86_400_000);
    return {
      status: 'pre_operation_grace',
      isOwnershipExpired: false,
      isWarningDue: false,
      isReminderDue: false,
      isPreOperationGrace: true,
      isReferralOrInvitation,
      anchorDateIso: opStartDt.toISOString(),
      expiresAtIso: graceExpiresAt.toISOString(),
      operationStartDateIso: opStartStr,
      daysSinceLastComment: 0,
      daysRemaining: expiryDays,
    };
  }

  const rawAnchor = resolveLatestCommentOrContactDate(lead) || opStartDt;
  if (!rawAnchor) {
    return {
      ...notApplicable,
      isReferralOrInvitation,
    };
  }

  const effectiveAnchor =
    opStartDt && !Number.isNaN(opStartDt.getTime()) && opStartDt.getTime() > rawAnchor.getTime()
      ? opStartDt
      : rawAnchor;

  const daysSinceLastComment = Math.max(
    0,
    Math.floor((now.getTime() - effectiveAnchor.getTime()) / 86_400_000)
  );
  const expiresAt = new Date(effectiveAnchor.getTime() + expiryDays * 86_400_000);
  const daysRemaining = expiryDays - daysSinceLastComment;

  if (daysSinceLastComment >= expiryDays) {
    if (exemptReferrals && isReferralOrInvitation) {
      return {
        status: 'owner_reminder_due',
        isOwnershipExpired: false,
        isWarningDue: false,
        isReminderDue: true,
        isPreOperationGrace: false,
        isReferralOrInvitation: true,
        anchorDateIso: effectiveAnchor.toISOString(),
        expiresAtIso: expiresAt.toISOString(),
        operationStartDateIso: opStartStr,
        daysSinceLastComment,
        daysRemaining,
      };
    }
    return {
      status: 'ownership_expired',
      isOwnershipExpired: true,
      isWarningDue: false,
      isReminderDue: false,
      isPreOperationGrace: false,
      isReferralOrInvitation,
      anchorDateIso: effectiveAnchor.toISOString(),
      expiresAtIso: expiresAt.toISOString(),
      operationStartDateIso: opStartStr,
      daysSinceLastComment,
      daysRemaining,
    };
  }

  if (daysSinceLastComment >= warningDays) {
    return {
      status: 'warning_due',
      isOwnershipExpired: false,
      isWarningDue: true,
      isReminderDue: false,
      isPreOperationGrace: false,
      isReferralOrInvitation,
      anchorDateIso: effectiveAnchor.toISOString(),
      expiresAtIso: expiresAt.toISOString(),
      operationStartDateIso: opStartStr,
      daysSinceLastComment,
      daysRemaining,
    };
  }

  return {
    status: 'active',
    isOwnershipExpired: false,
    isWarningDue: false,
    isReminderDue: false,
    isPreOperationGrace: false,
    isReferralOrInvitation,
    anchorDateIso: effectiveAnchor.toISOString(),
    expiresAtIso: expiresAt.toISOString(),
    operationStartDateIso: opStartStr,
    daysSinceLastComment,
    daysRemaining,
  };
}

/**
 * Section 7 Lead Expiry:
 * - A lead expires 60 days (2 months) after creation or last logged comment (any outcome).
 * - Referrals & Invitations NEVER lose ownership (`false`), though they still trigger owner reminders.
 */
export function isLeadExpiredByManual(lead: Partial<Client>, now = new Date()): boolean {
  return evaluateLeadFollowUpExpiry(lead, now).isOwnershipExpired;
}

export interface SalesManualComplianceSummary {
  slaBreachedLeads: Client[];
  incompleteCrmLeads: Client[];
  crmAccuracyPct: number;
  overdueTouchLeads: Client[];
  warning45dLeads: Client[];
  expiredInactiveLeads: Client[];
  referralInviteReminders: Client[];
  firstMonthRetentionChecks: Client[];
  weeklyToursBooked: number;
  weeklyToursTarget: number;
}

/**
 * Computes live Sales Manual compliance KPIs across scoped leads and new members.
 */
export function computeSalesManualCompliance(
  scopedLeads: Client[],
  allClients: Client[],
  repUser?: User | null,
  now = new Date(),
  policyOverride?: SalesPolicyBenchmarksOverride
): SalesManualComplianceSummary {
  const slaBreachedLeads: Client[] = [];
  const incompleteCrmLeads: Client[] = [];
  const overdueTouchLeads: Client[] = [];
  const warning45dLeads: Client[] = [];
  const expiredInactiveLeads: Client[] = [];
  const referralInviteReminders: Client[] = [];

  let crmScoreSum = 0;
  let openLeadCount = 0;
  let weeklyToursBooked = 0;
  const sevenDaysAgoMs = now.getTime() - 7 * 86_400_000;

  for (const lead of scopedLeads) {
    if (!lead || lead.isDeleted || isConvertedLead(lead) || isExpiredMemberForSales(lead)) {
      continue;
    }

    const expiry = evaluateLeadFollowUpExpiry(lead, now, policyOverride);
    if (expiry.isOwnershipExpired) expiredInactiveLeads.push(lead);
    else if (expiry.isWarningDue) warning45dLeads.push(lead);
    else if (expiry.isReminderDue) referralInviteReminders.push(lead);

    if (isOutOfSelectionLead(lead)) {
      continue;
    }
    openLeadCount += 1;

    const sla = evaluateLeadResponseSla(lead, now);
    if (sla.status === 'breached') slaBreachedLeads.push(lead);

    const crmAudit = evaluateMandatoryCrmFields(lead);
    crmScoreSum += crmAudit.accuracyPct;
    if (!crmAudit.complete) incompleteCrmLeads.push(lead);

    const touch = evaluateFollowUpTouch(lead, now);
    if (touch.isOverdue) overdueTouchLeads.push(lead);

    const stageLower = String(lead.stage || '').trim().toLowerCase();
    const visitDt = toValidDate(lead.trialDate || lead.expectedVisitDate || lead.updatedAt || lead.createdAt);
    if (
      visitDt &&
      visitDt.getTime() >= sevenDaysAgoMs &&
      (stageLower === 'trial' || stageLower === 'trial/visit' || Boolean(lead.trialDate || lead.expectedVisitDate))
    ) {
      weeklyToursBooked += 1;
    }
  }

  const repId = repUser?.id || '';
  const repNameLower = String(repUser?.name || '').trim().toLowerCase();
  const thirtyDaysAgoMs = now.getTime() - INZAN_SALES_BENCHMARKS.firstMonthRetentionDays * 86_400_000;

  // Section 17: First-Month Check — reach out to every new athlete within 30 days of joining
  const firstMonthRetentionChecks = (allClients || []).filter((c) => {
    if (!c || c.isDeleted || c.status !== 'Active') return false;
    if (repUser) {
      const matchesRep =
        (repId && (c.assignedTo === repId || c.salesRep === repId)) ||
        (repNameLower &&
          (String(c.salesName || '').trim().toLowerCase() === repNameLower ||
            String(c.salesRep || '').trim().toLowerCase() === repNameLower));
      if (!matchesRep) return false;
    }
    const startDt = toValidDate(c.startDate || (c as any).convertedAt || c.createdAt);
    if (!startDt) return false;
    return startDt.getTime() >= thirtyDaysAgoMs && startDt.getTime() <= now.getTime();
  });

  const crmAccuracyPct =
    openLeadCount > 0 ? Math.round(crmScoreSum / openLeadCount) : 100;

  return {
    slaBreachedLeads,
    incompleteCrmLeads,
    crmAccuracyPct,
    overdueTouchLeads,
    warning45dLeads,
    expiredInactiveLeads,
    referralInviteReminders,
    firstMonthRetentionChecks,
    weeklyToursBooked,
    weeklyToursTarget: policyOverride?.weeklyToursTarget ?? INZAN_SALES_BENCHMARKS.weeklyToursMin,
  };
}
