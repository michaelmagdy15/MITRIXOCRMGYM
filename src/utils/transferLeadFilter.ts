import type { Client } from '../types';
import { isBlacklistRepValue, isClientBlacklisted } from './blacklist';
import { toValidDate } from './dateUtils';
import { evaluateLeadFollowUpExpiry } from './salesManualEngine';

export type AutoReportPreset =
  | 'none'
  | 'expiring_7d'
  | 'expiring_14d'
  | 'expired_30d'
  | 'expired_90d'
  | 'expired_followup_60d'
  | 'fresh_leads_30d'
  | 'untouched_leads'
  | 'birthdays_this_month'
  | 'out_of_selection_unblacklisted'
  | 'blacklisted';

export interface TransferFilterCriteria {
  autoReport: AutoReportPreset;
  multiMemberIds: string;
  memberId: string;
  idFrom: string;
  idTo: string;
  code: string;
  types: string[]; // ['all'] or subset of 'active' | 'expired' | 'lead' | 'hold' | 'nearly_expired'
  genders: string[]; // [] or subset of 'male' | 'female'
  salesReps: string[]; // [] or rep IDs / names / 'unassigned'
  trainers: string[]; // [] or coach names / IDs
  packages: string[]; // [] or package names
  createDateFrom: string;
  createDateTo: string;
  leadFrom: string; // 'all' or specific source/comeFrom
  advertising: string; // 'all' or specific advertising source
  packageCategories: string[]; // ['all'] or category strings
  expireDateFrom: string;
  expireDateTo: string;
  birthDateFrom: string;
  birthDateTo: string;
  birthDayMonth: string; // '' or '01'..'12'
  askFor: string[];
  nationality: string;
  stage: string; // 'All' or stage
  callFilter: 'all' | 'has_call' | 'no_call';
  commentQuery: string;
}

export const DEFAULT_TRANSFER_FILTERS: TransferFilterCriteria = {
  autoReport: 'none',
  multiMemberIds: '',
  memberId: '',
  idFrom: '',
  idTo: '',
  code: '',
  types: ['all'],
  genders: [],
  salesReps: [],
  trainers: [],
  packages: [],
  createDateFrom: '',
  createDateTo: '',
  leadFrom: 'all',
  advertising: 'all',
  packageCategories: ['all'],
  expireDateFrom: '',
  expireDateTo: '',
  birthDateFrom: '',
  birthDateTo: '',
  birthDayMonth: '',
  askFor: [],
  nationality: '',
  stage: 'All',
  callFilter: 'all',
  commentQuery: '',
};

export const ASK_FOR_OPTIONS = [
  '12 Month',
  '6 Month',
  '3 Month',
  '1 Month',
  'PT',
  'Classes',
  'Gymnastics',
  'Kids',
  'Morning',
  'Student',
  'Trial',
] as const;

