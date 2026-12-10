import type {
  AttendanceDropMemberItem,
  BillingAnomalyItem,
  BillingIntegritySummary,
  DrilldownKind,
  DrilldownResponse,
  FitnessMonthlyPerformance,
  HistoricalMonthTrend,
  LeaderboardEntry,
  LockerIssueSummary,
  LoyaltyActionSpec,
  LoyaltyProgramMetrics,
  LoyaltyRadarMember,
  PtUtilisationAlertItem,
  RetentionRadarSummary,
  RevenueBreakdownSlice,
  WinBackMemberItem,
  ZoneLeaderboardEntry,
} from './types';

export const LOYALTY_EARNING_ACTIONS: LoyaltyActionSpec[] = [
  {
    key: 'refer_friend',
    label: 'Refer a Friend (Converted)',
    points: 200,
    ownerDepartment: 'Sales',
    category: 'acquisition',
  },
  {
    key: 'yearly_renewal',
    label: 'Yearly Membership Renewal',
    points: 100,
    ownerDepartment: 'Sales',
    category: 'acquisition',
  },
  {
    key: 'workouts_20',
    label: 'Complete 20 Workouts Milestone',
    points: 50,
    ownerDepartment: 'Operations',
    category: 'attendance',
  },
  {
    key: 'google_review',
    label: 'Verified Google Review',
    points: 50,
    ownerDepartment: 'Experience',
    category: 'community',
  },
  {
    key: 'birthday_month',
    label: 'Birthday Month Check-In',
    points: 40,
    ownerDepartment: 'Experience',
    category: 'community',
  },
  {
    key: 'challenge',
    label: 'Complete Monthly Inzan Challenge',
    points: 30,
    ownerDepartment: 'Fitness',
    category: 'community',
  },
  {
    key: 'nutrition_session',
    label: 'Nutrition Consultation Session',
    points: 25,
    ownerDepartment: 'Fitness',
    category: 'service',
  },
  {
    key: 'pt_session',
    label: 'Personal Training Session',
    points: 20,
    ownerDepartment: 'Fitness',
    category: 'service',
  },
  {
    key: 'physio_session',
    label: 'Physiotherapy / Recovery Session',
    points: 20,
    ownerDepartment: 'Fitness',
    category: 'service',
  },
  {
    key: 'group_class_booking',
    label: 'Join Group Class Booking',
    points: 20,
    ownerDepartment: 'Fitness',
    category: 'service',
  },
  {
    key: 'community_event',
    label: 'Attend Community Event',
    points: 10,
    ownerDepartment: 'Experience',
    category: 'community',
  },
  {
    key: 'class_checkin',
    label: 'Attend Any Class / Check-In',
    points: 5,
    ownerDepartment: 'Operations',
    category: 'attendance',
  },
];

export function classifyLoyaltyTier(
  tenureYears: number,
  pts: number
): 'resident' | 'resilient' | 'regular' | 'building' {
  if (tenureYears >= 3 && pts >= 3000) return 'resident';
  if (tenureYears >= 2 && pts >= 2000) return 'resilient';
  if (tenureYears >= 1 && pts >= 1000) return 'regular';
  return 'building';
}

function getTrailingMonthKeys(monthKey: string, count = 6): Array<{ key: string; label: string }> {
  const m = monthKey.match(/^(\d{4})-(\d{2})$/);
  const baseYear = m ? Number(m[1]) : 2026;
  const baseMonth = m ? Number(m[2]) : 12;
  const out: Array<{ key: string; label: string }> = [];
  for (let i = count - 1; i >= 0; i--) {
    const dt = new Date(Date.UTC(baseYear, baseMonth - 1 - i, 1));
    const key = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
    const label = dt.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
    out.push({ key, label });
  }
  return out;
}

export function buildWhatsappUrl(phoneRaw: string, message: string): string | null {
  const digits = phoneRaw.replace(/[^\d]/g, '');
  if (digits.length < 8) return null;
  const normalized = digits.startsWith('0') && digits.length === 11 ? `2${digits}` : digits;
  return `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`;
}

export interface PaymentStreamClassification {
  stream: 'sales' | 'fitness';
  bucketKey: string;
  bucketLabel: string;
  color: string;
}

const SALES_COLORS: Record<string, string> = {
  memberships: '#f4f4f5',
  corporate: '#d4a95b',
  day_passes: '#a1a1aa',
  upgrades_retail: '#71717a',
};

const FITNESS_COLORS: Record<string, string> = {
  pt: '#d4a95b',
  classes: '#34d399',
  wellness: '#60a5fa',
  other_fitness: '#a78bfa',
};

export function getCairoDateParts(nowMs: number = Date.now()): {
  todayIso: string;
  monthKey: string;
  prevMonthKey: string;
  monthElapsedPct: number;
  dayOfMonth: number;
  daysInMonth: number;
} {
  let todayIso = '';
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Cairo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date(nowMs));
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) todayIso = `${y}-${m}-${d}`;
  } catch {
    // fallback
  }
  if (!todayIso) {
    todayIso = new Date(nowMs + 2 * 60 * 60 * 1000).toISOString().slice(0, 10);
  }
  const monthKey = todayIso.slice(0, 7);
  const year = Number(monthKey.slice(0, 4));
  const month = Number(monthKey.slice(5, 7));
  const dayOfMonth = Number(todayIso.slice(8, 10)) || 1;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate() || 30;
  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevMonthKey = `${prevYear}-${String(prevMonth).padStart(2, '0')}`;

  return {
    todayIso,
    monthKey,
    prevMonthKey,
    monthElapsedPct: Math.min(100, Math.max(1, Math.round((dayOfMonth / daysInMonth) * 100))),
    dayOfMonth,
    daysInMonth,
  };
}

export function getPrevMonthKey(monthKey: string): string {
  const m = monthKey.match(/^(\d{4})-(\d{2})$/);
  if (!m) return monthKey;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  return `${prevYear}-${String(prevMonth).padStart(2, '0')}`;
}

function parseIsoDay(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed.slice(0, 10);
  return '';
}

export function extractClientExpiry(c: Record<string, unknown>): string {
  return parseIsoDay(c.membershipExpiry ?? c.expiryDate ?? c.endDate);
}

export function extractMemberId(c: Record<string, unknown>, fallbackId: string): string {
  const raw = c.memberId;
  if ((typeof raw === 'string' || typeof raw === 'number') && String(raw).trim()) {
    return String(raw).trim();
  }
  return fallbackId;
}

