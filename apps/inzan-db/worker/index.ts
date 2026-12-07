import { verifyFirebaseIdToken, type VerifiedFirebaseUser } from './auth';
import {
  buildClientSearchSql,
  buildDeleteClientFtsStmt,
  buildFtsMatchQuery,
  buildSyncClientFtsStmts,
  normalizeClientSearchQuery,
  scoreClientDocMatch,
} from './clientSearch';
import { getCairoTodayIso, sweepExpiredAndFrozenClients } from './cronTasks';
import { validatePaymentMutation } from './financialGuardrails';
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

async function syncClientFtsBestEffort(
  db: D1Database,
  ops: Array<{ type: 'upsert' | 'delete'; id: string; data?: Record<string, unknown> }>
): Promise<void> {
  if (ops.length === 0) return;
  try {
    const stmts: D1PreparedStatement[] = [];
    for (const op of ops) {
      if (op.type === 'delete') {
        stmts.push(buildDeleteClientFtsStmt(db, op.id));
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

async function runExpirySweepAndPersist(
  env: Env,
  secondary: SecondaryStore | null
): Promise<{
  scanned: number;
  updated: number;
  expiredCount: number;
  resumedCount: number;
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
    if (secondary && secondaryOps.length > 0) {
      await mirrorOpsToSecondary(secondary, secondaryOps, nowMs).catch(() => {});
    }
  }

  const statusPayload = {
    lastRunAt: new Date(nowMs).toISOString(),
    todayIso,
    scanned: docs.length,
    updated: sweep.changedDocs.length,
    expiredCount: sweep.expiredCount,
    resumedCount: sweep.resumedCount,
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
  };
}

export interface Env {
  DB: D1Database;
  FIREBASE_PROJECT_ID: string;
  ENVIRONMENT?: string;
  D1_ADMIN_SECRET?: string;
  WRITE_OVERLAY?: KVNamespace;
  NEON_DATABASE_URL?: string;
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
  role: string;
  isStaff: boolean;
  isAdmin: boolean;
}

const STAFF_PROFILE_CACHE_TTL_MS = 60_000;
const staffProfileCache = new Map<string, { profile: StaffProfile; expiresAt: number }>();

function invalidateStaffProfileCacheForCol(col: string): void {
  if (col === 'users') {
    staffProfileCache.clear();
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
  'trainer',
  'nutritionist',
  'kitchen',
  'sales',
  'support',
  'ops',
]);

const ADMIN_ROLES = new Set(['super_admin', 'crm_admin', 'admin', 'owner']);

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
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function jsonResponse(
  request: Request,
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders(request),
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
  db: D1Database,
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
  db: D1Database,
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

async function resolveUserContext(
  request: Request,
  env: Env,
  overlayIndex: OverlaySummary,
  secondary: SecondaryStore | null
): Promise<{ user: VerifiedFirebaseUser | null; profile: StaffProfile | null; authError?: string }> {
  const adminKey = request.headers.get('X-Inzan-Admin-Key') || '';
  if (env.D1_ADMIN_SECRET && adminKey && timingSafeEqual(adminKey, env.D1_ADMIN_SECRET)) {
    return {
      user: {
        uid: 'server-admin',
        email: 'system@inzanathletics.com',
        emailVerified: true,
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
    return { user: null, profile: null };
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return { user: null, profile: null, authError: 'Empty bearer token' };
  }

  let user: VerifiedFirebaseUser;
  try {
    user = await verifyFirebaseIdToken(token, env.FIREBASE_PROJECT_ID || 'inzan-crm-spark-26');
  } catch (err) {
    return {
      user: null,
      profile: null,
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
      profile: {
        uid: user.uid,
        email: user.email,
        role: 'super_admin',
        isStaff: true,
        isAdmin: true,
      },
    };
  }

  if (!overlayIndex.cols.users) {
    const cached = staffProfileCache.get(user.uid);
    if (cached && cached.expiresAt > nowMs) {
      return { user, profile: cached.profile };
    }
  }

  let userData: Record<string, unknown> | null = null;
  const overlayUserState = await getOverlayDoc(env.WRITE_OVERLAY, overlayIndex, 'users', user.uid);
  if (overlayUserState && overlayUserState !== 'deleted') {
    userData = overlayUserState.data;
  } else if (overlayUserState !== 'deleted') {
    const userRes = await executeReadWithFailover({
      breaker: circuitBreaker,
      label: 'readUserProfile',
      primaryFn: async () => {
        const row = await env.DB.prepare(
          `SELECT json_extract(data, '$.role') AS role,
                  json_extract(data, '$.disabled') AS disabled,
                  json_extract(data, '$.status') AS status,
                  json_extract(data, '$.email') AS email
           FROM fs_docs WHERE col_path = 'users' AND doc_id = ? LIMIT 1`
        )
          .bind(user.uid)
          .first<{ role?: unknown; disabled?: unknown; status?: unknown; email?: unknown }>();
        if (!row) return null;
        return {
          role: row.role,
          disabled: row.disabled === 1 || row.disabled === true || row.disabled === 'true',
          status: row.status,
          email: row.email,
        } as Record<string, unknown>;
      },
      secondaryFn: secondary
        ? async () => (await secondary.getDoc('users', user.uid))?.data ?? null
        : null,
    });
    userData = userRes.value;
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
          const emailRow = await env.DB.prepare(
            `SELECT json_extract(data, '$.role') AS role,
                    json_extract(data, '$.disabled') AS disabled,
                    json_extract(data, '$.status') AS status,
                    json_extract(data, '$.email') AS email
             FROM fs_docs WHERE col_path = 'users' AND lower(json_extract(data, '$.email')) = lower(?) LIMIT 1`
          )
            .bind(user.email)
            .first<{ role?: unknown; disabled?: unknown; status?: unknown; email?: unknown }>();
          if (!emailRow) return null;
          return {
            role: emailRow.role,
            disabled:
              emailRow.disabled === 1 || emailRow.disabled === true || emailRow.disabled === 'true',
            status: emailRow.status,
            email: emailRow.email,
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
  const disabled = userData?.disabled === true || userData?.status === 'disabled';
  const isStaff =
    !disabled &&
    !!userData &&
    role !== 'member' &&
    (STAFF_ROLES.has(role) || role.length > 0);
  const isAdmin = isStaff && ADMIN_ROLES.has(role);

  const profile: StaffProfile = {
    uid: user.uid,
    email: user.email,
    role,
    isStaff,
    isAdmin,
  };

  if (!overlayIndex.cols.users) {
    if (staffProfileCache.size >= 500) {
      staffProfileCache.clear();
    }
    staffProfileCache.set(user.uid, {
      profile,
      expiresAt: nowMs + STAFF_PROFILE_CACHE_TTL_MS,
    });
  }

  return {
    user,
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

function buildBumpMetaStmt(db: D1Database, colPath: string, nowMs: number): D1PreparedStatement {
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

async function getColVersion(db: D1Database, colPath: string): Promise<number> {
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
    const secondary = createSecondaryStore(env);
    const scheduleBackground = (promise: Promise<unknown>) => {
      if (ctx && typeof ctx.waitUntil === 'function') {
        ctx.waitUntil(promise);
      } else {
        void promise;
      }
    };

    try {
      // Load active collection overlay summary (1 tiny KV get, cached 10s, zero KV list calls)
      const overlayIndex = await loadOverlaySummary(env.WRITE_OVERLAY);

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
          secondary
            ? withTimeout(secondary.ping(), 2500, 'Neon secondary health').catch((err) => ({
                ok: false,
                configured: true,
                provider: secondary.provider,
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
          primary: primaryProbe,
          secondary: secondaryProbe,
          overlayActive: pendingDocs > 0,
          overlayPendingDocs: pendingDocs,
          circuitState: breakerStatus.state,
          circuitFailures: breakerStatus.failures,
          ts: Date.now(),
        });
      }

      // Authenticate caller if bearer token or admin key provided
      const { user, profile, authError } = await resolveUserContext(
        request,
        env,
        overlayIndex,
        secondary
      );
      if (authError) {
        return jsonResponse(request, { error: authError }, 401);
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
          const readRes = await executeReadWithFailover({
            breaker: circuitBreaker,
            label: 'sync-versions',
            primaryFn: async () => {
              const placeholders = cols.map(() => '?').join(',');
              const res = await env.DB.prepare(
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
          primaryFn: async () => (await readD1Doc(env.DB, 'settings', 'redgits_sync_status'))?.data ?? null,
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
        const canRunRedgitsSync = Boolean(
          profile?.isAdmin ||
            ['manager', 'branch_manager', 'sales_manager', 'crm_admin', 'super_admin', 'admin', 'owner'].includes(
              profile?.role || ''
            )
        );
        if (!canRunRedgitsSync) {
          return jsonResponse(
            request,
            { error: 'Forbidden: Only Inzan Athletics Managers or Admins can trigger RedGITS sync.' },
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

        const body = (await request.json().catch(() => ({}))) as {
          mode?: string;
          username?: string;
          password?: string;
        };
        const mode: 'fast' | 'full' = body?.mode === 'full' ? 'full' : 'fast';

        try {
          const result = await runWorkerRedgitsDiffSync({
            db: env.DB,
            secondary,
            mode,
            caller: {
              email: user.email || 'staff@inzanathletics.com',
              name: user.name || user.email || 'Inzan Admin',
            },
            username: body?.username ? String(body.username) : undefined,
            password: body?.password ? String(body.password) : undefined,
          });

          if (secondary && result.secondaryOps.length > 0) {
            scheduleBackground(mirrorOpsToSecondary(secondary, result.secondaryOps, Date.now()));
          }

          const { secondaryOps: _discard, ...publicResult } = result;
          return jsonResponse(request, publicResult, 200);
        } catch (syncErr) {
          const message = syncErr instanceof Error ? syncErr.message : 'Failed to sync with RedGITS';
          const status = message.includes('0 active members') || message.includes('authenticate') ? 502 : 500;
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

          const overlayEntry = await getOverlayDoc(env.WRITE_OVERLAY, overlayIndex, col, id);
          if (overlayEntry === 'deleted') {
            return jsonResponse(request, { exists: false, id, col, source: 'overlay' });
          }
          if (overlayEntry) {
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

          const readRes = await executeReadWithFailover({
            breaker: circuitBreaker,
            label: `GET /v1/doc ${col}/${id}`,
            primaryFn: async () => {
              const d1Row = await env.DB.prepare(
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

          const nowMs = Date.now();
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
                primaryFn: () => readD1Doc(env.DB, col, id),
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
              const existingSet = await readD1Doc(env.DB, col, id).catch(() => null);
              if (existingSet) {
                existingData = existingSet.data;
                existingCreatedAt = existingSet.createdAt;
              }
            }
          }

          const nextData = applyFieldOps(existingData, body.data, mode, nowMs);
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
                await env.DB.batch([
                  env.DB.prepare(
                    `INSERT INTO fs_docs (col_path, doc_id, data, created_at, updated_at)
                     VALUES (?, ?, ?, ?, ?)
                     ON CONFLICT(col_path, doc_id) DO UPDATE SET
                       data = excluded.data,
                       updated_at = excluded.updated_at`
                  ).bind(col, id, jsonStr, existingCreatedAt, nowMs),
                  buildBumpMetaStmt(env.DB, col, nowMs),
                ]);
                await clearSyncedKeysFromShardedOverlay(env.WRITE_OVERLAY, overlayIndex, [{ col, id }]);
                invalidateStaffProfileCacheForCol(col);
                if (col === 'clients') {
                  await syncClientFtsBestEffort(env.DB, [{ type: 'upsert', id, data: nextData }]);
                }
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

            if (writeRes.source === 'primary' && secondary) {
              scheduleBackground(mirrorOpsToSecondary(secondary, [opForSecondary], nowMs));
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

          let existing: { data: Record<string, unknown>; createdAt: number } | null = null;
          const ov = await getOverlayDoc(env.WRITE_OVERLAY, overlayIndex, col, id);
          if (ov && ov !== 'deleted') {
            existing = { data: ov.data, createdAt: ov.createdAt };
          } else if (ov !== 'deleted') {
            const existingRes = await executeReadWithFailover({
              breaker: circuitBreaker,
              label: `PATCH read ${col}/${id}`,
              primaryFn: () => readD1Doc(env.DB, col, id),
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
                await env.DB.batch([
                  env.DB.prepare(
                    `INSERT INTO fs_docs (col_path, doc_id, data, created_at, updated_at)
                     VALUES (?, ?, ?, ?, ?)
                     ON CONFLICT(col_path, doc_id) DO UPDATE SET
                       data = excluded.data,
                       updated_at = excluded.updated_at`
                  ).bind(col, id, jsonStr, existing!.createdAt, nowMs),
                  buildBumpMetaStmt(env.DB, col, nowMs),
                ]);
                await clearSyncedKeysFromShardedOverlay(env.WRITE_OVERLAY, overlayIndex, [{ col, id }]);
                invalidateStaffProfileCacheForCol(col);
                if (col === 'clients') {
                  await syncClientFtsBestEffort(env.DB, [{ type: 'upsert', id, data: nextData }]);
                }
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

            if (writeRes.source === 'primary' && secondary) {
              scheduleBackground(mirrorOpsToSecondary(secondary, [opForSecondary], nowMs));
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

          const nowMs = Date.now();
          if (col === 'payments' && !profile?.isAdmin) {
            let existingDel: { data: Record<string, unknown>; createdAt: number } | null = null;
            const ovDel = await getOverlayDoc(env.WRITE_OVERLAY, overlayIndex, col, id);
            if (ovDel && ovDel !== 'deleted') {
              existingDel = { data: ovDel.data, createdAt: ovDel.createdAt };
            } else if (ovDel !== 'deleted') {
              existingDel = await readD1Doc(env.DB, col, id).catch(() => null);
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
                await env.DB.batch([
                  env.DB.prepare(`DELETE FROM fs_docs WHERE col_path = ? AND doc_id = ?`).bind(col, id),
                  buildBumpMetaStmt(env.DB, col, nowMs),
                ]);
                await clearSyncedKeysFromShardedOverlay(env.WRITE_OVERLAY, overlayIndex, [{ col, id }]);
                invalidateStaffProfileCacheForCol(col);
                if (col === 'clients') {
                  await syncClientFtsBestEffort(env.DB, [{ type: 'delete', id }]);
                }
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

            if (writeRes.source === 'primary' && secondary) {
              scheduleBackground(mirrorOpsToSecondary(secondary, [opForSecondary], nowMs));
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
        const body = (await request.json()) as SerializedQuery & { sinceUpdatedAt?: number };
        const col = normalizePath(body?.colPath || '');
        if (!col) {
          return jsonResponse(request, { error: 'Missing colPath' }, 400);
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

        const sqlClauses: string[] = ['col_path = ?'];
        const sqlBinds: unknown[] = [col];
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
              const batchResults = await env.DB.batch([
                env.DB.prepare(`SELECT doc_id, updated_at FROM fs_docs WHERE ${whereClause}`).bind(
                  ...sqlBinds
                ),
                env.DB.prepare(
                  `SELECT doc_id, data, created_at, updated_at FROM fs_docs WHERE ${whereClause} AND updated_at > ?`
                ).bind(...sqlBinds, sinceUpdatedAt),
                env.DB.prepare(`SELECT version FROM fs_meta WHERE col_path = ? LIMIT 1`).bind(col),
              ]);
              const metaRows =
                (batchResults[0]?.results as Array<{ doc_id: string; updated_at: number }> | undefined) ??
                [];
              const changedRows =
                (batchResults[1]?.results as
                  | Array<{ doc_id: string; data: string; created_at: number; updated_at: number }>
                  | undefined) ?? [];
              const verRow = batchResults[2]?.results?.[0] as { version?: number } | undefined;
              const d1Version = typeof verRow?.version === 'number' ? verRow.version : 0;

              if (changedRows.length <= 500) {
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

            const rows = await env.DB.prepare(
              `SELECT doc_id, data, created_at, updated_at FROM fs_docs WHERE ${whereClause}`
            )
              .bind(...sqlBinds)
              .all<{ doc_id: string; data: string; created_at: number; updated_at: number }>();

            const list: StoredDoc[] = [];
            for (const r of rows.results ?? []) {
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
            const d1Version = await getColVersion(env.DB, col);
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

        if (readRes.value.mode === 'delta' && !overlayIndex.cols[col]) {
          return jsonResponse(request, {
            col,
            version: readRes.value.dbVersion,
            mode: 'delta',
            docs: readRes.value.docs,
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
          docs: matched,
          source: readRes.source,
          ...(readRes.failoverUsed ? { secondaryFallback: true } : {}),
        });
      }

      // 4b. Fast single-hop member search endpoint (avoids N sequential /v1/query round-trips)
      if (pathname === '/v1/search/clients' && request.method === 'GET') {
        if (!user) {
          return jsonResponse(request, { error: 'Authentication required' }, 401);
        }

        const rawQ = (url.searchParams.get('q') || '').trim();
        const scope: 'id' | 'all' = url.searchParams.get('scope') === 'id' ? 'id' : 'all';
        const limitRaw = parseInt(url.searchParams.get('limit') || '25', 10);
        const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 60) : 25;

        const parsed = normalizeClientSearchQuery(rawQ);
        if (!parsed.normalized) {
          return jsonResponse(request, { docs: [], total: 0, source: 'primary' });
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
                const ftsRes = await env.DB.prepare(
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
              const rows = await env.DB.prepare(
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

        const top = scored.slice(0, limit).map((item) => item.doc);
        return jsonResponse(request, {
          docs: top,
          total: scored.length,
          source: readRes.source,
          ...(readRes.failoverUsed ? { secondaryFallback: true } : {}),
        });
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
              primaryFn: () => readManyD1Docs(env.DB, col, remainingIds),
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
            stmts.push(
              env.DB.prepare(`DELETE FROM fs_docs WHERE col_path = ? AND doc_id = ?`).bind(col, id)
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
            stmts.push(
              env.DB.prepare(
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
          stmts.push(
            env.DB.prepare(
              `INSERT INTO fs_docs (col_path, doc_id, data, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?)
               ON CONFLICT(col_path, doc_id) DO UPDATE SET
                 data = excluded.data,
                 updated_at = excluded.updated_at`
            ).bind(col, id, JSON.stringify(nextData), createdAt, nowMs)
          );
        }

        for (const col of touchedCols) {
          stmts.push(buildBumpMetaStmt(env.DB, col, nowMs));
        }

        try {
          const writeRes = await executeWriteWithFailover({
            breaker: circuitBreaker,
            label: `POST /v1/batch (${normalizedOps.length} ops)`,
            primaryFn: async () => {
              await env.DB.batch(stmts);
              await clearSyncedKeysFromShardedOverlay(
                env.WRITE_OVERLAY,
                overlayIndex,
                normalizedOps.map((op) => ({ col: op.col, id: op.id }))
              );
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

          if (writeRes.source === 'primary' && secondary) {
            scheduleBackground(mirrorOpsToSecondary(secondary, normalizedOps, nowMs));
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

          if (clientFtsOps.length > 0) {
            await syncClientFtsBestEffort(env.DB, clientFtsOps);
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

      // 2. Every 30 min: delta-only RedGITS sync (unless another sync is currently active)
      if (controller.cron === '*/30 * * * *') {
        try {
          const curStatus = await readD1Doc(env.DB, 'settings', 'redgits_sync_status').catch(() => null);
          const statusData = curStatus?.data as Record<string, unknown> | undefined;
          const alreadyRunning =
            statusData?.status === 'running' &&
            statusData?.startedAt &&
            Date.now() - Date.parse(String(statusData.startedAt)) < 90_000;

          if (!alreadyRunning) {
            const result = await runWorkerRedgitsDiffSync({
              db: env.DB,
              secondary,
              mode: 'fast',
              caller: {
                email: 'cron@inzanathletics.com',
                name: 'Automated Cron Sync',
              },
            });
            if (secondary && result.secondaryOps.length > 0) {
              await mirrorOpsToSecondary(secondary, result.secondaryOps, Date.now()).catch(() => {});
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
    };

    ctx.waitUntil(runTask());
  },
};
