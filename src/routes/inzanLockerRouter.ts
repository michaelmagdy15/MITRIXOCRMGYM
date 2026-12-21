import express, { Router, Request, Response } from 'express';
import crypto from 'node:crypto';
import admin from 'firebase-admin';
import { getFirestore } from 'firebase-admin/firestore';
import { getAdminAppForProject, getInzanD1Db, getRequestHostname, getTenantInfoForHost } from '../utils/tenantDb.js';
import { isFirestoreQuotaOrUnavailableError } from '../utils/firestoreQuota.js';
import { isQuotaShieldActive, markQuotaExhausted, recordFirestoreReads } from '../utils/sparkQuotaShield.js';
import { getCachedBackupSnapshot } from '../services/quotaBackupService.js';

export const inzanLockerRouter = Router();

const INZAN_PROJECT_ID = 'inzan-crm-spark-26';
const DEFAULT_LOCKER_BASE_URL = process.env.INZAN_LOCKER_URL || 'https://inzan.tailaf3d90.ts.net';
const DEFAULT_LOCKER_USERNAME = process.env.INZAN_LOCKER_USERNAME || 'admin';

export function getInzanApp(): admin.app.App {
  return getAdminAppForProject(INZAN_PROJECT_ID);
}

export function getInzanFirestore(req?: Request) {
  return getInzanD1Db(req) || getFirestore(getInzanApp());
}

interface LockerServerConfig {
  baseUrl: string;
  username: string;
  password: string;
  lockerExpiryHours?: number;
  timezone?: string;
}

export function shouldSkipHardwareSettingsSync(isFrontdesk: boolean, errStatus?: number): boolean {
  return Boolean(isFrontdesk) || errStatus === 403 || errStatus === 404;
}

interface AuthenticatedCaller {
  uid: string;
  email: string;
  name: string;
  role: string;
  isStaff: boolean;
  clientDocId: string | null;
  clientRecordId: string | null;
  quotaDegraded?: boolean;
}

let cachedConfig: { config: LockerServerConfig; fetchedAt: number } | null = null;
let cachedJwt: { token: string; baseUrl: string; role: string; expiresAt: number } | null = null;
let lastLockerConfigQuotaErrAt = 0;

const inzanCallerCache = new Map<string, { caller: AuthenticatedCaller; expiresAt: number }>();
const memberStatusCache = new Map<string, { payload: any; expiresAt: number }>();
const inMemoryLockerDocsById = new Map<string, Record<string, any>>();
const inMemoryUidToClientId = new Map<string, string>();
const INZAN_CALLER_CACHE_TTL_MS = 15 * 60_000;
const INZAN_CALLER_CACHE_MAX = 2000;

const CONFIG_TTL_MS = 30 * 60 * 1000; // 30 minutes (reduces Firestore reads by 15x)
const JWT_TTL_MS = 45 * 60 * 1000; // 45 minutes

let lastLockerActivityAt = 0;
const LOCKER_ACTIVITY_WINDOW_MS = 2 * 60 * 1000; // 2 minutes on-demand bridge wake window
let lastBridgeHeartbeatAt = 0;
let lastBridgeHostname: string | null = null;
let inMemoryLeader: { agentId: string; hostname: string | null; expiresAtMs: number } | null = null;
const inMemoryBridgeCommands = new Map<string, LockerBridgeCommand>();
let cachedBridgeKeys: { keys: Set<string>; fetchedAt: number } | null = null;
let hasPendingRedgitsJob = false;
let lastRedgitsFirestoreCheckAt = 0;
let cachedFirestoreLockersMap: Map<string, Record<string, any>> | null = null;
let lastBridgeStateFirestoreWriteAt = 0;

export function markLockerActivity(): void {
  lastLockerActivityAt = Date.now();
}

export function notifyRedgitsJobEnqueued(): void {
  hasPendingRedgitsJob = true;
}

// Track on-demand activity whenever any staff or member locker route (non-bridge background poll) is hit
inzanLockerRouter.use((req, _res, next) => {
  if (!req.path.startsWith('/bridge/') && !req.path.startsWith('/redgits-agent/')) {
    markLockerActivity();
  }
  next();
});

function stripUndefinedDeep<T>(val: T): T {
  if (Array.isArray(val)) {
    return val.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (val !== null && typeof val === 'object' && Object.prototype.toString.call(val) === '[object Object]') {
    const cleaned: Record<string, any> = {};
    for (const [k, v] of Object.entries(val as Record<string, any>)) {
      if (v !== undefined) {
        cleaned[k] = stripUndefinedDeep(v);
      }
    }
    return cleaned as T;
  }
  return val;
}

function normalizePhoneDigits(raw?: string | null): string {
  if (!raw) return '';
  return String(raw).replace(/[^\d]/g, '');
}

export function extractLockerConfigFromSettingsDoc(data: any): {
  baseUrl: string;
  username: string;
  password: string;
  bridgeKey: string;
} {
  return {
    baseUrl: String(data?.baseUrl || '').trim().replace(/\/+$/, ''),
    username: String(data?.username || '').trim(),
    password: String(data?.password || ''),
    bridgeKey: String(data?.bridgeKey || '').trim(),
  };
}

export function upsertInMemoryLockerDoc(lockerId: number | string, patch: Record<string, any>): void {
  const key = String(lockerId);
  const next = stripUndefinedDeep({
    ...(inMemoryLockerDocsById.get(key) || {}),
    ...patch,
    id: key,
  });
  inMemoryLockerDocsById.set(key, next);
  if (cachedFirestoreLockersMap) {
    cachedFirestoreLockersMap.set(key, {
      ...(cachedFirestoreLockersMap.get(key) || {}),
      ...next,
    });
  }
}

async function safeMirrorLockerDoc(lockerId: number | string, patch: Record<string, any>): Promise<void> {
  const key = String(lockerId);
  upsertInMemoryLockerDoc(key, patch);
  if (isQuotaShieldActive('inzanathletics')) {
    return;
  }
  try {
    const inzanDb = getInzanFirestore();
    await inzanDb.collection('lockers').doc(key).set(stripUndefinedDeep(patch), { merge: true });
  } catch (err: any) {
    if (isFirestoreQuotaOrUnavailableError(err)) {
      markQuotaExhausted('inzanathletics', err?.message);
    }
    console.warn(`[API] [InzanLockers] Mirror write skipped for locker #${key}:`, err?.message || err);
  }
}

function matchesLockerLookup(
  docData: Record<string, any> | null | undefined,
  opts: {
    clientId?: string | null;
    sessionToken?: string | null;
    lockerName?: string | null;
    hardwareUserId?: number | null;
  }
): boolean {
  if (!docData) return false;
  if (opts.clientId && String(docData.assignedTo || '').trim() === opts.clientId) return true;
  if (opts.sessionToken && String(docData.sessionToken || '').trim() === opts.sessionToken) return true;
  if (opts.lockerName && String(docData.number || '').trim() === opts.lockerName) return true;
  if (
    opts.hardwareUserId !== undefined &&
    opts.hardwareUserId !== null &&
    Number(docData.hardwareUserId) === Number(opts.hardwareUserId)
  ) {
    return true;
  }
  return false;
}

export async function findLockerDocInMemoryOrBackup(opts: {
  lockerId?: number | null;
  clientId?: string | null;
  sessionToken?: string | null;
  lockerName?: string | null;
  hardwareUserId?: number | null;
}): Promise<{ id: number; data: Record<string, any> } | null> {
  if (opts.lockerId) {
    const mem = inMemoryLockerDocsById.get(String(opts.lockerId));
    if (mem) return { id: Number(opts.lockerId), data: mem };
  }
  for (const [docId, docData] of inMemoryLockerDocsById.entries()) {
    if (matchesLockerLookup(docData, opts)) {
      return { id: Number(docId), data: docData };
    }
  }

  if (cachedFirestoreLockersMap) {
    if (opts.lockerId) {
      const cachedDoc = cachedFirestoreLockersMap.get(String(opts.lockerId));
      if (cachedDoc) return { id: Number(opts.lockerId), data: cachedDoc };
    }
    for (const [docId, docData] of cachedFirestoreLockersMap.entries()) {
      if (matchesLockerLookup(docData, opts)) {
        return { id: Number(docId), data: docData };
      }
    }
  }

  try {
    const backup = await getCachedBackupSnapshot('inzanathletics');
    const lockersMap = backup?.collections?.lockers;
    if (lockersMap && typeof lockersMap === 'object') {
      if (opts.lockerId && lockersMap[String(opts.lockerId)]) {
        const docData = lockersMap[String(opts.lockerId)] as Record<string, any>;
        return { id: Number(opts.lockerId), data: docData };
      }
      for (const [docId, docData] of Object.entries(lockersMap)) {
        if (matchesLockerLookup(docData as Record<string, any>, opts)) {
          return { id: Number(docId), data: docData as Record<string, any> };
        }
      }
    }
  } catch {
    // ignore backup lookup error
  }

  return null;
}

async function safeReadLockerDoc(opts: {
  lockerId?: number | null;
  clientId?: string | null;
  sessionToken?: string | null;
  lockerName?: string | null;
  hardwareUserId?: number | null;
}): Promise<{ id: number; data: Record<string, any> } | null> {
  if (opts.lockerId) {
    const mem = inMemoryLockerDocsById.get(String(opts.lockerId));
    if (mem) return { id: Number(opts.lockerId), data: mem };
  } else {
    for (const [docId, docData] of inMemoryLockerDocsById.entries()) {
      if (matchesLockerLookup(docData, opts)) {
        return { id: Number(docId), data: docData };
      }
    }
  }

  if (!isQuotaShieldActive('inzanathletics')) {
    try {
      const inzanDb = getInzanFirestore();
      if (opts.lockerId) {
        const snap = await inzanDb.collection('lockers').doc(String(opts.lockerId)).get();
        recordFirestoreReads('inzanathletics', 1);
        if (snap.exists) {
          const d = snap.data() || {};
          upsertInMemoryLockerDoc(opts.lockerId, d);
          return { id: Number(opts.lockerId), data: d };
        }
      } else if (opts.clientId) {
        const q = await inzanDb.collection('lockers').where('assignedTo', '==', opts.clientId).limit(1).get();
        recordFirestoreReads('inzanathletics', Math.max(1, q.size));
        if (!q.empty) {
          const docSnap = q.docs[0]!;
          const d = docSnap.data() || {};
          upsertInMemoryLockerDoc(docSnap.id, d);
          return { id: Number(docSnap.id), data: d };
        }
      } else if (opts.sessionToken) {
        const q = await inzanDb.collection('lockers').where('sessionToken', '==', opts.sessionToken).limit(1).get();
        recordFirestoreReads('inzanathletics', Math.max(1, q.size));
        if (!q.empty) {
          const docSnap = q.docs[0]!;
          const d = docSnap.data() || {};
          upsertInMemoryLockerDoc(docSnap.id, d);
          return { id: Number(docSnap.id), data: d };
        }
      } else if (opts.lockerName) {
        const q = await inzanDb.collection('lockers').where('number', '==', opts.lockerName).limit(1).get();
        recordFirestoreReads('inzanathletics', Math.max(1, q.size));
        if (!q.empty) {
          const docSnap = q.docs[0]!;
          const d = docSnap.data() || {};
          upsertInMemoryLockerDoc(docSnap.id, d);
          return { id: Number(docSnap.id), data: d };
        }
      } else if (opts.hardwareUserId !== undefined && opts.hardwareUserId !== null) {
        const q = await inzanDb
          .collection('lockers')
          .where('hardwareUserId', '==', Number(opts.hardwareUserId))
          .limit(1)
          .get();
        recordFirestoreReads('inzanathletics', Math.max(1, q.size));
        if (!q.empty) {
          const docSnap = q.docs[0]!;
          const d = docSnap.data() || {};
          upsertInMemoryLockerDoc(docSnap.id, d);
          return { id: Number(docSnap.id), data: d };
        }
      }
    } catch (err: any) {
      if (isFirestoreQuotaOrUnavailableError(err)) {
        markQuotaExhausted('inzanathletics', err?.message);
      } else {
        console.warn('[API] [InzanLockers] safeReadLockerDoc fallback triggered:', err?.message || err);
      }
    }
  }

  return findLockerDocInMemoryOrBackup(opts);
}

async function verifyInzanTenantRequest(req: Request, res: Response): Promise<boolean> {
  const hostname = getRequestHostname(req);
  const { config: tenantConfig } = await getTenantInfoForHost(hostname);
  const isLocalhost = hostname.includes('localhost') || hostname.includes('127.0.0.1');
  const isInzanHost = hostname.toLowerCase().includes('inzan');
  if (!isLocalhost && !isInzanHost && tenantConfig?.tenantId && tenantConfig.tenantId !== 'inzanathletics') {
    res.status(403).json({ error: 'Inzan Locker System is strictly isolated to the Inzan Athletics tenant.' });
    return false;
  }
  return true;
}

async function authenticateInzanCaller(req: Request): Promise<AuthenticatedCaller | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) return null;
  const token = authHeader.split('Bearer ')[1];
  if (!token) return null;

  let decoded: admin.auth.DecodedIdToken;
  try {
    decoded = await admin.auth(getInzanApp()).verifyIdToken(token);
  } catch (err) {
    console.error('[API] [InzanLockers] Token verification error:', err);
    return null;
  }

  const now = Date.now();
  const cached = inzanCallerCache.get(decoded.uid);
  if (cached && cached.expiresAt > now) {
    return cached.caller;
  }

  const email = (decoded.email || '').toLowerCase();
  const isSuperAdminEmail =
    email === 'michaelmitry13@gmail.com' ||
    email === 'magd.gallab@gmail.com' ||
    (email.endsWith('@inzan.com') && decoded.email_verified === true);

  const claimRole = String((decoded as any).role || '').toLowerCase();
  const staffRoles = new Set([
    'admin',
    'crm_admin',
    'super_admin',
    'manager',
    'sales_manager',
    'owner',
    'rep',
    'sales_rep',
    'sales',
    'staff',
    'coach',
    'frontdesk',
    'receptionist',
  ]);

  const cacheCaller = (caller: AuthenticatedCaller): AuthenticatedCaller => {
    if (inzanCallerCache.size >= INZAN_CALLER_CACHE_MAX) {
      for (const [k, v] of inzanCallerCache) {
        if (v.expiresAt <= now) inzanCallerCache.delete(k);
      }
      if (inzanCallerCache.size >= INZAN_CALLER_CACHE_MAX) {
        const oldest = inzanCallerCache.keys().next().value;
        if (oldest) inzanCallerCache.delete(oldest);
      }
    }
    inzanCallerCache.delete(decoded.uid);
    inzanCallerCache.set(decoded.uid, { caller, expiresAt: now + INZAN_CALLER_CACHE_TTL_MS });
    return caller;
  };

  // Zero-Firestore-Read Fast Path for verified Inzan staff / superadmin claims
  if (
    isSuperAdminEmail ||
    ((decoded as any).tenantId === 'inzanathletics' && staffRoles.has(claimRole))
  ) {
    return cacheCaller({
      uid: decoded.uid,
      email,
      name: String((decoded as any).name || email || 'Staff'),
      role: isSuperAdminEmail && !claimRole ? 'crm_admin' : claimRole || 'crm_admin',
      isStaff: true,
      clientDocId: null,
      clientRecordId: null,
    });
  }

  const resolveCallerFromBackup = async (): Promise<AuthenticatedCaller> => {
    let userData: Record<string, any> | null = null;
    let backupClients: Record<string, any> | undefined;
    try {
      const backup = await getCachedBackupSnapshot('inzanathletics');
      const usersMap = backup?.collections?.users || {};
      userData =
        usersMap[decoded.uid] ||
        (email
          ? Object.values(usersMap).find(
              (u: any) => String(u?.email || '').toLowerCase() === email
            )
          : null) ||
        null;
      backupClients = backup?.collections?.clients;
    } catch {
      // ignore backup error; degrade cleanly below
    }

    const role = String(
      userData?.role ||
        claimRole ||
        (isSuperAdminEmail ? 'crm_admin' : 'client')
    ).toLowerCase();
    const isStaff = isSuperAdminEmail || staffRoles.has(role);

    let clientDocId: string | null = userData?.clientDocId
      ? String(userData.clientDocId)
      : inMemoryUidToClientId.get(decoded.uid) || null;
    let clientRecordId: string | null = userData?.clientRecordId
      ? String(userData.clientRecordId)
      : null;

    if (!clientDocId && !isStaff && backupClients && typeof backupClients === 'object') {
      const matchedClient = Object.values(backupClients).find(
        (c: any) =>
          c?.portalUserId === decoded.uid ||
          (email && String(c?.email || '').toLowerCase() === email)
      ) as Record<string, any> | undefined;
      if (matchedClient) {
        clientDocId = String(matchedClient.id || '').trim() || null;
        clientRecordId = String(matchedClient.memberId || matchedClient.id || '').trim() || null;
      }
    }

    return cacheCaller({
      uid: decoded.uid,
      email,
      name: String(userData?.name || (decoded as any).name || email || 'User'),
      role,
      isStaff,
      clientDocId,
      clientRecordId,
      quotaDegraded: !clientDocId && !isStaff,
    });
  };

  if (isQuotaShieldActive('inzanathletics')) {
    return resolveCallerFromBackup();
  }

  try {
    const inzanDb = getInzanFirestore();
    const userSnap = await inzanDb.collection('users').doc(decoded.uid).get();
    recordFirestoreReads('inzanathletics', 1);
    const userData = userSnap.exists ? userSnap.data() : null;

    const role = String(
      userData?.role ||
        (decoded as any).role ||
        (isSuperAdminEmail ? 'crm_admin' : 'client')
    ).toLowerCase();

    const isStaff = isSuperAdminEmail || staffRoles.has(role);

    let clientDocId: string | null = userData?.clientDocId ? String(userData.clientDocId) : null;
    let clientRecordId: string | null = userData?.clientRecordId ? String(userData.clientRecordId) : null;

    if (!clientDocId && !isStaff) {
      const clientQuery = await inzanDb
        .collection('clients')
        .where('portalUserId', '==', decoded.uid)
        .limit(1)
        .get();
      recordFirestoreReads('inzanathletics', Math.max(1, clientQuery.size));
      if (!clientQuery.empty) {
        const doc = clientQuery.docs[0]!;
        clientDocId = doc.id;
        clientRecordId = String(doc.data()?.memberId || doc.id);
      }
    }

    return cacheCaller({
      uid: decoded.uid,
      email,
      name: String(userData?.name || (decoded as any).name || email || 'User'),
      role,
      isStaff,
      clientDocId,
      clientRecordId,
    });
  } catch (err) {
    if (isFirestoreQuotaOrUnavailableError(err)) {
      markQuotaExhausted('inzanathletics', (err as any)?.message);
      return resolveCallerFromBackup();
    }
    console.error('[API] [InzanLockers] Caller profile lookup error:', err);
    throw err;
  }
}

interface LockerBridgeSnapshot {
  pushedAt: number;
  pushedAtIso: string;
  localUrl: string;
  tunnelUrl: string | null;
  hostname?: string;
  status?: any;
  heartbeat?: any;
  lockers?: any[];
  groups?: any[];
  controllers?: any[];
  readers?: any[];
  users?: any[];
  settings?: any;
  lockerExpiryHours?: number;
}

interface LockerBridgeCommand {
  id: string;
  path: string;
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: any;
  isPublic?: boolean;
  status: 'pending' | 'claimed' | 'completed';
  createdAt: number;
}

let latestBridgeSnapshot: LockerBridgeSnapshot | null = null;
let lastMutationAt = 0;
let lastDirectTunnelFailureAt = 0;
const pendingBridgeResolvers = new Map<
  string,
  {
    resolve: (val: { ok: boolean; status: number; data: any; error?: string }) => void;
    timer: ReturnType<typeof setTimeout>;
  }
>();
const bridgePollWaiters = new Set<() => void>();

function notifyBridgePollWaiters() {
  for (const wake of bridgePollWaiters) {
    try {
      wake();
    } catch {
      // ignore
    }
  }
  bridgePollWaiters.clear();
}

let latestBridgeSnapshotLoadedFromDb = false;

async function getBridgeSnapshot(): Promise<LockerBridgeSnapshot | null> {
  if (latestBridgeSnapshot) {
    return latestBridgeSnapshot;
  }
  if (latestBridgeSnapshotLoadedFromDb) {
    return latestBridgeSnapshot;
  }
  latestBridgeSnapshotLoadedFromDb = true;
  if (!isQuotaShieldActive('inzanathletics')) {
    try {
      const inzanDb = getInzanFirestore();
      const doc = await inzanDb.collection('settings').doc('inzan_locker_bridge_state').get();
      recordFirestoreReads('inzanathletics', 1);
      if (doc.exists) {
        const d = doc.data() as LockerBridgeSnapshot;
        if (d && typeof d.pushedAt === 'number') {
          latestBridgeSnapshot = d;
          return d;
        }
      }
    } catch (err) {
      if (isFirestoreQuotaOrUnavailableError(err)) {
        markQuotaExhausted('inzanathletics', (err as any)?.message);
      }
      console.warn('[API] [InzanLockers] Failed reading settings/inzan_locker_bridge_state:', err);
    }
  }

  try {
    const backup = await getCachedBackupSnapshot('inzanathletics');
    const backupBridge = backup?.collections?.settings?.['inzan_locker_bridge_state'] as
      | LockerBridgeSnapshot
      | undefined;
    if (backupBridge && typeof backupBridge.pushedAt === 'number') {
      latestBridgeSnapshot = backupBridge;
      return backupBridge;
    }
  } catch {
    // ignore backup fallback failure
  }
  return latestBridgeSnapshot;
}

function getCachedEndpointFromBridgeSnapshot(normPath: string, snap: LockerBridgeSnapshot): any | undefined {
  switch (normPath) {
    case '/api/status':
      return snap.status;
    case '/api/heartbeat-status':
      return snap.heartbeat;
    case '/api/lockers':
      return snap.lockers;
    case '/api/groups':
      return snap.groups;
    case '/api/controllers':
      return snap.controllers;
    case '/api/readers':
      return snap.readers;
    case '/api/users':
      return snap.users;
    case '/api/settings':
      return snap.settings;
    case '/api/settings/locker-expiry':
      return snap.lockerExpiryHours !== undefined ? { lockerExpiryHours: snap.lockerExpiryHours } : undefined;
    default:
      return undefined;
  }
}

async function executeViaMacosBridge<T = any>(
  path: string,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  body?: any,
  isPublic?: boolean
): Promise<{ data: T; baseUrl: string }> {
  markLockerActivity();
  const snap = await getBridgeSnapshot();
  const bridgeOnline =
    Date.now() - lastBridgeHeartbeatAt < 90_000 || Boolean(snap && Date.now() - snap.pushedAt < 90_000);

  if (method === 'GET' && snap && Date.now() - snap.pushedAt < 90_000 && snap.pushedAt >= lastMutationAt) {
    const cachedVal = getCachedEndpointFromBridgeSnapshot(path, snap);
    if (cachedVal !== undefined) {
      return {
        data: cachedVal as T,
        baseUrl: snap.tunnelUrl || snap.localUrl || 'http://192.168.10.31:3701',
      };
    }
  }

  if (!bridgeOnline) {
    if (method === 'GET' && snap) {
      const staleVal = getCachedEndpointFromBridgeSnapshot(path, snap);
      if (staleVal !== undefined) {
        return {
          data: staleVal as T,
          baseUrl: snap.tunnelUrl || snap.localUrl || 'https://inzan.tailaf3d90.ts.net',
        };
      }
    }
    console.warn('[API] [InzanLockers] macOS Local Bridge is offline; falling back to direct Tailscale HTTPS link...');
    return executeViaDirectHttp<T>(path, { method, body, isPublic });
  }

  try {
    const commandId = `cmd_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    const cmdPayload: LockerBridgeCommand = stripUndefinedDeep({
      id: commandId,
      path,
      method,
      body,
      isPublic: Boolean(isPublic),
      status: 'pending',
      createdAt: Date.now(),
    });

    inMemoryBridgeCommands.set(commandId, cmdPayload);
    notifyBridgePollWaiters();

    const result = await new Promise<{ ok: boolean; status: number; data: any; error?: string }>((resolve, reject) => {
      let settled = false;

      const finish = (resObj?: { ok: boolean; status: number; data: any; error?: string }, err?: Error) => {
        if (settled) return;
        settled = true;
        pendingBridgeResolvers.delete(commandId);
        inMemoryBridgeCommands.delete(commandId);
        if (err) reject(err);
        else if (resObj) resolve(resObj);
      };

      const timer = setTimeout(() => {
        finish(undefined, new Error('Timed out waiting for macOS Local Locker Bridge response.'));
      }, 9_000);

      pendingBridgeResolvers.set(commandId, {
        timer,
        resolve: (resObj) => {
          clearTimeout(timer);
          finish(resObj);
        },
      });
    });

    if (method !== 'GET') {
      lastMutationAt = Date.now();
    }

    if (!result.ok) {
      const errText = String(result.error || result.data?.error || result.data?.message || '');
      if (
        errText.includes('Cannot reach local locker server') ||
        result.status === 502 ||
        result.status === 504 ||
        result.status === 503
      ) {
        console.warn(`[API] [InzanLockers] Mac Bridge could not reach LAN server (${errText}). Falling back to direct HTTPS https://inzan.tailaf3d90.ts.net...`);
        return executeViaDirectHttp<T>(path, { method, body, isPublic });
      }

      const err: any = new Error(
        result.error || result.data?.error || result.data?.message || `Locker bridge HTTP ${result.status}`
      );
      err.status = result.status || 500;
      err.payload = result.data;
      throw err;
    }

    return {
      data: result.data as T,
      baseUrl: snap?.localUrl || 'https://inzan.tailaf3d90.ts.net',
    };
  } catch (bridgeErr: any) {
    console.warn(`[API] [InzanLockers] Bridge execution failed (${bridgeErr?.message}). Falling back to direct HTTPS https://inzan.tailaf3d90.ts.net...`);
    return executeViaDirectHttp<T>(path, { method, body, isPublic });
  }
}

