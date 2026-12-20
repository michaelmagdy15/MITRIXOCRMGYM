import { Package } from '../types';
import { convertArabicNumerals } from './phoneUtils';

export interface RankedPackageMatch {
  pkg: Package;
  score: number;
  matchReason: string;
}

const SYNONYM_MAP: Record<string, string[]> = {
  '1m': ['1 month', 'monthly', '30d', '30 days'],
  '1mo': ['1 month', 'monthly', '30d', '30 days'],
  monthly: ['1 month', 'monthly', '30'],
  '2m': ['2 month', '60d', '60 days'],
  '2mo': ['2 month', '60d', '60 days'],
  '3m': ['3 month', 'quarter', '90d', '90 days'],
  '3mo': ['3 month', 'quarter', '90d', '90 days'],
  quarter: ['3 month', 'quarter', '90'],
  '6m': ['6 month', 'half year', '180d', '180 days'],
  '6mo': ['6 month', 'half year', '180d', '180 days'],
  '12m': ['12 month', 'year', 'annual', '365d', '365 days'],
  '1y': ['12 month', '1 year', 'annual', '365'],
  '1yr': ['12 month', '1 year', 'annual', '365'],
  annual: ['12 month', 'year', 'annual', '365'],
  year: ['12 month', 'year', 'annual', '365'],
  pt: ['personal training', 'pt', 'private'],
  personal: ['personal training', 'pt'],
  private: ['personal training', 'pt', 'private', '1 on 1'],
  group: ['group', '3 to 5', 'partner', 'class'],
  grp: ['group', '3 to 5', 'partner'],
  partner: ['partner', 'partener', '2 persons', '2p'],
  partener: ['partner', '2 persons', '2p'],
  '2p': ['partner', '2 persons', '2p'],
  couple: ['partner', '2 persons'],
  '1on1': ['1 on 1', 'private', 'personal'],
  solo: ['1 on 1', 'private', 'personal'],
  individual: ['1 on 1', 'private', 'personal'],
  youth: ['youth', 'kids', 'junior'],
  kids: ['kids', 'youth', 'junior'],
  jr: ['junior', 'youth', 'kids'],
  junior: ['junior', 'youth', 'kids'],
  bezo: ['bezo', 'beezo', 'bizo'],
  beezo: ['bezo', 'beezo'],
  bizo: ['bezo', 'beezo'],
  mem: ['membership', 'basic', 'premium', 'month', 'early bird'],
  memb: ['membership', 'basic', 'premium', 'month', 'early bird'],
  membership: ['membership', 'memberships'],
  sub: ['membership', 'subscription'],
  basic: ['basic', 'membership'],
  prem: ['premium', 'membership'],
  premium: ['premium', 'membership'],
  early: ['early bird', 'early'],
  eb: ['early bird'],
  sgf: ['small group', 'sgf', 'mma'],
  ses: ['session', 'sessions'],
  sess: ['session', 'sessions'],
  session: ['session', 'sessions'],
  sessions: ['sessions', 'session'],
  s: ['session', 'sessions'],
  drop: ['drop', 'drop in', 'day pass', 'daypass', 'single', 'visit', 'complimentary'],
  dropin: ['drop', 'drop in', 'day pass', 'daypass', 'single', 'visit', 'complimentary'],
  day: ['day pass', 'daypass', 'drop'],
  daypass: ['day pass', 'daypass', 'drop'],
  single: ['single', 'drop', 'visit'],
  visit: ['visit', 'drop', 'day pass'],
  comp: ['complimentary', 'free'],
  free: ['complimentary', 'free'],
  physio: ['physiotherapy', 'physio', 'recovery'],
  recovery: ['recovery', 'physio', 'physiotherapy'],
  nut: ['nutrition', 'diet'],
  nutrition: ['nutrition', 'diet'],
  diet: ['nutrition', 'diet'],
  gym: ['gymnastics', 'gymnastic', 'membership'],
  gymn: ['gymnastics', 'gymnastic'],
  gymnastics: ['gymnastics', 'gymnastic'],
  class: ['classes', 'class', 'mma', 'pilates', 'ballet', 'yoga'],
  classes: ['classes', 'class'],
  pilates: ['pilates', 'mat pilates'],
  ballet: ['ballet', 'classes'],
  mma: ['mma', 'sgf', 'boxing', 'kickboxing'],
  box: ['boxing', 'kickboxing', 'mma'],
  boxing: ['boxing', 'kickboxing'],
  morning: ['morning', 'off peak', 'offpeak', 'am'],
  am: ['morning', 'am', 'off peak'],
  offpeak: ['morning', 'off peak', 'offpeak'],
  unlim: ['unlimited'],
  unlimited: ['unlimited'],
  open: ['unlimited', 'open'],
  primary: ['primary', 'membership'],
  secondary: ['secondary'],
};

