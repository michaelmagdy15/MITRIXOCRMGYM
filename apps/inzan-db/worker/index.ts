import {
  buildAllowedFirebaseProjects,
  resolveTenantContext,
  verifyFirebaseIdToken,
  type VerifiedFirebaseUser,
} from './auth';
import { bookOrLeaveClassAtomic } from './classBookingTx';
import { withTenantTx, type HyperdriveBinding } from './pgClient';
import {
  isTransientPgPrimaryError,
  pgAllocateNextCounter,
  pgApplyMutations,
  pgCheckinLookup,
  pgGetClientsPage,
  pgGetDashboardSummary,
  pgGetDebtorsPage,
  pgGetDoc,
  pgGetMemberBootstrap,
  pgGetPaymentsPage,
  pgGetReportsSummary,
  pgGetSalesHubSummary,
  pgQueryCollection,
  pgSearchClients,
  pgGetRecentLeads,
  pgSyncVersions,
  resolvePrimaryBackend,
} from './pgPrimaryStore';
import {
  buildClientSearchSql,
  buildDeleteClientFtsStmts,
  buildFtsMatchQuery,
  buildPaymentsPageSql,
  buildSyncClientFtsStmts,
  getMemberCodeVariantsWorker,
  normalizeClientSearchQuery,
  normalizeEgyptPhoneWorker,
  PAYMENT_EFFECTIVE_COLLECTED_SQL,
  projectSlimClientDoc,
  scoreClientDocMatch,
  type D1QueryExecutor,
} from './clientSearch';
import {
  getCairoTodayIso,
  sweepExpiredAndFrozenClients,
  sweepStaleLeadAssignments,
} from './cronTasks';
import { validatePaymentMutation } from './financialGuardrails';
import { isWorkerBlacklistApprover, validateClientBlacklistMutation } from './blacklistGuardrails';
import {
  buildSalesScopeIdentitiesWorker,
  buildStaffHistorySummaryWorker,
  checkAttendanceWindow,
  checkCoachSlotAgainstScheduleWorker,
  checkTimeRangesOverlap,
  clientOnCoachRoster,
  computeSessionTotalsWorker,
  deriveRosterPaymentStatusWorker,
  getInstructorDateRange,
  getSessionYmdCairo,
  INSTRUCTOR_ONLY_FORBIDDEN_COLS,
  KITCHEN_ONLY_FORBIDDEN_COLS,
  KITCHEN_ALLOWED_WRITE_COLS,
  isKitchenScopedPaymentData,
  isInstructorOrCoach,
  isRecordOwnedBySalesIdentities,
  isSgfCoachWorker,
  isSgfPackageTextWorker,
  isSgfUserOwnerWorker,
  isStaffAccountInactive,
  isStrictCoachOrInstructorProfile,
  normalizeEgyptPhoneIdentityWorker,
  normalizeSgfInstructorName,
  ptSessionOwnedByCoach,
  sessionOwnedByInstructor,
  SGF_DEFAULT_SHARE_RATE,
  validateDuplicateClassBookingServer,
  validateDuplicateExpenseInvoiceServer,
  validateDuplicateMemberPhoneServer,
  validateDuplicatePaymentServer,
  validateSgfEnrollmentOnClientWorker,
  validateSgfInstructorRequiredWorker,
  type RosterBookingStatus,
  type StaffHistoryCountsWorker,
} from './instructorAndStaffGuardrails';
import {
  buildCoachAssignmentPatch,
  matchClientForCoachAssignment,
  type CoachAssignmentInput,
} from './coachAssignmentSync';
import {
  applyFieldOps,
  executeQueryInMemory,
  type SerializedQuery,
  type StoredDoc,
} from '../shared/queryEngine';
import {
  applyOverlayOps,
  clearSyncedKeysFromShardedOverlay,
  flushAllOverlayToD1,
  getOverlayDoc,
  isD1WriteLimitError,
  loadOverlayShardsForCollection,
  loadOverlaySummary,
  mergeOverlayShardsIntoDocs,
  type OverlayMutationOp,
  type OverlaySummary,
} from '../shared/overlay';
import {
  createSecondaryStore,
  type SecondaryMutationOp,
  type SecondaryStore,
} from '../shared/secondaryStore';
import {
  executeReadWithFailover,
  executeWriteWithFailover,
  FailoverCircuitBreaker,
  mirrorOpsToSecondary,
  withTimeout,
} from '../shared/failoverEngine';
import { runWorkerRedgitsDiffSync } from './redgitsSync';
import {
  buildSyncProjectionStmts,
  isProjectionTrackedCol,
  syncProjectionsBestEffort,
  type ProjectionWriteOp,
} from './projectionSync';
import {
  docMatchesWorkerTransferCriteria,
  type WorkerTransferFilterCriteria,
} from '../shared/transferFilter';
import {
  extractValidWebPushSubscriptions,
  sendWebPushBatch,
  type WebPushPayload,
} from './webPush';
import {
  attachFirebaseAuthRealEmail,
  checkResetIpAllowed,
  checkResolveIpRateLimit,
  clearResetIpFailures,
  convertArabicDigitsWorker,
  decryptVaultRefreshToken,
  encryptVaultRefreshToken,
  extractClientIp,
  extractPhonesFromDocWorker,
  hasFirebaseServiceAccount,
  hashRecoveryPinWorker,
  isInternalNonInboxEmailWorker,
  MAX_RESET_FAILURES,
  normalizeStaffPhoneCoreWorker,
  parseFirebaseServiceAccount,
  PRIVATE_AUTH_RECOVERY_COL,
  recordResetIpFailure,
  RESET_LOCKOUT_WINDOW_MS,
  resolveVaultSecret,
  resolveWorkerStaffAccount,
  updateFirebasePasswordViaAdminSa,
  updateFirebasePasswordViaVaultedRefreshToken,
  verifyRecoveryPinWorker,
  type PrivateAuthRecoveryVaultDoc,
} from './staffAuthRecovery';
import {
  computeLatestInBodySummaryForWorker,
  fetchVisbodyReportLinks,
  fetchVisbodyScanDataItems,
  fetchVisbodyScanList,
  fetchVisbodyUnboundReports,
  getSuggestedClientsForScan,
  mapVisbodyScanForWorker,
  matchVisbodyUserToClients,
  visbodyLogin,
  type MatchableClientRow,
  type VisbodyConfig,
} from './visbodySync';

async function syncClientFtsBestEffort(
  db: D1QueryExecutor,
  ops: Array<{ type: 'upsert' | 'delete'; id: string; data?: Record<string, unknown> }>
): Promise<void> {
  if (ops.length === 0) return;
  try {
    const stmts: D1PreparedStatement[] = [];
    for (const op of ops) {
      if (op.type === 'delete') {
        stmts.push(...buildDeleteClientFtsStmts(db, op.id));
      } else if (op.data) {
        stmts.push(...buildSyncClientFtsStmts(db, op.id, op.data));
      }
    }
    for (let i = 0; i < stmts.length; i += 40) {
      await db.batch(stmts.slice(i, i + 40));
    }
  } catch (ftsErr) {
    console.warn('[inzan-db] Non-fatal FTS5 sync error:', ftsErr);
  }
}

async function runStaleLeadAutoUnassignSweep(
  env: Env,
  secondary: SecondaryStore | null,
  options?: {
    dryRun?: boolean;
    preloadedClients?: StoredDoc[];
    todayIso?: string;
    nowMs?: number;
  }
): Promise<{
  scanned: number;
  warningCount: number;
  unassignedCount: number;
  notificationsWritten: number;
  operationStartDate: string;
  graceActive: boolean;
  dryRun: boolean;
}> {
  const dryRun = Boolean(options?.dryRun);
  const nowMs = options?.nowMs ?? Date.now();
  const todayIso = options?.todayIso ?? getCairoTodayIso();

  const [policyDoc, userRows] = await Promise.all([
    readD1Doc(env.DB, 'settings', 'sales_policy_settings').catch(() => null),
    env.DB.prepare(
      `SELECT doc_id, data, created_at, updated_at FROM fs_docs WHERE col_path = 'users'`
    ).all<{ doc_id: string; data: string; created_at: number; updated_at: number }>(),
  ]);

  const userDocs: StoredDoc[] = [];
  for (const r of userRows.results ?? []) {
    try {
      userDocs.push({
        id: r.doc_id,
        data: JSON.parse(r.data) as Record<string, unknown>,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      });
    } catch {
      // skip malformed row
    }
  }

  let clientDocs: StoredDoc[];
  if (options?.preloadedClients) {
    clientDocs = options.preloadedClients;
  } else {
    const clientRows = await env.DB.prepare(
      `SELECT doc_id, data, created_at, updated_at FROM fs_docs WHERE col_path = 'clients'`
    ).all<{ doc_id: string; data: string; created_at: number; updated_at: number }>();
    clientDocs = [];
    for (const r of clientRows.results ?? []) {
      try {
        clientDocs.push({
          id: r.doc_id,
          data: JSON.parse(r.data) as Record<string, unknown>,
          createdAt: r.created_at,
          updatedAt: r.updated_at,
        });
      } catch {
        // skip malformed row
      }
    }
  }

  const staleRes = sweepStaleLeadAssignments(
    clientDocs,
    userDocs,
    (policyDoc?.data as Record<string, unknown> | null) ?? null,
    todayIso,
    nowMs
  );

  if (!dryRun) {
    const secondaryOps: SecondaryMutationOp[] = [];
    const ftsOps: Array<{ type: 'upsert'; id: string; data: Record<string, unknown> }> = [];

    if (staleRes.changedClientDocs.length > 0) {
      for (let i = 0; i < staleRes.changedClientDocs.length; i += 40) {
        const chunk = staleRes.changedClientDocs.slice(i, i + 40);
        const stmts = chunk.map((doc) => {
          secondaryOps.push({ type: 'set', col: 'clients', id: doc.id, data: doc.data });
          ftsOps.push({ type: 'upsert', id: doc.id, data: doc.data });
          return env.DB.prepare(
            `INSERT INTO fs_docs (col_path, doc_id, data, created_at, updated_at)
             VALUES ('clients', ?, ?, ?, ?)
             ON CONFLICT(col_path, doc_id) DO UPDATE SET
               data = excluded.data,
               updated_at = excluded.updated_at`
          ).bind(doc.id, JSON.stringify(doc.data), doc.createdAt, nowMs);
        });
        stmts.push(buildBumpMetaStmt(env.DB, 'clients', nowMs));
        await env.DB.batch(stmts);
      }
      await syncClientFtsBestEffort(env.DB, ftsOps);
      await syncProjectionsBestEffort(
        env.DB,
        staleRes.changedClientDocs.map((doc) => ({
          type: 'upsert' as const,
          col: 'clients',
          id: doc.id,
          data: doc.data,
          updatedAt: nowMs,
        }))
      );
      edgeSummaryCache.clear();
    }

    if (staleRes.notifications.length > 0) {
      for (let i = 0; i < staleRes.notifications.length; i += 40) {
        const chunk = staleRes.notifications.slice(i, i + 40);
        const stmts = chunk.map((n) => {
          secondaryOps.push({ type: 'set', col: 'notifications', id: n.id, data: n.data });
          return env.DB.prepare(
            `INSERT INTO fs_docs (col_path, doc_id, data, created_at, updated_at)
             VALUES ('notifications', ?, ?, ?, ?)
             ON CONFLICT(col_path, doc_id) DO UPDATE SET
               data = excluded.data,
               updated_at = excluded.updated_at`
          ).bind(n.id, JSON.stringify(n.data), nowMs, nowMs);
        });
        stmts.push(buildBumpMetaStmt(env.DB, 'notifications', nowMs));
        await env.DB.batch(stmts);
      }
    }

    if (secondary && secondaryOps.length > 0) {
      await mirrorOpsToSecondary(secondary, secondaryOps, nowMs).catch(() => {});
    }
  }

  return {
    scanned: clientDocs.length,
    warningCount: staleRes.warningCount,
    unassignedCount: staleRes.unassignedCount,
    notificationsWritten: dryRun ? staleRes.notifications.length : staleRes.notifications.length,
    operationStartDate: staleRes.operationStartDate,
    graceActive: staleRes.graceActive,
    dryRun,
  };
}

async function runExpirySweepAndPersist(
  env: Env,
  secondary: SecondaryStore | null
): Promise<{
  scanned: number;
  updated: number;
  expiredCount: number;
  resumedCount: number;
  staleLeadWarningCount: number;
  staleLeadUnassignedCount: number;
  operationStartDate: string;
  graceActive: boolean;
}> {
  const rows = await env.DB.prepare(
    `SELECT doc_id, data, created_at, updated_at FROM fs_docs WHERE col_path = 'clients'`
  ).all<{ doc_id: string; data: string; created_at: number; updated_at: number }>();

  const docs: StoredDoc[] = [];
  for (const r of rows.results ?? []) {
    try {
      docs.push({
        id: r.doc_id,
        data: JSON.parse(r.data) as Record<string, unknown>,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      });
    } catch {
      // skip malformed JSON row
    }
  }

  const todayIso = getCairoTodayIso();
  const sweep = sweepExpiredAndFrozenClients(docs, todayIso);
  const nowMs = Date.now();
  const secondaryOps: SecondaryMutationOp[] = [];
  const ftsOps: Array<{ type: 'upsert'; id: string; data: Record<string, unknown> }> = [];

  if (sweep.changedDocs.length > 0) {
    for (let i = 0; i < sweep.changedDocs.length; i += 40) {
      const chunk = sweep.changedDocs.slice(i, i + 40);
      const stmts = chunk.map((doc) => {
        secondaryOps.push({ type: 'set', col: 'clients', id: doc.id, data: doc.data });
        ftsOps.push({ type: 'upsert', id: doc.id, data: doc.data });
        return env.DB.prepare(
          `INSERT INTO fs_docs (col_path, doc_id, data, created_at, updated_at)
           VALUES ('clients', ?, ?, ?, ?)
           ON CONFLICT(col_path, doc_id) DO UPDATE SET
             data = excluded.data,
             updated_at = excluded.updated_at`
        ).bind(doc.id, JSON.stringify(doc.data), doc.createdAt, nowMs);
      });
      stmts.push(buildBumpMetaStmt(env.DB, 'clients', nowMs));
      await env.DB.batch(stmts);
    }
    await syncClientFtsBestEffort(env.DB, ftsOps);
    await syncProjectionsBestEffort(
      env.DB,
      sweep.changedDocs.map((doc) => ({
        type: 'upsert' as const,
        col: 'clients',
        id: doc.id,
        data: doc.data,
        updatedAt: nowMs,
      }))
    );
    if (secondary && secondaryOps.length > 0) {
      await mirrorOpsToSecondary(secondary, secondaryOps, nowMs).catch(() => {});
    }
  }

  // Merge updated package-expiry docs into the in-memory array before running the 45d/60d stale lead sweep
  const changedById = new Map(sweep.changedDocs.map((d) => [d.id, d]));
  const postExpiryDocs = docs.map((d) => changedById.get(d.id) ?? d);
  const staleLeadRes = await runStaleLeadAutoUnassignSweep(env, secondary, {
    dryRun: false,
    preloadedClients: postExpiryDocs,
    todayIso,
    nowMs,
  }).catch((err) => {
    console.warn('[inzan-db] Non-fatal stale lead sweep error:', err);
    return {
      scanned: docs.length,
      warningCount: 0,
      unassignedCount: 0,
      notificationsWritten: 0,
      operationStartDate: '2027-01-01',
      graceActive: true,
      dryRun: false,
    };
  });

  const statusPayload = {
    lastRunAt: new Date(nowMs).toISOString(),
    todayIso,
    scanned: docs.length,
    updated: sweep.changedDocs.length,
    expiredCount: sweep.expiredCount,
    resumedCount: sweep.resumedCount,
    staleLeadWarningCount: staleLeadRes.warningCount,
    staleLeadUnassignedCount: staleLeadRes.unassignedCount,
    operationStartDate: staleLeadRes.operationStartDate,
    graceActive: staleLeadRes.graceActive,
  };
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO fs_docs (col_path, doc_id, data, created_at, updated_at)
       VALUES ('settings', 'nightly_cron_status', ?, ?, ?)
       ON CONFLICT(col_path, doc_id) DO UPDATE SET
         data = excluded.data,
         updated_at = excluded.updated_at`
    ).bind(JSON.stringify(statusPayload), nowMs, nowMs),
    buildBumpMetaStmt(env.DB, 'settings', nowMs),
  ]).catch(() => {});

  return {
    scanned: docs.length,
    updated: sweep.changedDocs.length,
    expiredCount: sweep.expiredCount,
    resumedCount: sweep.resumedCount,
    staleLeadWarningCount: staleLeadRes.warningCount,
    staleLeadUnassignedCount: staleLeadRes.unassignedCount,
    operationStartDate: staleLeadRes.operationStartDate,
    graceActive: staleLeadRes.graceActive,
  };
}

export type AsyncQueueMessage =
  | {
      kind: 'pg_mirror_ops';
      tenantId: string;
      ops: SecondaryMutationOp[];
      nowMs: number;
    }
  | {
      kind: 'async_attendance';
      tenantId: string;
      docId: string;
      data: Record<string, unknown>;
      nowMs: number;
    }
  | {
      kind: 'redgits_sync';
      mode: 'fast' | 'leads';
      callerEmail?: string;
      callerName?: string;
    }
  | {
      kind: 'expo_push';
      expoMessages?: Array<Record<string, unknown>>;
    };

export interface Env {
  DB: D1Database;
  FIREBASE_PROJECT_ID: string;
  FIREBASE_WEB_API_KEY?: string;
  FIREBASE_SERVICE_ACCOUNT_JSON?: string;
  FIREBASE_SA_INZAN_JSON?: string;
  RECOVERY_VAULT_SECRET?: string;
  TENANT_FIREBASE_PROJECTS_JSON?: string;
  ENVIRONMENT?: string;
  D1_ADMIN_SECRET?: string;
  WRITE_OVERLAY?: KVNamespace;
  HYPERDRIVE?: HyperdriveBinding;
  ASYNC_QUEUE?: Queue<AsyncQueueMessage>;
  NEON_DATABASE_URL?: string;
  PRIMARY_BACKEND?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  VISBODY_EMAIL?: string;
  VISBODY_PASSWORD?: string;
}

const circuitBreaker = new FailoverCircuitBreaker({
  failureThreshold: 3,
  cooldownMs: 60_000,
  timeoutMs: 2_500,
});

function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  const len = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < len; i++) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0 && len > 0;
}

interface StaffProfile {
  uid: string;
  email?: string;
  name?: string;
  role: string;
  coachId?: string;
  jobTitle?: string;
  department?: string;
  permissionTemplateId?: string;
  isStaff: boolean;
  isAdmin: boolean;
  isArchived?: boolean;
  isFitnessManager?: boolean;
  isSgfOwner?: boolean;
  isSgfCoach?: boolean;
  coachDocId?: string;
}

function isWorkerStrictlyScopedSalesRep(profile: StaffProfile | null | undefined): boolean {
  if (!profile || !profile.isStaff) return false;
  if (profile.isAdmin || profile.isSgfOwner) return false;
  const role = (profile.role || '').toLowerCase();
  if (['super_admin', 'crm_admin', 'admin', 'manager', 'sales_manager', 'fitness_manager', 'studio_manager', 'sgf_owner', 'kitchen', 'coach'].includes(role)) {
    return false;
  }
  const title = (profile.jobTitle || '').toLowerCase();
  const dept = (profile.department || '').toLowerCase();
  const tpl = (profile.permissionTemplateId || '').toLowerCase();
  if (
    title.includes('sales manager') ||
    title.includes('assistant sales manager') ||
    title.includes('head of sales') ||
    title.includes('director of sales') ||
    title.includes('general manager') ||
    title.includes('ceo') ||
    title.includes('owner') ||
    tpl === 'sys-sales-manager' ||
    tpl === 'sys-assistant-sales-manager' ||
    tpl === 'sys-sales-team-leader' ||
    tpl === 'sys-general-manager' ||
    tpl === 'sys-super-admin' ||
    tpl === 'sys-ceo' ||
    tpl === 'sys-owner'
  ) {
    return false;
  }
  if (
    title.includes('front desk') ||
    title.includes('reception') ||
    title.includes('experience') ||
    tpl.includes('front-desk') ||
    tpl.includes('receptionist') ||
    dept === 'experience' ||
    title.includes('accountant') ||
    title.includes('financial') ||
    dept === 'finance' ||
    title.includes('fitness manager') ||
    title.includes('studio manager') ||
    title.includes('sgf') ||
    title.includes('nutrition') ||
    title.includes('dietitian')
  ) {
    return false;
  }
  return (
    role === 'rep' ||
    role === 'sales' ||
    role === 'sales_rep' ||
    dept === 'sales' ||
    tpl === 'sys-sales-rep' ||
    tpl === 'sys-sales-representative' ||
    tpl === 'sys-senior-sales' ||
    title.includes('sales') ||
    title.includes('client relationship')
  );
}

const STAFF_PROFILE_CACHE_TTL_MS = 300_000;
const staffProfileCache = new Map<string, { profile: StaffProfile; expiresAt: number }>();

const EDGE_SUMMARY_CACHE_TTL_MS = 15_000;
const MAX_EDGE_SUMMARY_CACHE_ENTRIES = 60;
const edgeSummaryCache = new Map<string, { payload: Record<string, unknown>; expiresAt: number }>();

const EDGE_SUMMARY_INVALIDATE_COLS = new Set([
  'clients',
  'payments',
  'attendance',
  'callCenterLog',
  'guestInvites',
]);

function getEdgeSummaryCached(key: string): Record<string, unknown> | null {
  const entry = edgeSummaryCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    edgeSummaryCache.delete(key);
    return null;
  }
  return entry.payload;
}

function setEdgeSummaryCached(key: string, payload: Record<string, unknown>): void {
  if (edgeSummaryCache.has(key)) edgeSummaryCache.delete(key);
  edgeSummaryCache.set(key, {
    payload,
    expiresAt: Date.now() + EDGE_SUMMARY_CACHE_TTL_MS,
  });
  if (edgeSummaryCache.size > MAX_EDGE_SUMMARY_CACHE_ENTRIES) {
    const oldest = edgeSummaryCache.keys().next().value;
    if (oldest !== undefined) edgeSummaryCache.delete(oldest);
  }
}

// Version-keyed active-id snapshots for delta polling: the id list only changes when fs_meta.version bumps,
// so N staff polling the same unchanged collection share one scan instead of N full JSON-filter scans.
const QUERY_IDS_CACHE_TTL_MS = 120_000;
const MAX_QUERY_IDS_CACHE_ENTRIES = 80;
const queryIdsCache = new Map<
  string,
  { version: number; rows: Array<{ doc_id: string; updated_at: number }>; expiresAt: number }
>();

function getQueryIdsCached(
  key: string,
  version: number
): Array<{ doc_id: string; updated_at: number }> | null {
  const entry = queryIdsCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now() || entry.version !== version) {
    queryIdsCache.delete(key);
    return null;
  }
  return entry.rows;
}

function setQueryIdsCached(
  key: string,
  version: number,
  rows: Array<{ doc_id: string; updated_at: number }>
): void {
  // Skip caching for very large id lists to keep isolate memory bounded
  if (rows.length > 60_000) return;
  if (queryIdsCache.has(key)) queryIdsCache.delete(key);
  queryIdsCache.set(key, { version, rows, expiresAt: Date.now() + QUERY_IDS_CACHE_TTL_MS });
  if (queryIdsCache.size > MAX_QUERY_IDS_CACHE_ENTRIES) {
    const oldest = queryIdsCache.keys().next().value;
    if (oldest !== undefined) queryIdsCache.delete(oldest);
  }
}

const INLINE_PARTIAL_INDEX_COLS = new Set([
  'clients',
  'payments',
  'attendance',
  'callCenterLog',
  'guestInvites',
  'notifications',
  'callRequests',
  'auditLogs',
  'sessions',
  'tasks',
  'packages',
]);

const PG_COL_VERSION_CACHE_TTL_MS = 20_000;
const pgColVersionCache = new Map<string, { version: number; expiresAt: number }>();

function fnv1aHash(str: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

function invalidateStaffProfileCacheForCol(col: string): void {
  if (col === 'users') {
    staffProfileCache.clear();
  }
  if (EDGE_SUMMARY_INVALIDATE_COLS.has(col)) {
    edgeSummaryCache.clear();
  }
  for (const k of pgColVersionCache.keys()) {
    if (k.endsWith(`|${col}`)) pgColVersionCache.delete(k);
  }
}

interface BatchWriteOp {
  type: 'set' | 'merge' | 'update' | 'delete';
  col: string;
  id: string;
  data?: Record<string, unknown>;
}

const PUBLIC_SETTINGS_DOCS = new Set([
  'branding',
  'features',
  'theme',
  'public_config',
  'branch_config',
  'club_info',
  'policies',
  'app_version',
  'inzan_loyalty_rules',
  'earths_kitchen_menu',
]);

const PUBLIC_CATALOG_COLLECTIONS = new Set([
  'packages',
  'classSchedules',
  'coaches',
  'exercises',
  'exerciseLibrary',
  'kitchenMenu',
  'products',
  'branches',
]);

const ADMIN_DELETE_COLLECTIONS = new Set([
  'clients',
  'payments',
  'transactions',
  'invoices',
  'users',
]);

const ADMIN_WRITE_SETTINGS_DOCS = new Set([
  'inzan_locker_config',
  'whatsapp_config',
  'sms_config',
  'payment_secrets',
  'fcm_config',
]);

const STAFF_ROLES = new Set([
  'super_admin',
  'crm_admin',
  'admin',
  'owner',
  'manager',
  'rep',
  'fitness_manager',
  'studio_manager',
  'sales_manager',
  'front_desk',
  'reception',
  'frontdesk',
  'staff',
  'coach',
  'instructor',
  'trainer',
  'sgf_owner',
  'sales_manager',
  'nutritionist',
  'kitchen',
  'sales',
  'support',
  'ops',
]);

const ADMIN_ROLES = new Set(['super_admin', 'crm_admin', 'admin', 'owner']);

const DEDICATED_KITCHEN_EMAILS = new Set(['kitchen@inzanathletics.com']);

const PRIVILEGED_USER_SELF_FIELDS = [
  'role',
  'isAdmin',
  'isSuperAdmin',
  'isFitnessManager',
  'permissions',
  'permissionTemplateId',
  'disabled',
  'archivedAt',
  'accountDeleted',
  'coachId',
  'staffId',
  'recoveryPinHash',
  'recoveryPinSalt',
];

function isDedicatedKitchenEmail(email?: string | null): boolean {
  return Boolean(email && DEDICATED_KITCHEN_EMAILS.has(email.toLowerCase().trim()));
}

function buildCanonicalKitchenUserDoc(uid: string, email: string): Record<string, unknown> {
  return {
    id: uid,
    name: "Earth's Kitchen Admin",
    email: email.toLowerCase().trim() || 'kitchen@inzanathletics.com',
    role: 'kitchen',
    department: 'Kitchen',
    jobTitle: "Earth's Kitchen Admin",
    status: 'working',
    isPending: false,
    disabled: false,
    authActivated: true,
    isFitnessManager: false,
  };
}

function stripPrivilegedUserFields(
  data: Record<string, unknown>,
  existing?: Record<string, unknown> | null
): Record<string, unknown> {
  const clean: Record<string, unknown> = { ...data };
  for (const field of PRIVILEGED_USER_SELF_FIELDS) {
    if (field in clean) {
      if (existing && field in existing) {
        clean[field] = existing[field];
      } else {
        delete clean[field];
      }
    }
  }
  return clean;
}

async function mirrorSecondaryWriteToOverlay(
  kv: KVNamespace | undefined,
  secondary: SecondaryStore | null,
  db: D1Database,
  ops: OverlayMutationOp[],
  nowMs: number,
  label: string
): Promise<void> {
  if (!kv || ops.length === 0) return;
  try {
    await applyOverlayOps(
      kv,
      ops,
      (c, ids) =>
        secondary
          ? secondary.getManyDocs(c, ids).then((m) => {
              const out = new Map<string, { data: Record<string, unknown>; createdAt: number }>();
              for (const [k, v] of m.entries()) {
                out.set(k, { data: v.data, createdAt: v.createdAt ?? nowMs });
              }
              return out;
            })
          : readManyD1Docs(db, c, ids).catch(() => new Map()),
      nowMs
    );
  } catch (ovErr) {
    console.warn(`[inzan-db] Failed to mirror secondary ${label} to overlay:`, ovErr);
  }
}

function isAllowedOrigin(origin: string): boolean {
  if (!origin) return false;
  if (
    origin === 'https://admin.inzanathletics.com' ||
    origin === 'https://inzanathletics.mitrixo.com' ||
    origin === 'https://inzanathletics.com' ||
    origin === 'https://www.inzanathletics.com' ||
    origin === 'capacitor://localhost' ||
    origin === 'ionic://localhost'
  ) {
    return true;
  }
  if (/^https:\/\/[a-z0-9-]+\.inzan-crm\.pages\.dev$/i.test(origin)) {
    return true;
  }
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
    return true;
  }
  return false;
}

function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('Origin') || '';
  const allowOrigin = isAllowedOrigin(origin) ? origin : 'https://admin.inzanathletics.com';
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-D1-Bookmark, X-Tenant-Id',
    'Access-Control-Expose-Headers': 'X-D1-Bookmark',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function buildJsonResponse(
  request: Request,
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
  d1Bookmark?: string | null
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders(request),
      ...(d1Bookmark ? { 'X-D1-Bookmark': d1Bookmark } : {}),
      ...extraHeaders,
    },
  });
}

function normalizePath(path: string): string {
  return path.replace(/^\/+|\/+$/g, '');
}

function randomFirestoreId(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < 20; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

async function readD1Doc(
  db: D1QueryExecutor,
  col: string,
  id: string
): Promise<{ data: Record<string, unknown>; createdAt: number } | null> {
  const row = await db
    .prepare(`SELECT data, created_at FROM fs_docs WHERE col_path = ? AND doc_id = ? LIMIT 1`)
    .bind(col, id)
    .first<{ data: string; created_at: number }>();
  if (!row) return null;
  return {
    data: JSON.parse(row.data) as Record<string, unknown>,
    createdAt: row.created_at,
  };
}

async function readManyD1Docs(
  db: D1QueryExecutor,
  col: string,
  ids: string[]
): Promise<Map<string, { data: Record<string, unknown>; createdAt: number }>> {
  const out = new Map<string, { data: Record<string, unknown>; createdAt: number }>();
  for (let offset = 0; offset < ids.length; offset += 80) {
    const chunkIds = ids.slice(offset, offset + 80);
    if (chunkIds.length === 0) continue;
    const placeholders = chunkIds.map(() => '?').join(',');
    const res = await db
      .prepare(`SELECT doc_id, data, created_at FROM fs_docs WHERE col_path = ? AND doc_id IN (${placeholders})`)
      .bind(col, ...chunkIds)
      .all<{ doc_id: string; data: string; created_at: number }>();
    for (const row of res.results ?? []) {
      out.set(row.doc_id, {
        data: JSON.parse(row.data) as Record<string, unknown>,
        createdAt: row.created_at,
      });
    }
  }
  return out;
}

function hasWorkerFeaturePermission(
  uDoc: { data?: Record<string, unknown> } | null,
  prof: { isAdmin?: boolean; role?: string } | null,
  permKey: 'leads.transfer' | 'members.blacklist',
  legacyField: 'can_transfer_leads' | 'can_blacklist_members'
): boolean {
  const roleLower = String(prof?.role || '').toLowerCase();
  if (roleLower === 'super_admin' || roleLower === 'crm_admin') return true;
  const customPerms = uDoc?.data?.customPermissions as Record<string, unknown> | undefined;
  if (customPerms && typeof customPerms[permKey] === 'boolean') {
    return customPerms[permKey] as boolean;
  }
  if (typeof uDoc?.data?.[legacyField] === 'boolean') {
    return uDoc.data[legacyField] as boolean;
  }
  return Boolean(
    prof?.isAdmin ||
      ['manager', 'branch_manager', 'sales_manager', 'admin', 'owner'].includes(roleLower) ||
      (permKey === 'leads.transfer' &&
        (uDoc?.data?.can_assign_leads === true || uDoc?.data?.canAssignLeads === true))
  );
}

async function resolveUserContext(
  request: Request,
  env: Env,
  db: D1QueryExecutor,
  overlayIndex: OverlaySummary,
  secondary: SecondaryStore | null
): Promise<{
  user: VerifiedFirebaseUser | null;
  profile: StaffProfile | null;
  tenantId: string;
  authError?: string;
}> {
  const adminKey = request.headers.get('X-Inzan-Admin-Key') || '';
  if (env.D1_ADMIN_SECRET && adminKey && timingSafeEqual(adminKey, env.D1_ADMIN_SECRET)) {
    const adminTenant = resolveTenantContext({ request }).tenantId;
    return {
      tenantId: adminTenant,
      user: {
        uid: 'server-admin',
        email: 'system@inzanathletics.com',
        emailVerified: true,
        projectId: env.FIREBASE_PROJECT_ID || 'inzan-crm-spark-26',
        tenantId: adminTenant,
        claims: {},
      },
      profile: {
        uid: 'server-admin',
        email: 'system@inzanathletics.com',
        role: 'super_admin',
        isStaff: true,
        isAdmin: true,
      },
    };
  }

  const authHeader = request.headers.get('Authorization') || '';
  if (!authHeader.startsWith('Bearer ')) {
    const anonTenant = resolveTenantContext({ request }).tenantId;
    return { user: null, profile: null, tenantId: anonTenant };
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    const anonTenant = resolveTenantContext({ request }).tenantId;
    return { user: null, profile: null, tenantId: anonTenant, authError: 'Empty bearer token' };
  }

  let user: VerifiedFirebaseUser;
  let tenantId = 'inzanathletics';
  try {
    const allowedProjects = buildAllowedFirebaseProjects(
      env.FIREBASE_PROJECT_ID || 'inzan-crm-spark-26',
      env.TENANT_FIREBASE_PROJECTS_JSON
    );
    user = await verifyFirebaseIdToken(token, allowedProjects);
    tenantId = resolveTenantContext({ request, verifiedUser: user }).tenantId;
  } catch (err) {
    return {
      user: null,
      profile: null,
      tenantId,
      authError: err instanceof Error ? err.message : 'Invalid token',
    };
  }

  const normalizedEmail = (user.email || '').toLowerCase().trim();
  const isHardcodedSuperAdmin =
    user.emailVerified === true &&
    (normalizedEmail === 'michaelmitry13@gmail.com' || normalizedEmail === 'fady@inzanathletics.com');

  const nowMs = Date.now();
  if (isHardcodedSuperAdmin) {
    return {
      user,
      tenantId,
      profile: {
        uid: user.uid,
        email: user.email,
        name: user.name || 'Super Admin',
        role: 'super_admin',
        isStaff: true,
        isAdmin: true,
      },
    };
  }

  if (isDedicatedKitchenEmail(normalizedEmail)) {
    return {
      user,
      tenantId,
      profile: {
        uid: user.uid,
        email: user.email,
        name: "Earth's Kitchen Admin",
        role: 'kitchen',
        isStaff: true,
        isAdmin: false,
      },
    };
  }

  const profileCacheKey = `${tenantId}:${user.uid}`;
  if (!overlayIndex.cols.users) {
    const cached = staffProfileCache.get(profileCacheKey);
    if (cached && cached.expiresAt > nowMs) {
      return { user, tenantId, profile: cached.profile };
    }
  }

  let userData: Record<string, unknown> | null = null;
  const overlayUserState = await getOverlayDoc(env.WRITE_OVERLAY, overlayIndex, 'users', user.uid);
  if (overlayUserState && overlayUserState !== 'deleted') {
    userData = overlayUserState.data;
  } else if (overlayUserState !== 'deleted') {
    if (resolvePrimaryBackend(env) === 'postgres') {
      try {
        const pgUser = await pgGetDoc(env, tenantId, 'users', user.uid);
        if (pgUser?.data) {
          userData = pgUser.data;
        }
      } catch (pgErr) {
        if (!isTransientPgPrimaryError(pgErr)) throw pgErr;
      }
    }
    if (!userData) {
      const userRes = await executeReadWithFailover({
        breaker: circuitBreaker,
        label: 'readUserProfile',
        primaryFn: async () => {
          const row = await db.prepare(
            `SELECT json_extract(data, '$.role') AS role,
                    json_extract(data, '$.disabled') AS disabled,
                    json_extract(data, '$.status') AS status,
                    json_extract(data, '$.archivedAt') AS archivedAt,
                    json_extract(data, '$.coachId') AS coachId,
                    json_extract(data, '$.email') AS email,
                    json_extract(data, '$.name') AS name,
                    json_extract(data, '$.jobTitle') AS jobTitle,
                    json_extract(data, '$.department') AS department,
                    json_extract(data, '$.permissionTemplateId') AS permissionTemplateId
             FROM fs_docs WHERE col_path = 'users' AND doc_id = ? LIMIT 1`
          )
            .bind(user.uid)
            .first<{ role?: unknown; disabled?: unknown; status?: unknown; archivedAt?: unknown; coachId?: unknown; email?: unknown; name?: unknown; jobTitle?: unknown; department?: unknown; permissionTemplateId?: unknown }>();
          if (!row) return null;
          return {
            role: row.role,
            disabled: row.disabled === 1 || row.disabled === true || row.disabled === 'true',
            status: row.status,
            archivedAt: row.archivedAt,
            coachId: row.coachId,
            email: row.email,
            name: row.name,
            jobTitle: row.jobTitle,
            department: row.department,
            permissionTemplateId: row.permissionTemplateId,
          } as Record<string, unknown>;
        },
        secondaryFn: secondary
          ? async () => (await secondary.getDoc('users', user.uid))?.data ?? null
          : null,
      });
      userData = userRes.value;
    }
  }

  // Fallback by email if legacy user doc used email as ID
  if (!userData && user.email) {
    if (overlayIndex.cols.users) {
      const userShards = await loadOverlayShardsForCollection(env.WRITE_OVERLAY, overlayIndex, 'users');
      for (const shard of userShards) {
        for (const entry of Object.values(shard.upserts)) {
          if (String(entry.data?.email || '').toLowerCase() === user.email.toLowerCase()) {
            userData = entry.data;
            break;
          }
        }
        if (userData) break;
      }
    }
    if (!userData) {
      const emailRes = await executeReadWithFailover({
        breaker: circuitBreaker,
        label: 'readUserProfileByEmail',
        primaryFn: async () => {
          const emailRow = await db.prepare(
            `SELECT json_extract(data, '$.role') AS role,
                    json_extract(data, '$.disabled') AS disabled,
                    json_extract(data, '$.status') AS status,
                    json_extract(data, '$.archivedAt') AS archivedAt,
                    json_extract(data, '$.coachId') AS coachId,
                    json_extract(data, '$.email') AS email,
                    json_extract(data, '$.name') AS name,
                    json_extract(data, '$.jobTitle') AS jobTitle,
                    json_extract(data, '$.department') AS department,
                    json_extract(data, '$.permissionTemplateId') AS permissionTemplateId
             FROM fs_docs WHERE col_path = 'users' AND lower(json_extract(data, '$.email')) = lower(?) LIMIT 1`
          )
            .bind(user.email)
            .first<{ role?: unknown; disabled?: unknown; status?: unknown; archivedAt?: unknown; coachId?: unknown; email?: unknown; name?: unknown; jobTitle?: unknown; department?: unknown; permissionTemplateId?: unknown }>();
          if (!emailRow) return null;
          return {
            role: emailRow.role,
            disabled:
              emailRow.disabled === 1 || emailRow.disabled === true || emailRow.disabled === 'true',
            status: emailRow.status,
            archivedAt: emailRow.archivedAt,
            coachId: emailRow.coachId,
            email: emailRow.email,
            name: emailRow.name,
            jobTitle: emailRow.jobTitle,
            department: emailRow.department,
            permissionTemplateId: emailRow.permissionTemplateId,
          } as Record<string, unknown>;
        },
        secondaryFn: secondary
          ? async () => {
              const allUsers = await secondary.queryCollection('users');
              const hit = allUsers.find(
                (u) => String(u.data?.email || '').toLowerCase() === (user.email || '').toLowerCase()
              );
              return hit?.data ?? null;
            }
          : null,
      });
      userData = emailRes.value;
    }
  }

  const role =
    typeof userData?.role === 'string' ? userData.role.toLowerCase().trim() : 'member';
  const isArchived = Boolean(userData) && isStaffAccountInactive(userData);
  const isStaff =
    !isArchived &&
    !!userData &&
    role !== 'member' &&
    (STAFF_ROLES.has(role) || role.length > 0);
  const isAdmin = isStaff && ADMIN_ROLES.has(role);

  const profileName =
    typeof userData?.name === 'string' && userData.name.trim()
      ? userData.name.trim()
      : user.name;
  const coachId =
    typeof userData?.coachId === 'string' && userData.coachId.trim()
      ? userData.coachId.trim()
      : undefined;
  const permissionTemplateId =
    typeof userData?.permissionTemplateId === 'string'
      ? userData.permissionTemplateId.trim().toLowerCase()
      : undefined;
  const jobTitle =
    typeof userData?.jobTitle === 'string' && userData.jobTitle.trim()
      ? userData.jobTitle.trim()
      : undefined;
  const department =
    typeof userData?.department === 'string' && userData.department.trim()
      ? userData.department.trim()
      : undefined;

  const isSgfOwner = isStaff && isSgfUserOwnerWorker({
    role,
    email: user.email,
    jobTitle,
    permissionTemplateId,
  });
  const isSgfCoach = isStaff && isSgfCoachWorker(userData);
  const isFitnessManager =
    isStaff &&
    (role === 'fitness_manager' ||
      userData?.isFitnessManager === true ||
      Boolean(jobTitle && /fitness\s*manager|head\s*coach/i.test(jobTitle)) ||
      Boolean(permissionTemplateId && /fitness[-_]?manager|head[-_]?coach/i.test(permissionTemplateId)));
  const coachDocId =
    typeof userData?.coachDocId === 'string' && userData.coachDocId.trim()
      ? userData.coachDocId.trim()
      : undefined;

  const profile: StaffProfile = {
    uid: user.uid,
    email: user.email,
    name: profileName,
    role,
    coachId,
    coachDocId,
    jobTitle,
    department,
    permissionTemplateId,
    isStaff,
    isAdmin,
    isArchived,
    isFitnessManager,
    isSgfOwner,
    isSgfCoach,
  };

  if (!overlayIndex.cols.users) {
    if (staffProfileCache.size >= 500) {
      staffProfileCache.clear();
    }
    staffProfileCache.set(`${tenantId}:${user.uid}`, {
      profile,
      expiresAt: nowMs + STAFF_PROFILE_CACHE_TTL_MS,
    });
  }

  return {
    user,
    tenantId,
    profile,
  };
}

function isPublicDocRead(col: string, id: string): boolean {
  const c = normalizePath(col);
  if (c === 'settings') {
    return PUBLIC_SETTINGS_DOCS.has(id);
  }
  return PUBLIC_CATALOG_COLLECTIONS.has(c);
}

function isPublicCollectionQuery(col: string): boolean {
  const c = normalizePath(col);
  return PUBLIC_CATALOG_COLLECTIONS.has(c);
}

function canReadDoc(
  col: string,
  id: string,
  user: VerifiedFirebaseUser | null,
  profile: StaffProfile | null
): { allowed: boolean; status: number; reason?: string } {
  const c = normalizePath(col);
  if (c === PRIVATE_AUTH_RECOVERY_COL) {
    return { allowed: false, status: 403, reason: 'Direct access to auth recovery vault is forbidden' };
  }
  if (isPublicDocRead(c, id)) {
    return { allowed: true, status: 200 };
  }
  if (!user) {
    return { allowed: false, status: 401, reason: 'Authentication required' };
  }
  if (c === 'privateConfig') {
    if (profile?.isAdmin) return { allowed: true, status: 200 };
    return { allowed: false, status: 403, reason: 'Admin permission required for privateConfig' };
  }
  if (profile?.isArchived) {
    return { allowed: false, status: 403, reason: 'This staff account has been archived.' };
  }
  if (profile?.role === 'instructor' && INSTRUCTOR_ONLY_FORBIDDEN_COLS.has(c)) {
    return { allowed: false, status: 403, reason: 'Instructors can only access their own class sessions and rosters.' };
  }
  if (isStrictCoachOrInstructorProfile(profile) && INSTRUCTOR_ONLY_FORBIDDEN_COLS.has(c)) {
    return { allowed: false, status: 403, reason: 'Coaches cannot access billing, payments, leads, or administrative records.' };
  }
  if (profile?.isSgfOwner && !profile.isAdmin && (c === 'leads' || c === 'debtors' || c === 'auditLogs' || c === 'payoutRecords' || c === 'userTargets' || c === 'targets' || c === 'privateConfig')) {
    return { allowed: false, status: 403, reason: 'SGF Academy Owner accounts are scoped strictly to SGF Academy.' };
  }
  if (profile?.role === 'kitchen' && KITCHEN_ONLY_FORBIDDEN_COLS.has(c)) {
    return { allowed: false, status: 403, reason: "Earth's Kitchen accounts can only access kitchen orders, menu, inventory, and kitchen payments." };
  }
  if (c === 'settings') {
    // Non-public settings (e.g. inzan_locker_config, secrets) require staff
    if (profile?.isStaff) return { allowed: true, status: 200 };
    return { allowed: false, status: 403, reason: 'Staff permission required for settings doc' };
  }
  if (c === 'passwordResetRequests' || c === 'pendingAccounts') {
    if (profile?.isStaff) return { allowed: true, status: 200 };
    return { allowed: false, status: 403, reason: 'Staff permission required to read queue documents' };
  }
  // Authenticated users (staff or members) can read non-secret app documents;
  // staff can read everything, members can read member-relevant docs
  if (profile?.isStaff) {
    return { allowed: true, status: 200 };
  }
  if (c === 'users' && id !== user.uid) {
    return { allowed: false, status: 403, reason: 'Cannot read other user profiles' };
  }
  return { allowed: true, status: 200 };
}

function canWriteDoc(
  op: 'set' | 'merge' | 'update' | 'delete',
  col: string,
  id: string,
  user: VerifiedFirebaseUser | null,
  profile: StaffProfile | null
): { allowed: boolean; status: number; reason?: string } {
  const c = normalizePath(col);

  if (c === PRIVATE_AUTH_RECOVERY_COL) {
    return { allowed: false, status: 403, reason: 'Direct writes to auth recovery vault are forbidden' };
  }

  if (c === 'passwordResetRequests' || c === 'pendingAccounts') {
    if (profile?.isStaff) return { allowed: true, status: 200 };
    if (op === 'set') return { allowed: true, status: 200 };
    return { allowed: false, status: user ? 403 : 401, reason: 'Staff permission required to modify queue documents' };
  }

  if (!user) {
    return { allowed: false, status: 401, reason: 'Authentication required' };
  }

  if (c === 'privateConfig') {
    if (profile?.isAdmin) return { allowed: true, status: 200 };
    return { allowed: false, status: 403, reason: 'Admin permission required for privateConfig writes' };
  }
  if (profile?.isArchived) {
    return { allowed: false, status: 403, reason: 'This staff account has been archived.' };
  }
  if (profile?.role === 'instructor' && (c === 'clients' || c === 'payments' || c === 'leads' || c === 'packages')) {
    return { allowed: false, status: 403, reason: 'Instructors cannot modify members, prices, or payments.' };
  }
  if (isStrictCoachOrInstructorProfile(profile) && (c === 'payments' || c === 'leads' || c === 'packages' || c === 'debtors' || c === 'payoutRecords' || c === 'userTargets' || c === 'targets')) {
    return { allowed: false, status: 403, reason: 'Coaches cannot modify members pricing, leads, or payments.' };
  }
  if (profile?.role === 'kitchen') {
    if (op === 'delete' && (c === 'payments' || c === 'clients')) {
      return { allowed: false, status: 403, reason: "Earth's Kitchen accounts cannot delete payment or member records." };
    }
    const isKitchenMenuSetting = c === 'settings' && id === 'earths_kitchen_menu';
    if (!KITCHEN_ALLOWED_WRITE_COLS.has(c) && !isKitchenMenuSetting) {
      return { allowed: false, status: 403, reason: "Earth's Kitchen accounts cannot modify gym CRM records." };
    }
  }

  if (op === 'delete' && ADMIN_DELETE_COLLECTIONS.has(c)) {
    if (!profile?.isAdmin) {
      return { allowed: false, status: 403, reason: `Admin permission required to delete from ${c}` };
    }
    return { allowed: true, status: 200 };
  }

  if (c === 'settings' && (ADMIN_WRITE_SETTINGS_DOCS.has(id) || /secret|config|key|token/i.test(id))) {
    if (!profile?.isAdmin && !profile?.isStaff) {
      return { allowed: false, status: 403, reason: 'Staff permission required for settings writes' };
    }
    if (ADMIN_WRITE_SETTINGS_DOCS.has(id) && !profile?.isAdmin) {
      return { allowed: false, status: 403, reason: 'Admin permission required for sensitive settings' };
    }
    return { allowed: true, status: 200 };
  }

  if (c === 'users') {
    if (profile?.isAdmin) return { allowed: true, status: 200 };
    if (profile?.isSgfOwner && op !== 'delete') return { allowed: true, status: 200 };
    if (id === user.uid && op !== 'delete') return { allowed: true, status: 200 };
    return { allowed: false, status: 403, reason: 'Admin permission required to modify users' };
  }

  if (profile?.isStaff) {
    return { allowed: true, status: 200 };
  }

  // Non-staff authenticated members may write to member-scoped collections
  const memberWritable =
    c.startsWith(`clients/${user.uid}/`) ||
    c === 'lockers' ||
    c === 'workoutLogs' ||
    c === 'bookings' ||
    c === 'fcmTokens' ||
    c === 'nutritionAppointments' ||
    c === 'memberFeedback';
  if (memberWritable) {
    return { allowed: true, status: 200 };
  }

  return { allowed: false, status: 403, reason: 'Staff permission required for this write' };
}

function buildBumpMetaStmt(db: D1QueryExecutor, colPath: string, nowMs: number): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO fs_meta (col_path, version, updated_at)
       VALUES (?, 1, ?)
       ON CONFLICT(col_path) DO UPDATE SET
         version = fs_meta.version + 1,
         updated_at = excluded.updated_at`
    )
    .bind(colPath, nowMs);
}

async function getColVersion(db: D1QueryExecutor, colPath: string): Promise<number> {
  const row = await db
    .prepare(`SELECT version FROM fs_meta WHERE col_path = ? LIMIT 1`)
    .bind(colPath)
    .first<{ version: number }>();
  return typeof row?.version === 'number' ? row.version : 0;
}

export default {
  async fetch(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }

    const url = new URL(request.url);
    const pathname = url.pathname;
    const initialSecondary = createSecondaryStore(env, resolveTenantContext({ request }).tenantId);
    const scheduleBackground = (promise: Promise<unknown>) => {
      if (ctx && typeof ctx.waitUntil === 'function') {
        ctx.waitUntil(promise);
      } else {
        void promise;
      }
    };
    const dispatchAsyncMirror = (
      targetStore: SecondaryStore | null,
      targetTenantId: string,
      ops: SecondaryMutationOp[],
      nowMs: number
    ) => {
      if (ops.length === 0) return;
      // Offload high-volume attendance writes via Cloudflare Queue when bound, with direct fallback
      const isAttendanceOnly =
        ops.length === 1 && ops[0]?.col === 'attendance' && ops[0]?.type === 'set' && ops[0]?.data;
      if (env.ASYNC_QUEUE && isAttendanceOnly) {
        scheduleBackground(
          env.ASYNC_QUEUE.send({
            kind: 'async_attendance',
            tenantId: targetTenantId,
            docId: ops[0]!.id,
            data: ops[0]!.data!,
            nowMs,
          }).catch(() =>
            targetStore ? mirrorOpsToSecondary(targetStore, ops, nowMs) : Promise.resolve()
          )
        );
        return;
      }
      if (targetStore) {
        scheduleBackground(mirrorOpsToSecondary(targetStore, ops, nowMs));
      }
    };

    // Route reads through D1 Sessions API (edge read replicas when enabled) and writes through primary
    const reqBookmark = (request.headers.get('X-D1-Bookmark') || '').trim();
    const isWriteMethod =
      request.method === 'POST' || request.method === 'PATCH' || request.method === 'DELETE';
    const isMutatingEndpoint =
      isWriteMethod &&
      pathname !== '/v1/query' &&
      pathname !== '/v1/clients/transfer-filter' &&
      pathname !== '/v1/push/send' &&
      pathname !== '/api/staff/resolve-identifier' &&
      pathname !== '/v1/auth/resolve-staff-login' &&
      !pathname.startsWith('/v1/search/');
    const d1Session: D1DatabaseSession | null =
      typeof (env.DB as { withSession?: unknown })?.withSession === 'function'
        ? env.DB.withSession(
            isMutatingEndpoint ? 'first-primary' : reqBookmark || 'first-unconstrained'
          )
        : null;
    const readDb: D1QueryExecutor = d1Session ?? env.DB;
    const jsonResponse = (
      req: Request,
      body: unknown,
      status = 200,
      extraHeaders: Record<string, string> = {}
    ): Response =>
      buildJsonResponse(req, body, status, extraHeaders, d1Session ? d1Session.getBookmark() : null);

    try {
      const primaryBackend = resolvePrimaryBackend(env);
      // Skip KV overlay summary round-trip on hot Postgres primary paths; preserve for /v1/health, /v1/flush-overlay, and D1 fallback
      const needsOverlaySummary =
        primaryBackend !== 'postgres' || pathname === '/v1/health' || pathname === '/v1/flush-overlay';
      const overlayIndex: OverlaySummary = needsOverlaySummary
        ? await loadOverlaySummary(env.WRITE_OVERLAY)
        : { cols: {}, totalPending: 0 };

      // 1. Health endpoint (probes D1 primary + Neon Postgres secondary + KV overlay + circuit breaker)
      if (pathname === '/v1/health' && request.method === 'GET') {
        const primaryStartedAt = Date.now();
        const [primaryProbe, secondaryProbe] = await Promise.all([
          withTimeout(env.DB.prepare('SELECT 1 AS ok').first<{ ok: number }>(), 2000, 'D1 health')
            .then((row) => ({
              ok: row?.ok === 1,
              latencyMs: Date.now() - primaryStartedAt,
            }))
            .catch((err) => ({
              ok: false,
              latencyMs: Date.now() - primaryStartedAt,
              error: err instanceof Error ? err.message : String(err),
            })),
          initialSecondary
            ? withTimeout(initialSecondary.ping(), 2500, 'Neon secondary health').catch((err) => ({
                ok: false,
                configured: true,
                provider: initialSecondary.provider,
                latencyMs: 0,
                error: err instanceof Error ? err.message : String(err),
              }))
            : Promise.resolve({
                ok: false,
                configured: false,
                provider: 'neon-postgres' as const,
                latencyMs: 0,
              }),
        ]);
        const pendingDocs = overlayIndex.totalPending;
        const breakerStatus = circuitBreaker.getStatus();
        return jsonResponse(request, {
          ok: primaryProbe.ok || secondaryProbe.ok,
          db: 'inzan-crm-db',
          env: env.ENVIRONMENT || 'production',
          primaryBackend,
          primary: primaryProbe,
          secondary: secondaryProbe,
          overlayActive: pendingDocs > 0,
          overlayPendingDocs: pendingDocs,
          circuitState: breakerStatus.state,
          circuitFailures: breakerStatus.failures,
          authRecovery: {
            enabled: true,
            hasServiceAccount: hasFirebaseServiceAccount(env),
            hasVaultSecret: Boolean(resolveVaultSecret(env)),
          },
          ts: Date.now(),
        });
      }

      // 1b. Public VAPID public key endpoint for Web Push (Android & iOS Home Screen PWAs)
      if (pathname === '/v1/push/vapid-public-key' && request.method === 'GET') {
        const publicKey = (env.VAPID_PUBLIC_KEY || '').trim();
        return jsonResponse(
          request,
          {
            ok: Boolean(publicKey),
            publicKey,
          },
          200,
          { 'Cache-Control': 'public, max-age=3600' }
        );
      }

      // Authenticate caller if bearer token or admin key provided
      const { user, profile, tenantId: activeTenantId, authError } = await resolveUserContext(
        request,
        env,
        readDb,
        overlayIndex,
        initialSecondary
      );
      if (authError) {
        return jsonResponse(request, { error: authError }, 401);
      }
      const secondary =
        initialSecondary && initialSecondary.tenantId !== activeTenantId
          ? createSecondaryStore(env, activeTenantId)
          : initialSecondary;
      const scheduleD1BurnInMirror = (
        mutations: Array<{
          type: 'upsert' | 'delete';
          col: string;
          id: string;
          data?: Record<string, unknown>;
        }>,
        nowMs: number
      ) => {
        if (activeTenantId !== 'inzanathletics' || mutations.length === 0) return;
        const stmts: D1PreparedStatement[] = [];
        const touchedCols = new Set<string>();
        const projOps: ProjectionWriteOp[] = [];
        const ftsOps: Array<{ type: 'upsert' | 'delete'; id: string; data?: Record<string, unknown> }> = [];
        for (const m of mutations) {
          touchedCols.add(m.col);
          if (m.type === 'delete') {
            stmts.push(
              env.DB.prepare(`DELETE FROM fs_docs WHERE col_path = ? AND doc_id = ?`).bind(m.col, m.id)
            );
            if (isProjectionTrackedCol(m.col)) projOps.push({ type: 'delete', col: m.col, id: m.id });
            if (m.col === 'clients') ftsOps.push({ type: 'delete', id: m.id });
          } else if (m.data) {
            stmts.push(
              env.DB.prepare(
                `INSERT INTO fs_docs (col_path, doc_id, data, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?)
                 ON CONFLICT(col_path, doc_id) DO UPDATE SET
                   data = excluded.data,
                   updated_at = excluded.updated_at`
              ).bind(m.col, m.id, JSON.stringify(m.data), nowMs, nowMs)
            );
            if (isProjectionTrackedCol(m.col)) {
              projOps.push({ type: 'upsert', col: m.col, id: m.id, data: m.data, updatedAt: nowMs });
            }
            if (m.col === 'clients') ftsOps.push({ type: 'upsert', id: m.id, data: m.data });
          }
        }
        for (const col of touchedCols) {
          stmts.push(buildBumpMetaStmt(env.DB, col, nowMs));
        }
        if (projOps.length > 0) {
          stmts.push(...buildSyncProjectionStmts(env.DB, projOps));
        }
        scheduleBackground(
          (async () => {
            for (let i = 0; i < stmts.length; i += 80) {
              await env.DB.batch(stmts.slice(i, i + 80));
            }
            if (ftsOps.length > 0) {
              await syncClientFtsBestEffort(env.DB, ftsOps);
            }
          })().catch(() => {})
        );
      };

      // 1b-2. Atomic PostgreSQL Row-Locked Counter Allocator (POST /v1/counters/next)
      if (pathname === '/v1/counters/next' && request.method === 'POST') {
        if (!user || !profile?.isStaff) {
          return jsonResponse(
            request,
            { error: 'Staff authentication required' },
            !user ? 401 : 403
          );
        }
        const body = (await request.json().catch(() => ({}))) as {
          name?: string;
          prefix?: string;
          padLength?: number;
          startAt?: number;
        };
        const counterName = String(body.name || '').trim();
        if (!counterName) {
          return jsonResponse(request, { error: 'Missing counter name' }, 400);
        }
        const allocated = await pgAllocateNextCounter(env, activeTenantId, counterName, {
          prefix: body.prefix,
          padLength: body.padLength,
          startAt: body.startAt,
        });
        if (activeTenantId === 'inzanathletics') {
          const nowMs = Date.now();
          scheduleBackground(
            env.DB.batch([
              env.DB.prepare(
                `INSERT INTO fs_docs (col_path, doc_id, data, created_at, updated_at)
                 VALUES ('counters', ?, ?, ?, ?)
                 ON CONFLICT(col_path, doc_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`
              ).bind(
                counterName,
                JSON.stringify({
                  name: counterName,
                  value: allocated.value,
                  seq: allocated.value,
                  current: allocated.value,
                  formatted: allocated.formatted,
                  updatedAt: nowMs,
                }),
                nowMs,
                nowMs
              ),
              buildBumpMetaStmt(env.DB, 'counters', nowMs),
            ]).catch(() => {})
          );
        }
        return jsonResponse(request, { ok: true, ...allocated });
      }

      // 1c. Atomic 1:6 Platform / Class Capacity Booking Endpoint (PostgreSQL SELECT ... FOR UPDATE)
      if ((pathname === '/v1/classes/book' || pathname === '/api/classes/book') && request.method === 'POST') {
        if (!user) {
          return jsonResponse(request, { error: 'Authentication required' }, 401);
        }
        const body = (await request.json().catch(() => ({}))) as {
          classId?: string;
          clientId?: string;
          memberId?: string;
          action?: 'join' | 'leave';
          allowWaitlist?: boolean;
        };
        const classId = String(body.classId || '').trim();
        const clientId = String(body.clientId || user.uid || '').trim();
        const action = body.action === 'leave' ? 'leave' : 'join';
        if (!classId || !clientId) {
          return jsonResponse(request, { error: 'Missing classId or clientId' }, 400);
        }

        const bookingRes = await bookOrLeaveClassAtomic(env, {
          tenantId: activeTenantId,
          classId,
          clientId,
          memberId: body.memberId ? String(body.memberId) : undefined,
          action,
          allowWaitlist: body.allowWaitlist !== false,
          seedScheduleFromFallback: async () => {
            const d1Schedule = await readD1Doc(readDb, 'classSchedules', classId).catch(() => null);
            return d1Schedule?.data ?? null;
          },
        });

        // Keep D1 live fallback & onSnapshot version counters in sync while D1 fallback remains enabled
        if (bookingRes.ok && activeTenantId === 'inzanathletics') {
          const nowMs = Date.now();
          const nowIso = new Date(nowMs).toISOString();
          const bookingDocId = `${classId}_${clientId}`;
          const bookingDocData = {
            classId,
            scheduleId: classId,
            clientId,
            status:
              bookingRes.status === 'booked'
                ? 'booked'
                : bookingRes.status === 'waitlisted'
                ? 'waitlist'
                : 'cancelled',
            updatedAt: nowIso,
          };
          scheduleBackground(
            env.DB.batch([
              env.DB.prepare(
                `INSERT INTO fs_docs (col_path, doc_id, data, created_at, updated_at)
                 VALUES ('classSchedules', ?, ?, ?, ?)
                 ON CONFLICT(col_path, doc_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`
              ).bind(classId, JSON.stringify(bookingRes.updatedScheduleData), nowMs, nowMs),
              env.DB.prepare(
                `INSERT INTO fs_docs (col_path, doc_id, data, created_at, updated_at)
                 VALUES ('classBookings', ?, ?, ?, ?)
                 ON CONFLICT(col_path, doc_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`
              ).bind(bookingDocId, JSON.stringify(bookingDocData), nowMs, nowMs),
              buildBumpMetaStmt(env.DB, 'classSchedules', nowMs),
              buildBumpMetaStmt(env.DB, 'classBookings', nowMs),
            ]).catch(() => {})
          );
        }

        return jsonResponse(request, bookingRes, bookingRes.httpStatus);
      }

      // 2. Efficient version-poller for onSnapshot adapters (1 D1 query with Neon failover)
      if (pathname === '/v1/sync-versions' && request.method === 'GET') {
        const colsParam = url.searchParams.get('cols') || '';
        const cols = Array.from(
          new Set(
            colsParam
              .split(',')
              .map((c) => normalizePath(c.trim()))
              .filter(Boolean)
          )
        ).slice(0, 60);

        const versions: Record<string, number> = {};
        if (cols.length > 0) {
          if (primaryBackend === 'postgres' && !cols.some((c) => Boolean(overlayIndex.cols[c]))) {
            try {
              const pgVersions = await pgSyncVersions(env, activeTenantId, cols);
              for (const c of cols) {
                versions[c] = pgVersions[c] ?? 0;
              }
              return jsonResponse(request, { versions, ts: Date.now(), source: 'postgres' });
            } catch (pgErr) {
              if (!isTransientPgPrimaryError(pgErr)) throw pgErr;
            }
          }
          const readRes = await executeReadWithFailover({
            breaker: circuitBreaker,
            label: 'sync-versions',
            primaryFn: async () => {
              const placeholders = cols.map(() => '?').join(',');
              const res = await readDb.prepare(
                `SELECT col_path, version FROM fs_meta WHERE col_path IN (${placeholders})`
              )
                .bind(...cols)
                .all<{ col_path: string; version: number }>();
              const map: Record<string, number> = {};
              for (const row of res.results ?? []) {
                map[row.col_path] = Number(row.version) || 0;
              }
              return map;
            },
            secondaryFn: secondary ? () => secondary.getMetaVersions(cols) : null,
          });

          for (const c of cols) {
            versions[c] = (readRes.value[c] ?? 0) + (overlayIndex.cols[c]?.version ?? 0);
          }
        }

        return jsonResponse(request, { versions, ts: Date.now() });
      }

      // 2b. Admin endpoint to flush pending KV write-overlay entries back into D1 (+ mirror to Neon)
      if (pathname === '/v1/flush-overlay' && request.method === 'POST') {
        if (!profile?.isAdmin) {
          return jsonResponse(request, { error: 'Admin permission required' }, user ? 403 : 401);
        }
        const flushed = await flushAllOverlayToD1(env.WRITE_OVERLAY, env.DB, buildBumpMetaStmt);
        if (secondary && flushed > 0) {
          scheduleBackground(
            secondary
              .listUpdatedSince(Date.now() - 60_000, 1)
              .catch(() => {})
          );
        }
        return jsonResponse(request, { ok: true, flushed, remaining: 0 });
      }

      // 2c. Admin paginated sync from Primary D1 -> Secondary Neon Postgres
      if (pathname === '/v1/sync-secondary' && request.method === 'POST') {
        if (!profile?.isAdmin) {
          return jsonResponse(request, { error: 'Admin permission required' }, user ? 403 : 401);
        }
        if (!secondary) {
          return jsonResponse(request, { error: 'Secondary database is not configured' }, 400);
        }
        const body = (await request.json().catch(() => ({}))) as {
          offset?: number;
          limit?: number;
        };
        const offset = Math.max(0, Math.floor(Number(body.offset ?? 0)));
        const limit = Math.max(1, Math.min(500, Math.floor(Number(body.limit ?? 400))));

        const [countRow, docsRes] = await Promise.all([
          env.DB.prepare(`SELECT COUNT(*) AS total FROM fs_docs`).first<{ total: number }>(),
          env.DB.prepare(
            `SELECT col_path, doc_id, data, created_at, updated_at
             FROM fs_docs
             ORDER BY col_path, doc_id
             LIMIT ? OFFSET ?`
          )
            .bind(limit, offset)
            .all<{
              col_path: string;
              doc_id: string;
              data: string;
              created_at: number;
              updated_at: number;
            }>(),
        ]);

        const totalPrimary = Number(countRow?.total ?? 0);
        const rows = docsRes.results ?? [];
        const bulkDocs = rows.map((r) => ({
          col: r.col_path,
          id: r.doc_id,
          data: JSON.parse(r.data) as Record<string, unknown>,
          createdAt: r.created_at,
          updatedAt: r.updated_at,
        }));
        const synced = await secondary.upsertBulkDocs(bulkDocs);

        if (offset === 0) {
          const metaRes = await env.DB.prepare(
            `SELECT col_path, version, updated_at FROM fs_meta`
          ).all<{ col_path: string; version: number; updated_at: number }>();
          const metaRows = (metaRes.results ?? []).map((m) => ({
            col: m.col_path,
            version: Number(m.version) || 1,
            updatedAt: Number(m.updated_at) || Date.now(),
          }));
          if (metaRows.length > 0) {
            await secondary.upsertMeta(metaRows);
          }
        }

        const nextOffset = offset + rows.length;
        const done = rows.length < limit || nextOffset >= totalPrimary;
        return jsonResponse(request, {
          ok: true,
          provider: secondary.provider,
          synced,
          offset,
          nextOffset,
          done,
          totalPrimary,
        });
      }

      // 2d. Admin reconcile recent writes from Secondary Neon Postgres back to Primary D1
      if (pathname === '/v1/reconcile-primary' && request.method === 'POST') {
        if (!profile?.isAdmin) {
          return jsonResponse(request, { error: 'Admin permission required' }, user ? 403 : 401);
        }
        if (!secondary) {
          return jsonResponse(request, { error: 'Secondary database is not configured' }, 400);
        }
        const body = (await request.json().catch(() => ({}))) as {
          sinceMs?: number;
          limit?: number;
        };
        const sinceMs = Number(body.sinceMs ?? Date.now() - 24 * 60 * 60_000);
        const limit = Math.max(1, Math.min(400, Math.floor(Number(body.limit ?? 250))));
        const secondaryDocs = await secondary.listUpdatedSince(sinceMs, limit);
        if (secondaryDocs.length === 0) {
          return jsonResponse(request, { ok: true, reconciled: 0, sinceMs });
        }

        const nowMs = Date.now();
        const stmts: D1PreparedStatement[] = [];
        const cols = new Set<string>();
        for (const doc of secondaryDocs) {
          cols.add(doc.col);
          stmts.push(
            env.DB.prepare(
              `INSERT INTO fs_docs (col_path, doc_id, data, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?)
               ON CONFLICT(col_path, doc_id) DO UPDATE SET
                 data = CASE WHEN excluded.updated_at >= fs_docs.updated_at THEN excluded.data ELSE fs_docs.data END,
                 updated_at = MAX(fs_docs.updated_at, excluded.updated_at)`
            ).bind(
              doc.col,
              doc.id,
              JSON.stringify(doc.data),
              doc.createdAt ?? nowMs,
              doc.updatedAt ?? nowMs
            )
          );
        }
        for (const col of cols) {
          stmts.push(buildBumpMetaStmt(env.DB, col, nowMs));
        }
        await env.DB.batch(stmts);
        return jsonResponse(request, {
          ok: true,
          reconciled: secondaryDocs.length,
          sinceMs,
        });
      }

      // 2e. RedGITS Live Diff-Only Sync Status (D1 primary + Neon failover)
      if (pathname === '/v1/redgits-sync/status' && request.method === 'GET') {
        if (!user) {
          return jsonResponse(request, { error: 'Authentication required' }, 401);
        }
        if (!profile?.isStaff) {
          return jsonResponse(request, { error: 'Forbidden: Staff permission required' }, 403);
        }
        const statusRes = await executeReadWithFailover({
          breaker: circuitBreaker,
          label: 'GET /v1/redgits-sync/status',
          primaryFn: async () => (await readD1Doc(readDb, 'settings', 'redgits_sync_status'))?.data ?? null,
          secondaryFn: secondary ? async () => (await secondary.getDoc('settings', 'redgits_sync_status'))?.data ?? null : null,
        });
        return jsonResponse(request, {
          ok: true,
          status: statusRes.value ?? null,
        });
      }

      // 2f. RedGITS Live Diff-Only Sync (adds missing data from inzan.redgits.com without overwriting CRM edits)
      if (pathname === '/v1/redgits-sync' && request.method === 'POST') {
        if (!user) {
          return jsonResponse(request, { error: 'Authentication required' }, 401);
        }

        const body = (await request.json().catch(() => ({}))) as {
          mode?: string;
          username?: string;
          password?: string;
          queued?: boolean;
        };
        const mode: 'fast' | 'full' | 'leads' =
          body?.mode === 'full' ? 'full' : body?.mode === 'leads' ? 'leads' : 'fast';

        if ((body?.queued || url.searchParams.get('queued') === '1') && env.ASYNC_QUEUE) {
          await env.ASYNC_QUEUE.send({
            kind: 'redgits_sync',
            mode: mode === 'leads' ? 'leads' : 'fast',
            callerEmail: user.email || 'staff@inzanathletics.com',
            callerName: user.name || user.email || 'Inzan Staff',
          });
          return jsonResponse(request, { ok: true, queued: true, mode }, 202);
        }

        const canRunFullOrFast = Boolean(
          profile?.isAdmin ||
            ['manager', 'branch_manager', 'sales_manager', 'crm_admin', 'super_admin', 'admin', 'owner'].includes(
              profile?.role || ''
            )
        );
        const canRunSync = mode === 'leads' ? Boolean(profile?.isStaff) : canRunFullOrFast;
        if (!canRunSync) {
          return jsonResponse(
            request,
            {
              error:
                mode === 'leads'
                  ? 'Forbidden: Staff permission required for live RedGITS lead sync.'
                  : 'Forbidden: Only Inzan Athletics Managers or Admins can trigger full RedGITS sync.',
            },
            403
          );
        }

        const currentStatus = await readD1Doc(env.DB, 'settings', 'redgits_sync_status').catch(() => null);
        const curStatusData = currentStatus?.data as Record<string, unknown> | undefined;
        if (
          curStatusData?.status === 'running' &&
          curStatusData?.startedAt &&
          Date.now() - Date.parse(String(curStatusData.startedAt)) < 90_000
        ) {
          return jsonResponse(
            request,
            { error: 'A RedGITS diff sync is already running. Please wait a moment for it to finish.' },
            409
          );
        }

        try {
          const result = await runWorkerRedgitsDiffSync({
            db: env.DB,
            secondary,
            mode,
            caller: {
              email: user.email || 'staff@inzanathletics.com',
              name: user.name || user.email || 'Inzan Staff',
            },
            username: body?.username ? String(body.username) : undefined,
            password: body?.password ? String(body.password) : undefined,
          });

          if (result.secondaryOps.length > 0) {
            if (primaryBackend === 'postgres') {
              const nowSyncMs = Date.now();
              for (let i = 0; i < result.secondaryOps.length; i += 250) {
                await pgApplyMutations(
                  env,
                  activeTenantId,
                  result.secondaryOps.slice(i, i + 250),
                  nowSyncMs
                ).catch((pgSyncErr) => {
                  console.warn('[inzan-db] RedGITS PG write warning:', pgSyncErr);
                });
              }
              const syncDoc = await readD1Doc(env.DB, 'settings', 'redgits_sync_status').catch(() => null);
              if (syncDoc?.data) {
                await pgApplyMutations(
                  env,
                  activeTenantId,
                  [{ type: 'set', col: 'settings', id: 'redgits_sync_status', data: syncDoc.data }],
                  nowSyncMs
                ).catch(() => {});
              }
              for (const col of ['clients', 'payments', 'attendance', 'packages', 'guestInvites', 'users', 'coaches', 'settings']) {
                invalidateStaffProfileCacheForCol(col);
              }
            } else if (secondary) {
              scheduleBackground(mirrorOpsToSecondary(secondary, result.secondaryOps, Date.now()));
            }
          }

          const { secondaryOps: _discard, ...publicResult } = result;
          return jsonResponse(request, publicResult, 200);
        } catch (syncErr) {
          const message = syncErr instanceof Error ? syncErr.message : 'Failed to sync with RedGITS';
          const status =
            message.includes('0 active members') || message.includes('0 leads') || message.includes('authenticate')
              ? 502
              : 500;
          return jsonResponse(request, { error: message }, status);
        }
      }

      // 2g. Admin endpoint: manually run nightly expiry & freeze auto-resume sweep
      if (pathname === '/v1/cron/run-expiry-sweep' && request.method === 'POST') {
        if (!profile?.isAdmin) {
          return jsonResponse(request, { error: 'Admin permission required' }, user ? 403 : 401);
        }
        const sweepRes = await runExpirySweepAndPersist(env, secondary);
        return jsonResponse(request, { ok: true, ...sweepRes });
      }

      // 2g-2. Manager/Admin endpoint: preview (dryRun) or execute 45d warning & 60d no-comment auto-unassign sweep
      if (pathname === '/v1/clients/auto-unassign-sweep' && request.method === 'POST') {
        if (!user || !profile?.isStaff) {
          return jsonResponse(request, { error: 'Staff authentication required' }, user ? 403 : 401);
        }
        const userDoc = await readD1Doc(readDb, 'users', user.uid).catch(() => null);
        if (
          !profile.isAdmin &&
          !hasWorkerFeaturePermission(userDoc, profile, 'leads.transfer', 'can_transfer_leads')
        ) {
          return jsonResponse(request, { error: 'Sales Manager or Admin permission required' }, 403);
        }
        const body = (await request.json().catch(() => ({}))) as { dryRun?: boolean };
        const res = await runStaleLeadAutoUnassignSweep(env, secondary, {
          dryRun: body?.dryRun !== false ? Boolean(body?.dryRun) : false,
        });
        return jsonResponse(request, { ok: true, ...res });
      }

      // 2h. Admin endpoint: rebuild FTS5 clients_search_fts index from fs_docs
      if (pathname === '/v1/search/rebuild-index' && request.method === 'POST') {
        if (!profile?.isAdmin) {
          return jsonResponse(request, { error: 'Admin permission required' }, user ? 403 : 401);
        }
        await env.DB.prepare(`DELETE FROM clients_search_fts`).run();
        const rows = await env.DB.prepare(
          `SELECT doc_id, data FROM fs_docs WHERE col_path = 'clients'`
        ).all<{ doc_id: string; data: string }>();

        let indexed = 0;
        const stmts: D1PreparedStatement[] = [];
        for (const r of rows.results ?? []) {
          try {
            const parsedData = JSON.parse(r.data) as Record<string, unknown>;
            stmts.push(...buildSyncClientFtsStmts(env.DB, r.doc_id, parsedData));
            indexed += 1;
          } catch {
            // Skip malformed row
          }
        }
        for (let i = 0; i < stmts.length; i += 40) {
          await env.DB.batch(stmts.slice(i, i + 40));
        }
        return jsonResponse(request, { ok: true, indexed });
      }

      // Shared collection/doc loader helpers (used by /v1/doc guards, coach/instructor/SGF & staff endpoints)
      const loadColDocsWorker = async (colName: string): Promise<StoredDoc[]> => {
        if (primaryBackend === 'postgres' && !overlayIndex.cols[colName]) {
          try {
            const res = await pgQueryCollection(env, activeTenantId, { query: { colPath: colName } });
            if (Array.isArray(res?.docs)) return res.docs;
          } catch (pgErr) {
            if (!isTransientPgPrimaryError(pgErr)) throw pgErr;
          }
        }
        const rows = await readDb
          .prepare(`SELECT doc_id, data, created_at, updated_at FROM fs_docs WHERE col_path = ?`)
          .bind(colName)
          .all<{ doc_id: string; data: string; created_at: number; updated_at: number }>();
        const out: StoredDoc[] = [];
        for (const r of rows.results ?? []) {
          try {
            out.push({
              id: r.doc_id,
              data: JSON.parse(r.data) as Record<string, unknown>,
              createdAt: r.created_at,
              updatedAt: r.updated_at,
            });
          } catch {
            // skip malformed row
          }
        }
        return out;
      };

      const loadSingleDocWorker = async (colName: string, docId: string): Promise<StoredDoc | null> => {
        const ov = await getOverlayDoc(env.WRITE_OVERLAY, overlayIndex, colName, docId);
        if (ov === 'deleted') return null;
        if (ov) return { id: docId, data: ov.data, createdAt: ov.createdAt, updatedAt: ov.updatedAt };
        if (primaryBackend === 'postgres') {
          try {
            const pgDoc = await pgGetDoc(env, activeTenantId, colName, docId);
            if (!pgDoc) return null;
            return { id: docId, data: pgDoc.data, createdAt: pgDoc.createdAt, updatedAt: pgDoc.updatedAt };
          } catch (pgErr) {
            if (!isTransientPgPrimaryError(pgErr)) throw pgErr;
          }
        }
        const d1Doc = await readD1Doc(readDb, colName, docId).catch(() => null);
        if (!d1Doc) return null;
        return { id: docId, data: d1Doc.data, createdAt: d1Doc.createdAt, updatedAt: d1Doc.createdAt };
      };

      const persistInternalOpsWorker = async (
        ops: Array<{ type: 'set' | 'merge'; col: string; id: string; data: Record<string, unknown> }>,
        nowMs = Date.now()
      ): Promise<void> => {
        if (ops.length === 0) return;
        let wrotePg = false;
        if (primaryBackend === 'postgres') {
          try {
            await pgApplyMutations(env, activeTenantId, ops, nowMs);
            wrotePg = true;
          } catch (pgErr) {
            if (!isTransientPgPrimaryError(pgErr)) throw pgErr;
          }
        }

        if (activeTenantId === 'inzanathletics' || !wrotePg) {
          const d1Stmts: D1PreparedStatement[] = [];
          const touchedCols = new Set<string>();
          for (const op of ops) {
            touchedCols.add(op.col);
            let finalData = op.data;
            let createdAt = nowMs;
            if (op.type === 'merge') {
              const existingD1 = await readD1Doc(env.DB, op.col, op.id).catch(() => null);
              if (existingD1) {
                finalData = { ...existingD1.data, ...op.data };
                createdAt = existingD1.createdAt;
              }
            }
            d1Stmts.push(
              env.DB.prepare(
                `INSERT INTO fs_docs (col_path, doc_id, data, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?)
                 ON CONFLICT(col_path, doc_id) DO UPDATE SET
                   data = excluded.data,
                   updated_at = excluded.updated_at`
              ).bind(op.col, op.id, JSON.stringify(finalData), createdAt, nowMs)
            );
          }
          for (const col of touchedCols) {
            d1Stmts.push(buildBumpMetaStmt(env.DB, col, nowMs));
            invalidateStaffProfileCacheForCol(col);
          }
          if (wrotePg) {
            scheduleBackground(env.DB.batch(d1Stmts).catch(() => {}));
          } else {
            await env.DB.batch(d1Stmts);
            if (secondary) {
              dispatchAsyncMirror(secondary, activeTenantId, ops, nowMs);
            }
          }
        } else {
          for (const op of ops) {
            invalidateStaffProfileCacheForCol(op.col);
          }
        }
      };

      // 2i. Multi-Identifier Staff & Coach Resolution (Email, emailAliases, STAFF-XXX, COACH-XXX, Primary/Secondary Phone)
      if (
        (pathname === '/api/staff/resolve-identifier' ||
          pathname === '/v1/auth/resolve-staff-login') &&
        request.method === 'POST'
      ) {
        const clientIp = extractClientIp(request);
        if (!checkResolveIpRateLimit(clientIp)) {
          return jsonResponse(
            request,
            { ok: false, error: 'Too many lookup attempts. Please wait a few minutes and try again.' },
            429
          );
        }

        const body = (await request.json().catch(() => ({}))) as {
          identifier?: string;
          term?: string;
        };
        const identifier = String(body.identifier ?? body.term ?? '').trim();
        if (!identifier || identifier.length > 160) {
          return jsonResponse(
            request,
            { ok: false, error: 'Please enter your Email, Staff/Coach ID, or Phone Number.' },
            400
          );
        }

        const [userDocs, coachDocs] = await Promise.all([
          loadColDocsWorker('users'),
          loadColDocsWorker('coaches'),
        ]);

        const resolved = resolveWorkerStaffAccount(identifier, userDocs, coachDocs);
        if (!resolved.matched || !resolved.account) {
          if (resolved.archivedMatchOnly) {
            return jsonResponse(
              request,
              {
                ok: false,
                archived: true,
                error:
                  'This staff account has been archived. Contact an administrator to restore access.',
              },
              403
            );
          }
          return jsonResponse(
            request,
            {
              ok: false,
              error: 'Account not found. Please check your Email, ID, or Phone Number.',
            },
            404
          );
        }

        const acct = resolved.account;
        const vaultDoc = await loadSingleDocWorker(PRIVATE_AUTH_RECOVERY_COL, acct.uid).catch(
          () => null
        );
        const hasRecoveryPin = Boolean(vaultDoc?.data?.pinHash);

        return jsonResponse(request, {
          ok: true,
          email: acct.email,
          maskedEmail: acct.maskedEmail,
          fallbackEmails: acct.fallbackEmails,
          ...(acct.loginCode ? { loginCode: acct.loginCode } : {}),
          hasRealEmail: acct.hasRealEmail,
          hasRecoveryPin,
          maskedPhoneLast2: acct.maskedPhoneLast2,
          isInternalEmail: acct.isInternalEmail,
        });
      }

      // 2j. Attach Real Personal Email to Staff/Coach Profile (updates Firebase Auth email + preserves old @inzan.com in emailAliases)
      if (
        (pathname === '/api/staff/attach-real-email' ||
          pathname === '/v1/auth/attach-real-email') &&
        request.method === 'POST'
      ) {
        if (!user) {
          return jsonResponse(request, { ok: false, error: 'Authentication required' }, 401);
        }
        if (profile?.isArchived) {
          return jsonResponse(
            request,
            { ok: false, error: 'This staff account has been archived.' },
            403
          );
        }

        const existingUserDoc = await loadSingleDocWorker('users', user.uid);
        const existingRole = String(
          existingUserDoc?.data?.role ?? profile?.role ?? ''
        )
          .trim()
          .toLowerCase();
        if (existingRole === 'client' || existingRole === 'member') {
          return jsonResponse(
            request,
            { ok: false, error: 'Staff or coach account required.' },
            403
          );
        }

        const body = (await request.json().catch(() => ({}))) as {
          realEmail?: string;
          phone?: string;
        };
        const cleanRealEmail = String(body.realEmail || '')
          .trim()
          .toLowerCase();

        if (
          !cleanRealEmail ||
          !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanRealEmail) ||
          isInternalNonInboxEmailWorker(cleanRealEmail)
        ) {
          return jsonResponse(
            request,
            {
              ok: false,
              error:
                'Please enter a real personal email inbox (like Gmail, iCloud, Outlook, or Yahoo) — not an @inzan.com internal ID.',
            },
            400
          );
        }

        const allUsers = await loadColDocsWorker('users');
        const conflictingUser = allUsers.find((u) => {
          if (u.id === user.uid) return false;
          const uEmail = String(u.data?.email || '').trim().toLowerCase();
          if (uEmail !== cleanRealEmail) return false;
          const status = String(u.data?.status || '').trim().toLowerCase();
          const archived =
            Boolean(u.data?.archivedAt) ||
            u.data?.disabled === true ||
            status === 'nonworking' ||
            status === 'archived';
          return !archived;
        });
        if (conflictingUser) {
          return jsonResponse(
            request,
            { ok: false, error: 'That email address is already linked to another account.' },
            409
          );
        }

        const authHeader = request.headers.get('Authorization') || '';
        const rawBearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
        const targetProjectId = env.FIREBASE_PROJECT_ID || 'inzan-crm-spark-26';

        let attachRes: { authEmailUpdated: boolean; verificationSent: boolean };
        try {
          attachRes = await attachFirebaseAuthRealEmail({
            env,
            projectId: targetProjectId,
            uid: user.uid,
            realEmail: cleanRealEmail,
            callerBearerToken: rawBearerToken,
          });
        } catch (err) {
          const code = err instanceof Error ? err.message : String(err);
          if (code === 'EMAIL_EXISTS') {
            return jsonResponse(
              request,
              {
                ok: false,
                error: 'That email address is already registered to another login.',
              },
              409
            );
          }
          if (code === 'RECENT_LOGIN_REQUIRED') {
            return jsonResponse(
              request,
              {
                ok: false,
                error:
                  'For security, please log out and sign back in once before changing your login email.',
              },
              401
            );
          }
          return jsonResponse(
            request,
            { ok: false, error: code || 'Could not link personal email right now.' },
            500
          );
        }

        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        const uData = existingUserDoc?.data || {};
        const aliasSet = new Set<string>();
        if (Array.isArray(uData.emailAliases)) {
          for (const a of uData.emailAliases) {
            if (typeof a === 'string' && a.trim()) aliasSet.add(a.trim().toLowerCase());
          }
        }
        const prevPrimary = String(uData.email || '').trim().toLowerCase();
        const prevAuth = String(user.email || '').trim().toLowerCase();
        if (prevPrimary && prevPrimary.includes('@') && prevPrimary !== cleanRealEmail) {
          aliasSet.add(prevPrimary);
        }
        if (prevAuth && prevAuth.includes('@') && prevAuth !== cleanRealEmail) {
          aliasSet.add(prevAuth);
        }
        aliasSet.delete(cleanRealEmail);
        const nextAliases = Array.from(aliasSet);

        const cleanOptionalPhone = String(body.phone || '').trim();
        const optionalPhonePatch =
          cleanOptionalPhone && normalizeStaffPhoneCoreWorker(cleanOptionalPhone) && !uData.phone
            ? { phone: cleanOptionalPhone }
            : {};

        const mutations: Array<{
          type: 'set' | 'merge';
          col: string;
          id: string;
          data: Record<string, unknown>;
        }> = [];

        if (attachRes.authEmailUpdated) {
          mutations.push({
            type: 'merge',
            col: 'users',
            id: user.uid,
            data: {
              id: user.uid,
              email: cleanRealEmail,
              recoveryEmail: cleanRealEmail,
              emailAliases: nextAliases,
              realEmailAttached: true,
              realEmailAttachedAt: nowIso,
              ...optionalPhonePatch,
              updatedAt: nowIso,
            },
          });

          // Keep linked 1-to-1 coach document in sync so Coach directory & resolution match
          const allCoaches = await loadColDocsWorker('coaches');
          const userCoachId = String(uData.coachId || '').trim().toUpperCase();
          for (const cDoc of allCoaches) {
            const cUid = String(cDoc.data?.userId || '').trim();
            const cCode = String(cDoc.data?.coachId || '').trim().toUpperCase();
            const cEmail = String(cDoc.data?.email || '').trim().toLowerCase();
            if (
              cUid === user.uid ||
              (userCoachId && cCode === userCoachId) ||
              (prevPrimary && cEmail === prevPrimary)
            ) {
              const coachAliases = new Set<string>(nextAliases);
              if (cEmail && cEmail.includes('@') && cEmail !== cleanRealEmail) {
                coachAliases.add(cEmail);
              }
              mutations.push({
                type: 'merge',
                col: 'coaches',
                id: cDoc.id,
                data: {
                  email: cleanRealEmail,
                  recoveryEmail: cleanRealEmail,
                  emailAliases: Array.from(coachAliases),
                  realEmailAttached: true,
                  ...optionalPhonePatch,
                  updatedAt: nowIso,
                },
              });
            }
          }

          await persistInternalOpsWorker(mutations, nowMs);
          return jsonResponse(request, {
            ok: true,
            email: cleanRealEmail,
            emailAliases: nextAliases,
            realEmailAttached: true,
            verificationSent: false,
            message:
              'Personal email linked! You can now get free password reset emails anytime, and your old login ID / phone still work.',
          });
        }

        // Verification link sent fallback (when no Admin service account is bound yet)
        mutations.push({
          type: 'merge',
          col: 'users',
          id: user.uid,
          data: {
            id: user.uid,
            recoveryEmail: cleanRealEmail,
            pendingRealEmail: cleanRealEmail,
            emailAliases: nextAliases,
            ...optionalPhonePatch,
            updatedAt: nowIso,
          },
        });
        await persistInternalOpsWorker(mutations, nowMs);

        return jsonResponse(request, {
          ok: true,
          email: cleanRealEmail,
          emailAliases: nextAliases,
          realEmailAttached: false,
          verificationSent: true,
          message: `We sent a 1-click confirmation email to ${cleanRealEmail}. Open your inbox and tap the link once to finish linking your email!`,
        });
      }

      // 2k. Save Salted 6-Digit Personal Recovery PIN (authenticated staff/coach backup option)
      if (
        (pathname === '/v1/auth/recovery-pin' || pathname === '/api/staff/recovery-pin') &&
        request.method === 'POST'
      ) {
        if (!user) {
          return jsonResponse(request, { ok: false, error: 'Authentication required' }, 401);
        }
        if (profile?.isArchived) {
          return jsonResponse(
            request,
            { ok: false, error: 'This staff account has been archived.' },
            403
          );
        }

        const existingUserDoc = await loadSingleDocWorker('users', user.uid);
        const existingRole = String(
          existingUserDoc?.data?.role ?? profile?.role ?? ''
        )
          .trim()
          .toLowerCase();
        if (existingRole === 'client' || existingRole === 'member') {
          return jsonResponse(
            request,
            { ok: false, error: 'Staff or coach account required.' },
            403
          );
        }

        const body = (await request.json().catch(() => ({}))) as {
          recoveryPin?: string;
          recoveryEmail?: string;
          phone?: string;
          firebaseRefreshToken?: string;
        };
        const cleanPin = convertArabicDigitsWorker(body.recoveryPin || '').trim();
        if (!/^\d{6}$/.test(cleanPin)) {
          return jsonResponse(
            request,
            { ok: false, error: 'Please enter an exact 6-digit numeric PIN (e.g. 482915).' },
            400
          );
        }

        const uData = existingUserDoc?.data || {};
        const suppliedPhone = String(body.phone || '').trim();
        const suppliedPhoneCore = normalizeStaffPhoneCoreWorker(suppliedPhone);
        const existingUserPhones = extractPhonesFromDocWorker(uData);

        let linkedCoachPhones: string[] = [];
        if (existingUserPhones.length === 0 && !suppliedPhoneCore) {
          const allCoaches = await loadColDocsWorker('coaches');
          const uCoachId = String(uData.coachId || '').trim().toUpperCase();
          const uEmail = String(uData.email || user.email || '').trim().toLowerCase();
          for (const cDoc of allCoaches) {
            if (
              String(cDoc.data?.userId || '').trim() === user.uid ||
              (uCoachId && String(cDoc.data?.coachId || '').trim().toUpperCase() === uCoachId) ||
              (uEmail && String(cDoc.data?.email || '').trim().toLowerCase() === uEmail)
            ) {
              linkedCoachPhones.push(...extractPhonesFromDocWorker(cDoc.data || {}));
            }
          }
        }

        const allKnownPhones = Array.from(
          new Set([
            ...existingUserPhones,
            ...linkedCoachPhones,
            ...(suppliedPhoneCore ? [suppliedPhoneCore] : []),
          ])
        );
        if (allKnownPhones.length === 0) {
          return jsonResponse(
            request,
            {
              ok: false,
              error:
                'Please enter your mobile phone number so we can verify your identity when resetting your password.',
            },
            400
          );
        }

        const hashed = await hashRecoveryPinWorker(cleanPin);
        const existingVault = await loadSingleDocWorker(
          PRIVATE_AUTH_RECOVERY_COL,
          user.uid
        ).catch(() => null);
        const vaultSecret = resolveVaultSecret(env);
        let encryptedRefreshToken =
          typeof existingVault?.data?.encryptedRefreshToken === 'string'
            ? existingVault.data.encryptedRefreshToken
            : undefined;
        if (
          typeof body.firebaseRefreshToken === 'string' &&
          body.firebaseRefreshToken.trim().length > 10 &&
          vaultSecret
        ) {
          encryptedRefreshToken = await encryptVaultRefreshToken(
            body.firebaseRefreshToken.trim(),
            vaultSecret,
            user.uid
          );
        }

        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        const vaultPayload: PrivateAuthRecoveryVaultDoc = {
          uid: user.uid,
          email: String(uData.email || user.email || '').trim().toLowerCase(),
          pinHash: hashed.pinHash,
          pinSalt: hashed.pinSalt,
          pinIterations: hashed.pinIterations,
          pinAlgo: 'PBKDF2-SHA256',
          ...(encryptedRefreshToken ? { encryptedRefreshToken } : {}),
          failedAttempts: 0,
          windowStartedAtMs: 0,
          lockedUntilMs: 0,
          updatedAt: nowIso,
        };

        const cleanRecEmail = String(body.recoveryEmail || '')
          .trim()
          .toLowerCase();
        const validRecEmail =
          cleanRecEmail &&
          /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanRecEmail) &&
          !isInternalNonInboxEmailWorker(cleanRecEmail)
            ? cleanRecEmail
            : '';

        const userUpdatePatch: Record<string, unknown> = {
          id: user.uid,
          recoveryPinSet: true,
          recoveryPinUpdatedAt: nowIso,
          ...(validRecEmail ? { recoveryEmail: validRecEmail } : {}),
          ...(suppliedPhoneCore && !uData.phone ? { phone: suppliedPhone } : {}),
          updatedAt: nowIso,
        };

        await persistInternalOpsWorker(
          [
            {
              type: 'set',
              col: PRIVATE_AUTH_RECOVERY_COL,
              id: user.uid,
              data: vaultPayload as unknown as Record<string, unknown>,
            },
            {
              type: 'merge',
              col: 'users',
              id: user.uid,
              data: userUpdatePatch,
            },
          ],
          nowMs
        );

        const maskedLast2 = allKnownPhones[0] ? allKnownPhones[0].slice(-2) : '';
        return jsonResponse(request, {
          ok: true,
          recoveryPinSet: true,
          maskedPhoneLast2: maskedLast2,
        });
      }

      // 2l. Silent Recovery Session Sync (keeps vaulted refresh token fresh after login / password change)
      if (pathname === '/v1/auth/recovery-session-sync' && request.method === 'POST') {
        if (!user) {
          return jsonResponse(request, { ok: false, error: 'Authentication required' }, 401);
        }
        const vaultSecret = resolveVaultSecret(env);
        if (!vaultSecret) {
          return jsonResponse(request, { ok: true, skipped: true });
        }
        const existingVault = await loadSingleDocWorker(
          PRIVATE_AUTH_RECOVERY_COL,
          user.uid
        ).catch(() => null);
        if (!existingVault?.data?.pinHash) {
          return jsonResponse(request, { ok: true, skipped: true });
        }
        const body = (await request.json().catch(() => ({}))) as {
          firebaseRefreshToken?: string;
        };
        const rawRefresh = String(body.firebaseRefreshToken || '').trim();
        if (rawRefresh.length < 10) {
          return jsonResponse(request, { ok: true, skipped: true });
        }
        const encryptedRefreshToken = await encryptVaultRefreshToken(
          rawRefresh,
          vaultSecret,
          user.uid
        );
        const nowMs = Date.now();
        await persistInternalOpsWorker(
          [
            {
              type: 'merge',
              col: PRIVATE_AUTH_RECOVERY_COL,
              id: user.uid,
              data: {
                encryptedRefreshToken,
                updatedAt: new Date(nowMs).toISOString(),
              },
            },
          ],
          nowMs
        );
        return jsonResponse(request, { ok: true, synced: true });
      }

      // 2m. Public Rate-Limited Self-Service Password Reset via Registered Phone + 6-Digit Recovery PIN ($0 SMS Cost)
      if (
        (pathname === '/v1/auth/self-reset-password' ||
          pathname === '/api/staff/self-reset-password') &&
        request.method === 'POST'
      ) {
        const nowMs = Date.now();
        const clientIp = extractClientIp(request);
        const ipCheck = checkResetIpAllowed(clientIp, nowMs);
        if (!ipCheck.allowed) {
          return jsonResponse(
            request,
            {
              ok: false,
              error: `Too many failed reset attempts. Please wait ${ipCheck.retryAfterMinutes || 15} minutes and try again.`,
            },
            429
          );
        }

        const body = (await request.json().catch(() => ({}))) as {
          identifier?: string;
          fullPhone?: string;
          recoveryPin?: string;
          newPassword?: string;
        };
        const identifier = String(body.identifier || '').trim();
        const inputPhoneCore = normalizeStaffPhoneCoreWorker(body.fullPhone || '');
        const cleanPin = convertArabicDigitsWorker(body.recoveryPin || '').trim();
        const newPassword = String(body.newPassword || '');

        if (!identifier || !inputPhoneCore) {
          return jsonResponse(
            request,
            {
              ok: false,
              error: 'Please enter your login ID/email and your full registered phone number.',
            },
            400
          );
        }
        if (!/^\d{6}$/.test(cleanPin)) {
          return jsonResponse(
            request,
            { ok: false, error: 'Please enter your 6-digit Recovery PIN.' },
            400
          );
        }
        if (newPassword.length < 6) {
          return jsonResponse(
            request,
            { ok: false, error: 'New password must be at least 6 characters long.' },
            400
          );
        }

        const [userDocs, coachDocs] = await Promise.all([
          loadColDocsWorker('users'),
          loadColDocsWorker('coaches'),
        ]);
        const resolved = resolveWorkerStaffAccount(identifier, userDocs, coachDocs);
        if (!resolved.matched || !resolved.account) {
          recordResetIpFailure(clientIp, nowMs);
          return jsonResponse(
            request,
            {
              ok: false,
              error:
                'Verification failed. Please check your ID/Email, registered phone number, and 6-digit PIN.',
            },
            403
          );
        }

        const acct = resolved.account;
        const vaultSnap = await loadSingleDocWorker(PRIVATE_AUTH_RECOVERY_COL, acct.uid).catch(
          () => null
        );
        const vaultData = (vaultSnap?.data || null) as Partial<PrivateAuthRecoveryVaultDoc> | null;
        if (!vaultData || !vaultData.pinHash || !vaultData.pinSalt) {
          recordResetIpFailure(clientIp, nowMs);
          return jsonResponse(
            request,
            {
              ok: false,
              error:
                'No 6-Digit Recovery PIN is set up on this account yet. Use your attached email reset link or ask an administrator for a one-time reset.',
            },
            400
          );
        }

        // Check persisted per-account lockout (survives across Worker isolates)
        const lockedUntilMs = Number(vaultData.lockedUntilMs || 0);
        if (lockedUntilMs > nowMs) {
          const minsLeft = Math.max(1, Math.ceil((lockedUntilMs - nowMs) / 60_000));
          return jsonResponse(
            request,
            {
              ok: false,
              error: `This account is temporarily locked after 5 wrong attempts. Please wait ${minsLeft} minute${minsLeft === 1 ? '' : 's'} and try again.`,
            },
            429
          );
        }

        const recordAccountFailure = async () => {
          recordResetIpFailure(clientIp, nowMs);
          const prevWindow = Number(vaultData.windowStartedAtMs || 0);
          const inWindow = prevWindow > 0 && nowMs - prevWindow < RESET_LOCKOUT_WINDOW_MS;
          const nextFailures = (inWindow ? Number(vaultData.failedAttempts || 0) : 0) + 1;
          const nextWindowStart = inWindow ? prevWindow : nowMs;
          const nextLockUntil =
            nextFailures >= MAX_RESET_FAILURES ? nowMs + RESET_LOCKOUT_WINDOW_MS : 0;

          await persistInternalOpsWorker(
            [
              {
                type: 'merge',
                col: PRIVATE_AUTH_RECOVERY_COL,
                id: acct.uid,
                data: {
                  failedAttempts: nextFailures,
                  windowStartedAtMs: nextWindowStart,
                  lockedUntilMs: nextLockUntil,
                  updatedAt: new Date(nowMs).toISOString(),
                },
              },
            ],
            nowMs
          );
          return Math.max(0, MAX_RESET_FAILURES - nextFailures);
        };

        const phoneMatches = acct.phoneCores.includes(inputPhoneCore);
        const pinMatches = phoneMatches
          ? await verifyRecoveryPinWorker(
              cleanPin,
              vaultData.pinHash,
              vaultData.pinSalt,
              Number(vaultData.pinIterations || 100_000)
            )
          : false;

        if (!phoneMatches || !pinMatches) {
          const remaining = await recordAccountFailure();
          const suffix =
            remaining > 0
              ? ` (${remaining} attempt${remaining === 1 ? '' : 's'} remaining)`
              : ' (Account locked for 15 minutes)';
          return jsonResponse(
            request,
            {
              ok: false,
              error: `Incorrect registered phone number or 6-digit Recovery PIN.${suffix}`,
            },
            403
          );
        }

        // Phone + Salted PIN verified! Now update Firebase Auth password using Engine 1 (Service Account) or Engine 2 (Vaulted Session)
        const sa = parseFirebaseServiceAccount(env);
        const vaultSecret = resolveVaultSecret(env);
        const webApiKey = String(env.FIREBASE_WEB_API_KEY || '').trim();
        const targetProjectId = env.FIREBASE_PROJECT_ID || 'inzan-crm-spark-26';

        let updatedAuthEmail = acct.email;
        let freshEncryptedRefreshToken: string | undefined;

        try {
          if (sa) {
            const adminRes = await updateFirebasePasswordViaAdminSa({
              sa,
              projectId: targetProjectId,
              uid: acct.uid,
              email: acct.email,
              fallbackEmails: acct.fallbackEmails,
              newPassword,
              displayName: acct.name,
              webApiKey: webApiKey || undefined,
            });
            updatedAuthEmail = adminRes.email || acct.email;
            if (adminRes.freshRefreshToken && vaultSecret) {
              freshEncryptedRefreshToken = await encryptVaultRefreshToken(
                adminRes.freshRefreshToken,
                vaultSecret,
                acct.uid
              );
            }
          } else if (vaultData.encryptedRefreshToken && vaultSecret && webApiKey) {
            const decryptedRefresh = await decryptVaultRefreshToken(
              vaultData.encryptedRefreshToken,
              vaultSecret,
              acct.uid
            );
            const sessionRes = await updateFirebasePasswordViaVaultedRefreshToken({
              refreshToken: decryptedRefresh,
              webApiKey,
              expectedUid: acct.uid,
              newPassword,
            });
            if (sessionRes.email) updatedAuthEmail = sessionRes.email;
            freshEncryptedRefreshToken = await encryptVaultRefreshToken(
              sessionRes.freshRefreshToken,
              vaultSecret,
              acct.uid
            );
          } else {
            return jsonResponse(
              request,
              {
                ok: false,
                error:
                  'Self-service PIN reset requires an active recovery session or Firebase service account on the server. Please use your attached personal email reset link or contact your manager.',
              },
              503
            );
          }
        } catch (resetErr) {
          const errMsg = resetErr instanceof Error ? resetErr.message : String(resetErr);
          if (errMsg === 'RECOVERY_SESSION_EXPIRED') {
            return jsonResponse(
              request,
              {
                ok: false,
                error:
                  'Your saved recovery session expired after a previous security change. Please use your personal email reset link or ask an admin for a one-time reset.',
              },
              503
            );
          }
          return jsonResponse(
            request,
            {
              ok: false,
              error: `Could not update password in authentication service: ${errMsg}`,
            },
            502
          );
        }

        clearResetIpFailures(clientIp);
        const nowIso = new Date(nowMs).toISOString();
        const postResetOps: Array<{
          type: 'set' | 'merge';
          col: string;
          id: string;
          data: Record<string, unknown>;
        }> = [
          {
            type: 'merge',
            col: PRIVATE_AUTH_RECOVERY_COL,
            id: acct.uid,
            data: {
              failedAttempts: 0,
              windowStartedAtMs: 0,
              lockedUntilMs: 0,
              lastSelfResetAt: nowIso,
              updatedAt: nowIso,
              ...(freshEncryptedRefreshToken
                ? { encryptedRefreshToken: freshEncryptedRefreshToken }
                : {}),
            },
          },
        ];

        if (acct.userDocExists) {
          postResetOps.push({
            type: 'merge',
            col: 'users',
            id: acct.uid,
            data: {
              mustChangePassword: false,
              authActivated: true,
              isPending: false,
              updatedAt: nowIso,
            },
          });
        }

        await persistInternalOpsWorker(postResetOps, nowMs);

        return jsonResponse(request, {
          ok: true,
          email: updatedAuthEmail,
        });
      }

      // 2n. Admin Staff Firebase Auth Sync Endpoint (for 1-to-1 Staff/Coach email & password sync)
      if (pathname === '/v1/auth/admin-sync-staff-auth' && request.method === 'POST') {
        if (!profile?.isAdmin) {
          return jsonResponse(
            request,
            { ok: false, error: 'Admin permission required' },
            user ? 403 : 401
          );
        }
        const sa = parseFirebaseServiceAccount(env);
        if (!sa) {
          return jsonResponse(
            request,
            {
              ok: false,
              code: 'service_account_not_configured',
              error:
                'FIREBASE_SERVICE_ACCOUNT_JSON secret is not configured on inzan-db Worker yet.',
            },
            503
          );
        }
        const body = (await request.json().catch(() => ({}))) as {
          uid?: string;
          targetEmail?: string;
          fallbackEmails?: string[];
          newPassword?: string;
          displayName?: string;
        };
        const targetEmail = String(body.targetEmail || '')
          .trim()
          .toLowerCase();
        if (!targetEmail || !targetEmail.includes('@')) {
          return jsonResponse(request, { ok: false, error: 'Valid targetEmail is required' }, 400);
        }
        const resSync = await updateFirebasePasswordViaAdminSa({
          sa,
          projectId: env.FIREBASE_PROJECT_ID || 'inzan-crm-spark-26',
          uid: String(body.uid || '').trim(),
          email: targetEmail,
          fallbackEmails: Array.isArray(body.fallbackEmails) ? body.fallbackEmails : [],
          newPassword: body.newPassword ? String(body.newPassword) : undefined,
          syncEmail: true,
          displayName: body.displayName ? String(body.displayName) : undefined,
        });
        return jsonResponse(request, {
          ok: true,
          uid: resSync.uid,
          email: resSync.email,
        });
      }

      // 3. Single document read/write/delete
      if (pathname === '/v1/doc') {
        if (request.method === 'GET') {
          const col = normalizePath(url.searchParams.get('col') || '');
          const id = (url.searchParams.get('id') || '').trim();
          if (!col || !id) {
            return jsonResponse(request, { error: 'Missing col or id parameter' }, 400);
          }

          const perm = canReadDoc(col, id, user, profile);
          if (!perm.allowed) {
            return jsonResponse(request, { error: perm.reason || 'Forbidden' }, perm.status);
          }

          const checkDocOwnership = (docData: Record<string, unknown> | null | undefined) => {
            if (!docData || !profile) return true;
            if (col === 'classSchedules' && isStrictCoachOrInstructorProfile(profile)) {
              if (!sessionOwnedByInstructor(docData, { uid: user!.uid, coachId: profile.coachId })) {
                return false;
              }
            }
            if (col === 'sessions' && isStrictCoachOrInstructorProfile(profile)) {
              if (!ptSessionOwnedByCoach(docData, { uid: user!.uid, coachId: profile.coachId, coachDocId: profile.coachDocId, name: profile.name })) {
                return false;
              }
            }
            if (col === 'clients' && isStrictCoachOrInstructorProfile(profile)) {
              if (!clientOnCoachRoster(docData, { uid: user!.uid, coachId: profile.coachId, coachDocId: profile.coachDocId, name: profile.name })) {
                return false;
              }
            }
            if (isWorkerStrictlyScopedSalesRep(profile)) {
              const ids = buildSalesScopeIdentitiesWorker(profile);
              if (col === 'clients' || col === 'payments' || col === 'debtors' || col === 'callCenterLog') {
                if (!isRecordOwnedBySalesIdentities(docData, ids)) return false;
              }
            }
            if (profile.isSgfOwner && !profile.isAdmin) {
              if (col === 'payments' && !isSgfPackageTextWorker(docData.packageType || docData.packageName, docData.packageCategory || docData.package_category_type || docData.academyScope)) {
                return false;
              }
              if (col === 'classSchedules' && docData.academyScope !== 'sgf' && !isSgfPackageTextWorker(docData.name || docData.title, docData.category)) {
                return false;
              }
            }
            return true;
          };

          const overlayEntry = await getOverlayDoc(env.WRITE_OVERLAY, overlayIndex, col, id);
          const isSelfKitchenAccount =
            col === 'users' &&
            Boolean(user) &&
            id === user!.uid &&
            (isDedicatedKitchenEmail(user!.email) || profile?.role === 'kitchen');
          const healKitchenUserDoc = async (existing?: Record<string, unknown> | null) => {
            const healNowMs = Date.now();
            const canonical = {
              ...(existing || {}),
              ...buildCanonicalKitchenUserDoc(id, user!.email || 'kitchen@inzanathletics.com'),
              updatedAt: new Date(healNowMs).toISOString(),
            };
            if (primaryBackend === 'postgres') {
              await pgApplyMutations(
                env,
                activeTenantId,
                [{ type: 'set', col: 'users', id, data: canonical }],
                healNowMs
              ).catch((err) => {
                if (!isTransientPgPrimaryError(err)) throw err;
              });
            }
            scheduleD1BurnInMirror([{ type: 'upsert', col: 'users', id, data: canonical }], healNowMs);
            invalidateStaffProfileCacheForCol('users');
            return { canonical, healNowMs };
          };
          if (overlayEntry === 'deleted') {
            if (isSelfKitchenAccount) {
              const { canonical, healNowMs } = await healKitchenUserDoc(null);
              return jsonResponse(request, {
                exists: true,
                id,
                col,
                data: canonical,
                createdAt: healNowMs,
                updatedAt: healNowMs,
                source: primaryBackend === 'postgres' ? 'postgres' : 'd1',
                healed: true,
              });
            }
            return jsonResponse(request, { exists: false, id, col, source: 'overlay' });
          }
          if (overlayEntry) {
            if (isSelfKitchenAccount && String(overlayEntry.data?.role || '').toLowerCase().trim() !== 'kitchen') {
              const { canonical, healNowMs } = await healKitchenUserDoc(overlayEntry.data);
              return jsonResponse(request, {
                exists: true,
                id,
                col,
                data: canonical,
                createdAt: overlayEntry.createdAt,
                updatedAt: healNowMs,
                source: primaryBackend === 'postgres' ? 'postgres' : 'overlay',
                healed: true,
              });
            }
            if (!checkDocOwnership(overlayEntry.data)) {
              return jsonResponse(request, { error: 'Forbidden: session belongs to another instructor.' }, 403);
            }
            return jsonResponse(request, {
              exists: true,
              id,
              col,
              data: overlayEntry.data,
              createdAt: overlayEntry.createdAt,
              updatedAt: overlayEntry.updatedAt,
              overlay: true,
              source: 'overlay',
            });
          }

          if (primaryBackend === 'postgres') {
            try {
              const pgRow = await pgGetDoc(env, activeTenantId, col, id);
              if (!pgRow) {
                if (isSelfKitchenAccount) {
                  const { canonical, healNowMs } = await healKitchenUserDoc(null);
                  return jsonResponse(request, {
                    exists: true,
                    id,
                    col,
                    data: canonical,
                    createdAt: healNowMs,
                    updatedAt: healNowMs,
                    source: 'postgres',
                    healed: true,
                  });
                }
                return jsonResponse(request, { exists: false, id, col, source: 'postgres' });
              }
              if (isSelfKitchenAccount && String(pgRow.data?.role || '').toLowerCase().trim() !== 'kitchen') {
                const { canonical, healNowMs } = await healKitchenUserDoc(pgRow.data);
                return jsonResponse(request, {
                  exists: true,
                  id,
                  col,
                  data: canonical,
                  createdAt: pgRow.createdAt,
                  updatedAt: healNowMs,
                  source: 'postgres',
                  healed: true,
                });
              }
              if (!checkDocOwnership(pgRow.data)) {
                return jsonResponse(request, { error: 'Forbidden: session belongs to another instructor.' }, 403);
              }
              return jsonResponse(request, {
                exists: true,
                id,
                col,
                data: pgRow.data,
                createdAt: pgRow.createdAt,
                updatedAt: pgRow.updatedAt,
                source: 'postgres',
              });
            } catch (pgErr) {
              if (!isTransientPgPrimaryError(pgErr)) throw pgErr;
            }
          }

          const readRes = await executeReadWithFailover({
            breaker: circuitBreaker,
            label: `GET /v1/doc ${col}/${id}`,
            primaryFn: async () => {
              const d1Row = await readDb.prepare(
                `SELECT doc_id, data, created_at, updated_at FROM fs_docs WHERE col_path = ? AND doc_id = ? LIMIT 1`
              )
                .bind(col, id)
                .first<{ doc_id: string; data: string; created_at: number; updated_at: number }>();
              if (!d1Row) return null;
              return {
                data: JSON.parse(d1Row.data) as Record<string, unknown>,
                createdAt: d1Row.created_at,
                updatedAt: d1Row.updated_at,
              };
            },
            secondaryFn: secondary
              ? async () => {
                  const secDoc = await secondary.getDoc(col, id);
                  if (!secDoc) return null;
                  return {
                    data: secDoc.data,
                    createdAt: secDoc.createdAt ?? Date.now(),
                    updatedAt: secDoc.updatedAt ?? Date.now(),
                  };
                }
              : null,
          });

          const row = readRes.value;
          if (!row) {
            return jsonResponse(request, { exists: false, id, col, source: readRes.source });
          }
          if (!checkDocOwnership(row.data)) {
            return jsonResponse(request, { error: 'Forbidden: session belongs to another instructor.' }, 403);
          }

          return jsonResponse(request, {
            exists: true,
            id,
            col,
            data: row.data,
            createdAt: row.createdAt,
            updatedAt: row.updatedAt,
            source: readRes.source,
            ...(readRes.failoverUsed ? { secondaryFallback: true } : {}),
          });
        }

        if (request.method === 'POST') {
          const body = (await request.json()) as {
            col?: string;
            id?: string;
            data?: Record<string, unknown>;
            mode?: 'set' | 'merge';
          };
          const col = normalizePath(body.col || '');
          if (!col || !body.data || typeof body.data !== 'object') {
            return jsonResponse(request, { error: 'Missing col or data' }, 400);
          }
          const explicitId = (body.id || '').trim();
          const id = explicitId || randomFirestoreId();
          const mode = body.mode === 'merge' ? 'merge' : 'set';

          const perm = canWriteDoc(mode, col, id, user, profile);
          if (!perm.allowed) {
            return jsonResponse(request, { error: perm.reason || 'Forbidden' }, perm.status);
          }

          const sanitizedPostData =
            col === 'users' && !profile?.isAdmin
              ? stripPrivilegedUserFields(body.data)
              : body.data;
          body.data = sanitizedPostData;

          if (
            (col === 'passwordResetRequests' || col === 'pendingAccounts') &&
            !profile?.isStaff
          ) {
            if (explicitId) {
              return jsonResponse(
                request,
                { error: 'Explicit document IDs are not permitted for non-staff submissions' },
                403
              );
            }
            if (JSON.stringify(body.data).length > 8192) {
              return jsonResponse(request, { error: 'Submission payload too large' }, 413);
            }
          }

          if (profile?.isSgfOwner && !profile.isAdmin && col === 'users' && id !== user!.uid) {
            if (!isSgfCoachWorker(body.data)) {
              return jsonResponse(request, { error: 'SGF Academy Owner can only manage SGF instructors.' }, 403);
            }
          }

          if (isStrictCoachOrInstructorProfile(profile) && (col === 'sessions' || col === 'classSchedules')) {
            if (col === 'sessions' && !ptSessionOwnedByCoach(body.data, { uid: user!.uid, coachId: profile?.coachId, coachDocId: profile?.coachDocId, name: profile?.name })) {
              if (!body.data.coachId && !body.data.coachUid && !body.data.trainerId && !body.data.instructorId) {
                body.data.coachId = profile?.coachId || user!.uid;
                body.data.coachUid = user!.uid;
                body.data.coachName = profile?.name || user!.name || '';
              } else {
                return jsonResponse(request, { error: "Forbidden: cannot modify another coach's session." }, 403);
              }
            }
            if (col === 'classSchedules' && !sessionOwnedByInstructor(body.data, { uid: user!.uid, coachId: profile?.coachId })) {
              return jsonResponse(request, { error: "Forbidden: cannot modify another instructor's class schedule." }, 403);
            }
          }

          // Item 12b: Require instructor on every SGF payment and class schedule
          if ((col === 'payments' || col === 'classSchedules') && mode === 'set') {
            const sgfInstCheck = validateSgfInstructorRequiredWorker(col, body.data, {
              allowPendingSettlement: Boolean(profile?.isAdmin || profile?.isSgfOwner),
            });
            if (!sgfInstCheck.allowed) {
              return jsonResponse(request, { error: sgfInstCheck.reason || 'Instructor required for SGF record' }, sgfInstCheck.status || 400);
            }
          }

          // Item 11 (A11): Require instructor on new SGF enrollment attached to a client
          if (col === 'clients') {
            const existingForSgf = explicitId && mode === 'merge' ? await loadSingleDocWorker('clients', id) : null;
            const enrollCheck = validateSgfEnrollmentOnClientWorker(existingForSgf?.data ?? null, body.data, {
              allowPendingSettlement: Boolean(profile?.isAdmin || profile?.isSgfOwner),
            });
            if (!enrollCheck.allowed) {
              return jsonResponse(request, { error: enrollCheck.reason || 'Instructor required for SGF enrollment.' }, enrollCheck.status || 400);
            }
          }

          // Section B: Server-side duplicate guards on fresh creates (set mode, not explicitly skipping)
          if (mode === 'set' && !body.data.skipDuplicateCheck) {
            if (col === 'clients' && String(body.data.status || '').trim().toLowerCase() !== 'lead') {
              const candPhoneNorm = normalizeEgyptPhoneIdentityWorker(
                body.data.phone || body.data.mobile || body.data.whatsapp
              );
              const candidateClients =
                candPhoneNorm.length >= 10 && primaryBackend === 'postgres'
                  ? (
                      await withTenantTx(env, activeTenantId, (tx, t) =>
                        tx.query<{ doc_id: string; data: Record<string, unknown> }>(
                          `SELECT doc_id, data FROM clients
                           WHERE tenant_id = $1 AND NOT is_deleted
                             AND status_lower NOT IN ('merged', 'lead')
                             AND (normalized_phone = $2 OR normalized_phone LIKE $3 OR phone LIKE $3)
                           LIMIT 20`,
                          [t, candPhoneNorm, `%${candPhoneNorm.slice(-8)}`]
                        )
                      )
                    ).rows.map((r) => ({ id: r.doc_id, data: r.data || {} }))
                  : candPhoneNorm.length >= 10
                    ? await loadColDocsWorker('clients')
                    : [];
              const dupRes = validateDuplicateMemberPhoneServer(body.data, candidateClients, id);
              if (!dupRes.allowed) {
                return jsonResponse(
                  request,
                  { error: dupRes.reason, code: dupRes.code, existing: dupRes.existing },
                  dupRes.status || 409
                );
              }
            }
            if (col === 'payments') {
              const pClientId = String(body.data.clientId || '').trim();
              const pDate = String(body.data.date || '').slice(0, 10);
              const pRef = String(
                body.data.instapayRef || body.data.receiptSerial || body.data.receiptNumber || ''
              ).trim();
              const candidatePays =
                primaryBackend === 'postgres'
                  ? (
                      await withTenantTx(env, activeTenantId, (tx, t) =>
                        tx.query<{ doc_id: string; data: Record<string, unknown> }>(
                          `SELECT doc_id, data FROM payments
                           WHERE tenant_id = $1 AND NOT is_deleted
                             AND COALESCE(status_lower, '') NOT IN ('refunded', 'failed')
                             AND NOT COALESCE((data->>'excludeFromTotals')::boolean, FALSE)
                             AND NOT COALESCE((data->>'isDuplicate')::boolean, FALSE)
                             AND (
                               ($2 <> '' AND client_id = $2 AND ($3 = '' OR date_iso = $3))
                               OR ($4 <> '' AND (
                                 LOWER(COALESCE(receipt_number, '')) = LOWER($4)
                                 OR LOWER(COALESCE(data->>'instapayRef', '')) = LOWER($4)
                                 OR LOWER(COALESCE(data->>'receiptSerial', '')) = LOWER($4)
                               ))
                             )
                           LIMIT 50`,
                          [t, pClientId, /^\d{4}-\d{2}-\d{2}$/.test(pDate) ? pDate : '', pRef]
                        )
                      )
                    ).rows.map((r) => ({ id: r.doc_id, data: r.data || {} }))
                  : await loadColDocsWorker('payments');
              const dupRes = validateDuplicatePaymentServer(body.data, candidatePays, id);
              if (!dupRes.allowed) {
                return jsonResponse(
                  request,
                  { error: dupRes.reason, code: dupRes.code, existing: dupRes.existing },
                  dupRes.status || 409
                );
              }
            }
            if (col === 'classBookings') {
              const [allBookings, allSchedules] = await Promise.all([
                loadColDocsWorker('classBookings'),
                loadColDocsWorker('classSchedules'),
              ]);
              const dupRes = validateDuplicateClassBookingServer(body.data, allBookings, allSchedules, id);
              if (!dupRes.allowed) {
                return jsonResponse(
                  request,
                  { error: dupRes.reason, code: dupRes.code },
                  dupRes.status || 409
                );
              }
            }
            if (col === 'operatingExpenses') {
              const allExp = await loadColDocsWorker('operatingExpenses');
              const dupRes = validateDuplicateExpenseInvoiceServer(body.data, allExp, id);
              if (!dupRes.allowed) {
                return jsonResponse(
                  request,
                  { error: dupRes.reason, code: dupRes.code },
                  dupRes.status || 409
                );
              }
            }
          }

          // Item 5: Coach shift, prayer/break, one-off block, and double-booking guard on PT sessions
          if (col === 'sessions' && String(body.data.status || '').toLowerCase() !== 'cancelled' && !body.data.skipConflictCheck) {
            const sCoachKey = String(body.data.coachUid || body.data.coachId || body.data.trainerId || '').trim();
            const sDate = String(body.data.date || '').slice(0, 10);
            const sStart = String(body.data.startTime || '').trim();
            const sEnd = String(body.data.endTime || '').trim();
            const sClientId = String(body.data.clientId || '').trim();
            if (sCoachKey && /^\d{4}-\d{2}-\d{2}$/.test(sDate) && /^\d{1,2}:\d{2}/.test(sStart)) {
              const schedDoc = await loadSingleDocWorker('coachSchedules', sCoachKey);
              const availCheck = checkCoachSlotAgainstScheduleWorker(schedDoc?.data ?? null, {
                date: sDate,
                startTime: sStart,
                endTime: sEnd || undefined,
              });
              if (!availCheck.allowed && mode === 'set') {
                return jsonResponse(request, { error: availCheck.reason || 'Slot unavailable' }, 409);
              }
              if (mode === 'set') {
                const toMin = (hm: string) => {
                  const m = hm.match(/^(\d{1,2}):(\d{2})/);
                  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
                };
                const ns = toMin(sStart);
                const ne = toMin(sEnd) ?? (ns !== null ? ns + 60 : null);
                if (ns !== null && ne !== null) {
                  const allSessions = await loadColDocsWorker('sessions');
                  const sessType = String(body.data.type || '1-on-1').toLowerCase();
                  const sameSlotLimit = sessType.includes('partner') ? 2 : sessType.includes('group') ? 6 : sessType.includes('class') ? 25 : 1;
                  let sameSlotCount = 0;
                  for (const existingS of allSessions) {
                    if (existingS.id === id) continue;
                    const ed = existingS.data || {};
                    if (String(ed.status || '').toLowerCase() === 'cancelled') continue;
                    if (String(ed.date || '').slice(0, 10) !== sDate) continue;
                    const es = toMin(String(ed.startTime || ''));
                    const ee = toMin(String(ed.endTime || '')) ?? (es !== null ? es + 60 : null);
                    if (es === null || ee === null || !checkTimeRangesOverlap(ns, ne, es, ee)) continue;
                    const eCoach = String(ed.coachUid || ed.coachId || ed.trainerId || '').trim();
                    const eClient = String(ed.clientId || '').trim();
                    if (sClientId && eClient && eClient === sClientId) {
                      return jsonResponse(
                        request,
                        { error: `Member already has a booked session on ${sDate} at ${ed.startTime || sStart}.` },
                        409
                      );
                    }
                    if (eCoach === sCoachKey) {
                      if (es === ns && String(ed.type || '1-on-1').toLowerCase() === sessType && sameSlotLimit > 1) {
                        sameSlotCount += 1;
                        if (sameSlotCount >= sameSlotLimit) {
                          return jsonResponse(
                            request,
                            { error: `Slot capacity (${sameSlotLimit}) reached for this coach on ${sDate} at ${sStart}.` },
                            409
                          );
                        }
                      } else {
                        return jsonResponse(
                          request,
                          { error: `Coach already has another session booked on ${sDate} overlapping ${ed.startTime || sStart}.` },
                          409
                        );
                      }
                    }
                  }
                }
              }
            }
          }

          const nowMs = Date.now();
          if (primaryBackend === 'postgres') {
            try {
              const pgWrite = await pgApplyMutations(
                env,
                activeTenantId,
                [{ type: mode, col, id, data: body.data }],
                nowMs,
                {
                  beforeApply: ({ existing, nextData: candData }) => {
                    if ((col === 'clients' || col === 'payments') && isWorkerStrictlyScopedSalesRep(profile) && existing?.data) {
                      if (!isRecordOwnedBySalesIdentities(existing.data, buildSalesScopeIdentitiesWorker(profile!))) {
                        return { allowed: false, status: 403, reason: "Forbidden: cannot modify another sales rep's record." };
                      }
                    }
                    if (col === 'clients') {
                      const sgfEnroll = validateSgfEnrollmentOnClientWorker(existing?.data ?? null, candData, {
                        allowPendingSettlement: Boolean(profile?.isAdmin || profile?.isSgfOwner),
                      });
                      if (!sgfEnroll.allowed) {
                        return { allowed: false, status: sgfEnroll.status || 400, reason: sgfEnroll.reason || 'Instructor required for SGF enrollment.' };
                      }
                      return validateClientBlacklistMutation({
                        existingData: existing?.data ?? null,
                        nextData: candData,
                        isApprover: isWorkerBlacklistApprover(profile),
                      });
                    }
                    if (col !== 'payments') return { allowed: true };
                    return validatePaymentMutation({
                      op: mode,
                      existingData: existing?.data ?? null,
                      existingCreatedAt: existing?.createdAt,
                      nextData: candData,
                      isAdmin: Boolean(profile?.isAdmin),
                      nowMs,
                    });
                  },
                }
              );
              if (pgWrite.validationError) {
                return jsonResponse(
                  request,
                  { error: pgWrite.validationError.reason },
                  pgWrite.validationError.status
                );
              }
              const savedData = pgWrite.results[0]?.data ?? body.data;
              if (overlayIndex.cols[col]) {
                await clearSyncedKeysFromShardedOverlay(env.WRITE_OVERLAY, overlayIndex, [{ col, id }]);
              }
              invalidateStaffProfileCacheForCol(col);
              scheduleD1BurnInMirror([{ type: 'upsert', col, id, data: savedData }], nowMs);
              return jsonResponse(request, {
                ok: true,
                id,
                col,
                data: savedData,
                updatedAt: nowMs,
                source: 'postgres',
              });
            } catch (pgErr) {
              if (!isTransientPgPrimaryError(pgErr)) throw pgErr;
            }
          }

          let existingData: Record<string, unknown> | null = null;
          let existingCreatedAt = nowMs;

          if (mode === 'merge') {
            const ov = await getOverlayDoc(env.WRITE_OVERLAY, overlayIndex, col, id);
            if (ov && ov !== 'deleted') {
              existingData = ov.data;
              existingCreatedAt = ov.createdAt;
            } else if (ov !== 'deleted') {
              const existingRes = await executeReadWithFailover({
                breaker: circuitBreaker,
                label: `POST merge read ${col}/${id}`,
                primaryFn: () => readD1Doc(readDb, col, id),
                secondaryFn: secondary
                  ? async () => {
                      const d = await secondary.getDoc(col, id);
                      return d
                        ? {
                            data: d.data,
                            createdAt: d.createdAt ?? nowMs,
                            updatedAt: d.updatedAt ?? nowMs,
                          }
                        : null;
                    }
                  : null,
              });
              if (existingRes.value) {
                existingData = existingRes.value.data;
                existingCreatedAt = existingRes.value.createdAt;
              }
            }
          }

          if (col === 'payments' && !profile?.isAdmin && mode === 'set' && explicitId && !existingData) {
            const ovSet = await getOverlayDoc(env.WRITE_OVERLAY, overlayIndex, col, id);
            if (ovSet && ovSet !== 'deleted') {
              existingData = ovSet.data;
              existingCreatedAt = ovSet.createdAt;
            } else if (ovSet !== 'deleted') {
              const existingSet = await readD1Doc(readDb, col, id).catch(() => null);
              if (existingSet) {
                existingData = existingSet.data;
                existingCreatedAt = existingSet.createdAt;
              }
            }
          }

          const nextData = applyFieldOps(existingData, body.data, mode, nowMs);
          if (col === 'clients') {
            const blGuard = validateClientBlacklistMutation({
              existingData,
              nextData,
              isApprover: isWorkerBlacklistApprover(profile),
            });
            if (!blGuard.allowed) {
              return jsonResponse(request, { error: blGuard.reason || 'Client write blocked' }, blGuard.status);
            }
          }
          if (col === 'payments') {
            const guard = validatePaymentMutation({
              op: mode,
              existingData,
              existingCreatedAt,
              nextData,
              isAdmin: Boolean(profile?.isAdmin),
              nowMs,
            });
            if (!guard.allowed) {
              return jsonResponse(request, { error: guard.reason || 'Payment write blocked' }, guard.status);
            }
          }
          const jsonStr = JSON.stringify(nextData);
          const opForSecondary: SecondaryMutationOp = { type: mode, col, id, data: body.data };

          try {
            const writeRes = await executeWriteWithFailover({
              breaker: circuitBreaker,
              label: `POST /v1/doc ${col}/${id}`,
              primaryFn: async () => {
                const writeStmts: D1PreparedStatement[] = [
                  readDb
                    .prepare(
                      `INSERT INTO fs_docs (col_path, doc_id, data, created_at, updated_at)
                       VALUES (?, ?, ?, ?, ?)
                       ON CONFLICT(col_path, doc_id) DO UPDATE SET
                         data = excluded.data,
                         updated_at = excluded.updated_at`
                    )
                    .bind(col, id, jsonStr, existingCreatedAt, nowMs),
                  buildBumpMetaStmt(readDb, col, nowMs),
                  ...(isProjectionTrackedCol(col)
                    ? buildSyncProjectionStmts(readDb, [
                        { type: 'upsert', col, id, data: nextData, updatedAt: nowMs },
                      ])
                    : []),
                ];
                await readDb.batch(writeStmts);
                if (overlayIndex.cols[col]) {
                  await clearSyncedKeysFromShardedOverlay(env.WRITE_OVERLAY, overlayIndex, [{ col, id }]);
                }
                invalidateStaffProfileCacheForCol(col);
                return { data: nextData };
              },
              secondaryFn: secondary
                ? async () => {
                    await secondary.applyOps([opForSecondary], nowMs);
                    const updated = await secondary.getDoc(col, id);
                    return { data: updated?.data ?? nextData };
                  }
                : null,
              nowMs,
            });

            if (writeRes.source === 'primary') {
              if (col === 'clients') {
                scheduleBackground(
                  syncClientFtsBestEffort(env.DB, [{ type: 'upsert', id, data: nextData }])
                );
              }
              if (secondary || env.ASYNC_QUEUE) {
                dispatchAsyncMirror(secondary, activeTenantId, [opForSecondary], nowMs);
              }
            } else if (writeRes.source === 'secondary') {
              await mirrorSecondaryWriteToOverlay(
                env.WRITE_OVERLAY,
                secondary,
                env.DB,
                [{ type: 'set', col, id, data: writeRes.value.data }],
                nowMs,
                'POST'
              );
            }

            return jsonResponse(request, {
              ok: true,
              id,
              col,
              data: writeRes.value.data,
              updatedAt: nowMs,
              ...(writeRes.failoverUsed ? { secondaryFallback: true } : {}),
            });
          } catch (writeErr) {
            if (!env.WRITE_OVERLAY) {
              throw writeErr;
            }
            const applied = await applyOverlayOps(
              env.WRITE_OVERLAY,
              [{ type: mode, col, id, data: body.data }],
              (c, ids) =>
                readManyD1Docs(env.DB, c, ids).catch(() =>
                  secondary ? secondary.getManyDocs(c, ids).then((m) => {
                    const out = new Map<string, { data: Record<string, unknown>; createdAt: number }>();
                    for (const [k, v] of m.entries()) {
                      out.set(k, { data: v.data, createdAt: v.createdAt ?? nowMs });
                    }
                    return out;
                  }) : new Map()
                ),
              nowMs
            );
            return jsonResponse(request, {
              ok: true,
              id,
              col,
              data: applied.results[0]?.data ?? nextData,
              updatedAt: nowMs,
              overlayFallback: true,
            });
          }
        }

        if (request.method === 'PATCH') {
          const body = (await request.json()) as {
            col?: string;
            id?: string;
            data?: Record<string, unknown>;
          };
          const col = normalizePath(body.col || '');
          const id = (body.id || '').trim();
          if (!col || !id || !body.data || typeof body.data !== 'object') {
            return jsonResponse(request, { error: 'Missing col, id, or data' }, 400);
          }

          const perm = canWriteDoc('update', col, id, user, profile);
          if (!perm.allowed) {
            return jsonResponse(request, { error: perm.reason || 'Forbidden' }, perm.status);
          }

          if (col === 'users' && !profile?.isAdmin) {
            body.data = stripPrivilegedUserFields(body.data);
          }

          if (primaryBackend === 'postgres' && !overlayIndex.cols[col]) {
            const pgNowMs = Date.now();
            try {
              const pgPatch = await pgApplyMutations(
                env,
                activeTenantId,
                [{ type: 'update', col, id, data: body.data }],
                pgNowMs,
                {
                  beforeApply: ({ existing, nextData: candData }) => {
                    if ((col === 'clients' || col === 'payments') && isWorkerStrictlyScopedSalesRep(profile) && existing?.data) {
                      if (!isRecordOwnedBySalesIdentities(existing.data, buildSalesScopeIdentitiesWorker(profile!))) {
                        return { allowed: false, status: 403, reason: "Forbidden: cannot modify another sales rep's record." };
                      }
                    }
                    if (col === 'clients') {
                      const sgfEnroll = validateSgfEnrollmentOnClientWorker(existing?.data ?? null, candData, {
                        allowPendingSettlement: Boolean(profile?.isAdmin || profile?.isSgfOwner),
                      });
                      if (!sgfEnroll.allowed) {
                        return { allowed: false, status: sgfEnroll.status || 400, reason: sgfEnroll.reason || 'Instructor required for SGF enrollment.' };
                      }
                      return validateClientBlacklistMutation({
                        existingData: existing?.data ?? null,
                        nextData: candData,
                        isApprover: isWorkerBlacklistApprover(profile),
                      });
                    }
                    if (col !== 'payments') return { allowed: true };
                    return validatePaymentMutation({
                      op: 'update',
                      existingData: existing?.data ?? null,
                      existingCreatedAt: existing?.createdAt,
                      nextData: candData,
                      isAdmin: Boolean(profile?.isAdmin),
                      nowMs: pgNowMs,
                    });
                  },
                }
              );
              if (pgPatch.notFoundError) {
                return jsonResponse(
                  request,
                  { error: pgPatch.notFoundError, code: 'not-found' },
                  404
                );
              }
              if (pgPatch.validationError) {
                return jsonResponse(
                  request,
                  { error: pgPatch.validationError.reason },
                  pgPatch.validationError.status
                );
              }
              const updatedData = pgPatch.results[0]?.data ?? body.data;
              invalidateStaffProfileCacheForCol(col);
              scheduleD1BurnInMirror([{ type: 'upsert', col, id, data: updatedData }], pgNowMs);
              return jsonResponse(request, {
                ok: true,
                id,
                col,
                data: updatedData,
                updatedAt: pgNowMs,
                source: 'postgres',
              });
            } catch (pgErr) {
              if (!isTransientPgPrimaryError(pgErr)) throw pgErr;
            }
          }

          let existing: { data: Record<string, unknown>; createdAt: number } | null = null;
          const ov = await getOverlayDoc(env.WRITE_OVERLAY, overlayIndex, col, id);
          if (ov && ov !== 'deleted') {
            existing = { data: ov.data, createdAt: ov.createdAt };
          } else if (ov !== 'deleted') {
            const existingRes = await executeReadWithFailover({
              breaker: circuitBreaker,
              label: `PATCH read ${col}/${id}`,
              primaryFn: () => readD1Doc(readDb, col, id),
              secondaryFn: secondary
                ? async () => {
                    const d = await secondary.getDoc(col, id);
                    return d
                      ? {
                          data: d.data,
                          createdAt: d.createdAt ?? Date.now(),
                          updatedAt: d.updatedAt ?? Date.now(),
                        }
                      : null;
                  }
                : null,
            });
            existing = existingRes.value;
          }

          if (!existing) {
            return jsonResponse(
              request,
              { error: `No document to update: ${col}/${id}`, code: 'not-found' },
              404
            );
          }

          const nowMs = Date.now();
          const nextData = applyFieldOps(existing.data, body.data, 'update', nowMs);
          if (col === 'clients') {
            const blGuard = validateClientBlacklistMutation({
              existingData: existing.data,
              nextData,
              isApprover: isWorkerBlacklistApprover(profile),
            });
            if (!blGuard.allowed) {
              return jsonResponse(request, { error: blGuard.reason || 'Client update blocked' }, blGuard.status);
            }
          }
          if (col === 'payments') {
            const guard = validatePaymentMutation({
              op: 'update',
              existingData: existing.data,
              existingCreatedAt: existing.createdAt,
              nextData,
              isAdmin: Boolean(profile?.isAdmin),
              nowMs,
            });
            if (!guard.allowed) {
              return jsonResponse(request, { error: guard.reason || 'Payment update blocked' }, guard.status);
            }
          }
          const jsonStr = JSON.stringify(nextData);
          const opForSecondary: SecondaryMutationOp = { type: 'update', col, id, data: body.data };

          try {
            const writeRes = await executeWriteWithFailover({
              breaker: circuitBreaker,
              label: `PATCH /v1/doc ${col}/${id}`,
              primaryFn: async () => {
                const writeStmts: D1PreparedStatement[] = [
                  readDb
                    .prepare(
                      `INSERT INTO fs_docs (col_path, doc_id, data, created_at, updated_at)
                       VALUES (?, ?, ?, ?, ?)
                       ON CONFLICT(col_path, doc_id) DO UPDATE SET
                         data = excluded.data,
                         updated_at = excluded.updated_at`
                    )
                    .bind(col, id, jsonStr, existing!.createdAt, nowMs),
                  buildBumpMetaStmt(readDb, col, nowMs),
                  ...(isProjectionTrackedCol(col)
                    ? buildSyncProjectionStmts(readDb, [
                        { type: 'upsert', col, id, data: nextData, updatedAt: nowMs },
                      ])
                    : []),
                ];
                await readDb.batch(writeStmts);
                if (overlayIndex.cols[col]) {
                  await clearSyncedKeysFromShardedOverlay(env.WRITE_OVERLAY, overlayIndex, [{ col, id }]);
                }
                invalidateStaffProfileCacheForCol(col);
                return { data: nextData };
              },
              secondaryFn: secondary
                ? async () => {
                    const applied = await secondary.applyOps([opForSecondary], nowMs);
                    if (applied.notFoundError) {
                      const err = new Error(applied.notFoundError) as Error & { status?: number };
                      err.status = 404;
                      throw err;
                    }
                    const updated = await secondary.getDoc(col, id);
                    return { data: updated?.data ?? nextData };
                  }
                : null,
              nowMs,
            });

            if (writeRes.source === 'primary') {
              if (col === 'clients') {
                scheduleBackground(
                  syncClientFtsBestEffort(env.DB, [{ type: 'upsert', id, data: nextData }])
                );
              }
              if (secondary || env.ASYNC_QUEUE) {
                dispatchAsyncMirror(secondary, activeTenantId, [opForSecondary], nowMs);
              }
            } else if (writeRes.source === 'secondary') {
              await mirrorSecondaryWriteToOverlay(
                env.WRITE_OVERLAY,
                secondary,
                env.DB,
                [{ type: 'set', col, id, data: writeRes.value.data }],
                nowMs,
                'POST'
              );
            }

            return jsonResponse(request, {
              ok: true,
              id,
              col,
              data: writeRes.value.data,
              updatedAt: nowMs,
              ...(writeRes.failoverUsed ? { secondaryFallback: true } : {}),
            });
          } catch (writeErr) {
            if (writeErr instanceof Error && writeErr.message.includes('No document to update')) {
              return jsonResponse(request, { error: writeErr.message, code: 'not-found' }, 404);
            }
            if (!env.WRITE_OVERLAY) {
              throw writeErr;
            }
            const applied = await applyOverlayOps(
              env.WRITE_OVERLAY,
              [{ type: 'update', col, id, data: body.data }],
              (c, ids) =>
                readManyD1Docs(env.DB, c, ids).catch(() =>
                  secondary ? secondary.getManyDocs(c, ids).then((m) => {
                    const out = new Map<string, { data: Record<string, unknown>; createdAt: number }>();
                    for (const [k, v] of m.entries()) {
                      out.set(k, { data: v.data, createdAt: v.createdAt ?? nowMs });
                    }
                    return out;
                  }) : new Map()
                ),
              nowMs
            );
            if (applied.notFoundError) {
              return jsonResponse(request, { error: applied.notFoundError, code: 'not-found' }, 404);
            }
            return jsonResponse(request, {
              ok: true,
              id,
              col,
              data: applied.results[0]?.data ?? nextData,
              updatedAt: nowMs,
              overlayFallback: true,
            });
          }
        }

        if (request.method === 'DELETE') {
          let col = normalizePath(url.searchParams.get('col') || '');
          let id = (url.searchParams.get('id') || '').trim();
          if ((!col || !id) && request.headers.get('Content-Type')?.includes('application/json')) {
            const body = (await request.json()) as { col?: string; id?: string };
            col = col || normalizePath(body.col || '');
            id = id || (body.id || '').trim();
          }

          if (!col || !id) {
            return jsonResponse(request, { error: 'Missing col or id' }, 400);
          }

          const perm = canWriteDoc('delete', col, id, user, profile);
          if (!perm.allowed) {
            return jsonResponse(request, { error: perm.reason || 'Forbidden' }, perm.status);
          }

          // Item 1: Block generic DELETE /v1/doc for staff with login or activity history
          if (col === 'users' || col === 'coaches') {
            const targetUid = col === 'users' ? id : String((await loadSingleDocWorker('coaches', id))?.data?.userId || id);
            const targetUser = await loadSingleDocWorker('users', targetUid);
            if (targetUser) {
              const [attendance, schedules, sessions, payments, auditLogs, clients, tasks] = await Promise.all([
                loadColDocsWorker('attendance'),
                loadColDocsWorker('classSchedules'),
                loadColDocsWorker('sessions'),
                loadColDocsWorker('payments'),
                loadColDocsWorker('auditLogs'),
                loadColDocsWorker('clients'),
                loadColDocsWorker('tasks'),
              ]);
              const targetCoachId = String(targetUser.data?.coachId || '');
              const matchesUser = (val: unknown) =>
                typeof val === 'string' && (val === targetUid || (targetCoachId && val === targetCoachId));
              let notesCount = 0;
              let assignedClients = 0;
              let leadsCount = 0;
              for (const c of clients) {
                if (matchesUser(c.data?.assignedTo) || matchesUser(c.data?.assignedCoachId)) {
                  if (String(c.data?.status || '').toLowerCase() === 'lead') leadsCount += 1;
                  else assignedClients += 1;
                }
                if (Array.isArray(c.data?.comments)) {
                  for (const cm of c.data.comments as Array<Record<string, unknown>>) {
                    if (matchesUser(cm?.authorId) || matchesUser(cm?.createdBy)) notesCount += 1;
                  }
                }
              }
              const summary = buildStaffHistorySummaryWorker(targetUid, targetUser.data, {
                attendance: attendance.filter((a) => matchesUser(a.data?.markedBy) || matchesUser(a.data?.recordedBy) || matchesUser(a.data?.staffId)).length,
                classSchedules: schedules.filter((s) => matchesUser(s.data?.instructorId)).length,
                sessions: sessions.filter((s) => matchesUser(s.data?.coachId) || matchesUser(s.data?.trainerId) || matchesUser(s.data?.createdBy)).length,
                payments: payments.filter((p) => matchesUser(p.data?.recordedBy) || matchesUser(p.data?.sales_rep_id) || matchesUser(p.data?.createdBy)).length,
                notes: notesCount,
                auditLogs: auditLogs.filter((l) => matchesUser(l.data?.userId)).length,
                assignedClients,
                leads: leadsCount,
                tasks: tasks.filter((t) => matchesUser(t.data?.assignedTo) || matchesUser(t.data?.createdBy) || matchesUser(t.data?.delegatedBy)).length,
              });
              if (!summary.canDelete) {
                return jsonResponse(
                  request,
                  {
                    error: `Cannot delete staff account with login or activity history (${summary.reasons.join(', ')}). Archive it instead.`,
                    ...summary,
                  },
                  409
                );
              }
            }
          }

          const nowMs = Date.now();
          if (primaryBackend === 'postgres' && !overlayIndex.cols[col]) {
            try {
              const pgDel = await pgApplyMutations(
                env,
                activeTenantId,
                [{ type: 'delete', col, id }],
                nowMs,
                {
                  beforeApply: ({ existing }) => {
                    if (col !== 'payments' || profile?.isAdmin) return { allowed: true };
                    return validatePaymentMutation({
                      op: 'delete',
                      existingData: existing?.data ?? null,
                      existingCreatedAt: existing?.createdAt,
                      nextData: {},
                      isAdmin: false,
                      nowMs,
                    });
                  },
                }
              );
              if (pgDel.validationError) {
                return jsonResponse(
                  request,
                  { error: pgDel.validationError.reason },
                  pgDel.validationError.status
                );
              }
              invalidateStaffProfileCacheForCol(col);
              scheduleD1BurnInMirror([{ type: 'delete', col, id }], nowMs);
              return jsonResponse(request, {
                ok: true,
                id,
                col,
                source: 'postgres',
              });
            } catch (pgErr) {
              if (!isTransientPgPrimaryError(pgErr)) throw pgErr;
            }
          }
          if (col === 'payments' && !profile?.isAdmin) {
            let existingDel: { data: Record<string, unknown>; createdAt: number } | null = null;
            const ovDel = await getOverlayDoc(env.WRITE_OVERLAY, overlayIndex, col, id);
            if (ovDel && ovDel !== 'deleted') {
              existingDel = { data: ovDel.data, createdAt: ovDel.createdAt };
            } else if (ovDel !== 'deleted') {
              existingDel = await readD1Doc(readDb, col, id).catch(() => null);
            }
            const guard = validatePaymentMutation({
              op: 'delete',
              existingData: existingDel?.data ?? null,
              existingCreatedAt: existingDel?.createdAt,
              nextData: {},
              isAdmin: false,
              nowMs,
            });
            if (!guard.allowed) {
              return jsonResponse(request, { error: guard.reason || 'Payment delete blocked' }, guard.status);
            }
          }
          const opForSecondary: SecondaryMutationOp = { type: 'delete', col, id };

          try {
            const writeRes = await executeWriteWithFailover({
              breaker: circuitBreaker,
              label: `DELETE /v1/doc ${col}/${id}`,
              primaryFn: async () => {
                const delStmts: D1PreparedStatement[] = [
                  readDb
                    .prepare(`DELETE FROM fs_docs WHERE col_path = ? AND doc_id = ?`)
                    .bind(col, id),
                  buildBumpMetaStmt(readDb, col, nowMs),
                  ...(isProjectionTrackedCol(col)
                    ? buildSyncProjectionStmts(readDb, [{ type: 'delete', col, id }])
                    : []),
                ];
                await readDb.batch(delStmts);
                if (overlayIndex.cols[col]) {
                  await clearSyncedKeysFromShardedOverlay(env.WRITE_OVERLAY, overlayIndex, [{ col, id }]);
                }
                invalidateStaffProfileCacheForCol(col);
                return true;
              },
              secondaryFn: secondary
                ? async () => {
                    await secondary.applyOps([opForSecondary], nowMs);
                    return true;
                  }
                : null,
              nowMs,
            });

            if (writeRes.source === 'primary') {
              if (col === 'clients') {
                scheduleBackground(syncClientFtsBestEffort(env.DB, [{ type: 'delete', id }]));
              }
              if (secondary || env.ASYNC_QUEUE) {
                dispatchAsyncMirror(secondary, activeTenantId, [opForSecondary], nowMs);
              }
            } else if (writeRes.source === 'secondary') {
              await mirrorSecondaryWriteToOverlay(
                env.WRITE_OVERLAY,
                secondary,
                env.DB,
                [{ type: 'delete', col, id }],
                nowMs,
                'DELETE'
              );
            }

            return jsonResponse(request, {
              ok: true,
              id,
              col,
              ...(writeRes.failoverUsed ? { secondaryFallback: true } : {}),
            });
          } catch (writeErr) {
            if (!isD1WriteLimitError(writeErr) && !env.WRITE_OVERLAY) {
              throw writeErr;
            }
            if (!env.WRITE_OVERLAY) {
              throw writeErr;
            }
            await applyOverlayOps(
              env.WRITE_OVERLAY,
              [{ type: 'delete', col, id }],
              (c, ids) => readManyD1Docs(env.DB, c, ids).catch(() => new Map()),
              nowMs
            );
            return jsonResponse(request, { ok: true, id, col, overlayFallback: true });
          }
        }
      }

      // 4. Collection query endpoint
      if (pathname === '/v1/query' && request.method === 'POST') {
        const body = (await request.json()) as SerializedQuery & { sinceUpdatedAt?: number; slimList?: boolean };
        const col = normalizePath(body?.colPath || '');
        if (!col) {
          return jsonResponse(request, { error: 'Missing colPath' }, 400);
        }

        // Security check: never expose server-only auth recovery vault via /v1/query
        if (col === PRIVATE_AUTH_RECOVERY_COL) {
          return jsonResponse(request, { error: 'Direct queries on auth recovery vault are forbidden' }, 403);
        }
        // Security check: unauthenticated can only query public catalog collections or public settings subset
        if (!user && !isPublicCollectionQuery(col) && col !== 'settings') {
          return jsonResponse(request, { error: 'Authentication required' }, 401);
        }
        if (col === 'privateConfig' && !profile?.isAdmin) {
          return jsonResponse(request, { error: 'Admin permission required for privateConfig' }, 403);
        }
        if ((col === 'passwordResetRequests' || col === 'pendingAccounts') && !profile?.isStaff) {
          return jsonResponse(request, { error: 'Staff permission required for queue queries' }, 403);
        }
        if (col === 'users' && user && !profile?.isStaff) {
          // Non-staff can only query their own user record
          body.filters = [
            ...(body.filters ?? []),
            { kind: 'where', field: '__name__', op: '==', value: user.uid },
          ];
        }
        if (profile?.isArchived) {
          return jsonResponse(request, { error: 'This staff account has been archived.' }, 403);
        }
        if (isStrictCoachOrInstructorProfile(profile) && INSTRUCTOR_ONLY_FORBIDDEN_COLS.has(col)) {
          return jsonResponse(
            request,
            { error: 'Coaches and instructors cannot query billing, payments, leads, or administrative collections.' },
            403
          );
        }
        if (profile?.isSgfOwner && !profile.isAdmin && (col === 'leads' || col === 'debtors' || col === 'auditLogs' || col === 'payoutRecords' || col === 'userTargets' || col === 'targets' || col === 'privateConfig')) {
          return jsonResponse(
            request,
            { error: 'SGF Academy Owner accounts are scoped strictly to SGF Academy.' },
            403
          );
        }
        if (profile?.role === 'kitchen' && KITCHEN_ONLY_FORBIDDEN_COLS.has(col)) {
          return jsonResponse(
            request,
            { error: "Earth's Kitchen accounts can only access kitchen orders, menu, inventory, and kitchen payments." },
            403
          );
        }
        const isKitchenPaymentsScopedQuery = profile?.role === 'kitchen' && col === 'payments';
        const isSalesRepScopedQuery = isWorkerStrictlyScopedSalesRep(profile) && (col === 'clients' || col === 'payments' || col === 'debtors' || col === 'callCenterLog');
        const salesScopeIds = isSalesRepScopedQuery && profile ? buildSalesScopeIdentitiesWorker(profile) : [];
        const isSgfOwnerScopedQuery = Boolean(profile?.isSgfOwner && !profile.isAdmin && (col === 'payments' || col === 'clients' || col === 'classSchedules'));
        const isCoachRosterScopedQuery = Boolean(isStrictCoachOrInstructorProfile(profile) && (col === 'clients' || col === 'sessions'));
        if (col === 'classSchedules' && profile && isStrictCoachOrInstructorProfile(profile)) {
          const allowedIds = [user!.uid, ...(profile.coachId ? [profile.coachId] : [])];
          body.filters = [
            ...(body.filters ?? []),
            { kind: 'where', field: 'instructorId', op: 'in', value: allowedIds },
          ];
        }

        if (primaryBackend === 'postgres' && !overlayIndex.cols[col]) {
          try {
            const scopeParts: string[] = [];
            if (isKitchenPaymentsScopedQuery) scopeParts.push('kitchen');
            if (isSgfOwnerScopedQuery) scopeParts.push('sgf');
            if (isSalesRepScopedQuery) {
              scopeParts.push(`sales-${fnv1aHash([...salesScopeIds].sort().join('|'))}`);
            }
            if (isCoachRosterScopedQuery) {
              scopeParts.push(
                `coach-${fnv1aHash(
                  `${user?.uid || ''}|${profile?.coachId || ''}|${profile?.coachDocId || ''}|${profile?.name || ''}`
                )}`
              );
            }
            const scopeCacheSegment = scopeParts.length > 0 ? scopeParts.join('+') : 'all';
            const isFullCacheable =
              typeof body.sinceUpdatedAt !== 'number' || body.sinceUpdatedAt <= 0;
            const cacheStorage =
              typeof caches !== 'undefined' && (caches as { default?: Cache }).default
                ? (caches as { default: Cache }).default
                : null;
            let cacheReq: Request | null = null;
            if (isFullCacheable && cacheStorage) {
              const verKey = `${activeTenantId}|${col}`;
              const nowVerMs = Date.now();
              let cachedVerEntry = pgColVersionCache.get(verKey);
              if (!cachedVerEntry || cachedVerEntry.expiresAt <= nowVerMs) {
                const verMap = await pgSyncVersions(env, activeTenantId, [col]);
                cachedVerEntry = {
                  version: verMap[col] ?? 0,
                  expiresAt: nowVerMs + PG_COL_VERSION_CACHE_TTL_MS,
                };
                pgColVersionCache.set(verKey, cachedVerEntry);
              }
              const sig = fnv1aHash(
                JSON.stringify({
                  f: body.filters ?? null,
                  o: body.orderBy ?? null,
                  l: body.limit ?? null,
                  ltl: body.limitToLast ?? null,
                  sb: body.startBound ?? null,
                  eb: body.endBound ?? null,
                  slim: body.slimList ?? false,
                })
              );
              const cacheUrl = `https://edge-cache.inzan.internal/v1/query/${encodeURIComponent(
                activeTenantId
              )}/${encodeURIComponent(col)}/v${cachedVerEntry.version}/${
                profile?.isStaff ? 'staff' : 'pub'
              }/${encodeURIComponent(scopeCacheSegment)}/${sig}`;
              cacheReq = new Request(cacheUrl, { method: 'GET' });
              const edgeHit = await cacheStorage.match(cacheReq);
              if (edgeHit) {
                const cachedText = await edgeHit.text();
                return new Response(cachedText, {
                  status: 200,
                  headers: {
                    ...corsHeaders(request),
                    'Content-Type': 'application/json; charset=utf-8',
                    'X-Edge-Cache': 'HIT',
                  },
                });
              }
            }

            const pgRes = await pgQueryCollection(env, activeTenantId, {
              query: { ...body, colPath: col },
              sinceUpdatedAt: body.sinceUpdatedAt,
              slimList: body.slimList,
              publicSettingsOnly: col === 'settings' && !profile?.isStaff,
              publicSettingsDocs: PUBLIC_SETTINGS_DOCS,
            });
            const scopedPgDocs = pgRes.docs.filter((d) => {
              if (isKitchenPaymentsScopedQuery) return isKitchenScopedPaymentData(d.data);
              if (isSalesRepScopedQuery) return isRecordOwnedBySalesIdentities(d.data, salesScopeIds);
              if (isSgfOwnerScopedQuery) {
                if (col === 'payments') return isSgfPackageTextWorker(d.data?.packageType || d.data?.packageName, d.data?.packageCategory || d.data?.package_category_type || d.data?.academyScope);
                if (col === 'classSchedules') return d.data?.academyScope === 'sgf' || isSgfPackageTextWorker(d.data?.name || d.data?.title, d.data?.category);
              }
              if (isCoachRosterScopedQuery && profile && user) {
                const ident = { uid: user.uid, coachId: profile.coachId, coachDocId: profile.coachDocId, name: profile.name };
                if (col === 'sessions') return ptSessionOwnedByCoach(d.data, ident);
                if (col === 'clients') return clientOnCoachRoster(d.data, ident, undefined, d.id);
              }
              return true;
            });
            const payload = {
              col,
              version: pgRes.version,
              mode: pgRes.mode,
              maxUpdatedAt: pgRes.maxUpdatedAt,
              docs: scopedPgDocs,
              ...(pgRes.activeIds ? { activeIds: pgRes.activeIds } : {}),
              source: 'postgres',
            };
            pgColVersionCache.set(`${activeTenantId}|${col}`, {
              version: pgRes.version,
              expiresAt: Date.now() + PG_COL_VERSION_CACHE_TTL_MS,
            });

            if (isFullCacheable && cacheStorage && cacheReq) {
              const serialized = JSON.stringify(payload);
              // Rebuild Request cleanly scoped to exact returned version so caches.default never serves stale data
              const exactCacheUrl = `https://edge-cache.inzan.internal/v1/query/${encodeURIComponent(
                activeTenantId
              )}/${encodeURIComponent(col)}/v${pgRes.version}/${
                profile?.isStaff ? 'staff' : 'pub'
              }/${encodeURIComponent(scopeCacheSegment)}/${fnv1aHash(
                JSON.stringify({
                  f: body.filters ?? null,
                  o: body.orderBy ?? null,
                  l: body.limit ?? null,
                  ltl: body.limitToLast ?? null,
                  sb: body.startBound ?? null,
                  eb: body.endBound ?? null,
                  slim: body.slimList ?? false,
                })
              )}`;
              scheduleBackground(
                cacheStorage.put(
                  new Request(exactCacheUrl, { method: 'GET' }),
                  new Response(serialized, {
                    status: 200,
                    headers: {
                      'Content-Type': 'application/json; charset=utf-8',
                      'Cache-Control': 'public, max-age=300',
                    },
                  })
                )
              );
              return new Response(serialized, {
                status: 200,
                headers: {
                  ...corsHeaders(request),
                  'Content-Type': 'application/json; charset=utf-8',
                  'X-Edge-Cache': 'MISS',
                },
              });
            }

            return jsonResponse(request, payload, 200, { 'X-Edge-Cache': 'BYPASS' });
          } catch (pgErr) {
            if (!isTransientPgPrimaryError(pgErr)) throw pgErr;
          }
        }

        const useInlineColLiteral = INLINE_PARTIAL_INDEX_COLS.has(col);
        const sqlClauses: string[] = [useInlineColLiteral ? `col_path = '${col}'` : 'col_path = ?'];
        const sqlBinds: unknown[] = useInlineColLiteral ? [] : [col];
        let allFiltersPushedToSql = !(col === 'settings' && !profile?.isStaff);

        for (const f of body.filters ?? []) {
          if (!f || typeof f !== 'object' || f.kind !== 'where') {
            allFiltersPushedToSql = false;
            continue;
          }
          if (f.field === '__name__') {
            if (f.op === '==' && typeof f.value === 'string') {
              sqlClauses.push('doc_id = ?');
              sqlBinds.push(f.value);
            } else if (
              f.op === 'in' &&
              Array.isArray(f.value) &&
              f.value.length > 0 &&
              f.value.length <= 50 &&
              f.value.every((v) => typeof v === 'string')
            ) {
              sqlClauses.push(`doc_id IN (${f.value.map(() => '?').join(',')})`);
              sqlBinds.push(...f.value);
            } else {
              allFiltersPushedToSql = false;
            }
          } else if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(f.field)) {
            const expr = `json_extract(data, '$.${f.field}')`;
            if (f.op === '==' && (typeof f.value === 'string' || typeof f.value === 'number')) {
              sqlClauses.push(`${expr} = ?`);
              sqlBinds.push(f.value);
            } else if (
              f.op === 'in' &&
              Array.isArray(f.value) &&
              f.value.length > 0 &&
              f.value.length <= 50 &&
              f.value.every((v) => typeof v === 'string' || typeof v === 'number')
            ) {
              sqlClauses.push(`${expr} IN (${f.value.map(() => '?').join(',')})`);
              sqlBinds.push(...f.value);
            } else if (
              (f.op === '>=' || f.op === '<=' || f.op === '>' || f.op === '<') &&
              (typeof f.value === 'string' || typeof f.value === 'number')
            ) {
              sqlClauses.push(`${expr} ${f.op} ?`);
              sqlBinds.push(f.value);
            } else {
              allFiltersPushedToSql = false;
            }
          } else {
            allFiltersPushedToSql = false;
          }
        }

        const sinceUpdatedAt =
          typeof body.sinceUpdatedAt === 'number' &&
          Number.isFinite(body.sinceUpdatedAt) &&
          body.sinceUpdatedAt > 0
            ? body.sinceUpdatedAt
            : 0;
        const canUseDelta =
          sinceUpdatedAt > 0 &&
          allFiltersPushedToSql &&
          !body.limit &&
          !body.limitToLast &&
          !body.startBound &&
          !body.endBound &&
          !(Array.isArray(body.orderBy) && body.orderBy.length > 0) &&
          !overlayIndex.cols[col];

        const readRes = await executeReadWithFailover({
          breaker: circuitBreaker,
          label: `POST /v1/query ${col}`,
          primaryFn: async () => {
            const whereClause = sqlClauses.join(' AND ');
            if (canUseDelta) {
              // Cheap indexed lookups first (version + rows changed since watermark); the expensive
              // full id scan only runs when the per-version cache misses.
              const batchResults = await readDb.batch([
                readDb.prepare(
                  `SELECT doc_id, data, created_at, updated_at FROM fs_docs WHERE ${whereClause} AND updated_at > ?`
                ).bind(...sqlBinds, sinceUpdatedAt),
                readDb.prepare(`SELECT version FROM fs_meta WHERE col_path = ? LIMIT 1`).bind(col),
              ]);
              const changedRows =
                (batchResults[0]?.results as
                  | Array<{ doc_id: string; data: string; created_at: number; updated_at: number }>
                  | undefined) ?? [];
              const verRow = batchResults[1]?.results?.[0] as { version?: number } | undefined;
              const d1Version = typeof verRow?.version === 'number' ? verRow.version : 0;

              if (changedRows.length <= 500) {
                const idsCacheKey = `${col}|${whereClause}|${JSON.stringify(sqlBinds)}`;
                let metaRows = d1Version > 0 ? getQueryIdsCached(idsCacheKey, d1Version) : null;
                if (!metaRows) {
                  const idsRes = await readDb
                    .prepare(`SELECT doc_id, updated_at FROM fs_docs WHERE ${whereClause}`)
                    .bind(...sqlBinds)
                    .all<{ doc_id: string; updated_at: number }>();
                  metaRows = idsRes.results ?? [];
                  if (d1Version > 0) setQueryIdsCached(idsCacheKey, d1Version, metaRows);
                }
                const activeIds: string[] = [];
                let maxUpdatedAt = sinceUpdatedAt;
                for (const m of metaRows) {
                  activeIds.push(m.doc_id);
                  if (typeof m.updated_at === 'number' && m.updated_at > maxUpdatedAt) {
                    maxUpdatedAt = m.updated_at;
                  }
                }
                const deltaList: StoredDoc[] = [];
                for (const r of changedRows) {
                  try {
                    deltaList.push({
                      id: r.doc_id,
                      data: JSON.parse(r.data) as Record<string, unknown>,
                      createdAt: r.created_at,
                      updatedAt: r.updated_at,
                    });
                  } catch {
                    // Skip malformed JSON row gracefully
                  }
                }
                const matchedDelta = executeQueryInMemory(deltaList, { ...body, colPath: col });
                return {
                  mode: 'delta' as const,
                  docs: matchedDelta,
                  activeIds,
                  maxUpdatedAt,
                  dbVersion: d1Version,
                };
              }
            }

            const hasValidSqlOrderBy =
              !Array.isArray(body.orderBy) ||
              body.orderBy.length === 0 ||
              body.orderBy.every(
                (o) =>
                  o &&
                  typeof o.field === 'string' &&
                  /^[a-zA-Z_][a-zA-Z0-9_.]*$/.test(o.field) &&
                  (o.dir === 'asc' || o.dir === 'desc')
              );
            const canPushLimitToSql =
              allFiltersPushedToSql &&
              typeof body.limit === 'number' &&
              body.limit > 0 &&
              !body.limitToLast &&
              hasValidSqlOrderBy &&
              !body.startBound &&
              !body.endBound &&
              !overlayIndex.cols[col];

            let sqlOrderSuffix = '';
            if (canPushLimitToSql && Array.isArray(body.orderBy) && body.orderBy.length > 0) {
              const orderParts = body.orderBy.map((o) => {
                const dirSql = o.dir === 'desc' ? 'DESC NULLS LAST' : 'ASC NULLS FIRST';
                return `json_extract(data, '$.${o.field}') ${dirSql}`;
              });
              sqlOrderSuffix = ` ORDER BY ${orderParts.join(', ')}`;
            }

            const maxPushedLimit = col === 'clients' && body.slimList === true ? 10000 : 6500;
            const sqlLimitSuffix = canPushLimitToSql
              ? ` LIMIT ${Math.min(maxPushedLimit, Math.max(1, Math.floor(body.limit ?? 1)))}`
              : '';

            const fullBatch = await readDb.batch([
              readDb
                .prepare(
                  `SELECT doc_id, data, created_at, updated_at FROM fs_docs WHERE ${whereClause}${sqlOrderSuffix}${sqlLimitSuffix}`
                )
                .bind(...sqlBinds),
              readDb.prepare(`SELECT version FROM fs_meta WHERE col_path = ? LIMIT 1`).bind(col),
            ]);

            const rawFullRows =
              (fullBatch[0]?.results as
                | Array<{ doc_id: string; data: string; created_at: number; updated_at: number }>
                | undefined) ?? [];
            const fullVerRow = fullBatch[1]?.results?.[0] as { version?: number } | undefined;
            const d1Version = typeof fullVerRow?.version === 'number' ? fullVerRow.version : 0;

            const list: StoredDoc[] = [];
            for (const r of rawFullRows) {
              if (col === 'settings' && !profile?.isStaff && !PUBLIC_SETTINGS_DOCS.has(r.doc_id)) {
                continue;
              }
              try {
                list.push({
                  id: r.doc_id,
                  data: JSON.parse(r.data) as Record<string, unknown>,
                  createdAt: r.created_at,
                  updatedAt: r.updated_at,
                });
              } catch {
                // Skip malformed JSON row gracefully
              }
            }
            return { mode: 'full' as const, docs: list, dbVersion: d1Version };
          },
          secondaryFn: secondary
            ? async () => {
                const [secDocs, versionsMap] = await Promise.all([
                  secondary.queryCollection(col),
                  secondary.getMetaVersions([col]),
                ]);
                const filtered = secDocs.filter(
                  (d) => col !== 'settings' || profile?.isStaff || PUBLIC_SETTINGS_DOCS.has(d.id)
                );
                return { mode: 'full' as const, docs: filtered, dbVersion: versionsMap[col] ?? 0 };
              }
            : null,
        });

        const projectQueryDocs = (docs: StoredDoc[]): StoredDoc[] => {
          const scoped = docs.filter((d) => {
            if (isKitchenPaymentsScopedQuery) return isKitchenScopedPaymentData(d.data);
            if (isSalesRepScopedQuery) return isRecordOwnedBySalesIdentities(d.data, salesScopeIds);
            if (isSgfOwnerScopedQuery) {
              if (col === 'payments') return isSgfPackageTextWorker(d.data?.packageType || d.data?.packageName, d.data?.packageCategory || d.data?.package_category_type || d.data?.academyScope);
              if (col === 'classSchedules') return d.data?.academyScope === 'sgf' || isSgfPackageTextWorker(d.data?.name || d.data?.title, d.data?.category);
            }
            if (isCoachRosterScopedQuery && profile && user) {
              const ident = { uid: user.uid, coachId: profile.coachId, coachDocId: profile.coachDocId, name: profile.name };
              if (col === 'sessions') return ptSessionOwnedByCoach(d.data, ident);
              if (col === 'clients') return clientOnCoachRoster(d.data, ident, undefined, d.id);
            }
            return true;
          });
          if (!(col === 'clients' && body.slimList === true)) return scoped;
          return scoped.map(projectSlimClientDoc);
        };

        if (readRes.value.mode === 'delta' && !overlayIndex.cols[col]) {
          return jsonResponse(request, {
            col,
            version: readRes.value.dbVersion,
            mode: 'delta',
            docs: projectQueryDocs(readRes.value.docs),
            activeIds: readRes.value.activeIds,
            maxUpdatedAt: readRes.value.maxUpdatedAt,
            source: readRes.source,
          });
        }

        const overlayShards = await loadOverlayShardsForCollection(env.WRITE_OVERLAY, overlayIndex, col);
        const mergedDocs = mergeOverlayShardsIntoDocs(
          overlayShards,
          readRes.value.docs,
          col === 'settings' && !profile?.isStaff
            ? (docId) => PUBLIC_SETTINGS_DOCS.has(docId)
            : undefined
        );
        const matched = executeQueryInMemory(mergedDocs, { ...body, colPath: col });
        const version = readRes.value.dbVersion + (overlayIndex.cols[col]?.version ?? 0);
        let maxUpdatedAt = 0;
        for (const d of matched) {
          if (typeof d.updatedAt === 'number' && d.updatedAt > maxUpdatedAt) {
            maxUpdatedAt = d.updatedAt;
          }
        }

        return jsonResponse(request, {
          col,
          version,
          mode: 'full',
          maxUpdatedAt,
          docs: projectQueryDocs(matched),
          source: readRes.source,
          ...(readRes.failoverUsed ? { secondaryFallback: true } : {}),
        });
      }

      // 4b. Fast single-hop member search endpoint (avoids N sequential /v1/query round-trips)
      if (pathname === '/v1/search/clients' && request.method === 'GET') {
        if (!user || !profile?.isStaff) {
          return jsonResponse(request, { error: 'Staff authentication required' }, !user ? 401 : 403);
        }
        if (profile.role === 'instructor') {
          return jsonResponse(request, { error: 'Instructors cannot search the member directory.' }, 403);
        }

        const rawQ = (url.searchParams.get('q') || '').trim();
        const scope: 'id' | 'all' = url.searchParams.get('scope') === 'id' ? 'id' : 'all';
        const limitRaw = parseInt(url.searchParams.get('limit') || '25', 10);
        const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 60) : 25;

        const parsed = normalizeClientSearchQuery(rawQ);
        if (!parsed.normalized) {
          return jsonResponse(request, { docs: [], total: 0, source: 'primary' });
        }

        const isStrictRepSearch = isWorkerStrictlyScopedSalesRep(profile);
        const repSearchIds = isStrictRepSearch ? buildSalesScopeIdentitiesWorker(profile) : [];
        const isStrictCoachSearch = isStrictCoachOrInstructorProfile(profile);
        const filterSearchDocs = (docs: StoredDoc[]) => {
          let out = docs;
          if (isStrictRepSearch) {
            out = out.filter((d) => isRecordOwnedBySalesIdentities(d.data, repSearchIds));
          } else if (isStrictCoachSearch) {
            const ident = { uid: user.uid, coachId: profile.coachId, coachDocId: profile.coachDocId, name: profile.name };
            out = out.filter((d) => clientOnCoachRoster(d.data, ident, undefined, d.id));
          }
          return out;
        };

        if (primaryBackend === 'postgres' && !overlayIndex.cols.clients) {
          try {
            const pgSearch = await pgSearchClients(env, activeTenantId, {
              q: rawQ,
              scope,
              limit: isStrictRepSearch || isStrictCoachSearch ? 60 : limit,
              includeFull: url.searchParams.get('full') === '1' || isStrictRepSearch || isStrictCoachSearch,
            });
            const filtered = filterSearchDocs(pgSearch.docs).slice(0, limit);
            const includeFull = url.searchParams.get('full') === '1';
            return jsonResponse(request, {
              ...pgSearch,
              docs: includeFull ? filtered : filtered.map((d) => projectSlimClientDoc(d)),
              total: filtered.length,
            });
          } catch (pgErr) {
            if (!isTransientPgPrimaryError(pgErr)) throw pgErr;
          }
        }

        const { whereClause, binds } = buildClientSearchSql(parsed);
        const ftsMatchQuery = buildFtsMatchQuery(parsed, scope);

        const readRes = await executeReadWithFailover({
          breaker: circuitBreaker,
          label: `GET /v1/search/clients`,
          primaryFn: async () => {
            let rowResults: Array<{ doc_id: string; data: string; created_at: number; updated_at: number }> = [];

            if (ftsMatchQuery) {
              try {
                const ftsRes = await readDb.prepare(
                  `SELECT d.doc_id, d.data, d.created_at, d.updated_at
                   FROM clients_search_fts f
                   JOIN fs_docs d ON d.col_path = 'clients' AND d.doc_id = f.doc_id
                   WHERE clients_search_fts MATCH ?
                   ORDER BY bm25(clients_search_fts)
                   LIMIT 140`
                )
                  .bind(ftsMatchQuery)
                  .all<{ doc_id: string; data: string; created_at: number; updated_at: number }>();
                rowResults = ftsRes.results ?? [];
              } catch {
                // FTS table unavailable or query unsupported -> fall through to SQL LIKE
                rowResults = [];
              }
            }

            if (rowResults.length === 0) {
              const rows = await readDb.prepare(
                `SELECT doc_id, data, created_at, updated_at FROM fs_docs WHERE ${whereClause} LIMIT 160`
              )
                .bind(...binds)
                .all<{ doc_id: string; data: string; created_at: number; updated_at: number }>();
              rowResults = rows.results ?? [];
            }

            const list: StoredDoc[] = [];
            for (const r of rowResults) {
              try {
                list.push({
                  id: r.doc_id,
                  data: JSON.parse(r.data) as Record<string, unknown>,
                  createdAt: r.created_at,
                  updatedAt: r.updated_at,
                });
              } catch {
                // Skip malformed JSON row
              }
            }
            return list;
          },
          secondaryFn: secondary ? async () => secondary.queryCollection('clients') : null,
        });

        const overlayShards = await loadOverlayShardsForCollection(
          env.WRITE_OVERLAY,
          overlayIndex,
          'clients'
        );
        const mergedCandidates = mergeOverlayShardsIntoDocs(overlayShards, readRes.value);

        const scored: Array<{ doc: StoredDoc; score: number }> = [];
        for (const doc of mergedCandidates) {
          const s = scoreClientDocMatch(doc, parsed, scope);
          if (s > 0) {
            scored.push({ doc, score: s });
          }
        }
        scored.sort((a, b) => {
          if (b.score !== a.score) return b.score - a.score;
          return (b.doc.updatedAt ?? 0) - (a.doc.updatedAt ?? 0);
        });

        const includeFull = url.searchParams.get('full') === '1';
        const top = scored
          .slice(0, limit)
          .map((item) => (includeFull ? item.doc : projectSlimClientDoc(item.doc)));
        return jsonResponse(request, {
          docs: top,
          total: scored.length,
          source: readRes.source,
          ...(readRes.failoverUsed ? { secondaryFallback: true } : {}),
        });
      }

      // 4b-1b. Latest registered leads endpoint for global search Enter shortcut (/v1/leads/recent)
      if (pathname === '/v1/leads/recent' && request.method === 'GET') {
        if (profile?.role === 'kitchen') {
          return jsonResponse(request, { error: "Earth's Kitchen accounts cannot access gym leads." }, 403);
        }
        if (isStrictCoachOrInstructorProfile(profile)) {
          return jsonResponse(request, { error: 'Coaches and instructors cannot access leads.' }, 403);
        }
        if (profile?.isSgfOwner && !profile.isAdmin) {
          return jsonResponse(request, { error: 'SGF Academy Owner accounts cannot access gym leads.' }, 403);
        }
        if (!user || !profile?.isStaff) {
          return jsonResponse(request, { error: 'Staff authentication required' }, !user ? 401 : 403);
        }

        const limitRaw = parseInt(url.searchParams.get('limit') || '10', 10);
        const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 25) : 10;
        const isScopedRecent = isWorkerStrictlyScopedSalesRep(profile);
        const recentRepIds = isScopedRecent ? buildSalesScopeIdentitiesWorker(profile) : [];

        if (primaryBackend === 'postgres' && !overlayIndex.cols.clients) {
          try {
            const pgRecent = await pgGetRecentLeads(env, activeTenantId, { limit: isScopedRecent ? 50 : limit });
            const docs = isScopedRecent
              ? pgRecent.docs.filter((d) => isRecordOwnedBySalesIdentities(d.data, recentRepIds)).slice(0, limit)
              : pgRecent.docs;
            return jsonResponse(request, { ...pgRecent, docs, total: docs.length });
          } catch (pgErr) {
            if (!isTransientPgPrimaryError(pgErr)) throw pgErr;
          }
        }

        const readRes = await executeReadWithFailover({
          breaker: circuitBreaker,
          label: `GET /v1/leads/recent`,
          primaryFn: async () => {
            const rows = await readDb.prepare(
              `SELECT doc_id, data, created_at, updated_at
               FROM fs_docs
               WHERE col_path = 'clients'
                 AND LOWER(COALESCE(json_extract(data, '$.status'), '')) = 'lead'
                 AND COALESCE(json_extract(data, '$.isDeleted'), 0) != 1
                 AND json_extract(data, '$.mergedInto') IS NULL
               ORDER BY COALESCE(NULLIF(json_extract(data, '$.createdAt'), ''), '') DESC, created_at DESC
               LIMIT ?`
            )
              .bind(limit)
              .all<{ doc_id: string; data: string; created_at: number; updated_at: number }>();
            const list: StoredDoc[] = [];
            for (const r of rows.results ?? []) {
              try {
                list.push({
                  id: r.doc_id,
                  data: JSON.parse(r.data) as Record<string, unknown>,
                  createdAt: r.created_at,
                  updatedAt: r.updated_at,
                });
              } catch {
                // Skip malformed JSON
              }
            }
            return list;
          },
          secondaryFn: secondary ? async () => secondary.queryCollection('clients') : null,
        });

        const overlayShards = await loadOverlayShardsForCollection(
          env.WRITE_OVERLAY,
          overlayIndex,
          'clients'
        );
        const merged = mergeOverlayShardsIntoDocs(overlayShards, readRes.value)
          .filter((doc) => {
            const d = doc.data || {};
            if (d.isDeleted === true || d.mergedInto) return false;
            return String(d.status || '').trim().toLowerCase() === 'lead';
          })
          .sort((a, b) => {
            const ta = Date.parse(String(a.data?.createdAt || '')) || a.createdAt || 0;
            const tb = Date.parse(String(b.data?.createdAt || '')) || b.createdAt || 0;
            return tb - ta;
          })
          .slice(0, limit)
          .map((doc) => projectSlimClientDoc(doc));

        return jsonResponse(request, {
          docs: merged,
          total: merged.length,
          source: readRes.source,
          ...(readRes.failoverUsed ? { secondaryFallback: true } : {}),
        });
      }

      // 4b-2. RedGITS-speed Server-Side Paginated Members Directory (/v1/clients/page — relational clients_idx)
      if (pathname === '/v1/clients/page' && request.method === 'GET') {
        if (profile?.role === 'kitchen') {
          return jsonResponse(request, { error: "Earth's Kitchen accounts cannot access the full member directory." }, 403);
        }
        if (isStrictCoachOrInstructorProfile(profile)) {
          return jsonResponse(request, { error: 'Coaches and instructors cannot browse the full member directory.' }, 403);
        }
        if (!user || !profile?.isStaff) {
          return jsonResponse(
            request,
            { error: 'Staff authentication required' },
            !user ? 401 : 403
          );
        }

        const statusParam = (url.searchParams.get('status') || 'all').trim().toLowerCase();
        const bucketParam = (url.searchParams.get('bucket') || '').trim().toLowerCase();
        const pageRaw = parseInt(url.searchParams.get('page') || '1', 10);
        const pageSizeRaw = parseInt(url.searchParams.get('pageSize') || '25', 10);
        const page = Number.isFinite(pageRaw) ? Math.max(1, pageRaw) : 1;
        const pageSize = Number.isFinite(pageSizeRaw) ? Math.min(Math.max(pageSizeRaw, 10), 100) : 25;
        const rawQ = (url.searchParams.get('q') || '').trim();
        const branchParam = (url.searchParams.get('branch') || '').trim();
        const isScopedRep = isWorkerStrictlyScopedSalesRep(profile);
        const salesRepIdentities = isScopedRep ? buildSalesScopeIdentitiesWorker(profile) : [];
        const requestedSalesRepParam = (url.searchParams.get('salesRep') || '').trim().toLowerCase();
        const salesRepParam = isScopedRep
          ? String(profile?.name || profile?.uid || profile?.email || '').trim().toLowerCase()
          : requestedSalesRepParam;
        const categoryParam = (url.searchParams.get('category') || '').trim().toLowerCase();
        const genderParam = (url.searchParams.get('gender') || '').trim().toLowerCase();
        const coachParam = (url.searchParams.get('coach') || '').trim().toLowerCase();
        const monthParam = (url.searchParams.get('month') || '').trim().slice(0, 7);
        const dateFromParam = (url.searchParams.get('dateFrom') || '').trim().slice(0, 10);
        const dateToParam = (url.searchParams.get('dateTo') || '').trim().slice(0, 10);

        const hasBranchFilter = Boolean(branchParam && branchParam.toLowerCase() !== 'all' && branchParam.toLowerCase() !== 'all branches');
        const hasSalesFilter = Boolean(salesRepIdentities.length > 0 || (salesRepParam && salesRepParam !== 'all'));
        const hasCategoryFilter = Boolean(categoryParam && categoryParam !== 'all');
        const hasGenderFilter = Boolean(genderParam && genderParam !== 'all');
        const hasCoachFilter = Boolean(coachParam && coachParam !== 'all');

        if (primaryBackend === 'postgres' && !overlayIndex.cols.clients) {
          try {
            const pgPage = await pgGetClientsPage(env, activeTenantId, {
              status: statusParam,
              bucket: bucketParam || undefined,
              today: getCairoTodayIso(),
              page,
              pageSize,
              q: rawQ,
              branch: branchParam,
              salesRep: salesRepParam,
              salesRepIdentities,
              category: categoryParam,
              gender: genderParam,
              coach: coachParam,
              month: monthParam || undefined,
              dateFrom: dateFromParam || undefined,
              dateTo: dateToParam || undefined,
            });
            return jsonResponse(request, pgPage);
          } catch (pgErr) {
            if (!isTransientPgPrimaryError(pgErr)) throw pgErr;
          }
        }

        const matchesFilters = (d: Record<string, unknown>): boolean => {
          if (d.isDeleted || d.mergedInto || String(d.status || '').toLowerCase() === 'merged') return false;
          if (hasBranchFilter && String(d.branch || '').trim() !== branchParam) return false;
          if (hasSalesFilter) {
            const sn = String(d.salesName || '').trim().toLowerCase();
            const sr = String(d.salesRep || '').trim().toLowerCase();
            const at = String(d.assignedTo || '').trim().toLowerCase();
            if (sn !== salesRepParam && sr !== salesRepParam && at !== salesRepParam) return false;
          }
          if (hasCategoryFilter && String(d.category || '').trim().toLowerCase() !== categoryParam) return false;
          if (hasGenderFilter && String(d.gender || '').trim().toLowerCase() !== genderParam) return false;
          if (hasCoachFilter && String(d.coachName || d.coach || '').trim().toLowerCase() !== coachParam) return false;

          const s = String(d.status || '').trim().toLowerCase();
          if (statusParam === 'expired') return s === 'expired';
          if (statusParam === 'active') return s === 'active' || s === 'nearly expired' || s === 'nearly_expired';
          if (statusParam === 'nearly_expired') return s === 'nearly expired' || s === 'nearly_expired' || d.isNearlyExpired === true;
          if (statusParam === 'hold') return s === 'hold' || s === 'frozen';
          if (statusParam === 'leads') return s === 'lead';
          if (statusParam === 'unconfirmed') {
            return Array.isArray(d.packages) && d.packages.some((p: any) => p?.isPendingConfirmation === true);
          }
          return true;
        };

        if (rawQ) {
          const parsed = normalizeClientSearchQuery(rawQ);
          const { whereClause, binds } = buildClientSearchSql(parsed);
          const ftsMatchQuery = buildFtsMatchQuery(parsed, 'all');
          let rowResults: Array<{ doc_id: string; data: string; created_at: number; updated_at: number }> = [];

          if (ftsMatchQuery) {
            try {
              const ftsRes = await readDb.prepare(
                `SELECT d.doc_id, d.data, d.created_at, d.updated_at
                 FROM clients_search_fts f
                 JOIN fs_docs d ON d.col_path = 'clients' AND d.doc_id = f.doc_id
                 WHERE clients_search_fts MATCH ?
                 ORDER BY bm25(clients_search_fts)
                 LIMIT 240`
              )
                .bind(ftsMatchQuery)
                .all<{ doc_id: string; data: string; created_at: number; updated_at: number }>();
              rowResults = ftsRes.results ?? [];
            } catch {
              rowResults = [];
            }
          }

          if (rowResults.length === 0) {
            const rows = await readDb.prepare(
              `SELECT doc_id, data, created_at, updated_at FROM fs_docs WHERE ${whereClause} LIMIT 240`
            )
              .bind(...binds)
              .all<{ doc_id: string; data: string; created_at: number; updated_at: number }>();
            rowResults = rows.results ?? [];
          }

          const list: StoredDoc[] = [];
          for (const r of rowResults) {
            try {
              list.push({
                id: r.doc_id,
                data: JSON.parse(r.data) as Record<string, unknown>,
                createdAt: r.created_at,
                updatedAt: r.updated_at,
              });
            } catch {}
          }

          const overlayShards = await loadOverlayShardsForCollection(env.WRITE_OVERLAY, overlayIndex, 'clients');
          const merged = mergeOverlayShardsIntoDocs(overlayShards, list);
          const scored: Array<{ doc: StoredDoc; score: number }> = [];
          for (const docItem of merged) {
            if (!matchesFilters(docItem.data)) continue;
            const s = scoreClientDocMatch(docItem, parsed, 'all');
            if (s > 0) scored.push({ doc: docItem, score: s });
          }
          scored.sort((a, b) => {
            if (b.score !== a.score) return b.score - a.score;
            return (b.doc.updatedAt ?? 0) - (a.doc.updatedAt ?? 0);
          });

          const total = scored.length;
          const totalPages = Math.max(1, Math.ceil(total / pageSize));
          const offset = (page - 1) * pageSize;
          const docs = scored.slice(offset, offset + pageSize).map((item) => projectSlimClientDoc(item.doc));
          return jsonResponse(request, {
            docs,
            page,
            pageSize,
            total,
            totalPages,
            source: 'primary',
          });
        }

        const idxClauses: string[] = [
          'c.is_deleted = 0',
          "c.status_lower != 'merged'",
          'c.merged_into IS NULL',
        ];
        const idxBinds: unknown[] = [];
        if (statusParam === 'expired') {
          idxClauses.push("c.status_lower = 'expired'");
        } else if (statusParam === 'active') {
          idxClauses.push("c.status_lower IN ('active', 'nearly expired', 'nearly_expired')");
        } else if (statusParam === 'nearly_expired') {
          idxClauses.push("(c.status_lower IN ('nearly expired', 'nearly_expired') OR c.is_nearly_expired = 1)");
        } else if (statusParam === 'hold') {
          idxClauses.push("c.status_lower IN ('hold', 'frozen')");
        } else if (statusParam === 'leads') {
          idxClauses.push("c.status_lower = 'lead'");
        } else if (statusParam === 'unconfirmed') {
          idxClauses.push('c.has_pending_confirmation = 1');
        }
        if (hasBranchFilter) {
          idxClauses.push('c.branch = ?');
          idxBinds.push(branchParam);
        }
        if (hasSalesFilter) {
          idxClauses.push('c.sales_name_lower = ?');
          idxBinds.push(salesRepParam);
        }
        if (hasCategoryFilter) {
          idxClauses.push('c.category = ?');
          idxBinds.push(categoryParam);
        }
        if (hasGenderFilter) {
          idxClauses.push('c.gender_lower = ?');
          idxBinds.push(genderParam);
        }
        if (hasCoachFilter) {
          idxClauses.push('c.coach_name_lower = ?');
          idxBinds.push(coachParam);
        }

        const whereSql = idxClauses.join(' AND ');
        const offset = (page - 1) * pageSize;
        const orderBySql =
          statusParam === 'leads'
            ? `COALESCE(c.created_at_iso, '') DESC, c.updated_at DESC`
            : statusParam === 'expired'
              ? `COALESCE(c.membership_expiry, '') DESC, c.updated_at DESC`
              : 'c.updated_at DESC';

        const batchResults = await readDb.batch([
          readDb.prepare(`SELECT COUNT(*) AS cnt FROM clients_idx c WHERE ${whereSql}`).bind(...idxBinds),
          readDb.prepare(
            `SELECT f.doc_id, f.data, f.created_at, f.updated_at
             FROM clients_idx c
             JOIN fs_docs f ON f.col_path = 'clients' AND f.doc_id = c.doc_id
             WHERE ${whereSql}
             ORDER BY ${orderBySql}
             LIMIT ? OFFSET ?`
          ).bind(...idxBinds, pageSize, offset),
        ]);

        const countRow = (batchResults[0]?.results?.[0] as { cnt?: number } | undefined)?.cnt ?? 0;
        const pageRows = (batchResults[1]?.results ?? []) as Array<{
          doc_id: string;
          data: string;
          created_at: number;
          updated_at: number;
        }>;

        const docs: StoredDoc[] = [];
        for (const r of pageRows) {
          try {
            docs.push(
              projectSlimClientDoc({
                id: r.doc_id,
                data: JSON.parse(r.data) as Record<string, unknown>,
                createdAt: r.created_at,
                updatedAt: r.updated_at,
              })
            );
          } catch {}
        }

        const total = Number(countRow) || docs.length;
        const totalPages = Math.max(1, Math.ceil(total / pageSize));
        return jsonResponse(request, {
          docs,
          page,
          pageSize,
          total,
          totalPages,
          source: 'primary',
        });
      }

      // 4b-2b. Server-Side Full-History Transfer Filter (/v1/clients/transfer-filter)
      if (pathname === '/v1/clients/transfer-filter' && request.method === 'POST') {
        if (!user || !profile?.isStaff) {
          return jsonResponse(request, { error: 'Staff authentication required' }, !user ? 401 : 403);
        }
        const userDoc = await readD1Doc(readDb, 'users', user.uid).catch(() => null);
        if (!hasWorkerFeaturePermission(userDoc, profile, 'leads.transfer', 'can_transfer_leads')) {
          return jsonResponse(request, { error: 'Forbidden: Transfer Lead permission required' }, 403);
        }

        const body = (await request.json().catch(() => ({}))) as {
          criteria?: WorkerTransferFilterCriteria;
          repAliasLookup?: Record<string, string[]>;
          limit?: number;
          page?: number;
          pageSize?: number;
          tableSearch?: string;
        };
        const criteria = body?.criteria || {};
        const repAliasLookup = body?.repAliasLookup || {};
        const maxMatches = Math.min(Math.max(Number(body?.limit) || 5000, 50), 5000);
        const pageSize = Math.min(Math.max(Number(body?.pageSize) || 25, 10), 100);
        const requestedPage = Math.max(1, Math.floor(Number(body?.page) || 1));
        const tableSearch = String(body?.tableSearch || '').trim().toLowerCase();

        const idxClauses: string[] = ['c.is_deleted = 0', 'c.merged_into IS NULL'];
        const idxBinds: unknown[] = [];

        const types = (criteria.types || []).map((t) => String(t).toLowerCase()).filter(Boolean);
        if (types.length > 0 && !types.includes('all')) {
          const statusOrs: string[] = [];
          for (const t of types) {
            if (t === 'blacklisted' || t === 'out_of_selection_unblacklisted') statusOrs.push('1=1');
            else if (t === 'expired_followup_60d') statusOrs.push("c.status_lower = 'lead'");
            else if (t === 'active') statusOrs.push("c.status_lower IN ('active', 'nearly expired', 'nearly_expired')");
            else if (t === 'expired') statusOrs.push("c.status_lower = 'expired'");
            else if (t === 'lead') statusOrs.push("c.status_lower = 'lead'");
            else if (t === 'hold') statusOrs.push("c.status_lower IN ('hold', 'frozen')");
            else if (t === 'nearly_expired') {
              statusOrs.push("(c.status_lower IN ('nearly expired', 'nearly_expired') OR c.is_nearly_expired = 1)");
            } else {
              statusOrs.push('c.status_lower = ?');
              idxBinds.push(t);
            }
          }
          if (statusOrs.length > 0 && !statusOrs.includes('1=1')) {
            idxClauses.push(`(${statusOrs.join(' OR ')})`);
          }
        }

        const genders = (criteria.genders || []).map((g) => String(g).trim().toLowerCase()).filter(Boolean);
        if (genders.length > 0 && !genders.includes('all')) {
          idxClauses.push(`c.gender_lower IN (${genders.map(() => '?').join(', ')})`);
          idxBinds.push(...genders);
        }

        const cFrom = String(criteria.createDateFrom || '').trim().slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(cFrom)) {
          idxClauses.push("substr(COALESCE(c.created_at_iso, ''), 1, 10) >= ?");
          idxBinds.push(cFrom);
        }
        const cTo = String(criteria.createDateTo || '').trim().slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(cTo)) {
          idxClauses.push("substr(COALESCE(c.created_at_iso, ''), 1, 10) <= ?");
          idxBinds.push(cTo);
        }

        const eFrom = String(criteria.expireDateFrom || '').trim().slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(eFrom)) {
          idxClauses.push("substr(COALESCE(c.membership_expiry, ''), 1, 10) >= ?");
          idxBinds.push(eFrom);
        }
        const eTo = String(criteria.expireDateTo || '').trim().slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(eTo)) {
          idxClauses.push("substr(COALESCE(c.membership_expiry, ''), 1, 10) <= ?");
          idxBinds.push(eTo);
        }

        const whereSql = idxClauses.join(' AND ');
        const matchedIds: string[] = [];
        const preview: StoredDoc[] = [];
        const repCounts = new Map<string, number>();
        const startIdx = (requestedPage - 1) * pageSize;
        const endIdx = startIdx + pageSize;
        const CHUNK_SIZE = 6000;

        // Server-side subcollection comment/interaction keyword pre-scan (prevents browser OOM across 25k+ leads)
        const subcollectionMatchedIds = new Set<string>();
        const subcollectionMatchedCommentMap = new Map<
          string,
          { text: string; author?: string; date?: string }
        >();
        const commentNeedle = String(criteria.commentQuery || '').trim().toLowerCase();
        const isOosSweep = types.includes('out_of_selection_unblacklisted');
        if (commentNeedle.length >= 2 || isOosSweep) {
          const likePatterns: string[] = [];
          if (isOosSweep) {
            likePatterns.push('%out of selection%', '%out-of-selection%', '%outofselection%', '%out_of_selection%');
          }
          if (commentNeedle.length >= 2 && (!isOosSweep || !commentNeedle.includes('out of selection'))) {
            likePatterns.push(`%${commentNeedle}%`);
          }
          if (likePatterns.length > 0) {
            const likeSql = likePatterns.map(() => 'LOWER(data) LIKE ?').join(' OR ');
            for (let subOffset = 0; subOffset < 20000; subOffset += 5000) {
              const subRes = await readDb.prepare(
                `SELECT col_path, data, updated_at
                 FROM fs_docs
                 WHERE col_path >= 'clients/' AND col_path < 'clients0'
                   AND (col_path LIKE 'clients/%/comments' OR col_path LIKE 'clients/%/interactions')
                   AND (${likeSql})
                 ORDER BY updated_at DESC
                 LIMIT 5000 OFFSET ?`
              )
                .bind(...likePatterns, subOffset)
                .all<{ col_path: string; data: string; updated_at: number }>();

              const subRows = subRes.results ?? [];
              for (const sr of subRows) {
                const parts = String(sr.col_path || '').split('/');
                const cid = parts[1];
                if (!cid) continue;
                subcollectionMatchedIds.add(cid);
                if (!subcollectionMatchedCommentMap.has(cid)) {
                  try {
                    const cData = JSON.parse(sr.data) as Record<string, unknown>;
                    const text = String(
                      cData.text || cData.comment || cData.notes || cData.note || cData.summary || cData.outcome || ''
                    ).trim();
                    if (text) {
                      const author = String(
                        cData.author || cData.createdByName || cData.staffName || cData.salesName || ''
                      ).trim();
                      const rawDate = cData.createdAt || cData.date || cData.timestamp;
                      const date =
                        typeof rawDate === 'string' && rawDate.trim()
                          ? rawDate.trim()
                          : new Date(sr.updated_at).toISOString();
                      subcollectionMatchedCommentMap.set(cid, {
                        text,
                        ...(author ? { author } : {}),
                        date,
                      });
                    }
                  } catch {
                    // Ignore malformed comment JSON
                  }
                }
              }
              if (subRows.length < 5000) break;
            }
          }
        }

        const extractInlineLastComment = (
          data: Record<string, unknown>
        ): { text: string; author?: string; date?: string } | null => {
          const toIso = (v: unknown): string | undefined => {
            if (!v) return undefined;
            if (typeof v === 'object' && typeof (v as { seconds?: number }).seconds === 'number') {
              return new Date((v as { seconds: number }).seconds * 1000).toISOString();
            }
            const s = String(v).trim();
            return s || undefined;
          };
          const lc = data.lastComment as Record<string, unknown> | string | undefined;
          if (lc && typeof lc === 'object' && typeof lc.text === 'string' && lc.text.trim()) {
            return {
              text: lc.text.trim(),
              author: typeof lc.author === 'string' ? lc.author.trim() : typeof lc.staffName === 'string' ? lc.staffName.trim() : undefined,
              date: toIso(lc.createdAt || lc.date || lc.timestamp),
            };
          }
          if (typeof lc === 'string' && lc.trim()) {
            return { text: lc.trim() };
          }
          const lcall = data.lastCall as Record<string, unknown> | undefined;
          if (lcall && typeof lcall === 'object' && typeof lcall.text === 'string' && lcall.text.trim()) {
            return {
              text: lcall.text.trim(),
              author: typeof lcall.author === 'string' ? lcall.author.trim() : typeof lcall.staffName === 'string' ? lcall.staffName.trim() : undefined,
              date: toIso(lcall.createdAt || lcall.date || lcall.timestamp),
            };
          }
          if (typeof data.lastCallText === 'string' && data.lastCallText.trim()) {
            return {
              text: data.lastCallText.trim(),
              date: toIso(data.lastContactDate || data.lastCalledAt),
            };
          }
          if (Array.isArray(data.comments) && data.comments.length > 0) {
            const valid = (data.comments as Array<Record<string, unknown>>)
              .filter((c) => c && typeof (c.text || c.comment || c.note) === 'string' && String(c.text || c.comment || c.note).trim());
            if (valid.length > 0) {
              const latest = [...valid].sort((a, b) =>
                String(toIso(b.createdAt || b.date || b.timestamp) || '').localeCompare(
                  String(toIso(a.createdAt || a.date || a.timestamp) || '')
                )
              )[0];
              if (latest) {
                return {
                  text: String(latest.text || latest.comment || latest.note).trim(),
                  author: String(latest.author || latest.createdByName || latest.staffName || '').trim() || undefined,
                  date: toIso(latest.createdAt || latest.date || latest.timestamp),
                };
              }
            }
          }
          if (Array.isArray(data.interactions) && data.interactions.length > 0) {
            const valid = (data.interactions as Array<Record<string, unknown>>)
              .filter((c) => c && typeof (c.notes || c.summary || c.text || c.outcome) === 'string' && String(c.notes || c.summary || c.text || c.outcome).trim());
            if (valid.length > 0) {
              const latest = [...valid].sort((a, b) =>
                String(toIso(b.createdAt || b.date || b.timestamp) || '').localeCompare(
                  String(toIso(a.createdAt || a.date || a.timestamp) || '')
                )
              )[0];
              if (latest) {
                return {
                  text: String(latest.notes || latest.summary || latest.text || latest.outcome).trim(),
                  author: String(latest.author || latest.staffName || latest.salesName || '').trim() || undefined,
                  date: toIso(latest.createdAt || latest.date || latest.timestamp),
                };
              }
            }
          }
          const fallbackNote = String(data.notes || data.frontDeskNote || '').trim();
          if (fallbackNote) return { text: fallbackNote };
          return null;
        };

        for (let offset = 0; offset < 42000; offset += CHUNK_SIZE) {
          const rowsRes = await readDb.prepare(
            `SELECT f.doc_id, f.data, f.created_at, f.updated_at
             FROM clients_idx c
             JOIN fs_docs f ON f.col_path = 'clients' AND f.doc_id = c.doc_id
             WHERE ${whereSql}
             ORDER BY COALESCE(c.created_at_iso, '') DESC, c.updated_at DESC
             LIMIT ? OFFSET ?`
          )
            .bind(...idxBinds, CHUNK_SIZE, offset)
            .all<{ doc_id: string; data: string; created_at: number; updated_at: number }>();

          const rows = rowsRes.results ?? [];
          for (const r of rows) {
            try {
              const parsedData = JSON.parse(r.data) as Record<string, unknown>;
              parsedData.id = parsedData.id || r.doc_id;
              if (!docMatchesWorkerTransferCriteria(parsedData, criteria, repAliasLookup, subcollectionMatchedIds)) continue;
              const inlineSummary = extractInlineLastComment(parsedData);
              const subMatchedSummary = subcollectionMatchedCommentMap.get(r.doc_id) || null;
              const bestSummary = subMatchedSummary || inlineSummary;
              if (tableSearch) {
                const hay = [
                  parsedData.name,
                  parsedData.phone,
                  parsedData.memberId,
                  parsedData.leadId,
                  parsedData.redgitsId,
                  parsedData.barcode,
                  parsedData.accountNumber,
                  parsedData.email,
                  parsedData.salesName,
                  parsedData.salesRep,
                  parsedData.trainerName,
                  parsedData.coachName,
                  parsedData.packageType,
                  parsedData.primaryPackageName,
                  parsedData.source,
                  parsedData.advertisingSource,
                  parsedData.comeFromType,
                  parsedData.status,
                  parsedData.lastCallText,
                  (parsedData.lastComment as Record<string, unknown> | undefined)?.text,
                  (parsedData.lastCall as Record<string, unknown> | undefined)?.text,
                  parsedData.notes,
                  parsedData.frontDeskNote,
                  bestSummary?.text,
                ]
                  .map((v) => String(v || '').toLowerCase())
                  .join(' ');
                if (!hay.includes(tableSearch)) continue;
              }
              const repLabelKey =
                String(parsedData.salesName || parsedData.salesRep || parsedData.assignedTo || 'Unassigned').trim() ||
                'Unassigned';
              repCounts.set(repLabelKey, (repCounts.get(repLabelKey) || 0) + 1);
              const idxPos = matchedIds.length;
              matchedIds.push(r.doc_id);
              if (idxPos >= startIdx && idxPos < endIdx) {
                const slimDoc = projectSlimClientDoc({
                  id: r.doc_id,
                  data: parsedData,
                  createdAt: r.created_at,
                  updatedAt: r.updated_at,
                });
                if (bestSummary) {
                  slimDoc.data.lastCommentSummary = bestSummary;
                }
                preview.push(slimDoc);
              }
              if (matchedIds.length >= maxMatches) break;
            } catch {
              // Skip malformed doc
            }
          }
          if (matchedIds.length >= maxMatches || rows.length < CHUNK_SIZE) break;
        }

        const missingCommentItems = preview.filter((item) => !item.data?.lastCommentSummary);
        if (missingCommentItems.length > 0) {
          const stmtBatchChunk = 50;
          for (let b = 0; b < missingCommentItems.length; b += stmtBatchChunk) {
            const slice = missingCommentItems.slice(b, b + stmtBatchChunk);
            const stmts = slice.map((item) =>
              readDb.prepare(
                `SELECT col_path, data, created_at, updated_at
                 FROM fs_docs
                 WHERE col_path IN (?, ?)
                 ORDER BY updated_at DESC
                 LIMIT 1`
              ).bind(`clients/${item.id}/comments`, `clients/${item.id}/interactions`)
            );
            const batchResults = await readDb.batch<{
              col_path: string;
              data: string;
              created_at: number;
              updated_at: number;
            }>(stmts);
            slice.forEach((item, sIdx) => {
              const firstRow = batchResults[sIdx]?.results?.[0];
              if (!firstRow) return;
              try {
                const cData = JSON.parse(firstRow.data) as Record<string, unknown>;
                const text = String(
                  cData.text || cData.comment || cData.notes || cData.note || cData.summary || cData.outcome || ''
                ).trim();
                if (!text) return;
                const author = String(
                  cData.author || cData.createdByName || cData.staffName || cData.salesName || ''
                ).trim();
                const rawDate = cData.createdAt || cData.date || cData.timestamp;
                const date =
                  typeof rawDate === 'string' && rawDate.trim()
                    ? rawDate.trim()
                    : new Date(firstRow.updated_at).toISOString();
                item.data.lastCommentSummary = {
                  text,
                  ...(author ? { author } : {}),
                  date,
                };
              } catch {
                // Ignore malformed subcollection comment
              }
            });
          }
        }

        const repBreakdown = Array.from(repCounts.entries())
          .map(([rep, count]) => ({ rep, count }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 20);

        const totalPages = Math.max(1, Math.ceil(matchedIds.length / pageSize));
        return jsonResponse(request, {
          ok: true,
          total: matchedIds.length,
          page: Math.min(requestedPage, totalPages),
          pageSize,
          totalPages,
          capped: matchedIds.length >= maxMatches,
          matchedIds: matchedIds.slice(0, 5000),
          repBreakdown,
          preview,
        });
      }

      // 4b-2c. Server-Side Atomic Bulk Lead/Member Portfolio Transfer (/v1/clients/transfer-execute)
      if (pathname === '/v1/clients/transfer-execute' && request.method === 'POST') {
        if (!user || !profile?.isStaff) {
          return jsonResponse(request, { error: 'Staff authentication required' }, !user ? 401 : 403);
        }
        const userDoc = await readD1Doc(readDb, 'users', user.uid).catch(() => null);
        if (!hasWorkerFeaturePermission(userDoc, profile, 'leads.transfer', 'can_transfer_leads')) {
          return jsonResponse(request, { error: 'Forbidden: Transfer Lead permission required' }, 403);
        }

        const body = (await request.json().catch(() => ({}))) as {
          clientIds?: string[];
          targets?: Array<{ assignedTo: string; salesName: string; salesRep: string; count?: number }>;
          sourceLabel?: string;
        };
        const rawIds = Array.isArray(body?.clientIds)
          ? body.clientIds.map((id) => String(id || '').trim()).filter(Boolean)
          : [];
        const clientIds = Array.from(new Set(rawIds)).slice(0, 2000);
        const targets = Array.isArray(body?.targets)
          ? body.targets.filter((t) => t && (t.assignedTo || t.salesName))
          : [];

        if (clientIds.length === 0 || targets.length === 0) {
          return jsonResponse(request, { error: 'clientIds and targets are required' }, 400);
        }

        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        const assignerName = String(
          userDoc?.data?.name || user.name || user.email || 'Manager'
        ).trim();

        const targetByClientId = new Map<string, { assignedTo: string; salesName: string; salesRep: string }>();
        const hasQuotaCounts = targets.some(
          (t) => typeof t.count === 'number' && Number.isFinite(t.count) && t.count > 0
        );
        if (hasQuotaCounts) {
          let cursor = 0;
          const quotaTargets = targets.filter((t) => Math.max(0, Math.floor(Number(t.count) || 0)) > 0);
          for (const tgt of quotaTargets) {
            const quota = Math.max(0, Math.floor(Number(tgt.count) || 0));
            const end = Math.min(clientIds.length, cursor + quota);
            for (let i = cursor; i < end; i++) {
              targetByClientId.set(clientIds[i], tgt);
            }
            cursor = end;
            if (cursor >= clientIds.length) break;
          }
          const fallbackList = quotaTargets.length > 0 ? quotaTargets : targets;
          while (cursor < clientIds.length) {
            const tgt = fallbackList[cursor % fallbackList.length];
            if (tgt) targetByClientId.set(clientIds[cursor], tgt);
            cursor++;
          }
        } else {
          clientIds.forEach((cid, i) => {
            const tgt = targets[i % targets.length];
            if (tgt) targetByClientId.set(cid, tgt);
          });
        }

        const existingMap = new Map<string, { data: Record<string, unknown>; createdAt: number }>();
        for (let i = 0; i < clientIds.length; i += 80) {
          const chunk = clientIds.slice(i, i + 80);
          const ph = chunk.map(() => '?').join(', ');
          const rowsRes = await readDb.prepare(
            `SELECT doc_id, data, created_at FROM fs_docs WHERE col_path = 'clients' AND doc_id IN (${ph})`
          )
            .bind(...chunk)
            .all<{ doc_id: string; data: string; created_at: number }>();
          for (const row of rowsRes.results ?? []) {
            try {
              existingMap.set(row.doc_id, {
                data: JSON.parse(row.data) as Record<string, unknown>,
                createdAt: row.created_at,
              });
            } catch {}
          }
        }

        const updateStmts: D1PreparedStatement[] = [];
        const projectionOps: ProjectionWriteOp[] = [];
        const secondaryOps: SecondaryMutationOp[] = [];
        let transferred = 0;

        for (const cid of clientIds) {
          const existing = existingMap.get(cid);
          const tgt = targetByClientId.get(cid);
          if (!existing || !tgt) continue;
          const prevAssigned = String(
            existing.data.salesName || existing.data.assignedTo || body?.sourceLabel || ''
          );
          const updatedDoc: Record<string, unknown> = {
            ...existing.data,
            id: cid,
            assignedTo: tgt.assignedTo,
            salesName: tgt.salesName,
            salesRep: tgt.salesRep,
            assignedAt: nowIso,
            transferredAt: nowIso,
            assignedBy: assignerName,
            previousAssignedTo: prevAssigned || undefined,
            updatedAt: nowIso,
          };
          updateStmts.push(
            readDb.prepare(
              `UPDATE fs_docs SET data = ?, updated_at = ? WHERE col_path = 'clients' AND doc_id = ?`
            ).bind(JSON.stringify(updatedDoc), nowMs, cid)
          );
          projectionOps.push({
            type: 'upsert',
            col: 'clients',
            id: cid,
            data: updatedDoc,
            updatedAt: nowMs,
          });
          secondaryOps.push({ type: 'set', col: 'clients', id: cid, data: updatedDoc });
          transferred += 1;
        }

        for (let i = 0; i < updateStmts.length; i += 40) {
          await readDb.batch(updateStmts.slice(i, i + 40));
        }
        if (updateStmts.length > 0) {
          await readDb.batch([buildBumpMetaStmt(readDb, 'clients', nowMs)]);
        }
        if (projectionOps.length > 0) {
          await syncProjectionsBestEffort(readDb, projectionOps);
        }
        if (primaryBackend === 'postgres' && secondaryOps.length > 0) {
          for (let i = 0; i < secondaryOps.length; i += 200) {
            await pgApplyMutations(
              env,
              activeTenantId,
              secondaryOps.slice(i, i + 200),
              nowMs
            ).catch((pgErr) => {
              if (!isTransientPgPrimaryError(pgErr)) throw pgErr;
            });
          }
          invalidateStaffProfileCacheForCol('clients');
        } else if (secondary && secondaryOps.length > 0) {
          scheduleBackground(mirrorOpsToSecondary(secondary, secondaryOps, nowMs));
        }

        return jsonResponse(request, { ok: true, transferred });
      }

      // 4b-2d. Reject / Blacklist or Unblacklist Members & Leads (/v1/clients/blacklist)
      if (pathname === '/v1/clients/blacklist' && request.method === 'POST') {
        if (!user || !profile?.isStaff) {
          return jsonResponse(request, { error: 'Staff authentication required' }, !user ? 401 : 403);
        }
        const userDoc = await readD1Doc(readDb, 'users', user.uid).catch(() => null);
        const body = (await request.json().catch(() => ({}))) as {
          clientIds?: string[];
          blacklisted?: boolean;
          reason?: string;
        };
        const rawIds = Array.isArray(body?.clientIds)
          ? body.clientIds.map((id) => String(id || '').trim()).filter(Boolean)
          : [];
        const clientIds = Array.from(new Set(rawIds)).slice(0, 2000);
        const blacklisted = body?.blacklisted !== false;
        const reason = String(body?.reason || '').trim();

        if (clientIds.length === 0) {
          return jsonResponse(request, { error: 'clientIds is required' }, 400);
        }
        if (
          !blacklisted &&
          !isWorkerBlacklistApprover({
            ...profile,
            jobTitle: String(userDoc?.data?.jobTitle || ''),
          })
        ) {
          return jsonResponse(
            request,
            { error: 'Restoring from Black-List requires an approved restore request (General Manager / CEO).' },
            403
          );
        }

        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        const actorName = String(userDoc?.data?.name || user.name || user.email || 'Manager').trim();

        const existingMap = new Map<string, Record<string, unknown>>();
        for (let i = 0; i < clientIds.length; i += 80) {
          const chunk = clientIds.slice(i, i + 80);
          const ph = chunk.map(() => '?').join(', ');
          const rowsRes = await readDb.prepare(
            `SELECT doc_id, data FROM fs_docs WHERE col_path = 'clients' AND doc_id IN (${ph})`
          )
            .bind(...chunk)
            .all<{ doc_id: string; data: string }>();
          for (const row of rowsRes.results ?? []) {
            try {
              existingMap.set(row.doc_id, JSON.parse(row.data) as Record<string, unknown>);
            } catch {}
          }
        }

        const updateStmts: D1PreparedStatement[] = [];
        const projectionOps: ProjectionWriteOp[] = [];
        const secondaryOps: SecondaryMutationOp[] = [];
        let updated = 0;

        for (const cid of clientIds) {
          const existing = existingMap.get(cid);
          if (!existing) continue;
          const prevRep = String(existing.salesName || existing.assignedTo || '');
          const isPrevBlack =
            prevRep.toLowerCase() === 'redgits-rep-black-list' || /^black[\s_-]*list$/i.test(prevRep.trim());
          const updatedDoc: Record<string, unknown> = {
            ...existing,
            id: cid,
            isBlacklisted: blacklisted,
            outOfSelection: blacklisted,
            blacklistedAt: blacklisted ? nowIso : null,
            blacklistedBy: blacklisted ? actorName : null,
            blacklistedById: blacklisted ? user.uid : null,
            blacklistReason: blacklisted ? reason || String(existing.blacklistReason || 'Rejected / Blacklisted') : null,
            assignedTo: blacklisted ? 'redgits-rep-black-list' : isPrevBlack ? '' : existing.assignedTo,
            salesName: blacklisted ? 'Black-List' : isPrevBlack ? '' : existing.salesName,
            salesRep: blacklisted ? 'redgits-rep-black-list' : isPrevBlack ? '' : existing.salesRep,
            updatedAt: nowIso,
          };
          updateStmts.push(
            readDb.prepare(
              `UPDATE fs_docs SET data = ?, updated_at = ? WHERE col_path = 'clients' AND doc_id = ?`
            ).bind(JSON.stringify(updatedDoc), nowMs, cid)
          );
          projectionOps.push({
            type: 'upsert',
            col: 'clients',
            id: cid,
            data: updatedDoc,
            updatedAt: nowMs,
          });
          secondaryOps.push({ type: 'set', col: 'clients', id: cid, data: updatedDoc });
          updated += 1;
        }

        for (let i = 0; i < updateStmts.length; i += 40) {
          await readDb.batch(updateStmts.slice(i, i + 40));
        }
        if (updateStmts.length > 0) {
          await readDb.batch([buildBumpMetaStmt(readDb, 'clients', nowMs)]);
        }
        if (projectionOps.length > 0) {
          await syncProjectionsBestEffort(readDb, projectionOps);
        }
        if (primaryBackend === 'postgres' && secondaryOps.length > 0) {
          for (let i = 0; i < secondaryOps.length; i += 200) {
            await pgApplyMutations(
              env,
              activeTenantId,
              secondaryOps.slice(i, i + 200),
              nowMs
            ).catch((pgErr) => {
              if (!isTransientPgPrimaryError(pgErr)) throw pgErr;
            });
          }
          invalidateStaffProfileCacheForCol('clients');
        } else if (secondary && secondaryOps.length > 0) {
          scheduleBackground(mirrorOpsToSecondary(secondary, secondaryOps, nowMs));
        }

        return jsonResponse(request, { ok: true, updated, blacklisted });
      }

      // 4b-2e. Backfill & Transfer Legacy RedGITS "Black-List" Account Records (/v1/clients/blacklist/sync-redgits)
      if (pathname === '/v1/clients/blacklist/sync-redgits' && request.method === 'POST') {
        if (!user || !profile?.isStaff) {
          return jsonResponse(request, { error: 'Staff authentication required' }, !user ? 401 : 403);
        }
        const userDoc = await readD1Doc(readDb, 'users', user.uid).catch(() => null);
        if (!hasWorkerFeaturePermission(userDoc, profile, 'members.blacklist', 'can_blacklist_members')) {
          return jsonResponse(request, { error: 'Forbidden: Blacklist permission required' }, 403);
        }

        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        const missingRowsRes = await readDb.prepare(
          `SELECT doc_id, data
           FROM fs_docs
           WHERE col_path = 'clients'
             AND (
               LOWER(COALESCE(json_extract(data, '$.salesName'), '')) IN ('black-list', 'blacklist', 'redgits-rep-black-list')
               OR LOWER(COALESCE(json_extract(data, '$.salesRep'), '')) IN ('black-list', 'blacklist', 'redgits-rep-black-list')
               OR LOWER(COALESCE(json_extract(data, '$.assignedTo'), '')) IN ('black-list', 'blacklist', 'redgits-rep-black-list')
             )
             AND COALESCE(json_extract(data, '$.isBlacklisted'), 0) != 1`
        ).all<{ doc_id: string; data: string }>();

        const rowsToUpdate = missingRowsRes.results ?? [];
        const updateStmts: D1PreparedStatement[] = [];
        const projectionOps: ProjectionWriteOp[] = [];
        const secondaryOps: SecondaryMutationOp[] = [];

        for (const r of rowsToUpdate) {
          try {
            const parsed = JSON.parse(r.data) as Record<string, unknown>;
            const updatedDoc: Record<string, unknown> = {
              ...parsed,
              id: r.doc_id,
              isBlacklisted: true,
              outOfSelection: true,
              salesName: 'Black-List',
              assignedTo: 'redgits-rep-black-list',
              salesRep: 'redgits-rep-black-list',
              blacklistedAt: parsed.blacklistedAt || nowIso,
              blacklistedBy: parsed.blacklistedBy || 'RedGITS Sync',
              blacklistReason: parsed.blacklistReason || 'Transferred from RedGITS Black-List account',
              updatedAt: nowIso,
            };
            updateStmts.push(
              readDb.prepare(
                `UPDATE fs_docs SET data = ?, updated_at = ? WHERE col_path = 'clients' AND doc_id = ?`
              ).bind(JSON.stringify(updatedDoc), nowMs, r.doc_id)
            );
            projectionOps.push({
              type: 'upsert',
              col: 'clients',
              id: r.doc_id,
              data: updatedDoc,
              updatedAt: nowMs,
            });
            secondaryOps.push({ type: 'set', col: 'clients', id: r.doc_id, data: updatedDoc });
          } catch {}
        }

        for (let i = 0; i < updateStmts.length; i += 50) {
          await readDb.batch(updateStmts.slice(i, i + 50));
        }
        if (updateStmts.length > 0) {
          await readDb.batch([buildBumpMetaStmt(readDb, 'clients', nowMs)]);
          await syncProjectionsBestEffort(readDb, projectionOps);
          if (secondary && secondaryOps.length > 0) {
            scheduleBackground(mirrorOpsToSecondary(secondary, secondaryOps, nowMs));
          }
        }

        const totalRow = await readDb.prepare(
          `SELECT COUNT(*) AS cnt
           FROM fs_docs
           WHERE col_path = 'clients'
             AND (
               json_extract(data, '$.isBlacklisted') = 1
               OR LOWER(COALESCE(json_extract(data, '$.status'), '')) = 'blacklisted'
               OR LOWER(COALESCE(json_extract(data, '$.salesName'), '')) IN ('black-list', 'blacklist', 'redgits-rep-black-list')
               OR LOWER(COALESCE(json_extract(data, '$.assignedTo'), '')) IN ('black-list', 'blacklist', 'redgits-rep-black-list')
             )`
        ).first<{ cnt: number }>();

        return jsonResponse(request, {
          ok: true,
          backfilled: updateStmts.length,
          totalBlacklisted: Number(totalRow?.cnt || 0),
        });
      }

      // 4b-2f. Unified Push Notification Relay (/v1/push/send)
      // Enables Expo Push (native iOS APNs & Android FCM) AND RFC 8291 Web Push (Android/iOS Home Screen PWAs)
      if (pathname === '/v1/push/send' && request.method === 'POST') {
        if (!user) {
          return jsonResponse(request, { error: 'Authentication required' }, 401);
        }

        const body = (await request.json().catch(() => ({}))) as {
          messages?: Array<Record<string, unknown>>;
          webPushSubscriptions?: unknown[];
          webPushPayload?: Record<string, unknown>;
          userId?: string;
          title?: string;
          body?: string;
          data?: Record<string, unknown>;
          tag?: string;
          url?: string;
          categoryId?: string;
          channelId?: string;
          interruptionLevel?: string;
          ttl?: number;
        };

        const isValidExpoToken = (val: unknown): val is string =>
          typeof val === 'string' && /^Expo(nent)?PushToken\[.+\]$/.test(val.trim());

        let rawMessages: Array<Record<string, unknown>> = Array.isArray(body?.messages)
          ? body.messages
          : [];
        const explicitWebSubs = extractValidWebPushSubscriptions(body?.webPushSubscriptions);
        let targetWebSubs = explicitWebSubs;

        const targetUid = typeof body?.userId === 'string' ? body.userId.trim() : '';
        const shouldLookupUserDocs =
          Boolean(targetUid) && (rawMessages.length === 0 || targetWebSubs.length === 0);

        let lookedUpUserDoc: Record<string, unknown> | null = null;
        let lookedUpClientDoc: Record<string, unknown> | null = null;

        if (shouldLookupUserDocs && targetUid) {
          const resolveDocWithOverlay = async (col: string, id: string) => {
            const ov = await getOverlayDoc(env.WRITE_OVERLAY, overlayIndex, col, id).catch(() => null);
            if (ov === 'deleted') return null;
            if (ov && ov.data) return ov.data;
            const d1 = await readD1Doc(readDb, col, id).catch(() => null);
            return d1?.data ?? null;
          };

          [lookedUpUserDoc, lookedUpClientDoc] = await Promise.all([
            resolveDocWithOverlay('users', targetUid),
            resolveDocWithOverlay('clients', targetUid),
          ]);

          if (rawMessages.length === 0 && body?.title) {
            const tokenSet = new Set<string>();
            for (const docData of [lookedUpUserDoc, lookedUpClientDoc]) {
              if (!docData) continue;
              for (const candidate of [docData.expoPushToken, docData.fcmToken]) {
                if (isValidExpoToken(candidate)) tokenSet.add(candidate.trim());
              }
              if (Array.isArray(docData.expoPushTokens)) {
                for (const t of docData.expoPushTokens) {
                  if (isValidExpoToken(t)) tokenSet.add(t.trim());
                }
              }
            }
            rawMessages = Array.from(tokenSet).map((to) => ({
              to,
              title: String(body.title),
              body: String(body.body || ''),
              data: body.data || {},
              ...(body.categoryId ? { categoryId: body.categoryId } : {}),
              ...(body.channelId ? { channelId: body.channelId } : {}),
              ...(body.interruptionLevel ? { interruptionLevel: body.interruptionLevel } : {}),
              ...(body.ttl !== undefined ? { ttl: body.ttl } : {}),
            }));
          }

          if (targetWebSubs.length === 0) {
            targetWebSubs = extractValidWebPushSubscriptions(
              lookedUpUserDoc?.webPushSubscriptions,
              lookedUpClientDoc?.webPushSubscriptions
            );
          }
        }

        if (rawMessages.length > 100 || targetWebSubs.length > 500) {
          return jsonResponse(request, { error: 'Too many push recipients' }, 400);
        }

        const normalized = rawMessages
          .filter((msg) => msg && isValidExpoToken(msg.to))
          .map((msg) => {
            const msgData =
              msg.data && typeof msg.data === 'object' ? (msg.data as Record<string, unknown>) : {};
            const isClickToCall = msgData.type === 'CLICK_TO_CALL';
            const channelId =
              typeof msg.channelId === 'string' && msg.channelId.trim()
                ? msg.channelId.trim()
                : 'member-alerts';
            const sound =
              typeof msg.sound === 'string' && msg.sound.trim() ? msg.sound.trim() : 'default';
            const categoryId =
              typeof msg.categoryId === 'string' && msg.categoryId.trim()
                ? msg.categoryId.trim()
                : typeof msgData.categoryId === 'string' && msgData.categoryId.trim()
                ? msgData.categoryId.trim()
                : isClickToCall
                ? 'click_to_call'
                : undefined;

            return {
              ...msg,
              to: String(msg.to).trim(),
              priority: 'high',
              sound,
              channelId,
              interruptionLevel:
                msg.interruptionLevel === 'passive' ? 'passive' : 'active',
              ttl: typeof msg.ttl === 'number' ? msg.ttl : isClickToCall ? 120 : 86400,
              ...(categoryId ? { categoryId } : {}),
              data: {
                ...msgData,
                channelId,
                sound,
              },
            };
          });

        const firstExpo = normalized[0] as Record<string, unknown> | undefined;
        const wpRaw =
          body.webPushPayload && typeof body.webPushPayload === 'object'
            ? body.webPushPayload
            : {};
        const wpData =
          wpRaw.data && typeof wpRaw.data === 'object'
            ? (wpRaw.data as Record<string, unknown>)
            : body.data && typeof body.data === 'object'
            ? body.data
            : firstExpo?.data && typeof firstExpo.data === 'object'
            ? (firstExpo.data as Record<string, unknown>)
            : {};
        const wpIsClickToCall = wpData.type === 'CLICK_TO_CALL';
        const wpTitle = String(
          wpRaw.title || body.title || firstExpo?.title || 'INZAN Athletics'
        );
        const wpBody = String(wpRaw.body || body.body || firstExpo?.body || '');
        const webPushPayload: WebPushPayload = {
          title: wpTitle,
          body: wpBody,
          icon: typeof wpRaw.icon === 'string' ? wpRaw.icon : '/inzan-pwa-icon.png',
          badge: typeof wpRaw.badge === 'string' ? wpRaw.badge : '/inzan-favicon.png',
          ...(typeof wpRaw.tag === 'string' || typeof body.tag === 'string'
            ? { tag: String(wpRaw.tag || body.tag) }
            : {}),
          ...(typeof wpRaw.url === 'string' || typeof body.url === 'string'
            ? { url: String(wpRaw.url || body.url) }
            : {}),
          requireInteraction: wpIsClickToCall || Boolean(wpRaw.requireInteraction),
          renotify: true,
          vibrate: wpIsClickToCall ? [280, 100, 280, 100, 280] : [180, 80, 180],
          ...(wpIsClickToCall
            ? {
                actions: [
                  { action: 'dial_now', title: 'Call Now' },
                  { action: 'dismiss', title: 'Dismiss' },
                ],
              }
            : {}),
          data: wpData,
        };

        const vapidPublicKey = (env.VAPID_PUBLIC_KEY || '').trim();
        const vapidPrivateKey = (env.VAPID_PRIVATE_KEY || '').trim();
        const canSendWebPush =
          targetWebSubs.length > 0 && Boolean(vapidPublicKey) && Boolean(vapidPrivateKey);

        if (normalized.length === 0 && !canSendWebPush) {
          return jsonResponse(request, {
            ok: true,
            sentCount: 0,
            expoSentCount: 0,
            webPushSentCount: 0,
            skipped: true,
            data: [],
          });
        }

        if (url.searchParams.get('queued') === '1' && env.ASYNC_QUEUE && normalized.length > 0 && !canSendWebPush) {
          await env.ASYNC_QUEUE.send({ kind: 'expo_push', expoMessages: normalized });
          return jsonResponse(request, {
            ok: true,
            queued: true,
            expoQueuedCount: normalized.length,
          }, 202);
        }

        try {
          const expoPromise =
            normalized.length > 0
              ? fetch('https://exp.host/--/api/v2/push/send', {
                  method: 'POST',
                  headers: {
                    Accept: 'application/json',
                    'Accept-encoding': 'gzip, deflate',
                    'Content-Type': 'application/json',
                  },
                  body: JSON.stringify(normalized),
                })
                  .then(async (expoRes) => {
                    const expoJson = (await expoRes.json().catch(() => ({}))) as {
                      data?: Array<{
                        status?: string;
                        id?: string;
                        message?: string;
                        details?: { error?: string };
                      }>;
                    };
                    const tickets = Array.isArray(expoJson?.data) ? expoJson.data : [];
                    return { expoResOk: expoRes.ok, status: expoRes.status, tickets, expoJson };
                  })
                  .catch((err) => ({
                    expoResOk: false,
                    status: 502,
                    tickets: [] as Array<{
                      status?: string;
                      id?: string;
                      message?: string;
                      details?: { error?: string };
                    }>,
                    expoJson: { error: err instanceof Error ? err.message : String(err) },
                  }))
              : Promise.resolve({
                  expoResOk: true,
                  status: 200,
                  tickets: [],
                  expoJson: {},
                });

          const webPushPromise = canSendWebPush
            ? sendWebPushBatch(
                targetWebSubs,
                webPushPayload,
                {
                  publicKey: vapidPublicKey,
                  privateKey: vapidPrivateKey,
                  subject: (env.VAPID_SUBJECT || 'mailto:admin@inzanathletics.com').trim(),
                },
                {
                  ttl: typeof body.ttl === 'number' ? body.ttl : wpIsClickToCall ? 120 : 86400,
                  urgency: 'high',
                }
              )
            : Promise.resolve({
                sentCount: 0,
                failedCount: 0,
                expiredEndpoints: [] as string[],
                errors: [] as Array<{ endpoint: string; status: number; message: string; error: string }>,
                results: [],
              });

          const [expoOutcome, webPushOutcome] = await Promise.all([expoPromise, webPushPromise]);

          const tickets = expoOutcome.tickets;
          const ticketIds = tickets
            .filter((t) => t?.status === 'ok' && typeof t?.id === 'string')
            .map((t) => t.id as string);
          const expoErrors = tickets
            .filter((t) => t?.status === 'error')
            .map((t) => ({
              message: t.message || 'Expo push delivery error',
              error: t.details?.error || 'PushTicketError',
            }));
          const expoDeliveredCount = tickets.filter((t) => t?.status === 'ok').length;
          const webPushDeliveredCount = webPushOutcome.sentCount;
          const totalSent = expoDeliveredCount + webPushDeliveredCount;
          const allErrors = [...expoErrors, ...webPushOutcome.errors];

          // Prune expired Web Push endpoints (HTTP 404/410) from user/client docs in background
          if (webPushOutcome.expiredEndpoints.length > 0 && targetUid) {
            const deadSet = new Set(webPushOutcome.expiredEndpoints);
            const pruneDoc = async (col: string, docId: string) => {
              const existing = await readD1Doc(env.DB, col, docId).catch(() => null);
              if (!existing || !Array.isArray(existing.data?.webPushSubscriptions)) return;
              const filtered = existing.data.webPushSubscriptions.filter(
                (item: unknown) =>
                  !(
                    item &&
                    typeof item === 'object' &&
                    typeof (item as { endpoint?: unknown }).endpoint === 'string' &&
                    deadSet.has((item as { endpoint: string }).endpoint.trim())
                  )
              );
              if (filtered.length === existing.data.webPushSubscriptions.length) return;
              const updatedData = {
                ...existing.data,
                webPushSubscriptions: filtered,
                lastWebPushPruneAt: new Date().toISOString(),
              };
              const nowMs = Date.now();
              await env.DB.batch([
                env.DB.prepare(
                  `INSERT INTO fs_docs (col_path, doc_id, data, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?)
                   ON CONFLICT(col_path, doc_id) DO UPDATE SET
                     data = excluded.data,
                     updated_at = excluded.updated_at`
                ).bind(col, docId, JSON.stringify(updatedData), existing.createdAt, nowMs),
                buildBumpMetaStmt(env.DB, col, nowMs),
              ]);
            };
            scheduleBackground(
              Promise.all([pruneDoc('users', targetUid), pruneDoc('clients', targetUid)]).catch(() => {})
            );
          }

          return jsonResponse(
            request,
            {
              ok: totalSent > 0,
              status: expoOutcome.status,
              sentCount: totalSent,
              expoSentCount: expoDeliveredCount,
              webPushSentCount: webPushDeliveredCount,
              failedCount: allErrors.length,
              prunedWebPushCount: webPushOutcome.expiredEndpoints.length,
              ticketIds,
              errors: allErrors,
              data: tickets.length > 0 ? tickets : expoOutcome.expoJson,
            },
            200
          );
        } catch (pushErr) {
          console.error('[inzan-db] Unified push relay failed:', pushErr);
          return jsonResponse(
            request,
            {
              ok: false,
              sentCount: 0,
              expoSentCount: 0,
              webPushSentCount: 0,
              error: pushErr instanceof Error ? pushErr.message : 'Push relay failed',
            },
            502
          );
        }
      }

      // 4b-3. Single-Hop Full Member Profile Bundle (/v1/clients/:id/bundle)
      if (pathname.startsWith('/v1/clients/') && pathname.endsWith('/bundle') && request.method === 'GET') {
        const encodedId = pathname.slice('/v1/clients/'.length, -'/bundle'.length);
        const clientId = decodeURIComponent(encodedId || '').trim();
        if (!clientId) {
          return jsonResponse(request, { error: 'Missing clientId' }, 400);
        }
        const perm = canReadDoc('clients', clientId, user, profile);
        if (!perm.allowed) {
          return jsonResponse(request, { error: perm.reason || 'Forbidden' }, perm.status);
        }

        const commentsCol = `clients/${clientId}/comments`;
        const interactionsCol = `clients/${clientId}/interactions`;
        const batchResults = await readDb.batch([
          readDb.prepare(
            `SELECT doc_id, data, created_at, updated_at FROM fs_docs WHERE col_path = 'clients' AND doc_id = ? LIMIT 1`
          ).bind(clientId),
          readDb.prepare(
            `SELECT doc_id, data, created_at, updated_at FROM fs_docs WHERE col_path = ? ORDER BY updated_at DESC LIMIT 200`
          ).bind(commentsCol),
          readDb.prepare(
            `SELECT doc_id, data, created_at, updated_at FROM fs_docs WHERE col_path = ? ORDER BY updated_at DESC LIMIT 200`
          ).bind(interactionsCol),
          readDb.prepare(
            `SELECT doc_id, data, created_at, updated_at FROM fs_docs WHERE col_path = 'callCenterLog' AND json_extract(data, '$.clientDocId') = ? ORDER BY updated_at DESC LIMIT 200`
          ).bind(clientId),
          readDb.prepare(
            `SELECT doc_id, data, created_at, updated_at FROM fs_docs WHERE col_path = 'bodyRecords' AND json_extract(data, '$.memberId') = ? ORDER BY updated_at DESC LIMIT 50`
          ).bind(clientId),
        ]);

        const parseRows = (idx: number): StoredDoc[] => {
          const rows = (batchResults[idx]?.results ?? []) as Array<{
            doc_id: string;
            data: string;
            created_at: number;
            updated_at: number;
          }>;
          const out: StoredDoc[] = [];
          for (const r of rows) {
            try {
              out.push({
                id: r.doc_id,
                data: JSON.parse(r.data) as Record<string, unknown>,
                createdAt: r.created_at,
                updatedAt: r.updated_at,
              });
            } catch {}
          }
          return out;
        };

        let clientDoc: StoredDoc | null = parseRows(0)[0] ?? null;
        if (overlayIndex.cols['clients']) {
          const overlayClient = await getOverlayDoc(env.WRITE_OVERLAY, overlayIndex, 'clients', clientId);
          if (overlayClient === 'deleted') {
            clientDoc = null;
          } else if (overlayClient) {
            clientDoc = {
              id: clientId,
              data: overlayClient.data,
              createdAt: overlayClient.createdAt,
              updatedAt: overlayClient.updatedAt,
            };
          }
        }
        if (clientDoc && profile) {
          if (isWorkerStrictlyScopedSalesRep(profile) && !isRecordOwnedBySalesIdentities(clientDoc.data, buildSalesScopeIdentitiesWorker(profile))) {
            return jsonResponse(request, { error: 'Forbidden: member belongs to another sales rep.' }, 403);
          }
          if (isStrictCoachOrInstructorProfile(profile) && !clientOnCoachRoster(clientDoc.data, { uid: user!.uid, coachId: profile.coachId, coachDocId: profile.coachDocId, name: profile.name }, undefined, clientId)) {
            return jsonResponse(request, { error: 'Forbidden: member is not on your roster.' }, 403);
          }
        }

        return jsonResponse(request, {
          client: clientDoc,
          comments: parseRows(1),
          interactions: parseRows(2),
          callCenterLogs: parseRows(3),
          bodyRecords: parseRows(4),
          source: 'primary',
        });
      }

      // 4b-4. Server-Side Dashboard KPI Summary (/v1/dashboard/summary — relational clients_idx/payments_idx/attendance_idx)
      if (pathname === '/v1/dashboard/summary' && request.method === 'GET') {
        if (profile?.role === 'kitchen') {
          return jsonResponse(request, { error: "Earth's Kitchen accounts cannot access gym-wide dashboard metrics." }, 403);
        }
        if (isStrictCoachOrInstructorProfile(profile)) {
          return jsonResponse(request, { error: 'Coaches and instructors cannot access gym-wide dashboard metrics.' }, 403);
        }
        if (!user || !profile?.isStaff) {
          return jsonResponse(
            request,
            { error: 'Staff authentication required' },
            !user ? 401 : 403
          );
        }
        if (isWorkerStrictlyScopedSalesRep(profile)) {
          return jsonResponse(request, { error: 'Sales reps cannot access gym-wide dashboard metrics.' }, 403);
        }

        const defaultToday = getCairoTodayIso();
        const todayRaw = (url.searchParams.get('today') || '').trim().slice(0, 10);
        const today = /^\d{4}-\d{2}-\d{2}$/.test(todayRaw) ? todayRaw : defaultToday;
        const monthRaw = (url.searchParams.get('monthPrefix') || '').trim().slice(0, 7);
        const monthPrefix = /^\d{4}-\d{2}$/.test(monthRaw) ? monthRaw : today.slice(0, 7);

        const dashCacheKey = `dash:${today}:${monthPrefix}`;
        const dashCached =
          !overlayIndex.cols.clients &&
          !overlayIndex.cols.payments &&
          !overlayIndex.cols.attendance
            ? getEdgeSummaryCached(dashCacheKey)
            : null;
        if (dashCached) {
          return jsonResponse(request, dashCached);
        }

        if (
          primaryBackend === 'postgres' &&
          !overlayIndex.cols.clients &&
          !overlayIndex.cols.payments &&
          !overlayIndex.cols.attendance
        ) {
          try {
            const pgDash = await pgGetDashboardSummary(env, activeTenantId, { today, monthPrefix });
            setEdgeSummaryCached(dashCacheKey, pgDash);
            return jsonResponse(request, pgDash);
          } catch (pgErr) {
            if (!isTransientPgPrimaryError(pgErr)) throw pgErr;
          }
        }

        const batchResults = await readDb.batch([
          readDb.prepare(
            `SELECT
              SUM(CASE WHEN status_lower = 'active' THEN 1 ELSE 0 END) AS activeMembers,
              SUM(CASE WHEN status_lower IN ('nearly expired', 'nearly_expired') OR is_nearly_expired = 1 THEN 1 ELSE 0 END) AS nearlyExpiredMembers,
              SUM(CASE WHEN status_lower IN ('hold', 'frozen') THEN 1 ELSE 0 END) AS holdMembers,
              SUM(CASE WHEN status_lower = 'expired' THEN 1 ELSE 0 END) AS expiredMembers,
              SUM(CASE WHEN status_lower = 'lead' THEN 1 ELSE 0 END) AS totalLeads,
              COUNT(*) AS totalClients
             FROM clients_idx
             WHERE is_deleted = 0
               AND status_lower != 'merged'
               AND merged_into IS NULL`
          ),
          readDb.prepare(
            `SELECT COUNT(*) AS todayCheckIns
             FROM attendance_idx
             WHERE date_iso = ?`
          ).bind(today),
          readDb.prepare(
            `SELECT
              COALESCE(SUM(CASE WHEN month_prefix = ? THEN collected ELSE 0 END), 0) AS monthRevenue,
              SUM(CASE WHEN month_prefix = ? THEN 1 ELSE 0 END) AS monthPaymentsCount,
              COALESCE(SUM(CASE WHEN date_iso = ? THEN collected ELSE 0 END), 0) AS todayRevenue,
              SUM(CASE WHEN date_iso = ? THEN 1 ELSE 0 END) AS todayPaymentsCount
             FROM payments_idx p
             LEFT JOIN fs_docs f ON f.col_path = 'payments' AND f.doc_id = p.doc_id
             WHERE p.is_deleted = 0
               AND p.status_lower = 'paid'
               AND COALESCE(json_extract(f.data, '$.excludeFromTotals'), 0) != 1
               AND COALESCE(json_extract(f.data, '$.isDuplicate'), 0) != 1
               AND p.month_prefix >= ?`
          ).bind(monthPrefix, monthPrefix, today, today, monthPrefix),
        ]);

        const clientCounts = (batchResults[0]?.results?.[0] ?? {}) as Record<string, number | null>;
        const attendanceCounts = (batchResults[1]?.results?.[0] ?? {}) as Record<string, number | null>;
        const paymentTotals = (batchResults[2]?.results?.[0] ?? {}) as Record<string, number | null>;

        const dashPayload = {
          activeMembers: Number(clientCounts.activeMembers ?? 0),
          nearlyExpiredMembers: Number(clientCounts.nearlyExpiredMembers ?? 0),
          holdMembers: Number(clientCounts.holdMembers ?? 0),
          expiredMembers: Number(clientCounts.expiredMembers ?? 0),
          totalLeads: Number(clientCounts.totalLeads ?? 0),
          totalClients: Number(clientCounts.totalClients ?? 0),
          todayCheckIns: Number(attendanceCounts.todayCheckIns ?? 0),
          todayRevenue: Number(paymentTotals.todayRevenue ?? 0),
          todayPaymentsCount: Number(paymentTotals.todayPaymentsCount ?? 0),
          monthRevenue: Number(paymentTotals.monthRevenue ?? 0),
          monthPaymentsCount: Number(paymentTotals.monthPaymentsCount ?? 0),
          today,
          monthPrefix,
          source: 'primary',
        };
        setEdgeSummaryCached(dashCacheKey, dashPayload);
        return jsonResponse(request, dashPayload);
      }

      // 4b-4b. Full-Database Sales Hub Bucket Summary (/v1/sales/hub-summary — Edge-cached Postgres aggregate)
      if (pathname === '/v1/sales/hub-summary' && request.method === 'GET') {
        if (profile?.role === 'kitchen') {
          return jsonResponse(request, { error: "Earth's Kitchen accounts cannot access gym sales summaries." }, 403);
        }
        if (!user || !profile?.isStaff) {
          return jsonResponse(
            request,
            { error: 'Staff authentication required' },
            !user ? 401 : 403
          );
        }

        const today = getCairoTodayIso();
        const canViewAllSales = Boolean(
          profile.isAdmin ||
            (!isWorkerStrictlyScopedSalesRep(profile) &&
              (['manager', 'branch_manager', 'sales_manager', 'crm_admin', 'super_admin', 'admin', 'owner'].includes(
                profile.role || ''
              ) ||
                ['sys-sales-manager', 'sys-assistant-sales-manager', 'sys-sales-team-leader'].includes(
                  profile.permissionTemplateId || ''
                ) ||
                /sales\s*manager|head\s*of\s*sales|director\s*of\s*sales|general\s*manager/i.test(
                  profile.jobTitle || ''
                )))
        );
        const requestedRepId = (url.searchParams.get('repId') || '').trim();
        const requestedRepName = (url.searchParams.get('repName') || '').trim();
        const effectiveRepId = canViewAllSales ? requestedRepId : user.uid;
        const effectiveRepName = canViewAllSales ? requestedRepName : profile.name || user.name || '';
        const scopeCacheKey = `salesHub:${today}:${effectiveRepId.toLowerCase()}:${effectiveRepName.toLowerCase()}`;

        const cacheStorage =
          typeof caches !== 'undefined' && (caches as { default?: Cache }).default
            ? (caches as { default: Cache }).default
            : null;
        if (
          primaryBackend === 'postgres' &&
          !overlayIndex.cols.clients &&
          cacheStorage
        ) {
          const verKey = `${activeTenantId}|clients`;
          const nowVerMs = Date.now();
          let cachedVerEntry = pgColVersionCache.get(verKey);
          if (!cachedVerEntry || cachedVerEntry.expiresAt <= nowVerMs) {
            const verMap = await pgSyncVersions(env, activeTenantId, ['clients']);
            cachedVerEntry = {
              version: verMap.clients ?? 0,
              expiresAt: nowVerMs + PG_COL_VERSION_CACHE_TTL_MS,
            };
            pgColVersionCache.set(verKey, cachedVerEntry);
          }
          const cacheUrl = `https://edge-cache.inzan.internal/v1/sales/hub-summary/${encodeURIComponent(
            activeTenantId
          )}/v${cachedVerEntry.version}/${fnv1aHash(scopeCacheKey)}`;
          const cacheReq = new Request(cacheUrl, { method: 'GET' });
          const edgeHit = await cacheStorage.match(cacheReq);
          if (edgeHit) {
            return new Response(await edgeHit.text(), {
              status: 200,
              headers: {
                ...corsHeaders(request),
                'Content-Type': 'application/json; charset=utf-8',
                'X-Edge-Cache': 'HIT',
              },
            });
          }

          try {
            const pgSummary = await pgGetSalesHubSummary(env, activeTenantId, {
              today,
              repId: effectiveRepId || undefined,
              repName: effectiveRepName || undefined,
            });
            const serialized = JSON.stringify(pgSummary);
            scheduleBackground(
              cacheStorage.put(
                cacheReq,
                new Response(serialized, {
                  status: 200,
                  headers: {
                    'Content-Type': 'application/json; charset=utf-8',
                    'Cache-Control': 'public, max-age=30',
                  },
                })
              )
            );
            return new Response(serialized, {
              status: 200,
              headers: {
                ...corsHeaders(request),
                'Content-Type': 'application/json; charset=utf-8',
                'X-Edge-Cache': 'MISS',
              },
            });
          } catch (pgErr) {
            if (!isTransientPgPrimaryError(pgErr)) throw pgErr;
          }
        } else if (primaryBackend === 'postgres' && !overlayIndex.cols.clients) {
          try {
            const pgSummary = await pgGetSalesHubSummary(env, activeTenantId, {
              today,
              repId: effectiveRepId || undefined,
              repName: effectiveRepName || undefined,
            });
            return jsonResponse(request, pgSummary);
          } catch (pgErr) {
            if (!isTransientPgPrimaryError(pgErr)) throw pgErr;
          }
        }

        // D1 failover summary (lightweight aggregate on clients_idx)
        const d1Clauses = ['is_deleted = 0', "status_lower != 'merged'", 'merged_into IS NULL'];
        const d1Binds: unknown[] = [];
        const repLower = (effectiveRepName || effectiveRepId).trim().toLowerCase();
        if (repLower) {
          d1Clauses.push('sales_name_lower = ?');
          d1Binds.push(repLower);
        }
        const d1Res = await readDb
          .prepare(
            `SELECT
               SUM(CASE WHEN status_lower = 'lead' THEN 1 ELSE 0 END) AS totalLeads,
               SUM(CASE WHEN status_lower = 'expired' THEN 1 ELSE 0 END) AS totalExpired,
               SUM(CASE WHEN status_lower IN ('active','nearly expired','nearly_expired','hold','frozen') THEN 1 ELSE 0 END) AS convertedCount
             FROM clients_idx
             WHERE ${d1Clauses.join(' AND ')}`
          )
          .bind(...d1Binds)
          .first<{ totalLeads?: number; totalExpired?: number; convertedCount?: number }>();
        const d1SyncDoc = await readD1Doc(readDb, 'settings', 'redgits_sync_status').catch(() => null);
        const d1SyncData = d1SyncDoc?.data as Record<string, unknown> | undefined;

        return jsonResponse(request, {
          bucketCounts: {
            fresh: 0,
            walkin: 0,
            rotated: 0,
            assigned_by_manager: 0,
            following: 0,
            no_answer: 0,
            expired_members: Number(d1Res?.totalExpired ?? 0),
            out_of_selection: 0,
            converted: Number(d1Res?.convertedCount ?? 0),
          },
          totalLeads: Number(d1Res?.totalLeads ?? 0),
          totalExpired: Number(d1Res?.totalExpired ?? 0),
          callsToday: 0,
          followUpsDueToday: 0,
          today,
          lastRedgitsSyncAt:
            typeof d1SyncData?.lastSyncAt === 'string' ? d1SyncData.lastSyncAt : null,
          lastRedgitsSyncStatus:
            typeof d1SyncData?.status === 'string' ? d1SyncData.status : null,
          lastRedgitsSyncError:
            typeof d1SyncData?.error === 'string' ? d1SyncData.error : null,
          source: 'd1-fallback',
        });
      }

      // 4b-5. Server-Side Paginated Payments Directory (/v1/payments/page — relational payments_idx)
      if (pathname === '/v1/payments/page' && request.method === 'GET') {
        if (!user || !profile?.isStaff) {
          return jsonResponse(
            request,
            { error: 'Staff authentication required' },
            !user ? 401 : 403
          );
        }
        if (profile?.role === 'kitchen') {
          return jsonResponse(request, { error: "Earth's Kitchen accounts can only view kitchen payments inside the Kitchen Portal." }, 403);
        }
        if (isStrictCoachOrInstructorProfile(profile)) {
          return jsonResponse(request, { error: 'Coaches and instructors cannot access Payments & Billing.' }, 403);
        }

        const pageRaw = parseInt(url.searchParams.get('page') || '1', 10);
        const page = Number.isFinite(pageRaw) ? Math.max(1, pageRaw) : 1;
        const pageSizeRaw = parseInt(url.searchParams.get('pageSize') || '25', 10);
        const pageSize = Number.isFinite(pageSizeRaw) ? Math.min(Math.max(pageSizeRaw, 5), 100) : 25;
        const offset = (page - 1) * pageSize;

        const dateFrom = (url.searchParams.get('dateFrom') || '').trim().slice(0, 10);
        const dateTo = (url.searchParams.get('dateTo') || '').trim().slice(0, 10);
        const clientIdParam = (url.searchParams.get('clientId') || '').trim();
        const branchParam = (url.searchParams.get('branch') || '').trim();
        const methodParam = (url.searchParams.get('method') || '').trim().toLowerCase();
        const statusParam = (url.searchParams.get('status') || '').trim().toLowerCase();
        const packageTypeParam = (url.searchParams.get('packageType') || '').trim();
        const coachParam = (url.searchParams.get('coach') || '').trim().toLowerCase();
        const isScopedRepPay = isWorkerStrictlyScopedSalesRep(profile);
        const salesRepIdentitiesPay = isScopedRepPay ? buildSalesScopeIdentitiesWorker(profile) : [];
        const salesRepParam = isScopedRepPay
          ? String(profile?.name || profile?.uid || profile?.email || '').trim().toLowerCase()
          : (url.searchParams.get('salesRep') || '').trim().toLowerCase();
        const onlyHeld = url.searchParams.get('onlyHeld') === '1';
        const duplicatesModeRaw = (url.searchParams.get('duplicatesMode') || 'exclude').trim().toLowerCase();
        const duplicatesMode: 'exclude' | 'only' | 'all' =
          duplicatesModeRaw === 'only' ? 'only' : duplicatesModeRaw === 'all' ? 'all' : 'exclude';
        const qParam = normalizeClientSearchQuery(url.searchParams.get('q') || '').normalized;

        if (primaryBackend === 'postgres' && !overlayIndex.cols.payments) {
          try {
            const pgPayPage = await pgGetPaymentsPage(env, activeTenantId, {
              page,
              pageSize,
              dateFrom,
              dateTo,
              clientId: clientIdParam,
              branch: branchParam,
              method: methodParam,
              status: statusParam,
              packageType: packageTypeParam,
              coach: coachParam,
              salesRep: salesRepParam,
              salesRepIdentities: salesRepIdentitiesPay,
              onlyHeld,
              duplicatesMode,
              q: qParam,
            });
            return jsonResponse(request, pgPayPage);
          } catch (pgErr) {
            if (!isTransientPgPrimaryError(pgErr)) throw pgErr;
          }
        }

        const pClauses: string[] = ["(p.is_deleted = 0 OR p.status_lower = 'refunded')"];
        const pBinds: unknown[] = [];
        if (/^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
          pClauses.push('p.date_iso >= ?');
          pBinds.push(dateFrom);
        }
        if (/^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
          pClauses.push('p.date_iso <= ?');
          pBinds.push(dateTo);
        }
        if (clientIdParam) {
          pClauses.push('p.client_id = ?');
          pBinds.push(clientIdParam);
        }
        if (branchParam && branchParam.toLowerCase() !== 'all') {
          pClauses.push('p.branch = ?');
          pBinds.push(branchParam);
        }
        if (methodParam && methodParam !== 'all') {
          pClauses.push('p.method_lower LIKE ?');
          pBinds.push(`%${methodParam}%`);
        }
        if (statusParam && statusParam !== 'all') {
          pClauses.push('p.status_lower = ?');
          pBinds.push(statusParam);
        }
        if (packageTypeParam && packageTypeParam.toLowerCase() !== 'all') {
          pClauses.push('p.package_type = ?');
          pBinds.push(packageTypeParam);
        }
        if (coachParam && coachParam !== 'all') {
          pClauses.push('p.coach_name_lower = ?');
          pBinds.push(coachParam);
        }
        if (salesRepParam && salesRepParam !== 'all') {
          pClauses.push('(p.sales_name_lower = ? OR LOWER(COALESCE(p.sales_rep_id, \'\')) = ?)');
          pBinds.push(salesRepParam, salesRepParam);
        }
        if (onlyHeld) {
          pClauses.push('p.is_on_hold = 1');
        }
        if (duplicatesMode === 'exclude') {
          pClauses.push(
            "COALESCE(json_extract(f.data, '$.excludeFromTotals'), 0) != 1 AND COALESCE(json_extract(f.data, '$.isDuplicate'), 0) != 1"
          );
        } else if (duplicatesMode === 'only') {
          pClauses.push(
            "(COALESCE(json_extract(f.data, '$.excludeFromTotals'), 0) = 1 OR COALESCE(json_extract(f.data, '$.isDuplicate'), 0) = 1)"
          );
        }
        if (qParam) {
          const pat = `%${qParam}%`;
          pClauses.push(
            '(LOWER(p.client_name) LIKE ? OR LOWER(p.member_id) LIKE ? OR LOWER(p.package_type) LIKE ? OR LOWER(p.receipt_number) LIKE ? OR LOWER(p.doc_id) LIKE ?)'
          );
          pBinds.push(pat, pat, pat, pat, pat);
        }

        const pWhere = pClauses.join(' AND ');
        const batchResults = await readDb.batch([
          readDb.prepare(
            `SELECT
              COUNT(*) AS cnt,
              COALESCE(SUM(CASE WHEN p.status_lower != 'refunded' AND COALESCE(json_extract(f.data, '$.excludeFromTotals'), 0) != 1 AND COALESCE(json_extract(f.data, '$.isDuplicate'), 0) != 1 THEN p.collected ELSE 0 END), 0) AS totalCollected,
              COALESCE(SUM(CASE WHEN p.status_lower != 'refunded' AND COALESCE(json_extract(f.data, '$.excludeFromTotals'), 0) != 1 AND COALESCE(json_extract(f.data, '$.isDuplicate'), 0) != 1 AND p.method_lower LIKE '%cash%' THEN p.collected ELSE 0 END), 0) AS cashTotal,
              COALESCE(SUM(CASE WHEN p.status_lower != 'refunded' AND COALESCE(json_extract(f.data, '$.excludeFromTotals'), 0) != 1 AND COALESCE(json_extract(f.data, '$.isDuplicate'), 0) != 1 AND (p.method_lower LIKE '%card%' OR p.method_lower LIKE '%visa%') THEN p.collected ELSE 0 END), 0) AS cardTotal,
              COALESCE(SUM(CASE WHEN p.status_lower != 'refunded' AND COALESCE(json_extract(f.data, '$.excludeFromTotals'), 0) != 1 AND COALESCE(json_extract(f.data, '$.isDuplicate'), 0) != 1 AND p.method_lower LIKE '%instapay%' THEN p.collected ELSE 0 END), 0) AS instapayTotal
             FROM payments_idx p
             LEFT JOIN fs_docs f ON f.col_path = 'payments' AND f.doc_id = p.doc_id
             WHERE ${pWhere}`
          ).bind(...pBinds),
          readDb.prepare(
            `SELECT f.doc_id, f.data, f.created_at, f.updated_at
             FROM payments_idx p
             JOIN fs_docs f ON f.col_path = 'payments' AND f.doc_id = p.doc_id
             WHERE ${pWhere}
             ORDER BY p.date_iso DESC, p.updated_at DESC
             LIMIT ? OFFSET ?`
          ).bind(...pBinds, pageSize, offset),
        ]);

        const aggRow = (batchResults[0]?.results?.[0] ?? {}) as Record<string, number | undefined>;
        const pageRows = (batchResults[1]?.results ?? []) as Array<{
          doc_id: string;
          data: string;
          created_at: number;
          updated_at: number;
        }>;

        const list: StoredDoc[] = [];
        for (const r of pageRows) {
          try {
            list.push({
              id: r.doc_id,
              data: JSON.parse(r.data) as Record<string, unknown>,
              createdAt: r.created_at,
              updatedAt: r.updated_at,
            });
          } catch {}
        }

        const overlayShards = overlayIndex.cols['payments']
          ? await loadOverlayShardsForCollection(env.WRITE_OVERLAY, overlayIndex, 'payments')
          : [];
        const docsRaw = overlayShards.length > 0 ? mergeOverlayShardsIntoDocs(overlayShards, list) : list;
        const docs = isScopedRepPay
          ? docsRaw.filter((d) => isRecordOwnedBySalesIdentities(d.data, salesRepIdentitiesPay))
          : docsRaw;

        const total = Number(aggRow.cnt ?? 0);
        const totalCollected = Number(aggRow.totalCollected ?? 0);
        const cash = Number(aggRow.cashTotal ?? 0);
        const card = Number(aggRow.cardTotal ?? 0);
        const instapay = Number(aggRow.instapayTotal ?? 0);
        const totalPages = Math.max(1, Math.ceil(total / pageSize));
        return jsonResponse(request, {
          docs,
          page,
          pageSize,
          total,
          totalPages,
          totalCollected,
          tenderBreakdown: {
            cash,
            card,
            instapay,
            other: Math.max(0, totalCollected - cash - card - instapay),
          },
          source: 'primary',
        });
      }

      // 4b-5b. Server-Side Paginated Debtors Ledger (/v1/debtors/page)
      if (pathname === '/v1/debtors/page' && request.method === 'GET') {
        if (profile?.role === 'kitchen') {
          return jsonResponse(request, { error: "Earth's Kitchen accounts cannot access gym debtors." }, 403);
        }
        if (isStrictCoachOrInstructorProfile(profile) || isWorkerStrictlyScopedSalesRep(profile)) {
          return jsonResponse(request, { error: 'Forbidden: insufficient permissions to view global debtors.' }, 403);
        }
        if (!user || !profile?.isStaff) {
          return jsonResponse(
            request,
            { error: 'Staff authentication required' },
            !user ? 401 : 403
          );
        }

        const pageRaw = parseInt(url.searchParams.get('page') || '1', 10);
        const page = Number.isFinite(pageRaw) ? Math.max(1, pageRaw) : 1;
        const pageSizeRaw = parseInt(url.searchParams.get('pageSize') || '50', 10);
        const pageSize = Number.isFinite(pageSizeRaw) ? Math.min(Math.max(pageSizeRaw, 10), 100) : 50;
        const offset = (page - 1) * pageSize;

        const branchParam = (url.searchParams.get('branch') || '').trim();
        const dateFrom = (url.searchParams.get('dateFrom') || '').trim().slice(0, 10);
        const dateTo = (url.searchParams.get('dateTo') || '').trim().slice(0, 10);
        const qParam = normalizeClientSearchQuery(url.searchParams.get('q') || '').normalized;

        const dDateTo = dateTo;
        if (primaryBackend === 'postgres' && !overlayIndex.cols.payments && !overlayIndex.cols.clients) {
          try {
            const pgDebtors = await pgGetDebtorsPage(env, activeTenantId, {
              page,
              pageSize,
              branch: branchParam,
              dateFrom,
              dateTo: dDateTo,
              q: qParam,
            });
            return jsonResponse(request, pgDebtors);
          } catch (pgErr) {
            if (!isTransientPgPrimaryError(pgErr)) throw pgErr;
          }
        }

        const dClauses: string[] = [
          'p.remaining > 0',
          'p.is_deleted = 0',
          "p.status_lower != 'refunded'",
        ];
        const dBinds: unknown[] = [];
        if (branchParam && branchParam.toUpperCase() !== 'ALL') {
          dClauses.push('(p.branch = ? OR COALESCE(c.branch, \'\') = ?)');
          dBinds.push(branchParam, branchParam);
        }
        if (/^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
          dClauses.push('p.date_iso >= ?');
          dBinds.push(dateFrom);
        }
        if (/^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
          dClauses.push('p.date_iso <= ?');
          dBinds.push(dateTo);
        }
        if (qParam) {
          const pat = `%${qParam}%`;
          dClauses.push(
            '(LOWER(p.client_name) LIKE ? OR LOWER(p.package_type) LIKE ? OR LOWER(COALESCE(c.name_lower, \'\')) LIKE ? OR LOWER(COALESCE(c.phone, \'\')) LIKE ? OR LOWER(COALESCE(c.member_id, p.member_id)) LIKE ?)'
          );
          dBinds.push(pat, pat, pat, pat, pat);
        }

        const dWhere = dClauses.join(' AND ');
        const batchResults = await readDb.batch([
          readDb.prepare(
            `SELECT COUNT(*) AS cnt, COALESCE(SUM(p.remaining), 0) AS totalOutstanding
             FROM payments_idx p
             LEFT JOIN clients_idx c ON c.doc_id = p.client_id
             WHERE ${dWhere}`
          ).bind(...dBinds),
          readDb.prepare(
            `SELECT f.doc_id, f.data, f.created_at, f.updated_at,
                    c.name AS resolved_name, c.phone AS resolved_phone, c.member_id AS resolved_member_id, c.branch AS resolved_branch
             FROM payments_idx p
             JOIN fs_docs f ON f.col_path = 'payments' AND f.doc_id = p.doc_id
             LEFT JOIN clients_idx c ON c.doc_id = p.client_id
             WHERE ${dWhere}
             ORDER BY p.date_iso DESC, p.remaining DESC
             LIMIT ? OFFSET ?`
          ).bind(...dBinds, pageSize, offset),
        ]);

        const aggRow = (batchResults[0]?.results?.[0] ?? {}) as { cnt?: number; totalOutstanding?: number };
        const pageRows = (batchResults[1]?.results ?? []) as Array<{
          doc_id: string;
          data: string;
          created_at: number;
          updated_at: number;
          resolved_name?: string;
          resolved_phone?: string;
          resolved_member_id?: string;
          resolved_branch?: string;
        }>;

        const docs: Array<StoredDoc & { clientMeta?: { name?: string; phone?: string; memberId?: string; branch?: string } }> = [];
        for (const r of pageRows) {
          try {
            docs.push({
              id: r.doc_id,
              data: JSON.parse(r.data) as Record<string, unknown>,
              createdAt: r.created_at,
              updatedAt: r.updated_at,
              clientMeta: {
                name: r.resolved_name || undefined,
                phone: r.resolved_phone || undefined,
                memberId: r.resolved_member_id || undefined,
                branch: r.resolved_branch || undefined,
              },
            });
          } catch {}
        }

        const total = Number(aggRow.cnt ?? 0);
        const totalOutstanding = Number(aggRow.totalOutstanding ?? 0);
        return jsonResponse(request, {
          docs,
          page,
          pageSize,
          total,
          totalPages: Math.max(1, Math.ceil(total / pageSize)),
          totalOutstanding,
          source: 'primary',
        });
      }

      // 4b-5c. Server-Side SQL Reports Summary (/v1/reports/summary)
      if (pathname === '/v1/reports/summary' && request.method === 'GET') {
        if (profile?.role === 'kitchen') {
          return jsonResponse(request, { error: "Earth's Kitchen accounts cannot access gym-wide reports." }, 403);
        }
        if (isStrictCoachOrInstructorProfile(profile) || isWorkerStrictlyScopedSalesRep(profile)) {
          return jsonResponse(request, { error: 'Forbidden: insufficient permissions to view gym-wide reports.' }, 403);
        }
        if (!user || !profile?.isStaff) {
          return jsonResponse(
            request,
            { error: 'Staff authentication required' },
            !user ? 401 : 403
          );
        }

        const todayIso = getCairoTodayIso();
        const allTime = url.searchParams.get('allTime') === '1';
        const defaultFrom = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
        const dateFromRaw = (url.searchParams.get('dateFrom') || '').trim().slice(0, 10);
        const dateToRaw = (url.searchParams.get('dateTo') || '').trim().slice(0, 10);
        const dateFrom = allTime ? '' : (/^\d{4}-\d{2}-\d{2}$/.test(dateFromRaw) ? dateFromRaw : defaultFrom);
        const dateTo = /^\d{4}-\d{2}-\d{2}$/.test(dateToRaw) ? dateToRaw : todayIso;
        const branchParam = (url.searchParams.get('branch') || '').trim();
        const hasBranch = Boolean(branchParam && branchParam.toLowerCase() !== 'all');

        const cClauses = ['is_deleted = 0', "status_lower != 'merged'", 'merged_into IS NULL'];
        const cBinds: unknown[] = [];
        if (hasBranch) {
          cClauses.push('branch = ?');
          cBinds.push(branchParam);
        }

        const pClauses = [
          'p.is_deleted = 0',
          "p.status_lower = 'paid'",
          "COALESCE(json_extract(f.data, '$.excludeFromTotals'), 0) != 1",
          "COALESCE(json_extract(f.data, '$.isDuplicate'), 0) != 1",
        ];
        const pBinds: unknown[] = [];
        if (dateFrom) {
          pClauses.push('p.date_iso >= ?');
          pBinds.push(dateFrom);
        }
        if (dateTo) {
          pClauses.push('p.date_iso <= ?');
          pBinds.push(dateTo);
        }
        if (hasBranch) {
          pClauses.push('p.branch = ?');
          pBinds.push(branchParam);
        }

        const aClauses: string[] = [];
        const aBinds: unknown[] = [];
        if (dateFrom) {
          aClauses.push('date_iso >= ?');
          aBinds.push(dateFrom);
        }
        if (dateTo) {
          aClauses.push('date_iso <= ?');
          aBinds.push(dateTo);
        }
        if (hasBranch) {
          aClauses.push('branch = ?');
          aBinds.push(branchParam);
        }
        const aWhere = aClauses.length > 0 ? `WHERE ${aClauses.join(' AND ')}` : '';
        const pWhere = pClauses.join(' AND ');

        const repCacheKey = `repsummary:${dateFrom}:${dateTo}:${allTime ? 1 : 0}:${branchParam}`;
        const repCached =
          !overlayIndex.cols.clients &&
          !overlayIndex.cols.payments &&
          !overlayIndex.cols.attendance
            ? getEdgeSummaryCached(repCacheKey)
            : null;
        if (repCached) {
          return jsonResponse(request, repCached);
        }

        if (
          primaryBackend === 'postgres' &&
          !overlayIndex.cols.clients &&
          !overlayIndex.cols.payments &&
          !overlayIndex.cols.attendance
        ) {
          try {
            const pgRep = await pgGetReportsSummary(env, activeTenantId, {
              dateFrom,
              dateTo,
              allTime,
              branch: branchParam,
            });
            setEdgeSummaryCached(repCacheKey, pgRep);
            return jsonResponse(request, pgRep);
          } catch (pgErr) {
            if (!isTransientPgPrimaryError(pgErr)) throw pgErr;
          }
        }

        const batchResults = await readDb.batch([
          readDb.prepare(
            `SELECT
              SUM(CASE WHEN status_lower = 'active' THEN 1 ELSE 0 END) AS active,
              SUM(CASE WHEN status_lower IN ('nearly expired', 'nearly_expired') OR is_nearly_expired = 1 THEN 1 ELSE 0 END) AS nearlyExpired,
              SUM(CASE WHEN status_lower IN ('hold', 'frozen') THEN 1 ELSE 0 END) AS hold,
              SUM(CASE WHEN status_lower = 'expired' THEN 1 ELSE 0 END) AS expired,
              SUM(CASE WHEN status_lower = 'lead' THEN 1 ELSE 0 END) AS leads,
              COUNT(*) AS total
             FROM clients_idx WHERE ${cClauses.join(' AND ')}`
          ).bind(...cBinds),
          readDb.prepare(
            `SELECT COALESCE(SUM(p.collected), 0) AS totalCollected, COUNT(*) AS totalTransactions
             FROM payments_idx p LEFT JOIN fs_docs f ON f.col_path = 'payments' AND f.doc_id = p.doc_id WHERE ${pWhere}`
          ).bind(...pBinds),
          readDb.prepare(
            `SELECT p.month_prefix AS month, COALESCE(SUM(p.collected), 0) AS revenue, COUNT(*) AS count
             FROM payments_idx p LEFT JOIN fs_docs f ON f.col_path = 'payments' AND f.doc_id = p.doc_id WHERE ${pWhere} AND p.month_prefix != ''
             GROUP BY p.month_prefix ORDER BY p.month_prefix ASC`
          ).bind(...pBinds),
          readDb.prepare(
            `SELECT COALESCE(NULLIF(p.branch, ''), 'Unassigned') AS branch, COALESCE(SUM(p.collected), 0) AS revenue, COUNT(*) AS count
             FROM payments_idx p LEFT JOIN fs_docs f ON f.col_path = 'payments' AND f.doc_id = p.doc_id WHERE ${pWhere}
             GROUP BY p.branch ORDER BY revenue DESC`
          ).bind(...pBinds),
          readDb.prepare(
            `SELECT COALESCE(NULLIF(p.method_lower, ''), 'other') AS method, COALESCE(SUM(p.collected), 0) AS revenue, COUNT(*) AS count
             FROM payments_idx p LEFT JOIN fs_docs f ON f.col_path = 'payments' AND f.doc_id = p.doc_id WHERE ${pWhere}
             GROUP BY p.method_lower ORDER BY revenue DESC`
          ).bind(...pBinds),
          readDb.prepare(
            `SELECT COALESCE(NULLIF(p.package_category, ''), 'Other') AS category, COALESCE(SUM(p.collected), 0) AS revenue, COUNT(*) AS count
             FROM payments_idx p LEFT JOIN fs_docs f ON f.col_path = 'payments' AND f.doc_id = p.doc_id WHERE ${pWhere}
             GROUP BY p.package_category ORDER BY revenue DESC`
          ).bind(...pBinds),
          readDb.prepare(
            `SELECT COALESCE(NULLIF(p.sales_name_lower, ''), 'unassigned') AS salesRep, COALESCE(SUM(p.collected), 0) AS revenue, COUNT(*) AS count
             FROM payments_idx p LEFT JOIN fs_docs f ON f.col_path = 'payments' AND f.doc_id = p.doc_id WHERE ${pWhere}
             GROUP BY p.sales_name_lower ORDER BY revenue DESC LIMIT 20`
          ).bind(...pBinds),
          readDb.prepare(
            `SELECT COUNT(*) AS totalCheckIns, COUNT(DISTINCT client_id) AS uniqueMembers
             FROM attendance_idx ${aWhere}`
          ).bind(...aBinds),
          readDb.prepare(
            `SELECT date_iso AS date, COUNT(*) AS count
             FROM attendance_idx ${aWhere}
             GROUP BY date_iso ORDER BY date_iso DESC LIMIT 31`
          ).bind(...aBinds),
        ]);

        const cs = (batchResults[0]?.results?.[0] ?? {}) as Record<string, number | undefined>;
        const rs = (batchResults[1]?.results?.[0] ?? {}) as Record<string, number | undefined>;
        const totalCollected = Number(rs.totalCollected ?? 0);
        const totalTransactions = Number(rs.totalTransactions ?? 0);
        const att = (batchResults[7]?.results?.[0] ?? {}) as Record<string, number | undefined>;

        const repSummaryPayload = {
          dateFrom,
          dateTo,
          allTime,
          clientStats: {
            active: Number(cs.active ?? 0),
            nearlyExpired: Number(cs.nearlyExpired ?? 0),
            hold: Number(cs.hold ?? 0),
            expired: Number(cs.expired ?? 0),
            leads: Number(cs.leads ?? 0),
            total: Number(cs.total ?? 0),
          },
          revenueSummary: {
            totalCollected,
            totalTransactions,
            avgTicket: totalTransactions > 0 ? Math.round(totalCollected / totalTransactions) : 0,
          },
          revenueByMonth: batchResults[2]?.results ?? [],
          revenueByBranch: batchResults[3]?.results ?? [],
          revenueByMethod: batchResults[4]?.results ?? [],
          revenueByCategory: batchResults[5]?.results ?? [],
          topSalesReps: batchResults[6]?.results ?? [],
          attendanceSummary: {
            totalCheckIns: Number(att.totalCheckIns ?? 0),
            uniqueMembers: Number(att.uniqueMembers ?? 0),
            byDay: (batchResults[8]?.results ?? []).reverse(),
          },
          source: 'primary',
        };
        setEdgeSummaryCached(repCacheKey, repSummaryPayload);
        return jsonResponse(request, repSummaryPayload);
      }

      // 4b-5d. Single-Hop Reception Check-In Lookup (/v1/attendance/checkin-lookup)
      if (pathname === '/v1/attendance/checkin-lookup' && request.method === 'GET') {
        if (!user || !profile?.isStaff) {
          return jsonResponse(
            request,
            { error: 'Staff authentication required' },
            !user ? 401 : 403
          );
        }
        if (isStrictCoachOrInstructorProfile(profile) || isWorkerStrictlyScopedSalesRep(profile)) {
          return jsonResponse(request, { error: 'Forbidden: front-desk check-in lookup is restricted.' }, 403);
        }

        const rawCode = (url.searchParams.get('code') || '').trim();
        if (!rawCode) {
          return jsonResponse(request, { client: null, checkedInToday: false, todayCheckIns: [], unpaidDebtCount: 0, unpaidDebtTotal: 0 });
        }

        if (
          primaryBackend === 'postgres' &&
          !overlayIndex.cols.clients &&
          !overlayIndex.cols.attendance &&
          !overlayIndex.cols.payments
        ) {
          try {
            const pgLookup = await pgCheckinLookup(env, activeTenantId, {
              code: rawCode,
              todayIso: getCairoTodayIso(),
            });
            return jsonResponse(request, pgLookup);
          } catch (pgErr) {
            if (!isTransientPgPrimaryError(pgErr)) throw pgErr;
          }
        }

        const variants = getMemberCodeVariantsWorker(rawCode);
        const variantsLower = variants.map((v) => v.toLowerCase());
        const normPhone = normalizeEgyptPhoneWorker(rawCode);
        const todayIso = getCairoTodayIso();

        const ph = variantsLower.map(() => '?').join(', ');
        const lookupClauses: string[] = [];
        const lookupBinds: unknown[] = [];
        if (variantsLower.length > 0) {
          lookupClauses.push(`LOWER(c.member_id) IN (${ph})`);
          lookupBinds.push(...variantsLower);
          lookupClauses.push(`LOWER(c.barcode) IN (${ph})`);
          lookupBinds.push(...variantsLower);
          lookupClauses.push(`LOWER(c.card_id) IN (${ph})`);
          lookupBinds.push(...variantsLower);
          lookupClauses.push(`LOWER(c.redgits_id) IN (${ph})`);
          lookupBinds.push(...variantsLower);
          lookupClauses.push(`c.doc_id IN (${variants.map(() => '?').join(', ')})`);
          lookupBinds.push(...variants);
        }
        if (normPhone) {
          lookupClauses.push('c.normalized_phone = ?');
          lookupBinds.push(normPhone);
        }

        let candidates: StoredDoc[] = [];
        if (lookupClauses.length > 0) {
          const rows = await readDb.prepare(
            `SELECT f.doc_id, f.data, f.created_at, f.updated_at
             FROM clients_idx c
             JOIN fs_docs f ON f.col_path = 'clients' AND f.doc_id = c.doc_id
             WHERE c.is_deleted = 0 AND c.merged_into IS NULL AND (${lookupClauses.join(' OR ')})
             LIMIT 10`
          )
            .bind(...lookupBinds)
            .all<{ doc_id: string; data: string; created_at: number; updated_at: number }>();

          for (const r of rows.results ?? []) {
            try {
              candidates.push({
                id: r.doc_id,
                data: JSON.parse(r.data) as Record<string, unknown>,
                createdAt: r.created_at,
                updatedAt: r.updated_at,
              });
            } catch {}
          }
        }

        const parsedQ = normalizeClientSearchQuery(rawCode);
        candidates.sort((a, b) => scoreClientDocMatch(b, parsedQ, 'id') - scoreClientDocMatch(a, parsedQ, 'id'));
        const matchedClient: StoredDoc | null = candidates[0] ?? null;

        if (!matchedClient) {
          return jsonResponse(request, {
            client: null,
            checkedInToday: false,
            todayCheckIns: [],
            unpaidDebtCount: 0,
            unpaidDebtTotal: 0,
            source: 'primary',
          });
        }

        const extraBatch = await readDb.batch([
          readDb.prepare(
            `SELECT f.doc_id, f.data, f.created_at, f.updated_at
             FROM attendance_idx a
             JOIN fs_docs f ON f.col_path = 'attendance' AND f.doc_id = a.doc_id
             WHERE a.client_id = ? AND a.date_iso = ?
             ORDER BY a.updated_at DESC
             LIMIT 10`
          ).bind(matchedClient.id, todayIso),
          readDb.prepare(
            `SELECT COUNT(*) AS debtCount, COALESCE(SUM(remaining), 0) AS debtTotal
             FROM payments_idx
             WHERE client_id = ? AND remaining > 0 AND is_deleted = 0 AND status_lower != 'refunded'`
          ).bind(matchedClient.id),
        ]);

        const todayCheckIns: StoredDoc[] = [];
        for (const r of (extraBatch[0]?.results ?? []) as Array<{ doc_id: string; data: string; created_at: number; updated_at: number }>) {
          try {
            todayCheckIns.push({
              id: r.doc_id,
              data: JSON.parse(r.data) as Record<string, unknown>,
              createdAt: r.created_at,
              updatedAt: r.updated_at,
            });
          } catch {}
        }
        const debtRow = (extraBatch[1]?.results?.[0] ?? {}) as { debtCount?: number; debtTotal?: number };

        return jsonResponse(request, {
          client: matchedClient,
          checkedInToday: todayCheckIns.length > 0,
          todayCheckIns,
          unpaidDebtCount: Number(debtRow.debtCount ?? 0),
          unpaidDebtTotal: Number(debtRow.debtTotal ?? 0),
          source: 'primary',
        });
      }

      // 4b-6. Single-Hop Member Mobile App Bootstrap (/v1/member/bootstrap)
      if (pathname === '/v1/member/bootstrap' && request.method === 'GET') {
        if (!user) {
          return jsonResponse(request, { error: 'Authentication required' }, 401);
        }

        if (
          primaryBackend === 'postgres' &&
          !overlayIndex.cols.users &&
          !overlayIndex.cols.clients &&
          !overlayIndex.cols.attendance
        ) {
          try {
            const pgBoot = await pgGetMemberBootstrap(env, activeTenantId, {
              userUid: user.uid,
              userEmail: user.email,
            });
            return jsonResponse(request, pgBoot);
          } catch (pgErr) {
            if (!isTransientPgPrimaryError(pgErr)) throw pgErr;
          }
        }

        // Resolve caller's own user document strictly by verified auth UID
        let userDocData: Record<string, unknown> | null = null;
        if (overlayIndex.cols['users']) {
          const ovUser = await getOverlayDoc(env.WRITE_OVERLAY, overlayIndex, 'users', user.uid);
          if (ovUser && ovUser !== 'deleted') {
            userDocData = ovUser.data;
          }
        }
        if (!userDocData) {
          const userRow = await readDb.prepare(
            `SELECT data FROM fs_docs WHERE col_path = 'users' AND doc_id = ? LIMIT 1`
          )
            .bind(user.uid)
            .first<{ data: string }>();
          if (userRow?.data) {
            try {
              userDocData = JSON.parse(userRow.data) as Record<string, unknown>;
            } catch {}
          }
        }

        const clientDocId = typeof userDocData?.clientDocId === 'string' ? userDocData.clientDocId.trim() : '';
        const clientRecordId = typeof userDocData?.clientRecordId === 'string' ? userDocData.clientRecordId.trim() : '';
        const userPhone = typeof userDocData?.phone === 'string' ? userDocData.phone.trim() : '';
        const userEmail = (
          (typeof userDocData?.email === 'string' ? userDocData.email : '') ||
          user.email ||
          ''
        )
          .trim()
          .toLowerCase();
        const codeVariants = clientRecordId ? getMemberCodeVariantsWorker(clientRecordId) : [];
        const normPhone = userPhone ? normalizeEgyptPhoneWorker(userPhone) : '';

        const matchClauses: string[] = [];
        const matchBinds: unknown[] = [];
        if (clientDocId) {
          matchClauses.push('doc_id = ?');
          matchBinds.push(clientDocId);
        }
        matchClauses.push("json_extract(data, '$.portalUserId') = ?");
        matchBinds.push(user.uid);
        if (codeVariants.length > 0) {
          const ph = codeVariants.map(() => '?').join(', ');
          matchClauses.push(`json_extract(data, '$.memberId') IN (${ph})`);
          matchBinds.push(...codeVariants);
          matchClauses.push(`json_extract(data, '$.barcode') IN (${ph})`);
          matchBinds.push(...codeVariants);
        }
        if (normPhone) {
          matchClauses.push("json_extract(data, '$.normalized_phone') = ?");
          matchBinds.push(normPhone);
        }
        if (userEmail) {
          matchClauses.push("LOWER(json_extract(data, '$.email')) = ?");
          matchBinds.push(userEmail);
        }

        const parseRawRows = (rows: Array<{ doc_id: string; data: string; created_at: number; updated_at: number }>): StoredDoc[] => {
          const out: StoredDoc[] = [];
          for (const r of rows) {
            try {
              out.push({
                id: r.doc_id,
                data: JSON.parse(r.data) as Record<string, unknown>,
                createdAt: r.created_at,
                updatedAt: r.updated_at,
              });
            } catch {}
          }
          return out;
        };

        let primaryClient: StoredDoc | null = null;
        if (matchClauses.length > 0) {
          const candidateRows = await readDb.prepare(
            `SELECT doc_id, data, created_at, updated_at
             FROM fs_docs
             WHERE col_path = 'clients'
               AND COALESCE(json_extract(data, '$.isDeleted'), 0) = 0
               AND (${matchClauses.join(' OR ')})
             LIMIT 10`
          )
            .bind(...matchBinds)
            .all<{ doc_id: string; data: string; created_at: number; updated_at: number }>();

          let candidates = parseRawRows(candidateRows.results ?? []);
          if (overlayIndex.cols['clients']) {
            const clientOverlay = await loadOverlayShardsForCollection(env.WRITE_OVERLAY, overlayIndex, 'clients');
            candidates = mergeOverlayShardsIntoDocs(clientOverlay, candidates);
          }

          // Deterministic priority match: clientDocId -> portalUserId -> memberId -> barcode -> phone -> email
          primaryClient =
            (clientDocId ? candidates.find((c) => c.id === clientDocId) : undefined) ??
            candidates.find((c) => c.data.portalUserId === user.uid) ??
            (codeVariants.length > 0
              ? candidates.find((c) => codeVariants.includes(String(c.data.memberId || '')))
              : undefined) ??
            (codeVariants.length > 0
              ? candidates.find((c) => codeVariants.includes(String(c.data.barcode || '')))
              : undefined) ??
            (normPhone ? candidates.find((c) => String(c.data.normalized_phone || '') === normPhone) : undefined) ??
            (userEmail
              ? candidates.find((c) => String(c.data.email || '').trim().toLowerCase() === userEmail)
              : undefined) ??
            candidates[0] ??
            null;
        }

        let linkedClients: StoredDoc[] = [];
        let attendances: StoredDoc[] = [];
        if (primaryClient) {
          const pData = primaryClient.data || {};
          const rawPhone = String(pData.phone || pData.parentPhone || '').trim();
          const pNormPhone = String(pData.normalized_phone || (rawPhone ? normalizeEgyptPhoneWorker(rawPhone) : '')).trim();
          const parentId = typeof pData.parentId === 'string' ? pData.parentId.trim() : '';
          const linkedIds = Array.isArray(pData.linkedClientIds)
            ? pData.linkedClientIds.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 10)
            : [];

          const sibClauses: string[] = [];
          const sibBinds: unknown[] = [];
          if (linkedIds.length > 0) {
            sibClauses.push(`doc_id IN (${linkedIds.map(() => '?').join(', ')})`);
            sibBinds.push(...linkedIds);
          }
          if (parentId) {
            sibClauses.push("json_extract(data, '$.parentId') = ?");
            sibBinds.push(parentId);
          }
          if (pNormPhone) {
            sibClauses.push("json_extract(data, '$.normalized_phone') = ?");
            sibBinds.push(pNormPhone);
          }
          if (rawPhone) {
            sibClauses.push("json_extract(data, '$.phone') = ?");
            sibBinds.push(rawPhone);
          }

          const batchStmts: D1PreparedStatement[] = [
            readDb.prepare(
              `SELECT doc_id, data, created_at, updated_at
               FROM fs_docs
               WHERE col_path = 'attendance' AND json_extract(data, '$.clientId') = ?
               ORDER BY updated_at DESC
               LIMIT 25`
            ).bind(primaryClient.id),
          ];
          if (sibClauses.length > 0) {
            batchStmts.push(
              readDb.prepare(
                `SELECT doc_id, data, created_at, updated_at
                 FROM fs_docs
                 WHERE col_path = 'clients'
                   AND doc_id != ?
                   AND COALESCE(json_extract(data, '$.isDeleted'), 0) = 0
                   AND (${sibClauses.join(' OR ')})
                 LIMIT 15`
              ).bind(primaryClient.id, ...sibBinds)
            );
          }

          const batchResults = await readDb.batch(batchStmts);
          attendances = parseRawRows(
            (batchResults[0]?.results ?? []) as Array<{ doc_id: string; data: string; created_at: number; updated_at: number }>
          );
          if (sibClauses.length > 0 && batchResults[1]) {
            linkedClients = parseRawRows(
              (batchResults[1]?.results ?? []) as Array<{ doc_id: string; data: string; created_at: number; updated_at: number }>
            );
          }
        }

        return jsonResponse(request, {
          primaryClient: primaryClient ? projectSlimClientDoc(primaryClient) : null,
          linkedClients: linkedClients.map((c) => projectSlimClientDoc(c)),
          attendances,
          source: 'primary',
        });
      }

      // 4c. Server-side D1 Global Database Totals & RedGITS Guest Conversion Report (/v1/reports/guests)
      if (pathname === '/v1/reports/guests' && request.method === 'GET') {
        if (!user || !profile?.isStaff) {
          return jsonResponse(
            request,
            { error: 'Staff authentication required' },
            !user ? 401 : 403
          );
        }
        if (isStrictCoachOrInstructorProfile(profile)) {
          return jsonResponse(request, { error: 'Coaches and instructors cannot access guest reports.' }, 403);
        }

        const dateFromRaw = (url.searchParams.get('dateFrom') || '').trim().slice(0, 10);
        const dateToRaw = (url.searchParams.get('dateTo') || '').trim().slice(0, 10);
        const dateFrom = /^\d{4}-\d{2}-\d{2}$/.test(dateFromRaw) ? dateFromRaw : '';
        const dateTo = /^\d{4}-\d{2}-\d{2}$/.test(dateToRaw) ? dateToRaw : '';
        const isScopedGuestRep = isWorkerStrictlyScopedSalesRep(profile);
        const salesRep = isScopedGuestRep
          ? String(profile.name || profile.uid || profile.email || '').trim()
          : (url.searchParams.get('salesRep') || '').trim();
        const comeFrom = (url.searchParams.get('comeFrom') || '').trim();
        const search = (url.searchParams.get('search') || '').trim().toLowerCase();
        const onlyNoCall = url.searchParams.get('onlyNoCall') === '1';
        const pageRaw = parseInt(url.searchParams.get('page') || '1', 10);
        const page = Number.isFinite(pageRaw) ? Math.max(1, pageRaw) : 1;
        const pageSizeRaw = parseInt(url.searchParams.get('pageSize') || '50', 10);
        const pageSize = Number.isFinite(pageSizeRaw)
          ? Math.min(Math.max(pageSizeRaw, 10), 2000)
          : 50;
        const offset = (page - 1) * pageSize;

        const guestsCacheKey = `guests:${dateFrom}:${dateTo}:${salesRep}:${comeFrom}:${search}:${onlyNoCall ? 1 : 0}:${page}:${pageSize}`;
        const guestsCached = !overlayIndex.cols.clients ? getEdgeSummaryCached(guestsCacheKey) : null;
        if (guestsCached) {
          return jsonResponse(request, guestsCached);
        }

        const baseWhere =
          "col_path = 'clients' AND COALESCE(json_extract(data, '$.isDeleted'), 0) != 1 AND json_extract(data, '$.mergedInto') IS NULL";
        const createdDateExpr =
          "substr(COALESCE(NULLIF(json_extract(data,'$.createdAt'),''), NULLIF(json_extract(data,'$.startDate'),''), ''), 1, 10)";
        const salesExpr =
          "COALESCE(NULLIF(TRIM(json_extract(data,'$.salesName')),''), NULLIF(TRIM(json_extract(data,'$.salesRep')),''), 'Unassigned')";
        const comeFromExpr =
          "COALESCE(NULLIF(TRIM(json_extract(data,'$.comeFromType')),''), NULLIF(TRIM(json_extract(data,'$.category')),''), NULLIF(TRIM(json_extract(data,'$.source')),''), 'Other')";
        const noCallExpr = "TRIM(COALESCE(json_extract(data,'$.lastCall.text'),'')) = ''";

        const filterClauses = [baseWhere];
        const filterBinds: unknown[] = [];
        const idxClauses = ['is_deleted = 0', 'merged_into IS NULL'];
        const idxBinds: unknown[] = [];

        if (dateFrom) {
          filterClauses.push(`${createdDateExpr} >= ?`);
          filterBinds.push(dateFrom);
          idxClauses.push('created_at_iso >= ?');
          idxBinds.push(dateFrom);
        }
        if (dateTo) {
          filterClauses.push(`${createdDateExpr} <= ?`);
          filterBinds.push(dateTo);
          idxClauses.push('created_at_iso <= ?');
          idxBinds.push(dateTo);
        }
        if (salesRep && salesRep.toLowerCase() !== 'all') {
          filterClauses.push(`LOWER(${salesExpr}) = LOWER(?)`);
          filterBinds.push(salesRep);
          idxClauses.push("COALESCE(NULLIF(sales_name_lower, ''), 'unassigned') = LOWER(?)");
          idxBinds.push(salesRep);
        }
        if (comeFrom && comeFrom.toLowerCase() !== 'all') {
          filterClauses.push(`LOWER(${comeFromExpr}) = LOWER(?)`);
          filterBinds.push(comeFrom);
          idxClauses.push("LOWER(COALESCE(NULLIF(come_from, ''), 'Other')) = LOWER(?)");
          idxBinds.push(comeFrom);
        }
        if (search) {
          filterClauses.push(
            "LOWER(COALESCE(json_extract(data,'$.name'),'') || ' ' || COALESCE(json_extract(data,'$.phone'),'') || ' ' || COALESCE(json_extract(data,'$.redgitsId'),'') || ' ' || COALESCE(json_extract(data,'$.leadId'),'') || ' ' || COALESCE(json_extract(data,'$.lastCall.text'),'')) LIKE ?"
          );
          filterBinds.push(`%${search}%`);
        }

        const filterWhere = filterClauses.join(' AND ');
        const idxWhere = idxClauses.join(' AND ');
        const idxGuestRowsWhere = `${idxWhere} AND status_lower IN ('lead','new')${
          onlyNoCall ? ' AND has_last_call = 0' : ''
        }`;
        const guestRowsWhere = `${filterWhere} AND json_extract(data,'$.status') IN ('Lead','New')${
          onlyNoCall ? ` AND ${noCallExpr}` : ''
        }`;

        const reportRes = await executeReadWithFailover({
          breaker: circuitBreaker,
          label: 'GET /v1/reports/guests',
          primaryFn: async () => {
            const summaryStmt = search
              ? readDb.prepare(
                  `SELECT
                    SUM(CASE WHEN json_extract(data,'$.status') IN ('Lead','New') THEN 1 ELSE 0 END) AS stillGuests,
                    SUM(CASE WHEN json_extract(data,'$.status') IN ('Active','Expired','Hold') THEN 1 ELSE 0 END) AS becameMembers,
                    SUM(CASE WHEN json_extract(data,'$.status') IN ('Lead','New') AND ${noCallExpr} THEN 1 ELSE 0 END) AS guestsNoCall
                  FROM fs_docs
                  WHERE ${filterWhere}`
                ).bind(...filterBinds)
              : readDb.prepare(
                  `SELECT
                    SUM(CASE WHEN status_lower IN ('lead','new') THEN 1 ELSE 0 END) AS stillGuests,
                    SUM(CASE WHEN status_lower IN ('active','expired','hold') THEN 1 ELSE 0 END) AS becameMembers,
                    SUM(CASE WHEN status_lower IN ('lead','new') AND has_last_call = 0 THEN 1 ELSE 0 END) AS guestsNoCall
                  FROM clients_idx
                  WHERE ${idxWhere}`
                ).bind(...idxBinds);

            const bySalesStmt = search
              ? readDb.prepare(
                  `SELECT
                    ${salesExpr} AS salesRep,
                    SUM(CASE WHEN json_extract(data,'$.status') IN ('Lead','New') THEN 1 ELSE 0 END) AS guests,
                    SUM(CASE WHEN json_extract(data,'$.status') IN ('Active','Expired','Hold') THEN 1 ELSE 0 END) AS members
                  FROM fs_docs
                  WHERE ${filterWhere}
                  GROUP BY ${salesExpr}
                  HAVING (guests + members) > 0
                  ORDER BY (guests + members) DESC
                  LIMIT 40`
                ).bind(...filterBinds)
              : readDb.prepare(
                  `SELECT
                    COALESCE(NULLIF(sales_rep, ''), 'Unassigned') AS salesRep,
                    SUM(CASE WHEN status_lower IN ('lead','new') THEN 1 ELSE 0 END) AS guests,
                    SUM(CASE WHEN status_lower IN ('active','expired','hold') THEN 1 ELSE 0 END) AS members
                  FROM clients_idx
                  WHERE ${idxWhere}
                  GROUP BY COALESCE(NULLIF(sales_rep, ''), 'Unassigned')
                  HAVING (guests + members) > 0
                  ORDER BY (guests + members) DESC
                  LIMIT 40`
                ).bind(...idxBinds);

            const byComeFromStmt = search
              ? readDb.prepare(
                  `SELECT
                    ${comeFromExpr} AS comeFrom,
                    SUM(CASE WHEN json_extract(data,'$.status') IN ('Lead','New') THEN 1 ELSE 0 END) AS guests,
                    SUM(CASE WHEN json_extract(data,'$.status') IN ('Active','Expired','Hold') THEN 1 ELSE 0 END) AS members
                  FROM fs_docs
                  WHERE ${filterWhere}
                  GROUP BY ${comeFromExpr}
                  HAVING (guests + members) > 0
                  ORDER BY (guests + members) DESC
                  LIMIT 25`
                ).bind(...filterBinds)
              : readDb.prepare(
                  `SELECT
                    COALESCE(NULLIF(come_from, ''), 'Other') AS comeFrom,
                    SUM(CASE WHEN status_lower IN ('lead','new') THEN 1 ELSE 0 END) AS guests,
                    SUM(CASE WHEN status_lower IN ('active','expired','hold') THEN 1 ELSE 0 END) AS members
                  FROM clients_idx
                  WHERE ${idxWhere}
                  GROUP BY COALESCE(NULLIF(come_from, ''), 'Other')
                  HAVING (guests + members) > 0
                  ORDER BY (guests + members) DESC
                  LIMIT 25`
                ).bind(...idxBinds);

            const noCallStmt = search
              ? readDb.prepare(
                  `SELECT
                    doc_id AS id,
                    COALESCE(NULLIF(json_extract(data,'$.leadId'),''), NULLIF(json_extract(data,'$.redgitsId'),''), doc_id) AS code,
                    COALESCE(json_extract(data,'$.name'),'') AS name,
                    COALESCE(json_extract(data,'$.phone'),'') AS phone,
                    ${salesExpr} AS salesName,
                    ${comeFromExpr} AS comeFrom,
                    COALESCE(NULLIF(json_extract(data,'$.advertisingSource'),''), json_extract(data,'$.source'), '') AS source,
                    COALESCE(NULLIF(json_extract(data,'$.createdAt'),''), json_extract(data,'$.startDate'), '') AS createdAt
                  FROM fs_docs
                  WHERE ${filterWhere} AND json_extract(data,'$.status') IN ('Lead','New') AND ${noCallExpr}
                  ORDER BY COALESCE(json_extract(data,'$.createdAt'),'') DESC, rowid DESC
                  LIMIT 25`
                ).bind(...filterBinds)
              : readDb.prepare(
                  `SELECT
                    f.doc_id AS id,
                    COALESCE(NULLIF(c.lead_id,''), NULLIF(c.redgits_id,''), f.doc_id) AS code,
                    c.name AS name,
                    c.phone AS phone,
                    COALESCE(NULLIF(c.sales_rep,''), 'Unassigned') AS salesName,
                    COALESCE(NULLIF(c.come_from,''), 'Other') AS comeFrom,
                    COALESCE(NULLIF(json_extract(f.data,'$.advertisingSource'),''), json_extract(f.data,'$.source'), '') AS source,
                    COALESCE(NULLIF(json_extract(f.data,'$.createdAt'),''), json_extract(f.data,'$.startDate'), '') AS createdAt
                  FROM clients_idx c
                  JOIN fs_docs f ON f.col_path = 'clients' AND f.doc_id = c.doc_id
                  WHERE ${idxWhere} AND c.status_lower IN ('lead','new') AND c.has_last_call = 0
                  ORDER BY c.created_at_iso DESC, c.updated_at DESC
                  LIMIT 25`
                ).bind(...idxBinds);

            const matchingCntStmt = search
              ? readDb.prepare(`SELECT COUNT(*) AS cnt FROM fs_docs WHERE ${guestRowsWhere}`).bind(
                  ...filterBinds
                )
              : readDb.prepare(`SELECT COUNT(*) AS cnt FROM clients_idx WHERE ${idxGuestRowsWhere}`).bind(
                  ...idxBinds
                );

            const guestPageStmt = search
              ? readDb.prepare(
                  `SELECT
                    doc_id AS id,
                    COALESCE(NULLIF(json_extract(data,'$.leadId'),''), NULLIF(json_extract(data,'$.redgitsId'),''), doc_id) AS code,
                    COALESCE(json_extract(data,'$.name'),'') AS name,
                    COALESCE(json_extract(data,'$.phone'),'') AS phone,
                    ${salesExpr} AS salesName,
                    ${comeFromExpr} AS comeFrom,
                    COALESCE(NULLIF(json_extract(data,'$.advertisingSource'),''), json_extract(data,'$.source'), '') AS source,
                    COALESCE(NULLIF(json_extract(data,'$.createdAt'),''), json_extract(data,'$.startDate'), '') AS createdAt,
                    COALESCE(json_extract(data,'$.lastCall.text'),'') AS lastCallText,
                    COALESCE(json_extract(data,'$.lastCall.date'),'') AS lastCallDate,
                    COALESCE(json_extract(data,'$.lastCall.author'),'') AS lastCallAuthor,
                    COALESCE(json_extract(data,'$.lastCall.outcome'),'') AS lastCallOutcome
                  FROM fs_docs
                  WHERE ${guestRowsWhere}
                  ORDER BY COALESCE(json_extract(data,'$.createdAt'),'') DESC, rowid DESC
                  LIMIT ? OFFSET ?`
                ).bind(...filterBinds, pageSize, offset)
              : readDb.prepare(
                  `SELECT
                    f.doc_id AS id,
                    COALESCE(NULLIF(c.lead_id,''), NULLIF(c.redgits_id,''), f.doc_id) AS code,
                    c.name AS name,
                    c.phone AS phone,
                    COALESCE(NULLIF(c.sales_rep,''), 'Unassigned') AS salesName,
                    COALESCE(NULLIF(c.come_from,''), 'Other') AS comeFrom,
                    COALESCE(NULLIF(json_extract(f.data,'$.advertisingSource'),''), json_extract(f.data,'$.source'), '') AS source,
                    COALESCE(NULLIF(json_extract(f.data,'$.createdAt'),''), json_extract(f.data,'$.startDate'), '') AS createdAt,
                    COALESCE(json_extract(f.data,'$.lastCall.text'),'') AS lastCallText,
                    COALESCE(json_extract(f.data,'$.lastCall.date'),'') AS lastCallDate,
                    COALESCE(json_extract(f.data,'$.lastCall.author'),'') AS lastCallAuthor,
                    COALESCE(json_extract(f.data,'$.lastCall.outcome'),'') AS lastCallOutcome
                  FROM clients_idx c
                  JOIN fs_docs f ON f.col_path = 'clients' AND f.doc_id = c.doc_id
                  WHERE ${idxGuestRowsWhere}
                  ORDER BY c.created_at_iso DESC, c.updated_at DESC
                  LIMIT ? OFFSET ?`
                ).bind(...idxBinds, pageSize, offset);

            const batchRes = await readDb.batch([
              readDb.prepare(
                `SELECT
                  COUNT(*) AS totalAccounts,
                  SUM(CASE WHEN status_lower = 'active' THEN 1 ELSE 0 END) AS activeCount,
                  SUM(CASE WHEN status_lower = 'expired' THEN 1 ELSE 0 END) AS expiredCount,
                  SUM(CASE WHEN status_lower = 'hold' THEN 1 ELSE 0 END) AS holdCount,
                  SUM(CASE WHEN status_lower IN ('lead','new') THEN 1 ELSE 0 END) AS leadCount
                FROM clients_idx
                WHERE is_deleted = 0 AND merged_into IS NULL`
              ),
              summaryStmt,
              bySalesStmt,
              byComeFromStmt,
              noCallStmt,
              matchingCntStmt,
              guestPageStmt,
              readDb.prepare(
                `SELECT DISTINCT sales_rep AS val FROM clients_idx WHERE is_deleted = 0 AND merged_into IS NULL AND sales_rep != '' ORDER BY val ASC LIMIT 120`
              ),
              readDb.prepare(
                `SELECT DISTINCT come_from AS val FROM clients_idx WHERE is_deleted = 0 AND merged_into IS NULL AND come_from != '' ORDER BY val ASC LIMIT 40`
              ),
            ]);

            const tRow = (batchRes[0]?.results?.[0] as Record<string, unknown> | undefined) || {};
            const sRow = (batchRes[1]?.results?.[0] as Record<string, unknown> | undefined) || {};
            const stillGuests = Number(sRow.stillGuests || 0);
            const becameMembers = Number(sRow.becameMembers || 0);
            const guestsNoCall = Number(sRow.guestsNoCall || 0);
            const totalInRange = stillGuests + becameMembers;

            const bySalesperson = ((batchRes[2]?.results || []) as Array<Record<string, unknown>>).map(
              (r) => {
                const g = Number(r.guests || 0);
                const m = Number(r.members || 0);
                const tot = g + m;
                return {
                  salesRep: String(r.salesRep || 'Unassigned'),
                  guests: g,
                  members: m,
                  conversionPct: tot > 0 ? Math.round((m / tot) * 100) : 0,
                };
              }
            );

            const byLeadSource = ((batchRes[3]?.results || []) as Array<Record<string, unknown>>).map(
              (r) => {
                const g = Number(r.guests || 0);
                const m = Number(r.members || 0);
                const tot = g + m;
                return {
                  comeFrom: String(r.comeFrom || 'Other'),
                  guests: g,
                  members: m,
                  conversionPct: tot > 0 ? Math.round((m / tot) * 100) : 0,
                };
              }
            );

            const noCallNewest = (batchRes[4]?.results || []) as Array<Record<string, unknown>>;
            const totalMatchingGuests = Number(
              ((batchRes[5]?.results?.[0] as Record<string, unknown> | undefined)?.cnt) || 0
            );
            const rows = (batchRes[6]?.results || []) as Array<Record<string, unknown>>;
            const salesOptions = ((batchRes[7]?.results || []) as Array<{ val?: string }>)
              .map((r) => String(r.val || '').trim())
              .filter(Boolean);
            const comeFromOptions = ((batchRes[8]?.results || []) as Array<{ val?: string }>)
              .map((r) => String(r.val || '').trim())
              .filter(Boolean);

            return {
              dbTotals: {
                totalAccounts: Number(tRow.totalAccounts || 0),
                activeCount: Number(tRow.activeCount || 0),
                expiredCount: Number(tRow.expiredCount || 0),
                holdCount: Number(tRow.holdCount || 0),
                leadCount: Number(tRow.leadCount || 0),
              },
              summary: {
                stillGuests,
                becameMembers,
                conversionPct: totalInRange > 0 ? Math.round((becameMembers / totalInRange) * 100) : 0,
                guestsNoCall,
              },
              bySalesperson,
              byLeadSource,
              noCallNewest,
              rows,
              totalMatchingGuests,
              page,
              pageSize,
              salesOptions,
              comeFromOptions,
            };
          },
          secondaryFn: null,
        });

        const finalGuestsPayload = {
          ...reportRes.value,
          source: reportRes.source,
        };
        setEdgeSummaryCached(guestsCacheKey, finalGuestsPayload);
        return jsonResponse(request, finalGuestsPayload);
      }

      // ── Backend-Scoped Instructor / Coach Portal & Staff Removal Endpoints ──
      // GET /v1/instructor/schedule?range=today|week|next_week
      if (pathname === '/v1/instructor/schedule' && request.method === 'GET') {
        if (!user || !profile || !profile.isStaff) {
          return jsonResponse(request, { error: profile?.isArchived ? 'Account archived' : 'Authentication required' }, profile?.isArchived ? 403 : 401);
        }
        const { range, from, to } = getInstructorDateRange(url.searchParams.get('range'));
        const identity = { uid: user.uid, coachId: profile.coachId };
        const [allSchedules, allBookings] = await Promise.all([
          loadColDocsWorker('classSchedules'),
          loadColDocsWorker('classBookings'),
        ]);
        const bookingsByClass = new Map<string, StoredDoc[]>();
        for (const b of allBookings) {
          const cid = String(b.data?.classId || b.data?.scheduleId || '');
          if (!cid) continue;
          const list = bookingsByClass.get(cid) || [];
          list.push(b);
          bookingsByClass.set(cid, list);
        }
        const sessions = allSchedules
          .filter((docItem) => {
            if (!sessionOwnedByInstructor(docItem.data, identity)) return false;
            const ymd = getSessionYmdCairo(docItem.data);
            if (!ymd) return false;
            return ymd >= from && ymd <= to;
          })
          .map((docItem) => {
            const d = docItem.data;
            const attendees = Array.isArray(d.attendees) ? d.attendees.map(String) : [];
            const checkedIn = new Set(Array.isArray(d.checkedIn) ? d.checkedIn.map(String) : []);
            const noShows = new Set(Array.isArray(d.noShows) ? d.noShows.map(String) : []);
            const clsBookings = (bookingsByClass.get(docItem.id) || []).filter(
              (b) => String(b.data?.status || '').toLowerCase() !== 'cancelled'
            );
            const bookedCount = Math.max(attendees.length, clsBookings.length);
            const win = checkAttendanceWindow(d);
            return {
              id: docItem.id,
              name: String(d.name || 'Class'),
              category: String(d.category || ''),
              date: getSessionYmdCairo(d),
              startTime: String(d.startTime || ''),
              endTime: String(d.endTime || ''),
              branch: String(d.branch || 'Main'),
              room: String(d.room || 'Studio'),
              capacity: Number(d.capacity || 0),
              bookedCount,
              attendedCount: checkedIn.size,
              noShowCount: noShows.size,
              price: Number(d.price || 0),
              classType: Number(d.price || 0) === 0 || String(d.classType || '').toLowerCase() === 'free' ? 'Free' : 'Paid',
              status: String(d.status || 'active'),
              attendanceWindowOpen: win.allowed,
              attendanceWindowReason: win.reason || null,
            };
          })
          .sort((a, b) => String(a.startTime || a.date).localeCompare(String(b.startTime || b.date)));

        return jsonResponse(request, { range, from, to, sessions });
      }

      // GET /v1/instructor/sessions/:sessionId
      const instSessionMatch = pathname.match(/^\/v1\/instructor\/sessions\/([^/]+)$/);
      if (instSessionMatch && request.method === 'GET') {
        if (!user || !profile || !profile.isStaff) {
          return jsonResponse(request, { error: profile?.isArchived ? 'Account archived' : 'Authentication required' }, profile?.isArchived ? 403 : 401);
        }
        const sessionId = decodeURIComponent(instSessionMatch[1]);
        const sessionDoc = await loadSingleDocWorker('classSchedules', sessionId);
        if (!sessionDoc) {
          return jsonResponse(request, { error: 'Session not found' }, 404);
        }
        const identity = { uid: user.uid, coachId: profile.coachId };
        if (!sessionOwnedByInstructor(sessionDoc.data, identity) && !profile.isAdmin) {
          return jsonResponse(request, { error: 'Forbidden: you can only view sessions assigned to you.' }, 403);
        }
        const d = sessionDoc.data;
        const attendees = Array.isArray(d.attendees) ? d.attendees.map(String) : [];
        const checkedInSet = new Set(Array.isArray(d.checkedIn) ? d.checkedIn.map(String) : []);
        const noShowSet = new Set(Array.isArray(d.noShows) ? d.noShows.map(String) : []);
        const allBookings = await loadColDocsWorker('classBookings');
        const clsBookings = allBookings.filter(
          (b) => String(b.data?.classId || b.data?.scheduleId || '') === sessionId
        );

        const rosterIdSet = new Set<string>(attendees);
        for (const b of clsBookings) {
          const mid = String(b.data?.clientId || b.data?.memberId || '');
          if (mid) rosterIdSet.add(mid);
        }

        // Load ONLY client name/phone/packages for members on THIS session roster (no gym-wide list returned!)
        const rosterClients = new Map<string, Record<string, unknown>>();
        if (rosterIdSet.size > 0) {
          const allClients = await loadColDocsWorker('clients');
          for (const c of allClients) {
            const memId = String(c.data?.memberId || '');
            const portalId = String(c.data?.portalUserId || '');
            if (rosterIdSet.has(c.id) || (memId && rosterIdSet.has(memId)) || (portalId && rosterIdSet.has(portalId))) {
              rosterClients.set(c.id, c.data);
              if (memId) rosterClients.set(memId, c.data);
              if (portalId) rosterClients.set(portalId, c.data);
            }
          }
        }

        const sessionPrice = Number(d.price || 0);
        const sessionClassType = sessionPrice === 0 || String(d.classType || '').toLowerCase() === 'free' ? 'Free' : 'Paid';
        const rosterRows = Array.from(rosterIdSet).map((memberKey) => {
          const booking = clsBookings.find(
            (b) => String(b.data?.clientId || b.data?.memberId || '') === memberKey
          );
          const clientData = rosterClients.get(memberKey);
          const bStatusRaw = String(booking?.data?.status || '').toLowerCase();
          let bookingStatus: RosterBookingStatus = 'booked';
          if (bStatusRaw === 'cancelled') bookingStatus = 'cancelled';
          else if (checkedInSet.has(memberKey) || bStatusRaw === 'attended') bookingStatus = 'attended';
          else if (noShowSet.has(memberKey) || bStatusRaw === 'no-show') bookingStatus = 'no-show';

          const hasActivePackage =
            String(clientData?.status || '').toLowerCase() === 'active' ||
            (Array.isArray(clientData?.packages) && clientData!.packages.length > 0);
          const paymentStatus = deriveRosterPaymentStatusWorker({
            sessionPrice,
            classType: sessionClassType,
            bookingPaymentStatus: booking?.data?.paymentStatus ? String(booking.data.paymentStatus) : undefined,
            hasActivePackage,
            amountPaid: Number(booking?.data?.amountPaid || 0),
          });
          return {
            memberId: memberKey,
            bookingId: booking?.id || null,
            name: String(clientData?.name || booking?.data?.memberName || 'Member'),
            phone: String(clientData?.phone || booking?.data?.memberPhone || '—'),
            bookingStatus,
            paymentStatus,
            amountPaid: Number(booking?.data?.amountPaid || (paymentStatus === 'paid' ? sessionPrice : 0)),
          };
        });

        const totals = computeSessionTotalsWorker(rosterRows);
        const win = checkAttendanceWindow(d);
        const sessionCollected = rosterRows
          .filter((r) => r.bookingStatus !== 'cancelled')
          .reduce((s, r) => s + (r.paymentStatus === 'paid' ? Math.max(r.amountPaid, sessionPrice) : r.amountPaid), 0);

        return jsonResponse(request, {
          session: {
            id: sessionDoc.id,
            name: String(d.name || 'Class'),
            category: String(d.category || ''),
            date: getSessionYmdCairo(d),
            startTime: String(d.startTime || ''),
            endTime: String(d.endTime || ''),
            branch: String(d.branch || 'Main'),
            room: String(d.room || 'Studio'),
            capacity: Number(d.capacity || 0),
            price: sessionPrice,
            classType: sessionClassType,
            status: String(d.status || 'active'),
            sessionCollected,
            attendanceWindowOpen: win.allowed,
            attendanceWindowReason: win.reason || null,
            opensAtIso: win.opensAtMs ? new Date(win.opensAtMs).toISOString() : null,
            closesAtIso: win.closesAtMs ? new Date(win.closesAtMs).toISOString() : null,
          },
          totals,
          roster: rosterRows,
        });
      }

      // POST /v1/instructor/sessions/:sessionId/attendance
      const instAttMatch = pathname.match(/^\/v1\/instructor\/sessions\/([^/]+)\/attendance$/);
      if (instAttMatch && request.method === 'POST') {
        if (!user || !profile || !profile.isStaff) {
          return jsonResponse(request, { error: profile?.isArchived ? 'Account archived' : 'Authentication required' }, profile?.isArchived ? 403 : 401);
        }
        const sessionId = decodeURIComponent(instAttMatch[1]);
        const body = (await request.json().catch(() => ({}))) as { memberId?: string; status?: string };
        const memberId = String(body.memberId || '').trim();
        const nextStatus = String(body.status || '').trim() as RosterBookingStatus;
        if (!memberId || !['booked', 'attended', 'no-show'].includes(nextStatus)) {
          return jsonResponse(request, { error: 'Invalid memberId or status' }, 400);
        }
        const sessionDoc = await loadSingleDocWorker('classSchedules', sessionId);
        if (!sessionDoc) return jsonResponse(request, { error: 'Session not found' }, 404);
        const identity = { uid: user.uid, coachId: profile.coachId };
        if (!sessionOwnedByInstructor(sessionDoc.data, identity) && !profile.isAdmin) {
          return jsonResponse(request, { error: 'Forbidden: you can only mark attendance for your own sessions.' }, 403);
        }
        const win = checkAttendanceWindow(sessionDoc.data);
        if (!win.allowed && !profile.isAdmin) {
          return jsonResponse(request, { error: win.reason || 'Outside attendance time window.' }, 403);
        }
        const d = sessionDoc.data;
        const checkedIn = new Set(Array.isArray(d.checkedIn) ? d.checkedIn.map(String) : []);
        const noShows = new Set(Array.isArray(d.noShows) ? d.noShows.map(String) : []);
        if (nextStatus === 'attended') {
          checkedIn.add(memberId);
          noShows.delete(memberId);
        } else if (nextStatus === 'no-show') {
          noShows.add(memberId);
          checkedIn.delete(memberId);
        } else {
          checkedIn.delete(memberId);
          noShows.delete(memberId);
        }
        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        const ops: SecondaryMutationOp[] = [
          {
            type: 'update',
            col: 'classSchedules',
            id: sessionId,
            data: {
              checkedIn: Array.from(checkedIn),
              noShows: Array.from(noShows),
              updatedAt: nowIso,
            },
          },
          {
            type: 'set',
            col: 'auditLogs',
            id: `inst-att-${sessionId}-${nowMs}`,
            data: {
              action: 'UPDATE',
              entityType: 'CLASS_ATTENDANCE',
              entityId: sessionId,
              details: `Instructor marked ${memberId} as ${nextStatus} for ${String(d.name || sessionId)}`,
              userId: user.uid,
              userName: profile.name || user.email || user.uid,
              timestamp: nowIso,
            },
          },
        ];
        if (primaryBackend === 'postgres' && !overlayIndex.cols.classSchedules) {
          await pgApplyMutations(env, activeTenantId, ops, nowMs);
          scheduleD1BurnInMirror(
            ops.map((op) => ({
              type: op.type === 'delete' ? ('delete' as const) : ('upsert' as const),
              col: op.col,
              id: op.id,
              ...(op.data ? { data: op.data } : {}),
            })),
            nowMs
          );
        } else {
          const stmts = ops.map((op) =>
            op.type === 'update'
              ? env.DB.prepare(`UPDATE fs_docs SET data = json_patch(data, ?), updated_at = ? WHERE col_path = ? AND doc_id = ?`).bind(
                  JSON.stringify(op.data),
                  nowMs,
                  op.col,
                  op.id
                )
              : env.DB.prepare(
                  `INSERT INTO fs_docs (col_path, doc_id, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
                   ON CONFLICT(col_path, doc_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`
                ).bind(op.col, op.id, JSON.stringify(op.data), nowMs, nowMs)
          );
          stmts.push(buildBumpMetaStmt(env.DB, 'classSchedules', nowMs));
          stmts.push(buildBumpMetaStmt(env.DB, 'auditLogs', nowMs));
          await env.DB.batch(stmts);
        }
        return jsonResponse(request, { ok: true, sessionId, memberId, status: nextStatus });
      }

      // GET /v1/coach/pt-sessions (Item 3 — signed-in coach's PT sessions with read-only paymentStatus)
      if (pathname === '/v1/coach/pt-sessions' && request.method === 'GET') {
        if (!user || !profile?.isStaff) {
          return jsonResponse(request, { error: 'Staff authentication required' }, !user ? 401 : 403);
        }
        const ident = { uid: user.uid, coachId: profile.coachId, coachDocId: profile.coachDocId, name: profile.name };
        const isStrict = isStrictCoachOrInstructorProfile(profile);
        const [allSessions, allClients] = await Promise.all([
          loadColDocsWorker('sessions'),
          loadColDocsWorker('clients'),
        ]);
        const clientMap = new Map<string, Record<string, unknown>>();
        for (const c of allClients) clientMap.set(c.id, c.data || {});
        const filtered = isStrict ? allSessions.filter((s) => ptSessionOwnedByCoach(s.data, ident)) : allSessions;
        const rows = filtered.map((s) => {
          const d = s.data || {};
          const cid = String(d.clientId || '').trim();
          const cData = cid ? clientMap.get(cid) : undefined;
          const pkgs = Array.isArray(cData?.packages) ? (cData!.packages as Array<Record<string, unknown>>) : [];
          const hasActivePkg = pkgs.some((p) => String(p?.status || '').toLowerCase() === 'active');
          const paymentStatus = deriveRosterPaymentStatusWorker({
            sessionPrice: Number(d.price || 0),
            classType: d.isFreePtSession ? 'Free' : String(d.classType || (d.price ? 'Paid' : 'Free')),
            bookingPaymentStatus: String(d.paymentStatus || ''),
            hasActivePackage: hasActivePkg || Number(cData?.ptSessionsRemaining || cData?.sessionsRemaining || 0) > 0,
            amountPaid: Number(d.amountPaid || 0),
          });
          return {
            id: s.id,
            ...d,
            paymentStatus,
          };
        });
        return jsonResponse(request, { sessions: rows, total: rows.length });
      }

      // GET /v1/coach/clients/:clientId/training-context (Item 6 — read-only, accessible to every coach including covering coach)
      const trainingCtxMatch = pathname.match(/^\/v1\/coach\/clients\/([^/]+)\/training-context$/);
      if (trainingCtxMatch && request.method === 'GET') {
        if (!user || !profile?.isStaff) {
          return jsonResponse(request, { error: 'Staff authentication required' }, !user ? 401 : 403);
        }
        const allowed = profile.isAdmin || profile.isFitnessManager || isInstructorOrCoach(profile.role) || profile.isSgfOwner;
        if (!allowed) {
          return jsonResponse(request, { error: 'Coach or manager access required.' }, 403);
        }
        const targetClientId = decodeURIComponent(trainingCtxMatch[1]).trim();
        const clientDoc = await loadSingleDocWorker('clients', targetClientId);
        if (!clientDoc) return jsonResponse(request, { error: 'Member not found' }, 404);
        const cd = clientDoc.data || {};
        const pkgs = Array.isArray(cd.packages) ? (cd.packages as Array<Record<string, unknown>>) : [];
        const activePtPkg = pkgs.find((p) => String(p?.status || '').toLowerCase() === 'active' && /pt|private|personal/i.test(String(p?.packageName || p?.category || p?.type || '')));
        const activePkg = activePtPkg || pkgs.find((p) => String(p?.status || '').toLowerCase() === 'active');
        const sessionsRemaining = Number(
          cd.ptSessionsRemaining ?? cd.paidPtSessionsRemaining ?? activePtPkg?.sessionsRemaining ?? cd.sessionsRemaining ?? 0
        );

        // Find last check-in from PG attendance_logs (fast indexed lookup) or fallback
        let lastCheckIn: string | null = typeof cd.lastVisit === 'string' ? cd.lastVisit : null;
        if (primaryBackend === 'postgres') {
          try {
            const attRes = await withTenantTx(env, activeTenantId, (tx, t) =>
              tx.query<{ ts: string }>(
                `SELECT date_iso AS ts FROM attendance_logs WHERE tenant_id = $1 AND client_id = $2 ORDER BY date_iso DESC, updated_at DESC LIMIT 1`,
                [t, targetClientId]
              )
            );
            if (attRes.rows[0]?.ts) lastCheckIn = attRes.rows[0].ts;
          } catch { /* fallback to client field */ }
        }

        // Load latest completed workoutLog / clientPerformance entry
        const [wLogs, perfLogs] = await Promise.all([
          loadColDocsWorker('workoutLogs'),
          loadColDocsWorker('clientPerformance'),
        ]);
        const clientWLogs = wLogs
          .filter((w) => String(w.data?.clientId || '') === targetClientId && w.data?.status !== 'in_progress' && !w.id.startsWith('live_'))
          .sort((a, b) => (Date.parse(String(b.data?.completedAt || b.data?.date || '')) || b.updatedAt || 0) - (Date.parse(String(a.data?.completedAt || a.data?.date || '')) || a.updatedAt || 0));
        const clientPerf = perfLogs
          .filter((p) => String(p.data?.clientId || p.data?.memberId || '') === targetClientId)
          .sort((a, b) => (Date.parse(String(b.data?.date || '')) || b.updatedAt || 0) - (Date.parse(String(a.data?.date || '')) || a.updatedAt || 0));

        let lastSession: Record<string, unknown> | null = null;
        if (clientWLogs[0]) {
          const wl = clientWLogs[0].data || {};
          const rawEx = Array.isArray(wl.exercises) ? (wl.exercises as Array<Record<string, unknown>>) : [];
          lastSession = {
            source: 'workoutLogs',
            date: String(wl.date || wl.completedAt || '').slice(0, 10) || null,
            coachName: String(wl.coachName || wl.trainerName || 'Coach'),
            durationMinutes: Number(wl.durationMinutes || 0),
            totalVolumeKg: Number(wl.totalVolumeKg || 0),
            exercises: rawEx.map((ex) => {
              const sets = Array.isArray(ex.sets) ? (ex.sets as Array<Record<string, unknown>>) : [];
              return {
                name: String(ex.name || ex.exerciseName || 'Exercise'),
                setsCount: sets.length || Number(ex.setsCount || ex.targetSets || 0),
                sets: sets.map((st) => ({
                  reps: Number(st.reps ?? st.targetReps ?? 0),
                  weightKg: Number(st.weightKg ?? st.weight ?? 0),
                  rpe: st.rpe != null ? Number(st.rpe) : null,
                })),
              };
            }),
          };
        } else if (clientPerf[0]) {
          const pl = clientPerf[0].data || {};
          const rawEx = Array.isArray(pl.exercises) ? (pl.exercises as Array<Record<string, unknown>>) : [];
          lastSession = {
            source: 'clientPerformance',
            date: String(pl.date || '').slice(0, 10) || null,
            coachName: String(pl.coachName || pl.loggedByName || 'Coach'),
            durationMinutes: Number(pl.durationMinutes || 0),
            totalVolumeKg: Number(pl.totalVolumeKg || 0),
            exercises: rawEx.map((ex) => {
              const sets = Array.isArray(ex.sets) ? (ex.sets as Array<Record<string, unknown>>) : [];
              return {
                name: String(ex.name || ex.exerciseName || 'Exercise'),
                setsCount: sets.length || Number(ex.setsCount || 0),
                sets: sets.map((st) => ({
                  reps: Number(st.reps ?? 0),
                  weightKg: Number(st.weightKg ?? st.weight ?? 0),
                  rpe: st.rpe != null ? Number(st.rpe) : null,
                })),
              };
            }),
          };
        }

        // Intentionally omit phone/email/payment/billing fields (read-only training context only)
        return jsonResponse(request, {
          clientId: clientDoc.id,
          memberId: String(cd.memberId || cd.barcode || ''),
          name: String(cd.name || cd.fullName || 'Member'),
          sessionsRemaining: Number.isFinite(sessionsRemaining) ? sessionsRemaining : 0,
          activePackageName: String(activePkg?.packageName || cd.packageType || 'No active package'),
          lastCheckIn,
          lastSession,
        });
      }

      // GET /v1/sgf/portal?month=YYYY-MM (Items 12 & 12b — server-computed SGF Owner & Coach Portal)
      if (pathname === '/v1/sgf/portal' && request.method === 'GET') {
        if (!user || !profile?.isStaff) {
          return jsonResponse(request, { error: 'Staff authentication required' }, !user ? 401 : 403);
        }
        const canAccessFullSgf = Boolean(profile.isAdmin || profile.isSgfOwner);
        const canAccessCoachSgf = Boolean(profile.isSgfCoach || isInstructorOrCoach(profile.role));
        if (!canAccessFullSgf && !canAccessCoachSgf) {
          return jsonResponse(request, { error: 'SGF Academy access required.' }, 403);
        }
        const monthRaw = (url.searchParams.get('month') || getCairoTodayIso().slice(0, 7)).trim().slice(0, 7);
        const month = /^\d{4}-\d{2}$/.test(monthRaw) ? monthRaw : getCairoTodayIso().slice(0, 7);
        const requestedCoach = (url.searchParams.get('coach') || '').trim();
        const shareRateRaw = Number(url.searchParams.get('shareRate') || String(SGF_DEFAULT_SHARE_RATE));
        const shareRate = Number.isFinite(shareRateRaw) && shareRateRaw > 0 && shareRateRaw <= 1 ? shareRateRaw : SGF_DEFAULT_SHARE_RATE;

        const normCoachKey = (name: string) =>
          name.toLowerCase().replace(/^c\s*\/\s*/i, '').replace(/\(sgf\)/gi, '').replace(/[^a-z0-9]+/g, ' ').trim();

        const selfCoachNorm = normCoachKey(profile.name || '');
        if (!canAccessFullSgf && requestedCoach && normCoachKey(requestedCoach) !== selfCoachNorm) {
          return jsonResponse(request, { error: 'Forbidden: coaches can only view their own SGF account and clients.' }, 403);
        }

        const sgfCacheStorage =
          typeof caches !== 'undefined' && (caches as { default?: Cache }).default
            ? (caches as { default: Cache }).default
            : null;
        const canEdgeCacheSgf =
          primaryBackend === 'postgres' &&
          !overlayIndex.cols.payments &&
          !overlayIndex.cols.sessions &&
          !overlayIndex.cols.users &&
          Boolean(sgfCacheStorage);
        let sgfCacheReq: Request | null = null;
        if (canEdgeCacheSgf && sgfCacheStorage) {
          const sgfCols = ['payments', 'sessions', 'users'] as const;
          const nowVerMs = Date.now();
          const missingCols: string[] = [];
          const resolvedVers: Record<string, number> = {};
          for (const c of sgfCols) {
            const entry = pgColVersionCache.get(`${activeTenantId}|${c}`);
            if (entry && entry.expiresAt > nowVerMs) {
              resolvedVers[c] = entry.version;
            } else {
              missingCols.push(c);
            }
          }
          if (missingCols.length > 0) {
            const verMap = await pgSyncVersions(env, activeTenantId, missingCols);
            for (const c of missingCols) {
              const v = verMap[c] ?? 0;
              resolvedVers[c] = v;
              pgColVersionCache.set(`${activeTenantId}|${c}`, {
                version: v,
                expiresAt: nowVerMs + PG_COL_VERSION_CACHE_TTL_MS,
              });
            }
          }
          const sgfScopeKey = canAccessFullSgf ? 'owner' : `coach-${selfCoachNorm}`;
          const sgfCacheUrl = `https://edge-cache.inzan.internal/v1/sgf/portal/${encodeURIComponent(
            activeTenantId
          )}/p${resolvedVers.payments ?? 0}-s${resolvedVers.sessions ?? 0}-u${
            resolvedVers.users ?? 0
          }/${encodeURIComponent(sgfScopeKey)}/${encodeURIComponent(month)}/${encodeURIComponent(
            String(shareRate)
          )}/${fnv1aHash(requestedCoach.toLowerCase())}`;
          sgfCacheReq = new Request(sgfCacheUrl, { method: 'GET' });
          const edgeHit = await sgfCacheStorage.match(sgfCacheReq);
          if (edgeHit) {
            return new Response(await edgeHit.text(), {
              status: 200,
              headers: {
                ...corsHeaders(request),
                'Content-Type': 'application/json; charset=utf-8',
                'X-Edge-Cache': 'HIT',
              },
            });
          }
        }

        // Load payments for the requested month from PG (fast indexed) or fallback
        let sgfPayments: Array<{
          id: string;
          date: string;
          clientId: string;
          memberId: string;
          clientName: string;
          packageType: string;
          amount: number;
          coachName: string;
          coachId: string;
          discipline: string;
          pendingSettlement: boolean;
        }> = [];

        let excludedDuplicatesCount = 0;
        let excludedDuplicatesRevenue = 0;

        if (primaryBackend === 'postgres') {
          const payRes = await withTenantTx(env, activeTenantId, (tx, t) =>
            tx.query<{
              doc_id: string;
              client_id: string;
              member_id: string;
              client_name: string;
              package_type: string;
              package_category: string;
              amount_paid: string | number;
              amount: string | number;
              date_iso: string;
              coach_name_lower: string;
              data: Record<string, unknown>;
            }>(
              `SELECT doc_id, client_id, member_id, client_name, package_type, package_category, amount_paid, amount, date_iso, coach_name_lower, data
               FROM payments
               WHERE tenant_id = $1 AND NOT is_deleted AND month_prefix = $2
                 AND COALESCE(status_lower, '') NOT IN ('refunded', 'failed')
               ORDER BY date_iso DESC, doc_id`,
              [t, month]
            )
          );
          for (const r of payRes.rows) {
            const d = r.data || {};
            if (!isSgfPackageTextWorker(r.package_type || d.packageType, r.package_category || d.packageCategory || d.academyScope)) continue;
            const amt = Number(r.amount_paid ?? r.amount ?? d.amount ?? 0);
            if (d.excludeFromTotals === true || d.isDuplicate === true) {
              excludedDuplicatesCount += 1;
              excludedDuplicatesRevenue = Math.round((excludedDuplicatesRevenue + amt) * 100) / 100;
              continue;
            }
            const coachName = normalizeSgfInstructorName(d.instructorName || d.coachName || d.instructor || '');
            const discipline = String(d.sgfDiscipline || d.discipline || 'martial_arts').trim();
            sgfPayments.push({
              id: r.doc_id,
              date: String(r.date_iso || '').slice(0, 10),
              clientId: String(r.client_id || d.clientId || ''),
              memberId: String(r.member_id || d.memberId || ''),
              clientName: String(r.client_name || d.client_name || d.clientName || 'Client'),
              packageType: String(r.package_type || d.packageType || ''),
              amount: amt,
              coachName,
              coachId: coachName ? String(d.coachId || d.instructorId || '') : '',
              discipline,
              pendingSettlement: Boolean(d.instructorPendingSettlement),
            });
          }
        } else {
          const allPays = await loadColDocsWorker('payments');
          for (const p of allPays) {
            const d = p.data || {};
            if (d.deleted_at || ['refunded', 'failed'].includes(String(d.status || '').toLowerCase())) continue;
            if (!String(d.date || '').startsWith(month)) continue;
            if (!isSgfPackageTextWorker(d.packageType, d.packageCategory || d.academyScope)) continue;
            const amt = Number(d.amount_paid ?? d.amount ?? 0);
            if (d.excludeFromTotals === true || d.isDuplicate === true) {
              excludedDuplicatesCount += 1;
              excludedDuplicatesRevenue = Math.round((excludedDuplicatesRevenue + amt) * 100) / 100;
              continue;
            }
            const coachName = normalizeSgfInstructorName(d.instructorName || d.coachName || d.instructor || '');
            sgfPayments.push({
              id: p.id,
              date: String(d.date || '').slice(0, 10),
              clientId: String(d.clientId || ''),
              memberId: String(d.memberId || ''),
              clientName: String(d.client_name || d.clientName || 'Client'),
              packageType: String(d.packageType || ''),
              amount: amt,
              coachName,
              coachId: coachName ? String(d.coachId || d.instructorId || '') : '',
              discipline: String(d.sgfDiscipline || d.discipline || 'martial_arts'),
              pendingSettlement: Boolean(d.instructorPendingSettlement),
            });
          }
        }

        // Count delivered SGF sessions in this month
        let sessionsByCoach = new Map<string, number>();
        let totalSessionsDelivered = 0;
        if (primaryBackend === 'postgres') {
          const sRes = await withTenantTx(env, activeTenantId, (tx, t) =>
            tx.query<{ instructor_name: string; attendees: unknown }>(
              `SELECT instructor_name, attendees FROM class_schedules
               WHERE tenant_id = $1 AND left(date_iso, 7) = $2
                 AND (data->>'academyScope' = 'sgf' OR lower(COALESCE(category,'')) LIKE '%sgf%' OR lower(COALESCE(title,'')) LIKE '%mma%' OR lower(COALESCE(title,'')) LIKE '%muay%' OR lower(COALESCE(title,'')) LIKE '%boxing%')`,
              [t, month]
            )
          );
          for (const row of sRes.rows) {
            const att = Array.isArray(row.attendees) ? row.attendees : [];
            const attendedCount = att.filter((a: any) => a && (a.status === 'attended' || a.checkedIn === true)).length;
            if (attendedCount > 0) {
              const ck = normCoachKey(row.instructor_name || '');
              sessionsByCoach.set(ck, (sessionsByCoach.get(ck) || 0) + attendedCount);
              totalSessionsDelivered += attendedCount;
            }
          }
        }

        // Coach scoping if not owner/admin
        if (!canAccessFullSgf) {
          sgfPayments = sgfPayments.filter((p) => {
            if (p.coachId && (p.coachId === user.uid || (profile.coachId && p.coachId === profile.coachId))) return true;
            return normCoachKey(p.coachName) === selfCoachNorm;
          });
        }

        const coachAgg = new Map<string, { coachName: string; coachId: string; discipline: string; revenue: number; clientIds: Set<string>; paymentCount: number; sessionsDelivered: number }>();
        const unassignedRows: typeof sgfPayments = [];
        const clientAgg = new Map<string, { clientId: string; memberId: string; name: string; discipline: string; coachName: string; revenue: number; accountAmount: number; paymentCount: number }>();

        for (const p of sgfPayments) {
          const isUnassigned = !p.coachName;
          const acct = Math.round(p.amount * shareRate * 100) / 100;
          if (isUnassigned) {
            unassignedRows.push(p);
          } else {
            const ck = normCoachKey(p.coachName);
            if (!coachAgg.has(ck)) {
              coachAgg.set(ck, {
                coachName: p.coachName,
                coachId: p.coachId,
                discipline: p.discipline,
                revenue: 0,
                clientIds: new Set(),
                paymentCount: 0,
                sessionsDelivered: sessionsByCoach.get(ck) || 0,
              });
            }
            const ca = coachAgg.get(ck)!;
            ca.revenue = Math.round((ca.revenue + p.amount) * 100) / 100;
            ca.clientIds.add(p.clientId || p.clientName.toLowerCase());
            ca.paymentCount += 1;
          }
          const clKey = `${p.clientId || p.clientName.toLowerCase()}|${normCoachKey(p.coachName || 'unattributed')}`;
          if (!clientAgg.has(clKey)) {
            clientAgg.set(clKey, {
              clientId: p.clientId,
              memberId: p.memberId,
              name: p.clientName,
              discipline: p.discipline,
              coachName: p.coachName || 'Unattributed',
              revenue: 0,
              accountAmount: 0,
              paymentCount: 0,
            });
          }
          const cl = clientAgg.get(clKey)!;
          cl.revenue = Math.round((cl.revenue + p.amount) * 100) / 100;
          cl.accountAmount = Math.round((cl.accountAmount + acct) * 100) / 100;
          cl.paymentCount += 1;
        }

        const coaches = Array.from(coachAgg.values())
          .map((c) => ({
            coachName: c.coachName,
            coachId: c.coachId,
            discipline: c.discipline,
            revenue: c.revenue,
            accountAmount: Math.round(c.revenue * shareRate * 100) / 100,
            clientCount: c.clientIds.size,
            paymentCount: c.paymentCount,
            sessionsDelivered: c.sessionsDelivered,
          }))
          .sort((a, b) => b.revenue - a.revenue);

        const unassignedRevenue = Math.round(unassignedRows.reduce((s, r) => s + r.amount, 0) * 100) / 100;
        const unassignedAccount = Math.round(unassignedRevenue * shareRate * 100) / 100;
        const totalRevenue = Math.round(sgfPayments.reduce((s, r) => s + r.amount, 0) * 100) / 100;
        const monthlyAccount = Math.round(
          (coaches.reduce((s, c) => s + c.accountAmount, 0) + unassignedAccount) * 100
        ) / 100;
        const distinctClients = new Set(sgfPayments.map((p) => p.clientId || p.clientName.toLowerCase())).size;

        const sgfPayload = {
          month,
          shareRate,
          scopedToCoach: !canAccessFullSgf ? profile.name : null,
          totalRevenue,
          monthlyAccount,
          clientsCount: distinctClients,
          sessionsDelivered: totalSessionsDelivered,
          sessionsTracked: totalSessionsDelivered > 0,
          coaches,
          clients: Array.from(clientAgg.values()).sort((a, b) => a.memberId.localeCompare(b.memberId) || a.name.localeCompare(b.name)),
          unassigned: {
            count: unassignedRows.length,
            revenue: unassignedRevenue,
            accountAmount: unassignedAccount,
            rows: unassignedRows,
          },
          unattributed: {
            count: unassignedRows.length,
            revenue: unassignedRevenue,
            accountAmount: unassignedAccount,
            rows: unassignedRows,
          },
          excludedDuplicates: {
            count: excludedDuplicatesCount,
            revenue: excludedDuplicatesRevenue,
          },
          paymentsCount: sgfPayments.length,
        };
        if (canEdgeCacheSgf && sgfCacheStorage && sgfCacheReq) {
          const serialized = JSON.stringify(sgfPayload);
          scheduleBackground(
            sgfCacheStorage.put(
              sgfCacheReq,
              new Response(serialized, {
                status: 200,
                headers: {
                  'Content-Type': 'application/json; charset=utf-8',
                  'Cache-Control': 'public, max-age=180',
                },
              })
            )
          );
          return new Response(serialized, {
            status: 200,
            headers: {
              ...corsHeaders(request),
              'Content-Type': 'application/json; charset=utf-8',
              'X-Edge-Cache': 'MISS',
            },
          });
        }
        return jsonResponse(request, sgfPayload);
      }

      // GET /v1/staff/:userId/history (Admin only)
      const staffHistoryMatch = pathname.match(/^\/v1\/staff\/([^/]+)\/history$/);
      if (staffHistoryMatch && request.method === 'GET') {
        if (!user || !profile?.isAdmin) {
          return jsonResponse(request, { error: 'Admin permission required' }, 403);
        }
        const targetUid = decodeURIComponent(staffHistoryMatch[1]);
        const targetUser = await loadSingleDocWorker('users', targetUid);
        const [attendance, schedules, sessions, payments, auditLogs, clients, tasks] = await Promise.all([
          loadColDocsWorker('attendance'),
          loadColDocsWorker('classSchedules'),
          loadColDocsWorker('sessions'),
          loadColDocsWorker('payments'),
          loadColDocsWorker('auditLogs'),
          loadColDocsWorker('clients'),
          loadColDocsWorker('tasks'),
        ]);
        const targetCoachId = String(targetUser?.data?.coachId || '');
        const matchesUser = (val: unknown) =>
          typeof val === 'string' && (val === targetUid || (targetCoachId && val === targetCoachId));

        let notesCount = 0;
        let assignedClients = 0;
        for (const c of clients) {
          if (matchesUser(c.data?.assignedTo) || matchesUser(c.data?.assignedCoachId)) assignedClients += 1;
          if (Array.isArray(c.data?.comments)) {
            for (const cm of c.data.comments as Array<Record<string, unknown>>) {
              if (matchesUser(cm?.authorId) || matchesUser(cm?.createdBy)) notesCount += 1;
            }
          }
        }
        const counts: StaffHistoryCountsWorker = {
          attendance: attendance.filter((a) => matchesUser(a.data?.markedBy) || matchesUser(a.data?.recordedBy) || matchesUser(a.data?.staffId)).length,
          classSchedules: schedules.filter((s) => matchesUser(s.data?.instructorId)).length,
          sessions: sessions.filter((s) => matchesUser(s.data?.coachId) || matchesUser(s.data?.trainerId) || matchesUser(s.data?.createdBy)).length,
          payments: payments.filter((p) => matchesUser(p.data?.recordedBy) || matchesUser(p.data?.sales_rep_id) || matchesUser(p.data?.createdBy)).length,
          notes: notesCount,
          auditLogs: auditLogs.filter((l) => matchesUser(l.data?.userId)).length,
          assignedClients,
          tasks: tasks.filter((t) => matchesUser(t.data?.assignedTo) || matchesUser(t.data?.createdBy) || matchesUser(t.data?.delegatedBy)).length,
        };
        return jsonResponse(request, buildStaffHistorySummaryWorker(targetUid, targetUser?.data ?? null, counts));
      }

      // POST /v1/staff/:userId/delete (Admin only — strictly blocks if any history exists!)
      const staffDeleteMatch = pathname.match(/^\/v1\/staff\/([^/]+)\/delete$/);
      if (staffDeleteMatch && request.method === 'POST') {
        if (!user || !profile?.isAdmin) {
          return jsonResponse(request, { error: 'Admin permission required' }, 403);
        }
        const targetUid = decodeURIComponent(staffDeleteMatch[1]);
        const targetUser = await loadSingleDocWorker('users', targetUid);
        if (!targetUser) return jsonResponse(request, { error: 'User not found' }, 404);
        const [attendance, schedules, sessions, payments, auditLogs, clients, tasks, userTargets, coaches] = await Promise.all([
          loadColDocsWorker('attendance'),
          loadColDocsWorker('classSchedules'),
          loadColDocsWorker('sessions'),
          loadColDocsWorker('payments'),
          loadColDocsWorker('auditLogs'),
          loadColDocsWorker('clients'),
          loadColDocsWorker('tasks'),
          loadColDocsWorker('userTargets'),
          loadColDocsWorker('coaches'),
        ]);
        const targetCoachId = String(targetUser.data?.coachId || '');
        const matchesUser = (val: unknown) =>
          typeof val === 'string' && (val === targetUid || (targetCoachId && val === targetCoachId));

        let notesCount = 0;
        let assignedClients = 0;
        for (const c of clients) {
          if (matchesUser(c.data?.assignedTo) || matchesUser(c.data?.assignedCoachId)) assignedClients += 1;
          if (Array.isArray(c.data?.comments)) {
            for (const cm of c.data.comments as Array<Record<string, unknown>>) {
              if (matchesUser(cm?.authorId) || matchesUser(cm?.createdBy)) notesCount += 1;
            }
          }
        }
        const summary = buildStaffHistorySummaryWorker(targetUid, targetUser.data, {
          attendance: attendance.filter((a) => matchesUser(a.data?.markedBy) || matchesUser(a.data?.recordedBy) || matchesUser(a.data?.staffId)).length,
          classSchedules: schedules.filter((s) => matchesUser(s.data?.instructorId)).length,
          sessions: sessions.filter((s) => matchesUser(s.data?.coachId) || matchesUser(s.data?.trainerId) || matchesUser(s.data?.createdBy)).length,
          payments: payments.filter((p) => matchesUser(p.data?.recordedBy) || matchesUser(p.data?.sales_rep_id) || matchesUser(p.data?.createdBy)).length,
          notes: notesCount,
          auditLogs: auditLogs.filter((l) => matchesUser(l.data?.userId)).length,
          assignedClients,
          tasks: tasks.filter((t) => matchesUser(t.data?.assignedTo) || matchesUser(t.data?.createdBy) || matchesUser(t.data?.delegatedBy)).length,
        });
        if (!summary.canDelete) {
          return jsonResponse(
            request,
            {
              error: `Cannot delete account with history (${summary.reasons.join(', ')}). Archive it instead.`,
              ...summary,
            },
            409
          );
        }
        const nowMs = Date.now();
        const delOps: SecondaryMutationOp[] = [{ type: 'delete', col: 'users', id: targetUid }];
        for (const ut of userTargets) {
          if (ut.id === targetUid || ut.data?.userId === targetUid) {
            delOps.push({ type: 'delete', col: 'userTargets', id: ut.id });
          }
        }
        for (const ch of coaches) {
          if (ch.data?.userId === targetUid) {
            delOps.push({ type: 'delete', col: 'coaches', id: ch.id });
          }
        }
        if (primaryBackend === 'postgres' && !overlayIndex.cols.users) {
          await pgApplyMutations(env, activeTenantId, delOps, nowMs);
          scheduleD1BurnInMirror(
            delOps.map((op) => ({ type: 'delete' as const, col: op.col, id: op.id })),
            nowMs
          );
        } else {
          const stmts = delOps.map((op) =>
            env.DB.prepare(`DELETE FROM fs_docs WHERE col_path = ? AND doc_id = ?`).bind(op.col, op.id)
          );
          stmts.push(buildBumpMetaStmt(env.DB, 'users', nowMs));
          await env.DB.batch(stmts);
        }
        invalidateStaffProfileCacheForCol('users');
        return jsonResponse(request, { ok: true, deletedId: targetUid, cleanedOrphans: delOps.length - 1 });
      }

      // ─── 4e. Live Visbody-M60 / InBody Integration Endpoints ───
      const loadVisbodyConfig = async (): Promise<VisbodyConfig | null> => {
        let docItem = await loadSingleDocWorker('privateConfig', 'visbody_config');
        // Promote visbody_config from D1 into Hyperdrive Postgres if Postgres doesn't have it yet
        if ((!docItem?.data?.email || !docItem?.data?.password) && primaryBackend === 'postgres') {
          try {
            const d1Cfg = await readD1Doc(env.DB, 'privateConfig', 'visbody_config');
            if (d1Cfg?.data?.email && d1Cfg?.data?.password) {
              const promoteNow = Date.now();
              await pgApplyMutations(
                env,
                activeTenantId,
                [{ type: 'set', col: 'privateConfig', id: 'visbody_config', data: d1Cfg.data }],
                promoteNow
              ).catch((err) => {
                if (!isTransientPgPrimaryError(err)) throw err;
              });
              docItem = {
                id: 'visbody_config',
                data: d1Cfg.data,
                createdAt: d1Cfg.createdAt,
                updatedAt: promoteNow,
              };
            }
          } catch (promoteErr) {
            console.warn('[visbody] D1->Postgres config promotion skipped:', promoteErr);
          }
        }
        const d = (docItem?.data || {}) as Partial<VisbodyConfig>;
        const email = String(d.email || env.VISBODY_EMAIL || '').trim();
        const password = String(d.password || env.VISBODY_PASSWORD || '');
        if (!email || !password) return null;
        return {
          email,
          password,
          storeId: d.storeId ? Number(d.storeId) : undefined,
          storeName: d.storeName ? String(d.storeName) : undefined,
          deviceCount: d.deviceCount !== undefined ? Number(d.deviceCount) : undefined,
          autoSyncEnabled: Boolean(d.autoSyncEnabled),
          lastSyncedAt: d.lastSyncedAt ? String(d.lastSyncedAt) : undefined,
          lastSyncSummary: (d.lastSyncSummary && typeof d.lastSyncSummary === 'object')
            ? (d.lastSyncSummary as Record<string, unknown>)
            : undefined,
        };
      };

      const applyVisbodyOps = async (ops: SecondaryMutationOp[], nowMs: number) => {
        if (ops.length === 0) return;
        if (primaryBackend === 'postgres') {
          for (let i = 0; i < ops.length; i += 200) {
            await pgApplyMutations(env, activeTenantId, ops.slice(i, i + 200), nowMs);
          }
          scheduleD1BurnInMirror(
            ops.map((op) =>
              op.type === 'delete'
                ? { type: 'delete' as const, col: op.col, id: op.id }
                : { type: 'upsert' as const, col: op.col, id: op.id, data: op.data }
            ),
            nowMs
          );
        } else {
          const cols = new Set<string>();
          const stmts: D1PreparedStatement[] = [];
          for (const op of ops) {
            cols.add(op.col);
            if (op.type === 'delete') {
              stmts.push(
                env.DB.prepare(`DELETE FROM fs_docs WHERE col_path = ? AND doc_id = ?`).bind(op.col, op.id)
              );
            } else {
              const jsonData = JSON.stringify(op.data);
              stmts.push(
                env.DB.prepare(
                  `INSERT INTO fs_docs (col_path, doc_id, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
                   ON CONFLICT(col_path, doc_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`
                ).bind(op.col, op.id, jsonData, nowMs, nowMs)
              );
            }
          }
          for (const c of cols) {
            stmts.push(buildBumpMetaStmt(env.DB, c, nowMs));
          }
          for (let i = 0; i < stmts.length; i += 40) {
            await env.DB.batch(stmts.slice(i, i + 40));
          }
        }
      };

      const loadLightweightClientsForVisbody = async (): Promise<MatchableClientRow[]> => {
        // Use fast direct column projection via D1 fs_docs (or pgQueryCollection fallback)
        const rows: MatchableClientRow[] = [];
        try {
          if (primaryBackend === 'postgres') {
            const pgRes = await pgQueryCollection(env, activeTenantId, {
              query: { colPath: 'clients', limit: 15000 },
            });
            for (const c of pgRes.docs) {
              const d = c.data || {};
              if (d.isDeleted || String(d.status || '') === 'Merged') continue;
              rows.push({
                id: c.id,
                name: d.name ? String(d.name) : undefined,
                phone: d.phone ? String(d.phone) : undefined,
                backupPhone: d.backupPhone ? String(d.backupPhone) : undefined,
                email: d.email ? String(d.email) : undefined,
                memberId: d.memberId ? String(d.memberId) : undefined,
                status: d.status ? String(d.status) : undefined,
                visbodyUserId: d.visbodyUserId ? Number(d.visbodyUserId) : undefined,
                visbodyStudentId: d.visbodyStudentId ? Number(d.visbodyStudentId) : undefined,
                data: d,
              });
            }
            return rows;
          }
        } catch {
          // Fall through to D1
        }
        const res = await readDb
          .prepare(`SELECT doc_id, data FROM fs_docs WHERE col_path = 'clients'`)
          .all<{ doc_id: string; data: string }>();
        for (const r of res.results ?? []) {
          try {
            const d = JSON.parse(r.data) as Record<string, unknown>;
            if (d.isDeleted || String(d.status || '') === 'Merged') continue;
            rows.push({
              id: r.doc_id,
              name: d.name ? String(d.name) : undefined,
              phone: d.phone ? String(d.phone) : undefined,
              backupPhone: d.backupPhone ? String(d.backupPhone) : undefined,
              email: d.email ? String(d.email) : undefined,
              memberId: d.memberId ? String(d.memberId) : undefined,
              status: d.status ? String(d.status) : undefined,
              visbodyUserId: d.visbodyUserId ? Number(d.visbodyUserId) : undefined,
              visbodyStudentId: d.visbodyStudentId ? Number(d.visbodyStudentId) : undefined,
              data: d,
            });
          } catch {
            // skip bad row
          }
        }
        return rows;
      };

      // GET /v1/visbody/status (Staff+)
      if (pathname === '/v1/visbody/status' && request.method === 'GET') {
        if (!user || !profile?.isStaff) {
          return jsonResponse(request, { error: 'Staff authentication required' }, user ? 403 : 401);
        }
        const cfg = await loadVisbodyConfig();
        const bodyDocs = await loadColDocsWorker('bodyRecords');
        const visbodyDocs = bodyDocs.filter(
          (d) => d.data?.source === 'visbody' || d.id.startsWith('visbody_')
        );
        const linkedCount = visbodyDocs.filter(
          (d) => Boolean(String(d.data?.memberId || '').trim()) && d.data?.linkStatus !== 'unmatched'
        ).length;
        const unmatchedCount = visbodyDocs.length - linkedCount;

        return jsonResponse(request, {
          ok: true,
          configured: Boolean(cfg),
          email: cfg?.email || null,
          storeId: cfg?.storeId || null,
          storeName: cfg?.storeName || null,
          deviceCount: cfg?.deviceCount ?? null,
          autoSyncEnabled: Boolean(cfg?.autoSyncEnabled),
          lastSyncedAt: cfg?.lastSyncedAt || null,
          lastSyncSummary: cfg?.lastSyncSummary || null,
          totalBodyRecords: bodyDocs.length,
          totalVisbodyScans: visbodyDocs.length,
          linkedCount,
          unmatchedCount,
        });
      }

      // POST /v1/visbody/config (Admin-only)
      if (pathname === '/v1/visbody/config' && request.method === 'POST') {
        if (!user || !profile?.isAdmin) {
          return jsonResponse(request, { error: 'Admin permission required to configure Visbody' }, user ? 403 : 401);
        }
        const body = (await request.json().catch(() => ({}))) as {
          email?: string;
          password?: string;
          autoSyncEnabled?: boolean;
        };
        const existingCfg = await loadVisbodyConfig();
        const email = String(body.email || existingCfg?.email || '').trim();
        const password = String(body.password || existingCfg?.password || '');
        const autoSyncEnabled =
          body.autoSyncEnabled !== undefined ? Boolean(body.autoSyncEnabled) : Boolean(existingCfg?.autoSyncEnabled ?? true);

        if (!email || !password) {
          return jsonResponse(request, { error: 'Visbody email and password are required.' }, 400);
        }

        // Verify credentials live immediately before saving
        let loginRes;
        try {
          loginRes = await visbodyLogin({ email, password });
        } catch (err: any) {
          return jsonResponse(request, { error: err?.message || 'Visbody login verification failed.' }, 400);
        }

        const nowMs = Date.now();
        const storedCfg: Record<string, unknown> = {
          email,
          password,
          storeId: loginRes.storeId,
          storeName: loginRes.storeName,
          deviceCount: loginRes.deviceCount,
          autoSyncEnabled,
          updatedAt: new Date(nowMs).toISOString(),
          updatedBy: profile.email || user.email || user.uid,
          lastSyncedAt: existingCfg?.lastSyncedAt || null,
          lastSyncSummary: existingCfg?.lastSyncSummary || null,
        };
        await applyVisbodyOps(
          [{ type: 'set', col: 'privateConfig', id: 'visbody_config', data: storedCfg }],
          nowMs
        );

        return jsonResponse(request, {
          ok: true,
          email,
          storeId: loginRes.storeId,
          storeName: loginRes.storeName,
          deviceCount: loginRes.deviceCount,
          autoSyncEnabled,
        });
      }

      // POST /v1/visbody/sync (Staff+)
      if (pathname === '/v1/visbody/sync' && request.method === 'POST') {
        if (!user || !profile?.isStaff) {
          return jsonResponse(request, { error: 'Staff authentication required' }, user ? 403 : 401);
        }
        const cfg = await loadVisbodyConfig();
        if (!cfg) {
          return jsonResponse(request, { error: 'Visbody integration is not configured yet. Add credentials in Nutrition → Visbody Sync.' }, 400);
        }
        const body = (await request.json().catch(() => ({}))) as {
          forceRefresh?: boolean;
          limit?: number;
        };
        const forceRefresh = Boolean(body.forceRefresh);
        const batchLimit = Math.max(1, Math.min(40, Number(body.limit) || 25));

        const loginRes = await visbodyLogin(cfg, env.WRITE_OVERLAY);
        const [scanListRes, unboundRes, existingBodyDocs, clients] = await Promise.all([
          fetchVisbodyScanList(loginRes.accessToken, loginRes.storeId, 5),
          fetchVisbodyUnboundReports(loginRes.accessToken, loginRes.storeId),
          loadColDocsWorker('bodyRecords'),
          loadLightweightClientsForVisbody(),
        ]);

        const existingById = new Map(existingBodyDocs.map((d) => [d.id, d.data || {}]));
        const priorByUserId = new Map<number, string>();
        const priorByStudentId = new Map<number, string>();
        for (const docItem of existingBodyDocs) {
          const d = docItem.data || {};
          const mId = String(d.memberId || '').trim();
          if (!mId || d.linkStatus === 'unmatched') continue;
          if (d.visbodyUserId) priorByUserId.set(Number(d.visbodyUserId), mId);
          if (d.visbodyStudentId) priorByStudentId.set(Number(d.visbodyStudentId), mId);
        }

        const scansToFetch: typeof scanListRes.list = [];
        for (const s of scanListRes.list) {
          const docId = `visbody_${s.id}`;
          const existing = existingById.get(docId);
          const alreadyHasMetrics = existing && Number(existing.weight) > 0;
          if (forceRefresh || !alreadyHasMetrics) {
            scansToFetch.push(s);
          }
        }

        const slice = scansToFetch.slice(0, batchLimit);
        const hasMore = scansToFetch.length > slice.length;
        const nowIso = new Date().toISOString();
        const nowMs = Date.now();
        const writeOps: SecondaryMutationOp[] = [];
        const touchedClientIds = new Set<string>();
        const preview: Array<Record<string, unknown>> = [];
        let newlySynced = 0;
        let updated = 0;
        let fetchErrors = 0;

        // Fetch scan biometrics in chunks of 6 to stay fast and safe on Worker subrequests
        for (let i = 0; i < slice.length; i += 6) {
          const chunk = slice.slice(i, i + 6);
          const results = await Promise.all(
            chunk.map(async (scanMeta) => {
              try {
                const dataItems = await fetchVisbodyScanDataItems(loginRes.accessToken, scanMeta.scan_id);
                return { scanMeta, dataItems, err: null };
              } catch (err: any) {
                return { scanMeta, dataItems: null, err };
              }
            })
          );

          for (const item of results) {
            if (!item.dataItems) {
              fetchErrors++;
              continue;
            }
            const docId = `visbody_${item.scanMeta.id}`;
            const existing = existingById.get(docId);
            const existingMemberId = String(existing?.memberId || '').trim();
            let resolvedMemberId = existingMemberId;
            let resolvedStatus: 'linked' | 'unmatched' = existingMemberId && existing?.linkStatus !== 'unmatched' ? 'linked' : 'unmatched';
            let linkedBy = existing?.linkedBy ? String(existing.linkedBy) : undefined;
            let linkedAt = existing?.linkedAt ? String(existing.linkedAt) : undefined;

            if (!resolvedMemberId) {
              const match = matchVisbodyUserToClients(item.scanMeta, clients, {
                byUserId: priorByUserId,
                byStudentId: priorByStudentId,
              });
              if (match.matchedClient) {
                resolvedMemberId = match.matchedClient.id;
                resolvedStatus = 'linked';
                linkedBy = `auto:${match.confidence}`;
                linkedAt = nowIso;
                if (item.scanMeta.user_id) priorByUserId.set(Number(item.scanMeta.user_id), resolvedMemberId);
                if (item.scanMeta.student_id) priorByStudentId.set(Number(item.scanMeta.student_id), resolvedMemberId);
              }
            }

            const mapped = mapVisbodyScanForWorker(item.scanMeta, item.dataItems, {
              memberId: resolvedMemberId,
              linkStatus: resolvedStatus,
              linkedBy,
              linkedAt,
            });
            writeOps.push({ type: 'set', col: 'bodyRecords', id: docId, data: mapped });
            existingById.set(docId, mapped);
            if (resolvedMemberId) touchedClientIds.add(resolvedMemberId);
            if (existing) updated++;
            else newlySynced++;
            if (preview.length < 10) {
              preview.push({
                id: docId,
                visbodyStudentName: mapped.visbodyStudentName,
                date: mapped.date,
                weight: mapped.weight,
                bodyFat: mapped.bodyFat,
                inbodyScore: mapped.inbodyScore,
                memberId: resolvedMemberId || null,
                linkStatus: resolvedStatus,
              });
            }
          }
        }

        // Also try auto-linking previously unmatched scans when a matching client now exists
        for (const docItem of existingBodyDocs) {
          const d = docItem.data || {};
          if (d.source !== 'visbody' && !docItem.id.startsWith('visbody_')) continue;
          const mId = String(d.memberId || '').trim();
          if (mId && d.linkStatus !== 'unmatched') continue;
          const fakeMeta = {
            id: Number(d.visbodyNumericId || 0),
            scan_id: String(d.visbodyScanId || ''),
            scan_time: String(d.date || ''),
            user_id: d.visbodyUserId ? Number(d.visbodyUserId) : null,
            student_id: d.visbodyStudentId ? Number(d.visbodyStudentId) : null,
            student: {
              name: d.visbodyStudentName ? String(d.visbodyStudentName) : null,
              email: d.visbodyStudentEmail ? String(d.visbodyStudentEmail) : null,
              mobile: d.visbodyStudentMobile ? String(d.visbodyStudentMobile) : null,
            },
          };
          const match = matchVisbodyUserToClients(fakeMeta, clients, {
            byUserId: priorByUserId,
            byStudentId: priorByStudentId,
          });
          if (match.matchedClient) {
            const nextDoc = {
              ...d,
              memberId: match.matchedClient.id,
              linkStatus: 'linked',
              linkedBy: `auto:${match.confidence}`,
              linkedAt: nowIso,
            };
            writeOps.push({ type: 'set', col: 'bodyRecords', id: docItem.id, data: nextDoc });
            existingById.set(docItem.id, nextDoc);
            touchedClientIds.add(match.matchedClient.id);
          }
        }

        // Recompute latestInBody summary & visbody IDs for touched clients
        const clientById = new Map(clients.map((c) => [c.id, c]));
        for (const cId of touchedClientIds) {
          const clientRow = clientById.get(cId);
          if (!clientRow) continue;
          const memberRecords = Array.from(existingById.values()).filter(
            (r) => String(r.memberId || '').trim() === cId && r.linkStatus !== 'unmatched'
          );
          const summary = computeLatestInBodySummaryForWorker(memberRecords);
          const latestVisbody = memberRecords
            .filter((r) => r.source === 'visbody' && (r.visbodyUserId || r.visbodyStudentId))
            .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))[0];
          const updatedClient = {
            ...clientRow.data,
            ...(summary ? { latestInBody: summary } : {}),
            ...(latestVisbody?.visbodyUserId ? { visbodyUserId: Number(latestVisbody.visbodyUserId) } : {}),
            ...(latestVisbody?.visbodyStudentId ? { visbodyStudentId: Number(latestVisbody.visbodyStudentId) } : {}),
            visbodyLinkedAt: String(clientRow.data.visbodyLinkedAt || nowIso),
          };
          writeOps.push({ type: 'set', col: 'clients', id: cId, data: updatedClient });
        }

        const allVisbodyAfter = Array.from(existingById.entries())
          .filter(([id, d]) => id.startsWith('visbody_') || d.source === 'visbody')
          .map(([, d]) => d);
        const linkedCount = allVisbodyAfter.filter(
          (d) => Boolean(String(d.memberId || '').trim()) && d.linkStatus !== 'unmatched'
        ).length;
        const unmatchedCount = allVisbodyAfter.length - linkedCount;

        const syncSummary = {
          totalVisbodyScans: scanListRes.total || scanListRes.list.length,
          storedVisbodyScans: allVisbodyAfter.length,
          newlySynced,
          updated,
          linkedCount,
          unmatchedCount,
          unboundQueueCount: unboundRes.total,
          touchedClients: touchedClientIds.size,
          fetchErrors,
          syncedAt: nowIso,
          triggeredBy: profile.name || profile.email || user.uid,
        };

        const existingCfgDoc = await loadSingleDocWorker('privateConfig', 'visbody_config');
        writeOps.push({
          type: 'set',
          col: 'privateConfig',
          id: 'visbody_config',
          data: {
            ...(existingCfgDoc?.data || {}),
            email: cfg.email,
            password: cfg.password,
            storeId: loginRes.storeId,
            storeName: loginRes.storeName,
            deviceCount: loginRes.deviceCount,
            autoSyncEnabled: Boolean(cfg.autoSyncEnabled),
            lastSyncedAt: nowIso,
            lastSyncSummary: syncSummary,
          },
        });

        await applyVisbodyOps(writeOps, nowMs);

        return jsonResponse(request, {
          ok: true,
          ...syncSummary,
          remainingToFetch: Math.max(0, scansToFetch.length - slice.length),
          hasMore,
          syncedRecordsPreview: preview,
        });
      }

      // GET /v1/visbody/unmatched (Staff+)
      if (pathname === '/v1/visbody/unmatched' && request.method === 'GET') {
        if (!user || !profile?.isStaff) {
          return jsonResponse(request, { error: 'Staff authentication required' }, user ? 403 : 401);
        }
        const [bodyDocs, clients, cfg] = await Promise.all([
          loadColDocsWorker('bodyRecords'),
          loadLightweightClientsForVisbody(),
          loadVisbodyConfig(),
        ]);

        const unmatched = bodyDocs
          .filter((d) => {
            const isVis = d.id.startsWith('visbody_') || d.data?.source === 'visbody';
            const linked = Boolean(String(d.data?.memberId || '').trim()) && d.data?.linkStatus !== 'unmatched';
            return isVis && !linked;
          })
          .sort((a, b) => String(b.data?.date || '').localeCompare(String(a.data?.date || '')))
          .map((d) => {
            const meta = {
              student: {
                name: d.data?.visbodyStudentName ? String(d.data.visbodyStudentName) : null,
                email: d.data?.visbodyStudentEmail ? String(d.data.visbodyStudentEmail) : null,
                mobile: d.data?.visbodyStudentMobile ? String(d.data.visbodyStudentMobile) : null,
              },
            };
            return {
              ...d.data,
              id: d.id,
              suggestedClients: getSuggestedClientsForScan(meta, clients, 5),
            };
          });

        let unboundQueue: Array<Record<string, unknown>> = [];
        if (cfg) {
          try {
            const loginRes = await visbodyLogin(cfg, env.WRITE_OVERLAY);
            const uq = await fetchVisbodyUnboundReports(loginRes.accessToken, loginRes.storeId);
            unboundQueue = uq.list.map((s) => ({
              id: s.id,
              scanId: s.scan_id,
              scanTime: s.scan_time,
              deviceName: s.device?.product_name || 'Visbody-M60',
              deviceSn: s.device?.sn || null,
            }));
          } catch {
            unboundQueue = [];
          }
        }

        return jsonResponse(request, {
          ok: true,
          unmatched,
          unboundQueue,
        });
      }

      // POST /v1/visbody/link (Staff+)
      if (pathname === '/v1/visbody/link' && request.method === 'POST') {
        if (!user || !profile?.isStaff) {
          return jsonResponse(request, { error: 'Staff authentication required' }, user ? 403 : 401);
        }
        const body = (await request.json().catch(() => ({}))) as {
          recordId?: string;
          visbodyUserId?: number;
          visbodyStudentId?: number;
          clientId?: string;
          linkAllForVisbodyUser?: boolean;
        };
        const clientId = String(body.clientId || '').trim();
        if (!clientId) {
          return jsonResponse(request, { error: 'clientId is required' }, 400);
        }
        const clientDoc = await loadSingleDocWorker('clients', clientId);
        if (!clientDoc) {
          return jsonResponse(request, { error: 'Target CRM member not found' }, 404);
        }
        const bodyDocs = await loadColDocsWorker('bodyRecords');
        const linkAll = body.linkAllForVisbodyUser !== false;
        const targetRec = body.recordId ? bodyDocs.find((d) => d.id === body.recordId) : null;
        const vUserId = body.visbodyUserId ?? (targetRec?.data?.visbodyUserId ? Number(targetRec.data.visbodyUserId) : undefined);
        const vStudentId = body.visbodyStudentId ?? (targetRec?.data?.visbodyStudentId ? Number(targetRec.data.visbodyStudentId) : undefined);

        const toLink = bodyDocs.filter((d) => {
          if (body.recordId && d.id === body.recordId) return true;
          if (!linkAll) return false;
          if (vUserId && Number(d.data?.visbodyUserId) === Number(vUserId)) return true;
          if (vStudentId && Number(d.data?.visbodyStudentId) === Number(vStudentId)) return true;
          return false;
        });
        if (toLink.length === 0) {
          return jsonResponse(request, { error: 'No matching Visbody scan found to link' }, 404);
        }

        const nowIso = new Date().toISOString();
        const nowMs = Date.now();
        const writeOps: SecondaryMutationOp[] = [];
        const updatedRecordMap = new Map(bodyDocs.map((d) => [d.id, d.data || {}]));

        for (const rec of toLink) {
          const next = {
            ...rec.data,
            memberId: clientId,
            linkStatus: 'linked',
            linkedBy: profile.name || profile.email || user.uid,
            linkedAt: nowIso,
          };
          writeOps.push({ type: 'set', col: 'bodyRecords', id: rec.id, data: next });
          updatedRecordMap.set(rec.id, next);
        }

        const memberRecords = Array.from(updatedRecordMap.values()).filter(
          (r) => String(r.memberId || '').trim() === clientId && r.linkStatus !== 'unmatched'
        );
        const summary = computeLatestInBodySummaryForWorker(memberRecords);
        writeOps.push({
          type: 'set',
          col: 'clients',
          id: clientId,
          data: {
            ...clientDoc.data,
            ...(vUserId ? { visbodyUserId: Number(vUserId) } : {}),
            ...(vStudentId ? { visbodyStudentId: Number(vStudentId) } : {}),
            visbodyLinkedAt: nowIso,
            ...(summary ? { latestInBody: summary } : {}),
          },
        });
        writeOps.push({
          type: 'set',
          col: 'auditLogs',
          id: `visbody_link_${nowMs}_${Math.random().toString(36).slice(2, 7)}`,
          data: {
            action: 'VISBODY_SCAN_LINKED',
            targetId: clientId,
            targetName: clientDoc.data?.name || clientId,
            performedBy: profile.name || profile.email || user.uid,
            details: `Linked ${toLink.length} Visbody scan(s) (${toLink.map((x) => x.id).join(', ')})`,
            timestamp: nowIso,
          },
        });

        await applyVisbodyOps(writeOps, nowMs);
        return jsonResponse(request, {
          ok: true,
          linkedCount: toLink.length,
          clientId,
          latestInBody: summary,
        });
      }

      // POST /v1/visbody/unlink (Staff+)
      if (pathname === '/v1/visbody/unlink' && request.method === 'POST') {
        if (!user || !profile?.isStaff) {
          return jsonResponse(request, { error: 'Staff authentication required' }, user ? 403 : 401);
        }
        const body = (await request.json().catch(() => ({}))) as { recordId?: string };
        const recordId = String(body.recordId || '').trim();
        if (!recordId) {
          return jsonResponse(request, { error: 'recordId is required' }, 400);
        }
        const recDoc = await loadSingleDocWorker('bodyRecords', recordId);
        if (!recDoc) {
          return jsonResponse(request, { error: 'Scan record not found' }, 404);
        }
        const prevMemberId = String(recDoc.data?.memberId || '').trim();
        const nowMs = Date.now();
        const writeOps: SecondaryMutationOp[] = [
          {
            type: 'set',
            col: 'bodyRecords',
            id: recordId,
            data: {
              ...recDoc.data,
              memberId: '',
              linkStatus: 'unmatched',
              linkedBy: null,
              linkedAt: null,
            },
          },
        ];
        if (prevMemberId) {
          const [clientDoc, bodyDocs] = await Promise.all([
            loadSingleDocWorker('clients', prevMemberId),
            loadColDocsWorker('bodyRecords'),
          ]);
          if (clientDoc) {
            const remaining = bodyDocs
              .filter((d) => d.id !== recordId && String(d.data?.memberId || '').trim() === prevMemberId && d.data?.linkStatus !== 'unmatched')
              .map((d) => d.data);
            const summary = computeLatestInBodySummaryForWorker(remaining);
            const nextClient = { ...clientDoc.data };
            if (summary) nextClient.latestInBody = summary;
            else delete nextClient.latestInBody;
            writeOps.push({ type: 'set', col: 'clients', id: prevMemberId, data: nextClient });
          }
        }
        await applyVisbodyOps(writeOps, nowMs);
        return jsonResponse(request, { ok: true, recordId, unlinkedFrom: prevMemberId || null });
      }

      // GET /v1/visbody/scan/:numericId/links (Staff OR owning Member)
      const visLinksMatch = pathname.match(/^\/v1\/visbody\/scan\/(\d+)\/links$/);
      if (visLinksMatch && request.method === 'GET') {
        if (!user) {
          return jsonResponse(request, { error: 'Authentication required' }, 401);
        }
        const numericId = Number(visLinksMatch[1]);
        if (!Number.isFinite(numericId) || numericId <= 0) {
          return jsonResponse(request, { error: 'Invalid numeric scan ID' }, 400);
        }
        if (!profile?.isStaff) {
          const recDoc = await loadSingleDocWorker('bodyRecords', `visbody_${numericId}`);
          const ownerMemberId = String(recDoc?.data?.memberId || '').trim();
          if (!ownerMemberId) {
            return jsonResponse(request, { error: 'Forbidden' }, 403);
          }
          const ownerClient = await loadSingleDocWorker('clients', ownerMemberId);
          const uEmail = String(user.email || '').trim().toLowerCase();
          const cEmail = String(ownerClient?.data?.email || '').trim().toLowerCase();
          const ownsDoc =
            ownerMemberId === user.uid ||
            ownerClient?.data?.authUid === user.uid ||
            ownerClient?.data?.userId === user.uid ||
            (Boolean(uEmail) && Boolean(cEmail) && uEmail === cEmail);
          if (!ownsDoc) {
            return jsonResponse(request, { error: 'You do not have permission to view this scan report.' }, 403);
          }
        }
        const cfg = await loadVisbodyConfig();
        if (!cfg) {
          return jsonResponse(request, { error: 'Visbody integration is not configured.' }, 400);
        }
        const loginRes = await visbodyLogin(cfg, env.WRITE_OVERLAY);
        const links = await fetchVisbodyReportLinks(loginRes.accessToken, numericId);
        return jsonResponse(request, { ok: true, numericId, ...links });
      }

      // 5. Atomic batch write endpoint (for writeBatch & runTransaction)
      if (pathname === '/v1/batch' && request.method === 'POST') {
        if (!user) {
          return jsonResponse(request, { error: 'Authentication required' }, 401);
        }

        const body = (await request.json()) as { ops?: BatchWriteOp[] };
        const ops = Array.isArray(body?.ops) ? body.ops : [];
        if (ops.length === 0) {
          return jsonResponse(request, { ok: true, count: 0 });
        }
        if (ops.length > 500) {
          return jsonResponse(request, { error: 'Batch exceeds maximum 500 operations' }, 400);
        }

        for (const op of ops) {
          const col = normalizePath(op.col || '');
          const id = (op.id || '').trim();
          if (!col || !id) {
            return jsonResponse(request, { error: 'Invalid op: missing col or id' }, 400);
          }
          const perm = canWriteDoc(op.type, col, id, user, profile);
          if (!perm.allowed) {
            return jsonResponse(request, { error: perm.reason || 'Forbidden' }, perm.status);
          }
          // A3: Coaches cannot write payments via batch
          if (isStrictCoachOrInstructorProfile(profile) && col === 'payments') {
            return jsonResponse(request, { error: 'Forbidden: coaches cannot modify payments.' }, 403);
          }
          // A1: Strictly block deleting staff records with history on BOTH Postgres and D1 batch paths
          if (op.type === 'delete' && (col === 'users' || col === 'coaches')) {
            const targetUser = col === 'users' ? await loadSingleDocWorker('users', id) : null;
            if (targetUser) {
              const [attendance, schedules, sessions, payments, auditLogs, clients, tasks] = await Promise.all([
                loadColDocsWorker('attendance'),
                loadColDocsWorker('classSchedules'),
                loadColDocsWorker('sessions'),
                loadColDocsWorker('payments'),
                loadColDocsWorker('auditLogs'),
                loadColDocsWorker('clients'),
                loadColDocsWorker('tasks'),
              ]);
              const targetCoachId = String(targetUser.data?.coachId || '');
              const matchesUser = (val: unknown) =>
                typeof val === 'string' && (val === id || (targetCoachId && val === targetCoachId));
              let notesCount = 0;
              let assignedClients = 0;
              for (const c of clients) {
                if (matchesUser(c.data?.assignedTo) || matchesUser(c.data?.assignedCoachId)) assignedClients += 1;
                if (Array.isArray(c.data?.comments)) {
                  for (const cm of c.data.comments as Array<Record<string, unknown>>) {
                    if (matchesUser(cm?.authorId) || matchesUser(cm?.createdBy)) notesCount += 1;
                  }
                }
              }
              const summary = buildStaffHistorySummaryWorker(id, targetUser.data, {
                attendance: attendance.filter((a) => matchesUser(a.data?.markedBy) || matchesUser(a.data?.recordedBy) || matchesUser(a.data?.staffId)).length,
                classSchedules: schedules.filter((s) => matchesUser(s.data?.instructorId)).length,
                sessions: sessions.filter((s) => matchesUser(s.data?.coachId) || matchesUser(s.data?.trainerId) || matchesUser(s.data?.createdBy)).length,
                payments: payments.filter((p) => matchesUser(p.data?.recordedBy) || matchesUser(p.data?.sales_rep_id) || matchesUser(p.data?.createdBy)).length,
                notes: notesCount,
                auditLogs: auditLogs.filter((l) => matchesUser(l.data?.userId)).length,
                assignedClients,
                tasks: tasks.filter((t) => matchesUser(t.data?.assignedTo) || matchesUser(t.data?.createdBy) || matchesUser(t.data?.delegatedBy)).length,
              });
              if (!summary.canDelete) {
                return jsonResponse(
                  request,
                  {
                    error: `Cannot delete staff account via batch (${summary.reasons.join(', ')}). Archive it instead.`,
                    reasons: summary.reasons,
                    counts: summary.counts,
                  },
                  409
                );
              }
            }
          }
        }

        if (primaryBackend === 'postgres') {
          const pgNowMs = Date.now();
          const pgOps: SecondaryMutationOp[] = ops.map((op) => ({
            type: op.type,
            col: normalizePath(op.col),
            id: op.id.trim(),
            data: op.data,
          }));
          try {
            const pgBatchRes = await pgApplyMutations(env, activeTenantId, pgOps, pgNowMs, {
              beforeApply: ({ op, existing, nextData: candData }) => {
                // A3: Strict coach ownership enforcement inside batch
                if (isStrictCoachOrInstructorProfile(profile)) {
                  const coachIdent = { uid: user!.uid, coachId: profile?.coachId, coachDocId: profile?.coachDocId, name: profile?.name };
                  if (op.col === 'sessions' && existing?.data && !ptSessionOwnedByCoach(existing.data, coachIdent)) {
                    return { allowed: false, status: 403, reason: "Forbidden: cannot modify another coach's session." };
                  }
                  if (op.col === 'classSchedules' && existing?.data && !sessionOwnedByInstructor(existing.data, { uid: user!.uid, coachId: profile?.coachId })) {
                    return { allowed: false, status: 403, reason: "Forbidden: cannot modify another instructor's class schedule." };
                  }
                  if (op.col === 'clients' && existing?.data && !clientOnCoachRoster(existing.data, coachIdent, undefined, op.id)) {
                    return { allowed: false, status: 403, reason: "Forbidden: client is not on your roster." };
                  }
                }
                // A8: Strict sales rep ownership enforcement inside batch
                if ((op.col === 'clients' || op.col === 'payments') && isWorkerStrictlyScopedSalesRep(profile) && existing?.data) {
                  if (!isRecordOwnedBySalesIdentities(existing.data, buildSalesScopeIdentitiesWorker(profile!))) {
                    return { allowed: false, status: 403, reason: "Forbidden: cannot modify another sales rep's record." };
                  }
                }
                // A11: Require instructor on new SGF enrollment or SGF payment/class inside batch
                if (op.col === 'clients' && op.type !== 'delete') {
                  const enrollCheck = validateSgfEnrollmentOnClientWorker(existing?.data ?? null, candData, {
                    allowPendingSettlement: Boolean(profile?.isAdmin || profile?.isSgfOwner),
                  });
                  if (!enrollCheck.allowed) {
                    return { allowed: false, status: enrollCheck.status || 400, reason: enrollCheck.reason || 'Instructor required for SGF enrollment.' };
                  }
                }
                if ((op.col === 'payments' || op.col === 'classSchedules') && op.type === 'set') {
                  const sgfCheck = validateSgfInstructorRequiredWorker(op.col, candData, {
                    allowPendingSettlement: Boolean(profile?.isAdmin || profile?.isSgfOwner),
                  });
                  if (!sgfCheck.allowed) {
                    return { allowed: false, status: sgfCheck.status || 400, reason: sgfCheck.reason || 'Instructor required for SGF record.' };
                  }
                }
                if (op.col !== 'payments' || profile?.isAdmin) return { allowed: true };
                return validatePaymentMutation({
                  op: op.type,
                  existingData: existing?.data ?? null,
                  existingCreatedAt: existing?.createdAt,
                  nextData: candData,
                  isAdmin: false,
                  nowMs: pgNowMs,
                });
              },
            });
            if (pgBatchRes.notFoundError) {
              return jsonResponse(
                request,
                { error: pgBatchRes.notFoundError, code: 'not-found' },
                404
              );
            }
            if (pgBatchRes.validationError) {
              return jsonResponse(
                request,
                { error: pgBatchRes.validationError.reason },
                pgBatchRes.validationError.status
              );
            }
            const touchedColsPg = new Set<string>(pgOps.map((o) => o.col));
            if (Array.from(touchedColsPg).some((c) => Boolean(overlayIndex.cols[c]))) {
              await clearSyncedKeysFromShardedOverlay(
                env.WRITE_OVERLAY,
                overlayIndex,
                pgOps.map((o) => ({ col: o.col, id: o.id }))
              );
            }
            for (const c of touchedColsPg) invalidateStaffProfileCacheForCol(c);
            scheduleD1BurnInMirror(
              pgBatchRes.results.map((r) =>
                r.data === null
                  ? { type: 'delete', col: r.col, id: r.id }
                  : { type: 'upsert', col: r.col, id: r.id, data: r.data }
              ),
              pgNowMs
            );
            return jsonResponse(request, {
              ok: true,
              count: pgOps.length,
              updatedAt: pgNowMs,
              source: 'postgres',
            });
          } catch (pgErr) {
            if (!isTransientPgPrimaryError(pgErr)) throw pgErr;
          }
        }

        // Pre-fetch any existing docs needed for merge/update using batched IN queries (+ Neon failover)
        const docCache = new Map<string, { data: Record<string, unknown>; createdAt: number } | null>();
        const needIdsByCol = new Map<string, Set<string>>();
        for (const op of ops) {
          const col = normalizePath(op.col);
          const id = op.id.trim();
          if (op.type === 'merge' || op.type === 'update' || (col === 'payments' && !profile?.isAdmin)) {
            let set = needIdsByCol.get(col);
            if (!set) {
              set = new Set();
              needIdsByCol.set(col, set);
            }
            set.add(id);
            docCache.set(`${col}\u0000${id}`, null);
          }
        }

        for (const [col, idSet] of needIdsByCol.entries()) {
          const remainingIds: string[] = [];
          for (const id of idSet) {
            const ov = await getOverlayDoc(env.WRITE_OVERLAY, overlayIndex, col, id);
            if (ov === 'deleted') {
              docCache.set(`${col}\u0000${id}`, null);
            } else if (ov) {
              docCache.set(`${col}\u0000${id}`, { data: ov.data, createdAt: ov.createdAt });
            } else {
              remainingIds.push(id);
            }
          }
          if (remainingIds.length > 0) {
            const batchRead = await executeReadWithFailover({
              breaker: circuitBreaker,
              label: `batch readMany ${col}`,
              primaryFn: () => readManyD1Docs(readDb, col, remainingIds),
              secondaryFn: secondary
                ? async () => {
                    const secMap = await secondary.getManyDocs(col, remainingIds);
                    const out = new Map<string, { data: Record<string, unknown>; createdAt: number }>();
                    for (const [docId, doc] of secMap.entries()) {
                      out.set(docId, { data: doc.data, createdAt: doc.createdAt ?? Date.now() });
                    }
                    return out;
                  }
                : null,
            });
            for (const [docId, entry] of batchRead.value.entries()) {
              docCache.set(`${col}\u0000${docId}`, entry);
            }
          }
        }

        const nowMs = Date.now();
        const stmts: D1PreparedStatement[] = [];
        const touchedCols = new Set<string>();
        const clientFtsOps: Array<{ type: 'upsert' | 'delete'; id: string; data?: Record<string, unknown> }> = [];
        const projectionOps: ProjectionWriteOp[] = [];
        const normalizedOps: SecondaryMutationOp[] = ops.map((op) => ({
          type: op.type,
          col: normalizePath(op.col),
          id: op.id.trim(),
          data: op.data,
        }));

        for (const op of normalizedOps) {
          const { col, id } = op;
          const key = `${col}\u0000${id}`;
          touchedCols.add(col);

          if (op.type === 'delete') {
            if (col === 'users' || col === 'coaches') {
              const targetUser = col === 'users' ? (docCache.get(key) ?? (await loadSingleDocWorker('users', id))) : null;
              if (targetUser) {
                const summary = buildStaffHistorySummaryWorker(id, targetUser.data, {
                  attendance: 0, classSchedules: 0, sessions: 0, payments: 0, notes: 0, auditLogs: 0, assignedClients: 0, tasks: 0,
                });
                if (!summary.canDelete) {
                  return jsonResponse(
                    request,
                    { error: `Cannot delete staff account via batch (${summary.reasons.join(', ')}). Use /v1/staff/:id/delete or Archive instead.` },
                    409
                  );
                }
              }
            }
            if (col === 'payments' && !profile?.isAdmin) {
              const existingDel = docCache.get(key) ?? null;
              const guard = validatePaymentMutation({
                op: 'delete',
                existingData: existingDel?.data ?? null,
                existingCreatedAt: existingDel?.createdAt,
                nextData: {},
                isAdmin: false,
                nowMs,
              });
              if (!guard.allowed) {
                return jsonResponse(request, { error: guard.reason || 'Payment delete blocked' }, guard.status);
              }
            }
            docCache.set(key, null);
            if (col === 'clients') {
              clientFtsOps.push({ type: 'delete', id });
            }
            if (isProjectionTrackedCol(col)) {
              projectionOps.push({ type: 'delete', col, id });
            }
            stmts.push(
              readDb.prepare(`DELETE FROM fs_docs WHERE col_path = ? AND doc_id = ?`).bind(col, id)
            );
            continue;
          }

          if (op.type === 'update') {
            const existing = docCache.get(key) ?? null;
            if (!existing) {
              return jsonResponse(
                request,
                { error: `No document to update in batch: ${col}/${id}`, code: 'not-found' },
                404
              );
            }
            const nextData = applyFieldOps(existing.data, op.data ?? {}, 'update', nowMs);
            if (col === 'payments') {
              const guard = validatePaymentMutation({
                op: 'update',
                existingData: existing.data,
                existingCreatedAt: existing.createdAt,
                nextData,
                isAdmin: Boolean(profile?.isAdmin),
                nowMs,
              });
              if (!guard.allowed) {
                return jsonResponse(request, { error: guard.reason || 'Payment update blocked' }, guard.status);
              }
            }
            docCache.set(key, { data: nextData, createdAt: existing.createdAt });
            if (col === 'clients') {
              clientFtsOps.push({ type: 'upsert', id, data: nextData });
            }
            if (isProjectionTrackedCol(col)) {
              projectionOps.push({ type: 'upsert', col, id, data: nextData, updatedAt: nowMs });
            }
            stmts.push(
              readDb.prepare(
                `INSERT INTO fs_docs (col_path, doc_id, data, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?)
                 ON CONFLICT(col_path, doc_id) DO UPDATE SET
                   data = excluded.data,
                   updated_at = excluded.updated_at`
              ).bind(col, id, JSON.stringify(nextData), existing.createdAt, nowMs)
            );
            continue;
          }

          const existing = docCache.get(key) ?? null;
          const nextData = applyFieldOps(
            op.type === 'merge' && existing ? existing.data : null,
            op.data ?? {},
            op.type,
            nowMs
          );
          if (col === 'payments') {
            const guard = validatePaymentMutation({
              op: op.type,
              existingData: existing?.data ?? null,
              existingCreatedAt: existing?.createdAt,
              nextData,
              isAdmin: Boolean(profile?.isAdmin),
              nowMs,
            });
            if (!guard.allowed) {
              return jsonResponse(request, { error: guard.reason || 'Payment write blocked' }, guard.status);
            }
          }
          const createdAt = existing?.createdAt ?? nowMs;
          docCache.set(key, { data: nextData, createdAt });
          if (col === 'clients') {
            clientFtsOps.push({ type: 'upsert', id, data: nextData });
          }
          if (isProjectionTrackedCol(col)) {
            projectionOps.push({ type: 'upsert', col, id, data: nextData, updatedAt: nowMs });
          }
          stmts.push(
            readDb.prepare(
              `INSERT INTO fs_docs (col_path, doc_id, data, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?)
               ON CONFLICT(col_path, doc_id) DO UPDATE SET
                 data = excluded.data,
                 updated_at = excluded.updated_at`
            ).bind(col, id, JSON.stringify(nextData), createdAt, nowMs)
          );
        }

        for (const col of touchedCols) {
          stmts.push(buildBumpMetaStmt(readDb, col, nowMs));
        }
        if (projectionOps.length > 0) {
          stmts.push(...buildSyncProjectionStmts(readDb, projectionOps));
        }

        const hasOverlayForTouched = Array.from(touchedCols).some((c) => Boolean(overlayIndex.cols[c]));

        try {
          const writeRes = await executeWriteWithFailover({
            breaker: circuitBreaker,
            label: `POST /v1/batch (${normalizedOps.length} ops)`,
            primaryFn: async () => {
              if (stmts.length <= 80) {
                await readDb.batch(stmts);
              } else {
                for (let i = 0; i < stmts.length; i += 80) {
                  await readDb.batch(stmts.slice(i, i + 80));
                }
              }
              if (hasOverlayForTouched) {
                await clearSyncedKeysFromShardedOverlay(
                  env.WRITE_OVERLAY,
                  overlayIndex,
                  normalizedOps.map((op) => ({ col: op.col, id: op.id }))
                );
              }
              for (const col of touchedCols) {
                invalidateStaffProfileCacheForCol(col);
              }
              return true;
            },
            secondaryFn: secondary
              ? async () => {
                  const res = await secondary.applyOps(normalizedOps, nowMs);
                  if (res.notFoundError) {
                    const err = new Error(res.notFoundError) as Error & { status?: number };
                    err.status = 404;
                    throw err;
                  }
                  return true;
                }
              : null,
            nowMs,
          });

          if (writeRes.source === 'primary') {
            if (clientFtsOps.length > 0) {
              scheduleBackground(syncClientFtsBestEffort(env.DB, clientFtsOps));
            }
            if (secondary) {
              scheduleBackground(mirrorOpsToSecondary(secondary, normalizedOps, nowMs));
            }
          } else if (writeRes.source === 'secondary') {
            await mirrorSecondaryWriteToOverlay(
              env.WRITE_OVERLAY,
              secondary,
              env.DB,
              normalizedOps as OverlayMutationOp[],
              nowMs,
              'BATCH'
            );
          }

          return jsonResponse(request, {
            ok: true,
            count: normalizedOps.length,
            updatedAt: nowMs,
            ...(writeRes.failoverUsed ? { secondaryFallback: true } : {}),
          });
        } catch (writeErr) {
          if (writeErr instanceof Error && writeErr.message.includes('No document to update')) {
            return jsonResponse(request, { error: writeErr.message, code: 'not-found' }, 404);
          }
          if (!env.WRITE_OVERLAY) {
            throw writeErr;
          }
          const applied = await applyOverlayOps(
            env.WRITE_OVERLAY,
            normalizedOps as OverlayMutationOp[],
            (c, ids) => readManyD1Docs(env.DB, c, ids).catch(() => new Map()),
            nowMs
          );
          if (applied.notFoundError) {
            return jsonResponse(request, { error: applied.notFoundError, code: 'not-found' }, 404);
          }
          return jsonResponse(request, {
            ok: true,
            count: normalizedOps.length,
            updatedAt: nowMs,
            overlayFallback: true,
          });
        }
      }

      // ─── 4f. Admin Bulk Coach Assignment (Hyperdrive Postgres + D1 mirror) ───
      if (pathname === '/v1/admin/bulk-assign-coaches' && request.method === 'POST') {
        if (!user || !profile?.isAdmin) {
          return jsonResponse(request, { error: 'Admin permission required' }, user ? 403 : 401);
        }
        const body = (await request.json().catch(() => ({}))) as {
          assignments?: CoachAssignmentInput[];
          dryRun?: boolean;
        };
        const assignments = Array.isArray(body.assignments) ? body.assignments : [];
        const dryRun = Boolean(body.dryRun);
        if (assignments.length === 0) {
          return jsonResponse(request, { error: 'assignments array is required' }, 400);
        }

        const allClients = await loadColDocsWorker('clients');
        const clientById = new Map(allClients.map((c) => [c.id, c]));
        const workingDataById = new Map<string, Record<string, unknown>>(
          allClients.map((c) => [c.id, c.data || {}])
        );

        const perCoach: Record<string, { total: number; updated: number; alreadyAssigned: number }> = {};
        const unmatched: Array<{ memberId?: string; name: string; phone?: string; coachName: string }> = [];
        const updatedOps: Array<{ id: string; data: Record<string, unknown> }> = [];
        const updatedSample: Array<{ id: string; memberId?: string; name: string; from: string; to: string; matchedBy: string }> = [];
        const transfers: Array<{ id: string; memberId?: string; name: string; from: string; to: string }> = [];

        let matchedCount = 0;
        let updatedCount = 0;
        let alreadyAssignedCount = 0;

        for (const item of assignments) {
          const coachName = String(item?.coachName || '').trim();
          const coachUserId = String(item?.coachUserId || '').trim();
          if (!coachName || !coachUserId || !item?.name) continue;

          if (!perCoach[coachName]) {
            perCoach[coachName] = { total: 0, updated: 0, alreadyAssigned: 0 };
          }
          const matchRes = matchClientForCoachAssignment(item, allClients);
          if (!matchRes.client) {
            unmatched.push({
              memberId: item.memberId,
              name: item.name,
              phone: item.phone,
              coachName,
            });
            continue;
          }

          matchedCount += 1;
          perCoach[coachName].total += 1;
          const cid = matchRes.client.id;
          const currentData = workingDataById.get(cid) || clientById.get(cid)?.data || {};
          const patchRes = buildCoachAssignmentPatch(currentData, {
            coachName,
            coachUserId,
            coachDocId: item.coachDocId,
            coachCustomId: item.coachCustomId,
          });

          if (!patchRes.changed) {
            alreadyAssignedCount += 1;
            perCoach[coachName].alreadyAssigned += 1;
            continue;
          }

          workingDataById.set(cid, patchRes.nextData);
          updatedCount += 1;
          perCoach[coachName].updated += 1;
          updatedOps.push({ id: cid, data: patchRes.nextData });

          if (patchRes.previousCoachName && patchRes.previousCoachName.toLowerCase() !== coachName.toLowerCase()) {
            transfers.push({
              id: cid,
              memberId: String(currentData.memberId || ''),
              name: String(currentData.name || item.name),
              from: patchRes.previousCoachName,
              to: coachName,
            });
          }
          if (updatedSample.length < 30) {
            updatedSample.push({
              id: cid,
              memberId: String(currentData.memberId || ''),
              name: String(currentData.name || item.name),
              from: patchRes.previousCoachName || '(unassigned)',
              to: coachName,
              matchedBy: matchRes.matchedBy || 'unknown',
            });
          }
        }

        if (!dryRun && updatedOps.length > 0) {
          const nowMs = Date.now();
          // Deduplicate in case the same client doc was touched twice
          const finalById = new Map<string, Record<string, unknown>>();
          for (const op of updatedOps) {
            finalById.set(op.id, op.data);
          }
          const dedupedOps = Array.from(finalById.entries()).map(([id, data]) => ({
            type: 'set' as const,
            col: 'clients',
            id,
            data,
          }));

          if (primaryBackend === 'postgres') {
            for (let i = 0; i < dedupedOps.length; i += 80) {
              await pgApplyMutations(env, activeTenantId, dedupedOps.slice(i, i + 80), nowMs);
            }
          }

          const d1Stmts: D1PreparedStatement[] = dedupedOps.map((op) =>
            env.DB.prepare(
              `INSERT INTO fs_docs (col_path, doc_id, data, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?)
               ON CONFLICT(col_path, doc_id) DO UPDATE SET
                 data = excluded.data,
                 updated_at = excluded.updated_at`
            ).bind('clients', op.id, JSON.stringify(op.data), nowMs, nowMs)
          );
          d1Stmts.push(buildBumpMetaStmt(env.DB, 'clients', nowMs));
          for (let i = 0; i < d1Stmts.length; i += 40) {
            await env.DB.batch(d1Stmts.slice(i, i + 40));
          }
          invalidateStaffProfileCacheForCol('clients');
        }

        return jsonResponse(request, {
          ok: true,
          dryRun,
          totalInput: assignments.length,
          matchedCount,
          updatedCount,
          alreadyAssignedCount,
          unmatchedCount: unmatched.length,
          perCoach,
          transfers,
          unmatched,
          updatedSample,
        });
      }

      return jsonResponse(request, { error: 'Not found' }, 404);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Internal server error';
      return jsonResponse(request, { error: message }, 500);
    }
  },

  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const secondary = createSecondaryStore(env);
    const runTask = async () => {
      // 1. Always flush any KV write-overlay buffer back into D1 first
      if (env.WRITE_OVERLAY) {
        try {
          await flushAllOverlayToD1(env.WRITE_OVERLAY, env.DB, buildBumpMetaStmt);
        } catch (err) {
          console.warn('[cron] KV overlay flush error:', err);
        }
      }

      // 2. Every 15 min: delta-only RedGITS leads/expired sync (:15/:45) and fast full-club sync (:00/:30)
      if (controller.cron === '*/15 * * * *' || controller.cron === '*/30 * * * *') {
        try {
          const curStatus = await readD1Doc(env.DB, 'settings', 'redgits_sync_status').catch(() => null);
          const statusData = curStatus?.data as Record<string, unknown> | undefined;
          const alreadyRunning =
            statusData?.status === 'running' &&
            statusData?.startedAt &&
            Date.now() - Date.parse(String(statusData.startedAt)) < 90_000;

          if (!alreadyRunning) {
            const scheduledMin = new Date(controller.scheduledTime || Date.now()).getUTCMinutes();
            const cronMode: 'fast' | 'leads' = scheduledMin % 30 === 0 ? 'fast' : 'leads';
            const result = await runWorkerRedgitsDiffSync({
              db: env.DB,
              secondary,
              mode: cronMode,
              caller: {
                email: 'cron@inzanathletics.com',
                name: 'Automated Cron Sync',
              },
            });
            if (result.secondaryOps.length > 0) {
              if (resolvePrimaryBackend(env) === 'postgres') {
                const nowCronMs = Date.now();
                for (let i = 0; i < result.secondaryOps.length; i += 250) {
                  await pgApplyMutations(
                    env,
                    'inzanathletics',
                    result.secondaryOps.slice(i, i + 250),
                    nowCronMs
                  ).catch(() => {});
                }
                const syncDoc = await readD1Doc(env.DB, 'settings', 'redgits_sync_status').catch(() => null);
                if (syncDoc?.data) {
                  await pgApplyMutations(
                    env,
                    'inzanathletics',
                    [{ type: 'set', col: 'settings', id: 'redgits_sync_status', data: syncDoc.data }],
                    nowCronMs
                  ).catch(() => {});
                }
                for (const col of ['clients', 'payments', 'attendance', 'packages', 'guestInvites', 'users', 'coaches', 'settings']) {
                  invalidateStaffProfileCacheForCol(col);
                }
              } else if (secondary) {
                await mirrorOpsToSecondary(secondary, result.secondaryOps, Date.now()).catch(() => {});
              }
            }
          }
        } catch (err) {
          console.warn('[cron] Automated RedGITS diff sync warning:', err);
        }
      }

      // 3. Nightly at 02:00 UTC (04:00 Cairo): expire overdue packages & auto-resume ended freezes
      if (controller.cron === '0 2 * * *') {
        try {
          await runExpirySweepAndPersist(env, secondary);
        } catch (err) {
          console.warn('[cron] Nightly expiry sweep warning:', err);
        }
      }

      // 4. Incremental Visbody-M60 scan sync (only when configured & autoSyncEnabled)
      try {
        const primaryCron = resolvePrimaryBackend(env);
        let cfgDoc =
          primaryCron === 'postgres'
            ? await pgGetDoc(env, 'inzanathletics', 'privateConfig', 'visbody_config').catch(() => null)
            : await readD1Doc(env.DB, 'privateConfig', 'visbody_config').catch(() => null);
        if ((!cfgDoc?.data?.email || !cfgDoc?.data?.password) && primaryCron === 'postgres') {
          const d1Cfg = await readD1Doc(env.DB, 'privateConfig', 'visbody_config').catch(() => null);
          if (d1Cfg?.data?.email && d1Cfg?.data?.password) {
            await pgApplyMutations(
              env,
              'inzanathletics',
              [{ type: 'set', col: 'privateConfig', id: 'visbody_config', data: d1Cfg.data }],
              Date.now()
            ).catch(() => null);
            cfgDoc = d1Cfg;
          }
        }
        const cfgData = (cfgDoc?.data || {}) as Partial<VisbodyConfig>;
        if (cfgData.autoSyncEnabled && cfgData.email && cfgData.password) {
          const loginRes = await visbodyLogin(
            { email: cfgData.email, password: cfgData.password },
            env.WRITE_OVERLAY
          );
          const scanListRes = await fetchVisbodyScanList(loginRes.accessToken, loginRes.storeId, 2);
          const existingBodyDocs =
            primaryCron === 'postgres'
              ? (await pgQueryCollection(env, 'inzanathletics', { query: { colPath: 'bodyRecords', limit: 2000 } }).catch(() => ({ docs: [] as StoredDoc[] }))).docs
              : [];
          const existingIds = new Set(
            existingBodyDocs.filter((d) => Number(d.data?.weight) > 0).map((d) => d.id)
          );
          const pending = scanListRes.list.filter((s) => !existingIds.has(`visbody_${s.id}`)).slice(0, 40);
          if (pending.length > 0 && primaryCron === 'postgres') {
            const clientDocs = (await pgQueryCollection(env, 'inzanathletics', { query: { colPath: 'clients', limit: 15000 } }).catch(() => ({ docs: [] as StoredDoc[] }))).docs;
            const clients: MatchableClientRow[] = clientDocs
              .filter((c) => c.data && !c.data.isDeleted && String(c.data.status || '') !== 'Merged')
              .map((c) => ({
                id: c.id,
                name: c.data.name ? String(c.data.name) : undefined,
                phone: c.data.phone ? String(c.data.phone) : undefined,
                backupPhone: c.data.backupPhone ? String(c.data.backupPhone) : undefined,
                email: c.data.email ? String(c.data.email) : undefined,
                memberId: c.data.memberId ? String(c.data.memberId) : undefined,
                status: c.data.status ? String(c.data.status) : undefined,
                visbodyUserId: c.data.visbodyUserId ? Number(c.data.visbodyUserId) : undefined,
                visbodyStudentId: c.data.visbodyStudentId ? Number(c.data.visbodyStudentId) : undefined,
                data: c.data,
              }));
            const byUserId = new Map<number, string>();
            const byStudentId = new Map<number, string>();
            for (const b of existingBodyDocs) {
              const mId = String(b.data?.memberId || '').trim();
              if (!mId || b.data?.linkStatus === 'unmatched') continue;
              if (b.data?.visbodyUserId) byUserId.set(Number(b.data.visbodyUserId), mId);
              if (b.data?.visbodyStudentId) byStudentId.set(Number(b.data.visbodyStudentId), mId);
            }
            const ops: SecondaryMutationOp[] = [];
            const nowIso = new Date().toISOString();
            const nowMs = Date.now();
            const touched = new Map<string, MatchableClientRow>();
            const allRecs = new Map<string, Record<string, unknown>>(
              existingBodyDocs.map((d) => [d.id, d.data || {}])
            );
            for (const scanMeta of pending) {
              try {
                const items = await fetchVisbodyScanDataItems(loginRes.accessToken, scanMeta.scan_id);
                const m = matchVisbodyUserToClients(scanMeta, clients, { byUserId, byStudentId });
                const rec = mapVisbodyScanForWorker(scanMeta, items, {
                  memberId: m.matchedClient?.id || '',
                  linkStatus: m.matchedClient ? 'linked' : 'unmatched',
                  linkedBy: m.matchedClient ? `auto:${m.confidence}` : undefined,
                  linkedAt: m.matchedClient ? nowIso : undefined,
                });
                const id = `visbody_${scanMeta.id}`;
                ops.push({ type: 'set', col: 'bodyRecords', id, data: rec });
                allRecs.set(id, rec);
                if (m.matchedClient) touched.set(m.matchedClient.id, m.matchedClient);
              } catch {
                // ignore individual scan error during cron
              }
            }
            for (const [cid, cRow] of touched) {
              const mRecs = Array.from(allRecs.values()).filter(
                (r) => String(r.memberId || '').trim() === cid && r.linkStatus !== 'unmatched'
              );
              const summary = computeLatestInBodySummaryForWorker(mRecs);
              if (summary) {
                ops.push({
                  type: 'set',
                  col: 'clients',
                  id: cid,
                  data: { ...cRow.data, latestInBody: summary, visbodyLinkedAt: String(cRow.data.visbodyLinkedAt || nowIso) },
                });
              }
            }
            if (ops.length > 0) {
              await pgApplyMutations(env, 'inzanathletics', ops, nowMs).catch(() => {});
              // Mirror synced bodyRecords best-effort into D1 so D1 stays in sync with Hyperdrive Postgres
              const bodyStmts = ops
                .filter((op) => op.type === 'set' && op.col === 'bodyRecords')
                .map((op) =>
                  env.DB.prepare(
                    `INSERT INTO fs_docs (col_path, doc_id, data, created_at, updated_at)
                     VALUES (?, ?, ?, ?, ?)
                     ON CONFLICT(col_path, doc_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`
                  ).bind('bodyRecords', op.id, JSON.stringify((op as { data: Record<string, unknown> }).data), nowMs, nowMs)
                );
              for (let i = 0; i < bodyStmts.length; i += 40) {
                await env.DB.batch(bodyStmts.slice(i, i + 40)).catch(() => {});
              }
            }
          }
        }
      } catch (err) {
        console.warn('[cron] Automated Visbody sync warning:', err);
      }
    };

    ctx.waitUntil(runTask());
  },

  async queue(
    batch: MessageBatch<AsyncQueueMessage>,
    env: Env,
    _ctx: ExecutionContext
  ): Promise<void> {
    for (const msg of batch.messages) {
      const payload = msg.body;
      try {
        if (payload.kind === 'pg_mirror_ops') {
          const store = createSecondaryStore(env, payload.tenantId || 'inzanathletics');
          if (store && payload.ops.length > 0) {
            await store.applyOps(payload.ops, payload.nowMs || Date.now());
          }
          msg.ack();
        } else if (payload.kind === 'async_attendance') {
          const store = createSecondaryStore(env, payload.tenantId || 'inzanathletics');
          if (store) {
            await store.applyOps(
              [{ type: 'set', col: 'attendance', id: payload.docId, data: payload.data }],
              payload.nowMs || Date.now()
            );
          }
          msg.ack();
        } else if (payload.kind === 'redgits_sync') {
          const store = createSecondaryStore(env, 'inzanathletics');
          const res = await runWorkerRedgitsDiffSync({
            db: env.DB,
            secondary: store,
            mode: payload.mode || 'leads',
            caller: {
              email: payload.callerEmail || 'queue@inzanathletics.com',
              name: payload.callerName || 'Async Queue RedGITS Sync',
            },
          });
          if (res.secondaryOps.length > 0) {
            if (resolvePrimaryBackend(env) === 'postgres') {
              const nowQueueMs = Date.now();
              for (let i = 0; i < res.secondaryOps.length; i += 250) {
                await pgApplyMutations(
                  env,
                  'inzanathletics',
                  res.secondaryOps.slice(i, i + 250),
                  nowQueueMs
                );
              }
              const syncDoc = await readD1Doc(env.DB, 'settings', 'redgits_sync_status').catch(() => null);
              if (syncDoc?.data) {
                await pgApplyMutations(
                  env,
                  'inzanathletics',
                  [{ type: 'set', col: 'settings', id: 'redgits_sync_status', data: syncDoc.data }],
                  nowQueueMs
                ).catch(() => {});
              }
              for (const col of ['clients', 'payments', 'attendance', 'packages', 'guestInvites', 'users', 'coaches', 'settings']) {
                invalidateStaffProfileCacheForCol(col);
              }
            } else if (store) {
              await mirrorOpsToSecondary(store, res.secondaryOps, Date.now());
            }
          }
          msg.ack();
        } else if (payload.kind === 'expo_push') {
          if (Array.isArray(payload.expoMessages) && payload.expoMessages.length > 0) {
            await fetch('https://exp.host/--/api/v2/push/send', {
              method: 'POST',
              headers: {
                Accept: 'application/json',
                'Content-Type': 'application/json',
              },
              body: JSON.stringify(payload.expoMessages),
            });
          }
          msg.ack();
        } else {
          msg.ack();
        }
      } catch (err) {
        console.warn('[inzan-db queue] Retrying failed queue message:', err);
        msg.retry();
      }
    }
  },
};
