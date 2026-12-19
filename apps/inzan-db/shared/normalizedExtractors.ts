export interface NormalizedClientRow {
  tenant_id: string;
  doc_id: string;
  branch_id: string;
  member_id: string;
  barcode: string;
  card_id: string;
  redgits_id: string;
  lead_id: string;
  name: string;
  name_lower: string;
  phone: string;
  normalized_phone: string;
  email_lower: string;
  status: string;
  status_lower: string;
  sales_rep: string;
  sales_name_lower: string;
  category: string;
  gender_lower: string;
  coach_name_lower: string;
  portal_user_id: string | null;
  parent_id: string | null;
  membership_expiry: string;
  is_nearly_expired: boolean;
  is_deleted: boolean;
  merged_into: string | null;
  has_pending_confirmation: boolean;
  come_from: string;
  has_last_call: boolean;
  packages_json: string;
  data_json: string;
  created_at_iso: string;
  created_at: number;
  updated_at: number;
}

export interface NormalizedAttendanceRow {
  tenant_id: string;
  doc_id: string;
  client_id: string;
  member_id: string;
  client_name: string;
  branch_id: string;
  source_type: 'attendance' | 'attendance_history';
  date_iso: string;
  check_in_at: string;
  data_json: string;
  created_at: number;
  updated_at: number;
}

export interface NormalizedPaymentRow {
  tenant_id: string;
  doc_id: string;
  client_id: string;
  client_name: string;
  member_id: string;
  branch_id: string;
  date_iso: string;
  month_prefix: string;
  method_lower: string;
  status_lower: string;
  package_type: string;
  package_category: string;
  sales_rep_id: string;
  sales_name_lower: string;
  coach_name_lower: string;
  amount: number;
  amount_paid: number;
  collected: number;
  remaining: number;
  is_on_hold: boolean;
  is_deleted: boolean;
  receipt_number: string;
  data_json: string;
  created_at: number;
  updated_at: number;
}

export interface NormalizedCrmActivityRow {
  tenant_id: string;
  log_id: string;
  activity_kind: 'call_center_log' | 'interaction' | 'comment';
  client_id: string;
  member_id: string;
  member_phone: string;
  call_type: string;
  author: string;
  branch_id: string;
  summary_text: string;
  created_at: string;
  data_json: string;
  created_at_ms: number;
  updated_at_ms: number;
}

export interface NormalizedClassScheduleRow {
  tenant_id: string;
  class_id: string;
  branch_id: string;
  title: string;
  category: string;
  instructor_id: string | null;
  instructor_name: string | null;
  date_iso: string;
  start_time: string | null;
  end_time: string | null;
  capacity: number;
  booked_count: number;
  waitlist_count: number;
  attendees_json: string;
  waitlist_json: string;
  data_json: string;
  created_at: number;
  updated_at: number;
}

export interface NormalizedFsDocMtRow {
  tenant_id: string;
  col_path: string;
  doc_id: string;
  data_json: string;
  created_at: number;
  updated_at: number;
}

function strVal(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') return '';
  return String(v).trim();
}

function lowerStr(v: unknown): string {
  return strVal(v).toLowerCase();
}

function numVal(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

const ARABIC_INDIC_BASE = 0x0660;
const EXT_ARABIC_INDIC_BASE = 0x06f0;

export function toAsciiDigitsShared(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code >= ARABIC_INDIC_BASE && code <= ARABIC_INDIC_BASE + 9) {
      out += String(code - ARABIC_INDIC_BASE);
    } else if (code >= EXT_ARABIC_INDIC_BASE && code <= EXT_ARABIC_INDIC_BASE + 9) {
      out += String(code - EXT_ARABIC_INDIC_BASE);
    } else {
      out += input[i]!;
    }
  }
  return out;
}

export function normalizeEgyptPhoneShared(raw: string): string {
  const digits = toAsciiDigitsShared(String(raw || '')).replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0020') && digits.length >= 14) return `0${digits.slice(4)}`;
  if (digits.startsWith('20') && digits.length === 12) return `0${digits.slice(2)}`;
  if (digits.length === 10 && /^1[0125]/.test(digits)) return `0${digits}`;
  return digits;
}

