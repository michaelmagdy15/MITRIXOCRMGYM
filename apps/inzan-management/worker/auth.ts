import {
  getDepartmentForJobTitle,
  getRoleLevelForJobTitle,
  getSupervisorTitle,
  type InzanJobTitle,
} from '../shared/inzanOrg';
import type { StaffMember } from '../shared/types';
import { ApiError, newId, nowIso, type Env } from './env';
import { mapStaffRow } from './db';

const FIREBASE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

interface JwkEntry {
  kid: string;
  kty: string;
  alg?: string;
  use?: string;
  n: string;
  e: string;
}

interface CachedJwks {
  keys: Map<string, CryptoKey>;
  expiresAtMs: number;
}

let cachedJwks: CachedJwks | null = null;

function base64UrlToUint8Array(input: string): Uint8Array {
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

function decodeJwtPart<T>(part: string): T {
  const bytes = base64UrlToUint8Array(part);
  const json = new TextDecoder().decode(bytes);
  return JSON.parse(json) as T;
}

async function getFirebasePublicKeys(forceRefresh = false): Promise<Map<string, CryptoKey>> {
  const nowMs = Date.now();
  if (!forceRefresh && cachedJwks && cachedJwks.expiresAtMs > nowMs) {
    return cachedJwks.keys;
  }

  const res = await fetch(FIREBASE_JWKS_URL);
  if (!res.ok) {
    throw new ApiError(503, `Failed to load Firebase public signing keys (${res.status}).`);
  }

  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSeconds = maxAgeMatch?.[1] ? Number(maxAgeMatch[1]) : 3600;

  const body = (await res.json()) as { keys?: JwkEntry[] };
  const keys = new Map<string, CryptoKey>();
  for (const jwk of body.keys ?? []) {
    if (jwk.kty === 'RSA' && jwk.kid) {
      const cryptoKey = await crypto.subtle.importKey(
        'jwk',
        jwk,
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['verify']
      );
      keys.set(jwk.kid, cryptoKey);
    }
  }

  cachedJwks = {
    keys,
    expiresAtMs: nowMs + Math.max(60, maxAgeSeconds) * 1000,
  };
  return keys;
}

interface VerifiedFirebaseClaims {
  uid: string;
  email: string;
  name?: string;
}

async function verifyFirebaseIdToken(token: string, projectId: string): Promise<VerifiedFirebaseClaims> {
  const segments = token.split('.');
  if (segments.length !== 3) {
    throw new ApiError(401, 'Malformed bearer token.');
  }

  const [headerSeg, payloadSeg, sigSeg] = segments as [string, string, string];
  let header: { alg?: string; kid?: string };
  let payload: {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    name?: string;
  };

  try {
    header = decodeJwtPart(headerSeg);
    payload = decodeJwtPart(payloadSeg);
  } catch {
    throw new ApiError(401, 'Invalid token encoding.');
  }

  if (header.alg !== 'RS256' || !header.kid) {
    throw new ApiError(401, 'Unsupported Firebase token signature algorithm.');
  }

  let keys = await getFirebasePublicKeys(false);
  let key = keys.get(header.kid);
  if (!key) {
    keys = await getFirebasePublicKeys(true);
    key = keys.get(header.kid);
  }
  if (!key) {
    throw new ApiError(401, 'Unknown Firebase token key ID.');
  }

  const signedBytes = new TextEncoder().encode(`${headerSeg}.${payloadSeg}`);
  const signatureBytes = base64UrlToUint8Array(sigSeg);
  const isValid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    signatureBytes,
    signedBytes
  );
  if (!isValid) {
    throw new ApiError(401, 'Invalid Firebase token signature.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload.exp || payload.exp <= nowSec) {
    throw new ApiError(401, 'Firebase session expired. Please sign in again.');
  }
  if (payload.aud !== projectId) {
    throw new ApiError(401, 'Token project mismatch.');
  }
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new ApiError(401, 'Token issuer mismatch.');
  }
  if (!payload.sub || !payload.email) {
    throw new ApiError(401, 'Firebase account must have a verified email address.');
  }

  return {
    uid: payload.sub,
    email: payload.email.toLowerCase(),
    name: payload.name,
  };
}

async function resolveOrProvisionStaff(
  env: Env,
  email: string,
  firebaseUid: string | null,
  displayName?: string
): Promise<StaffMember> {
  const normalizedEmail = email.trim().toLowerCase();
  const existingRow = await env.DB.prepare(
    'SELECT * FROM staff_members WHERE lower(email) = ? LIMIT 1'
  )
    .bind(normalizedEmail)
    .first<Record<string, unknown>>();

  if (existingRow) {
    const staff = mapStaffRow(existingRow);
    if (!staff.active) {
      throw new ApiError(403, 'Your staff profile is inactive. Contact the General Manager.');
    }
    if (firebaseUid && staff.firebaseUid !== firebaseUid) {
      await env.DB.prepare(
        'UPDATE staff_members SET firebase_uid = ?, updated_at = ? WHERE id = ?'
      )
        .bind(firebaseUid, nowIso(), staff.id)
        .run();
      staff.firebaseUid = firebaseUid;
    }
    return staff;
  }

  // Platform super-admin or authenticated INZAN Firebase staff auto-provision safely
  const isOwnerEmail = normalizedEmail === 'michaelmitry13@gmail.com';
  const defaultTitle: InzanJobTitle = isOwnerEmail ? 'CEO' : 'Front Desk';
  const dept = getDepartmentForJobTitle(defaultTitle);
  const roleLevel = getRoleLevelForJobTitle(defaultTitle);
  const supervisorTitle = getSupervisorTitle(defaultTitle);
  const fullName =
    displayName?.trim() ||
    normalizedEmail
      .split('@')[0]
      .replace(/[._-]+/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase());
  const id = newId('staff');
  const timestamp = nowIso();

  await env.DB.prepare(
    `INSERT INTO staff_members
     (id, firebase_uid, email, full_name, department, job_title, supervisor_title, role_level, active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
  )
    .bind(
      id,
      firebaseUid,
      normalizedEmail,
      fullName,
      dept,
      defaultTitle,
      supervisorTitle,
      roleLevel,
      timestamp,
      timestamp
    )
    .run();

  return {
    id,
    firebaseUid,
    email: normalizedEmail,
    fullName,
    department: dept,
    jobTitle: defaultTitle,
    supervisorTitle,
    roleLevel,
    active: true,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

export async function authenticateRequest(request: Request, env: Env): Promise<{ user: StaffMember; isDevMode: boolean }> {
  const isDevMode = env.ALLOW_DEV_AUTH === 'true';
  const authHeader = request.headers.get('authorization');

  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    const claims = await verifyFirebaseIdToken(token, env.FIREBASE_PROJECT_ID);
    const user = await resolveOrProvisionStaff(env, claims.email, claims.uid, claims.name);
    return { user, isDevMode };
  }

  if (isDevMode) {
    const devEmail = request.headers.get('x-dev-user-email')?.trim();
    if (devEmail) {
      const user = await resolveOrProvisionStaff(env, devEmail, null);
      return { user, isDevMode: true };
    }
  }

  throw new ApiError(401, 'Authentication required.');
}
