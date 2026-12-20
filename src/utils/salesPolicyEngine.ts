import type { Attendance, Client, Package, Payment, User } from '../types';
import { isAssignableSalesUser } from '../constants';
import { getEffectivePaymentCollected } from './pricing';
import { toValidDate } from './dateUtils';
import {
  evaluateFollowUpTouch,
  evaluateLeadFollowUpExpiry,
  evaluateMandatoryCrmFields,
  INZAN_SALES_BENCHMARKS,
  isReferralOrInvitationLead,
  MandatoryCrmAuditResult,
} from './salesManualEngine';
import {
  isCalledToday,
  isConvertedLead,
  isExpiredMemberForSales,
  isOutOfSelectionLead,
} from './salesPipelineBuckets';
import { isClientBlacklisted } from './blacklist';

export interface CommissionTierRule {
  min: number;
  max: number;
  rate: number;
  label: string;
}

export const AUTO_UNASSIGN_SOURCE_OPTIONS = [
  'Instagram',
  'Facebook',
  'TikTok',
  'Walk-in',
  'Call In',
  'Website',
  'WhatsApp',
  'Ads',
  'Campaign',
  'Expired Member',
] as const;

export interface SalesPolicySettings {
  inboundSlaMinutes: number;
  walkinSlaMinutes: number;
  missedCallSlaMinutes: number;
  ownershipClaimTimeoutMinutes: number;
  overdueReleaseHours: number;
  followupCadenceDays: [number, number, number, number, number];
  leadWarningDays: number;
  leadExpiryDays: number;
  autoUnassignEnabled: boolean;
  operationStartDate: string;
  autoUnassignSources: string[];
  exemptReferralsFromAutoUnassign: boolean;
  dailyCallsTarget: number;
  weeklyToursTarget: number;
  conversionRateTarget: number;
  callsToBookingTarget: number | null;
  vatDeductionPercent: number;
  commissionTiers: CommissionTierRule[];
  quarterlyBonusThresholdPercent: number;
  renewalOutreachWindowsDays: number[];
  ghostAthleteInactiveDays: number;
  advocateStreakCheckins30d: number;
  supervisorRoleLabel: string;
  disciplines: string[];
  trainingZones: string[];
  upsellCatalog: string[];
  corporateTiers: string[];
  paymentMethods: string[];
  cancellationPolicyText: string;
  mandatoryCta: string;
  mandatoryCtaAr: string;
}

export const DEFAULT_COMMISSION_TIERS: CommissionTierRule[] = [
  { min: 0, max: 79.99, rate: 0, label: '<80% (0% Base)' },
  { min: 80, max: 99.99, rate: 5, label: '80–99% (5% Tier 1)' },
  { min: 100, max: 119.99, rate: 5.5, label: '100–119% (5.5% Target Hit)' },
  { min: 120, max: 149.99, rate: 6, label: '120–149% (6% + Quarterly Bonus)' },
  { min: 150, max: 199.99, rate: 6.5, label: '150–199% (6.5% Surge)' },
  { min: 200, max: 9999, rate: 7, label: '200%+ (7% Max Accelerator)' },
];

export const DEFAULT_SALES_POLICY_SETTINGS: SalesPolicySettings = {
  inboundSlaMinutes: 15,
  walkinSlaMinutes: 3,
  missedCallSlaMinutes: 120,
  ownershipClaimTimeoutMinutes: 15,
  overdueReleaseHours: 24,
  followupCadenceDays: [0, 2, 5, 10, 15],
  leadWarningDays: 45,
  leadExpiryDays: 60,
  autoUnassignEnabled: true,
  operationStartDate: '2027-01-01',
  autoUnassignSources: ['ALL'],
  exemptReferralsFromAutoUnassign: true,
  dailyCallsTarget: 45,
  weeklyToursTarget: 12,
  conversionRateTarget: 40,
  callsToBookingTarget: null,
  vatDeductionPercent: 14,
  commissionTiers: DEFAULT_COMMISSION_TIERS,
  quarterlyBonusThresholdPercent: 120,
  renewalOutreachWindowsDays: [30, 14, 7],
  ghostAthleteInactiveDays: 7,
  advocateStreakCheckins30d: 12,
  supervisorRoleLabel: 'Senior Sales / Team Leader',
  disciplines: ['Training', 'Recovery', 'Rehabilitation', 'Nutrition'],
  trainingZones: [
    'Powerlifting',
    'Calisthenics',
    'Russian Kettlebell',
    'Strongman',
    'Gymnastics',
    'Boxing Arena',
    'Bodybuilding',
    'Studio',
    'Cardio',
    'Mobility',
    'Track & Field',
  ],
  upsellCatalog: [
    'Personal Training (PT)',
    'Boxing & Gymnastics Classes',
    'Recovery Suites (Ice Bath / Sauna)',
    'Clinical Nutrition Plan',
  ],
  corporateTiers: [
    'Corporate Tier A (10–25 Staff · 15%)',
    'Corporate Tier B (26–50 Staff · 20%)',
    'Corporate Enterprise (50+ Staff · Custom)',
  ],
  paymentMethods: ['Cash', 'Visa / Mastercard', 'Instapay', 'ValU / Installments', 'Bank Transfer'],
  cancellationPolicyText:
    'Memberships follow INZAN Athletics official freeze, transfer, and cancellation policy. All billing cycles and cancellation terms must be aligned before payment.',
  mandatoryCta: INZAN_SALES_BENCHMARKS.mandatoryCta,
  mandatoryCtaAr: INZAN_SALES_BENCHMARKS.mandatoryCtaAr,
};

