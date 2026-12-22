import type { StoredDoc } from '../shared/queryEngine';

export const PRIVATE_AUTH_RECOVERY_COL = '_private_auth_recovery';
export const PBKDF2_ITERATIONS = 100_000;
export const MAX_RESET_FAILURES = 5;
export const RESET_LOCKOUT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
export const RESOLVE_WINDOW_MS = 5 * 60 * 1000; // 5 minutes
export const MAX_RESOLVE_REQUESTS_PER_IP = 35;

export interface PrivateAuthRecoveryVaultDoc {
  uid: string;
  email: string;
  pinHash: string;
  pinSalt: string;
  pinIterations: number;
  pinAlgo: 'PBKDF2-SHA256';
  encryptedRefreshToken?: string;
  failedAttempts?: number;
  windowStartedAtMs?: number;
  lockedUntilMs?: number;
  updatedAt: string;
  lastSelfResetAt?: string;
}

export interface StaffAuthRecoveryEnv {
  FIREBASE_PROJECT_ID?: string;
  FIREBASE_WEB_API_KEY?: string;
  FIREBASE_SERVICE_ACCOUNT_JSON?: string;
  FIREBASE_SA_INZAN_JSON?: string;
  RECOVERY_VAULT_SECRET?: string;
  D1_ADMIN_SECRET?: string;
}

export interface ResolvedWorkerStaffAccount {
  uid: string;
  userDocExists: boolean;
  coachDocId?: string;
  email: string;
  maskedEmail: string;
  fallbackEmails: string[];
  staffId?: string;
  coachId?: string;
  loginCode?: string;
  name?: string;
  phoneCores: string[];
  maskedPhoneLast2: string;
  isInternalEmail: boolean;
  hasRealEmail: boolean;
  recoveryPinSetOnUser: boolean;
  matchedBy:
    | 'email'
    | 'email_alias'
    | 'recovery_email'
    | 'coach_id'
    | 'staff_id'
    | 'phone'
    | 'name';
}

export interface WorkerStaffResolutionResult {
  matched: boolean;
  account?: ResolvedWorkerStaffAccount;
  archivedMatchOnly?: boolean;
}

// ---------------------------------------------------------------------------
// Rate Limiting (IP in-memory + bounded map cleanup)
// ---------------------------------------------------------------------------

interface RateBucket {
  count: number;
  windowStartMs: number;
  lockedUntilMs?: number;
}

const resolveIpBuckets = new Map<string, RateBucket>();
const resetIpBuckets = new Map<string, RateBucket>();

function pruneBuckets(map: Map<string, RateBucket>, nowMs: number, maxEntries = 2000): void {
  if (map.size <= maxEntries) return;
  for (const [k, b] of map.entries()) {
    const exp = Math.max(b.windowStartMs + RESET_LOCKOUT_WINDOW_MS, b.lockedUntilMs ?? 0);
    if (exp <= nowMs) map.delete(k);
    if (map.size <= maxEntries / 2) break;
  }
}

export function extractClientIp(request: Request): string {
  const cfIp = request.headers.get('CF-Connecting-IP');
  if (cfIp && cfIp.trim()) return cfIp.trim();
  const xff = request.headers.get('X-Forwarded-For');
  if (xff && xff.trim()) return xff.split(',')[0]!.trim();
  return 'unknown-ip';
}

export function checkResolveIpRateLimit(ip: string, nowMs = Date.now()): boolean {
  pruneBuckets(resolveIpBuckets, nowMs);
  const existing = resolveIpBuckets.get(ip);
  if (!existing || nowMs - existing.windowStartMs >= RESOLVE_WINDOW_MS) {
    resolveIpBuckets.set(ip, { count: 1, windowStartMs: nowMs });
    return true;
  }
  if (existing.count >= MAX_RESOLVE_REQUESTS_PER_IP) {
    return false;
  }
  existing.count += 1;
  return true;
}

export function checkResetIpAllowed(
  ip: string,
  nowMs = Date.now()
): { allowed: boolean; retryAfterMinutes?: number } {
  pruneBuckets(resetIpBuckets, nowMs);
  const existing = resetIpBuckets.get(ip);
  if (!existing) return { allowed: true };
  if (existing.lockedUntilMs && existing.lockedUntilMs > nowMs) {
    return {
      allowed: false,
      retryAfterMinutes: Math.max(1, Math.ceil((existing.lockedUntilMs - nowMs) / 60_000)),
    };
  }
  if (nowMs - existing.windowStartMs >= RESET_LOCKOUT_WINDOW_MS) {
    resetIpBuckets.delete(ip);
    return { allowed: true };
  }
  if (existing.count >= MAX_RESET_FAILURES) {
    existing.lockedUntilMs = nowMs + RESET_LOCKOUT_WINDOW_MS;
    return { allowed: false, retryAfterMinutes: 15 };
  }
  return { allowed: true };
}

