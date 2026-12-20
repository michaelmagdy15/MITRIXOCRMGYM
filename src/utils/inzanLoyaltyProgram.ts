import type { Client, Payment } from '../types';

export type InzanLoyaltyTierKey = 'building' | 'regular' | 'resilient' | 'resident';

export type LoyaltyActionCategory = 'Membership' | 'Training' | 'Wellness' | 'Community';

export interface InzanLoyaltyTierSpec {
  key: InzanLoyaltyTierKey;
  name: string;
  minYears: number;
  minPoints: number;
  accentHex: string;
  badgeClass: string;
  discounts: {
    ptPct: number;
    nutritionPct: number;
    physioPct: number;
  };
  perks: string[];
  tagline: string;
}

export interface InzanLoyaltyActionSpec {
  key:
    | 'yearly_renewal'
    | 'attend_class'
    | 'complete_20_workouts'
    | 'pt_session'
    | 'nutrition_consultation'
    | 'physio_session'
    | 'join_group_class'
    | 'refer_friend'
    | 'community_event'
    | 'participate_challenge'
    | 'birthday_month'
    | 'google_review';
  label: string;
  shortLabel: string;
  points: number;
  category: LoyaltyActionCategory;
  frequencyLabel: string;
  verifiedBy: string;
  frequencyRule: 'per_occurrence' | 'once_per_year' | 'once_per_member';
}

export const INZAN_LOYALTY_TIERS: InzanLoyaltyTierSpec[] = [
  {
    key: 'regular',
    name: 'Regular',
    minYears: 1,
    minPoints: 1000,
    accentHex: '#c47b4b',
    badgeClass: 'border-[#c47b4b]/50 bg-[#c47b4b]/15 text-[#c47b4b]',
    discounts: { ptPct: 5, nutritionPct: 5, physioPct: 0 },
    perks: [
      '5% discount on Personal Training packages',
      '5% discount on Nutrition consultations & packs',
      'Birthday reward (+40 pts & signature celebration)',
    ],
    tagline: 'One year of showing up.',
  },
  {
    key: 'resilient',
    name: 'Resilient',
    minYears: 2,
    minPoints: 2000,
    accentHex: '#c8d1dc',
    badgeClass: 'border-slate-400/50 bg-slate-400/15 text-slate-700 dark:text-slate-200',
    discounts: { ptPct: 10, nutritionPct: 10, physioPct: 10 },
    perks: [
      '10% discount on PT, Nutrition & Physiotherapy',
      '1 free Group Class each month',
      'Monthly Bring-a-Friend pass',
      'Quarterly exclusive member giveaways',
    ],
    tagline: 'Two years of lasting consistency.',
  },
  {
    key: 'resident',
    name: 'Resident',
    minYears: 3,
    minPoints: 3000,
    accentHex: '#d4a95b',
    badgeClass: 'border-[#d4a95b]/60 bg-[#d4a95b]/15 text-[#b8860b] dark:text-[#d4a95b]',
    discounts: { ptPct: 20, nutritionPct: 20, physioPct: 15 },
    perks: [
      '20% discount on Personal Training & Nutrition',
      '15% discount on Physiotherapy & Recovery',
      'Exclusive member workshops & VIP events',
      'Premium member giveaways & concierge recognition',
    ],
    tagline: 'Three years defining the INZAN community.',
  },
];

