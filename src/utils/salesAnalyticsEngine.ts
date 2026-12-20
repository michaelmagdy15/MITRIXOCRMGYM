import type { Attendance, Client, Payment, User, UserSalesTarget } from '../types';
import { isAssignableSalesUser } from '../constants';
import { toValidDate } from './dateUtils';
import { getEffectivePaymentCollected } from './pricing';
import { resolvePaymentCategory } from './paymentCategories';
import {
  getLatestLeadNote,
  isCalledToday,
  isConvertedLead,
  isOutOfSelectionLead,
} from './salesPipelineBuckets';
import { scoreLeadCloseProbability } from './salesIntelligence';

export type SalesAnalyticsRange = 'today' | '7d' | 'month' | '30d' | 'quarter' | 'all';

export interface FunnelStep {
  id: string;
  label: string;
  count: number;
  pctOfTotal: number;
  stepConversionPct: number;
}

export interface SourceRoiRow {
  source: string;
  leads: number;
  contacted: number;
  converted: number;
  conversionRatePct: number;
  revenueLe: number;
  revenuePerLeadLe: number;
}

export interface HourlyPickupRow {
  hour: number;
  hourLabel: string;
  totalCalls: number;
  answeredCalls: number;
  answerRatePct: number;
}

export interface LossReasonRow {
  reason: string;
  count: number;
  pct: number;
}

export interface PackageMixRow {
  tier: string;
  revenueLe: number;
  count: number;
  pctRevenue: number;
}

export interface SalesDeepAnalytics {
  totalLeads: number;
  contactedLeads: number;
  engagedLeads: number;
  trialLeads: number;
  convertedLeads: number;
  overallConversionPct: number;
  answerRatePct: number;
  avgDaysToConvert: number;
  avgDealSizeLe: number;
  totalRevenueLe: number;
  newRevenueLe: number;
  renewalRevenueLe: number;
  pipelineWeightedForecastLe: number;
  dailyRunRateLe: number;
  projectedMonthEndLe: number;
  dailyNeededForTargetLe: number;
  daysLeftInMonth: number;
  funnelSteps: FunnelStep[];
  sourceRoi: SourceRoiRow[];
  hourlyPickupStats: HourlyPickupRow[];
  lossReasons: LossReasonRow[];
  packageMix: PackageMixRow[];
}

