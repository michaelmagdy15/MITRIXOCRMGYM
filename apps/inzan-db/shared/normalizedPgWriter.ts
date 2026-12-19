import {
  classifyNormalizedCollection,
  toNormalizedAttendanceRow,
  toNormalizedClassScheduleRow,
  toNormalizedClientRow,
  toNormalizedCrmActivityRow,
  toNormalizedPaymentRow,
  type NormalizedAttendanceRow,
  type NormalizedClassScheduleRow,
  type NormalizedClientRow,
  type NormalizedCrmActivityRow,
  type NormalizedFsDocMtRow,
  type NormalizedPaymentRow,
} from './normalizedExtractors';

export type GenericPgExec = (sqlText: string, params: unknown[]) => Promise<unknown>;

export interface NormalizedMutationInput {
  col: string;
  id: string;
  data: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
}

export interface NormalizedDeleteInput {
  col: string;
  id: string;
}

export interface NormalizedWriteCounts {
  clients: number;
  attendance_logs: number;
  payments: number;
  crm_activity_logs: number;
  class_schedules: number;
  fs_docs_mt: number;
}

export async function upsertNormalizedBatch(
  exec: GenericPgExec,
  tenantId: string,
  docs: NormalizedMutationInput[],
  options?: { chunkSize?: number; bumpMetaMt?: boolean; nowMs?: number }
): Promise<NormalizedWriteCounts> {
  const counts: NormalizedWriteCounts = {
    clients: 0,
    attendance_logs: 0,
    payments: 0,
    crm_activity_logs: 0,
    class_schedules: 0,
    fs_docs_mt: 0,
  };
  if (docs.length === 0) return counts;

  const chunkSize = Math.max(50, Math.min(1000, options?.chunkSize ?? 500));
  const clientsMap = new Map<string, NormalizedClientRow>();
  const attendanceMap = new Map<string, NormalizedAttendanceRow>();
  const paymentsMap = new Map<string, NormalizedPaymentRow>();
  const crmLogsMap = new Map<string, NormalizedCrmActivityRow>();
  const schedulesMap = new Map<string, NormalizedClassScheduleRow>();
  const fsDocsMtMap = new Map<string, NormalizedFsDocMtRow>();
  const touchedMtCols = new Set<string>();

  for (const d of docs) {
    const cls = classifyNormalizedCollection(d.col);
    switch (cls.kind) {
      case 'clients': {
        const row = toNormalizedClientRow(tenantId, d.id, d.data, d.createdAt, d.updatedAt);
        clientsMap.set(`${row.tenant_id}::${row.doc_id}`, row);
        break;
      }
      case 'attendance_logs': {
        const row = toNormalizedAttendanceRow(tenantId, d.col, d.id, d.data, d.createdAt, d.updatedAt);
        attendanceMap.set(`${row.tenant_id}::${row.doc_id}::${row.check_in_at}`, row);
        break;
      }
      case 'payments': {
        const row = toNormalizedPaymentRow(tenantId, d.id, d.data, d.createdAt, d.updatedAt);
        paymentsMap.set(`${row.tenant_id}::${row.doc_id}`, row);
        break;
      }
      case 'crm_activity_logs': {
        const row = toNormalizedCrmActivityRow(tenantId, d.col, d.id, d.data, d.createdAt, d.updatedAt);
        if (row) {
          crmLogsMap.set(`${row.tenant_id}::${row.log_id}::${row.created_at}`, row);
        }
        break;
      }
      case 'class_schedules': {
        const row = toNormalizedClassScheduleRow(tenantId, d.id, d.data, d.createdAt, d.updatedAt);
        schedulesMap.set(`${row.tenant_id}::${row.class_id}`, row);
        break;
      }
      case 'fs_docs_mt': {
        touchedMtCols.add(d.col);
        fsDocsMtMap.set(`${tenantId}::${d.col}::${d.id}`, {
          tenant_id: tenantId,
          col_path: d.col,
          doc_id: d.id,
          data_json: JSON.stringify(d.data ?? {}),
          created_at: d.createdAt,
          updated_at: d.updatedAt,
        });
        break;
      }
    }
  }

  // 1. Upsert clients
  const clientRows = Array.from(clientsMap.values());
  for (let i = 0; i < clientRows.length; i += chunkSize) {
    const slice = clientRows.slice(i, i + chunkSize);
    await exec(
      `INSERT INTO clients (
         tenant_id, doc_id, branch_id, member_id, barcode, card_id, redgits_id, lead_id,
         name, name_lower, phone, normalized_phone, email_lower, status, status_lower,
         sales_rep, sales_name_lower, category, gender_lower, coach_name_lower,
         portal_user_id, parent_id, membership_expiry, is_nearly_expired, is_deleted,
         merged_into, has_pending_confirmation, come_from, has_last_call,
         packages, data, created_at_iso, created_at, updated_at
       )
       SELECT
         t.tenant_id, t.doc_id, t.branch_id, t.member_id, t.barcode, t.card_id, t.redgits_id, t.lead_id,
         t.name, t.name_lower, t.phone, t.normalized_phone, t.email_lower, t.status, t.status_lower,
         t.sales_rep, t.sales_name_lower, t.category, t.gender_lower, t.coach_name_lower,
         NULLIF(t.portal_user_id, ''), NULLIF(t.parent_id, ''), t.membership_expiry,
         t.is_nearly_expired, t.is_deleted, NULLIF(t.merged_into, ''),
         t.has_pending_confirmation, t.come_from, t.has_last_call,
         t.packages_json::jsonb, t.data_json::jsonb, t.created_at_iso, t.created_at, t.updated_at
       FROM UNNEST(
         $1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[],
         $9::text[], $10::text[], $11::text[], $12::text[], $13::text[], $14::text[], $15::text[],
         $16::text[], $17::text[], $18::text[], $19::text[], $20::text[],
         $21::text[], $22::text[], $23::text[], $24::bool[], $25::bool[],
         $26::text[], $27::bool[], $28::text[], $29::bool[],
         $30::text[], $31::text[], $32::text[], $33::bigint[], $34::bigint[]
       ) AS t(
         tenant_id, doc_id, branch_id, member_id, barcode, card_id, redgits_id, lead_id,
         name, name_lower, phone, normalized_phone, email_lower, status, status_lower,
         sales_rep, sales_name_lower, category, gender_lower, coach_name_lower,
         portal_user_id, parent_id, membership_expiry, is_nearly_expired, is_deleted,
         merged_into, has_pending_confirmation, come_from, has_last_call,
         packages_json, data_json, created_at_iso, created_at, updated_at
       )
       ON CONFLICT (tenant_id, doc_id) DO UPDATE SET
         branch_id = EXCLUDED.branch_id,
         member_id = EXCLUDED.member_id,
         barcode = EXCLUDED.barcode,
         card_id = EXCLUDED.card_id,
         redgits_id = EXCLUDED.redgits_id,
         lead_id = EXCLUDED.lead_id,
         name = EXCLUDED.name,
         name_lower = EXCLUDED.name_lower,
         phone = EXCLUDED.phone,
         normalized_phone = EXCLUDED.normalized_phone,
         email_lower = EXCLUDED.email_lower,
         status = EXCLUDED.status,
         status_lower = EXCLUDED.status_lower,
         sales_rep = EXCLUDED.sales_rep,
         sales_name_lower = EXCLUDED.sales_name_lower,
         category = EXCLUDED.category,
         gender_lower = EXCLUDED.gender_lower,
         coach_name_lower = EXCLUDED.coach_name_lower,
         portal_user_id = EXCLUDED.portal_user_id,
         parent_id = EXCLUDED.parent_id,
         membership_expiry = EXCLUDED.membership_expiry,
         is_nearly_expired = EXCLUDED.is_nearly_expired,
         is_deleted = EXCLUDED.is_deleted,
         merged_into = EXCLUDED.merged_into,
         has_pending_confirmation = EXCLUDED.has_pending_confirmation,
         come_from = EXCLUDED.come_from,
         has_last_call = EXCLUDED.has_last_call,
         packages = EXCLUDED.packages,
         data = EXCLUDED.data,
         created_at_iso = EXCLUDED.created_at_iso,
         updated_at = EXCLUDED.updated_at`,
      [
        slice.map((r) => r.tenant_id),
        slice.map((r) => r.doc_id),
        slice.map((r) => r.branch_id),
        slice.map((r) => r.member_id),
        slice.map((r) => r.barcode),
        slice.map((r) => r.card_id),
        slice.map((r) => r.redgits_id),
        slice.map((r) => r.lead_id),
        slice.map((r) => r.name),
        slice.map((r) => r.name_lower),
        slice.map((r) => r.phone),
        slice.map((r) => r.normalized_phone),
        slice.map((r) => r.email_lower),
        slice.map((r) => r.status),
        slice.map((r) => r.status_lower),
        slice.map((r) => r.sales_rep),
        slice.map((r) => r.sales_name_lower),
        slice.map((r) => r.category),
        slice.map((r) => r.gender_lower),
        slice.map((r) => r.coach_name_lower),
        slice.map((r) => r.portal_user_id ?? ''),
        slice.map((r) => r.parent_id ?? ''),
        slice.map((r) => r.membership_expiry),
        slice.map((r) => r.is_nearly_expired),
        slice.map((r) => r.is_deleted),
        slice.map((r) => r.merged_into ?? ''),
        slice.map((r) => r.has_pending_confirmation),
        slice.map((r) => r.come_from),
        slice.map((r) => r.has_last_call),
        slice.map((r) => r.packages_json),
        slice.map((r) => r.data_json),
        slice.map((r) => r.created_at_iso),
        slice.map((r) => r.created_at),
        slice.map((r) => r.updated_at),
      ]
    );
    counts.clients += slice.length;
  }

  // 2. Upsert attendance_logs (partitioned by check_in_at)
  const attendanceRows = Array.from(attendanceMap.values());
  for (let i = 0; i < attendanceRows.length; i += chunkSize) {
    const slice = attendanceRows.slice(i, i + chunkSize);
    await exec(
      `INSERT INTO attendance_logs (
         tenant_id, doc_id, client_id, member_id, client_name, branch_id,
         source_type, date_iso, check_in_at, data, created_at, updated_at
       )
       SELECT
         t.tenant_id, t.doc_id, t.client_id, t.member_id, t.client_name, t.branch_id,
         t.source_type, t.date_iso, t.check_in_at::timestamptz, t.data_json::jsonb, t.created_at, t.updated_at
       FROM UNNEST(
         $1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[],
         $7::text[], $8::text[], $9::text[], $10::text[], $11::bigint[], $12::bigint[]
       ) AS t(
         tenant_id, doc_id, client_id, member_id, client_name, branch_id,
         source_type, date_iso, check_in_at, data_json, created_at, updated_at
       )
       ON CONFLICT (tenant_id, doc_id, check_in_at) DO UPDATE SET
         client_id = EXCLUDED.client_id,
         member_id = EXCLUDED.member_id,
         client_name = EXCLUDED.client_name,
         branch_id = EXCLUDED.branch_id,
         date_iso = EXCLUDED.date_iso,
         data = EXCLUDED.data,
         updated_at = EXCLUDED.updated_at`,
      [
        slice.map((r) => r.tenant_id),
        slice.map((r) => r.doc_id),
        slice.map((r) => r.client_id),
        slice.map((r) => r.member_id),
        slice.map((r) => r.client_name),
        slice.map((r) => r.branch_id),
        slice.map((r) => r.source_type),
        slice.map((r) => r.date_iso),
        slice.map((r) => r.check_in_at),
        slice.map((r) => r.data_json),
        slice.map((r) => r.created_at),
        slice.map((r) => r.updated_at),
      ]
    );
    counts.attendance_logs += slice.length;
  }

  // 3. Upsert payments
  const paymentRows = Array.from(paymentsMap.values());
  for (let i = 0; i < paymentRows.length; i += chunkSize) {
    const slice = paymentRows.slice(i, i + chunkSize);
    await exec(
      `INSERT INTO payments (
         tenant_id, doc_id, client_id, client_name, member_id, branch_id,
         date_iso, month_prefix, method_lower, status_lower, package_type, package_category,
         sales_rep_id, sales_name_lower, coach_name_lower,
         amount, amount_paid, collected, remaining,
         is_on_hold, is_deleted, receipt_number, data, created_at, updated_at
       )
       SELECT
         t.tenant_id, t.doc_id, t.client_id, t.client_name, t.member_id, t.branch_id,
         t.date_iso, t.month_prefix, t.method_lower, t.status_lower, t.package_type, t.package_category,
         t.sales_rep_id, t.sales_name_lower, t.coach_name_lower,
         t.amount, t.amount_paid, t.collected, t.remaining,
         t.is_on_hold, t.is_deleted, t.receipt_number, t.data_json::jsonb, t.created_at, t.updated_at
       FROM UNNEST(
         $1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[],
         $7::text[], $8::text[], $9::text[], $10::text[], $11::text[], $12::text[],
         $13::text[], $14::text[], $15::text[],
         $16::numeric[], $17::numeric[], $18::numeric[], $19::numeric[],
         $20::bool[], $21::bool[], $22::text[], $23::text[], $24::bigint[], $25::bigint[]
       ) AS t(
         tenant_id, doc_id, client_id, client_name, member_id, branch_id,
         date_iso, month_prefix, method_lower, status_lower, package_type, package_category,
         sales_rep_id, sales_name_lower, coach_name_lower,
         amount, amount_paid, collected, remaining,
         is_on_hold, is_deleted, receipt_number, data_json, created_at, updated_at
       )
       ON CONFLICT (tenant_id, doc_id) DO UPDATE SET
         client_id = EXCLUDED.client_id,
         client_name = EXCLUDED.client_name,
         member_id = EXCLUDED.member_id,
         branch_id = EXCLUDED.branch_id,
         date_iso = EXCLUDED.date_iso,
         month_prefix = EXCLUDED.month_prefix,
         method_lower = EXCLUDED.method_lower,
         status_lower = EXCLUDED.status_lower,
         package_type = EXCLUDED.package_type,
         package_category = EXCLUDED.package_category,
         sales_rep_id = EXCLUDED.sales_rep_id,
         sales_name_lower = EXCLUDED.sales_name_lower,
         coach_name_lower = EXCLUDED.coach_name_lower,
         amount = EXCLUDED.amount,
         amount_paid = EXCLUDED.amount_paid,
         collected = EXCLUDED.collected,
         remaining = EXCLUDED.remaining,
         is_on_hold = EXCLUDED.is_on_hold,
         is_deleted = EXCLUDED.is_deleted,
         receipt_number = EXCLUDED.receipt_number,
         data = EXCLUDED.data,
         updated_at = EXCLUDED.updated_at`,
      [
        slice.map((r) => r.tenant_id),
        slice.map((r) => r.doc_id),
        slice.map((r) => r.client_id),
        slice.map((r) => r.client_name),
        slice.map((r) => r.member_id),
        slice.map((r) => r.branch_id),
        slice.map((r) => r.date_iso),
        slice.map((r) => r.month_prefix),
        slice.map((r) => r.method_lower),
        slice.map((r) => r.status_lower),
        slice.map((r) => r.package_type),
        slice.map((r) => r.package_category),
        slice.map((r) => r.sales_rep_id),
        slice.map((r) => r.sales_name_lower),
        slice.map((r) => r.coach_name_lower),
        slice.map((r) => r.amount),
        slice.map((r) => r.amount_paid),
        slice.map((r) => r.collected),
        slice.map((r) => r.remaining),
        slice.map((r) => r.is_on_hold),
        slice.map((r) => r.is_deleted),
        slice.map((r) => r.receipt_number),
        slice.map((r) => r.data_json),
        slice.map((r) => r.created_at),
        slice.map((r) => r.updated_at),
      ]
    );
    counts.payments += slice.length;
  }

  // 4. Upsert crm_activity_logs (partitioned by created_at)
  const crmRows = Array.from(crmLogsMap.values());
  for (let i = 0; i < crmRows.length; i += chunkSize) {
    const slice = crmRows.slice(i, i + chunkSize);
    await exec(
      `INSERT INTO crm_activity_logs (
         tenant_id, log_id, activity_kind, client_id, member_id, member_phone,
         call_type, author, branch_id, summary_text, created_at, data, created_at_ms, updated_at_ms
       )
       SELECT
         t.tenant_id, t.log_id, t.activity_kind, t.client_id, t.member_id, t.member_phone,
         t.call_type, t.author, t.branch_id, t.summary_text, t.created_at::timestamptz,
         t.data_json::jsonb, t.created_at_ms, t.updated_at_ms
       FROM UNNEST(
         $1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[],
         $7::text[], $8::text[], $9::text[], $10::text[], $11::text[],
         $12::text[], $13::bigint[], $14::bigint[]
       ) AS t(
         tenant_id, log_id, activity_kind, client_id, member_id, member_phone,
         call_type, author, branch_id, summary_text, created_at,
         data_json, created_at_ms, updated_at_ms
       )
       ON CONFLICT (tenant_id, log_id, created_at) DO UPDATE SET
         client_id = EXCLUDED.client_id,
         member_id = EXCLUDED.member_id,
         member_phone = EXCLUDED.member_phone,
         call_type = EXCLUDED.call_type,
         author = EXCLUDED.author,
         branch_id = EXCLUDED.branch_id,
         summary_text = EXCLUDED.summary_text,
         data = EXCLUDED.data,
         updated_at_ms = EXCLUDED.updated_at_ms`,
      [
        slice.map((r) => r.tenant_id),
        slice.map((r) => r.log_id),
        slice.map((r) => r.activity_kind),
        slice.map((r) => r.client_id),
        slice.map((r) => r.member_id),
        slice.map((r) => r.member_phone),
        slice.map((r) => r.call_type),
        slice.map((r) => r.author),
        slice.map((r) => r.branch_id),
        slice.map((r) => r.summary_text),
        slice.map((r) => r.created_at),
        slice.map((r) => r.data_json),
        slice.map((r) => r.created_at_ms),
        slice.map((r) => r.updated_at_ms),
      ]
    );
    counts.crm_activity_logs += slice.length;
  }

  // 5. Upsert class_schedules
  const scheduleRows = Array.from(schedulesMap.values());
  for (let i = 0; i < scheduleRows.length; i += chunkSize) {
    const slice = scheduleRows.slice(i, i + chunkSize);
    await exec(
      `INSERT INTO class_schedules (
         tenant_id, class_id, branch_id, title, category, instructor_id, instructor_name,
         date_iso, start_time, end_time, capacity, booked_count, waitlist_count,
         attendees, waitlist, data, created_at, updated_at
       )
       SELECT
         t.tenant_id, t.class_id, t.branch_id, t.title, t.category,
         NULLIF(t.instructor_id, ''), NULLIF(t.instructor_name, ''),
         t.date_iso, NULLIF(t.start_time, '')::timestamptz, NULLIF(t.end_time, '')::timestamptz,
         t.capacity, t.booked_count, t.waitlist_count,
         t.attendees_json::jsonb, t.waitlist_json::jsonb, t.data_json::jsonb, t.created_at, t.updated_at
       FROM UNNEST(
         $1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[],
         $8::text[], $9::text[], $10::text[], $11::int[], $12::int[], $13::int[],
         $14::text[], $15::text[], $16::text[], $17::bigint[], $18::bigint[]
       ) AS t(
         tenant_id, class_id, branch_id, title, category, instructor_id, instructor_name,
         date_iso, start_time, end_time, capacity, booked_count, waitlist_count,
         attendees_json, waitlist_json, data_json, created_at, updated_at
       )
       ON CONFLICT (tenant_id, class_id) DO UPDATE SET
         branch_id = EXCLUDED.branch_id,
         title = EXCLUDED.title,
         category = EXCLUDED.category,
         instructor_id = EXCLUDED.instructor_id,
         instructor_name = EXCLUDED.instructor_name,
         date_iso = EXCLUDED.date_iso,
         start_time = EXCLUDED.start_time,
         end_time = EXCLUDED.end_time,
         capacity = EXCLUDED.capacity,
         booked_count = EXCLUDED.booked_count,
         waitlist_count = EXCLUDED.waitlist_count,
         attendees = EXCLUDED.attendees,
         waitlist = EXCLUDED.waitlist,
         data = EXCLUDED.data,
         updated_at = EXCLUDED.updated_at`,
      [
        slice.map((r) => r.tenant_id),
        slice.map((r) => r.class_id),
        slice.map((r) => r.branch_id),
        slice.map((r) => r.title),
        slice.map((r) => r.category),
        slice.map((r) => r.instructor_id ?? ''),
        slice.map((r) => r.instructor_name ?? ''),
        slice.map((r) => r.date_iso),
        slice.map((r) => r.start_time ?? ''),
        slice.map((r) => r.end_time ?? ''),
        slice.map((r) => r.capacity),
        slice.map((r) => r.booked_count),
        slice.map((r) => r.waitlist_count),
        slice.map((r) => r.attendees_json),
        slice.map((r) => r.waitlist_json),
        slice.map((r) => r.data_json),
        slice.map((r) => r.created_at),
        slice.map((r) => r.updated_at),
      ]
    );
    counts.class_schedules += slice.length;
  }

  // 6. Upsert fs_docs_mt for all remaining low-volume collections
  const fsDocRows = Array.from(fsDocsMtMap.values());
  for (let i = 0; i < fsDocRows.length; i += chunkSize) {
    const slice = fsDocRows.slice(i, i + chunkSize);
    await exec(
      `INSERT INTO fs_docs_mt (tenant_id, col_path, doc_id, data, created_at, updated_at)
       SELECT t.tenant_id, t.col_path, t.doc_id, t.data_json::jsonb, t.created_at, t.updated_at
       FROM UNNEST($1::text[], $2::text[], $3::text[], $4::text[], $5::bigint[], $6::bigint[])
         AS t(tenant_id, col_path, doc_id, data_json, created_at, updated_at)
       ON CONFLICT (tenant_id, col_path, doc_id) DO UPDATE SET
         data = EXCLUDED.data,
         updated_at = EXCLUDED.updated_at`,
      [
        slice.map((r) => r.tenant_id),
        slice.map((r) => r.col_path),
        slice.map((r) => r.doc_id),
        slice.map((r) => r.data_json),
        slice.map((r) => r.created_at),
        slice.map((r) => r.updated_at),
      ]
    );
    counts.fs_docs_mt += slice.length;
  }

  // 7. Bump fs_meta_mt for touched collections when requested
  if (options?.bumpMetaMt !== false) {
    const allTouchedCols = new Set<string>(touchedMtCols);
    if (clientRows.length > 0) allTouchedCols.add('clients');
    if (attendanceRows.length > 0) allTouchedCols.add('attendance');
    if (paymentRows.length > 0) allTouchedCols.add('payments');
    if (crmRows.length > 0) allTouchedCols.add('callCenterLog');
    if (scheduleRows.length > 0) allTouchedCols.add('classSchedules');

    if (allTouchedCols.size > 0) {
      const nowMs = options?.nowMs ?? Date.now();
      const colList = Array.from(allTouchedCols);
      await exec(
        `INSERT INTO fs_meta_mt (tenant_id, col_path, version, updated_at)
         SELECT $1, c, 1, $3
         FROM UNNEST($2::text[]) AS c
         ON CONFLICT (tenant_id, col_path) DO UPDATE SET
           version = fs_meta_mt.version + 1,
           updated_at = EXCLUDED.updated_at`,
        [tenantId, colList, nowMs]
      );
    }
  }

  return counts;
}

