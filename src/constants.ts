export const PACKAGES = [
  { name: '10 Session PT', sessions: 10, price: 5700, expiryDays: 35 },
  { name: '20 Session PT', sessions: 20, price: 9700, expiryDays: 70 },
  { name: '10S GT Kids', sessions: 10, price: 2000, expiryDays: 35 },
  { name: '20S GT Kids', sessions: 20, price: 3150, expiryDays: 70 },
  { name: '30S GT Kids', sessions: 30, price: 3950, expiryDays: 90 },
  { name: '10 Session GT', sessions: 10, price: 2600, expiryDays: 35 },
  { name: '20 Session GT', sessions: 20, price: 4150, expiryDays: 70 },
  { name: '30 Session GT', sessions: 30, price: 5600, expiryDays: 90 },
];

export const SALES_MEMBERS = [
  'Atef Strike',
  'Youssef Emad',
  'Hassan Tarek',
  'Maison Mohamed',
  'Mustafa Mahmoud',
  'Omar Ehab',
  'Khaled FK',
  'Sama Mahmoud'
];

export const ASSIGNABLE_ROLES = [
  'manager',
  'sales_manager',
  'crm_admin',
  'rep',
  'sales_rep',
  'sales',
];

const NON_SALES_REP_NAMES = new Set([
  'admin',
  'black-list',
  'blacklist',
  'inzan athletics',
  'inzan',
  'transfer',
  'trasnfer',
  'beezo',
  'dr.nagham',
  'dr nagham',
  'none',
  'null',
  'system',
  'unassigned',
]);

const NON_SALES_DEPARTMENTS = new Set([
  'finance',
  'experience',
  'fitness',
  'executive',
  'operations',
  'nutrition',
  'kitchen',
  'coaching',
  'management',
]);

export function isAssignableSalesName(rawName?: string | null): boolean {
  if (!rawName) return false;
  const clean = rawName.trim().toLowerCase();
  if (!clean) return false;
  return !NON_SALES_REP_NAMES.has(clean);
}

export function isAssignableSalesUser(user: {
  id?: string;
  name?: string;
  email?: string;
  role?: string;
  department?: string;
  status?: string;
} | null | undefined): boolean {
  if (!user) return false;
  const role = (user.role || '').trim().toLowerCase();
  const dept = ((user as any).department || '').trim().toLowerCase();
  const name = (user.name || '').trim().toLowerCase();

  if (NON_SALES_REP_NAMES.has(name)) return false;
  if (dept && NON_SALES_DEPARTMENTS.has(dept)) return false;

  if (dept === 'sales') {
    return role !== 'client' && role !== 'coach';
  }
  return ASSIGNABLE_ROLES.includes(role);
}

