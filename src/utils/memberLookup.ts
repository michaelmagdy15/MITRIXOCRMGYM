import { convertArabicNumerals } from './phoneUtils';

export const PRIMARY_CHECKIN_MATCH_SCORE = 1050;

function cleanComparableCode(raw: unknown): string {
  if (raw === null || raw === undefined || typeof raw === 'object') return '';
  const cleaned = convertArabicNumerals(String(raw)).replace(/^#/, '').toLowerCase().trim();
  if (!cleaned || cleaned === 'null' || cleaned === 'undefined' || cleaned === '{}' || cleaned.includes('[object object]')) {
    return '';
  }
  return cleaned.replace(/\s|-/g, '');
}

/**
 * Returns true when `rawCandidate` matches a member's legacy RedGITS/card ID while the member
 * actually holds a different primary `memberId` (e.g. Sayed O451 having legacy `redgitsId: "4705"`).
 */
export function isLegacyAliasOfDifferentMemberId(client: any, rawCandidate: unknown): boolean {
  if (!client || typeof client !== 'object') return false;
  const mid = cleanComparableCode(client.memberId);
  const val = cleanComparableCode(rawCandidate);
  if (!mid || !val || val === mid) return false;
  const rg = cleanComparableCode(client.redgitsId);
  const cid = cleanComparableCode(client.cardId);
  return Boolean((rg && val === rg) || (cid && val === cid));
}

function getStatusTieBreakerRank(client: any): number {
  const s = String(client?.status || '').toLowerCase().trim();
  if (s === 'active') return 3;
  if (s === 'hold' || s === 'frozen') return 2;
  if (s === 'expired') return 1;
  return 0;
}

/**
 * Scores an exact member identifier lookup for check-in / exact lookup flows so primary `memberId`
 * always outranks legacy `redgitsId`, `cardId`, `memberCode`, or `secondaryBarcodes`.
 */
export function scoreClientExactIdentifierMatch(
  client: any,
  rawToken: string
): { score: number; matchKind: string } {
  if (!client || typeof client !== 'object') return { score: 0, matchKind: '' };
  if (client.isDeleted || client.mergedInto) return { score: 0, matchKind: '' };
  if (String(client.status || '').toLowerCase().trim() === 'merged') {
    return { score: 0, matchKind: '' };
  }

  const raw = convertArabicNumerals(String(rawToken || '')).trim();
  if (!raw) return { score: 0, matchKind: '' };

  const tokenLower = raw.replace(/^#/, '').toLowerCase().trim();
  if (!tokenLower) return { score: 0, matchKind: '' };

  const tokenCompact = tokenLower.replace(/\s|-/g, '');
  const tokenDigits = tokenCompact.replace(/\D/g, '');
  const tokenHasLetters = /[a-z]/i.test(raw);
  const clientIdStr = String(client.id || '');

  const eq = (val: unknown): boolean => {
    if (val === null || val === undefined || typeof val === 'object') return false;
    const s = convertArabicNumerals(String(val)).replace(/^#/, '').toLowerCase().trim();
    if (!s || s === 'null' || s === 'undefined' || s === '{}' || s.includes('[object object]')) {
      return false;
    }
    return s === tokenLower || s.replace(/\s|-/g, '') === tokenCompact;
  };

  const phoneMatches = (val: unknown): boolean => {
    if (!val || typeof val === 'object') return false;
    const rawPhone = convertArabicNumerals(String(val)).trim();
    if (!rawPhone) return false;
    if (rawPhone === raw) return true;
    if (!tokenHasLetters && tokenDigits.length >= 10) {
      const valDigits = rawPhone.replace(/\D/g, '');
      return valDigits.length >= 10 && valDigits.slice(-10) === tokenDigits.slice(-10);
    }
    return false;
  };

  let bestScore = 0;
  let bestKind = '';
  const consider = (score: number, matchKind: string) => {
    if (score > bestScore) {
      bestScore = score;
      bestKind = matchKind;
    }
  };

  if (clientIdStr && clientIdStr === raw && !/^\d+$/.test(raw)) {
    consider(1250, 'doc_id');
  }
  if (eq(client.memberId)) {
    consider(1200, 'member_id');
  }
  if (eq(client.barcode) && !isLegacyAliasOfDifferentMemberId(client, client.barcode)) {
    consider(1120, 'barcode');
  }
  if (client.guestSerial && String(client.guestSerial).trim() === raw) {
    consider(1100, 'guest_serial');
  }
  if (eq(client.accountNumber) || eq(client.leadId)) {
    consider(1060, 'account_or_lead_id');
  }
  if (eq(client.memberCode) && !isLegacyAliasOfDifferentMemberId(client, client.memberCode)) {
    consider(1020, 'member_code');
  }
  if (
    Array.isArray(client.packages) &&
    client.packages.some((p: any) => eq(p?.barcode) && !isLegacyAliasOfDifferentMemberId(client, p?.barcode))
  ) {
    consider(980, 'package_barcode');
  }
  if (
    Array.isArray(client.secondaryBarcodes) &&
    client.secondaryBarcodes.some((b: any) => eq(b) && !isLegacyAliasOfDifferentMemberId(client, b))
  ) {
    consider(950, 'secondary_barcode');
  }
  if (phoneMatches(client.phone) || phoneMatches(client.normalizedPhone) || phoneMatches(client.normalized_phone)) {
    consider(850, 'phone');
  }
  if (
    eq(client.redgitsId) ||
    eq(client.cardId) ||
    eq(client.memberCode) ||
    eq(client.barcode) ||
    (Array.isArray(client.secondaryBarcodes) && client.secondaryBarcodes.some(eq)) ||
    (Array.isArray(client.packages) && client.packages.some((p: any) => eq(p?.barcode))) ||
    (clientIdStr && clientIdStr === raw)
  ) {
    consider(700, 'legacy_id');
  }

  return { score: bestScore, matchKind: bestKind };
}

/**
 * Resolves the highest-priority client match for a scanned/typed check-in token.
 * Primary IDs (doc_id / memberId / barcode / guestSerial / account or lead ID) always beat
 * legacy RedGITS row IDs and secondary barcodes.
 */
export function resolveClientForCheckIn<T extends Record<string, any>>(
  clients: T[],
  rawToken: string
): { client: T; score: number; matchKind: string } | null {
  if (!Array.isArray(clients) || clients.length === 0) return null;

  let best: { client: T; score: number; matchKind: string; statusRank: number } | null = null;
  for (const client of clients) {
    const { score, matchKind } = scoreClientExactIdentifierMatch(client, rawToken);
    if (score <= 0) continue;
    const statusRank = getStatusTieBreakerRank(client);
    if (
      !best ||
      score > best.score ||
      (score === best.score && statusRank > best.statusRank)
    ) {
      best = { client, score, matchKind, statusRank };
    }
  }

  return best ? { client: best.client, score: best.score, matchKind: best.matchKind } : null;
}

/**
 * Resolves a single canonical member to open directly when pressing Enter in search.
 * Evaluates primary `memberId` strictly before barcodes, secondary barcodes, or legacy
 * `redgitsId`/`leadId` fields so an active primary ID (e.g. `#821`) is never blocked by
 * another member's legacy `redgitsId: "821"`.
 */
export function resolveExactSearchClient<T extends Record<string, any>>(
  clients: T[],
  rawQuery: string
): T | null {
  if (!Array.isArray(clients) || clients.length === 0) return null;
  const raw = convertArabicNumerals(String(rawQuery || '')).trim();
  if (!raw) return null;

  const tokenLower = raw.replace(/^#/, '').toLowerCase().trim();
  if (!tokenLower) return null;
  const tokenCompact = tokenLower.replace(/\s|-/g, '');

  const normEq = (val: unknown): boolean => {
    const code = cleanComparableCode(val);
    if (!code) return false;
    return code === tokenCompact;
  };

  const activeEligible = clients.filter((c) => {
    if (!c || typeof c !== 'object') return false;
    if (c.isDeleted || c.mergedInto) return false;
    return String(c.status || '').toLowerCase().trim() !== 'merged';
  });

  if (activeEligible.length === 0) return null;

  const pickSingleFromTier = (matches: T[]): T | null => {
    if (matches.length === 0) return null;
    if (matches.length === 1) return matches[0]!;
    const activeOnly = matches.filter((c) => String(c.status || '').toLowerCase().trim() === 'active');
    if (activeOnly.length === 1) return activeOnly[0]!;
    const activeOrHold = matches.filter((c) => {
      const s = String(c.status || '').toLowerCase().trim();
      return s === 'active' || s === 'hold' || s === 'frozen';
    });
    if (activeOrHold.length === 1) return activeOrHold[0]!;
    return null;
  };

  // Tier 1: Exact primary memberId
  const tier1 = activeEligible.filter((c) => normEq(c.memberId));
  if (tier1.length > 0) return pickSingleFromTier(tier1);

  // Tier 2: Exact primary barcode / non-legacy memberCode
  const tier2 = activeEligible.filter(
    (c) =>
      (normEq(c.barcode) && !isLegacyAliasOfDifferentMemberId(c, c.barcode)) ||
      (normEq(c.memberCode) && !isLegacyAliasOfDifferentMemberId(c, c.memberCode))
  );
  if (tier2.length > 0) return pickSingleFromTier(tier2);

  // Tier 3: accountNumber, non-legacy secondaryBarcodes, package barcodes, guestSerial
  const tier3 = activeEligible.filter(
    (c) =>
      normEq(c.accountNumber) ||
      normEq(c.guestSerial) ||
      (Array.isArray(c.secondaryBarcodes) &&
        c.secondaryBarcodes.some((b: any) => normEq(b) && !isLegacyAliasOfDifferentMemberId(c, b))) ||
      (Array.isArray(c.packages) &&
        c.packages.some((p: any) => normEq(p?.barcode) && !isLegacyAliasOfDifferentMemberId(c, p?.barcode)))
  );
  if (tier3.length > 0) return pickSingleFromTier(tier3);

  // Tier 4: Legacy leadId / redgitsId / cardId / legacy alias fallbacks
  const tier4 = activeEligible.filter(
    (c) =>
      normEq(c.leadId) ||
      normEq(c.redgitsId) ||
      normEq(c.cardId) ||
      normEq(c.barcode) ||
      normEq(c.memberCode) ||
      (Array.isArray(c.secondaryBarcodes) && c.secondaryBarcodes.some(normEq)) ||
      (Array.isArray(c.packages) && c.packages.some((p: any) => normEq(p?.barcode)))
  );
  if (tier4.length > 0) return pickSingleFromTier(tier4);

  return null;
}