function getLocalDayKey(dt: Date): string {
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(
    dt.getDate()
  ).padStart(2, '0')}`;
}

export function isWithinAnalyticsRange(
  rawDate: unknown,
  range: SalesAnalyticsRange,
  now = new Date()
): boolean {
  if (range === 'all') return true;
  const dt = toValidDate(rawDate);
  if (!dt) return false;
  const dayKey = getLocalDayKey(dt);
  const todayKey = getLocalDayKey(now);

  if (range === 'today') return dayKey === todayKey;
  if (range === '7d') {
    const startMs = now.getTime() - 6 * 86_400_000;
    return dt.getTime() >= new Date(getLocalDayKey(new Date(startMs))).getTime();
  }
  if (range === 'month') {
    return dayKey.startsWith(todayKey.slice(0, 7));
  }
  if (range === '30d') {
    const startMs = now.getTime() - 29 * 86_400_000;
    return dt.getTime() >= new Date(getLocalDayKey(new Date(startMs))).getTime();
  }
  if (range === 'quarter') {
    const qStart = new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1);
    return dt.getTime() >= qStart.getTime();
  }
  return true;
}

function normalizeSourceLabel(raw?: string, comeFrom?: string): string {
  const s = String(raw || comeFrom || '').trim();
  if (!s) return 'Other';
  const low = s.toLowerCase();
  if (low.includes('walk')) return 'Walk-in';
  if (low.includes('referral') || low.includes('word')) return 'Referral';
  if (low.includes('insta')) return 'Instagram';
  if (low.includes('whatsapp')) return 'WhatsApp';
  if (low === 'ads' || low.includes('ad')) return 'ADS';
  if (low.includes('face')) return 'Facebook';
  if (low.includes('tik')) return 'TikTok';
  if (low.includes('call')) return 'Call in';
  return s;
}

function resolvePackageTierBucket(packageName?: string, category?: string): string {
  const pkg = String(packageName || '').trim();
  const cat = String(resolvePaymentCategory(pkg, category) || '');
  if (cat === 'PT') return 'PT';
  if (
    cat.toLowerCase().includes('sgf') ||
    /\bsgf\b|mma|kickboxing|boxing|jiu|calisthenics/i.test(`${pkg} ${category || ''}`)
  ) {
    return 'SGF / MMA';
  }
  const low = pkg.toLowerCase();
  if (/\b(12\s*m|annual|year|1\s*y)\b/.test(low)) return 'Annual';
  if (/\b(6\s*m|semi|half\s*year)\b/.test(low)) return '6-Month';
  if (/\b(3\s*m|quarter)\b/.test(low)) return '3-Month';
  if (/\b(1\s*m|month)\b/.test(low)) return 'Monthly';
  return cat || 'Other';
}

function classifyLossReason(lead: Partial<Client>): string {
  const cat = String(lead.category || '').trim();
  const catLow = cat.toLowerCase();
  if (catLow === 'out of area zone') return 'Out of area zone';
  if (catLow === 'price') return 'Price';
  if (catLow === 'ladies only') return 'Ladies only';
  if (catLow === 'morning session') return 'Morning session';
  if (catLow === 'no answer') return 'No answer';
  const interestLow = String(lead.interest || '').trim().toLowerCase();
  if (interestLow === 'not interested' || String(lead.stage || '').toLowerCase() === 'lost') {
    return 'Not Interested';
  }
  return cat || 'Other';
}

export function computeSalesDeepAnalytics(
  scopedLeads: Client[],
  allClients: Client[],
  payments: Payment[],
  repUser?: User | null,
  range: SalesAnalyticsRange = 'month',
  monthlyTargetLe = 250_000,
  now = new Date()
): SalesDeepAnalytics {
  const clientById = new Map<string, Client>();
  for (const c of [...allClients, ...scopedLeads]) {
    if (c?.id && !clientById.has(c.id)) {
      clientById.set(c.id, c);
    }
  }

  const repId = repUser?.id || '';
  const repNameLower = String(repUser?.name || '').trim().toLowerCase();

  const rangeLeads = scopedLeads.filter((l) => {
    if (!l || l.isDeleted) return false;
    return isWithinAnalyticsRange(l.createdAt || l.transferredAt || l.startDate, range, now);
  });

  // Revenue & payment metrics inside range
  const validRangePayments: Payment[] = [];
  let totalRevenueLe = 0;
  let newRevenueLe = 0;
  let renewalRevenueLe = 0;
  let monthRevenueForForecast = 0;

  const pkgMixMap = new Map<string, { tier: string; revenueLe: number; count: number }>();
  const revenueByClientId = new Map<string, number>();
  const monthPrefix = getLocalDayKey(now).slice(0, 7);

  for (const p of payments) {
    if (!p || p.deleted_at || p.status === 'refunded' || p.status === 'failed') continue;

    if (repUser) {
      const matchesRep =
        (repId && p.sales_rep_id === repId) ||
        (repNameLower && String(p.salesName || '').trim().toLowerCase() === repNameLower);
      if (!matchesRep) continue;
    }

    const pDate = p.date || p.created_at;
    const collected = getEffectivePaymentCollected(p);
    const dt = toValidDate(pDate);
    if (dt && getLocalDayKey(dt).startsWith(monthPrefix)) {
      monthRevenueForForecast += collected;
    }

    if (!isWithinAnalyticsRange(pDate, range, now)) continue;
    validRangePayments.push(p);
    totalRevenueLe += collected;

    if (p.clientId) {
      revenueByClientId.set(p.clientId, (revenueByClientId.get(p.clientId) || 0) + collected);
    }

    const isRenewal = Boolean((p as any).isRenewal) || String((p as any).subscriptionType || '').toLowerCase().includes('renew');
    if (isRenewal) {
      renewalRevenueLe += collected;
    } else {
      newRevenueLe += collected;
    }

    const tier = resolvePackageTierBucket(p.packageType, (p as any).packageCategory);
    const entry = pkgMixMap.get(tier) || { tier, revenueLe: 0, count: 0 };
    entry.revenueLe += collected;
    entry.count += 1;
    pkgMixMap.set(tier, entry);
  }

  const avgDealSizeLe =
    validRangePayments.length > 0 ? Math.round(totalRevenueLe / validRangePayments.length) : 0;
  const assumedDealForForecast = avgDealSizeLe > 0 ? avgDealSizeLe : 6500;

  // Funnel, Source ROI, Hourly Pickups, Loss Reasons
  let contactedLeads = 0;
  let engagedLeads = 0;
  let trialLeads = 0;
  let convertedLeads = 0;
  let convertDaysSum = 0;
  let convertDaysCount = 0;
  let pipelineWeightedForecastLe = 0;

  let totalCallsLogged = 0;
  let answeredCallsLogged = 0;

  const sourceMap = new Map<
    string,
    { source: string; leads: number; contacted: number; converted: number; revenueLe: number }
  >();
  const lossMap = new Map<string, number>();

  const hourlyMap = new Map<number, { hour: number; totalCalls: number; answeredCalls: number }>();
  for (let h = 9; h <= 22; h += 1) {
    hourlyMap.set(h, { hour: h, totalCalls: 0, answeredCalls: 0 });
  }

  for (const lead of rangeLeads) {
    const srcLabel = normalizeSourceLabel(lead.source, lead.comeFromType);
    const srcRow = sourceMap.get(srcLabel) || {
      source: srcLabel,
      leads: 0,
      contacted: 0,
      converted: 0,
      revenueLe: 0,
    };
    srcRow.leads += 1;

    const stageLow = String(lead.stage || '').trim().toLowerCase();
    const isConverted = isConvertedLead(lead);
    const isOut = isOutOfSelectionLead(lead);

    const hasInteraction =
      Boolean(toValidDate(lead.lastContactDate || (lead as any).lastCalledAt)) ||
      (Array.isArray(lead.interactions) && lead.interactions.length > 0) ||
      (stageLow !== '' && stageLow !== 'new');

    if (hasInteraction || isConverted) {
      contactedLeads += 1;
      srcRow.contacted += 1;
    }

    const hasAnswered =
      isConverted ||
      ['follow up', 'follow-up', 'trial', 'trial/visit', 'qualified', 'proposal', 'won', 'converted'].includes(
        stageLow
      ) ||
      (Array.isArray(lead.interactions) &&
        lead.interactions.some((i) =>
          ['interested', 'scheduled trial'].includes(String(i?.outcome || '').toLowerCase())
        ));

    if (hasAnswered) {
      engagedLeads += 1;
    }

    const hasTrial =
      isConverted ||
      ['trial', 'trial/visit', 'proposal'].includes(stageLow) ||
      Boolean(toValidDate(lead.trialDate)) ||
      (Array.isArray(lead.interactions) &&
        lead.interactions.some((i) => String(i?.outcome || '').toLowerCase() === 'scheduled trial'));

    if (hasTrial) {
      trialLeads += 1;
    }

    if (isConverted) {
      convertedLeads += 1;
      srcRow.converted += 1;
      srcRow.revenueLe += revenueByClientId.get(lead.id) || 0;

      const cDt = toValidDate(lead.createdAt);
      const vDt = toValidDate((lead as any).convertedAt || lead.startDate || lead.updatedAt);
      if (cDt && vDt && vDt.getTime() >= cDt.getTime()) {
        convertDaysSum += Math.round((vDt.getTime() - cDt.getTime()) / 86_400_000);
        convertDaysCount += 1;
      }
    } else if (!isOut) {
      const score = scoreLeadCloseProbability(lead, now).score;
      pipelineWeightedForecastLe += Math.round(assumedDealForForecast * (score / 100));
    } else {
      const reason = classifyLossReason(lead);
      lossMap.set(reason, (lossMap.get(reason) || 0) + 1);
    }

    sourceMap.set(srcLabel, srcRow);

    // Inspect call interactions for Hourly Pickup + Answer Rate
    if (Array.isArray(lead.interactions)) {
      for (const inter of lead.interactions) {
        if (inter?.type !== 'Call') continue;
        if (!isWithinAnalyticsRange(inter.date, range, now)) continue;
        totalCallsLogged += 1;
        const outLow = String(inter.outcome || '').toLowerCase();
        const answered = outLow === 'interested' || outLow === 'scheduled trial' || outLow === 'other';
        if (answered) answeredCallsLogged += 1;

        const idt = toValidDate(inter.date);
        if (idt) {
          const hr = Math.max(9, Math.min(22, idt.getHours()));
          const hEntry = hourlyMap.get(hr);
          if (hEntry) {
            hEntry.totalCalls += 1;
            if (answered) hEntry.answeredCalls += 1;
          }
        }
      }
    }
  }

  const totalLeads = rangeLeads.length;
  const overallConversionPct =
    totalLeads > 0 ? Math.round((convertedLeads / totalLeads) * 100) : 0;
  const answerRatePct =
    totalCallsLogged > 0 ? Math.round((answeredCallsLogged / totalCallsLogged) * 100) : 0;
  const avgDaysToConvert =
    convertDaysCount > 0 ? Math.round((convertDaysSum / convertDaysCount) * 10) / 10 : 0;

  // Month-End Pacing Forecast
  const dayOfMonth = Math.max(1, now.getDate());
  const totalDaysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const daysLeftInMonth = Math.max(1, totalDaysInMonth - dayOfMonth + 1);
  const dailyRunRateLe = Math.round(monthRevenueForForecast / dayOfMonth);
  const projectedMonthEndLe = Math.round(dailyRunRateLe * totalDaysInMonth);
  const remainingToTarget = Math.max(0, (monthlyTargetLe || 250_000) - monthRevenueForForecast);
  const dailyNeededForTargetLe = Math.round(remainingToTarget / daysLeftInMonth);

  const safeDivPct = (num: number, den: number) =>
    den > 0 ? Math.round((num / den) * 100) : 0;

  const funnelSteps: FunnelStep[] = [
    {
      id: 'total',
      label: 'Total Leads',
      count: totalLeads,
      pctOfTotal: totalLeads > 0 ? 100 : 0,
      stepConversionPct: 100,
    },
    {
      id: 'contacted',
      label: 'Contacted',
      count: contactedLeads,
      pctOfTotal: safeDivPct(contactedLeads, totalLeads),
      stepConversionPct: safeDivPct(contactedLeads, totalLeads),
    },
    {
      id: 'engaged',
      label: 'Answered / Engaged',
      count: engagedLeads,
      pctOfTotal: safeDivPct(engagedLeads, totalLeads),
      stepConversionPct: safeDivPct(engagedLeads, contactedLeads),
    },
    {
      id: 'trial',
      label: 'Trial / Visit',
      count: trialLeads,
      pctOfTotal: safeDivPct(trialLeads, totalLeads),
      stepConversionPct: safeDivPct(trialLeads, engagedLeads),
    },
    {
      id: 'converted',
      label: 'Converted Member',
      count: convertedLeads,
      pctOfTotal: safeDivPct(convertedLeads, totalLeads),
      stepConversionPct: safeDivPct(convertedLeads, trialLeads),
    },
  ];

  const sourceRoi: SourceRoiRow[] = Array.from(sourceMap.values())
    .map((row) => ({
      ...row,
      conversionRatePct: safeDivPct(row.converted, row.leads),
      revenuePerLeadLe: row.leads > 0 ? Math.round(row.revenueLe / row.leads) : 0,
    }))
    .sort((a, b) => b.revenueLe - a.revenueLe || b.leads - a.leads);

  const hourlyPickupStats: HourlyPickupRow[] = Array.from(hourlyMap.values()).map((h) => ({
    hour: h.hour,
    hourLabel: `${h.hour > 12 ? h.hour - 12 : h.hour}${h.hour >= 12 ? 'PM' : 'AM'}`,
    totalCalls: h.totalCalls,
    answeredCalls: h.answeredCalls,
    answerRatePct: safeDivPct(h.answeredCalls, h.totalCalls),
  }));

  const totalLoss = Array.from(lossMap.values()).reduce((acc, n) => acc + n, 0);
  const lossReasons: LossReasonRow[] = Array.from(lossMap.entries())
    .map(([reason, count]) => ({
      reason,
      count,
      pct: safeDivPct(count, totalLoss),
    }))
    .sort((a, b) => b.count - a.count);

  const packageMix: PackageMixRow[] = Array.from(pkgMixMap.values())
    .map((p) => ({
      ...p,
      revenueLe: Math.round(p.revenueLe),
      pctRevenue: safeDivPct(p.revenueLe, totalRevenueLe),
    }))
    .sort((a, b) => b.revenueLe - a.revenueLe);

  return {
    totalLeads,
    contactedLeads,
    engagedLeads,
    trialLeads,
    convertedLeads,
    overallConversionPct,
    answerRatePct,
    avgDaysToConvert,
    avgDealSizeLe,
    totalRevenueLe: Math.round(totalRevenueLe),
    newRevenueLe: Math.round(newRevenueLe),
    renewalRevenueLe: Math.round(renewalRevenueLe),
    pipelineWeightedForecastLe,
    dailyRunRateLe,
    projectedMonthEndLe,
    dailyNeededForTargetLe,
    daysLeftInMonth,
    funnelSteps,
    sourceRoi,
    hourlyPickupStats,
    lossReasons,
    packageMix,
  };
}

export type MemberLifecycleTab =
  | 'expiring_14d'
  | 'win_back'
  | 'debtors'
  | 'at_risk'
  | 'frozen'
  | 'all_active';

export interface MemberPortfolioRow {
  client: Client;
  ltvLe: number;
  balanceDueLe: number;
  daysToExpiry: number | null;
  lastCheckInDate: string | null;
  daysSinceCheckIn: number | null;
  healthTag: string;
}

export interface SalesMemberPortfolio {
  expiringSoon: MemberPortfolioRow[];
  recentlyExpired: MemberPortfolioRow[];
  debtors: MemberPortfolioRow[];
  atRiskInactive: MemberPortfolioRow[];
  frozen: MemberPortfolioRow[];
  active: MemberPortfolioRow[];
  totalDebtLe: number;
  totalPortfolioLtvLe: number;
}

export function computeSalesMemberPortfolio(
  allClients: Client[],
  payments: Payment[],
  attendances: Attendance[],
  repUser?: User | null,
  now = new Date()
): SalesMemberPortfolio {
  const nowMs = now.getTime();
  const repId = repUser?.id || '';
  const repNameLower = String(repUser?.name || '').trim().toLowerCase();

  // Map LTV & Debt per client
  const ltvMap = new Map<string, number>();
  const debtMap = new Map<string, number>();
  for (const p of payments) {
    if (!p || p.deleted_at || p.status === 'refunded' || p.status === 'failed') continue;
    if (!p.clientId) continue;
    const collected = getEffectivePaymentCollected(p);
    ltvMap.set(p.clientId, (ltvMap.get(p.clientId) || 0) + collected);
    const totalContract = Number(p.amount ?? 0);
    const paid = Number(p.amount_paid ?? totalContract);
    const debt = Math.max(0, totalContract - paid);
    if (debt > 0.5) {
      debtMap.set(p.clientId, (debtMap.get(p.clientId) || 0) + debt);
    }
  }

  // Map last check-in per client
  const lastCheckInMap = new Map<string, { iso: string; ms: number }>();
  for (const att of attendances || []) {
    if (!att?.clientId || !att.date) continue;
    const dt = toValidDate(att.date);
    if (!dt) continue;
    const prev = lastCheckInMap.get(att.clientId);
    if (!prev || dt.getTime() > prev.ms) {
      lastCheckInMap.set(att.clientId, { iso: dt.toISOString(), ms: dt.getTime() });
    }
  }

  const expiringSoon: MemberPortfolioRow[] = [];
  const recentlyExpired: MemberPortfolioRow[] = [];
  const debtors: MemberPortfolioRow[] = [];
  const atRiskInactive: MemberPortfolioRow[] = [];
  const frozen: MemberPortfolioRow[] = [];
  const active: MemberPortfolioRow[] = [];

  let totalDebtLe = 0;
  let totalPortfolioLtvLe = 0;

  for (const client of allClients || []) {
    if (!client || client.isDeleted || client.status === 'Merged' || (client as any).mergedInto) {
      continue;
    }
    if (client.status === 'Lead' && !isConvertedLead(client)) continue;

    if (repUser) {
      const matchesRep =
        (repId && (client.assignedTo === repId || client.salesRep === repId)) ||
        (repNameLower &&
          (String(client.salesName || '').trim().toLowerCase() === repNameLower ||
            String(client.salesRep || '').trim().toLowerCase() === repNameLower));
      if (!matchesRep) continue;
    }

    const ltvLe = Math.round(ltvMap.get(client.id) || 0);
    const balanceDueLe = Math.round(debtMap.get(client.id) || 0);
    totalPortfolioLtvLe += ltvLe;
    totalDebtLe += balanceDueLe;

    const expDt = toValidDate(client.membershipExpiry);
    const daysToExpiry = expDt
      ? Math.ceil((expDt.getTime() - nowMs) / 86_400_000)
      : null;

    const lastAtt = lastCheckInMap.get(client.id) || null;
    const daysSinceCheckIn = lastAtt
      ? Math.max(0, Math.floor((nowMs - lastAtt.ms) / 86_400_000))
      : null;

    const isFrozen = client.status === 'Hold' || (client as any).isFrozen === true;
    const isActive = client.status === 'Active' || client.status === 'Nearly Expired';

    let healthTag: string = client.status || 'Active';
    if (isFrozen) healthTag = 'Frozen';
    else if (daysToExpiry !== null && daysToExpiry <= 14 && daysToExpiry >= -1 && isActive) {
      healthTag = `Expires in ${Math.max(0, daysToExpiry)}d`;
    } else if (client.status === 'Expired') {
      healthTag = daysToExpiry !== null ? `Expired ${Math.abs(daysToExpiry)}d ago` : 'Expired';
    } else if (isActive && daysSinceCheckIn !== null && daysSinceCheckIn >= 14) {
      healthTag = `Inactive ${daysSinceCheckIn}d`;
    }

    const row: MemberPortfolioRow = {
      client,
      ltvLe,
      balanceDueLe,
      daysToExpiry,
      lastCheckInDate: lastAtt?.iso || null,
      daysSinceCheckIn,
      healthTag,
    };

    if (isActive) {
      active.push(row);
      if (daysToExpiry !== null && daysToExpiry >= -2 && daysToExpiry <= 14) {
        expiringSoon.push(row);
      }
      if (daysSinceCheckIn !== null && daysSinceCheckIn >= 14) {
        atRiskInactive.push(row);
      }
    }

    if (isFrozen) {
      frozen.push(row);
    }

    if (
      client.status === 'Expired' &&
      (daysToExpiry === null || (daysToExpiry < 0 && daysToExpiry >= -60))
    ) {
      recentlyExpired.push(row);
    }

    if (balanceDueLe > 0) {
      debtors.push(row);
    }
  }

  expiringSoon.sort((a, b) => (a.daysToExpiry ?? 999) - (b.daysToExpiry ?? 999));
  recentlyExpired.sort((a, b) => (b.daysToExpiry ?? -999) - (a.daysToExpiry ?? -999));
  debtors.sort((a, b) => b.balanceDueLe - a.balanceDueLe);
  atRiskInactive.sort((a, b) => (b.daysSinceCheckIn ?? 0) - (a.daysSinceCheckIn ?? 0));

  return {
    expiringSoon,
    recentlyExpired,
    debtors,
    atRiskInactive,
    frozen,
    active,
    totalDebtLe: Math.round(totalDebtLe),
    totalPortfolioLtvLe: Math.round(totalPortfolioLtvLe),
  };
}

export interface MonthlyTrendPoint {
  month: string;
  label: string;
  leadsCreated: number;
  leadsConverted: number;
  conversionPct: number;
  newRevenueLe: number;
  renewalRevenueLe: number;
  totalRevenueLe: number;
  avgTicketLe: number;
  dealsCount: number;
}

export interface SpeedToLeadSla {
  measuredCount: number;
  avgFirstResponseHours: number;
  medianFirstResponseHours: number;
  pctUnder1Hour: number;
  pctUnder24Hours: number;
  untouchedOver24hCount: number;
}

export interface CategoryQuotaActuals {
  monthKey: string;
  totalLe: number;
  membershipsLe: number;
  ptLe: number;
  classesLe: number;
}

export interface QuotaWhatIfSummary {
  targetLe: number;
  actualLe: number;
  achievementPct: number;
  remainingTo100Le: number;
  remainingTo120Le: number;
  expectedPctToday: number;
  paceStatus: 'ahead' | 'on_track' | 'behind';
  annualsNeeded: number;
  sixMonthsNeeded: number;
  ptPacksNeeded: number;
  annualPriceLe: number;
  sixMonthPriceLe: number;
  ptPackPriceLe: number;
}

export interface RepPerformanceRow {
  repId: string;
  repName: string;
  assignedLeads: number;
  untouched24h: number;
  callsToday: number;
  callsInRange: number;
  answerRatePct: number;
  trialsBooked: number;
  convertedCount: number;
  conversionRatePct: number;
  newRevenueLe: number;
  renewalRevenueLe: number;
  totalRevenueLe: number;
  avgTicketLe: number;
  memberDebtLe: number;
  avgFirstResponseHours: number;
}

export interface SalesAgendaItem {
  id: string;
  kind: 'callback' | 'trial' | 'renewal';
  client: Client;
  dueDateIso: string;
  dueLabel: string;
  daysDiff: number;
  title: string;
  subtitle: string;
  priorityScore: number;
}

export interface SalesAgendaBuckets {
  overdue: SalesAgendaItem[];
  today: SalesAgendaItem[];
  tomorrow: SalesAgendaItem[];
  upcoming5d: SalesAgendaItem[];
  totalCount: number;
}

const MONTH_SHORT_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function doesRecordMatchRep(record: Partial<Client>, repUser: User): boolean {
  const repId = repUser.id || '';
  const repNameLower = String(repUser.name || '').trim().toLowerCase();
  if (repId && (record.assignedTo === repId || record.salesRep === repId)) return true;
  if (repNameLower) {
    if (String(record.salesName || '').trim().toLowerCase() === repNameLower) return true;
    if (String(record.salesRep || '').trim().toLowerCase() === repNameLower) return true;
    if (String(record.assignedTo || '').trim().toLowerCase() === repNameLower) return true;
  }
  return false;
}

function doesPaymentMatchRep(p: Payment, repUser: User): boolean {
  const repId = repUser.id || '';
  const repNameLower = String(repUser.name || '').trim().toLowerCase();
  if (repId && p.sales_rep_id === repId) return true;
  if (repNameLower && String(p.salesName || '').trim().toLowerCase() === repNameLower) return true;
  return false;
}

export function computeMultiMonthTrends(
  scopedLeads: Client[],
  payments: Payment[],
  repUser?: User | null,
  months = 6,
  now = new Date()
): MonthlyTrendPoint[] {
  const count = Math.max(1, Math.min(24, Math.floor(months)));
  const buckets = new Map<string, MonthlyTrendPoint>();
  const orderedKeys: string[] = [];

  for (let offset = count - 1; offset >= 0; offset -= 1) {
    const dt = new Date(now.getFullYear(), now.getMonth() - offset, 1);
    const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
    const shortMon = MONTH_SHORT_NAMES[dt.getMonth()] || 'Mon';
    const shortYr = String(dt.getFullYear()).slice(-2);
    const label = `${shortMon} '${shortYr}`;
    orderedKeys.push(key);
    buckets.set(key, {
      month: key,
      label,
      leadsCreated: 0,
      leadsConverted: 0,
      conversionPct: 0,
      newRevenueLe: 0,
      renewalRevenueLe: 0,
      totalRevenueLe: 0,
      avgTicketLe: 0,
      dealsCount: 0,
    });
  }

  for (const lead of scopedLeads || []) {
    if (!lead || lead.isDeleted) continue;
    if (repUser && !doesRecordMatchRep(lead, repUser)) continue;

    const createdDt = toValidDate(lead.createdAt || lead.transferredAt || lead.startDate);
    if (createdDt) {
      const mKey = getLocalDayKey(createdDt).slice(0, 7);
      const bucket = buckets.get(mKey);
      if (bucket) {
        bucket.leadsCreated += 1;
      }
    }

    if (isConvertedLead(lead)) {
      const convDt = toValidDate(
        (lead as any).convertedAt || lead.startDate || lead.createdAt || lead.updatedAt
      );
      if (convDt) {
        const cKey = getLocalDayKey(convDt).slice(0, 7);
        const bucket = buckets.get(cKey);
        if (bucket) {
          bucket.leadsConverted += 1;
        }
      }
    }
  }

  for (const p of payments || []) {
    if (!p || p.deleted_at || p.status === 'refunded' || p.status === 'failed') continue;
    if (repUser && !doesPaymentMatchRep(p, repUser)) continue;

    const pDt = toValidDate(p.date || p.created_at);
    if (!pDt) continue;
    const pKey = getLocalDayKey(pDt).slice(0, 7);
    const bucket = buckets.get(pKey);
    if (!bucket) continue;

    const collected = getEffectivePaymentCollected(p);
    const isRenewal =
      Boolean((p as any).isRenewal) ||
      String((p as any).subscriptionType || '').toLowerCase().includes('renew');

    if (isRenewal) {
      bucket.renewalRevenueLe += collected;
    } else {
      bucket.newRevenueLe += collected;
    }
    bucket.totalRevenueLe += collected;
    bucket.dealsCount += 1;
  }

  return orderedKeys.map((key) => {
    const row = buckets.get(key)!;
    return {
      ...row,
      newRevenueLe: Math.round(row.newRevenueLe),
      renewalRevenueLe: Math.round(row.renewalRevenueLe),
      totalRevenueLe: Math.round(row.totalRevenueLe),
      conversionPct:
        row.leadsCreated > 0 ? Math.round((row.leadsConverted / row.leadsCreated) * 100) : 0,
      avgTicketLe:
        row.dealsCount > 0 ? Math.round(row.totalRevenueLe / row.dealsCount) : 0,
    };
  });
}

