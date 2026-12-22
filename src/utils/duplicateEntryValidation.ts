import { normalizeEgyptPhone } from './phoneUtils';

export type DuplicateEntityType = 'payment' | 'member' | 'lead' | 'booking' | 'class' | 'expense';
export type DuplicateSeverity = 'block' | 'warn';
export type PaymentDuplicateOverrideReason = 'installment' | 'correction' | 'second_package';

export interface DuplicateMatchItem {
  id: string;
  entityType: DuplicateEntityType;
  rule: string;
  severity: DuplicateSeverity;
  title: string;
  where: string;
  when: string;
  byWhom: string;
  details?: string;
  openTarget?: { tab: string; id: string };
}

export function normalizeEgyptPhoneIdentity(raw?: string | null): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  let d = digits;
  if (d.startsWith('0020')) d = d.slice(4);
  else if (d.startsWith('20') && d.length >= 12) d = d.slice(2);
  if (d.length === 10 && d.startsWith('1')) d = `0${d}`;
  // Fallback through existing phoneUtils normalizer if it produces an Egyptian mobile
  const fromUtil = normalizeEgyptPhone(raw || '');
  const utilDigits = String(fromUtil || '').replace(/\D/g, '');
  if (utilDigits.startsWith('20') && utilDigits.length === 12) return `0${utilDigits.slice(2)}`;
  if (utilDigits.length === 11 && utilDigits.startsWith('01')) return utilDigits;
  return d;
}

export function isExcludedDuplicatePayment(p: Record<string, any> | null | undefined): boolean {
  if (!p) return false;
  return Boolean(p.excludeFromTotals === true || p.isDuplicate === true);
}

export function isPlaceholderInstructorName(raw?: unknown): boolean {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return true;
  return (
    s === '-' ||
    s === '—' ||
    s === 'n/a' ||
    s === 'na' ||
    s === 'none' ||
    s === 'null' ||
    s === 'unknown' ||
    s === 'unassigned' ||
    s === 'unattributed' ||
    s === 'group class' ||
    s === 'group classes'
  );
}

