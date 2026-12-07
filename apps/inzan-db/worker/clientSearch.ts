import type { StoredDoc } from '../shared/queryEngine';

export interface ParsedClientSearchQuery {
  normalized: string;
  tokens: string[];
  digitsOnly: string;
  coreDigits: string;
  isNumericLike: boolean;
}

const ARABIC_ZERO = 0x0660;
const PERSIAN_ZERO = 0x06f0;

export function toAsciiDigits(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code >= ARABIC_ZERO && code <= ARABIC_ZERO + 9) {
      out += String.fromCharCode(48 + (code - ARABIC_ZERO));
    } else if (code >= PERSIAN_ZERO && code <= PERSIAN_ZERO + 9) {
      out += String.fromCharCode(48 + (code - PERSIAN_ZERO));
    } else {
      out += input[i];
    }
  }
  return out;
}

export function normalizeClientSearchQuery(raw: string): ParsedClientSearchQuery {
  const normalized = toAsciiDigits(String(raw || ''))
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  const tokens = normalized ? normalized.split(' ').filter(Boolean).slice(0, 6) : [];
  const digitsOnly = normalized.replace(/\D/g, '');
  let coreDigits = digitsOnly;
  if (digitsOnly.startsWith('20') && digitsOnly.length >= 10) {
    coreDigits = digitsOnly.slice(2);
  } else if (digitsOnly.startsWith('0') && digitsOnly.length >= 9) {
    coreDigits = digitsOnly.slice(1);
  }
  const hasLetters = /[a-z\u0600-\u06ff]/i.test(normalized);
  const isNumericLike = Boolean(digitsOnly) && !hasLetters;

  return { normalized, tokens, digitsOnly, coreDigits, isNumericLike };
}

export function escapeSqlLike(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

export function buildClientSearchSql(parsed: ParsedClientSearchQuery): {
  whereClause: string;
  binds: string[];
} {
  const clauses: string[] = ['col_path = ?'];
  const binds: string[] = ['clients'];

  const tokenClauses: string[] = [];
  const tokenBinds: string[] = [];
  for (const t of parsed.tokens) {
    const pattern = `%${escapeSqlLike(t)}%`;
    tokenClauses.push(`(LOWER(doc_id) LIKE ? ESCAPE '\\' OR LOWER(data) LIKE ? ESCAPE '\\')`);
    tokenBinds.push(pattern, pattern);
  }

  if (parsed.isNumericLike && parsed.coreDigits.length >= 3) {
    const corePattern = `%${escapeSqlLike(parsed.coreDigits)}%`;
    if (tokenClauses.length > 1) {
      clauses.push(
        `((LOWER(doc_id) LIKE ? ESCAPE '\\' OR LOWER(data) LIKE ? ESCAPE '\\') OR (${tokenClauses.join(' AND ')}))`
      );
      binds.push(corePattern, corePattern, ...tokenBinds);
    } else {
      clauses.push(`(LOWER(doc_id) LIKE ? ESCAPE '\\' OR LOWER(data) LIKE ? ESCAPE '\\')`);
      binds.push(corePattern, corePattern);
    }
  } else if (tokenClauses.length > 0) {
    clauses.push(...tokenClauses);
    binds.push(...tokenBinds);
  }

  return {
    whereClause: clauses.join(' AND '),
    binds,
  };
}

function normVal(v: unknown): string {
  if (v === null || v === undefined) return '';
  return toAsciiDigits(String(v)).trim().toLowerCase();
}

export function scoreClientDocMatch(
  doc: StoredDoc,
  parsed: ParsedClientSearchQuery,
  scope: 'id' | 'all'
): number {
  if (!parsed.normalized) return 0;
  const d = doc.data || {};
  const q = parsed.normalized;
  const { tokens, digitsOnly, coreDigits, isNumericLike } = parsed;

  let best = 0;

  const idCandidates: string[] = [
    normVal(doc.id),
    normVal(d.memberId),
    normVal(d.barcode),
    normVal(d.leadId),
    normVal(d.accountNumber),
    normVal(d.redgitsId),
    normVal(d.memberCodePrefix),
  ];
  if (Array.isArray(d.secondaryBarcodes)) {
    for (const b of d.secondaryBarcodes) {
      const s = normVal(b);
      if (s) idCandidates.push(s);
    }
  }

  for (const val of idCandidates) {
    if (!val) continue;
    if (val === q || (isNumericLike && digitsOnly && val.replace(/\D/g, '') === digitsOnly)) {
      best = Math.max(best, 1000);
    } else if (val.startsWith(q)) {
      best = Math.max(best, 750);
    } else if (val.includes(q)) {
      best = Math.max(best, 520);
    } else if (isNumericLike && coreDigits.length >= 3 && val.replace(/\D/g, '').includes(coreDigits)) {
      best = Math.max(best, 480);
    }
  }

  if (scope === 'all') {
    const phoneVals = [normVal(d.phone), normVal(d.normalized_phone)].filter(Boolean);
    for (const p of phoneVals) {
      const pDigits = p.replace(/\D/g, '');
      if (isNumericLike && digitsOnly) {
        if (pDigits === digitsOnly || (coreDigits.length >= 6 && pDigits.endsWith(coreDigits))) {
          best = Math.max(best, 950);
        } else if (coreDigits.length >= 3 && pDigits.includes(coreDigits)) {
          best = Math.max(best, 650);
        }
      }
      if (p.includes(q)) {
        best = Math.max(best, 620);
      }
    }

    const name = normVal(d.name);
    if (name) {
      if (name === q) {
        best = Math.max(best, 900);
      } else if (name.startsWith(q)) {
        best = Math.max(best, 720);
      } else if (name.includes(q)) {
        best = Math.max(best, 560);
      } else if (tokens.length > 0 && tokens.every((t) => name.includes(t))) {
        const nameWords = name.split(/\s+/);
        const allStartsWith = tokens.every((t) => nameWords.some((w) => w.startsWith(t)));
        best = Math.max(best, allStartsWith ? 500 : 420);
      }
    }

    const secondaryFields = [normVal(d.email), normVal(d.nationalId)].filter(Boolean);
    for (const f of secondaryFields) {
      if (f === q) {
        best = Math.max(best, 800);
      } else if (f.includes(q) || (tokens.length > 1 && tokens.every((t) => f.includes(t)))) {
        best = Math.max(best, 410);
      }
    }

    const pkgHay = [
      normVal(d.package),
      normVal(d.activePackage),
      Array.isArray(d.packages)
        ? d.packages.map((p: any) => normVal(p?.name || p?.packageName || '')).join(' ')
        : '',
    ]
      .filter(Boolean)
      .join(' ');
    if (pkgHay && tokens.length > 0 && tokens.every((t) => pkgHay.includes(t))) {
      best = Math.max(best, 180);
    }
  }

  if (best === 0) return 0;

  // Prefer non-merged primary active profiles
  if (d.mergedInto) {
    best = Math.max(1, best - 250);
  } else if (d.status === 'Active') {
    best += 15;
  }

  return best;
}
