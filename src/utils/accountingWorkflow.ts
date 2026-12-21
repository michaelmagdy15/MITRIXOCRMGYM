import type { Attendance, Client, Coach, Package, Payment, User } from '../types';
import { getEffectivePaymentCollected } from './pricing';
import { isPersonalTrainingPackage } from './membershipRules';

export function getPaymentIssueDate(payment: Partial<Payment> | null | undefined): string {
  if (!payment) return '';
  return String(payment.issueDate || payment.created_at || payment.date || '').trim();
}

export function getPaymentIssueYmd(payment: Partial<Payment> | null | undefined): string {
  return getPaymentIssueDate(payment).slice(0, 10);
}

export function getPaymentDateYmd(payment: Partial<Payment> | null | undefined): string {
  return String(payment?.date || payment?.created_at || '').slice(0, 10);
}

export function getOfficialPackagePrice(payment: Partial<Payment>, packages: Package[] = []): number {
  const rawName = String(payment.packageType || '').trim().toLowerCase();
  const match = packages.find((p) => String(p.name || '').trim().toLowerCase() === rawName);
  if (match && Number.isFinite(Number(match.price))) {
    return Number(match.price);
  }
  return Number(payment.originalAmount ?? payment.amount ?? 0);
}

export function hasPaymentDiscount(payment: Partial<Payment>): boolean {
  if (payment.isComplimentary) return true;
  if (Number(payment.discountValue || 0) > 0) return true;
  if (payment.originalAmount && Number(payment.amount ?? 0) < Number(payment.originalAmount) - 0.5) {
    return true;
  }
  return false;
}

export function isPaymentComplimentaryZero(payment: Partial<Payment>): boolean {
  if (payment.isComplimentary) return true;
  if (payment.discountType === 'percentage' && Number(payment.discountValue) >= 100) return true;
  return Number(payment.amount ?? 0) <= 0 && Number(payment.amount_paid ?? 0) <= 0;
}

export function canAccountingConfirmPayment(payment: Partial<Payment>): {
  allowed: boolean;
  reason?: string;
} {
  if (!hasPaymentDiscount(payment)) return { allowed: true };
  if (payment.discountApprovalStatus === 'pending_gm') {
    return {
      allowed: false,
      reason: 'Discounted/Complimentary contract requires GM approval before Accounting confirmation.',
    };
  }
  if (payment.discountApprovalStatus === 'rejected') {
    return {
      allowed: false,
      reason: 'Discount was rejected by GM and cannot be confirmed.',
    };
  }
  return { allowed: true };
}

export interface SalesRepProductionSummaryRow {
  repKey: string;
  repName: string;
  contractCount: number;
  ptCount: number;
  sgfOrOutsiderCount: number;
  complimentaryCount: number;
  confirmedCount: number;
  pendingConfirmCount: number;
  cashCollected: number;
  cardCollected: number;
  instapayCollected: number;
  otherCollected: number;
  totalCollected: number;
}

export interface CoachProductionSummaryRow {
  coachName: string;
  packageCount: number;
  totalCollected: number;
  confirmedCount: number;
}

export interface SalesProductionReport {
  totalCollected: number;
  totalContracts: number;
  complimentaryCount: number;
  salesRepRows: SalesRepProductionSummaryRow[];
  coachRows: CoachProductionSummaryRow[];
  contractRows: Payment[];
}