async function getLockerServerConfig(forceRefresh = false): Promise<LockerServerConfig> {
  const now = Date.now();
  if (!forceRefresh && cachedConfig && cachedConfig.config.password && now - cachedConfig.fetchedAt < CONFIG_TTL_MS) {
    return cachedConfig.config;
  }

  let storedBaseUrl = '';
  let storedUsername = '';
  let storedPassword = '';
  let storedExpiryHours: number | undefined;
  let storedTimezone: string | undefined;

  const skipFirestore =
    (lastLockerConfigQuotaErrAt > 0 && now - lastLockerConfigQuotaErrAt < 5 * 60_000) ||
    isQuotaShieldActive('inzanathletics');

  if (!skipFirestore) {
    try {
      const inzanDb = getInzanFirestore();
      const snap = await inzanDb.collection('settings').doc('inzan_locker_config').get();
      recordFirestoreReads('inzanathletics', 1);
      if (snap.exists) {
        const snapData = snap.data();
        const extracted = extractLockerConfigFromSettingsDoc(snapData);
        storedBaseUrl = extracted.baseUrl;
        storedUsername = extracted.username;
        storedPassword = extracted.password;
        if (Number(snapData?.lockerExpiryHours) > 0) {
          storedExpiryHours = Number(snapData?.lockerExpiryHours);
        }
        if (snapData?.timezone) {
          storedTimezone = String(snapData.timezone).trim() || undefined;
        }
      }
    } catch (err) {
      if (isFirestoreQuotaOrUnavailableError(err)) {
        lastLockerConfigQuotaErrAt = Date.now();
        markQuotaExhausted('inzanathletics', (err as any)?.message);
      }
      console.error('[API] [InzanLockers] Failed reading settings/inzan_locker_config:', err);
    }
  }

  if (!storedPassword) {
    try {
      const backup = await getCachedBackupSnapshot('inzanathletics');
      const backupCfg = backup?.collections?.settings?.['inzan_locker_config'];
      if (backupCfg) {
        const extracted = extractLockerConfigFromSettingsDoc(backupCfg);
        if (!storedBaseUrl && extracted.baseUrl) storedBaseUrl = extracted.baseUrl;
        if (!storedUsername && extracted.username) storedUsername = extracted.username;
        if (!storedPassword && extracted.password) storedPassword = extracted.password;
        if (!storedExpiryHours && Number(backupCfg?.lockerExpiryHours) > 0) {
          storedExpiryHours = Number(backupCfg?.lockerExpiryHours);
        }
        if (!storedTimezone && backupCfg?.timezone) {
          storedTimezone = String(backupCfg.timezone).trim() || undefined;
        }
      }
    } catch (backupErr) {
      console.warn('[API] [InzanLockers] KV backup config fallback failed:', backupErr);
    }
  }

  const baseUrl = (process.env.INZAN_LOCKER_URL || storedBaseUrl || DEFAULT_LOCKER_BASE_URL).replace(/\/+$/, '');
  const username = process.env.INZAN_LOCKER_USERNAME || storedUsername || DEFAULT_LOCKER_USERNAME;
  const password = process.env.INZAN_LOCKER_PASSWORD || storedPassword || '';

  const config: LockerServerConfig = {
    baseUrl,
    username,
    password,
    ...(storedExpiryHours ? { lockerExpiryHours: storedExpiryHours } : {}),
    ...(storedTimezone ? { timezone: storedTimezone } : {}),
  };
  if (password) {
    cachedConfig = { config, fetchedAt: Date.now() };
  }
  return config;
}

async function getLockerServerJwt(forceLogin = false): Promise<{ token: string; baseUrl: string }> {
  const config = await getLockerServerConfig(forceLogin);
  if (
    !forceLogin &&
    cachedJwt &&
    cachedJwt.baseUrl === config.baseUrl &&
    Date.now() < cachedJwt.expiresAt
  ) {
    return { token: cachedJwt.token, baseUrl: config.baseUrl };
  }

  if (!config.password) {
    throw new Error(
      'Inzan Locker Server credentials are not configured in settings/inzan_locker_config or INZAN_LOCKER_PASSWORD.'
    );
  }

  const loginRes = await fetch(`${config.baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: config.username,
      password: config.password,
      rememberMe: true,
    }),
    signal: AbortSignal.timeout(2500),
  });

  const text = await loginRes.text();
  let data: any = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text };
  }

  if (!loginRes.ok || !data?.token) {
    const authErr: any = new Error(
      data?.error || data?.message || `Locker server login failed (HTTP ${loginRes.status})`
    );
    authErr.status = loginRes.status === 401 || loginRes.status === 403 ? 401 : loginRes.status || 502;
    throw authErr;
  }

  const resolvedRole =
    String(data?.user?.role || '').toLowerCase() ||
    (config.username.toLowerCase() === 'frontdesk' ? 'frontdesk' : 'admin');

  cachedJwt = {
    token: String(data.token),
    baseUrl: config.baseUrl,
    role: resolvedRole,
    expiresAt: Date.now() + JWT_TTL_MS,
  };

  return { token: cachedJwt.token, baseUrl: config.baseUrl };
}

async function isFrontdeskSession(): Promise<boolean> {
  const cfg = await getLockerServerConfig();
  if (cachedJwt && cachedJwt.baseUrl === cfg.baseUrl && Date.now() < cachedJwt.expiresAt) {
    return cachedJwt.role === 'frontdesk';
  }
  return String(cfg.username || '').toLowerCase() === 'frontdesk';
}

function makeFrontdeskRequestId(_prefix = 'crm'): string {
  return crypto.randomUUID();
}

async function resolvePublicSessionTokenForLocker(
  lockerId: number,
  existingDoc?: Record<string, any> | null
): Promise<string | null> {
  let docData = existingDoc || inMemoryLockerDocsById.get(String(lockerId)) || null;
  if (!docData) {
    const found = await safeReadLockerDoc({ lockerId });
    if (found) docData = found.data;
  }
  if (docData?.sessionToken) {
    return String(docData.sessionToken).trim();
  }
  if (docData?.code) {
    try {
      const unlockRes = await lockerApiRequest('/api/public/unlock', {
        method: 'POST',
        body: { pin: String(docData.code).trim() },
        isPublic: true,
      });
      const tok = unlockRes.data?.session?.token ? String(unlockRes.data.session.token) : null;
      if (tok) {
        await safeMirrorLockerDoc(lockerId, { sessionToken: tok, updatedAt: new Date().toISOString() });
        return tok;
      }
    } catch {
      // PIN may have expired or already unlinked
    }
  }
  return null;
}

async function reissueAndLinkFrontdeskSessionToken(
  lockerId: number
): Promise<{ token: string; pin: string } | null> {
  try {
    const reissueRes = await lockerApiRequest('/api/frontdesk/reissue-pin', {
      method: 'POST',
      body: { locker_id: lockerId },
    });
    const pin = String(reissueRes.data?.pin || '').trim();
    if (!pin) return null;

    const unlockRes = await lockerApiRequest('/api/public/unlock', {
      method: 'POST',
      body: { pin },
      isPublic: true,
    });
    const token = String(unlockRes.data?.session?.token || '').trim();
    if (!token) return null;

    try {
      await safeMirrorLockerDoc(lockerId, { code: pin, sessionToken: token, updatedAt: new Date().toISOString() });
    } catch (fsErr) {
      console.warn(`[API] [InzanLockers] Mirror write skipped after reissue for #${lockerId}:`, (fsErr as any)?.message);
    }

    return { token, pin };
  } catch (err: any) {
    console.warn(`[API] [InzanLockers] Reissue & link failed for #${lockerId}:`, err?.message);
    return null;
  }
}

async function openLockerInFrontdeskMode(
  lockerId: number,
  existingDoc?: Record<string, any> | null
): Promise<{ data: any; pin?: string; reissuedPin?: boolean; method: string }> {
  // Tier 1: Try existing cached sessionToken or code (preserves member's current PIN)
  const existingToken = await resolvePublicSessionTokenForLocker(lockerId, existingDoc);
  if (existingToken) {
    try {
      const resOpen = await lockerApiRequest('/api/public/session/open', {
        method: 'POST',
        body: { token: existingToken },
        isPublic: true,
      });
      return { data: resOpen.data, method: 'session_token' };
    } catch (err: any) {
      console.warn(`[API] [InzanLockers] Existing token open failed for #${lockerId} (${err?.message}), falling back to PIN reissue.`);
    }
  }

  // Tier 2: Occupied/assigned locker without cached token (e.g. assigned at kiosk or expired token) -> reissue PIN + open
  const reissued = await reissueAndLinkFrontdeskSessionToken(lockerId);
  if (reissued?.token) {
    try {
      const resOpen = await lockerApiRequest('/api/public/session/open', {
        method: 'POST',
        body: { token: reissued.token },
        isPublic: true,
      });
      return {
        data: resOpen.data,
        pin: reissued.pin,
        reissuedPin: true,
        method: 'reissued_pin_session',
      };
    } catch (err: any) {
      console.warn(`[API] [InzanLockers] Reissued session open failed for #${lockerId}:`, err?.message);
    }
  }

  // Tier 3: Try direct open endpoints in case hardware server permits frontdesk direct door pulse
  for (const attempt of [
    { path: '/api/frontdesk/open', body: { locker_id: lockerId } },
    { path: '/api/frontdesk/command', body: { locker_id: lockerId, command: 'openlock' } },
    { path: `/api/lockers/${lockerId}/command`, body: { command: 'openlock' } },
  ]) {
    try {
      const resCmd = await lockerApiRequest(attempt.path, {
        method: 'POST',
        body: attempt.body,
      });
      return { data: resCmd.data, method: 'direct_command' };
    } catch (err: any) {
      // Fall through if 403/404/405/400
      if (err?.status && ![400, 403, 404, 405].includes(Number(err.status))) {
        console.warn(`[API] [InzanLockers] Direct open (${attempt.path}) error for #${lockerId}:`, err?.message);
      }
    }
  }

  // Note: Do NOT call /api/frontdesk/assign for an unassigned door pulse, because Aywana's
  // /api/frontdesk/assign allocates a random available locker in the group rather than the targeted lockerId.
  const snap = await fetchLockerSnapshotData().catch(() => null);
  const hwLocker = (snap?.lockers || []).find((l: any) => Number(l.id) === Number(lockerId));
  const hwStatus = String(hwLocker?.status || '').toLowerCase();
  const isAvailable = Boolean(hwLocker) && hwStatus === 'available' && hwLocker?.has_assignment !== true;

  const finalErr: any = new Error(
    isAvailable
      ? 'Door is Available in Frontdesk mode — assign a member first to issue a PIN/open, or configure Admin credentials in Heartbeat & Settings to pulse empty doors directly.'
      : 'Remote unlock failed in frontdesk mode (no active PIN session and server rejected direct open). Release/re-assign this locker or configure Admin credentials in Heartbeat & Settings.'
  );
  finalErr.status = 400;
  throw finalErr;
}

async function executeViaDirectHttp<T = any>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
    body?: any;
    isPublic?: boolean;
    retried?: boolean;
    timeoutMs?: number;
  } = {}
): Promise<{ data: T; baseUrl: string }> {
  const method = options.method || 'GET';
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const timeoutMs = options.timeoutMs || 3000;

  let baseUrl: string;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  if (options.isPublic) {
    const cfg = await getLockerServerConfig();
    baseUrl = cfg.baseUrl;
  } else {
    const auth = await getLockerServerJwt(false);
    baseUrl = auth.baseUrl;
    headers.Authorization = `Bearer ${auth.token}`;
  }

  const res = await fetch(`${baseUrl}${normalizedPath}`, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (res.status === 502 || res.status === 503 || res.status === 504 || res.status === 530) {
    throw new Error(`Tunnel gateway error HTTP ${res.status}`);
  }

  if ((res.status === 401 || res.status === 403) && !options.isPublic && !options.retried) {
    const freshAuth = await getLockerServerJwt(true);
    headers.Authorization = `Bearer ${freshAuth.token}`;
    const retryRes = await fetch(`${freshAuth.baseUrl}${normalizedPath}`, {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const retryText = await retryRes.text();
    let retryData: any = {};
    try {
      retryData = retryText ? JSON.parse(retryText) : {};
    } catch {
      retryData = { error: retryText };
    }
    if (!retryRes.ok) {
      const err: any = new Error(
        retryData?.error || retryData?.reason || retryData?.message || `Locker server HTTP ${retryRes.status}`
      );
      err.status = retryRes.status;
      err.payload = retryData;
      throw err;
    }
    if (method !== 'GET') lastMutationAt = Date.now();
    lastDirectTunnelFailureAt = 0;
    return { data: retryData as T, baseUrl: freshAuth.baseUrl };
  }

  const text = await res.text();
  let data: any = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text };
  }

  if (!res.ok) {
    const err: any = new Error(
      data?.error || data?.reason || data?.message || `Locker server HTTP ${res.status}`
    );
    err.status = res.status;
    err.payload = data;
    throw err;
  }

  if (method !== 'GET') lastMutationAt = Date.now();
  lastDirectTunnelFailureAt = 0;
  return { data: data as T, baseUrl };
}

function clearMemberStatusCache(clientId?: string | null): void {
  const key = String(clientId || '').trim();
  if (key) {
    memberStatusCache.delete(key);
  } else {
    memberStatusCache.clear();
  }
}

export function isHardwareLockerUsable(locker: any): boolean {
  if (!locker) return false;
  if (String(locker.status || '').toLowerCase() === 'maintenance') return false;
  if (String(locker.location || '').trim().toLowerCase() === 'auto-discovered') return false;
  const name = String(locker.name || '').trim();
  if (/^(?:f?spare|mspare|relay\s*\d+)|reader/i.test(name)) return false;
  return true;
}

export function isHardwareLockerAssignable(locker: any): boolean {
  return (
    isHardwareLockerUsable(locker) &&
    String(locker.status || '').toLowerCase() === 'available' &&
    Number(locker.is_online) === 1 &&
    locker.assignment_available !== 0 &&
    locker.has_assignment !== true
  );
}

export function normalizeFrontdeskAreas(rawAreas: unknown): Array<{
  id: number;
  name: string;
  slug: 'men' | 'women' | 'lockers';
  available: number;
}> {
  const list = Array.isArray(rawAreas)
    ? rawAreas
    : Array.isArray((rawAreas as any)?.areas)
    ? (rawAreas as any).areas
    : Array.isArray((rawAreas as any)?.data)
    ? (rawAreas as any).data
    : [];

  return list
    .filter((a: any) => a && Number.isFinite(Number(a.id)))
    .map((a: any) => {
      const id = Number(a.id);
      const name = String(a.name || (id === 41 ? 'Women' : id === 40 ? 'Men' : `Area ${id}`)).trim();
      const lower = name.toLowerCase();
      const slug: 'men' | 'women' | 'lockers' =
        lower.includes('women') || lower.includes('female') || id === 41
          ? 'women'
          : lower.includes('men') || lower.includes('male') || id === 40
          ? 'men'
          : 'lockers';
      return {
        id,
        name,
        slug,
        available: Math.max(0, Number(a.available) || 0),
      };
    });
}

export function normalizeFrontdeskLogsPayload(raw: any, period = '24h') {
  return {
    enabled: Boolean(raw?.enabled ?? true),
    generatedAt: raw?.generatedAt || new Date().toISOString(),
    sampledAt: raw?.sampledAt || null,
    period: String(raw?.window?.period || period || '24h'),
    timezone: String(raw?.window?.timezone || 'Africa/Cairo'),
    fleetSummary: raw?.fleetSummary || null,
    status: String(raw?.outages?.status || 'ok'),
    headline: String(raw?.outages?.headline || ''),
    subline: String(raw?.outages?.subline || ''),
    now: raw?.outages?.now || null,
    windowSummary: raw?.outages?.windowSummary || null,
    stories: Array.isArray(raw?.outages?.stories) ? raw.outages.stories.slice(0, 25) : [],
  };
}

export function buildMemberGroupsSummary(rawGroups: any[], rawLockers: any[]) {
  const lockers = Array.isArray(rawLockers) ? rawLockers : [];
  const groups = Array.isArray(rawGroups) ? rawGroups : [];

  return groups.map((g: any) => {
    const lockerIdSet = new Set(Array.isArray(g.locker_ids) ? g.locker_ids.map(Number) : []);
    const groupLockers = lockers.filter((l: any) => lockerIdSet.has(Number(l.id)));
    const usableLockers = groupLockers.filter(isHardwareLockerUsable);
    const availableOnline = usableLockers.filter(isHardwareLockerAssignable).length;
    const occupiedCount = usableLockers.filter(
      (l: any) => String(l.status || '').toLowerCase() === 'occupied' || l.has_assignment === true
    ).length;
    const maintenanceCount = groupLockers.length - usableLockers.length;

    return {
      id: g.id,
      name: g.name,
      slug: g.slug,
      color: g.color || '#3B82F6',
      availableOnline,
      total: usableLockers.length,
      occupiedCount,
      maintenanceCount,
    };
  });
}

export function normalizeFrontdeskSnapshot(
  rawData: { lockers?: any[]; controllers?: any[]; groups?: any[] } | null | undefined
) {
  const lockers: any[] = Array.isArray(rawData?.lockers) ? rawData!.lockers : [];
  const existingLockerIds = new Set(lockers.map((l: any) => Number(l.id)));
  const rawGroups: any[] = Array.isArray(rawData?.groups) ? rawData!.groups : [];
  const rawControllers: any[] = Array.isArray(rawData?.controllers) ? rawData!.controllers : [];

  const groups = rawGroups.map((g: any) => {
    const nameLower = String(g?.name || '').toLowerCase();
    const isWomen = nameLower.includes('women') || nameLower.includes('female') || g?.id === 41;
    const isMen = !isWomen && (nameLower.includes('men') || nameLower.includes('male') || g?.id === 40);
    return {
      id: Number(g.id),
      name: String(g.name || (isWomen ? 'Women' : 'Men')),
      description: String(g.description || (isWomen ? "Women's Locker Room" : "Men's Locker Room")),
      color: String(g.color || (isWomen ? '#DB2777' : '#3B82F6')),
      slug: String(g.slug || (isWomen ? 'women' : isMen ? 'men' : 'lockers')),
      is_system: g.is_system ?? 1,
      locker_ids: Array.isArray(g.locker_ids)
        ? g.locker_ids.map(Number).filter((id: number) => existingLockerIds.has(id))
        : [],
    };
  });

  const controllers = rawControllers.map((c: any) => ({
    id: Number(c.id),
    hostname: String(c.hostname || c.name || `Controller-${c.id}`),
    name: String(c.name || c.hostname || `Controller-${c.id}`),
    protocol: String(c.protocol || 'aywana'),
    manufacturer: String(c.manufacturer || 'Aywana'),
    model: String(c.model || 'Smart Locker Relay'),
    sw_version: String(c.sw_version || 'frontdesk'),
    channel_count: Number(c.channel_count || lockers.filter((l) => l.controller_id === c.id).length || 0),
    ip_address: String(c.ip_address || ''),
    is_online: Number(c.is_online ? 1 : 0),
    last_seen: c.last_seen || null,
    last_telemetry: c.last_telemetry || null,
    availability_topic: c.availability_topic || null,
    gender: c.gender || (String(c.hostname || '').toLowerCase().includes('female') ? 'women' : 'men'),
  }));

  const onlineList = lockers.filter((l) => Number(l?.is_online) === 1);
  const offlineList = lockers.filter((l) => Number(l?.is_online) !== 1);
  let latestHb: string | null = null;
  for (const l of lockers) {
    if (l?.last_heartbeat && (!latestHb || String(l.last_heartbeat) > latestHb)) {
      latestHb = String(l.last_heartbeat);
    }
  }

  const heartbeat = {
    total: lockers.length,
    online: onlineList.length,
    offline: offlineList.length,
    noHeartbeat: lockers.filter((l) => !l?.last_heartbeat).length,
    averageUptime: 0,
    lastHeartbeat: latestHb,
    lockersByStatus: {
      online: onlineList.map((l) => ({
        id: l.id,
        name: l.name || String(l.id),
        lastHeartbeat: l.last_heartbeat || '',
        uptime: 0,
      })),
      offline: offlineList.map((l) => ({
        id: l.id,
        name: l.name || String(l.id),
        lastHeartbeat: l.last_heartbeat || '',
        uptime: 0,
      })),
      noHeartbeat: lockers.filter((l) => !l?.last_heartbeat).map((l) => ({ id: l.id, name: l.name || String(l.id) })),
    },
  };

  return {
    baseUrl: 'https://inzan.tailaf3d90.ts.net',
    status: { mqtt: 'connected', connected: onlineList.length > 0, mode: 'frontdesk' },
    heartbeat,
    lockers,
    groups,
    controllers,
    readers: [] as any[],
    users: [] as any[],
    settings: { mode: 'frontdesk' },
    lockerExpiryHours: 3,
  };
}

async function fetchLockerSnapshotData() {
  if (await isFrontdeskSession()) {
    const res = await lockerApiRequest<{ lockers?: any[]; controllers?: any[]; groups?: any[] }>(
      '/api/frontdesk/lockers'
    );
    const normalized = normalizeFrontdeskSnapshot(res.data);
    return { ...normalized, baseUrl: res.baseUrl };
  }

  try {
    const [
      statusRes,
      heartbeatRes,
      lockersRes,
      groupsRes,
      controllersRes,
      readersRes,
      usersRes,
      settingsRes,
      expiryRes,
    ] = await Promise.all([
      lockerApiRequest('/api/status'),
      lockerApiRequest('/api/heartbeat-status'),
      lockerApiRequest('/api/lockers'),
      lockerApiRequest('/api/groups'),
      lockerApiRequest('/api/controllers'),
      lockerApiRequest('/api/readers'),
      lockerApiRequest('/api/users'),
      lockerApiRequest('/api/settings'),
      lockerApiRequest('/api/settings/locker-expiry'),
    ]);

    return {
      baseUrl: statusRes.baseUrl,
      status: statusRes.data,
      heartbeat: heartbeatRes.data,
      lockers: Array.isArray(lockersRes.data) ? lockersRes.data : lockersRes.data?.data || [],
      groups: Array.isArray(groupsRes.data) ? groupsRes.data : groupsRes.data?.data || [],
      controllers: Array.isArray(controllersRes.data) ? controllersRes.data : controllersRes.data?.data || [],
      readers: Array.isArray(readersRes.data) ? readersRes.data : readersRes.data?.data || [],
      users: Array.isArray(usersRes.data) ? usersRes.data : usersRes.data?.data || [],
      settings: settingsRes.data,
      lockerExpiryHours: Number(expiryRes.data?.lockerExpiryHours) || 3,
    };
  } catch (err: any) {
    if (err?.status === 404) {
      const res = await lockerApiRequest<{ lockers?: any[]; controllers?: any[]; groups?: any[] }>(
        '/api/frontdesk/lockers'
      );
      const normalized = normalizeFrontdeskSnapshot(res.data);
      return { ...normalized, baseUrl: res.baseUrl };
    }
    throw err;
  }
}

async function lockerApiRequest<T = any>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
    body?: any;
    isPublic?: boolean;
    retried?: boolean;
  } = {}
): Promise<{ data: T; baseUrl: string }> {
  const method = options.method || 'GET';
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;

  // 1. If the macOS Outbound Bridge pushed a fresh snapshot (< 25s old) and no mutation occurred since, serve GET immediately
  const snap = await getBridgeSnapshot();
  const bridgeOnline =
    Date.now() - lastBridgeHeartbeatAt < 90_000 || Boolean(snap && Date.now() - snap.pushedAt < 90_000);
  if (method === 'GET' && snap && Date.now() - snap.pushedAt < 25_000 && snap.pushedAt >= lastMutationAt) {
    const cachedVal = getCachedEndpointFromBridgeSnapshot(normalizedPath, snap);
    if (cachedVal !== undefined) {
      return {
        data: cachedVal as T,
        baseUrl: snap.tunnelUrl || snap.localUrl || 'https://inzan.tailaf3d90.ts.net',
      };
    }
  }

  // 2. PRIMARY: Try direct HTTPS to public Tailscale link (https://inzan.tailaf3d90.ts.net)
  // Skip waiting on a dead tunnel for 60s when recent calls failed and fall back immediately.
  if (Date.now() - lastDirectTunnelFailureAt < 60_000 && bridgeOnline) {
    return executeViaMacosBridge<T>(normalizedPath, method, options.body, options.isPublic);
  }
  try {
    return await executeViaDirectHttp<T>(normalizedPath, options);
  } catch (directErr: any) {
    // If it's a valid 4xx business error from the locker server (e.g. 404 Locker Not Found, 400 Bad Request, 409 In Use),
    // rethrow immediately — the server responded properly with a domain rejection.
    if (directErr?.status && directErr.status >= 400 && directErr.status < 500) {
      throw directErr;
    }
    lastDirectTunnelFailureAt = Date.now();
    console.warn(
      `[API] [InzanLockers] Direct request to https://inzan.tailaf3d90.ts.net failed (${method} ${normalizedPath}: ${directErr?.message}). Falling back to macOS Local Bridge...`
    );

    // 3. FALLBACK: Route through macOS Local Bridge if online
    if (bridgeOnline) {
      return executeViaMacosBridge<T>(normalizedPath, method, options.body, options.isPublic);
    }

    throw directErr;
  }
}

