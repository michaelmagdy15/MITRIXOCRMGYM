import type { StoredDoc } from '../shared/queryEngine';

export type D1QueryExecutor = Pick<D1Database, 'prepare' | 'batch'>;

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

export function projectSlimClientDoc(item: StoredDoc): StoredDoc {
  const d = item.data;
  if (!d || typeof d !== 'object') return item;
  const {
    freezeHistory,
    freezeLogs,
    documents,
    comments,
    interactions,
    legacyNotes,
    rawRedgits,
    ...rest
  } = d as Record<string, unknown>;
  if (
    typeof rest.pendingPhotoURL === 'string' &&
    rest.pendingPhotoURL.startsWith('data:image') &&
    rest.pendingPhotoURL.length > 2048
  ) {
    rest.pendingPhotoURL = '__INLINE_PENDING_PHOTO__';
  }
  if (rest.freezeCount === undefined) {
    const histCount = Array.isArray(freezeHistory)
      ? freezeHistory.length
      : Array.isArray(freezeLogs)
      ? freezeLogs.length
      : 0;
    if (histCount > 0) rest.freezeCount = histCount;
  }
  return { ...item, data: rest };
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

  const mIdVal = normVal(d.memberId);
  const redgitsVal = normVal(d.redgitsId);
  const cardVal = normVal(d.cardId);
  const isLegacyAlias = (val: string) =>
    Boolean(mIdVal && val && val !== mIdVal && (val === redgitsVal || val === cardVal));

  const barcodeVal = normVal(d.barcode);
  const nonLegacySec: string[] = [];
  const legacySec: string[] = [];
  if (Array.isArray(d.secondaryBarcodes)) {
    for (const b of d.secondaryBarcodes) {
      const s = normVal(b);
      if (!s) continue;
      if (isLegacyAlias(s)) legacySec.push(s);
      else nonLegacySec.push(s);
    }
  }
  if (Array.isArray(d.mergedMemberIds)) {
    for (const m of d.mergedMemberIds) {
      const s = normVal(m);
      if (s && !nonLegacySec.includes(s)) nonLegacySec.push(s);
    }
  }

  const idTiers: Array<{ values: string[]; exact: number; starts: number; includes: number; coreSub: number }> = [
    { values: [mIdVal], exact: 1200, starts: 760, includes: 540, coreSub: 480 },
    {
      values: barcodeVal && !isLegacyAlias(barcodeVal) ? [barcodeVal] : [],
      exact: 1120,
      starts: 720,
      includes: 510,
      coreSub: 460,
    },
    { values: [normVal(d.accountNumber), normVal(d.leadId)], exact: 1060, starts: 700, includes: 500, coreSub: 450 },
    { values: nonLegacySec, exact: 980, starts: 660, includes: 480, coreSub: 430 },
    {
      values: [
        normVal(doc.id),
        redgitsVal,
        cardVal,
        normVal(d.memberCodePrefix),
        barcodeVal && isLegacyAlias(barcodeVal) ? barcodeVal : '',
        ...legacySec,
      ],
      exact: 820,
      starts: 580,
      includes: 420,
      coreSub: 380,
    },
  ];

  for (const tier of idTiers) {
    for (const val of tier.values) {
      if (!val) continue;
      if (val === q || (isNumericLike && digitsOnly && val.replace(/\D/g, '') === digitsOnly)) {
        best = Math.max(best, tier.exact);
      } else if (val.startsWith(q)) {
        best = Math.max(best, tier.starts);
      } else if (val.includes(q)) {
        best = Math.max(best, tier.includes);
      } else if (isNumericLike && coreDigits.length >= 3 && val.replace(/\D/g, '').includes(coreDigits)) {
        best = Math.max(best, tier.coreSub);
      }
    }
  }

  if (scope === 'all') {
    const phoneVals = [normVal(d.phone), normVal(d.normalized_phone), normVal(d.mobile), normVal(d.whatsapp), normVal(d.parentPhone)].filter(Boolean);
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
  const rawPhones = [normVal(d.phone), normVal(d.normalized_phone), normVal(d.mobile), normVal(d.whatsapp), normVal(d.parentPhone)].filter(Boolean);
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
  if (Array.isArray(d.mergedMemberIds)) {
    for (const m of d.mergedMemberIds) {
      const s = normVal(m);
      if (s) {
        identifierSet.add(s);
        const compact = s.replace(/\D/g, '');
        if (compact) identifierSet.add(compact);
      }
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

export function buildDeleteClientFtsStmt(db: D1QueryExecutor, docId: string): D1PreparedStatement {
  return db
    .prepare(
      `DELETE FROM clients_search_fts WHERE rowid IN (SELECT fts_rowid FROM clients_fts_rowids WHERE doc_id = ?)`
    )
    .bind(docId);
}

export function buildDeleteClientFtsStmts(db: D1QueryExecutor, docId: string): D1PreparedStatement[] {
  return [
    buildDeleteClientFtsStmt(db, docId),
    db.prepare(`DELETE FROM clients_fts_rowids WHERE doc_id = ?`).bind(docId),
  ];
}

export function buildSyncClientFtsStmts(
  db: D1QueryExecutor,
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
    db
      .prepare(`INSERT OR REPLACE INTO clients_fts_rowids (doc_id, fts_rowid) VALUES (?, last_insert_rowid())`)
      .bind(f.docId),
  ];
}

export interface PaymentsPageFilters {
  dateFrom?: string;
  dateTo?: string;
  q?: string;
  branch?: string;
  clientId?: string;
  method?: string;
  status?: string;
}

export const PAYMENT_EFFECTIVE_COLLECTED_SQL =
  "MIN(COALESCE(CAST(json_extract(data, '$.amount_paid') AS REAL), CAST(json_extract(data, '$.amount') AS REAL), 0), COALESCE(CAST(json_extract(data, '$.amount') AS REAL), CAST(json_extract(data, '$.amount_paid') AS REAL), 0))";

export function buildPaymentsPageSql(filters: PaymentsPageFilters): {
  whereClause: string;
  binds: unknown[];
} {
  const clauses: string[] = [
    "col_path = 'payments'",
    "(json_extract(data, '$.deleted_at') IS NULL OR LOWER(COALESCE(json_extract(data, '$.status'), '')) = 'refunded')",
  ];
  const binds: unknown[] = [];

  const dateFrom = (filters.dateFrom || '').trim().slice(0, 10);
  const dateTo = (filters.dateTo || '').trim().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
    clauses.push("substr(COALESCE(json_extract(data, '$.date'), ''), 1, 10) >= ?");
    binds.push(dateFrom);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
    clauses.push("substr(COALESCE(json_extract(data, '$.date'), ''), 1, 10) <= ?");
    binds.push(dateTo);
  }
  const clientId = (filters.clientId || '').trim();
  if (clientId) {
    clauses.push("json_extract(data, '$.clientId') = ?");
    binds.push(clientId);
  }
  const branch = (filters.branch || '').trim();
  if (branch && branch.toLowerCase() !== 'all') {
    clauses.push("json_extract(data, '$.branch') = ?");
    binds.push(branch);
  }
  const method = (filters.method || '').trim().toLowerCase();
  if (method && method !== 'all') {
    clauses.push("LOWER(COALESCE(json_extract(data, '$.method'), '')) LIKE ? ESCAPE '\\'");
    binds.push(`%${escapeSqlLike(method)}%`);
  }
  const status = (filters.status || '').trim().toLowerCase();
  if (status && status !== 'all') {
    clauses.push("LOWER(COALESCE(json_extract(data, '$.status'), 'paid')) = ?");
    binds.push(status);
  }
  const q = toAsciiDigits((filters.q || '').trim()).toLowerCase();
  if (q) {
    const pattern = `%${escapeSqlLike(q)}%`;
    clauses.push(
      "(LOWER(COALESCE(json_extract(data, '$.clientName'), '') || ' ' || COALESCE(json_extract(data, '$.client_name'), '') || ' ' || COALESCE(json_extract(data, '$.packageType'), '') || ' ' || COALESCE(json_extract(data, '$.receiptNumber'), '') || ' ' || COALESCE(json_extract(data, '$.memberId'), '') || ' ' || doc_id) LIKE ? ESCAPE '\\')"
    );
    binds.push(pattern);
  }

  return {
    whereClause: clauses.join(' AND '),
    binds,
  };
}

export function normalizeEgyptPhoneWorker(rawPhone: string): string {
  const digits = toAsciiDigits(String(rawPhone || '')).replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('20') && digits.length >= 12) return `+${digits}`;
  if (digits.startsWith('01') && digits.length === 11) return `+2${digits}`;
  if (digits.startsWith('1') && digits.length === 10) return `+20${digits}`;
  return digits.length >= 9 ? `+${digits}` : '';
}

export function getMemberCodeVariantsWorker(rawCode: string): string[] {
  const clean = toAsciiDigits(String(rawCode || '')).trim();
  if (!clean) return [];
  const upper = clean.toUpperCase();
  const stripped = upper.replace(/^INZ-/i, '').replace(/^#/, '');
  return Array.from(new Set([clean, upper, stripped, `INZ-${stripped}`].filter(Boolean)));
}
