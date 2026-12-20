import type { Coach, User } from '../types';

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