export const INZAN_OFFICIAL_EARNING_ACTIONS: InzanLoyaltyActionSpec[] = [
  {
    key: 'refer_friend',
    label: 'Refer a friend [joins]',
    shortLabel: 'Refer a Friend',
    points: 200,
    category: 'Community',
    frequencyLabel: 'Each friend who joins (first payment)',
    verifiedBy: 'Friend names referrer at sign-up; credited after payment',
    frequencyRule: 'per_occurrence',
  },
  {
    key: 'yearly_renewal',
    label: 'Yearly membership renewal',
    shortLabel: 'Yearly Renewal',
    points: 100,
    category: 'Membership',
    frequencyLabel: 'Each annual renewal',
    verifiedBy: 'Automatic on renewal payment record',
    frequencyRule: 'per_occurrence',
  },
  {
    key: 'complete_20_workouts',
    label: 'Complete 20 workouts',
    shortLabel: '20 Workouts',
    points: 50,
    category: 'Training',
    frequencyLabel: 'Every 20 check-ins',
    verifiedBy: 'Automatic from check-in count',
    frequencyRule: 'per_occurrence',
  },
  {
    key: 'google_review',
    label: 'Leave a Google review',
    shortLabel: 'Google Review',
    points: 50,
    category: 'Community',
    frequencyLabel: 'Once per member',
    verifiedBy: 'Member shows published review at desk',
    frequencyRule: 'once_per_member',
  },
  {
    key: 'birthday_month',
    label: 'Birthday month',
    shortLabel: 'Birthday Month',
    points: 40,
    category: 'Membership',
    frequencyLabel: 'Once a year',
    verifiedBy: '1st of birthday month',
    frequencyRule: 'once_per_year',
  },
  {
    key: 'participate_challenge',
    label: 'Participate in challenge',
    shortLabel: 'Challenge',
    points: 30,
    category: 'Community',
    frequencyLabel: 'Each challenge',
    verifiedBy: 'Coach confirms participation',
    frequencyRule: 'per_occurrence',
  },
  {
    key: 'nutrition_consultation',
    label: 'Nutrition consultation',
    shortLabel: 'Nutrition Consult',
    points: 25,
    category: 'Wellness',
    frequencyLabel: 'Each consultation',
    verifiedBy: 'Nutritionist logs after consult',
    frequencyRule: 'per_occurrence',
  },
  {
    key: 'pt_session',
    label: 'Personal training session',
    shortLabel: 'PT Session',
    points: 20,
    category: 'Training',
    frequencyLabel: 'Each session',
    verifiedBy: 'Coach logs after session',
    frequencyRule: 'per_occurrence',
  },
  {
    key: 'physio_session',
    label: 'Physiotherapy session',
    shortLabel: 'Physio Session',
    points: 20,
    category: 'Wellness',
    frequencyLabel: 'Each session',
    verifiedBy: 'Physiotherapist logs after session',
    frequencyRule: 'per_occurrence',
  },
  {
    key: 'join_group_class',
    label: 'Join group class',
    shortLabel: 'Join Group Class',
    points: 20,
    category: 'Training',
    frequencyLabel: 'Each group-class program joined',
    verifiedBy: 'Enrollment record at desk',
    frequencyRule: 'per_occurrence',
  },
  {
    key: 'community_event',
    label: 'Attend community event',
    shortLabel: 'Community Event',
    points: 10,
    category: 'Community',
    frequencyLabel: 'Each event',
    verifiedBy: 'Event attendance list',
    frequencyRule: 'per_occurrence',
  },
  {
    key: 'attend_class',
    label: 'Attend class',
    shortLabel: 'Attend Class',
    points: 5,
    category: 'Training',
    frequencyLabel: 'Each class attended',
    verifiedBy: 'Class check-in / attendance list',
    frequencyRule: 'per_occurrence',
  },
];

export const INZAN_LOYALTY_FAQ = [
  {
    q: 'Do members need to sign up?',
    a: 'No. Every active INZAN Athletics member is enrolled automatically from day one.',
  },
  {
    q: 'When does a member move up a tier?',
    a: 'As soon as they meet BOTH continuous membership time and points: Regular (1 yr + 1,000 pts), Resilient (2 yrs + 2,000 pts), Resident (3 yrs + 3,000 pts).',
  },
  {
    q: 'Do points expire or reset?',
    a: 'Points build up for as long as membership stays active. A membership lapse of more than 3 months resets points and tenure (per program policy).',
  },
  {
    q: 'Can tier discounts stack with other promotions?',
    a: 'No. Tier discounts do not stack with promos — always apply whichever discount gives the member the better rate.',
  },
  {
    q: 'Can members transfer points or redeem them for cash?',
    a: 'No. Points are strictly personal, have zero cash value, and cannot be transferred or exchanged for base membership fees.',
  },
];

export function computeMemberTenureYears(
  client: Partial<Client> | null | undefined,
  memberPayments?: Payment[],
  nowMs: number = Date.now()
): number {
  if (!client) return 0;
  const candidateDates: number[] = [];
  const rawFields = [
    (client as any).joinDate,
    client.startDate,
    (client as any).createdAt,
  ];
  for (const raw of rawFields) {
    if (!raw) continue;
    const ms = new Date(raw).getTime();
    if (Number.isFinite(ms) && ms > 0 && ms <= nowMs) candidateDates.push(ms);
  }
  if (Array.isArray(memberPayments)) {
    for (const p of memberPayments) {
      if (p.deleted_at || p.status === 'refunded') continue;
      const ms = new Date(p.date || p.created_at || '').getTime();
      if (Number.isFinite(ms) && ms > 0 && ms <= nowMs) candidateDates.push(ms);
    }
  }
  if (candidateDates.length === 0) return 0;
  const earliestMs = Math.min(...candidateDates);
  const diffYears = (nowMs - earliestMs) / (365.25 * 24 * 60 * 60 * 1000);
  return Math.max(0, Number(diffYears.toFixed(2)));
}

export interface InzanLoyaltyEvaluation {
  tierKey: InzanLoyaltyTierKey;
  tierSpec: InzanLoyaltyTierSpec | null;
  nextTierSpec: InzanLoyaltyTierSpec | null;
  tenureYears: number;
  points: number;
  pointsRemaining: number;
  monthsRemaining: number;
  pointsProgressPct: number;
  tenureProgressPct: number;
  overallProgressPct: number;
  discounts: { ptPct: number; nutritionPct: number; physioPct: number };
}

