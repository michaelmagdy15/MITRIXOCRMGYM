import type { Client, Coach, Package, User } from '../types';
import {
  isSgfAcademyClient,
  isSgfAcademyPackageName,
  isSgfOnlyInstructor,
} from './sgfScope';
import { isWrongEntryPackage } from './memberLifecycle';
import { getCorePhoneDigits, normalizeEgyptPhone } from './phoneUtils';

export function isSyntheticCoachPlaceholderEmail(email?: string | null): boolean {
  const clean = String(email || '').trim().toLowerCase();
  if (!clean) return false;
  return (
    clean.endsWith('@mitrixogymcrm-coach.local') ||
    clean.includes('@mitrixogymcrm-coach.') ||
    clean.endsWith('.mitrixo-member.local') ||
    clean.endsWith('.local')
  );
}

export function isCanonicalInzanCoachEmail(email?: string | null): boolean {
  return String(email || '').trim().toLowerCase().endsWith('@inzan.com');
}

export function isInternalStaffPlaceholderEmail(email?: string | null): boolean {
  const clean = String(email || '').trim().toLowerCase();
  if (!clean || !clean.includes('@')) return true;
  return (
    isSyntheticCoachPlaceholderEmail(clean) ||
    clean.endsWith('@inzan.com') ||
    clean.endsWith('@inzanathletics.com')
  );
}

export function isRealPersonalEmail(email?: string | null): boolean {
  const clean = String(email || '').trim().toLowerCase();
  if (!clean || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) return false;
  return !isInternalStaffPlaceholderEmail(clean);
}

export function normalizePhoneComparable(phone?: string | null): string {
  const core = getCorePhoneDigits(phone);
  return core.length >= 8 ? core : '';
}

export function phonesEqualNormalized(a?: string | null, b?: string | null): boolean {
  const ca = normalizePhoneComparable(a);
  const cb = normalizePhoneComparable(b);
  if (!ca || !cb) return false;
  return ca === cb;
}

/**
 * Collects up to two distinct phone numbers (`phone` and `secondaryPhone`) across
 * merged User + Coach records without repeating `+20115...` and `0115...` as two numbers.
 */
export function mergeDistinctPhones(
  ...candidates: Array<string | undefined | null>
): { phone?: string; secondaryPhone?: string; allPhones: string[] } {
  const seenCores = new Set<string>();
  const distinct: string[] = [];

  for (const raw of candidates) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) continue;
    const core = normalizePhoneComparable(trimmed);
    const key = core || trimmed;
    if (seenCores.has(key)) continue;
    seenCores.add(key);
    distinct.push(trimmed);
  }

  return {
    phone: distinct[0],
    secondaryPhone: distinct[1],
    allPhones: distinct,
  };
}

export function computeNextStaffId(
  existingStaffIds: Array<string | undefined | null>,
  reservedIds: Array<string | undefined | null> = [],
  counterLastId?: number
): string {
  const reservedNums = new Set<number>();
  for (const raw of [...(existingStaffIds || []), ...(reservedIds || [])]) {
    const m = String(raw || '').trim().match(/^STAFF-(\d+)$/i);
    if (m?.[1]) {
      const num = parseInt(m[1], 10);
      if (Number.isFinite(num) && num > 0) reservedNums.add(num);
    }
  }

  let candidate = Number.isFinite(counterLastId) ? Math.max(1, Math.floor(counterLastId as number) + 1) : 1;
  for (const raw of existingStaffIds || []) {
    const m = String(raw || '').trim().match(/^STAFF-(\d+)$/i);
    if (m?.[1]) {
      const num = parseInt(m[1], 10);
      if (Number.isFinite(num) && num >= candidate) {
        candidate = num + 1;
      }
    }
  }
  while (reservedNums.has(candidate)) {
    candidate += 1;
  }
  return `STAFF-${String(candidate).padStart(3, '0')}`;
}

export function isExplicitCoachOrFitnessManagerRole(role?: string | null, isFitnessManager?: boolean): boolean {
  const r = String(role || '').trim().toLowerCase();
  return r === 'coach' || r === 'fitness_manager' || Boolean(isFitnessManager);
}

function isCoachRoleUser(u: Partial<User>): boolean {
  const role = String(u.role || '').toLowerCase();
  const dept = String((u as any).department || '').toLowerCase();
  return (
    role === 'coach' ||
    role === 'trainer' ||
    role === 'fitness_manager' ||
    Boolean(u.isFitnessManager) ||
    dept === 'fitness'
  );
}