function normText(v?: unknown): string {
  return String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function parseDateIso(raw?: unknown): string {
  const s = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const ms = Date.parse(s);
  if (Number.isFinite(ms)) return new Date(ms).toISOString().slice(0, 10);
  return '';
}

function diffDaysIso(a: string, b: string): number {
  const msA = Date.parse(`${a}T00:00:00Z`);
  const msB = Date.parse(`${b}T00:00:00Z`);
  if (!Number.isFinite(msA) || !Number.isFinite(msB)) return Infinity;
  return Math.abs(Math.round((msA - msB) / (24 * 60 * 60 * 1000)));
}

function parseTimeToMinutes(raw?: unknown): number | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  const m = s.match(/T(\d{1,2}):(\d{2})/) || s.match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(min) || h < 0 || h > 24 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

function rangesOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

// ── 1. Payments Duplicate Check ──
export interface PaymentDuplicateCandidate {
  excludeId?: string;
  clientId?: string;
  memberId?: string;
  clientName?: string;
  amount: number;
  date?: string;
  packageType?: string;
  instapayRef?: string;
  receiptSerial?: string;
  receiptNumber?: string;
}

export function checkDuplicatePayment(
  candidate: PaymentDuplicateCandidate,
  existingPayments: Array<Record<string, any>>
): DuplicateMatchItem[] {
  const matches: DuplicateMatchItem[] = [];
  const seen = new Set<string>();
  const candClientId = String(candidate.clientId || '').trim();
  const candMemberId = normText(candidate.memberId);
  const candAmount = Number(candidate.amount || 0);
  const candDate = parseDateIso(candidate.date) || new Date().toISOString().slice(0, 10);
  const candPkg = normText(candidate.packageType);
  const candRefs = [candidate.instapayRef, candidate.receiptSerial, candidate.receiptNumber]
    .map((r) => normText(r))
    .filter((r) => r.length >= 3);

  for (const p of existingPayments || []) {
    if (!p || !p.id || p.id === candidate.excludeId) continue;
    if (p.deleted_at || isExcludedDuplicatePayment(p)) continue;
    const statusLower = normText(p.status);
    if (statusLower === 'refunded' || statusLower === 'failed') continue;

    const exDate = parseDateIso(p.date || p.paymentDate || p.createdAt);
    const exAmount = Number(p.amount_paid ?? p.amount ?? 0);
    const exPkg = normText(p.packageType || p.packageName);
    const exClientId = String(p.clientId || '').trim();
    const exMemberId = normText(p.memberId || p.member_id);
    const exBy = String(p.recordedByName || p.collectedByName || p.createdByName || p.salesName || p.salesRep || 'Unknown');
    const exClientName = String(p.client_name || p.clientName || candidate.clientName || 'Member');
    const exRefs = [p.instapayRef, p.receiptSerial, p.receiptNumber]
      .map((r) => normText(r))
      .filter((r) => r.length >= 3);

    const sameMember =
      (Boolean(candClientId) && exClientId === candClientId) ||
      (Boolean(candMemberId) && exMemberId === candMemberId);
    const sameAmount = candAmount > 0 && Math.abs(exAmount - candAmount) < 0.01;
    const samePkg = Boolean(candPkg) && Boolean(exPkg) && candPkg === exPkg;

    let rule = '';
    const refHit = candRefs.find((r) => exRefs.includes(r));
    if (refHit) {
      rule = `Same payment reference (${refHit})`;
    } else if (sameMember && sameAmount && exDate && candDate && exDate === candDate) {
      rule = 'Same member, same amount, same day';
    } else if (sameMember && sameAmount && samePkg && exDate && candDate && diffDaysIso(exDate, candDate) <= 7) {
      rule = `Same member, amount & package within 7 days (${diffDaysIso(exDate, candDate)}d)`;
    }

    if (rule && !seen.has(p.id)) {
      seen.add(p.id);
      matches.push({
        id: p.id,
        entityType: 'payment',
        rule,
        severity: 'block',
        title: `${exClientName} — ${Math.round(exAmount).toLocaleString()} EGP`,
        where: `Payment #${String(p.id).slice(0, 12)}${p.packageType ? ` (${p.packageType})` : ''}`,
        when: exDate || 'Unknown date',
        byWhom: exBy,
        details: refHit ? `Reference: ${refHit}` : undefined,
        openTarget: { tab: 'payments', id: p.id },
      });
    }
  }
  return matches;
}

// ── 2. Members & Leads Duplicate Check ──
export interface MemberOrLeadCandidate {
  excludeId?: string;
  name?: string;
  phone?: string;
  email?: string;
  nationalId?: string;
}

export function checkDuplicateMemberOrLead(
  candidate: MemberOrLeadCandidate,
  existingClients: Array<Record<string, any>>,
  mode: 'member' | 'lead'
): DuplicateMatchItem[] {
  const matches: DuplicateMatchItem[] = [];
  const seen = new Set<string>();
  const candPhone = normalizeEgyptPhoneIdentity(candidate.phone);
  const candEmail = normText(candidate.email);
  const candName = normText(candidate.name);

  if (candPhone.length < 7 && !candEmail.includes('@')) return [];

  for (const c of existingClients || []) {
    if (!c || !c.id || c.id === candidate.excludeId || c.mergedInto || c.deleted_at) continue;
    if (normText(c.status) === 'merged') continue;
    if (seen.has(c.id)) continue;

    const exPhone = normalizeEgyptPhoneIdentity(c.normalized_phone || c.phone || c.mobile || c.whatsapp);
    const exEmail = normText(c.email);
    const exName = normText(c.name);
    const exBy = String(c.createdByName || c.createdBy || c.salesRep || c.salesName || c.assignedTo || 'Unknown');
    const exWhen = parseDateIso(c.createdAt || c.joinDate || c.created_at) || 'Unknown date';
    const exLabel = c.memberId ? `${c.name || 'Unnamed'} (#${c.memberId})` : String(c.name || 'Unnamed');
    const isLeadRow = normText(c.status) === 'lead';

    if (mode === 'member') {
      // Member mode: phone match blocks (unless shared number + reason); email match warns
      if (candPhone.length >= 10 && exPhone && exPhone === candPhone && !isLeadRow) {
        seen.add(c.id);
        matches.push({
          id: c.id,
          entityType: 'member',
          rule: `Duplicate phone (${candPhone})`,
          severity: 'block',
          title: exLabel,
          where: `Member #${c.memberId || String(c.id).slice(0, 10)} (${c.status || 'Active'})`,
          when: exWhen,
          byWhom: exBy,
          details: c.phone ? `Stored phone: ${c.phone}` : undefined,
          openTarget: { tab: 'clients', id: c.id },
        });
        continue;
      }
      if (candEmail.includes('@') && exEmail && exEmail === candEmail) {
        seen.add(c.id);
        matches.push({
          id: c.id,
          entityType: 'member',
          rule: `Duplicate email (${candEmail})`,
          severity: 'warn',
          title: exLabel,
          where: `Member #${c.memberId || String(c.id).slice(0, 10)} (${c.status || 'Active'})`,
          when: exWhen,
          byWhom: exBy,
          openTarget: { tab: 'clients', id: c.id },
        });
      }
    } else {
      // Lead mode: match on normalized name + phone
      if (candPhone.length >= 10 && candName.length >= 2 && exPhone === candPhone && exName === candName) {
        seen.add(c.id);
        matches.push({
          id: c.id,
          entityType: isLeadRow ? 'lead' : 'member',
          rule: 'Same name and phone',
          severity: 'block',
          title: exLabel,
          where: `${isLeadRow ? 'Lead' : 'Member'} #${c.memberId || String(c.id).slice(0, 10)} (${c.status || 'Lead'})`,
          when: exWhen,
          byWhom: exBy,
          details: `Phone: ${c.phone || exPhone}`,
          openTarget: { tab: isLeadRow ? 'leads' : 'clients', id: c.id },
        });
        continue;
      }
      if (candEmail.includes('@') && exEmail && exEmail === candEmail) {
        seen.add(c.id);
        matches.push({
          id: c.id,
          entityType: isLeadRow ? 'lead' : 'member',
          rule: `Duplicate email (${candEmail})`,
          severity: 'warn',
          title: exLabel,
          where: `${isLeadRow ? 'Lead' : 'Member'} #${c.memberId || String(c.id).slice(0, 10)}`,
          when: exWhen,
          byWhom: exBy,
          openTarget: { tab: isLeadRow ? 'leads' : 'clients', id: c.id },
        });
      }
    }
  }
  return matches.sort((a, b) => (a.severity === 'block' && b.severity !== 'block' ? -1 : b.severity === 'block' && a.severity !== 'block' ? 1 : 0));
}

// ── 3. Bookings & Overlapping Classes Check ──
export interface BookingDuplicateCandidate {
  excludeId?: string;
  clientId: string;
  classId?: string;
  className?: string;
  date: string;
  startTime?: string;
  endTime?: string;
}

export function checkDuplicateBooking(
  candidate: BookingDuplicateCandidate,
  existingClassBookings: Array<Record<string, any>>,
  classSchedules: Array<Record<string, any>> = [],
  existingPtSessions: Array<Record<string, any>> = []
): DuplicateMatchItem[] {
  const matches: DuplicateMatchItem[] = [];
  const clientId = String(candidate.clientId || '').trim();
  const candDate = parseDateIso(candidate.date);
  if (!clientId || !candDate) return [];

  const schedMap = new Map<string, Record<string, any>>();
  for (const s of classSchedules || []) {
    if (s?.id) schedMap.set(s.id, s);
  }
  const candSched = candidate.classId ? schedMap.get(candidate.classId) : undefined;
  const candTitle = candidate.className || candSched?.name || candSched?.title || candidate.classId || 'Session';
  const candStart = parseTimeToMinutes(candidate.startTime || candSched?.startTime);
  const candEnd = parseTimeToMinutes(candidate.endTime || candSched?.endTime) ?? (candStart !== null ? candStart + 60 : null);

  for (const b of existingClassBookings || []) {
    if (!b || b.id === candidate.excludeId) continue;
    if (normText(b.status) === 'cancelled') continue;
    if (String(b.clientId || '').trim() !== clientId) continue;

    const exSched = b.classId ? schedMap.get(b.classId) : undefined;
    const exDate = parseDateIso(b.date || b.classStartTime || exSched?.date || exSched?.startTime);
    if (exDate && exDate !== candDate) continue;
    const exTitle = String(b.className || exSched?.name || exSched?.title || b.classId || 'Class');
    const exStart = parseTimeToMinutes(b.classStartTime || exSched?.startTime);
    const exEnd = parseTimeToMinutes(b.classEndTime || exSched?.endTime) ?? (exStart !== null ? exStart + 60 : null);

    if (candidate.classId && b.classId === candidate.classId) {
      matches.push({
        id: b.id,
        entityType: 'booking',
        rule: 'Duplicate class booking',
        severity: 'block',
        title: `${exTitle} (already booked)`,
        where: `Class Booking #${String(b.id).slice(0, 10)}`,
        when: `${candDate}${b.classStartTime ? ` ${String(b.classStartTime).slice(11, 16)}` : ''}`,
        byWhom: String(b.bookedByName || b.createdByName || 'Front Desk'),
        openTarget: { tab: 'bookings', id: b.id },
      });
    } else if (candStart !== null && candEnd !== null && exStart !== null && exEnd !== null && rangesOverlap(candStart, candEnd, exStart, exEnd)) {
      matches.push({
        id: b.id,
        entityType: 'class',
        rule: 'Overlapping classes',
        severity: 'block',
        title: `"${candTitle}" overlaps "${exTitle}"`,
        where: `Existing booking #${String(b.id).slice(0, 10)}`,
        when: `${candDate}`,
        byWhom: String(b.bookedByName || b.createdByName || 'Front Desk'),
        details: `Both classes overlap on ${candDate}. Cancel or reschedule one before booking.`,
        openTarget: { tab: 'bookings', id: b.id },
      });
    }
  }

  for (const s of existingPtSessions || []) {
    if (!s || s.id === candidate.excludeId) continue;
    if (normText(s.status) === 'cancelled') continue;
    if (String(s.clientId || '').trim() !== clientId) continue;
    const exDate = parseDateIso(s.date || s.startTime);
    if (exDate !== candDate) continue;
    const exStart = parseTimeToMinutes(s.startTime || s.time);
    const exEnd = parseTimeToMinutes(s.endTime) ?? (exStart !== null ? exStart + 60 : null);
    if (candidate.classId && s.id === candidate.classId) {
      matches.push({
        id: s.id,
        entityType: 'booking',
        rule: 'Duplicate PT session booking',
        severity: 'block',
        title: `${s.coachName || 'Coach'} PT Session`,
        where: `PT Session #${String(s.id).slice(0, 10)}`,
        when: `${candDate} ${s.startTime || ''}`.trim(),
        byWhom: String(s.createdByName || s.coachName || 'Coach'),
        openTarget: { tab: 'private_sessions', id: s.id },
      });
    } else if (candStart !== null && candEnd !== null && exStart !== null && exEnd !== null && rangesOverlap(candStart, candEnd, exStart, exEnd)) {
      matches.push({
        id: s.id,
        entityType: 'booking',
        rule: 'Overlapping PT session',
        severity: 'block',
        title: `"${candTitle}" overlaps PT session with ${s.coachName || 'Coach'}`,
        where: `PT Session #${String(s.id).slice(0, 10)}`,
        when: `${candDate} ${s.startTime || ''}`.trim(),
        byWhom: String(s.createdByName || s.coachName || 'Coach'),
        openTarget: { tab: 'private_sessions', id: s.id },
      });
    }
  }

  return matches;
}

// ── 4. Expenses & Invoices Duplicate Check ──
export interface ExpenseDuplicateCandidate {
  excludeId?: string;
  date?: string;
  amount: number;
  vendorName?: string;
  invoiceNumber?: string;
}

export function checkDuplicateExpense(
  candidate: ExpenseDuplicateCandidate,
  existingExpenses: Array<Record<string, any>>
): DuplicateMatchItem[] {
  const matches: DuplicateMatchItem[] = [];
  const candInv = normText(candidate.invoiceNumber);
  const candVendor = normText(candidate.vendorName);
  const candDate = parseDateIso(candidate.date);
  const candAmount = Number(candidate.amount || 0);

  for (const e of existingExpenses || []) {
    if (!e || !e.id || e.id === candidate.excludeId || e.deleted_at) continue;
    const exInv = normText(e.invoiceNumber);
    const exVendor = normText(e.vendorName || e.description);
    const exDate = parseDateIso(e.date);
    const exAmount = Number(e.grossInvoiceTotal ?? e.subtotal ?? e.amount ?? 0);
    const exBy = String(e.recordedByName || e.recordedBy || 'Staff');

    if (candInv && exInv && candInv === exInv) {
      matches.push({
        id: e.id,
        entityType: 'expense',
        rule: `Duplicate invoice # (${candidate.invoiceNumber})`,
        severity: 'block',
        title: `${e.vendorName || 'Vendor'} — ${Math.round(exAmount).toLocaleString()} EGP`,
        where: `Expense/Bill #${String(e.id).slice(0, 10)}`,
        when: exDate || 'Unknown date',
        byWhom: exBy,
        details: `Invoice #: ${e.invoiceNumber}`,
        openTarget: { tab: 'accounting', id: e.id },
      });
      continue;
    }

    if (
      candAmount > 0 &&
      Math.abs(exAmount - candAmount) < 0.01 &&
      candDate &&
      exDate === candDate &&
      candVendor &&
      exVendor &&
      exVendor === candVendor
    ) {
      matches.push({
        id: e.id,
        entityType: 'expense',
        rule: 'Same amount, vendor & day',
        severity: 'warn',
        title: `${e.vendorName || e.description || 'Expense'} — ${Math.round(exAmount).toLocaleString()} EGP`,
        where: `Expense/Bill #${String(e.id).slice(0, 10)}`,
        when: exDate,
        byWhom: exBy,
        openTarget: { tab: 'accounting', id: e.id },
      });
    }
  }
  return matches.sort((a, b) => (a.severity === 'block' && b.severity !== 'block' ? -1 : b.severity === 'block' && a.severity !== 'block' ? 1 : 0));
}