export function parseSafeTimestamptz(
  candidates: unknown[],
  fallbackMs: number
): { iso: string; dateIso: string; epochMs: number } {
  for (const cand of candidates) {
    if (cand === null || cand === undefined || cand === '') continue;
    if (typeof cand === 'number' && Number.isFinite(cand) && cand > 0) {
      const ms = cand < 1e11 ? cand * 1000 : cand;
      const d = new Date(ms);
      if (!Number.isNaN(d.getTime())) {
        const iso = d.toISOString();
        return { iso, dateIso: iso.slice(0, 10), epochMs: d.getTime() };
      }
    }
    if (typeof cand === 'object' && !Array.isArray(cand)) {
      const obj = cand as Record<string, unknown>;
      const sec = Number(obj.seconds ?? obj._seconds);
      if (Number.isFinite(sec) && sec > 0) {
        const d = new Date(sec * 1000);
        if (!Number.isNaN(d.getTime())) {
          const iso = d.toISOString();
          return { iso, dateIso: iso.slice(0, 10), epochMs: d.getTime() };
        }
      }
    }
    if (typeof cand === 'string') {
      const trimmed = cand.trim();
      if (!trimmed) continue;
      if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
        const d = new Date(`${trimmed}T00:00:00.000Z`);
        if (!Number.isNaN(d.getTime())) {
          const iso = d.toISOString();
          return { iso, dateIso: trimmed, epochMs: d.getTime() };
        }
      }
      const parsed = Date.parse(trimmed);
      if (Number.isFinite(parsed) && parsed > 0) {
        const d = new Date(parsed);
        const iso = d.toISOString();
        return { iso, dateIso: iso.slice(0, 10), epochMs: parsed };
      }
    }
  }
  const safeFallback = Number.isFinite(fallbackMs) && fallbackMs > 0 ? fallbackMs : Date.now();
  const d = new Date(safeFallback);
  const iso = Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
  return { iso, dateIso: iso.slice(0, 10), epochMs: Date.parse(iso) };
}

export function toNormalizedClientRow(
  tenantId: string,
  docId: string,
  data: Record<string, unknown>,
  createdAt: number,
  updatedAt: number
): NormalizedClientRow {
  const salesRep = strVal(data.salesName) || strVal(data.salesRep) || strVal(data.assignedTo);
  const phone = strVal(data.phone);
  const normalizedPhone =
    strVal(data.normalized_phone) || (phone ? normalizeEgyptPhoneShared(phone) : '');
  const pkgs = Array.isArray(data.packages) ? data.packages : [];
  const hasPendingConfirmation = pkgs.some(
    (p) => p && typeof p === 'object' && (p as Record<string, unknown>).isPendingConfirmation === true
  );
  const lastCallObj =
    data.lastCall && typeof data.lastCall === 'object'
      ? (data.lastCall as Record<string, unknown>)
      : null;
  const comeFrom = strVal(data.comeFromType) || strVal(data.category) || strVal(data.source) || 'Other';
  const branchId = strVal(data.branch) || 'Garden 8';
  const status = strVal(data.status) || 'Lead';

  return {
    tenant_id: tenantId,
    doc_id: docId,
    branch_id: branchId,
    member_id: toAsciiDigitsShared(strVal(data.memberId)),
    barcode: toAsciiDigitsShared(strVal(data.barcode)),
    card_id: toAsciiDigitsShared(strVal(data.cardId)),
    redgits_id: toAsciiDigitsShared(strVal(data.redgitsId)),
    lead_id: toAsciiDigitsShared(strVal(data.leadId)),
    name: strVal(data.name),
    name_lower: lowerStr(data.name),
    phone,
    normalized_phone: normalizedPhone,
    email_lower: lowerStr(data.email),
    status,
    status_lower: status.toLowerCase(),
    sales_rep: salesRep,
    sales_name_lower: salesRep.toLowerCase(),
    category: lowerStr(data.category),
    gender_lower: lowerStr(data.gender),
    coach_name_lower: lowerStr(data.coachName ?? data.coach),
    portal_user_id: strVal(data.portalUserId) || null,
    parent_id: strVal(data.parentId) || null,
    membership_expiry: strVal(data.membershipExpiry).slice(0, 10),
    is_nearly_expired: data.isNearlyExpired === true || data.isNearlyExpired === 1,
    is_deleted: data.isDeleted === true || data.isDeleted === 1,
    merged_into: strVal(data.mergedInto) || null,
    has_pending_confirmation: hasPendingConfirmation,
    come_from: comeFrom,
    has_last_call: Boolean(strVal(lastCallObj?.text)),
    packages_json: JSON.stringify(pkgs),
    data_json: JSON.stringify(data ?? {}),
    created_at_iso: (strVal(data.createdAt) || strVal(data.startDate)).slice(0, 10),
    created_at: createdAt,
    updated_at: updatedAt,
  };
}

