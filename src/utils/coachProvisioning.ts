import type { Coach } from '../types';
import { isSyntheticCoachPlaceholderEmail } from './coachDirectory';

function normText(v?: unknown): string {
  return String(v ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function isCoachLikeRole(role?: unknown): boolean {
  const r = String(role || '').trim().toLowerCase();
  return r === 'coach' || r === 'trainer' || r === 'fitness_manager';
}

export function computeNextCoachId(
  existingIds: Array<string | undefined | null>,
  counterLastId?: number
): string {
  let maxNum = Number.isFinite(counterLastId) ? Math.max(0, Math.floor(counterLastId as number)) : 0;
  for (const raw of existingIds || []) {
    const match = String(raw || '').trim().match(/^COACH-(\d+)$/i);
    if (!match || !match[1]) continue;
    const n = parseInt(match[1], 10);
    if (Number.isFinite(n) && n > maxNum) {
      maxNum = n;
    }
  }
  return `COACH-${String(maxNum + 1).padStart(3, '0')}`;
}

export function buildCanonicalCoachEmail(
  coachName: string,
  coachId: string,
  tenantId: string,
  existingEmails: Array<string | undefined | null> = []
): string {
  const existingSet = new Set(
    (existingEmails || [])
      .map((e) => String(e || '').trim().toLowerCase())
      .filter(Boolean)
  );
  const words = String(coachName || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const coachNum = String(coachId || '').split('-')[1] || '001';

  if (String(tenantId || '').trim().toLowerCase() === 'inzanathletics') {
    const base =
      words.length === 0
        ? 'coach'
        : words.length === 1
        ? words[0]
        : `${words[0]}.${words[words.length - 1]}`;
    const primary = `${base}@inzan.com`;
    if (!existingSet.has(primary)) return primary;
    const numbered = `${base}.${coachNum}@inzan.com`;
    if (!existingSet.has(numbered)) return numbered;
    let suffix = 2;
    while (existingSet.has(`${base}.${coachNum}.${suffix}@inzan.com`)) {
      suffix += 1;
    }
    return `${base}.${coachNum}.${suffix}@inzan.com`;
  }

  const prefix = String(tenantId || '').trim() || 'mitrixogymcrm';
  const firstWord = words[0] || 'coach';
  return `${prefix}-coach-${firstWord}-${coachNum}@mitrixogymcrm-coach.local`;
}

export function isPlaceholderCoachUserId(userId?: string | null): boolean {
  const clean = String(userId || '').trim().toLowerCase();
  if (!clean) return true;
  return clean.startsWith('coach-') || clean.startsWith('redgits-staff-');
}

export interface MissingCoachAccount {
  coachName: string;
  memberCount: number;
  existingCoachDoc?: Coach;
  suggestedEmail: string;
  reason: 'no_coach_record' | 'no_portal_login';
}

export function detectMissingCoachAccounts(
  assignments: Array<{ coachName: string; coachUserId?: string }>,
  coaches: Coach[],
  users: Array<{ id: string; name?: string; email?: string; role?: string; coachId?: string; status?: string }>,
  tenantId: string
): MissingCoachAccount[] {
  const isInzan = String(tenantId || '').trim().toLowerCase() === 'inzanathletics';
  const groups = new Map<string, { coachName: string; count: number; sampleUserIds: Set<string> }>();

  for (const item of assignments || []) {
    const rawName = String(item?.coachName || '').trim();
    if (!rawName) continue;
    const key = normText(rawName);
    const prev = groups.get(key);
    if (prev) {
      prev.count += 1;
      if (item.coachUserId) prev.sampleUserIds.add(String(item.coachUserId).trim());
    } else {
      const sampleUserIds = new Set<string>();
      if (item.coachUserId) sampleUserIds.add(String(item.coachUserId).trim());
      groups.set(key, { coachName: rawName, count: 1, sampleUserIds });
    }
  }

  const allExistingCoachIds = [
    ...(coaches || []).map((c) => c.coachId),
    ...(users || []).map((u) => u.coachId),
  ];
  const usedEmails = (users || [])
    .map((u) => String(u.email || '').trim().toLowerCase())
    .filter(Boolean);

  const missing: MissingCoachAccount[] = [];
  const generatedIds: string[] = [];

  const isProvisionedUser = (u?: { id: string; email?: string }): boolean => {
    if (!u) return false;
    if (isPlaceholderCoachUserId(u.id)) return false;
    if (isInzan && isSyntheticCoachPlaceholderEmail(u.email)) return false;
    return true;
  };

  for (const [key, group] of groups.entries()) {
    const matchingCoachDoc = (coaches || []).find((c) => normText(c.name) === key);

    let matchedUser =
      (users || []).find((u) => group.sampleUserIds.has(u.id) && isProvisionedUser(u)) ||
      (matchingCoachDoc?.userId
        ? (users || []).find((u) => u.id === matchingCoachDoc.userId && isProvisionedUser(u))
        : undefined) ||
      (users || []).find(
        (u) => normText(u.name) === key && isCoachLikeRole(u.role) && isProvisionedUser(u)
      );

    if (matchedUser) {
      continue;
    }

    const nextCoachId = computeNextCoachId([...allExistingCoachIds, ...generatedIds]);
    generatedIds.push(nextCoachId);

    const existingDocEmail = String(matchingCoachDoc?.email || '').trim();
    const usableDocEmail =
      existingDocEmail && !(isInzan && isSyntheticCoachPlaceholderEmail(existingDocEmail))
        ? existingDocEmail
        : '';

    const suggestedEmail =
      usableDocEmail || buildCanonicalCoachEmail(group.coachName, nextCoachId, tenantId, usedEmails);
    usedEmails.push(suggestedEmail.toLowerCase());

    missing.push({
      coachName: matchingCoachDoc?.name || group.coachName,
      memberCount: group.count,
      ...(matchingCoachDoc ? { existingCoachDoc: matchingCoachDoc } : {}),
      suggestedEmail,
      reason: matchingCoachDoc ? 'no_portal_login' : 'no_coach_record',
    });
  }

  return missing.sort((a, b) => b.memberCount - a.memberCount || a.coachName.localeCompare(b.coachName));
}

export function rebindAssignmentsToCoach<
  T extends { coachName: string; coachUserId: string; coachDocId?: string; coachCustomId?: string }
>(
  assignments: T[],
  targetCoachName: string,
  resolved: { coachName: string; coachUserId: string; coachDocId?: string; coachCustomId?: string }
): T[] {
  const targetKey = normText(targetCoachName);
  return (assignments || []).map((item) => {
    if (normText(item.coachName) !== targetKey) return item;
    return {
      ...item,
      coachName: resolved.coachName,
      coachUserId: resolved.coachUserId,
      coachDocId: resolved.coachDocId ?? item.coachDocId ?? '',
      coachCustomId: resolved.coachCustomId ?? item.coachCustomId ?? '',
    };
  });
}