export function normalizeSalesPolicy(raw?: Partial<SalesPolicySettings> | null): SalesPolicySettings {
  if (!raw) return { ...DEFAULT_SALES_POLICY_SETTINGS };
  const cadenceRaw = Array.isArray(raw.followupCadenceDays) && raw.followupCadenceDays.length === 5
    ? (raw.followupCadenceDays.map((n) => Math.max(0, Math.round(Number(n) || 0))) as [number, number, number, number, number])
    : DEFAULT_SALES_POLICY_SETTINGS.followupCadenceDays;

  const tiersRaw =
    Array.isArray(raw.commissionTiers) && raw.commissionTiers.length >= 2
      ? raw.commissionTiers.map((t) => ({
          min: Number(t.min) || 0,
          max: Number(t.max) || 9999,
          rate: Number(t.rate) || 0,
          label: String(t.label || `${t.min}%+ (${t.rate}%)`),
        }))
      : DEFAULT_COMMISSION_TIERS;

  const renewalWindows =
    Array.isArray(raw.renewalOutreachWindowsDays) && raw.renewalOutreachWindowsDays.length > 0
      ? raw.renewalOutreachWindowsDays
          .map((d) => Math.max(1, Math.round(Number(d) || 0)))
          .sort((a, b) => b - a)
      : DEFAULT_SALES_POLICY_SETTINGS.renewalOutreachWindowsDays;

  return {
    ...DEFAULT_SALES_POLICY_SETTINGS,
    ...raw,
    inboundSlaMinutes: Math.max(1, Number(raw.inboundSlaMinutes) || DEFAULT_SALES_POLICY_SETTINGS.inboundSlaMinutes),
    walkinSlaMinutes: Math.max(1, Number(raw.walkinSlaMinutes) || DEFAULT_SALES_POLICY_SETTINGS.walkinSlaMinutes),
    missedCallSlaMinutes: Math.max(5, Number(raw.missedCallSlaMinutes) || DEFAULT_SALES_POLICY_SETTINGS.missedCallSlaMinutes),
    ownershipClaimTimeoutMinutes: Math.max(
      1,
      Number(raw.ownershipClaimTimeoutMinutes) || DEFAULT_SALES_POLICY_SETTINGS.ownershipClaimTimeoutMinutes
    ),
    overdueReleaseHours: Math.max(1, Number(raw.overdueReleaseHours) || DEFAULT_SALES_POLICY_SETTINGS.overdueReleaseHours),
    followupCadenceDays: cadenceRaw,
    leadExpiryDays: Math.max(7, Number(raw.leadExpiryDays) || DEFAULT_SALES_POLICY_SETTINGS.leadExpiryDays),
    leadWarningDays: Math.max(
      1,
      Math.min(
        Math.max(7, Number(raw.leadExpiryDays) || DEFAULT_SALES_POLICY_SETTINGS.leadExpiryDays) - 1,
        Number(raw.leadWarningDays) || DEFAULT_SALES_POLICY_SETTINGS.leadWarningDays
      )
    ),
    autoUnassignEnabled:
      raw.autoUnassignEnabled === undefined ? DEFAULT_SALES_POLICY_SETTINGS.autoUnassignEnabled : Boolean(raw.autoUnassignEnabled),
    operationStartDate:
      typeof raw.operationStartDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.operationStartDate.trim())
        ? raw.operationStartDate.trim()
        : DEFAULT_SALES_POLICY_SETTINGS.operationStartDate,
    autoUnassignSources:
      Array.isArray(raw.autoUnassignSources) && raw.autoUnassignSources.length > 0
        ? raw.autoUnassignSources.map((s) => String(s || '').trim()).filter(Boolean)
        : DEFAULT_SALES_POLICY_SETTINGS.autoUnassignSources,
    exemptReferralsFromAutoUnassign:
      raw.exemptReferralsFromAutoUnassign === undefined
        ? DEFAULT_SALES_POLICY_SETTINGS.exemptReferralsFromAutoUnassign
        : Boolean(raw.exemptReferralsFromAutoUnassign),
    dailyCallsTarget: Math.max(1, Number(raw.dailyCallsTarget) || DEFAULT_SALES_POLICY_SETTINGS.dailyCallsTarget),
    weeklyToursTarget: Math.max(1, Number(raw.weeklyToursTarget) || DEFAULT_SALES_POLICY_SETTINGS.weeklyToursTarget),
    conversionRateTarget: Math.max(1, Number(raw.conversionRateTarget) || DEFAULT_SALES_POLICY_SETTINGS.conversionRateTarget),
    callsToBookingTarget:
      raw.callsToBookingTarget === null || raw.callsToBookingTarget === undefined || raw.callsToBookingTarget === ('' as any)
        ? null
        : Math.max(1, Number(raw.callsToBookingTarget)),
    vatDeductionPercent: Math.max(0, Math.min(50, Number(raw.vatDeductionPercent ?? DEFAULT_SALES_POLICY_SETTINGS.vatDeductionPercent))),
    commissionTiers: tiersRaw,
    quarterlyBonusThresholdPercent: Math.max(
      100,
      Number(raw.quarterlyBonusThresholdPercent) || DEFAULT_SALES_POLICY_SETTINGS.quarterlyBonusThresholdPercent
    ),
    renewalOutreachWindowsDays: renewalWindows,
    ghostAthleteInactiveDays: Math.max(
      3,
      Number(raw.ghostAthleteInactiveDays) || DEFAULT_SALES_POLICY_SETTINGS.ghostAthleteInactiveDays
    ),
    advocateStreakCheckins30d: Math.max(
      4,
      Number(raw.advocateStreakCheckins30d) || DEFAULT_SALES_POLICY_SETTINGS.advocateStreakCheckins30d
    ),
    disciplines:
      Array.isArray(raw.disciplines) && raw.disciplines.length > 0
        ? raw.disciplines
        : DEFAULT_SALES_POLICY_SETTINGS.disciplines,
    trainingZones:
      Array.isArray(raw.trainingZones) && raw.trainingZones.length > 0
        ? raw.trainingZones
        : DEFAULT_SALES_POLICY_SETTINGS.trainingZones,
    upsellCatalog:
      Array.isArray(raw.upsellCatalog) && raw.upsellCatalog.length > 0
        ? raw.upsellCatalog
        : DEFAULT_SALES_POLICY_SETTINGS.upsellCatalog,
    corporateTiers:
      Array.isArray(raw.corporateTiers) && raw.corporateTiers.length > 0
        ? raw.corporateTiers
        : DEFAULT_SALES_POLICY_SETTINGS.corporateTiers,
    paymentMethods:
      Array.isArray(raw.paymentMethods) && raw.paymentMethods.length > 0
        ? raw.paymentMethods
        : DEFAULT_SALES_POLICY_SETTINGS.paymentMethods,
  };
}