export function toNormalizedAttendanceRow(
  tenantId: string,
  colPath: string,
  docId: string,
  data: Record<string, unknown>,
  createdAt: number,
  updatedAt: number
): NormalizedAttendanceRow {
  const subMatch = colPath.match(/^clients\/([^/]+)\/attendance_history$/);
  const isHistorySub = Boolean(subMatch);
  const inferredClientId = subMatch?.[1] || strVal(data.clientId);
  const normalizedDocId = isHistorySub ? `ah_${inferredClientId}_${docId}` : docId;
  const ts = parseSafeTimestamptz(
    [data.checkedInAt, data.timestamp, data.date, data.sessionDate, createdAt],
    createdAt || updatedAt
  );

  return {
    tenant_id: tenantId,
    doc_id: normalizedDocId,
    client_id: inferredClientId,
    member_id: toAsciiDigitsShared(strVal(data.memberId)),
    client_name: strVal(data.clientName) || strVal(data.memberName),
    branch_id: strVal(data.branch) || 'Garden 8',
    source_type: isHistorySub ? 'attendance_history' : 'attendance',
    date_iso: (strVal(data.date) || strVal(data.sessionDate)).slice(0, 10) || ts.dateIso,
    check_in_at: ts.iso,
    data_json: JSON.stringify(data ?? {}),
    created_at: createdAt,
    updated_at: updatedAt,
  };
}

export function toNormalizedPaymentRow(
  tenantId: string,
  docId: string,
  data: Record<string, unknown>,
  createdAt: number,
  updatedAt: number
): NormalizedPaymentRow {
  const ts = parseSafeTimestamptz([data.date, data.created_at, data.issueDate, createdAt], createdAt || updatedAt);
  const rawDateIso = strVal(data.date).slice(0, 10);
  const dateIso = /^\d{4}-\d{2}-\d{2}$/.test(rawDateIso) ? rawDateIso : ts.dateIso;
  const amount = Math.max(0, numVal(data.amount, 0));
  const amountPaid =
    data.amount_paid !== undefined && data.amount_paid !== null
      ? Math.max(0, numVal(data.amount_paid, amount))
      : amount;
  const collected = Math.min(amountPaid, amount);
  const remaining = Math.max(0, amount - amountPaid);
  const statusLower = lowerStr(data.status) || 'paid';
  const salesNameLower = lowerStr(data.salesName) || lowerStr(data.assigned_sales_name);

  return {
    tenant_id: tenantId,
    doc_id: docId,
    client_id: strVal(data.clientId),
    client_name: strVal(data.clientName) || strVal(data.client_name),
    member_id: toAsciiDigitsShared(strVal(data.memberId) || strVal(data.member_id)),
    branch_id: strVal(data.branch) || 'Garden 8',
    date_iso: dateIso,
    month_prefix: dateIso.slice(0, 7),
    method_lower: lowerStr(data.method),
    status_lower: statusLower,
    package_type: strVal(data.packageType),
    package_category: strVal(data.packageCategory) || strVal(data.package_category_type),
    sales_rep_id: strVal(data.sales_rep_id),
    sales_name_lower: salesNameLower,
    coach_name_lower: lowerStr(data.coachName),
    amount,
    amount_paid: amountPaid,
    collected,
    remaining,
    is_on_hold: data.isOnHold === true || data.isOnHold === 1,
    is_deleted:
      data.deleted_at !== undefined && data.deleted_at !== null && strVal(data.deleted_at) !== '',
    receipt_number: strVal(data.receiptNumber) || strVal(data.receiptSerial),
    data_json: JSON.stringify(data ?? {}),
    created_at: createdAt,
    updated_at: updatedAt,
  };
}

export function toNormalizedCrmActivityRow(
  tenantId: string,
  colPath: string,
  docId: string,
  data: Record<string, unknown>,
  createdAt: number,
  updatedAt: number
): NormalizedCrmActivityRow | null {
  let activityKind: NormalizedCrmActivityRow['activity_kind'] | null = null;
  let clientId = strVal(data.clientDocId) || strVal(data.clientId);
  let logId = docId;

  if (colPath === 'callCenterLog') {
    activityKind = 'call_center_log';
    logId = `ccl_${docId}`;
  } else {
    const intMatch = colPath.match(/^clients\/([^/]+)\/interactions$/);
    if (intMatch) {
      activityKind = 'interaction';
      clientId = intMatch[1] || clientId;
      logId = `int_${clientId}_${docId}`;
    } else {
      const cmtMatch = colPath.match(/^clients\/([^/]+)\/comments$/);
      if (cmtMatch) {
        activityKind = 'comment';
        clientId = cmtMatch[1] || clientId;
        logId = `cmt_${clientId}_${docId}`;
      }
    }
  }

  if (!activityKind) return null;

  const ts = parseSafeTimestamptz(
    [data.createdAt, data.date, data.timestamp, createdAt],
    createdAt || updatedAt
  );
  const phone = strVal(data.memberPhone) || strVal(data.phone);
  const author =
    strVal(data.createdBy) || strVal(data.createdByName) || strVal(data.author) || 'Staff';
  const summaryText =
    strVal(data.text) || strVal(data.notes) || strVal(data.summary) || strVal(data.outcome);

  return {
    tenant_id: tenantId,
    log_id: logId,
    activity_kind: activityKind,
    client_id: clientId,
    member_id: toAsciiDigitsShared(strVal(data.memberId)),
    member_phone: phone ? normalizeEgyptPhoneShared(phone) : '',
    call_type: strVal(data.callType) || strVal(data.type) || strVal(data.channel) || activityKind,
    author,
    branch_id: strVal(data.branch) || 'Garden 8',
    summary_text: summaryText,
    created_at: ts.iso,
    data_json: JSON.stringify(data ?? {}),
    created_at_ms: createdAt,
    updated_at_ms: updatedAt,
  };
}

