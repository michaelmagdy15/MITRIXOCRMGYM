import type { Client, Payment, User } from '../types';
import { isClientBlacklisted } from './blacklist';
import { toValidDate } from './dateUtils';
import { getEffectivePaymentCollected } from './pricing';

export type SalesBucketId =
  | 'fresh'
  | 'walkin'
  | 'rotated'
  | 'assigned_by_manager'
  | 'following'
  | 'no_answer'
  | 'expired_members'
  | 'out_of_selection'
  | 'converted';

export interface SalesBucketMeta {
  id: SalesBucketId;
  label: string;
  shortLabel: string;
  description: string;
}

export const SALES_BUCKET_META: SalesBucketMeta[] = [
  { id: 'fresh', label: 'New Guests', shortLabel: 'New', description: 'New guests (RedGITS Guest Members) not called yet' },
  { id: 'walkin', label: 'Walk-In Guests', shortLabel: 'Walk-In', description: 'Gym floor walk-ins and QR visits' },
  { id: 'rotated', label: 'Rotated', shortLabel: 'Rotated', description: 'Leads rotated from another sales rep' },
  { id: 'assigned_by_manager', label: 'Assigned by Manager', shortLabel: 'Assigned', description: 'Leads explicitly assigned by management' },
  { id: 'following', label: 'Follow Up', shortLabel: 'Follow Up', description: 'Answered leads with scheduled callbacks/trials' },
  { id: 'no_answer', label: 'No Answer', shortLabel: 'No Answer', description: 'Unanswered calls needing another attempt' },
  { id: 'expired_members', label: 'Expired Members', shortLabel: 'Expired', description: 'Expired members ready for win-back & renewal calls' },
  { id: 'out_of_selection', label: 'Archived / DNC', shortLabel: 'Archived', description: 'Disqualified, out-of-area, wrong-fit, or not-interested leads' },
  { id: 'converted', label: 'Became Members', shortLabel: 'Joined', description: 'Guests who subscribed and became paying members' },
];

function getLocalDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isExpiredMemberForSales(lead: Partial<Client>): boolean {
  if (!lead || lead.isDeleted) return false;
  if (isClientBlacklisted(lead)) return false;
  if ((lead as any).outOfSelection === true) return false;
  return String(lead.status || '').trim().toLowerCase() === 'expired';
}

const NON_CONVERTED_PACKAGE_TYPES = new Set([
  '',
  'none',
  'prospect',
  'lead',
  'guest',
  'unassigned',
  'n/a',
  '-',
  '—',
]);

export function isConvertedLead(lead: Partial<Client>): boolean {
  if (!lead) return false;
  const stageLower = String(lead.stage || '').trim().toLowerCase();
  if (stageLower === 'converted' || stageLower === 'won') return true;
  const statusLower = String(lead.status || '').trim().toLowerCase();
  if (statusLower === 'active' || statusLower === 'nearly expired' || statusLower === 'nearly_expired' || statusLower === 'hold') {
    return true;
  }
  const hasPaidPackage =
    Array.isArray(lead.packages) &&
    lead.packages.some((pkg: any) => {
      if (!pkg) return false;
      const pkgName = String(pkg.packageType || pkg.name || pkg.title || '').trim().toLowerCase();
      return pkgName ? !NON_CONVERTED_PACKAGE_TYPES.has(pkgName) : true;
    });
  if (hasPaidPackage) return true;
  if (statusLower === 'lead') return false;
  const pkgTypeLower = String(lead.packageType || '').trim().toLowerCase();
  if (!NON_CONVERTED_PACKAGE_TYPES.has(pkgTypeLower)) return true;
  return false;
}

export function isCalledToday(lead: Partial<Client>, now = new Date()): boolean {
  const todayKey = getLocalDayKey(now);
  const candidates: unknown[] = [
    (lead as any).lastCalledAt,
    lead.lastCallDate,
    lead.lastCall?.date,
    lead.lastContactDate,
  ];

  for (const cand of candidates) {
    const dt = toValidDate(cand);
    if (dt && getLocalDayKey(dt) === todayKey) {
      return true;
    }
  }

  if (Array.isArray(lead.interactions)) {
    for (const inter of lead.interactions) {
      if (inter?.type === 'Call') {
        const dt = toValidDate(inter.date);
        if (dt && getLocalDayKey(dt) === todayKey) {
          return true;
        }
      }
    }
  }

  return false;
}

