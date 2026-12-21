export interface CoachAssignmentInput {
  memberId?: string;
  name: string;
  phone?: string;
  coachName: string;
  coachUserId: string;
  coachDocId?: string;
  coachCustomId?: string;
  source?: string;
}

export interface MatchableCoachClient {
  id: string;
  data: Record<string, unknown>;
}

export function normalizeMemberCodeForMatch(raw?: unknown): string {
  return String(raw || '')
    .trim()
    .replace(/^#/, '')
    .replace(/\s+/g, '')
    .toUpperCase();
}

export function normalizePhoneDigitsForMatch(raw?: unknown): string {
  const digits = String(raw || '').replace(/\D+/g, '');
  if (!digits) return '';
  // Egyptian mobile numbers: 201xxxxxxxxx / 01xxxxxxxxx / 1xxxxxxxxx -> last 10 digits starting with 1
  if (digits.length >= 10) {
    const tail10 = digits.slice(-10);
    if (tail10.startsWith('1') && digits.length <= 13 && (digits.startsWith('20') || digits.startsWith('0') || digits.length === 10)) {
      return tail10;
    }
  }
  if (digits.length > 9) {
    return digits.slice(-9);
  }
  return digits;
}

export function normalizeNameForMatch(raw?: unknown): string {
  return String(raw || '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[^a-z0-9\u0600-\u06ff\s]+/gi, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function getNameTokens(raw?: unknown): string[] {
  return normalizeNameForMatch(raw)
    .split(' ')
    .filter((t) => t.length >= 2);
}

function clientPriorityScore(c: MatchableCoachClient): number {
  const d = c.data || {};
  if (d.isDeleted === true) return -100;
  const status = String(d.status || '').trim().toLowerCase();
  if (status === 'merged') return -90;
  if (status === 'active' || status === 'nearly expired' || status === 'nearly_expired') return 30;
  if (status === 'hold' || status === 'frozen') return 20;
  if (status === 'expired') return 15;
  if (status === 'lead') return 5;
  return 10;
}

function nameOverlapScore(targetName: string, clientName: string): number {
  const tNorm = normalizeNameForMatch(targetName);
  const cNorm = normalizeNameForMatch(clientName);
  if (!tNorm || !cNorm) return 0;
  if (tNorm === cNorm) return 100;
  if (cNorm.startsWith(tNorm) || tNorm.startsWith(cNorm)) return 75;
  const tTokens = getNameTokens(targetName);
  const cTokens = getNameTokens(clientName);
  if (tTokens.length === 0 || cTokens.length === 0) return 0;
  let score = 0;
  if (tTokens[0] === cTokens[0]) score += 40;
  const cSet = new Set(cTokens);
  let hits = 0;
  for (const tok of tTokens) {
    if (cSet.has(tok)) hits += 1;
  }
  score += Math.round((hits / Math.max(tTokens.length, 1)) * 40);
  return score;
}

function pickBestCandidate(
  candidates: MatchableCoachClient[],
  targetName: string,
  requireNameOverlap: boolean
): MatchableCoachClient | null {
  const eligible = candidates.filter((c) => clientPriorityScore(c) > -50);
  if (eligible.length === 0) return null;

  const scored = eligible.map((c) => ({
    client: c,
    overlap: nameOverlapScore(targetName, String(c.data?.name || '')),
    prio: clientPriorityScore(c),
  }));

  scored.sort((a, b) => {
    if (b.overlap !== a.overlap) return b.overlap - a.overlap;
    if (b.prio !== a.prio) return b.prio - a.prio;
    return String(a.client.id).localeCompare(String(b.client.id));
  });

  if (requireNameOverlap && eligible.length > 1 && scored[0]!.overlap === 0) {
    return null;
  }
  return scored[0]!.client;
}

export interface ClientMatchResult {
  client: MatchableCoachClient | null;
  matchedBy: 'memberId' | 'barcode' | 'phone+name' | 'phone' | 'name' | null;
}

export function matchClientForCoachAssignment(
  item: CoachAssignmentInput,
  clients: MatchableCoachClient[]
): ClientMatchResult {
  const liveClients = clients.filter((c) => clientPriorityScore(c) > -50);
  const code = normalizeMemberCodeForMatch(item.memberId);

  // 1. Exact memberId or barcode match
  if (code) {
    const idHits = liveClients.filter(
      (c) => normalizeMemberCodeForMatch(c.data?.memberId) === code
    );
    if (idHits.length > 0) {
      const picked = pickBestCandidate(idHits, item.name, false);
      if (picked) return { client: picked, matchedBy: 'memberId' };
    }

    const bcHits = liveClients.filter((c) => {
      if (normalizeMemberCodeForMatch(c.data?.barcode) === code) return true;
      const sec = c.data?.secondaryBarcodes;
      return Array.isArray(sec) && sec.some((b) => normalizeMemberCodeForMatch(b) === code);
    });
    if (bcHits.length > 0) {
      const picked = pickBestCandidate(bcHits, item.name, false);
      if (picked) return { client: picked, matchedBy: 'barcode' };
    }
  }

  // 2. Normalized phone match (with sibling/family disambiguation by name)
  const phoneKey = normalizePhoneDigitsForMatch(item.phone);
  if (phoneKey) {
    const phoneHits = liveClients.filter((c) => {
      const p1 = normalizePhoneDigitsForMatch(c.data?.phone);
      const p2 = normalizePhoneDigitsForMatch(c.data?.backupPhone);
      const p3 = normalizePhoneDigitsForMatch(c.data?.normalized_phone);
      return p1 === phoneKey || p2 === phoneKey || p3 === phoneKey;
    });
    if (phoneHits.length === 1) {
      const overlap = nameOverlapScore(item.name, String(phoneHits[0]!.data?.name || ''));
      // Allow single phone hit unless it is clearly a completely different sibling with an explicit mismatching memberId
      const clientCode = normalizeMemberCodeForMatch(phoneHits[0]!.data?.memberId);
      const clearlyDifferentFamilyMember = Boolean(code && clientCode && code !== clientCode && overlap < 20);
      if (!clearlyDifferentFamilyMember) {
        return { client: phoneHits[0]!, matchedBy: overlap >= 40 ? 'phone+name' : 'phone' };
      }
    } else if (phoneHits.length > 1) {
      const picked = pickBestCandidate(phoneHits, item.name, true);
      if (picked) return { client: picked, matchedBy: 'phone+name' };
    }
  }

  // 3. Exact normalized full name match
  const normName = normalizeNameForMatch(item.name);
  if (normName && normName.includes(' ')) {
    const nameHits = liveClients.filter(
      (c) => normalizeNameForMatch(c.data?.name) === normName
    );
    if (nameHits.length > 0) {
      const picked = pickBestCandidate(nameHits, item.name, false);
      if (picked) return { client: picked, matchedBy: 'name' };
    }
  }

  return { client: null, matchedBy: null };
}

export function buildCoachAssignmentPatch(
  existingData: Record<string, unknown>,
  coach: Pick<CoachAssignmentInput, 'coachName' | 'coachUserId' | 'coachDocId' | 'coachCustomId'>
): {
  changed: boolean;
  previousCoachName: string;
  nextData: Record<string, unknown>;
} {
  const prevId = String(existingData.assignedCoachId || '').trim();
  const prevName = String(existingData.assignedCoachName || '').trim();
  const prevDocId = String(existingData.assignedCoachDocId || '').trim();
  const prevCustomId = String(existingData.assignedCoachCustomId || '').trim();

  const nextId = coach.coachUserId.trim();
  const nextName = coach.coachName.trim();
  const nextDocId = (coach.coachDocId || '').trim();
  const nextCustomId = (coach.coachCustomId || '').trim();

  let packagesChanged = false;
  const rawPackages = existingData.packages;
  const updatedPackages = Array.isArray(rawPackages)
    ? rawPackages.map((pkg) => {
        if (!pkg || typeof pkg !== 'object') return pkg;
        const p = pkg as Record<string, unknown>;
        const statusLow = String(p.status || '').trim().toLowerCase();
        const isActive = statusLow === 'active' || statusLow === 'nearly expired' || statusLow === 'nearly_expired' || statusLow === 'hold';
        const isWrong = p.isWrongEntry === true || p.wrongEntry === true || statusLow === 'wrong entry';
        const typeLow = String(p.type || '').trim().toLowerCase();
        const hierLow = String(p.hierarchy || p.hierarchyType || '').trim().toLowerCase();
        const label = `${String(p.category || p.packageCategory || '')} ${String(p.packageName || p.name || '')}`;
        const isPt =
          typeLow === 'private' ||
          hierLow === 'secondary' ||
          /\b(pt|private|trainer|partner\s*pt|group\s*pt)\b/i.test(label);

        if (isActive && !isWrong && isPt) {
          if (
            String(p.coachId || '').trim() !== nextId ||
            String(p.coachName || '').trim() !== nextName ||
            String(p.trainerId || '').trim() !== nextId ||
            String(p.trainerName || '').trim() !== nextName
          ) {
            packagesChanged = true;
            return {
              ...p,
              coachId: nextId,
              coachName: nextName,
              trainerId: nextId,
              trainerName: nextName,
            };
          }
        }
        return pkg;
      })
    : rawPackages;

  const existingStaffAssign =
    existingData.staffAssignments && typeof existingData.staffAssignments === 'object'
      ? (existingData.staffAssignments as Record<string, unknown>)
      : {};

  const topLevelChanged =
    prevId !== nextId ||
    prevName !== nextName ||
    String(existingData.trainerName || '').trim() !== nextName ||
    String(existingData.coach || '').trim() !== nextName ||
    (nextDocId && prevDocId !== nextDocId) ||
    (nextCustomId && prevCustomId !== nextCustomId);

  const changed = Boolean(topLevelChanged || packagesChanged);
  if (!changed) {
    return {
      changed: false,
      previousCoachName: prevName,
      nextData: existingData,
    };
  }

  const nextData: Record<string, unknown> = {
    ...existingData,
    assignedCoachId: nextId,
    assignedCoachName: nextName,
    trainerName: nextName,
    coach: nextName,
    ...(nextDocId ? { assignedCoachDocId: nextDocId } : {}),
    ...(nextCustomId ? { assignedCoachCustomId: nextCustomId } : {}),
    staffAssignments: {
      ...existingStaffAssign,
      coach: {
        uid: nextId,
        staffId: nextId,
        ...(nextDocId ? { docId: nextDocId } : {}),
        ...(nextCustomId ? { customId: nextCustomId } : {}),
        name: nextName,
        staffName: nextName,
      },
    },
    ...(packagesChanged ? { packages: updatedPackages } : {}),
  };

  return {
    changed: true,
    previousCoachName: prevName,
    nextData,
  };
}