export function toNormalizedClassScheduleRow(
  tenantId: string,
  docId: string,
  data: Record<string, unknown>,
  createdAt: number,
  updatedAt: number
): NormalizedClassScheduleRow {
  const attendees = Array.isArray(data.attendees)
    ? Array.from(new Set(data.attendees.map((x) => strVal(x)).filter(Boolean)))
    : [];
  const waitlist = Array.isArray(data.waitlist)
    ? Array.from(new Set(data.waitlist.map((x) => strVal(x)).filter(Boolean)))
    : [];
  const bookedCount =
    typeof data.bookedCount === 'number' && Number.isFinite(data.bookedCount)
      ? Math.max(attendees.length, Math.max(0, Math.floor(data.bookedCount)))
      : attendees.length;
  const rawCap = Math.floor(numVal(data.capacity, 6));
  // Ensure historical imported docs with capacity=0 or legacy manual overrides satisfy CHECK (booked_count <= capacity),
  // while default platform capacity is 6 (1:6 ratio).
  const capacity = Math.max(bookedCount, rawCap > 0 ? rawCap : 6);

  const rawStart = strVal(data.startTime);
  const rawEnd = strVal(data.endTime);
  const dateIso =
    strVal(data.date).slice(0, 10) ||
    (rawStart.length >= 10 && /^\d{4}-\d{2}-\d{2}/.test(rawStart) ? rawStart.slice(0, 10) : '');

  const parseOptTs = (raw: string, baseDate: string): string | null => {
    if (!raw) return null;
    const candidate = raw.includes('T') ? raw : baseDate ? `${baseDate}T${raw.length === 5 ? `${raw}:00` : raw}Z` : '';
    if (!candidate) return null;
    const ms = Date.parse(candidate);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  };

  return {
    tenant_id: tenantId,
    class_id: docId,
    branch_id: strVal(data.branch) || 'Garden 8',
    title: strVal(data.name) || strVal(data.title) || 'Class',
    category: strVal(data.category) || strVal(data.tier),
    instructor_id: strVal(data.instructorId) || strVal(data.coachId) || null,
    instructor_name: strVal(data.instructor) || strVal(data.instructorName) || strVal(data.coachName) || null,
    date_iso: dateIso,
    start_time: parseOptTs(rawStart, dateIso),
    end_time: parseOptTs(rawEnd, dateIso),
    capacity,
    booked_count: bookedCount,
    waitlist_count: waitlist.length,
    attendees_json: JSON.stringify(attendees),
    waitlist_json: JSON.stringify(waitlist),
    data_json: JSON.stringify(data ?? {}),
    created_at: createdAt,
    updated_at: updatedAt,
  };
}

export type ClassifiedNormalizedCol =
  | { kind: 'clients' }
  | { kind: 'attendance_logs'; isSubcollection: boolean }
  | { kind: 'payments' }
  | { kind: 'crm_activity_logs'; activityKind: 'call_center_log' | 'interaction' | 'comment' }
  | { kind: 'class_schedules' }
  | { kind: 'fs_docs_mt' };

export function classifyNormalizedCollection(colPath: string): ClassifiedNormalizedCol {
  if (colPath === 'clients') return { kind: 'clients' };
  if (colPath === 'attendance') return { kind: 'attendance_logs', isSubcollection: false };
  if (/^clients\/[^/]+\/attendance_history$/.test(colPath)) {
    return { kind: 'attendance_logs', isSubcollection: true };
  }
  if (colPath === 'payments') return { kind: 'payments' };
  if (colPath === 'callCenterLog') {
    return { kind: 'crm_activity_logs', activityKind: 'call_center_log' };
  }
  if (/^clients\/[^/]+\/interactions$/.test(colPath)) {
    return { kind: 'crm_activity_logs', activityKind: 'interaction' };
  }
  if (/^clients\/[^/]+\/comments$/.test(colPath)) {
    return { kind: 'crm_activity_logs', activityKind: 'comment' };
  }
  if (colPath === 'classSchedules') return { kind: 'class_schedules' };
  return { kind: 'fs_docs_mt' };
}
