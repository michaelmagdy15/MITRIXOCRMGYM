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

export interface ClientFtsFields {
  docId: string;
  name: string;
  phone: string;
  memberId: string;
  identifiers: string;
  email: string;
  packagesText: string;
}

export function extractClientFtsFields(
  docId: string,
  data: Record<string, unknown>
): ClientFtsFields {
  const d = data || {};
  const rawPhones = [normVal(d.phone), normVal(d.normalized_phone)].filter(Boolean);
  const phoneTokens = new Set<string>();
  for (const p of rawPhones) {
    phoneTokens.add(p);
    const digits = p.replace(/\D/g, '');
    if (digits) {
      phoneTokens.add(digits);
      if (digits.startsWith('20') && digits.length >= 10) {
        phoneTokens.add(digits.slice(2));
        phoneTokens.add(`0${digits.slice(2)}`);
      } else if (digits.startsWith('0') && digits.length >= 9) {
        phoneTokens.add(digits.slice(1));
      }
    }
  }

  const memberId = [normVal(d.memberId), normVal(d.memberCodePrefix)].filter(Boolean).join(' ');

  const identifierSet = new Set<string>();
  for (const cand of [
    docId,
    d.memberId,
    d.barcode,
    d.leadId,
    d.accountNumber,
    d.redgitsId,
    d.nationalId,
    d.memberCodePrefix,
  ]) {
    const s = normVal(cand);
    if (s) {
      identifierSet.add(s);
      const compact = s.replace(/\D/g, '');
      if (compact) identifierSet.add(compact);
    }
  }
  if (Array.isArray(d.secondaryBarcodes)) {
    for (const b of d.secondaryBarcodes) {
      const s = normVal(b);
      if (s) identifierSet.add(s);
    }
  }

  const pkgNames = Array.isArray(d.packages)
    ? d.packages.map((p: any) => normVal(p?.name || p?.packageName || '')).filter(Boolean).join(' ')
    : '';
  const packagesText = [normVal(d.package), normVal(d.activePackage), pkgNames]
    .filter(Boolean)
    .join(' ');

  return {
    docId,
    name: normVal(d.name),
    phone: Array.from(phoneTokens).join(' '),
    memberId,
    identifiers: Array.from(identifierSet).join(' '),
    email: normVal(d.email),
    packagesText,
  };
}

/**
 * Generates a safe FTS5 MATCH query string using quoted prefix tokens so special characters
 * or boolean keywords (AND/OR/NOT) never cause FTS5 syntax errors.
 */
export function buildFtsMatchQuery(
  parsed: ParsedClientSearchQuery,
  scope: 'id' | 'all'
): string | null {
  if (!parsed.normalized) return null;

  const rawTokens =
    parsed.isNumericLike && parsed.coreDigits.length >= 3
      ? [parsed.coreDigits]
      : parsed.tokens;

  const cleanTokens = rawTokens
    .map((t) =>
      t
        .replace(/["*:^(){}[\]]/g, '')
        .replace(/[^a-z0-9\u0600-\u06ff@.+\-_]/gi, ' ')
        .trim()
    )
    .flatMap((chunk) => chunk.split(/\s+/))
    .filter((t) => t.length >= 1)
    .slice(0, 6);

  if (cleanTokens.length === 0) return null;

  return cleanTokens
    .map((tok) => {
      const quoted = `"${tok}"*`;
      return scope === 'id' ? `{member_id identifiers}:${quoted}` : quoted;
    })
    .join(' ');
}

export function buildDeleteClientFtsStmt(db: D1Database, docId: string): D1PreparedStatement {
  return db.prepare(`DELETE FROM clients_search_fts WHERE doc_id = ?`).bind(docId);
}

export function buildSyncClientFtsStmts(
  db: D1Database,
  docId: string,
  data: Record<string, unknown>
): D1PreparedStatement[] {
  const f = extractClientFtsFields(docId, data);
  return [
    buildDeleteClientFtsStmt(db, docId),
    db
      .prepare(
        `INSERT INTO clients_search_fts (doc_id, name, phone, member_id, identifiers, email, packages_text)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(f.docId, f.name, f.phone, f.memberId, f.identifiers, f.email, f.packagesText),
  ];
}
