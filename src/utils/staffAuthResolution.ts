import { isD1AdapterActive } from '../lib/d1FirestoreAdapter';
import { getTenantId } from '../firebase';

export interface StaffCandidateRecord {
  id: string;
  name?: string;
  email?: string;
  emailAliases?: string[] | string;
  previousEmail?: string;
  secondaryEmail?: string;
  recoveryEmail?: string;
  realEmailAttached?: boolean;
  role?: string;
  staffId?: string;
  coachId?: string;
  customId?: string;
  userId?: string;
  coachDocId?: string;
  phone?: string;
  secondaryPhone?: string;
  phone2?: string;
  backupPhone?: string;
  mobile?: string;
  normalized_phone?: string;
  phones?: string[];
  status?: string;
  active?: boolean;
  disabled?: boolean;
  accountDeleted?: boolean;
  archivedAt?: string;
  isPending?: boolean;
  authActivated?: boolean;
  isFitnessManager?: boolean;
  recoveryPinSet?: boolean;
}

export interface ResolvedStaffCandidate {
  uid: string;
  coachDocId?: string;
  email: string;
  maskedEmail: string;
  fallbackEmails: string[];
  staffId?: string;
  coachId?: string;
  loginCode?: string;
  name?: string;
  phones: string[];
  maskedPhoneLast2: string;
  isInternalEmail: boolean;
  hasRealEmail: boolean;
  recoveryPinSet: boolean;
  matchedBy: 'email' | 'email_alias' | 'recovery_email' | 'coach_id' | 'staff_id' | 'phone' | 'name';
}

export interface ResolveStaffResult {
  matched: boolean;
  candidate?: ResolvedStaffCandidate;
  archivedMatchOnly?: boolean;
}

export interface WorkerResolveStaffLoginResponse {
  ok: boolean;
  email?: string;
  maskedEmail?: string;
  fallbackEmails?: string[];
  loginCode?: string;
  hasRealEmail?: boolean;
  hasRecoveryPin?: boolean;
  maskedPhoneLast2?: string;
  isInternalEmail?: boolean;
  archived?: boolean;
  error?: string;
}

export interface AttachRealEmailResponse {
  ok: boolean;
  email?: string;
  emailAliases?: string[];
  realEmailAttached?: boolean;
  verificationSent?: boolean;
  message?: string;
  error?: string;
}

/**
 * Converts Eastern Arabic (٠-٩) and Extended Arabic-Indic (۰-۹) digits to standard ASCII 0-9.
 */
export function convertArabicDigits(input?: string | null): string {
  if (!input) return '';
  return String(input)
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
}

/**
 * Normalizes Egyptian and international phone numbers to a canonical digit core for exact comparison.
 * Examples:
 *  - '01151714366'      -> '1151714366'
 *  - '+201151714366'    -> '1151714366'
 *  - '00201151714366'   -> '1151714366'
 *  - '2001151714366'    -> '1151714366'
 *  - '1151714366'       -> '1151714366'
 * Returns '' if fewer than 8 digits.
 */