function mapHardwareStatusToCrmStatus(status?: string | null): 'Available' | 'Assigned' | 'Maintenance' {
  const s = String(status || '').toLowerCase();
  if (s === 'maintenance') return 'Maintenance';
  if (s === 'occupied' || s === 'in-use' || s === 'assigned') return 'Assigned';
  return 'Available';
}

let lastLockersMapLoadedAt = 0;

export async function syncHardwareLockersToFirestore(params: {
  lockers: any[];
  users: any[];
  groups: any[];
}): Promise<{
  enrichedLockers: any[];
  firestoreMap: Map<string, Record<string, any>>;
}> {
  const inzanDb = getInzanFirestore();
  if (!cachedFirestoreLockersMap || (lastMutationAt > lastLockersMapLoadedAt && !isQuotaShieldActive('inzanathletics'))) {
    const loadedMap = new Map<string, Record<string, any>>();
    let loadedFromFirestore = false;
    if (!isQuotaShieldActive('inzanathletics')) {
      try {
        const existingSnap = await inzanDb.collection('lockers').get();
        recordFirestoreReads('inzanathletics', Math.max(1, existingSnap.size));
        existingSnap.forEach((doc) => {
          loadedMap.set(doc.id, doc.data());
        });
        loadedFromFirestore = true;
      } catch (err: any) {
        if (isFirestoreQuotaOrUnavailableError(err)) {
          markQuotaExhausted('inzanathletics', err?.message);
        } else {
          console.warn('[API] [InzanLockers] syncHardwareLockersToFirestore Firestore read skipped:', err?.message || err);
        }
      }
    }
    if (!loadedFromFirestore) {
      try {
        const backup = await getCachedBackupSnapshot('inzanathletics');
        const backupLockers = backup?.collections?.lockers;
        if (backupLockers && typeof backupLockers === 'object') {
          for (const [docId, docData] of Object.entries(backupLockers)) {
            if (docData && typeof docData === 'object') {
              loadedMap.set(docId, docData as Record<string, any>);
            }
          }
        }
      } catch {
        // ignore backup fallback error
      }
    }
    cachedFirestoreLockersMap = loadedMap;
    lastLockersMapLoadedAt = Date.now();
  }
  const firestoreMap = cachedFirestoreLockersMap;
  for (const [memId, memDoc] of inMemoryLockerDocsById.entries()) {
    firestoreMap.set(memId, { ...(firestoreMap.get(memId) || {}), ...memDoc });
  }

  const userById = new Map<number, any>();
  const userByLockerId = new Map<number, any>();
  for (const u of params.users) {
    if (typeof u?.id === 'number') {
      userById.set(u.id, u);
    }
    if (typeof u?.locker_id === 'number') {
      userByLockerId.set(u.locker_id, u);
    }
  }

  const groupByLockerId = new Map<number, any>();
  for (const g of params.groups) {
    if (Array.isArray(g?.locker_ids)) {
      for (const lid of g.locker_ids) {
        groupByLockerId.set(Number(lid), g);
      }
    }
  }

  const nowIso = new Date().toISOString();
  const docsToUpsert: Array<{ id: string; data: Record<string, any> }> = [];
  const docsToDelete: string[] = [];
  const enrichedLockers: any[] = [];

  for (const locker of params.lockers) {
    const rawName = String(locker.name || locker.locker_id || locker.id || '').trim();
    if (/reader/i.test(rawName) || /reader/i.test(String(locker.locker_id || ''))) {
      if (firestoreMap.has(String(locker.id))) {
        docsToDelete.push(String(locker.id));
      }
      continue;
    }

    const docId = String(locker.id);
    const existing = firestoreMap.get(docId) || {};
    const occupant =
      (locker.user_id ? userById.get(Number(locker.user_id)) : null) ||
      userByLockerId.get(Number(locker.id)) ||
      null;
    const group = groupByLockerId.get(Number(locker.id)) || null;
    const crmStatus = mapHardwareStatusToCrmStatus(locker.status);
    const isOccupied = crmStatus === 'Assigned';

    const isFemale =
      /^F\d/i.test(rawName) ||
      String(locker.gender || '').toLowerCase() === 'women' ||
      String(group?.slug || '').toLowerCase() === 'women' ||
      String(group?.name || '').toLowerCase() === 'women';
    const isMale =
      !isFemale &&
      (/^M\d/i.test(rawName) ||
        String(locker.gender || '').toLowerCase() === 'men' ||
        String(group?.slug || '').toLowerCase() === 'men' ||
        String(group?.name || '').toLowerCase() === 'men');

    const resolvedGender = isFemale ? 'women' : isMale ? 'men' : locker.gender || null;
    const resolvedBranch = isFemale
      ? "Women's Lockers (F)"
      : isMale
      ? "Men's Lockers (M)"
      : existing.branch || 'Garden 8';

    const occupantFullName = occupant
      ? `${occupant.first_name || ''} ${occupant.last_name || ''}`.trim()
      : '';

    const resolvedClientId = isOccupied
      ? String(existing.assignedTo || occupant?.gym_id || (occupant ? `guest_${occupant.id}` : '')).trim()
      : '';
    const resolvedClientName = isOccupied
      ? String(existing.assignedToName || occupantFullName || occupant?.username || '').trim()
      : '';
    const resolvedPin = isOccupied ? String(existing.code || '') : '';
    const resolvedSessionToken = isOccupied ? String(existing.sessionToken || '') : '';
    const resolvedExpiresAt = isOccupied
      ? occupant?.valid_until || existing.expiresAt || null
      : null;

    const enriched = {
      ...locker,
      gender: resolvedGender,
      occupant: occupant || null,
      group: group
        ? {
            id: group.id,
            name: group.name,
            description: group.description || '',
            color: group.color || (isFemale ? '#EC4899' : '#3B82F6'),
            slug: group.slug,
            is_system: group.is_system,
            locker_ids: group.locker_ids || [],
          }
        : isFemale
        ? { id: 41, name: 'Women', description: "Women's Locker Room", color: '#EC4899', slug: 'women', is_system: 1, locker_ids: [] }
        : isMale
        ? { id: 40, name: 'Men', description: "Men's Locker Room", color: '#3B82F6', slug: 'men', is_system: 1, locker_ids: [] }
        : null,
      crmClientId: resolvedClientId || null,
      crmClientName: resolvedClientName || null,
      crmPin: resolvedPin || null,
      crmRfidTag: isOccupied ? (occupant?.rfid_tag || existing.rfidTag || null) : null,
    };
    enrichedLockers.push(enriched);

    const firestoreDoc: Record<string, any> = {
      id: docId,
      hardwareId: Number(locker.id),
      locker_id: locker.locker_id || docId,
      number: rawName,
      branch: resolvedBranch,
      location: locker.location || '',
      status: crmStatus,
      hardwareStatus: locker.status || 'available',
      isOnline: locker.is_online === 1,
      lastHeartbeat: locker.last_heartbeat || null,
      ipAddress: locker.ip_address || null,
      controllerId: locker.controller_id ?? null,
      channel: locker.channel ?? null,
      protocol: locker.protocol || null,
      relayState: locker.relay_state || 'OFF',
      gender: resolvedGender,
      groupId: group?.id ?? (isFemale ? 41 : isMale ? 40 : null),
      groupName: group?.name ?? (isFemale ? 'Women' : isMale ? 'Men' : null),
      groupColor: group?.color ?? (isFemale ? '#EC4899' : '#3B82F6'),
      hardwareUserId: isOccupied ? (occupant?.id ?? locker.user_id ?? null) : null,
      assignedTo: resolvedClientId,
      assignedToName: resolvedClientName,
      code: resolvedPin,
      sessionToken: resolvedSessionToken,
      expiresAt: resolvedExpiresAt,
      updatedAt: nowIso,
    };

    const hasChanged =
      !existing.id ||
      existing.status !== firestoreDoc.status ||
      existing.hardwareStatus !== firestoreDoc.hardwareStatus ||
      existing.isOnline !== firestoreDoc.isOnline ||
      existing.relayState !== firestoreDoc.relayState ||
      existing.hardwareUserId !== firestoreDoc.hardwareUserId ||
      existing.assignedTo !== firestoreDoc.assignedTo ||
      existing.assignedToName !== firestoreDoc.assignedToName ||
      existing.code !== firestoreDoc.code ||
      existing.expiresAt !== firestoreDoc.expiresAt ||
      existing.number !== firestoreDoc.number ||
      existing.groupId !== firestoreDoc.groupId;

    if (hasChanged) {
      docsToUpsert.push({ id: docId, data: firestoreDoc });
      firestoreMap.set(docId, firestoreDoc);
    }
  }

  if (!isQuotaShieldActive('inzanathletics')) {
    for (const delId of docsToDelete) {
      try {
        await inzanDb.collection('lockers').doc(delId).delete();
        firestoreMap.delete(delId);
      } catch (err: any) {
        if (isFirestoreQuotaOrUnavailableError(err)) {
          markQuotaExhausted('inzanathletics', err?.message);
          break;
        }
      }
    }

    // Commit in batches of 400 (only changed documents!)
    if (!isQuotaShieldActive('inzanathletics')) {
      const BATCH_SIZE = 400;
      for (let i = 0; i < docsToUpsert.length; i += BATCH_SIZE) {
        const chunk = docsToUpsert.slice(i, i + BATCH_SIZE);
        const batch = inzanDb.batch();
        for (const item of chunk) {
          const ref = inzanDb.collection('lockers').doc(item.id);
          batch.set(ref, stripUndefinedDeep(item.data), { merge: true });
        }
        try {
          await batch.commit();
        } catch (err: any) {
          if (isFirestoreQuotaOrUnavailableError(err)) {
            markQuotaExhausted('inzanathletics', err?.message);
            break;
          }
          console.warn('[API] [InzanLockers] Batch locker sync warning:', err?.message || err);
        }
      }
    }
  }

  return { enrichedLockers, firestoreMap };
}

async function writeLockerAuditLog(
  caller: AuthenticatedCaller,
  action: 'CREATE' | 'UPDATE' | 'DELETE' | 'OVERRIDE',
  entityId: string,
  details: string
): Promise<void> {
  if (isQuotaShieldActive('inzanathletics')) return;
  try {
    const inzanDb = getInzanFirestore();
    await inzanDb.collection('auditLogs').add({
      userId: caller.uid,
      userName: caller.name,
      action,
      entityType: 'SYSTEM',
      entityId: String(entityId),
      details,
      timestamp: new Date().toISOString(),
    });
  } catch (err: any) {
    if (isFirestoreQuotaOrUnavailableError(err)) {
      markQuotaExhausted('inzanathletics', err?.message);
    }
    console.error('[API] [InzanLockers] Failed writing audit log:', err);
  }
}

export function canCallerAccessClientLocker(caller: AuthenticatedCaller, targetClientId?: string | null): boolean {
  if (caller.isStaff) return true;
  if (!targetClientId) return false;
  const normalizedTarget = String(targetClientId).trim();
  if (!normalizedTarget) return false;
  if (caller.uid === normalizedTarget) return true;
  if (caller.clientDocId && caller.clientDocId === normalizedTarget) return true;
  if (caller.clientRecordId && caller.clientRecordId === normalizedTarget) return true;
  const boundTarget = inMemoryUidToClientId.get(caller.uid);
  if (boundTarget) {
    return boundTarget === normalizedTarget;
  }
  if (caller.quotaDegraded) {
    inMemoryUidToClientId.set(caller.uid, normalizedTarget);
    return true;
  }
  return false;
}

// ============================================================================
// 1. GET /overview (Staff)
// ============================================================================
inzanLockerRouter.get('/overview', async (req: Request, res: Response) => {
  try {
    if (!(await verifyInzanTenantRequest(req, res))) return;
    const caller = await authenticateInzanCaller(req);
    if (!caller || !caller.isStaff) {
      res.status(403).json({ error: 'Forbidden: Staff access required for locker overview.' });
      return;
    }

    const cfg = await getLockerServerConfig().catch(() => null);
    const frontdesk = await isFrontdeskSession().catch(() => false);
    const [snapshot, areasRes] = await Promise.all([
      fetchLockerSnapshotData(),
      lockerApiRequest('/api/frontdesk/areas').catch(() => null),
    ]);
    const areas = normalizeFrontdeskAreas(areasRes?.data);
    const rawLockers = snapshot.lockers;
    const rawGroups = snapshot.groups;
    const rawControllers = snapshot.controllers;
    const rawReaders = snapshot.readers;
    const rawUsers = snapshot.users;

    const { enrichedLockers } = await syncHardwareLockersToFirestore({
      lockers: rawLockers,
      users: rawUsers,
      groups: rawGroups,
    });

    const enrichedControllers = rawControllers.map((ctrl: any) => {
      const matchedGroup =
        ctrl.group ||
        rawGroups.find(
          (g: any) =>
            (ctrl.gender && g.slug === ctrl.gender) ||
            (Array.isArray(ctrl.lockers) &&
              ctrl.lockers.some((cl: any) => Array.isArray(g.locker_ids) && g.locker_ids.includes(cl.id))) ||
            rawLockers.some(
              (l: any) => Number(l.controller_id) === Number(ctrl.id) && Array.isArray(g.locker_ids) && g.locker_ids.includes(l.id)
            )
        ) ||
        null;
      return {
        ...ctrl,
        group: matchedGroup ? { id: matchedGroup.id, name: matchedGroup.name, color: matchedGroup.color } : null,
      };
    });

    const bridgeSnap = await getBridgeSnapshot();
    const bridgeOnline =
      Date.now() - lastBridgeHeartbeatAt < 90_000 || Boolean(bridgeSnap && Date.now() - bridgeSnap.pushedAt < 90_000);
    const lastSeenIso =
      lastBridgeHeartbeatAt > (bridgeSnap?.pushedAt || 0)
        ? new Date(lastBridgeHeartbeatAt).toISOString()
        : bridgeSnap?.pushedAtIso || null;
    const hostProto = req.headers['x-forwarded-proto'] || req.protocol || 'https';
    const hostName = req.get('host') || 'admin.inzanathletics.com';
    const configuredBridgeOrigin = (process.env.INZAN_BRIDGE_CRM_URL || '').trim().replace(/\/+$/, '');
    const crmOrigin = hostName.includes('localhost')
      ? `${hostProto}://${hostName}`
      : (configuredBridgeOrigin || 'https://mitrixo-gateway.onrender.com');
    const installCommand = `curl -fsSL ${crmOrigin}/api/inzan/lockers/macos-bridge.sh | bash`;

    res.json({
      ok: true,
      serverUrl: snapshot.baseUrl,
      serverUsername: cfg?.username || DEFAULT_LOCKER_USERNAME,
      serverMode: frontdesk ? 'frontdesk' : 'admin',
      status: snapshot.status,
      heartbeat: snapshot.heartbeat,
      lockerExpiryHours: !frontdesk && snapshot.lockerExpiryHours
        ? snapshot.lockerExpiryHours
        : cfg?.lockerExpiryHours || snapshot.lockerExpiryHours || 3,
      settings: cfg?.timezone
        ? { ...(snapshot.settings || {}), timezone: cfg.timezone }
        : snapshot.settings,
      lockers: enrichedLockers,
      groups: rawGroups,
      ...(areas.length > 0 ? { areas } : {}),
      controllers: enrichedControllers,
      readers: rawReaders,
      users: rawUsers,
      syncedAt: new Date().toISOString(),
      bridge: {
        online: bridgeOnline,
        lastSeen: lastSeenIso,
        localUrl: bridgeSnap?.localUrl || 'https://inzan.tailaf3d90.ts.net',
        tunnelUrl: bridgeSnap?.tunnelUrl || null,
        hostname: lastBridgeHostname || bridgeSnap?.hostname || null,
        installCommand,
      },
    });
  } catch (err: any) {
    console.error('[API] [InzanLockers] GET /overview error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Failed to fetch Inzan locker overview' });
  }
});

// ============================================================================
// 1A. GET /frontdesk-logs (Staff — live Wi-Fi RSSI, power cycles, & outage logs)
// ============================================================================
inzanLockerRouter.get('/frontdesk-logs', async (req: Request, res: Response) => {
  try {
    if (!(await verifyInzanTenantRequest(req, res))) return;
    const caller = await authenticateInzanCaller(req);
    if (!caller || !caller.isStaff) {
      res.status(403).json({ error: 'Forbidden: Staff access required for locker system logs.' });
      return;
    }

    const allowedPeriods = new Set(['1h', '6h', '24h', '7d', '30d', '90d']);
    const requestedPeriod = String(req.query.period || '24h').trim();
    const period = allowedPeriods.has(requestedPeriod) ? requestedPeriod : '24h';

    const { data } = await lockerApiRequest(`/api/frontdesk/logs?period=${encodeURIComponent(period)}`);
    res.json({
      ok: true,
      ...normalizeFrontdeskLogsPayload(data, period),
    });
  } catch (err: any) {
    console.error('[API] [InzanLockers] GET /frontdesk-logs error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Failed to fetch locker system logs' });
  }
});

// ============================================================================
// 1B. MACOS LOCAL BRIDGE & SELF-HEALING TUNNEL ENDPOINTS
// ============================================================================
async function verifyBridgeKey(req: Request): Promise<boolean> {
  const headerKey = String(
    req.headers['x-inzan-bridge-key'] ||
      (req.headers.authorization?.startsWith('Bearer ')
        ? req.headers.authorization.slice(7)
        : '') ||
      req.query.key ||
      ''
  ).trim();
  if (!headerKey) return false;

  const cfg = await getLockerServerConfig();
  if (cfg.password && headerKey === cfg.password) return true;

  if (cachedBridgeKeys && Date.now() - cachedBridgeKeys.fetchedAt < CONFIG_TTL_MS) {
    if (cachedBridgeKeys.keys.has(headerKey)) return true;
  }

  const keys = new Set<string>();
  if (cfg.password) keys.add(cfg.password);

  if (!isQuotaShieldActive('inzanathletics')) {
    try {
      const inzanDb = getInzanFirestore();
      const snap = await inzanDb.collection('settings').doc('inzan_locker_config').get();
      recordFirestoreReads('inzanathletics', 1);
      const data = snap.data();
      if (data?.bridgeKey) keys.add(String(data.bridgeKey).trim());
      if (data?.password) keys.add(String(data.password).trim());
      cachedBridgeKeys = { keys, fetchedAt: Date.now() };
      if (keys.has(headerKey)) return true;
    } catch (err: any) {
      if (isFirestoreQuotaOrUnavailableError(err)) {
        markQuotaExhausted('inzanathletics', err?.message);
      }
    }
  }

  try {
    const backup = await getCachedBackupSnapshot('inzanathletics');
    const backupCfg = backup?.collections?.settings?.['inzan_locker_config'];
    if (backupCfg?.bridgeKey) keys.add(String(backupCfg.bridgeKey).trim());
    if (backupCfg?.password) keys.add(String(backupCfg.password).trim());
    if (keys.size > 0) {
      cachedBridgeKeys = { keys, fetchedAt: Date.now() };
      if (keys.has(headerKey)) return true;
    }
  } catch {
    // ignore
  }
  return false;
}

// ============================================================================
// 1B2. LEADER LEASE (so multiple macOS bridge agents can run for HA without
// duplicating locker commands or snapshot pushes — only the lease holder is active,
// and only when Lockers are actively in use or due for a periodic refresh).
// ============================================================================
inzanLockerRouter.post('/bridge/lease', async (req: Request, res: Response) => {
  try {
    if (!(await verifyBridgeKey(req))) {
      res.status(401).json({ error: 'Unauthorized bridge key' });
      return;
    }
    const { agentId, hostname } = req.body || {};
    if (!agentId) {
      res.status(400).json({ error: 'agentId is required' });
      return;
    }
    const now = Date.now();
    const TTL_MS = 35_000;
    lastBridgeHeartbeatAt = now;
    if (hostname) lastBridgeHostname = String(hostname);

    let isLeaderCandidate = false;
    let leaderId: string | null = null;
    if (!inMemoryLeader || inMemoryLeader.expiresAtMs < now || inMemoryLeader.agentId === String(agentId)) {
      inMemoryLeader = {
        agentId: String(agentId),
        hostname: hostname ? String(hostname) : null,
        expiresAtMs: now + TTL_MS,
      };
      isLeaderCandidate = true;
      leaderId = String(agentId);
    } else {
      isLeaderCandidate = false;
      leaderId = inMemoryLeader.agentId;
    }

    // On-demand wake: only instruct the leader daemon to actively poll/push when Lockers
    // were accessed in the last 2 minutes, a command is queued, or snapshot is > 30 mins old.
    const shouldWakeBridge =
      now - lastLockerActivityAt < LOCKER_ACTIVITY_WINDOW_MS ||
      inMemoryBridgeCommands.size > 0 ||
      !latestBridgeSnapshot ||
      now - latestBridgeSnapshot.pushedAt > 30 * 60 * 1000;

    const isLeader = isLeaderCandidate && shouldWakeBridge;
    res.json({ ok: true, isLeader, leaderId, expiresAtMs: now + TTL_MS });
  } catch (err: any) {
    console.error('[API] [InzanLockers] POST /bridge/lease error:', err);
    res.status(500).json({ error: err.message || 'bridge lease failed' });
  }
});

/**
 * Exposed for the RedGITS sync router: whether the on-site macOS bridge agent is
 * currently online (either via heartbeat lease or recent snapshot push).
 */
export async function isInzanBridgeOnline(): Promise<{ online: boolean; lastSeenIso: string | null }> {
  try {
    const now = Date.now();
    if (lastBridgeHeartbeatAt > 0 && now - lastBridgeHeartbeatAt < 90_000) {
      return { online: true, lastSeenIso: new Date(lastBridgeHeartbeatAt).toISOString() };
    }
    const snap = await getBridgeSnapshot();
    if (!snap) return { online: false, lastSeenIso: null };
    const online = now - snap.pushedAt < 90_000;
    return { online, lastSeenIso: (snap as any).pushedAtIso || null };
  } catch {
    return { online: false, lastSeenIso: null };
  }
}