export function parseMultiMemberIds(raw: string): string[] {
  return Array.from(
    new Set(
      String(raw || '')
        .split(/[\s,;|\n\r]+/)
        .map((s) => s.trim().replace(/^#/, ''))
        .filter(Boolean)
    )
  );
}

function toYmd(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function applyAutoReportPreset(
  preset: AutoReportPreset,
  now = new Date()
): Partial<TransferFilterCriteria> {
  const today = toYmd(now);
  if (preset === 'none') {
    return { autoReport: 'none' };
  }
  if (preset === 'expiring_7d') {
    const end = new Date(now.getTime() + 7 * 86400000);
    return {
      autoReport: preset,
      types: ['active', 'nearly_expired'],
      expireDateFrom: today,
      expireDateTo: toYmd(end),
    };
  }
  if (preset === 'expiring_14d') {
    const end = new Date(now.getTime() + 14 * 86400000);
    return {
      autoReport: preset,
      types: ['active', 'nearly_expired'],
      expireDateFrom: today,
      expireDateTo: toYmd(end),
    };
  }
  if (preset === 'expired_30d') {
    const start = new Date(now.getTime() - 30 * 86400000);
    return {
      autoReport: preset,
      types: ['expired'],
      expireDateFrom: toYmd(start),
      expireDateTo: today,
    };
  }
  if (preset === 'expired_90d') {
    const start = new Date(now.getTime() - 90 * 86400000);
    return {
      autoReport: preset,
      types: ['expired'],
      expireDateFrom: toYmd(start),
      expireDateTo: today,
    };
  }
  if (preset === 'fresh_leads_30d') {
    const start = new Date(now.getTime() - 30 * 86400000);
    return {
      autoReport: preset,
      types: ['lead'],
      createDateFrom: toYmd(start),
      createDateTo: today,
    };
  }
  if (preset === 'untouched_leads') {
    return {
      autoReport: preset,
      types: ['lead'],
      callFilter: 'no_call',
    };
  }
  if (preset === 'blacklisted') {
    return {
      autoReport: preset,
      types: ['blacklisted'],
    };
  }
  if (preset === 'out_of_selection_unblacklisted') {
    return {
      autoReport: preset,
      types: ['out_of_selection_unblacklisted'],
      commentQuery: 'out of selection',
      salesReps: [],
      createDateFrom: '',
      createDateTo: '',
    };
  }
  if (preset === 'expired_followup_60d') {
    return {
      autoReport: preset,
      types: ['expired_followup_60d'],
    };
  }
  if (preset === 'birthdays_this_month') {
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    return {
      autoReport: preset,
      birthDayMonth: mm,
    };
  }
  return { autoReport: preset };
}

function extractNumericId(raw: unknown): number | null {
  const s = String(raw ?? '').trim().replace(/^#/, '');
  if (!s) return null;
  if (/^\d+$/.test(s)) return Number(s);
  const digits = s.replace(/\D/g, '');
  return digits ? Number(digits) : null;
}

function normalizeDateYmd(raw: unknown): string {
  if (!raw) return '';
  const str = String(raw).trim();
  const isoMatch = str.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoMatch?.[1]) return isoMatch[1];
  const dt = toValidDate(raw);
  return dt ? toYmd(dt) : '';
}

function extractBirthMonth(raw: unknown): string {
  if (!raw) return '';
  const ymd = normalizeDateYmd(raw);
  if (ymd.length >= 7) return ymd.slice(5, 7);
  const s = String(raw).trim();
  const slashMatch = s.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})/);
  if (slashMatch?.[1]) return slashMatch[1].padStart(2, '0');
  return '';
}

export function isOutOfSelectionText(raw: unknown): boolean {
  const s = String(raw || '');
  if (!s.trim()) return false;
  return /out[\s_-]*of[\s_-]*select|outofselection|\boos\b|بلاك\s*ليست/i.test(s);
}

export function clientMatchesCommentKeyword(
  client: Record<string, any>,
  keyword: string
): boolean {
  const needle = String(keyword || '').trim().toLowerCase();
  if (!needle) return true;

  const commentsArr = Array.isArray(client.comments) ? client.comments : [];
  const interactionsArr = Array.isArray(client.interactions) ? client.interactions : [];
  const hay = [
    client.lastComment?.text,
    client.lastCommentSummary?.text,
    client.lastCall?.text,
    client.lastCallText,
    client.lastNote,
    client.notes,
    client.legacyNotes,
    client.frontDeskNote,
    client.stage,
    client.category,
    client.blacklistReason,
    ...commentsArr.map((c: any) => `${c?.text || ''} ${c?.comment || ''}`),
    ...interactionsArr.map((i: any) => `${i?.notes || ''} ${i?.outcome || ''}`),
  ]
    .map((v) => String(v || '').toLowerCase())
    .join(' | ');

  if (isOutOfSelectionText(needle)) {
    return Boolean(client.outOfSelection) || isOutOfSelectionText(hay);
  }
  return hay.includes(needle);
}