export function buildSalesRepProductionRows(
  payments: Payment[],
  users: User[],
  _packages: Package[],
  periodType: 'month' | 'year',
  periodValue: string,
  dateBasis: 'issue' | 'payment' = 'issue',
  filters?: { repNameOrId?: string; coachName?: string; branch?: string }
): SalesProductionReport {
  const repMap = new Map<string, SalesRepProductionSummaryRow>();
  const coachMap = new Map<string, CoachProductionSummaryRow>();
  const userById = new Map(users.map((u) => [u.id, u.name || u.email]));

  let totalCollected = 0;
  let totalContracts = 0;
  let complimentaryCount = 0;
  const contractRows: Payment[] = [];

  for (const p of payments) {
    if ((p as any).deleted_at || p.status === 'refunded' || p.status === 'failed') continue;
    if (filters?.branch && filters.branch !== 'ALL' && p.branch && p.branch !== filters.branch) continue;

    const targetDate = dateBasis === 'issue' ? getPaymentIssueYmd(p) : getPaymentDateYmd(p);
    if (!targetDate) continue;
    if (periodType === 'month' && !targetDate.startsWith(periodValue)) continue;
    if (periodType === 'year' && !targetDate.startsWith(periodValue.slice(0, 4))) continue;

    const repNameResolved =
      (p.salesName && p.salesName.trim()) ||
      (p.sales_rep_id && userById.get(p.sales_rep_id)) ||
      (p as any).recordedByName ||
      'Unassigned';
    const repKey = p.sales_rep_id || repNameResolved.toLowerCase();

    if (
      filters?.repNameOrId &&
      filters.repNameOrId !== 'ALL' &&
      repKey !== filters.repNameOrId &&
      repNameResolved.toLowerCase() !== filters.repNameOrId.toLowerCase()
    ) {
      continue;
    }

    const coachNameResolved = (p.coachName || p.coach_name || '').trim();
    if (
      filters?.coachName &&
      filters.coachName !== 'ALL' &&
      coachNameResolved.toLowerCase() !== filters.coachName.toLowerCase()
    ) {
      continue;
    }

    contractRows.push(p);
    totalContracts += 1;

    const isComp = isPaymentComplimentaryZero(p);
    const collected = isComp ? 0 : getEffectivePaymentCollected(p);
    if (isComp) complimentaryCount += 1;
    totalCollected += collected;

    const existingRep = repMap.get(repKey) || {
      repKey,
      repName: repNameResolved,
      contractCount: 0,
      ptCount: 0,
      sgfOrOutsiderCount: 0,
      complimentaryCount: 0,
      confirmedCount: 0,
      pendingConfirmCount: 0,
      cashCollected: 0,
      cardCollected: 0,
      instapayCollected: 0,
      otherCollected: 0,
      totalCollected: 0,
    };

    existingRep.contractCount += 1;
    if (isPersonalTrainingPackage({ name: p.packageType })) existingRep.ptCount += 1;
    if (/^(Q|O)\d+/i.test(String(p.memberId || '').replace(/^#/, '')) || /sgf|mma/i.test(String(p.packageType || ''))) {
      existingRep.sgfOrOutsiderCount += 1;
    }
    if (isComp) existingRep.complimentaryCount += 1;
    if (p.accountingConfirmed) existingRep.confirmedCount += 1;
    else existingRep.pendingConfirmCount += 1;

    existingRep.totalCollected += collected;
    if (!isComp && collected > 0) {
      if (Array.isArray(p.paymentTenders) && p.paymentTenders.length > 0) {
        for (const t of p.paymentTenders) {
          const amt = Number(t.amount || 0);
          if (amt <= 0) continue;
          if (t.method === 'Cash') existingRep.cashCollected += amt;
          else if (t.method === 'Credit Card') existingRep.cardCollected += amt;
          else if (t.method === 'Instapay') existingRep.instapayCollected += amt;
          else existingRep.otherCollected += amt;
        }
      } else {
        if (p.method === 'Cash') existingRep.cashCollected += collected;
        else if (p.method === 'Credit Card') existingRep.cardCollected += collected;
        else if (p.method === 'Instapay') existingRep.instapayCollected += collected;
        else existingRep.otherCollected += collected;
      }
    }
    repMap.set(repKey, existingRep);

    if (coachNameResolved) {
      const cEntry = coachMap.get(coachNameResolved) || {
        coachName: coachNameResolved,
        packageCount: 0,
        totalCollected: 0,
        confirmedCount: 0,
      };
      cEntry.packageCount += 1;
      cEntry.totalCollected += collected;
      if (p.accountingConfirmed) cEntry.confirmedCount += 1;
      coachMap.set(coachNameResolved, cEntry);
    }
  }

  return {
    totalCollected,
    totalContracts,
    complimentaryCount,
    salesRepRows: Array.from(repMap.values()).sort((a, b) => b.totalCollected - a.totalCollected),
    coachRows: Array.from(coachMap.values()).sort((a, b) => b.totalCollected - a.totalCollected),
    contractRows: contractRows.sort((a, b) => getPaymentIssueDate(b).localeCompare(getPaymentIssueDate(a))),
  };
}

export interface PtSessionControlRow {
  clientId: string;
  memberCode: string;
  memberName: string;
  phone: string;
  packageName: string;
  coachName: string;
  paidAmount: number;
  sessionsTotal: number;
  sessionsUsed: number;
  sessionsRemaining: number;
  startDate: string;
  endDate: string;
  status: 'Active' | 'Expiring Soon' | 'Depleted' | 'Over-used' | 'Expired';
}

export function buildPtSessionControlRows(
  clients: Client[],
  _packages: Package[],
  now: Date = new Date()
): PtSessionControlRow[] {
  const rows: PtSessionControlRow[] = [];
  const in7DaysMs = now.getTime() + 7 * 86_400_000;

  for (const c of clients) {
    if (c.isDeleted) continue;
    const pkgs = Array.isArray(c.packages) ? c.packages : [];
    for (const cp of pkgs) {
      const total = Number(cp.sessionsTotal || 0);
      const isPtOrPack =
        total > 0 ||
        isPersonalTrainingPackage({ name: cp.packageName, hierarchy: (cp as any).hierarchy });
      if (!isPtOrPack) continue;

      const remaining = Number(cp.sessionsRemaining ?? 0);
      const used = Math.max(0, total - remaining);
      const endMs = cp.endDate ? new Date(cp.endDate).getTime() : NaN;

      let derivedStatus: PtSessionControlRow['status'] = 'Active';
      if (remaining < 0 || used > total) derivedStatus = 'Over-used';
      else if (total > 0 && remaining === 0) derivedStatus = 'Depleted';
      else if (!isNaN(endMs) && endMs < now.getTime()) derivedStatus = 'Expired';
      else if (!isNaN(endMs) && endMs <= in7DaysMs) derivedStatus = 'Expiring Soon';
      else if (cp.status === 'Expired') derivedStatus = 'Expired';

      rows.push({
        clientId: c.id,
        memberCode: String(c.memberId || c.barcode || c.id),
        memberName: c.name,
        phone: c.phone || '',
        packageName: cp.packageName,
        coachName: cp.coachName || c.assignedCoach || 'Unassigned',
        paidAmount: Number((cp as any).amount ?? (cp as any).pricePaid ?? 0),
        sessionsTotal: total,
        sessionsUsed: used,
        sessionsRemaining: remaining,
        startDate: String(cp.startDate || '').slice(0, 10),
        endDate: String(cp.endDate || '').slice(0, 10),
        status: derivedStatus,
      });
    }
  }

  return rows.sort((a, b) => a.memberName.localeCompare(b.memberName));
}

export interface ZoneClassAuditSession {
  bookingId: string;
  date: string;
  classTitle: string;
  zoneOrBranch: string;
  instructorName: string;
  attendeeCount: number;
  paidAttendeesCount: number;
  freeOrIncludedCount: number;
  attendeeSummary: string;
}

export interface ZoneInstructorSummaryRow {
  instructorName: string;
  classesDelivered: number;
  totalAttendees: number;
  paidAttendees: number;
  freeOrIncludedAttendees: number;
  sessions: ZoneClassAuditSession[];
}

export function buildZonesInstructorAuditRows(
  classBookings: any[],
  attendanceRecords: Attendance[],
  clients: Client[],
  _coaches: Coach[],
  month: string
): ZoneInstructorSummaryRow[] {
  const clientById = new Map(clients.map((c) => [c.id, c]));
  const byInstructor = new Map<string, ZoneInstructorSummaryRow>();

  const isBookingPaidExtra = (b: any, client?: Client): boolean => {
    if (typeof b.pricePaid === 'number' && b.pricePaid > 0) return true;
    if (b.isPaidClass === true || b.paymentStatus === 'paid') return true;
    if (b.isFreeTrial === true || b.isIncludedBenefit === true) return false;
    if (client && Array.isArray(client.packages)) {
      const hasPaidClassPkg = client.packages.some(
        (cp) =>
          !(cp as any).isWrongEntry &&
          String(cp.subscriptionType || '').toLowerCase() !== 'wrongentry' &&
          cp.status === 'Active' &&
          /(class|sgf|mma|pilates|ballet|gymnastic|zumba|drop)/i.test(String(cp.packageName || ''))
      );
      if (hasPaidClassPkg) return true;
    }
    return false;
  };

  // Group classBookings by (classId || title + date + instructor)
  const grouped = new Map<
    string,
    {
      date: string;
      classTitle: string;
      zoneOrBranch: string;
      instructorName: string;
      attendees: Map<string, { name: string; paid: boolean }>;
    }
  >();

  for (const b of classBookings || []) {
    const rawDate = String(b.classStartTime || b.date || b.bookedAt || b.createdAt || '').slice(0, 10);
    if (!rawDate.startsWith(month)) continue;
    const statusLower = String(b.status || '').toLowerCase();
    if (statusLower === 'cancelled' || statusLower === 'no show') continue;
    // Verified attendance or attended booking
    if (statusLower !== 'attended' && statusLower !== 'checked-in' && b.attended !== true) continue;

    const instructorName = String(b.coachName || b.instructorName || b.trainerName || 'External Instructor').trim();
    const classTitle = String(b.className || b.classTitle || b.packageName || 'Zone Class').trim();
    const key = `${b.classId || classTitle}__${rawDate}__${instructorName.toLowerCase()}`;
    const entry = grouped.get(key) || {
      date: rawDate,
      classTitle,
      zoneOrBranch: String(b.branch || b.zone || 'Main'),
      instructorName,
      attendees: new Map(),
    };
    const cid = String(b.clientId || b.id || '');
    const clientObj = b.clientId ? clientById.get(b.clientId) : undefined;
    const cname = String(b.clientName || clientObj?.name || cid || 'Attendee');
    if (cid) {
      entry.attendees.set(cid, { name: cname, paid: isBookingPaidExtra(b, clientObj) });
    }
    grouped.set(key, entry);
  }

  // Also include class attendance records directly scanned at gate/desk if not already captured
  for (const a of attendanceRecords || []) {
    const rawDate = String((a as any).timestamp || a.date || '').slice(0, 10);
    if (!rawDate.startsWith(month)) continue;
    const instructorName = String((a as any).coachName || (a as any).instructorName || '').trim();
    const classTitle = String((a as any).className || (a as any).zoneName || '').trim();
    if (!instructorName || !classTitle) continue;
    const key = `${(a as any).classId || classTitle}__${rawDate}__${instructorName.toLowerCase()}`;
    const entry = grouped.get(key) || {
      date: rawDate,
      classTitle,
      zoneOrBranch: String((a as any).branch || 'Main'),
      instructorName,
      attendees: new Map(),
    };
    const cid = String(a.clientId || '');
    const clientObj = cid ? clientById.get(cid) : undefined;
    if (cid && !entry.attendees.has(cid)) {
      entry.attendees.set(cid, {
        name: String((a as any).clientName || clientObj?.name || cid),
        paid: isBookingPaidExtra(a, clientObj),
      });
    }
    grouped.set(key, entry);
  }

  for (const [key, sess] of grouped.entries()) {
    const attendeeList = Array.from(sess.attendees.values());
    const paidCount = attendeeList.filter((x) => x.paid).length;
    const freeCount = attendeeList.length - paidCount;

    const instRow = byInstructor.get(sess.instructorName) || {
      instructorName: sess.instructorName,
      classesDelivered: 0,
      totalAttendees: 0,
      paidAttendees: 0,
      freeOrIncludedAttendees: 0,
      sessions: [],
    };
    instRow.classesDelivered += 1;
    instRow.totalAttendees += attendeeList.length;
    instRow.paidAttendees += paidCount;
    instRow.freeOrIncludedAttendees += freeCount;
    instRow.sessions.push({
      bookingId: key,
      date: sess.date,
      classTitle: sess.classTitle,
      zoneOrBranch: sess.zoneOrBranch,
      instructorName: sess.instructorName,
      attendeeCount: attendeeList.length,
      paidAttendeesCount: paidCount,
      freeOrIncludedCount: freeCount,
      attendeeSummary: attendeeList
        .map((x) => `${x.name} (${x.paid ? 'Paid' : 'Free/Included'})`)
        .join(', '),
    });
    byInstructor.set(sess.instructorName, instRow);
  }

  return Array.from(byInstructor.values()).sort((a, b) => b.classesDelivered - a.classesDelivered);
}