export function recordResetIpFailure(ip: string, nowMs = Date.now()): void {
  const existing = resetIpBuckets.get(ip);
  if (!existing || nowMs - existing.windowStartMs >= RESET_LOCKOUT_WINDOW_MS) {
    resetIpBuckets.set(ip, { count: 1, windowStartMs: nowMs });
    return;
  }
  existing.count += 1;
  if (existing.count >= MAX_RESET_FAILURES) {
    existing.lockedUntilMs = nowMs + RESET_LOCKOUT_WINDOW_MS;
  }
}

export function clearResetIpFailures(ip: string): void {
  resetIpBuckets.delete(ip);
}

export function resetAllAuthRateLimitsForTests(): void {
  resolveIpBuckets.clear();
  resetIpBuckets.clear();
}

// ---------------------------------------------------------------------------
// Normalization & Multi-Identifier Staff/Coach Resolution
// ---------------------------------------------------------------------------

export function convertArabicDigitsWorker(input?: unknown): string {
  if (typeof input !== 'string' && typeof input !== 'number') return '';
  return String(input)
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
}

export function normalizeStaffPhoneCoreWorker(phone?: unknown): string {
  const converted = convertArabicDigitsWorker(phone);
  if (!converted) return '';
  let digits = converted.replace(/\D/g, '');
  if (!digits) return '';

  if (digits.startsWith('0020') && digits.length >= 13) {
    digits = digits.slice(4);
  } else if (digits.startsWith('2001') && digits.length === 13) {
    digits = digits.slice(3);
  } else if (digits.startsWith('201') && digits.length === 12) {
    digits = digits.slice(2);
  } else if (digits.startsWith('01') && digits.length === 11) {
    digits = digits.slice(1);
  }

  digits = digits.replace(/^0+/, '');
  return digits.length >= 8 ? digits : '';
}

export function maskEmailAddressWorker(email?: string | null): string {
  if (!email) return '';
  const clean = email.trim().toLowerCase();
  const atIdx = clean.indexOf('@');
  if (atIdx <= 0) return '';
  const local = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx + 1);
  if (local.length <= 2) {
    return `${local[0] || '*'}***@${domain}`;
  }
  return `${local[0]}***${local[local.length - 1]}@${domain}`;
}