const SEARCH_STOP_WORDS = new Set([
  'from',
  'to',
  'for',
  'of',
  'the',
  'and',
  'a',
  'an',
  'in',
  'with',
  'at',
  'by',
  'on',
  'persons',
  'person',
]);

/**
 * Normalizes package names & user search queries: handles Arabic numerals,
 * punctuation, glued tokens (1on1, 16s, 3-5, earlybird, dropin, 6months).
 */
export function normalizePackageSearchText(input: string): string {
  return convertArabicNumerals(input || '')
    .toLowerCase()
    .replace(/1\s*[:\-/]?\s*on\s*[:\-/]?\s*1|1\s*:\s*1/g, ' 1 on 1 ')
    .replace(/(\d+)\s*(?:to|-)\s*(\d+)/g, ' $1 to $2 ')
    .replace(/(\d+)\s*(?:ses|sess|sessions?)\b/g, ' $1 sessions ')
    .replace(/(\d+)\s*s\b/g, ' $1 sessions ')
    .replace(/(\d+)\s*(?:mo|mos|months?)\b/g, ' $1m ')
    .replace(/(\d+)\s*(?:y|yr|yrs|years?)\b/g, ' $1y ')
    .replace(/\bearly\s*bird\b/g, ' early bird ')
    .replace(/\bdrop\s*-?\s*in\b/g, ' drop in ')
    .replace(/[\[\]().,_/+|:-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function damerauLevenshtein(a: string, b: string): number {
  const alen = a.length;
  const blen = b.length;
  if (alen === 0) return blen;
  if (blen === 0) return alen;
  const dp: number[][] = Array.from({ length: alen + 1 }, () => new Array<number>(blen + 1).fill(0));
  for (let i = 0; i <= alen; i++) dp[i]![0] = i;
  for (let j = 0; j <= blen; j++) dp[0]![j] = j;
  for (let i = 1; i <= alen; i++) {
    const row = dp[i]!;
    const prev = dp[i - 1]!;
    const prev2 = i > 1 ? dp[i - 2]! : null;
    for (let j = 1; j <= blen; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let cell = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + cost);
      if (prev2 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        cell = Math.min(cell, prev2[j - 2]! + cost);
      }
      row[j] = cell;
    }
  }
  return dp[alen]![blen]!;
}

function isSubsequenceMatch(haystack: string, needle: string): boolean {
  if (needle.length < 3) return false;
  let j = 0;
  for (let i = 0; i < haystack.length && j < needle.length; i++) {
    if (haystack[i] === needle[j]) j++;
  }
  return j === needle.length;
}

function tokenTypoMatchesWords(tok: string, words: string[]): boolean {
  if (/^\d+$/.test(tok) || tok.length < 4) return false;
  const maxDist = tok.length >= 7 ? 2 : 1;
  for (const w of words) {
    if (w.length < 3 || /^\d+$/.test(w)) continue;
    if (Math.abs(w.length - tok.length) > maxDist) continue;
    if (damerauLevenshtein(tok, w) <= maxDist) return true;
  }
  return false;
}

function getPackageSearchCorpus(pkg: Package) {
  const name = String(pkg.name || '').trim();
  const rawLower = name.toLowerCase();
  const nameNormalized = normalizePackageSearchText(name);
  const catLower = String(pkg.category || '').toLowerCase();
  const catNormalized = normalizePackageSearchText(catLower);
  const teamLower = String(pkg.targetTeam || '').toLowerCase();
  const branchLower = String(pkg.branch || '').toLowerCase();
  const memberCatLower = String((pkg as any).memberCategory || '').toLowerCase();
  const hierarchyLower = String(pkg.hierarchy || '').toLowerCase();
  const legacyNameLower = String((pkg as any).legacyName || '').toLowerCase();
  const aliasesText = Array.isArray((pkg as any).searchAliases)
    ? (pkg as any).searchAliases.join(' ')
    : '';
  const aliasesNormalized = normalizePackageSearchText(`${legacyNameLower} ${aliasesText}`);
  const sessionsNum = Number(pkg.sessions ?? 0);
  const isUnlimited = pkg.sessions === -1 || pkg.sessions === 0;
  const sessionsStr = isUnlimited
    ? 'unlimited open 0'
    : `${sessionsNum} ${sessionsNum}s ${sessionsNum} ses ${sessionsNum} sessions`;
  const daysNum = Number(pkg.expiryDays ?? 0);
  const durationHints = [
    `${daysNum}d`,
    `${daysNum} days`,
    daysNum >= 28 && daysNum <= 35 ? '1 month 1m monthly' : '',
    daysNum >= 55 && daysNum <= 65 ? '2 month 2m' : '',
    daysNum >= 85 && daysNum <= 95 ? '3 month 3m quarter' : '',
    daysNum >= 175 && daysNum <= 190 ? '6 month 6m half' : '',
    daysNum >= 355 && daysNum <= 375 ? '12 month 12m 1 year 1y annual' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const isMorning =
    Boolean(pkg.isTimeRestricted) ||
    Boolean(pkg.allowedStartTime && pkg.allowedEndTime) ||
    rawLower.includes('morning') ||
    rawLower.includes('off-peak');
  const timeHints = isMorning ? 'morning off peak offpeak am' : '';
  const priceStr = String(pkg.price ?? '');

  // Note: intentionally omit Group/Private `type` noise so Personal Training Group packages match PT searches cleanly.
  const metaNormalized = normalizePackageSearchText(
    `${catNormalized} ${teamLower} ${branchLower} ${memberCatLower} ${hierarchyLower} ${aliasesNormalized} ${sessionsStr} ${durationHints} ${timeHints} ${priceStr}`
  );
  const fullNormalized = `${nameNormalized} ${metaNormalized}`.trim();
  const nameWords = nameNormalized ? nameNormalized.split(' ') : [];
  const allWords = Array.from(new Set(`${nameNormalized} ${catNormalized} ${metaNormalized}`.split(' ').filter(Boolean)));
  return {
    name,
    rawLower,
    nameNormalized,
    aliasesNormalized,
    catLower,
    catNormalized,
    fullNormalized,
    nameWords,
    allWords,
  };
}

function expandTokenVariants(tok: string): string[] {
  const aliases = SYNONYM_MAP[tok];
  const base = aliases ? [tok, ...aliases] : [tok];
  return Array.from(new Set(base.flatMap((x) => [x, normalizePackageSearchText(x)].filter(Boolean))));
}

function tokenHitsHaystack(variants: string[], haystack: string, words: string[]): 'exact' | 'typo' | null {
  for (const v of variants) {
    if (haystack.includes(v)) return 'exact';
  }
  for (const v of variants) {
    if (!v.includes(' ') && tokenTypoMatchesWords(v, words)) return 'typo';
  }
  return null;
}

/**
 * Ranks active packages for fast POS and member-profile package selection.
 * Supports forgiving multi-token queries ("pt 16", "16s pt", "1on1", "memebrship 6m",
 * "piltes", "morning 6m", "3m", "sgf", "bezo 12", "2500"), Arabic numeral normalization,
 * gym shorthand aliases, per-token typo tolerance, and partial-match fallback.
 */
export function rankPackagesForSearch(
  packages: Package[],
  rawQuery: string,
  limit = 100
): RankedPackageMatch[] {
  const rawClean = convertArabicNumerals(rawQuery || '').trim().toLowerCase();
  const normalized = normalizePackageSearchText(rawQuery || '');
  if (!normalized && !rawClean) {
    return packages.slice(0, limit).map((pkg) => ({ pkg, score: 0, matchReason: '' }));
  }

  const rawTokens = (normalized || rawClean)
    .split(/[\s,+/|]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  if (rawTokens.length === 0) {
    return packages.slice(0, limit).map((pkg) => ({ pkg, score: 0, matchReason: '' }));
  }

  const nonStopTokens =
    rawTokens.length > 1
      ? rawTokens.filter((t) => /^\d+$/.test(t) || !SEARCH_STOP_WORDS.has(t))
      : rawTokens;
  const tokens = nonStopTokens.length > 0 ? nonStopTokens : rawTokens;

  const expandedTokens = tokens.map((tok) => ({ tok, variants: expandTokenVariants(tok) }));

  const strictMatches: RankedPackageMatch[] = [];
  const partialOrFuzzy: RankedPackageMatch[] = [];

  for (const pkg of packages) {
    const corpus = getPackageSearchCorpus(pkg);

    let exactHits = 0;
    let typoHits = 0;
    let nameHits = 0;
    let literalNameHits = 0;

    for (const { tok, variants } of expandedTokens) {
      const hit = tokenHitsHaystack(variants, corpus.fullNormalized, corpus.allWords);
      if (hit === 'exact') exactHits++;
      else if (hit === 'typo') typoHits++;

      if (tokenHitsHaystack(variants, corpus.nameNormalized, corpus.nameWords)) {
        nameHits++;
      } else if (corpus.aliasesNormalized && corpus.aliasesNormalized.includes(tok)) {
        nameHits++;
      }
      if (corpus.nameWords.some((w) => w === tok) || corpus.nameNormalized.includes(tok)) {
        literalNameHits++;
      }
    }

    const totalHits = exactHits + typoHits;
    const oldRatePenalty = corpus.rawLower.includes('old rate') ? -150 : 0;

    if (totalHits === expandedTokens.length) {
      let score = typoHits > 0 ? 520 : 620;
      let matchReason = typoHits > 0 ? 'Smart Match' : 'Metadata';

      if (corpus.rawLower === rawClean || corpus.nameNormalized === normalized) {
        score = 1000;
        matchReason = 'Exact Name';
      } else if (corpus.rawLower.startsWith(rawClean) || corpus.nameNormalized.startsWith(normalized)) {
        score = 890;
        matchReason = 'Name Prefix';
      } else if (nameHits === expandedTokens.length) {
        score = typoHits > 0 ? 680 : literalNameHits === expandedTokens.length ? 830 : 750;
        matchReason = typoHits > 0 ? 'Typo Match' : 'Name';
      } else if (corpus.catLower.startsWith(rawClean) || corpus.catNormalized.startsWith(normalized)) {
        score = 720;
        matchReason = 'Category';
      }

      // Strongly prioritize literal typed tokens over expanded synonym hits
      for (const { tok, variants } of expandedTokens) {
        if (corpus.nameWords.some((w) => w === tok)) {
          score += 140;
        } else if (corpus.nameWords.some((w) => w.startsWith(tok)) || corpus.nameNormalized.includes(tok)) {
          score += 90;
        } else if (corpus.aliasesNormalized && corpus.aliasesNormalized.includes(tok)) {
          score += 65;
        } else {
          for (const v of variants) {
            if (corpus.nameWords.some((w) => w === v)) {
              score += 15;
              break;
            } else if (corpus.nameWords.some((w) => w.startsWith(v))) {
              score += 10;
              break;
            }
          }
        }

        if (/^\d+$/.test(tok) && Number(pkg.sessions) === Number(tok)) {
          score += 80;
        }
      }

      if (tokens.length === 1 && String(pkg.price ?? '') === rawClean) {
        score = Math.max(score, 820);
        matchReason = 'Price';
      }

      score += oldRatePenalty;
      strictMatches.push({ pkg, score, matchReason });
      continue;
    }

    // Closest partial multi-token fallback OR subsequence typo fallback so users never hit dead empty lists
    if (totalHits > 0) {
      const coverage = totalHits / expandedTokens.length;
      const baseScore = 240 + Math.round(coverage * 220) + literalNameHits * 60 + (nameHits > 0 ? 40 : 0) + oldRatePenalty;
      partialOrFuzzy.push({ pkg, score: baseScore, matchReason: 'Closest Match' });
      continue;
    }

    const compactName = corpus.nameNormalized.replace(/\s+/g, '');
    const compactQuery = normalized.replace(/\s+/g, '');
    if (compactQuery.length >= 4 && isSubsequenceMatch(compactName, compactQuery)) {
      partialOrFuzzy.push({ pkg, score: 210 + oldRatePenalty, matchReason: 'Fuzzy' });
    }
  }

  const results = strictMatches.length > 0 ? strictMatches : partialOrFuzzy;
  results.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const aPrimary = String(a.pkg.hierarchy || '') === 'Primary' ? 1 : 0;
    const bPrimary = String(b.pkg.hierarchy || '') === 'Primary' ? 1 : 0;
    if (bPrimary !== aPrimary) return bPrimary - aPrimary;
    if (a.pkg.name.length !== b.pkg.name.length) return a.pkg.name.length - b.pkg.name.length;
    return (a.pkg.price || 0) - (b.pkg.price || 0);
  });

  return limit > 0 ? results.slice(0, limit) : results;
}

export type PackageSubTypeFilter =
  | 'ALL'
  | 'Primary'
  | 'Secondary'
  | 'Group'
  | 'Partner'
  | 'Private'
  | 'Youth';

export type PackageTimeFilter = 'ALL' | 'AM' | 'FULL_DAY';

export function matchesPackageSubTypeFilter(
  pkg: Package,
  subType: PackageSubTypeFilter,
  effectiveHierarchy?: string
): boolean {
  if (!subType || subType === 'ALL') return true;
  const n = String(pkg.name || '').toLowerCase();
  const h = String(effectiveHierarchy || pkg.hierarchy || '').trim();
  switch (subType) {
    case 'Primary':
      return h === 'Primary';
    case 'Secondary':
      return h === 'Secondary';
    case 'Group':
      return /group|3\s*to\s*5|class/i.test(n) || String(pkg.type || '') === 'Group';
    case 'Partner':
      return /partner|partener|2\s*persons/i.test(n);
    case 'Private':
      return /private|1\s*on\s*1|1on1/i.test(n) || String(pkg.type || '') === 'Private';
    case 'Youth':
      return /youth|kids|junior/i.test(n);
    default:
      return true;
  }
}

export function matchesPackageTimeFilter(pkg: Package, timeFilter: PackageTimeFilter): boolean {
  if (!timeFilter || timeFilter === 'ALL') return true;
  const n = String(pkg.name || '').toLowerCase();
  const isAm = Boolean(pkg.isTimeRestricted) || /\b(am|morning|off[- ]?peak)\b/i.test(n);
  return timeFilter === 'AM' ? isAm : !isAm;
}