export function getLatestLeadNote(lead: Partial<Client>): {
  text: string;
  date?: string;
  author?: string;
} | null {
  if (!lead) return null;
  const inlineLastNote = String((lead as any).lastNote || '').trim();
  if (inlineLastNote) {
    return {
      text: inlineLastNote,
      date: (lead as any).lastCalledAt || lead.lastContactDate,
      author: lead.lastCallBy || lead.salesName,
    };
  }

  if (lead.lastCall?.text && lead.lastCall.text.trim()) {
    return {
      text: lead.lastCall.text.trim(),
      date: lead.lastCall.date,
      author: lead.lastCall.author,
    };
  }

  if (lead.lastComment?.text && lead.lastComment.text.trim()) {
    return {
      text: lead.lastComment.text.trim(),
      date: lead.lastComment.date,
      author: lead.lastComment.author,
    };
  }

  if (String(lead.lastCallText || '').trim()) {
    return {
      text: String(lead.lastCallText).trim(),
      date: lead.lastCallDate,
      author: lead.lastCallBy,
    };
  }

  const combined: Array<{ text: string; date?: string; author?: string; ts: number }> = [];

  if (Array.isArray(lead.comments)) {
    for (const c of lead.comments) {
      const txt = String(c?.text || '').trim();
      if (!txt) continue;
      combined.push({
        text: txt,
        date: c.date,
        author: c.author,
        ts: toValidDate(c.date)?.getTime() || 0,
      });
    }
  }

  if (Array.isArray(lead.interactions)) {
    for (const inter of lead.interactions) {
      const txt = String(inter?.notes || '').trim();
      if (!txt) continue;
      combined.push({
        text: txt,
        date: inter.date,
        author: inter.outcome,
        ts: toValidDate(inter.date)?.getTime() || 0,
      });
    }
  }

  if (combined.length > 0) {
    combined.sort((a, b) => b.ts - a.ts);
    const top = combined[0];
    if (top) {
      return { text: top.text, date: top.date, author: top.author };
    }
  }

  if (String((lead as any).notes || '').trim()) {
    return { text: String((lead as any).notes).trim() };
  }
  if (String(lead.frontDeskNote || '').trim()) {
    return { text: String(lead.frontDeskNote).trim() };
  }
  if (String(lead.legacyNotes || '').trim()) {
    return { text: String(lead.legacyNotes).trim() };
  }

  return null;
}

export function isOutOfSelectionLead(lead: Partial<Client>): boolean {
  if (!lead || isConvertedLead(lead)) return false;
  if ((lead as any).outOfSelection === true) return true;
  const stageStr = String(lead.stage || '').trim().toLowerCase();
  if (stageStr === 'lost' || stageStr === 'out of selection') return true;
  const interestStr = String(lead.interest || '').trim().toLowerCase();
  if (interestStr === 'not interested') return true;
  const catStr = String(lead.category || '').trim().toLowerCase();
  if (
    [
      'out of area zone',
      'social class',
      'price',
      'ladies only',
      'morning session',
    ].includes(catStr)
  ) {
    return true;
  }
  if (Array.isArray(lead.interactions) && lead.interactions.length > 0) {
    const latest = [...lead.interactions].sort(
      (a, b) => (toValidDate(b.date)?.getTime() || 0) - (toValidDate(a.date)?.getTime() || 0)
    )[0];
    const outLower = String(latest?.outcome || '').trim().toLowerCase();
    if (outLower === 'rejected' || outLower === 'not interested' || outLower === 'out of selection') return true;
  }
  return false;
}

