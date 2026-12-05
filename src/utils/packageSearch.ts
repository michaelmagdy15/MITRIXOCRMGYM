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
  'monthly': ['1 month', 'monthly', '30'],
  '2m': ['2 month', '60d', '60 days'],
  '2mo': ['2 month', '60d', '60 days'],
  '3m': ['3 month', 'quarter', '90d', '90 days'],
  '3mo': ['3 month', 'quarter', '90d', '90 days'],
  'quarter': ['3 month', 'quarter', '90'],
  '6m': ['6 month', 'half year', '180d', '180 days'],
  '6mo': ['6 month', 'half year', '180d', '180 days'],
  '12m': ['12 month', 'year', 'annual', '365d', '365 days'],
  '1y': ['12 month', '1 year', 'annual', '365'],
  '1yr': ['12 month', '1 year', 'annual', '365'],
  'annual': ['12 month', 'year', 'annual', '365'],
  'year': ['12 month', 'year', 'annual', '365'],
  'pt': ['personal training', 'private', 'pt'],
  'private': ['personal training', 'private', 'pt'],
  'sgf': ['small group', 'sgf'],
  'ses': ['session', 'sessions'],
  'sess': ['session', 'sessions'],
  'drop': ['drop', 'drop in', 'drop-in', 'day pass', 'daypass', 'single', 'visit', 'complimentary'],
  'dropin': ['drop', 'drop in', 'drop-in', 'day pass', 'daypass', 'single', 'visit', 'complimentary'],
  'day': ['day pass', 'daypass', 'drop'],
  'daypass': ['day pass', 'daypass', 'drop'],
  'single': ['single', 'drop', 'visit'],
  'visit': ['visit', 'drop', 'day pass'],
  'physio': ['physiotherapy', 'physio', 'recovery'],
  'nut': ['nutrition', 'diet'],
  'diet': ['nutrition', 'diet'],
  'gymn': ['gymnastics', 'gymnastic'],
  'morning': ['morning', 'off-peak', 'offpeak', 'am'],
  'am': ['morning', 'am', 'off-peak'],
  'offpeak': ['morning', 'off-peak', 'offpeak'],
  'unlim': ['unlimited'],
  'unlimited': ['unlimited'],
  'open': ['unlimited', 'open'],
  'primary': ['primary', 'membership'],
  'secondary': ['secondary'],
};

function isSubsequenceMatch(haystack: string, needle: string): boolean {
  if (needle.length < 3) return false;
  let j = 0;
  for (let i = 0; i < haystack.length && j < needle.length; i++) {
    if (haystack[i] === needle[j]) j++;
  }
  return j === needle.length;
}