// ============================================================================
// 1C. REDGITS ON-SITE AGENT ENDPOINTS (used by the macOS bridge agent)
// RedGITS rejects/stalls Google datacenter IPs, so the scrape is executed on the
// gym's site IP by agent.py; results are posted back and applied by
// src/routes/redgitsSync.ts which enqueues jobs into `redgitsAgentJobs`.
// ============================================================================
inzanLockerRouter.get('/redgits-agent/next', async (req: Request, res: Response) => {
  try {
    if (!(await verifyBridgeKey(req))) {
      res.status(401).json({ error: 'Unauthorized bridge key' });
      return;
    }
    const now = Date.now();
    lastBridgeHeartbeatAt = now;

    // Fast path: skip Firestore query unless a RedGITS job was enqueued or 5 minutes have elapsed.
    if (!hasPendingRedgitsJob && now - lastRedgitsFirestoreCheckAt < 5 * 60 * 1000) {
      res.json({ ok: true, job: null });
      return;
    }

    lastRedgitsFirestoreCheckAt = now;
    const inzanDb = getInzanFirestore();
    const pendingSnap = await inzanDb
      .collection('redgitsAgentJobs')
      .where('status', '==', 'pending')
      .limit(5)
      .get();

    if (pendingSnap.empty) {
      hasPendingRedgitsJob = false;
      res.json({ ok: true, job: null });
      return;
    }

    const job = await inzanDb.runTransaction(async (t) => {
      const docs = pendingSnap.docs
        .slice()
        .sort((a, b) => Number((a.data() as any)?.requestedAtMs || 0) - Number((b.data() as any)?.requestedAtMs || 0));
      const targetDoc = docs[0];
      if (!targetDoc) return null;
      const freshDoc = await t.get(targetDoc.ref);
      const d = freshDoc.data() as any;
      if (!d || d.status !== 'pending' || !d.requestedAtMs || now - d.requestedAtMs < 1000) return null;
      t.update(targetDoc.ref, { status: 'claimed', claimedAtMs: now });
      return d;
    });
    if (!job) {
      hasPendingRedgitsJob = pendingSnap.docs.length > 1;
      res.json({ ok: true, job: null });
      return;
    }
    hasPendingRedgitsJob = pendingSnap.docs.length > 1;
    res.json({
      ok: true,
      job: {
        syncId: job.syncId,
        mode: job.mode,
        username: job.username,
        password: job.password,
        fetches: job.fetches || [],
      },
    });
  } catch (err: any) {
    console.error('[API] [InzanLockers] GET /redgits-agent/next error:', err);
    res.status(500).json({ error: err.message || 'redgits-agent next failed' });
  }
});

// Gzipped+base64 endpoint bodies, base64 lengths are each well under Firestore's 1 MiB doc cap.
inzanLockerRouter.post('/redgits-agent/submit', express.json({ limit: '32mb' }), async (req: Request, res: Response) => {
  try {
    if (!(await verifyBridgeKey(req))) {
      res.status(401).json({ error: 'Unauthorized bridge key' });
      return;
    }
    const { syncId, ok, error, payloads } = req.body || {};
    if (!syncId) {
      res.status(400).json({ error: 'syncId is required' });
      return;
    }
    const inzanDb = getInzanFirestore();
    const jobRef = inzanDb.collection('redgitsAgentJobs').doc(String(syncId));
    if (!ok) {
      await jobRef.set({ status: 'failed', lastError: String(error || 'unknown on-site agent error'), finishedAtMs: Date.now() }, { merge: true });
      res.json({ ok: true });
      return;
    }
    const entries = Object.entries((payloads || {}) as Record<string, string>);
    if (entries.length === 0) {
      await jobRef.set({ status: 'failed', lastError: 'On-site agent delivered no payloads.', finishedAtMs: Date.now() }, { merge: true });
      res.json({ ok: true });
      return;
    }
    const batch = inzanDb.batch();
    for (const [key, gz] of entries) {
      const value = String(gz || '');
      if (!value || value.length > 900_000) {
        await jobRef.set({ status: 'failed', lastError: `Payload "${key}" missing or too large (${value.length}).`, finishedAtMs: Date.now() }, { merge: true });
        res.json({ ok: true });
        return;
      }
      batch.set(jobRef.collection('payloads').doc(key), { gz: value }, { merge: true });
    }
    batch.set(jobRef, { status: 'payload_ready', deliveredAtMs: Date.now(), deliveredKeys: entries.map(([k]) => k) }, { merge: true });
    await batch.commit();
    res.json({ ok: true });
  } catch (err: any) {
    console.error('[API] [InzanLockers] POST /redgits-agent/submit error:', err);
    res.status(500).json({ error: err.message || 'redgits-agent submit failed' });
  }
});

inzanLockerRouter.post('/bridge/push', async (req: Request, res: Response) => {
  try {
    if (!(await verifyBridgeKey(req))) {
      res.status(401).json({ error: 'Unauthorized bridge key' });
      return;
    }

    const body = req.body || {};
    const now = Date.now();
    lastBridgeHeartbeatAt = now;
    const nowIso = new Date(now).toISOString();
    const localUrl = String(body.localUrl || 'http://192.168.10.31:3701').trim();
    const tunnelUrl = body.tunnelUrl ? String(body.tunnelUrl).trim().replace(/\/+$/, '') : null;

    const prevSnap = await getBridgeSnapshot();
    const snap: LockerBridgeSnapshot = stripUndefinedDeep({
      pushedAt: now,
      pushedAtIso: nowIso,
      localUrl,
      tunnelUrl: tunnelUrl || prevSnap?.tunnelUrl || null,
      hostname: body.hostname ? String(body.hostname) : prevSnap?.hostname,
      status: body.status ?? prevSnap?.status ?? { mqtt: 'connected', connected: true },
      heartbeat: body.heartbeat ?? prevSnap?.heartbeat,
      lockers: Array.isArray(body.lockers) ? body.lockers : prevSnap?.lockers || [],
      groups: Array.isArray(body.groups) ? body.groups : prevSnap?.groups || [],
      controllers: Array.isArray(body.controllers) ? body.controllers : prevSnap?.controllers || [],
      readers: Array.isArray(body.readers) ? body.readers : prevSnap?.readers || [],
      users: Array.isArray(body.users) ? body.users : prevSnap?.users || [],
      settings: body.settings ?? prevSnap?.settings ?? {},
      lockerExpiryHours:
        Number(body.lockerExpiryHours || body.expiry?.lockerExpiryHours || prevSnap?.lockerExpiryHours) || 3,
    });

    latestBridgeSnapshot = snap;
    if (snap.hostname) lastBridgeHostname = snap.hostname;

    const inzanDb = getInzanFirestore();
    if (!isQuotaShieldActive('inzanathletics') && (Boolean(body.forceSync) || now - lastBridgeStateFirestoreWriteAt > 10 * 60 * 1000)) {
      lastBridgeStateFirestoreWriteAt = now;
      try {
        await inzanDb.collection('settings').doc('inzan_locker_bridge_state').set(snap, { merge: true });
      } catch (fsErr: any) {
        if (isFirestoreQuotaOrUnavailableError(fsErr)) markQuotaExhausted('inzanathletics', fsErr?.message);
      }
    }

    // If the macOS agent provides a live verified tunnel URL, update baseUrl ONLY when
    // baseUrl isn't already pinned to a stable Tailscale (*.ts.net) HTTPS endpoint.
    if (tunnelUrl && /^https:\/\//i.test(tunnelUrl)) {
      const currentCfg = await getLockerServerConfig();
      const pinnedToTailscale =
        /\.ts\.net(\/|$)/i.test(currentCfg.baseUrl || '') && /\.trycloudflare\.com/i.test(tunnelUrl);
      if (!pinnedToTailscale && currentCfg.baseUrl !== tunnelUrl) {
        if (!isQuotaShieldActive('inzanathletics')) {
          try {
            await inzanDb
              .collection('settings')
              .doc('inzan_locker_config')
              .set(
                {
                  baseUrl: tunnelUrl,
                  localUrl,
                  tunnelUpdatedAt: nowIso,
                },
                { merge: true }
              );
          } catch (fsErr: any) {
            if (isFirestoreQuotaOrUnavailableError(fsErr)) markQuotaExhausted('inzanathletics', fsErr?.message);
          }
        }
        cachedConfig = {
          config: { ...currentCfg, baseUrl: tunnelUrl },
          fetchedAt: Date.now(),
        };
        cachedJwt = null;
        lastDirectTunnelFailureAt = 0;
      }
    }

    if (
      Array.isArray(snap.lockers) &&
      snap.lockers.length > 0 &&
      !isQuotaShieldActive('inzanathletics') &&
      (Boolean(body.forceSync) || !prevSnap || now - prevSnap.pushedAt > 60_000)
    ) {
      await syncHardwareLockersToFirestore({
        lockers: snap.lockers,
        users: Array.isArray(snap.users) ? snap.users : [],
        groups: Array.isArray(snap.groups) ? snap.groups : [],
      });
    }

    res.json({
      ok: true,
      syncedAt: nowIso,
      lockersCount: snap.lockers?.length || 0,
      activeTunnelUrl: snap.tunnelUrl,
    });
  } catch (err: any) {
    console.error('[API] [InzanLockers] POST /bridge/push error:', err);
    res.status(500).json({ error: err.message || 'Bridge push failed' });
  }
});

inzanLockerRouter.get('/bridge/poll', async (req: Request, res: Response) => {
  try {
    if (!(await verifyBridgeKey(req))) {
      res.status(401).json({ error: 'Unauthorized bridge key' });
      return;
    }

    lastBridgeHeartbeatAt = Date.now();
    const fetchPendingFromMemory = (): LockerBridgeCommand[] => {
      const list: LockerBridgeCommand[] = [];
      const now = Date.now();
      const cutoff = now - 30_000;
      for (const [id, cmd] of inMemoryBridgeCommands.entries()) {
        if (cmd.createdAt < cutoff) {
          inMemoryBridgeCommands.delete(id);
          continue;
        }
        if (cmd.status === 'pending') {
          cmd.status = 'claimed';
          list.push(cmd);
          if (list.length >= 10) break;
        }
      }
      return list;
    };

    let commands = fetchPendingFromMemory();
    if (commands.length === 0 && Date.now() - lastLockerActivityAt < LOCKER_ACTIVITY_WINDOW_MS) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          bridgePollWaiters.delete(wake);
          resolve();
        }, 800);
        const wake = () => {
          clearTimeout(timer);
          bridgePollWaiters.delete(wake);
          resolve();
        };
        bridgePollWaiters.add(wake);
      });
      commands = fetchPendingFromMemory();
    }

    res.json({ ok: true, commands });
  } catch (err: any) {
    console.error('[API] [InzanLockers] GET /bridge/poll error:', err);
    res.status(500).json({ error: err.message || 'Bridge poll failed' });
  }
});

inzanLockerRouter.post('/bridge/respond', async (req: Request, res: Response) => {
  try {
    if (!(await verifyBridgeKey(req))) {
      res.status(401).json({ error: 'Unauthorized bridge key' });
      return;
    }

    const { commandId, ok, status, data, error } = req.body || {};
    if (!commandId) {
      res.status(400).json({ error: 'commandId is required' });
      return;
    }

    inMemoryBridgeCommands.delete(String(commandId));
    const resolver = pendingBridgeResolvers.get(String(commandId));
    if (resolver) {
      resolver.resolve({
        ok: Boolean(ok),
        status: Number(status || (ok ? 200 : 500)),
        data,
        error: error ? String(error) : undefined,
      });
    }

    res.json({ ok: true });
  } catch (err: any) {
    console.error('[API] [InzanLockers] POST /bridge/respond error:', err);
    res.status(500).json({ error: err.message || 'Bridge respond failed' });
  }
});

