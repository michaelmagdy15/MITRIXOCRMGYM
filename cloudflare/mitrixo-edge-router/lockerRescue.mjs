/**
 * Cloudflare Edge Locker Rescue for INZAN Athletics
 *
 * Activates automatically ONLY when mitrixo-gateway.onrender.com fails a request to
 * /api/inzan/lockers/* due to Firebase Spark Firestore quota exhaustion or missing config.
 *
 * Security:
 * - Verifies caller Firebase ID tokens cryptographically (RS256 against Google JWKS) for
 *   project `inzan-crm-spark-26`.
 * - Enforces staff RBAC (`admin`, `crm_admin`, `super_admin`, `frontdesk`, etc.) using JWT
 *   claims + KV backup `collections.users`.
 * - Reads Tailscale hardware URL + credentials from KV `backup:inzanathletics:latest` and
 *   persists active locker sessions/PINs/tokens in KV (`locker_live:*`, 6h TTL).
 */

const FIREBASE_PROJECT_ID = 'inzan-crm-spark-26';
const FIREBASE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const LIVE_KV_TTL_SECONDS = 21600; // 6 hours

const STAFF_ROLES = new Set([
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

let cachedJwks = null;
let cachedBackup = null;
let cachedLockerJwt = null;
let cachedD1Lockers = null;
let cachedD1Users = null;
let cachedD1Clients = null;
let cachedD1Settings = new Map();
let cachedHardwareSnapshot = null;
let lastHardwareFailAt = 0;
const D1_CACHE_TTL_MS = 5 * 60_000;
const HW_SNAPSHOT_TTL_MS = 8_000;
const HW_FAIL_COOLDOWN_MS = 60_000;

function jsonResponse(payload, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Mitrixo-Edge-Rescue': 'active',
      ...extraHeaders,
    },
  });
}

export function shouldTriggerLockerRescue(upstreamRes, bodyText) {
  if (!upstreamRes) return true;
  if (upstreamRes.ok) return false;
  if (upstreamRes.status >= 500) return true;
  const text = String(bodyText || '');
  if (upstreamRes.status === 404 && /Cannot (GET|POST|PUT|DELETE) \/api\/inzan\/lockers\//i.test(text)) {
    return true;
  }
  if ((upstreamRes.status === 403 || upstreamRes.status === 404) && /Locker server HTTP (403|404)/i.test(text)) {
    return true;
  }
  return /quota exceeded|quota shield|credentials are not configured|RESOURCE_EXHAUSTED/i.test(
    text
  );
}

// ---------------------------------------------------------------------------
// 1. Cryptographic Firebase RS256 ID Token Verification
// ---------------------------------------------------------------------------
function base64UrlToUint8Array(input) {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLen);
  const raw = atob(padded);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) {
    bytes[i] = raw.charCodeAt(i);
  }
  return bytes;
}

function decodeJwtPart(part) {
  const bytes = base64UrlToUint8Array(part);
  return JSON.parse(new TextDecoder().decode(bytes));
}

async function getFirebasePublicKeys(forceRefresh = false) {
  const nowMs = Date.now();
  if (!forceRefresh && cachedJwks && cachedJwks.expiresAtMs > nowMs) {
    return cachedJwks.keys;
  }

  const res = await fetch(FIREBASE_JWKS_URL);
  if (!res.ok) {
    throw new Error(`Failed loading Firebase JWKS (${res.status})`);
  }
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch?.[1] ? Number(maxAgeMatch[1]) : 3600;

  const body = await res.json();
  const keys = new Map();
  for (const jwk of body.keys || []) {
    if (jwk.kty === 'RSA' && jwk.kid) {
      const key = await crypto.subtle.importKey(
        'jwk',
        jwk,
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['verify']
      );
      keys.set(jwk.kid, key);
    }
  }
  cachedJwks = {
    keys,
    expiresAtMs: nowMs + Math.max(60, maxAgeSec) * 1000,
  };
  return keys;
}

export async function verifyInzanFirebaseJwt(token) {
  const segments = String(token || '').split('.');
  if (segments.length !== 3) {
    const err = new Error('Malformed bearer token.');
    err.status = 401;
    throw err;
  }
  const [headerSeg, payloadSeg, sigSeg] = segments;
  let header;
  let payload;
  try {
    header = decodeJwtPart(headerSeg);
    payload = decodeJwtPart(payloadSeg);
  } catch {
    const err = new Error('Invalid token encoding.');
    err.status = 401;
    throw err;
  }

  if (header.alg !== 'RS256' || !header.kid) {
    const err = new Error('Unsupported token signature.');
    err.status = 401;
    throw err;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== FIREBASE_PROJECT_ID) {
    const err = new Error('Token audience mismatch.');
    err.status = 401;
    throw err;
  }
  if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) {
    const err = new Error('Token issuer mismatch.');
    err.status = 401;
    throw err;
  }
  if (!payload.sub || typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    const err = new Error('Expired or missing subject claim.');
    err.status = 401;
    throw err;
  }

  let keys = await getFirebasePublicKeys(false);
  let verifyKey = keys.get(header.kid);
  if (!verifyKey) {
    keys = await getFirebasePublicKeys(true);
    verifyKey = keys.get(header.kid);
  }
  if (!verifyKey) {
    const err = new Error('Unknown token signing key.');
    err.status = 401;
    throw err;
  }

  const signingBytes = new TextEncoder().encode(`${headerSeg}.${payloadSeg}`);
  const sigBytes = base64UrlToUint8Array(sigSeg);
  const valid = await crypto.subtle.verify(
    { name: 'RSASSA-PKCS1-v1_5' },
    verifyKey,
    sigBytes,
    signingBytes
  );
  if (!valid) {
    const err = new Error('Invalid token signature.');
    err.status = 401;
    throw err;
  }

  return payload;
}

// ---------------------------------------------------------------------------
// 2. Fast D1 + Cloudflare KV Backup & Caller Resolution
// ---------------------------------------------------------------------------
async function loadD1Doc(env, colPath, docId) {
  if (!env.CRM_DB) return null;
  const cacheKey = `${colPath}/${docId}`;
  const cached = cachedD1Settings.get(cacheKey);
  if (cached && cached.expiresAtMs > Date.now()) return cached.data;
  try {
    const row = await env.CRM_DB.prepare(
      'SELECT data FROM fs_docs WHERE col_path = ? AND doc_id = ? LIMIT 1'
    )
      .bind(colPath, docId)
      .first();
    const parsed = row?.data ? JSON.parse(row.data) : null;
    if (parsed) {
      cachedD1Settings.set(cacheKey, { data: parsed, expiresAtMs: Date.now() + D1_CACHE_TTL_MS });
    }
    return parsed;
  } catch {
    return null;
  }
}