function normalizeNameTokens(name?: string | null): string[] {
  return String(name || '')
    .toLowerCase()
    .replace(/^c\s*\/\s*/i, '')
    .replace(/\(sgf\)/gi, '')
    .replace(/[^a-z0-9\s]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function namesArePrefixOverlap(nameA?: string | null, nameB?: string | null): 'exact' | 'prefix' | null {
  const tokA = normalizeNameTokens(nameA);
  const tokB = normalizeNameTokens(nameB);
  if (tokA.length === 0 || tokB.length === 0) return null;
  if (tokA.join(' ') === tokB.join(' ')) return 'exact';

  const [shorter, longer] = tokA.length <= tokB.length ? [tokA, tokB] : [tokB, tokA];
  if (shorter[0].length < 3) return null;

  const allMatch = shorter.every((tok, idx) => {
    const target = longer[idx];
    if (!target) return false;
    if (tok === target) return true;
    // Allow trailing initial/partial token when 2+ words typed, e.g. "Ahmed T" -> "Ahmed Tarek"
    if (idx === shorter.length - 1 && shorter.length >= 2 && tok.length >= 1 && target.startsWith(tok)) {
      return true;
    }
    return false;
  });

  return allMatch ? 'prefix' : null;
}

function collectAllEmailsLower(record?: {
  email?: string;
  recoveryEmail?: string;
  emailAliases?: string[];
} | null): string[] {
  if (!record) return [];
  const raw = [
    record.email,
    record.recoveryEmail,
    ...(Array.isArray(record.emailAliases) ? record.emailAliases : []),
  ];
  return Array.from(
    new Set(
      raw
        .map((e) => String(e || '').trim().toLowerCase())
        .filter((e) => Boolean(e) && !isSyntheticCoachPlaceholderEmail(e))
    )
  );
}

/**
 * Filter assignable coaches from `users` for member/PT assignment dropdowns.
 * On INZAN, once canonical `@inzan.com` coach accounts exist, auto-generated
 * `@mitrixogymcrm-coach.local` and email-less placeholder duplicates are suppressed
 * and entries are deduplicated preferring `@inzan.com` or attached real personal emails.
 */
export function filterAssignableCoachUsers(users: User[], isInzan: boolean): User[] {
  const activeCoachUsers = (users || []).filter((u) => {
    if (!u || u.status === 'nonworking' || u.archivedAt) return false;
    if (String(u.role || '').toLowerCase() === 'client') return false;
    if (isInzan && isSgfOnlyInstructor(u)) return false;
    return isCoachRoleUser(u);
  });

  if (!isInzan) {
    return [...activeCoachUsers].sort((a, b) =>
      (a.name || a.email || '').localeCompare(b.name || b.email || '')
    );
  }

  const hasNonSyntheticInzanCoach = activeCoachUsers.some(
    (u) => Boolean(String(u.email || '').trim()) && !isSyntheticCoachPlaceholderEmail(u.email)
  );
  const pool = hasNonSyntheticInzanCoach
    ? activeCoachUsers.filter((u) => {
        if (isSyntheticCoachPlaceholderEmail(u.email)) return false;
        if (!String(u.email || '').trim()) return false;
        return true;
      })
    : activeCoachUsers;

  const byKey = new Map<string, User>();
  for (const u of pool) {
    const emailKey = String(u.email || '').trim().toLowerCase();
    const nameKey = String(u.name || '').trim().toLowerCase();
    const dedupKey = emailKey || nameKey || u.id;
    const existing = byKey.get(dedupKey);
    if (!existing) {
      byKey.set(dedupKey, u);
    } else if (!isSyntheticCoachPlaceholderEmail(u.email) && isSyntheticCoachPlaceholderEmail(existing.email)) {
      byKey.set(dedupKey, u);
    } else if (isCanonicalInzanCoachEmail(u.email) && !isCanonicalInzanCoachEmail(existing.email)) {
      byKey.set(dedupKey, u);
    }
  }

  return Array.from(byKey.values()).sort((a, b) =>
    (a.name || a.email || '').localeCompare(b.name || b.email || '')
  );
}

export interface AvailableCoachOption {
  id: string;
  userId?: string;
  coachDocId?: string;
  coachId?: string;
  name: string;
  email?: string;
  phone?: string;
  secondaryPhone?: string;
  branch?: string;
}

/**
 * Build merged coach selector options from `coaches` and `users`.
 * On INZAN, suppresses synthetic `@mitrixogymcrm-coach.local` and email-less duplicate
 * placeholders when canonical coaches exist, merging linked `coaches` docs
 * and `users` into one canonical option per coach.
 */
export function buildAvailableCoachesList(
  coaches: Coach[],
  users: User[],
  isInzan: boolean
): AvailableCoachOption[] {
  const filteredUsers = filterAssignableCoachUsers(users, isInzan);
  const filteredUserIds = new Set(filteredUsers.map((u) => u.id));
  const hasCanonicalInzanCoach =
    isInzan &&
    filteredUsers.some((u) => Boolean(String(u.email || '').trim()) && !isSyntheticCoachPlaceholderEmail(u.email));

  const map = new Map<string, AvailableCoachOption>();
  const keyByUserId = new Map<string, string>();

  for (const u of filteredUsers) {
    const name = String(u.name || u.email || '').trim();
    if (!name) continue;
    const key = name.toLowerCase();
    const phones = mergeDistinctPhones(u.phone, u.secondaryPhone);
    map.set(key, {
      id: u.id,
      userId: u.id,
      coachDocId: u.coachDocId,
      coachId: u.coachId,
      name,
      email: u.email,
      phone: phones.phone,
      secondaryPhone: phones.secondaryPhone,
      branch: u.branch,
    });
    keyByUserId.set(u.id, key);
  }

  for (const c of coaches || []) {
    if (c.active === false) continue;
    if ((c as any).status === 'nonworking' || String(c.status || '').toLowerCase() === 'inactive') continue;
    if (isInzan && isSgfOnlyInstructor(c)) continue;
    const rawEmail = String(c.email || '').trim();
    const matchedUser =
      (c.userId ? filteredUsers.find((u) => u.id === c.userId) : undefined) ||
      filteredUsers.find((u) => {
        const uEmails = collectAllEmailsLower(u);
        if (rawEmail && !isSyntheticCoachPlaceholderEmail(rawEmail) && uEmails.includes(rawEmail.toLowerCase())) {
          return true;
        }
        if (
          phonesEqualNormalized(c.phone, u.phone) ||
          phonesEqualNormalized(c.phone, u.secondaryPhone) ||
          phonesEqualNormalized(c.secondaryPhone, u.phone) ||
          phonesEqualNormalized(c.secondaryPhone, u.secondaryPhone)
        ) {
          return true;
        }
        return String(u.name || '').trim().toLowerCase() === String(c.name || '').trim().toLowerCase();
      });

    if (isInzan && hasCanonicalInzanCoach && !matchedUser) {
      if (isSyntheticCoachPlaceholderEmail(rawEmail)) continue;
      if (c.userId && !filteredUserIds.has(c.userId)) continue;
      if (!isCanonicalInzanCoachEmail(rawEmail) && !isRealPersonalEmail(rawEmail)) continue;
    }

    const name = String(c.name || '').trim();
    if (!name) continue;
    const key = name.toLowerCase();

    if (matchedUser) {
      const existingUserKey = keyByUserId.get(matchedUser.id);
      const preferredName =
        normalizeNameTokens(matchedUser.name).length >= normalizeNameTokens(name).length
          ? String(matchedUser.name || name).trim()
          : name;
      const mKey = existingUserKey || preferredName.toLowerCase();
      const prev = map.get(mKey);
      const phones = mergeDistinctPhones(
        matchedUser.phone,
        matchedUser.secondaryPhone,
        c.phone,
        c.secondaryPhone,
        prev?.phone,
        prev?.secondaryPhone
      );
      const cleanCoachId =
        (c.coachId && /^COACH-\d+$/i.test(c.coachId) ? c.coachId : undefined) ||
        (matchedUser.coachId && /^COACH-\d+$/i.test(matchedUser.coachId) ? matchedUser.coachId : undefined) ||
        matchedUser.coachId ||
        c.coachId ||
        prev?.coachId;
      const cleanEmail =
        (!isSyntheticCoachPlaceholderEmail(matchedUser.email) ? matchedUser.email : undefined) ||
        (!isSyntheticCoachPlaceholderEmail(rawEmail) ? rawEmail : undefined) ||
        prev?.email;

      map.set(mKey, {
        id: matchedUser.id,
        userId: matchedUser.id,
        coachDocId: c.id,
        coachId: cleanCoachId,
        name: preferredName,
        email: cleanEmail,
        phone: phones.phone,
        secondaryPhone: phones.secondaryPhone,
        branch: (c as any).branch || matchedUser.branch || prev?.branch,
      });
      keyByUserId.set(matchedUser.id, mKey);
    } else if (!map.has(key)) {
      const phones = mergeDistinctPhones(c.phone, c.secondaryPhone);
      map.set(key, {
        id: c.userId || c.id,
        userId: c.userId,
        coachDocId: c.id,
        coachId: c.coachId,
        name,
        email: !isSyntheticCoachPlaceholderEmail(rawEmail) ? rawEmail || undefined : undefined,
        phone: phones.phone,
        secondaryPhone: phones.secondaryPhone,
        branch: (c as any).branch,
      });
    }
  }

  return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export interface UnifiedCoachRow extends Coach {
  _virtualFromUser?: boolean;
  linkedUser?: User;
}

/**
 * Live-merges `coaches` and `users` into a 1-to-1 unified Coach Management & Free-Now roster.
 * - On INZAN, strictly excludes `isSgfOnlyInstructor` records (which belong only in SGF Academy).
 * - Replaces stale `@mitrixogymcrm-coach.local` emails with canonical `@inzan.com` / personal emails from `users`.
 * - Combines `phone` + `secondaryPhone` from both records without duplicating the same number.
 * - Automatically surfaces active `coach` / `fitness_manager` Staff users even if their `coaches` doc was not created yet.
 */
export function buildUnifiedCoachRoster(
  coaches: Coach[],
  users: User[] = [],
  isInzan: boolean = false
): UnifiedCoachRow[] {
  const validUsers = (users || []).filter(
    (u) => u && String(u.role || '').toLowerCase() !== 'client'
  );

  const findLinkedUserForCoach = (c: Coach): User | undefined => {
    if (c.userId) {
      const byId = validUsers.find((u) => u.id === c.userId);
      if (byId) return byId;
    }
    const cleanCoachId = String(c.coachId || '').trim().toUpperCase();
    if (cleanCoachId && /^COACH-\d+$/i.test(cleanCoachId)) {
      const byCoachId = validUsers.find(
        (u) => u.status !== 'nonworking' && String(u.coachId || '').trim().toUpperCase() === cleanCoachId
      );
      if (byCoachId) return byCoachId;
    }
    const cEmails = collectAllEmailsLower(c);
    if (cEmails.length > 0) {
      const byEmail = validUsers.find((u) => {
        if (u.status === 'nonworking') return false;
        const uEmails = collectAllEmailsLower(u);
        return cEmails.some((e) => uEmails.includes(e));
      });
      if (byEmail) return byEmail;
    }
    if (c.phone || c.secondaryPhone) {
      const byPhone = validUsers.find(
        (u) =>
          u.status !== 'nonworking' &&
          isCoachRoleUser(u) &&
          (phonesEqualNormalized(c.phone, u.phone) ||
            phonesEqualNormalized(c.phone, u.secondaryPhone) ||
            phonesEqualNormalized(c.secondaryPhone, u.phone) ||
            phonesEqualNormalized(c.secondaryPhone, u.secondaryPhone))
      );
      if (byPhone) return byPhone;
    }
    const cleanName = String(c.name || '').trim().toLowerCase();
    if (cleanName) {
      return validUsers.find(
        (u) =>
          u.status !== 'nonworking' &&
          !isSyntheticCoachPlaceholderEmail(u.email) &&
          isCoachRoleUser(u) &&
          String(u.name || '').trim().toLowerCase() === cleanName
      );
    }
    return undefined;
  };

  const matchedUserIds = new Set<string>();
  const rowsByKey = new Map<string, UnifiedCoachRow>();

  for (const c of coaches || []) {
    if (!c) continue;
    const cleanName = String(c.name || '').trim();
    if (!cleanName || /^\d+$/.test(cleanName)) continue;
    if (isInzan && isSgfOnlyInstructor(c)) continue;

    const linked = findLinkedUserForCoach(c);
    if (isInzan && linked && isSgfOnlyInstructor(linked)) continue;
    if (linked) matchedUserIds.add(linked.id);

    const preferredName =
      linked?.name && normalizeNameTokens(linked.name).length >= normalizeNameTokens(cleanName).length
        ? linked.name.trim()
        : cleanName;

    const preferredEmail =
      (linked?.email && !isSyntheticCoachPlaceholderEmail(linked.email) ? linked.email.trim() : undefined) ||
      (c.email && !(isInzan && isSyntheticCoachPlaceholderEmail(c.email)) ? c.email.trim() : undefined) ||
      (!isInzan ? c.email || linked?.email : undefined);

    const phones = mergeDistinctPhones(linked?.phone, linked?.secondaryPhone, c.phone, c.secondaryPhone);
    const aliases = Array.from(
      new Set([
        ...(Array.isArray(c.emailAliases) ? c.emailAliases : []),
        ...(Array.isArray(linked?.emailAliases) ? linked!.emailAliases! : []),
      ].filter(Boolean))
    );

    const preferredCoachId =
      (c.coachId && /^COACH-\d+$/i.test(c.coachId) ? c.coachId.toUpperCase() : undefined) ||
      (linked?.coachId && /^COACH-\d+$/i.test(linked.coachId) ? linked.coachId.toUpperCase() : undefined) ||
      c.coachId ||
      linked?.coachId;

    const isActive =
      Boolean(c.active) &&
      String(c.status || '').toLowerCase() !== 'inactive' &&
      String(c.status || '').toLowerCase() !== 'nonworking' &&
      (!linked || linked.status !== 'nonworking');

    const mergedRow: UnifiedCoachRow = {
      ...c,
      name: preferredName,
      active: isActive,
      userId: c.userId || linked?.id,
      coachId: preferredCoachId,
      email: preferredEmail,
      phone: phones.phone,
      secondaryPhone: phones.secondaryPhone,
      ...(aliases.length > 0 ? { emailAliases: aliases } : {}),
      isFitnessManager: Boolean(
        c.isFitnessManager || linked?.isFitnessManager || linked?.role === 'fitness_manager'
      ),
      linkedUser: linked,
    };

    const dedupKey = mergedRow.userId
      ? `uid:${mergedRow.userId}`
      : isInzan && preferredCoachId && /^COACH-\d+$/i.test(preferredCoachId)
        ? `cid:${preferredCoachId}`
        : `doc:${c.id}`;

    const existing = rowsByKey.get(dedupKey);
    if (!existing) {
      rowsByKey.set(dedupKey, mergedRow);
    } else {
      // Prefer active canonical coach doc over inactive legacy RedGITS duplicate
      const keepNew = (mergedRow.active && !existing.active) || (!existing.coachId?.startsWith('COACH-') && mergedRow.coachId?.startsWith('COACH-'));
      const winner = keepNew ? mergedRow : existing;
      const loser = keepNew ? existing : mergedRow;
      const combinedPhones = mergeDistinctPhones(
        winner.phone,
        winner.secondaryPhone,
        loser.phone,
        loser.secondaryPhone
      );
      rowsByKey.set(dedupKey, {
        ...winner,
        phone: combinedPhones.phone,
        secondaryPhone: combinedPhones.secondaryPhone,
        name:
          normalizeNameTokens(winner.name).length >= normalizeNameTokens(loser.name).length
            ? winner.name
            : loser.name,
      });
    }
  }

  // Surface active coach / fitness_manager Staff users who don't have a coaches doc yet
  for (const u of validUsers) {
    if (matchedUserIds.has(u.id)) continue;
    if (u.status === 'nonworking' || u.archivedAt) continue;
    if (!isExplicitCoachOrFitnessManagerRole(u.role, u.isFitnessManager)) continue;
    if (isInzan && isSgfOnlyInstructor(u)) continue;
    if (isInzan && isSyntheticCoachPlaceholderEmail(u.email)) continue;

    const cleanName = String(u.name || u.email || '').trim();
    if (!cleanName || /^\d+$/.test(cleanName)) continue;

    // Double check not already represented by normalized phone or exact name
    const alreadyCovered = Array.from(rowsByKey.values()).some(
      (r) =>
        String(r.name || '').trim().toLowerCase() === cleanName.toLowerCase() ||
        phonesEqualNormalized(r.phone, u.phone) ||
        phonesEqualNormalized(r.secondaryPhone, u.phone)
    );
    if (alreadyCovered) continue;

    const phones = mergeDistinctPhones(u.phone, u.secondaryPhone);
    rowsByKey.set(`uid:${u.id}`, {
      id: u.coachDocId || u.id,
      name: cleanName,
      active: true,
      userId: u.id,
      coachId: u.coachId,
      email: !isSyntheticCoachPlaceholderEmail(u.email) ? u.email : undefined,
      phone: phones.phone,
      secondaryPhone: phones.secondaryPhone,
      emailAliases: u.emailAliases,
      isFitnessManager: Boolean(u.isFitnessManager || u.role === 'fitness_manager'),
      department: u.department || 'Fitness',
      specialty: u.jobTitle || (u.isFitnessManager || u.role === 'fitness_manager' ? 'Fitness Manager' : 'Coach'),
      status: 'Active',
      _virtualFromUser: true,
      linkedUser: u,
    });
  }

  return Array.from(rowsByKey.values()).sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    return String(a.name || '').localeCompare(String(b.name || ''));
  });
}

/**
 * Build canonical working SGF Academy instructors list from `coaches` and `users`.
 * Deduplicates by normalized name / 9-digit phone using the same canonical priority as SGF Academy Portal,
 * completely isolated from regular INZAN gym coaches.
 */
export function buildSgfInstructorsList(
  coaches: Coach[],
  users: User[],
  currentUser?: User | null
): AvailableCoachOption[] {
  const normNameKey = (raw?: string | null) =>
    String(raw || '')
      .toLowerCase()
      .replace(/^c\s*\/\s*/i, '')
      .replace(/\(sgf\)/gi, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();

  const normPhoneKey = (raw?: string | null) => {
    const d = String(raw || '').replace(/\D/g, '');
    return d.length >= 9 ? d.slice(-9) : '';
  };

  const scoreRecord = (p: Partial<User & Coach>) => {
    const email = String(p.email || '').toLowerCase();
    const id = String(p.id || '');
    if (email === 'ezzat@sgf.com') return 100;
    if ((p as any).role === 'sgf_owner') return 90;
    if (id && !id.startsWith('redgits-') && !id.startsWith('sgf-coach-')) return 80;
    if (id.startsWith('redgits-staff-')) return 50;
    if (id.startsWith('sgf-coach-')) return 40;
    if (id.startsWith('redgits-rep-')) return 20;
    return 30;
  };

  const rawCandidates: Array<{ rec: Partial<User & Coach>; fromCoachDoc: boolean }> = [];
  for (const u of users || []) {
    if (u && isSgfOnlyInstructor(u)) {
      rawCandidates.push({ rec: u, fromCoachDoc: false });
    }
  }
  for (const c of coaches || []) {
    if (c && isSgfOnlyInstructor(c)) {
      rawCandidates.push({ rec: c, fromCoachDoc: true });
    }
  }
  if (currentUser?.id && /ezzat\s+(heidar|haidar)/i.test(currentUser.name || '')) {
    rawCandidates.push({
      rec: {
        ...currentUser,
        academyScope: 'sgf',
        isSgfInstructor: true,
        status: currentUser.status || 'working',
      } as any,
      fromCoachDoc: false,
    });
  }

  const byKey = new Map<string, Partial<User & Coach> & { _coachDocId?: string; _userId?: string }>();
  const keyByPhone = new Map<string, string>();

  for (const { rec: cand, fromCoachDoc } of rawCandidates.sort(
    (a, b) => scoreRecord(b.rec) - scoreRecord(a.rec)
  )) {
    if ((cand as any).excludeFromSgfRoster === true) continue;
    const nameKey = normNameKey(cand.name);
    const phoneKey = normPhoneKey(cand.phone);
    const existingKey =
      (nameKey && byKey.has(nameKey) ? nameKey : '') ||
      (phoneKey && keyByPhone.get(phoneKey)) ||
      '';

    if (existingKey && byKey.has(existingKey)) {
      const prev = byKey.get(existingKey)!;
      byKey.set(existingKey, {
        ...cand,
        ...prev,
        email: prev.email || cand.email,
        phone: prev.phone || cand.phone,
        specialty: (prev as any).specialty || (cand as any).specialty,
        archivedAt:
          (prev as any).archivedAt && scoreRecord(prev) < 60
            ? (cand as any).archivedAt
            : (prev as any).archivedAt,
        _coachDocId: prev._coachDocId || (fromCoachDoc ? cand.id : undefined),
        _userId: prev._userId || (!fromCoachDoc ? cand.id : (cand as any).userId),
      });
      if (phoneKey) keyByPhone.set(phoneKey, existingKey);
      continue;
    }

    const k = nameKey || String(cand.id || '');
    if (!k) continue;
    byKey.set(k, {
      ...cand,
      _coachDocId: fromCoachDoc ? cand.id : undefined,
      _userId: !fromCoachDoc ? cand.id : (cand as any).userId,
    });
    if (phoneKey) keyByPhone.set(phoneKey, k);
  }

  const options: AvailableCoachOption[] = [];
  for (const entry of byKey.values()) {
    const isWorking =
      String((entry as any).status || 'working').toLowerCase() !== 'nonworking' &&
      (entry as any).active !== false &&
      !(entry as any).archivedAt;
    if (!isWorking) continue;
    const cleanName = String(entry.name || entry.email || '')
      .replace(/\s*\(sgf\)\s*/gi, ' ')
      .trim();
    if (!cleanName) continue;
    const id = String(entry._userId || entry.id || cleanName);
    options.push({
      id,
      userId: entry._userId,
      coachDocId: entry._coachDocId,
      coachId: (entry as any).coachId,
      name: cleanName,
      email: entry.email || undefined,
      branch: (entry as any).branch || 'SGF Academy',
    });
  }

  return options.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Returns true if the member currently holds an active non-SGF Personal Training package on INZAN.
 */
export function clientHasActiveNonSgfPtPackage(
  client: Client | null | undefined,
  packages: Package[] = []
): boolean {
  if (!client) return false;
  const checkPkg = (name?: string, cat?: string, type?: string) => {
    if (!name && !cat && !type) return false;
    if (isSgfAcademyPackageName(name, cat)) return false;
    if (String(type || '').toLowerCase() === 'private') return true;
    const combined = `${name || ''} ${cat || ''}`;
    return /\bpt\b|personal\s*training|private\s*session/i.test(combined);
  };

  for (const cp of client.packages || []) {
    if (isWrongEntryPackage(cp)) continue;
    const st = String(cp.status || '').toLowerCase();
    if (st !== 'active' && st !== 'hold' && st !== 'frozen') continue;
    const catMatch = packages.find(
      (p) => p.name.trim().toLowerCase() === String(cp.packageName || '').trim().toLowerCase()
    );
    if (
      checkPkg(
        cp.packageName,
        (cp as any).packageCategory || (cp as any).category || catMatch?.category,
        (cp as any).type || catMatch?.type
      )
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true when a member's profile Coach selector on INZAN should show ONLY SGF Academy instructors:
 * - Q-prefixed SGF member IDs (#Q...), OR
 * - Any member holding an SGF package who does NOT also hold an active regular INZAN PT package.
 */
export function shouldRestrictClientCoachToSgf(
  client: Client | null | undefined,
  packages: Package[] = []
): boolean {
  if (!client || !isSgfAcademyClient(client, packages)) return false;
  const memberId = String(client.memberId || '').trim().toUpperCase();
  const prefix = String(client.memberCodePrefix || '').trim().toUpperCase();
  if (prefix === 'Q' || /^Q\d+/i.test(memberId)) return true;
  return !clientHasActiveNonSgfPtPackage(client, packages);
}

/**
 * Finds an existing non-archived User for a coach before ever creating a new account.
 * Checks `email`, `recoveryEmail`, `emailAliases`, normalized `phone` AND `secondaryPhone`, and exact `name`.
 */
export function findMatchingExistingCoachUser(
  users: User[],
  coachName: string,
  coachEmail?: string,
  coachPhone?: string,
  coachSecondaryPhone?: string
): User | undefined {
  const targetEmail = String(coachEmail || '').trim().toLowerCase();
  const targetName = String(coachName || '').trim().toLowerCase();
  const candidatePhones = [coachPhone, coachSecondaryPhone]
    .map((p) => normalizePhoneComparable(p))
    .filter(Boolean);

  const activeNonClientUsers = (users || []).filter(
    (u) =>
      u &&
      u.status !== 'nonworking' &&
      !u.archivedAt &&
      String(u.role || '').toLowerCase() !== 'client' &&
      !isSyntheticCoachPlaceholderEmail(u.email)
  );

  if (targetEmail && !isSyntheticCoachPlaceholderEmail(targetEmail)) {
    const byEmail = activeNonClientUsers.find((u) => collectAllEmailsLower(u).includes(targetEmail));
    if (byEmail) return byEmail;
  }

  if (candidatePhones.length > 0) {
    const byPhone = activeNonClientUsers.find((u) => {
      const uPhones = [u.phone, u.secondaryPhone]
        .map((p) => normalizePhoneComparable(p))
        .filter(Boolean);
      return candidatePhones.some((cp) => uPhones.includes(cp));
    });
    if (byPhone) return byPhone;
  }

  if (targetName) {
    const byExactName = activeNonClientUsers.find(
      (u) => isCoachRoleUser(u) && String(u.name || '').trim().toLowerCase() === targetName
    );
    if (byExactName) return byExactName;
  }

  return undefined;
}

export type DuplicateMatchReason =
  | 'email'
  | 'email_alias'
  | 'phone'
  | 'secondary_phone'
  | 'exact_name'
  | 'prefix_name';

export interface CoachStaffDuplicateInput {
  name?: string;
  email?: string;
  phone?: string;
  secondaryPhone?: string;
  role?: string;
  excludeUserId?: string;
  excludeCoachDocId?: string;
  isInzan?: boolean;
}

export interface CoachStaffDuplicateMatch {
  matchType: 'exact' | 'similar';
  reasons: DuplicateMatchReason[];
  user?: User;
  coach?: Coach;
  userId?: string;
  coachDocId?: string;
  displayName: string;
  coachId?: string;
  staffId?: string;
  email?: string;
  phone?: string;
  secondaryPhone?: string;
  isFitnessManager: boolean;
  assignedMembersCount: number;
  suggestedSecondPhone?: string;
}

function countAssignedClientsForCandidate(
  clients: Client[],
  candidate: {
    userId?: string;
    coachDocId?: string;
    coachId?: string;
    names: string[];
  }
): number {
  if (!clients || clients.length === 0) return 0;
  const ids = new Set(
    [candidate.userId, candidate.coachDocId, candidate.coachId]
      .filter(Boolean)
      .map((v) => String(v).trim())
  );
  const lowerNames = new Set(
    candidate.names.map((n) => String(n || '').trim().toLowerCase()).filter(Boolean)
  );

  let count = 0;
  for (const cl of clients) {
    if (!cl || cl.isDeleted) continue;
    const cAny = cl as any;
    const clIds = [
      cl.assignedCoachId,
      cAny.assignedCoachDocId,
      cAny.assignedCoachCustomId,
      cAny.staffAssignments?.coach?.uid,
      cAny.staffAssignments?.coach?.staffId,
      cAny.staffAssignments?.coach?.docId,
    ]
      .filter(Boolean)
      .map((v) => String(v).trim());

    if (clIds.some((id) => ids.has(id))) {
      count += 1;
      continue;
    }

    const clNames = [
      cl.assignedCoachName,
      cAny.trainerName,
      cAny.coach,
      cAny.staffAssignments?.coach?.name,
      cAny.staffAssignments?.coach?.staffName,
    ]
      .filter(Boolean)
      .map((n) => String(n).trim().toLowerCase());

    if (clNames.some((n) => lowerNames.has(n))) {
      count += 1;
    }
  }
  return count;
}

/**
 * Live "Dad-Proof" duplicate & overlapping-name detector for Staff Accounts (+ Invite) and Coaches (+ Add Coach).
 * Checks normalized `phone` & `secondaryPhone` (via `normalizeEgyptPhone` / core Egyptian digits),
 * `email` & `emailAliases`, and exact or prefix name overlap (e.g. "Ahmed" vs "Ahmed Tarek").
 */
export function detectCoachStaffDuplicate(
  input: CoachStaffDuplicateInput,
  users: User[] = [],
  coaches: Coach[] = [],
  clients: Client[] = []
): CoachStaffDuplicateMatch[] {
  const cleanName = String(input.name || '').trim();
  const cleanEmail = String(input.email || '').trim().toLowerCase();
  const normInputPhone1 = input.phone ? normalizePhoneComparable(normalizeEgyptPhone(input.phone)) : '';
  const normInputPhone2 = input.secondaryPhone ? normalizePhoneComparable(normalizeEgyptPhone(input.secondaryPhone)) : '';
  const inputPhones = [normInputPhone1, normInputPhone2].filter(Boolean);

  if (!cleanName && !cleanEmail && inputPhones.length === 0) {
    return [];
  }

  const isInzan = input.isInzan !== false;
  const unifiedCoaches = buildUnifiedCoachRoster(coaches, users, isInzan);
  const coveredUserIds = new Set<string>();

  interface CandidateEntity {
    user?: User;
    coach?: Coach;
    userId?: string;
    coachDocId?: string;
    displayName: string;
    allNames: string[];
    coachId?: string;
    staffId?: string;
    email?: string;
    aliases: string[];
    phone?: string;
    secondaryPhone?: string;
    isCoachLike: boolean;
    isFitnessManager: boolean;
  }

  const candidates: CandidateEntity[] = [];

  for (const uc of unifiedCoaches) {
    if (input.excludeCoachDocId && uc.id === input.excludeCoachDocId && !uc._virtualFromUser) continue;
    if (input.excludeUserId && uc.userId === input.excludeUserId) continue;
    if (uc.userId) coveredUserIds.add(uc.userId);

    const linked = uc.linkedUser;
    const rawCoach = coaches.find((c) => c.id === uc.id);
    const allNames = Array.from(
      new Set([uc.name, linked?.name, rawCoach?.name].map((n) => String(n || '').trim()).filter(Boolean))
    );
    candidates.push({
      user: linked,
      coach: uc._virtualFromUser ? undefined : rawCoach || uc,
      userId: uc.userId,
      coachDocId: uc._virtualFromUser ? undefined : uc.id,
      displayName: uc.name,
      allNames,
      coachId: uc.coachId,
      staffId: linked?.staffId,
      email: uc.email || linked?.email,
      aliases: Array.from(
        new Set(
          [
            ...(Array.isArray(uc.emailAliases) ? uc.emailAliases : []),
            ...(Array.isArray(linked?.emailAliases) ? linked!.emailAliases! : []),
            linked?.recoveryEmail,
          ]
            .map((e) => String(e || '').trim().toLowerCase())
            .filter(Boolean)
        )
      ),
      phone: uc.phone,
      secondaryPhone: uc.secondaryPhone,
      isCoachLike: true,
      isFitnessManager: Boolean(uc.isFitnessManager),
    });
  }

  for (const u of users || []) {
    if (!u || coveredUserIds.has(u.id)) continue;
    if (input.excludeUserId && u.id === input.excludeUserId) continue;
    if (String(u.role || '').toLowerCase() === 'client') continue;
    if (u.status === 'nonworking' || u.archivedAt) continue;
    if (isInzan && isSyntheticCoachPlaceholderEmail(u.email)) continue;

    const phones = mergeDistinctPhones(u.phone, u.secondaryPhone);
    candidates.push({
      user: u,
      userId: u.id,
      coachDocId: u.coachDocId,
      displayName: String(u.name || u.email || '').trim(),
      allNames: [String(u.name || '').trim()].filter(Boolean),
      coachId: u.coachId,
      staffId: u.staffId,
      email: u.email,
      aliases: Array.from(
        new Set(
          [...(Array.isArray(u.emailAliases) ? u.emailAliases : []), u.recoveryEmail]
            .map((e) => String(e || '').trim().toLowerCase())
            .filter(Boolean)
        )
      ),
      phone: phones.phone,
      secondaryPhone: phones.secondaryPhone,
      isCoachLike: isCoachRoleUser(u),
      isFitnessManager: Boolean(u.isFitnessManager || u.role === 'fitness_manager'),
    });
  }

  const inputIsCoachContext =
    !input.role || isExplicitCoachOrFitnessManagerRole(input.role) || input.role === 'instructor';

  const matches: CoachStaffDuplicateMatch[] = [];

  for (const cand of candidates) {
    const reasons: DuplicateMatchReason[] = [];
    const candPrimaryEmail = String(cand.email || '').trim().toLowerCase();

    if (cleanEmail) {
      if (candPrimaryEmail && candPrimaryEmail === cleanEmail) {
        reasons.push('email');
      } else if (cand.aliases.includes(cleanEmail)) {
        reasons.push('email_alias');
      }
    }

    const candPhone1 = cand.phone ? normalizePhoneComparable(normalizeEgyptPhone(cand.phone)) : '';
    const candPhone2 = cand.secondaryPhone ? normalizePhoneComparable(normalizeEgyptPhone(cand.secondaryPhone)) : '';

    if (inputPhones.length > 0) {
      if (candPhone1 && inputPhones.includes(candPhone1)) {
        reasons.push('phone');
      }
      if (candPhone2 && inputPhones.includes(candPhone2)) {
        reasons.push('secondary_phone');
      }
    }

    if (cleanName) {
      const exactHit = cand.allNames.some((cn) => namesArePrefixOverlap(cleanName, cn) === 'exact');
      if (exactHit) {
        reasons.push('exact_name');
      } else if (cand.isCoachLike || inputIsCoachContext) {
        const prefixHit = namesArePrefixOverlap(cleanName, cand.displayName) === 'prefix';
        if (prefixHit) {
          reasons.push('prefix_name');
        }
      }
    }

    if (reasons.length === 0) continue;

    const isExact = reasons.some((r) => r !== 'prefix_name');
    const rawNewPhone = [input.phone, input.secondaryPhone]
      .map((p) => String(p || '').trim())
      .find((p) => {
        const norm = p ? normalizePhoneComparable(normalizeEgyptPhone(p)) : '';
        return Boolean(norm) && norm !== candPhone1 && norm !== candPhone2;
      });

    matches.push({
      matchType: isExact ? 'exact' : 'similar',
      reasons,
      user: cand.user,
      coach: cand.coach,
      userId: cand.userId,
      coachDocId: cand.coachDocId,
      displayName: cand.displayName,
      coachId: cand.coachId,
      staffId: cand.staffId,
      email: cand.email,
      phone: cand.phone,
      secondaryPhone: cand.secondaryPhone,
      isFitnessManager: cand.isFitnessManager,
      assignedMembersCount: countAssignedClientsForCandidate(clients, {
        userId: cand.userId,
        coachDocId: cand.coachDocId,
        coachId: cand.coachId,
        names: cand.allNames,
      }),
      ...(rawNewPhone ? { suggestedSecondPhone: rawNewPhone } : {}),
    });
  }

  return matches.sort((a, b) => {
    if (a.matchType !== b.matchType) return a.matchType === 'exact' ? -1 : 1;
    if (b.assignedMembersCount !== a.assignedMembersCount) {
      return b.assignedMembersCount - a.assignedMembersCount;
    }
    return a.displayName.localeCompare(b.displayName);
  });
}