inzanLockerRouter.get('/bridge/status', async (req: Request, res: Response) => {
  try {
    if (!(await verifyInzanTenantRequest(req, res))) return;
    const caller = await authenticateInzanCaller(req);
    if (!caller || !caller.isStaff) {
      res.status(403).json({ error: 'Forbidden: Staff access required.' });
      return;
    }

    const snap = await getBridgeSnapshot();
    const cfg = await getLockerServerConfig();
    const online =
      Date.now() - lastBridgeHeartbeatAt < 90_000 || Boolean(snap && Date.now() - snap.pushedAt < 90_000);
    const lastSeenIso =
      lastBridgeHeartbeatAt > (snap?.pushedAt || 0)
        ? new Date(lastBridgeHeartbeatAt).toISOString()
        : snap?.pushedAtIso || null;
    const hostProto = req.headers['x-forwarded-proto'] || req.protocol || 'https';
    const hostName = req.get('host') || 'admin.inzanathletics.com';
    const configuredBridgeOrigin = (process.env.INZAN_BRIDGE_CRM_URL || '').trim().replace(/\/+$/, '');
    const crmOrigin = hostName.includes('localhost')
      ? `${hostProto}://${hostName}`
      : (configuredBridgeOrigin || 'https://mitrixo-gateway.onrender.com');

    res.json({
      ok: true,
      online,
      lastSeen: lastSeenIso,
      localUrl: snap?.localUrl || 'http://192.168.10.31:3701',
      tunnelUrl: snap?.tunnelUrl || null,
      activeBaseUrl: cfg.baseUrl,
      hostname: lastBridgeHostname || snap?.hostname || null,
      installCommand: `curl -fsSL ${crmOrigin}/api/inzan/lockers/macos-bridge.sh | bash`,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to get bridge status' });
  }
});

inzanLockerRouter.get('/macos-bridge.sh', async (req: Request, res: Response) => {
  try {
    const inzanDb = getInzanFirestore();
    const cfgDoc = await inzanDb.collection('settings').doc('inzan_locker_config').get();
    const cfgData = cfgDoc.exists ? cfgDoc.data() || {} : {};
    const lockerUser = String(cfgData.username || DEFAULT_LOCKER_USERNAME || 'admin').trim();
    const lockerPass = String(cfgData.password || process.env.INZAN_LOCKER_PASSWORD || '').trim();
    let bridgeKey = String(cfgData.bridgeKey || '').trim();
    if (!bridgeKey) {
      bridgeKey = lockerPass || `inzan_bridge_${Date.now().toString(36)}`;
      await inzanDb.collection('settings').doc('inzan_locker_config').set({ bridgeKey }, { merge: true });
      cachedBridgeKeys = null;
    }

    const hostProto = req.headers['x-forwarded-proto'] || req.protocol || 'https';
    const hostName = req.get('host') || 'admin.inzanathletics.com';
    const configuredBridgeUrl = (process.env.INZAN_BRIDGE_CRM_URL || '').trim().replace(/\/+$/, '');
    const crmUrl = hostName.includes('localhost')
      ? `${hostProto}://${hostName}`
      : (configuredBridgeUrl || 'https://mitrixo-gateway.onrender.com');
    const localUrl = String(req.query.localUrl || cfgData.localUrl || 'http://192.168.10.31:3701').trim();

    const script = `#!/usr/bin/env bash
set -euo pipefail

echo "=================================================================="
echo "  INZAN ATHLETICS — SMART LOCKER MACOS BRIDGE & TUNNEL WATCHDOG"
echo "=================================================================="

BRIDGE_DIR="\$HOME/.inzan-locker-bridge"
BIN_DIR="\$BRIDGE_DIR/bin"
LOG_DIR="\$BRIDGE_DIR/logs"
PLIST_PATH="\$HOME/Library/LaunchAgents/com.inzanathletics.locker-bridge.plist"

mkdir -p "\$BIN_DIR" "\$LOG_DIR" "\$HOME/Library/LaunchAgents"

CRM_URL="${crmUrl}"
LOCAL_LOCKER_URL="${localUrl}"
LOCKER_USER="${lockerUser}"
LOCKER_PASS="${lockerPass}"
BRIDGE_KEY="${bridgeKey}"

# 1. Install standalone cloudflared binary if not already present (no sudo or Homebrew required)
CLOUDFLARED_BIN=""
if command -v cloudflared >/dev/null 2>&1; then
  CLOUDFLARED_BIN="\$(command -v cloudflared)"
elif [ -x "\$BIN_DIR/cloudflared" ]; then
  CLOUDFLARED_BIN="\$BIN_DIR/cloudflared"
else
  ARCH="\$(uname -m)"
  if [ "\$ARCH" = "arm64" ]; then
    CF_TGZ="cloudflared-darwin-arm64.tgz"
  else
    CF_TGZ="cloudflared-darwin-amd64.tgz"
  fi
  echo "-> Downloading official Cloudflare Tunnel binary (\$CF_TGZ)..."
  if curl -fsSL "https://github.com/cloudflare/cloudflared/releases/latest/download/\$CF_TGZ" -o "\$BIN_DIR/cf.tgz"; then
    tar -xzf "\$BIN_DIR/cf.tgz" -C "\$BIN_DIR"
    rm -f "\$BIN_DIR/cf.tgz"
    chmod +x "\$BIN_DIR/cloudflared"
    CLOUDFLARED_BIN="\$BIN_DIR/cloudflared"
    echo "-> Installed cloudflared to \$CLOUDFLARED_BIN"
  else
    echo "-> Warning: Could not download cloudflared (Outbound HTTPS Bridge will still work 100%)."
  fi
fi

# 2. Write the zero-dependency Python 3 Bridge + Self-Healing Tunnel Agent
cat << 'EOF_PY' > "\$BRIDGE_DIR/agent.py"
#!/usr/bin/env python3
import json
import os
import re
import socket
import ssl
import subprocess
import sys
import threading
import time
import base64
import gzip
import http.cookiejar
import uuid
import urllib.error
import urllib.parse
import urllib.request

CRM_URL = os.environ.get("INZAN_CRM_URL", "https://mitrixo-gateway.onrender.com").rstrip("/")
PRIMARY_LOCAL_URL = os.environ.get("INZAN_LOCAL_LOCKER_URL", "http://192.168.10.31:3701").rstrip("/")
LOCKER_USER = os.environ.get("INZAN_LOCKER_USER", "admin")
LOCKER_PASS = os.environ.get("INZAN_LOCKER_PASS", "")
BRIDGE_KEY = os.environ.get("INZAN_BRIDGE_KEY", "")
CLOUDFLARED_BIN = os.environ.get("INZAN_CLOUDFLARED_BIN", "")

CANDIDATE_LOCAL_URLS = []
for u in [PRIMARY_LOCAL_URL, "https://inzan.tailaf3d90.ts.net", "http://192.168.10.31:3701", "http://127.0.0.1:3701", "http://localhost:3701"]:
    if u and u not in CANDIDATE_LOCAL_URLS:
        CANDIDATE_LOCAL_URLS.append(u)

SSL_CTX = ssl.create_default_context()
SSL_UNVERIFIED_CTX = ssl._create_unverified_context()

STATE = {
    "local_url": PRIMARY_LOCAL_URL,
    "jwt": None,
    "jwt_ts": 0,
    "tunnel_url": None,
    "hostname": socket.gethostname(),
}
LOCK = threading.Lock()
PUSH_NOW_EVENT = threading.Event()


def log(msg):
    ts = time.strftime("%Y-%m-%d %H:%M:%S")
    print(f"[{ts}] {msg}", flush=True)


def http_json(url, method="GET", body=None, headers=None, timeout=8):
    req_headers = {"Content-Type": "application/json", "User-Agent": "InzanMacosLockerBridge/2.0"}
    if headers:
        req_headers.update(headers)
    data_bytes = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(url, data=data_bytes, headers=req_headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=SSL_CTX if url.startswith("https") else None) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            return resp.status, (json.loads(raw) if raw else {})
    except urllib.error.URLError as e:
        if url.startswith("https") and "CERTIFICATE_VERIFY_FAILED" in str(e):
            with urllib.request.urlopen(req, timeout=timeout, context=SSL_UNVERIFIED_CTX) as resp:
                raw = resp.read().decode("utf-8", errors="replace")
                return resp.status, (json.loads(raw) if raw else {})
        raise


def scan_lan_for_locker_server():
    prefixes = ["192.168.10", "192.168.1", "192.168.0"]
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        my_ip = s.getsockname()[0]
        s.close()
        parts = my_ip.split(".")
        if len(parts) == 4:
            p = ".".join(parts[:3])
            if p not in prefixes:
                prefixes.insert(0, p)
    except Exception:
        pass

    found = []
    for prefix in prefixes[:2]:
        threads = []
        def probe(ip):
            try:
                sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
                sock.settimeout(0.35)
                if sock.connect_ex((ip, 3701)) == 0:
                    found.append(f"http://{ip}:3701")
                sock.close()
            except Exception:
                pass
        for i in range(1, 255):
            t = threading.Thread(target=probe, args=(f"{prefix}.{i}",), daemon=True)
            threads.append(t)
            t.start()
        for t in threads:
            t.join(timeout=0.5)
        if found:
            break
    for u in found:
        if u not in CANDIDATE_LOCAL_URLS:
            CANDIDATE_LOCAL_URLS.insert(0, u)
    return found


def get_local_jwt(force=False):
    with LOCK:
        if not force and STATE["jwt"] and (time.time() - STATE["jwt_ts"] < 2400):
            return STATE["jwt"], STATE["local_url"]

    for attempt in range(2):
        for candidate in list(CANDIDATE_LOCAL_URLS):
            try:
                status, data = http_json(
                    f"{candidate}/api/auth/login",
                    method="POST",
                    body={"username": LOCKER_USER, "password": LOCKER_PASS},
                    timeout=3,
                )
                if status == 200 and data.get("token"):
                    with LOCK:
                        STATE["local_url"] = candidate
                        STATE["jwt"] = data["token"]
                        STATE["jwt_ts"] = time.time()
                    return data["token"], candidate
            except Exception:
                continue
        if attempt == 0:
            scan_lan_for_locker_server()
    raise RuntimeError(f"Cannot reach local locker server on any LAN address: {CANDIDATE_LOCAL_URLS}")


def local_api(path, method="GET", body=None, is_public=False):
    norm_path = path if path.startswith("/") else f"/{path}"
    token, base_url = get_local_jwt(False)
    headers = {} if is_public else {"Authorization": f"Bearer {token}"}
    try:
        return http_json(f"{base_url}{norm_path}", method=method, body=body, headers=headers, timeout=6)
    except urllib.error.HTTPError as he:
        if he.code in (401, 403) and not is_public:
            token, base_url = get_local_jwt(True)
            headers = {"Authorization": f"Bearer {token}"}
            return http_json(f"{base_url}{norm_path}", method=method, body=body, headers=headers, timeout=6)
        raw_err = he.read().decode("utf-8", errors="replace")
        try:
            err_json = json.loads(raw_err)
        except Exception:
            err_json = {"error": raw_err or f"HTTP {he.code}"}
        return he.code, err_json


AGENT_ID_FILE = os.path.join(os.environ.get("INZAN_BRIDGE_DIR", os.path.expanduser("~/.inzan-locker-bridge")), "agent_id")


def get_agent_id():
    try:
        if os.path.exists(AGENT_ID_FILE):
            val = open(AGENT_ID_FILE).read().strip()
            if val:
                return val
    except Exception:
        pass
    val = f"{socket.gethostname()}-{uuid.uuid4().hex[:8]}"
    try:
        os.makedirs(os.path.dirname(AGENT_ID_FILE), exist_ok=True)
        with open(AGENT_ID_FILE, "w") as f:
            f.write(val)
    except Exception:
        pass
    return val


AGENT_ID = get_agent_id()
IS_LEADER = {"value": False}
LEADER_LOCK = threading.Lock()


def is_leader():
    with LEADER_LOCK:
        return IS_LEADER["value"]


def lease_loop():
    log(f"Starting leader lease loop (agentId={AGENT_ID})")
    while True:
        try:
            status, res = http_json(
                f"{CRM_URL}/api/inzan/lockers/bridge/lease",
                method="POST",
                body={"agentId": AGENT_ID, "hostname": socket.gethostname()},
                headers={"x-inzan-bridge-key": BRIDGE_KEY},
                timeout=10,
            )
            with LEADER_LOCK:
                IS_LEADER["value"] = bool(status == 200 and isinstance(res, dict) and res.get("isLeader"))
        except Exception as e:
            log(f"[Lease] Warning: {e}")
            with LEADER_LOCK:
                IS_LEADER["value"] = False
        time.sleep(20)


def collect_and_push_snapshot():
    try:
        try:
            _, status_data = local_api("/api/status")
            _, heartbeat_data = local_api("/api/heartbeat-status")
            _, lockers_data = local_api("/api/lockers")
            _, groups_data = local_api("/api/groups")
            _, controllers_data = local_api("/api/controllers")
            _, readers_data = local_api("/api/readers")
            _, users_data = local_api("/api/users")
            _, settings_data = local_api("/api/settings")
            _, expiry_data = local_api("/api/settings/locker-expiry")
            payload = {
                "localUrl": STATE["local_url"],
                "tunnelUrl": STATE["tunnel_url"],
                "hostname": STATE["hostname"],
                "status": status_data,
                "heartbeat": heartbeat_data,
                "lockers": lockers_data.get("data") if isinstance(lockers_data, dict) else lockers_data,
                "groups": groups_data.get("data") if isinstance(groups_data, dict) else groups_data,
                "controllers": controllers_data.get("data") if isinstance(controllers_data, dict) else controllers_data,
                "readers": readers_data.get("data") if isinstance(readers_data, dict) else readers_data,
                "users": users_data.get("data") if isinstance(users_data, dict) else users_data,
                "settings": settings_data,
                "lockerExpiryHours": expiry_data.get("lockerExpiryHours", 3) if isinstance(expiry_data, dict) else 3,
            }
        except Exception:
            _, fd = local_api("/api/frontdesk/lockers")
            lockers_list = fd.get("lockers", []) if isinstance(fd, dict) else []
            online_cnt = sum(1 for l in lockers_list if l.get("is_online") == 1)
            payload = {
                "localUrl": STATE["local_url"],
                "tunnelUrl": STATE["tunnel_url"],
                "hostname": STATE["hostname"],
                "status": {"mqtt": "connected", "connected": online_cnt > 0, "mode": "frontdesk"},
                "heartbeat": {"total": len(lockers_list), "online": online_cnt, "offline": len(lockers_list) - online_cnt, "noHeartbeat": 0, "averageUptime": 0},
                "lockers": lockers_list,
                "groups": fd.get("groups", []) if isinstance(fd, dict) else [],
                "controllers": fd.get("controllers", []) if isinstance(fd, dict) else [],
                "readers": [],
                "users": [],
                "settings": {"mode": "frontdesk"},
                "lockerExpiryHours": 3,
            }

        http_json(
            f"{CRM_URL}/api/inzan/lockers/bridge/push",
            method="POST",
            body=payload,
            headers={"x-inzan-bridge-key": BRIDGE_KEY},
            timeout=10,
        )
        return True
    except Exception as e:
        log(f"[SnapshotSync] Warning: {e}")
        return False


def snapshot_loop():
    log(f"Starting Outbound Snapshot Sync Loop -> {CRM_URL}")
    while True:
        if is_leader():
            collect_and_push_snapshot()
        PUSH_NOW_EVENT.wait(timeout=30.0)
        PUSH_NOW_EVENT.clear()


def command_poll_loop():
    log(f"Starting Real-Time Command Poller Loop -> {CRM_URL}")
    while True:
        if not is_leader():
            time.sleep(5)
            continue
        try:
            status, res = http_json(
                f"{CRM_URL}/api/inzan/lockers/bridge/poll",
                method="GET",
                headers={"x-inzan-bridge-key": BRIDGE_KEY},
                timeout=15,
            )
            commands = res.get("commands", []) if isinstance(res, dict) else []
            for cmd in commands:
                cmd_id = cmd.get("id")
                path = cmd.get("path", "/api/status")
                method = cmd.get("method", "GET")
                body = cmd.get("body")
                is_public = bool(cmd.get("isPublic", False))
                log(f"[Command] Executing {method} {path} (id={cmd_id})")
                try:
                    code, data = local_api(path, method=method, body=body, is_public=is_public)
                    ok = 200 <= code < 300
                    http_json(
                        f"{CRM_URL}/api/inzan/lockers/bridge/respond",
                        method="POST",
                        body={"commandId": cmd_id, "ok": ok, "status": code, "data": data},
                        headers={"x-inzan-bridge-key": BRIDGE_KEY},
                        timeout=8,
                    )
                except Exception as cmd_err:
                    http_json(
                        f"{CRM_URL}/api/inzan/lockers/bridge/respond",
                        method="POST",
                        body={"commandId": cmd_id, "ok": False, "status": 500, "error": str(cmd_err)},
                        headers={"x-inzan-bridge-key": BRIDGE_KEY},
                        timeout=8,
                    )
                PUSH_NOW_EVENT.set()
            if not commands:
                time.sleep(2)
        except Exception as e:
            log(f"[CommandPoller] Reconnecting after error: {e}")
            time.sleep(2)


# ------------------------------------------------------------------
# RedGITS on-site agent: RedGITS stalls/rejects Google datacenter IPs,
# so the CRM delegates the RedGITS login+scrape to us (gym site IP) and
# applies the returned raw endpoint bodies itself.
# ------------------------------------------------------------------
REDGITS_ORIGIN = "https://inzan.redgits.com"
REDGITS_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36"


def js_hash(value):
    h = 0
    for ch in value:
        h = (((h << 5) - h + ord(ch)) & 0xFFFFFFFF) | 0
    if h >= 0x80000000:
        h -= 0x100000000
    return h


def redgits_next_job():
    status, res = http_json(
        f"{CRM_URL}/api/inzan/lockers/redgits-agent/next",
        method="GET",
        headers={"x-inzan-bridge-key": BRIDGE_KEY},
        timeout=12,
    )
    if status == 200 and isinstance(res, dict):
        return res.get("job")
    return None


def make_redgits_opener(cookie_jar, verify=True):
    ctx = SSL_CTX if verify else SSL_UNVERIFIED_CTX
    return urllib.request.build_opener(
        urllib.request.HTTPCookieProcessor(cookie_jar),
        urllib.request.HTTPSHandler(context=ctx),
    )


def redgits_request(opener, url, data=None, referer=None, xhr=False):
    headers = {
        "User-Agent": REDGITS_UA,
        "Accept-Language": "en-US,en;q=0.9",
        "Accept-Encoding": "identity",
    }
    if data is not None:
        headers["Content-Type"] = "application/x-www-form-urlencoded"
    if referer:
        headers["Referer"] = referer
    if xhr:
        headers["X-Requested-With"] = "XMLHttpRequest"
    req = urllib.request.Request(url, data=data, headers=headers)
    with opener.open(req, timeout=30) as resp:
        return resp.geturl(), resp.read()


def run_redgits_job(job):
    sync_id = str(job.get("syncId") or "")
    username = str(job.get("username") or "")
    password = str(job.get("password") or "")
    if not sync_id:
        log("[RedGITS Agent] Job without syncId; ignoring")
        return

    cookie_jar = http.cookiejar.CookieJar()
    opener = make_redgits_opener(cookie_jar, verify=True)

    try:
        _, login_page = redgits_request(opener, f"{REDGITS_ORIGIN}/admin/login")
    except urllib.error.URLError as ssl_err:
        if "CERTIFICATE_VERIFY_FAILED" not in str(ssl_err):
            raise
        log("[RedGITS Agent] SSL verification failed for RedGITS; retrying with unverified TLS context")
        opener = make_redgits_opener(cookie_jar, verify=False)
        _, login_page = redgits_request(opener, f"{REDGITS_ORIGIN}/admin/login")
    fake_names = re.findall(r'name="(fake_[a-zA-Z0-9_]+)"', login_page.decode("utf-8", errors="replace"))
    install_id = str(uuid.uuid4()).upper()
    fp_src = "|".join(["", "", "", "", "", "1920x1080", "1", "24", "Africa/Cairo", "Win32", "8", "", "en-US, en", "0", "Google Inc."])
    client_fp = str(js_hash(fp_src))
    device_code = client_fp
    client_info = json.dumps({
        "installId": install_id,
        "platform": "Win32",
        "cpuCores": 8,
        "deviceMemory": "",
        "languages": "en-US, en",
        "timezone": "Africa/Cairo",
        "screen": "1920x1080",
        "pixelRatio": "1",
        "colorDepth": 24,
        "vendor": "Google Inc.",
        "touchPoints": 0,
        "userAgent": REDGITS_UA,
        "localIps": [],
        "connection": "",
        "canvasHash": "",
        "webglHash": "",
        "audioHash": "",
        "deviceCode": device_code,
        "fingerprintHash": client_fp,
        "webglVendor": "",
        "webglRenderer": "",
        "cookieEnabled": True,
        "online": True,
        "uaBrands": "",
        "uaPlatform": "Windows",
        "uaMobile": "no",
    })

    form = {}
    for name in fake_names:
        form[name] = ""
    form["username"] = username
    form["password"] = password
    form["code"] = device_code if username.lower() == "admin" else ""
    form["client_info"] = client_info
    final_url, _ = redgits_request(
        opener,
        f"{REDGITS_ORIGIN}/admin/login/check_login",
        data=urllib.parse.urlencode(form).encode("utf-8"),
        referer=f"{REDGITS_ORIGIN}/admin/login",
    )
    if "/admin/login" in final_url:
        raise RuntimeError("RedGITS login was rejected from the site network")
    log(f"[RedGITS Agent] RedGITS login OK -> {final_url}")

    payloads = {}
    for spec in job.get("fetches") or []:
        key = str(spec.get("key") or "")
        if not key:
            continue
        is_dt = key.startswith("dt:")
        data = str(spec.get("body") or "").encode("utf-8") if is_dt and spec.get("body") else None
        _, raw = redgits_request(opener, str(spec.get("url") or ""), data=data, referer=str(spec.get("referer") or f"{REDGITS_ORIGIN}/admin"), xhr=is_dt)
        payloads[key] = base64.b64encode(gzip.compress(raw)).decode("utf-8")
        log(f"[RedGITS Agent] Fetched {key}: {len(raw)} raw bytes")

    status, _ = http_json(
        f"{CRM_URL}/api/inzan/lockers/redgits-agent/submit",
        method="POST",
        body={"syncId": sync_id, "ok": True, "payloads": payloads},
        headers={"x-inzan-bridge-key": BRIDGE_KEY},
        timeout=120,
    )
    if status != 200:
        raise RuntimeError(f"Submit returned HTTP {status}")
    log(f"[RedGITS Agent] Delivered payloads for {sync_id}")


def redgits_agent_loop():
    log("Starting RedGITS on-site agent loop")
    while True:
        try:
            job = redgits_next_job()
            if job and job.get("syncId"):
                log(f"[RedGITS Agent] Received job {job.get('syncId')} mode={job.get('mode')}")
                try:
                    run_redgits_job(job)
                except Exception as job_err:
                    log(f"[RedGITS Agent] Job {job.get('syncId')} failed: {job_err}")
                    try:
                        http_json(
                            f"{CRM_URL}/api/inzan/lockers/redgits-agent/submit",
                            method="POST",
                            body={"syncId": job.get("syncId"), "ok": False, "error": str(job_err)[:500]},
                            headers={"x-inzan-bridge-key": BRIDGE_KEY},
                            timeout=30,
                        )
                    except Exception:
                        pass
        except Exception as e:
            log(f"[RedGITS Agent] Warning: {e}")
        time.sleep(20)


def tunnel_watchdog_loop():
    if not CLOUDFLARED_BIN or not os.path.exists(CLOUDFLARED_BIN):
        log("[TunnelWatchdog] cloudflared binary not found; running in pure Outbound HTTPS Bridge mode.")
        return

    url_pattern = re.compile(r"(https://[a-zA-Z0-9-]+\\.trycloudflare\\.com)")
    while True:
        try:
            _, target_local = get_local_jwt(False)
        except Exception:
            target_local = PRIMARY_LOCAL_URL

        log(f"[TunnelWatchdog] Launching self-healing Cloudflare tunnel -> {target_local}")
        proc = subprocess.Popen(
            [CLOUDFLARED_BIN, "tunnel", "--no-autoupdate", "--edge-ip-version", "4", "--protocol", "http2", "--url", target_local],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            bufsize=1,
        )

        def reader_thread(p):
            for line in p.stdout:
                m = url_pattern.search(line)
                if m:
                    new_url = m.group(1).rstrip("/")
                    if STATE["tunnel_url"] != new_url:
                        STATE["tunnel_url"] = new_url
                        log(f"[TunnelWatchdog] Active Tunnel URL acquired: {new_url}")
                        PUSH_NOW_EVENT.set()

        t = threading.Thread(target=reader_thread, args=(proc,), daemon=True)
        t.start()

        failures = 0
        while proc.poll() is None:
            time.sleep(20)
            tun = STATE.get("tunnel_url")
            if tun:
                try:
                    code, _ = http_json(f"{tun}/api/status", method="GET", timeout=6)
                    if 200 <= code < 500:
                        failures = 0
                    else:
                        failures += 1
                except Exception:
                    failures += 1
                if failures >= 3:
                    log(f"[TunnelWatchdog] Tunnel {tun} failed 3 health checks; restarting cloudflared...")
                    proc.terminate()
                    break

        try:
            proc.kill()
        except Exception:
            pass
        time.sleep(3)


if __name__ == "__main__":
    log("=== Inzan Locker Bridge Agent Starting ===")
    t_lease = threading.Thread(target=lease_loop, daemon=True)
    t_snap = threading.Thread(target=snapshot_loop, daemon=True)
    t_poll = threading.Thread(target=command_poll_loop, daemon=True)
    t_tun = threading.Thread(target=tunnel_watchdog_loop, daemon=True)
    t_redgits = threading.Thread(target=redgits_agent_loop, daemon=True)
    t_lease.start()
    t_snap.start()
    t_poll.start()
    t_tun.start()
    t_redgits.start()
    while True:
        time.sleep(60)
EOF_PY

chmod +x "\$BRIDGE_DIR/agent.py"

# 3. Create wrapper script with macOS caffeinate so the iMac never sleeps the bridge
cat << EOF_RUN > "\$BRIDGE_DIR/run.sh"
#!/usr/bin/env bash
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
export INZAN_CRM_URL="\$CRM_URL"
export INZAN_LOCAL_LOCKER_URL="\$LOCAL_LOCKER_URL"
export INZAN_LOCKER_USER="\$LOCKER_USER"
export INZAN_LOCKER_PASS="\$LOCKER_PASS"
export INZAN_BRIDGE_KEY="\$BRIDGE_KEY"
export INZAN_CLOUDFLARED_BIN="\$CLOUDFLARED_BIN"
export INZAN_BRIDGE_DIR="\$BRIDGE_DIR"

exec /usr/bin/caffeinate -i -s /usr/bin/python3 "\$BRIDGE_DIR/agent.py"
EOF_RUN

chmod +x "\$BRIDGE_DIR/run.sh"

# 4. Create macOS LaunchAgent plist for automatic startup & self-healing KeepAlive
cat << EOF_PLIST > "\$PLIST_PATH"
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.inzanathletics.locker-bridge</string>
  <key>ProgramArguments</key>
  <array>
    <string>\$BRIDGE_DIR/run.sh</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>5</integer>
  <key>StandardOutPath</key>
  <string>\$LOG_DIR/bridge.log</string>
  <key>StandardErrorPath</key>
  <string>\$LOG_DIR/bridge.err.log</string>
</dict>
</plist>
EOF_PLIST

# 5. Reload LaunchAgent service
launchctl bootout "gui/\$(id -u)/com.inzanathletics.locker-bridge" >/dev/null 2>&1 || true
launchctl unload "\$PLIST_PATH" >/dev/null 2>&1 || true
if launchctl bootstrap "gui/\$(id -u)" "\$PLIST_PATH" >/dev/null 2>&1; then
  launchctl kickstart -k "gui/\$(id -u)/com.inzanathletics.locker-bridge" >/dev/null 2>&1 || true
else
  launchctl load -w "\$PLIST_PATH"
fi

sleep 3
echo ""
echo "✅ INZAN MACOS LOCKER BRIDGE IS INSTALLED & RUNNING!"
echo "   • Local Locker Server : \$LOCAL_LOCKER_URL"
echo "   • Cloud CRM Target    : \$CRM_URL"
echo "   • Auto-Start Daemon   : \$PLIST_PATH"
echo "   • Live Logs           : tail -f \$LOG_DIR/bridge.log"
echo "=================================================================="
tail -n 12 "\$LOG_DIR/bridge.log" 2>/dev/null || true
`;

    res.setHeader('Content-Type', 'text/x-shellscript; charset=utf-8');
    res.send(script);
  } catch (err: any) {
    console.error('[API] [InzanLockers] GET /macos-bridge.sh error:', err);
    res.status(500).send(`# Error generating bridge script: ${err.message}\n`);
  }
});

// ============================================================================
// 4. POST /assign-cardless (Staff)
// ============================================================================
inzanLockerRouter.post('/assign-cardless', async (req: Request, res: Response) => {
  try {
    if (!(await verifyInzanTenantRequest(req, res))) return;
    const caller = await authenticateInzanCaller(req);
    if (!caller || !caller.isStaff) {
      res.status(403).json({ error: 'Forbidden: Staff access required.' });
      return;
    }

    const { groupId, clientId, clientName, phone, email } = req.body || {};
    if (!groupId) {
      res.status(400).json({ error: 'groupId is required for cardless assignment.' });
      return;
    }

    const frontdesk = await isFrontdeskSession();
    const { data } = frontdesk
      ? await lockerApiRequest('/api/frontdesk/assign', {
          method: 'POST',
          body: {
            group_id: Number(groupId),
            request_id: makeFrontdeskRequestId('crm'),
          },
        })
      : await lockerApiRequest('/api/lockers/assign-cardless', {
          method: 'POST',
          body: { group_id: Number(groupId) },
        });

    let user = data?.user || null;
    const locker = data?.locker || null;
    const pin = data?.pin ? String(data.pin) : null;
    const expiresAt = data?.expires_at || user?.valid_until || new Date(Date.now() + 3 * 3600 * 1000).toISOString();

    if (!frontdesk && user?.id && (clientId || clientName || phone || email)) {
      const nameParts = String(clientName || '').trim().split(/\s+/);
      const firstName = nameParts[0] || user.first_name || 'Guest';
      const lastName = nameParts.slice(1).join(' ') || user.last_name || '';
      try {
        const updatedUserRes = await lockerApiRequest(`/api/users/${user.id}`, {
          method: 'PUT',
          body: {
            first_name: firstName,
            last_name: lastName,
            email: email || user.email || `guest_${user.id}@locker.local`,
            gym_id: clientId || user.gym_id || null,
            phone: phone || user.phone || null,
            role: user.role || 'guest',
            rfid_tag: user.rfid_tag || null,
          },
        });
        if (updatedUserRes.data) {
          user = updatedUserRes.data;
        }
      } catch (uErr) {
        console.warn('[API] [InzanLockers] Optional guest user enrichment failed:', uErr);
      }
    }

    if (locker?.id) {
      let sessionToken = '';
      if (frontdesk && pin) {
        try {
          const unlockRes = await lockerApiRequest('/api/public/unlock', {
            method: 'POST',
            body: { pin },
            isPublic: true,
          });
          if (unlockRes.data?.session?.token) {
            sessionToken = String(unlockRes.data.session.token);
          }
        } catch {
          // Ignore optional pre-linking error
        }
      }

      await safeMirrorLockerDoc(locker.id, {
        id: String(locker.id),
        hardwareId: Number(locker.id),
        number: locker.name || String(locker.id),
        branch: 'Garden 8',
        status: 'Assigned',
        hardwareStatus: 'occupied',
        hardwareUserId: user?.id ?? null,
        assignedTo: clientId || (user?.id ? `guest_${user.id}` : 'guest'),
        assignedToName:
          clientName || (user ? `${user.first_name || ''} ${user.last_name || ''}`.trim() : 'Guest'),
        code: pin || '',
        ...(sessionToken ? { sessionToken } : {}),
        expiresAt,
        updatedAt: new Date().toISOString(),
      });
    }

    await writeLockerAuditLog(
      caller,
      'UPDATE',
      String(locker?.id || groupId),
      `Cardless locker ${locker?.name || locker?.id} assigned${clientName ? ` to ${clientName}` : ''}`
    );

    res.json({
      ok: true,
      locker,
      user,
      pin,
      expires_at: expiresAt,
    });
  } catch (err: any) {
    console.error('[API] [InzanLockers] POST /assign-cardless error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Failed to assign cardless locker' });
  }
});

function normalizeRfidTagServer(raw: string): string {
  const cleaned = String(raw || '').split('\n').pop()?.trim().toUpperCase() || '';
  if (!cleaned) return '';
  if (/^\d+$/.test(cleaned)) {
    const dec = parseInt(cleaned, 10);
    if (!Number.isNaN(dec) && dec > 0) {
      const hex = ('00000000' + dec.toString(16).toUpperCase()).slice(-8);
      return hex.slice(6, 8) + hex.slice(4, 6) + hex.slice(2, 4) + hex.slice(0, 2);
    }
  }
  const hexOnly = cleaned.replace(/[^0-9A-F]/gi, '').toUpperCase();
  if (hexOnly.length >= 8) {
    const hex8 = hexOnly.slice(-8);
    return hex8.slice(6, 8) + hex8.slice(4, 6) + hex8.slice(2, 4) + hex8.slice(0, 2);
  }
  if (hexOnly.length > 0) {
    const hex8 = ('00000000' + hexOnly).slice(-8);
    return hex8.slice(6, 8) + hex8.slice(4, 6) + hex8.slice(2, 4) + hex8.slice(0, 2);
  }
  return cleaned;
}

function getRfidCandidatesServer(raw: string): string[] {
  const trimmed = String(raw || '').trim().toUpperCase();
  if (!trimmed) return [];
  const converted = normalizeRfidTagServer(trimmed);
  return Array.from(new Set([converted, trimmed].filter(Boolean)));
}

// ============================================================================
// 5. POST /rfid-scan (Staff)
// ============================================================================
inzanLockerRouter.post('/rfid-scan', async (req: Request, res: Response) => {
  try {
    if (!(await verifyInzanTenantRequest(req, res))) return;
    const caller = await authenticateInzanCaller(req);
    if (!caller || !caller.isStaff) {
      res.status(403).json({ error: 'Forbidden: Staff access required.' });
      return;
    }

    const { uid, groupId, readerId, source, clientId, clientName } = req.body || {};
    const rawUid = String(uid || '').trim();
    const convertedUid = normalizeRfidTagServer(rawUid);
    if (!convertedUid || !groupId) {
      res.status(400).json({ error: 'uid and groupId are required.' });
      return;
    }

    const frontdesk = await isFrontdeskSession();
    const { data } = frontdesk
      ? await lockerApiRequest('/api/frontdesk/assign', {
          method: 'POST',
          body: {
            group_id: Number(groupId),
            request_id: makeFrontdeskRequestId('rfid'),
            card: convertedUid,
          },
        })
      : await lockerApiRequest('/api/rfid/scan', {
          method: 'POST',
          body: {
            uid: convertedUid,
            reader_id: readerId || 'kiosk-frontdesk',
            source: source || 'usb',
            group_id: Number(groupId),
          },
        });

    const locker = data?.locker;
    const user = data?.user;
    const normalizedDecision = data?.decision || (locker?.id ? 'allocated-and-opened' : undefined);
    if (locker?.id && (!data?.decision || data?.decision === 'allocated-and-opened' || data?.decision === 'opened-assigned')) {
      await safeMirrorLockerDoc(locker.id, {
        id: String(locker.id),
        hardwareId: Number(locker.id),
        number: locker.name || String(locker.id),
        branch: 'Garden 8',
        status: 'Assigned',
        hardwareStatus: 'occupied',
        hardwareUserId: user?.id ?? null,
        assignedTo: clientId || user?.gym_id || (user?.id ? `guest_${user.id}` : 'guest'),
        assignedToName:
          clientName || (user ? `${user.first_name || ''} ${user.last_name || ''}`.trim() : 'RFID Guest'),
        code: data?.pin ? String(data.pin) : undefined,
        rfidTag: convertedUid,
        rawRfidTag: rawUid,
        expiresAt: data?.valid_until || user?.valid_until || null,
        updatedAt: new Date().toISOString(),
      });
    }

    res.json({
      ok: true,
      rfidTag: convertedUid,
      decision: normalizedDecision,
      ...data,
    });
  } catch (err: any) {
    console.error('[API] [InzanLockers] POST /rfid-scan error:', err);
    if (err.payload) {
      res.status(err.status || 400).json({ ok: false, ...err.payload });
      return;
    }
    res.status(err.status || 500).json({ error: err.message || 'RFID scan failed' });
  }
});

// ============================================================================
// 5b. GET /rfid-check/:uid & POST /rfid-unassign (Staff)
// ============================================================================
inzanLockerRouter.get('/rfid-check/:uid', async (req: Request, res: Response) => {
  try {
    if (!(await verifyInzanTenantRequest(req, res))) return;
    const caller = await authenticateInzanCaller(req);
    if (!caller || !caller.isStaff) {
      res.status(403).json({ error: 'Forbidden: Staff access required.' });
      return;
    }
    const rawUid = decodeURIComponent(req.params.uid || '').trim();
    const convertedUid = normalizeRfidTagServer(rawUid);
    if (!convertedUid) {
      res.status(400).json({ error: 'Valid RFID UID is required.' });
      return;
    }
    const candidates = new Set(getRfidCandidatesServer(rawUid));
    const frontdesk = await isFrontdeskSession();

    let mirrorMatch: { id: number; data: Record<string, any> } | null = null;
    for (const [docId, docData] of inMemoryLockerDocsById.entries()) {
      const keys = [
        ...getRfidCandidatesServer(String(docData?.rfidTag || '')),
        ...getRfidCandidatesServer(String(docData?.rawRfidTag || '')),
      ];
      if (keys.some((k) => candidates.has(k))) {
        mirrorMatch = { id: Number(docId), data: docData };
        break;
      }
    }

    let hardwareAvailable: boolean | null = null;
    let hardwareUser: any = null;
    if (!frontdesk) {
      try {
        const chk = await lockerApiRequest(`/api/rfid/check/${encodeURIComponent(convertedUid)}`);
        if (typeof chk?.data?.available === 'boolean') hardwareAvailable = chk.data.available;
      } catch {
        // ignore
      }
      try {
        const uRes = await lockerApiRequest('/api/users');
        const uList = Array.isArray(uRes?.data) ? uRes.data : Array.isArray(uRes?.data?.users) ? uRes.data.users : [];
        hardwareUser =
          uList.find((u: any) => getRfidCandidatesServer(String(u?.rfid_tag || '')).some((k) => candidates.has(k))) ||
          null;
      } catch {
        // ignore
      }
    }

    const assignedLocker = mirrorMatch
      ? {
          id: mirrorMatch.id,
          name: mirrorMatch.data.number || String(mirrorMatch.id),
          assignedTo: mirrorMatch.data.assignedTo || null,
          assignedToName: mirrorMatch.data.assignedToName || null,
        }
      : null;

    const available =
      hardwareAvailable !== null
        ? hardwareAvailable && !assignedLocker && !hardwareUser
        : !assignedLocker && !hardwareUser;

    res.json({
      ok: true,
      uid: convertedUid,
      rawUid,
      available,
      assignedLocker,
      hardwareUser,
      serverMode: frontdesk ? 'frontdesk' : 'admin',
    });
  } catch (err: any) {
    res.status(err.status || 500).json({ error: err.message || 'Failed to check RFID card' });
  }
});

inzanLockerRouter.post('/rfid-unassign', async (req: Request, res: Response) => {
  try {
    if (!(await verifyInzanTenantRequest(req, res))) return;
    const caller = await authenticateInzanCaller(req);
    if (!caller || !caller.isStaff) {
      res.status(403).json({ error: 'Forbidden: Staff access required.' });
      return;
    }

    const rawUid = String(req.body?.uid || '').trim();
    const convertedUid = rawUid ? normalizeRfidTagServer(rawUid) : '';
    const inputLockerId = req.body?.lockerId ? Number(req.body.lockerId) : null;
    const inputUserId = req.body?.userId ? Number(req.body.userId) : null;
    if (!convertedUid && !inputLockerId && !inputUserId) {
      res.status(400).json({ error: 'Provide uid, lockerId, or userId to unassign.' });
      return;
    }

    const frontdesk = await isFrontdeskSession();
    const candidates = new Set(getRfidCandidatesServer(rawUid));

    let mirrorMatch: { id: number; data: Record<string, any> } | null = null;
    if (inputLockerId && inMemoryLockerDocsById.has(String(inputLockerId))) {
      mirrorMatch = { id: inputLockerId, data: inMemoryLockerDocsById.get(String(inputLockerId))! };
    } else if (candidates.size > 0) {
      for (const [docId, docData] of inMemoryLockerDocsById.entries()) {
        const keys = [
          ...getRfidCandidatesServer(String(docData?.rfidTag || '')),
          ...getRfidCandidatesServer(String(docData?.rawRfidTag || '')),
        ];
        if (keys.some((k) => candidates.has(k))) {
          mirrorMatch = { id: Number(docId), data: docData };
          break;
        }
      }
      if (!mirrorMatch && !isQuotaShieldActive('inzanathletics')) {
        try {
          const inzanDb = getInzanFirestore();
          const snap = await inzanDb.collection('lockers').where('rfidTag', '==', convertedUid).limit(1).get();
          if (!snap.empty) {
            const d = snap.docs[0];
            mirrorMatch = { id: Number(d.id), data: d.data() };
          }
        } catch {
          // non-blocking
        }
      }
    }

    let hwUser: any = null;
    if (!frontdesk) {
      try {
        const uRes = await lockerApiRequest('/api/users');
        const uList = Array.isArray(uRes?.data) ? uRes.data : Array.isArray(uRes?.data?.users) ? uRes.data.users : [];
        if (inputUserId) {
          hwUser = uList.find((u: any) => Number(u.id) === inputUserId) || null;
        }
        if (!hwUser && candidates.size > 0) {
          hwUser =
            uList.find((u: any) =>
              getRfidCandidatesServer(String(u?.rfid_tag || '')).some((k) => candidates.has(k))
            ) || null;
        }
      } catch {
        // ignore
      }
    }

    const resolvedLockerId =
      inputLockerId ||
      mirrorMatch?.id ||
      (hwUser?.locker_id ? Number(hwUser.locker_id) : null) ||
      null;
    const resolvedLockerName =
      mirrorMatch?.data?.number || (resolvedLockerId ? String(resolvedLockerId) : null);
    const resolvedUserId =
      inputUserId ||
      (hwUser?.id ? Number(hwUser.id) : null) ||
      (mirrorMatch?.data?.hardwareUserId ? Number(mirrorMatch.data.hardwareUserId) : null);
    const resolvedRfidTag =
      convertedUid || hwUser?.rfid_tag || mirrorMatch?.data?.rfidTag || '';

    let releasedLocker = false;
    if (resolvedLockerId) {
      if (!frontdesk) {
        try {
          await lockerApiRequest(`/api/lockers/${resolvedLockerId}/unassign`, { method: 'POST' });
          releasedLocker = true;
        } catch {
          // fall through to frontdesk cascade
        }
      }
      if (!releasedLocker) {
        let tok = await resolvePublicSessionTokenForLocker(resolvedLockerId);
        if (tok) {
          try {
            await lockerApiRequest('/api/public/session/release', {
              method: 'POST',
              body: { token: tok },
              isPublic: true,
            });
            releasedLocker = true;
          } catch {
            tok = null;
          }
        }
        if (!releasedLocker) {
          const reissued = await reissueAndLinkFrontdeskSessionToken(resolvedLockerId);
          if (reissued?.token) {
            try {
              await lockerApiRequest('/api/public/session/release', {
                method: 'POST',
                body: { token: reissued.token },
                isPublic: true,
              });
              releasedLocker = true;
            } catch {
              // continue
            }
          }
        }
        if (!releasedLocker) {
          for (const attempt of [
            { path: '/api/frontdesk/release', body: { locker_id: resolvedLockerId } },
            { path: '/api/frontdesk/unassign', body: { locker_id: resolvedLockerId } },
            { path: `/api/lockers/${resolvedLockerId}/unassign`, body: undefined },
          ]) {
            try {
              await lockerApiRequest(attempt.path, {
                method: 'POST',
                ...(attempt.body ? { body: attempt.body } : {}),
              });
              releasedLocker = true;
              break;
            } catch {
              // continue
            }
          }
        }
      }
    }

    let unregisteredHardwareUser = false;
    if (resolvedUserId && !frontdesk) {
      try {
        await lockerApiRequest(`/api/users/${resolvedUserId}`, {
          method: 'PUT',
          body: { rfid_tag: '' },
        });
        unregisteredHardwareUser = true;
      } catch {
        // ignore
      }
    }

    if (resolvedLockerId) {
      await safeMirrorLockerDoc(resolvedLockerId, {
        status: 'Available',
        hardwareStatus: 'available',
        assignedTo: '',
        assignedToName: '',
        code: '',
        sessionToken: '',
        rfidTag: '',
        rawRfidTag: '',
        hardwareUserId: null,
        expiresAt: null,
        updatedAt: new Date().toISOString(),
      });
      await writeLockerAuditLog(
        caller,
        'UPDATE',
        String(resolvedLockerId),
        `Unassigned RFID card ${resolvedRfidTag || 'unknown'} from locker #${resolvedLockerId}`
      );
    }
    clearMemberStatusCache(null);

    const alreadyFree = !resolvedLockerId && !resolvedUserId && !mirrorMatch;
    const message = alreadyFree
      ? `RFID ${resolvedRfidTag || 'card'} is not currently assigned to any locker.`
      : releasedLocker && unregisteredHardwareUser
      ? `Released locker ${resolvedLockerName} and unregistered RFID ${resolvedRfidTag}.`
      : releasedLocker
      ? `Released locker ${resolvedLockerName} and cleared RFID ${resolvedRfidTag} from CRM.${frontdesk ? ' (Note: hardware server user tag requires Admin credentials to wipe permanently.)' : ''}`
      : unregisteredHardwareUser
      ? `Unregistered RFID ${resolvedRfidTag} from locker user #${resolvedUserId}.`
      : `Cleared RFID ${resolvedRfidTag} from CRM (no active locker session remained on server).`;

    res.json({
      ok: true,
      uid: resolvedRfidTag || null,
      releasedLockerId: resolvedLockerId || null,
      releasedLockerName: resolvedLockerName || null,
      releasedLocker,
      unregisteredHardwareUser,
      alreadyFree,
      serverMode: frontdesk ? 'frontdesk' : 'admin',
      message,
    });
  } catch (err: any) {
    console.error('[API] [InzanLockers] POST /rfid-unassign error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Failed to unassign RFID card' });
  }
});