export function computeSpeedToLeadSla(
  scopedLeads: Client[],
  now = new Date()
): SpeedToLeadSla {
  const responseHours: number[] = [];
  let under1Hour = 0;
  let under24Hours = 0;
  let untouchedOver24hCount = 0;
  const nowMs = now.getTime();

  for (const lead of scopedLeads || []) {
    if (!lead || lead.isDeleted) continue;

    const createdDt = toValidDate(lead.createdAt || lead.transferredAt);
    let earliestContactMs: number | null = null;

    if (Array.isArray(lead.interactions)) {
      for (const inter of lead.interactions) {
        const dt = toValidDate(inter?.date);
        if (!dt) continue;
        const ms = dt.getTime();
        if (earliestContactMs === null || ms < earliestContactMs) {
          earliestContactMs = ms;
        }
      }
    }

    const fallbackDates = [
      lead.lastContactDate,
      (lead as any).lastCalledAt,
      lead.lastCallDate,
      lead.lastCall?.date,
    ];
    for (const cand of fallbackDates) {
      const dt = toValidDate(cand);
      if (!dt) continue;
      const ms = dt.getTime();
      if (earliestContactMs === null || ms < earliestContactMs) {
        earliestContactMs = ms;
      }
    }

    if (createdDt && earliestContactMs !== null) {
      const diffMs = earliestContactMs - createdDt.getTime();
      if (diffMs >= 0) {
        const hours = Math.min(720, diffMs / 3_600_000);
        responseHours.push(hours);
        if (hours <= 1) under1Hour += 1;
        if (hours <= 24) under24Hours += 1;
      }
    } else if (
      createdDt &&
      earliestContactMs === null &&
      !isConvertedLead(lead) &&
      !isOutOfSelectionLead(lead) &&
      nowMs - createdDt.getTime() > 24 * 3_600_000
    ) {
      untouchedOver24hCount += 1;
    }
  }

  const measuredCount = responseHours.length;
  if (measuredCount === 0) {
    return {
      measuredCount: 0,
      avgFirstResponseHours: 0,
      medianFirstResponseHours: 0,
      pctUnder1Hour: 0,
      pctUnder24Hours: 0,
      untouchedOver24hCount,
    };
  }

  const sorted = [...responseHours].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, h) => acc + h, 0);
  const mid = Math.floor(sorted.length / 2);
  const medianVal =
    sorted.length % 2 === 0
      ? ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2
      : sorted[mid] ?? 0;

  return {
    measuredCount,
    avgFirstResponseHours: Math.round((sum / measuredCount) * 10) / 10,
    medianFirstResponseHours: Math.round(medianVal * 10) / 10,
    pctUnder1Hour: Math.round((under1Hour / measuredCount) * 100),
    pctUnder24Hours: Math.round((under24Hours / measuredCount) * 100),
    untouchedOver24hCount,
  };
}