async function loadD1CollectionMap(env, colPath, cacheSlot) {
  const now = Date.now();
  if (!env.CRM_DB) return null;
  if (cacheSlot === 'lockers' && cachedD1Lockers && cachedD1Lockers.expiresAtMs > now) {
    return cachedD1Lockers.map;
  }
  if (cacheSlot === 'users' && cachedD1Users && cachedD1Users.expiresAtMs > now) {
    return cachedD1Users.map;
  }
  if (cacheSlot === 'clients' && cachedD1Clients && cachedD1Clients.expiresAtMs > now) {
    return cachedD1Clients.map;
  }
  try {
    const res = await env.CRM_DB.prepare('SELECT doc_id, data FROM fs_docs WHERE col_path = ?')
      .bind(colPath)
      .all();
    const map = {};
    for (const r of res?.results || []) {
      try {
        map[r.doc_id] = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
      } catch {
        // skip malformed row
      }
    }
    const entry = { map, expiresAtMs: now + D1_CACHE_TTL_MS };
    if (cacheSlot === 'lockers') cachedD1Lockers = entry;
    if (cacheSlot === 'users') cachedD1Users = entry;
    if (cacheSlot === 'clients') cachedD1Clients = entry;
    return map;
  } catch {
    return null;
  }
}

async function loadInzanKvBackup(env) {
  const now = Date.now();
  if (cachedBackup && cachedBackup.expiresAtMs > now) {
    return cachedBackup.data;
  }
  if (!env.QUOTA_BACKUPS) return null;

  const gzBuf = await env.QUOTA_BACKUPS.get('backup:inzanathletics:latest', 'arrayBuffer');
  if (!gzBuf) return null;

  const decompressedStream = new Blob([gzBuf]).stream().pipeThrough(new DecompressionStream('gzip'));
  const json = await new Response(decompressedStream).json();

  cachedBackup = {
    data: json,
    expiresAtMs: now + 5 * 60_000,
  };
  return json;
}

async function loadFastStore(env) {
  if (env.CRM_DB) {
    const [cfgDoc, bridgeDoc, usersMap, lockersMap] = await Promise.all([
      loadD1Doc(env, 'settings', 'inzan_locker_config'),
      loadD1Doc(env, 'settings', 'inzan_locker_bridge_state'),
      loadD1CollectionMap(env, 'users', 'users'),
      loadD1CollectionMap(env, 'lockers', 'lockers'),
    ]);
    if (cfgDoc || lockersMap) {
      return {
        fromD1: true,
        collections: {
          settings: {
            ...(cfgDoc ? { inzan_locker_config: cfgDoc } : {}),
            ...(bridgeDoc ? { inzan_locker_bridge_state: bridgeDoc } : {}),
          },
          users: usersMap || {},
          lockers: lockersMap || {},
          clients: cachedD1Clients?.map || {},
        },
      };
    }
  }
  return loadInzanKvBackup(env);
}

async function authenticateRescueCaller(request, env, backup) {
  const authHeader = request.headers.get('authorization') || '';
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;

  const decoded = await verifyInzanFirebaseJwt(token);
  const email = String(decoded.email || '').toLowerCase();
  const isSuperAdminEmail =
    email === 'michaelmitry13@gmail.com' ||
    email === 'magd.gallab@gmail.com' ||
    (email.endsWith('@inzan.com') && decoded.email_verified === true);

  const usersMap = backup?.collections?.users || {};
  const userData =
    usersMap[decoded.uid] ||
    (email
      ? Object.values(usersMap).find((u) => String(u?.email || '').toLowerCase() === email)
      : null) ||
    null;

  const claimRole = String(decoded.role || '').toLowerCase();
  const role = String(
    userData?.role || claimRole || (isSuperAdminEmail ? 'crm_admin' : 'client')
  ).toLowerCase();
  const isStaff = isSuperAdminEmail || STAFF_ROLES.has(role);

  let clientDocId = userData?.clientDocId ? String(userData.clientDocId) : null;
  let clientRecordId = userData?.clientRecordId ? String(userData.clientRecordId) : null;

  if (!clientDocId && !isStaff) {
    if (env.CRM_DB) {
      try {
        const clientRow = await env.CRM_DB.prepare(
          "SELECT doc_id, data FROM fs_docs WHERE col_path = 'clients' AND (json_extract(data, '$.portalUserId') = ? OR lower(json_extract(data, '$.email')) = ?) LIMIT 1"
        )
          .bind(decoded.uid, email || '__none__')
          .first();
        if (clientRow?.data) {
          const matchedClient = JSON.parse(clientRow.data);
          clientDocId = String(matchedClient.id || clientRow.doc_id || '').trim() || null;
          clientRecordId = String(matchedClient.memberId || clientDocId || '').trim() || null;
        }
      } catch {
        // fall through to backup lookup
      }
    }
    if (!clientDocId) {
      const clientsMap =
        Object.keys(backup?.collections?.clients || {}).length > 0
          ? backup.collections.clients
          : (await loadD1CollectionMap(env, 'clients', 'clients')) || {};
      const matchedClient = Object.values(clientsMap).find(
        (c) =>
          c?.portalUserId === decoded.uid ||
          (email && String(c?.email || '').toLowerCase() === email)
      );
      if (matchedClient) {
        clientDocId = String(matchedClient.id || '').trim() || null;
        clientRecordId = String(matchedClient.memberId || matchedClient.id || '').trim() || null;
      } else if (env.QUOTA_BACKUPS) {
        const kvBound = await env.QUOTA_BACKUPS.get(`locker_live:uid:${decoded.uid}`);
        if (kvBound) clientDocId = kvBound.trim();
      }
    }
  }

  return {
    uid: decoded.uid,
    email,
    name: String(userData?.name || decoded.name || email || 'User'),
    role,
    isStaff,
    clientDocId,
    clientRecordId,
  };
}