export function normalizeStaffPhoneCore(phone?: string | null): string {
  if (!phone) return '';
  let digits = convertArabicDigits(phone).replace(/\D/g, '');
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

export function formatCanonicalEgyptPhone(phone?: string | null): string {
  const core = normalizeStaffPhoneCore(phone);
  if (!core) return '';
  if (/^1[0125]\d{8}$/.test(core)) {
    return `0${core}`;
  }
  return `+${core}`;
}

export function formatMaskedPhoneLast2(phone?: string | null): string {
  const core = normalizeStaffPhoneCore(phone);
  if (core.length < 2) return '';
  return core.slice(-2);
}

export function maskEmailAddress(email?: string | null): string {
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

/**
 * Normalizes a Coach ID search input to canonical 'COACH-XXX' format.
 * Examples:
 *  - '9' / '009' / '#9' -> 'COACH-009'
 *  - 'coach-9' / 'COACH009' / 'C009' / 'C-009' -> 'COACH-009'
 * Explicit STAFF codes ('STAFF-001', 'S001') and phone numbers (8+ digits) return null.
 */
export function normalizeCoachCode(raw?: string | null): string | null {
  if (!raw) return null;
  const clean = convertArabicDigits(raw).trim();
  if (!clean || clean.includes('@')) return null;

  // Never misclassify an explicit STAFF-XXX / S001 code as a Coach ID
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

/**
 * Normalizes a Staff ID search input to canonical 'STAFF-XXX' format.
 * Examples:
 *  - 'STAFF-001' / 'STAFF001' / 'staff-1' / 'staff 01' -> 'STAFF-001'
 *  - 'S001' / 'S-001' / 's1' -> 'STAFF-001'
 *  - Bare numeric ('001' / '1') returns 'STAFF-001' ONLY when allowBareNumeric is true.
 */
export function normalizeStaffCode(raw?: string | null, allowBareNumeric = false): string | null {
  if (!raw) return null;
  const clean = convertArabicDigits(raw).trim();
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

export function isInternalNonInboxEmail(email?: string | null): boolean {
  if (!email) return true;
  const lower = email.trim().toLowerCase();
  if (!lower.includes('@')) return true;
  return lower.endsWith('@inzan.com') || lower.endsWith('.local');
}

export function isInactiveStaffOrCoachRecord(
  record?: Partial<StaffCandidateRecord> | null,
  source: 'user' | 'coach' = 'user'
): boolean {
  if (!record) return true;
  if (record.disabled === true || record.accountDeleted === true) return true;
  if (typeof record.archivedAt === 'string' && record.archivedAt.trim().length > 0) return true;
  const status = String(record.status || '').trim().toLowerCase();
  if (status === 'nonworking' || status === 'archived' || status === 'disabled' || status === 'deleted' || status === 'inactive') {
    return true;
  }
  if (source === 'coach' && record.active === false) {
    return true;
  }
  return false;
}

export function isEligibleStaffRole(record?: Partial<StaffCandidateRecord> | null): boolean {
  if (!record) return false;
  const role = String(record.role || '').trim().toLowerCase();
  if (role === 'client' || role === 'member') return false;
  return true;
}

export function extractRecordEmails(record?: Partial<StaffCandidateRecord> | null): {
  primaryEmail: string;
  aliases: string[];
  recoveryEmail: string;
} {
  if (!record) return { primaryEmail: '', aliases: [], recoveryEmail: '' };
  const primaryEmail = String(record.email || '').trim().toLowerCase();
  const recoveryEmail = String(record.recoveryEmail || '').trim().toLowerCase();
  const aliasSet = new Set<string>();

  const addAlias = (val?: unknown) => {
    if (typeof val !== 'string') return;
    for (const part of val.split(/[,;\s]+/)) {
      const clean = part.trim().toLowerCase();
      if (clean && clean.includes('@') && clean !== primaryEmail) {
        aliasSet.add(clean);
      }
    }
  };

  if (Array.isArray(record.emailAliases)) {
    for (const item of record.emailAliases) addAlias(item);
  } else if (typeof record.emailAliases === 'string') {
    addAlias(record.emailAliases);
  }

  addAlias(record.previousEmail);
  addAlias(record.secondaryEmail);
  if (recoveryEmail && recoveryEmail.includes('@') && recoveryEmail !== primaryEmail) {
    aliasSet.add(recoveryEmail);
  }

  return {
    primaryEmail,
    aliases: Array.from(aliasSet),
    recoveryEmail: recoveryEmail.includes('@') ? recoveryEmail : '',
  };
}

export function extractRecordPhoneCores(record?: Partial<StaffCandidateRecord> | null): string[] {
  if (!record) return [];
  const cores = new Set<string>();
  const addPhone = (val?: unknown) => {
    if (typeof val !== 'string') return;
    for (const segment of val.split(/[\/,;]+/)) {
      const core = normalizeStaffPhoneCore(segment);
      if (core) cores.add(core);
    }
  };

  addPhone(record.phone);
  addPhone(record.secondaryPhone);
  addPhone(record.phone2);
  addPhone(record.backupPhone);
  addPhone(record.mobile);
  addPhone(record.normalized_phone);
  if (Array.isArray(record.phones)) {
    for (const p of record.phones) addPhone(p);
  }

  return Array.from(cores);
}

interface UnifiedStaffIdentity {
  uid: string;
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
  isActivatedFirebaseUid: boolean;
  recoveryPinSet: boolean;
  realEmailAttached: boolean;
}

function isLikelyActivatedUid(id: string, record: Partial<StaffCandidateRecord>): boolean {
  if (record.isPending === true) return false;
  if (id.startsWith('redgits-') && !record.authActivated) return false;
  return Boolean(record.authActivated || !id.startsWith('redgits-'));
}

/**
 * Pure multi-identifier resolver across `users` and `coaches`.
 * - Matches primary email, `emailAliases[]`, `recoveryEmail`, Staff ID (`STAFF-001` / `STAFF001` / `S001`),
 *   Coach ID (`COACH-009` / `009` / `9`), primary/secondary phone, or exact name.
 * - Unifies linked 1-to-1 `users` + `coaches` records so coaches' secondary phones / coachIds resolve to the canonical `users` email.
 * - Strictly prefers active canonical accounts and ignores archived/nonworking duplicates whenever an active match exists.
 */
export function resolveStaffLoginCandidate(
  identifier: string,
  sources: {
    users?: StaffCandidateRecord[];
    coaches?: StaffCandidateRecord[];
  }
): ResolveStaffResult {
  const rawIdent = convertArabicDigits(identifier || '').trim();
  if (!rawIdent) return { matched: false };

  const lowerIdent = rawIdent.toLowerCase();
  const identIsEmail = lowerIdent.includes('@');
  const identExplicitStaffCode = normalizeStaffCode(rawIdent, false);
  const identCoachCode = identExplicitStaffCode ? null : normalizeCoachCode(rawIdent);
  const identBareNumericStaffFallback =
    !identIsEmail && !identExplicitStaffCode && /^\d{1,5}$/.test(rawIdent.replace(/^#/, '').trim())
      ? normalizeStaffCode(rawIdent, true)
      : null;
  const identPhoneCore =
    !identIsEmail && !identExplicitStaffCode && !identCoachCode
      ? normalizeStaffPhoneCore(rawIdent)
      : '';

  const staffUsers = (sources.users ?? []).filter((u) => u && u.id && isEligibleStaffRole(u));
  const coaches = (sources.coaches ?? []).filter((c) => c && c.id);

  const matchedCoachIds = new Set<string>();
  const identities: UnifiedStaffIdentity[] = [];

  for (const user of staffUsers) {
    const userInactive = isInactiveStaffOrCoachRecord(user, 'user');
    const userEmails = extractRecordEmails(user);
    const userStaffCode =
      normalizeStaffCode(user.staffId, false) || normalizeStaffCode(user.customId, false);
    const userCoachCode =
      normalizeCoachCode(user.coachId) ||
      (!userStaffCode ? normalizeCoachCode(user.customId) : null);
    const userPhoneCores = extractRecordPhoneCores(user);

    const linkedCoaches = coaches.filter((c) => {
      if (c.userId && c.userId === user.id) return true;
      if (user.coachDocId && c.id === user.coachDocId) return true;
      const cCode = normalizeCoachCode(c.coachId || c.customId || c.id);
      if (userCoachCode && cCode && userCoachCode === cCode) return true;
      const cEmails = extractRecordEmails(c);
      if (
        userEmails.primaryEmail &&
        (cEmails.primaryEmail === userEmails.primaryEmail ||
          cEmails.aliases.includes(userEmails.primaryEmail) ||
          userEmails.aliases.includes(cEmails.primaryEmail))
      ) {
        return true;
      }
      return false;
    });

    const allAliases = new Set<string>(userEmails.aliases);
    const allCoachCodes = new Set<string>();
    const allStaffCodes = new Set<string>();
    if (userCoachCode) allCoachCodes.add(userCoachCode);
    if (userStaffCode) allStaffCodes.add(userStaffCode);
    const allPhones = new Set<string>(userPhoneCores);
    let primaryEmail = userEmails.primaryEmail;
    let recoveryEmail = userEmails.recoveryEmail;
    let coachDocId = user.coachDocId;

    for (const lc of linkedCoaches) {
      if (!userInactive) {
        matchedCoachIds.add(lc.id);
      }
      if (!coachDocId) coachDocId = lc.id;
      const lcEmails = extractRecordEmails(lc);
      if (!primaryEmail && lcEmails.primaryEmail) {
        primaryEmail = lcEmails.primaryEmail;
      } else if (lcEmails.primaryEmail && lcEmails.primaryEmail !== primaryEmail) {
        allAliases.add(lcEmails.primaryEmail);
      }
      if (!recoveryEmail && lcEmails.recoveryEmail) {
        recoveryEmail = lcEmails.recoveryEmail;
      }
      for (const a of lcEmails.aliases) {
        if (a !== primaryEmail) allAliases.add(a);
      }
      const lcCode = normalizeCoachCode(lc.coachId || lc.customId || lc.id);
      if (lcCode) allCoachCodes.add(lcCode);
      const lcStaffCode = normalizeStaffCode(lc.staffId, false);
      if (lcStaffCode) allStaffCodes.add(lcStaffCode);
      for (const p of extractRecordPhoneCores(lc)) {
        allPhones.add(p);
      }
    }

    if (!primaryEmail) continue;

    identities.push({
      uid: user.id,
      coachDocId,
      primaryEmail,
      recoveryEmail,
      aliasEmails: Array.from(allAliases),
      coachCodes: Array.from(allCoachCodes),
      staffCodes: Array.from(allStaffCodes),
      phoneCores: Array.from(allPhones),
      nameLower: String(user.name || '').trim().toLowerCase(),
      displayName: String(user.name || '').trim(),
      isInactive: userInactive,
      isActivatedFirebaseUid: isLikelyActivatedUid(user.id, user),
      recoveryPinSet: Boolean(user.recoveryPinSet),
      realEmailAttached: Boolean(user.realEmailAttached),
    });
  }

  // Include standalone coach docs that have no corresponding `users` doc yet
  for (const coach of coaches) {
    if (matchedCoachIds.has(coach.id)) continue;
    const cEmails = extractRecordEmails(coach);
    if (!cEmails.primaryEmail) continue;
    const cCode = normalizeCoachCode(coach.coachId || coach.customId || coach.id);
    const sCode = normalizeStaffCode(coach.staffId, false);
    const linkedUid = String(coach.userId || coach.id).trim();

    identities.push({
      uid: linkedUid,
      coachDocId: coach.id,
      primaryEmail: cEmails.primaryEmail,
      recoveryEmail: cEmails.recoveryEmail,
      aliasEmails: cEmails.aliases,
      coachCodes: cCode ? [cCode] : [],
      staffCodes: sCode ? [sCode] : [],
      phoneCores: extractRecordPhoneCores(coach),
      nameLower: String(coach.name || '').trim().toLowerCase(),
      displayName: String(coach.name || '').trim(),
      isInactive: isInactiveStaffOrCoachRecord(coach, 'coach'),
      isActivatedFirebaseUid: Boolean(coach.userId),
      recoveryPinSet: Boolean(coach.recoveryPinSet),
      realEmailAttached: Boolean(coach.realEmailAttached),
    });
  }

  interface ScoredHit {
    identity: UnifiedStaffIdentity;
    score: number;
    matchedBy: ResolvedStaffCandidate['matchedBy'];
  }

  const activeHits: ScoredHit[] = [];
  let sawArchivedMatch = false;

  for (const identity of identities) {
    let score = 0;
    let matchedBy: ResolvedStaffCandidate['matchedBy'] | null = null;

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
      // Bare digits like '001' prefer COACH-001 (90) when present, falling back to STAFF-001 (87) when no coach uses that number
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

    if (identity.isActivatedFirebaseUid) {
      score += 3;
    }
    if (identity.coachCodes.length > 0 || identity.staffCodes.length > 0) {
      score += 1;
    }

    activeHits.push({ identity, score, matchedBy });
  }

  if (activeHits.length === 0) {
    return {
      matched: false,
      ...(sawArchivedMatch ? { archivedMatchOnly: true } : {}),
    };
  }

  activeHits.sort((a, b) => b.score - a.score);
  const winner = activeHits[0]!;
  const firstPhone = winner.identity.phoneCores[0] || '';
  const isInternal = isInternalNonInboxEmail(winner.identity.primaryEmail);
  const hasRealEmail = !isInternal || winner.identity.realEmailAttached;
  const loginCode = winner.identity.coachCodes[0] || winner.identity.staffCodes[0];

  return {
    matched: true,
    candidate: {
      uid: winner.identity.uid,
      coachDocId: winner.identity.coachDocId,
      email: winner.identity.primaryEmail,
      maskedEmail: maskEmailAddress(winner.identity.primaryEmail),
      fallbackEmails: winner.identity.aliasEmails,
      coachId: winner.identity.coachCodes[0],
      staffId: winner.identity.staffCodes[0],
      loginCode,
      name: winner.identity.displayName || undefined,
      phones: winner.identity.phoneCores,
      maskedPhoneLast2: firstPhone ? firstPhone.slice(-2) : '',
      isInternalEmail: isInternal,
      hasRealEmail,
      recoveryPinSet: winner.identity.recoveryPinSet,
      matchedBy: winner.matchedBy,
    },
  };
}

export function matchesRegisteredStaffPhone(
  inputPhone: string,
  candidatePhones: string[]
): boolean {
  const inputCore = normalizeStaffPhoneCore(inputPhone);
  if (!inputCore) return false;
  return candidatePhones.some((p) => {
    const core = normalizeStaffPhoneCore(p) || p;
    return core === inputCore;
  });
}

// ---------------------------------------------------------------------------
// INZAN Cloudflare Worker Auth & Self-Service Recovery Client Helpers
// Strictly gated so Strike Boxing Club NEVER invokes INZAN Worker endpoints.
// ---------------------------------------------------------------------------

export function getInzanWorkerBaseUrl(): string {
  try {
    const envUrl =
      typeof import.meta !== 'undefined' &&
      (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_INZAN_DB_URL;
    return (envUrl || 'https://db.inzanathletics.com').replace(/\/+$/, '');
  } catch {
    return 'https://db.inzanathletics.com';
  }
}

export function isInzanWorkerAuthEnabled(): boolean {
  const tenantId = getTenantId().toLowerCase();
  if (tenantId.includes('strike')) return false;
  if (typeof window !== 'undefined') {
    const host = window.location.hostname.toLowerCase();
    if (host.includes('strike')) return false;
    if (host.includes('inzan')) return true;
  }
  return isD1AdapterActive() || tenantId.includes('inzan');
}

export async function resolveStaffLoginViaWorker(
  identifier: string,
  fetchImpl: typeof fetch = fetch
): Promise<WorkerResolveStaffLoginResponse> {
  const baseUrl = getInzanWorkerBaseUrl();
  const res = await fetchImpl(`${baseUrl}/api/staff/resolve-identifier`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Tenant-Id': 'inzanathletics',
    },
    body: JSON.stringify({ identifier: identifier.trim() }),
  });
  const data = (await res.json().catch(() => ({}))) as WorkerResolveStaffLoginResponse;
  if (!res.ok) {
    return {
      ok: false,
      archived: data.archived,
      error: data.error || 'Account not found.',
    };
  }
  return data;
}

export async function attachStaffRealEmailViaWorker(
  idToken: string,
  payload: {
    realEmail: string;
    phone?: string;
  },
  fetchImpl: typeof fetch = fetch
): Promise<AttachRealEmailResponse> {
  const baseUrl = getInzanWorkerBaseUrl();
  const res = await fetchImpl(`${baseUrl}/api/staff/attach-real-email`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
      'X-Tenant-Id': 'inzanathletics',
    },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as AttachRealEmailResponse;
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Could not link your personal email. Please try again.');
  }
  return data;
}

export async function saveStaffRecoveryPinViaWorker(
  idToken: string,
  payload: {
    recoveryPin: string;
    recoveryEmail?: string;
    phone?: string;
    firebaseRefreshToken?: string;
  },
  fetchImpl: typeof fetch = fetch
): Promise<{ ok: boolean; maskedPhoneLast2?: string; error?: string }> {
  const baseUrl = getInzanWorkerBaseUrl();
  const res = await fetchImpl(`${baseUrl}/v1/auth/recovery-pin`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
      'X-Tenant-Id': 'inzanathletics',
    },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    maskedPhoneLast2?: string;
    error?: string;
  };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Failed to save Recovery PIN. Please try again.');
  }
  return { ok: true, maskedPhoneLast2: data.maskedPhoneLast2 };
}

export async function syncStaffRecoverySessionViaWorker(
  idToken: string,
  firebaseRefreshToken: string,
  fetchImpl: typeof fetch = fetch
): Promise<void> {
  if (!idToken || !firebaseRefreshToken || !isInzanWorkerAuthEnabled()) return;
  const baseUrl = getInzanWorkerBaseUrl();
  await fetchImpl(`${baseUrl}/v1/auth/recovery-session-sync`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
      'X-Tenant-Id': 'inzanathletics',
    },
    body: JSON.stringify({ firebaseRefreshToken }),
  }).catch(() => {});
}

export async function selfResetStaffPasswordViaWorker(
  payload: {
    identifier: string;
    fullPhone: string;
    recoveryPin: string;
    newPassword: string;
  },
  fetchImpl: typeof fetch = fetch
): Promise<{ ok: boolean; email: string }> {
  const baseUrl = getInzanWorkerBaseUrl();
  const res = await fetchImpl(`${baseUrl}/v1/auth/self-reset-password`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Tenant-Id': 'inzanathletics',
    },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    email?: string;
    error?: string;
  };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Could not reset password. Please check your phone number and 6-digit PIN.');
  }
  return { ok: true, email: data.email || '' };
}