export interface SlaPulseEvaluation {
  channel: 'walk_in' | 'call_in' | 'inbound';
  channelLabel: string;
  slaMinutes: number;
  minutesElapsed: number;
  secondsRemaining: number;
  pctRemaining: number;
  urgency: 'green' | 'amber' | 'red' | 'breached' | 'logged';
  claimState: 'unclaimed' | 'claimed_active' | 'shark_tank_pool' | 'logged';
  claimSecondsLeft: number;
  isOverdueRelease: boolean;
}

export function evaluateSlaPulse(
  lead: Partial<Client>,
  policy: SalesPolicySettings = DEFAULT_SALES_POLICY_SETTINGS,
  now = new Date()
): SlaPulseEvaluation {
  const srcLower = String(lead.source || lead.comeFromType || '').trim().toLowerCase();
  let channel: SlaPulseEvaluation['channel'] = 'inbound';
  let channelLabel = `${policy.inboundSlaMinutes}m Inbound`;
  let slaMinutes = policy.inboundSlaMinutes;

  if (srcLower.includes('walk') || Boolean((lead as any).isWalkIn)) {
    channel = 'walk_in';
    slaMinutes = policy.walkinSlaMinutes;
    channelLabel = `${policy.walkinSlaMinutes}m Walk-In`;
  } else if (srcLower === 'call in' || srcLower === 'calls in') {
    channel = 'call_in';
    slaMinutes = policy.missedCallSlaMinutes;
    channelLabel = `${Math.round(policy.missedCallSlaMinutes / 60)}h Callback`;
  }

  const hasContact = Boolean(
    toValidDate((lead as any).lastCalledAt || lead.lastContactDate || lead.lastCallDate) ||
      (Array.isArray(lead.interactions) && lead.interactions.length > 0) ||
      String(lead.lastCallText || lead.lastCall?.text || '').trim() ||
      Boolean((lead as any).lastComment?.text)
  );

  // Check 24h overdue follow-up release rule
  const followDt = toValidDate((lead as any).nextFollowUpDate || lead.nextReminderDate);
  const lastActivityDt = toValidDate((lead as any).lastCalledAt || lead.lastContactDate || lead.lastCallDate);
  let isOverdueRelease = false;
  if (followDt && now.getTime() - followDt.getTime() >= policy.overdueReleaseHours * 3_600_000) {
    if (!lastActivityDt || lastActivityDt.getTime() < followDt.getTime()) {
      isOverdueRelease = true;
    }
  }

  // Active 15m claim lock
  const claimExpiresDt = toValidDate(lead.claimExpiresAt);
  const claimActive = Boolean(lead.claimedBy && claimExpiresDt && claimExpiresDt.getTime() > now.getTime());
  const claimExpiredWithoutLog = Boolean(lead.claimedBy && claimExpiresDt && claimExpiresDt.getTime() <= now.getTime() && !hasContact);
  const claimSecondsLeft = claimActive && claimExpiresDt
    ? Math.max(0, Math.floor((claimExpiresDt.getTime() - now.getTime()) / 1000))
    : 0;

  if (hasContact && !isOverdueRelease) {
    return {
      channel,
      channelLabel,
      slaMinutes,
      minutesElapsed: 0,
      secondsRemaining: slaMinutes * 60,
      pctRemaining: 100,
      urgency: 'logged',
      claimState: 'logged',
      claimSecondsLeft: 0,
      isOverdueRelease: false,
    };
  }

  const createdDt = toValidDate(lead.createdAt) || now;
  const elapsedSeconds = Math.max(0, Math.floor((now.getTime() - createdDt.getTime()) / 1000));
  const totalSlaSeconds = slaMinutes * 60;
  const secondsRemaining = Math.max(0, totalSlaSeconds - elapsedSeconds);
  const minutesElapsed = Math.round(elapsedSeconds / 60);
  const pctRemaining = totalSlaSeconds > 0 ? Math.max(0, Math.min(100, Math.round((secondsRemaining / totalSlaSeconds) * 100))) : 0;

  let urgency: SlaPulseEvaluation['urgency'] = 'green';
  if (secondsRemaining <= 0) urgency = 'breached';
  else if (pctRemaining < 25) urgency = 'red';
  else if (pctRemaining <= 60) urgency = 'amber';

  const isUnownedOrExpired =
    isOverdueRelease ||
    claimExpiredWithoutLog ||
    (!hasContact && secondsRemaining <= 0) ||
    (!lead.assignedTo && !lead.salesName && !lead.claimedBy);

  const claimState: SlaPulseEvaluation['claimState'] = claimActive
    ? 'claimed_active'
    : isUnownedOrExpired
    ? 'shark_tank_pool'
    : 'unclaimed';

  return {
    channel,
    channelLabel,
    slaMinutes,
    minutesElapsed,
    secondsRemaining,
    pctRemaining,
    urgency,
    claimState,
    claimSecondsLeft,
    isOverdueRelease,
  };
}

