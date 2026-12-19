import { normalizeEgyptPhoneWorker, toAsciiDigits, type D1QueryExecutor } from './clientSearch';

export interface ProjectionWriteOp {
  type: 'upsert' | 'delete';
  col: string;
  id: string;
  data?: Record<string, unknown>;
  updatedAt?: number;
}

export interface ClientIdxRow {
  doc_id: string;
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
  branch: string;
  sales_rep: string;
  sales_name_lower: string;
  category: string;
  gender_lower: string;
  coach_name_lower: string;
  portal_user_id: string | null;
  parent_id: string | null;
  membership_expiry: string;
  is_nearly_expired: number;
  is_deleted: number;
  merged_into: string | null;
  has_pending_confirmation: number;
  come_from: string;
  has_last_call: number;
  created_at_iso: string;
  updated_at: number;
}

export interface CallCenterLogIdxRow {
  doc_id: string;
  client_doc_id: string;
  member_id: string;
  member_phone: string;
  call_type: string;
  created_by: string;
  branch: string;
  created_at_iso: string;
  updated_at: number;
}

export interface GuestInviteIdxRow {
  doc_id: string;
  host_client_id: string;
  guest_phone: string;
  normalized_phone: string;
  guest_national_id: string;
  invite_code: string;
  status_lower: string;
  created_at_iso: string;
  updated_at: number;
}

export interface PaymentIdxRow {
  doc_id: string;
  client_id: string;
  client_name: string;
  member_id: string;
  date_iso: string;
  month_prefix: string;
  branch: string;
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
  is_on_hold: number;
  is_deleted: number;
  receipt_number: string;
  updated_at: number;
}

export interface AttendanceIdxRow {
  doc_id: string;
  client_id: string;
  member_id: string;
  client_name: string;
  date_iso: string;
  branch: string;
  timestamp_iso: string;
  updated_at: number;
}

function strVal(v: unknown): string {
  if (v === null || v === undefined) return '';
  return String(v).trim();
}

function lowerStr(v: unknown): string {
  return strVal(v).toLowerCase();
}