export const SALES_NAME_MAPPING: Record<string, string> = {
  // ---- Atef Strike ----
  'Atef': 'Atef Strike',
  'Atef mitrixogymcrm': 'Atef Strike',
  'atefmitrixogymcrm': 'Atef Strike',
  'Atef Strike': 'Atef Strike',
  'atef strike': 'Atef Strike',

  // ---- Youssef Emad (EL GOO) ----
  'EL GOO': 'Youssef Emad',
  'El Goo': 'Youssef Emad',
  'el goo': 'Youssef Emad',
  'Youssef': 'Youssef Emad',
  'Youssef Emad': 'Youssef Emad',
  'Yousssef Emad': 'Youssef Emad',   // typo variant
  'youssef emad': 'Youssef Emad',

  // ---- Maison Mohamed ----
  'Maisoon': 'Maison Mohamed',
  'Maison': 'Maison Mohamed',
  'Maison Mohmed': 'Maison Mohamed',  // typo in user profile
  'Maison Mohamed': 'Maison Mohamed',
  'Maisoon Mohamed': 'Maison Mohamed',
  'Maisoon Mohmed': 'Maison Mohamed',
  'maisoon mohamed': 'Maison Mohamed',
  'maisoon mohmed': 'Maison Mohamed',
  'maison mohamed': 'Maison Mohamed',
  'maison mohmed': 'Maison Mohamed',
  'maisoon': 'Maison Mohamed',
  'maison': 'Maison Mohamed',
  'maisonmohmed6': 'Maison Mohamed',  // email prefix

  // ---- Mustafa Mahmoud ----
  'Mustafa': 'Mustafa Mahmoud',
  'Mustafa Mahmoud': 'Mustafa Mahmoud',
  'mostafa Mahmoud': 'Mustafa Mahmoud',  // actual user name variant
  'Mostafa': 'Mustafa Mahmoud',
  'Mostafa Mahmoud': 'Mustafa Mahmoud',
  'mostafamahmoud688': 'Mustafa Mahmoud',  // email prefix
  'mustafa mahmoud': 'Mustafa Mahmoud',
  'mostafa mahmoud': 'Mustafa Mahmoud',
  'mustafa': 'Mustafa Mahmoud',
  'mostafa': 'Mustafa Mahmoud',

  // ---- Hassan Tarek ----
  'Hassan Tarek': 'Hassan Tarek',
  'Hassan': 'Hassan Tarek',
  'hassantarek104': 'Hassan Tarek',  // email prefix

  // ---- Omar Ehab ----
  'Omar Ehab': 'Omar Ehab',
  'Omar': 'Omar Ehab',
  'omarehab98765': 'Omar Ehab',  // email prefix

  // ---- Khaled FK ----
  'Khaled FK': 'Khaled FK',
  'Khaled': 'Khaled FK',
  'khaled fk': 'Khaled FK',
  'khaled': 'Khaled FK',
  'khaledfk3000': 'Khaled FK',

  // ---- Sama Mahmoud (Rep) ----
  'Sama': 'Sama Mahmoud',
  'sama': 'Sama Mahmoud',
  'Sama Mahmoud': 'Sama Mahmoud',
  'sama mahmoud': 'Sama Mahmoud',
  'olaessam307': 'Sama Mahmoud',

  // ---- Legacy / other names ----
  'Abdallah Atef': 'Abdallah Atef',
  'Omar Sherif': 'Omar Sherif',
  'Salma Ahmed': 'Salma Ahmed',
};

const CANONICAL_NAME_LOOKUP = new Map<string, string>(
  Object.entries(SALES_NAME_MAPPING).map(([key, value]) => [key.trim().toLowerCase(), value])
);

export function toCanonical(name: string): string {
  if (!name) return '';
  const trimmed = name.trim();
  return CANONICAL_NAME_LOOKUP.get(trimmed.toLowerCase()) || trimmed;
}


export type InzanMemberCodePrefix = 'Q' | 'C' | 'P' | 'O';

export interface InzanMemberCodeMeta {
  prefix: InzanMemberCodePrefix;
  label: string;
  shortLabel: string;
  badgeClass: string;
}

export const INZAN_MEMBER_CODE_GROUPS: Record<InzanMemberCodePrefix, InzanMemberCodeMeta> = {
  Q: {
    prefix: 'Q',
    label: 'SGF / Kickboxing Member',
    shortLabel: 'SGF / Kickboxing',
    badgeClass: 'bg-orange-500/15 text-orange-500 border-orange-500/30',
  },
  C: {
    prefix: 'C',
    label: 'Cure Clinic Clients (Physiotherapy)',
    shortLabel: 'Cure Clinic Physio',
    badgeClass: 'bg-cyan-500/15 text-cyan-500 border-cyan-500/30',
  },
  P: {
    prefix: 'P',
    label: 'Partners & Gym Owners Family',
    shortLabel: 'Partners / Family',
    badgeClass: 'bg-purple-500/15 text-purple-500 border-purple-500/30',
  },
  O: {
    prefix: 'O',
    label: 'Youth Clients (PT Youth & Classes)',
    shortLabel: 'Youth PT & Classes',
    badgeClass: 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30',
  },
};