export async function deleteNormalizedBatch(
  exec: GenericPgExec,
  tenantId: string,
  deletes: NormalizedDeleteInput[]
): Promise<void> {
  if (deletes.length === 0) return;

  const clientIds: string[] = [];
  const attendanceIds: string[] = [];
  const paymentIds: string[] = [];
  const crmLogIds: string[] = [];
  const scheduleIds: string[] = [];
  const mtCols: string[] = [];
  const mtIds: string[] = [];

  for (const d of deletes) {
    const cls = classifyNormalizedCollection(d.col);
    switch (cls.kind) {
      case 'clients':
        clientIds.push(d.id);
        break;
      case 'attendance_logs': {
        const subMatch = d.col.match(/^clients\/([^/]+)\/attendance_history$/);
        attendanceIds.push(subMatch ? `ah_${subMatch[1]}_${d.id}` : d.id);
        break;
      }
      case 'payments':
        paymentIds.push(d.id);
        break;
      case 'crm_activity_logs': {
        if (d.col === 'callCenterLog') crmLogIds.push(`ccl_${d.id}`);
        else {
          const intMatch = d.col.match(/^clients\/([^/]+)\/interactions$/);
          const cmtMatch = d.col.match(/^clients\/([^/]+)\/comments$/);
          if (intMatch) crmLogIds.push(`int_${intMatch[1]}_${d.id}`);
          else if (cmtMatch) crmLogIds.push(`cmt_${cmtMatch[1]}_${d.id}`);
        }
        break;
      }
      case 'class_schedules':
        scheduleIds.push(d.id);
        break;
      case 'fs_docs_mt':
        mtCols.push(d.col);
        mtIds.push(d.id);
        break;
    }
  }

  if (clientIds.length > 0) {
    await exec(`DELETE FROM clients WHERE tenant_id = $1 AND doc_id = ANY($2::text[])`, [
      tenantId,
      clientIds,
    ]);
  }
  if (attendanceIds.length > 0) {
    await exec(`DELETE FROM attendance_logs WHERE tenant_id = $1 AND doc_id = ANY($2::text[])`, [
      tenantId,
      attendanceIds,
    ]);
  }
  if (paymentIds.length > 0) {
    await exec(`DELETE FROM payments WHERE tenant_id = $1 AND doc_id = ANY($2::text[])`, [
      tenantId,
      paymentIds,
    ]);
  }
  if (crmLogIds.length > 0) {
    await exec(`DELETE FROM crm_activity_logs WHERE tenant_id = $1 AND log_id = ANY($2::text[])`, [
      tenantId,
      crmLogIds,
    ]);
  }
  if (scheduleIds.length > 0) {
    await exec(`DELETE FROM class_schedules WHERE tenant_id = $1 AND class_id = ANY($2::text[])`, [
      tenantId,
      scheduleIds,
    ]);
  }
  if (mtIds.length > 0) {
    await exec(
      `DELETE FROM fs_docs_mt d
       USING UNNEST($2::text[], $3::text[]) AS t(col_path, doc_id)
       WHERE d.tenant_id = $1 AND d.col_path = t.col_path AND d.doc_id = t.doc_id`,
      [tenantId, mtCols, mtIds]
    );
  }
}