// ============================================================================
// 10. POST /bulk-unlock (Staff)
// ============================================================================
inzanLockerRouter.post('/bulk-unlock', async (req: Request, res: Response) => {
  try {
    if (!(await verifyInzanTenantRequest(req, res))) return;
    const caller = await authenticateInzanCaller(req);
    if (!caller || !caller.isStaff) {
      res.status(403).json({ error: 'Forbidden: Staff access required.' });
      return;
    }

    const onlineOnly = req.body?.onlineOnly !== false;
    const { data } = await lockerApiRequest('/api/lockers/bulk-unlock', {
      method: 'POST',
      body: { onlineOnly },
    });

    await writeLockerAuditLog(caller, 'OVERRIDE', 'all_lockers', `Bulk unlocked online lockers (onlineOnly=${onlineOnly})`);

    res.json({
      ok: true,
      results: data?.results || [],
      errors: data?.errors || [],
    });
  } catch (err: any) {
    console.error('[API] [InzanLockers] POST /bulk-unlock error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Bulk unlock failed' });
  }
});

const RELAY_BLOCKED_GUIDANCE =
  'Relay OFF is blocked in Frontdesk / Tailscale Funnel mode (HTTP 404/403 on /api/controllers). Switch Heartbeat & Settings to Admin credentials via the local gym bridge (http://192.168.10.31:3701), or power-cycle the ESP32 controller board (e.g. Male1) for 5 seconds to drop stuck relays immediately.';

inzanLockerRouter.post('/bulk-reset-relays', async (req: Request, res: Response) => {
  try {
    if (!(await verifyInzanTenantRequest(req, res))) return;
    const caller = await authenticateInzanCaller(req);
    if (!caller || !caller.isStaff) {
      res.status(403).json({ error: 'Forbidden: Staff access required.' });
      return;
    }

    const reqControllerId = req.body?.controllerId ? Number(req.body.controllerId) : undefined;
    const reqLockerId = req.body?.lockerId ? Number(req.body.lockerId) : undefined;
    const onlineOnly = req.body?.onlineOnly !== false;

    let controllers: any[] = [];
    let lockers: any[] = [];
    try {
      const { data: ctrlData } = await lockerApiRequest('/api/controllers');
      controllers = Array.isArray(ctrlData)
        ? ctrlData
        : Array.isArray(ctrlData?.controllers)
        ? ctrlData.controllers
        : [];
    } catch {
      // Fallback to frontdesk snapshot when /api/controllers is restricted
    }

    try {
      const { data: snapData } = await lockerApiRequest('/api/frontdesk/lockers');
      lockers = Array.isArray(snapData?.lockers) ? snapData.lockers : [];
      if (controllers.length === 0 && Array.isArray(snapData?.controllers)) {
        controllers = snapData.controllers;
      }
    } catch {
      if (controllers.length === 0) {
        const { data: lockersData } = await lockerApiRequest('/api/lockers').catch(() => ({ data: [] as any }));
        lockers = Array.isArray(lockersData) ? lockersData : Array.isArray(lockersData?.lockers) ? lockersData.lockers : [];
      }
    }

    type RelayTarget = { controllerId: number; channel: number; lockerId?: number };
    const targetMap = new Map<string, RelayTarget>();
    const addTarget = (controllerId: number, channel: number, lockerId?: number) => {
      if (!Number.isFinite(controllerId) || controllerId <= 0 || !Number.isFinite(channel) || channel <= 0) return;
      const key = `${controllerId}:${channel}`;
      if (!targetMap.has(key)) {
        targetMap.set(key, { controllerId, channel, ...(lockerId ? { lockerId } : {}) });
      }
    };

    if (reqLockerId) {
      const found = lockers.find((l: any) => Number(l.id) === reqLockerId);
      if (found?.controller_id && found?.channel) {
        addTarget(Number(found.controller_id), Number(found.channel), Number(found.id));
      }
    } else if (reqControllerId) {
      const matchedCtrl = controllers.find((c: any) => Number(c.id) === reqControllerId);
      const count = Number(matchedCtrl?.channel_count || 16);
      for (let ch = 1; ch <= count; ch += 1) {
        addTarget(reqControllerId, ch);
      }
      for (const l of lockers) {
        if (Number(l.controller_id) === reqControllerId && l.channel) {
          addTarget(reqControllerId, Number(l.channel), Number(l.id));
        }
      }
    } else {
      for (const c of controllers) {
        const cId = Number(c.id);
        if (!cId) continue;
        if (onlineOnly && c.is_online !== undefined && !c.is_online) continue;
        const count = Number(c.channel_count || 16);
        for (let ch = 1; ch <= count; ch += 1) {
          addTarget(cId, ch);
        }
      }
      for (const l of lockers) {
        if (!l.controller_id || !l.channel) continue;
        if (onlineOnly && l.is_online !== undefined && !l.is_online) continue;
        addTarget(Number(l.controller_id), Number(l.channel), Number(l.id));
      }
    }

    const targets = Array.from(targetMap.values());
    if (targets.length === 0) {
      res.status(400).json({ error: 'No online relay channels found to reset.' });
      return;
    }

    const results: Array<{ controllerId: number; channel: number; ok: boolean }> = [];
    const errors: Array<{ controllerId: number; channel: number; status?: number; error: string }> = [];

    const sendOff = async (t: RelayTarget) => {
      try {
        await lockerApiRequest(`/api/controllers/${t.controllerId}/relay/${t.channel}`, {
          method: 'POST',
          body: { action: 'off' },
        });
        results.push({ controllerId: t.controllerId, channel: t.channel, ok: true });
      } catch (err: any) {
        errors.push({
          controllerId: t.controllerId,
          channel: t.channel,
          status: err?.status,
          error: err?.message || 'Relay OFF failed',
        });
      }
    };

    // Probe the first channel before fanning out so restricted Frontdesk/Funnel fails fast
    await sendOff(targets[0]!);
    if (results.length === 0 && errors[0] && (errors[0].status === 403 || errors[0].status === 404)) {
      res.status(400).json({ error: RELAY_BLOCKED_GUIDANCE });
      return;
    }

    const rest = targets.slice(1);
    for (let i = 0; i < rest.length; i += 8) {
      await Promise.all(rest.slice(i, i + 8).map(sendOff));
    }

    const resetCount = results.length;
    const failedCount = errors.length;
    if (resetCount === 0 && errors.every((e) => e.status === 403 || e.status === 404)) {
      res.status(400).json({ error: RELAY_BLOCKED_GUIDANCE });
      return;
    }

    const targetLabel = reqLockerId
      ? `locker_${reqLockerId}`
      : reqControllerId
      ? `controller_${reqControllerId}`
      : 'all_lockers';

    try {
      await writeLockerAuditLog(caller, 'OVERRIDE', targetLabel, `Reset ${resetCount} locker relay(s) to OFF`);
      if (resetCount > 0 && !isQuotaShieldActive('inzanathletics')) {
        const inzanDb = getInzanFirestore();
        const nowIso = new Date().toISOString();
        const affectedLockers = lockers.filter((l: any) =>
          results.some((r) => Number(l.controller_id) === r.controllerId && Number(l.channel) === r.channel)
        );
        await Promise.all(
          affectedLockers.slice(0, 120).map((l: any) =>
            inzanDb
              .collection('lockers')
              .doc(String(l.id))
              .set({ relayState: 'OFF', updatedAt: nowIso }, { merge: true })
              .catch(() => {})
          )
        );
      }
    } catch (fsErr: any) {
      if (isFirestoreQuotaOrUnavailableError(fsErr)) {
        markQuotaExhausted('inzanathletics', fsErr?.message);
      }
    }

    res.json({ ok: true, resetCount, failedCount, results, errors });
  } catch (err: any) {
    console.error('[API] [InzanLockers] POST /bulk-reset-relays error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Bulk relay reset failed' });
  }
});

// ============================================================================
// 8 & 9. Users Routes: PUT /users/:userId/extend-expiry & GET /users/:userId/logs
// ============================================================================
inzanLockerRouter.put('/users/:userId/extend-expiry', async (req: Request, res: Response) => {
  try {
    if (!(await verifyInzanTenantRequest(req, res))) return;
    const caller = await authenticateInzanCaller(req);
    if (!caller || !caller.isStaff) {
      res.status(403).json({ error: 'Forbidden: Staff access required.' });
      return;
    }

    const userId = Number(req.params.userId);
    const { newExpiryDate, lockerId } = req.body || {};
    const frontdesk = await isFrontdeskSession();
    if (frontdesk && lockerId) {
      const targetLockerId = Number(lockerId);
      let tok = await resolvePublicSessionTokenForLocker(targetLockerId);
      if (!tok) {
        const reissued = await reissueAndLinkFrontdeskSessionToken(targetLockerId);
        tok = reissued?.token || null;
      }
      if (!tok) {
        res.status(400).json({ error: 'No active session token found to extend this locker.' });
        return;
      }
      const extRes = await lockerApiRequest('/api/public/session/extend', {
        method: 'POST',
        body: { token: tok },
        isPublic: true,
      });
      const extendedUntil =
        extRes.data?.session?.expires_at ||
        extRes.data?.expires_at ||
        extRes.data?.valid_until ||
        newExpiryDate ||
        new Date(Date.now() + 3 * 3600 * 1000).toISOString();
      await safeMirrorLockerDoc(targetLockerId, {
        expiresAt: extendedUntil,
        updatedAt: new Date().toISOString(),
      });
      clearMemberStatusCache(null);
      res.json({ ok: true, valid_until: extendedUntil, mode: 'frontdesk' });
      return;
    }

    if (!userId || !newExpiryDate) {
      res.status(400).json({ error: 'userId and newExpiryDate are required.' });
      return;
    }

    await lockerApiRequest(`/api/users/${userId}/extend-expiry`, {
      method: 'PUT',
      body: { newExpiryDate },
    });

    if (lockerId) {
      await safeMirrorLockerDoc(lockerId, { expiresAt: newExpiryDate, updatedAt: new Date().toISOString() });
    } else {
      const found = await safeReadLockerDoc({ hardwareUserId: userId });
      if (found) {
        await safeMirrorLockerDoc(found.id, { expiresAt: newExpiryDate, updatedAt: new Date().toISOString() });
      }
    }

    res.json({ ok: true, valid_until: newExpiryDate });
  } catch (err: any) {
    console.error('[API] [InzanLockers] PUT /users/:userId/extend-expiry error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Failed to extend expiry' });
  }
});

inzanLockerRouter.get('/users/:userId/logs', async (req: Request, res: Response) => {
  try {
    if (!(await verifyInzanTenantRequest(req, res))) return;
    const caller = await authenticateInzanCaller(req);
    if (!caller || !caller.isStaff) {
      res.status(403).json({ error: 'Forbidden: Staff access required.' });
      return;
    }

    const userId = Number(req.params.userId);
    const { data } = await lockerApiRequest(`/api/users/${userId}/logs`);
    res.json({
      ok: true,
      logs: Array.isArray(data) ? data : data?.logs || [],
    });
  } catch (err: any) {
    console.error('[API] [InzanLockers] GET /users/:userId/logs error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Failed to fetch user logs' });
  }
});

// ============================================================================
// 11 & 12. Groups Routes (Staff)
// ============================================================================
inzanLockerRouter.post('/groups/:groupId/bulk', async (req: Request, res: Response) => {
  try {
    if (!(await verifyInzanTenantRequest(req, res))) return;
    const caller = await authenticateInzanCaller(req);
    if (!caller || !caller.isStaff) {
      res.status(403).json({ error: 'Forbidden: Staff access required.' });
      return;
    }

    const groupId = Number(req.params.groupId);
    const operation: 'unlock' | 'maintenance' | 'normal' = req.body?.operation;
    if (!groupId || !['unlock', 'maintenance', 'normal'].includes(operation)) {
      res.status(400).json({ error: 'Valid groupId and operation (unlock | maintenance | normal) are required.' });
      return;
    }

    if (operation === 'unlock') {
      const { data } = await lockerApiRequest(`/api/locker-groups/${groupId}/bulk-unlock`, {
        method: 'POST',
        body: {},
      });
      await writeLockerAuditLog(caller, 'OVERRIDE', `group_${groupId}`, `Bulk unlocked group ${groupId}`);
      res.json({ ok: true, ...data });
      return;
    }

    const enable = operation === 'maintenance';
    const { data } = await lockerApiRequest(`/api/locker-groups/${groupId}/bulk-maintenance`, {
      method: 'POST',
      body: { enable },
    });
    await writeLockerAuditLog(
      caller,
      'UPDATE',
      `group_${groupId}`,
      `Set group ${groupId} maintenance=${enable}`
    );
    res.json({ ok: true, ...data });
  } catch (err: any) {
    console.error('[API] [InzanLockers] POST /groups/:groupId/bulk error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Group bulk operation failed' });
  }
});

inzanLockerRouter.post('/groups', async (req: Request, res: Response) => {
  try {
    if (!(await verifyInzanTenantRequest(req, res))) return;
    const caller = await authenticateInzanCaller(req);
    if (!caller || !caller.isStaff) {
      res.status(403).json({ error: 'Forbidden: Staff access required.' });
      return;
    }

    const { data } = await lockerApiRequest('/api/locker-groups', {
      method: 'POST',
      body: req.body,
    });
    res.json({ ok: true, group: data });
  } catch (err: any) {
    console.error('[API] [InzanLockers] POST /groups error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Failed to create group' });
  }
});

inzanLockerRouter.put('/groups/:groupId', async (req: Request, res: Response) => {
  try {
    if (!(await verifyInzanTenantRequest(req, res))) return;
    const caller = await authenticateInzanCaller(req);
    if (!caller || !caller.isStaff) {
      res.status(403).json({ error: 'Forbidden: Staff access required.' });
      return;
    }

    const { data } = await lockerApiRequest(`/api/locker-groups/${req.params.groupId}`, {
      method: 'PUT',
      body: req.body,
    });
    res.json({ ok: true, group: data });
  } catch (err: any) {
    console.error('[API] [InzanLockers] PUT /groups/:groupId error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Failed to update group' });
  }
});

inzanLockerRouter.delete('/groups/:groupId', async (req: Request, res: Response) => {
  try {
    if (!(await verifyInzanTenantRequest(req, res))) return;
    const caller = await authenticateInzanCaller(req);
    if (!caller || !caller.isStaff) {
      res.status(403).json({ error: 'Forbidden: Staff access required.' });
      return;
    }

    await lockerApiRequest(`/api/locker-groups/${req.params.groupId}`, {
      method: 'DELETE',
    });
    res.json({ ok: true });
  } catch (err: any) {
    console.error('[API] [InzanLockers] DELETE /groups/:groupId error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Failed to delete group' });
  }
});

// ============================================================================
// 13. Controllers Routes (Staff)
// ============================================================================
inzanLockerRouter.post('/controllers/:controllerId/relay/:channel', async (req: Request, res: Response) => {
  try {
    if (!(await verifyInzanTenantRequest(req, res))) return;
    const caller = await authenticateInzanCaller(req);
    if (!caller || !caller.isStaff) {
      res.status(403).json({ error: 'Forbidden: Staff access required.' });
      return;
    }

    const { controllerId, channel } = req.params;
    const { action } = req.body || {};
    if (!['open', 'on', 'off'].includes(String(action || ''))) {
      res.status(400).json({ error: 'Valid relay action (open | on | off) is required.' });
      return;
    }
    const { data } = await lockerApiRequest(`/api/controllers/${controllerId}/relay/${channel}`, {
      method: 'POST',
      body: { action },
    });
    res.json({ ok: true, success: data?.success !== false, ...data });
  } catch (err: any) {
    console.error('[API] [InzanLockers] POST /controllers/:id/relay/:ch error:', err);
    if (err?.status === 403 || err?.status === 404) {
      res.status(400).json({ error: RELAY_BLOCKED_GUIDANCE });
      return;
    }
    res.status(err.status || 500).json({ error: err.message || 'Relay command failed' });
  }
});

