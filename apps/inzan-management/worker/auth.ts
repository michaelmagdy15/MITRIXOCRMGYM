import {
  getDepartmentForJobTitle,
  getRoleLevelForJobTitle,
  getSupervisorTitle,
  INZAN_DEPARTMENTS,
  type InzanDepartment,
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

interface CrmUserRow {
  doc_id: string;
  data: string;
}

interface ParsedCrmUser {
  uid: string;
  name: string;
  email: string;
  role: string;
  jobTitle: string | null;
  department: string | null;
  status: string;
}

function mapCrmRoleAndTitle(crm: ParsedCrmUser): {
  jobTitle: InzanJobTitle;
  department: InzanDepartment;
  roleLevel: 'executive' | 'manager' | 'staff';
} {
  const rawTitle = (crm.jobTitle || '').trim();
  const lowerTitle = rawTitle.toLowerCase();
  const lowerRole = (crm.role || '').trim().toLowerCase();
  const lowerEmail = crm.email.toLowerCase();

  let jobTitle: InzanJobTitle = 'Front Desk';
  if (lowerEmail === 'michaelmitry13@gmail.com' || lowerTitle === 'ceo' || lowerTitle === 'chairman') {
    jobTitle = 'CEO';
  } else if (lowerTitle === 'general manager' || lowerRole === 'super_admin') {
    jobTitle = 'General Manager';
  } else if (lowerTitle.includes('financial manager') || lowerTitle.includes('finance manager')) {
    jobTitle = 'Financial Manager';
  } else if (lowerTitle.includes('marketing manager')) {
    jobTitle = 'Marketing Manager';
  } else if (lowerTitle.includes('operations manager')) {
    jobTitle = 'Operations Manager';
  } else if (lowerTitle.includes('experience manager')) {
    jobTitle = 'Experience Manager';
  } else if (lowerTitle.includes('assistant sales manager')) {
    jobTitle = 'Assistant Sales Manager';
  } else if (lowerTitle.includes('sales manager')) {
    jobTitle = 'Sales Manager';
  } else if (lowerTitle.includes('fitness manager') || lowerRole === 'fitness_manager') {
    jobTitle = 'Fitness Manager';
  } else if (lowerTitle.includes('studio manager')) {
    jobTitle = 'Studio Manager';
  } else if (lowerTitle.includes('floor manager ii') || lowerTitle.includes('floor manager 2')) {
    jobTitle = 'Floor Manager II';
  } else if (lowerTitle.includes('floor manager')) {
    jobTitle = 'Floor Manager I';
  } else if (lowerTitle.includes('head coach') || lowerTitle.includes('zone head')) {
    jobTitle = 'Zone Head';
  } else if (lowerTitle.includes('sgf')) {
    jobTitle = 'SGF Academy Owner';
  } else if (lowerTitle.includes('client relationship')) {
    jobTitle = 'Client Relationship Manager';
  } else if (lowerRole === 'coach') {
    jobTitle = 'Full-Time Trainer';
  } else if (lowerRole === 'crm_admin') {
    jobTitle = 'General Manager';
  } else if (lowerRole === 'manager') {
    jobTitle = 'Sales Manager';
  }

  let department = getDepartmentForJobTitle(jobTitle);
  const crmDept = (crm.department || '').trim();
  if (crmDept && (INZAN_DEPARTMENTS as readonly string[]).includes(crmDept) && jobTitle === 'Front Desk') {
    department = crmDept as InzanDepartment;
  }

  const baseLevel = getRoleLevelForJobTitle(jobTitle);
  const roleLevel =
    lowerRole === 'crm_admin' || lowerRole === 'super_admin' || lowerEmail === 'michaelmitry13@gmail.com'
      ? 'executive'
      : baseLevel;

  return { jobTitle, department, roleLevel };
}

async function lookupCrmStaffUser(
  env: Env,
  email: string,
  firebaseUid: string | null
): Promise<ParsedCrmUser | null> {
  if (!env.CRM_DB) return null;
  const normalizedEmail = email.trim().toLowerCase();
  try {
    let row: CrmUserRow | null = null;
    if (firebaseUid) {
      row = await env.CRM_DB.prepare(
        `SELECT doc_id, data FROM fs_docs WHERE col_path = 'users' AND doc_id = ? LIMIT 1`
      )
        .bind(firebaseUid)
        .first<CrmUserRow>();
    }
    if (!row) {
      row = await env.CRM_DB.prepare(
        `SELECT doc_id, data FROM fs_docs
         WHERE col_path = 'users'
           AND (lower(json_extract(data, '$.email')) = ?
             OR lower(json_extract(data, '$.recoveryEmail')) = ?)
         ORDER BY CASE WHEN COALESCE(json_extract(data, '$.status'), 'working') != 'nonworking' THEN 0 ELSE 1 END
         LIMIT 1`
      )
        .bind(normalizedEmail, normalizedEmail)
        .first<CrmUserRow>();
    }
    if (!row) {
      const likeTerm = `%"${normalizedEmail}"%`;
      row = await env.CRM_DB.prepare(
        `SELECT doc_id, data FROM fs_docs
         WHERE col_path = 'users'
           AND lower(json_extract(data, '$.emailAliases')) LIKE ?
         LIMIT 1`
      )
        .bind(likeTerm)
        .first<CrmUserRow>();
    }
    if (!row) return null;

    const parsed = JSON.parse(row.data || '{}') as Record<string, unknown>;
    const rawName = String(parsed.name || parsed.fullName || '').trim();
    const fixedName = rawName.replace(/\bMicheal Magdy\b/gi, 'Michael Magdy');
    return {
      uid: row.doc_id,
      name: fixedName || normalizedEmail.split('@')[0],
      email: String(parsed.email || normalizedEmail).trim().toLowerCase(),
      role: String(parsed.role || '').trim().toLowerCase(),
      jobTitle: parsed.jobTitle ? String(parsed.jobTitle).trim() : null,
      department: parsed.department ? String(parsed.department).trim() : null,
      status: String(parsed.status || 'working').trim().toLowerCase(),
    };
  } catch (err) {
    console.warn('[Auth] CRM_DB staff lookup failed:', err);
    return null;
  }
}

async function resolveOrProvisionStaff(
  env: Env,
  email: string,
  firebaseUid: string | null,
  displayName?: string
): Promise<StaffMember> {
  const normalizedEmail = email.trim().toLowerCase();
  const isOwnerEmail = normalizedEmail === 'michaelmitry13@gmail.com';
  const isDevMode = env.ALLOW_DEV_AUTH === 'true';

  const crmUser = await lookupCrmStaffUser(env, normalizedEmail, firebaseUid);
  if (crmUser) {
    if (crmUser.role === 'client') {
      throw new ApiError(403, 'Member accounts cannot access INZAN Management OS. Please use the member app.');
    }
    if (crmUser.status === 'nonworking') {
      throw new ApiError(403, 'Your staff account is inactive. Contact the General Manager.');
    }
  }

  const existingRow = await env.DB.prepare(
    'SELECT * FROM staff_members WHERE lower(email) = ? OR (firebase_uid IS NOT NULL AND firebase_uid = ?) LIMIT 1'
  )
    .bind(normalizedEmail, firebaseUid || '__none__')
    .first<Record<string, unknown>>();

  if (existingRow) {
    const staff = mapStaffRow(existingRow);
    if (!staff.active) {
      throw new ApiError(403, 'Your staff profile is inactive. Contact the General Manager.');
    }

    if (crmUser) {
      const mapped = mapCrmRoleAndTitle(crmUser);
      const nextName = crmUser.name || staff.fullName;
      const nextSup = getSupervisorTitle(mapped.jobTitle);
      const needsUpdate =
        (firebaseUid && staff.firebaseUid !== firebaseUid) ||
        staff.fullName !== nextName ||
        staff.jobTitle !== mapped.jobTitle ||
        staff.department !== mapped.department ||
        staff.roleLevel !== mapped.roleLevel;

      if (needsUpdate) {
        const ts = nowIso();
        await env.DB.prepare(
          `UPDATE staff_members
           SET firebase_uid = COALESCE(?, firebase_uid),
               full_name = ?,
               department = ?,
               job_title = ?,
               supervisor_title = ?,
               role_level = ?,
               updated_at = ?
           WHERE id = ?`
        )
          .bind(firebaseUid, nextName, mapped.department, mapped.jobTitle, nextSup, mapped.roleLevel, ts, staff.id)
          .run();
        return {
          ...staff,
          firebaseUid: firebaseUid || staff.firebaseUid,
          fullName: nextName,
          department: mapped.department,
          jobTitle: mapped.jobTitle,
          supervisorTitle: nextSup,
          roleLevel: mapped.roleLevel,
          updatedAt: ts,
        };
      }
    } else if (firebaseUid && staff.firebaseUid !== firebaseUid) {
      await env.DB.prepare('UPDATE staff_members SET firebase_uid = ?, updated_at = ? WHERE id = ?')
        .bind(firebaseUid, nowIso(), staff.id)
        .run();
      staff.firebaseUid = firebaseUid;
    }

    return staff;
  }

  // Strictly block unknown non-staff accounts in production unless found in inzan-crm-db or owner email
  if (!crmUser && !isOwnerEmail && !isDevMode) {
    throw new ApiError(403, 'No active INZAN staff profile found for this account. Contact your General Manager.');
  }

  const mapped = crmUser
    ? mapCrmRoleAndTitle(crmUser)
    : {
        jobTitle: (isOwnerEmail ? 'CEO' : 'Front Desk') as InzanJobTitle,
        department: getDepartmentForJobTitle(isOwnerEmail ? 'CEO' : 'Front Desk'),
        roleLevel: (isOwnerEmail ? 'executive' : 'staff') as 'executive' | 'manager' | 'staff',
      };
  const supervisorTitle = getSupervisorTitle(mapped.jobTitle);
  const fullName =
    (crmUser?.name ||
      displayName?.trim() ||
      normalizedEmail
        .split('@')[0]
        .replace(/[._-]+/g, ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase())).replace(/\bMicheal Magdy\b/gi, 'Michael Magdy');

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
      mapped.department,
      mapped.jobTitle,
      supervisorTitle,
      mapped.roleLevel,
      timestamp,
      timestamp
    )
    .run();

  return {
    id,
    firebaseUid,
    email: normalizedEmail,
    fullName,
    department: mapped.department,
    jobTitle: mapped.jobTitle,
    supervisorTitle,
    roleLevel: mapped.roleLevel,
    active: true,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

export async function authenticateRequest(
  request: Request,
  env: Env
): Promise<{ user: StaffMember; isDevMode: boolean }> {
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