function numVal(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function extractClientIdxRow(
  docId: string,
  data: Record<string, unknown>,
  updatedAt = Date.now()
): ClientIdxRow {
  const salesRep =
    strVal(data.salesName) || strVal(data.salesRep) || strVal(data.assignedTo);
  const phone = strVal(data.phone);
  const normalizedPhone =
    strVal(data.normalized_phone) || (phone ? normalizeEgyptPhoneWorker(phone) : '');
  const pkgs = Array.isArray(data.packages) ? data.packages : [];
  const hasPendingConfirmation = pkgs.some(
    (p) => p && typeof p === 'object' && (p as Record<string, unknown>).isPendingConfirmation === true
  )
    ? 1
    : 0;

  const lastCallObj = data.lastCall && typeof data.lastCall === 'object' ? (data.lastCall as Record<string, unknown>) : null;
  const comeFrom =
    strVal(data.comeFromType) || strVal(data.category) || strVal(data.source) || 'Other';
  const hasLastCall = strVal(lastCallObj?.text) ? 1 : 0;

  return {
    doc_id: docId,
    member_id: toAsciiDigits(strVal(data.memberId)),
    barcode: toAsciiDigits(strVal(data.barcode)),
    card_id: toAsciiDigits(strVal(data.cardId)),
    redgits_id: toAsciiDigits(strVal(data.redgitsId)),
    lead_id: toAsciiDigits(strVal(data.leadId)),
    name: strVal(data.name),
    name_lower: lowerStr(data.name),
    phone,
    normalized_phone: normalizedPhone,
    email_lower: lowerStr(data.email),
    status: strVal(data.status),
    status_lower: lowerStr(data.status),
    branch: strVal(data.branch),
    sales_rep: salesRep,
    sales_name_lower: salesRep.toLowerCase(),
    category: lowerStr(data.category),
    gender_lower: lowerStr(data.gender),
    coach_name_lower: lowerStr(data.coachName ?? data.coach),
    portal_user_id: strVal(data.portalUserId) || null,
    parent_id: strVal(data.parentId) || null,
    membership_expiry: strVal(data.membershipExpiry).slice(0, 10),
    is_nearly_expired: data.isNearlyExpired === true || data.isNearlyExpired === 1 ? 1 : 0,
    is_deleted: data.isDeleted === true || data.isDeleted === 1 ? 1 : 0,
    merged_into: strVal(data.mergedInto) || null,
    has_pending_confirmation: hasPendingConfirmation,
    come_from: comeFrom,
    has_last_call: hasLastCall,
    created_at_iso: (strVal(data.createdAt) || strVal(data.startDate)).slice(0, 10),
    updated_at: updatedAt,
  };
}

export function extractPaymentIdxRow(
  docId: string,
  data: Record<string, unknown>,
  updatedAt = Date.now()
): PaymentIdxRow {
  const dateIso = strVal(data.date).slice(0, 10);
  const amount = numVal(data.amount, 0);
  const amountPaid = data.amount_paid !== undefined && data.amount_paid !== null
    ? numVal(data.amount_paid, amount)
    : amount;
  const collected = Math.min(amountPaid, amount);
  const remaining = Math.max(0, amount - amountPaid);
  const statusLower = lowerStr(data.status) || 'paid';
  const salesNameLower = (lowerStr(data.salesName) || lowerStr(data.assigned_sales_name));

  return {
    doc_id: docId,
    client_id: strVal(data.clientId),
    client_name: strVal(data.clientName) || strVal(data.client_name),
    member_id: toAsciiDigits(strVal(data.memberId) || strVal(data.member_id)),
    date_iso: dateIso,
    month_prefix: dateIso.slice(0, 7),
    branch: strVal(data.branch),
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
    is_on_hold: data.isOnHold === true || data.isOnHold === 1 ? 1 : 0,
    is_deleted: data.deleted_at !== undefined && data.deleted_at !== null && strVal(data.deleted_at) !== '' ? 1 : 0,
    receipt_number: strVal(data.receiptNumber),
    updated_at: updatedAt,
  };
}

export function extractAttendanceIdxRow(
  docId: string,
  data: Record<string, unknown>,
  updatedAt = Date.now()
): AttendanceIdxRow {
  const dateIso = (strVal(data.date) || strVal(data.timestamp)).slice(0, 10);
  return {
    doc_id: docId,
    client_id: strVal(data.clientId),
    member_id: toAsciiDigits(strVal(data.memberId)),
    client_name: strVal(data.clientName),
    date_iso: dateIso,
    branch: strVal(data.branch),
    timestamp_iso: strVal(data.timestamp) || strVal(data.date),
    updated_at: updatedAt,
  };
}

export function extractCallCenterLogIdxRow(
  docId: string,
  data: Record<string, unknown>,
  updatedAt = Date.now()
): CallCenterLogIdxRow {
  const phone = strVal(data.memberPhone);
  return {
    doc_id: docId,
    client_doc_id: strVal(data.clientDocId),
    member_id: toAsciiDigits(strVal(data.memberId)),
    member_phone: phone ? normalizeEgyptPhoneWorker(phone) : '',
    call_type: strVal(data.callType),
    created_by: strVal(data.createdBy) || strVal(data.createdByName),
    branch: strVal(data.branch),
    created_at_iso: strVal(data.createdAt).slice(0, 10),
    updated_at: updatedAt,
  };
}

export function extractGuestInviteIdxRow(
  docId: string,
  data: Record<string, unknown>,
  updatedAt = Date.now()
): GuestInviteIdxRow {
  const guestPhone = strVal(data.guestPhone);
  const normPhone =
    strVal(data.normalizedPhone) || (guestPhone ? normalizeEgyptPhoneWorker(guestPhone) : '');
  return {
    doc_id: docId,
    host_client_id: strVal(data.hostClientId) || strVal(data.hostId),
    guest_phone: guestPhone,
    normalized_phone: normPhone,
    guest_national_id: strVal(data.guestNationalId),
    invite_code: strVal(data.inviteCode),
    status_lower: lowerStr(data.status) || 'pending',
    created_at_iso: strVal(data.createdAt).slice(0, 10),
    updated_at: updatedAt,
  };
}

const PROJECTION_COLS = new Set(['clients', 'payments', 'attendance', 'callCenterLog', 'guestInvites']);

export function isProjectionTrackedCol(col: string): boolean {
  return PROJECTION_COLS.has(col);
}

export function buildSyncProjectionStmts(
  db: D1QueryExecutor,
  ops: ProjectionWriteOp[]
): D1PreparedStatement[] {
  const stmts: D1PreparedStatement[] = [];
  for (const op of ops) {
    if (!PROJECTION_COLS.has(op.col)) continue;
    if (op.type === 'delete') {
      const table =
        op.col === 'clients'
          ? 'clients_idx'
          : op.col === 'payments'
          ? 'payments_idx'
          : op.col === 'attendance'
          ? 'attendance_idx'
          : op.col === 'callCenterLog'
          ? 'call_center_log_idx'
          : 'guest_invites_idx';
      stmts.push(db.prepare(`DELETE FROM ${table} WHERE doc_id = ?`).bind(op.id));
      continue;
    }
    if (!op.data) continue;
    const now = op.updatedAt ?? Date.now();
    if (op.col === 'clients') {
      const r = extractClientIdxRow(op.id, op.data, now);
      stmts.push(
        db
          .prepare(
            `INSERT OR REPLACE INTO clients_idx (
              doc_id, member_id, barcode, card_id, redgits_id, lead_id,
              name, name_lower, phone, normalized_phone, email_lower,
              status, status_lower, branch, sales_rep, sales_name_lower,
              category, gender_lower, coach_name_lower, portal_user_id, parent_id,
              membership_expiry, is_nearly_expired, is_deleted, merged_into,
              has_pending_confirmation, come_from, has_last_call, created_at_iso, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            r.doc_id, r.member_id, r.barcode, r.card_id, r.redgits_id, r.lead_id,
            r.name, r.name_lower, r.phone, r.normalized_phone, r.email_lower,
            r.status, r.status_lower, r.branch, r.sales_rep, r.sales_name_lower,
            r.category, r.gender_lower, r.coach_name_lower, r.portal_user_id, r.parent_id,
            r.membership_expiry, r.is_nearly_expired, r.is_deleted, r.merged_into,
            r.has_pending_confirmation, r.come_from, r.has_last_call, r.created_at_iso, r.updated_at
          )
      );
    } else if (op.col === 'payments') {
      const r = extractPaymentIdxRow(op.id, op.data, now);
      stmts.push(
        db
          .prepare(
            `INSERT OR REPLACE INTO payments_idx (
              doc_id, client_id, client_name, member_id, date_iso, month_prefix,
              branch, method_lower, status_lower, package_type, package_category,
              sales_rep_id, sales_name_lower, coach_name_lower,
              amount, amount_paid, collected, remaining,
              is_on_hold, is_deleted, receipt_number, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            r.doc_id, r.client_id, r.client_name, r.member_id, r.date_iso, r.month_prefix,
            r.branch, r.method_lower, r.status_lower, r.package_type, r.package_category,
            r.sales_rep_id, r.sales_name_lower, r.coach_name_lower,
            r.amount, r.amount_paid, r.collected, r.remaining,
            r.is_on_hold, r.is_deleted, r.receipt_number, r.updated_at
          )
      );
    } else if (op.col === 'attendance') {
      const r = extractAttendanceIdxRow(op.id, op.data, now);
      stmts.push(
        db
          .prepare(
            `INSERT OR REPLACE INTO attendance_idx (
              doc_id, client_id, member_id, client_name, date_iso, branch, timestamp_iso, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            r.doc_id, r.client_id, r.member_id, r.client_name,
            r.date_iso, r.branch, r.timestamp_iso, r.updated_at
          )
      );
    } else if (op.col === 'callCenterLog') {
      const r = extractCallCenterLogIdxRow(op.id, op.data, now);
      stmts.push(
        db
          .prepare(
            `INSERT OR REPLACE INTO call_center_log_idx (
              doc_id, client_doc_id, member_id, member_phone, call_type, created_by, branch, created_at_iso, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            r.doc_id, r.client_doc_id, r.member_id, r.member_phone,
            r.call_type, r.created_by, r.branch, r.created_at_iso, r.updated_at
          )
      );
    } else if (op.col === 'guestInvites') {
      const r = extractGuestInviteIdxRow(op.id, op.data, now);
      stmts.push(
        db
          .prepare(
            `INSERT OR REPLACE INTO guest_invites_idx (
              doc_id, host_client_id, guest_phone, normalized_phone, guest_national_id, invite_code, status_lower, created_at_iso, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            r.doc_id, r.host_client_id, r.guest_phone, r.normalized_phone,
            r.guest_national_id, r.invite_code, r.status_lower, r.created_at_iso, r.updated_at
          )
      );
    }
  }
  return stmts;
}

export async function syncProjectionsBestEffort(
  db: D1QueryExecutor,
  ops: ProjectionWriteOp[]
): Promise<void> {
  const stmts = buildSyncProjectionStmts(db, ops);
  if (stmts.length === 0) return;
  try {
    for (let i = 0; i < stmts.length; i += 40) {
      await db.batch(stmts.slice(i, i + 40));
    }
  } catch (err) {
    console.warn('[inzan-db] Non-fatal projection sync error:', err);
  }
}