export function classifyLeadBuckets(
  lead: Partial<Client>,
  currentUserIdOrName?: string,
  managerIdsOrNames?: Set<string>,
  now = new Date()
): SalesBucketId[] {
  if (isClientBlacklisted(lead)) {
    return ['out_of_selection'];
  }
  if (isExpiredMemberForSales(lead)) {
    return ['expired_members'];
  }
  if (isConvertedLead(lead)) {
    return ['converted'];
  }
  if (isOutOfSelectionLead(lead)) {
    return ['out_of_selection'];
  }

  const buckets: SalesBucketId[] = [];
  const sourceStr = String(lead.source || '').trim().toLowerCase();
  const comeFromStr = String(lead.comeFromType || '').trim().toLowerCase();
  const stageStr = String(lead.stage || '').trim().toLowerCase();
  const categoryStr = String(lead.category || '').trim().toLowerCase();

  if (sourceStr === 'walk-in' || sourceStr === 'walk in' || comeFromStr === 'walk-in' || (lead as any).isWalkIn === true) {
    buckets.push('walkin');
  }

  const latestCallOutcome = Array.isArray(lead.interactions) && lead.interactions.length > 0
    ? String(
        [...lead.interactions]
          .sort((a, b) => (toValidDate(b.date)?.getTime() || 0) - (toValidDate(a.date)?.getTime() || 0))[0]?.outcome || ''
      ).toLowerCase()
    : String(lead.lastCall?.outcome || '').toLowerCase();

  const isNoAnswer =
    /no.?answer|not.?answered|\bna\b/.test(stageStr) ||
    /no.?answer|not.?answered/.test(categoryStr) ||
    /no.?answer|not.?answered/.test(latestCallOutcome);

  if (isNoAnswer) {
    buckets.push('no_answer');
  }

  const hasFollowUpDate = Boolean(
    toValidDate((lead as any).nextFollowUpDate) || toValidDate(lead.nextReminderDate)
  );
  const isFollowingStage = [
    'contacted',
    'follow-up',
    'follow up',
    'interested',
    'trial',
    'trial/visit',
    'negotiation',
    'qualified',
    'booked',
    'proposal',
  ].includes(stageStr);
  const isFollowingOutcome = ['interested', 'scheduled trial'].includes(latestCallOutcome);

  if (!isNoAnswer && (isFollowingStage || hasFollowUpDate || isFollowingOutcome)) {
    buckets.push('following');
  }

  const createdMs = toValidDate(lead.createdAt)?.getTime() || 0;
  const transferMs = toValidDate(lead.transferredAt || (lead as any).rotatedAt)?.getTime() || 0;
  const isRotated =
    Boolean((lead as any).transferredFrom) ||
    Boolean((lead as any).rotatedFrom) ||
    Boolean((lead as any).previousAssignee) ||
    (Boolean(lead.assignedTo) && createdMs > 0 && transferMs > 0 && transferMs - createdMs > 5 * 60 * 1000);

  if (isRotated) {
    buckets.push('rotated');
  }

  const assignedByRaw = String((lead as any).assignedBy || '').trim();
  const assignedByLower = assignedByRaw.toLowerCase();
  const selfLower = String(currentUserIdOrName || '').trim().toLowerCase();
  const managerMatch =
    Boolean(assignedByLower) &&
    assignedByLower !== 'system' &&
    (!selfLower || assignedByLower !== selfLower) &&
    (!managerIdsOrNames || managerIdsOrNames.size === 0 || managerIdsOrNames.has(assignedByRaw) || managerIdsOrNames.has(assignedByLower) || assignedByLower.length > 0);

  if (managerMatch && Boolean(lead.assignedTo)) {
    buckets.push('assigned_by_manager');
  }

  const daysSinceCreated =
    createdMs > 0 ? Math.floor((now.getTime() - createdMs) / (24 * 60 * 60 * 1000)) : 999;
  const hasPriorContact =
    isCalledToday(lead, now) ||
    Boolean(toValidDate(lead.lastContactDate || (lead as any).lastCalledAt)) ||
    (Array.isArray(lead.interactions) && lead.interactions.length > 0);

  if (
    !isNoAnswer &&
    (stageStr === '' || stageStr === 'new') &&
    (daysSinceCreated <= 30 || (!hasPriorContact && daysSinceCreated <= 60))
  ) {
    buckets.push('fresh');
  } else if (!isNoAnswer && daysSinceCreated <= 7 && !buckets.includes('following')) {
    buckets.push('fresh');
  }

  return buckets;
}

export interface SalesRepStats {
  callsToday: number;
  dailyCallTarget: number;
  conversionsThisMonth: number;
  conversionRatePct: number;
  followUpsDueToday: number;
  freshCount: number;
  noAnswerCount: number;
  revenueThisMonth: number;
  bucketCounts: Record<SalesBucketId, number>;
  last7DaysTrend: Array<{ day: string; dateKey: string; calls: number; conversions: number }>;
}