export interface GoalAuditReadiness {
  ready: boolean;
  mandatoryCrm: MandatoryCrmAuditResult;
  hasDisciplinesOrZones: boolean;
  missingReasons: string[];
}

export function isLeadGoalAuditReady(lead: Partial<Client>): GoalAuditReadiness {
  const mandatoryCrm = evaluateMandatoryCrmFields(lead);
  const hasDisciplines = Array.isArray(lead.selectedDisciplines) && lead.selectedDisciplines.length > 0;
  const hasZones = Array.isArray(lead.selectedZones) && lead.selectedZones.length > 0;
  const hasAuditStamp = Boolean(lead.goalAuditCompletedAt);
  const hasDisciplinesOrZones = hasDisciplines || hasZones || hasAuditStamp;

  const missingReasons: string[] = [...mandatoryCrm.missingFields];
  if (!hasDisciplinesOrZones) {
    missingReasons.push('Select at least 1 Discipline or Training Zone');
  }

  return {
    ready: mandatoryCrm.complete && hasDisciplinesOrZones,
    mandatoryCrm,
    hasDisciplinesOrZones,
    missingReasons,
  };
}

export interface TourRouteStopMatch {
  id: string;
  actTitle: string;
  label: string;
  detail: string;
  matchedZones: string[];
  highlighted: boolean;
}

export const ACT_II_TOUR_STOPS: Array<{
  id: string;
  label: string;
  detail: string;
  zones: string[];
}> = [
  {
    id: 'open_gym',
    label: '1. Open Gym Floor & Track',
    detail: '3,000 m² layout, sled turf & track flow',
    zones: ['Bodybuilding', 'Cardio', 'Track & Field', 'Calisthenics'],
  },
  {
    id: 'strength_conditioning',
    label: '2. Strength & Conditioning Zones',
    detail: 'Powerlifting, Strongman & Russian Kettlebell racks',
    zones: ['Powerlifting', 'Strongman', 'Russian Kettlebell', 'Boxing Arena', 'Gymnastics'],
  },
  {
    id: 'recovery_suites',
    label: '3. Recovery & Rehab Suites',
    detail: 'Ice baths, sauna, mobility & physiotherapy rooms',
    zones: ['Mobility', 'Recovery', 'Rehabilitation'],
  },
  {
    id: 'private_training',
    label: '4. Private Training & Studio',
    detail: '1-on-1 coaching bays & small-group performance studio',
    zones: ['Studio', 'Gymnastics', 'Calisthenics'],
  },
  {
    id: 'lockers',
    label: '5. Smart Lockers & Amenities',
    detail: 'Smart NFC lockers, showers & hospitality deck',
    zones: [],
  },
  {
    id: 'nutrition',
    label: '6. Performance Nutrition & Kitchen',
    detail: 'Clinical nutrition consultation & fuel bar',
    zones: ['Nutrition'],
  },
];

export function matchPackagesAndTourRoute(
  lead: Partial<Client>,
  packages: Package[],
  policy: SalesPolicySettings = DEFAULT_SALES_POLICY_SETTINGS
): {
  recommendedPackages: Package[];
  suggestedTourStops: TourRouteStopMatch[];
} {
  const selectedDisciplines = new Set((lead.selectedDisciplines || []).map((s) => s.toLowerCase()));
  const selectedZones = new Set((lead.selectedZones || []).map((s) => s.toLowerCase()));
  const anyLead = lead as any;
  const goalHay = `${lead.fitnessGoal || ''} ${lead.primaryGoal || ''} ${lead.interest || ''} ${anyLead.askFor || ''} ${lead.packageType || ''}`.toLowerCase();

  const activePkgs = (packages || []).filter(
    (p) => p && !(p as any).isDeleted && p.isActive !== false && p.is_active !== false && !p.archivedAt
  );

  const scored = activePkgs.map((pkg) => {
    const anyPkg = pkg as any;
    let score = 10;
    const hay = `${pkg.name} ${pkg.category || ''} ${anyPkg.packageCategory || ''} ${anyPkg.description || pkg.benefitSubtitle || ''} ${pkg.type || ''}`.toLowerCase();

    if (goalHay.includes('pt') || goalHay.includes('private') || selectedDisciplines.has('training')) {
      if (hay.includes('pt') || pkg.type === 'Private' || hay.includes('personal')) score += 25;
    }
    if (selectedDisciplines.has('recovery') || selectedZones.has('mobility')) {
      if (hay.includes('recovery') || hay.includes('vip') || hay.includes('gold') || hay.includes('premium')) score += 20;
    }
    if (selectedZones.has('boxing arena') || selectedZones.has('gymnastics') || hay.includes('class')) {
      if (hay.includes('class') || hay.includes('sgf') || hay.includes('group') || hay.includes('boxing')) score += 22;
    }
    if (selectedDisciplines.has('nutrition') && (hay.includes('nutrition') || hay.includes('vip'))) score += 18;
    if (lead.packageType && hay.includes(String(lead.packageType).toLowerCase())) score += 40;
    if (anyLead.askFor && hay.includes(String(anyLead.askFor).toLowerCase())) score += 30;
    if (anyPkg.isPopular) score += 8;

    return { pkg, score };
  });

  scored.sort((a, b) => b.score - a.score || (a.pkg.price || 0) - (b.pkg.price || 0));
  const recommendedPackages = scored.slice(0, 2).map((s) => s.pkg);

  const allSelectedTokens = new Set<string>([
    ...Array.from(selectedZones),
    ...Array.from(selectedDisciplines),
  ]);

  const suggestedTourStops: TourRouteStopMatch[] = ACT_II_TOUR_STOPS.map((stop) => {
    const matchedZones = stop.zones.filter((z) => allSelectedTokens.has(z.toLowerCase()));
    return {
      id: stop.id,
      actTitle: 'Act II: Showcase',
      label: stop.label,
      detail: stop.detail,
      matchedZones,
      highlighted: matchedZones.length > 0,
    };
  });

  // Fallback check if policy has custom disciplines/zones that don't match default tour map
  if (recommendedPackages.length === 0 && policy.upsellCatalog.length > 0) {
    // caller handles empty catalog gracefully
  }

  return {
    recommendedPackages,
    suggestedTourStops,
  };
}