async function verifyMemberOwnership(caller, targetClientId, env) {
  if (caller.isStaff) return true;
  if (!targetClientId) return false;
  const target = String(targetClientId).trim();
  if (!target) return false;
  if (caller.uid === target) return true;
  if (caller.clientDocId && caller.clientDocId === target) return true;
  if (caller.clientRecordId && caller.clientRecordId === target) return true;
  if (env.QUOTA_BACKUPS) {
    const existingBound = await env.QUOTA_BACKUPS.get(`locker_live:uid:${caller.uid}`);
    if (existingBound) {
      return existingBound.trim() === target;
    }
    await env.QUOTA_BACKUPS.put(`locker_live:uid:${caller.uid}`, target, {
      expirationTtl: LIVE_KV_TTL_SECONDS,
    });
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// 3. Hardware Locker Server (Tailscale Frontdesk API)
// ---------------------------------------------------------------------------
function getLockerConfigFromBackup(backup) {
  const raw = backup?.collections?.settings?.inzan_locker_config || {};
  const baseUrl = String(raw.baseUrl || 'https://inzan.tailaf3d90.ts.net')
    .trim()
    .replace(/\/+$/, '');
  const username = String(raw.username || 'frontdesk').trim();
  const password = String(raw.password || '');
  if (!password) {
    const err = new Error('Inzan locker server credentials missing from backup.');
    err.status = 500;
    throw err;
  }
  return { baseUrl, username, password };
}

async function getHardwareJwt(cfg, force = false) {
  const now = Date.now();
  if (!force && cachedLockerJwt && cachedLockerJwt.baseUrl === cfg.baseUrl && cachedLockerJwt.expiresAt > now) {
    return cachedLockerJwt.token;
  }

  const res = await fetch(`${cfg.baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: cfg.username,
      password: cfg.password,
      rememberMe: true,
    }),
    signal: AbortSignal.timeout(2500),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.token) {
    const err = new Error(data?.error || data?.message || `Locker hardware login failed (${res.status})`);
    err.status = res.status || 502;
    throw err;
  }

  cachedLockerJwt = {
    token: String(data.token),
    baseUrl: cfg.baseUrl,
    expiresAt: now + 30 * 60_000,
  };
  return cachedLockerJwt.token;
}

async function lockerApi(cfg, path, options = {}) {
  const method = options.method || 'GET';
  const timeoutMs = options.timeoutMs || (method === 'GET' ? 2800 : 4000);
  const headers = { 'Content-Type': 'application/json' };
  if (!options.isPublic) {
    const jwt = await getHardwareJwt(cfg);
    headers.Authorization = `Bearer ${jwt}`;
  }

  let res = await fetch(`${cfg.baseUrl}${path}`, {
    method,
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (res.status === 401 && !options.isPublic) {
    const freshJwt = await getHardwareJwt(cfg, true);
    headers.Authorization = `Bearer ${freshJwt}`;
    res = await fetch(`${cfg.baseUrl}${path}`, {
      method,
      headers,
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
  }

  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text };
  }

  if (!res.ok) {
    const err = new Error(data?.error || data?.reason || data?.message || `Locker API HTTP ${res.status}`);
    err.status = res.status;
    err.payload = data;
    throw err;
  }
  if (method !== 'GET') {
    cachedHardwareSnapshot = null;
  }
  return data;
}

function isHardwareLockerUsable(locker) {
  if (!locker) return false;
  if (String(locker.status || '').toLowerCase() === 'maintenance') return false;
  if (String(locker.location || '').trim().toLowerCase() === 'auto-discovered') return false;
  const name = String(locker.name || '').trim();
  if (/^(?:f?spare|mspare|relay\s*\d+)|reader/i.test(name)) return false;
  return true;
}

function isHardwareLockerAssignable(locker) {
  return (
    isHardwareLockerUsable(locker) &&
    String(locker.status || '').toLowerCase() === 'available' &&
    Number(locker.is_online) === 1 &&
    locker.assignment_available !== 0 &&
    locker.has_assignment !== true
  );
}

function buildMemberGroupsSummary(groups, lockers) {
  return (groups || []).map((g) => {
    const idSet = new Set(Array.isArray(g.locker_ids) ? g.locker_ids.map(Number) : []);
    const groupLockers = (lockers || []).filter((l) => idSet.has(Number(l.id)));
    const usable = groupLockers.filter(isHardwareLockerUsable);
    const availableOnline = usable.filter(isHardwareLockerAssignable).length;
    const occupiedCount = usable.filter(
      (l) => String(l.status || '').toLowerCase() === 'occupied' || l.has_assignment === true
    ).length;
    const maintenanceCount = groupLockers.length - usable.length;
    return {
      id: g.id,
      name: g.name,
      slug: g.slug,
      color: g.color || '#3B82F6',
      availableOnline,
      total: usable.length,
      occupiedCount,
      maintenanceCount,
    };
  });
}

async function saveLiveLockerKv(env, record) {
  if (!env.QUOTA_BACKUPS || !record?.lockerId) return;
  const puts = [
    env.QUOTA_BACKUPS.put(`locker_live:id:${record.lockerId}`, JSON.stringify(record), {
      expirationTtl: LIVE_KV_TTL_SECONDS,
    }),
  ];
  if (record.assignedTo) {
    puts.push(
      env.QUOTA_BACKUPS.put(`locker_live:client:${record.assignedTo}`, JSON.stringify(record), {
        expirationTtl: LIVE_KV_TTL_SECONDS,
      })
    );
  }
  await Promise.all(puts);
}

async function clearLiveLockerKv(env, clientId, lockerId) {
  if (!env.QUOTA_BACKUPS) return;
  const dels = [];
  if (clientId) dels.push(env.QUOTA_BACKUPS.delete(`locker_live:client:${clientId}`));
  if (lockerId) dels.push(env.QUOTA_BACKUPS.delete(`locker_live:id:${lockerId}`));
  await Promise.all(dels);
}

async function getLiveKvByClient(env, clientId) {
  if (!env.QUOTA_BACKUPS || !clientId) return null;
  return env.QUOTA_BACKUPS.get(`locker_live:client:${clientId}`, 'json').catch(() => null);
}

async function getLiveKvByLockerId(env, lockerId) {
  if (!env.QUOTA_BACKUPS || !lockerId) return null;
  return env.QUOTA_BACKUPS.get(`locker_live:id:${lockerId}`, 'json').catch(() => null);
}

function parseJsonBodyBuffer(bodyBuf) {
  if (!bodyBuf || bodyBuf.byteLength === 0) return {};
  try {
    return JSON.parse(new TextDecoder().decode(bodyBuf));
  } catch {
    return {};
  }
}

function findBackupLockerForClient(backup, clientId) {
  const lockersMap = backup?.collections?.lockers || {};
  for (const [docId, docData] of Object.entries(lockersMap)) {
    if (docData && String(docData.assignedTo || '').trim() === String(clientId).trim()) {
      return { id: Number(docId), ...docData };
    }
  }
  return null;
}

function normalizeSnapshot(raw) {
  const lockers = Array.isArray(raw?.lockers) ? raw.lockers : [];
  const validIds = new Set(lockers.map((l) => Number(l.id)));
  const groups = (Array.isArray(raw?.groups) ? raw.groups : []).map((g) => {
    const nl = String(g.name || '').toLowerCase();
    const isWomen = nl.includes('women') || nl.includes('female') || g.id === 41;
    const isMen = !isWomen && (nl.includes('men') || nl.includes('male') || g.id === 40);
    return {
      ...g,
      slug: g.slug || (isWomen ? 'women' : isMen ? 'men' : 'lockers'),
      color: g.color || (isWomen ? '#DB2777' : '#3B82F6'),
      locker_ids: Array.isArray(g.locker_ids)
        ? g.locker_ids.map(Number).filter((id) => validIds.has(id))
        : [],
    };
  });
  return { lockers, groups, controllers: Array.isArray(raw?.controllers) ? raw.controllers : [] };
}

function buildOfflineFallbackSnapshot(backup) {
  const lockersMap = backup?.collections?.lockers || {};
  const lockers = [];
  const menIds = [];
  const womenIds = [];
  for (const [docId, docData] of Object.entries(lockersMap)) {
    if (!docData || typeof docData !== 'object') continue;
    const hwId = Number(docData.hardwareId || docId);
    if (!Number.isFinite(hwId) || hwId <= 0) continue;
    const name = String(docData.number || docData.name || docData.locker_id || docId).trim();
    if (/reader/i.test(name)) continue;
    const isFemale = /^F\d/i.test(name) || String(docData.gender || '').toLowerCase() === 'women';
    const isAssigned =
      docData.status === 'Assigned' ||
      docData.hardwareStatus === 'occupied' ||
      docData.hardwareStatus === 'in-use';
    const isMaint = docData.status === 'Maintenance' || docData.hardwareStatus === 'maintenance';
    if (isFemale) womenIds.push(hwId);
    else menIds.push(hwId);
    lockers.push({
      id: hwId,
      locker_id: String(docData.locker_id || docId),
      name,
      location: String(docData.location || ''),
      status: isMaint ? 'maintenance' : isAssigned ? 'occupied' : 'available',
      ip_address: docData.ipAddress || null,
      topic: null,
      num_locks: 1,
      controller_type: null,
      last_heartbeat: docData.lastHeartbeat || null,
      uptime: null,
      is_online: docData.isOnline ? 1 : 0,
      user_id: docData.hardwareUserId ?? (isAssigned ? 1 : null),
      last_used: docData.updatedAt || null,
      controller_id: docData.controllerId ?? null,
      channel: docData.channel ?? null,
      protocol: docData.protocol || 'aywana',
      unique_id: null,
      state_topic: null,
      command_topic: null,
      relay_state: docData.relayState || 'OFF',
      gender: isFemale ? 'women' : 'men',
      gender_locked: 1,
      has_assignment: isAssigned,
      crmClientId: docData.assignedTo || null,
      crmClientName: docData.assignedToName || null,
      crmPin: docData.code || null,
    });
  }
  const groups = [
    { id: 40, name: 'Men', slug: 'men', description: "Men's Locker Room", color: '#3B82F6', is_system: 1, locker_ids: menIds },
    { id: 41, name: 'Women', slug: 'women', description: "Women's Locker Room", color: '#EC4899', is_system: 1, locker_ids: womenIds },
  ];
  return { lockers, groups, controllers: [] };
}

// ---------------------------------------------------------------------------
// 4. Main Rescue Request Dispatcher
// ---------------------------------------------------------------------------
export async function handleInzanLockerRescue(request, url, bodyBuf, env) {
  const subPath = url.pathname.replace(/^\/api\/inzan\/lockers/, '') || '/';
  const method = request.method.toUpperCase();

  try {
    const backup = await loadFastStore(env);
    if (!backup) {
      return jsonResponse({ error: 'Edge locker store unavailable.' }, 503);
    }
    const cfg = getLockerConfigFromBackup(backup);

    // Public room unlock QR image (binary PNG from locker server)
    if (subPath === '/public/unlock-qr' && method === 'GET') {
      const qrRes = await fetch(`${cfg.baseUrl}/api/public/unlock-qr`, {
        signal: AbortSignal.timeout(7000),
      });
      if (!qrRes.ok) {
        return jsonResponse({ error: `Failed to load Room Unlock QR (HTTP ${qrRes.status})` }, 502);
      }
      return new Response(qrRes.body, {
        status: 200,
        headers: {
          'Content-Type': qrRes.headers.get('content-type') || 'image/png',
          'Cache-Control': 'public, max-age=300',
        },
      });
    }

    // Public session status check (used right after unlock/claim)
    if (subPath === '/public/session/status' && method === 'POST') {
      const body = parseJsonBodyBuffer(bodyBuf);
      if (!body.token) return jsonResponse({ error: 'Session token is required.' }, 400);
      const data = await lockerApi(cfg, '/api/public/session/status', {
        method: 'POST',
        body: { token: String(body.token) },
        isPublic: true,
      });
      return jsonResponse(data);
    }

    const caller = await authenticateRescueCaller(request, env, backup);
    if (!caller) {
      return jsonResponse({ error: 'Unauthorized: Valid login required.' }, 401);
    }

    // 1. GET /member-status
    if (subPath === '/member-status' && method === 'GET') {
      const clientId = String(
        url.searchParams.get('clientId') || caller.clientDocId || caller.clientRecordId || caller.uid
      ).trim();

      if (!(await verifyMemberOwnership(caller, clientId, env))) {
        return jsonResponse({ error: 'Forbidden: Cannot view locker status for another member.' }, 403);
      }

      let snapshot;
      let bridgeOffline = false;
      const nowMs = Date.now();
      if (cachedHardwareSnapshot && cachedHardwareSnapshot.expiresAtMs > nowMs) {
        snapshot = cachedHardwareSnapshot.snapshot;
      } else if (lastHardwareFailAt > 0 && nowMs - lastHardwareFailAt < HW_FAIL_COOLDOWN_MS) {
        bridgeOffline = true;
        snapshot = buildOfflineFallbackSnapshot(backup);
      } else {
        try {
          const rawSnap = await lockerApi(cfg, '/api/frontdesk/lockers');
          snapshot = normalizeSnapshot(rawSnap);
          cachedHardwareSnapshot = { snapshot, expiresAtMs: nowMs + HW_SNAPSHOT_TTL_MS };
          lastHardwareFailAt = 0;
        } catch {
          lastHardwareFailAt = Date.now();
          bridgeOffline = true;
          snapshot = buildOfflineFallbackSnapshot(backup);
        }
      }
      const { lockers, groups } = snapshot;

      const kvSession = await getLiveKvByClient(env, clientId);
      const backupDoc = findBackupLockerForClient(backup, clientId);
      const stored = kvSession || backupDoc;

      let assignedLocker = null;
      if (stored?.lockerId || stored?.hardwareId || stored?.id) {
        const lid = Number(stored.lockerId || stored.hardwareId || stored.id);
        const hw = lockers.find((l) => Number(l.id) === lid) || null;
        if (
          hw &&
          (String(hw.status || '').toLowerCase() === 'occupied' ||
            String(hw.status || '').toLowerCase() === 'in-use' ||
            hw.has_assignment === true)
        ) {
          const grp = groups.find((g) => g.locker_ids.includes(Number(hw.id))) || null;
          assignedLocker = {
            ...hw,
            group: grp,
            crmClientId: clientId,
            crmClientName: stored.assignedToName || caller.name || null,
            crmPin: stored.pin || stored.code || null,
          };
        } else if (kvSession && hw && !bridgeOffline) {
          await clearLiveLockerKv(env, clientId, lid);
        }
      }

      return jsonResponse({
        ok: true,
        bridgeOffline,
        assignedLocker,
        occupant: null,
        pin: assignedLocker ? String(stored?.pin || stored?.code || '') || null : null,
        sessionToken: assignedLocker ? String(stored?.sessionToken || '') || null : null,
        expiresAt: assignedLocker ? stored?.expiresAt || null : null,
        unlockUrl: `${cfg.baseUrl}/unlock`,
        groups: buildMemberGroupsSummary(groups, lockers),
      });
    }

    // 2. POST /member-claim
    if (subPath === '/member-claim' && method === 'POST') {
      const body = parseJsonBodyBuffer(bodyBuf);
      const clientId = String(
        body.clientId || caller.clientDocId || caller.clientRecordId || caller.uid
      ).trim();
      const clientName = String(body.clientName || caller.name || 'Member').trim();

      if (!(await verifyMemberOwnership(caller, clientId, env))) {
        return jsonResponse({ error: 'Forbidden: Cannot claim a locker for another member.' }, 403);
      }

      let groupId = body.groupId ? Number(body.groupId) : 0;
      if (!groupId) {
        const rawSnap = await lockerApi(cfg, '/api/frontdesk/lockers');
        const { groups } = normalizeSnapshot(rawSnap);
        const gLower = String(body.gender || '').toLowerCase();
        const isFemale = gLower.startsWith('f') || gLower.includes('women') || gLower.includes('female');
        const targetGrp =
          groups.find((g) =>
            isFemale
              ? g.slug === 'women' || String(g.name || '').toLowerCase().includes('women')
              : g.slug === 'men' || String(g.name || '').toLowerCase().includes('men')
          ) || groups[0];
        groupId = Number(targetGrp?.id || 40);
      }

      const assignData = await lockerApi(cfg, '/api/frontdesk/assign', {
        method: 'POST',
        body: { group_id: groupId, request_id: crypto.randomUUID() },
      });

      const assignedLocker = assignData?.locker || null;
      const pin = assignData?.pin ? String(assignData.pin) : null;
      let expiresAt = assignData?.expires_at || new Date(Date.now() + 3 * 3600 * 1000).toISOString();
      let sessionToken = null;

      if (pin) {
        try {
          const unlockRes = await lockerApi(cfg, '/api/public/unlock', {
            method: 'POST',
            body: { pin },
            isPublic: true,
          });
          if (unlockRes?.session?.token) sessionToken = String(unlockRes.session.token);
          if (unlockRes?.session?.expires_at) expiresAt = String(unlockRes.session.expires_at);
        } catch {
          // ignore optional link error; PIN still returned
        }
      }

      if (assignedLocker?.id) {
        await saveLiveLockerKv(env, {
          lockerId: Number(assignedLocker.id),
          lockerName: assignedLocker.name || String(assignedLocker.id),
          assignedTo: clientId,
          assignedToName: clientName,
          pin: pin || '',
          sessionToken: sessionToken || '',
          expiresAt,
          updatedAt: new Date().toISOString(),
        });
      }

      return jsonResponse({
        ok: true,
        locker: assignedLocker,
        user: assignData?.user || null,
        pin,
        sessionToken,
        expiresAt,
      });
    }

    // 3. POST /public/unlock (PIN linking)
    if (subPath === '/public/unlock' && method === 'POST') {
      const body = parseJsonBodyBuffer(bodyBuf);
      if (!body.pin) return jsonResponse({ error: 'PIN is required.' }, 400);

      const data = await lockerApi(cfg, '/api/public/unlock', {
        method: 'POST',
        body: { pin: String(body.pin).trim() },
        isPublic: true,
      });

      const session = data?.session;
      let matchedLocker = null;
      const clientId = String(body.clientId || caller.clientDocId || caller.clientRecordId || caller.uid).trim();
      const clientName = String(body.clientName || caller.name || 'Member').trim();

      if (session?.token && session?.locker_name) {
        const rawSnap = await lockerApi(cfg, '/api/frontdesk/lockers');
        const hw = (rawSnap.lockers || []).find(
          (l) => String(l.name || '').trim() === String(session.locker_name).trim()
        );
        if (hw) {
          matchedLocker = { id: Number(hw.id), ...hw };
          await saveLiveLockerKv(env, {
            lockerId: Number(hw.id),
            lockerName: hw.name,
            assignedTo: clientId,
            assignedToName: clientName,
            pin: String(body.pin).trim(),
            sessionToken: String(session.token),
            expiresAt: session.expires_at || null,
            updatedAt: new Date().toISOString(),
          });
        }
      }

      return jsonResponse({ ok: true, session, locker: matchedLocker });
    }

    // 4. POST /member-open
    if (subPath === '/member-open' && method === 'POST') {
      const body = parseJsonBodyBuffer(bodyBuf);
      const clientId = String(
        body.clientId || caller.clientDocId || caller.clientRecordId || caller.uid
      ).trim();

      let tok = body.sessionToken ? String(body.sessionToken).trim() : '';
      const kvSession = !tok ? await getLiveKvByClient(env, clientId) : null;
      if (!tok && kvSession?.sessionToken) tok = String(kvSession.sessionToken);

      if (tok) {
        try {
          await lockerApi(cfg, '/api/public/session/open', {
            method: 'POST',
            body: { token: tok },
            isPublic: true,
          });
          return jsonResponse({ ok: true, message: 'Locker unlocked' });
        } catch {
          // fall through to PIN reissue
        }
      }

      const lockerId = Number(body.lockerId || kvSession?.lockerId || findBackupLockerForClient(backup, clientId)?.id || 0);
      if (!lockerId) {
        return jsonResponse({ error: 'No active assigned locker found to open.' }, 404);
      }
      if (!caller.isStaff && !(await verifyMemberOwnership(caller, clientId, env))) {
        return jsonResponse({ error: 'Forbidden' }, 403);
      }

      const reissueRes = await lockerApi(cfg, '/api/frontdesk/reissue-pin', {
        method: 'POST',
        body: { locker_id: lockerId },
      });
      const pin = String(reissueRes?.pin || '').trim();
      if (!pin) {
        return jsonResponse({ error: 'Could not unlock locker right now.' }, 400);
      }
      const unlockRes = await lockerApi(cfg, '/api/public/unlock', {
        method: 'POST',
        body: { pin },
        isPublic: true,
      });
      const freshTok = String(unlockRes?.session?.token || '');
      if (!freshTok) return jsonResponse({ error: 'Session link failed' }, 400);

      await lockerApi(cfg, '/api/public/session/open', {
        method: 'POST',
        body: { token: freshTok },
        isPublic: true,
      });

      await saveLiveLockerKv(env, {
        lockerId,
        lockerName: kvSession?.lockerName || String(lockerId),
        assignedTo: clientId,
        assignedToName: caller.name,
        pin,
        sessionToken: freshTok,
        expiresAt: unlockRes?.session?.expires_at || null,
        updatedAt: new Date().toISOString(),
      });

      return jsonResponse({ ok: true, message: 'Locker unlocked' });
    }

    // 5. POST /member-extend
    if (subPath === '/member-extend' && method === 'POST') {
      const body = parseJsonBodyBuffer(bodyBuf);
      const clientId = String(
        body.clientId || caller.clientDocId || caller.clientRecordId || caller.uid
      ).trim();
      const kvSession = await getLiveKvByClient(env, clientId);
      const tok = String(body.sessionToken || kvSession?.sessionToken || '').trim();
      if (!tok) {
        return jsonResponse({ error: 'No active locker session token to extend.' }, 400);
      }
      const data = await lockerApi(cfg, '/api/public/session/extend', {
        method: 'POST',
        body: { token: tok },
        isPublic: true,
      });
      if (kvSession?.lockerId && data?.expires_at) {
        await saveLiveLockerKv(env, {
          ...kvSession,
          expiresAt: data.expires_at,
          updatedAt: new Date().toISOString(),
        });
      }
      return jsonResponse({
        ok: true,
        expires_at: data?.expires_at,
        extensions_left: data?.extensions_left,
      });
    }

    // 6. POST /member-release
    if (subPath === '/member-release' && method === 'POST') {
      const body = parseJsonBodyBuffer(bodyBuf);
      const clientId = String(
        body.clientId || caller.clientDocId || caller.clientRecordId || caller.uid
      ).trim();
      const kvSession = await getLiveKvByClient(env, clientId);
      const lockerId = Number(body.lockerId || kvSession?.lockerId || findBackupLockerForClient(backup, clientId)?.id || 0);
      let tok = String(body.sessionToken || kvSession?.sessionToken || '').trim();

      if (!tok && lockerId) {
        const reissueRes = await lockerApi(cfg, '/api/frontdesk/reissue-pin', {
          method: 'POST',
          body: { locker_id: lockerId },
        });
        if (reissueRes?.pin) {
          const unlockRes = await lockerApi(cfg, '/api/public/unlock', {
            method: 'POST',
            body: { pin: String(reissueRes.pin) },
            isPublic: true,
          });
          tok = String(unlockRes?.session?.token || '');
        }
      }

      if (tok) {
        await lockerApi(cfg, '/api/public/session/release', {
          method: 'POST',
          body: { token: tok },
          isPublic: true,
        }).catch(() => {});
      }

      await clearLiveLockerKv(env, clientId, lockerId);
      return jsonResponse({ ok: true });
    }

    // -----------------------------------------------------------------------
    // 5. Staff Locker Console Rescue Routes
    // -----------------------------------------------------------------------
    if (!caller.isStaff) {
      return jsonResponse({ error: 'Forbidden: Staff access required.' }, 403);
    }

    if (subPath === '/overview' && method === 'GET') {
      let snapshot;
      let rawAreas = null;
      let bridgeOffline = false;
      const nowMs = Date.now();
      if (cachedHardwareSnapshot && cachedHardwareSnapshot.expiresAtMs > nowMs) {
        snapshot = cachedHardwareSnapshot.snapshot;
      } else if (lastHardwareFailAt > 0 && nowMs - lastHardwareFailAt < HW_FAIL_COOLDOWN_MS) {
        bridgeOffline = true;
        snapshot = buildOfflineFallbackSnapshot(backup);
      } else {
        try {
          const [rawSnap, areasRes] = await Promise.all([
            lockerApi(cfg, '/api/frontdesk/lockers'),
            lockerApi(cfg, '/api/frontdesk/areas').catch(() => null),
          ]);
          snapshot = normalizeSnapshot(rawSnap);
          rawAreas = areasRes;
          cachedHardwareSnapshot = { snapshot, expiresAtMs: nowMs + HW_SNAPSHOT_TTL_MS };
          lastHardwareFailAt = 0;
        } catch {
          lastHardwareFailAt = Date.now();
          bridgeOffline = true;
          snapshot = buildOfflineFallbackSnapshot(backup);
        }
      }
      const { lockers, groups, controllers } = snapshot;
      const areaList = Array.isArray(rawAreas) ? rawAreas : Array.isArray(rawAreas?.areas) ? rawAreas.areas : [];
      const areas = areaList
        .filter((a) => a && Number.isFinite(Number(a.id)))
        .map((a) => {
          const id = Number(a.id);
          const name = String(a.name || (id === 41 ? 'Women' : id === 40 ? 'Men' : `Area ${id}`)).trim();
          const lower = name.toLowerCase();
          const slug =
            lower.includes('women') || lower.includes('female') || id === 41
              ? 'women'
              : lower.includes('men') || lower.includes('male') || id === 40
              ? 'men'
              : 'lockers';
          return { id, name, slug, available: Math.max(0, Number(a.available) || 0) };
        });

      const kvEntries = await Promise.all(
        lockers.map(async (l) => [String(l.id), await getLiveKvByLockerId(env, l.id)])
      );
      const kvById = new Map(kvEntries);
      const backupLockers = backup?.collections?.lockers || {};

      const enrichedLockers = lockers.map((l) => {
        const kvDoc = kvById.get(String(l.id));
        const bkDoc = backupLockers[String(l.id)] || {};
        const isOccupied =
          String(l.status || '').toLowerCase() === 'occupied' || l.has_assignment === true;
        const grp = groups.find((g) => g.locker_ids.includes(Number(l.id))) || null;
        const rawName = String(l.name || l.id);
        const isFemale = /^F\d/i.test(rawName) || grp?.slug === 'women';
        return {
          ...l,
          gender: l.gender || (isFemale ? 'women' : 'men'),
          group: grp,
          crmClientId: isOccupied ? kvDoc?.assignedTo || bkDoc.assignedTo || null : null,
          crmClientName: isOccupied ? kvDoc?.assignedToName || bkDoc.assignedToName || null : null,
          crmPin: isOccupied ? kvDoc?.pin || bkDoc.code || null : null,
        };
      });

      const onlineCount = enrichedLockers.filter((l) => Number(l.is_online) === 1).length;
      const nowIso = new Date().toISOString();
      return jsonResponse({
        ok: true,
        bridgeOffline,
        serverUrl: cfg.baseUrl,
        serverUsername: cfg.username,
        serverMode: cfg.username.toLowerCase() === 'frontdesk' ? 'frontdesk' : 'admin',
        status: { mqtt: bridgeOffline ? 'offline' : 'connected', connected: !bridgeOffline },
        heartbeat: {
          total: enrichedLockers.length,
          online: onlineCount,
          offline: Math.max(0, enrichedLockers.length - onlineCount),
          noHeartbeat: 0,
          averageUptime: bridgeOffline ? 0 : 100,
          lastHeartbeat: nowIso,
        },
        lockerExpiryHours: 3,
        settings: {},
        lockers: enrichedLockers,
        groups,
        ...(areas.length > 0 ? { areas } : {}),
        controllers,
        readers: [],
        users: [],
        syncedAt: nowIso,
        bridge: {
          online: !bridgeOffline,
          lastSeen: nowIso,
          localUrl: cfg.baseUrl,
          tunnelUrl: cfg.baseUrl,
          hostname: bridgeOffline ? 'edge-offline-fallback' : 'edge-rescue',
          installCommand: '',
        },
      });
    }

    if (subPath === '/frontdesk-logs' && method === 'GET') {
      const allowedPeriods = new Set(['1h', '6h', '24h', '7d', '30d', '90d']);
      const requested = String(url.searchParams.get('period') || '24h').trim();
      const period = allowedPeriods.has(requested) ? requested : '24h';
      const raw = await lockerApi(cfg, `/api/frontdesk/logs?period=${encodeURIComponent(period)}`);
      return jsonResponse({
        ok: true,
        enabled: Boolean(raw?.enabled ?? true),
        generatedAt: raw?.generatedAt || new Date().toISOString(),
        sampledAt: raw?.sampledAt || null,
        period: String(raw?.window?.period || period),
        timezone: String(raw?.window?.timezone || 'Africa/Cairo'),
        fleetSummary: raw?.fleetSummary || null,
        status: String(raw?.outages?.status || 'ok'),
        headline: String(raw?.outages?.headline || ''),
        subline: String(raw?.outages?.subline || ''),
        now: raw?.outages?.now || null,
        windowSummary: raw?.outages?.windowSummary || null,
        stories: Array.isArray(raw?.outages?.stories) ? raw.outages.stories.slice(0, 25) : [],
      });
    }

    if ((subPath === '/assign-cardless' || subPath === '/rfid-scan') && method === 'POST') {
      const body = parseJsonBodyBuffer(bodyBuf);
      const groupId = Number(body.groupId);
      if (!groupId) return jsonResponse({ error: 'groupId is required.' }, 400);

      const payload = {
        group_id: groupId,
        request_id: crypto.randomUUID(),
        ...(subPath === '/rfid-scan' && body.uid ? { card: String(body.uid).trim() } : {}),
      };
      const data = await lockerApi(cfg, '/api/frontdesk/assign', { method: 'POST', body: payload });
      const locker = data?.locker;
      const pin = data?.pin ? String(data.pin) : null;
      let sessionToken = '';
      if (pin) {
        try {
          const u = await lockerApi(cfg, '/api/public/unlock', {
            method: 'POST',
            body: { pin },
            isPublic: true,
          });
          sessionToken = String(u?.session?.token || '');
        } catch {
          // ignore
        }
      }
      if (locker?.id) {
        await saveLiveLockerKv(env, {
          lockerId: Number(locker.id),
          lockerName: locker.name || String(locker.id),
          assignedTo: body.clientId || `guest_${Date.now()}`,
          assignedToName: body.clientName || 'Frontdesk Guest',
          pin: pin || '',
          sessionToken,
          expiresAt: data?.expires_at || new Date(Date.now() + 3 * 3600 * 1000).toISOString(),
          updatedAt: new Date().toISOString(),
        });
      }
      return jsonResponse({ ok: true, ...data });
    }

    const RELAY_BLOCKED_GUIDANCE =
      'Relay OFF is blocked in Frontdesk / Tailscale Funnel mode (HTTP 404/403 on /api/controllers). Switch Heartbeat & Settings to Admin credentials via the local gym bridge (http://192.168.10.31:3701), or power-cycle the ESP32 controller board (e.g. Male1) for 5 seconds to drop stuck relays immediately.';

    const relayMatch = subPath.match(/^\/controllers\/(\d+)\/relay\/(\d+)$/);
    if (relayMatch && method === 'POST') {
      const controllerId = Number(relayMatch[1]);
      const channel = Number(relayMatch[2]);
      const body = parseJsonBodyBuffer(bodyBuf);
      const action = String(body.action || '').trim();
      if (!['open', 'on', 'off'].includes(action)) {
        return jsonResponse({ error: 'Valid relay action (open | on | off) is required.' }, 400);
      }
      try {
        const data = await lockerApi(cfg, `/api/controllers/${controllerId}/relay/${channel}`, {
          method: 'POST',
          body: { action },
        });
        return jsonResponse({ ok: true, success: data?.success !== false, ...data });
      } catch (relayErr) {
        if (relayErr?.status === 403 || relayErr?.status === 404) {
          return jsonResponse({ error: RELAY_BLOCKED_GUIDANCE }, 400);
        }
        throw relayErr;
      }
    }

    if (subPath === '/bulk-reset-relays' && method === 'POST') {
      const body = parseJsonBodyBuffer(bodyBuf);
      const reqControllerId = body.controllerId ? Number(body.controllerId) : undefined;
      const reqLockerId = body.lockerId ? Number(body.lockerId) : undefined;
      const onlineOnly = body.onlineOnly !== false;

      const rawSnap = await lockerApi(cfg, '/api/frontdesk/lockers');
      const { lockers, controllers } = normalizeSnapshot(rawSnap);

      const targetMap = new Map();
      const addTarget = (controllerId, channel) => {
        if (!Number.isFinite(controllerId) || controllerId <= 0 || !Number.isFinite(channel) || channel <= 0) return;
        const key = `${controllerId}:${channel}`;
        if (!targetMap.has(key)) targetMap.set(key, { controllerId, channel });
      };

      if (reqLockerId) {
        const found = lockers.find((l) => Number(l.id) === reqLockerId);
        if (found?.controller_id && found?.channel) {
          addTarget(Number(found.controller_id), Number(found.channel));
        }
      } else if (reqControllerId) {
        const matchedCtrl = controllers.find((c) => Number(c.id) === reqControllerId);
        const count = Number(matchedCtrl?.channel_count || 16);
        for (let ch = 1; ch <= count; ch += 1) {
          addTarget(reqControllerId, ch);
        }
        for (const l of lockers) {
          if (Number(l.controller_id) === reqControllerId && l.channel) {
            addTarget(reqControllerId, Number(l.channel));
          }
        }
      } else {
        for (const c of controllers) {
          const cId = Number(c.id);
          if (!cId) continue;
          if (onlineOnly && c.is_online !== undefined && !Number(c.is_online)) continue;
          const count = Number(c.channel_count || 16);
          for (let ch = 1; ch <= count; ch += 1) {
            addTarget(cId, ch);
          }
        }
        for (const l of lockers) {
          if (!l.controller_id || !l.channel) continue;
          if (onlineOnly && l.is_online !== undefined && !Number(l.is_online)) continue;
          addTarget(Number(l.controller_id), Number(l.channel));
        }
      }

      const targets = Array.from(targetMap.values());
      if (targets.length === 0) {
        return jsonResponse({ error: 'No online relay channels found to reset.' }, 400);
      }

      const results = [];
      const errors = [];
      const sendOff = async (t) => {
        try {
          await lockerApi(cfg, `/api/controllers/${t.controllerId}/relay/${t.channel}`, {
            method: 'POST',
            body: { action: 'off' },
          });
          results.push({ controllerId: t.controllerId, channel: t.channel, ok: true });
        } catch (err) {
          errors.push({
            controllerId: t.controllerId,
            channel: t.channel,
            status: err?.status,
            error: err?.message || 'Relay OFF failed',
          });
        }
      };

      // Fail-fast probe so Tailscale Funnel / Frontdesk returns in 1 round-trip
      await sendOff(targets[0]);
      if (results.length === 0 && errors[0] && (errors[0].status === 403 || errors[0].status === 404)) {
        return jsonResponse({ error: RELAY_BLOCKED_GUIDANCE }, 400);
      }

      const rest = targets.slice(1);
      for (let i = 0; i < rest.length; i += 8) {
        await Promise.all(rest.slice(i, i + 8).map(sendOff));
      }

      const resetCount = results.length;
      const failedCount = errors.length;
      if (resetCount === 0 && errors.every((e) => e.status === 403 || e.status === 404)) {
        return jsonResponse({ error: RELAY_BLOCKED_GUIDANCE }, 400);
      }

      return jsonResponse({ ok: true, resetCount, failedCount, results, errors });
    }

    const cmdMatch = subPath.match(/^\/(\d+)\/(command|unassign|reissue-pin)$/);
    if (cmdMatch && method === 'POST') {
      const lockerId = Number(cmdMatch[1]);
      const action = cmdMatch[2];
      const kvDoc = await getLiveKvByLockerId(env, lockerId);
      const bkDoc = backup?.collections?.lockers?.[String(lockerId)] || {};

      if (action === 'reissue-pin') {
        const data = await lockerApi(cfg, '/api/frontdesk/reissue-pin', {
          method: 'POST',
          body: { locker_id: lockerId },
        });
        const pin = String(data?.pin || '');
        await saveLiveLockerKv(env, {
          ...(kvDoc || {}),
          lockerId,
          lockerName: kvDoc?.lockerName || bkDoc.number || String(lockerId),
          assignedTo: kvDoc?.assignedTo || bkDoc.assignedTo || '',
          assignedToName: kvDoc?.assignedToName || bkDoc.assignedToName || '',
          pin,
          sessionToken: '',
          updatedAt: new Date().toISOString(),
        });
        return jsonResponse({ ok: true, pin });
      }

      if (action === 'unassign') {
        let tok = String(kvDoc?.sessionToken || bkDoc.sessionToken || '').trim();
        if (!tok) {
          const r = await lockerApi(cfg, '/api/frontdesk/reissue-pin', {
            method: 'POST',
            body: { locker_id: lockerId },
          });
          if (r?.pin) {
            const u = await lockerApi(cfg, '/api/public/unlock', {
              method: 'POST',
              body: { pin: String(r.pin) },
              isPublic: true,
            });
            tok = String(u?.session?.token || '');
          }
        }
        if (!tok) return jsonResponse({ error: 'No active session token/PIN found for this locker.' }, 400);
        const rel = await lockerApi(cfg, '/api/public/session/release', {
          method: 'POST',
          body: { token: tok },
          isPublic: true,
        });
        await clearLiveLockerKv(env, kvDoc?.assignedTo || bkDoc.assignedTo, lockerId);
        return jsonResponse({ ok: true, locker: rel?.locker || rel });
      }

      if (action === 'command') {
        const body = parseJsonBodyBuffer(bodyBuf);
        const cmd = body.command;
        if (!['openlock', 'maintenance', 'normal'].includes(cmd)) {
          return jsonResponse({ error: 'Valid command required.' }, 400);
        }
        if (cmd === 'maintenance' || cmd === 'normal') {
          const data = await lockerApi(cfg, '/api/frontdesk/maintenance', {
            method: 'POST',
            body: { locker_id: lockerId, enabled: cmd === 'maintenance' },
          });
          return jsonResponse({ ok: true, locker: data?.locker || data });
        }

        // openlock cascade: sessionToken -> reissue PIN -> direct open -> temp assign/release
        const existingTok = String(kvDoc?.sessionToken || bkDoc.sessionToken || '').trim();
        if (existingTok) {
          try {
            const openRes = await lockerApi(cfg, '/api/public/session/open', {
              method: 'POST',
              body: { token: existingTok },
              isPublic: true,
            });
            return jsonResponse({ ok: true, locker: openRes?.locker || openRes });
          } catch {
            // fall through
          }
        }

        try {
          const reissue = await lockerApi(cfg, '/api/frontdesk/reissue-pin', {
            method: 'POST',
            body: { locker_id: lockerId },
          });
          if (reissue?.pin) {
            const unlockRes = await lockerApi(cfg, '/api/public/unlock', {
              method: 'POST',
              body: { pin: String(reissue.pin) },
              isPublic: true,
            });
            const tok = String(unlockRes?.session?.token || '');
            if (tok) {
              const openRes = await lockerApi(cfg, '/api/public/session/open', {
                method: 'POST',
                body: { token: tok },
                isPublic: true,
              });
              await saveLiveLockerKv(env, {
                ...(kvDoc || {}),
                lockerId,
                lockerName: kvDoc?.lockerName || bkDoc.number || String(lockerId),
                assignedTo: kvDoc?.assignedTo || bkDoc.assignedTo || '',
                assignedToName: kvDoc?.assignedToName || bkDoc.assignedToName || '',
                pin: String(reissue.pin),
                sessionToken: tok,
                expiresAt: unlockRes?.session?.expires_at || null,
                updatedAt: new Date().toISOString(),
              });
              return jsonResponse({
                ok: true,
                locker: openRes?.locker || openRes,
                pin: String(reissue.pin),
                reissuedPin: true,
              });
            }
          }
        } catch {
          // unassigned locker: fall through to direct /api/frontdesk/open
        }

        // Tier 3: direct open endpoints
        for (const attempt of [
          { path: '/api/frontdesk/open', body: { locker_id: lockerId } },
          { path: `/api/lockers/${lockerId}/command`, body: { command: 'openlock' } },
        ]) {
          try {
            const directOpen = await lockerApi(cfg, attempt.path, {
              method: 'POST',
              body: attempt.body,
            });
            return jsonResponse({ ok: true, locker: directOpen?.locker || directOpen });
          } catch {
            // continue trying direct endpoints
          }
        }

        // Note: Do NOT call /api/frontdesk/assign for an unassigned door pulse, because Aywana's
        // /api/frontdesk/assign allocates a random available locker in the group rather than the targeted lockerId.
        const rawSnap = await lockerApi(cfg, '/api/frontdesk/lockers').catch(() => null);
        const { lockers } = rawSnap ? normalizeSnapshot(rawSnap) : { lockers: [] };
        const hwLocker = lockers.find((l) => Number(l.id) === lockerId);
        const hwStatus = String(hwLocker?.status || '').toLowerCase();
        const isAvailable = Boolean(hwLocker) && hwStatus === 'available' && hwLocker.has_assignment !== true;

        return jsonResponse(
          {
            error: isAvailable
              ? 'Door is Available in Frontdesk mode — assign a member first to issue a PIN/open, or configure Admin credentials in Heartbeat & Settings to pulse empty doors directly.'
              : 'Remote unlock failed in frontdesk mode (no active PIN session and server rejected direct open). Release/re-assign this locker or configure Admin credentials in Heartbeat & Settings.',
          },
          400
        );
      }
    }

    if (subPath === '/bridge/status' && method === 'GET') {
      return jsonResponse({
        ok: true,
        online: true,
        lastSeen: new Date().toISOString(),
        localUrl: cfg.baseUrl,
        tunnelUrl: cfg.baseUrl,
        activeBaseUrl: cfg.baseUrl,
        hostname: 'edge-rescue',
        installCommand: '',
      });
    }

    return jsonResponse({ error: `Rescue endpoint not available for ${method} ${subPath}` }, 404);
  } catch (err) {
    const status = err?.status || 500;
    return jsonResponse({ error: err?.message || 'Edge locker rescue failed' }, status);
  }
}