export function normalizeCoachCodeWorker(raw?: unknown): string | null {
  const clean = convertArabicDigitsWorker(raw).trim();
  if (!clean || clean.includes('@')) return null;

  if (/^(?:staff|stf|s)[\s_-]*\d{1,5}$/i.test(clean)) {
    return null;
  }

  const plainNumeric = clean.replace(/^#/, '').trim();
  if (/^\d{1,5}$/.test(plainNumeric)) {
    const num = parseInt(plainNumeric, 10);
    if (!Number.isFinite(num) || num <= 0) return null;
    return `COACH-${String(num).padStart(3, '0')}`;
  }

  const coachMatch = clean.match(/^(?:coach|c)[\s_-]*0*(\d{1,5})$/i);
  if (coachMatch && coachMatch[1]) {
    const num = parseInt(coachMatch[1], 10);
    if (!Number.isFinite(num) || num <= 0) return null;
    return `COACH-${String(num).padStart(3, '0')}`;
  }

  return null;
}

export function normalizeStaffCodeWorker(
  raw?: unknown,
  allowBareNumeric = false
): string | null {
  const clean = convertArabicDigitsWorker(raw).trim();
  if (!clean || clean.includes('@')) return null;

  const staffMatch = clean.match(/^(?:staff|stf|s)[\s_-]*0*(\d{1,5})$/i);
  if (staffMatch && staffMatch[1]) {
    const num = parseInt(staffMatch[1], 10);
    if (!Number.isFinite(num) || num <= 0) return null;
    return `STAFF-${String(num).padStart(3, '0')}`;
  }

  if (allowBareNumeric) {
    const plainNumeric = clean.replace(/^#/, '').trim();
    if (/^\d{1,5}$/.test(plainNumeric)) {
      const num = parseInt(plainNumeric, 10);
      if (Number.isFinite(num) && num > 0) {
        return `STAFF-${String(num).padStart(3, '0')}`;
      }
    }
  }

  return null;
}

export function isInternalNonInboxEmailWorker(email?: string | null): boolean {
  if (!email) return true;
  const lower = email.trim().toLowerCase();
  if (!lower.includes('@')) return true;
  return lower.endsWith('@inzan.com') || lower.endsWith('.local');
}

function isInactiveDoc(data: Record<string, unknown>, source: 'user' | 'coach'): boolean {
  if (data.disabled === true || data.accountDeleted === true) return true;
  if (typeof data.archivedAt === 'string' && data.archivedAt.trim().length > 0) return true;
  const status = String(data.status || '').trim().toLowerCase();
  if (
    status === 'nonworking' ||
    status === 'archived' ||
    status === 'disabled' ||
    status === 'deleted' ||
    status === 'inactive'
  ) {
    return true;
  }
  if (source === 'coach' && data.active === false) {
    return true;
  }
  return false;
}

function extractEmailsFromDoc(data: Record<string, unknown>): {
  primaryEmail: string;
  aliases: string[];
  recoveryEmail: string;
} {
  const primaryEmail = String(data.email || '').trim().toLowerCase();
  const recoveryEmail = String(data.recoveryEmail || '').trim().toLowerCase();
  const aliasSet = new Set<string>();

  const addAlias = (val: unknown) => {
    if (typeof val !== 'string') return;
    for (const part of val.split(/[,;\s]+/)) {
      const clean = part.trim().toLowerCase();
      if (clean && clean.includes('@') && clean !== primaryEmail) {
        aliasSet.add(clean);
      }
    }
  };

  if (Array.isArray(data.emailAliases)) {
    for (const item of data.emailAliases) addAlias(item);
  } else {
    addAlias(data.emailAliases);
  }
  addAlias(data.previousEmail);
  addAlias(data.secondaryEmail);
  if (recoveryEmail && recoveryEmail.includes('@') && recoveryEmail !== primaryEmail) {
    aliasSet.add(recoveryEmail);
  }

  return {
    primaryEmail,
    aliases: Array.from(aliasSet),
    recoveryEmail: recoveryEmail.includes('@') ? recoveryEmail : '',
  };
}

export function extractPhonesFromDocWorker(data: Record<string, unknown>): string[] {
  const cores = new Set<string>();
  const addPhone = (val: unknown) => {
    if (typeof val !== 'string' && typeof val !== 'number') return;
    for (const segment of String(val).split(/[\/,;]+/)) {
      const core = normalizeStaffPhoneCoreWorker(segment);
      if (core) cores.add(core);
    }
  };

  addPhone(data.phone);
  addPhone(data.secondaryPhone);
  addPhone(data.phone2);
  addPhone(data.backupPhone);
  addPhone(data.mobile);
  addPhone(data.normalized_phone);
  if (Array.isArray(data.phones)) {
    for (const p of data.phones) addPhone(p);
  }

  return Array.from(cores);
}

export function resolveWorkerStaffAccount(
  identifier: string,
  userDocs: StoredDoc[],
  coachDocs: StoredDoc[]
): WorkerStaffResolutionResult {
  const rawIdent = convertArabicDigitsWorker(identifier).trim();
  if (!rawIdent) return { matched: false };

  const lowerIdent = rawIdent.toLowerCase();
  const identIsEmail = lowerIdent.includes('@');
  const identExplicitStaffCode = normalizeStaffCodeWorker(rawIdent, false);
  const identCoachCode = identExplicitStaffCode ? null : normalizeCoachCodeWorker(rawIdent);
  const identBareNumericStaffFallback =
    !identIsEmail &&
    !identExplicitStaffCode &&
    /^\d{1,5}$/.test(rawIdent.replace(/^#/, '').trim())
      ? normalizeStaffCodeWorker(rawIdent, true)
      : null;
  const identPhoneCore =
    !identIsEmail && !identExplicitStaffCode && !identCoachCode
      ? normalizeStaffPhoneCoreWorker(rawIdent)
      : '';

  const eligibleUsers = userDocs.filter((u) => {
    const role = String(u.data?.role || '').trim().toLowerCase();
    return role !== 'client' && role !== 'member';
  });

  interface UnifiedWorkerIdentity {
    uid: string;
    userDocExists: boolean;
    coachDocId?: string;
    primaryEmail: string;
    recoveryEmail: string;
    aliasEmails: string[];
    coachCodes: string[];
    staffCodes: string[];
    phoneCores: string[];
    nameLower: string;
    displayName: string;
    isInactive: boolean;
    isActivatedUid: boolean;
    recoveryPinSetOnUser: boolean;
    realEmailAttached: boolean;
  }

  const matchedCoachDocIds = new Set<string>();
  const identities: UnifiedWorkerIdentity[] = [];

  for (const u of eligibleUsers) {
    const uData = u.data || {};
    const uInactive = isInactiveDoc(uData, 'user');
    const uEmails = extractEmailsFromDoc(uData);
    const uStaffCode =
      normalizeStaffCodeWorker(uData.staffId, false) ||
      normalizeStaffCodeWorker(uData.customId, false);
    const uCoachCode =
      normalizeCoachCodeWorker(uData.coachId) ||
      (!uStaffCode ? normalizeCoachCodeWorker(uData.customId) : null);
    const uPhones = extractPhonesFromDocWorker(uData);

    const linkedCoaches = coachDocs.filter((c) => {
      const cData = c.data || {};
      if (typeof cData.userId === 'string' && cData.userId.trim() === u.id) return true;
      if (typeof uData.coachDocId === 'string' && uData.coachDocId.trim() === c.id) return true;
      const cCode = normalizeCoachCodeWorker(cData.coachId ?? cData.customId ?? c.id);
      if (uCoachCode && cCode && uCoachCode === cCode) return true;
      const cEmails = extractEmailsFromDoc(cData);
      if (
        uEmails.primaryEmail &&
        (cEmails.primaryEmail === uEmails.primaryEmail ||
          cEmails.aliases.includes(uEmails.primaryEmail) ||
          uEmails.aliases.includes(cEmails.primaryEmail))
      ) {
        return true;
      }
      return false;
    });

    const aliasSet = new Set<string>(uEmails.aliases);
    const codeSet = new Set<string>();
    const staffCodeSet = new Set<string>();
    if (uCoachCode) codeSet.add(uCoachCode);
    if (uStaffCode) staffCodeSet.add(uStaffCode);
    const phoneSet = new Set<string>(uPhones);
    let primaryEmail = uEmails.primaryEmail;
    let recoveryEmail = uEmails.recoveryEmail;
    let coachDocId = typeof uData.coachDocId === 'string' ? uData.coachDocId.trim() : undefined;

    for (const lc of linkedCoaches) {
      if (!uInactive) matchedCoachDocIds.add(lc.id);
      if (!coachDocId) coachDocId = lc.id;
      const lcData = lc.data || {};
      const lcEmails = extractEmailsFromDoc(lcData);
      if (!primaryEmail && lcEmails.primaryEmail) {
        primaryEmail = lcEmails.primaryEmail;
      } else if (lcEmails.primaryEmail && lcEmails.primaryEmail !== primaryEmail) {
        aliasSet.add(lcEmails.primaryEmail);
      }
      if (!recoveryEmail && lcEmails.recoveryEmail) {
        recoveryEmail = lcEmails.recoveryEmail;
      }
      for (const a of lcEmails.aliases) {
        if (a !== primaryEmail) aliasSet.add(a);
      }
      const lcCode = normalizeCoachCodeWorker(lcData.coachId ?? lcData.customId ?? lc.id);
      if (lcCode) codeSet.add(lcCode);
      const lcStaffCode = normalizeStaffCodeWorker(lcData.staffId, false);
      if (lcStaffCode) staffCodeSet.add(lcStaffCode);
      for (const p of extractPhonesFromDocWorker(lcData)) {
        phoneSet.add(p);
      }
    }

    if (!primaryEmail) continue;

    const isActivatedUid =
      uData.isPending !== true && (Boolean(uData.authActivated) || !u.id.startsWith('redgits-'));

    identities.push({
      uid: u.id,
      userDocExists: true,
      coachDocId,
      primaryEmail,
      recoveryEmail,
      aliasEmails: Array.from(aliasSet),
      coachCodes: Array.from(codeSet),
      staffCodes: Array.from(staffCodeSet),
      phoneCores: Array.from(phoneSet),
      nameLower: String(uData.name || '').trim().toLowerCase(),
      displayName: String(uData.name || '').trim(),
      isInactive: uInactive,
      isActivatedUid,
      recoveryPinSetOnUser: Boolean(uData.recoveryPinSet),
      realEmailAttached: Boolean(uData.realEmailAttached),
    });
  }

  for (const c of coachDocs) {
    if (matchedCoachDocIds.has(c.id)) continue;
    const cData = c.data || {};
    const cEmails = extractEmailsFromDoc(cData);
    if (!cEmails.primaryEmail) continue;
    const cCode = normalizeCoachCodeWorker(cData.coachId ?? cData.customId ?? c.id);
    const sCode = normalizeStaffCodeWorker(cData.staffId, false);
    const uid =
      typeof cData.userId === 'string' && cData.userId.trim() ? cData.userId.trim() : c.id;

    identities.push({
      uid,
      userDocExists: false,
      coachDocId: c.id,
      primaryEmail: cEmails.primaryEmail,
      recoveryEmail: cEmails.recoveryEmail,
      aliasEmails: cEmails.aliases,
      coachCodes: cCode ? [cCode] : [],
      staffCodes: sCode ? [sCode] : [],
      phoneCores: extractPhonesFromDocWorker(cData),
      nameLower: String(cData.name || '').trim().toLowerCase(),
      displayName: String(cData.name || '').trim(),
      isInactive: isInactiveDoc(cData, 'coach'),
      isActivatedUid: Boolean(cData.userId),
      recoveryPinSetOnUser: Boolean(cData.recoveryPinSet),
      realEmailAttached: Boolean(cData.realEmailAttached),
    });
  }

  const activeHits: Array<{
    identity: UnifiedWorkerIdentity;
    score: number;
    matchedBy: ResolvedWorkerStaffAccount['matchedBy'];
  }> = [];
  let sawArchivedMatch = false;

  for (const identity of identities) {
    let score = 0;
    let matchedBy: ResolvedWorkerStaffAccount['matchedBy'] | null = null;

    if (identIsEmail) {
      if (identity.primaryEmail === lowerIdent) {
        score = 100;
        matchedBy = 'email';
      } else if (identity.recoveryEmail && identity.recoveryEmail === lowerIdent) {
        score = 97;
        matchedBy = 'recovery_email';
      } else if (identity.aliasEmails.includes(lowerIdent)) {
        score = 95;
        matchedBy = 'email_alias';
      }
    } else if (identExplicitStaffCode && identity.staffCodes.includes(identExplicitStaffCode)) {
      score = 92;
      matchedBy = 'staff_id';
    } else if (identCoachCode && identity.coachCodes.includes(identCoachCode)) {
      score = 90;
      matchedBy = 'coach_id';
    } else if (
      identBareNumericStaffFallback &&
      identity.staffCodes.includes(identBareNumericStaffFallback)
    ) {
      score = 87;
      matchedBy = 'staff_id';
    } else if (identPhoneCore && identity.phoneCores.includes(identPhoneCore)) {
      score = 85;
      matchedBy = 'phone';
    } else if (!identIsEmail && identity.nameLower && identity.nameLower === lowerIdent) {
      score = 60;
      matchedBy = 'name';
    }

    if (!matchedBy) continue;

    if (identity.isInactive) {
      sawArchivedMatch = true;
      continue;
    }

    if (identity.isActivatedUid) score += 3;
    if (identity.coachCodes.length > 0 || identity.staffCodes.length > 0) score += 1;

    activeHits.push({ identity, score, matchedBy });
  }

  if (activeHits.length === 0) {
    return {
      matched: false,
      ...(sawArchivedMatch ? { archivedMatchOnly: true } : {}),
    };
  }

  activeHits.sort((a, b) => b.score - a.score);
  const best = activeHits[0]!;
  const firstPhone = best.identity.phoneCores[0] || '';
  const isInternal = isInternalNonInboxEmailWorker(best.identity.primaryEmail);
  const hasRealEmail = !isInternal || best.identity.realEmailAttached;
  const loginCode = best.identity.coachCodes[0] || best.identity.staffCodes[0];

  return {
    matched: true,
    account: {
      uid: best.identity.uid,
      userDocExists: best.identity.userDocExists,
      coachDocId: best.identity.coachDocId,
      email: best.identity.primaryEmail,
      maskedEmail: maskEmailAddressWorker(best.identity.primaryEmail),
      fallbackEmails: best.identity.aliasEmails,
      coachId: best.identity.coachCodes[0],
      staffId: best.identity.staffCodes[0],
      loginCode,
      name: best.identity.displayName || undefined,
      phoneCores: best.identity.phoneCores,
      maskedPhoneLast2: firstPhone ? firstPhone.slice(-2) : '',
      isInternalEmail: isInternal,
      hasRealEmail,
      recoveryPinSetOnUser: best.identity.recoveryPinSetOnUser,
      matchedBy: best.matchedBy,
    },
  };
}

// ---------------------------------------------------------------------------
// Web Crypto Salted PBKDF2-SHA256 & AES-256-GCM Vault
// ---------------------------------------------------------------------------

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function base64UrlEncodeBytes(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlEncodeJson(obj: unknown): string {
  return base64UrlEncodeBytes(new TextEncoder().encode(JSON.stringify(obj)));
}

function constantTimeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i++) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0 && a.length > 0;
}

export async function hashRecoveryPinWorker(
  pin: string,
  existingSaltBase64?: string,
  iterations = PBKDF2_ITERATIONS
): Promise<{ pinHash: string; pinSalt: string; pinIterations: number }> {
  const cleanPin = convertArabicDigitsWorker(pin).trim();
  if (!/^\d{6}$/.test(cleanPin)) {
    throw new Error('Recovery PIN must be exactly 6 digits.');
  }
  const saltBytes = existingSaltBase64
    ? base64ToBytes(existingSaltBase64)
    : crypto.getRandomValues(new Uint8Array(16));

  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(cleanPin),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: saltBytes,
      iterations,
    },
    keyMaterial,
    256
  );

  return {
    pinHash: bytesToBase64(new Uint8Array(derivedBits)),
    pinSalt: bytesToBase64(saltBytes),
    pinIterations: iterations,
  };
}

export async function verifyRecoveryPinWorker(
  pin: string,
  storedHashBase64: string,
  storedSaltBase64: string,
  iterations = PBKDF2_ITERATIONS
): Promise<boolean> {
  const cleanPin = convertArabicDigitsWorker(pin).trim();
  if (!/^\d{6}$/.test(cleanPin) || !storedHashBase64 || !storedSaltBase64) {
    return false;
  }
  const computed = await hashRecoveryPinWorker(cleanPin, storedSaltBase64, iterations);
  return constantTimeEqualBytes(
    base64ToBytes(computed.pinHash),
    base64ToBytes(storedHashBase64)
  );
}

async function deriveAesVaultKey(masterSecret: string, uid: string): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(masterSecret),
    'HKDF',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new TextEncoder().encode(`inzan-recovery-vault-v1:${uid}`),
      info: new TextEncoder().encode('firebase-refresh-token'),
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptVaultRefreshToken(
  refreshToken: string,
  masterSecret: string,
  uid: string
): Promise<string> {
  const key = await deriveAesVaultKey(masterSecret, uid);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipherBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(refreshToken)
  );
  return `v1.${bytesToBase64(iv)}.${bytesToBase64(new Uint8Array(cipherBuf))}`;
}