export function computeSalesRepStats(
  scopedLeads: Client[],
  payments: Payment[],
  repUser?: User | null,
  managerIdsOrNames?: Set<string>,
  now = new Date()
): SalesRepStats {
  const todayKey = getLocalDayKey(now);
  const monthPrefix = todayKey.slice(0, 7);

  const bucketCounts: Record<SalesBucketId, number> = {
    fresh: 0,
    walkin: 0,
    rotated: 0,
    assigned_by_manager: 0,
    following: 0,
    no_answer: 0,
    expired_members: 0,
    out_of_selection: 0,
    converted: 0,
  };

  let callsToday = 0;
  let conversionsThisMonth = 0;
  let followUpsDueToday = 0;

  const dayTrendMap = new Map<string, { day: string; dateKey: string; calls: number; conversions: number }>();
  for (let offset = 6; offset >= 0; offset -= 1) {
    const dt = new Date(now.getTime() - offset * 24 * 60 * 60 * 1000);
    const key = getLocalDayKey(dt);
    const label = dt.toLocaleDateString('en-US', { weekday: 'short' });
    dayTrendMap.set(key, { day: label, dateKey: key, calls: 0, conversions: 0 });
  }

  let leadsCreatedThisMonth = 0;
  for (const lead of scopedLeads) {
    if (lead.isDeleted) continue;
    const cDt = toValidDate(lead.createdAt || (lead as any).created_at);
    if (cDt && getLocalDayKey(cDt).startsWith(monthPrefix)) {
      leadsCreatedThisMonth += 1;
    }

    const leadBuckets = classifyLeadBuckets(lead, repUser?.name || repUser?.id, managerIdsOrNames, now);
    for (const b of leadBuckets) {
      bucketCounts[b] += 1;
    }

    if (isCalledToday(lead, now)) {
      callsToday += 1;
      const todayPoint = dayTrendMap.get(todayKey);
      if (todayPoint) todayPoint.calls += 1;
    } else if (Array.isArray(lead.interactions)) {
      for (const inter of lead.interactions) {
        if (inter?.type === 'Call') {
          const idt = toValidDate(inter.date);
          if (idt) {
            const k = getLocalDayKey(idt);
            const pt = dayTrendMap.get(k);
            if (pt) pt.calls += 1;
          }
        }
      }
    }

    const followDt = toValidDate((lead as any).nextFollowUpDate || lead.nextReminderDate);
    if (followDt && !isConvertedLead(lead) && getLocalDayKey(followDt) <= todayKey) {
      followUpsDueToday += 1;
    }

    if (!isExpiredMemberForSales(lead) && isConvertedLead(lead)) {
      const convDt = toValidDate((lead as any).convertedAt || lead.startDate || lead.updatedAt || lead.createdAt);
      if (convDt) {
        const convKey = getLocalDayKey(convDt);
        if (convKey.startsWith(monthPrefix)) {
          conversionsThisMonth += 1;
        }
        const pt = dayTrendMap.get(convKey);
        if (pt) pt.conversions += 1;
      }
    }
  }

  // Month-scoped conversion rate (capped at 100% when conversions come from earlier-month cohorts).
  const conversionRatePct =
    leadsCreatedThisMonth > 0
      ? Math.min(100, Math.round((conversionsThisMonth / leadsCreatedThisMonth) * 100))
      : 0;

  let revenueThisMonth = 0;
  const repId = repUser?.id || '';
  const repNameLower = String(repUser?.name || '').trim().toLowerCase();

  for (const p of payments) {
    if (!p || p.deleted_at || p.status === 'refunded' || p.status === 'failed') continue;
    const pDt = toValidDate(p.date || p.created_at);
    if (!pDt || !getLocalDayKey(pDt).startsWith(monthPrefix)) continue;

    if (repUser) {
      const matchesRep =
        (repId && p.sales_rep_id === repId) ||
        (repNameLower && String(p.salesName || '').trim().toLowerCase() === repNameLower);
      if (!matchesRep) continue;
    }

    revenueThisMonth += getEffectivePaymentCollected(p);
  }

  return {
    callsToday,
    dailyCallTarget: 45,
    conversionsThisMonth,
    conversionRatePct,
    followUpsDueToday,
    freshCount: bucketCounts.fresh,
    noAnswerCount: bucketCounts.no_answer,
    revenueThisMonth,
    bucketCounts,
    last7DaysTrend: Array.from(dayTrendMap.values()),
  };
}
