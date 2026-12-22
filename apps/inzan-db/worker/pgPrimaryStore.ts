import {
  withTenantTx,
  type PgPoolFactory,
  type PgTxClient,
  type PostgresEnvBindings,
} from './pgClient';
import {
  applyFieldOps,
  executeQueryInMemory,
  type SerializedQuery,
  type StoredDoc,
} from '../shared/queryEngine';
import {
  classifyNormalizedCollection,
  normalizeEgyptPhoneShared,
} from '../shared/normalizedExtractors';
import {
  deleteNormalizedBatch,
  upsertNormalizedBatch,
  type NormalizedDeleteInput,
  type NormalizedMutationInput,
} from '../shared/normalizedPgWriter';
import {
  getMemberCodeVariantsWorker,
  normalizeClientSearchQuery,
  normalizeEgyptPhoneWorker,
  projectSlimClientDoc,
  scoreClientDocMatch,
} from './clientSearch';
import type { SecondaryMutationOp } from '../shared/secondaryStore';

export type PrimaryBackendKind = 'd1' | 'postgres';

const PG_NOT_EXCLUDED_DUP =
  "NOT COALESCE((data->>'excludeFromTotals')::boolean, FALSE) AND NOT COALESCE((data->>'isDuplicate')::boolean, FALSE)";
const PG_IS_EXCLUDED_DUP =
  "(COALESCE((data->>'excludeFromTotals')::boolean, FALSE) OR COALESCE((data->>'isDuplicate')::boolean, FALSE))";
const PG_NOT_EXCLUDED_DUP_P =
  "NOT COALESCE((p.data->>'excludeFromTotals')::boolean, FALSE) AND NOT COALESCE((p.data->>'isDuplicate')::boolean, FALSE)";

export interface PrimaryBackendEnv extends PostgresEnvBindings {
  PRIMARY_BACKEND?: string;
}

export function resolvePrimaryBackend(env: PrimaryBackendEnv): PrimaryBackendKind {
  const configured = String(env.PRIMARY_BACKEND || '').trim().toLowerCase();
  if (configured !== 'postgres') return 'd1';
  if (!env.HYPERDRIVE?.connectionString && !env.NEON_DATABASE_URL) return 'd1';
  return 'postgres';
}

export function isTransientPgPrimaryError(err: unknown): boolean {
  if (!err) return false;
  const anyErr = err as { status?: number; code?: string; message?: string };
  const msg = String(anyErr.message || err).toLowerCase();
  // Always treat billing/quota/suspension/rate-limit errors as failover-eligible even when status is 4xx (402/403/429)
  if (
    anyErr.status === 402 ||
    anyErr.status === 429 ||
    msg.includes('quota') ||
    msg.includes('exceeded') ||
    msg.includes('suspended') ||
    msg.includes('disabled') ||
    msg.includes('compute') ||
    msg.includes('402') ||
    msg.includes('429')
  ) {
    return true;
  }
  if (anyErr.status && anyErr.status >= 400 && anyErr.status < 500) {
    return false;
  }
  if (msg.includes('no document to update') || msg.includes('invalid tenant_id')) {
    return false;
  }
  return (
    msg.includes('timeout') ||
    msg.includes('connect') ||
    msg.includes('econn') ||
    msg.includes('enotfound') ||
    msg.includes('hyperdrive') ||
    msg.includes('socket') ||
    msg.includes('terminated') ||
    msg.includes('too many clients') ||
    msg.includes('connection') ||
    msg.includes('transfer') ||
    msg.includes('storage') ||
    msg.includes('53100') ||
    msg.includes('53300') ||
    msg.includes('57p') ||
    msg.includes('080') ||
    msg.includes('postgres')
  );
}

function parseJsonbObj(raw: unknown): Record<string, unknown> {
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  return {};
}

function extractClientSubcollectionParent(colPath: string): string | null {
  const m = /^clients\/([^/]+)\/(interactions|comments|attendance_history)$/.exec(colPath);
  return m?.[1] ?? null;
}

async function readDocFromNormalizedTx(
  tx: PgTxClient,
  tenantId: string,
  col: string,
  id: string
): Promise<StoredDoc | null> {
  const kind = classifyNormalizedCollection(col);
  if (kind.kind === 'clients') {
    const res = await tx.query<{
      doc_id: string;
      data: unknown;
      created_at: string | number;
      updated_at: string | number;
    }>(
      `SELECT doc_id, data, created_at, updated_at
       FROM clients
       WHERE tenant_id = $1 AND doc_id = $2
       LIMIT 1`,
      [tenantId, id]
    );
    const r = res.rows[0];
    return r
      ? {
          id: r.doc_id,
          data: parseJsonbObj(r.data),
          createdAt: Number(r.created_at),
          updatedAt: Number(r.updated_at),
        }
      : null;
  }

  if (kind.kind === 'payments') {
    const res = await tx.query<{
      doc_id: string;
      data: unknown;
      created_at: string | number;
      updated_at: string | number;
    }>(
      `SELECT doc_id, data, created_at, updated_at
       FROM payments
       WHERE tenant_id = $1 AND doc_id = $2
       LIMIT 1`,
      [tenantId, id]
    );
    const r = res.rows[0];
    return r
      ? {
          id: r.doc_id,
          data: parseJsonbObj(r.data),
          createdAt: Number(r.created_at),
          updatedAt: Number(r.updated_at),
        }
      : null;
  }

  if (kind.kind === 'class_schedules') {
    const res = await tx.query<{
      class_id: string;
      data: unknown;
      created_at: string | number;
      updated_at: string | number;
    }>(
      `SELECT class_id, data, created_at, updated_at
       FROM class_schedules
       WHERE tenant_id = $1 AND class_id = $2
       LIMIT 1`,
      [tenantId, id]
    );
    const r = res.rows[0];
    return r
      ? {
          id: r.class_id,
          data: parseJsonbObj(r.data),
          createdAt: Number(r.created_at),
          updatedAt: Number(r.updated_at),
        }
      : null;
  }

  if (kind.kind === 'attendance_logs') {
    const sourceType = kind.isSubcollection ? 'attendance_history' : 'attendance';
    const clientParent = kind.isSubcollection ? extractClientSubcollectionParent(col) : null;
    const res = await tx.query<{
      doc_id: string;
      data: unknown;
      created_at: string | number;
      updated_at: string | number;
    }>(
      clientParent
        ? `SELECT doc_id, data, created_at, updated_at
           FROM attendance_logs
           WHERE tenant_id = $1 AND doc_id = $2 AND source_type = $3 AND client_id = $4
           ORDER BY check_in_at DESC
           LIMIT 1`
        : `SELECT doc_id, data, created_at, updated_at
           FROM attendance_logs
           WHERE tenant_id = $1 AND doc_id = $2 AND source_type = $3
           ORDER BY check_in_at DESC
           LIMIT 1`,
      clientParent ? [tenantId, id, sourceType, clientParent] : [tenantId, id, sourceType]
    );
    const r = res.rows[0];
    return r
      ? {
          id: r.doc_id,
          data: parseJsonbObj(r.data),
          createdAt: Number(r.created_at),
          updatedAt: Number(r.updated_at),
        }
      : null;
  }

  if (kind.kind === 'crm_activity_logs') {
    const clientParent = extractClientSubcollectionParent(col);
    const res = await tx.query<{
      log_id: string;
      data: unknown;
      created_at_ms: string | number;
      updated_at_ms: string | number;
    }>(
      clientParent
        ? `SELECT log_id, data, created_at_ms, updated_at_ms
           FROM crm_activity_logs
           WHERE tenant_id = $1 AND log_id = $2 AND activity_kind = $3 AND client_id = $4
           ORDER BY created_at DESC
           LIMIT 1`
        : `SELECT log_id, data, created_at_ms, updated_at_ms
           FROM crm_activity_logs
           WHERE tenant_id = $1 AND log_id = $2 AND activity_kind = $3
           ORDER BY created_at DESC
           LIMIT 1`,
      clientParent ? [tenantId, id, kind.activityKind, clientParent] : [tenantId, id, kind.activityKind]
    );
    const r = res.rows[0];
    return r
      ? {
          id: r.log_id,
          data: parseJsonbObj(r.data),
          createdAt: Number(r.created_at_ms),
          updatedAt: Number(r.updated_at_ms),
        }
      : null;
  }

  const res = await tx.query<{
    doc_id: string;
    data: unknown;
    created_at: string | number;
    updated_at: string | number;
  }>(
    `SELECT doc_id, data, created_at, updated_at
     FROM fs_docs_mt
     WHERE tenant_id = $1 AND col_path = $2 AND doc_id = $3
     LIMIT 1`,
    [tenantId, col, id]
  );
  const r = res.rows[0];
  return r
    ? {
        id: r.doc_id,
        data: parseJsonbObj(r.data),
        createdAt: Number(r.created_at),
        updatedAt: Number(r.updated_at),
      }
    : null;
}

export async function pgGetDashboardSummary(
  env: PostgresEnvBindings,
  tenantId: string,
  options: { today: string; monthPrefix: string; poolFactory?: PgPoolFactory }
): Promise<{
  activeMembers: number;
  nearlyExpiredMembers: number;
  holdMembers: number;
  expiredMembers: number;
  totalLeads: number;
  totalClients: number;
  todayCheckIns: number;
  todayRevenue: number;
  todayPaymentsCount: number;
  monthRevenue: number;
  monthPaymentsCount: number;
  today: string;
  monthPrefix: string;
  source: 'postgres';
}> {
  return withTenantTx(
    env,
    tenantId,
    async (tx, safeTenant) => {
      const [clientsRes, attRes, payRes] = await Promise.all([
        tx.query<{
          active_members: string | number;
          nearly_expired_members: string | number;
          hold_members: string | number;
          expired_members: string | number;
          total_leads: string | number;
          total_clients: string | number;
        }>(
          `SELECT
             COALESCE(SUM(CASE WHEN status_lower = 'active' THEN 1 ELSE 0 END), 0)::bigint AS active_members,
             COALESCE(SUM(CASE WHEN status_lower IN ('nearly expired', 'nearly_expired') OR is_nearly_expired THEN 1 ELSE 0 END), 0)::bigint AS nearly_expired_members,
             COALESCE(SUM(CASE WHEN status_lower IN ('hold', 'frozen') THEN 1 ELSE 0 END), 0)::bigint AS hold_members,
             COALESCE(SUM(CASE WHEN status_lower = 'expired' THEN 1 ELSE 0 END), 0)::bigint AS expired_members,
             COALESCE(SUM(CASE WHEN status_lower = 'lead' THEN 1 ELSE 0 END), 0)::bigint AS total_leads,
             COUNT(*)::bigint AS total_clients
           FROM clients
           WHERE tenant_id = $1
             AND NOT is_deleted
             AND status_lower <> 'merged'
             AND merged_into IS NULL`,
          [safeTenant]
        ),
        tx.query<{ today_check_ins: string | number }>(
          `SELECT COUNT(*)::bigint AS today_check_ins
           FROM attendance_logs
           WHERE tenant_id = $1 AND date_iso = $2 AND source_type = 'attendance'`,
          [safeTenant, options.today]
        ),
        tx.query<{
          month_revenue: string | number;
          month_payments_count: string | number;
          today_revenue: string | number;
          today_payments_count: string | number;
        }>(
          `SELECT
             COALESCE(SUM(CASE WHEN month_prefix = $2 THEN collected ELSE 0 END), 0)::double precision AS month_revenue,
             COALESCE(SUM(CASE WHEN month_prefix = $2 THEN 1 ELSE 0 END), 0)::bigint AS month_payments_count,
             COALESCE(SUM(CASE WHEN date_iso = $3 THEN collected ELSE 0 END), 0)::double precision AS today_revenue,
             COALESCE(SUM(CASE WHEN date_iso = $3 THEN 1 ELSE 0 END), 0)::bigint AS today_payments_count
           FROM payments
           WHERE tenant_id = $1
             AND NOT is_deleted
             AND status_lower = 'paid'
             AND ${PG_NOT_EXCLUDED_DUP}
             AND month_prefix >= $2`,
          [safeTenant, options.monthPrefix, options.today]
        ),
      ]);

      const c = clientsRes.rows[0];
      const a = attRes.rows[0];
      const p = payRes.rows[0];

      return {
        activeMembers: Number(c?.active_members ?? 0),
        nearlyExpiredMembers: Number(c?.nearly_expired_members ?? 0),
        holdMembers: Number(c?.hold_members ?? 0),
        expiredMembers: Number(c?.expired_members ?? 0),
        totalLeads: Number(c?.total_leads ?? 0),
        totalClients: Number(c?.total_clients ?? 0),
        todayCheckIns: Number(a?.today_check_ins ?? 0),
        todayRevenue: Number(p?.today_revenue ?? 0),
        todayPaymentsCount: Number(p?.today_payments_count ?? 0),
        monthRevenue: Number(p?.month_revenue ?? 0),
        monthPaymentsCount: Number(p?.month_payments_count ?? 0),
        today: options.today,
        monthPrefix: options.monthPrefix,
        source: 'postgres',
      };
    },
    { poolFactory: options.poolFactory }
  );
}