export async function decryptVaultRefreshToken(
  packed: string,
  masterSecret: string,
  uid: string
): Promise<string> {
  const parts = String(packed || '').split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') {
    throw new Error('Invalid encrypted vault format');
  }
  const iv = base64ToBytes(parts[1]!);
  const ciphertext = base64ToBytes(parts[2]!);
  const key = await deriveAesVaultKey(masterSecret, uid);
  const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
  return new TextDecoder().decode(plainBuf);
}

export function resolveVaultSecret(env: StaffAuthRecoveryEnv): string {
  return String(env.RECOVERY_VAULT_SECRET || env.D1_ADMIN_SECRET || '').trim();
}

// ---------------------------------------------------------------------------
// Firebase Auth Admin & Client REST Engines (Password Reset + Real Email Attach)
// ---------------------------------------------------------------------------

interface ParsedServiceAccount {
  client_email: string;
  private_key: string;
  project_id?: string;
  token_uri?: string;
}

let cachedGoogleAccessToken: { clientEmail: string; token: string; expiresAtMs: number } | null =
  null;

export function parseFirebaseServiceAccount(env: StaffAuthRecoveryEnv): ParsedServiceAccount | null {
  const raw = String(env.FIREBASE_SERVICE_ACCOUNT_JSON || env.FIREBASE_SA_INZAN_JSON || '').trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ParsedServiceAccount>;
    if (
      typeof parsed.client_email === 'string' &&
      parsed.client_email.includes('@') &&
      typeof parsed.private_key === 'string' &&
      parsed.private_key.includes('PRIVATE KEY')
    ) {
      return {
        client_email: parsed.client_email.trim(),
        private_key: parsed.private_key.replace(/\\n/g, '\n'),
        project_id: parsed.project_id?.trim(),
        token_uri: parsed.token_uri?.trim() || 'https://oauth2.googleapis.com/token',
      };
    }
  } catch {
    // malformed JSON
  }
  return null;
}