export function getInzanMemberCodeMeta(rawMemberId?: string | number | null): InzanMemberCodeMeta | null {
  if (rawMemberId === null || rawMemberId === undefined) return null;
  const clean = String(rawMemberId).replace(/^#/, '').trim();
  const match = clean.match(/^([qcpo])\s*-?\s*\d+$/i);
  if (!match || !match[1]) return null;
  const prefix = match[1].toUpperCase() as InzanMemberCodePrefix;
  return INZAN_MEMBER_CODE_GROUPS[prefix] || null;
}

/**
 * Detects raw auto-generated database document IDs (e.g. 20-char Firestore IDs like
 * "olfjiJBxlkUEq5nJB9V4" or UUIDs) so they are never shown as user-facing Member/Lead #IDs.
 */
export function isRawDatabaseDocId(val: unknown): boolean {
  if (val === null || val === undefined || typeof val === 'object') return false;
  const s = String(val).replace(/^#/, '').trim();
  if (!s) return false;
  if (/^[QCPO]\s*-?\s*\d+$/i.test(s)) return false;
  if (/^\d+$/.test(s)) return false;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return true;
  if (/^[A-Za-z0-9_-]{18,32}$/.test(s) && /[a-z]/.test(s) && /[A-Z0-9]/.test(s)) return true;
  return false;
}

/**
 * Returns the safest human-readable Lead ID / account number for UI badges and tables,
 * skipping any raw Firestore document IDs. Returns empty string if none is available.
 */
export function getSafeDisplayLeadId(lead: any): string {
  if (!lead || typeof lead !== 'object') return '';
  const candidates = [lead.leadId, lead.accountNumber, lead.redgitsId];
  for (const raw of candidates) {
    if (raw === null || raw === undefined || typeof raw === 'object') continue;
    const s = String(raw).replace(/^#/, '').trim();
    if (!s || s === 'null' || s === 'undefined' || s.includes('[object Object]') || /^code\s*\(/i.test(s)) {
      continue;
    }
    if (isRawDatabaseDocId(s)) continue;
    if (lead.id && s === String(lead.id) && isRawDatabaseDocId(lead.id)) continue;
    return s;
  }
  return '';
}

/**
 * Returns the canonical member code to display in UI / portal / QR pass.
 * When Inzan RedGITS imports store a letter-prefixed code (e.g. Q1496, C238, P20, O851)
 * in `barcode` while `memberId` holds the internal `redgitsId` / `cardId` (e.g. 27137),
 * always prefer the letter-prefixed code so logging in or opening the profile never flips P20 -> 27137.
 */
export function getPreferredMemberCode(client: any, _isInzanTenant = false): string {
  if (!client || typeof client !== 'object') return '';
  const cleanStr = (val: unknown): string => {
    if (val === null || val === undefined || typeof val === 'object') return '';
    const s = String(val).replace(/^#/, '').trim();
    if (!s || s === 'null' || s === 'undefined' || s.includes('[object Object]') || /^code\s*\(/i.test(s)) {
      return '';
    }
    if (isRawDatabaseDocId(s)) return '';
    return s;
  };
  const mid = cleanStr(client.memberId);
  const bc = cleanStr(client.barcode);
  const mc = cleanStr(client.memberCode);
  const rgId = cleanStr(client.redgitsId);
  const cardId = cleanStr(client.cardId);
  const secCodes = Array.isArray(client.secondaryBarcodes)
    ? client.secondaryBarcodes.map(cleanStr).filter(Boolean)
    : [];
  const letterSec = secCodes.find((s: string) => /^[qcpo]\s*-?\s*\d+$/i.test(s));

  if (bc && /^[qcpo]\s*-?\s*\d+$/i.test(bc)) {
    if (!mid || mid === rgId || mid === cardId || /^redgits-/i.test(mid)) {
      return bc.replace(/\s+/g, '').toUpperCase();
    }
  }
  if (mid && /^[qcpo]\s*-?\s*\d+$/i.test(mid)) {
    return mid.replace(/\s+/g, '').toUpperCase();
  }
  if (letterSec && (!mid || mid === rgId || mid === cardId || mid === mc || /^redgits-/i.test(mid))) {
    return letterSec.replace(/\s+/g, '').toUpperCase();
  }
  return mid || (bc ? (/^[qcpo]/i.test(bc) ? bc.toUpperCase() : bc) : '') || letterSec || mc || cardId || rgId;
}

/**
 * Generates up to 10 case/format variants for Firestore `in` / `array-contains-any` queries
 * so both `P20`, `p20`, `o993`, `O993`, and `P-20` match indexed fields.
 */
export function getMemberCodeSearchVariants(rawTerm: string): string[] {
  const clean = String(rawTerm || '')
    .trim()
    .replace(/^#/, '')
    .replace(/^mem-/i, '')
    .trim();
  if (!clean) return [];
  const compact = clean.replace(/\s|-/g, '');
  return Array.from(
    new Set([
      clean,
      clean.toUpperCase(),
      clean.toLowerCase(),
      compact,
      compact.toUpperCase(),
      compact.toLowerCase(),
    ].filter(Boolean))
  ).slice(0, 10);
}

export function isShortMemberIdSearchTerm(rawQuery?: string | null): boolean {
  if (!rawQuery) return false;
  const clean = rawQuery.trim().replace(/^#/, '').trim();
  if (!clean) return false;
  if (/^\d{1,6}$/.test(clean) && !clean.startsWith('01')) return true;
  if (/^[qcpo]\s*-?\s*\d{1,6}$/i.test(clean)) return true;
  return false;
}

export interface ClientSalesRepUserLike {
  id: string;
  name?: string;
  email?: string;
  role?: string;
  department?: string;
  status?: string;
}

export interface ClientSalesRepClientLike {
  assignedTo?: string;
  salesRep?: string;
  salesName?: string;
}

export interface ResolvedClientSalesRep {
  hasAssignedRep: boolean;
  repId: string;
  repName: string;
  isLegacyUnmatched: boolean;
}

const UNASSIGNED_REP_TOKENS = new Set(['', 'unassigned', 'none', 'null', 'undefined', '-', '—']);

/**
 * Resolves a member's sticky sales representative across modern user IDs
 * (`assignedTo`, `salesRep`) and imported legacy names (`salesName`, e.g. `SALES MAN`).
 */
export function resolveClientSalesRep(
  client: ClientSalesRepClientLike | null | undefined,
  users: ClientSalesRepUserLike[],
  fallbackUser?: { id?: string; name?: string; email?: string; role?: string } | null
): ResolvedClientSalesRep {
  const candidates = [client?.assignedTo, client?.salesRep, client?.salesName]
    .map((v) => String(v || '').trim())
    .filter((v) => !UNASSIGNED_REP_TOKENS.has(v.toLowerCase()));

  for (const candidate of candidates) {
    const candidateLower = candidate.toLowerCase();
    const candidateCanonical = toCanonical(candidate).toLowerCase();

    const matchedUser =
      users.find((u) => u.id === candidate) ||
      users.find((u) => (u.email || '').trim().toLowerCase() === candidateLower) ||
      users.find((u) => (u.name || '').trim().toLowerCase() === candidateLower) ||
      users.find((u) => {
        const uName = (u.name || '').trim();
        return uName.length > 0 && toCanonical(uName).toLowerCase() === candidateCanonical;
      });

    if (matchedUser) {
      return {
        hasAssignedRep: true,
        repId: matchedUser.id,
        repName: matchedUser.name || matchedUser.email || candidate,
        isLegacyUnmatched: false,
      };
    }

    return {
      hasAssignedRep: true,
      repId: candidate,
      repName: candidate,
      isLegacyUnmatched: true,
    };
  }

  if (fallbackUser?.id && fallbackUser.role !== 'client') {
    return {
      hasAssignedRep: false,
      repId: fallbackUser.id,
      repName: fallbackUser.name || fallbackUser.email || '',
      isLegacyUnmatched: false,
    };
  }

  return {
    hasAssignedRep: false,
    repId: 'unassigned',
    repName: '',
    isLegacyUnmatched: false,
  };
}