function buildClientTextSearchPredicate(
  parsed: ReturnType<typeof normalizeClientSearchQuery>,
  params: unknown[]
): string {
  const tokenConds: string[] = [];
  for (const tok of parsed.tokens) {
    params.push(`%${tok}%`);
    const pIdx = `$${params.length}`;
    tokenConds.push(
      `(name ILIKE ${pIdx} OR normalized_phone ILIKE ${pIdx} OR phone ILIKE ${pIdx} OR COALESCE(data->>'mobile', '') ILIKE ${pIdx} OR COALESCE(data->>'whatsapp', '') ILIKE ${pIdx} OR COALESCE(data->>'accountNumber', '') ILIKE ${pIdx} OR member_id ILIKE ${pIdx} OR barcode ILIKE ${pIdx} OR card_id ILIKE ${pIdx} OR redgits_id ILIKE ${pIdx} OR lead_id ILIKE ${pIdx} OR doc_id ILIKE ${pIdx} OR email_lower ILIKE ${pIdx} OR COALESCE(data->>'secondaryBarcodes', '') ILIKE ${pIdx} OR COALESCE(data->>'mergedMemberIds', '') ILIKE ${pIdx})`
    );
  }

  if (parsed.isNumericLike && parsed.coreDigits.length >= 3) {
    params.push(`%${parsed.coreDigits}%`);
    const cIdx = `$${params.length}`;
    const coreExpr = `(normalized_phone ILIKE ${cIdx} OR phone ILIKE ${cIdx} OR COALESCE(data->>'mobile', '') ILIKE ${cIdx} OR COALESCE(data->>'whatsapp', '') ILIKE ${cIdx} OR COALESCE(data->>'accountNumber', '') ILIKE ${cIdx} OR member_id ILIKE ${cIdx} OR lead_id ILIKE ${cIdx} OR barcode ILIKE ${cIdx} OR card_id ILIKE ${cIdx} OR redgits_id ILIKE ${cIdx} OR doc_id ILIKE ${cIdx} OR COALESCE(data->>'secondaryBarcodes', '') ILIKE ${cIdx} OR COALESCE(data->>'mergedMemberIds', '') ILIKE ${cIdx})`;
    if (tokenConds.length > 1) {
      return `(${coreExpr} OR (${tokenConds.join(' AND ')}))`;
    }
    return coreExpr;
  }

  return tokenConds.length > 0 ? `(${tokenConds.join(' AND ')})` : 'TRUE';
}

export async function pgSearchClients(
  env: PostgresEnvBindings,
  tenantId: string,
  options: {
    q: string;
    scope?: 'id' | 'all';
    limit?: number;
    includeFull?: boolean;
    poolFactory?: PgPoolFactory;
  }
): Promise<{ docs: StoredDoc[]; total: number; source: 'postgres' }> {
  const parsed = normalizeClientSearchQuery(options.q);
  if (!parsed.normalized) {
    return { docs: [], total: 0, source: 'postgres' };
  }
  const scope = options.scope === 'id' ? 'id' : 'all';
  const limit = Math.max(1, Math.min(60, Math.floor(options.limit ?? 25)));

  return withTenantTx(
    env,
    tenantId,
    async (tx, safeTenant) => {
      const params: unknown[] = [safeTenant];
      const searchPred = buildClientTextSearchPredicate(parsed, params);
      const res = await tx.query<{
        doc_id: string;
        data: unknown;
        created_at: string | number;
        updated_at: string | number;
      }>(
        `SELECT doc_id, data, created_at, updated_at
         FROM clients
         WHERE tenant_id = $1 AND NOT is_deleted AND status_lower <> 'merged' AND merged_into IS NULL AND ${searchPred}
         ORDER BY updated_at DESC
         LIMIT 160`,
        params
      );

      const scored: Array<{ doc: StoredDoc; score: number }> = [];
      for (const r of res.rows) {
        const doc: StoredDoc = {
          id: r.doc_id,
          data: parseJsonbObj(r.data),
          createdAt: Number(r.created_at),
          updatedAt: Number(r.updated_at),
        };
        const s = scoreClientDocMatch(doc, parsed, scope);
        if (s > 0) scored.push({ doc, score: s });
      }
      scored.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return (b.doc.updatedAt ?? 0) - (a.doc.updatedAt ?? 0);
      });

      const docs = scored
        .slice(0, limit)
        .map((item) => (options.includeFull ? item.doc : projectSlimClientDoc(item.doc)));

      return { docs, total: scored.length, source: 'postgres' };
    },
    { poolFactory: options.poolFactory }
  );
}

export async function pgGetRecentLeads(
  env: PostgresEnvBindings,
  tenantId: string,
  options: {
    limit?: number;
    poolFactory?: PgPoolFactory;
  } = {}
): Promise<{ docs: StoredDoc[]; total: number; source: 'postgres' }> {
  const limit = Math.max(1, Math.min(25, Math.floor(options.limit ?? 10)));
  return withTenantTx(
    env,
    tenantId,
    async (tx, safeTenant) => {
      const res = await tx.query<{
        doc_id: string;
        data: unknown;
        created_at: string | number;
        updated_at: string | number;
      }>(
        `SELECT doc_id, data, created_at, updated_at
         FROM clients
         WHERE tenant_id = $1
           AND NOT is_deleted
           AND status_lower = 'lead'
           AND merged_into IS NULL
         ORDER BY COALESCE(NULLIF(created_at_iso, ''), TO_CHAR(TO_TIMESTAMP(created_at / 1000.0) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) DESC, created_at DESC
         LIMIT $2`,
        [safeTenant, limit]
      );
      const docs = res.rows.map((r) =>
        projectSlimClientDoc({
          id: r.doc_id,
          data: parseJsonbObj(r.data),
          createdAt: Number(r.created_at),
          updatedAt: Number(r.updated_at),
        })
      );
      return { docs, total: docs.length, source: 'postgres' };
    },
    { poolFactory: options.poolFactory }
  );
}

const PG_IS_BLACKLISTED_SQL =
  "(COALESCE(data->>'isBlacklisted','') = 'true' OR status_lower = 'blacklisted' OR sales_name_lower ~ '^black[\\\\s_-]*list$' OR LOWER(COALESCE(sales_rep,'')) ~ '^black[\\\\s_-]*list$' OR LOWER(COALESCE(data->>'assignedTo','')) IN ('redgits-rep-black-list','black-list','blacklist'))";

const PG_IS_OUT_OF_SELECTION_SQL =
  "(COALESCE(data->>'outOfSelection','') = 'true' OR LOWER(COALESCE(data->>'stage','')) IN ('lost','out of selection') OR LOWER(COALESCE(data->>'interest','')) = 'not interested' OR LOWER(COALESCE(category,'')) IN ('out of area zone','social class','price','ladies only','morning session'))";

const PG_HAS_PAID_PACKAGE_SQL =
  "(jsonb_typeof(packages) = 'array' AND EXISTS (SELECT 1 FROM jsonb_array_elements(packages) AS pkg WHERE LOWER(TRIM(COALESCE(pkg->>'packageType', pkg->>'name', pkg->>'title', ''))) NOT IN ('none','prospect','lead','guest','unassigned','n/a','-','—')))";

const PG_IS_CONVERTED_SQL =
  `(NOT ${PG_IS_BLACKLISTED_SQL} AND status_lower <> 'expired' AND NOT ${PG_IS_OUT_OF_SELECTION_SQL} AND (LOWER(COALESCE(data->>'stage','')) IN ('converted','won') OR status_lower IN ('active','nearly expired','nearly_expired','hold','frozen') OR ${PG_HAS_PAID_PACKAGE_SQL} OR (status_lower <> 'lead' AND LOWER(TRIM(COALESCE(data->>'packageType',''))) NOT IN ('','none','prospect','lead','guest','unassigned','n/a','-','—'))))`;

const PG_IS_EXPIRED_MEMBER_SQL =
  `(NOT ${PG_IS_BLACKLISTED_SQL} AND COALESCE(data->>'outOfSelection','') <> 'true' AND status_lower = 'expired')`;

const PG_IS_OPEN_LEAD_SQL =
  `(NOT ${PG_IS_BLACKLISTED_SQL} AND NOT ${PG_IS_EXPIRED_MEMBER_SQL} AND NOT ${PG_IS_CONVERTED_SQL} AND NOT ${PG_IS_OUT_OF_SELECTION_SQL})`;

const PG_IS_NO_ANSWER_SQL =
  "(LOWER(COALESCE(data->>'stage','')) ~ '(no.?answer|not.?answered|\\\\bna\\\\b)' OR LOWER(COALESCE(category,'')) ~ '(no.?answer|not.?answered)' OR LOWER(COALESCE(data->'lastCall'->>'outcome','')) ~ '(no.?answer|not.?answered)')";

const PG_IS_WALKIN_SQL =
  "(LOWER(COALESCE(data->>'source', come_from, '')) IN ('walk-in','walk in') OR COALESCE(data->>'isWalkIn','') = 'true')";

const PG_IS_FOLLOWING_SQL =
  `(NOT ${PG_IS_NO_ANSWER_SQL} AND (LOWER(COALESCE(data->>'stage','')) IN ('contacted','follow-up','follow up','interested','trial','trial/visit','negotiation','qualified','booked','proposal') OR COALESCE(data->>'nextFollowUpDate', data->>'nextReminderDate', '') <> '' OR LOWER(COALESCE(data->'lastCall'->>'outcome','')) IN ('interested','scheduled trial')))`;

const PG_IS_ROTATED_SQL =
  "(COALESCE(data->>'transferredFrom', data->>'rotatedFrom', data->>'previousAssignee', '') <> '')";

const PG_IS_ASSIGNED_BY_MGR_SQL =
  "(COALESCE(data->>'assignedBy','') <> '' AND LOWER(COALESCE(data->>'assignedBy','')) <> 'system' AND COALESCE(data->>'assignedTo','') <> '')";

function shiftIsoDateDays(ymd: string, deltaDays: number): string {
  const ms = Date.parse(`${ymd}T00:00:00Z`);
  if (Number.isNaN(ms)) return ymd;
  return new Date(ms + deltaDays * 86_400_000).toISOString().slice(0, 10);
}

function buildSalesBucketPredicate(
  bucketParam: string,
  todayIso: string,
  params: unknown[]
): string | null {
  const b = bucketParam.trim().toLowerCase();
  if (!b || b === 'all') return null;
  if (b === 'expired_members') return PG_IS_EXPIRED_MEMBER_SQL;
  if (b === 'converted') return PG_IS_CONVERTED_SQL;
  if (b === 'out_of_selection') {
    return `(${PG_IS_BLACKLISTED_SQL} OR (NOT ${PG_IS_EXPIRED_MEMBER_SQL} AND NOT ${PG_IS_CONVERTED_SQL} AND ${PG_IS_OUT_OF_SELECTION_SQL}))`;
  }
  if (b === 'walkin') return `(${PG_IS_OPEN_LEAD_SQL} AND ${PG_IS_WALKIN_SQL})`;
  if (b === 'no_answer') return `(${PG_IS_OPEN_LEAD_SQL} AND ${PG_IS_NO_ANSWER_SQL})`;
  if (b === 'following') return `(${PG_IS_OPEN_LEAD_SQL} AND ${PG_IS_FOLLOWING_SQL})`;
  if (b === 'rotated') return `(${PG_IS_OPEN_LEAD_SQL} AND ${PG_IS_ROTATED_SQL})`;
  if (b === 'assigned_by_manager') return `(${PG_IS_OPEN_LEAD_SQL} AND ${PG_IS_ASSIGNED_BY_MGR_SQL})`;
  if (b === 'fresh') {
    const minus30 = shiftIsoDateDays(todayIso, -30);
    const minus60 = shiftIsoDateDays(todayIso, -60);
    const minus7 = shiftIsoDateDays(todayIso, -7);
    params.push(minus30, minus60, minus7);
    const p30 = `$${params.length - 2}`;
    const p60 = `$${params.length - 1}`;
    const p7 = `$${params.length}`;
    return `(${PG_IS_OPEN_LEAD_SQL} AND NOT ${PG_IS_NO_ANSWER_SQL} AND ((LOWER(COALESCE(data->>'stage','')) IN ('','new') AND (created_at_iso >= ${p30} OR (NOT has_last_call AND COALESCE(data->>'lastCalledAt', data->>'lastCallDate', data->>'lastContactDate', '') = '' AND created_at_iso >= ${p60}))) OR (created_at_iso >= ${p7} AND NOT ${PG_IS_FOLLOWING_SQL})))`;
  }
  return null;
}