export function computeCategoryQuotaBreakdown(
  payments: Payment[],
  repUser?: User | null,
  now = new Date()
): CategoryQuotaActuals {
  const monthKey = getLocalDayKey(now).slice(0, 7);
  let totalLe = 0;
  let membershipsLe = 0;
  let ptLe = 0;
  let classesLe = 0;

  for (const p of payments || []) {
    if (!p || p.deleted_at || p.status === 'refunded' || p.status === 'failed') continue;
    if (repUser && !doesPaymentMatchRep(p, repUser)) continue;

    const pDt = toValidDate(p.date || p.created_at);
    if (!pDt || !getLocalDayKey(pDt).startsWith(monthKey)) continue;

    const collected = getEffectivePaymentCollected(p);
    totalLe += collected;

    const cat = String(
      resolvePaymentCategory(p.packageType, (p as any).packageCategory) || ''
    ).toLowerCase();
    const pkgLow = `${p.packageType || ''} ${(p as any).packageCategory || ''}`.toLowerCase();

    if (cat === 'pt' || /\bpt\b|personal training/.test(pkgLow)) {
      ptLe += collected;
    } else if (
      cat.includes('class') ||
      cat.includes('sgf') ||
      cat.includes('martial') ||
      cat.includes('group') ||
      /\bsgf\b|mma|kickboxing|boxing|jiu|calisthenics|pilates|yoga/.test(pkgLow)
    ) {
      classesLe += collected;
    } else {
      membershipsLe += collected;
    }
  }

  return {
    monthKey,
    totalLe: Math.round(totalLe),
    membershipsLe: Math.round(membershipsLe),
    ptLe: Math.round(ptLe),
    classesLe: Math.round(classesLe),
  };
}

