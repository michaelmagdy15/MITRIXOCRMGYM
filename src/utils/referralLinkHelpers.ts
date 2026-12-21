import type { Client } from '../types';
import { normalizeEgyptPhone } from './phoneUtils';

export interface ReferralTargetResolution {
  targetClientId: string | null;
  matchedClient: Client | null;
}

export interface ReferrerResolution {
  referrerClientId: string | null;
  referrerClient: Client | null;
  referrerLabel: string | null;
  referrerMemberId: string | null;
}

export type ReferralStatusLabel = 'Active Member' | 'Expired Member' | 'On Hold' | 'Lead';

export interface ReferralRelationship {
  id: string;
  referrerClientId: string | null;
  referrerName: string;
  referrerMemberId: string | null;
  referrerPhone: string | null;
  referredClientId: string | null;
  referredName: string;
  referredMemberId: string | null;
  referredLeadId: string | null;
  referredPhone: string | null;
  isConverted: boolean;
  statusLabel: ReferralStatusLabel;
  packageName: string | null;
  branch: string;
  notes: string;
  createdAt: string;
  createdBy: string;
}

export interface ReferrerLeaderboardEntry {
  key: string;
  referrerClientId: string | null;
  referrerName: string;
  referrerMemberId: string | null;
  referrerPhone: string | null;
  totalReferred: number;
  convertedCount: number;
  leadCount: number;
  referrals: ReferralRelationship[];
}