export function hasFirebaseServiceAccount(env: StaffAuthRecoveryEnv): boolean {
  return parseFirebaseServiceAccount(env) !== null;
}

function pemToPkcs8ArrayBuffer(pem: string): ArrayBuffer {
  const clean = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  const bytes = base64ToBytes(clean);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function getGoogleIdentityToolkitAccessToken(
  sa: ParsedServiceAccount,
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  const nowMs = Date.now();
  if (
    cachedGoogleAccessToken &&
    cachedGoogleAccessToken.clientEmail === sa.client_email &&
    cachedGoogleAccessToken.expiresAtMs > nowMs + 60_000
  ) {
    return cachedGoogleAccessToken.token;
  }

  const nowSec = Math.floor(nowMs / 1000);
  const tokenUri = sa.token_uri || 'https://oauth2.googleapis.com/token';
  const headerB64 = base64UrlEncodeJson({ alg: 'RS256', typ: 'JWT' });
  const payloadB64 = base64UrlEncodeJson({
    iss: sa.client_email,
    sub: sa.client_email,
    aud: tokenUri,
    scope: 'https://www.googleapis.com/auth/identitytoolkit',
    iat: nowSec,
    exp: nowSec + 3600,
  });
  const signingInput = `${headerB64}.${payloadB64}`;

  const cryptoKey = await crypto.subtle.importKey(
    'pkcs8',
    pemToPkcs8ArrayBuffer(sa.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    new TextEncoder().encode(signingInput)
  );
  const jwt = `${signingInput}.${base64UrlEncodeBytes(new Uint8Array(sigBuf))}`;

  const res = await fetchImpl(tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=${encodeURIComponent(
      'urn:ietf:params:oauth:grant-type:jwt-bearer'
    )}&assertion=${encodeURIComponent(jwt)}`,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`OAuth2 service account token exchange failed (${res.status}): ${errText}`);
  }
  const tokenData = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!tokenData.access_token) {
    throw new Error('OAuth2 token exchange returned no access_token');
  }

  cachedGoogleAccessToken = {
    clientEmail: sa.client_email,
    token: tokenData.access_token,
    expiresAtMs: nowMs + Math.max(300, Number(tokenData.expires_in || 3600) - 120) * 1000,
  };
  return tokenData.access_token;
}

export async function attachFirebaseAuthRealEmail(params: {
  env: StaffAuthRecoveryEnv;
  projectId: string;
  uid: string;
  realEmail: string;
  callerBearerToken: string;
  fetchImpl?: typeof fetch;
}): Promise<{ authEmailUpdated: boolean; verificationSent: boolean }> {
  const fetchFn = params.fetchImpl ?? fetch;
  const cleanEmail = params.realEmail.trim().toLowerCase();
  const sa = parseFirebaseServiceAccount(params.env);

  // Path 1: Service Account Admin API — instant email update on Firebase Auth
  if (sa) {
    const accessToken = await getGoogleIdentityToolkitAccessToken(sa, fetchFn);
    const baseApi = `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(
      params.projectId
    )}`;
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    };

    // Check if realEmail is already owned by a DIFFERENT Firebase Auth UID
    const lookupRes = await fetchFn(`${baseApi}/accounts:lookup`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ email: [cleanEmail] }),
    });
    if (lookupRes.ok) {
      const lookupBody = (await lookupRes.json().catch(() => ({}))) as {
        users?: Array<{ localId?: string }>;
      };
      const existingOwner = lookupBody.users?.[0]?.localId;
      if (existingOwner && existingOwner !== params.uid) {
        const conflictErr = new Error('EMAIL_EXISTS');
        throw conflictErr;
      }
    }

    const updateRes = await fetchFn(`${baseApi}/accounts:update`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        localId: params.uid,
        email: cleanEmail,
      }),
    });
    if (!updateRes.ok) {
      const errJson = (await updateRes.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      const msg = errJson?.error?.message || `HTTP ${updateRes.status}`;
      if (msg.includes('EMAIL_EXISTS')) throw new Error('EMAIL_EXISTS');
      throw new Error(`Firebase Auth email update failed: ${msg}`);
    }
    return { authEmailUpdated: true, verificationSent: false };
  }

  // Path 2: Client Identity Toolkit API with caller's Firebase ID token
  const webApiKey = String(params.env.FIREBASE_WEB_API_KEY || '').trim();
  if (!webApiKey) {
    throw new Error('Firebase Web API key is not configured on Worker.');
  }

  const directRes = await fetchFn(
    `https://identitytoolkit.googleapis.com/v1/accounts:update?key=${encodeURIComponent(
      webApiKey
    )}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        idToken: params.callerBearerToken,
        email: cleanEmail,
        returnSecureToken: true,
      }),
    }
  );
  if (directRes.ok) {
    return { authEmailUpdated: true, verificationSent: false };
  }

  const directErr = (await directRes.json().catch(() => ({}))) as {
    error?: { message?: string };
  };
  const errCode = String(directErr?.error?.message || '');
  if (errCode.includes('EMAIL_EXISTS')) {
    throw new Error('EMAIL_EXISTS');
  }
  if (errCode.includes('CREDENTIAL_TOO_OLD_LOGIN_AGAIN') || errCode.includes('TOKEN_EXPIRED')) {
    throw new Error('RECENT_LOGIN_REQUIRED');
  }

  // Path 3: When Email Enumeration Protection requires VERIFY_AND_CHANGE_EMAIL without SA
  const verifyRes = await fetchFn(
    `https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=${encodeURIComponent(
      webApiKey
    )}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestType: 'VERIFY_AND_CHANGE_EMAIL',
        idToken: params.callerBearerToken,
        newEmail: cleanEmail,
      }),
    }
  );
  if (!verifyRes.ok) {
    const vErr = (await verifyRes.json().catch(() => ({}))) as {
      error?: { message?: string };
    };
    const vCode = String(vErr?.error?.message || `HTTP ${verifyRes.status}`);
    if (vCode.includes('EMAIL_EXISTS')) throw new Error('EMAIL_EXISTS');
    if (vCode.includes('CREDENTIAL_TOO_OLD_LOGIN_AGAIN')) throw new Error('RECENT_LOGIN_REQUIRED');
    throw new Error(`Could not initiate email attachment (${vCode})`);
  }

  return { authEmailUpdated: false, verificationSent: true };
}

export async function updateFirebasePasswordViaAdminSa(params: {
  sa: ParsedServiceAccount;
  projectId: string;
  uid: string;
  email: string;
  fallbackEmails?: string[];
  newPassword?: string;
  syncEmail?: boolean;
  displayName?: string;
  webApiKey?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ uid: string; email: string; freshRefreshToken?: string }> {
  const fetchFn = params.fetchImpl ?? fetch;
  const accessToken = await getGoogleIdentityToolkitAccessToken(params.sa, fetchFn);
  const baseApi = `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(
    params.projectId
  )}`;
  const authHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${accessToken}`,
  };

  let targetUid = '';
  let currentAuthEmail = '';

  if (params.uid) {
    const lookupRes = await fetchFn(`${baseApi}/accounts:lookup`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ localId: [params.uid] }),
    });
    if (lookupRes.ok) {
      const lookupBody = (await lookupRes.json()) as {
        users?: Array<{ localId?: string; email?: string }>;
      };
      if (lookupBody.users && lookupBody.users[0]?.localId) {
        targetUid = lookupBody.users[0].localId;
        currentAuthEmail = String(lookupBody.users[0].email || '').toLowerCase();
      }
    }
  }

  if (!targetUid) {
    const candidateEmails = Array.from(
      new Set(
        [params.email, ...(params.fallbackEmails ?? [])]
          .map((e) => e.trim().toLowerCase())
          .filter(Boolean)
      )
    );
    if (candidateEmails.length > 0) {
      const emailLookupRes = await fetchFn(`${baseApi}/accounts:lookup`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ email: candidateEmails }),
      });
      if (emailLookupRes.ok) {
        const lookupBody = (await emailLookupRes.json()) as {
          users?: Array<{ localId?: string; email?: string }>;
        };
        if (lookupBody.users && lookupBody.users[0]?.localId) {
          targetUid = lookupBody.users[0].localId;
          currentAuthEmail = String(lookupBody.users[0].email || '').toLowerCase();
        }
      }
    }
  }

  const desiredEmail = params.email.trim().toLowerCase();

  if (!targetUid) {
    if (!params.newPassword) {
      throw new Error(
        'Firebase Auth account does not exist yet and no initial password was supplied.'
      );
    }
    const createRes = await fetchFn(`${baseApi}/accounts`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        ...(params.uid && !params.uid.startsWith('redgits-') ? { localId: params.uid } : {}),
        email: desiredEmail,
        password: params.newPassword,
        ...(params.displayName ? { displayName: params.displayName } : {}),
      }),
    });
    if (!createRes.ok) {
      const errBody = await createRes.text().catch(() => '');
      throw new Error(`Failed to provision Firebase Auth account (${createRes.status}): ${errBody}`);
    }
    const created = (await createRes.json()) as { localId?: string; email?: string };
    targetUid = created.localId || params.uid;
    currentAuthEmail = desiredEmail;
  } else {
    const updatePayload: Record<string, unknown> = { localId: targetUid };
    if (params.newPassword) updatePayload.password = params.newPassword;
    if (params.syncEmail && desiredEmail && currentAuthEmail !== desiredEmail) {
      updatePayload.email = desiredEmail;
      currentAuthEmail = desiredEmail;
    }
    if (params.displayName) {
      updatePayload.displayName = params.displayName;
    }
    const updateRes = await fetchFn(`${baseApi}/accounts:update`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(updatePayload),
    });
    if (!updateRes.ok) {
      const errBody = await updateRes.text().catch(() => '');
      throw new Error(`Failed to update Firebase Auth password (${updateRes.status}): ${errBody}`);
    }
  }

  let freshRefreshToken: string | undefined;
  if (params.webApiKey && params.newPassword) {
    const signInEmail = currentAuthEmail || desiredEmail;
    const signInRes = await fetchFn(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(
        params.webApiKey
      )}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: signInEmail,
          password: params.newPassword,
          returnSecureToken: true,
        }),
      }
    ).catch(() => null);
    if (signInRes && signInRes.ok) {
      const signInData = (await signInRes.json().catch(() => ({}))) as { refreshToken?: string };
      if (signInData.refreshToken) freshRefreshToken = signInData.refreshToken;
    }
  }

  return {
    uid: targetUid,
    email: currentAuthEmail || desiredEmail,
    freshRefreshToken,
  };
}