export function computeQuotaWhatIf(
  actualRevenueLe: number,
  monthlyTargetLe: number,
  now = new Date(),
  prices?: { annualLe?: number; sixMonthLe?: number; ptPackLe?: number }
): QuotaWhatIfSummary {
  const targetLe = Math.max(1, Math.round(monthlyTargetLe || 250_000));
  const actualLe = Math.max(0, Math.round(actualRevenueLe || 0));
  const achievementPct = Math.round((actualLe / targetLe) * 100);
  const remainingTo100Le = Math.max(0, targetLe - actualLe);
  const target120Le = Math.round(targetLe * 1.2);
  const remainingTo120Le = Math.max(0, target120Le - actualLe);

  const dayOfMonth = Math.max(1, now.getDate());
  const totalDaysInMonth = Math.max(
    1,
    new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()
  );
  const expectedPctToday = Math.round((dayOfMonth / totalDaysInMonth) * 100);

  let paceStatus: 'ahead' | 'on_track' | 'behind' = 'on_track';
  if (achievementPct >= expectedPctToday + 5) {
    paceStatus = 'ahead';
  } else if (achievementPct < expectedPctToday - 8) {
    paceStatus = 'behind';
  }

  const annualPriceLe = Math.max(1000, prices?.annualLe ?? 18_000);
  const sixMonthPriceLe = Math.max(1000, prices?.sixMonthLe ?? 11_000);
  const ptPackPriceLe = Math.max(1000, prices?.ptPackLe ?? 7_500);

  return {
    targetLe,
    actualLe,
    achievementPct,
    remainingTo100Le,
    remainingTo120Le,
    expectedPctToday,
    paceStatus,
    annualsNeeded: remainingTo100Le > 0 ? Math.ceil(remainingTo100Le / annualPriceLe) : 0,
    sixMonthsNeeded: remainingTo100Le > 0 ? Math.ceil(remainingTo100Le / sixMonthPriceLe) : 0,
    ptPacksNeeded: remainingTo100Le > 0 ? Math.ceil(remainingTo100Le / ptPackPriceLe) : 0,
    annualPriceLe,
    sixMonthPriceLe,
    ptPackPriceLe,
  };
}