export function evaluateInzanLoyaltyStatus(
  tenureYears: number,
  totalPoints: number
): InzanLoyaltyEvaluation {
  const years = Math.max(0, Number(tenureYears) || 0);
  const pts = Math.max(0, Math.floor(Number(totalPoints) || 0));

  let tierSpec: InzanLoyaltyTierSpec | null = null;
  let nextTierSpec: InzanLoyaltyTierSpec | null = INZAN_LOYALTY_TIERS[0] ?? null;

  if (years >= 3 && pts >= 3000) {
    tierSpec = INZAN_LOYALTY_TIERS[2] ?? null; // resident
    nextTierSpec = null;
  } else if (years >= 2 && pts >= 2000) {
    tierSpec = INZAN_LOYALTY_TIERS[1] ?? null; // resilient
    nextTierSpec = INZAN_LOYALTY_TIERS[2] ?? null;
  } else if (years >= 1 && pts >= 1000) {
    tierSpec = INZAN_LOYALTY_TIERS[0] ?? null; // regular
    nextTierSpec = INZAN_LOYALTY_TIERS[1] ?? null;
  }

  const tierKey: InzanLoyaltyTierKey = tierSpec ? tierSpec.key : 'building';
  const discounts = tierSpec ? tierSpec.discounts : { ptPct: 0, nutritionPct: 0, physioPct: 0 };

  if (!nextTierSpec) {
    return {
      tierKey,
      tierSpec,
      nextTierSpec: null,
      tenureYears: years,
      points: pts,
      pointsRemaining: 0,
      monthsRemaining: 0,
      pointsProgressPct: 100,
      tenureProgressPct: 100,
      overallProgressPct: 100,
      discounts,
    };
  }

  const pointsRemaining = Math.max(0, nextTierSpec.minPoints - pts);
  const monthsRemaining = Math.max(0, Math.ceil((nextTierSpec.minYears - years) * 12));
  const pointsProgressPct = Math.min(100, Math.max(0, Math.round((pts / nextTierSpec.minPoints) * 100)));
  const tenureProgressPct = Math.min(100, Math.max(0, Math.round((years / nextTierSpec.minYears) * 100)));
  const overallProgressPct = Math.min(pointsProgressPct, tenureProgressPct);

  return {
    tierKey,
    tierSpec,
    nextTierSpec,
    tenureYears: years,
    points: pts,
    pointsRemaining,
    monthsRemaining,
    pointsProgressPct,
    tenureProgressPct,
    overallProgressPct,
    discounts,
  };
}

export function validateLoyaltyActionEligibility(params: {
  actionKey: InzanLoyaltyActionSpec['key'];
  existingTransactions: Array<{ type?: string; description?: string; createdAt?: string }>;
  actorEmail?: string;
  actorPhone?: string;
  memberEmail?: string;
  memberPhone?: string;
  currentYear?: number;
}): { allowed: boolean; reason?: string } {
  const actorEm = String(params.actorEmail || '').trim().toLowerCase();
  const memberEm = String(params.memberEmail || '').trim().toLowerCase();
  if (actorEm && memberEm && actorEm === memberEm) {
    return { allowed: false, reason: 'Fair-play rule: staff cannot award loyalty points to themselves.' };
  }

  const cleanPhone = (p?: string) => String(p || '').replace(/[^\d]/g, '').slice(-10);
  if (params.actorPhone && params.memberPhone && cleanPhone(params.actorPhone) && cleanPhone(params.actorPhone) === cleanPhone(params.memberPhone)) {
    return { allowed: false, reason: 'Fair-play rule: phone matches acting staff member.' };
  }

  const action = INZAN_OFFICIAL_EARNING_ACTIONS.find((a) => a.key === params.actionKey);
  if (!action) return { allowed: false, reason: 'Unknown loyalty action.' };

  if (action.frequencyRule === 'once_per_member') {
    const already = params.existingTransactions.some(
      (t) => t.type === 'credit' && String(t.description || '').toLowerCase().includes(`[action:${action.key}]`)
    );
    if (already) {
      return { allowed: false, reason: `${action.label} can only be awarded once per member.` };
    }
  }

  if (action.frequencyRule === 'once_per_year') {
    const yr = String(params.currentYear ?? new Date().getFullYear());
    const alreadyThisYear = params.existingTransactions.some(
      (t) =>
        t.type === 'credit' &&
        String(t.description || '').toLowerCase().includes(`[action:${action.key}]`) &&
        String(t.createdAt || '').startsWith(yr)
    );
    if (alreadyThisYear) {
      return { allowed: false, reason: `${action.label} has already been awarded for ${yr}.` };
    }
  }

  return { allowed: true };
}