export function clientMatchesTransferCriteria(
  client: Partial<Client> & Record<string, any>,
  criteria: TransferFilterCriteria,
  repAliasLookup?: Map<string, string[]>,
  now = new Date()
): boolean {
  if (!client || client.isDeleted || client.mergedInto) return false;
  const statusRaw = String(client.status || '').trim();
  const statusLower = statusRaw.toLowerCase();
  if (statusLower === 'merged') return false;

  // 1. Multi Member IDs
  const multiIds = parseMultiMemberIds(criteria.multiMemberIds);
  if (multiIds.length > 0) {
    const candidateTokens = [
      client.id,
      client.memberId,
      client.leadId,
      client.redgitsId,
      client.barcode,
      client.cardId,
      client.legacyMemberId,
      ...(Array.isArray(client.secondaryBarcodes) ? client.secondaryBarcodes : []),
    ]
      .map((v) => String(v || '').trim().replace(/^#/, '').toLowerCase())
      .filter(Boolean);
    const hit = multiIds.some((idToken) => candidateTokens.includes(idToken.toLowerCase()));
    if (!hit) return false;
  }

  // 2. Single Member ID (exact or substring match)
  const memberIdFilter = String(criteria.memberId || '').trim().replace(/^#/, '').toLowerCase();
  if (memberIdFilter) {
    const haystack = [
      client.memberId,
      client.leadId,
      client.redgitsId,
      client.id,
      client.cardId,
    ]
      .map((v) => String(v || '').trim().toLowerCase())
      .join(' ');
    if (!haystack.includes(memberIdFilter)) return false;
  }

  // 3. Numeric ID Range (From .. To)
  const fromNum = extractNumericId(criteria.idFrom);
  const toNum = extractNumericId(criteria.idTo);
  if (fromNum !== null || toNum !== null) {
    const nums = [client.memberId, client.leadId, client.redgitsId, client.cardId]
      .map(extractNumericId)
      .filter((n): n is number => n !== null);
    if (nums.length === 0) return false;
    const inRange = nums.some(
      (n) => (fromNum === null || n >= fromNum) && (toNum === null || n <= toNum)
    );
    if (!inRange) return false;
  }

  // 4. Code (barcode / card / secondary barcodes / letter code like Q/P/O/C)
  const codeFilter = String(criteria.code || '').trim().toLowerCase();
  if (codeFilter) {
    const codeTokens = [
      client.barcode,
      client.memberId,
      client.memberCodePrefix ? `${client.memberCodePrefix}${client.memberId || ''}` : '',
      client.accountNumber,
      ...(Array.isArray(client.secondaryBarcodes) ? client.secondaryBarcodes : []),
    ]
      .map((v) => String(v || '').trim().toLowerCase())
      .filter(Boolean);
    if (!codeTokens.some((t) => t.includes(codeFilter))) return false;
  }

  // 5. Type (Status)
  const types = (criteria.types || []).map((t) => String(t).toLowerCase()).filter(Boolean);
  if (types.length > 0 && !types.includes('all')) {
    const isNearly =
      statusLower === 'nearly expired' || statusLower === 'nearly_expired' || client.isNearlyExpired === true;
    const isBlacklisted = isClientBlacklisted(client);
    const matchesType = types.some((t) => {
      if (t === 'blacklisted') return isBlacklisted;
      if (t === 'out_of_selection_unblacklisted') {
        return !isBlacklisted && (client.outOfSelection === true || clientMatchesCommentKeyword(client, 'out of selection'));
      }
      if (t === 'expired_followup_60d') return evaluateLeadFollowUpExpiry(client, now).isOwnershipExpired;
      if (t === 'active') return statusLower === 'active' || isNearly;
      if (t === 'expired') return statusLower === 'expired';
      if (t === 'lead') return statusLower === 'lead';
      if (t === 'hold') return statusLower === 'hold' || statusLower === 'frozen';
      if (t === 'nearly_expired') return isNearly;
      return statusLower === t;
    });
    if (!matchesType) return false;
  }

  // 6. Gender
  const genders = (criteria.genders || []).map((g) => String(g).trim().toLowerCase()).filter(Boolean);
  if (genders.length > 0 && !genders.includes('all')) {
    const clientGender = String(client.gender || '').trim().toLowerCase();
    if (!genders.includes(clientGender)) return false;
  }

  // 7. Sales Man (multi-select + 'unassigned' + 'Black-List')
  const salesReps = (criteria.salesReps || []).map((s) => String(s).trim()).filter(Boolean);
  if (salesReps.length > 0 && !salesReps.includes('all')) {
    const clientRepValues = [client.assignedTo, client.salesName, client.salesRep]
      .map((v) => String(v || '').trim().toLowerCase())
      .filter((v) => v && v !== 'unassigned' && v !== 'none');
    const isUnassigned = clientRepValues.length === 0;
    const matchedRep = salesReps.some((target) => {
      const tLower = target.toLowerCase();
      if (tLower === 'unassigned') return isUnassigned;
      if (isBlacklistRepValue(target)) return isClientBlacklisted(client);
      if (clientRepValues.includes(tLower)) return true;
      const aliases = repAliasLookup?.get(target) || repAliasLookup?.get(tLower) || [];
      return aliases.some((a) => clientRepValues.includes(a.toLowerCase()));
    });
    if (!matchedRep) return false;
  }

  // 8. Trainer
  const trainers = (criteria.trainers || []).map((t) => String(t).trim().toLowerCase()).filter(Boolean);
  if (trainers.length > 0 && !trainers.includes('all')) {
    const cTrainers = [
      client.trainerName,
      client.coachName,
      client.coachId,
      client.ptCoachId,
      ...(Array.isArray(client.packages)
        ? client.packages.map((p: any) => p?.coachName || p?.trainerName || p?.coachId)
        : []),
    ]
      .map((v) => String(v || '').trim().toLowerCase())
      .filter(Boolean);
    if (!trainers.some((tr) => cTrainers.some((ct) => ct === tr || ct.includes(tr)))) return false;
  }

  // 9. Package
  const packages = (criteria.packages || []).map((p) => String(p).trim().toLowerCase()).filter(Boolean);
  if (packages.length > 0 && !packages.includes('all')) {
    const cPkgs = [
      client.packageType,
      client.primaryPackageName,
      client.secondaryPackageName,
      ...(Array.isArray(client.packages) ? client.packages.map((p: any) => p?.packageName || p?.name) : []),
    ]
      .map((v) => String(v || '').trim().toLowerCase())
      .filter(Boolean);
    if (!packages.some((pf) => cPkgs.some((cp) => cp === pf || cp.includes(pf)))) return false;
  }

  // 10. Package Category
  const pkgCats = (criteria.packageCategories || [])
    .map((c) => String(c).trim().toLowerCase())
    .filter(Boolean);
  if (pkgCats.length > 0 && !pkgCats.includes('all')) {
    const cCats = [
      client.memberCategory,
      client.category,
      client.packageCategory,
      ...(Array.isArray(client.packages) ? client.packages.map((p: any) => p?.packageCategory || p?.category) : []),
    ]
      .map((v) => String(v || '').trim().toLowerCase())
      .filter(Boolean);
    if (!pkgCats.some((cf) => cCats.some((cc) => cc === cf || cc.includes(cf)))) return false;
  }

  // 11. Create Date Range
  if (criteria.createDateFrom || criteria.createDateTo) {
    const createdYmd = normalizeDateYmd(client.createdAt);
    if (!createdYmd) return false;
    if (criteria.createDateFrom && createdYmd < criteria.createDateFrom) return false;
    if (criteria.createDateTo && createdYmd > criteria.createDateTo) return false;
  }

  // 12. Expire Date Range
  if (criteria.expireDateFrom || criteria.expireDateTo) {
    const expYmd = normalizeDateYmd(client.membershipExpiry);
    if (!expYmd) return false;
    if (criteria.expireDateFrom && expYmd < criteria.expireDateFrom) return false;
    if (criteria.expireDateTo && expYmd > criteria.expireDateTo) return false;
  }

  // 13. BirthDate Range & BirthDay Month
  const dobRaw = client.dateOfBirth || client.dob || client.birthDate;
  if (criteria.birthDateFrom || criteria.birthDateTo) {
    const dobYmd = normalizeDateYmd(dobRaw);
    if (!dobYmd) return false;
    if (criteria.birthDateFrom && dobYmd < criteria.birthDateFrom) return false;
    if (criteria.birthDateTo && dobYmd > criteria.birthDateTo) return false;
  }
  const birthMonthFilter = String(criteria.birthDayMonth || '').trim();
  if (birthMonthFilter && birthMonthFilter !== 'all') {
    const dobMonth = extractBirthMonth(dobRaw);
    if (dobMonth !== birthMonthFilter.padStart(2, '0')) return false;
  }

  // 14. Lead From
  const leadFromFilter = String(criteria.leadFrom || '').trim().toLowerCase();
  if (leadFromFilter && leadFromFilter !== 'all' && leadFromFilter !== 'select') {
    const cLeadFrom = [client.comeFromType, client.typeOfClient, client.source]
      .map((v) => String(v || '').trim().toLowerCase())
      .filter(Boolean);
    if (!cLeadFrom.some((v) => v === leadFromFilter || v.includes(leadFromFilter))) return false;
  }

  // 15. Advertising
  const advFilter = String(criteria.advertising || '').trim().toLowerCase();
  if (advFilter && advFilter !== 'all' && advFilter !== 'select') {
    const cAdv = [client.advertisingSource, client.source, client.comeFromType]
      .map((v) => String(v || '').trim().toLowerCase())
      .filter(Boolean);
    if (!cAdv.some((v) => v === advFilter || v.includes(advFilter))) return false;
  }

  // 16. Ask For
  const askForList = (criteria.askFor || []).map((a) => String(a).trim().toLowerCase()).filter(Boolean);
  if (askForList.length > 0 && !askForList.includes('all')) {
    const askHaystack = [
      client.askFor,
      client.interest,
      client.packageType,
      client.notes,
      client.frontDeskNote,
      client.lastCallText,
      client.lastCall?.text,
    ]
      .map((v) => String(v || '').toLowerCase())
      .join(' ');
    if (!askForList.some((af) => askHaystack.includes(af))) return false;
  }

  // 17. Nationality
  const natFilter = String(criteria.nationality || '').trim().toLowerCase();
  if (natFilter) {
    const cNat = String(client.nationality || client.country || '').trim().toLowerCase();
    if (!cNat.includes(natFilter)) return false;
  }

  // 18. Stage
  const stageFilter = String(criteria.stage || '').trim();
  if (stageFilter && stageFilter !== 'All') {
    if ((client.stage || 'New') !== stageFilter) return false;
  }

  // 19. Call History
  if (criteria.callFilter && criteria.callFilter !== 'all') {
    const hasCall =
      Boolean(client.lastCall?.text) ||
      Boolean(String(client.lastCallText || '').trim()) ||
      Boolean(client.lastComment?.text) ||
      Boolean(String(client.lastContactDate || client.lastCalledAt || '').trim()) ||
      (Array.isArray(client.comments) && client.comments.length > 0) ||
      (Array.isArray(client.interactions) && client.interactions.length > 0);
    if (criteria.callFilter === 'has_call' && !hasCall) return false;
    if (criteria.callFilter === 'no_call' && hasCall) return false;
  }

  // 20. Comment / Note Contains Keyword
  const commentQuery = String(criteria.commentQuery || '').trim();
  if (commentQuery && !types.includes('out_of_selection_unblacklisted')) {
    if (!clientMatchesCommentKeyword(client, commentQuery)) return false;
  }

  return true;
}

/**
 * Splits `totalCount` rows across `repKeys` equally, distributing any remainder
 * (+1 each) to the first `totalCount % repKeys.length` reps so the sum always equals `totalCount`.
 */
export function computeEqualQuotaSplit(totalCount: number, repKeys: string[]): Record<string, number> {
  const result: Record<string, number> = {};
  const cleanTotal = Math.max(0, Math.floor(Number(totalCount) || 0));
  const cleanKeys = repKeys.filter(Boolean);
  if (cleanKeys.length === 0) return result;
  const base = Math.floor(cleanTotal / cleanKeys.length);
  const remainder = cleanTotal % cleanKeys.length;
  cleanKeys.forEach((key, idx) => {
    result[key] = base + (idx < remainder ? 1 : 0);
  });
  return result;
}

/**
 * Assigns sequential slices of `ids` according to each target's exact `count`.
 * Falls back to round-robin for any overflow IDs only if counts sum to less than `ids.length`.
 */
export function buildRotationSliceTargets<T extends Record<string, any>>(
  ids: string[],
  orderedTargets: Array<T & { count: number }>
): Array<{ clientId: string; target: T }> {
  const validTargets = orderedTargets.filter((t) => Math.max(0, Math.floor(Number(t.count) || 0)) > 0);
  if (validTargets.length === 0 || ids.length === 0) return [];
  const assignments: Array<{ clientId: string; target: T }> = [];
  let cursor = 0;
  for (const tgt of validTargets) {
    const quota = Math.max(0, Math.floor(Number(tgt.count) || 0));
    const end = Math.min(ids.length, cursor + quota);
    for (let i = cursor; i < end; i++) {
      const cid = ids[i];
      if (cid) assignments.push({ clientId: cid, target: tgt });
    }
    cursor = end;
    if (cursor >= ids.length) break;
  }
  while (cursor < ids.length) {
    const cid = ids[cursor];
    const fallbackTarget = validTargets[cursor % validTargets.length];
    if (cid && fallbackTarget) {
      assignments.push({ clientId: cid, target: fallbackTarget });
    }
    cursor++;
  }
  return assignments;
}
