import { matchesPhoneSearch, convertArabicNumerals } from './phoneUtils';
import { scoreNameMatch } from './fuzzyNameSearch';
import { isLegacyAliasOfDifferentMemberId } from './memberLookup';

export type HeaderSearchScope = 'default' | 'id' | 'account';

export interface MemberMatchResult {
  matched: boolean;
  exact: boolean;
  score: number;
  matchReason: string;
  matchedValue: string;
}

export interface MemberIdEntry {
  label: string;
  value: string;
  lower: string;
  compact: string;
}

const NO_MATCH: MemberMatchResult = {
  matched: false,
  exact: false,
  score: 0,
  matchReason: '',
  matchedValue: '',
};

function isExcludedClientRecord(client: any): boolean {
  if (!client) return true;
  if (client.isDeleted) return true;
  if (client.mergedInto) return true;
  if (String(client.status || '').toLowerCase().trim() === 'merged') return true;
  return false;
}

function makeIdEntry(label: string, raw: unknown): MemberIdEntry | null {
  if (raw === undefined || raw === null) return null;
  const value = String(raw).trim();
  if (!value) return null;
  const clean = value.replace(/^#/, '');
  const lower = clean.toLowerCase();
  const compact = lower.replace(/\s|-/g, '');
  if (!lower) return null;
  return { label, value: clean, lower, compact };
}

/**
 * Collects every identifier associated with a member or lead profile.
 * Always includes leadId alongside memberId/accountNumber/barcodes so lead numbers
 * remain searchable in both strict ID search and broad account info search.
 */
export function getMemberIdEntries(client: any): MemberIdEntry[] {
  if (!client) return [];
  const entries: MemberIdEntry[] = [];
  const push = (label: string, raw: unknown) => {
    const entry = makeIdEntry(label, raw);
    if (entry) entries.push(entry);
  };

  push('Member ID', client.memberId);
  push('Account #', client.accountNumber);
  push('Lead ID', client.leadId);
  push('Legacy ID', client.redgitsId);
  push('Legacy ID', client.cardId);
  push('Legacy ID', client.memberCode);
  push(isLegacyAliasOfDifferentMemberId(client, client.barcode) ? 'Legacy ID' : 'Barcode', client.barcode);

  if (Array.isArray(client.secondaryBarcodes)) {
    for (const code of client.secondaryBarcodes) {
      push(isLegacyAliasOfDifferentMemberId(client, code) ? 'Legacy ID' : 'Barcode', code);
    }
  }
  if (Array.isArray(client.packages)) {
    for (const pkg of client.packages) {
      if (pkg?.barcode) {
        push(isLegacyAliasOfDifferentMemberId(client, pkg.barcode) ? 'Legacy ID' : 'Package Barcode', pkg.barcode);
      }
    }
  }
  if (Array.isArray(client.mergedClientIds)) {
    for (const mid of client.mergedClientIds) {
      push('Merged ID', mid);
    }
  }
  if (Array.isArray((client as any).mergedMemberIds)) {
    for (const mid of (client as any).mergedMemberIds) {
      push('Merged ID', mid);
    }
  }

  return entries;
}

function getIdTierScores(label: string): { exact: number; prefix: number; includes: number } {
  switch (label) {
    case 'Member ID':
      return { exact: 1200, prefix: 620, includes: 300 };
    case 'Barcode':
      return { exact: 1120, prefix: 560, includes: 260 };
    case 'Account #':
    case 'Lead ID':
      return { exact: 1060, prefix: 560, includes: 260 };
    case 'Package Barcode':
      return { exact: 980, prefix: 500, includes: 260 };
    case 'Legacy ID':
    case 'Merged ID':
      return { exact: 780, prefix: 420, includes: 200 };
    default:
      return { exact: 1000, prefix: 500, includes: 250 };
  }
}

function scoreIdEntries(
  entries: MemberIdEntry[],
  cleanId: string,
  compactId: string
): { score: number; exact: boolean; entry: MemberIdEntry } | null {
  if (!cleanId || entries.length === 0) return null;

  // Single prefix letter search (Q, C, P, O) matches members whose code starts with that prefix
  if (/^[qcpo]$/.test(compactId)) {
    const regex = new RegExp(`^${compactId}\\s*-?\\s*\\d+$`, 'i');
    for (const entry of entries) {
      if (regex.test(entry.value)) {
        return { score: 900, exact: false, entry };
      }
    }
    return null;
  }

  let best: { score: number; exact: boolean; entry: MemberIdEntry } | null = null;
  for (const entry of entries) {
    const tier = getIdTierScores(entry.label);
    if (entry.lower === cleanId || entry.compact === compactId) {
      const candidate = { score: tier.exact, exact: true, entry };
      if (!best || candidate.score > best.score) best = candidate;
    } else if (entry.lower.startsWith(cleanId) || entry.compact.startsWith(compactId)) {
      const candidate = { score: tier.prefix, exact: false, entry };
      if (!best || candidate.score > best.score) best = candidate;
    } else if (entry.lower.includes(cleanId) || entry.compact.includes(compactId)) {
      const candidate = { score: tier.includes, exact: false, entry };
      if (!best || candidate.score > best.score) best = candidate;
    }
  }
  return best;
}

/**
 * Matches a client strictly by IDs (Member ID, Account #, Lead ID, Barcodes, Legacy ID).
 * Never matches names, phone numbers, emails, or notes.
 */
export function matchMemberIdOnly(client: any, rawQuery: string): MemberMatchResult {
  if (isExcludedClientRecord(client)) return NO_MATCH;
  const q = convertArabicNumerals(rawQuery || '').toLowerCase().trim();
  const cleanId = q.replace(/^#/, '').trim();
  if (!cleanId) return NO_MATCH;

  const compactId = cleanId.replace(/\s|-/g, '');
  const entries = getMemberIdEntries(client);
  const hit = scoreIdEntries(entries, cleanId, compactId);
  if (!hit) return NO_MATCH;

  return {
    matched: true,
    exact: hit.exact,
    score: hit.score,
    matchReason: hit.entry.label,
    matchedValue: hit.entry.value,
  };
}

/**
 * Matches a client broadly across all account information: IDs, Lead IDs, Names,
 * Phones (including 3+ digit pure-numeric substrings like "821"), Email, National ID,
 * Packages, Sales Rep, Branch, Notes, and Dates.
 * Keeps alphanumeric phone guard: queries containing letters (e.g. "P20") never match "+20" phone numbers.
 */
export function matchMemberAccountInfo(client: any, rawQuery: string): MemberMatchResult {
  if (isExcludedClientRecord(client)) return NO_MATCH;
  const trimmed = convertArabicNumerals(rawQuery || '').trim();
  if (!trimmed) return NO_MATCH;

  const lower = trimmed.toLowerCase();
  const cleanId = lower.replace(/^#/, '').trim();
  const compactId = cleanId.replace(/\s|-/g, '');
  const hasLetters = /[a-z\u0600-\u06FF]/i.test(trimmed);
  const digitsOnly = trimmed.replace(/\D/g, '');

  let best: MemberMatchResult = NO_MATCH;
  const consider = (candidate: MemberMatchResult) => {
    if (candidate.matched && candidate.score > best.score) {
      best = candidate;
    }
  };

  // 1. Identifiers (Exact / Prefix / Substring)
  const idEntries = getMemberIdEntries(client);
  const idHit = scoreIdEntries(idEntries, cleanId, compactId);
  if (idHit) {
    const mappedScore = idHit.score === 900 ? 850 : idHit.score;
    consider({
      matched: true,
      exact: idHit.exact,
      score: mappedScore,
      matchReason: idHit.entry.label,
      matchedValue: idHit.entry.value,
    });
  }

  // 2. Fuzzy / phonetic / substring Name match
  if (client.name) {
    const nameStr = String(client.name).trim();
    if (nameStr) {
      const nameRes = scoreNameMatch(nameStr, lower);
      if (nameRes.matched) {
        const mappedScore = nameRes.tier === 'exact' ? 920 : 180 + Math.round(nameRes.score * 5);
        consider({
          matched: true,
          exact: nameRes.tier === 'exact',
          score: mappedScore,
          matchReason: 'Name',
          matchedValue: nameStr,
        });
      }
    }
  }

  // 3. Phone numbers (guard: alphanumeric strings like "P20" must NOT match "+20" phone digits)
  const phoneFields = [
    client.phone,
    client.normalized_phone,
    client.normalizedPhone,
    client.mobile,
    client.whatsapp,
    client.parentPhone,
    client.emergencyPhone,
  ].filter(Boolean);

  for (const rawPhone of phoneFields) {
    const phoneVal = String(rawPhone).trim();
    if (!phoneVal) continue;
    const phoneDigits = convertArabicNumerals(phoneVal).replace(/\D/g, '');
    const matchedByHelper = !hasLetters && matchesPhoneSearch(phoneVal, trimmed);
    const matchedByNumericSubstring = !hasLetters && digitsOnly.length >= 3 && phoneDigits.includes(digitsOnly);
    const matchedExactString = phoneVal.toLowerCase().includes(lower) && !hasLetters;

    if (matchedByHelper || matchedByNumericSubstring || matchedExactString) {
      const exactPhone = digitsOnly.length >= 8 && phoneDigits.endsWith(digitsOnly);
      consider({
        matched: true,
        exact: exactPhone,
        score: exactPhone ? 900 : 420,
        matchReason: 'Phone',
        matchedValue: phoneVal,
      });
      break;
    }
  }

  // 4. Email
  if (client.email && String(client.email).toLowerCase().includes(lower)) {
    consider({
      matched: true,
      exact: String(client.email).toLowerCase().trim() === lower,
      score: 340,
      matchReason: 'Email',
      matchedValue: String(client.email).trim(),
    });
  }

  // 5. National ID / SSN
  const natId = client.nationalId || client.ssn;
  if (natId && String(natId).toLowerCase().includes(cleanId)) {
    consider({
      matched: true,
      exact: String(natId).toLowerCase().trim() === cleanId,
      score: 320,
      matchReason: 'National ID',
      matchedValue: String(natId).trim(),
    });
  }

  // 6. Package names
  const packageNames = [
    client.packageType,
    ...(Array.isArray(client.packages)
      ? client.packages.flatMap((p: any) => [p?.packageName, p?.name])
      : []),
  ].filter(Boolean);
  for (const pkgName of packageNames) {
    const pkgStr = String(pkgName).trim();
    if (pkgStr.toLowerCase().includes(lower)) {
      consider({
        matched: true,
        exact: false,
        score: 260,
        matchReason: 'Package',
        matchedValue: pkgStr,
      });
      break;
    }
  }

  // 7. Sales Rep
  if (client.salesName && String(client.salesName).toLowerCase().includes(lower)) {
    consider({
      matched: true,
      exact: false,
      score: 220,
      matchReason: 'Sales Rep',
      matchedValue: String(client.salesName).trim(),
    });
  }

  // 8. Branch
  if (client.branch && String(client.branch).toLowerCase().includes(lower)) {
    consider({
      matched: true,
      exact: false,
      score: 200,
      matchReason: 'Branch',
      matchedValue: String(client.branch).trim(),
    });
  }

  // 9. Notes
  if (client.notes && String(client.notes).toLowerCase().includes(lower)) {
    consider({
      matched: true,
      exact: false,
      score: 180,
      matchReason: 'Notes',
      matchedValue: String(client.notes).trim().slice(0, 60),
    });
  }

  // 10. Membership Dates
  const dateCandidates = [client.startDate, client.membershipExpiry].filter(Boolean);
  for (const d of dateCandidates) {
    const dStr = String(d).trim();
    if (dStr.toLowerCase().includes(lower)) {
      consider({
        matched: true,
        exact: false,
        score: 160,
        matchReason: 'Dates',
        matchedValue: dStr,
      });
      break;
    }
  }

  return best;
}

export interface RankedClientMatch<T = any> {
  client: T;
  score: number;
  exact: boolean;
  matchReason: string;
  matchedValue: string;
}

/**
 * Ranks clients for any interactive picker / autocomplete input so that:
 * 1. Exact ID / barcode / leadId ("821" / "#821") ALWAYS ranks at the very top (1000+)
 * 2. Prefix code ("Q") & exact phone numbers rank above partial IDs (640-860)
 * 3. ID startsWith ("#8210") & Name startsWith / word matches (540-640) rank above
 *    fuzzy name (400), ID substring ("#2821" -> 300), and phone substring ("012821..." -> 200).
 */
export function rankClientsForPicker<T extends Record<string, any>>(
  clients: T[],
  rawQuery: string,
  limit = 40
): RankedClientMatch<T>[] {
  const seenIds = new Set<string>();
  const trimmed = convertArabicNumerals(rawQuery || '').trim();

  if (!trimmed) {
    const out: RankedClientMatch<T>[] = [];
    for (const c of clients) {
      if (isExcludedClientRecord(c)) continue;
      const cid = String(c.id || '');
      if (cid && seenIds.has(cid)) continue;
      if (cid) seenIds.add(cid);
      out.push({ client: c, score: 0, exact: false, matchReason: '', matchedValue: '' });
      if (out.length >= limit) break;
    }
    return out;
  }

  const lower = trimmed.toLowerCase();
  const cleanId = lower.replace(/^#/, '').trim();
  const compactId = cleanId.replace(/\s|-/g, '');
  const hasLetters = /[a-z\u0600-\u06FF]/i.test(trimmed);
  const digitsOnly = trimmed.replace(/\D/g, '');

  const scored: RankedClientMatch<T>[] = [];

  for (const client of clients) {
    if (isExcludedClientRecord(client)) continue;
    const cid = String(client.id || '');
    if (cid && seenIds.has(cid)) continue;
    if (cid) seenIds.add(cid);

    let bestScore = 0;
    let bestExact = false;
    let bestReason = '';
    let bestValue = '';

    const consider = (score: number, exact: boolean, reason: string, val: string) => {
      if (score > bestScore) {
        bestScore = score;
        bestExact = exact;
        bestReason = reason;
        bestValue = val;
      }
    };

    // 1. ID entries (Member ID, Account #, Lead ID, Legacy ID, Barcodes)
    if (cleanId) {
      const idEntries = getMemberIdEntries(client);
      if (/^[qcpo]$/.test(compactId)) {
        const regex = new RegExp(`^${compactId}\\s*-?\\s*\\d+$`, 'i');
        for (const entry of idEntries) {
          if (regex.test(entry.value)) {
            consider(860, false, entry.label, entry.value);
            break;
          }
        }
      } else {
        for (const entry of idEntries) {
          const isPrimaryMemberId = entry.label === 'Member ID';
          const isLegacy = entry.label === 'Legacy ID' || entry.label === 'Merged ID';
          const exactScore =
            isPrimaryMemberId
              ? 1200
              : entry.label === 'Barcode'
                ? 1120
                : entry.label === 'Account #' || entry.label === 'Lead ID'
                  ? 1060
                  : entry.label === 'Package Barcode'
                    ? 980
                    : 780;
          const prefixScore = isPrimaryMemberId ? 650 : isLegacy ? 460 : 630;
          const includesScore = isPrimaryMemberId ? 310 : isLegacy ? 220 : 290;

          if (entry.lower === cleanId || entry.compact === compactId) {
            consider(exactScore, true, entry.label, entry.value);
          } else if (entry.lower.startsWith(cleanId) || entry.compact.startsWith(compactId)) {
            consider(prefixScore, false, entry.label, entry.value);
          } else if (entry.lower.includes(cleanId) || entry.compact.includes(compactId)) {
            consider(includesScore, false, entry.label, entry.value);
          }
        }
      }
    }

    // 2. Name matching
    if (client.name) {
      const nameStr = String(client.name).trim();
      const nameLower = nameStr.toLowerCase();
      if (nameLower === lower) {
        consider(740, true, 'Name', nameStr);
      } else {
        const nameRes = scoreNameMatch(nameStr, lower);
        if (nameRes.matched) {
          if (nameLower.startsWith(lower)) {
            consider(580, false, 'Name', nameStr);
          } else if (nameRes.tier === 'prefix_or_substring' || nameRes.score >= 70) {
            consider(540, false, 'Name', nameStr);
          } else {
            consider(380 + Math.min(80, Math.round(nameRes.score)), false, 'Name', nameStr);
          }
        }
      }
    }

    // 3. Phones (skip if query contains letters to avoid "+20" collisions like "P20")
    if (!hasLetters) {
      const phoneFields = [
        client.phone,
        client.normalized_phone,
        client.normalizedPhone,
        client.mobile,
        client.parentPhone,
        client.emergencyPhone,
      ].filter(Boolean);

      for (const rawPhone of phoneFields) {
        const phoneVal = String(rawPhone).trim();
        if (!phoneVal) continue;
        const phoneDigits = convertArabicNumerals(phoneVal).replace(/\D/g, '');
        const last10Phone = phoneDigits.length >= 10 ? phoneDigits.slice(-10) : phoneDigits;
        const last10Query = digitsOnly.length >= 10 ? digitsOnly.slice(-10) : digitsOnly;

        const isExactPhone =
          digitsOnly.length >= 8 &&
          (phoneDigits === digitsOnly ||
            last10Phone === last10Query ||
            phoneDigits.endsWith(digitsOnly));

        if (isExactPhone) {
          consider(760, true, 'Phone', phoneVal);
          break;
        }
        if (
          matchesPhoneSearch(phoneVal, trimmed) ||
          (digitsOnly.length >= 2 && phoneDigits.includes(digitsOnly)) ||
          phoneVal.toLowerCase().includes(lower)
        ) {
          consider(200, false, 'Phone', phoneVal);
          break;
        }
      }
    }

    // 4. Secondary fallback fields (Email, National ID, Branch, Package)
    if (bestScore === 0) {
      const email = String(client.email || '').trim();
      if (email && email.toLowerCase().includes(lower)) {
        consider(140, email.toLowerCase() === lower, 'Email', email);
      } else {
        const natId = String(client.nationalId || client.ssn || '').trim();
        if (natId && natId.toLowerCase().includes(cleanId)) {
          consider(130, natId.toLowerCase() === cleanId, 'National ID', natId);
        } else if (client.branch && String(client.branch).toLowerCase().includes(lower)) {
          consider(110, false, 'Branch', String(client.branch).trim());
        } else if (client.packageType && String(client.packageType).toLowerCase().includes(lower)) {
          consider(105, false, 'Package', String(client.packageType).trim());
        }
      }
    }

    if (bestScore > 0) {
      scored.push({
        client,
        score: bestScore,
        exact: bestExact,
        matchReason: bestReason,
        matchedValue: bestValue,
      });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.exact !== b.exact) return a.exact ? -1 : 1;
    const aActive = String(a.client.status || '').toLowerCase() === 'active' ? 1 : 0;
    const bActive = String(b.client.status || '').toLowerCase() === 'active' ? 1 : 0;
    if (bActive !== aActive) return bActive - aActive;
    if (a.matchedValue.length !== b.matchedValue.length) {
      return a.matchedValue.length - b.matchedValue.length;
    }
    return String(a.client.name || '').localeCompare(String(b.client.name || ''));
  });

  return limit > 0 ? scored.slice(0, limit) : scored;
}

export function isFreshLeadRecord(client: any, nowMs: number = Date.now()): boolean {
  if (!client || isExcludedClientRecord(client)) return false;
  if (client.isBlacklisted === true || String(client.status || '').trim().toLowerCase() === 'blacklisted') return false;
  if (client.outOfSelection === true) return false;
  const statusLower = String(client.status || '').trim().toLowerCase();
  if (statusLower !== 'lead') return false;
  const stageLower = String(client.stage || '').trim().toLowerCase();
  if (stageLower === '' || stageLower === 'new' || stageLower === 'fresh') return true;
  if (stageLower === 'lost' || stageLower === 'out of selection' || stageLower === 'converted' || stageLower === 'won') {
    return false;
  }
  const hasCall = Boolean(client.lastCall || client.lastCalledAt || client.lastCallDate || client.lastContactDate);
  if (!hasCall && client.createdAt) {
    const dt = new Date(client.createdAt).getTime();
    if (!Number.isNaN(dt) && nowMs - dt <= 7 * 86_400_000) return true;
  }
  return false;
}

export function getClientSearchBadge(client: any): {
  label: string;
  kind: 'fresh_lead' | 'lead' | 'active' | 'expired' | 'blacklisted' | 'other';
} {
  if (!client) return { label: 'Record', kind: 'other' };
  const statusLower = String(client.status || '').trim().toLowerCase();
  const repLower = String(client.salesName || client.salesRep || client.assignedTo || '').trim().toLowerCase();
  if (
    client.isBlacklisted === true ||
    statusLower === 'blacklisted' ||
    repLower === 'redgits-rep-black-list' ||
    /^black[\s_-]*list$/.test(repLower)
  ) {
    return { label: 'Blacklisted', kind: 'blacklisted' };
  }
  if (statusLower === 'lead') {
    return isFreshLeadRecord(client)
      ? { label: 'Fresh Lead', kind: 'fresh_lead' }
      : { label: 'Lead', kind: 'lead' };
  }
  if (statusLower === 'active' || statusLower === 'nearly expired') {
    return { label: client.status || 'Active', kind: 'active' };
  }
  if (statusLower === 'expired') {
    return { label: 'Expired', kind: 'expired' };
  }
  return { label: String(client.status || 'Member'), kind: 'other' };
}

export function formatLeadRegisteredCairo(client: any): string {
  const raw = client?.createdAt || client?.registeredAt || client?.created_at;
  if (!raw) return '—';
  const dt = new Date(raw);
  if (Number.isNaN(dt.getTime())) return '—';
  try {
    const datePart = new Intl.DateTimeFormat('en-GB', {
      day: '2-digit',
      month: 'short',
      timeZone: 'Africa/Cairo',
    }).format(dt);
    const timePart = new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZone: 'Africa/Cairo',
    }).format(dt);
    return `${datePart} · ${timePart}`;
  } catch {
    return dt.toISOString().slice(0, 10);
  }
}
