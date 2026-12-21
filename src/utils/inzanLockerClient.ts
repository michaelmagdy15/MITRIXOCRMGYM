import { auth, db } from '../firebase';
import { collection, getDocs } from 'firebase/firestore';

export interface InzanLockerUser {
  id: number;
  username: string;
  email: string | null;
  role: string;
  first_name: string | null;
  last_name: string | null;
  phone: string | null;
  is_active: number;
  gym_id: string | null;
  rfid_tag: string | null;
  locker_id: number | null;
  valid_until: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface InzanLockerGroup {
  id: number;
  name: string;
  description: string;
  color: string;
  slug?: string;
  is_system?: number;
  locker_ids: number[];
}

export interface InzanHardwareLocker {
  id: number;
  locker_id: string;
  name: string;
  location: string;
  status: 'available' | 'occupied' | 'maintenance' | 'in-use' | string;
  ip_address: string | null;
  topic: string | null;
  num_locks: number;
  controller_type: string | null;
  last_heartbeat: string | null;
  uptime: number | null;
  is_online: number;
  user_id: number | null;
  last_used: string | null;
  controller_id: number | null;
  channel: number | null;
  protocol: 'aywana' | 'rubik' | string | null;
  unique_id: string | null;
  state_topic: string | null;
  command_topic: string | null;
  relay_state: 'ON' | 'OFF' | string | null;
  gender: 'men' | 'women' | string | null;
  gender_locked: number;
  metadata?: string | Record<string, any> | null;
  // Enriched fields from CRM bridge
  occupant?: InzanLockerUser | null;
  group?: InzanLockerGroup | null;
  crmClientId?: string | null;
  crmClientName?: string | null;
  crmPin?: string | null;
  crmRfidTag?: string | null;
  has_assignment?: boolean;
}

export interface InzanLockerController {
  id: number;
  hostname: string;
  name: string;
  protocol: string;
  manufacturer: string;
  model: string;
  sw_version: string;
  channel_count: number;
  ip_address: string;
  is_online: number;
  last_seen: string | null;
  last_telemetry: string | Record<string, any> | null;
  availability_topic: string | null;
  gender: 'men' | 'women' | string | null;
  group?: { id: number; name: string } | null;
  lockers?: InzanHardwareLocker[];
}

export interface InzanLockerReader {
  id: number;
  reader_id: string;
  name: string | null;
  source: 'usb' | 'mqtt' | 'http' | string;
  controller_id: number | null;
  group_id: number | null;
  is_active: number;
  last_seen: string | null;
  metadata?: {
    auto_assign?: boolean;
    allow_global?: boolean;
    [key: string]: any;
  } | null;
}

export interface InzanLockerAreaAvailability {
  id: number;
  name: string;
  slug?: string;
  available: number;
}

export interface InzanFrontdeskHealthService {
  id: string;
  label: string;
  liveState: string;
  liveBadge: string;
  liveText: string;
  historyState?: string;
  historyText?: string;
  issueCount?: number;
  latestAt?: string | null;
}

export interface InzanFrontdeskLogStory {
  id: string;
  kind?: string;
  severity?: string;
  status?: string;
  causeLabel?: string;
  ongoing?: boolean;
  recovered?: boolean;
  startAt?: string;
  latestStartAt?: string;
  durationLabel?: string | null;
  occurrenceCount?: number;
  controllers?: string[];
  title: string;
  whatHappened?: string;
  whatWorked?: string;
  nextStep?: string;
}

export interface InzanFrontdeskLogsResponse {
  ok: boolean;
  enabled: boolean;
  generatedAt: string;
  sampledAt: string | null;
  period: string;
  timezone: string;
  fleetSummary?: {
    boardsOnline: number;
    boardsTotal: number;
    boardsOfflineNames?: string[];
    readersOnline: number;
    readersTotal: number;
    readersOfflineNames?: string[];
  } | null;
  status: string;
  headline: string;
  subline: string;
  now?: {
    state: string;
    headline: string;
    detail: string;
    verifiedAt?: string;
    stale?: boolean;
    services?: InzanFrontdeskHealthService[];
  } | null;
  windowSummary?: {
    status?: string;
    headline?: string;
    subline?: string;
    counts?: {
      ongoing: number;
      recovered: number;
      observed: number;
      total: number;
    };
  } | null;
  stories: InzanFrontdeskLogStory[];
}

export interface InzanLockerOverviewResponse {
  ok: boolean;
  bridgeOffline?: boolean;
  serverUrl: string;
  serverUsername?: string;
  serverMode?: 'frontdesk' | 'admin' | string;
  status: {
    mqtt: string;
    connected: boolean;
    mode?: string;
    config?: Record<string, any>;
    circuitBreaker?: Record<string, any>;
  };
  heartbeat: {
    total: number;
    online: number;
    offline: number;
    noHeartbeat: number;
    averageUptime: number;
    lastHeartbeat: string | null;
    lockersByStatus?: {
      online: Array<{ id: number; name: string; lastHeartbeat: string; uptime: number }>;
      offline: Array<{ id: number; name: string; lastHeartbeat: string; uptime: number }>;
      noHeartbeat: Array<{ id: number; name: string }>;
    };
  };
  lockerExpiryHours: number;
  settings?: Record<string, any>;
  lockers: InzanHardwareLocker[];
  groups: InzanLockerGroup[];
  areas?: InzanLockerAreaAvailability[];
  controllers: InzanLockerController[];
  readers: InzanLockerReader[];
  users: InzanLockerUser[];
  syncedAt: string;
  bridge?: {
    online: boolean;
    lastSeen: string | null;
    localUrl: string;
    tunnelUrl: string | null;
    hostname?: string | null;
    installCommand: string;
  };
}

export interface InzanMemberLockerStatus {
  ok: boolean;
  bridgeOffline?: boolean;
  assignedLocker: InzanHardwareLocker | null;
  occupant: InzanLockerUser | null;
  pin: string | null;
  sessionToken: string | null;
  expiresAt: string | null;
  unlockUrl: string;
  groups: Array<{
    id: number;
    name: string;
    slug?: string;
    color: string;
    availableOnline: number;
    total: number;
  }>;
}

/**
 * Converts UID from USB RFID reader format to ESP-compatible 8-char reversed uppercase hex.
 * Matches QuickRegister.js in the Inzan Locker Server.
 */
export function convertRfidUid(raw: string): string {
  const cleaned = (raw || '').split('\n').pop()?.trim().toUpperCase() || '';
  if (!cleaned) return '';

  const isPureDecimal = /^\d+$/.test(cleaned);
  if (isPureDecimal) {
    const dec = parseInt(cleaned, 10);
    if (!isNaN(dec) && dec > 0) {
      const hex = ('00000000' + dec.toString(16).toUpperCase()).slice(-8);
      return hex.slice(6, 8) + hex.slice(4, 6) + hex.slice(2, 4) + hex.slice(0, 2);
    }
  }

  const hexOnly = cleaned.replace(/[^0-9A-F]/gi, '').toUpperCase();
  if (hexOnly.length >= 8) {
    const hex8 = hexOnly.slice(-8);
    return hex8.slice(6, 8) + hex8.slice(4, 6) + hex8.slice(2, 4) + hex8.slice(0, 2);
  } else if (hexOnly.length > 0) {
    const hex8 = ('00000000' + hexOnly).slice(-8);
    return hex8.slice(6, 8) + hex8.slice(4, 6) + hex8.slice(2, 4) + hex8.slice(0, 2);
  }

  return cleaned;
}

export function isHardwareLockerOnline(locker?: { is_online?: number; last_heartbeat?: string | null } | null): boolean {
  if (!locker) return false;
  if (locker.is_online === 1) return true;
  if (!locker.last_heartbeat) return false;
  const fiveMinutesAgo = Date.now() - 5 * 60 * 1000;
  return new Date(locker.last_heartbeat).getTime() > fiveMinutesAgo;
}

export function formatLockerTimeRemaining(validUntil?: string | null): {
  expired: boolean;
  text: string;
  msRemaining: number;
  approaching: boolean;
} | null {
  if (!validUntil) return null;
  const target = new Date(validUntil).getTime();
  if (isNaN(target)) return null;
  const ms = target - Date.now();
  if (ms <= 0) {
    return { expired: true, text: 'Expired', msRemaining: 0, approaching: false };
  }
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const text = h > 0 ? `${h}h ${m}m` : `${m}m ${s}s`;
  return {
    expired: false,
    text,
    msRemaining: ms,
    approaching: ms < 30 * 60 * 1000,
  };
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  try {
    const currentUser = auth.currentUser;
    if (currentUser) {
      const token = await currentUser.getIdToken();
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
    }
  } catch {
    // Proceed without token if unavailable
  }
  return headers;
}

const LOCKER_OVERVIEW_CACHE_TTL_MS = 12_000;
const LOCKER_MEMBER_FRESH_MS = 15_000;
const LOCKER_CIRCUIT_COOLDOWN_MS = 30_000;

let lockerCircuitOpenUntil = 0;
let overviewCache: { fetchedAt: number; data: InzanLockerOverviewResponse } | null = null;
let inflightOverview: Promise<InzanLockerOverviewResponse> | null = null;
const memoryMemberStatusCache = new Map<string, { fetchedAt: number; data: InzanMemberLockerStatus }>();

export function invalidateLockerCaches(clientId?: string): void {
  overviewCache = null;
  lockerCircuitOpenUntil = 0;
  if (clientId) {
    memoryMemberStatusCache.delete(clientId);
  } else {
    memoryMemberStatusCache.clear();
  }
}

async function requestJson<T>(
  url: string,
  options: RequestInit & { timeoutMs?: number } = {}
): Promise<T> {
  const { timeoutMs: customTimeoutMs, signal: externalSignal, ...fetchOpts } = options;
  const method = String(fetchOpts.method || 'GET').toUpperCase();
  const timeoutMs = customTimeoutMs ?? (method === 'GET' ? 7000 : 10000);
  const authHeaders = await getAuthHeaders();

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let timedOut = false;
  const onExternalAbort = () => controller?.abort();

  if (controller) {
    if (externalSignal?.aborted) {
      controller.abort();
    } else if (externalSignal) {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
  }

  try {
    const res = await fetch(url, {
      ...fetchOpts,
      signal: controller ? controller.signal : externalSignal,
      headers: {
        ...authHeaders,
        ...(fetchOpts.headers || {}),
      },
    });
    const text = await res.text();
    let data: any = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      const trimmed = String(text || '').trim();
      if (trimmed.startsWith('<')) {
        const preMatch = trimmed.match(/<pre[^>]*>([\s\S]*?)<\/pre>/i);
        const extracted = (preMatch?.[1] || '').replace(/<[^>]+>/g, '').trim();
        data = {
          error:
            extracted && !/^Cannot\s+(GET|POST|PUT|DELETE)\s+\/api\/inzan\/lockers\//i.test(extracted)
              ? extracted
              : `Locker service returned HTTP ${res.status}. Please retry in a moment.`,
        };
      } else {
        data = { error: text || `HTTP ${res.status}` };
      }
    }
    if (!res.ok) {
      if (res.status >= 500) {
        lockerCircuitOpenUntil = Date.now() + LOCKER_CIRCUIT_COOLDOWN_MS;
      }
      const err = new Error(
        data?.error || data?.reason || data?.message || `Locker request failed (${res.status})`
      ) as Error & { status?: number; code?: string };
      err.status = res.status;
      if (typeof data?.code === 'string') {
        err.code = data.code;
      }
      throw err;
    }
    lockerCircuitOpenUntil = 0;
    return data as T;
  } catch (err) {
    if (timedOut) {
      lockerCircuitOpenUntil = Date.now() + LOCKER_CIRCUIT_COOLDOWN_MS;
      throw new Error('Locker bridge request timed out');
    }
    if ((err as any)?.name === 'TypeError') {
      lockerCircuitOpenUntil = Date.now() + LOCKER_CIRCUIT_COOLDOWN_MS;
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export async function fetchInzanLockerOverview(
  options: { force?: boolean } = {}
): Promise<InzanLockerOverviewResponse> {
  const now = Date.now();
  if (!options.force && overviewCache && now - overviewCache.fetchedAt < LOCKER_OVERVIEW_CACHE_TTL_MS) {
    return overviewCache.data;
  }
  if (!options.force && now < lockerCircuitOpenUntil) {
    if (overviewCache) return overviewCache.data;
    throw new Error('Locker bridge cooldown active');
  }
  if (inflightOverview) return inflightOverview;

  inflightOverview = requestJson<InzanLockerOverviewResponse>('/api/inzan/lockers/overview', {
    timeoutMs: 3500,
  })
    .then((data) => {
      overviewCache = { fetchedAt: Date.now(), data };
      return data;
    })
    .finally(() => {
      inflightOverview = null;
    });

  return inflightOverview;
}

export async function fetchInzanFrontdeskLogs(
  period: '1h' | '6h' | '24h' | '7d' | '30d' | '90d' = '24h'
): Promise<InzanFrontdeskLogsResponse> {
  return requestJson<InzanFrontdeskLogsResponse>(
    `/api/inzan/lockers/frontdesk-logs?period=${encodeURIComponent(period)}`
  );
}

export function getInzanRoomUnlockQrImageUrl(): string {
  return '/api/inzan/lockers/public/unlock-qr';
}

export async function sendInzanLockerCommand(
  lockerId: number,
  command: 'openlock' | 'maintenance' | 'normal'
): Promise<{ ok: boolean; locker?: InzanHardwareLocker; pin?: string; reissuedPin?: boolean }> {
  invalidateLockerCaches();
  return requestJson(`/api/inzan/lockers/${lockerId}/command`, {
    method: 'POST',
    body: JSON.stringify({ command }),
  });
}

export async function assignInzanLockerToMember(
  lockerId: number,
  payload: {
    clientId?: string;
    clientName?: string;
    firstName?: string;
    lastName?: string;
    email?: string;
    phone?: string;
    rfidTag?: string;
    userId?: number;
    groupId?: number;
    expiryHours?: number;
    expiryDate?: string;
  }
): Promise<{
  ok: boolean;
  locker: InzanHardwareLocker;
  user?: InzanLockerUser;
  pin: string | null;
  expiresAt: string;
  assignedDifferentLocker?: boolean;
  mode?: string;
}> {
  invalidateLockerCaches(payload.clientId);
  return requestJson(`/api/inzan/lockers/${lockerId}/assign`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function assignInzanLockerCardless(payload: {
  groupId: number;
  clientId?: string;
  clientName?: string;
  phone?: string;
  email?: string;
}): Promise<{
  ok: boolean;
  locker: InzanHardwareLocker;
  user: InzanLockerUser;
  pin: string | null;
  expires_at: string;
}> {
  invalidateLockerCaches(payload.clientId);
  return requestJson('/api/inzan/lockers/assign-cardless', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function scanInzanRfid(payload: {
  uid: string;
  groupId: number;
  readerId?: string;
  source?: string;
  clientId?: string;
  clientName?: string;
}): Promise<{
  ok: boolean;
  decision: string;
  locker?: InzanHardwareLocker;
  user?: InzanLockerUser;
  valid_until?: string;
  pin?: string | null;
  reason?: string;
}> {
  return requestJson('/api/inzan/lockers/rfid-scan', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function unassignInzanLocker(
  lockerId: number,
  options?: { clearRfid?: boolean; userId?: number }
): Promise<{ ok: boolean; locker?: InzanHardwareLocker }> {
  invalidateLockerCaches();
  return requestJson(`/api/inzan/lockers/${lockerId}/unassign`, {
    method: 'POST',
    ...(options ? { body: JSON.stringify(options) } : {}),
  });
}

export async function checkInzanRfidTag(uid: string): Promise<{
  ok: boolean;
  uid: string;
  rawUid: string;
  available: boolean;
  assignedLocker?: { id: number; name: string; assignedTo?: string | null; assignedToName?: string | null } | null;
  hardwareUser?: InzanLockerUser | null;
  serverMode?: string;
}> {
  return requestJson(`/api/inzan/lockers/rfid-check/${encodeURIComponent(uid)}`, {
    method: 'GET',
  });
}

export async function unassignInzanRfidCard(payload: {
  uid?: string;
  lockerId?: number;
  userId?: number;
}): Promise<{
  ok: boolean;
  uid: string | null;
  releasedLockerId: number | null;
  releasedLockerName: string | null;
  releasedLocker?: boolean;
  unregisteredHardwareUser?: boolean;
  alreadyFree?: boolean;
  serverMode?: string;
  message: string;
}> {
  invalidateLockerCaches();
  return requestJson('/api/inzan/lockers/rfid-unassign', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function reissueInzanLockerPin(lockerId: number): Promise<{ ok: boolean; pin: string }> {
  return requestJson(`/api/inzan/lockers/${lockerId}/reissue-pin`, {
    method: 'POST',
  });
}

export async function extendInzanLockerUserExpiry(
  userId: number,
  newExpiryDate: string,
  lockerId?: number
): Promise<{ ok: boolean; valid_until: string }> {
  return requestJson(`/api/inzan/lockers/users/${userId}/extend-expiry`, {
    method: 'PUT',
    body: JSON.stringify({ newExpiryDate, lockerId }),
  });
}

export async function fetchInzanLockerUserLogs(userId: number): Promise<{ ok: boolean; logs: any[] }> {
  return requestJson(`/api/inzan/lockers/users/${userId}/logs`);
}

export async function bulkUnlockInzanLockers(
  onlineOnly = true
): Promise<{ ok: boolean; results: any[]; errors: any[] }> {
  return requestJson('/api/inzan/lockers/bulk-unlock', {
    method: 'POST',
    body: JSON.stringify({ onlineOnly }),
  });
}

export async function resetAllInzanLockerRelays(
  options: {
    controllerId?: number;
    lockerId?: number;
    onlineOnly?: boolean;
  } = {}
): Promise<{
  ok: boolean;
  resetCount: number;
  failedCount: number;
  results?: any[];
  errors?: any[];
}> {
  invalidateLockerCaches();
  return requestJson('/api/inzan/lockers/bulk-reset-relays', {
    method: 'POST',
    body: JSON.stringify(options),
    timeoutMs: 25000,
  });
}

export async function runInzanGroupBulkOperation(
  groupId: number,
  operation: 'unlock' | 'maintenance' | 'normal'
): Promise<{ ok: boolean }> {
  return requestJson(`/api/inzan/lockers/groups/${groupId}/bulk`, {
    method: 'POST',
    body: JSON.stringify({ operation }),
  });
}

export async function saveInzanLockerGroup(group: {
  id?: number;
  name: string;
  description: string;
  color: string;
  locker_ids: number[];
}): Promise<{ ok: boolean; group: InzanLockerGroup }> {
  if (group.id) {
    return requestJson(`/api/inzan/lockers/groups/${group.id}`, {
      method: 'PUT',
      body: JSON.stringify(group),
    });
  }
  return requestJson('/api/inzan/lockers/groups', {
    method: 'POST',
    body: JSON.stringify(group),
  });
}

export async function deleteInzanLockerGroup(groupId: number): Promise<{ ok: boolean }> {
  return requestJson(`/api/inzan/lockers/groups/${groupId}`, {
    method: 'DELETE',
  });
}

export async function sendInzanControllerRelayCommand(
  controllerId: number,
  channel: number,
  action: 'open' | 'on' | 'off'
): Promise<{ ok: boolean; success: boolean }> {
  invalidateLockerCaches();
  return requestJson(`/api/inzan/lockers/controllers/${controllerId}/relay/${channel}`, {
    method: 'POST',
    body: JSON.stringify({ action }),
  });
}

export async function updateInzanController(
  controllerId: number,
  body: { name?: string; hostname?: string; group_id?: number | 'auto' | null }
): Promise<{ ok: boolean }> {
  return requestJson(`/api/inzan/lockers/controllers/${controllerId}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  });
}

export async function syncInzanControllerGroup(
  controllerId: number
): Promise<{ ok: boolean; detected?: { id: number; name: string } | null }> {
  return requestJson(`/api/inzan/lockers/controllers/${controllerId}/sync-group`, {
    method: 'POST',
  });
}

export async function renameInzanControllerChannels(
  controllerId: number,
  body: { prefix: string; startNumber: number; startChannel: number }
): Promise<{ ok: boolean; renamed?: any[] }> {
  return requestJson(`/api/inzan/lockers/controllers/${controllerId}/rename-channels`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export async function saveInzanReader(reader: {
  id?: number;
  reader_id?: string;
  name?: string | null;
  source?: string;
  controller_id?: number | null;
  group_id?: number | null;
  is_active?: boolean;
  metadata?: Record<string, any>;
}): Promise<{ ok: boolean }> {
  if (reader.id) {
    return requestJson(`/api/inzan/lockers/readers/${reader.id}`, {
      method: 'PUT',
      body: JSON.stringify(reader),
    });
  }
  return requestJson('/api/inzan/lockers/readers', {
    method: 'POST',
    body: JSON.stringify(reader),
  });
}

export async function deleteInzanReader(readerId: number): Promise<{ ok: boolean }> {
  return requestJson(`/api/inzan/lockers/readers/${readerId}`, {
    method: 'DELETE',
  });
}

export async function saveInzanLockerSettings(payload: {
  mqttConfig?: Record<string, any>;
  systemSettings?: Record<string, any>;
  serverConfig?: {
    baseUrl?: string;
    username?: string;
    password?: string;
  };
}): Promise<{ ok: boolean; mode?: string; hardwareSettingsSynced?: boolean; message?: string }> {
  return requestJson('/api/inzan/lockers/settings', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

// ============================================================================
// Member Profile & Member Portal Self-Service Helpers
// ============================================================================

const MEMBER_LOCKER_CACHE_PREFIX = 'gl_member_locker_cache_';
const MEMBER_LOCKER_CACHE_TTL_MS = 5 * 60_000;
const inflightMemberStatus = new Map<string, Promise<InzanMemberLockerStatus>>();

export function getCachedMemberLockerStatus(clientId?: string | null): InzanMemberLockerStatus | null {
  if (!clientId || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`${MEMBER_LOCKER_CACHE_PREFIX}${clientId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt: number; data: InzanMemberLockerStatus };
    if (!parsed?.data || typeof parsed.savedAt !== 'number') return null;
    if (Date.now() - parsed.savedAt > 30 * 60_000) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

export function saveCachedMemberLockerStatus(clientId: string, data: InzanMemberLockerStatus): void {
  if (!clientId) return;
  memoryMemberStatusCache.set(clientId, { fetchedAt: Date.now(), data });
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      `${MEMBER_LOCKER_CACHE_PREFIX}${clientId}`,
      JSON.stringify({ savedAt: Date.now(), data })
    );
  } catch {
    // ignore storage quota error
  }
}

export async function prefetchMemberLockerStatus(clientId: string): Promise<InzanMemberLockerStatus | null> {
  if (!clientId) return null;
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage.getItem(`${MEMBER_LOCKER_CACHE_PREFIX}${clientId}`) : null;
    if (raw) {
      const parsed = JSON.parse(raw) as { savedAt: number; data: InzanMemberLockerStatus };
      if (parsed?.data && Date.now() - parsed.savedAt < MEMBER_LOCKER_CACHE_TTL_MS) {
        return parsed.data;
      }
    }
  } catch {
    // proceed to fetch
  }
  return fetchMemberLockerStatus(clientId);
}

export async function fetchMemberLockerStatus(
  clientId: string,
  options: { force?: boolean } = {}
): Promise<InzanMemberLockerStatus> {
  const memHit = memoryMemberStatusCache.get(clientId);
  if (!options.force && memHit && Date.now() - memHit.fetchedAt < LOCKER_MEMBER_FRESH_MS) {
    return memHit.data;
  }

  const existing = inflightMemberStatus.get(clientId);
  if (existing) return existing;

  const task = (async (): Promise<InzanMemberLockerStatus> => {
    try {
      if (!options.force && Date.now() < lockerCircuitOpenUntil) {
        throw new Error('Locker bridge cooldown active');
      }
      const res = await requestJson<InzanMemberLockerStatus>(
        `/api/inzan/lockers/member-status?clientId=${encodeURIComponent(clientId)}`,
        { timeoutMs: 3000 }
      );
      saveCachedMemberLockerStatus(clientId, res);
      return res;
    } catch {
      // Graceful D1 fallback when hardware bridge / edge relay is unreachable
      try {
        const snap = await getDocs(collection(db, 'lockers'));
      let assignedLocker: InzanHardwareLocker | null = null;
      let menTotal = 0;
      let menAvail = 0;
      let womenTotal = 0;
      let womenAvail = 0;

      for (const docSnap of snap.docs) {
        const d = docSnap.data() as Record<string, any>;
        const name = String(d.number || d.name || d.locker_id || docSnap.id).trim();
        if (/reader|spare|relay/i.test(name)) continue;
        const hwId = Number(d.hardwareId || docSnap.id);
        if (!Number.isFinite(hwId)) continue;
        const isFemale = /^F\d/i.test(name) || String(d.gender || '').toLowerCase() === 'women';
        const isAssigned =
          d.status === 'Assigned' ||
          d.hardwareStatus === 'occupied' ||
          d.hardwareStatus === 'in-use';
        const isMaint = d.status === 'Maintenance' || d.hardwareStatus === 'maintenance';
        const isOnline = Boolean(d.isOnline);

        if (isFemale) {
          if (!isMaint) womenTotal += 1;
          if (!isMaint && !isAssigned && isOnline) womenAvail += 1;
        } else {
          if (!isMaint) menTotal += 1;
          if (!isMaint && !isAssigned && isOnline) menAvail += 1;
        }

        if (!assignedLocker && isAssigned && String(d.assignedTo || '').trim() === String(clientId).trim()) {
          assignedLocker = {
            id: hwId,
            locker_id: String(d.locker_id || docSnap.id),
            name,
            location: String(d.location || ''),
            status: 'occupied',
            ip_address: d.ipAddress || null,
            topic: null,
            num_locks: 1,
            controller_type: null,
            last_heartbeat: d.lastHeartbeat || null,
            uptime: null,
            is_online: isOnline ? 1 : 0,
            user_id: d.hardwareUserId ?? 1,
            last_used: d.updatedAt || null,
            controller_id: d.controllerId ?? null,
            channel: d.channel ?? null,
            protocol: d.protocol || 'aywana',
            unique_id: null,
            state_topic: null,
            command_topic: null,
            relay_state: d.relayState || 'OFF',
            gender: isFemale ? 'women' : 'men',
            gender_locked: 1,
            has_assignment: true,
            crmClientId: d.assignedTo || null,
            crmClientName: d.assignedToName || null,
            crmPin: d.code || null,
          };
        }
      }

        const fallbackRes: InzanMemberLockerStatus = {
          ok: true,
          bridgeOffline: true,
          assignedLocker,
          occupant: null,
          pin: assignedLocker?.crmPin || null,
          sessionToken: null,
          expiresAt: null,
          unlockUrl: 'https://inzan.tailaf3d90.ts.net/unlock',
          groups: [
            { id: 40, name: 'Men', slug: 'men', color: '#3B82F6', availableOnline: menAvail, total: menTotal },
            { id: 41, name: 'Women', slug: 'women', color: '#EC4899', availableOnline: womenAvail, total: womenTotal },
          ],
        };
        saveCachedMemberLockerStatus(clientId, fallbackRes);
        return fallbackRes;
      } catch {
        return {
          ok: true,
          bridgeOffline: true,
          assignedLocker: null,
          occupant: null,
          pin: null,
          sessionToken: null,
          expiresAt: null,
          unlockUrl: 'https://inzan.tailaf3d90.ts.net/unlock',
          groups: [],
        };
      }
    }
  })().finally(() => {
    inflightMemberStatus.delete(clientId);
  });

  inflightMemberStatus.set(clientId, task);
  return task;
}

export async function memberClaimLocker(payload: {
  clientId: string;
  clientName: string;
  gender?: string;
  groupId?: number;
  lockerId?: number;
  phone?: string;
  email?: string;
}): Promise<{
  ok: boolean;
  locker: InzanHardwareLocker;
  user: InzanLockerUser;
  pin: string | null;
  sessionToken: string | null;
  expiresAt: string;
}> {
  invalidateLockerCaches(payload.clientId);
  return requestJson('/api/inzan/lockers/member-claim', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function memberLinkLockerByPin(payload: {
  pin: string;
  clientId?: string;
  clientName?: string;
}): Promise<{
  ok: boolean;
  session: {
    token: string;
    locker_name: string;
    expires_at: string;
    extensions_left?: number;
  };
  locker?: InzanHardwareLocker | null;
}> {
  return requestJson('/api/inzan/lockers/public/unlock', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function memberCheckSessionStatus(token: string): Promise<{
  state: 'active' | 'expired';
  locker_name?: string;
  expires_at?: string;
  extensions_left?: number;
}> {
  return requestJson('/api/inzan/lockers/public/session/status', {
    method: 'POST',
    body: JSON.stringify({ token }),
  });
}

export async function memberOpenLocker(payload: {
  clientId?: string;
  lockerId?: number;
  sessionToken?: string;
}): Promise<{ ok: boolean; message?: string }> {
  return requestJson('/api/inzan/lockers/member-open', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function memberExtendLocker(payload: {
  clientId?: string;
  lockerId?: number;
  userId?: number;
  sessionToken?: string;
}): Promise<{ ok: boolean; expires_at: string; extensions_left?: number }> {
  return requestJson('/api/inzan/lockers/member-extend', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function memberReleaseLocker(payload: {
  clientId?: string;
  lockerId?: number;
  sessionToken?: string;
  lockerName?: string;
}): Promise<{ ok: boolean; alreadyReleased?: boolean }> {
  invalidateLockerCaches(payload.clientId);
  return requestJson('/api/inzan/lockers/member-release', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