function getPackageSearchCorpus(pkg: Package) {
  const name = String(pkg.name || '').trim();
  const nameLower = name.toLowerCase();
  const catLower = String(pkg.category || '').toLowerCase();
  const teamLower = String(pkg.targetTeam || '').toLowerCase();
  const typeLower = String(pkg.type || '').toLowerCase();
  const branchLower = String(pkg.branch || '').toLowerCase();
  const memberCatLower = String((pkg as any).memberCategory || '').toLowerCase();
  const hierarchyLower = String(pkg.hierarchy || '').toLowerCase();
  const sessionsNum = Number(pkg.sessions ?? 0);
  const isUnlimited = pkg.sessions === -1 || pkg.sessions === 0;
  const sessionsStr = isUnlimited ? 'unlimited open 0' : `${sessionsNum} ${sessionsNum}s ${sessionsNum} ses ${sessionsNum} sessions`;
  const daysNum = Number(pkg.expiryDays ?? 0);
  const durationHints = [
    `${daysNum}d`,
    `${daysNum} days`,
    daysNum >= 28 && daysNum <= 35 ? '1 month 1m monthly' : '',
    daysNum >= 55 && daysNum <= 65 ? '2 month 2m' : '',
    daysNum >= 85 && daysNum <= 95 ? '3 month 3m quarter' : '',
    daysNum >= 175 && daysNum <= 190 ? '6 month 6m half' : '',
    daysNum >= 355 && daysNum <= 375 ? '12 month 12m 1 year annual' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const isMorning =
    Boolean(pkg.isTimeRestricted) ||
    Boolean(pkg.allowedStartTime && pkg.allowedEndTime) ||
    nameLower.includes('morning') ||
    nameLower.includes('off-peak');
  const timeHints = isMorning ? 'morning off-peak offpeak am' : '';
  const priceStr = String(pkg.price ?? '');

  const metaLower = `${catLower} ${teamLower} ${typeLower} ${branchLower} ${memberCatLower} ${hierarchyLower} ${sessionsStr} ${durationHints} ${timeHints} ${priceStr}`;
  return { name, nameLower, catLower, metaLower, isMorning, isUnlimited, sessionsNum, daysNum };
}

function tokenMatches(variants: string[], haystack: string): boolean {
  for (const v of variants) {
    if (haystack.includes(v)) return true;
  }
  return false;
}

/**
 * Ranks active packages for fast POS and member-profile package selection.
 * Supports multi-token queries ("pt 12", "morning 6m", "3m", "sgf", "drop", "2500"),
 * Arabic numeral normalization, gym shorthand aliases, and typo-tolerant fallback.
 */
export function rankPackagesForSearch(
  packages: Package[],
  rawQuery: string,
  limit = 100
): RankedPackageMatch[] {
  const normalized = convertArabicNumerals(rawQuery || '').trim().toLowerCase();
  if (!normalized) {
    return packages.slice(0, limit).map((pkg) => ({ pkg, score: 0, matchReason: '' }));
  }

  const tokens = normalized
    .split(/[\s,+/|]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  if (tokens.length === 0) {
    return packages.slice(0, limit).map((pkg) => ({ pkg, score: 0, matchReason: '' }));
  }

  const expandedTokens = tokens.map((tok) => {
    const aliases = SYNONYM_MAP[tok];
    return aliases ? Array.from(new Set([tok, ...aliases])) : [tok];
  });

  const strictMatches: RankedPackageMatch[] = [];
  const fuzzyFallback: RankedPackageMatch[] = [];

  for (const pkg of packages) {
    const corpus = getPackageSearchCorpus(pkg);
    const fullHaystack = `${corpus.nameLower} ${corpus.metaLower}`;

    const allTokensHitFull = expandedTokens.every((variants) => tokenMatches(variants, fullHaystack));
    if (allTokensHitFull) {
      let score = 600;
      let matchReason = 'Metadata';

      const allTokensHitName = expandedTokens.every((variants) => tokenMatches(variants, corpus.nameLower));

      if (corpus.nameLower === normalized) {
        score = 1000;
        matchReason = 'Exact Name';
      } else if (corpus.nameLower.startsWith(normalized)) {
        score = 890;
        matchReason = 'Name Prefix';
      } else if (allTokensHitName) {
        score = 780;
        matchReason = 'Name';
      } else if (corpus.catLower.startsWith(normalized)) {
        score = 720;
        matchReason = 'Category';
      }

      // Word-boundary bonus + exact number match inside name (e.g. "12" in "12 PT Sessions")
      const nameWords = corpus.nameLower.split(/[\s\-_()/]+/);
      for (const variants of expandedTokens) {
        for (const v of variants) {
          if (nameWords.some((w) => w === v)) {
            score += 30;
            break;
          } else if (nameWords.some((w) => w.startsWith(v))) {
            score += 15;
            break;
          }
        }
      }

      if (tokens.length === 1 && String(pkg.price ?? '') === normalized) {
        score = Math.max(score, 820);
        matchReason = 'Price';
      }

      strictMatches.push({ pkg, score, matchReason });
      continue;
    }

    // Typo-tolerant fallback on package name for single-word queries >= 4 chars
    if (normalized.length >= 4 && isSubsequenceMatch(corpus.nameLower.replace(/\s+/g, ''), normalized.replace(/\s+/g, ''))) {
      fuzzyFallback.push({ pkg, score: 380, matchReason: 'Fuzzy' });
    }
  }

  const results = strictMatches.length > 0 ? strictMatches : fuzzyFallback;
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