export function extractPaymentAmount(p: Record<string, unknown>): number {
  const cand = p.amount_paid ?? p.discountedAmount ?? p.amount ?? 0;
  const num = Number(cand);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

export function isValidRevenuePayment(p: Record<string, unknown>): boolean {
  if (!p) return false;
  if (p.deleted_at || p.deletedAt) return false;
  const status = String(p.status || 'paid').trim().toLowerCase();
  if (status === 'refunded' || status === 'void' || status === 'cancelled') return false;
  return extractPaymentAmount(p) > 0;
}

export function classifyPaymentStream(p: Record<string, unknown>): PaymentStreamClassification {
  const pkgName = String(p.packageName ?? p.packageType ?? '').toLowerCase();
  const cat = String(p.package_category_type ?? p.packageCategory ?? p.category ?? '').toLowerCase();
  const coachName = String(p.coachName ?? p.trainerName ?? '').trim();

  // Wellness / Nutrition / Physiotherapy
  if (
    /\b(nutrition|diet|inbody|physio|physiotherapy|rehab|recovery|massage)\b/i.test(pkgName) ||
    /\b(nutrition|physio|wellness|recovery)\b/i.test(cat)
  ) {
    return {
      stream: 'fitness',
      bucketKey: 'wellness',
      bucketLabel: 'Nutrition & Physio',
      color: FITNESS_COLORS.wellness,
    };
  }

  // Group Classes / Studios / SGF / Gymnastics
  if (
    /\b(class|classes|pilates|yoga|zumba|spin|cycling|gymnastic|sgf|academy|mma|boxing|kickbox|hiit|cross)\b/i.test(
      pkgName
    ) ||
    /\b(classes|gymnastics|sgf|academy|mma|studio)\b/i.test(cat)
  ) {
    return {
      stream: 'fitness',
      bucketKey: 'classes',
      bucketLabel: 'Classes & Studios',
      color: FITNESS_COLORS.classes,
    };
  }

  // Personal Training (Private & Group PT)
  if (
    /\b(pt|personal training|private training|private session|group pt|\d+\s*s\b|\d+\s*sessions)\b/i.test(
      pkgName
    ) ||
    cat === 'pt' ||
    cat.includes('personal training') ||
    Boolean(coachName)
  ) {
    return {
      stream: 'fitness',
      bucketKey: 'pt',
      bucketLabel: 'Personal Training',
      color: FITNESS_COLORS.pt,
    };
  }

  // Day Passes / Drop-ins / Guest passes
  if (
    Boolean(p.isGuest) ||
    /\b(day pass|drop in|drop-in|guest|trial|walk-in|visitor|freeze fee)\b/i.test(pkgName)
  ) {
    return {
      stream: 'sales',
      bucketKey: 'day_passes',
      bucketLabel: 'Day Passes & Invites',
      color: SALES_COLORS.day_passes,
    };
  }

  // Corporate Deals
  if (
    Boolean(p.corporateCompanyId || p.corporateCompanyName) ||
    String(p.discountReason || '').toLowerCase().includes('corporate') ||
    /\b(corporate|company)\b/i.test(pkgName)
  ) {
    return {
      stream: 'sales',
      bucketKey: 'corporate',
      bucketLabel: 'Corporate Deals',
      color: SALES_COLORS.corporate,
    };
  }

  // Upgrades, Add-ons & Retail
  if (
    Boolean(p.isUpgradePayment) ||
    String(p.type || '').toLowerCase() === 'upgrade' ||
    /\b(upgrade|retail|merch|uniform|bottle|locker)\b/i.test(pkgName)
  ) {
    return {
      stream: 'sales',
      bucketKey: 'upgrades_retail',
      bucketLabel: 'Upgrades & Retail',
      color: SALES_COLORS.upgrades_retail,
    };
  }

  // Standard Memberships (default Sales stream)
  return {
    stream: 'sales',
    bucketKey: 'memberships',
    bucketLabel: 'Memberships',
    color: SALES_COLORS.memberships,
  };
}

function classifyZoneFromText(pkgName: string, cat: string, coachName: string): string {
  const hay = `${pkgName} ${cat}`.toLowerCase();
  if (/\b(gymnastic|sgf|academy|kids|junior)\b/.test(hay)) return 'Gymnastics & SGF Zone';
  if (/\b(nutrition|diet|inbody|physio|rehab|recovery)\b/.test(hay)) return 'Nutrition & Physio Suite';
  if (/\b(class|classes|pilates|yoga|zumba|spin|cycling|hiit|studio|mma|boxing)\b/.test(hay)) {
    return 'Group Studios (A & B)';
  }
  if (Boolean(coachName) || /\b(pt|personal training|private|group pt|sessions)\b/.test(hay)) {
    return 'PT Coaching Zone';
  }
  return 'Main Gym Floor';
}

function formatHourLabel(hour24: number): string {
  const h = ((hour24 % 24) + 24) % 24;
  if (h === 0) return '12 AM';
  if (h < 12) return `${h} AM`;
  if (h === 12) return '12 PM';
  return `${h - 12} PM`;
}

export interface OpenCaseIntegrityInput {
  caseType: string;
  status: string;
  memberName?: string;
  memberId?: string;
  amountEgp?: number;
}

export function computeBillingIntegrity(
  payments: Array<{ id: string; data: Record<string, unknown> }>,
  monthKey: string,
  openCases?: OpenCaseIntegrityInput[]
): BillingIntegritySummary {
  const approvedRefunds = (openCases ?? []).filter(
    (c) =>
      String(c.caseType).toLowerCase() === 'refund' &&
      (String(c.status).toLowerCase() === 'resolved' ||
        String(c.status).toLowerCase() === 'closed')
  );

  const items: BillingAnomalyItem[] = [];
  let highDiscountCount = 0;
  let upgradeFullChargeCount = 0;
  let unapprovedRefundCount = 0;
  let totalAtRiskEgp = 0;

  for (const row of payments) {
    const p = row.data || {};
    if (p.deleted_at || p.deletedAt) continue;

    const payDay = parseIsoDay(p.date) || parseIsoDay(p.created_at);
    if (payDay.slice(0, 7) !== monthKey) continue;

    const status = String(p.status || 'paid').trim().toLowerCase();
    const clientName = String(p.clientName || p.memberName || 'Member').trim();
    const memberId = String(p.clientId || p.memberId || '').trim();
    const pkgName = String(p.packageName ?? p.packageType ?? 'Membership').trim();
    const staffName = String(p.salesName || p.recordedBy || p.coachName || 'Staff').trim();

    if (status === 'refunded') {
      const amount = extractPaymentAmount(p);
      const normName = clientName.toLowerCase();
      const hasApprovedCase = approvedRefunds.some((c) => {
        const cid = String(c.memberId || '').trim();
        const cname = String(c.memberName || '').trim().toLowerCase();
        return (memberId && cid && cid === memberId) || (normName && cname && cname === normName);
      });
      if (!hasApprovedCase) {
        unapprovedRefundCount += 1;
        totalAtRiskEgp += amount;
        items.push({
          id: `anom-refund-${row.id}`,
          paymentId: row.id,
          type: 'unapproved_refund',
          severity: 'high',
          date: payDay,
          clientName,
          packageName: pkgName,
          amountPaid: amount,
          expectedOrOriginalAmount: amount,
          staffName,
          reason: 'CRM refund lacks a resolved/approved Finance Refund Case in Ops',
        });
      }
      continue;
    }

    if (!isValidRevenuePayment(p)) continue;

    const amount = extractPaymentAmount(p);
    const original = Number(p.originalAmount ?? p.originalPrice ?? p.packagePrice ?? p.basePrice ?? 0);
    const discountAmtRaw = Number(p.discountAmount ?? p.discount ?? 0);
    const discountPctExplicit = Number(p.discountPercent ?? p.discountPercentage ?? 0);
    const derivedPct =
      original > 0 && amount < original
        ? Math.round(((original - amount) / original) * 100)
        : 0;
    const discountPct = discountPctExplicit > 0 ? Math.round(discountPctExplicit) : derivedPct;
    const discountReason = String(p.discountReason || '').trim();

    const isUpgrade =
      Boolean(p.isUpgradePayment) || String(p.type || '').toLowerCase() === 'upgrade';
    const prevCredit = Number(p.previousPaidAmount ?? p.proratedCredit ?? 0);

    if (isUpgrade && original > 0 && amount >= original && prevCredit >= 0) {
      upgradeFullChargeCount += 1;
      totalAtRiskEgp += prevCredit > 0 ? prevCredit : amount;
      items.push({
        id: `anom-upg-${row.id}`,
        paymentId: row.id,
        type: 'upgrade_full_charge',
        severity: 'high',
        date: payDay,
        clientName,
        packageName: pkgName,
        amountPaid: amount,
        expectedOrOriginalAmount: Math.max(0, original - Math.max(0, prevCredit)),
        staffName,
        reason: 'Upgrade billed at full package price instead of difference',
      });
    } else if (
      discountPct > 25 ||
      ((discountAmtRaw > 0 || discountPct > 0) && discountReason.length < 5)
    ) {
      highDiscountCount += 1;
      const expectedOrig =
        original > 0 ? original : amount + Math.max(0, discountAmtRaw);
      const diff = Math.max(0, expectedOrig - amount);
      totalAtRiskEgp += diff;
      const overThreshold = discountPct > 25;
      items.push({
        id: `anom-disc-${row.id}`,
        paymentId: row.id,
        type: 'high_discount',
        severity: overThreshold ? 'high' : 'medium',
        date: payDay,
        clientName,
        packageName: pkgName,
        amountPaid: amount,
        expectedOrOriginalAmount: expectedOrig,
        discountPct: discountPct > 0 ? discountPct : undefined,
        staffName,
        reason: overThreshold
          ? `High discount (${discountPct}%) exceeds 25% threshold${discountReason ? ` (${discountReason})` : ''}`
          : 'Discount applied without a sufficient discount reason',
      });
    }
  }

  items.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'high' ? -1 : 1;
    return b.date.localeCompare(a.date);
  });

  return {
    totalFlagged: items.length,
    highDiscountCount,
    upgradeFullChargeCount,
    unapprovedRefundCount,
    totalAtRiskEgp: Math.round(totalAtRiskEgp),
    items: items.slice(0, 50),
  };
}

export interface ComputeMasterCrmInput {
  payments: Array<{ id: string; data: Record<string, unknown> }>;
  clients: Array<{ id: string; data: Record<string, unknown> }>;
  attendance: Array<{ id: string; data: Record<string, unknown> }>;
  classSchedules: Array<{ id: string; data: Record<string, unknown> }>;
  coaches: Array<{ id: string; data: Record<string, unknown> }>;
  lockers: Array<{ id: string; data: Record<string, unknown> }>;
  pointsWallets: Array<{ id: string; data: Record<string, unknown> }>;
  openCases?: OpenCaseIntegrityInput[];
  monthKey: string;
  todayIso: string;
}