function getCleanId(val: unknown): string {
  return String(val ?? '').replace(/^#/, '').trim();
}

function getPreferredPackageName(client: Client): string | null {
  const pkgs = Array.isArray(client.packages) ? client.packages : [];
  const active = pkgs.find((p) => p?.status === 'Active');
  if (active?.packageName) return active.packageName;
  if (client.packageType && client.packageType !== 'Unknown' && client.packageType !== 'None') {
    return client.packageType;
  }
  return pkgs[0]?.packageName || null;
}

function classifyReferredClientStatus(client: Client): {
  isConverted: boolean;
  statusLabel: ReferralStatusLabel;
  packageName: string | null;
} {
  const statusLower = String(client.status || '').trim().toLowerCase();
  const stageLower = String(client.stage || '').trim().toLowerCase();
  const pkgs = Array.isArray(client.packages) ? client.packages : [];
  const packageName = getPreferredPackageName(client);
  const hasRealMemberId = Boolean(getCleanId(client.memberId));
  const isConverted =
    (statusLower !== '' && statusLower !== 'lead') ||
    stageLower === 'converted' ||
    stageLower === 'won' ||
    pkgs.length > 0 ||
    hasRealMemberId;

  if (!isConverted) {
    return { isConverted: false, statusLabel: 'Lead', packageName: null };
  }
  if (statusLower === 'expired' || statusLower === 'inactive') {
    return { isConverted: true, statusLabel: 'Expired Member', packageName };
  }
  if (statusLower === 'hold' || statusLower === 'frozen') {
    return { isConverted: true, statusLabel: 'On Hold', packageName };
  }
  return { isConverted: true, statusLabel: 'Active Member', packageName };
}

/**
 * Resolves the target Lead or Member profile ID for a referral or guest invite row.
 * Matches by explicit client ID first, then lead code, then normalized phone number,
 * and falls back to the stored client ID if the local client list has not yet refreshed.
 */
export function resolveReferralTargetClient(
  entry: {
    leadClientId?: string | null;
    guestClientId?: string | null;
    leadCode?: string | null;
    phone?: string | null;
    guestPhone?: string | null;
  } | null | undefined,
  clients: Client[] | null | undefined
): ReferralTargetResolution {
  if (!entry) return { targetClientId: null, matchedClient: null };

  const storedClientId = String(entry.leadClientId || entry.guestClientId || '').trim();
  const list = Array.isArray(clients) ? clients : [];

  if (storedClientId) {
    const byId = list.find((c) => c.id === storedClientId) || null;
    if (byId) return { targetClientId: byId.id, matchedClient: byId };
  }

  const rawCode = String(entry.leadCode || '').trim().toLowerCase();
  if (rawCode) {
    const byCode = list.find(
      (c) => String(c.leadId || c.redgitsId || '').trim().toLowerCase() === rawCode
    ) || null;
    if (byCode) return { targetClientId: byCode.id, matchedClient: byCode };
  }

  const rawPhone = String(entry.phone || entry.guestPhone || '').trim();
  if (rawPhone && rawPhone !== '—') {
    const normTarget = normalizeEgyptPhone(rawPhone);
    const byPhone =
      list.find((c) => {
        if (!c.phone) return false;
        const cPhone = String(c.phone).trim();
        if (cPhone === rawPhone) return true;
        if (normTarget && normalizeEgyptPhone(cPhone) === normTarget) return true;
        return false;
      }) || null;
    if (byPhone) return { targetClientId: byPhone.id, matchedClient: byPhone };
  }

  return {
    targetClientId: storedClientId || null,
    matchedClient: null,
  };
}

/**
 * Resolves which existing member referred `client` (handling doc IDs, member IDs, and names).
 */
export function resolveReferrerClient(
  client: Client | null | undefined,
  clients: Client[] | null | undefined
): ReferrerResolution {
  if (!client) {
    return { referrerClientId: null, referrerClient: null, referrerLabel: null, referrerMemberId: null };
  }

  const raw = client as any;
  const explicitId = String(
    raw.referredByClientId ||
      raw.invitedByClientId ||
      raw.invitedById ||
      raw.hostMemberId ||
      raw.inviterClientId ||
      raw.inviterId ||
      ''
  ).trim();
  const refField = String(client.referredBy || raw.invitedBy || '').trim();
  const refMemberId = getCleanId(raw.referredByMemberId || raw.invitedByMemberId || '');
  const refName = String(
    client.referredByName || raw.invitedByName || raw.hostName || raw.inviterName || ''
  ).trim();

  if (!explicitId && !refField && !refMemberId && !refName) {
    return { referrerClientId: null, referrerClient: null, referrerLabel: null, referrerMemberId: null };
  }

  // Reject pure self-referrals (where all provided referrer pointers identify `client` itself)
  const selfDocId = client.id;
  const selfMemberId = getCleanId(client.memberId).toLowerCase();
  const pointsToSelfDoc = explicitId === selfDocId || (!explicitId && refField === selfDocId);
  const pointsToSelfMember =
    selfMemberId !== '' &&
    (refMemberId.toLowerCase() === selfMemberId || getCleanId(refField).toLowerCase() === selfMemberId);
  if ((pointsToSelfDoc || pointsToSelfMember) && !refName) {
    return { referrerClientId: null, referrerClient: null, referrerLabel: null, referrerMemberId: null };
  }

  const list = Array.isArray(clients) ? clients : [];
  const isCandidate = (c: Client | null | undefined): c is Client =>
    Boolean(c && c.id !== client.id && !c.isDeleted);

  // 1. Match by client document ID
  const idCandidates = [explicitId, refField].filter(Boolean);
  for (const idCand of idCandidates) {
    const byDocId = list.find((c) => isCandidate(c) && c.id === idCand);
    if (byDocId) {
      return {
        referrerClientId: byDocId.id,
        referrerClient: byDocId,
        referrerLabel: byDocId.name || refName || refField,
        referrerMemberId: getCleanId(byDocId.memberId || refMemberId) || null,
      };
    }
  }

  // 2. Match by member ID / legacy member ID
  const memberIdCandidates = [refMemberId, getCleanId(refField)].filter(Boolean);
  for (const mId of memberIdCandidates) {
    const mLower = mId.toLowerCase();
    const byMemberId = list.find(
      (c) =>
        isCandidate(c) &&
        (getCleanId(c.memberId).toLowerCase() === mLower ||
          getCleanId(c.legacyMemberId).toLowerCase() === mLower ||
          getCleanId(c.redgitsId).toLowerCase() === mLower)
    );
    if (byMemberId) {
      return {
        referrerClientId: byMemberId.id,
        referrerClient: byMemberId,
        referrerLabel: byMemberId.name || refName || refField,
        referrerMemberId: getCleanId(byMemberId.memberId || mId) || null,
      };
    }
  }

  // 3. Match by referrer name (case-insensitive)
  const nameCandidates = [refName, refField].filter(Boolean);
  for (const nameCand of nameCandidates) {
    const nameLower = nameCand.toLowerCase();
    const byName = list.find(
      (c) => isCandidate(c) && String(c.name || '').trim().toLowerCase() === nameLower
    );
    if (byName) {
      return {
        referrerClientId: byName.id,
        referrerClient: byName,
        referrerLabel: byName.name,
        referrerMemberId: getCleanId(byName.memberId || refMemberId) || null,
      };
    }
  }

  const fallbackLabel = refName || (refField && refField !== 'undefined' ? refField : '') || (refMemberId ? `#${refMemberId}` : '');
  return {
    referrerClientId: explicitId || null,
    referrerClient: null,
    referrerLabel: fallbackLabel || null,
    referrerMemberId: refMemberId || null,
  };
}

export function getAttributionSourceKind(
  client: any,
  explicitSource?: string
): 'referral' | 'invitation' | null {
  const candidates = [
    explicitSource,
    client?.source,
    client?.comeFromType,
    client?.comeFrom,
    client?.come_from,
    client?.advertisingSource,
    client?.leadSource,
  ]
    .map((v) => String(v || '').trim().toLowerCase())
    .filter(Boolean);

  for (const val of candidates) {
    if (val.includes('invitation') || val.includes('invite')) return 'invitation';
  }
  for (const val of candidates) {
    if (val.includes('referral') || val.includes('referred')) return 'referral';
  }
  if (client?.invitedByClientId || client?.invitedByName || client?.hostMemberId || client?.hostName) {
    return 'invitation';
  }
  if (client?.referredByClientId || client?.referredByName || client?.referredBy) {
    return 'referral';
  }
  return null;
}

const referralCache = new WeakMap<
  object,
  { all: ReferralRelationship[]; byReferrerId: Map<string, ReferralRelationship[]> }
>();

/**
 * Builds a unified, deduplicated list of all "Who Referred Whom" pairs across
 * client-level attribution fields and host `referrals[]` arrays, sorted newest-first.
 * Uses O(N) hash-map indexing + WeakMap memoization per array reference.
 */
export function buildReferralRelationships(clients: Client[] | null | undefined): ReferralRelationship[] {
  if (Array.isArray(clients)) {
    const cached = referralCache.get(clients);
    if (cached) return cached.all;
  }
  const list = (Array.isArray(clients) ? clients : []).filter((c) => c && !c.isDeleted);
  if (list.length === 0) return [];

  const byDocId = new Map<string, Client>();
  const byMemberId = new Map<string, Client>();
  const byName = new Map<string, Client>();
  const byLeadCode = new Map<string, Client>();
  const byPhone = new Map<string, Client>();

  for (const c of list) {
    if (c.id) byDocId.set(c.id, c);
    for (const idVal of [getCleanId(c.memberId), getCleanId(c.legacyMemberId), getCleanId(c.redgitsId)]) {
      if (idVal) {
        const lower = idVal.toLowerCase();
        if (!byMemberId.has(lower)) byMemberId.set(lower, c);
      }
    }
    const nameLower = String(c.name || '').trim().toLowerCase();
    if (nameLower && !byName.has(nameLower)) byName.set(nameLower, c);

    const lCode = String(c.leadId || c.redgitsId || '').trim().toLowerCase();
    if (lCode && !byLeadCode.has(lCode)) byLeadCode.set(lCode, c);

    if (c.phone) {
      const pRaw = String(c.phone).trim();
      if (pRaw && !byPhone.has(pRaw)) byPhone.set(pRaw, c);
      const pNorm = normalizeEgyptPhone(pRaw);
      if (pNorm && !byPhone.has(pNorm)) byPhone.set(pNorm, c);
    }
  }

  const lookupReferrerFast = (client: Client): ReferrerResolution => {
    const raw = client as any;
    const explicitId = String(raw.referredByClientId || raw.invitedByClientId || '').trim();
    const refField = String(client.referredBy || '').trim();
    const refMemberId = getCleanId(raw.referredByMemberId || '');
    const refName = String(client.referredByName || '').trim();

    if (!explicitId && !refField && !refMemberId && !refName) {
      return { referrerClientId: null, referrerClient: null, referrerLabel: null, referrerMemberId: null };
    }

    const selfDocId = client.id;
    const selfMemberId = getCleanId(client.memberId).toLowerCase();
    const pointsToSelfDoc = explicitId === selfDocId || (!explicitId && refField === selfDocId);
    const pointsToSelfMember =
      selfMemberId !== '' &&
      (refMemberId.toLowerCase() === selfMemberId || getCleanId(refField).toLowerCase() === selfMemberId);
    if ((pointsToSelfDoc || pointsToSelfMember) && !refName) {
      return { referrerClientId: null, referrerClient: null, referrerLabel: null, referrerMemberId: null };
    }

    for (const idCand of [explicitId, refField]) {
      if (!idCand) continue;
      const hit = byDocId.get(idCand);
      if (hit && hit.id !== client.id) {
        return {
          referrerClientId: hit.id,
          referrerClient: hit,
          referrerLabel: hit.name || refName || refField,
          referrerMemberId: getCleanId(hit.memberId || refMemberId) || null,
        };
      }
    }

    for (const mId of [refMemberId, getCleanId(refField)]) {
      if (!mId) continue;
      const hit = byMemberId.get(mId.toLowerCase());
      if (hit && hit.id !== client.id) {
        return {
          referrerClientId: hit.id,
          referrerClient: hit,
          referrerLabel: hit.name || refName || refField,
          referrerMemberId: getCleanId(hit.memberId || mId) || null,
        };
      }
    }

    for (const nameCand of [refName, refField]) {
      if (!nameCand) continue;
      const hit = byName.get(nameCand.toLowerCase());
      if (hit && hit.id !== client.id) {
        return {
          referrerClientId: hit.id,
          referrerClient: hit,
          referrerLabel: hit.name,
          referrerMemberId: getCleanId(hit.memberId || refMemberId) || null,
        };
      }
    }

    const fallbackLabel =
      refName || (refField && refField !== 'undefined' ? refField : '') || (refMemberId ? `#${refMemberId}` : '');
    return {
      referrerClientId: explicitId || null,
      referrerClient: null,
      referrerLabel: fallbackLabel || null,
      referrerMemberId: refMemberId || null,
    };
  };

  const lookupTargetFast = (entry: any): ReferralTargetResolution => {
    const storedClientId = String(entry?.leadClientId || entry?.guestClientId || '').trim();
    if (storedClientId) {
      const byId = byDocId.get(storedClientId) || null;
      if (byId) return { targetClientId: byId.id, matchedClient: byId };
    }
    const rawCode = String(entry?.leadCode || '').trim().toLowerCase();
    if (rawCode) {
      const hit = byLeadCode.get(rawCode) || null;
      if (hit) return { targetClientId: hit.id, matchedClient: hit };
    }
    const rawPhone = String(entry?.phone || entry?.guestPhone || '').trim();
    if (rawPhone && rawPhone !== '—') {
      const hit = byPhone.get(rawPhone) || byPhone.get(normalizeEgyptPhone(rawPhone)) || null;
      if (hit) return { targetClientId: hit.id, matchedClient: hit };
    }
    return { targetClientId: storedClientId || null, matchedClient: null };
  };

  const relationships: ReferralRelationship[] = [];
  const seenReferredIds = new Set<string>();
  const seenLeadCodes = new Set<string>();
  const seenPhones = new Set<string>();

  // Pass 1: Direct referredBy attribution on client/lead documents
  for (const referred of list) {
    const resolved = lookupReferrerFast(referred);
    if (!resolved.referrerLabel && !resolved.referrerClientId) continue;

    const { isConverted, statusLabel, packageName } = classifyReferredClientStatus(referred);
    const normPhone = referred.phone ? normalizeEgyptPhone(referred.phone) : '';
    const leadCode = String(referred.leadId || referred.redgitsId || '').trim().toLowerCase();

    seenReferredIds.add(referred.id);
    if (leadCode) seenLeadCodes.add(leadCode);
    if (normPhone) seenPhones.add(normPhone);

    relationships.push({
      id: `client:${referred.id}`,
      referrerClientId: resolved.referrerClientId,
      referrerName: resolved.referrerLabel || 'Unknown Referrer',
      referrerMemberId: resolved.referrerMemberId,
      referrerPhone: resolved.referrerClient?.phone || null,
      referredClientId: referred.id,
      referredName: referred.name || 'Unnamed Client',
      referredMemberId: getCleanId(referred.memberId) || null,
      referredLeadId: String(referred.leadId || '').trim() || null,
      referredPhone: referred.phone || null,
      isConverted,
      statusLabel,
      packageName,
      branch: referred.branch || referred.homeBranch || resolved.referrerClient?.branch || '',
      notes: String((referred as any).notes || ''),
      createdAt: referred.createdAt || referred.startDate || '',
      createdBy: String((referred as any).salesName || 'Staff'),
    });
  }

  // Pass 2: Host client's embedded referrals[] entries not already captured in Pass 1
  for (const host of list) {
    const refs: any[] = Array.isArray((host as any).referrals) ? (host as any).referrals : [];
    if (refs.length === 0) continue;
    for (let idx = 0; idx < refs.length; idx++) {
      const refItem = refs[idx];
      if (!refItem || typeof refItem !== 'object') continue;
      const { targetClientId, matchedClient } = lookupTargetFast(refItem);
      if (targetClientId && seenReferredIds.has(targetClientId)) continue;

      const leadCode = String(refItem.leadCode || '').trim().toLowerCase();
      if (leadCode && seenLeadCodes.has(leadCode)) continue;

      const normPhone = refItem.phone ? normalizeEgyptPhone(String(refItem.phone)) : '';
      if (normPhone && seenPhones.has(normPhone)) continue;

      if (targetClientId) seenReferredIds.add(targetClientId);
      if (leadCode) seenLeadCodes.add(leadCode);
      if (normPhone) seenPhones.add(normPhone);

      const statusInfo = matchedClient
        ? classifyReferredClientStatus(matchedClient)
        : { isConverted: false, statusLabel: 'Lead' as ReferralStatusLabel, packageName: null };

      relationships.push({
        id: `embedded:${host.id}:${refItem.id || idx}`,
        referrerClientId: host.id,
        referrerName: host.name || refItem.referredByName || 'Unknown Referrer',
        referrerMemberId: getCleanId(host.memberId || refItem.referredByMemberId) || null,
        referrerPhone: host.phone || null,
        referredClientId: targetClientId,
        referredName: matchedClient?.name || refItem.name || 'Unnamed Lead',
        referredMemberId: matchedClient ? getCleanId(matchedClient.memberId) || null : null,
        referredLeadId: String(matchedClient?.leadId || refItem.leadCode || '').trim() || null,
        referredPhone: matchedClient?.phone || refItem.phone || null,
        isConverted: statusInfo.isConverted,
        statusLabel: statusInfo.statusLabel,
        packageName: statusInfo.packageName,
        branch: matchedClient?.branch || host.branch || host.homeBranch || '',
        notes: String(refItem.notes || ''),
        createdAt: matchedClient?.createdAt || refItem.createdAt || host.createdAt || '',
        createdBy: String(refItem.createdBy || 'Staff'),
      });
    }
  }

  relationships.sort((a, b) => {
    const aMs = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const bMs = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    if (Number.isFinite(aMs) && Number.isFinite(bMs) && bMs !== aMs) {
      return bMs - aMs;
    }
    return a.referredName.localeCompare(b.referredName);
  });

  if (Array.isArray(clients)) {
    const byReferrerId = new Map<string, ReferralRelationship[]>();
    for (const rel of relationships) {
      if (rel.referrerClientId) {
        let arr = byReferrerId.get(rel.referrerClientId);
        if (!arr) {
          arr = [];
          byReferrerId.set(rel.referrerClientId, arr);
        }
        arr.push(rel);
      }
    }
    referralCache.set(clients, { all: relationships, byReferrerId });
  }

  return relationships;
}

/**
 * Returns cached referral relationships for a specific referring member in O(1).
 */
export function getReferralsByReferrerId(
  clients: Client[] | null | undefined,
  referrerClientId: string
): ReferralRelationship[] {
  if (!referrerClientId || !Array.isArray(clients)) return [];
  const all = buildReferralRelationships(clients);
  const cached = referralCache.get(clients);
  if (cached) {
    return cached.byReferrerId.get(referrerClientId) ?? [];
  }
  return all.filter((r) => r.referrerClientId === referrerClientId);
}

/**
 * Groups referral relationships by referring member and ranks top referrers.
 */
export function buildReferrerLeaderboard(
  relationships: ReferralRelationship[]
): ReferrerLeaderboardEntry[] {
  const map = new Map<string, ReferrerLeaderboardEntry>();

  for (const rel of relationships) {
    const key = rel.referrerClientId || `name:${rel.referrerName.trim().toLowerCase()}`;
    let entry = map.get(key);
    if (!entry) {
      entry = {
        key,
        referrerClientId: rel.referrerClientId,
        referrerName: rel.referrerName,
        referrerMemberId: rel.referrerMemberId,
        referrerPhone: rel.referrerPhone,
        totalReferred: 0,
        convertedCount: 0,
        leadCount: 0,
        referrals: [],
      };
      map.set(key, entry);
    }
    entry.totalReferred += 1;
    if (rel.isConverted) {
      entry.convertedCount += 1;
    } else {
      entry.leadCount += 1;
    }
    entry.referrals.push(rel);
  }

  return Array.from(map.values()).sort((a, b) => {
    if (b.convertedCount !== a.convertedCount) return b.convertedCount - a.convertedCount;
    if (b.totalReferred !== a.totalReferred) return b.totalReferred - a.totalReferred;
    return a.referrerName.localeCompare(b.referrerName);
  });
}