export function computeRepComparisonMatrix(
  allLeads: Client[],
  allClients: Client[],
  payments: Payment[],
  users: User[],
  range: SalesAnalyticsRange = 'month',
  now = new Date()
): RepPerformanceRow[] {
  const activeReps = (users || []).filter(
    (u) =>
      isAssignableSalesUser(u) &&
      u.status !== 'nonworking' &&
      !u.excludeFromSalesLeaderboard
  );

  // Deduplicate leads + converted members by id once
  const poolById = new Map<string, Client>();
  for (const l of allLeads || []) {
    if (l?.id && !l.isDeleted) poolById.set(l.id, l);
  }
  for (const c of allClients || []) {
    if (c?.id && !c.isDeleted && isConvertedLead(c) && !poolById.has(c.id)) {
      poolById.set(c.id, c);
    }
  }
  const combinedPool = Array.from(poolById.values());

  // Precompute member debt by clientId
  const debtByClientId = new Map<string, number>();
  for (const p of payments || []) {
    if (!p || p.deleted_at || p.status === 'refunded' || p.status === 'failed' || !p.clientId) {
      continue;
    }
    const totalContract = Number(p.amount ?? 0);
    const paid = Number(p.amount_paid ?? totalContract);
    const debt = Math.max(0, totalContract - paid);
    if (debt > 0.5) {
      debtByClientId.set(p.clientId, (debtByClientId.get(p.clientId) || 0) + debt);
    }
  }

  const rows: RepPerformanceRow[] = activeReps.map((rep) => {
    const repLeads = combinedPool.filter((l) => doesRecordMatchRep(l, rep));
    const rangeLeads = repLeads.filter((l) =>
      isWithinAnalyticsRange(l.createdAt || l.transferredAt || l.startDate, range, now)
    );

    let callsToday = 0;
    let callsInRange = 0;
    let answeredCallsInRange = 0;
    let trialsBooked = 0;
    let convertedCount = 0;

    for (const lead of repLeads) {
      if (isCalledToday(lead, now)) {
        callsToday += 1;
      }
      if (Array.isArray(lead.interactions)) {
        for (const inter of lead.interactions) {
          if (inter?.type !== 'Call') continue;
          if (!isWithinAnalyticsRange(inter.date, range, now)) continue;
          callsInRange += 1;
          const outLow = String(inter.outcome || '').toLowerCase();
          if (outLow === 'interested' || outLow === 'scheduled trial' || outLow === 'other') {
            answeredCallsInRange += 1;
          }
        }
      }
    }

    for (const lead of rangeLeads) {
      const stageLow = String(lead.stage || '').trim().toLowerCase();
      if (isConvertedLead(lead)) {
        convertedCount += 1;
        trialsBooked += 1;
      } else if (
        ['trial', 'trial/visit', 'proposal'].includes(stageLow) ||
        Boolean(toValidDate(lead.trialDate))
      ) {
        trialsBooked += 1;
      }
    }

    let newRevenueLe = 0;
    let renewalRevenueLe = 0;
    let totalRevenueLe = 0;
    let dealsCount = 0;

    for (const p of payments || []) {
      if (!p || p.deleted_at || p.status === 'refunded' || p.status === 'failed') continue;
      if (!doesPaymentMatchRep(p, rep)) continue;
      if (!isWithinAnalyticsRange(p.date || p.created_at, range, now)) continue;

      const collected = getEffectivePaymentCollected(p);
      const isRenewal =
        Boolean((p as any).isRenewal) ||
        String((p as any).subscriptionType || '').toLowerCase().includes('renew');
      if (isRenewal) {
        renewalRevenueLe += collected;
      } else {
        newRevenueLe += collected;
      }
      totalRevenueLe += collected;
      dealsCount += 1;
    }

    // Debt owned on this rep's clients
    let memberDebtLe = 0;
    const seenClients = new Set<string>();
    for (const c of [...(allClients || []), ...repLeads]) {
      if (!c?.id || c.isDeleted || seenClients.has(c.id)) continue;
      if (!doesRecordMatchRep(c, rep)) continue;
      seenClients.add(c.id);
      memberDebtLe += debtByClientId.get(c.id) || 0;
    }

    const sla = computeSpeedToLeadSla(repLeads, now);
    const assignedLeads = repLeads.filter(
      (l) => !isConvertedLead(l) && !isOutOfSelectionLead(l)
    ).length;

    return {
      repId: rep.id,
      repName: rep.name || rep.email || 'Rep',
      assignedLeads,
      untouched24h: sla.untouchedOver24hCount,
      callsToday,
      callsInRange,
      answerRatePct:
        callsInRange > 0 ? Math.round((answeredCallsInRange / callsInRange) * 100) : 0,
      trialsBooked,
      convertedCount,
      conversionRatePct:
        rangeLeads.length > 0 ? Math.round((convertedCount / rangeLeads.length) * 100) : 0,
      newRevenueLe: Math.round(newRevenueLe),
      renewalRevenueLe: Math.round(renewalRevenueLe),
      totalRevenueLe: Math.round(totalRevenueLe),
      avgTicketLe: dealsCount > 0 ? Math.round(totalRevenueLe / dealsCount) : 0,
      memberDebtLe: Math.round(memberDebtLe),
      avgFirstResponseHours: sla.avgFirstResponseHours,
    };
  });

  return rows.sort(
    (a, b) =>
      b.totalRevenueLe - a.totalRevenueLe ||
      b.convertedCount - a.convertedCount ||
      b.callsInRange - a.callsInRange
  );
}

function calendarDayDiff(targetDt: Date, now: Date): number {
  const tMidnight = new Date(
    targetDt.getFullYear(),
    targetDt.getMonth(),
    targetDt.getDate()
  ).getTime();
  const nMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.round((tMidnight - nMidnight) / 86_400_000);
}

function formatDueBadge(daysDiff: number): string {
  if (daysDiff < 0) return `${Math.abs(daysDiff)}d overdue`;
  if (daysDiff === 0) return 'Today';
  if (daysDiff === 1) return 'Tomorrow';
  return `In ${daysDiff}d`;
}

export function computeSalesAgenda(
  scopedLeads: Client[],
  allClients: Client[],
  repUser?: User | null,
  now = new Date()
): SalesAgendaBuckets {
  const overdue: SalesAgendaItem[] = [];
  const today: SalesAgendaItem[] = [];
  const tomorrow: SalesAgendaItem[] = [];
  const upcoming5d: SalesAgendaItem[] = [];
  const seenKeys = new Set<string>();

  const pushBucketed = (item: SalesAgendaItem) => {
    if (item.daysDiff < 0) overdue.push(item);
    else if (item.daysDiff === 0) today.push(item);
    else if (item.daysDiff === 1) tomorrow.push(item);
    else if (item.daysDiff <= 6) upcoming5d.push(item);
  };

  for (const lead of scopedLeads || []) {
    if (!lead || lead.isDeleted || isConvertedLead(lead) || isOutOfSelectionLead(lead)) {
      continue;
    }
    if (repUser && !doesRecordMatchRep(lead, repUser)) continue;

    const latestNote = getLatestLeadNote(lead)?.text || lead.source || 'Scheduled follow-up';
    const closeScore = scoreLeadCloseProbability(lead, now).score;

    const trialDt = toValidDate(lead.trialDate || (lead as any).expectedVisitDate);
    if (trialDt) {
      const diff = calendarDayDiff(trialDt, now);
      if (diff >= -3 && diff <= 6) {
        const key = `trial-${lead.id}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          pushBucketed({
            id: key,
            kind: 'trial',
            client: lead,
            dueDateIso: trialDt.toISOString(),
            dueLabel: formatDueBadge(diff),
            daysDiff: diff,
            title: lead.name || 'Lead',
            subtitle: `Trial / Tour · ${latestNote}`,
            priorityScore: closeScore + (diff <= 0 ? 30 : 10),
          });
        }
      }
    }

    const followDt = toValidDate((lead as any).nextFollowUpDate || lead.nextReminderDate);
    if (followDt) {
      const diff = calendarDayDiff(followDt, now);
      if (diff <= 6 && !seenKeys.has(`trial-${lead.id}`)) {
        const key = `callback-${lead.id}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          pushBucketed({
            id: key,
            kind: 'callback',
            client: lead,
            dueDateIso: followDt.toISOString(),
            dueLabel: formatDueBadge(diff),
            daysDiff: diff,
            title: lead.name || 'Lead',
            subtitle: latestNote,
            priorityScore: closeScore + (diff < 0 ? 35 : diff === 0 ? 20 : 0),
          });
        }
      }
    }
  }

  for (const member of allClients || []) {
    if (!member || member.isDeleted || member.status === 'Merged' || (member as any).mergedInto) {
      continue;
    }
    if (!['Active', 'Nearly Expired'].includes(String(member.status || ''))) continue;
    if (repUser && !doesRecordMatchRep(member, repUser)) continue;

    const expDt = toValidDate(member.membershipExpiry);
    if (!expDt) continue;
    const diff = calendarDayDiff(expDt, now);
    if (diff >= -2 && diff <= 6) {
      const key = `renewal-${member.id}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        pushBucketed({
          id: key,
          kind: 'renewal',
          client: member,
          dueDateIso: expDt.toISOString(),
          dueLabel: diff <= 0 ? 'Expires Today' : `Expires in ${diff}d`,
          daysDiff: diff,
          title: member.name || 'Member',
          subtitle: `${member.packageType || 'Membership'} · #${member.memberId || member.barcode || member.id}`,
          priorityScore: 85 - Math.max(0, diff) * 5,
        });
      }
    }
  }

  const sortByUrgency = (a: SalesAgendaItem, b: SalesAgendaItem) =>
    a.daysDiff - b.daysDiff || b.priorityScore - a.priorityScore;

  overdue.sort(sortByUrgency);
  today.sort(sortByUrgency);
  tomorrow.sort(sortByUrgency);
  upcoming5d.sort(sortByUrgency);

  return {
    overdue,
    today,
    tomorrow,
    upcoming5d,
    totalCount: overdue.length + today.length + tomorrow.length + upcoming5d.length,
  };
}