export interface InterpolatedChannelScript {
  channelKey: 'walk_in' | 'call_in' | 'social_media' | 'referral' | 'invitation' | 'corporate_b2b';
  title: string;
  scriptText: string;
  requiresManagerEscalation: boolean;
}

export function interpolateChannelScript(
  lead: Partial<Client>,
  policy: SalesPolicySettings = DEFAULT_SALES_POLICY_SETTINGS,
  lang: 'en' | 'ar' = 'en'
): InterpolatedChannelScript {
  const firstName = String(lead.name || 'Champion').trim().split(/\s+/)[0] || 'Champion';
  const goal =
    String(lead.fitnessGoal || lead.primaryGoal || lead.interest || 'performance & recovery goals').trim();
  const referrer = String(lead.referredByName || (lead as any).guestOf || 'a current INZAN member').trim();
  const zones =
    Array.isArray(lead.selectedZones) && lead.selectedZones.length > 0
      ? lead.selectedZones.slice(0, 3).join(', ')
      : policy.trainingZones.slice(0, 3).join(', ');

  const srcLower = `${lead.source || ''} ${lead.comeFromType || ''} ${lead.advertisingSource || ''}`.toLowerCase();

  if (srcLower.includes('corp') || srcLower.includes('b2b') || srcLower.includes('company')) {
    return {
      channelKey: 'corporate_b2b',
      title: 'Script 06 — Corporate / B2B Inquiry',
      requiresManagerEscalation: true,
      scriptText:
        lang === 'ar'
          ? `أهلاً ${firstName}، شكراً لتواصلك بخصوص باقات الشركات لـ INZAN Athletics. الباقات المؤسسية (${policy.corporateTiers[0]}) بتتنسق مباشرة مع مدير المبيعات لضمان أفضل عرض لعدد الفريق.`
          : `Hi ${firstName}, thank you for reaching out about corporate memberships (${policy.corporateTiers[0]}). Corporate B2B accounts are routed directly to our Sales Manager so we can structure team benefits & pricing cleanly. Can I connect your company headcount for a tailored proposal?`,
    };
  }

  if (isReferralOrInvitationLead(lead)) {
    const isInvite = srcLower.includes('invit') || srcLower.includes('guest');
    return {
      channelKey: isInvite ? 'invitation' : 'referral',
      title: isInvite ? 'Script 05 — Select Invitation' : 'Script 04 — Member Referral',
      requiresManagerEscalation: false,
      scriptText:
        lang === 'ar'
          ? `أهلاً يا ${firstName}! ${referrer} رشّحك لتجربة VIP في INZAN Athletics عشان تشوف الـ ١١ زون وتجرب بنفسك (${zones}). ${policy.mandatoryCtaAr}`
          : `Hi ${firstName}! ${referrer} wanted you to experience INZAN Athletics firsthand — especially our ${zones} areas for ${goal}. Notice this Referral/Invite stay-with-rep priority gives you VIP floor access. ${policy.mandatoryCta}`,
    };
  }

  if (srcLower.includes('walk')) {
    return {
      channelKey: 'walk_in',
      title: 'Script 01 — Walk-In (3m First-Greeting Target)',
      requiresManagerEscalation: false,
      scriptText:
        lang === 'ar'
          ? `أهلاً بك يا ${firstName} في INZAN Athletics! قبل أي أسعار، يهمنا نفهم هدفك (${goal}) والإصابات أو جدولك عشان نوريك الزونز المناسبة (${zones}) في جولة ٣٠٠٠ م².`
          : `Welcome to INZAN Athletics, ${firstName}! Before we look at packages, let’s start with a quick 2-minute audit of your ${goal} so I can show you the exact zones (${zones}) built around your routine.`,
    };
  }

  if (srcLower.includes('call')) {
    return {
      channelKey: 'call_in',
      title: 'Script 02 — Inbound / Missed Call (2h Return Target)',
      requiresManagerEscalation: false,
      scriptText:
        lang === 'ar'
          ? `أهلاً يا ${firstName}، معاك فريق INZAN Athletics! حابب أعرف إيه هدفك الأساسي (${goal}) وأفضل توقيت تتمرن فيه عشان أجهزلك جولة سريعة على ${zones}. ${policy.mandatoryCtaAr}`
          : `Hi ${firstName}, calling from INZAN Athletics! To tailor everything before you drop by, what’s your #1 focus with ${goal} right now, and would morning or evening work best? ${policy.mandatoryCta}`,
    };
  }

  return {
    channelKey: 'social_media',
    title: 'Script 03 — Social / Digital DM (15m First-Reply Target)',
    requiresManagerEscalation: false,
    scriptText:
      lang === 'ar'
        ? `أهلاً يا ${firstName} 👋 شكراً لرسالتك على INZAN Athletics! في ٣٠٠٠ م² و١١ زون (${zones}) + استشفاء وتغذية متكاملة لهدف (${goal}). ${policy.mandatoryCtaAr}`
        : `Hi ${firstName} 👋 Thanks for messaging INZAN Athletics! Instead of guessing rates from a message, let’s match your ${goal} to our ${zones} zones and connected recovery + nutrition support. ${policy.mandatoryCta}`,
  };
}

