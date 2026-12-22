import type { Client, Coach, Package, User } from '../types';
import {
  isSgfAcademyClient,
  isSgfAcademyPackageName,
  isSgfOnlyInstructor,
} from './sgfScope';
import { isWrongEntryPackage } from './memberLifecycle';

export function isSyntheticCoachPlaceholderEmail(email?: string): boolean {
  const clean = String(email || '').trim().toLowerCase();
  if (!clean) return false;
  return clean.endsWith('@mitrixogymcrm-coach.local') || clean.includes('@mitrixogymcrm-coach.');
}

export function isCanonicalInzanCoachEmail(email?: string): boolean {
  return String(email || '').trim().toLowerCase().endsWith('@inzan.com');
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

/**
 * Filter assignable coaches from `users` for member/PT assignment dropdowns.
 * On INZAN, once canonical `@inzan.com` coach accounts exist, auto-generated
 * `@mitrixogymcrm-coach.local` and email-less placeholder duplicates are suppressed
 * and entries are deduplicated preferring `@inzan.com`.
 */
export function filterAssignableCoachUsers(users: User[], isInzan: boolean): User[] {
  const activeCoachUsers = (users || []).filter((u) => {
    if (!u || u.status === 'nonworking') return false;
    if (isInzan && isSgfOnlyInstructor(u)) return false;
    return isCoachRoleUser(u);
  });

  if (!isInzan) {
    return [...activeCoachUsers].sort((a, b) =>
      (a.name || a.email || '').localeCompare(b.name || b.email || '')
    );
  }

  const hasCanonicalInzanCoach = activeCoachUsers.some((u) => isCanonicalInzanCoachEmail(u.email));
  const pool = hasCanonicalInzanCoach
    ? activeCoachUsers.filter((u) => {
        if (isSyntheticCoachPlaceholderEmail(u.email)) return false;
        // Drop orphaned email-less placeholders when real @inzan.com accounts exist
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
  branch?: string;
}

/**
 * Build merged coach selector options from `coaches` and `users`.
 * On INZAN, suppresses synthetic `@mitrixogymcrm-coach.local` and email-less duplicate
 * placeholders when canonical `@inzan.com` coaches exist, merging linked `coaches` docs
 * and `users` into one canonical option per coach.
 */
export function buildAvailableCoachesList(
  coaches: Coach[],
  users: User[],
  isInzan: boolean
): AvailableCoachOption[] {
  const filteredUsers = filterAssignableCoachUsers(users, isInzan);
  const filteredUserIds = new Set(filteredUsers.map((u) => u.id));
  const hasCanonicalInzanCoach = isInzan && filteredUsers.some((u) => isCanonicalInzanCoachEmail(u.email));

  const map = new Map<string, AvailableCoachOption>();

  // 1. Seed canonical users first on INZAN (or merge with coaches collection)
  for (const u of filteredUsers) {
    const name = String(u.name || u.email || '').trim();
    if (!name) continue;
    const key = name.toLowerCase();
    map.set(key, {
      id: u.id,
      userId: u.id,
      coachId: u.coachId,
      name,
      email: u.email,
      branch: u.branch,
    });
  }

  for (const c of coaches || []) {
    if (c.active === false) continue;
    if ((c as any).status === 'nonworking') continue;
    if (isInzan && isSgfOnlyInstructor(c)) continue;
    const rawEmail = String(c.email || '').trim();
    if (isInzan && hasCanonicalInzanCoach) {
      if (isSyntheticCoachPlaceholderEmail(rawEmail)) continue;
      if (c.userId && !filteredUserIds.has(c.userId)) continue;
    }
    const name = String(c.name || '').trim();
    if (!name) continue;
    const key = name.toLowerCase();
    const matchedUser =
      (c.userId ? filteredUsers.find((u) => u.id === c.userId) : undefined) ||
      filteredUsers.find(
        (u) =>
          (rawEmail && String(u.email || '').trim().toLowerCase() === rawEmail.toLowerCase()) ||
          String(u.name || '').trim().toLowerCase() === key
      );

    if (matchedUser) {
      const mKey = String(matchedUser.name || name).trim().toLowerCase();
      const prev = map.get(mKey);
      map.set(mKey, {
        id: matchedUser.id,
        userId: matchedUser.id,
        coachDocId: c.id,
        coachId: matchedUser.coachId || c.coachId || prev?.coachId,
        name: String(matchedUser.name || name).trim(),
        email: matchedUser.email || rawEmail || prev?.email,
        branch: (c as any).branch || matchedUser.branch || prev?.branch,
      });
    } else if (!map.has(key)) {
      if (isInzan && hasCanonicalInzanCoach && !isCanonicalInzanCoachEmail(rawEmail)) {
        continue;
      }
      map.set(key, {
        id: c.userId || c.id,
        userId: c.userId,
        coachDocId: c.id,
        coachId: c.coachId,
        name,
        email: rawEmail || undefined,
        branch: (c as any).branch,
      });
    }
  }

  return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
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

export function findMatchingExistingCoachUser(
  users: User[],
  coachName: string,
  coachEmail?: string
): User | undefined {
  const targetEmail = String(coachEmail || '').trim().toLowerCase();
  const targetName = String(coachName || '').trim().toLowerCase();
  const coachUsers = (users || []).filter(
    (u) => u && u.status !== 'nonworking' && !isSyntheticCoachPlaceholderEmail(u.email)
  );
  if (targetEmail) {
    const byEmail = coachUsers.find((u) => String(u.email || '').trim().toLowerCase() === targetEmail);
    if (byEmail) return byEmail;
  }
  if (targetName) {
    return coachUsers.find(
      (u) => isCoachRoleUser(u) && String(u.name || '').trim().toLowerCase() === targetName
    );
  }
  return undefined;
}