inzanLockerRouter.put('/controllers/:controllerId', async (req: Request, res: Response) => {
  try {
    if (!(await verifyInzanTenantRequest(req, res))) return;
    const caller = await authenticateInzanCaller(req);
    if (!caller || !caller.isStaff) {
      res.status(403).json({ error: 'Forbidden: Staff access required.' });
      return;
    }

    const { data } = await lockerApiRequest(`/api/controllers/${req.params.controllerId}`, {
      method: 'PUT',
      body: req.body,
    });
    res.json({ ok: true, ...data });
  } catch (err: any) {
    console.error('[API] [InzanLockers] PUT /controllers/:id error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Failed to update controller' });
  }
});

inzanLockerRouter.post('/controllers/:controllerId/sync-group', async (req: Request, res: Response) => {
  try {
    if (!(await verifyInzanTenantRequest(req, res))) return;
    const caller = await authenticateInzanCaller(req);
    if (!caller || !caller.isStaff) {
      res.status(403).json({ error: 'Forbidden: Staff access required.' });
      return;
    }

    const { data } = await lockerApiRequest(`/api/controllers/${req.params.controllerId}/sync-group`, {
      method: 'POST',
    });
    res.json({ ok: true, ...data });
  } catch (err: any) {
    console.error('[API] [InzanLockers] POST /controllers/:id/sync-group error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Failed to sync controller group' });
  }
});

inzanLockerRouter.post('/controllers/:controllerId/rename-channels', async (req: Request, res: Response) => {
  try {
    if (!(await verifyInzanTenantRequest(req, res))) return;
    const caller = await authenticateInzanCaller(req);
    if (!caller || !caller.isStaff) {
      res.status(403).json({ error: 'Forbidden: Staff access required.' });
      return;
    }

    const { data } = await lockerApiRequest(`/api/controllers/${req.params.controllerId}/rename-channels`, {
      method: 'POST',
      body: req.body,
    });
    res.json({ ok: true, ...data });
  } catch (err: any) {
    console.error('[API] [InzanLockers] POST /controllers/:id/rename-channels error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Failed to rename controller channels' });
  }
});

// ============================================================================
// 14. Readers Routes (Staff)
// ============================================================================
inzanLockerRouter.post('/readers', async (req: Request, res: Response) => {
  try {
    if (!(await verifyInzanTenantRequest(req, res))) return;
    const caller = await authenticateInzanCaller(req);
    if (!caller || !caller.isStaff) {
      res.status(403).json({ error: 'Forbidden: Staff access required.' });
      return;
    }

    const { data } = await lockerApiRequest('/api/readers', {
      method: 'POST',
      body: req.body,
    });
    res.json({ ok: true, ...data });
  } catch (err: any) {
    console.error('[API] [InzanLockers] POST /readers error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Failed to create reader' });
  }
});

inzanLockerRouter.put('/readers/:readerId', async (req: Request, res: Response) => {
  try {
    if (!(await verifyInzanTenantRequest(req, res))) return;
    const caller = await authenticateInzanCaller(req);
    if (!caller || !caller.isStaff) {
      res.status(403).json({ error: 'Forbidden: Staff access required.' });
      return;
    }

    const { data } = await lockerApiRequest(`/api/readers/${req.params.readerId}`, {
      method: 'PUT',
      body: req.body,
    });
    res.json({ ok: true, ...data });
  } catch (err: any) {
    console.error('[API] [InzanLockers] PUT /readers/:id error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Failed to update reader' });
  }
});

inzanLockerRouter.delete('/readers/:readerId', async (req: Request, res: Response) => {
  try {
    if (!(await verifyInzanTenantRequest(req, res))) return;
    const caller = await authenticateInzanCaller(req);
    if (!caller || !caller.isStaff) {
      res.status(403).json({ error: 'Forbidden: Staff access required.' });
      return;
    }

    await lockerApiRequest(`/api/readers/${req.params.readerId}`, {
      method: 'DELETE',
    });
    res.json({ ok: true });
  } catch (err: any) {
    console.error('[API] [InzanLockers] DELETE /readers/:id error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Failed to delete reader' });
  }
});

// ============================================================================
// 15. POST /settings (Staff)
// ============================================================================
inzanLockerRouter.post('/settings', async (req: Request, res: Response) => {
  try {
    if (!(await verifyInzanTenantRequest(req, res))) return;
    const caller = await authenticateInzanCaller(req);
    if (!caller || !caller.isStaff) {
      res.status(403).json({ error: 'Forbidden: Staff access required.' });
      return;
    }

    const { mqttConfig, systemSettings, serverConfig } = req.body || {};

    if ((serverConfig && typeof serverConfig === 'object') || (systemSettings && typeof systemSettings === 'object')) {
      const inzanDb = getInzanFirestore();
      const updateObj: Record<string, any> = { updatedAt: new Date().toISOString(), updatedBy: caller.email };
      if (serverConfig?.baseUrl) updateObj.baseUrl = String(serverConfig.baseUrl).trim().replace(/\/+$/, '');
      if (serverConfig?.username) updateObj.username = String(serverConfig.username).trim();
      if (serverConfig?.password) updateObj.password = String(serverConfig.password);
      if (systemSettings?.locker_expiry_hours !== undefined) {
        const hrs = Number(systemSettings.locker_expiry_hours);
        if (hrs > 0) updateObj.lockerExpiryHours = hrs;
      }
      if (systemSettings?.timezone) {
        updateObj.timezone = String(systemSettings.timezone).trim();
      }
      await inzanDb.collection('settings').doc('inzan_locker_config').set(updateObj, { merge: true });
      cachedConfig = null;
      cachedJwt = null;
    }

    await getLockerServerJwt(true);
    const frontdesk = await isFrontdeskSession();

    if (mqttConfig || systemSettings) {
      if (shouldSkipHardwareSettingsSync(frontdesk)) {
        res.json({
          ok: true,
          mode: 'frontdesk',
          hardwareSettingsSynced: false,
          message:
            'Credentials verified and saved (Frontdesk mode — hardware MQTT/expiry sync requires an Admin locker account).',
        });
        return;
      }

      try {
        await lockerApiRequest('/api/settings', {
          method: 'POST',
          body: stripUndefinedDeep({ mqttConfig, systemSettings }),
        });
      } catch (syncErr: any) {
        const errStatus = Number(syncErr?.status);
        if (shouldSkipHardwareSettingsSync(false, errStatus)) {
          console.warn(
            `[API] [InzanLockers] Hardware /api/settings sync skipped (HTTP ${errStatus}); local config preserved.`
          );
          res.json({
            ok: true,
            mode: frontdesk ? 'frontdesk' : 'restricted',
            hardwareSettingsSynced: false,
            message:
              'Credentials verified and saved (locker server does not expose /api/settings for this role).',
          });
          return;
        }
        throw syncErr;
      }
    }

    res.json({
      ok: true,
      mode: frontdesk ? 'frontdesk' : 'admin',
      hardwareSettingsSynced: true,
      message: 'Smart Locker settings saved and synced.',
    });
  } catch (err: any) {
    console.error('[API] [InzanLockers] POST /settings error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Failed to save locker settings' });
  }
});

// ============================================================================
// 16. Member & Profile Self-Service Routes (Staff + Authenticated Members)
// ============================================================================
inzanLockerRouter.get('/member-status', async (req: Request, res: Response) => {
  try {
    if (!(await verifyInzanTenantRequest(req, res))) return;
    const caller = await authenticateInzanCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Unauthorized: Valid login required.' });
      return;
    }

    const requestedClientId = String(req.query.clientId || caller.clientDocId || caller.clientRecordId || caller.uid).trim();
    if (!canCallerAccessClientLocker(caller, requestedClientId)) {
      res.status(403).json({ error: 'Forbidden: Cannot view locker status for another member.' });
      return;
    }

    const snapshot = await fetchLockerSnapshotData();
    const rawLockers: any[] = snapshot.lockers;
    const rawUsers: any[] = snapshot.users;
    const rawGroups: any[] = snapshot.groups;
    const unlockBaseUrl = snapshot.baseUrl;

    const foundDoc = await safeReadLockerDoc({ clientId: requestedClientId });
    const fsDoc: Record<string, any> | null = foundDoc ? foundDoc.data : null;

    const matchedUser =
      rawUsers.find((u) => u.gym_id && String(u.gym_id) === requestedClientId && u.locker_id) ||
      (fsDoc?.hardwareUserId ? rawUsers.find((u) => u.id === Number(fsDoc!.hardwareUserId)) : null) ||
      rawUsers.find((u) => u.gym_id && String(u.gym_id) === requestedClientId) ||
      null;

    let assignedLocker: any | null = null;
    if (matchedUser?.locker_id) {
      assignedLocker = rawLockers.find((l) => l.id === Number(matchedUser.locker_id)) || null;
    }
    if (!assignedLocker && fsDoc?.hardwareId) {
      const candidate = rawLockers.find((l) => l.id === Number(fsDoc!.hardwareId));
      if (
        candidate &&
        (candidate.status === 'occupied' || candidate.status === 'in-use' || candidate.has_assignment === true)
      ) {
        assignedLocker = candidate;
      }
    }

    let occupant: any | null = matchedUser;
    if (assignedLocker && !occupant && assignedLocker.user_id) {
      occupant = rawUsers.find((u) => u.id === Number(assignedLocker.user_id)) || null;
    }

    if (assignedLocker) {
      const grp = rawGroups.find((g) => Array.isArray(g.locker_ids) && g.locker_ids.includes(assignedLocker.id)) || null;
      assignedLocker = {
        ...assignedLocker,
        occupant,
        group: grp,
        crmClientId: requestedClientId,
        crmClientName: fsDoc?.assignedToName || null,
        crmPin: fsDoc?.code || null,
      };
    }

    const groupsSummary = buildMemberGroupsSummary(rawGroups, rawLockers);

    const payload = {
      ok: true,
      assignedLocker,
      occupant: assignedLocker ? occupant : null,
      pin: assignedLocker && fsDoc?.code ? String(fsDoc.code) : null,
      sessionToken: assignedLocker && fsDoc?.sessionToken ? String(fsDoc.sessionToken) : null,
      expiresAt: assignedLocker ? occupant?.valid_until || fsDoc?.expiresAt || null : null,
      unlockUrl: `${unlockBaseUrl}/unlock`,
      groups: groupsSummary,
    };
    memberStatusCache.set(requestedClientId, { payload, expiresAt: Date.now() + 5 * 60_000 });
    res.json(payload);
  } catch (err: any) {
    console.error('[API] [InzanLockers] GET /member-status error:', err);
    if (isFirestoreQuotaOrUnavailableError(err)) {
      markQuotaExhausted('inzanathletics', err?.message);
      const clientKey = String(req.query.clientId || '').trim();
      const stale = clientKey ? memberStatusCache.get(clientKey) : undefined;
      if (stale) {
        res.setHeader('X-Mitrixo-Quota-Shield', 'active');
        res.json(stale.payload);
        return;
      }
      res.status(503).json({
        error: 'Database temporarily busy (quota exceeded). Please retry shortly.',
        code: 'FIRESTORE_QUOTA_EXCEEDED',
      });
      return;
    }
    const status = err.status || 500;
    res.status(status).json({
      error: err.message || 'Failed to fetch member locker status',
    });
  }
});

inzanLockerRouter.post('/member-claim', async (req: Request, res: Response) => {
  try {
    if (!(await verifyInzanTenantRequest(req, res))) return;
    const caller = await authenticateInzanCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Unauthorized: Valid login required.' });
      return;
    }

    const { clientId, clientName, gender, groupId, lockerId, phone, email } = req.body || {};
    const resolvedClientId = String(clientId || caller.clientDocId || caller.clientRecordId || caller.uid).trim();
    const resolvedClientName = String(clientName || caller.name || 'Member').trim();

    if (!canCallerAccessClientLocker(caller, resolvedClientId)) {
      res.status(403).json({ error: 'Forbidden: Cannot claim a locker for another member.' });
      return;
    }
    inMemoryUidToClientId.set(caller.uid, resolvedClientId);

    let assignedLocker: any = null;
    let assignedUser: any = null;
    let pin: string | null = null;
    let expiresAt: string = new Date(Date.now() + 3 * 3600 * 1000).toISOString();

    let resolvedGroupId = groupId ? Number(groupId) : 0;
    const frontdesk = await isFrontdeskSession();

    if (lockerId && !frontdesk) {
      // Specific locker assignment (Admin LAN mode)
      const usersRes = await lockerApiRequest('/api/users');
      const usersList: any[] = Array.isArray(usersRes.data) ? usersRes.data : usersRes.data?.data || [];
      const phoneDigits = normalizePhoneDigits(phone);

      let targetUser =
        usersList.find((u) => u.gym_id && String(u.gym_id) === resolvedClientId) ||
        (phoneDigits ? usersList.find((u) => normalizePhoneDigits(u.phone) === phoneDigits) : null) ||
        (email ? usersList.find((u) => String(u.email || '').toLowerCase() === String(email).toLowerCase()) : null) ||
        null;

      const nameParts = resolvedClientName.split(/\s+/);
      const firstName = nameParts[0] || 'Member';
      const lastName = nameParts.slice(1).join(' ') || '';

      if (!targetUser) {
        const createdRes = await lockerApiRequest('/api/users', {
          method: 'POST',
          body: {
            first_name: firstName,
            last_name: lastName,
            email: email || `${resolvedClientId.replace(/[^a-zA-Z0-9]/g, '')}@inzan.local`,
            gym_id: resolvedClientId,
            phone: phone || '',
            role: 'user',
            rfid_tag: '',
          },
        });
        targetUser = createdRes.data;
      }

      const assignRes = await lockerApiRequest(`/api/lockers/${Number(lockerId)}/assign`, {
        method: 'POST',
        body: {
          userId: targetUser.id,
          expiryDate: expiresAt,
        },
      });

      assignedLocker = assignRes.data?.locker || assignRes.data;
      assignedUser = targetUser;
      pin = assignRes.data?.pin ? String(assignRes.data.pin) : null;
    } else {
      // Cardless group-based assignment
      if (!resolvedGroupId) {
        const snapshot = await fetchLockerSnapshotData();
        const groupsList: any[] = snapshot.groups || [];
        if (lockerId) {
          const matchingGrp = groupsList.find(
            (g) => Array.isArray(g.locker_ids) && g.locker_ids.includes(Number(lockerId))
          );
          if (matchingGrp) resolvedGroupId = Number(matchingGrp.id);
        }
        if (!resolvedGroupId) {
          const gLower = String(gender || '').toLowerCase();
          const isFemale = gLower.startsWith('f') || gLower.includes('women') || gLower.includes('female');
          const targetGroup =
            groupsList.find((g) =>
              isFemale
                ? g.slug === 'women' || String(g.name || '').toLowerCase().includes('women')
                : g.slug === 'men' || String(g.name || '').toLowerCase().includes('men')
            ) || groupsList[0];
          resolvedGroupId = Number(targetGroup?.id || 40);
        }
      }

      const cardlessRes = frontdesk
        ? await lockerApiRequest('/api/frontdesk/assign', {
            method: 'POST',
            body: {
              group_id: resolvedGroupId,
              request_id: makeFrontdeskRequestId('member'),
            },
          })
        : await lockerApiRequest('/api/lockers/assign-cardless', {
            method: 'POST',
            body: { group_id: resolvedGroupId },
          });

      assignedLocker = cardlessRes.data?.locker || null;
      assignedUser = cardlessRes.data?.user || null;
      pin = cardlessRes.data?.pin ? String(cardlessRes.data.pin) : null;
      expiresAt = cardlessRes.data?.expires_at || expiresAt;

      if (!frontdesk && assignedUser?.id) {
        const nameParts = resolvedClientName.split(/\s+/);
        const firstName = nameParts[0] || assignedUser.first_name || 'Member';
        const lastName = nameParts.slice(1).join(' ') || assignedUser.last_name || '';
        try {
          const updatedUserRes = await lockerApiRequest(`/api/users/${assignedUser.id}`, {
            method: 'PUT',
            body: {
              first_name: firstName,
              last_name: lastName,
              email: email || assignedUser.email || `guest_${assignedUser.id}@locker.local`,
              gym_id: resolvedClientId,
              phone: phone || assignedUser.phone || null,
              role: assignedUser.role || 'guest',
              rfid_tag: assignedUser.rfid_tag || null,
            },
          });
          if (updatedUserRes.data) {
            assignedUser = updatedUserRes.data;
          }
        } catch (uErr) {
          console.warn('[API] [InzanLockers] Member claim user metadata update warning:', uErr);
        }
      }
    }

    // Automatically link the returned PIN via /api/public/unlock so sessionToken is ready for 1-tap / slide unlock
    let sessionToken: string | null = null;
    if (pin) {
      try {
        const unlockRes = await lockerApiRequest('/api/public/unlock', {
          method: 'POST',
          body: { pin },
          isPublic: true,
        });
        if (unlockRes.data?.session?.token) {
          sessionToken = String(unlockRes.data.session.token);
          if (unlockRes.data.session.expires_at) {
            expiresAt = String(unlockRes.data.session.expires_at);
          }
        }
      } catch (linkErr) {
        console.warn('[API] [InzanLockers] Auto-linking PIN to session token failed:', linkErr);
      }
    }

    if (assignedLocker?.id) {
      await safeMirrorLockerDoc(assignedLocker.id, {
        id: String(assignedLocker.id),
        hardwareId: Number(assignedLocker.id),
        number: assignedLocker.name || String(assignedLocker.id),
        branch: 'Garden 8',
        status: 'Assigned',
        hardwareStatus: 'occupied',
        hardwareUserId: assignedUser?.id ?? null,
        assignedTo: resolvedClientId,
        assignedToName: resolvedClientName,
        code: pin || '',
        sessionToken: sessionToken || '',
        expiresAt,
        updatedAt: new Date().toISOString(),
      });
    }

    clearMemberStatusCache(resolvedClientId);

    res.json({
      ok: true,
      locker: assignedLocker,
      user: assignedUser,
      pin,
      sessionToken,
      expiresAt,
    });
  } catch (err: any) {
    console.error('[API] [InzanLockers] POST /member-claim error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Failed to claim locker' });
  }
});

inzanLockerRouter.post('/public/unlock', async (req: Request, res: Response) => {
  try {
    if (!(await verifyInzanTenantRequest(req, res))) return;
    const caller = await authenticateInzanCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Unauthorized: Valid login required.' });
      return;
    }

    const { pin, clientId, clientName } = req.body || {};
    if (!pin) {
      res.status(400).json({ error: 'PIN is required.' });
      return;
    }

    const { data } = await lockerApiRequest('/api/public/unlock', {
      method: 'POST',
      body: { pin: String(pin).trim() },
      isPublic: true,
    });

    const session = data?.session;
    let matchedLocker: any = null;

    if (session?.token && session?.locker_name) {
      const foundByName = await safeReadLockerDoc({ lockerName: String(session.locker_name) });

      const resolvedClientId = clientId || caller.clientDocId || caller.clientRecordId || caller.uid;
      const resolvedClientName = clientName || caller.name || 'Member';
      inMemoryUidToClientId.set(caller.uid, String(resolvedClientId));

      if (foundByName) {
        matchedLocker = { id: foundByName.id, ...foundByName.data };
        await safeMirrorLockerDoc(foundByName.id, {
          status: 'Assigned',
          hardwareStatus: 'occupied',
          assignedTo: resolvedClientId,
          assignedToName: resolvedClientName,
          code: String(pin).trim(),
          sessionToken: String(session.token),
          expiresAt: session.expires_at || null,
          updatedAt: new Date().toISOString(),
        });
      }
      clearMemberStatusCache(resolvedClientId);
    }

    res.json({
      ok: true,
      session,
      locker: matchedLocker,
    });
  } catch (err: any) {
    console.error('[API] [InzanLockers] POST /public/unlock error:', err);
    res.status(err.status || 400).json({ error: err.message || 'Invalid PIN or failed to link locker' });
  }
});

inzanLockerRouter.get('/public/unlock-qr', async (req: Request, res: Response) => {
  try {
    if (!(await verifyInzanTenantRequest(req, res))) return;
    const cfg = await getLockerServerConfig();
    const qrRes = await fetch(`${cfg.baseUrl}/api/public/unlock-qr`, {
      signal: AbortSignal.timeout(6500),
    });
    if (!qrRes.ok) {
      res.status(502).json({ error: `Failed to load Room Unlock QR (HTTP ${qrRes.status})` });
      return;
    }
    const buf = Buffer.from(await qrRes.arrayBuffer());
    res.setHeader('Content-Type', qrRes.headers.get('content-type') || 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.send(buf);
  } catch (err: any) {
    console.error('[API] [InzanLockers] GET /public/unlock-qr error:', err);
    res.status(err.status || 502).json({ error: err.message || 'Failed to fetch Room Unlock QR' });
  }
});

inzanLockerRouter.post('/public/session/status', async (req: Request, res: Response) => {
  try {
    if (!(await verifyInzanTenantRequest(req, res))) return;
    const { token } = req.body || {};
    if (!token) {
      res.status(400).json({ error: 'Session token is required.' });
      return;
    }

    const { data } = await lockerApiRequest('/api/public/session/status', {
      method: 'POST',
      body: { token: String(token) },
      isPublic: true,
    });
    res.json(data);
  } catch (err: any) {
    console.error('[API] [InzanLockers] POST /public/session/status error:', err);
    res.status(err.status || 400).json({ state: 'expired', error: err.message || 'Session check failed' });
  }
});

inzanLockerRouter.post('/member-open', async (req: Request, res: Response) => {
  try {
    if (!(await verifyInzanTenantRequest(req, res))) return;
    const caller = await authenticateInzanCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Unauthorized: Valid login required.' });
      return;
    }

    const { clientId, lockerId, sessionToken } = req.body || {};
    const resolvedClientId = String(clientId || caller.clientDocId || caller.clientRecordId || caller.uid).trim();

    // 1. Try sessionToken via /api/public/session/open if provided
    if (sessionToken) {
      try {
        await lockerApiRequest('/api/public/session/open', {
          method: 'POST',
          body: { token: String(sessionToken) },
          isPublic: true,
        });
        res.json({ ok: true, message: 'Locker unlocked' });
        return;
      } catch (sessionErr) {
        console.warn('[API] [InzanLockers] Session token open failed, falling back to direct command:', sessionErr);
      }
    }

    // 2. Fallback to direct locker command after verifying ownership or staff
    let targetLockerId: number | null = lockerId ? Number(lockerId) : null;
    let lockerDocData: Record<string, any> | null = null;

    if (targetLockerId) {
      const found = await safeReadLockerDoc({ lockerId: targetLockerId });
      if (found) lockerDocData = found.data;
    } else if (resolvedClientId) {
      const found = await safeReadLockerDoc({ clientId: resolvedClientId });
      if (found) {
        targetLockerId = found.id;
        lockerDocData = found.data;
      }
    }

    if (!targetLockerId) {
      res.status(404).json({ error: 'No active assigned locker found to open.' });
      return;
    }

    if (
      !caller.isStaff &&
      lockerDocData?.assignedTo &&
      !canCallerAccessClientLocker(caller, String(lockerDocData.assignedTo))
    ) {
      res.status(403).json({ error: 'Forbidden: This locker is not assigned to your profile.' });
      return;
    }

    const effectiveSessionToken =
      sessionToken || (targetLockerId ? await resolvePublicSessionTokenForLocker(targetLockerId, lockerDocData) : null);
    if (effectiveSessionToken) {
      await lockerApiRequest('/api/public/session/open', {
        method: 'POST',
        body: { token: String(effectiveSessionToken) },
        isPublic: true,
      });
      res.json({ ok: true, message: 'Locker unlocked' });
      return;
    }

    if (await isFrontdeskSession()) {
      const reissued = await reissueAndLinkFrontdeskSessionToken(targetLockerId);
      if (reissued?.token) {
        await lockerApiRequest('/api/public/session/open', {
          method: 'POST',
          body: { token: reissued.token },
          isPublic: true,
        });
        res.json({ ok: true, message: 'Locker unlocked' });
        return;
      }
      res.status(400).json({ error: 'Cannot unlock locker without an active PIN session in frontdesk mode.' });
      return;
    }

    await lockerApiRequest(`/api/lockers/${targetLockerId}/command`, {
      method: 'POST',
      body: { command: 'openlock' },
    });

    res.json({ ok: true, message: 'Locker unlocked' });
  } catch (err: any) {
    console.error('[API] [InzanLockers] POST /member-open error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Failed to open locker' });
  }
});