export interface PgSalesHubSummaryResult {
  bucketCounts: {
    fresh: number;
    walkin: number;
    rotated: number;
    assigned_by_manager: number;
    following: number;
    no_answer: number;
    expired_members: number;
    out_of_selection: number;
    converted: number;
  };
  totalLeads: number;
  totalExpired: number;
  callsToday: number;
  followUpsDueToday: number;
  today: string;
  lastRedgitsSyncAt: string | null;
  lastRedgitsSyncStatus: string | null;
  lastRedgitsSyncError: string | null;
  source: 'postgres';
}

export async function pgGetSalesHubSummary(
  env: PostgresEnvBindings,
  tenantId: string,
  options: {
    today: string;
    repId?: string;
    repName?: string;
    poolFactory?: PgPoolFactory;
  }
): Promise<PgSalesHubSummaryResult> {
  const today = options.today;
  const minus30 = shiftIsoDateDays(today, -30);
  const minus60 = shiftIsoDateDays(today, -60);
  const minus7 = shiftIsoDateDays(today, -7);
  const repIdLower = String(options.repId || '').trim().toLowerCase();
  const repNameLower = String(options.repName || '').trim().toLowerCase();

  return withTenantTx(
    env,
    tenantId,
    async (tx, safeTenant) => {
      const clientParams: unknown[] = [safeTenant, today, minus30, minus60, minus7];
      const clientWhereParts: string[] = [
        'tenant_id = $1',
        'NOT is_deleted',
        "status_lower <> 'merged'",
        'merged_into IS NULL',
      ];
      if (repIdLower || repNameLower) {
        const repMatchVals = [repIdLower, repNameLower].filter(Boolean);
        clientParams.push(repMatchVals);
        const rIdx = `$${clientParams.length}`;
        clientWhereParts.push(
          `(sales_name_lower = ANY(${rIdx}) OR LOWER(COALESCE(sales_rep, '')) = ANY(${rIdx}) OR LOWER(COALESCE(data->>'assignedTo', '')) = ANY(${rIdx}) OR LOWER(COALESCE(data->>'salesRep', '')) = ANY(${rIdx}))`
        );
      }

      const freshCond = `(${PG_IS_OPEN_LEAD_SQL} AND NOT ${PG_IS_NO_ANSWER_SQL} AND ((LOWER(COALESCE(data->>'stage','')) IN ('','new') AND (created_at_iso >= $3 OR (NOT has_last_call AND COALESCE(data->>'lastCalledAt', data->>'lastCallDate', data->>'lastContactDate', '') = '' AND created_at_iso >= $4))) OR (created_at_iso >= $5 AND NOT ${PG_IS_FOLLOWING_SQL})))`;
      const outCond = `(${PG_IS_BLACKLISTED_SQL} OR (NOT ${PG_IS_EXPIRED_MEMBER_SQL} AND NOT ${PG_IS_CONVERTED_SQL} AND ${PG_IS_OUT_OF_SELECTION_SQL}))`;

      const aggRes = await tx.query<{
        fresh: string | number;
        walkin: string | number;
        rotated: string | number;
        assigned_by_manager: string | number;
        following: string | number;
        no_answer: string | number;
        expired_members: string | number;
        out_of_selection: string | number;
        converted: string | number;
        total_leads: string | number;
        total_expired: string | number;
        client_calls_today: string | number;
        follow_ups_due_today: string | number;
      }>(
        `SELECT
           COALESCE(SUM(CASE WHEN ${freshCond} THEN 1 ELSE 0 END), 0)::bigint AS fresh,
           COALESCE(SUM(CASE WHEN ${PG_IS_OPEN_LEAD_SQL} AND ${PG_IS_WALKIN_SQL} THEN 1 ELSE 0 END), 0)::bigint AS walkin,
           COALESCE(SUM(CASE WHEN ${PG_IS_OPEN_LEAD_SQL} AND ${PG_IS_ROTATED_SQL} THEN 1 ELSE 0 END), 0)::bigint AS rotated,
           COALESCE(SUM(CASE WHEN ${PG_IS_OPEN_LEAD_SQL} AND ${PG_IS_ASSIGNED_BY_MGR_SQL} THEN 1 ELSE 0 END), 0)::bigint AS assigned_by_manager,
           COALESCE(SUM(CASE WHEN ${PG_IS_OPEN_LEAD_SQL} AND ${PG_IS_FOLLOWING_SQL} THEN 1 ELSE 0 END), 0)::bigint AS following,
           COALESCE(SUM(CASE WHEN ${PG_IS_OPEN_LEAD_SQL} AND ${PG_IS_NO_ANSWER_SQL} THEN 1 ELSE 0 END), 0)::bigint AS no_answer,
           COALESCE(SUM(CASE WHEN ${PG_IS_EXPIRED_MEMBER_SQL} THEN 1 ELSE 0 END), 0)::bigint AS expired_members,
           COALESCE(SUM(CASE WHEN ${outCond} THEN 1 ELSE 0 END), 0)::bigint AS out_of_selection,
           COALESCE(SUM(CASE WHEN ${PG_IS_CONVERTED_SQL} THEN 1 ELSE 0 END), 0)::bigint AS converted,
           COALESCE(SUM(CASE WHEN status_lower = 'lead' THEN 1 ELSE 0 END), 0)::bigint AS total_leads,
           COALESCE(SUM(CASE WHEN status_lower = 'expired' THEN 1 ELSE 0 END), 0)::bigint AS total_expired,
           COALESCE(SUM(CASE WHEN (
             LEFT(COALESCE(data->>'lastCalledAt', ''), 10) = $2
             OR LEFT(COALESCE(data->>'lastCallDate', ''), 10) = $2
             OR LEFT(COALESCE(data->'lastCall'->>'date', ''), 10) = $2
             OR LEFT(COALESCE(data->>'lastContactDate', ''), 10) = $2
           ) THEN 1 ELSE 0 END), 0)::bigint AS client_calls_today,
           COALESCE(SUM(CASE WHEN ${PG_IS_OPEN_LEAD_SQL} AND (
             (COALESCE(data->>'nextFollowUpDate', '') ~ '^\\d{4}-\\d{2}-\\d{2}' AND LEFT(data->>'nextFollowUpDate', 10) <= $2)
             OR (COALESCE(data->>'nextReminderDate', '') ~ '^\\d{4}-\\d{2}-\\d{2}' AND LEFT(data->>'nextReminderDate', 10) <= $2)
           ) THEN 1 ELSE 0 END), 0)::bigint AS follow_ups_due_today
         FROM clients
         WHERE ${clientWhereParts.join(' AND ')}`,
        clientParams
      );

      const logParams: unknown[] = [safeTenant, today];
      let logAuthorFilter = '';
      if (repIdLower || repNameLower) {
        const repMatchVals = [repIdLower, repNameLower].filter(Boolean);
        logParams.push(repMatchVals);
        const lIdx = `$${logParams.length}`;
        logAuthorFilter = `AND (LOWER(author) = ANY(${lIdx}) OR LOWER(COALESCE(data->>'sales_rep_id', data->>'salesName', data->>'loggedBy', '')) = ANY(${lIdx}))`;
      }

      const [logCallsRes, syncStatusRes] = await Promise.all([
        tx
          .query<{ calls_cnt: string | number }>(
            `SELECT COUNT(*)::bigint AS calls_cnt
             FROM crm_activity_logs
             WHERE tenant_id = $1
               AND activity_kind IN ('call_center', 'interaction')
               AND created_at >= ($2::date)::timestamptz
               AND created_at < ($2::date + INTERVAL '1 day')::timestamptz
               ${logAuthorFilter}`,
            logParams
          )
          .catch(() => ({ rows: [{ calls_cnt: 0 }] })),
        tx
          .query<{ data: unknown }>(
            `SELECT data FROM fs_docs_mt
             WHERE tenant_id = $1 AND col_path = 'settings' AND doc_id = 'redgits_sync_status'
             LIMIT 1`,
            [safeTenant]
          )
          .catch(() => ({ rows: [] })),
      ]);

      const row = aggRes.rows[0];
      const clientCallsToday = Number(row?.client_calls_today ?? 0);
      const logCallsToday = Number(logCallsRes.rows[0]?.calls_cnt ?? 0);
      const syncData = syncStatusRes.rows[0] ? parseJsonbObj(syncStatusRes.rows[0].data) : null;

      return {
        bucketCounts: {
          fresh: Number(row?.fresh ?? 0),
          walkin: Number(row?.walkin ?? 0),
          rotated: Number(row?.rotated ?? 0),
          assigned_by_manager: Number(row?.assigned_by_manager ?? 0),
          following: Number(row?.following ?? 0),
          no_answer: Number(row?.no_answer ?? 0),
          expired_members: Number(row?.expired_members ?? 0),
          out_of_selection: Number(row?.out_of_selection ?? 0),
          converted: Number(row?.converted ?? 0),
        },
        totalLeads: Number(row?.total_leads ?? 0),
        totalExpired: Number(row?.total_expired ?? 0),
        callsToday: Math.max(clientCallsToday, logCallsToday),
        followUpsDueToday: Number(row?.follow_ups_due_today ?? 0),
        today,
        lastRedgitsSyncAt:
          typeof syncData?.lastSyncAt === 'string' && syncData.lastSyncAt ? syncData.lastSyncAt : null,
        lastRedgitsSyncStatus:
          typeof syncData?.status === 'string' && syncData.status ? syncData.status : null,
        lastRedgitsSyncError:
          typeof syncData?.error === 'string' && syncData.error ? syncData.error : null,
        source: 'postgres',
      };
    },
    { poolFactory: options.poolFactory }
  );
}