export interface NetVatCommissionInput {
  grossCollectedLe: number;
  refundedOrCancelledLe: number;
  monthlyTargetLe: number;
  whatIfExtraDeals?: number;
  avgDealValueLe?: number;
  policy?: SalesPolicySettings;
}

export interface NetVatCommissionResult {
  grossCollectedLe: number;
  refundedOrCancelledLe: number;
  netCollectedAfterRefundsLe: number;
  vatDeductedLe: number;
  netExVatLe: number;
  achievementPct: number;
  effectiveRatePct: number;
  tierLabel: string;
  projectedPayoutLe: number;
  quarterlyBonusEligible: boolean;
  nextTierLabel: string | null;
  gapToNextTierLe: number;
  simulated?: NetVatCommissionResult;
}

export function computePolicyNetVatCommission(
  input: NetVatCommissionInput
): NetVatCommissionResult {
  const policy = input.policy || DEFAULT_SALES_POLICY_SETTINGS;
  const grossCollectedLe = Math.max(0, Number(input.grossCollectedLe) || 0);
  const refundedOrCancelledLe = Math.max(0, Number(input.refundedOrCancelledLe) || 0);
  const netCollectedAfterRefundsLe = Math.max(0, grossCollectedLe - refundedOrCancelledLe);

  const vatMultiplier = 1 + policy.vatDeductionPercent / 100;
  const netExVatLe = Math.round(netCollectedAfterRefundsLe / vatMultiplier);
  const vatDeductedLe = Math.max(0, Math.round(netCollectedAfterRefundsLe - netExVatLe));

  const target = Math.max(1, Number(input.monthlyTargetLe) || 1);
  const achievementPct = Math.round((netExVatLe / target) * 1000) / 10;

  const sortedTiers = [...policy.commissionTiers].sort((a, b) => a.min - b.min);
  let matchedTier = sortedTiers[0] || { min: 0, max: 79.99, rate: 0, label: '<80% (0%)' };
  let nextTier: CommissionTierRule | null = null;

  for (let i = 0; i < sortedTiers.length; i += 1) {
    const t = sortedTiers[i]!;
    if (achievementPct >= t.min) {
      matchedTier = t;
      nextTier = sortedTiers[i + 1] || null;
    }
  }

  const effectiveRatePct = matchedTier.rate;
  const projectedPayoutLe = Math.round(netExVatLe * (effectiveRatePct / 100));
  const quarterlyBonusEligible = achievementPct >= policy.quarterlyBonusThresholdPercent;
  const gapToNextTierLe = nextTier
    ? Math.max(0, Math.round(target * (nextTier.min / 100) - netExVatLe))
    : 0;

  const base: NetVatCommissionResult = {
    grossCollectedLe: Math.round(grossCollectedLe),
    refundedOrCancelledLe: Math.round(refundedOrCancelledLe),
    netCollectedAfterRefundsLe: Math.round(netCollectedAfterRefundsLe),
    vatDeductedLe,
    netExVatLe,
    achievementPct,
    effectiveRatePct,
    tierLabel: matchedTier.label,
    projectedPayoutLe,
    quarterlyBonusEligible,
    nextTierLabel: nextTier ? nextTier.label : null,
    gapToNextTierLe,
  };

  const extraDeals = Math.max(0, Math.round(Number(input.whatIfExtraDeals) || 0));
  const avgDeal = Math.max(0, Number(input.avgDealValueLe) || 0);
  if (extraDeals > 0 && avgDeal > 0) {
    base.simulated = computePolicyNetVatCommission({
      grossCollectedLe: grossCollectedLe + extraDeals * avgDeal,
      refundedOrCancelledLe,
      monthlyTargetLe: input.monthlyTargetLe,
      policy,
    });
  }

  return base;
}

export interface RetentionRadarMemberRow {
  client: Client;
  daysSinceStart: number;
  daysSinceLastCheckin: number | null;
  checkinsLast30d: number;
  daysUntilExpiry: number | null;
  recommendedUpsells: string[];
  reasonBadge: string;
}

export interface RetentionRadarResult {
  month1Onboarding: RetentionRadarMemberRow[];
  ghostAthletes: RetentionRadarMemberRow[];
  renewalWindows: Array<{ windowDays: number; rows: RetentionRadarMemberRow[] }>;
  advocateUpsellReady: RetentionRadarMemberRow[];
}