inzanLockerRouter.post('/member-extend', async (req: Request, res: Response) => {
  try {
    if (!(await verifyInzanTenantRequest(req, res))) return;
    const caller = await authenticateInzanCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Unauthorized: Valid login required.' });
      return;
    }

    const { clientId, lockerId, userId, sessionToken } = req.body || {};
    const resolvedClientId = String(clientId || caller.clientDocId || caller.clientRecordId || caller.uid).trim();

    let targetLockerId: number | null = lockerId ? Number(lockerId) : null;
    let lockerDocData: Record<string, any> | null = null;

    if (targetLockerId) {
      const found = await safeReadLockerDoc({ lockerId: targetLockerId });
      if (found) lockerDocData = found.data;
    } else if (resolvedClientId) {
      const found = await safeReadLockerDoc({ clientId: resolvedClientId });
      if (found) {
        targetLockerId = found.id;
        lockerDocData = found.data;
      }
    }

    const tokenToUse =
      String(sessionToken || '').trim() ||
      (targetLockerId ? await resolvePublicSessionTokenForLocker(targetLockerId, lockerDocData) : null);
    const frontdesk = await isFrontdeskSession();

    if (tokenToUse) {
      try {
        const { data } = await lockerApiRequest('/api/public/session/extend', {
          method: 'POST',
          body: { token: String(tokenToUse) },
          isPublic: true,
        });
        if (targetLockerId && data?.expires_at) {
          await safeMirrorLockerDoc(targetLockerId, {
            expiresAt: data.expires_at,
            updatedAt: new Date().toISOString(),
          });
        }
        clearMemberStatusCache(resolvedClientId);
        if (lockerDocData?.assignedTo && String(lockerDocData.assignedTo) !== resolvedClientId) {
          clearMemberStatusCache(String(lockerDocData.assignedTo));
        }
        res.json({
          ok: true,
          expires_at: data?.expires_at,
          extensions_left: data?.extensions_left,
        });
        return;
      } catch (extErr: any) {
        if (frontdesk) {
          res.status(extErr?.status || 400).json({ error: extErr?.message || 'Failed to extend locker session.' });
          return;
        }
        console.warn('[API] [InzanLockers] Public session extend failed, falling back to user extend-expiry:', extErr);
      }
    }

    if (frontdesk) {
      res.status(400).json({ error: 'Cannot extend locker without an active PIN session in frontdesk mode.' });
      return;
    }

    if (
      !caller.isStaff &&
      lockerDocData?.assignedTo &&
      !canCallerAccessClientLocker(caller, String(lockerDocData.assignedTo))
    ) {
      res.status(403).json({ error: 'Forbidden: Cannot extend another member locker.' });
      return;
    }

    const resolvedUserId = Number(userId || lockerDocData?.hardwareUserId || 0);
    if (!resolvedUserId) {
      res.status(400).json({ error: 'Could not resolve locker user ID to extend session.' });
      return;
    }

    const currentExpiryMs = lockerDocData?.expiresAt ? new Date(lockerDocData.expiresAt).getTime() : Date.now();
    const baseMs = !isNaN(currentExpiryMs) && currentExpiryMs > Date.now() ? currentExpiryMs : Date.now();
    const newExpiryIso = new Date(baseMs + 60 * 60 * 1000).toISOString();

    await lockerApiRequest(`/api/users/${resolvedUserId}/extend-expiry`, {
      method: 'PUT',
      body: { newExpiryDate: newExpiryIso },
    });

    if (targetLockerId) {
      await safeMirrorLockerDoc(targetLockerId, { expiresAt: newExpiryIso, updatedAt: new Date().toISOString() });
    }

    clearMemberStatusCache(resolvedClientId);
    if (lockerDocData?.assignedTo && String(lockerDocData.assignedTo) !== resolvedClientId) {
      clearMemberStatusCache(String(lockerDocData.assignedTo));
    }

    res.json({
      ok: true,
      expires_at: newExpiryIso,
    });
  } catch (err: any) {
    console.error('[API] [InzanLockers] POST /member-extend error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Failed to extend locker session' });
  }
});

inzanLockerRouter.post('/member-release', async (req: Request, res: Response) => {
  try {
    if (!(await verifyInzanTenantRequest(req, res))) return;
    const caller = await authenticateInzanCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Unauthorized: Valid login required.' });
      return;
    }

    const { clientId, lockerId, sessionToken, lockerName } = req.body || {};
    const resolvedClientId = String(clientId || caller.clientDocId || caller.clientRecordId || caller.uid).trim();
    const directTok = String(sessionToken || '').trim();
    const cleanLockerName = String(lockerName || '').trim();

    let targetLockerId: number | null = lockerId ? Number(lockerId) : null;
    let lockerDocData: Record<string, any> | null = null;

    if (targetLockerId) {
      const found = await safeReadLockerDoc({ lockerId: targetLockerId });
      if (found) lockerDocData = found.data;
    } else if (resolvedClientId) {
      const found = await safeReadLockerDoc({ clientId: resolvedClientId });
      if (found) {
        targetLockerId = found.id;
        lockerDocData = found.data;
      }
    }

    if (!targetLockerId && directTok) {
      const found = await safeReadLockerDoc({ sessionToken: directTok });
      if (found) {
        targetLockerId = found.id;
        lockerDocData = found.data;
      }
    }

    if (!targetLockerId && cleanLockerName) {
      const found = await safeReadLockerDoc({ lockerName: cleanLockerName });
      if (found) {
        targetLockerId = found.id;
        lockerDocData = found.data;
      }
    }

    if (
      !caller.isStaff &&
      lockerDocData?.assignedTo &&
      !canCallerAccessClientLocker(caller, String(lockerDocData.assignedTo))
    ) {
      res.status(403).json({ error: 'Forbidden: Cannot release another member locker.' });
      return;
    }

    const frontdesk = await isFrontdeskSession();
    let alreadyReleased = false;

    if (frontdesk) {
      const tok =
        directTok ||
        (targetLockerId ? await resolvePublicSessionTokenForLocker(targetLockerId, lockerDocData) : null);

      if (!targetLockerId && !tok) {
        res.status(404).json({ error: 'No assigned locker found to release.' });
        return;
      }

      if (tok) {
        try {
          await lockerApiRequest('/api/public/session/release', {
            method: 'POST',
            body: { token: tok },
            isPublic: true,
          });
        } catch (relErr: any) {
          const msg = String(relErr?.message || '');
          if (
            (relErr?.status === 404 || relErr?.status === 400) &&
            /not found|expired|inactive|invalid|already/i.test(msg)
          ) {
            alreadyReleased = true;
          } else {
            throw relErr;
          }
        }
      } else {
        const fdSnap = await fetchLockerSnapshotData();
        const hw = (fdSnap.lockers || []).find((l: any) => Number(l.id) === Number(targetLockerId));
        if (!hw || (String(hw.status || '').toLowerCase() === 'available' && !hw.has_assignment)) {
          alreadyReleased = true;
        } else {
          res.status(400).json({ error: 'Cannot release locker without an active PIN session in frontdesk mode.' });
          return;
        }
      }
    } else {
      if (!targetLockerId) {
        res.status(404).json({ error: 'No assigned locker found to release.' });
        return;
      }
      await lockerApiRequest(`/api/lockers/${targetLockerId}/unassign`, {
        method: 'POST',
      });
    }

    if (targetLockerId) {
      await safeMirrorLockerDoc(targetLockerId, {
        status: 'Available',
        hardwareStatus: 'available',
        assignedTo: '',
        assignedToName: '',
        code: '',
        sessionToken: '',
        hardwareUserId: null,
        expiresAt: null,
        updatedAt: new Date().toISOString(),
      });
    }

    clearMemberStatusCache(resolvedClientId);
    if (lockerDocData?.assignedTo && String(lockerDocData.assignedTo) !== resolvedClientId) {
      clearMemberStatusCache(String(lockerDocData.assignedTo));
    }

    res.json({ ok: true, ...(alreadyReleased ? { alreadyReleased: true } : {}) });
  } catch (err: any) {
    console.error('[API] [InzanLockers] POST /member-release error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Failed to release locker' });
  }
});

// ============================================================================
// 2, 3, 6, 7. Parameterized Locker Routes: /:lockerId/... (Staff)
// ============================================================================
inzanLockerRouter.post('/:lockerId/command', async (req: Request, res: Response) => {
  try {
    if (!(await verifyInzanTenantRequest(req, res))) return;
    const caller = await authenticateInzanCaller(req);
    if (!caller || !caller.isStaff) {
      res.status(403).json({ error: 'Forbidden: Staff access required.' });
      return;
    }

    const lockerId = Number(req.params.lockerId);
    const command: 'openlock' | 'maintenance' | 'normal' = req.body?.command;
    if (!lockerId || !['openlock', 'maintenance', 'normal'].includes(command)) {
      res.status(400).json({ error: 'Valid lockerId and command (openlock | maintenance | normal) are required.' });
      return;
    }

    const frontdesk = await isFrontdeskSession();
    let data: any = null;
    let openPin: string | undefined;
    let openReissuedPin = false;
    if (frontdesk) {
      if (command === 'maintenance' || command === 'normal') {
        const resCmd = await lockerApiRequest('/api/frontdesk/maintenance', {
          method: 'POST',
          body: { locker_id: lockerId, enabled: command === 'maintenance' },
        });
        data = resCmd.data;
      } else {
        const openResult = await openLockerInFrontdeskMode(lockerId);
        data = openResult.data;
        openPin = openResult.pin;
        openReissuedPin = Boolean(openResult.reissuedPin);
      }
    } else {
      const resCmd = await lockerApiRequest(`/api/lockers/${lockerId}/command`, {
        method: 'POST',
        body: { command },
      });
      data = resCmd.data;
    }

    try {
      const inzanDb = getInzanFirestore();
      const updateFields: Record<string, any> = { updatedAt: new Date().toISOString() };
      if (command === 'maintenance') {
        updateFields.status = 'Maintenance';
        updateFields.hardwareStatus = 'maintenance';
      } else if (command === 'normal') {
        updateFields.status = 'Available';
        updateFields.hardwareStatus = 'available';
      }
      await inzanDb.collection('lockers').doc(String(lockerId)).set(updateFields, { merge: true });
      await writeLockerAuditLog(caller, 'OVERRIDE', String(lockerId), `Sent locker command "${command}" to locker #${lockerId}`);
    } catch (fsErr: any) {
      if (isFirestoreQuotaOrUnavailableError(fsErr)) {
        markQuotaExhausted('inzanathletics', fsErr?.message);
      }
      console.warn(`[API] [InzanLockers] Post-command Firestore sync skipped for #${lockerId}:`, fsErr?.message);
    }

    res.json({
      ok: true,
      locker: data?.locker || data,
      ...(openPin ? { pin: openPin, reissuedPin: openReissuedPin } : {}),
    });
  } catch (err: any) {
    console.error('[API] [InzanLockers] POST /:lockerId/command error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Locker command failed' });
  }
});

inzanLockerRouter.post('/:lockerId/assign', async (req: Request, res: Response) => {
  try {
    if (!(await verifyInzanTenantRequest(req, res))) return;
    const caller = await authenticateInzanCaller(req);
    if (!caller || !caller.isStaff) {
      res.status(403).json({ error: 'Forbidden: Staff access required.' });
      return;
    }

    const lockerId = Number(req.params.lockerId);
    const {
      clientId,
      clientName,
      firstName,
      lastName,
      email,
      phone,
      rfidTag,
      userId,
      expiryHours,
      expiryDate,
      groupId,
    } = req.body || {};

    const frontdesk = await isFrontdeskSession();
    if (frontdesk) {
      const snapshot = await fetchLockerSnapshotData();
      const hwLocker = (snapshot.lockers || []).find((l: any) => Number(l.id) === lockerId);
      const isWomenLocker =
        String(hwLocker?.gender || '').toLowerCase() === 'women' ||
        /^F\d/i.test(String(hwLocker?.name || ''));

      const resolvedGroupId =
        Number(groupId) ||
        Number(hwLocker?.group_id || hwLocker?.group?.id) ||
        Number(
          (snapshot.groups || []).find(
            (g: any) => Array.isArray(g.locker_ids) && g.locker_ids.includes(lockerId)
          )?.id
        ) ||
        Number(
          (snapshot.groups || []).find((g: any) => {
            const slug = String(g?.slug || '').toLowerCase();
            const gName = String(g?.name || '').toLowerCase();
            return isWomenLocker
              ? slug === 'women' || gName.includes('women') || gName.includes('female')
              : slug === 'men' || gName.includes('men') || gName.includes('male');
          })?.id
        ) ||
        Number(snapshot.groups?.[0]?.id) ||
        0;

      if (!resolvedGroupId) {
        res.status(400).json({ error: 'Could not resolve locker room group for frontdesk assignment.' });
        return;
      }

      const { data: assignData } = await lockerApiRequest('/api/frontdesk/assign', {
        method: 'POST',
        body: {
          group_id: Number(resolvedGroupId),
          request_id: makeFrontdeskRequestId('assign'),
          ...(rfidTag ? { card: String(rfidTag).trim() } : {}),
        },
      });

      const assignedLocker = assignData?.locker || assignData;
      const assignedUser = assignData?.user || null;
      const targetLockerId = Number(assignedLocker?.id || lockerId);
      const pin = assignData?.pin ? String(assignData.pin) : null;
      const hours = Number(expiryHours) || 3;
      const resolvedExpiry =
        assignData?.expires_at ||
        assignData?.valid_until ||
        expiryDate ||
        new Date(Date.now() + hours * 3600 * 1000).toISOString();

      const displayName =
        clientName ||
        (assignedUser
          ? `${assignedUser.first_name || ''} ${assignedUser.last_name || ''}`.trim()
          : '') ||
        'Assigned Member';

      let sessionToken = '';
      if (pin) {
        try {
          const unlockRes = await lockerApiRequest('/api/public/unlock', {
            method: 'POST',
            body: { pin },
            isPublic: true,
          });
          if (unlockRes.data?.session?.token) {
            sessionToken = String(unlockRes.data.session.token);
          }
        } catch {
          // Ignore optional pre-linking error
        }
      }

      await safeMirrorLockerDoc(targetLockerId, {
        id: String(targetLockerId),
        hardwareId: targetLockerId,
        number: assignedLocker?.name || String(targetLockerId),
        branch: 'Garden 8',
        status: 'Assigned',
        hardwareStatus: 'occupied',
        hardwareUserId: assignedUser?.id ? Number(assignedUser.id) : null,
        assignedTo: clientId || assignedUser?.gym_id || (assignedUser?.id ? `user_${assignedUser.id}` : 'frontdesk_guest'),
        assignedToName: displayName,
        code: pin || '',
        sessionToken,
        ...(rfidTag ? { rfidTag: normalizeRfidTagServer(String(rfidTag)), rawRfidTag: String(rfidTag).trim() } : {}),
        expiresAt: resolvedExpiry,
        updatedAt: new Date().toISOString(),
      });

      await writeLockerAuditLog(
        caller,
        'UPDATE',
        String(targetLockerId),
        `Assigned locker ${assignedLocker?.name || targetLockerId} to ${displayName} (frontdesk mode)`
      );

      clearMemberStatusCache(clientId ? String(clientId) : assignedUser?.gym_id ? String(assignedUser.gym_id) : null);

      res.json({
        ok: true,
        locker: assignedLocker,
        ...(assignedUser ? { user: assignedUser } : {}),
        pin,
        expiresAt: resolvedExpiry,
        assignedDifferentLocker: Boolean(assignedLocker?.id && Number(assignedLocker.id) !== lockerId),
        mode: 'frontdesk',
      });
      return;
    }

    let resolvedUser: any = null;
    if (userId) {
      const usersRes = await lockerApiRequest('/api/users');
      const usersList: any[] = Array.isArray(usersRes.data) ? usersRes.data : usersRes.data?.data || [];
      resolvedUser = usersList.find((u) => u.id === Number(userId)) || { id: Number(userId) };
    } else {
      const usersRes = await lockerApiRequest('/api/users');
      const usersList: any[] = Array.isArray(usersRes.data) ? usersRes.data : usersRes.data?.data || [];
      const phoneDigits = normalizePhoneDigits(phone);

      resolvedUser =
        (clientId ? usersList.find((u) => u.gym_id && String(u.gym_id) === String(clientId)) : null) ||
        (phoneDigits ? usersList.find((u) => normalizePhoneDigits(u.phone) === phoneDigits) : null) ||
        (email ? usersList.find((u) => String(u.email || '').toLowerCase() === String(email).toLowerCase()) : null) ||
        null;

      const splitName = String(clientName || '').trim().split(/\s+/);
      const resolvedFirst = firstName || splitName[0] || 'Member';
      const resolvedLast = lastName || splitName.slice(1).join(' ') || '';

      if (!resolvedUser) {
        const createdRes = await lockerApiRequest('/api/users', {
          method: 'POST',
          body: {
            first_name: resolvedFirst,
            last_name: resolvedLast,
            email: email || `${String(clientId || Date.now()).replace(/[^a-zA-Z0-9]/g, '')}@inzan.local`,
            gym_id: clientId || '',
            phone: phone || '',
            role: 'user',
            rfid_tag: rfidTag || '',
          },
        });
        resolvedUser = createdRes.data;
      } else if ((rfidTag && resolvedUser.rfid_tag !== rfidTag) || (clientId && !resolvedUser.gym_id)) {
        try {
          const updatedRes = await lockerApiRequest(`/api/users/${resolvedUser.id}`, {
            method: 'PUT',
            body: {
              first_name: resolvedUser.first_name || resolvedFirst,
              last_name: resolvedUser.last_name || resolvedLast,
              email: resolvedUser.email || email || '',
              gym_id: clientId || resolvedUser.gym_id || '',
              phone: phone || resolvedUser.phone || '',
              role: resolvedUser.role || 'user',
              rfid_tag: rfidTag || resolvedUser.rfid_tag || '',
            },
          });
          if (updatedRes.data) resolvedUser = updatedRes.data;
        } catch (uErr) {
          console.warn('[API] [InzanLockers] Optional user update before assign warning:', uErr);
        }
      }
    }

    const hours = Number(expiryHours) || 3;
    const resolvedExpiry =
      expiryDate || new Date(Date.now() + hours * 3600 * 1000).toISOString();

    const { data } = await lockerApiRequest(`/api/lockers/${lockerId}/assign`, {
      method: 'POST',
      body: {
        userId: Number(resolvedUser.id),
        expiryDate: resolvedExpiry,
      },
    });

    const updatedLocker = data?.locker || data;
    const pin = data?.pin ? String(data.pin) : null;
    const displayName =
      clientName ||
      `${resolvedUser.first_name || ''} ${resolvedUser.last_name || ''}`.trim() ||
      'Assigned Member';

    let sessionToken = '';
    if (pin) {
      try {
        const unlockRes = await lockerApiRequest('/api/public/unlock', {
          method: 'POST',
          body: { pin },
          isPublic: true,
        });
        if (unlockRes.data?.session?.token) {
          sessionToken = String(unlockRes.data.session.token);
        }
      } catch {
        // Ignore optional pre-linking error
      }
    }

    await safeMirrorLockerDoc(lockerId, {
      id: String(lockerId),
      hardwareId: lockerId,
      number: updatedLocker?.name || String(lockerId),
      branch: 'Garden 8',
      status: 'Assigned',
      hardwareStatus: 'occupied',
      hardwareUserId: Number(resolvedUser.id),
      assignedTo: clientId || resolvedUser.gym_id || `user_${resolvedUser.id}`,
      assignedToName: displayName,
      code: pin || '',
      sessionToken,
      expiresAt: resolvedExpiry,
      updatedAt: new Date().toISOString(),
    });

    await writeLockerAuditLog(
      caller,
      'UPDATE',
      String(lockerId),
      `Assigned locker ${updatedLocker?.name || lockerId} to ${displayName}`
    );

    clearMemberStatusCache(clientId ? String(clientId) : resolvedUser?.gym_id ? String(resolvedUser.gym_id) : null);

    res.json({
      ok: true,
      locker: updatedLocker,
      user: resolvedUser,
      pin,
      expiresAt: resolvedExpiry,
    });
  } catch (err: any) {
    console.error('[API] [InzanLockers] POST /:lockerId/assign error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Failed to assign locker' });
  }
});

inzanLockerRouter.post('/:lockerId/unassign', async (req: Request, res: Response) => {
  try {
    if (!(await verifyInzanTenantRequest(req, res))) return;
    const caller = await authenticateInzanCaller(req);
    if (!caller || !caller.isStaff) {
      res.status(403).json({ error: 'Forbidden: Staff access required.' });
      return;
    }

    const lockerId = Number(req.params.lockerId);
    const frontdesk = await isFrontdeskSession();
    let data: any = null;
    if (frontdesk) {
      let tok = await resolvePublicSessionTokenForLocker(lockerId);
      if (tok) {
        try {
          const resRel = await lockerApiRequest('/api/public/session/release', {
            method: 'POST',
            body: { token: tok },
            isPublic: true,
          });
          data = resRel.data;
        } catch {
          tok = null;
        }
      }
      if (!tok) {
        const reissued = await reissueAndLinkFrontdeskSessionToken(lockerId);
        if (reissued?.token) {
          const resRel = await lockerApiRequest('/api/public/session/release', {
            method: 'POST',
            body: { token: reissued.token },
            isPublic: true,
          });
          data = resRel.data;
        } else {
          // Tier 3 frontdesk release fallback: try direct frontdesk/admin unassign endpoints before failing
          let releasedDirectly = false;
          for (const attempt of [
            { path: '/api/frontdesk/release', body: { locker_id: lockerId } },
            { path: '/api/frontdesk/unassign', body: { locker_id: lockerId } },
            { path: `/api/lockers/${lockerId}/unassign`, body: undefined },
          ]) {
            try {
              const resDirect = await lockerApiRequest(attempt.path, {
                method: 'POST',
                ...(attempt.body ? { body: attempt.body } : {}),
              });
              data = resDirect.data;
              releasedDirectly = true;
              break;
            } catch {
              // continue trying next fallback
            }
          }
          if (!releasedDirectly) {
            res.status(400).json({
              error: 'No active session token/PIN found for this locker. Use Reissue PIN then Release/Unassign, or release from keypad.',
            });
            return;
          }
        }
      }
    } else {
      const resUnassign = await lockerApiRequest(`/api/lockers/${lockerId}/unassign`, {
        method: 'POST',
      });
      data = resUnassign.data;
    }

    if (!frontdesk && req.body?.clearRfid && req.body?.userId) {
      await lockerApiRequest(`/api/users/${Number(req.body.userId)}`, {
        method: 'PUT',
        body: { rfid_tag: '' },
      }).catch(() => {});
    }

    try {
      await safeMirrorLockerDoc(lockerId, {
        status: 'Available',
        hardwareStatus: 'available',
        assignedTo: '',
        assignedToName: '',
        code: '',
        sessionToken: '',
        rfidTag: '',
        rawRfidTag: '',
        hardwareUserId: null,
        expiresAt: null,
        updatedAt: new Date().toISOString(),
      });

      await writeLockerAuditLog(caller, 'UPDATE', String(lockerId), `Unassigned locker #${lockerId}`);
    } catch (fsErr: any) {
      if (isFirestoreQuotaOrUnavailableError(fsErr)) {
        markQuotaExhausted('inzanathletics', fsErr?.message);
      }
      console.warn(`[API] [InzanLockers] Post-unassign Firestore sync skipped for #${lockerId}:`, fsErr?.message);
    }
    clearMemberStatusCache(null);

    res.json({ ok: true, locker: data?.locker || data });
  } catch (err: any) {
    console.error('[API] [InzanLockers] POST /:lockerId/unassign error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Failed to unassign locker' });
  }
});

inzanLockerRouter.post('/:lockerId/reissue-pin', async (req: Request, res: Response) => {
  try {
    if (!(await verifyInzanTenantRequest(req, res))) return;
    const caller = await authenticateInzanCaller(req);
    if (!caller || !caller.isStaff) {
      res.status(403).json({ error: 'Forbidden: Staff access required.' });
      return;
    }

    const lockerId = Number(req.params.lockerId);
    const frontdesk = await isFrontdeskSession();
    const { data } = frontdesk
      ? await lockerApiRequest('/api/frontdesk/reissue-pin', {
          method: 'POST',
          body: { locker_id: lockerId },
        })
      : await lockerApiRequest(`/api/lockers/${lockerId}/reissue-pin`, {
          method: 'POST',
        });

    const pin = String(data?.pin || '');
    await safeMirrorLockerDoc(lockerId, {
      code: pin,
      sessionToken: '',
      updatedAt: new Date().toISOString(),
    });

    await writeLockerAuditLog(caller, 'UPDATE', String(lockerId), `Re-issued PIN for locker #${lockerId}`);

    res.json({ ok: true, pin });
  } catch (err: any) {
    console.error('[API] [InzanLockers] POST /:lockerId/reissue-pin error:', err);
    res.status(err.status || 500).json({ error: err.message || 'Failed to reissue PIN' });
  }
});