export async function pgGetClientsPage(
  env: PostgresEnvBindings,
  tenantId: string,
  options: {
    status: string;
    bucket?: string;
    today?: string;
    page: number;
    pageSize: number;
    q?: string;
    branch?: string;
    salesRep?: string;
    salesRepIdentities?: string[];
    category?: string;
    gender?: string;
    coach?: string;
    month?: string;
    dateFrom?: string;
    dateTo?: string;
    poolFactory?: PgPoolFactory;
  }
): Promise<{
  docs: StoredDoc[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  source: 'postgres';
}> {
  const statusParam = options.status.trim().toLowerCase();
  const bucketParam = (options.bucket || '').trim().toLowerCase();
  const todayIso = (options.today || '').trim().slice(0, 10) || new Date().toISOString().slice(0, 10);
  const page = Math.max(1, Math.floor(options.page));
  const pageSize = Math.min(Math.max(10, Math.floor(options.pageSize)), 100);
  const rawQ = (options.q || '').trim();
  const branchParam = (options.branch || '').trim();
  const salesRepParam = (options.salesRep || '').trim().toLowerCase();
  const salesRepIdentities = Array.isArray(options.salesRepIdentities)
    ? Array.from(new Set(options.salesRepIdentities.map((s) => String(s || '').trim().toLowerCase()).filter(Boolean)))
    : [];
  const categoryParam = (options.category || '').trim().toLowerCase();
  const genderParam = (options.gender || '').trim().toLowerCase();
  const coachParam = (options.coach || '').trim().toLowerCase();
  const monthParam = (options.month || '').trim().slice(0, 7);
  const dateFromParam = (options.dateFrom || '').trim().slice(0, 10);
  const dateToParam = (options.dateTo || '').trim().slice(0, 10);

  return withTenantTx(
    env,
    tenantId,
    async (tx, safeTenant) => {
      const clauses: string[] = [
        'tenant_id = $1',
        'NOT is_deleted',
        "status_lower <> 'merged'",
        'merged_into IS NULL',
      ];
      const params: unknown[] = [safeTenant];

      const bucketPred = bucketParam ? buildSalesBucketPredicate(bucketParam, todayIso, params) : null;
      if (bucketPred) {
        clauses.push(bucketPred);
      } else if (statusParam === 'expired') {
        clauses.push("status_lower = 'expired'");
      } else if (statusParam === 'active') {
        clauses.push("status_lower IN ('active', 'nearly expired', 'nearly_expired')");
      } else if (statusParam === 'nearly_expired') {
        clauses.push("(status_lower IN ('nearly expired', 'nearly_expired') OR is_nearly_expired)");
      } else if (statusParam === 'hold') {
        clauses.push("status_lower IN ('hold', 'frozen')");
      } else if (statusParam === 'leads') {
        clauses.push("status_lower = 'lead'");
      } else if (statusParam === 'unconfirmed') {
        clauses.push('has_pending_confirmation = TRUE');
      }

      if (
        branchParam &&
        branchParam.toLowerCase() !== 'all' &&
        branchParam.toLowerCase() !== 'all branches'
      ) {
        params.push(branchParam);
        clauses.push(`branch_id = $${params.length}`);
      }
      if (salesRepIdentities.length > 0) {
        params.push(salesRepIdentities);
        clauses.push(
          `(sales_name_lower = ANY($${params.length}::text[]) OR LOWER(COALESCE(sales_rep,'')) = ANY($${params.length}::text[]) OR LOWER(COALESCE(data->>'assignedTo','')) = ANY($${params.length}::text[]))`
        );
      } else if (salesRepParam && salesRepParam !== 'all') {
        params.push(salesRepParam);
        clauses.push(
          `(sales_name_lower = $${params.length} OR LOWER(COALESCE(sales_rep,'')) = $${params.length} OR LOWER(COALESCE(data->>'assignedTo','')) = $${params.length})`
        );
      }
      if (/^\d{4}-\d{2}$/.test(monthParam)) {
        params.push(monthParam);
        clauses.push(`LEFT(COALESCE(NULLIF(created_at_iso,''), LEFT(COALESCE(data->>'createdAt',''),10)), 7) = $${params.length}`);
      }
      if (/^\d{4}-\d{2}-\d{2}$/.test(dateFromParam)) {
        params.push(dateFromParam);
        clauses.push(`LEFT(COALESCE(NULLIF(created_at_iso,''), LEFT(COALESCE(data->>'createdAt',''),10)), 10) >= $${params.length}`);
      }
      if (/^\d{4}-\d{2}-\d{2}$/.test(dateToParam)) {
        params.push(dateToParam);
        clauses.push(`LEFT(COALESCE(NULLIF(created_at_iso,''), LEFT(COALESCE(data->>'createdAt',''),10)), 10) <= $${params.length}`);
      }
      if (categoryParam && categoryParam !== 'all') {
        params.push(categoryParam);
        clauses.push(`category = $${params.length}`);
      }
      if (genderParam && genderParam !== 'all') {
        params.push(genderParam);
        clauses.push(`gender_lower = $${params.length}`);
      }
      if (coachParam && coachParam !== 'all') {
        params.push(coachParam);
        clauses.push(`coach_name_lower = $${params.length}`);
      }

      if (rawQ) {
        const parsed = normalizeClientSearchQuery(rawQ);
        const searchPred = buildClientTextSearchPredicate(parsed, params);
        clauses.push(searchPred);
        const res = await tx.query<{
          doc_id: string;
          data: unknown;
          created_at: string | number;
          updated_at: string | number;
        }>(
          `SELECT doc_id, ${SLIM_CLIENT_DATA_SQL} AS data, created_at, updated_at
           FROM clients
           WHERE ${clauses.join(' AND ')}
           ORDER BY updated_at DESC
           LIMIT 240`,
          params
        );
        const scored: Array<{ doc: StoredDoc; score: number }> = [];
        for (const r of res.rows) {
          const doc: StoredDoc = {
            id: r.doc_id,
            data: parseJsonbObj(r.data),
            createdAt: Number(r.created_at),
            updatedAt: Number(r.updated_at),
          };
          const s = scoreClientDocMatch(doc, parsed, 'all');
          if (s > 0) scored.push({ doc, score: s });
        }
        scored.sort((a, b) => {
          if (b.score !== a.score) return b.score - a.score;
          return (b.doc.updatedAt ?? 0) - (a.doc.updatedAt ?? 0);
        });
        const total = scored.length;
        const totalPages = Math.max(1, Math.ceil(total / pageSize));
        const offset = (page - 1) * pageSize;
        const docs = scored
          .slice(offset, offset + pageSize)
          .map((item) => projectSlimClientDoc(item.doc));
        return { docs, page, pageSize, total, totalPages, source: 'postgres' };
      }

      const whereSql = clauses.join(' AND ');
      const orderBySql =
        bucketParam === 'expired_members' || statusParam === 'expired'
          ? 'membership_expiry DESC, updated_at DESC'
          : statusParam === 'leads' || bucketParam
            ? 'created_at_iso DESC, updated_at DESC'
            : 'updated_at DESC';
      const offset = (page - 1) * pageSize;

      const countRes = await tx.query<{ cnt: string | number }>(
        `SELECT COUNT(*)::bigint AS cnt FROM clients WHERE ${whereSql}`,
        params
      );
      const pageRes = await tx.query<{
        doc_id: string;
        data: unknown;
        created_at: string | number;
        updated_at: string | number;
      }>(
        `SELECT doc_id, ${SLIM_CLIENT_DATA_SQL} AS data, created_at, updated_at
         FROM clients
         WHERE ${whereSql}
         ORDER BY ${orderBySql}
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, pageSize, offset]
      );

      const docs = pageRes.rows.map((r) =>
        projectSlimClientDoc({
          id: r.doc_id,
          data: parseJsonbObj(r.data),
          createdAt: Number(r.created_at),
          updatedAt: Number(r.updated_at),
        })
      );
      const total = Number(countRes.rows[0]?.cnt ?? docs.length);
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      return { docs, page, pageSize, total, totalPages, source: 'postgres' };
    },
    { poolFactory: options.poolFactory }
  );
}

export async function pgCheckinLookup(
  env: PostgresEnvBindings,
  tenantId: string,
  options: { code: string; todayIso: string; poolFactory?: PgPoolFactory }
): Promise<{
  client: StoredDoc | null;
  checkedInToday: boolean;
  todayCheckIns: StoredDoc[];
  unpaidDebtCount: number;
  unpaidDebtTotal: number;
  source: 'postgres';
}> {
  const rawCode = options.code.trim();
  if (!rawCode) {
    return {
      client: null,
      checkedInToday: false,
      todayCheckIns: [],
      unpaidDebtCount: 0,
      unpaidDebtTotal: 0,
      source: 'postgres',
    };
  }

  const variants = getMemberCodeVariantsWorker(rawCode);
  const variantsLower = variants.map((v) => v.toLowerCase());
  const phoneCandidates = Array.from(
    new Set(
      [
        normalizeEgyptPhoneShared(rawCode),
        normalizeEgyptPhoneWorker(rawCode),
        rawCode,
      ].filter(Boolean)
    )
  );

  return withTenantTx(
    env,
    tenantId,
    async (tx, safeTenant) => {
      const orClauses: string[] = [];
      const params: unknown[] = [safeTenant];

      if (variantsLower.length > 0) {
        params.push(variantsLower);
        const vlIdx = `$${params.length}`;
        orClauses.push(
          `LOWER(member_id) = ANY(${vlIdx}::text[])`,
          `LOWER(barcode) = ANY(${vlIdx}::text[])`,
          `LOWER(card_id) = ANY(${vlIdx}::text[])`,
          `LOWER(redgits_id) = ANY(${vlIdx}::text[])`
        );
        params.push(variants);
        const vIdx = `$${params.length}`;
        orClauses.push(`doc_id = ANY(${vIdx}::text[])`);
      }

      if (phoneCandidates.length > 0) {
        params.push(phoneCandidates);
        const phIdx = `$${params.length}`;
        orClauses.push(
          `normalized_phone = ANY(${phIdx}::text[])`,
          `phone = ANY(${phIdx}::text[])`
        );
      }

      if (orClauses.length === 0) {
        return {
          client: null,
          checkedInToday: false,
          todayCheckIns: [],
          unpaidDebtCount: 0,
          unpaidDebtTotal: 0,
          source: 'postgres',
        };
      }

      const clientRes = await tx.query<{
        doc_id: string;
        data: unknown;
        created_at: string | number;
        updated_at: string | number;
      }>(
        `SELECT doc_id, data, created_at, updated_at
         FROM clients
         WHERE tenant_id = $1
           AND NOT is_deleted
           AND merged_into IS NULL
           AND (${orClauses.join(' OR ')})
         LIMIT 10`,
        params
      );

      const candidates: StoredDoc[] = clientRes.rows.map((r) => ({
        id: r.doc_id,
        data: parseJsonbObj(r.data),
        createdAt: Number(r.created_at),
        updatedAt: Number(r.updated_at),
      }));

      const parsedQ = normalizeClientSearchQuery(rawCode);
      candidates.sort((a, b) => scoreClientDocMatch(b, parsedQ, 'id') - scoreClientDocMatch(a, parsedQ, 'id'));
      const matchedClient = candidates[0] ?? null;

      if (!matchedClient) {
        return {
          client: null,
          checkedInToday: false,
          todayCheckIns: [],
          unpaidDebtCount: 0,
          unpaidDebtTotal: 0,
          source: 'postgres',
        };
      }

      const [attRes, debtRes] = await Promise.all([
        tx.query<{
          doc_id: string;
          data: unknown;
          created_at: string | number;
          updated_at: string | number;
        }>(
          `SELECT doc_id, data, created_at, updated_at
           FROM attendance_logs
           WHERE tenant_id = $1
             AND client_id = $2
             AND date_iso = $3
             AND source_type = 'attendance'
           ORDER BY check_in_at DESC
           LIMIT 10`,
          [safeTenant, matchedClient.id, options.todayIso]
        ),
        tx.query<{ debt_count: string | number; debt_total: string | number }>(
          `SELECT COUNT(*)::bigint AS debt_count, COALESCE(SUM(remaining), 0)::double precision AS debt_total
           FROM payments
           WHERE tenant_id = $1
             AND client_id = $2
             AND remaining > 0
             AND NOT is_deleted
             AND status_lower <> 'refunded'`,
          [safeTenant, matchedClient.id]
        ),
      ]);

      const todayCheckIns: StoredDoc[] = attRes.rows.map((r) => ({
        id: r.doc_id,
        data: parseJsonbObj(r.data),
        createdAt: Number(r.created_at),
        updatedAt: Number(r.updated_at),
      }));
      const debtRow = debtRes.rows[0];

      return {
        client: matchedClient,
        checkedInToday: todayCheckIns.length > 0,
        todayCheckIns,
        unpaidDebtCount: Number(debtRow?.debt_count ?? 0),
        unpaidDebtTotal: Number(debtRow?.debt_total ?? 0),
        source: 'postgres',
      };
    },
    { poolFactory: options.poolFactory }
  );
}

export async function pgGetPaymentsPage(
  env: PostgresEnvBindings,
  tenantId: string,
  options: {
    page: number;
    pageSize: number;
    dateFrom?: string;
    dateTo?: string;
    clientId?: string;
    branch?: string;
    method?: string;
    status?: string;
    packageType?: string;
    coach?: string;
    salesRep?: string;
    salesRepIdentities?: string[];
    onlyHeld?: boolean;
    duplicatesMode?: 'exclude' | 'only' | 'all';
    q?: string;
    poolFactory?: PgPoolFactory;
  }
): Promise<{
  docs: StoredDoc[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  totalCollected: number;
  tenderBreakdown: { cash: number; card: number; instapay: number; other: number };
  source: 'postgres';
}> {
  const page = Math.max(1, Math.floor(options.page));
  const pageSize = Math.min(Math.max(5, Math.floor(options.pageSize)), 100);
  const offset = (page - 1) * pageSize;

  const dateFrom = (options.dateFrom || '').trim().slice(0, 10);
  const dateTo = (options.dateTo || '').trim().slice(0, 10);
  const clientId = (options.clientId || '').trim();
  const branch = (options.branch || '').trim();
  const method = (options.method || '').trim().toLowerCase();
  const status = (options.status || '').trim().toLowerCase();
  const packageType = (options.packageType || '').trim();
  const coach = (options.coach || '').trim().toLowerCase();
  const salesRep = (options.salesRep || '').trim().toLowerCase();
  const salesRepIdentities = Array.isArray(options.salesRepIdentities)
    ? Array.from(new Set(options.salesRepIdentities.map((s) => String(s || '').trim().toLowerCase()).filter(Boolean)))
    : [];
  const qNorm = normalizeClientSearchQuery(options.q || '').normalized;

  return withTenantTx(
    env,
    tenantId,
    async (tx, safeTenant) => {
      const clauses: string[] = [
        'tenant_id = $1',
        "(NOT is_deleted OR status_lower = 'refunded')",
      ];
      const params: unknown[] = [safeTenant];

      if (/^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
        params.push(dateFrom);
        clauses.push(`date_iso >= $${params.length}`);
      }
      if (/^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
        params.push(dateTo);
        clauses.push(`date_iso <= $${params.length}`);
      }
      if (clientId) {
        params.push(clientId);
        clauses.push(`client_id = $${params.length}`);
      }
      if (branch && branch.toLowerCase() !== 'all') {
        params.push(branch);
        clauses.push(`branch_id = $${params.length}`);
      }
      if (method && method !== 'all') {
        params.push(`%${method}%`);
        clauses.push(`method_lower LIKE $${params.length}`);
      }
      if (status && status !== 'all') {
        params.push(status);
        clauses.push(`status_lower = $${params.length}`);
      }
      if (packageType && packageType.toLowerCase() !== 'all') {
        params.push(packageType);
        clauses.push(`package_type = $${params.length}`);
      }
      if (coach && coach !== 'all') {
        params.push(coach);
        clauses.push(`coach_name_lower = $${params.length}`);
      }
      if (salesRepIdentities.length > 0) {
        params.push(salesRepIdentities);
        clauses.push(`(sales_name_lower = ANY($${params.length}::text[]) OR LOWER(COALESCE(sales_rep_id, '')) = ANY($${params.length}::text[]))`);
      } else if (salesRep && salesRep !== 'all') {
        params.push(salesRep);
        clauses.push(`(sales_name_lower = $${params.length} OR LOWER(COALESCE(sales_rep_id, '')) = $${params.length})`);
      }
      if (options.onlyHeld) {
        clauses.push('is_on_hold = TRUE');
      }
      const dupMode = options.duplicatesMode || 'exclude';
      if (dupMode === 'exclude') {
        clauses.push(PG_NOT_EXCLUDED_DUP);
      } else if (dupMode === 'only') {
        clauses.push(PG_IS_EXCLUDED_DUP);
      }
      if (qNorm) {
        params.push(`%${qNorm}%`);
        const pat = `$${params.length}`;
        clauses.push(
          `(client_name ILIKE ${pat} OR member_id ILIKE ${pat} OR package_type ILIKE ${pat} OR receipt_number ILIKE ${pat} OR doc_id ILIKE ${pat})`
        );
      }

      const whereSql = clauses.join(' AND ');
      const [aggRes, rowsRes] = await Promise.all([
        tx.query<{
          cnt: string | number;
          total_collected: string | number;
          cash_total: string | number;
          card_total: string | number;
          instapay_total: string | number;
        }>(
          `SELECT
             COUNT(*)::bigint AS cnt,
             COALESCE(SUM(CASE WHEN status_lower <> 'refunded' AND ${PG_NOT_EXCLUDED_DUP} THEN collected ELSE 0 END), 0)::double precision AS total_collected,
             COALESCE(SUM(CASE WHEN status_lower <> 'refunded' AND ${PG_NOT_EXCLUDED_DUP} AND method_lower LIKE '%cash%' THEN collected ELSE 0 END), 0)::double precision AS cash_total,
             COALESCE(SUM(CASE WHEN status_lower <> 'refunded' AND ${PG_NOT_EXCLUDED_DUP} AND (method_lower LIKE '%card%' OR method_lower LIKE '%visa%') THEN collected ELSE 0 END), 0)::double precision AS card_total,
             COALESCE(SUM(CASE WHEN status_lower <> 'refunded' AND ${PG_NOT_EXCLUDED_DUP} AND method_lower LIKE '%instapay%' THEN collected ELSE 0 END), 0)::double precision AS instapay_total
           FROM payments
           WHERE ${whereSql}`,
          params
        ),
        tx.query<{
          doc_id: string;
          data: unknown;
          created_at: string | number;
          updated_at: string | number;
        }>(
          `SELECT doc_id, data, created_at, updated_at
           FROM payments
           WHERE ${whereSql}
           ORDER BY date_iso DESC, updated_at DESC
           LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
          [...params, pageSize, offset]
        ),
      ]);

      const agg = aggRes.rows[0];
      const docs: StoredDoc[] = rowsRes.rows.map((r) => ({
        id: r.doc_id,
        data: parseJsonbObj(r.data),
        createdAt: Number(r.created_at),
        updatedAt: Number(r.updated_at),
      }));

      const total = Number(agg?.cnt ?? 0);
      const totalCollected = Number(agg?.total_collected ?? 0);
      const cash = Number(agg?.cash_total ?? 0);
      const card = Number(agg?.card_total ?? 0);
      const instapay = Number(agg?.instapay_total ?? 0);

      return {
        docs,
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
        totalCollected,
        tenderBreakdown: {
          cash,
          card,
          instapay,
          other: Math.max(0, totalCollected - cash - card - instapay),
        },
        source: 'postgres',
      };
    },
    { poolFactory: options.poolFactory }
  );
}