export function computeRetentionRadarLanes(
  allClients: Client[],
  attendances: Attendance[],
  policy: SalesPolicySettings = DEFAULT_SALES_POLICY_SETTINGS,
  repUser?: User | null,
  now = new Date()
): RetentionRadarResult {
  const nowMs = now.getTime();
  const oneDayMs = 86_400_000;
  const thirtyDaysAgoMs = nowMs - 30 * oneDayMs;

  const checkinsByClient = new Map<string, { lastMs: number; count30d: number }>();
  for (const a of attendances || []) {
    if (!a || !a.clientId) continue;
    const dt = toValidDate((a as any).date || (a as any).checkInTime || (a as any).createdAt);
    if (!dt) continue;
    const ms = dt.getTime();
    const cur = checkinsByClient.get(a.clientId) || { lastMs: 0, count30d: 0 };
    if (ms > cur.lastMs) cur.lastMs = ms;
    if (ms >= thirtyDaysAgoMs && ms <= nowMs) cur.count30d += 1;
    checkinsByClient.set(a.clientId, cur);
  }

  const repId = repUser?.id || '';
  const repNameLower = String(repUser?.name || '').trim().toLowerCase();

  const month1Onboarding: RetentionRadarMemberRow[] = [];
  const ghostAthletes: RetentionRadarMemberRow[] = [];
  const advocateUpsellReady: RetentionRadarMemberRow[] = [];
  const windowMap = new Map<number, RetentionRadarMemberRow[]>();
  for (const w of policy.renewalOutreachWindowsDays) windowMap.set(w, []);

  for (const c of allClients || []) {
    if (!c || c.isDeleted || c.status === 'Merged' || (c as any).mergedInto || isClientBlacklisted(c)) continue;
    if (c.status !== 'Active' && c.status !== 'Nearly Expired' && c.status !== 'Hold') continue;

    if (repUser) {
      const matchesRep =
        (repId && (c.assignedTo === repId || c.salesRep === repId)) ||
        (repNameLower &&
          (String(c.salesName || '').trim().toLowerCase() === repNameLower ||
            String(c.salesRep || '').trim().toLowerCase() === repNameLower));
      if (!matchesRep) continue;
    }

    const startDt = toValidDate(c.startDate || (c as any).convertedAt || c.createdAt);
    const daysSinceStart = startDt ? Math.max(0, Math.floor((nowMs - startDt.getTime()) / oneDayMs)) : 999;

    const attStat = checkinsByClient.get(c.id);
    const daysSinceLastCheckin = attStat?.lastMs
      ? Math.max(0, Math.floor((nowMs - attStat.lastMs) / oneDayMs))
      : null;
    const checkinsLast30d = attStat?.count30d || 0;

    const expDt = toValidDate(c.membershipExpiry);
    const daysUntilExpiry = expDt ? Math.ceil((expDt.getTime() - nowMs) / oneDayMs) : null;

    const curPkgLower = String(c.packageType || c.primaryPackageName || '').toLowerCase();
    const recommendedUpsells = policy.upsellCatalog.filter((u) => {
      const ul = u.toLowerCase();
      if (ul.includes('pt') && curPkgLower.includes('pt')) return false;
      if (ul.includes('boxing') && curPkgLower.includes('boxing')) return false;
      return true;
    }).slice(0, 2);

    const row: RetentionRadarMemberRow = {
      client: c,
      daysSinceStart,
      daysSinceLastCheckin,
      checkinsLast30d,
      daysUntilExpiry,
      recommendedUpsells,
      reasonBadge: '',
    };

    // Lane 1: Month-1 Onboarding & Ghost Athletes
    if (daysSinceStart <= 30) {
      const isGhost =
        (daysSinceLastCheckin !== null && daysSinceLastCheckin >= policy.ghostAthleteInactiveDays) ||
        (daysSinceLastCheckin === null && daysSinceStart >= policy.ghostAthleteInactiveDays);
      row.reasonBadge = isGhost
        ? `Month-1 Ghost (${daysSinceLastCheckin ?? daysSinceStart}d inactive)`
        : `Day ${daysSinceStart}/30 Check-In`;
      month1Onboarding.push(row);
      if (isGhost) ghostAthletes.push(row);
    } else if (
      c.status === 'Active' &&
      ((daysSinceLastCheckin !== null && daysSinceLastCheckin >= policy.ghostAthleteInactiveDays) ||
        (daysSinceLastCheckin === null && daysSinceStart >= policy.ghostAthleteInactiveDays))
    ) {
      ghostAthletes.push({
        ...row,
        reasonBadge: `Inactive ${daysSinceLastCheckin ?? daysSinceStart}d`,
      });
    }

    // Lane 2: Configurable renewal windows (e.g. 30 / 14 / 7)
    if (daysUntilExpiry !== null && daysUntilExpiry >= -2) {
      const sortedAsc = [...policy.renewalOutreachWindowsDays].sort((a, b) => a - b);
      for (const w of sortedAsc) {
        if (daysUntilExpiry <= w) {
          windowMap.get(w)?.push({
            ...row,
            reasonBadge: daysUntilExpiry <= 0 ? 'Expires Today/Due' : `${daysUntilExpiry}d to Expiry`,
          });
          break;
        }
      }
    }

    // Lane 3: Advocate / Upsell Ready streak
    if (c.status === 'Active' && checkinsLast30d >= policy.advocateStreakCheckins30d) {
      advocateUpsellReady.push({
        ...row,
        reasonBadge: `${checkinsLast30d} Check-Ins (30d Streak)`,
      });
    }
  }

  return {
    month1Onboarding: month1Onboarding.sort((a, b) => (b.daysSinceLastCheckin || 0) - (a.daysSinceLastCheckin || 0)),
    ghostAthletes: ghostAthletes.sort((a, b) => (b.daysSinceLastCheckin || 999) - (a.daysSinceLastCheckin || 999)),
    renewalWindows: [...policy.renewalOutreachWindowsDays]
      .sort((a, b) => b - a)
      .map((w) => ({ windowDays: w, rows: windowMap.get(w) || [] })),
    advocateUpsellReady: advocateUpsellReady.sort((a, b) => b.checkinsLast30d - a.checkinsLast30d),
  };
}

export interface ObjectionStatRow {
  id: string;
  count: number;
  pct: number;
}

export function computeObjectionAnalytics(leads: Client[]): {
  totalTagged: number;
  rows: ObjectionStatRow[];
} {
  const counts: Record<string, number> = {
    price: 0,
    time: 0,
    past_experience: 0,
    think: 0,
    partner: 0,
    competitor: 0,
  };

  for (const lead of leads || []) {
    if (!lead || lead.isDeleted) continue;
    const seenForLead = new Set<string>();
    if (Array.isArray(lead.objectionsRaised)) {
      lead.objectionsRaised.forEach((o) => {
        if (o && o in counts) seenForLead.add(o);
      });
    }
    if (Array.isArray(lead.interactions)) {
      lead.interactions.forEach((i) => {
        if (Array.isArray(i?.objectionsRaised)) {
          i.objectionsRaised.forEach((o) => {
            if (o && o in counts) seenForLead.add(o);
          });
        }
      });
    }
    seenForLead.forEach((o) => {
      counts[o] = (counts[o] || 0) + 1;
    });
  }

  const totalTagged = Object.values(counts).reduce((s, n) => s + n, 0);
  const rows = Object.entries(counts)
    .map(([id, count]) => ({
      id,
      count,
      pct: totalTagged > 0 ? Math.round((count / totalTagged) * 100) : 0,
    }))
    .sort((a, b) => b.count - a.count);

  return { totalTagged, rows };
}