export interface ComputedCrmAnalytics {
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
  historicalTrends: HistoricalMonthTrend[];
  loyalty: LoyaltyProgramMetrics;
  billingIntegrity: BillingIntegritySummary;
  retentionRadar: RetentionRadarSummary;
}

export function computeMasterCrmMetrics(input: ComputeMasterCrmInput): ComputedCrmAnalytics {
  const { payments, clients, attendance, classSchedules, coaches, lockers, pointsWallets, openCases, monthKey, todayIso } =
    input;
  const prevMonthKey = getPrevMonthKey(monthKey);

  // 1. Financials (MTD & Prev Month) + Sales/Fitness Breakdowns + Acquisitions/Renewals + Leaderboards
  let salesMtdRevenue = 0;
  let salesMtdCount = 0;
  let fitnessMtdRevenue = 0;
  let fitnessMtdCount = 0;
  let previousMonthRevenue = 0;

  let acquisitionsCount = 0;
  let acquisitionsRevenue = 0;
  let renewalsCount = 0;
  let renewalsRevenue = 0;

  const salesBuckets = new Map<string, { label: string; amount: number; count: number; color: string }>();
  const fitnessBuckets = new Map<string, { label: string; amount: number; count: number; color: string }>();
  const salesRepMap = new Map<
    string,
    { name: string; revenue: number; deals: number; renewals: number; acquisitions: number }
  >();
  const fitnessCoachRevMap = new Map<string, { name: string; revenue: number; sessions: number }>();
  const zoneMap = new Map<string, { utilizationCount: number; revenue: number }>();
  const ptClientSet = new Set<string>();
  let ptSessionsFromPayments = 0;
  let serviceUptakeClientSet = new Set<string>();

  const trailingMonths = getTrailingMonthKeys(monthKey, 6);
  const trendMap = new Map<string, HistoricalMonthTrend>();
  for (const tm of trailingMonths) {
    trendMap.set(tm.key, {
      monthKey: tm.key,
      label: tm.label,
      totalRevenue: 0,
      salesRevenue: 0,
      fitnessRevenue: 0,
      checkIns: 0,
      acquisitions: 0,
      renewals: 0,
    });
  }

  for (const row of payments) {
    const p = row.data || {};
    if (!isValidRevenuePayment(p)) continue;

    const payDay = parseIsoDay(p.date) || parseIsoDay(p.created_at);
    const payMonth = payDay.slice(0, 7);
    const amount = extractPaymentAmount(p);

    const trendBucket = trendMap.get(payMonth);
    if (trendBucket) {
      const clsHist = classifyPaymentStream(p);
      trendBucket.totalRevenue += amount;
      if (clsHist.stream === 'sales') trendBucket.salesRevenue += amount;
      else trendBucket.fitnessRevenue += amount;
      const pTypeHist = String(p.type || '').toLowerCase();
      const isRenHist = Boolean(p.isRenewal) || pTypeHist === 'renew' || /\brenew/i.test(String(p.notes || ''));
      const isUpgHist = Boolean(p.isUpgradePayment) || pTypeHist === 'upgrade';
      if (isRenHist) trendBucket.renewals += 1;
      else if (!isUpgHist && (clsHist.bucketKey === 'memberships' || pTypeHist === 'new' || pTypeHist === 'enrollment')) {
        trendBucket.acquisitions += 1;
      }
    }

    if (payMonth === prevMonthKey) {
      previousMonthRevenue += amount;
    }
    if (payMonth !== monthKey) continue;

    const cls = classifyPaymentStream(p);
    if (cls.stream === 'sales') {
      salesMtdRevenue += amount;
      salesMtdCount += 1;
      const cur = salesBuckets.get(cls.bucketKey) ?? {
        label: cls.bucketLabel,
        amount: 0,
        count: 0,
        color: cls.color,
      };
      cur.amount += amount;
      cur.count += 1;
      salesBuckets.set(cls.bucketKey, cur);
    } else {
      fitnessMtdRevenue += amount;
      fitnessMtdCount += 1;
      const cur = fitnessBuckets.get(cls.bucketKey) ?? {
        label: cls.bucketLabel,
        amount: 0,
        count: 0,
        color: cls.color,
      };
      cur.amount += amount;
      cur.count += 1;
      fitnessBuckets.set(cls.bucketKey, cur);

      if (p.clientId) serviceUptakeClientSet.add(String(p.clientId));
    }

    // Acquisitions vs Renewals classification
    const pType = String(p.type || '').toLowerCase();
    const isRenewal = Boolean(p.isRenewal) || pType === 'renew' || /\brenew/i.test(String(p.notes || ''));
    const isUpgrade = Boolean(p.isUpgradePayment) || pType === 'upgrade';
    if (isRenewal) {
      renewalsCount += 1;
      renewalsRevenue += amount;
    } else if (!isUpgrade && (cls.bucketKey === 'memberships' || pType === 'new' || pType === 'enrollment')) {
      acquisitionsCount += 1;
      acquisitionsRevenue += amount;
    }

    // Sales Leaderboard
    const repName = String(p.salesName || p.recordedBy || '').trim();
    if (repName && !/^system|admin$/i.test(repName) && cls.stream === 'sales') {
      const repKey = repName.toLowerCase();
      const entry = salesRepMap.get(repKey) ?? {
        name: repName,
        revenue: 0,
        deals: 0,
        renewals: 0,
        acquisitions: 0,
      };
      entry.revenue += amount;
      entry.deals += 1;
      if (isRenewal) {
        entry.renewals += 1;
      } else if (!isUpgrade && (cls.bucketKey === 'memberships' || pType === 'new' || pType === 'enrollment')) {
        entry.acquisitions += 1;
      }
      salesRepMap.set(repKey, entry);
    }

    // Fitness Coach Revenue & PT Sessions
    const coachName = String(p.coachName || p.trainerName || '').trim();
    const pkgName = String(p.packageName ?? p.packageType ?? '');
    const cat = String(p.package_category_type ?? p.packageCategory ?? p.category ?? '');
    if (cls.bucketKey === 'pt') {
      if (p.clientId) ptClientSet.add(String(p.clientId));
      const sessMatch = pkgName.match(/(\d+)\s*(?:s\b|sessions?)/i);
      const sessNum = Number(p.sessions ?? p.totalSessions ?? (sessMatch?.[1] ? Number(sessMatch[1]) : 0));
      if (Number.isFinite(sessNum) && sessNum > 0) ptSessionsFromPayments += sessNum;
    }
    if (coachName) {
      const cKey = coachName.toLowerCase();
      const cEntry = fitnessCoachRevMap.get(cKey) ?? { name: coachName, revenue: 0, sessions: 0 };
      cEntry.revenue += amount;
      cEntry.sessions += 1;
      fitnessCoachRevMap.set(cKey, cEntry);
    }

    // Zone attribution from payments
    const zone = classifyZoneFromText(pkgName, cat, coachName);
    const zCur = zoneMap.get(zone) ?? { utilizationCount: 0, revenue: 0 };
    zCur.revenue += amount;
    zCur.utilizationCount += 1;
    zoneMap.set(zone, zCur);
  }

  const totalMtdRevenue = Math.round((salesMtdRevenue + fitnessMtdRevenue) * 100) / 100;
  salesMtdRevenue = Math.round(salesMtdRevenue * 100) / 100;
  fitnessMtdRevenue = Math.round(fitnessMtdRevenue * 100) / 100;
  previousMonthRevenue = Math.round(previousMonthRevenue * 100) / 100;

  const momDeltaPct =
    previousMonthRevenue > 0
      ? Math.round(((totalMtdRevenue - previousMonthRevenue) / previousMonthRevenue) * 1000) / 10
      : 0;

  const toBreakdown = (
    map: Map<string, { label: string; amount: number; count: number; color: string }>,
    denom: number
  ): RevenueBreakdownSlice[] =>
    Array.from(map.entries())
      .map(([key, v]) => ({
        key,
        label: v.label,
        amount: Math.round(v.amount * 100) / 100,
        count: v.count,
        pct: denom > 0 ? Math.round((v.amount / denom) * 1000) / 10 : 0,
        color: v.color,
      }))
      .sort((a, b) => b.amount - a.amount);

  // 2. Memberships & Loyalty Distribution
  let activeMembers = 0;
  let expiringIn7Days = 0;
  let frozenMembers = 0;
  let leadsCount = 0;
  let expiredThisMonth = 0;
  let referredClientsCount = 0;
  let newClientsCount = 0;

  const todayMs = Date.parse(`${todayIso}T00:00:00Z`) || Date.now();
  const in7DaysMs = todayMs + 7 * 24 * 60 * 60 * 1000;

  const walletPointsByClient = new Map<string, number>();
  let totalPointsIssued = 0;
  for (const w of pointsWallets) {
    const d = w.data || {};
    const earned = Number(d.totalEarned ?? d.balance ?? 0);
    if (Number.isFinite(earned) && earned > 0) {
      totalPointsIssued += earned;
    }
    const memberKey = String(d.memberId || w.id || '').trim();
    if (memberKey) {
      walletPointsByClient.set(memberKey, earned);
    }
    walletPointsByClient.set(w.id, earned);
  }

  let tierResident = 0;
  let tierResilient = 0;
  let tierRegular = 0;
  let tierBuilding = 0;
  const radarCandidates: LoyaltyRadarMember[] = [];
  const topMemberCandidates: LoyaltyProgramMetrics['topMembers'] = [];

  for (const row of clients) {
    const c = row.data || {};
    if (c.mergedInto) continue;
    const status = String(c.status || '').trim();
    const memberName = String(c.name || c.fullName || 'Member').trim();
    const memberPhone = String(c.phone || c.mobile || '').trim();
    const memberKey = extractMemberId(c, row.id);

    if (status === 'Active') {
      activeMembers += 1;
      const expDay = extractClientExpiry(c);
      if (expDay) {
        const expMs = Date.parse(`${expDay}T00:00:00Z`);
        if (Number.isFinite(expMs) && expMs >= todayMs && expMs <= in7DaysMs) {
          expiringIn7Days += 1;
        }
      }

      // Loyalty tier classification (per Inzan Loyalty Program spec: 1yr+1k Regular, 2yr+2k Resilient, 3yr+3k Resident)
      const startDay = parseIsoDay(c.startDate) || parseIsoDay(c.createdAt) || todayIso;
      const startMs = Date.parse(`${startDay}T00:00:00Z`);
      const tenureDays = Number.isFinite(startMs)
        ? Math.max(0, Math.round((todayMs - startMs) / (24 * 60 * 60 * 1000)))
        : 0;
      const tenureYears = tenureDays / 365.25;
      const pts = Math.round(
        walletPointsByClient.get(row.id) ??
          walletPointsByClient.get(memberKey) ??
          Number(c.loyaltyPoints ?? 0)
      );

      const tier = classifyLoyaltyTier(tenureYears, pts);
      if (tier === 'resident') tierResident += 1;
      else if (tier === 'resilient') tierResilient += 1;
      else if (tier === 'regular') tierRegular += 1;
      else tierBuilding += 1;

      if (pts > 0) {
        topMemberCandidates.push({
          memberId: memberKey,
          name: memberName,
          phone: memberPhone,
          points: pts,
          tier,
        });
      }

      if (tier !== 'resident') {
        const nextSpec =
          tier === 'building'
            ? { nextTier: 'regular' as const, reqPts: 1000, reqDays: 365 }
            : tier === 'regular'
              ? { nextTier: 'resilient' as const, reqPts: 2000, reqDays: 730 }
              : { nextTier: 'resident' as const, reqPts: 3000, reqDays: 1095 };
        const ptsPct = Math.min(1, pts / nextSpec.reqPts);
        const daysPct = Math.min(1, tenureDays / nextSpec.reqDays);
        const proximityPct = Math.round(((ptsPct * 0.65 + daysPct * 0.35) || 0) * 100);
        if (pts > 0 || tenureDays >= 90) {
          radarCandidates.push({
            memberId: memberKey,
            name: memberName,
            phone: memberPhone,
            currentTier: tier,
            nextTier: nextSpec.nextTier,
            currentPoints: pts,
            pointsNeeded: Math.max(0, nextSpec.reqPts - pts),
            tenureDays,
            daysToTenure: Math.max(0, nextSpec.reqDays - tenureDays),
            proximityPct,
            whatsappUrl: buildWhatsappUrl(
              memberPhone,
              `Hi ${memberName}, you're ${Math.max(0, nextSpec.reqPts - pts)} pts away from unlocking INZAN ${nextSpec.nextTier.toUpperCase()} status and exclusive rewards!`
            ),
          });
        }
      }
    } else if (status === 'Frozen') {
      frozenMembers += 1;
    } else if (status === 'Lead') {
      leadsCount += 1;
    } else if (status === 'Expired') {
      const expDay = extractClientExpiry(c);
      if (expDay.startsWith(monthKey)) {
        expiredThisMonth += 1;
      }
    }

    const createdMonth = parseIsoDay(c.createdAt || c.startDate).slice(0, 7);
    if (createdMonth === monthKey && status !== 'Lead') {
      newClientsCount += 1;
      if (c.referredBy || c.referredByName) referredClientsCount += 1;
    }
  }

  const churnDenom = activeMembers + expiredThisMonth;
  const churnRatePct = churnDenom > 0 ? Math.round((expiredThisMonth / churnDenom) * 1000) / 10 : 0;

  // 3. Check-ins (Daily + Monthly + Peak Hour + Daily Trend + Zone Floor Attribution)
  let dailyCount = 0;
  let monthlyCount = 0;
  let prevMonthlyCount = 0;
  const hourlyCounts = new Array<number>(24).fill(0);
  const dailyTrendMap = new Map<string, number>();

  for (const row of attendance) {
    const a = row.data || {};
    const rawDate = String(a.date || a.createdAt || '');
    const day = parseIsoDay(rawDate);
    if (!day) continue;
    const m = day.slice(0, 7);
    const attTrend = trendMap.get(m);
    if (attTrend) {
      attTrend.checkIns += 1;
    }
    if (m === prevMonthKey) {
      prevMonthlyCount += 1;
    }
    if (m === monthKey) {
      monthlyCount += 1;
      const dayLabel = day.slice(8, 10);
      dailyTrendMap.set(dayLabel, (dailyTrendMap.get(dayLabel) ?? 0) + 1);

      const zone = classifyZoneFromText(String(a.packageName || ''), String(a.type || ''), '');
      const zCur = zoneMap.get(zone) ?? { utilizationCount: 0, revenue: 0 };
      zCur.utilizationCount += 1;
      zoneMap.set(zone, zCur);
    }
    if (day === todayIso) {
      dailyCount += 1;
      const dtMs = Date.parse(rawDate);
      if (Number.isFinite(dtMs)) {
        const cairoHour = (new Date(dtMs).getUTCHours() + 2) % 24;
        hourlyCounts[cairoHour] = (hourlyCounts[cairoHour] ?? 0) + 1;
      }
    }
  }

  // Fallback peak hour across whole month if today hasn't accumulated enough hours yet
  if (dailyCount === 0 && monthlyCount > 0) {
    for (const row of attendance) {
      const a = row.data || {};
      const rawDate = String(a.date || a.createdAt || '');
      if (parseIsoDay(rawDate).slice(0, 7) !== monthKey) continue;
      const dtMs = Date.parse(rawDate);
      if (Number.isFinite(dtMs)) {
        const cairoHour = (new Date(dtMs).getUTCHours() + 2) % 24;
        hourlyCounts[cairoHour] = (hourlyCounts[cairoHour] ?? 0) + 1;
      }
    }
  }

  let peakHour = 18;
  let peakHourMax = -1;
  for (let h = 0; h < 24; h++) {
    if ((hourlyCounts[h] ?? 0) > peakHourMax) {
      peakHourMax = hourlyCounts[h] ?? 0;
      peakHour = h;
    }
  }
  const peakHourLabel = peakHourMax > 0 ? formatHourLabel(peakHour) : '—';

  const dailyHourlyBins = [6, 8, 10, 12, 14, 16, 18, 20, 22].map((h) => ({
    hour: formatHourLabel(h),
    count: (hourlyCounts[h] ?? 0) + (hourlyCounts[h + 1] ?? 0),
  }));

  const monthlyDailyTrend = Array.from(dailyTrendMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([day, count]) => ({ day, count }));

  const avgVisitsPerActiveMember =
    activeMembers > 0 ? Math.round((monthlyCount / activeMembers) * 10) / 10 : 0;

  // 4. Fitness Monthly Performance (Trainers, Clients, PT Sessions, Instructors, Class Sessions, Attendance)
  let activeTrainers = 0;
  for (const row of coaches) {
    const c = row.data || {};
    if (c.active !== false && String(c.status || 'Active').toLowerCase() !== 'inactive') {
      activeTrainers += 1;
    }
  }

  let classSessions = 0;
  let classAttendance = 0;
  let totalClassCapacity = 0;
  const instructorSet = new Set<string>();
  const fitnessClassCoachMap = new Map<string, { sessions: number; attendance: number }>();

  for (const row of classSchedules) {
    const cs = row.data || {};
    if (String(cs.status || 'active').toLowerCase() === 'cancelled') continue;
    const csDay = parseIsoDay(cs.date ?? cs.startTime);
    if (csDay && csDay.slice(0, 7) !== monthKey) continue;

    classSessions += 1;
    const checkedArr = Array.isArray(cs.checkedIn) ? cs.checkedIn : [];
    const attArr = Array.isArray(cs.attendees) ? cs.attendees : [];
    const attCount = checkedArr.length > 0 ? checkedArr.length : attArr.length;
    classAttendance += attCount;
    totalClassCapacity += Math.max(attCount, Number(cs.capacity || 0));

    const instr = String(cs.coachName || '').trim();
    if (instr) {
      instructorSet.add(instr.toLowerCase());
      const ic = fitnessClassCoachMap.get(instr.toLowerCase()) ?? { sessions: 0, attendance: 0 };
      ic.sessions += 1;
      ic.attendance += attCount;
      fitnessClassCoachMap.set(instr.toLowerCase(), ic);
    }

    const zName = classifyZoneFromText(String(cs.category || cs.classType || 'Classes'), 'class', instr);
    const zCur = zoneMap.get(zName) ?? { utilizationCount: 0, revenue: 0 };
    zCur.utilizationCount += Math.max(1, attCount);
    zoneMap.set(zName, zCur);
  }

  // Merge class metrics into Fitness leaderboard
  for (const [cKey, clsStats] of fitnessClassCoachMap.entries()) {
    const existing = fitnessCoachRevMap.get(cKey) ?? { name: cKey, revenue: 0, sessions: 0 };
    existing.sessions += clsStats.sessions;
    fitnessCoachRevMap.set(cKey, existing);
  }

  const avgClassUtilizationPct =
    totalClassCapacity > 0 ? Math.round((classAttendance / totalClassCapacity) * 100) : 0;

  const salesLeaderboard: LeaderboardEntry[] = Array.from(salesRepMap.values())
    .map((r, i) => {
      const renewalRatePct = r.deals > 0 ? Math.round((r.renewals / r.deals) * 100) : 0;
      return {
        id: `sales-${i}`,
        name: r.name,
        subtitle: `${r.deals} deal${r.deals === 1 ? '' : 's'} MTD · ${r.renewals} ren (${renewalRatePct}%)`,
        revenue: Math.round(r.revenue),
        dealsOrSessions: r.deals,
        secondaryMetric: renewalRatePct,
        score: Math.round(r.revenue),
      };
    })
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 8);

  const fitnessLeaderboard: LeaderboardEntry[] = Array.from(fitnessCoachRevMap.values())
    .map((f, i) => ({
      id: `fit-${i}`,
      name: f.name.replace(/\b\w/g, (ch) => ch.toUpperCase()),
      subtitle: `${f.sessions} session${f.sessions === 1 ? '' : 's'} / pack${f.sessions === 1 ? '' : 's'}`,
      revenue: Math.round(f.revenue),
      dealsOrSessions: f.sessions,
      score: Math.round(f.revenue + f.sessions * 250),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 8);

  const totalZoneUtil = Array.from(zoneMap.values()).reduce((sum, z) => sum + z.utilizationCount, 0);
  const zoneLeaderboard: ZoneLeaderboardEntry[] = Array.from(zoneMap.entries())
    .map(([zone, z]) => ({
      zone,
      utilizationCount: z.utilizationCount,
      revenue: Math.round(z.revenue),
      sharePct: totalZoneUtil > 0 ? Math.round((z.utilizationCount / totalZoneUtil) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.utilizationCount - a.utilizationCount || b.revenue - a.revenue);

  // 5. Lockers (Status, Assigned, Issues)
  let lockersAssigned = 0;
  let lockersIssues = 0;
  let lockersAvailable = 0;
  const lockerIssuesList: LockerIssueSummary[] = [];

  for (const row of lockers) {
    const l = row.data || {};
    const status = String(l.status || 'Available');
    const hwStatus = String(l.hardwareStatus || '');
    const isOnline = l.isOnline !== false;
    const isIssue =
      status.toLowerCase() === 'maintenance' ||
      status.toLowerCase() === 'broken' ||
      hwStatus.toLowerCase() === 'maintenance' ||
      hwStatus.toLowerCase() === 'fault';
    const isAssigned = Boolean(l.assignedTo || l.assignedToName) || status.toLowerCase() === 'occupied';

    if (isIssue) {
      lockersIssues += 1;
      lockerIssuesList.push({
        id: row.id,
        lockerNumber: String(l.number || l.locker_id || row.id),
        groupName: String(l.groupName || l.branch || 'Lockers'),
        status,
        hardwareStatus: hwStatus || status,
        isOnline,
      });
    } else if (isAssigned) {
      lockersAssigned += 1;
    } else {
      lockersAvailable += 1;
    }
  }

  const totalLockers = lockers.length;
  const occupancyPct = totalLockers > 0 ? Math.round((lockersAssigned / totalLockers) * 100) : 0;

  // 6. Loyalty KPIs aligned to PDF p.18
  const weeksInMonth = 4.3;
  const weeklyAttendanceFreq =
    activeMembers > 0 ? Math.round(((monthlyCount / activeMembers) / weeksInMonth) * 10) / 10 : 0;
  const retentionBase = renewalsCount + expiredThisMonth;
  const retentionRatePct =
    retentionBase > 0 ? Math.round((renewalsCount / retentionBase) * 100) : activeMembers > 0 ? 100 : 0;
  const referralDenom = Math.max(acquisitionsCount, newClientsCount);
  const referralRatePct =
    referralDenom > 0 ? Math.min(100, Math.round((referredClientsCount / referralDenom) * 100)) : 0;
  const serviceUptakePct =
    activeMembers > 0
      ? Math.min(100, Math.round((serviceUptakeClientSet.size / activeMembers) * 100))
      : 0;

  return {
    financials: {
      totalMtdRevenue,
      previousMonthRevenue,
      momDeltaPct,
      salesMtdRevenue,
      salesMtdCount,
      fitnessMtdRevenue,
      fitnessMtdCount,
      salesBreakdown: toBreakdown(salesBuckets, salesMtdRevenue),
      fitnessBreakdown: toBreakdown(fitnessBuckets, fitnessMtdRevenue),
    },
    memberships: {
      activeMembers,
      expiringIn7Days,
      frozenMembers,
      leadsCount,
      acquisitionsCount,
      acquisitionsRevenue: Math.round(acquisitionsRevenue),
      renewalsCount,
      renewalsRevenue: Math.round(renewalsRevenue),
      churnRatePct,
    },
    fitnessPerformance: {
      activeTrainers,
      ptClients: ptClientSet.size,
      ptSessions: ptSessionsFromPayments,
      instructors: instructorSet.size,
      classSessions,
      classAttendance,
      avgClassUtilizationPct,
    },
    leaderboards: {
      sales: salesLeaderboard,
      fitness: fitnessLeaderboard,
      zones: zoneLeaderboard,
    },
    checkIns: {
      dailyCount,
      monthlyCount,
      prevMonthlyCount,
      avgVisitsPerActiveMember,
      peakHourLabel,
      dailyHourlyBins,
      monthlyDailyTrend,
    },
    lockers: {
      total: totalLockers,
      assigned: lockersAssigned,
      available: lockersAvailable,
      issuesCount: lockersIssues,
      occupancyPct,
      issues: lockerIssuesList.slice(0, 25),
    },
    historicalTrends: trailingMonths.map((tm) => {
      const b = trendMap.get(tm.key)!;
      return {
        ...b,
        totalRevenue: Math.round(b.totalRevenue),
        salesRevenue: Math.round(b.salesRevenue),
        fitnessRevenue: Math.round(b.fitnessRevenue),
      };
    }),
    loyalty: {
      enrolledActiveMembers: activeMembers,
      totalPointsIssued: Math.round(totalPointsIssued),
      tiers: {
        resident: tierResident,
        resilient: tierResilient,
        regular: tierRegular,
        building: tierBuilding,
      },
      kpis: {
        retentionRatePct,
        weeklyAttendanceFreq,
        referralRatePct,
        serviceUptakePct,
      },
      radar: radarCandidates
        .sort((a, b) => b.proximityPct - a.proximityPct || a.pointsNeeded - b.pointsNeeded)
        .slice(0, 15),
      topMembers: topMemberCandidates.sort((a, b) => b.points - a.points).slice(0, 10),
    },
    billingIntegrity: computeBillingIntegrity(payments, monthKey, openCases),
    retentionRadar: computeRetentionRadar({
      clients,
      attendance,
      payments,
      pointsWallets,
      todayIso,
    }),
  };
}

function buildAttendanceLookup(
  attendance: Array<{ id: string; data: Record<string, unknown> }>
): {
  lastVisitByKey: Map<string, string>;
  lastPtVisitByKey: Map<string, string>;
  visitDaysByKey: Map<string, Set<string>>;
} {
  const lastVisitByKey = new Map<string, string>();
  const lastPtVisitByKey = new Map<string, string>();
  const visitDaysByKey = new Map<string, Set<string>>();

  const recordKey = (key: string, day: string, isPt: boolean) => {
    if (!key) return;
    const prev = lastVisitByKey.get(key);
    if (!prev || day > prev) lastVisitByKey.set(key, day);
    if (isPt) {
      const prevPt = lastPtVisitByKey.get(key);
      if (!prevPt || day > prevPt) lastPtVisitByKey.set(key, day);
    }
    let set = visitDaysByKey.get(key);
    if (!set) {
      set = new Set<string>();
      visitDaysByKey.set(key, set);
    }
    set.add(day);
  };

  for (const row of attendance) {
    const a = row.data || {};
    const day = parseIsoDay(a.sessionDate ?? a.date ?? a.createdAt);
    if (!day) continue;
    const hay = `${String(a.packageName || '')} ${String(a.type || '')}`;
    const isPt = /\b(pt|personal training|private|group pt)\b/i.test(hay);
    const cid = String(a.clientId || '').trim();
    const mid =
      (typeof a.memberId === 'string' || typeof a.memberId === 'number') && String(a.memberId).trim()
        ? String(a.memberId).trim()
        : '';
    recordKey(cid, day, isPt);
    if (mid && mid !== cid) recordKey(mid, day, isPt);
  }

  return { lastVisitByKey, lastPtVisitByKey, visitDaysByKey };
}

function pickMaxDay(keys: string[], map: Map<string, string>): string | null {
  let best: string | null = null;
  for (const k of keys) {
    if (!k) continue;
    const d = map.get(k);
    if (d && (!best || d > best)) best = d;
  }
  return best;
}

export function computeWinBackList(
  clients: Array<{ id: string; data: Record<string, unknown> }>,
  attendance: Array<{ id: string; data: Record<string, unknown> }>,
  payments: Array<{ id: string; data: Record<string, unknown> }>,
  pointsWallets: Array<{ id: string; data: Record<string, unknown> }>,
  todayIso: string
): WinBackMemberItem[] {
  const todayMs = Date.parse(`${todayIso}T00:00:00Z`) || Date.now();
  const { lastVisitByKey } = buildAttendanceLookup(attendance);

  const latestPaidDayByClient = new Map<string, string>();
  for (const row of payments) {
    const p = row.data || {};
    if (!isValidRevenuePayment(p)) continue;
    const day = parseIsoDay(p.date) || parseIsoDay(p.created_at);
    if (!day) continue;
    const cid = String(p.clientId || '').trim();
    const mid =
      (typeof p.memberId === 'string' || typeof p.memberId === 'number') && String(p.memberId).trim()
        ? String(p.memberId).trim()
        : '';
    for (const k of [cid, mid]) {
      if (!k) continue;
      const prev = latestPaidDayByClient.get(k);
      if (!prev || day > prev) latestPaidDayByClient.set(k, day);
    }
  }

  const walletPoints = new Map<string, number>();
  for (const w of pointsWallets) {
    const d = w.data || {};
    const earned = Number(d.totalEarned ?? d.balance ?? 0);
    const mKey = extractMemberId(d, w.id);
    if (mKey) walletPoints.set(mKey, earned);
    walletPoints.set(w.id, earned);
  }

  const out: WinBackMemberItem[] = [];
  for (const row of clients) {
    const c = row.data || {};
    if (c.mergedInto) continue;
    const status = String(c.status || '').trim();
    if (status === 'Active' || status === 'Frozen' || status === 'Lead') continue;

    const expiryDate = extractClientExpiry(c);
    if (!expiryDate) continue;
    const expMs = Date.parse(`${expiryDate}T00:00:00Z`);
    if (!Number.isFinite(expMs)) continue;

    const daysSinceExpiry = Math.round((todayMs - expMs) / 86400000);
    if (daysSinceExpiry < 30 || daysSinceExpiry > 90) continue;

    const memberId = extractMemberId(c, row.id);
    const latestPaid = pickMaxDay([row.id, memberId], latestPaidDayByClient);
    if (latestPaid && latestPaid > expiryDate) continue;

    const name = String(c.name || c.fullName || 'Member').trim();
    const phone = String(c.phone || c.mobile || '').trim();
    const pkg = String(c.primaryPackageName || c.packageName || c.packageType || 'Membership').trim();
    const coachName = String(c.coachName || c.trainerName || c.assignedCoach || '—').trim() || '—';

    const startDay = parseIsoDay(c.startDate) || parseIsoDay(c.createdAt) || expiryDate;
    const startMs = Date.parse(`${startDay}T00:00:00Z`);
    const tenureDays = Number.isFinite(startMs) ? Math.max(0, Math.round((todayMs - startMs) / 86400000)) : 0;
    const loyaltyPoints = Math.round(
      walletPoints.get(row.id) ?? walletPoints.get(memberId) ?? Number(c.loyaltyPoints ?? 0)
    );
    const loyaltyTier = classifyLoyaltyTier(tenureDays / 365.25, loyaltyPoints);

    out.push({
      id: row.id,
      memberId,
      name,
      phone,
      packageName: pkg,
      expiryDate,
      daysSinceExpiry,
      lastVisitDate: pickMaxDay([row.id, memberId], lastVisitByKey),
      coachName,
      loyaltyTier,
      loyaltyPoints,
      whatsappUrl: buildWhatsappUrl(
        phone,
        `Hi ${name}, we've missed seeing you at INZAN Athletics! We have a returning-member renewal offer ready if you'd like to jump back into your training.`
      ),
    });
  }

  out.sort((a, b) => a.daysSinceExpiry - b.daysSinceExpiry || b.loyaltyPoints - a.loyaltyPoints);
  return out;
}

export function computeAttendanceDropAlerts(
  clients: Array<{ id: string; data: Record<string, unknown> }>,
  attendance: Array<{ id: string; data: Record<string, unknown> }>,
  todayIso: string
): AttendanceDropMemberItem[] {
  const todayMs = Date.parse(`${todayIso}T00:00:00Z`) || Date.now();
  const cutoff21dMs = todayMs - 21 * 86400000;
  const cutoff42dMs = todayMs - 42 * 86400000;
  const { lastVisitByKey, visitDaysByKey } = buildAttendanceLookup(attendance);

  const out: AttendanceDropMemberItem[] = [];
  for (const row of clients) {
    const c = row.data || {};
    if (c.mergedInto || String(c.status || '').trim() !== 'Active') continue;
    const memberId = extractMemberId(c, row.id);

    const uniqueDays = new Set<string>();
    for (const key of [row.id, memberId]) {
      const days = visitDaysByKey.get(key);
      if (days) {
        for (const d of days) uniqueDays.add(d);
      }
    }

    let recentVisits = 0;
    let priorVisits = 0;
    for (const day of uniqueDays) {
      const ms = Date.parse(`${day}T00:00:00Z`);
      if (!Number.isFinite(ms) || ms > todayMs) continue;
      if (ms > cutoff21dMs) recentVisits += 1;
      else if (ms > cutoff42dMs) priorVisits += 1;
    }

    if (priorVisits < 3 || recentVisits > priorVisits * 0.5) continue;
    const dropPct = Math.round(((priorVisits - recentVisits) / priorVisits) * 100);
    const name = String(c.name || c.fullName || 'Member').trim();
    const phone = String(c.phone || c.mobile || '').trim();
    const pkg = String(c.primaryPackageName || c.packageName || c.packageType || 'Membership').trim();
    const expiryDate = extractClientExpiry(c);
    const coachName = String(c.coachName || c.trainerName || c.assignedCoach || '—').trim() || '—';
    const lastVisitDate = pickMaxDay([row.id, memberId], lastVisitByKey);
    const lastMs = lastVisitDate ? Date.parse(`${lastVisitDate}T00:00:00Z`) : NaN;
    const daysSinceLastVisit = Number.isFinite(lastMs)
      ? Math.max(0, Math.round((todayMs - lastMs) / 86400000))
      : null;

    out.push({
      id: row.id,
      memberId,
      name,
      phone,
      packageName: pkg,
      expiryDate,
      coachName,
      recentVisits,
      priorVisits,
      dropPct,
      lastVisitDate,
      daysSinceLastVisit,
      whatsappUrl: buildWhatsappUrl(
        phone,
        `Hi ${name}, checking in from INZAN Athletics! We noticed we haven't seen you on the floor as often lately — would you like us to book a quick session or check-in with your coach?`
      ),
    });
  }

  out.sort((a, b) => b.dropPct - a.dropPct || b.priorVisits - a.priorVisits);
  return out;
}

export function computePtUtilisationAlerts(
  clients: Array<{ id: string; data: Record<string, unknown> }>,
  attendance: Array<{ id: string; data: Record<string, unknown> }>,
  todayIso: string
): PtUtilisationAlertItem[] {
  const todayMs = Date.parse(`${todayIso}T00:00:00Z`) || Date.now();
  const { lastVisitByKey, lastPtVisitByKey } = buildAttendanceLookup(attendance);
  const ptRegex = /\b(pt|personal training|private|group pt)\b/i;

  const out: PtUtilisationAlertItem[] = [];
  for (const row of clients) {
    const c = row.data || {};
    if (c.mergedInto || String(c.status || '').trim() !== 'Active') continue;

    const memberId = extractMemberId(c, row.id);
    const name = String(c.name || c.fullName || 'Member').trim();
    const phone = String(c.phone || c.mobile || '').trim();
    const defaultCoach = String(c.coachName || c.trainerName || c.assignedCoach || '—').trim() || '—';
    const lastSessionDate =
      pickMaxDay([row.id, memberId], lastPtVisitByKey) ||
      pickMaxDay([row.id, memberId], lastVisitByKey);

    const rawPackages = Array.isArray(c.packages) ? (c.packages as Array<Record<string, unknown>>) : [];
    const ptEntries: Array<{
      entryId: string;
      packageName: string;
      coachName: string;
      totalSessions: number;
      sessionsUsed: number;
      sessionsRemaining: number;
      startDate: string | null;
      expiryDate: string | null;
    }> = [];

    for (let idx = 0; idx < rawPackages.length; idx++) {
      const pkg = rawPackages[idx] || {};
      if (String(pkg.status || '').trim().toLowerCase() !== 'active') continue;
      const pkgName = String(pkg.packageName || pkg.packageType || '').trim();
      const cat = String(pkg.category || pkg.packageCategory || '').trim();
      const coach = String(pkg.trainerName || pkg.coachName || '').trim();
      if (!ptRegex.test(`${pkgName} ${cat}`) && !coach) continue;

      const rem = Number(pkg.sessionsRemaining ?? 0);
      if (!Number.isFinite(rem) || rem <= 0) continue;
      const totRaw = Number(pkg.totalSessions ?? pkg.sessionsTotal ?? 0);
      const usedRaw = Number(pkg.sessionsUsed ?? 0);
      const totalSessions = Number.isFinite(totRaw) && totRaw > 0 ? totRaw : rem + Math.max(0, usedRaw);
      const sessionsUsed = Number.isFinite(usedRaw) && usedRaw >= 0 ? usedRaw : Math.max(0, totalSessions - rem);

      ptEntries.push({
        entryId: String(pkg.id || `${row.id}-pt-${idx}`),
        packageName: pkgName || 'Personal Training',
        coachName: coach || defaultCoach,
        totalSessions,
        sessionsUsed,
        sessionsRemaining: rem,
        startDate: parseIsoDay(pkg.startDate) || null,
        expiryDate: parseIsoDay(pkg.endDate) || extractClientExpiry(c) || null,
      });
    }

    if (ptEntries.length === 0) {
      const remFallback = Number(c.paidPtSessionsRemaining ?? 0);
      const pkgFallback = String(c.secondaryPackageName || c.packageType || c.packageName || '').trim();
      if (Number.isFinite(remFallback) && remFallback > 0 && ptRegex.test(pkgFallback)) {
        const tot = Number(c.paidPtSessionsTotal ?? remFallback) || remFallback;
        const used = Number(c.paidPtSessionsUsed ?? Math.max(0, tot - remFallback)) || 0;
        ptEntries.push({
          entryId: `${row.id}-pt-fallback`,
          packageName: pkgFallback,
          coachName: defaultCoach,
          totalSessions: tot,
          sessionsUsed: used,
          sessionsRemaining: remFallback,
          startDate: parseIsoDay(c.startDate) || null,
          expiryDate: extractClientExpiry(c) || null,
        });
      }
    }

    for (const entry of ptEntries) {
      const refLastDate = lastSessionDate || entry.startDate;
      const lastMs = refLastDate ? Date.parse(`${refLastDate}T00:00:00Z`) : NaN;
      const daysSinceLastSession = Number.isFinite(lastMs)
        ? Math.max(0, Math.round((todayMs - lastMs) / 86400000))
        : 999;

      const expMs = entry.expiryDate ? Date.parse(`${entry.expiryDate}T00:00:00Z`) : NaN;
      const daysToExpiry = Number.isFinite(expMs) ? Math.round((expMs - todayMs) / 86400000) : null;

      const isUnused14d = daysSinceLastSession >= 14;
      const isExpiringWithBalance =
        daysToExpiry !== null && daysToExpiry >= 0 && daysToExpiry <= 14 && entry.sessionsRemaining >= 2;
      if (!isUnused14d && !isExpiringWithBalance) continue;

      const alertKind: PtUtilisationAlertItem['alertKind'] =
        isUnused14d && isExpiringWithBalance
          ? 'both'
          : isExpiringWithBalance
            ? 'expiring_with_balance'
            : 'unused_14d';

      const reasonParts: string[] = [];
      if (isUnused14d) {
        reasonParts.push(
          daysSinceLastSession >= 999
            ? 'No PT attendance recorded yet'
            : `${daysSinceLastSession}d since last session`
        );
      }
      if (isExpiringWithBalance) {
        reasonParts.push(`Expires in ${daysToExpiry}d with ${entry.sessionsRemaining} sessions left`);
      }

      const utilisationPct =
        entry.totalSessions > 0
          ? Math.min(100, Math.round((entry.sessionsUsed / entry.totalSessions) * 100))
          : 0;

      out.push({
        id: entry.entryId,
        clientId: row.id,
        memberId,
        name,
        phone,
        packageName: entry.packageName,
        coachName: entry.coachName,
        totalSessions: entry.totalSessions,
        sessionsUsed: entry.sessionsUsed,
        sessionsRemaining: entry.sessionsRemaining,
        utilisationPct,
        expiryDate: entry.expiryDate,
        daysToExpiry,
        lastSessionDate: refLastDate,
        daysSinceLastSession,
        alertKind,
        reason: reasonParts.join(' · '),
        whatsappUrl: buildWhatsappUrl(
          phone,
          `Hi ${name}, quick reminder from INZAN Athletics: you have ${entry.sessionsRemaining} PT session${entry.sessionsRemaining === 1 ? '' : 's'} remaining on ${entry.packageName}. Shall we lock in your next training slot this week?`
        ),
      });
    }
  }

  const rank: Record<PtUtilisationAlertItem['alertKind'], number> = {
    both: 0,
    expiring_with_balance: 1,
    unused_14d: 2,
  };
  out.sort((a, b) => rank[a.alertKind] - rank[b.alertKind] || b.sessionsRemaining - a.sessionsRemaining);
  return out;
}

export function computeRetentionRadar(input: {
  clients: Array<{ id: string; data: Record<string, unknown> }>;
  attendance: Array<{ id: string; data: Record<string, unknown> }>;
  payments: Array<{ id: string; data: Record<string, unknown> }>;
  pointsWallets: Array<{ id: string; data: Record<string, unknown> }>;
  todayIso: string;
}): RetentionRadarSummary {
  const winBack = computeWinBackList(
    input.clients,
    input.attendance,
    input.payments,
    input.pointsWallets,
    input.todayIso
  );
  const drops = computeAttendanceDropAlerts(input.clients, input.attendance, input.todayIso);
  const ptAlerts = computePtUtilisationAlerts(input.clients, input.attendance, input.todayIso);

  const avgDrop =
    drops.length > 0 ? Math.round(drops.reduce((s, d) => s + d.dropPct, 0) / drops.length) : 0;

  return {
    winBackCount: winBack.length,
    winBackVipCount: winBack.filter((w) => w.loyaltyTier !== 'building').length,
    attendanceDropCount: drops.length,
    avgAttendanceDropPct: avgDrop,
    ptAlertsCount: ptAlerts.length,
    ptUnused14dCount: ptAlerts.filter((p) => p.alertKind === 'unused_14d' || p.alertKind === 'both').length,
    ptExpiringBalanceCount: ptAlerts.filter(
      (p) => p.alertKind === 'expiring_with_balance' || p.alertKind === 'both'
    ).length,
    ptUnusedSessionsAtRisk: ptAlerts.reduce((s, p) => s + p.sessionsRemaining, 0),
  };
}

/**
 * Pure drilldown builder so Master Dashboard cards, pie slices, leaderboard rows,
 * and locker issues expand directly into actionable live CRM rows.
 */
export function buildDrilldownPayload(
  input: ComputeMasterCrmInput,
  kind: DrilldownKind,
  key?: string
): DrilldownResponse {
  const { payments, clients, attendance, lockers, pointsWallets, monthKey, todayIso } = input;
  const todayMs = Date.parse(`${todayIso}T00:00:00Z`) || Date.now();
  const in7DaysMs = todayMs + 7 * 24 * 60 * 60 * 1000;
  const filterKey = (key || '').trim().toLowerCase();

  if (kind === 'expiring_7d') {
    const rows: Array<Record<string, unknown>> = [];
    for (const row of clients) {
      const c = row.data || {};
      if (c.mergedInto || String(c.status || '').trim() !== 'Active') continue;
      const expDay = extractClientExpiry(c);
      if (!expDay) continue;
      const expMs = Date.parse(`${expDay}T00:00:00Z`);
      if (!Number.isFinite(expMs) || expMs < todayMs || expMs > in7DaysMs) continue;
      const name = String(c.name || c.fullName || 'Member').trim();
      const phone = String(c.phone || c.mobile || '').trim();
      const pkg = String(c.packageName || c.currentPackage || 'Membership').trim();
      const daysLeft = Math.max(0, Math.round((expMs - todayMs) / (24 * 60 * 60 * 1000)));
      rows.push({
        id: row.id,
        memberId: extractMemberId(c, row.id),
        name,
        phone,
        packageName: pkg,
        expiryDate: expDay,
        daysLeft,
        whatsappUrl: buildWhatsappUrl(
          phone,
          `Hi ${name}, your ${pkg} at INZAN Athletics expires on ${expDay}. Would you like us to lock in your renewal rate before expiry?`
        ),
      });
    }
    rows.sort((a, b) => Number(a.daysLeft) - Number(b.daysLeft));
    return {
      kind,
      title: 'Members Expiring Within 7 Days',
      subtitle: `${rows.length} active memberships due for renewal follow-up`,
      totalCount: rows.length,
      rows: rows.slice(0, 100),
    };
  }

  if (kind === 'lockers_issues') {
    const rows: Array<Record<string, unknown>> = [];
    for (const row of lockers) {
      const l = row.data || {};
      const status = String(l.status || 'Available');
      const hwStatus = String(l.hardwareStatus || '');
      const isOnline = l.isOnline !== false;
      const isIssue =
        status.toLowerCase() === 'maintenance' ||
        status.toLowerCase() === 'broken' ||
        hwStatus.toLowerCase() === 'maintenance' ||
        hwStatus.toLowerCase() === 'fault';
      if (!isIssue) continue;
      rows.push({
        id: row.id,
        lockerNumber: String(l.number || l.locker_id || row.id),
        groupName: String(l.groupName || l.branch || 'Lockers'),
        status,
        hardwareStatus: hwStatus || status,
        isOnline,
        assignedToName: String(l.assignedToName || ''),
      });
    }
    return {
      kind,
      title: 'Locker Issues & Maintenance Alerts',
      subtitle: `${rows.length} lockers flagged for maintenance or fault recovery`,
      totalCount: rows.length,
      rows,
    };
  }

  if (kind === 'billing_anomalies') {
    const summary = computeBillingIntegrity(payments, monthKey, input.openCases);
    const rows = summary.items.map((item) => ({
      id: item.id,
      paymentId: item.paymentId,
      anomalyType: item.type,
      severity: item.severity,
      date: item.date,
      clientName: item.clientName,
      packageName: item.packageName,
      amountPaid: item.amountPaid,
      expectedOrOriginalAmount: item.expectedOrOriginalAmount,
      discountPct: item.discountPct,
      staffName: item.staffName,
      reason: item.reason,
    }));
    return {
      kind,
      title: `Billing & Discount Integrity Anomalies (${monthKey})`,
      subtitle: `${summary.totalFlagged} flagged transactions (${summary.highDiscountCount} discount · ${summary.upgradeFullChargeCount} upgrade · ${summary.unapprovedRefundCount} refund)`,
      totalCount: summary.totalFlagged,
      totalAmountEgp: summary.totalAtRiskEgp,
      rows,
    };
  }

  if (kind === 'win_back') {
    const list = computeWinBackList(clients, attendance, payments, pointsWallets, todayIso);
    return {
      kind,
      title: 'Lost-Member Win-Back Call List (30–90 Days Expired)',
      subtitle: `${list.length} lapsed members eligible for returning-member outreach`,
      totalCount: list.length,
      rows: list.slice(0, 120).map((item) => ({ ...item })),
    };
  }

  if (kind === 'attendance_drop') {
    const list = computeAttendanceDropAlerts(clients, attendance, todayIso);
    return {
      kind,
      title: 'Attendance-Drop Early Warning (50%+ / 3 Weeks)',
      subtitle: `${list.length} active members with a 50%+ visit drop over the last 3 weeks`,
      totalCount: list.length,
      rows: list.slice(0, 120).map((item) => ({ ...item })),
    };
  }

  if (kind === 'pt_utilisation') {
    const list = computePtUtilisationAlerts(clients, attendance, todayIso);
    const totalSessions = list.reduce((s, item) => s + item.sessionsRemaining, 0);
    return {
      kind,
      title: 'PT Package Utilisation & Stalled Balance Alerts',
      subtitle: `${list.length} PT packages stalled 14+ days or expiring soon (${totalSessions} sessions remaining)`,
      totalCount: list.length,
      rows: list.slice(0, 120).map((item) => ({ ...item })),
    };
  }

  // Payment-backed drilldowns (sales_slice, fitness_slice, sales_rep, fitness_coach, acquisitions, renewals)
  const rows: Array<Record<string, unknown>> = [];
  let totalAmount = 0;

  for (const row of payments) {
    const p = row.data || {};
    if (!isValidRevenuePayment(p)) continue;
    const payDay = parseIsoDay(p.date) || parseIsoDay(p.created_at);
    if (payDay.slice(0, 7) !== monthKey) continue;
    const cls = classifyPaymentStream(p);
    const amount = extractPaymentAmount(p);
    const pType = String(p.type || '').toLowerCase();
    const isRenewal = Boolean(p.isRenewal) || pType === 'renew' || /\brenew/i.test(String(p.notes || ''));
    const isUpgrade = Boolean(p.isUpgradePayment) || pType === 'upgrade';
    const repName = String(p.salesName || p.recordedBy || '').trim();
    const coachName = String(p.coachName || p.trainerName || '').trim();

    let match = false;
    if (kind === 'sales_slice') {
      match = cls.stream === 'sales' && (!filterKey || cls.bucketKey === filterKey);
    } else if (kind === 'fitness_slice') {
      match = cls.stream === 'fitness' && (!filterKey || cls.bucketKey === filterKey);
    } else if (kind === 'sales_rep') {
      match = cls.stream === 'sales' && repName.toLowerCase() === filterKey;
    } else if (kind === 'fitness_coach') {
      match = coachName.toLowerCase() === filterKey;
    } else if (kind === 'renewals') {
      match = isRenewal;
    } else if (kind === 'acquisitions') {
      match = !isRenewal && !isUpgrade && (cls.bucketKey === 'memberships' || pType === 'new' || pType === 'enrollment');
    }

    if (!match) continue;
    totalAmount += amount;
    rows.push({
      id: row.id,
      date: payDay,
      clientName: String(p.clientName || p.memberName || 'Member'),
      packageName: String(p.packageName || p.packageType || cls.bucketLabel),
      amount,
      paymentMethod: String(p.paymentMethod || p.method || 'Cash'),
      salesName: repName || '—',
      coachName: coachName || '—',
    });
  }

  rows.sort((a, b) => String(b.date).localeCompare(String(a.date)));

  const titleMap: Record<DrilldownKind, string> = {
    expiring_7d: 'Members Expiring Within 7 Days',
    lockers_issues: 'Locker Issues',
    sales_slice: `Sales Breakdown${key ? ` · ${key}` : ''}`,
    fitness_slice: `Fitness Breakdown${key ? ` · ${key}` : ''}`,
    sales_rep: `Sales Attribution · ${key || 'Specialist'}`,
    fitness_coach: `Fitness Attribution · ${key || 'Coach'}`,
    acquisitions: `MTD Acquisitions (${monthKey})`,
    renewals: `MTD Renewals (${monthKey})`,
    billing_anomalies: `Billing & Discount Integrity Anomalies (${monthKey})`,
    win_back: 'Lost-Member Win-Back Call List',
    attendance_drop: 'Attendance-Drop Early Warning',
    pt_utilisation: 'PT Package Utilisation & Stalled Balance',
  };

  return {
    kind,
    title: titleMap[kind],
    subtitle: `${rows.length} MTD transactions (${monthKey})`,
    totalCount: rows.length,
    totalAmountEgp: Math.round(totalAmount),
    rows: rows.slice(0, 120),
  };
}