export async function pgGetDebtorsPage(
  env: PostgresEnvBindings,
  tenantId: string,
  options: {
    page: number;
    pageSize: number;
    branch?: string;
    dateFrom?: string;
    dateTo?: string;
    q?: string;
    poolFactory?: PgPoolFactory;
  }
): Promise<{
  docs: Array<
    StoredDoc & { clientMeta?: { name?: string; phone?: string; memberId?: string; branch?: string } }
  >;
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  totalOutstanding: number;
  source: 'postgres';
}> {
  const page = Math.max(1, Math.floor(options.page));
  const pageSize = Math.min(Math.max(10, Math.floor(options.pageSize)), 100);
  const offset = (page - 1) * pageSize;

  const branch = (options.branch || '').trim();
  const dateFrom = (options.dateFrom || '').trim().slice(0, 10);
  const dateTo = (options.dateTo || '').trim().slice(0, 10);
  const qNorm = normalizeClientSearchQuery(options.q || '').normalized;

  return withTenantTx(
    env,
    tenantId,
    async (tx, safeTenant) => {
      const clauses: string[] = [
        'p.tenant_id = $1',
        'p.remaining > 0',
        'NOT p.is_deleted',
        "p.status_lower <> 'refunded'",
        PG_NOT_EXCLUDED_DUP_P,
      ];
      const params: unknown[] = [safeTenant];

      if (branch && branch.toUpperCase() !== 'ALL') {
        params.push(branch);
        const bIdx = `$${params.length}`;
        clauses.push(`(p.branch_id = ${bIdx} OR COALESCE(c.branch_id, '') = ${bIdx})`);
      }
      if (/^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
        params.push(dateFrom);
        clauses.push(`p.date_iso >= $${params.length}`);
      }
      if (/^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
        params.push(dateTo);
        clauses.push(`p.date_iso <= $${params.length}`);
      }
      if (qNorm) {
        params.push(`%${qNorm}%`);
        const pat = `$${params.length}`;
        clauses.push(
          `(p.client_name ILIKE ${pat} OR p.package_type ILIKE ${pat} OR COALESCE(c.name, '') ILIKE ${pat} OR COALESCE(c.phone, '') ILIKE ${pat} OR COALESCE(NULLIF(c.member_id, ''), p.member_id) ILIKE ${pat})`
        );
      }

      const whereSql = clauses.join(' AND ');
      const [aggRes, rowsRes] = await Promise.all([
        tx.query<{ cnt: string | number; total_outstanding: string | number }>(
          `SELECT COUNT(*)::bigint AS cnt, COALESCE(SUM(p.remaining), 0)::double precision AS total_outstanding
           FROM payments p
           LEFT JOIN clients c ON c.tenant_id = p.tenant_id AND c.doc_id = p.client_id
           WHERE ${whereSql}`,
          params
        ),
        tx.query<{
          doc_id: string;
          data: unknown;
          created_at: string | number;
          updated_at: string | number;
          resolved_name: string | null;
          resolved_phone: string | null;
          resolved_member_id: string | null;
          resolved_branch: string | null;
        }>(
          `SELECT p.doc_id, p.data, p.created_at, p.updated_at,
                  c.name AS resolved_name, c.phone AS resolved_phone, c.member_id AS resolved_member_id, c.branch_id AS resolved_branch
           FROM payments p
           LEFT JOIN clients c ON c.tenant_id = p.tenant_id AND c.doc_id = p.client_id
           WHERE ${whereSql}
           ORDER BY p.date_iso DESC, p.remaining DESC
           LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
          [...params, pageSize, offset]
        ),
      ]);

      const docs = rowsRes.rows.map((r) => ({
        id: r.doc_id,
        data: parseJsonbObj(r.data),
        createdAt: Number(r.created_at),
        updatedAt: Number(r.updated_at),
        clientMeta: {
          name: r.resolved_name || undefined,
          phone: r.resolved_phone || undefined,
          memberId: r.resolved_member_id || undefined,
          branch: r.resolved_branch || undefined,
        },
      }));

      const agg = aggRes.rows[0];
      const total = Number(agg?.cnt ?? 0);
      return {
        docs,
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
        totalOutstanding: Number(agg?.total_outstanding ?? 0),
        source: 'postgres',
      };
    },
    { poolFactory: options.poolFactory }
  );
}

export async function pgSyncVersions(
  env: PostgresEnvBindings,
  tenantId: string,
  cols: string[],
  options?: { poolFactory?: PgPoolFactory }
): Promise<Record<string, number>> {
  if (cols.length === 0) return {};
  return withTenantTx(
    env,
    tenantId,
    async (tx, safeTenant) => {
      const res = await tx.query<{ col_path: string; version: string | number }>(
        `SELECT col_path, version
         FROM fs_meta_mt
         WHERE tenant_id = $1 AND col_path = ANY($2::text[])`,
        [safeTenant, cols]
      );
      const versions: Record<string, number> = {};
      for (const row of res.rows) {
        versions[row.col_path] = Number(row.version) || 0;
      }
      return versions;
    },
    { poolFactory: options?.poolFactory }
  );
}

export async function pgGetDoc(
  env: PostgresEnvBindings,
  tenantId: string,
  col: string,
  id: string,
  options?: { poolFactory?: PgPoolFactory }
): Promise<StoredDoc | null> {
  return withTenantTx(
    env,
    tenantId,
    async (tx, safeTenant) => readDocFromNormalizedTx(tx, safeTenant, col, id),
    { poolFactory: options?.poolFactory }
  );
}

function resolveSqlTableSpec(col: string): {
  table: string;
  idCol: string;
  updatedCol: string;
  createdCol: string;
  extraWhere: string;
  extraParams: unknown[];
} {
  const kind = classifyNormalizedCollection(col);
  if (kind.kind === 'clients') {
    return { table: 'clients', idCol: 'doc_id', updatedCol: 'updated_at', createdCol: 'created_at', extraWhere: '', extraParams: [] };
  }
  if (kind.kind === 'payments') {
    return { table: 'payments', idCol: 'doc_id', updatedCol: 'updated_at', createdCol: 'created_at', extraWhere: '', extraParams: [] };
  }
  if (kind.kind === 'class_schedules') {
    return { table: 'class_schedules', idCol: 'class_id', updatedCol: 'updated_at', createdCol: 'created_at', extraWhere: '', extraParams: [] };
  }
  if (kind.kind === 'attendance_logs') {
    const src = kind.isSubcollection ? 'attendance_history' : 'attendance';
    const parent = kind.isSubcollection ? extractClientSubcollectionParent(col) : null;
    if (parent) {
      return {
        table: 'attendance_logs',
        idCol: 'doc_id',
        updatedCol: 'updated_at',
        createdCol: 'created_at',
        extraWhere: 'AND source_type = $P1 AND client_id = $P2',
        extraParams: [src, parent],
      };
    }
    return {
      table: 'attendance_logs',
      idCol: 'doc_id',
      updatedCol: 'updated_at',
      createdCol: 'created_at',
      extraWhere: 'AND source_type = $P1',
      extraParams: [src],
    };
  }
  if (kind.kind === 'crm_activity_logs') {
    const parent = extractClientSubcollectionParent(col);
    if (parent) {
      return {
        table: 'crm_activity_logs',
        idCol: 'log_id',
        updatedCol: 'updated_at_ms',
        createdCol: 'created_at_ms',
        extraWhere: 'AND activity_kind = $P1 AND client_id = $P2',
        extraParams: [kind.activityKind, parent],
      };
    }
    return {
      table: 'crm_activity_logs',
      idCol: 'log_id',
      updatedCol: 'updated_at_ms',
      createdCol: 'created_at_ms',
      extraWhere: 'AND activity_kind = $P1',
      extraParams: [kind.activityKind],
    };
  }
  return {
    table: 'fs_docs_mt',
    idCol: 'doc_id',
    updatedCol: 'updated_at',
    createdCol: 'created_at',
    extraWhere: 'AND col_path = $P1',
    extraParams: [col],
  };
}

const SLIM_CLIENT_DATA_SQL =
  "CASE WHEN jsonb_typeof(data->'freezeHistory') = 'array' AND NOT (data ? 'freezeCount') " +
  "THEN jsonb_set(data - 'freezeHistory' - 'freezeLogs' - 'documents' - 'comments' - 'interactions' - 'legacyNotes' - 'rawRedgits', '{freezeCount}', to_jsonb(jsonb_array_length(data->'freezeHistory'))) " +
  "ELSE (data - 'freezeHistory' - 'freezeLogs' - 'documents' - 'comments' - 'interactions' - 'legacyNotes' - 'rawRedgits') END";

const PG_FILTER_COLUMN_MAP: Record<string, Record<string, string>> = {
  clients: {
    status: 'status',
    branch: 'branch_id',
    memberId: 'member_id',
    barcode: 'barcode',
    normalized_phone: 'normalized_phone',
    portalUserId: 'portal_user_id',
    parentId: 'parent_id',
    membershipExpiry: 'membership_expiry',
    createdAt: 'created_at_iso',
  },
  payments: {
    clientId: 'client_id',
    branch: 'branch_id',
    monthPrefix: 'month_prefix',
  },
  attendance_logs: {
    clientId: 'client_id',
    memberId: 'member_id',
    branch: 'branch_id',
  },
  class_schedules: {
    branch: 'branch_id',
  },
  crm_activity_logs: {
    clientId: 'client_id',
    memberId: 'member_id',
    author: 'author',
  },
};

function resolvePgFilterColumn(table: string, field: string): string | null {
  return PG_FILTER_COLUMN_MAP[table]?.[field] ?? null;
}

export async function pgQueryCollection(
  env: PostgresEnvBindings,
  tenantId: string,
  options: {
    query: SerializedQuery & { colPath: string };
    sinceUpdatedAt?: number;
    slimList?: boolean;
    publicSettingsOnly?: boolean;
    publicSettingsDocs?: Set<string>;
    poolFactory?: PgPoolFactory;
  }
): Promise<{
  mode: 'full' | 'delta';
  docs: StoredDoc[];
  version: number;
  maxUpdatedAt: number;
  activeIds?: string[];
}> {
  const col = options.query.colPath;
  const spec = resolveSqlTableSpec(col);
  const sinceUpdatedAt =
    typeof options.sinceUpdatedAt === 'number' &&
    Number.isFinite(options.sinceUpdatedAt) &&
    options.sinceUpdatedAt > 0
      ? options.sinceUpdatedAt
      : 0;
  const dataSelectExpr =
    col === 'clients' && options.slimList ? `${SLIM_CLIENT_DATA_SQL} AS data` : 'data';

  return withTenantTx(
    env,
    tenantId,
    async (tx, safeTenant) => {
      const params: unknown[] = [safeTenant];
      const clauses: string[] = ['tenant_id = $1'];

      if (spec.extraWhere) {
        let rendered = spec.extraWhere.replace(/^AND\s+/i, '');
        spec.extraParams.forEach((pVal, idx) => {
          params.push(pVal);
          rendered = rendered.replace(`$P${idx + 1}`, `$${params.length}`);
        });
        clauses.push(rendered);
      }

      let allFiltersPushed = !options.publicSettingsOnly;
      const hasDateIsoCol =
        spec.table === 'attendance_logs' ||
        spec.table === 'payments' ||
        spec.table === 'class_schedules';

      for (const f of options.query.filters ?? []) {
        if (!f || typeof f !== 'object' || f.kind !== 'where') {
          allFiltersPushed = false;
          continue;
        }
        if (f.field === '__name__') {
          if (f.op === '==' && typeof f.value === 'string') {
            params.push(f.value);
            clauses.push(`${spec.idCol} = $${params.length}`);
          } else if (
            f.op === 'in' &&
            Array.isArray(f.value) &&
            f.value.length > 0 &&
            f.value.length <= 50 &&
            f.value.every((v) => typeof v === 'string')
          ) {
            params.push(f.value);
            clauses.push(`${spec.idCol} = ANY($${params.length}::text[])`);
          } else {
            allFiltersPushed = false;
          }
        } else if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(f.field)) {
          if (
            f.field === 'date' &&
            hasDateIsoCol &&
            typeof f.value === 'string' &&
            /^\d{4}-\d{2}-\d{2}/.test(f.value) &&
            (f.op === '==' || f.op === '>=' || f.op === '<=' || f.op === '>' || f.op === '<')
          ) {
            const isoDay = f.value.slice(0, 10);
            params.push(isoDay);
            if (f.op === '==') {
              clauses.push(`date_iso = $${params.length}`);
              if (f.value.length > 10) allFiltersPushed = false;
            } else if (f.op === '>=' || f.op === '>') {
              clauses.push(`date_iso >= $${params.length}`);
              if (f.value.length > 10 || f.op === '>') allFiltersPushed = false;
            } else {
              clauses.push(`date_iso <= $${params.length}`);
              if (f.value.length > 10 || f.op === '<') allFiltersPushed = false;
            }
            continue;
          }

          const mappedCol = resolvePgFilterColumn(spec.table, f.field);
          const lhsExpr = mappedCol || `(data->>'${f.field}')`;
          if (f.op === '==' && typeof f.value === 'string') {
            params.push(f.value);
            clauses.push(`${lhsExpr} = $${params.length}`);
          } else if (f.op === '==' && typeof f.value === 'number' && Number.isFinite(f.value)) {
            params.push(f.value);
            clauses.push(`((NULLIF(data->>'${f.field}', ''))::double precision) = $${params.length}`);
          } else if (
            f.op === 'in' &&
            Array.isArray(f.value) &&
            f.value.length > 0 &&
            f.value.length <= 50 &&
            f.value.every((v) => typeof v === 'string')
          ) {
            params.push(f.value);
            clauses.push(`${lhsExpr} = ANY($${params.length}::text[])`);
          } else if (
            (f.op === '>=' || f.op === '<=' || f.op === '>' || f.op === '<') &&
            typeof f.value === 'string'
          ) {
            params.push(f.value);
            clauses.push(`${lhsExpr} ${f.op} $${params.length}`);
          } else if (
            (f.op === '>=' || f.op === '<=' || f.op === '>' || f.op === '<') &&
            typeof f.value === 'number' &&
            Number.isFinite(f.value)
          ) {
            params.push(f.value);
            clauses.push(`((NULLIF(data->>'${f.field}', ''))::double precision) ${f.op} $${params.length}`);
          } else {
            allFiltersPushed = false;
          }
        } else {
          allFiltersPushed = false;
        }
      }

      const whereSql = clauses.join(' AND ');
      const metaRes = await tx.query<{ version: string | number }>(
        `SELECT version FROM fs_meta_mt WHERE tenant_id = $1 AND col_path = $2 LIMIT 1`,
        [safeTenant, col]
      );
      const dbVersion = Number(metaRes.rows[0]?.version ?? 0);

      const canUseDelta =
        sinceUpdatedAt > 0 &&
        allFiltersPushed &&
        !options.query.limit &&
        !options.query.limitToLast &&
        !options.query.startBound &&
        !options.query.endBound &&
        !(Array.isArray(options.query.orderBy) && options.query.orderBy.length > 0);

      if (canUseDelta) {
        const changedRes = await tx.query<{
          doc_id: string;
          data: unknown;
          created_at: string | number;
          updated_at: string | number;
        }>(
          `SELECT ${spec.idCol} AS doc_id, ${dataSelectExpr}, ${spec.createdCol} AS created_at, ${spec.updatedCol} AS updated_at
           FROM ${spec.table}
           WHERE ${whereSql} AND ${spec.updatedCol} > $${params.length + 1}`,
          [...params, sinceUpdatedAt]
        );

        if (changedRes.rows.length <= 500) {
          const idsRes = await tx.query<{ doc_id: string; updated_at: string | number }>(
            `SELECT ${spec.idCol} AS doc_id, ${spec.updatedCol} AS updated_at
             FROM ${spec.table}
             WHERE ${whereSql}`,
            params
          );
          const activeIds: string[] = [];
          let maxUpdatedAt = sinceUpdatedAt;
          for (const m of idsRes.rows) {
            activeIds.push(m.doc_id);
            const u = Number(m.updated_at);
            if (Number.isFinite(u) && u > maxUpdatedAt) {
              maxUpdatedAt = u;
            }
          }
          const deltaDocs: StoredDoc[] = changedRes.rows.map((r) => ({
            id: r.doc_id,
            data: parseJsonbObj(r.data),
            createdAt: Number(r.created_at),
            updatedAt: Number(r.updated_at),
          }));
          const matchedDelta = executeQueryInMemory(deltaDocs, options.query);
          const projected =
            col === 'clients' && options.slimList
              ? matchedDelta.map(projectSlimClientDoc)
              : matchedDelta;
          return {
            mode: 'delta',
            docs: projected,
            activeIds,
            maxUpdatedAt,
            version: dbVersion,
          };
        }
      }

      const maxLimit = col === 'clients' && options.slimList ? 10000 : 6500;
      const hasValidOrderBy =
        !Array.isArray(options.query.orderBy) ||
        options.query.orderBy.length === 0 ||
        options.query.orderBy.every(
          (o) =>
            o &&
            typeof o.field === 'string' &&
            /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(o.field) &&
            (o.dir === 'asc' || o.dir === 'desc')
        );
      const canPushLimit =
        allFiltersPushed &&
        typeof options.query.limit === 'number' &&
        options.query.limit > 0 &&
        !options.query.limitToLast &&
        !options.query.startBound &&
        !options.query.endBound &&
        hasValidOrderBy;

      let orderClause = '';
      if (canPushLimit && Array.isArray(options.query.orderBy) && options.query.orderBy.length > 0) {
        const orderParts = options.query.orderBy.map((o) => {
          const dirSql = o.dir === 'desc' ? 'DESC NULLS LAST' : 'ASC NULLS FIRST';
          if (o.field === 'date' && hasDateIsoCol) {
            return `date_iso ${dirSql}, ${spec.updatedCol} ${dirSql}`;
          }
          if (o.field === 'updatedAt') {
            return `${spec.updatedCol} ${dirSql}`;
          }
          const mappedCol = resolvePgFilterColumn(spec.table, o.field);
          return `${mappedCol || `(data->>'${o.field}')`} ${dirSql}`;
        });
        orderClause = ` ORDER BY ${orderParts.join(', ')}`;
      }
      const limitClause = canPushLimit
        ? ` LIMIT ${Math.min(maxLimit, Math.max(1, Math.floor(options.query.limit ?? 1)))}`
        : '';

      const fullRes = await tx.query<{
        doc_id: string;
        data: unknown;
        created_at: string | number;
        updated_at: string | number;
      }>(
        `SELECT ${spec.idCol} AS doc_id, ${dataSelectExpr}, ${spec.createdCol} AS created_at, ${spec.updatedCol} AS updated_at
         FROM ${spec.table}
         WHERE ${whereSql}${orderClause}${limitClause}`,
        params
      );

      const list: StoredDoc[] = [];
      for (const r of fullRes.rows) {
        if (options.publicSettingsOnly && options.publicSettingsDocs && !options.publicSettingsDocs.has(r.doc_id)) {
          continue;
        }
        list.push({
          id: r.doc_id,
          data: parseJsonbObj(r.data),
          createdAt: Number(r.created_at),
          updatedAt: Number(r.updated_at),
        });
      }

      const matched = executeQueryInMemory(list, options.query);
      let maxUpdatedAt = 0;
      for (const d of matched) {
        if (typeof d.updatedAt === 'number' && d.updatedAt > maxUpdatedAt) {
          maxUpdatedAt = d.updatedAt;
        }
      }
      const docs =
        col === 'clients' && options.slimList ? matched.map(projectSlimClientDoc) : matched;

      return {
        mode: 'full',
        docs,
        version: dbVersion,
        maxUpdatedAt,
      };
    },
    { poolFactory: options.poolFactory }
  );
}

export function capUserNotificationBloat(
  col: string,
  data: Record<string, unknown>
): Record<string, unknown> {
  if (col !== 'users' || !data || typeof data !== 'object') return data;

  const MAX_DISMISSED_IDS = 100;
  const MAX_READ_IDS = 100;
  const MAX_HISTORY_RECORDS = 30;

  const dedupeTail = (arr: unknown[], maxLen: number): unknown[] => {
    const seen = new Set<string>();
    const outRev: unknown[] = [];
    for (let i = arr.length - 1; i >= 0; i -= 1) {
      const raw = arr[i];
      const key = typeof raw === 'string' ? raw : String(raw ?? '');
      if (!key || seen.has(key)) continue;
      seen.add(key);
      outRev.push(raw);
      if (outRev.length >= maxLen) break;
    }
    return outRev.reverse();
  };

  const pruneHistory = (arr: unknown[], maxLen: number): unknown[] => {
    const withTs = arr
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item) => {
        const rawTs = item.dismissedAt ?? item.date ?? 0;
        const parsed =
          typeof rawTs === 'number'
            ? rawTs
            : typeof rawTs === 'string'
              ? Date.parse(rawTs)
              : 0;
        return { item, ts: Number.isFinite(parsed) ? parsed : 0 };
      })
      .sort((a, b) => b.ts - a.ts);

    const seen = new Set<string>();
    const out: Record<string, unknown>[] = [];
    for (const entry of withTs) {
      const id = typeof entry.item.id === 'string' ? entry.item.id : '';
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push(entry.item);
      if (out.length >= maxLen) break;
    }
    return out;
  };

  const dismissed = data.dismissedNotifications;
  const read = data.readNotifications;
  const history = data.dismissedNotificationHistory;

  const needsDismissed = Array.isArray(dismissed) && dismissed.length > MAX_DISMISSED_IDS;
  const needsRead = Array.isArray(read) && read.length > MAX_READ_IDS;
  const needsHistory = Array.isArray(history) && history.length > MAX_HISTORY_RECORDS;

  if (!needsDismissed && !needsRead && !needsHistory) return data;

  return {
    ...data,
    ...(needsDismissed ? { dismissedNotifications: dedupeTail(dismissed, MAX_DISMISSED_IDS) } : {}),
    ...(needsRead ? { readNotifications: dedupeTail(read, MAX_READ_IDS) } : {}),
    ...(needsHistory ? { dismissedNotificationHistory: pruneHistory(history, MAX_HISTORY_RECORDS) } : {}),
  };
}

export async function pgApplyMutations(
  env: PostgresEnvBindings,
  tenantId: string,
  ops: SecondaryMutationOp[],
  nowMs = Date.now(),
  options?: {
    poolFactory?: PgPoolFactory;
    beforeApply?: (ctx: {
      op: SecondaryMutationOp;
      existing: StoredDoc | null;
      nextData: Record<string, unknown>;
    }) => { allowed: boolean; reason?: string; status?: number };
  }
): Promise<{
  count: number;
  results: Array<{ col: string; id: string; data: Record<string, unknown> | null }>;
  notFoundError?: string;
  validationError?: { reason: string; status: number };
}> {
  if (ops.length === 0) {
    return { count: 0, results: [] };
  }

  return withTenantTx(
    env,
    tenantId,
    async (tx, safeTenant) => {
      const existingCache = new Map<string, StoredDoc | null>();
      for (const op of ops) {
        if (op.type === 'merge' || op.type === 'update' || options?.beforeApply) {
          const cacheKey = `${op.col}\u0000${op.id}`;
          if (!existingCache.has(cacheKey)) {
            const doc = await readDocFromNormalizedTx(tx, safeTenant, op.col, op.id);
            existingCache.set(cacheKey, doc);
          }
        }
      }

      const upsertsByKey = new Map<string, NormalizedMutationInput>();
      const deletesByKey = new Map<string, NormalizedDeleteInput>();
      const results: Array<{ col: string; id: string; data: Record<string, unknown> | null }> = [];
      const touchedCols = new Set<string>();

      for (const op of ops) {
        const cacheKey = `${op.col}\u0000${op.id}`;
        touchedCols.add(op.col);
        const existing = existingCache.get(cacheKey) ?? null;

        if (op.type === 'delete') {
          if (options?.beforeApply) {
            const check = options.beforeApply({ op, existing, nextData: {} });
            if (!check.allowed) {
              return {
                count: 0,
                results: [],
                validationError: {
                  reason: check.reason || 'Write blocked',
                  status: check.status || 403,
                },
              };
            }
          }
          existingCache.set(cacheKey, null);
          upsertsByKey.delete(cacheKey);
          deletesByKey.set(cacheKey, { col: op.col, id: op.id });
          results.push({ col: op.col, id: op.id, data: null });
          continue;
        }

        if (op.type === 'update' && !existing) {
          return {
            count: 0,
            results: [],
            notFoundError: `No document to update: ${op.col}/${op.id}`,
          };
        }

        const nextData = capUserNotificationBloat(
          op.col,
          applyFieldOps(
            op.type === 'set' ? null : existing?.data ?? null,
            op.data ?? {},
            op.type,
            nowMs
          )
        );
        if (options?.beforeApply) {
          const check = options.beforeApply({ op, existing, nextData });
          if (!check.allowed) {
            return {
              count: 0,
              results: [],
              validationError: {
                reason: check.reason || 'Write blocked',
                status: check.status || 403,
              },
            };
          }
        }

        const createdAt = existing?.createdAt ?? nowMs;
        existingCache.set(cacheKey, {
          id: op.id,
          data: nextData,
          createdAt,
          updatedAt: nowMs,
        });
        deletesByKey.delete(cacheKey);
        upsertsByKey.set(cacheKey, {
          col: op.col,
          id: op.id,
          data: nextData,
          createdAt,
          updatedAt: nowMs,
        });
        results.push({ col: op.col, id: op.id, data: nextData });
      }

      const pgExec = async (sqlText: string, params: unknown[]) => {
        await tx.query(sqlText, params);
      };

      const upsertList = Array.from(upsertsByKey.values());
      const deleteList = Array.from(deletesByKey.values());

      if (upsertList.length > 0) {
        await upsertNormalizedBatch(pgExec, safeTenant, upsertList, {
          nowMs,
          bumpMetaMt: true,
        });
      }
      if (deleteList.length > 0) {
        await deleteNormalizedBatch(pgExec, safeTenant, deleteList);
        const deleteOnlyCols = Array.from(new Set(deleteList.map((d) => d.col))).filter(
          (c) => !upsertList.some((u) => u.col === c)
        );
        if (deleteOnlyCols.length > 0) {
          await tx.query(
            `INSERT INTO fs_meta_mt (tenant_id, col_path, version, updated_at)
             SELECT $1, c, 1, $2
             FROM UNNEST($3::text[]) AS c
             ON CONFLICT (tenant_id, col_path) DO UPDATE SET
               version = fs_meta_mt.version + 1,
               updated_at = EXCLUDED.updated_at`,
            [safeTenant, nowMs, deleteOnlyCols]
          );
        }
      }

      return { count: ops.length, results };
    },
    { poolFactory: options?.poolFactory }
  );
}

export async function pgAllocateNextCounter(
  env: PostgresEnvBindings,
  tenantId: string,
  counterName: string,
  options?: {
    prefix?: string;
    padLength?: number;
    startAt?: number;
    poolFactory?: PgPoolFactory;
  }
): Promise<{
  counter: string;
  value: number;
  formatted: string;
  source: 'postgres';
}> {
  const cleanName = counterName.trim();
  if (!cleanName) {
    throw new Error('Counter name is required');
  }
  const startAt = Number.isFinite(options?.startAt) ? Math.max(1, Math.floor(options!.startAt!)) : 1;
  const nowMs = Date.now();

  return withTenantTx(
    env,
    tenantId,
    async (tx, safeTenant) => {
      const existingRes = await tx.query<{ data: unknown; created_at: string | number }>(
        `SELECT data, created_at
         FROM fs_docs_mt
         WHERE tenant_id = $1 AND col_path = 'counters' AND doc_id = $2
         FOR UPDATE`,
        [safeTenant, cleanName]
      );

      const existingRow = existingRes.rows[0];
      const existingData = existingRow ? parseJsonbObj(existingRow.data) : {};
      const currentRaw =
        existingData.value ??
        existingData.seq ??
        existingData.current ??
        existingData.count ??
        startAt - 1;
      const currentNum = Number.isFinite(Number(currentRaw)) ? Math.floor(Number(currentRaw)) : startAt - 1;
      const nextNum = Math.max(startAt, currentNum + 1);

      const padLength = Math.max(0, Math.min(12, Math.floor(options?.padLength ?? 0)));
      const prefix = String(options?.prefix || '');
      const numStr = padLength > 0 ? String(nextNum).padStart(padLength, '0') : String(nextNum);
      const formatted = `${prefix}${numStr}`;

      const nextPayload = {
        ...existingData,
        name: cleanName,
        value: nextNum,
        seq: nextNum,
        current: nextNum,
        formatted,
        updatedAt: nowMs,
      };
      const createdAt = existingRow ? Number(existingRow.created_at) : nowMs;

      await tx.query(
        `INSERT INTO fs_docs_mt (tenant_id, col_path, doc_id, data, created_at, updated_at)
         VALUES ($1, 'counters', $2, $3::jsonb, $4, $5)
         ON CONFLICT (tenant_id, col_path, doc_id) DO UPDATE SET
           data = EXCLUDED.data,
           updated_at = EXCLUDED.updated_at`,
        [safeTenant, cleanName, JSON.stringify(nextPayload), createdAt, nowMs]
      );
      await tx.query(
        `INSERT INTO fs_meta_mt (tenant_id, col_path, version, updated_at)
         VALUES ($1, 'counters', 1, $2)
         ON CONFLICT (tenant_id, col_path) DO UPDATE SET
           version = fs_meta_mt.version + 1,
           updated_at = EXCLUDED.updated_at`,
        [safeTenant, nowMs]
      );

      return {
        counter: cleanName,
        value: nextNum,
        formatted,
        source: 'postgres',
      };
    },
    { poolFactory: options?.poolFactory }
  );
}

export async function pgGetReportsSummary(
  env: PostgresEnvBindings,
  tenantId: string,
  options: {
    dateFrom: string;
    dateTo: string;
    allTime: boolean;
    branch?: string;
    poolFactory?: PgPoolFactory;
  }
): Promise<{
  dateFrom: string;
  dateTo: string;
  allTime: boolean;
  clientStats: {
    active: number;
    nearlyExpired: number;
    hold: number;
    expired: number;
    leads: number;
    total: number;
  };
  revenueSummary: {
    totalCollected: number;
    totalTransactions: number;
    avgTicket: number;
  };
  revenueByMonth: Array<{ month: string; revenue: number; count: number }>;
  revenueByBranch: Array<{ branch: string; revenue: number; count: number }>;
  revenueByMethod: Array<{ method: string; revenue: number; count: number }>;
  revenueByCategory: Array<{ category: string; revenue: number; count: number }>;
  topSalesReps: Array<{ salesRep: string; revenue: number; count: number }>;
  attendanceSummary: {
    totalCheckIns: number;
    uniqueMembers: number;
    byDay: Array<{ date: string; count: number }>;
  };
  source: 'postgres';
}> {
  const branchParam = (options.branch || '').trim();
  const hasBranch = Boolean(branchParam && branchParam.toLowerCase() !== 'all');

  return withTenantTx(
    env,
    tenantId,
    async (tx, safeTenant) => {
      const cParams: unknown[] = [safeTenant];
      const cClauses = [
        'tenant_id = $1',
        'NOT is_deleted',
        "status_lower <> 'merged'",
        'merged_into IS NULL',
      ];
      if (hasBranch) {
        cParams.push(branchParam);
        cClauses.push(`branch_id = $${cParams.length}`);
      }

      const pParams: unknown[] = [safeTenant];
      const pClauses = ['tenant_id = $1', 'NOT is_deleted', "status_lower = 'paid'", PG_NOT_EXCLUDED_DUP];
      if (options.dateFrom) {
        pParams.push(options.dateFrom);
        pClauses.push(`date_iso >= $${pParams.length}`);
      }
      if (options.dateTo) {
        pParams.push(options.dateTo);
        pClauses.push(`date_iso <= $${pParams.length}`);
      }
      if (hasBranch) {
        pParams.push(branchParam);
        pClauses.push(`branch_id = $${pParams.length}`);
      }

      const aParams: unknown[] = [safeTenant];
      const aClauses = ['tenant_id = $1', "source_type = 'attendance'"];
      if (options.dateFrom) {
        aParams.push(options.dateFrom);
        aClauses.push(`date_iso >= $${aParams.length}`);
      }
      if (options.dateTo) {
        aParams.push(options.dateTo);
        aClauses.push(`date_iso <= $${aParams.length}`);
      }
      if (hasBranch) {
        aParams.push(branchParam);
        aClauses.push(`branch_id = $${aParams.length}`);
      }

      const cWhere = cClauses.join(' AND ');
      const pWhere = pClauses.join(' AND ');
      const aWhere = aClauses.join(' AND ');

      const [
        cRes,
        pTotRes,
        pMonthRes,
        pBranchRes,
        pMethodRes,
        pCatRes,
        pRepRes,
        aTotRes,
        aDayRes,
      ] = await Promise.all([
        tx.query<{
          active: string | number;
          nearly_expired: string | number;
          hold: string | number;
          expired: string | number;
          leads: string | number;
          total: string | number;
        }>(
          `SELECT
             COALESCE(SUM(CASE WHEN status_lower = 'active' THEN 1 ELSE 0 END), 0)::bigint AS active,
             COALESCE(SUM(CASE WHEN status_lower IN ('nearly expired', 'nearly_expired') OR is_nearly_expired THEN 1 ELSE 0 END), 0)::bigint AS nearly_expired,
             COALESCE(SUM(CASE WHEN status_lower IN ('hold', 'frozen') THEN 1 ELSE 0 END), 0)::bigint AS hold,
             COALESCE(SUM(CASE WHEN status_lower = 'expired' THEN 1 ELSE 0 END), 0)::bigint AS expired,
             COALESCE(SUM(CASE WHEN status_lower = 'lead' THEN 1 ELSE 0 END), 0)::bigint AS leads,
             COUNT(*)::bigint AS total
           FROM clients
           WHERE ${cWhere}`,
          cParams
        ),
        tx.query<{ total_collected: string | number; total_transactions: string | number }>(
          `SELECT COALESCE(SUM(collected), 0)::double precision AS total_collected, COUNT(*)::bigint AS total_transactions
           FROM payments
           WHERE ${pWhere}`,
          pParams
        ),
        tx.query<{ month: string; revenue: string | number; count: string | number }>(
          `SELECT month_prefix AS month, COALESCE(SUM(collected), 0)::double precision AS revenue, COUNT(*)::bigint AS count
           FROM payments
           WHERE ${pWhere} AND month_prefix <> ''
           GROUP BY month_prefix
           ORDER BY month_prefix ASC`,
          pParams
        ),
        tx.query<{ branch: string; revenue: string | number; count: string | number }>(
          `SELECT COALESCE(NULLIF(branch_id, ''), 'Unassigned') AS branch, COALESCE(SUM(collected), 0)::double precision AS revenue, COUNT(*)::bigint AS count
           FROM payments
           WHERE ${pWhere}
           GROUP BY branch_id
           ORDER BY revenue DESC`,
          pParams
        ),
        tx.query<{ method: string; revenue: string | number; count: string | number }>(
          `SELECT COALESCE(NULLIF(method_lower, ''), 'other') AS method, COALESCE(SUM(collected), 0)::double precision AS revenue, COUNT(*)::bigint AS count
           FROM payments
           WHERE ${pWhere}
           GROUP BY method_lower
           ORDER BY revenue DESC`,
          pParams
        ),
        tx.query<{ category: string; revenue: string | number; count: string | number }>(
          `SELECT COALESCE(NULLIF(package_category, ''), 'Other') AS category, COALESCE(SUM(collected), 0)::double precision AS revenue, COUNT(*)::bigint AS count
           FROM payments
           WHERE ${pWhere}
           GROUP BY package_category
           ORDER BY revenue DESC`,
          pParams
        ),
        tx.query<{ sales_rep: string; revenue: string | number; count: string | number }>(
          `SELECT COALESCE(NULLIF(sales_name_lower, ''), 'unassigned') AS sales_rep, COALESCE(SUM(collected), 0)::double precision AS revenue, COUNT(*)::bigint AS count
           FROM payments
           WHERE ${pWhere}
           GROUP BY sales_name_lower
           ORDER BY revenue DESC
           LIMIT 20`,
          pParams
        ),
        tx.query<{ total_check_ins: string | number; unique_members: string | number }>(
          `SELECT COUNT(*)::bigint AS total_check_ins, COUNT(DISTINCT client_id)::bigint AS unique_members
           FROM attendance_logs
           WHERE ${aWhere}`,
          aParams
        ),
        tx.query<{ date: string; count: string | number }>(
          `SELECT date_iso AS date, COUNT(*)::bigint AS count
           FROM attendance_logs
           WHERE ${aWhere}
           GROUP BY date_iso
           ORDER BY date_iso DESC
           LIMIT 31`,
          aParams
        ),
      ]);

      const cs = cRes.rows[0];
      const rs = pTotRes.rows[0];
      const att = aTotRes.rows[0];
      const totalCollected = Number(rs?.total_collected ?? 0);
      const totalTransactions = Number(rs?.total_transactions ?? 0);

      return {
        dateFrom: options.dateFrom,
        dateTo: options.dateTo,
        allTime: options.allTime,
        clientStats: {
          active: Number(cs?.active ?? 0),
          nearlyExpired: Number(cs?.nearly_expired ?? 0),
          hold: Number(cs?.hold ?? 0),
          expired: Number(cs?.expired ?? 0),
          leads: Number(cs?.leads ?? 0),
          total: Number(cs?.total ?? 0),
        },
        revenueSummary: {
          totalCollected,
          totalTransactions,
          avgTicket: totalTransactions > 0 ? Math.round(totalCollected / totalTransactions) : 0,
        },
        revenueByMonth: pMonthRes.rows.map((r) => ({
          month: r.month,
          revenue: Number(r.revenue ?? 0),
          count: Number(r.count ?? 0),
        })),
        revenueByBranch: pBranchRes.rows.map((r) => ({
          branch: r.branch,
          revenue: Number(r.revenue ?? 0),
          count: Number(r.count ?? 0),
        })),
        revenueByMethod: pMethodRes.rows.map((r) => ({
          method: r.method,
          revenue: Number(r.revenue ?? 0),
          count: Number(r.count ?? 0),
        })),
        revenueByCategory: pCatRes.rows.map((r) => ({
          category: r.category,
          revenue: Number(r.revenue ?? 0),
          count: Number(r.count ?? 0),
        })),
        topSalesReps: pRepRes.rows.map((r) => ({
          salesRep: r.sales_rep,
          revenue: Number(r.revenue ?? 0),
          count: Number(r.count ?? 0),
        })),
        attendanceSummary: {
          totalCheckIns: Number(att?.total_check_ins ?? 0),
          uniqueMembers: Number(att?.unique_members ?? 0),
          byDay: aDayRes.rows
            .map((r) => ({ date: r.date, count: Number(r.count ?? 0) }))
            .reverse(),
        },
        source: 'postgres',
      };
    },
    { poolFactory: options.poolFactory }
  );
}

export async function pgGetMemberBootstrap(
  env: PostgresEnvBindings,
  tenantId: string,
  options: {
    userUid: string;
    userEmail?: string;
    poolFactory?: PgPoolFactory;
  }
): Promise<{
  primaryClient: StoredDoc | null;
  linkedClients: StoredDoc[];
  attendances: StoredDoc[];
  source: 'postgres';
}> {
  return withTenantTx(
    env,
    tenantId,
    async (tx, safeTenant) => {
      const userDoc = await readDocFromNormalizedTx(tx, safeTenant, 'users', options.userUid);
      const userData = userDoc?.data ?? {};

      const clientDocId =
        typeof userData.clientDocId === 'string' ? userData.clientDocId.trim() : '';
      const clientRecordId =
        typeof userData.clientRecordId === 'string' ? userData.clientRecordId.trim() : '';
      const userPhone = typeof userData.phone === 'string' ? userData.phone.trim() : '';
      const userEmail = (
        (typeof userData.email === 'string' ? userData.email : '') ||
        options.userEmail ||
        ''
      )
        .trim()
        .toLowerCase();

      const codeVariants = clientRecordId ? getMemberCodeVariantsWorker(clientRecordId) : [];
      const phoneCandidates = userPhone
        ? Array.from(
            new Set(
              [
                normalizeEgyptPhoneShared(userPhone),
                normalizeEgyptPhoneWorker(userPhone),
                userPhone,
              ].filter(Boolean)
            )
          )
        : [];

      const matchParams: unknown[] = [safeTenant, options.userUid];
      const matchClauses: string[] = ['portal_user_id = $2'];

      if (clientDocId) {
        matchParams.push(clientDocId);
        matchClauses.push(`doc_id = $${matchParams.length}`);
      }
      if (codeVariants.length > 0) {
        matchParams.push(codeVariants.map((v) => v.toLowerCase()));
        const cvIdx = `$${matchParams.length}`;
        matchClauses.push(
          `LOWER(member_id) = ANY(${cvIdx}::text[])`,
          `LOWER(barcode) = ANY(${cvIdx}::text[])`
        );
      }
      if (phoneCandidates.length > 0) {
        matchParams.push(phoneCandidates);
        const phIdx = `$${matchParams.length}`;
        matchClauses.push(
          `normalized_phone = ANY(${phIdx}::text[])`,
          `phone = ANY(${phIdx}::text[])`
        );
      }
      if (userEmail) {
        matchParams.push(userEmail);
        matchClauses.push(`email_lower = $${matchParams.length}`);
      }

      const candRes = await tx.query<{
        doc_id: string;
        data: unknown;
        created_at: string | number;
        updated_at: string | number;
      }>(
        `SELECT doc_id, data, created_at, updated_at
         FROM clients
         WHERE tenant_id = $1 AND NOT is_deleted AND (${matchClauses.join(' OR ')})
         LIMIT 10`,
        matchParams
      );

      const candidates: StoredDoc[] = candRes.rows.map((r) => ({
        id: r.doc_id,
        data: parseJsonbObj(r.data),
        createdAt: Number(r.created_at),
        updatedAt: Number(r.updated_at),
      }));

      const primaryClient =
        (clientDocId ? candidates.find((c) => c.id === clientDocId) : undefined) ??
        candidates.find((c) => c.data.portalUserId === options.userUid) ??
        (codeVariants.length > 0
          ? candidates.find((c) => codeVariants.includes(String(c.data.memberId || '')))
          : undefined) ??
        (codeVariants.length > 0
          ? candidates.find((c) => codeVariants.includes(String(c.data.barcode || '')))
          : undefined) ??
        (phoneCandidates.length > 0
          ? candidates.find((c) =>
              phoneCandidates.includes(String(c.data.normalized_phone || ''))
            )
          : undefined) ??
        (userEmail
          ? candidates.find((c) => String(c.data.email || '').trim().toLowerCase() === userEmail)
          : undefined) ??
        candidates[0] ??
        null;

      if (!primaryClient) {
        return {
          primaryClient: null,
          linkedClients: [],
          attendances: [],
          source: 'postgres',
        };
      }

      const pData = primaryClient.data || {};
      const rawPhone = String(pData.phone || pData.parentPhone || '').trim();
      const sibPhones = Array.from(
        new Set(
          [
            String(pData.normalized_phone || '').trim(),
            rawPhone ? normalizeEgyptPhoneShared(rawPhone) : '',
            rawPhone ? normalizeEgyptPhoneWorker(rawPhone) : '',
            rawPhone,
          ].filter(Boolean)
        )
      );
      const parentId = typeof pData.parentId === 'string' ? pData.parentId.trim() : '';
      const linkedIds = Array.isArray(pData.linkedClientIds)
        ? pData.linkedClientIds.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 10)
        : [];

      const sibParams: unknown[] = [safeTenant, primaryClient.id];
      const sibClauses: string[] = [];
      if (linkedIds.length > 0) {
        sibParams.push(linkedIds);
        sibClauses.push(`doc_id = ANY($${sibParams.length}::text[])`);
      }
      if (parentId) {
        sibParams.push(parentId);
        sibClauses.push(`parent_id = $${sibParams.length}`);
      }
      if (sibPhones.length > 0) {
        sibParams.push(sibPhones);
        const spIdx = `$${sibParams.length}`;
        sibClauses.push(`normalized_phone = ANY(${spIdx}::text[])`, `phone = ANY(${spIdx}::text[])`);
      }

      const attPromise = tx.query<{
        doc_id: string;
        data: unknown;
        created_at: string | number;
        updated_at: string | number;
      }>(
        `SELECT doc_id, data, created_at, updated_at
         FROM attendance_logs
         WHERE tenant_id = $1 AND client_id = $2 AND source_type = 'attendance'
         ORDER BY check_in_at DESC
         LIMIT 25`,
        [safeTenant, primaryClient.id]
      );

      const sibPromise =
        sibClauses.length > 0
          ? tx.query<{
              doc_id: string;
              data: unknown;
              created_at: string | number;
              updated_at: string | number;
            }>(
              `SELECT doc_id, data, created_at, updated_at
               FROM clients
               WHERE tenant_id = $1
                 AND doc_id <> $2
                 AND NOT is_deleted
                 AND (${sibClauses.join(' OR ')})
               LIMIT 15`,
              sibParams
            )
          : Promise.resolve({ rows: [] as Array<{ doc_id: string; data: unknown; created_at: string | number; updated_at: string | number }> });

      const [attRes, sibRes] = await Promise.all([attPromise, sibPromise]);

      return {
        primaryClient: projectSlimClientDoc(primaryClient),
        linkedClients: sibRes.rows.map((r) =>
          projectSlimClientDoc({
            id: r.doc_id,
            data: parseJsonbObj(r.data),
            createdAt: Number(r.created_at),
            updatedAt: Number(r.updated_at),
          })
        ),
        attendances: attRes.rows.map((r) => ({
          id: r.doc_id,
          data: parseJsonbObj(r.data),
          createdAt: Number(r.created_at),
          updatedAt: Number(r.updated_at),
        })),
        source: 'postgres',
      };
    },
    { poolFactory: options.poolFactory }
  );
}