export interface MoMKpiSummary {
  thisMonthLabel: string;
  lastMonthLabel: string;
  revenueThisMonthLe: number;
  revenueLastMonthLe: number;
  revenueDeltaPct: number;
  dealsThisMonth: number;
  dealsLastMonth: number;
  dealsDeltaPct: number;
  leadsThisMonth: number;
  leadsLastMonth: number;
  leadsDeltaPct: number;
  winRateThisMonthPct: number;
  winRateLastMonthPct: number;
  winRateDeltaPts: number;
  avgActivityPerLead: number;
}

export interface ProbabilityBandRow {
  band: string;
  count: number;
  estimatedValueLe: number;
  color: string;
}

export interface OwnerHeatmapCell {
  monthKey: string;
  leadsCount: number;
  convertedCount: number;
  revenueLe: number;
}

export interface OwnerHeatmapRow {
  repId: string;
  repName: string;
  totalLeads: number;
  totalConverted: number;
  cells: OwnerHeatmapCell[];
}

export interface OwnerHeatmapData {
  months: Array<{ key: string; label: string }>;
  rows: OwnerHeatmapRow[];
  maxLeads: number;
  maxConverted: number;
}

export interface SourceHeatmapCell {
  monthKey: string;
  count: number;
}

export interface SourceHeatmapRow {
  source: string;
  total: number;
  cells: SourceHeatmapCell[];
}

export interface SourceHeatmapData {
  months: Array<{ key: string; label: string }>;
  rows: SourceHeatmapRow[];
  maxCount: number;
}

export interface IndividualTargetRow {
  repId: string;
  repName: string;
  actualLe: number;
  targetLe: number;
  pct: number;
  remainingLe: number;
}

function getMonthKeyAndLabel(dt: Date): { key: string; label: string } {
  const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
  const mon = MONTH_SHORT_NAMES[dt.getMonth()] || 'Mon';
  return { key, label: `${mon} ${dt.getFullYear()}` };
}

function computeDeltaPct(current: number, prev: number): number {
  if (prev <= 0) return current > 0 ? 100 : 0;
  return Math.round(((current - prev) / prev) * 1000) / 10;
}

export function computeMoMKpiDeltas(
  scopedLeads: Client[],
  payments: Payment[],
  repUser?: User | null,
  now = new Date()
): MoMKpiSummary {
  const thisMonthDt = new Date(now.getFullYear(), now.getMonth(), 1);
  const lastMonthDt = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const { key: thisKey, label: thisMonthLabel } = getMonthKeyAndLabel(thisMonthDt);
  const { key: lastKey, label: lastMonthLabel } = getMonthKeyAndLabel(lastMonthDt);

  let revenueThisMonthLe = 0;
  let revenueLastMonthLe = 0;
  let dealsThisMonth = 0;
  let dealsLastMonth = 0;

  for (const p of payments || []) {
    if (!p || p.deleted_at || p.status === 'refunded' || p.status === 'failed') continue;
    if (repUser && !doesPaymentMatchRep(p, repUser)) continue;
    const dt = toValidDate(p.date || p.created_at);
    if (!dt) continue;
    const mKey = getLocalDayKey(dt).slice(0, 7);
    const collected = getEffectivePaymentCollected(p);
    if (mKey === thisKey) {
      revenueThisMonthLe += collected;
      dealsThisMonth += 1;
    } else if (mKey === lastKey) {
      revenueLastMonthLe += collected;
      dealsLastMonth += 1;
    }
  }

  let leadsThisMonth = 0;
  let leadsLastMonth = 0;
  let convThisMonth = 0;
  let convLastMonth = 0;
  let activitySumThisMonth = 0;

  for (const lead of scopedLeads || []) {
    if (!lead || lead.isDeleted) continue;
    if (repUser && !doesRecordMatchRep(lead, repUser)) continue;

    const cDt = toValidDate(lead.createdAt || lead.transferredAt || lead.startDate);
    const cKey = cDt ? getLocalDayKey(cDt).slice(0, 7) : '';

    if (cKey === thisKey) {
      leadsThisMonth += 1;
      const interactionsLen = Array.isArray(lead.interactions) ? lead.interactions.length : 0;
      const commentsLen = Array.isArray(lead.comments) ? lead.comments.length : 0;
      activitySumThisMonth += interactionsLen + commentsLen;
    } else if (cKey === lastKey) {
      leadsLastMonth += 1;
    }

    if (isConvertedLead(lead)) {
      const vDt = toValidDate(
        (lead as any).convertedAt || lead.startDate || lead.createdAt || lead.updatedAt
      );
      const vKey = vDt ? getLocalDayKey(vDt).slice(0, 7) : '';
      if (vKey === thisKey) convThisMonth += 1;
      else if (vKey === lastKey) convLastMonth += 1;
    }
  }

  // Cap cohort win rate at 100% (conversions can include leads created in prior months).
  const winRateThisMonthPct =
    leadsThisMonth > 0 ? Math.min(100, Math.round((convThisMonth / leadsThisMonth) * 1000) / 10) : 0;
  const winRateLastMonthPct =
    leadsLastMonth > 0 ? Math.min(100, Math.round((convLastMonth / leadsLastMonth) * 1000) / 10) : 0;

  return {
    thisMonthLabel,
    lastMonthLabel,
    revenueThisMonthLe: Math.round(revenueThisMonthLe),
    revenueLastMonthLe: Math.round(revenueLastMonthLe),
    revenueDeltaPct: computeDeltaPct(revenueThisMonthLe, revenueLastMonthLe),
    dealsThisMonth,
    dealsLastMonth,
    dealsDeltaPct: computeDeltaPct(dealsThisMonth, dealsLastMonth),
    leadsThisMonth,
    leadsLastMonth,
    leadsDeltaPct: computeDeltaPct(leadsThisMonth, leadsLastMonth),
    winRateThisMonthPct,
    winRateLastMonthPct,
    winRateDeltaPts: Math.round((winRateThisMonthPct - winRateLastMonthPct) * 10) / 10,
    avgActivityPerLead:
      leadsThisMonth > 0 ? Math.round((activitySumThisMonth / leadsThisMonth) * 10) / 10 : 0,
  };
}

export function computePipelineProbabilityHistogram(
  scopedLeads: Client[],
  avgDealLe = 6500,
  now = new Date()
): ProbabilityBandRow[] {
  const assumedDeal = avgDealLe > 0 ? avgDealLe : 6500;
  const bands: Array<{
    band: string;
    min: number;
    max: number;
    color: string;
    count: number;
  }> = [
    { band: '10–29%', min: 0, max: 29, color: '#64748b', count: 0 },
    { band: '30–49%', min: 30, max: 49, color: '#3b82f6', count: 0 },
    { band: '50–69%', min: 50, max: 69, color: '#f59e0b', count: 0 },
    { band: '70–84%', min: 70, max: 84, color: '#06b6d4', count: 0 },
    { band: '85–99%', min: 85, max: 100, color: '#10b981', count: 0 },
  ];

  for (const lead of scopedLeads || []) {
    if (!lead || lead.isDeleted || isConvertedLead(lead) || isOutOfSelectionLead(lead)) {
      continue;
    }
    const { score } = scoreLeadCloseProbability(lead, now);
    for (const b of bands) {
      if (score >= b.min && score <= b.max) {
        b.count += 1;
        break;
      }
    }
  }

  return bands.map((b) => ({
    band: b.band,
    count: b.count,
    estimatedValueLe: Math.round(b.count * assumedDeal),
    color: b.color,
  }));
}