export async function updateFirebasePasswordViaVaultedRefreshToken(params: {
  refreshToken: string;
  webApiKey: string;
  expectedUid?: string;
  newPassword: string;
  fetchImpl?: typeof fetch;
}): Promise<{ uid: string; email?: string; freshRefreshToken: string }> {
  const fetchFn = params.fetchImpl ?? fetch;

  const tokenRes = await fetchFn(
    `https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(params.webApiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(params.refreshToken)}`,
    }
  );
  if (!tokenRes.ok) {
    throw new Error('RECOVERY_SESSION_EXPIRED');
  }
  const tokenData = (await tokenRes.json()) as {
    id_token?: string;
    refresh_token?: string;
    user_id?: string;
  };
  if (!tokenData.id_token || !tokenData.user_id) {
    throw new Error('RECOVERY_SESSION_EXPIRED');
  }
  if (params.expectedUid && tokenData.user_id !== params.expectedUid) {
    throw new Error('RECOVERY_UID_MISMATCH');
  }

  const updateRes = await fetchFn(
    `https://identitytoolkit.googleapis.com/v1/accounts:update?key=${encodeURIComponent(
      params.webApiKey
    )}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        idToken: tokenData.id_token,
        password: params.newPassword,
        returnSecureToken: true,
      }),
    }
  );

  if (!updateRes.ok) {
    const errJson = (await updateRes.json().catch(() => ({}))) as {
      error?: { message?: string };
    };
    const fbMsg = errJson?.error?.message || `HTTP ${updateRes.status}`;
    throw new Error(`Firebase password update rejected: ${fbMsg}`);
  }

  const updateData = (await updateRes.json()) as {
    localId?: string;
    email?: string;
    refreshToken?: string;
  };

  return {
    uid: updateData.localId || tokenData.user_id,
    email: updateData.email ? updateData.email.toLowerCase() : undefined,
    freshRefreshToken: updateData.refreshToken || tokenData.refresh_token || params.refreshToken,
  };
}