export interface RepStreakMonthCell {
  ym: string;
  label: string;
  netExVatLe: number;
  targetLe: number;
  pct: number;
}

export interface RepThreeMonthStreakRow {
  repId: string;
  repName: string;
  roleTitle: string;
  months: RepStreakMonthCell[];
  status: 'promotion_ready' | 'termination_risk' | 'warning' | 'on_track';
  consecutiveHit90: number;
  consecutiveMiss80: number;
}

export function computeThreeMonthStreakMatrix(
  users: User[],
  payments: Payment[],
  userTargets: Record<string, any> | undefined,
  policy: SalesPolicySettings = DEFAULT_SALES_POLICY_SETTINGS,
  now = new Date()
): RepThreeMonthStreakRow[] {
  const reps = (users || []).filter((u) => isAssignableSalesUser(u));
  const monthsMeta: Array<{ ym: string; label: string; y: number; m: number }> = [];
  for (let back = 2; back >= 0; back -= 1) {
    const dt = new Date(now.getFullYear(), now.getMonth() - back, 1);
    monthsMeta.push({
      ym: `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`,
      label: dt.toLocaleString('en-US', { month: 'short' }),
      y: dt.getFullYear(),
      m: dt.getMonth(),
    });
  }

  const vatMultiplier = 1 + policy.vatDeductionPercent / 100;

  return reps.map((u) => {
    const repNameLower = String(u.name || '').trim().toLowerCase();
    const targetObj = userTargets?.[u.id] || userTargets?.[u.name] || {};
    const targetLe = Math.max(1000, Number(targetObj?.targetAmount || targetObj?.monthlyTarget || 100000));

    const cells: RepStreakMonthCell[] = monthsMeta.map((mm) => {
      let netCollected = 0;
      for (const p of payments || []) {
        const anyP = p as any;
        const stLower = String(p?.status || '').toLowerCase();
        if (!p || p.deleted_at || anyP.isDeleted || stLower === 'cancelled' || stLower === 'voided' || stLower === 'refunded' || stLower === 'failed') continue;
        const pDt = toValidDate(p.date || p.created_at || anyP.createdAt);
        if (!pDt || pDt.getFullYear() !== mm.y || pDt.getMonth() !== mm.m) continue;
        const pRepId = String(anyP.collectedById || p.sales_rep_id || '').trim();
        const pRepName = String(anyP.collectedByName || anyP.salesRep || '').trim().toLowerCase();
        if (pRepId === u.id || (repNameLower && pRepName === repNameLower)) {
          netCollected += getEffectivePaymentCollected(p);
        }
      }
      const netExVatLe = Math.round(Math.max(0, netCollected) / vatMultiplier);
      const pct = Math.round((netExVatLe / targetLe) * 100);
      return {
        ym: mm.ym,
        label: mm.label,
        netExVatLe,
        targetLe,
        pct,
      };
    });

    const consecutiveHit90 = cells.every((c) => c.pct >= 90) ? 3 : cells.slice(-2).every((c) => c.pct >= 90) ? 2 : cells[2]!.pct >= 90 ? 1 : 0;
    const consecutiveMiss80 = cells.every((c) => c.pct < 80) ? 3 : cells.slice(-2).every((c) => c.pct < 80) ? 2 : cells[2]!.pct < 80 ? 1 : 0;

    let status: RepThreeMonthStreakRow['status'] = 'on_track';
    if (consecutiveHit90 === 3) status = 'promotion_ready';
    else if (consecutiveMiss80 === 3) status = 'termination_risk';
    else if (consecutiveMiss80 === 2) status = 'warning';

    const roleRaw = String(u.role || 'rep');
    const roleTitle =
      roleRaw === 'manager'
        ? 'Sales Manager'
        : roleRaw === 'team_leader'
        ? policy.supervisorRoleLabel
        : 'Sales Team Member';

    return {
      repId: u.id,
      repName: u.name,
      roleTitle,
      months: cells,
      status,
      consecutiveHit90,
      consecutiveMiss80,
    };
  });
}

export function validateEodCloseout(
  scopedLeads: Client[],
  now = new Date()
): {
  ready: boolean;
  totalTouchedToday: number;
  completeCount: number;
  incompleteItems: Array<{ lead: Client; missingFields: string[] }>;
} {
  const touchedToday = (scopedLeads || []).filter((l) => {
    if (!l || l.isDeleted || isExpiredMemberForSales(l) || isOutOfSelectionLead(l) || isConvertedLead(l)) {
      return false;
    }
    return isCalledToday(l, now);
  });

  const incompleteItems: Array<{ lead: Client; missingFields: string[] }> = [];
  for (const lead of touchedToday) {
    const crm = evaluateMandatoryCrmFields(lead);
    if (!crm.complete) {
      incompleteItems.push({ lead, missingFields: crm.missingFields });
    }
  }

  return {
    ready: incompleteItems.length === 0,
    totalTouchedToday: touchedToday.length,
    completeCount: touchedToday.length - incompleteItems.length,
    incompleteItems,
  };
}

export function buildPolicyCadenceSummary(
  lead: Partial<Client>,
  policy: SalesPolicySettings = DEFAULT_SALES_POLICY_SETTINGS,
  now = new Date()
) {
  const touch = evaluateFollowUpTouch(lead, now, policy);
  const expiry = evaluateLeadFollowUpExpiry(lead, now, policy);
  return { touch, expiry };
}