export function computeMonthlyOwnerHeatmap(
  allLeads: Client[],
  payments: Payment[],
  users: User[],
  months = 4,
  now = new Date()
): OwnerHeatmapData {
  const mCount = Math.max(1, Math.min(12, Math.floor(months)));
  const monthList: Array<{ key: string; label: string }> = [];
  const monthKeysSet = new Set<string>();

  for (let offset = mCount - 1; offset >= 0; offset -= 1) {
    const dt = new Date(now.getFullYear(), now.getMonth() - offset, 1);
    const { key, label } = getMonthKeyAndLabel(dt);
    monthList.push({ key, label });
    monthKeysSet.add(key);
  }

  const activeReps = (users || []).filter(
    (u) =>
      isAssignableSalesUser(u) &&
      u.status !== 'nonworking' &&
      !u.excludeFromSalesLeaderboard
  );

  let maxLeads = 0;
  let maxConverted = 0;

  const rows: OwnerHeatmapRow[] = activeReps.map((rep) => {
    const cellMap = new Map<string, OwnerHeatmapCell>();
    for (const m of monthList) {
      cellMap.set(m.key, {
        monthKey: m.key,
        leadsCount: 0,
        convertedCount: 0,
        revenueLe: 0,
      });
    }

    let totalLeads = 0;
    let totalConverted = 0;

    for (const lead of allLeads || []) {
      if (!lead || lead.isDeleted || !doesRecordMatchRep(lead, rep)) continue;
      const cDt = toValidDate(lead.createdAt || lead.transferredAt || lead.startDate);
      if (cDt) {
        const key = getLocalDayKey(cDt).slice(0, 7);
        const cell = cellMap.get(key);
        if (cell) {
          cell.leadsCount += 1;
          totalLeads += 1;
        }
      }
      if (isConvertedLead(lead)) {
        const vDt = toValidDate(
          (lead as any).convertedAt || lead.startDate || lead.createdAt || lead.updatedAt
        );
        if (vDt) {
          const vKey = getLocalDayKey(vDt).slice(0, 7);
          const cell = cellMap.get(vKey);
          if (cell) {
            cell.convertedCount += 1;
            totalConverted += 1;
          }
        }
      }
    }

    for (const p of payments || []) {
      if (!p || p.deleted_at || p.status === 'refunded' || p.status === 'failed') continue;
      if (!doesPaymentMatchRep(p, rep)) continue;
      const pDt = toValidDate(p.date || p.created_at);
      if (!pDt) continue;
      const pKey = getLocalDayKey(pDt).slice(0, 7);
      if (!monthKeysSet.has(pKey)) continue;
      const cell = cellMap.get(pKey);
      if (cell) {
        cell.revenueLe += getEffectivePaymentCollected(p);
      }
    }

    const cells = monthList.map((m) => {
      const c = cellMap.get(m.key)!;
      if (c.leadsCount > maxLeads) maxLeads = c.leadsCount;
      if (c.convertedCount > maxConverted) maxConverted = c.convertedCount;
      return {
        ...c,
        revenueLe: Math.round(c.revenueLe),
      };
    });

    return {
      repId: rep.id,
      repName: rep.name || rep.email || 'Rep',
      totalLeads,
      totalConverted,
      cells,
    };
  });

  rows.sort((a, b) => b.totalConverted - a.totalConverted || b.totalLeads - a.totalLeads);

  return {
    months: monthList,
    rows,
    maxLeads,
    maxConverted,
  };
}

export function computeMonthlySourceHeatmap(
  scopedLeads: Client[],
  months = 4,
  now = new Date()
): SourceHeatmapData {
  const mCount = Math.max(1, Math.min(12, Math.floor(months)));
  const monthList: Array<{ key: string; label: string }> = [];
  const monthKeysSet = new Set<string>();

  for (let offset = mCount - 1; offset >= 0; offset -= 1) {
    const dt = new Date(now.getFullYear(), now.getMonth() - offset, 1);
    const { key, label } = getMonthKeyAndLabel(dt);
    monthList.push({ key, label });
    monthKeysSet.add(key);
  }

  const bySource = new Map<string, Map<string, number>>();
  const sourceTotals = new Map<string, number>();

  for (const lead of scopedLeads || []) {
    if (!lead || lead.isDeleted) continue;
    const cDt = toValidDate(lead.createdAt || lead.transferredAt || lead.startDate);
    if (!cDt) continue;
    const key = getLocalDayKey(cDt).slice(0, 7);
    if (!monthKeysSet.has(key)) continue;

    const src = normalizeSourceLabel(lead.source, lead.comeFromType);
    if (!bySource.has(src)) {
      bySource.set(src, new Map<string, number>());
    }
    const inner = bySource.get(src)!;
    inner.set(key, (inner.get(key) || 0) + 1);
    sourceTotals.set(src, (sourceTotals.get(src) || 0) + 1);
  }

  const topSources = Array.from(sourceTotals.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8);

  let maxCount = 0;
  const rows: SourceHeatmapRow[] = topSources.map(([source, total]) => {
    const inner = bySource.get(source) || new Map<string, number>();
    const cells = monthList.map((m) => {
      const count = inner.get(m.key) || 0;
      if (count > maxCount) maxCount = count;
      return { monthKey: m.key, count };
    });
    return { source, total, cells };
  });

  return {
    months: monthList,
    rows,
    maxCount,
  };
}

export function computeIndividualTargetTrackers(
  payments: Payment[],
  users: User[],
  userTargets: UserSalesTarget[],
  defaultTargetLe = 250_000,
  now = new Date()
): IndividualTargetRow[] {
  const monthKey = getLocalDayKey(now).slice(0, 7);
  const activeReps = (users || []).filter(
    (u) =>
      isAssignableSalesUser(u) &&
      u.status !== 'nonworking' &&
      !u.excludeFromSalesLeaderboard
  );

  const monthTargets = (userTargets || []).filter(
    (t) => t.month === monthKey || t.month_year === monthKey
  );

  const rows: IndividualTargetRow[] = activeReps.map((rep) => {
    const targetRec = monthTargets.find(
      (t) => t.userId === rep.id || t.sales_rep_id === rep.id
    );
    const targetLe = Math.max(1, Number(targetRec?.targetAmount) || defaultTargetLe || 250_000);

    let actualLe = 0;
    for (const p of payments || []) {
      if (!p || p.deleted_at || p.status === 'refunded' || p.status === 'failed') continue;
      if (!doesPaymentMatchRep(p, rep)) continue;
      const dt = toValidDate(p.date || p.created_at);
      if (!dt || !getLocalDayKey(dt).startsWith(monthKey)) continue;
      actualLe += getEffectivePaymentCollected(p);
    }

    const roundedActual = Math.round(actualLe);
    return {
      repId: rep.id,
      repName: rep.name || rep.email || 'Rep',
      actualLe: roundedActual,
      targetLe: Math.round(targetLe),
      pct: Math.round((roundedActual / targetLe) * 100),
      remainingLe: Math.max(0, Math.round(targetLe - roundedActual)),
    };
  });

  return rows.sort((a, b) => b.actualLe - a.actualLe);
}
