import type { SecondaryMutationOp, SecondaryStore } from '../shared/secondaryStore';
import {
  isProjectionTrackedCol,
  syncProjectionsBestEffort,
  type ProjectionWriteOp,
} from './projectionSync';
import { buildSyncClientFtsStmts } from './clientSearch';
import { correctMembershipPackages, getLatestPackageEnd, parseDay, toIsoDay } from './membershipDates';

/** Applies the owner-approved date correction (purchase date + length) to shifted membership packages. */
function fixShiftedPackageDates(pkgs: Array<Record<string, any>>): Array<Record<string, any>> {
  const out = pkgs.map((p) => ({ ...p }));
  for (const f of correctMembershipPackages(out)) {
    if (!f.changed) continue;
    out[f.index]!.startDate = f.newStart;
    out[f.index]!.endDate = f.newEnd;
  }
  return out;
}

/** RedGITS sometimes has renewals shifted 1-2 years ahead; never accept an expiry > 400 days away. */
function clampImpossibleExpiry(
  expiry: string | null | undefined,
  pkgs: Array<Record<string, any>>,
  todayStr: string
): string | null {
  if (!expiry) return expiry ?? null;
  const exp = parseDay(expiry);
  const today = parseDay(todayStr);
  if (exp == null || today == null || exp - today <= 400 * 86_400_000) return expiry;
  const fixed = getLatestPackageEnd({ packages: fixShiftedPackageDates(pkgs) });
  if (fixed && fixed.getTime() - today <= 400 * 86_400_000) return toIsoDay(fixed.getTime());
  return expiry;
}

const REDGITS_ORIGIN = 'https://inzan.redgits.com';
const DEFAULT_REDGITS_USER = 'mi5a';
const DEFAULT_REDGITS_PASS = 'Miko0019_!';
const FALLBACK_REDGITS_USER = 'trasnfer';
const FALLBACK_REDGITS_PASS = '12122020Aa$';
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

export interface StoredDocRecord {
  id: string;
  data: Record<string, unknown>;
  createdAt?: number;
}

export interface DiffCounters {
  clients: number;
  leads: number;
  payments: number;
  checkIns: number;
  packages: number;
  invitations: number;
  coaches: number;
  salesReps: number;
}

export interface RedgitsDiffResult {
  added: DiffCounters;
  updated: {
    clients: number;
    checkIns: number;
  };
  skippedUnchanged: {
    clients: number;
    payments: number;
    checkIns: number;
    packages: number;
    invitations: number;
    coaches: number;
    salesReps: number;
  };
  totalWritten: number;
  ops: SecondaryMutationOp[];
  touchedCols: string[];
  summaryCounts: {
    activeMembers: number;
    expiredMembers: number;
    leads: number;
    packages: number;
    payments: number;
    staff: number;
    salesReps: number;
    invitations: number;
    checkIns: number;
    unmaskedPhonesFetched: number;
  };
}

export interface ScrapedCheckInRecord {
  redgitsId: string;
  clientDocId: string;
  memberName: string;
  cardMemberId: string;
  dateStr: string;
  dayName: string;
  checkInTime: string;
  checkOutTime: string;
  checkedInIso: string;
  packagePrimary: string;
  packageCategory: string;
  packageName: string;
  locker: string;
  noteCheckIn: string;
  createdBy: string;
  notes: string;
}

export interface ScrapedGuestReportEntry {
  code: string;
  memberName: string;
  salesMan: string;
  comeFrom: string;
  source: string;
  date: string;
  lastCall: { text: string; date: string; author: string; raw: string } | null;
}

export interface ExistingD1Snapshot {
  users: StoredDocRecord[];
  clients: StoredDocRecord[];
  payments: StoredDocRecord[];
  packages: StoredDocRecord[];
  coaches: StoredDocRecord[];
  nutritionistProfiles: StoredDocRecord[];
  guestInvites: StoredDocRecord[];
  attendance: StoredDocRecord[];
  counters: Record<string, Record<string, unknown>>;
}

export interface ScrapedRedgitsDatasets {
  pkgCatalogRows: string[][];
  activeRows: string[][];
  expiredRows: string[][];
  guestRows: string[][];
  invRows: string[][];
  pkgListRows: string[][];
  natRows: string[][];
  staffRows: string[][];
  guestReportByRedgitsId: Map<string, ScrapedGuestReportEntry>;
  liveCheckInRecords: ScrapedCheckInRecord[];
  fetchedPhonesByRedgitsId?: Map<string, string>;
  checkedMobileIds?: Set<string>;
}

const NON_SALES_USER_PLACEHOLDERS = new Set([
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
]);

export function normalizePhone(raw?: unknown): string {
  if (!raw) return '';
  const str = String(raw).trim();
  if (str.includes('*') || str === 'NOT ALLOWED') return '';
  const digits = str.replace(/[^\d]/g, '');
  if (!digits || digits.length < 8) return '';
  if (/^(20)?0?1[0125]0{8,}$/.test(digits) || /^0{8,}$/.test(digits)) return '';
  if (digits.startsWith('2001') && digits.length === 13) return digits.slice(2);
  if (digits.startsWith('201') && (digits.length === 12 || digits.length === 11)) return '0' + digits.slice(2);
  if (digits.startsWith('1') && digits.length === 10) return '0' + digits;
  return digits;
}

export function tail9Phone(raw?: unknown): string {
  const clean = normalizePhone(raw);
  return clean.length >= 9 ? clean.slice(-9) : clean;
}

export function cleanMemberId(raw?: unknown, rId?: string): string {
  if (!raw) return '';
  const s = String(raw).replace(/\[ID:\d+\]/g, '').trim();
  if (!s || s === '0' || s === '-' || s.toLowerCase() === 'null' || s.toLowerCase() === 'none') return '';
  if (/^code\s*\(/i.test(s)) return '';
  if (rId && s === String(rId).trim() && Number(rId) >= 10000) return '';
  const prefixMatch = s.match(/^([qcpo])\s*-?\s*(\d+)$/i);
  if (prefixMatch && prefixMatch[1] && prefixMatch[2]) {
    return `${prefixMatch[1].toUpperCase()}${prefixMatch[2]}`;
  }
  return s;
}

export function cleanSalesRepName(raw?: unknown): string {
  if (!raw) return '';
  const cleaned = String(raw)
    .replace(/Open tutorial video/gi, '')
    .replace(/\bHistory\b.*$/i, '')
    .replace(/\bChange\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || cleaned === '0' || cleaned === '-' || cleaned.toLowerCase() === 'none') return '';
  return cleaned;
}

export function slugifyName(name: string): string {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function deriveDobFromNationalId(natId?: string): string {
  if (!natId) return '';
  const m = String(natId).trim().match(/^([23])(\d{2})(\d{2})(\d{2})\d{7}$/);
  if (!m) return '';
  const century = m[1] === '2' ? '19' : '20';
  const year = `${century}${m[2] || ''}`;
  const month = m[3] || '';
  const day = m[4] || '';
  const mm = parseInt(month, 10);
  const dd = parseInt(day, 10);
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return '';
  return `${year}-${month}-${day}`;
}

export function stripHtmlAndExtractId(cell: unknown): string {
  if (cell === null || cell === undefined) return '';
  const str = String(cell);
  const viewIdMatch = str.match(/\/admin\/members\/view\/(\d+)/i);
  const internalId = viewIdMatch?.[1] ? ` [ID:${viewIdMatch[1]}]` : '';
  const cleaned = str
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&#039;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ')
    .trim();
  return internalId && !cleaned.includes(internalId) ? `${cleaned}${internalId}` : cleaned;
}

export function parseHtmlTableRows(html: string): string[][] {
  const tableMatch = html.match(/<table[^>]*>([\s\S]*?)<\/table>/i);
  if (!tableMatch || !tableMatch[1]) return [];
  const rows: string[][] = [];
  const trRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let trMatch: RegExpExecArray | null;
  while ((trMatch = trRegex.exec(tableMatch[1])) !== null) {
    const trInner = trMatch[1] || '';
    const cells: string[] = [];
    const tdRegex = /<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi;
    let tdMatch: RegExpExecArray | null;
    while ((tdMatch = tdRegex.exec(trInner)) !== null) {
      cells.push(stripHtmlAndExtractId(tdMatch[1] || ''));
    }
    if (cells.length > 0) rows.push(cells);
  }
  return rows;
}

export function parseSessionsFromName(name: string, defaultDays = 30): number {
  const m = String(name || '').match(/(\d+)\s*(?:session|sessions|class|classes)/i);
  if (m && m[1]) return parseInt(m[1], 10);
  return defaultDays;
}

export function inferPaymentMethod(notes = '', explicit = ''): string {
  const s = `${explicit} ${notes}`.toLowerCase();
  if (s.includes('instapay')) return 'InstaPay';
  if (s.includes('visa') || s.includes('card') || s.includes('credit')) return 'Credit Card';
  if (s.includes('vodafone') || s.includes('wallet')) return 'Vodafone Cash';
  if (s.includes('transfer') || s.includes('bank')) return 'Bank Transfer';
  if (s.includes('paymob')) return 'Paymob';
  return explicit.trim() || 'Cash';
}

export function inferMemberCategory(packageName = '', name = ''): 'Adults' | 'Youth' | 'Kids Only' {
  const s = `${packageName} ${name}`.toLowerCase();
  if (s.includes('kid') || s.includes('4-6') || s.includes('children') || s.includes('child')) return 'Kids Only';
  if (s.includes('youth') || s.includes('junior') || s.includes('teen')) return 'Youth';
  return 'Adults';
}

export function normalizeAdvertisingSource(rawSource?: string, rawType?: string): string {
  const src = `${rawSource || ''} ${rawType || ''}`.trim();
  const s = src.toLowerCase();
  if (!s || s === '0' || s === '-' || s === 'null') return 'Walk-in';
  if (s.includes('instagram') || s === 'ig' || s.includes('insta')) return 'Instagram';
  if (s.includes('facebook') || s === 'fb') return 'Facebook';
  if (s.includes('whatsapp') || s === 'wa') return 'WhatsApp';
  if (s.includes('tiktok')) return 'TikTok';
  if (s.includes('referral') || s.includes('friend') || s.includes('word')) return 'Referral';
  if (s.includes('google') || s.includes('search')) return 'Google';
  if (s.includes('call') || s.includes('phone') || s.includes('inbound')) return 'Phone Call';
  if (s.includes('branch') || s.includes('visit') || s.includes('walk')) return 'Walk-in';
  return src;
}

export function getMemberCodeGroupMeta(
  code?: string
): { prefix: 'Q' | 'C' | 'P' | 'O' | null; group: string } {
  const trimmed = String(code || '').trim().toUpperCase();
  const match = trimmed.match(/^([QCPO])\d+$/);
  const prefix = (match?.[1] as 'Q' | 'C' | 'P' | 'O' | undefined) ?? null;
  if (prefix === 'Q') return { prefix, group: 'Early Bird / Quick' };
  if (prefix === 'C') return { prefix, group: 'Corporate' };
  if (prefix === 'P') return { prefix, group: 'Partner / PT' };
  if (prefix === 'O') return { prefix, group: 'Online / Off-Peak' };
  return { prefix: null, group: 'Standard' };
}

export function computeContiguousMaxMemberId(ids: number[], jumpThreshold = 150): number {
  const uniqueSorted = Array.from(
    new Set(ids.filter((n) => Number.isFinite(n) && n > 0 && n < 100000))
  ).sort((a, b) => a - b);
  if (uniqueSorted.length === 0) return 0;
  let lastContiguous = uniqueSorted[0]!;
  for (let i = 1; i < uniqueSorted.length; i++) {
    const cur = uniqueSorted[i]!;
    if (cur - lastContiguous > jumpThreshold) {
      break;
    }
    lastContiguous = cur;
  }
  return lastContiguous;
}

export function isPersonalTrainingRequiringPrimary(resolvedCatLower: string, trimmedName: string): boolean {
  const nameLower = trimmedName.toLowerCase();
  if (
    resolvedCatLower === 'complimentary' ||
    resolvedCatLower === 'drop-in / day pass' ||
    resolvedCatLower === 'drop-in' ||
    resolvedCatLower === 'day pass' ||
    resolvedCatLower === 'membership' ||
    resolvedCatLower === 'gym memberships' ||
    resolvedCatLower === 'memberships'
  ) {
    return false;
  }
  if (
    /\b(drop[\s-]?in|day\s+pass|complimentary|guest|non[\s-]*member|outsiders?|youth|kids?|junior)\b/i.test(
      nameLower
    ) ||
    /\b(sgf|academy|mma|gymnastics?|kickboxing|boxing|jiu[\s-]?jitsu|bjj|muay\s+thai|calisthenics|ballet|pilates|yoga|flexibility|dance|dancing|jumprope|jump\s+rope|jumprobe|peachy|afro\s+dancing)\b/i.test(
      nameLower
    )
  ) {
    return false;
  }
  return (
    resolvedCatLower === 'personal training' ||
    resolvedCatLower === 'personal training (pt)' ||
    resolvedCatLower === 'pt' ||
    resolvedCatLower.includes('personal training') ||
    /\b(pt|personal\s+training|private\s+training)\b/i.test(nameLower)
  );
}

export function parseCheckInActivitiesHtml(actHtml: string): ScrapedCheckInRecord[] {
  const records: ScrapedCheckInRecord[] = [];
  const tblStart = actHtml.indexOf('sample16c');
  const tbStart = tblStart > -1 ? actHtml.indexOf('<tbody>', tblStart) : -1;
  const tbEnd = tbStart > -1 ? actHtml.indexOf('</tbody>', tbStart) : -1;
  const tbHtml = tbStart > -1 && tbEnd > -1 ? actHtml.slice(tbStart, tbEnd) : '';
  if (!tbHtml) return records;

  const cleanActCell = (h: string) =>
    String(h || '')
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&#039;/gi, "'")
      .replace(/&quot;/gi, '"')
      .replace(/\s+/g, ' ')
      .trim();

  const trRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let trM: RegExpExecArray | null;
  while ((trM = trRe.exec(tbHtml)) !== null) {
    const tds: string[] = [];
    const tdRe = /<td[^>]*>([\s\S]*?)<\/td>/gi;
    let tdM: RegExpExecArray | null;
    while ((tdM = tdRe.exec(trM[1] || '')) !== null) {
      tds.push(tdM[1] || '');
    }
    if (tds.length < 13) continue;
    const idM = `${tds[0]} ${tds[1]} ${tds[2]}`.match(/\/admin\/members\/view\/(\d+)/i);
    const rId = idM?.[1]?.trim() || '';
    const dayAndDate = cleanActCell(tds[3] || '');
    const dateM = dayAndDate.match(/(\d{4}-\d{2}-\d{2})/);
    const dStr = dateM?.[1] || '';
    if (!rId || !dStr) continue;
    const tRaw = cleanActCell(tds[4] || '');
    const validT = /^\d{2}:\d{2}(:\d{2})?$/.test(tRaw) ? (tRaw.length === 5 ? `${tRaw}:00` : tRaw) : '12:00:00';
    records.push({
      redgitsId: rId,
      clientDocId: `redgits-${rId}`,
      memberName: cleanActCell(tds[1] || ''),
      cardMemberId: cleanActCell(tds[2] || ''),
      dateStr: dStr,
      dayName: dayAndDate.replace(/\d{4}-\d{2}-\d{2}/, '').trim(),
      checkInTime: validT,
      checkOutTime: cleanActCell(tds[5] || ''),
      checkedInIso: `${dStr}T${validT}`,
      packagePrimary: cleanActCell(tds[6] || '') || 'Primary Package',
      packageCategory: cleanActCell(tds[7] || '') || 'Membership',
      packageName: cleanActCell(tds[8] || '') || 'Basic Membership',
      locker: cleanActCell(tds[10] || ''),
      noteCheckIn: cleanActCell(tds[11] || ''),
      createdBy: cleanActCell(tds[12] || '') || 'Front Desk',
      notes: cleanActCell(tds[14] || ''),
    });
  }
  return records;
}

export function parseGuestReportHtml(html: string): Map<string, ScrapedGuestReportEntry> {
  const map = new Map<string, ScrapedGuestReportEntry>();
  const tblStart = html.indexOf('sample16');
  const tbodyStart = tblStart > -1 ? html.indexOf('<tbody>', tblStart) : html.indexOf('<tbody>');
  const tbodyEnd = tbodyStart > -1 ? html.indexOf('</tbody>', tbodyStart) : -1;
  const tbodyHtml = tbodyStart > -1 && tbodyEnd > -1 ? html.slice(tbodyStart, tbodyEnd) : '';
  if (!tbodyHtml) return map;

  const trRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let trMatch: RegExpExecArray | null;
  while ((trMatch = trRegex.exec(tbodyHtml)) !== null) {
    const cells: string[] = [];
    const tdRegex = /<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi;
    let tdMatch: RegExpExecArray | null;
    while ((tdMatch = tdRegex.exec(trMatch[1] || '')) !== null) {
      cells.push(tdMatch[1] || '');
    }
    if (cells.length >= 7) {
      const code = stripHtmlAndExtractId(cells[0]).replace(/\[ID:\d+\]/g, '').trim();
      const memberName = stripHtmlAndExtractId(cells[1]).replace(/\[ID:\d+\]/g, '').trim();
      const salesMan = cleanSalesRepName(stripHtmlAndExtractId(cells[2]));
      const comeFrom = stripHtmlAndExtractId(cells[3]);
      const source = stripHtmlAndExtractId(cells[4]);
      const date = stripHtmlAndExtractId(cells[5]);
      const withNewlines = String(cells[6] || '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/p>/gi, '\n')
        .replace(/<[^>]+>/g, '');
      const lines = withNewlines
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&quot;/gi, '"')
        .replace(/&#039;/gi, "'")
        .split('\n')
        .map((l) => l.replace(/\s+/g, ' ').trim())
        .filter(Boolean);
      let lastCall: { text: string; date: string; author: string; raw: string } | null = null;
      if (lines.length > 0) {
        let dateStr = '';
        let authorStr = '';
        const noteLines: string[] = [];
        for (const line of lines) {
          if (/^\d{4}-\d{2}-\d{2}(\s+\d{2}:\d{2}(:\d{2})?)?$/.test(line)) {
            dateStr = line;
          } else if (dateStr && !authorStr) {
            authorStr = line;
          } else {
            noteLines.push(line);
          }
        }
        const text = noteLines.join(' — ').trim();
        if (text || dateStr || authorStr) {
          lastCall = {
            text: text || 'Call logged',
            date: dateStr || '',
            author: authorStr || '',
            raw: lines.join(' / '),
          };
        }
      }
      if (code) {
        map.set(code, { code, memberName, salesMan, comeFrom, source, date, lastCall });
      }
    }
  }
  return map;
}

function stripUndefined(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

function isBlank(v: unknown): boolean {
  if (v === undefined || v === null) return true;
  if (typeof v === 'string') return v.trim().length === 0;
  return false;
}

function validYmd(raw?: unknown): string {
  const s = String(raw || '').trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

function makePaymentFingerprint(clientId: string, date: string, amount: number, pkgName: string): string {
  return `${clientId.trim().toLowerCase()}|${date.slice(0, 10)}|${Math.round(amount)}|${pkgName.trim().toLowerCase()}`;
}

function makeAttendanceFingerprint(clientId: string, sessionDate: string, checkInTime: string): string {
  return `${clientId.trim().toLowerCase()}|${sessionDate.slice(0, 10)}|${checkInTime.trim()}`;
}

/**
 * Computes strictly minimal additive / diff-only mutations from live RedGITS data vs existing D1 snapshot.
 * Never overwrites CRM-edited profile fields, CRM-added packages, CRM payments, or existing users/staff permissions.
 */
export function computeRedgitsDiff(
  existing: ExistingD1Snapshot,
  scraped: ScrapedRedgitsDatasets,
  options: { nowIso?: string; unmaskedPhonesFetched?: number } = {}
): RedgitsDiffResult {
  const nowIso = options.nowIso || new Date().toISOString();
  const todayStr = nowIso.slice(0, 10);
  const ops: SecondaryMutationOp[] = [];
  const touchedColSet = new Set<string>();

  const added: DiffCounters = {
    clients: 0,
    leads: 0,
    payments: 0,
    checkIns: 0,
    packages: 0,
    invitations: 0,
    coaches: 0,
    salesReps: 0,
  };
  const updated = { clients: 0, checkIns: 0 };
  const skippedUnchanged = {
    clients: 0,
    payments: 0,
    checkIns: 0,
    packages: 0,
    invitations: 0,
    coaches: 0,
    salesReps: 0,
  };

  // 1. Existing user index (NEVER overwrite existing users like Nour Farid)
  const existingUserById = new Map<string, Record<string, unknown>>();
  const repIdByLowerName = new Map<string, string>();
  const repDisplayById = new Map<string, string>();

  for (const u of existing.users) {
    existingUserById.set(u.id, u.data);
    const uName = String(u.data?.name || '').trim();
    if (uName) {
      repIdByLowerName.set(uName.toLowerCase(), u.id);
      repDisplayById.set(u.id, uName);
    }
    if (uName.toLowerCase() === 'semary' || u.data?.email === 'semary@inzan.com') {
      repIdByLowerName.set('abdelrahman simary', u.id);
      repIdByLowerName.set('abdelrahman semary', u.id);
      repIdByLowerName.set('simary', u.id);
      repDisplayById.set(u.id, 'Abdelrahman Simary');
    }
    if (uName.toLowerCase() === 'nour' || u.data?.email === 'nour@inzan.com') {
      repIdByLowerName.set('nour farid', u.id);
      repDisplayById.set(u.id, 'Nour Farid');
    }
    if (uName.toLowerCase() === 'fadi' || u.data?.email === 'fadi@inzan.com') {
      repIdByLowerName.set('fadi', u.id);
      repIdByLowerName.set('mr. fady', u.id);
    }
  }

  const ensureSalesRepUser = (rawName?: string): { id: string; name: string } | null => {
    const clean = cleanSalesRepName(rawName);
    if (!clean) return null;
    const lower = clean.toLowerCase();
    if (NON_SALES_USER_PLACEHOLDERS.has(lower)) return null;
    const matchedId = repIdByLowerName.get(lower);
    if (matchedId) {
      return { id: matchedId, name: repDisplayById.get(matchedId) || clean };
    }
    const slug = slugifyName(clean);
    if (!slug) return null;
    const newId = `redgits-rep-${slug}`;
    repIdByLowerName.set(lower, newId);
    repDisplayById.set(newId, clean);
    if (existingUserById.has(newId)) {
      skippedUnchanged.salesReps++;
      return { id: newId, name: String(existingUserById.get(newId)?.name || clean) };
    }
    const stubUser = {
      id: newId,
      name: clean,
      email: `${slug}@inzanathletics.com`,
      role: 'rep',
      department: 'Sales',
      status: 'working',
      branch: 'Garden 8',
      sourceSystem: 'RedGITS_v17.12',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    existingUserById.set(newId, stubUser);
    ops.push({ type: 'set', col: 'users', id: newId, data: stubUser });
    touchedColSet.add('users');
    added.salesReps++;
    return { id: newId, name: clean };
  };

  // 2. Index National Members report
  const natByRedgitsId = new Map<
    string,
    { memberId: string; nationalId: string; birthday: string; salesMan: string; notes: string }
  >();
  for (const nRow of scraped.natRows) {
    if (!Array.isArray(nRow) || nRow.length < 6) continue;
    const [rCode, , sysId, natId, bday, sMan, rNotes] = nRow;
    if (!rCode) continue;
    natByRedgitsId.set(String(rCode).trim(), {
      memberId: String(sysId || '').trim(),
      nationalId: String(natId || '').trim(),
      birthday: String(bday || '').trim(),
      salesMan: cleanSalesRepName(sMan),
      notes: String(rNotes || '').trim(),
    });
    if (sMan) ensureSalesRepUser(sMan);
  }

  // 3. Index Package Subscriptions & Unmasked Phones from /admin/packagelist
  const phoneByRedgitsId = new Map<string, string>(scraped.fetchedPhonesByRedgitsId || []);
  const phoneByCardId = new Map<string, string>();
  const phoneByName = new Map<string, string>();
  const subscriptionsByRedgitsId = new Map<string, Array<Record<string, any>>>();

  for (const row of scraped.pkgListRows) {
    if (!Array.isArray(row) || row.length < 12) continue;
    const [
      createdAt,
      rawMemberName,
      memberId,
      pkgName,
      subType,
      paymentAmt,
      sn,
      ,
      rawMobile,
      payMethod,
      startDate,
      endDate,
      salesman,
      createdBy,
    ] = row;
    const memberName = String(rawMemberName || '')
      .replace(/\s*\[ID:\d+\]\s*/g, '')
      .trim();
    const idTagMatch = String(rawMemberName || '').match(/\[ID:(\d+)\]/);
    const cleanPhone = normalizePhone(rawMobile);
    if (cleanPhone && idTagMatch?.[1] && !phoneByRedgitsId.has(idTagMatch[1])) {
      phoneByRedgitsId.set(idTagMatch[1], cleanPhone);
    }
    if (cleanPhone && memberId) phoneByCardId.set(String(memberId).trim(), cleanPhone);
    if (cleanPhone && memberName) phoneByName.set(memberName.toLowerCase(), cleanPhone);
    if (salesman) ensureSalesRepUser(salesman);

    const cleanPkgName = String(pkgName || '')
      .replace(/\s*\(\s*\d+\s*\)\s*$/, '')
      .trim();
    const subRecord = {
      createdAt: String(createdAt || ''),
      memberName,
      memberId: String(memberId || '').trim(),
      redgitsId: idTagMatch?.[1] || '',
      packageName: cleanPkgName || String(pkgName || ''),
      subType: String(subType || ''),
      amount: parseFloat(String(paymentAmt || '0').replace(/[^\d.]/g, '')) || 0,
      receiptSn: String(sn || '').trim(),
      method: String(payMethod || 'Cash').trim() || 'Cash',
      startDate: String(startDate || '').trim(),
      endDate: String(endDate || '').trim(),
      salesman: cleanSalesRepName(salesman),
      createdBy: cleanSalesRepName(createdBy),
    };

    if (idTagMatch?.[1]) {
      const key = idTagMatch[1];
      const arr = subscriptionsByRedgitsId.get(key) || [];
      arr.push(subRecord);
      subscriptionsByRedgitsId.set(key, arr);
    }
  }

  // 4. Packages Catalog — add ONLY missing packages, preserve existing
  const existingPackageById = new Map<string, Record<string, unknown>>();
  const catalogByLowerName = new Map<string, Record<string, unknown>>();
  for (const p of existing.packages) {
    existingPackageById.set(p.id, p.data);
    const lowerName = String(p.data?.name || '').trim().toLowerCase();
    if (lowerName) catalogByLowerName.set(lowerName, p.data);
  }

  let totalScrapedPackages = 0;
  for (const row of scraped.pkgCatalogRows) {
    if (!Array.isArray(row) || row.length < 10) continue;
    const [
      pkgCode,
      pkgCategory,
      mustHavePrimaryRaw,
      sessionName,
      ,
      pkgPrice,
      ,
      targetRoleRaw,
      pkgStatus,
      freezeMax,
      freezeMin,
      invBalance,
      pkgDays,
      startTimeRaw,
      endTimeRaw,
    ] = row;
    if (!sessionName || sessionName === 'No data available in table') continue;
    const trimmedName = sessionName.trim();
    if (!trimmedName || trimmedName.toLowerCase() === 'package code' || /^\d+$/.test(trimmedName)) continue;
    totalScrapedPackages++;
    const id = `redgits-pkg-${pkgCode || slugifyName(trimmedName)}`;
    const price = parseFloat(String(pkgPrice || '0').replace(/[^\d.]/g, '')) || 0;
    const expiryDays = parseInt(String(pkgDays || '30'), 10) || 30;
    const invitations = parseInt(String(invBalance || '0'), 10) || 0;
    const freezeMaxDays = parseInt(String(freezeMax || '0'), 10) || 0;
    const freezeMinDays = parseInt(String(freezeMin || '0'), 10) || (freezeMaxDays > 0 ? 7 : 0);
    const sessions = parseSessionsFromName(trimmedName, expiryDays);
    const isPtName = /\b(pt|personal\s+training|private\s+training)\b/i.test(`${pkgCategory || ''} ${trimmedName}`);
    const resolvedCategory = pkgCategory?.trim() || (isPtName ? 'Personal Training' : 'Membership');
    const resolvedCatLower = resolvedCategory.toLowerCase();
    const isSecondary =
      /^(yes|secondary|1|true)$/i.test(String(mustHavePrimaryRaw || '').trim()) ||
      (resolvedCatLower !== 'membership' &&
        resolvedCatLower !== 'gym memberships' &&
        resolvedCatLower !== 'memberships');
    const requiresPrimary = isSecondary && isPersonalTrainingRequiringPrimary(resolvedCatLower, trimmedName);
    const startHm = String(startTimeRaw || '').slice(0, 5);
    const endHm = String(endTimeRaw || '').slice(0, 5);
    const isTimeRestricted =
      Boolean(startHm && endHm) && !(startHm === '00:00' && (endHm === '23:00' || endHm === '23:59'));
    const defaultFreePt =
      !isPtName && !isSecondary
        ? expiryDays >= 300
          ? 3
          : expiryDays >= 180
          ? 2
          : expiryDays >= 90
          ? 1
          : 0
        : 0;
    const defaultClassTrials = !isPtName && !isSecondary && expiryDays >= 90 ? 1 : 0;

    const isOldRatePkg = /\[\s*old(?:\s+rates?)?\s*\]|\(\s*old(?:\s+rates?)?\s*\)/i.test(trimmedName);
    const isExplicitlyInactive = /^(inactive|archived|disabled)$/i.test(String(pkgStatus || '').trim());
    const pkgIsActive = !isOldRatePkg && !isExplicitlyInactive;

    const pkgData = stripUndefined({
      id,
      name: trimmedName,
      price,
      sessions,
      expiryDays,
      category: resolvedCategory,
      hierarchy: isSecondary ? 'Secondary' : 'Primary',
      hierarchyType: isSecondary ? 'Secondary' : 'Primary',
      requiresPrimaryPackage: requiresPrimary,
      targetAttribution: targetRoleRaw?.trim() || 'Sales',
      status: pkgIsActive ? 'Active' : 'Inactive',
      isActive: pkgIsActive,
      is_active: pkgIsActive,
      invitationsTotal: invitations,
      guestInvitations: invitations,
      freezeLimitDays: freezeMaxDays,
      freezeAllowanceDays: freezeMaxDays,
      maxFreezeDays: freezeMaxDays,
      freezeMinDays,
      minFreezeDays: freezeMinDays,
      freePtSessions: defaultFreePt,
      freeClassTrials: defaultClassTrials,
      benefits: {
        guestInvitations: invitations,
        freezeAllowanceDays: freezeMaxDays,
        minFreezeDays: freezeMinDays,
        maxFreezeDays: freezeMaxDays,
        freePtSessions: defaultFreePt,
        freeClassTrials: defaultClassTrials,
      },
      isTimeRestricted,
      allowedStartTime: isTimeRestricted ? startHm : undefined,
      allowedEndTime: isTimeRestricted ? endHm : undefined,
      sourceSystem: 'RedGITS_v17.12',
      updatedAt: nowIso,
    });
    catalogByLowerName.set(trimmedName.toLowerCase(), pkgData);

    if (existingPackageById.has(id)) {
      skippedUnchanged.packages++;
    } else {
      existingPackageById.set(id, pkgData);
      ops.push({ type: 'set', col: 'packages', id, data: pkgData });
      touchedColSet.add('packages');
      added.packages++;
    }
  }

  const resolveCatalogPkg = (rawName?: string): Record<string, unknown> | null => {
    if (!rawName) return null;
    const lower = rawName.trim().toLowerCase();
    if (catalogByLowerName.has(lower)) return catalogByLowerName.get(lower)!;
    for (const [k, v] of catalogByLowerName.entries()) {
      if (lower.includes(k) || k.includes(lower)) return v;
    }
    return null;
  };

  // 5. Coaches & Nutritionist Profiles — add ONLY missing docs
  const existingCoachIds = new Set(existing.coaches.map((c) => c.id));
  const existingNutIds = new Set(existing.nutritionistProfiles.map((n) => n.id));
  const defaultNutritionSchedule = {
    Sunday: { enabled: true, startTime: '10:00', endTime: '20:00', appointmentDuration: 45 },
    Monday: { enabled: true, startTime: '10:00', endTime: '20:00', appointmentDuration: 45 },
    Tuesday: { enabled: true, startTime: '10:00', endTime: '20:00', appointmentDuration: 45 },
    Wednesday: { enabled: true, startTime: '10:00', endTime: '20:00', appointmentDuration: 45 },
    Thursday: { enabled: true, startTime: '10:00', endTime: '20:00', appointmentDuration: 45 },
    Friday: { enabled: false, startTime: '12:00', endTime: '18:00', appointmentDuration: 45 },
    Saturday: { enabled: true, startTime: '10:00', endTime: '20:00', appointmentDuration: 45 },
  };
  let totalScrapedStaff = 0;
  for (const sRow of scraped.staffRows) {
    if (!Array.isArray(sRow) || sRow.length < 7) continue;
    const [sCode, sName, sMobile, , , sDept, sPos, , sSalary, , , , , , sStatus, , sNatId, sStart, , sUsername] = sRow;
    if (!sName || !sName.trim()) continue;
    totalScrapedStaff++;
    const cleanStaffName = sName.trim();
    const dept = (sDept || 'Fitness').trim();
    const pos = (sPos || sDept || 'Trainer').trim();
    if (/sales/i.test(`${dept} ${pos}`) && !/experience|finance|fitness|nutrition|kitchen/i.test(dept)) {
      ensureSalesRepUser(cleanStaffName);
    }
    const cId = `redgits-staff-${sCode || slugifyName(cleanStaffName)}`;
    // Column 14 in RedGITS /admin/staff/show is the "Suspend" action button on active staff rows;
    // only explicit state words indicate suspended/inactive accounts.
    const isActiveStaff = !/^(suspended|inactive|terminated|resigned|disabled|archived)$/i.test(
      String(sStatus || '').trim()
    );
    const isNutritionStaff = /nutrition|dietitian/i.test(`${dept} ${pos}`);
    const isNonCoachRole =
      /^\d+$/.test(cleanStaffName) ||
      /^(inzan\s*athletics|black[\s-]*list|transfer|admin|system|test|walk[\s-]*in)$/i.test(cleanStaffName) ||
      /\b(sales|salesman|sales\s*rep|sales\s*manager|operation|operations|reception|receptionist|front\s*desk|accountant|accountants|finance|management|ceo|gm|general\s*manager|marketing|marketer|hr|human\s*resources|housekeeping|cleaner|security|maintenance|kitchen|nutrition|nutritionist|dietitian)\b/i.test(
        `${dept} ${pos}`
      );
    if (!isNonCoachRole) {
      if (existingCoachIds.has(cId)) {
        skippedUnchanged.coaches++;
      } else {
        existingCoachIds.add(cId);
        const isFitnessMgr = /fitness\s*manager/i.test(`${dept} ${pos}`);
        const coachDoc = {
          id: cId,
          coachId: `STAFF-${String(sCode || '000').padStart(3, '0')}`,
          name: cleanStaffName,
          phone: normalizePhone(sMobile),
          specialty: pos,
          department: dept,
          active: isActiveStaff,
          isFitnessManager: isFitnessMgr,
          status: isActiveStaff ? 'Active' : 'Inactive',
          salary: parseFloat(String(sSalary || '0').replace(/[^\d.]/g, '')) || 0,
          nationalId: sNatId || '',
          hireDate: sStart || todayStr,
          username: sUsername || '',
          branch: 'Inzan Athletics',
          sourceSystem: 'RedGITS_v17.12',
          updatedAt: nowIso,
        };
        ops.push({ type: 'set', col: 'coaches', id: cId, data: coachDoc });
        touchedColSet.add('coaches');
        added.coaches++;
      }
    }
    if (isNutritionStaff && !existingNutIds.has(cId)) {
      existingNutIds.add(cId);
      ops.push({
        type: 'set',
        col: 'nutritionistProfiles',
        id: cId,
        data: {
          id: cId,
          userId: cId,
          name: cleanStaffName,
          phone: normalizePhone(sMobile),
          specialty: pos || 'Clinical & Sports Nutrition',
          bio: `${pos || 'Nutrition Specialist'} at Inzan Athletics (Garden 8)`,
          active: isActiveStaff,
          schedule: defaultNutritionSchedule,
          updatedAt: nowIso,
        },
      });
      touchedColSet.add('nutritionistProfiles');
    }
  }

  // 6. Existing Clients indexes (by doc_id, normalized memberId, normalized phone tail9)
  const existingClientById = new Map<string, Record<string, unknown>>();
  const clientDocIdByMemberId = new Map<string, string>();
  const clientDocIdByPhoneTail = new Map<string, string>();

  for (const c of existing.clients) {
    existingClientById.set(c.id, c.data);
    const mId = cleanMemberId(c.data?.memberId, String(c.data?.redgitsId || ''));
    if (mId && !clientDocIdByMemberId.has(mId.toUpperCase())) {
      clientDocIdByMemberId.set(mId.toUpperCase(), c.id);
    }
    const pTail = tail9Phone(c.data?.phone || c.data?.normalized_phone);
    if (pTail.length >= 8 && !clientDocIdByPhoneTail.has(pTail)) {
      clientDocIdByPhoneTail.set(pTail, c.id);
    }
  }

  // Merge Active, Expired, Leads (priority: Active overrides Expired overrides Lead)
  const listByRedgitsId = new Map<string, { rowType: 'active' | 'expired' | 'lead'; row: string[] }>();
  let totalExpiredRows = 0;
  let totalActiveRows = 0;
  let totalLeadRows = 0;

  for (const row of scraped.expiredRows) {
    if (!Array.isArray(row) || row.length < 6) continue;
    const idMatch = row.join(' ').match(/\[ID:(\d+)\]/);
    const rId = idMatch?.[1] ? idMatch[1] : /^\d+$/.test(row[0] || '') ? String(row[0]) : '';
    if (!rId) continue;
    totalExpiredRows++;
    listByRedgitsId.set(rId, { rowType: 'expired', row });
  }
  for (const row of scraped.activeRows) {
    if (!Array.isArray(row) || row.length < 6) continue;
    const idMatch = row.join(' ').match(/\[ID:(\d+)\]/);
    const rId = idMatch?.[1] ? idMatch[1] : /^\d+$/.test(row[0] || '') ? String(row[0]) : '';
    if (!rId) continue;
    totalActiveRows++;
    listByRedgitsId.set(rId, { rowType: 'active', row });
  }
  const guestMetaByRedgitsId = new Map<string, { comeFrom: string; source: string; gender: string }>();
  for (const gRow of scraped.guestRows) {
    if (!Array.isArray(gRow) || gRow.length < 5) continue;
    const rId = /^\d+$/.test(gRow[0] || '') ? String(gRow[0]).trim() : '';
    if (!rId) continue;
    const gCandidate = String(gRow[9] || gRow[8] || '').trim();
    const gClean = /fem|انث|أنث/i.test(gCandidate) ? 'Female' : /mal|ذكر/i.test(gCandidate) ? 'Male' : '';
    guestMetaByRedgitsId.set(rId, {
      comeFrom: String(gRow[2] || '').replace(/\s*Change$/i, '').trim(),
      source: String(gRow[3] || '').trim(),
      gender: gClean,
    });
    totalLeadRows++;
    if (!listByRedgitsId.has(rId)) {
      listByRedgitsId.set(rId, { rowType: 'lead', row: gRow });
    }
  }

  const realNumericMemberIds: number[] = [];
  let maxLeadIdNum = 0;
  const matchedClientDocIdByRedgitsId = new Map<string, string>();

  const isSecondaryPkgName = (pName: string, catPkg?: Record<string, unknown> | null): boolean => {
    if (catPkg?.hierarchyType === 'Secondary') return true;
    return /\bpt\b|private\s*train|personal\s*train|group\s*pt|semi\s*private|nutrition|physiotherapy|massage|assessment|recovery/i.test(
      `${String(catPkg?.category || '')} ${pName}`
    );
  };

  // Existing payment fingerprint index
  const existingPayIds = new Set<string>();
  const existingPayFingerprints = new Set<string>();
  for (const p of existing.payments) {
    existingPayIds.add(p.id);
    const d = p.data;
    const cId = String(d?.clientId || '');
    const dt = String(d?.date || '').slice(0, 10);
    const amt = Number(d?.amount ?? d?.amount_paid ?? 0) || 0;
    const pkg = String(d?.packageType || '');
    if (cId && dt && amt > 0) {
      existingPayFingerprints.add(makePaymentFingerprint(cId, dt, amt, pkg));
    }
  }

  const sortedIds = Array.from(listByRedgitsId.keys()).sort((a, b) => Number(b) - Number(a));
  for (const rId of sortedIds) {
    const entry = listByRedgitsId.get(rId)!;
    const row = entry.row;
    const natEntry = natByRedgitsId.get(rId);

    let name = '';
    let realCardMemberId = '';
    let packageName = '';
    let status: 'Active' | 'Expired' | 'Hold' | 'Lead' = 'Active';
    let startDate = '';
    let endDate = '';
    let rawSalesName = natEntry?.salesMan || '';
    let trainerName = '';
    let genderRaw = '';
    let advSource = 'Walk-in';

    if (entry.rowType === 'active') {
      name = String(row[1] || '').replace(/\s*\[ID:\d+\]\s*/g, '').trim();
      realCardMemberId = String(row[2] || natEntry?.memberId || '').trim();
      packageName = String(row[3] || '').trim();
      status = row[4]?.toLowerCase().includes('hold') || row[4]?.toLowerCase().includes('freez') ? 'Hold' : 'Active';
      startDate = String(row[5] || '').trim();
      endDate = String(row[6] || '').trim();
      rawSalesName = String(row[9] || row[8] || rawSalesName).trim();
      trainerName = row[10] && row[10] !== '0' ? String(row[10]).trim() : '';
      genderRaw = String(row[12] || row[11] || '').trim();
    } else if (entry.rowType === 'expired') {
      name = String(row[0] || '').replace(/\s*\[ID:\d+\]\s*/g, '').trim();
      realCardMemberId = String(row[1] || natEntry?.memberId || '').trim();
      packageName = String(row[3] || row[2] || '').trim();
      startDate = String(row[4] || row[3] || '').trim();
      endDate = String(row[5] || row[4] || '').trim();
      rawSalesName = String(row[6] || row[5] || rawSalesName).trim();
      status = 'Expired';
    } else {
      name = String(row[1] || '').replace(/\s*\[ID:\d+\]\s*/g, '').trim();
      realCardMemberId = '';
      status = 'Lead';
      advSource = normalizeAdvertisingSource(row[3], row[2]);
      startDate = String(row[4] || nowIso).slice(0, 10);
      rawSalesName = String(row[6] || row[7] || rawSalesName).trim();
      genderRaw = String(row[9] || row[8] || '').trim();
    }

    if (!name) continue;

    const memberSubs = subscriptionsByRedgitsId.get(rId) || [];
    realCardMemberId = cleanMemberId(realCardMemberId || memberSubs[0]?.memberId || natEntry?.memberId, rId);
    const fallbackSalesName =
      cleanSalesRepName(rawSalesName) ||
      cleanSalesRepName(memberSubs[0]?.salesman) ||
      cleanSalesRepName(natEntry?.salesMan);
    const isRedgitsBlacklisted =
      /^black[\s_-]*list$/i.test(fallbackSalesName) || /^black[\s_-]*list$/i.test(rawSalesName);
    const repInfo = ensureSalesRepUser(fallbackSalesName);

    const scrapedPhone =
      phoneByRedgitsId.get(rId) ||
      (realCardMemberId ? phoneByCardId.get(realCardMemberId) : undefined) ||
      phoneByName.get(name.toLowerCase()) ||
      '';

    const directDocId = `redgits-${rId}`;
    const existingDocId =
      (existingClientById.has(directDocId) ? directDocId : '') ||
      (realCardMemberId ? clientDocIdByMemberId.get(realCardMemberId.toUpperCase()) || '' : '') ||
      (scrapedPhone ? clientDocIdByPhoneTail.get(tail9Phone(scrapedPhone)) || '' : '');

    const targetDocId = existingDocId || directDocId;
    matchedClientDocIdByRedgitsId.set(rId, targetDocId);

    const nationalId = (natEntry?.nationalId || '').trim();
    const rawBday = (natEntry?.birthday || '').trim();
    const dateOfBirth =
      (rawBday && rawBday !== '0000-00-00' ? rawBday.slice(0, 10) : '') ||
      deriveDobFromNationalId(nationalId) ||
      undefined;

    const catalogPkg = resolveCatalogPkg(packageName);
    const defaultSessions =
      Number(catalogPkg?.sessions || catalogPkg?.expiryDays || 0) ||
      (packageName ? parseSessionsFromName(packageName) : 30);

    // Build scraped RedGITS packages list for this member
    const scrapedPackages: Array<Record<string, any>> = [];
    const seenScrapedPkgKeys = new Set<string>();

    if (packageName && status !== 'Lead') {
      const pKey = `${packageName.toLowerCase()}|${startDate || ''}|${endDate || ''}`;
      seenScrapedPkgKeys.add(pKey);
      const isSec = isSecondaryPkgName(packageName, catalogPkg);
      const invQuota = isSec ? 0 : Number(catalogPkg?.guestInvitations ?? 0);
      const freezeQuota = isSec ? 0 : Number(catalogPkg?.freezeAllowanceDays ?? 0);
      const minFreeze = isSec ? 0 : Number(catalogPkg?.minFreezeDays ?? (freezeQuota > 0 ? 7 : 0));
      const maxFreeze = isSec ? 0 : Number(catalogPkg?.maxFreezeDays ?? freezeQuota);
      const freePtQuota = isSec ? 0 : Number(catalogPkg?.freePtSessions ?? 0);
      const freeClassQuota = isSec ? 0 : Number(catalogPkg?.freeClassTrials ?? 0);

      scrapedPackages.push(
        stripUndefined({
          id: `pkg-${isSec ? 'sec' : 'primary'}-${rId}`,
          packageId: String(catalogPkg?.id || `redgits-pkg-${slugifyName(packageName)}`),
          packageName,
          category: String(catalogPkg?.category || (isSec ? 'Personal Training' : 'Membership')),
          hierarchyType: isSec ? 'Secondary' : 'Primary',
          status: status === 'Hold' ? 'Frozen' : status === 'Expired' ? 'Expired' : 'Active',
          startDate: startDate || todayStr,
          endDate: endDate || undefined,
          totalSessions: defaultSessions,
          sessionsRemaining: status === 'Active' ? defaultSessions : 0,
          sessionsUsed: 0,
          pricePaid: Number(catalogPkg?.price ?? 0),
          guestInvitations: invQuota,
          invitationsTotal: invQuota,
          invitationsUsed: 0,
          freezeAllowanceDays: freezeQuota,
          freezeLimitDays: freezeQuota,
          minFreezeDays: minFreeze,
          maxFreezeDays: maxFreeze,
          freezeDaysUsed: 0,
          freePtSessions: freePtQuota,
          freePtSessionsUsed: 0,
          freeClassTrials: freeClassQuota,
          freeClassTrialsUsed: 0,
          createdBy: repInfo?.name || fallbackSalesName || 'RedGITS Sync',
          createdAt: memberSubs[0]?.createdAt || startDate || nowIso,
          financeConfirmed: true,
        })
      );
    }

    for (let sIdx = 0; sIdx < memberSubs.length; sIdx++) {
      const sub = memberSubs[sIdx];
      if (!sub || !sub.packageName) continue;
      const subKey = `${String(sub.packageName).toLowerCase()}|${sub.startDate || ''}|${sub.endDate || ''}`;
      if (!seenScrapedPkgKeys.has(subKey)) {
        seenScrapedPkgKeys.add(subKey);
        const subCatPkg = resolveCatalogPkg(sub.packageName);
        const isSec = isSecondaryPkgName(sub.packageName, subCatPkg);
        const subSessions =
          Number(subCatPkg?.sessions || subCatPkg?.expiryDays || 0) || parseSessionsFromName(sub.packageName);
        const isSubExpired = Boolean(sub.endDate && sub.endDate < todayStr);
        scrapedPackages.push(
          stripUndefined({
            id: `pkg-sub-${rId}-${sub.receiptSn || sIdx + 1}`,
            packageId: String(subCatPkg?.id || `redgits-pkg-${slugifyName(sub.packageName)}`),
            packageName: sub.packageName,
            category: String(subCatPkg?.category || (isSec ? 'Personal Training' : 'Membership')),
            hierarchyType: isSec ? 'Secondary' : 'Primary',
            status: isSubExpired ? 'Expired' : 'Active',
            startDate: sub.startDate || todayStr,
            endDate: sub.endDate || undefined,
            totalSessions: subSessions,
            sessionsRemaining: isSubExpired ? 0 : subSessions,
            pricePaid: Number(sub.amount || subCatPkg?.price || 0),
            guestInvitations: isSec ? 0 : Number(subCatPkg?.guestInvitations ?? 0),
            invitationsTotal: isSec ? 0 : Number(subCatPkg?.guestInvitations ?? 0),
            invitationsUsed: 0,
            freezeAllowanceDays: isSec ? 0 : Number(subCatPkg?.freezeAllowanceDays ?? 0),
            freezeLimitDays: isSec ? 0 : Number(subCatPkg?.freezeAllowanceDays ?? 0),
            minFreezeDays: isSec ? 0 : Number(subCatPkg?.minFreezeDays ?? 0),
            maxFreezeDays: isSec ? 0 : Number(subCatPkg?.maxFreezeDays ?? 0),
            freezeDaysUsed: 0,
            freePtSessions: isSec ? 0 : Number(subCatPkg?.freePtSessions ?? 0),
            freePtSessionsUsed: 0,
            freeClassTrials: isSec ? 0 : Number(subCatPkg?.freeClassTrials ?? 0),
            freeClassTrialsUsed: 0,
            receiptSn: sub.receiptSn,
            createdBy: sub.salesman || repInfo?.name || fallbackSalesName || 'RedGITS Sync',
            createdAt: sub.createdAt || sub.startDate || nowIso,
            financeConfirmed: true,
          })
        );
      }
    }

    const sortedScrapedDesc = [...scrapedPackages].sort((a, b) =>
      String(b.endDate || '0000-00-00').localeCompare(String(a.endDate || '0000-00-00'))
    );
    const bestScrapedPrimary =
      sortedScrapedDesc.find((p) => p.hierarchyType === 'Primary' && p.status !== 'Expired') ||
      sortedScrapedDesc.find((p) => p.status !== 'Expired') ||
      sortedScrapedDesc.find((p) => p.hierarchyType === 'Primary') ||
      sortedScrapedDesc[0];
    const bestScrapedSecondary = sortedScrapedDesc.find(
      (p) => p.hierarchyType === 'Secondary' && p.status !== 'Expired'
    );

    const effectiveScrapedStatus: 'Active' | 'Expired' | 'Hold' | 'Lead' =
      status === 'Expired' &&
      bestScrapedPrimary &&
      bestScrapedPrimary.status !== 'Expired' &&
      (!bestScrapedPrimary.endDate || String(bestScrapedPrimary.endDate) >= todayStr)
        ? bestScrapedPrimary.status === 'Frozen'
          ? 'Hold'
          : 'Active'
        : status;

    const resolvedPrimaryPkgName =
      String(bestScrapedPrimary?.packageName || '') || packageName || (status === 'Lead' ? 'Prospect' : 'Membership');
    const resolvedPrimaryExpiry = String(bestScrapedPrimary?.endDate || endDate || '') || undefined;
    const resolvedPrimaryStart = String(bestScrapedPrimary?.startDate || startDate || todayStr);
    const guestReportEntry = scraped.guestReportByRedgitsId.get(rId);
    const guestMeta = guestMetaByRedgitsId.get(rId);
    const resolvedComeFromType =
      (guestReportEntry?.comeFrom || guestMeta?.comeFrom || '').replace(/\s*Change$/i, '').trim() ||
      (effectiveScrapedStatus === 'Lead' ? 'Walk-in (New Lead)' : 'Direct Member');
    const resolvedGender =
      /fem|انث|أنث/i.test(genderRaw || guestMeta?.gender || '')
        ? 'Female'
        : /mal|ذكر/i.test(genderRaw || guestMeta?.gender || '')
        ? 'Male'
        : '';

    const numericLeadId = parseInt(rId, 10);
    if (!Number.isNaN(numericLeadId) && numericLeadId > maxLeadIdNum) maxLeadIdNum = numericLeadId;
    const numericMemberId = /^\d+$/.test(realCardMemberId) ? parseInt(realCardMemberId, 10) : NaN;
    if (!Number.isNaN(numericMemberId) && numericMemberId > 0 && numericMemberId < 100000 && realCardMemberId !== rId) {
      realNumericMemberIds.push(numericMemberId);
    }

    if (!existingDocId) {
      // Case A: Client does NOT exist in D1 at all -> CREATE new client/lead
      const resolvedBarcode = realCardMemberId || rId;
      const codeMeta = getMemberCodeGroupMeta(resolvedBarcode);
      const secBarcodes = Array.from(
        new Set([realCardMemberId, realCardMemberId.toUpperCase(), resolvedBarcode, rId].map((b) => cleanMemberId(b)).filter(Boolean))
      );
      const computedDays = resolvedPrimaryExpiry
        ? Math.max(
            0,
            Math.round(
              (new Date(`${resolvedPrimaryExpiry}T00:00:00Z`).getTime() - new Date(`${todayStr}T00:00:00Z`).getTime()) /
                86400000
            )
          )
        : 0;
      const topInvTotal = Number(catalogPkg?.guestInvitations ?? 0);
      const topFreezeTotal = Number(catalogPkg?.freezeAllowanceDays ?? 0);
      const topFreePtTotal = Number(catalogPkg?.freePtSessions ?? 0);
      const topFreeClassTotal = Number(catalogPkg?.freeClassTrials ?? 0);
      const resolvedPhoto =
        effectiveScrapedStatus !== 'Lead' && /^\d+$/.test(rId)
          ? `${REDGITS_ORIGIN}/uploads/members/${rId}-cam.jpg`
          : undefined;

      const newClientDoc = stripUndefined({
        id: directDocId,
        redgitsId: rId,
        legacyMemberId: rId,
        leadId: rId,
        memberId: effectiveScrapedStatus === 'Lead' ? undefined : realCardMemberId || undefined,
        memberCodePrefix: codeMeta.prefix || undefined,
        memberCodeGroup: codeMeta.group,
        secondaryBarcodes: secBarcodes.length > 0 ? secBarcodes : undefined,
        name,
        phone: scrapedPhone,
        redgitsMobileChecked: Boolean(scrapedPhone || scraped.checkedMobileIds?.has(rId)) || undefined,
        photoURL: resolvedPhoto,
        nationalId: nationalId || undefined,
        dateOfBirth,
        gender: resolvedGender || 'Male',
        memberCategory: inferMemberCategory(resolvedPrimaryPkgName, name),
        status: effectiveScrapedStatus,
        stage: effectiveScrapedStatus === 'Lead' ? 'New' : undefined,
        paid: effectiveScrapedStatus === 'Lead' ? false : undefined,
        branch: 'Garden 8',
        packageType: resolvedPrimaryPkgName,
        primaryPackageName: resolvedPrimaryPkgName,
        secondaryPackageName: bestScrapedSecondary?.packageName ? String(bestScrapedSecondary.packageName) : undefined,
        startDate: resolvedPrimaryStart,
        membershipExpiry: clampImpossibleExpiry(resolvedPrimaryExpiry, scrapedPackages, todayStr) || null,
        daysRemaining: effectiveScrapedStatus === 'Active' || effectiveScrapedStatus === 'Hold' ? computedDays : 0,
        isNearlyExpired: effectiveScrapedStatus === 'Active' && computedDays > 0 && computedDays <= 7,
        sessionsRemaining: effectiveScrapedStatus === 'Active' ? computedDays || defaultSessions : 0,
        invitationsTotal: topInvTotal,
        guestInvitations: topInvTotal,
        invitationsUsed: 0,
        invitationsRemaining: topInvTotal,
        freezeLimitDays: topFreezeTotal,
        freezeAllowanceDays: topFreezeTotal,
        freezeDaysUsed: 0,
        freezeDaysRemaining: topFreezeTotal,
        freezeCoins: topFreezeTotal,
        minFreezeDays: Number(catalogPkg?.minFreezeDays ?? 0),
        maxFreezeDays: Number(catalogPkg?.maxFreezeDays ?? topFreezeTotal),
        freePtSessionsTotal: topFreePtTotal,
        freePtSessionsUsed: 0,
        freePtSessionsRemaining: topFreePtTotal,
        paidPtSessionsTotal: 0,
        paidPtSessionsUsed: 0,
        paidPtSessionsRemaining: 0,
        freeClassTrialsTotal: topFreeClassTotal,
        freeClassTrialsUsed: 0,
        freeClassTrialsRemaining: topFreeClassTotal,
        packages: scrapedPackages.length > 0 ? fixShiftedPackageDates(scrapedPackages) : undefined,
        assignedTo: isRedgitsBlacklisted ? 'redgits-rep-black-list' : repInfo?.id || undefined,
        salesRep: isRedgitsBlacklisted ? 'redgits-rep-black-list' : repInfo?.id || undefined,
        salesName: isRedgitsBlacklisted ? 'Black-List' : repInfo?.name || fallbackSalesName || undefined,
        isBlacklisted: isRedgitsBlacklisted ? true : undefined,
        outOfSelection: isRedgitsBlacklisted ? true : undefined,
        blacklistedAt: isRedgitsBlacklisted ? guestReportEntry?.date || nowIso : undefined,
        blacklistedBy: isRedgitsBlacklisted ? 'RedGITS Black-List' : undefined,
        blacklistReason: isRedgitsBlacklisted ? 'Transferred from RedGITS Black-List account' : undefined,
        trainerName: trainerName || undefined,
        advertisingSource: guestReportEntry?.source || (guestMeta?.source ? normalizeAdvertisingSource(guestMeta.source, resolvedComeFromType) : advSource),
        source: guestMeta?.source ? normalizeAdvertisingSource(guestMeta.source, resolvedComeFromType) : advSource,
        comeFromType: resolvedComeFromType,
        typeOfClient: resolvedComeFromType,
        createdAt: guestReportEntry?.date || resolvedPrimaryStart || nowIso,
        lastContactDate: guestReportEntry?.lastCall?.date || guestReportEntry?.date || undefined,
        lastCall: guestReportEntry?.lastCall || undefined,
        lastCallText: guestReportEntry?.lastCall?.text || undefined,
        lastCallDate: guestReportEntry?.lastCall?.date || undefined,
        lastCallBy: guestReportEntry?.lastCall?.author || undefined,
        barcode: resolvedBarcode,
        cardId: rId,
        frontDeskNote: natEntry?.notes || undefined,
        updatedAt: nowIso,
        sourceSystem: 'RedGITS_v17.12',
      });

      existingClientById.set(directDocId, newClientDoc);
      if (realCardMemberId) clientDocIdByMemberId.set(realCardMemberId.toUpperCase(), directDocId);
      if (scrapedPhone) clientDocIdByPhoneTail.set(tail9Phone(scrapedPhone), directDocId);

      ops.push({ type: 'set', col: 'clients', id: directDocId, data: newClientDoc });
      touchedColSet.add('clients');
      if (effectiveScrapedStatus === 'Lead') added.leads++;
      else added.clients++;
    } else {
      // Case B: Client ALREADY exists in D1 -> strictly fill missing fields & append missing packages!
      const cur = existingClientById.get(targetDocId)!;
      const patch: Record<string, unknown> = {};

      if (isBlank(cur.redgitsId)) patch.redgitsId = rId;
      if (isBlank(cur.phone) && scrapedPhone) {
        patch.phone = scrapedPhone;
        patch.redgitsMobileChecked = true;
      } else if (scraped.checkedMobileIds?.has(rId) && cur.redgitsMobileChecked !== true) {
        patch.redgitsMobileChecked = true;
      }
      if (isBlank(cur.nationalId) && nationalId) patch.nationalId = nationalId;
      if (isBlank(cur.dateOfBirth) && dateOfBirth) patch.dateOfBirth = dateOfBirth;
      if (isBlank(cur.memberId) && realCardMemberId && effectiveScrapedStatus !== 'Lead') {
        patch.memberId = realCardMemberId;
      }
      if (isBlank(cur.photoURL) && isBlank(cur.photoUrl) && effectiveScrapedStatus !== 'Lead' && /^\d+$/.test(rId)) {
        patch.photoURL = `${REDGITS_ORIGIN}/uploads/members/${rId}-cam.jpg`;
      }
      if (isRedgitsBlacklisted) {
        patch.isBlacklisted = true;
        patch.outOfSelection = true;
        patch.salesName = 'Black-List';
        patch.assignedTo = 'redgits-rep-black-list';
        patch.salesRep = 'redgits-rep-black-list';
        if (isBlank(cur.blacklistedAt)) patch.blacklistedAt = nowIso;
        if (isBlank(cur.blacklistedBy)) patch.blacklistedBy = 'RedGITS Black-List';
        if (isBlank(cur.blacklistReason)) patch.blacklistReason = 'Transferred from RedGITS Black-List account';
      } else {
        if (isBlank(cur.salesName) && (repInfo?.name || fallbackSalesName)) {
          patch.salesName = repInfo?.name || fallbackSalesName;
        }
        if (isBlank(cur.assignedTo) && repInfo?.id) patch.assignedTo = repInfo.id;
        if (isBlank(cur.salesRep) && repInfo?.id) patch.salesRep = repInfo.id;
      }
      if (isBlank(cur.trainerName) && trainerName) patch.trainerName = trainerName;
      if (isBlank(cur.frontDeskNote) && natEntry?.notes) patch.frontDeskNote = natEntry.notes;
      if (isBlank(cur.comeFromType) && resolvedComeFromType) patch.comeFromType = resolvedComeFromType;
      if (isBlank(cur.typeOfClient) && resolvedComeFromType) patch.typeOfClient = resolvedComeFromType;
      if (isBlank(cur.gender) && resolvedGender) patch.gender = resolvedGender;
      if (isBlank(cur.advertisingSource) && (guestReportEntry?.source || guestMeta?.source)) {
        patch.advertisingSource = normalizeAdvertisingSource(guestReportEntry?.source || guestMeta?.source, resolvedComeFromType);
      }
      if (!cur.lastCall && guestReportEntry?.lastCall) {
        patch.lastCall = guestReportEntry.lastCall;
        if (isBlank(cur.lastCallText)) patch.lastCallText = guestReportEntry.lastCall.text;
        if (isBlank(cur.lastCallDate)) patch.lastCallDate = guestReportEntry.lastCall.date;
        if (isBlank(cur.lastCallBy)) patch.lastCallBy = guestReportEntry.lastCall.author;
        if (isBlank(cur.lastContactDate)) patch.lastContactDate = guestReportEntry.lastCall.date;
      }

      // Append ONLY missing packages to cur.packages[]
      const existingPkgs = Array.isArray(cur.packages) ? (cur.packages as Array<Record<string, any>>) : [];
      // Match on name+dates AND name+purchase day, so a package whose dates we corrected
      // (or a second copy of the same purchase) is never appended again.
      const pkgDateKey = (p: Record<string, any>) =>
        `${String(p.packageName || '').toLowerCase()}|${validYmd(p.startDate)}|${validYmd(p.endDate)}`;
      const pkgPurchaseKey = (p: Record<string, any>) => {
        const day = String(p.createdAt || '').slice(0, 10);
        return /^\d{4}-\d{2}-\d{2}$/.test(day) ? `${String(p.packageName || '').toLowerCase()}|${day}` : '';
      };
      const existingPkgKeys = new Set<string>();
      for (const p of existingPkgs) {
        if (!p || !p.packageName) continue;
        existingPkgKeys.add(pkgDateKey(p));
        const pk = pkgPurchaseKey(p);
        if (pk) existingPkgKeys.add(pk);
      }
      // Packages whose payment was deleted in the CRM are tombstoned; never re-add them from RedGITS.
      const deletedKeys = new Set<string>(Array.isArray(cur.deletedPackageKeys) ? (cur.deletedPackageKeys as string[]) : []);
      const missingPkgs = scrapedPackages.filter((sp) => {
        if (!sp.packageName) return false;
        const pk = pkgPurchaseKey(sp);
        const receipt = String(sp.receiptSn || sp.serialNumber || '').trim();
        if ((pk && deletedKeys.has(pk)) || (receipt && deletedKeys.has(`receipt:${receipt}`))) return false;
        return !existingPkgKeys.has(pkgDateKey(sp)) && !(pk && existingPkgKeys.has(pk));
      });
      if (missingPkgs.length > 0) {
        patch.packages = fixShiftedPackageDates([...existingPkgs, ...missingPkgs]);
      }

      // Advance membership expiry / status ONLY if RedGITS has a strictly newer endDate OR promoted Lead -> Active/Hold
      const curExpiry = validYmd(cur.membershipExpiry);
      const nextExpiry = clampImpossibleExpiry(
        validYmd(resolvedPrimaryExpiry),
        (patch.packages as Array<Record<string, any>> | undefined) ?? existingPkgs,
        todayStr
      );
      const promotedFromLeadOrExpired =
        (String(cur.status || '') === 'Lead' || String(cur.status || '') === 'Expired') &&
        (effectiveScrapedStatus === 'Active' || effectiveScrapedStatus === 'Hold');
      const hasNewerExpiry = Boolean(nextExpiry && (!curExpiry || nextExpiry > curExpiry));

      if (promotedFromLeadOrExpired || hasNewerExpiry) {
        patch.status = effectiveScrapedStatus;
        if (resolvedPrimaryPkgName) {
          patch.packageType = resolvedPrimaryPkgName;
          patch.primaryPackageName = resolvedPrimaryPkgName;
        }
        if (resolvedPrimaryStart) patch.startDate = resolvedPrimaryStart;
        if (nextExpiry) {
          patch.membershipExpiry = nextExpiry;
          const computedDays = Math.max(
            0,
            Math.round(
              (new Date(`${nextExpiry}T00:00:00Z`).getTime() - new Date(`${todayStr}T00:00:00Z`).getTime()) /
                86400000
            )
          );
          patch.daysRemaining = effectiveScrapedStatus === 'Active' || effectiveScrapedStatus === 'Hold' ? computedDays : 0;
          patch.isNearlyExpired = effectiveScrapedStatus === 'Active' && computedDays > 0 && computedDays <= 7;
        }
      }

      // Merge any missing secondary barcodes
      const existingBarcodes = Array.isArray(cur.secondaryBarcodes)
        ? cur.secondaryBarcodes.map((b) => String(b || '').trim()).filter(Boolean)
        : [];
      const existingBarcodeSet = new Set(existingBarcodes.map((b) => b.toLowerCase()));
      const newBarcodes: string[] = [];
      for (const candidate of [realCardMemberId, realCardMemberId.toUpperCase(), rId]) {
        const cleanCand = cleanMemberId(candidate);
        if (cleanCand && !existingBarcodeSet.has(cleanCand.toLowerCase())) {
          existingBarcodeSet.add(cleanCand.toLowerCase());
          newBarcodes.push(cleanCand);
        }
      }
      if (newBarcodes.length > 0) {
        patch.secondaryBarcodes = [...existingBarcodes, ...newBarcodes];
      }

      if (Object.keys(patch).length > 0) {
        patch.updatedAt = nowIso;
        ops.push({ type: 'merge', col: 'clients', id: targetDocId, data: patch });
        touchedColSet.add('clients');
        updated.clients++;
      } else {
        skippedUnchanged.clients++;
      }
    }

    // Add ONLY missing payments for this member
    for (let sIdx = 0; sIdx < memberSubs.length; sIdx++) {
      const sub = memberSubs[sIdx];
      if (!sub || Number(sub.amount) <= 0) continue;
      const payId = sub.receiptSn ? `redgits-fin-${rId}-${sub.receiptSn}` : `redgits-sub-${rId}-${sIdx + 1}`;
      const payDate = String(sub.createdAt || sub.startDate || nowIso).slice(0, 10);
      const payPkg = String(sub.packageName || packageName || 'Membership');
      const fp = makePaymentFingerprint(targetDocId, payDate, Number(sub.amount), payPkg);

      if (existingPayIds.has(payId) || existingPayFingerprints.has(fp)) {
        skippedUnchanged.payments++;
        continue;
      }
      existingPayIds.add(payId);
      existingPayFingerprints.add(fp);

      ops.push({
        type: 'set',
        col: 'payments',
        id: payId,
        data: {
          id: payId,
          clientId: targetDocId,
          client_name: name,
          amount: Number(sub.amount),
          amount_paid: Number(sub.amount),
          date: payDate,
          method: inferPaymentMethod('', String(sub.method || '')),
          packageType: payPkg,
          branch: 'Garden 8',
          salesName: sub.salesman || repInfo?.name || 'System Import',
          sales_rep_id: repInfo?.id || '',
          notes: `RedGITS SN: ${sub.receiptSn || '-'} (${sub.subType || 'new'})`,
          created_at: sub.createdAt || nowIso,
          deleted_at: null,
        },
      });
      touchedColSet.add('payments');
      added.payments++;
    }
  }

  // 7. Guest Invitations — add ONLY missing docs
  const existingInvIds = new Set(existing.guestInvites.map((g) => g.id));
  let totalScrapedInvites = 0;
  for (let idx = 0; idx < scraped.invRows.length; idx++) {
    const iRow = scraped.invRows[idx];
    if (!Array.isArray(iRow) || iRow.length < 8) continue;
    const [guestCode, guestName, , , hostName, hostMemberId, salesman, createdOn, createdBy, notes] = iRow;
    if (!guestName || !guestName.trim()) continue;
    totalScrapedInvites++;
    const invId = `redgits-inv-${guestCode || idx + 1}`;
    if (existingInvIds.has(invId)) {
      skippedUnchanged.invitations++;
      continue;
    }
    existingInvIds.add(invId);
    ops.push({
      type: 'set',
      col: 'guestInvites',
      id: invId,
      data: {
        id: invId,
        guestCode: String(guestCode || '').trim(),
        guestName: guestName.trim(),
        hostMemberName: (hostName || '').trim(),
        hostMemberId: String(hostMemberId || '').trim(),
        salesName: cleanSalesRepName(salesman),
        createdBy: cleanSalesRepName(createdBy),
        createdAt: createdOn || nowIso,
        notes: notes || '',
        status: 'Checked In',
        branch: 'Garden 8',
        sourceSystem: 'RedGITS_v17.12',
      },
    });
    touchedColSet.add('guestInvites');
    added.invitations++;
  }

  // 8. Check-ins / Attendance — add ONLY missing check-ins, or patch missing checkOutTime
  const existingAttById = new Map<string, Record<string, unknown>>();
  const existingAttByFp = new Map<string, { id: string; data: Record<string, unknown> }>();
  for (const a of existing.attendance) {
    existingAttById.set(a.id, a.data);
    const fp = makeAttendanceFingerprint(
      String(a.data?.clientId || ''),
      String(a.data?.sessionDate || ''),
      String(a.data?.checkInTime || '')
    );
    if (!fp.startsWith('|')) existingAttByFp.set(fp, { id: a.id, data: a.data });
  }

  for (const cRec of scraped.liveCheckInRecords) {
    const timeClean = cRec.checkInTime.replace(/:/g, '');
    const resolvedClientId = matchedClientDocIdByRedgitsId.get(cRec.redgitsId) || cRec.clientDocId;
    const attDocId = `redgits-checkin-${cRec.redgitsId}-${cRec.dateStr}_${timeClean}`;
    const fp = makeAttendanceFingerprint(resolvedClientId, cRec.dateStr, cRec.checkInTime);
    const existingEntry = existingAttById.has(attDocId)
      ? { id: attDocId, data: existingAttById.get(attDocId)! }
      : existingAttByFp.get(fp);

    const combinedNotes = [
      cRec.locker ? `Locker: ${cRec.locker}` : '',
      cRec.checkOutTime ? `Out: ${cRec.checkOutTime}` : '',
      cRec.noteCheckIn ? `Check-in Note: ${cRec.noteCheckIn}` : '',
      cRec.notes || '',
    ]
      .filter(Boolean)
      .join(' · ');

    if (!existingEntry) {
      const attDoc = stripUndefined({
        id: attDocId,
        clientId: resolvedClientId,
        memberId: cRec.cardMemberId || cRec.redgitsId,
        redgitsId: cRec.redgitsId,
        memberName: cRec.memberName || 'Member',
        branch: 'Garden 8',
        date: cRec.checkedInIso,
        sessionDate: cRec.dateStr,
        checkInTime: cRec.checkInTime,
        checkOutTime: cRec.checkOutTime || undefined,
        packageName: cRec.packageName,
        packageCategory: cRec.packageCategory,
        packagePrimary: cRec.packagePrimary,
        locker: cRec.locker || undefined,
        recordedBy: cRec.createdBy,
        recordedByName: cRec.createdBy,
        notes: combinedNotes || undefined,
        status: 'ATTENDED',
        sourceSystem: 'RedGITS_v17.12',
        updatedAt: nowIso,
      });
      existingAttById.set(attDocId, attDoc);
      existingAttByFp.set(fp, { id: attDocId, data: attDoc });
      ops.push({ type: 'set', col: 'attendance', id: attDocId, data: attDoc });
      touchedColSet.add('attendance');
      added.checkIns++;
    } else if (isBlank(existingEntry.data?.checkOutTime) && cRec.checkOutTime) {
      ops.push({
        type: 'merge',
        col: 'attendance',
        id: existingEntry.id,
        data: stripUndefined({
          checkOutTime: cRec.checkOutTime,
          notes: combinedNotes || undefined,
          updatedAt: nowIso,
        }),
      });
      touchedColSet.add('attendance');
      updated.checkIns++;
    } else {
      skippedUnchanged.checkIns++;
    }
  }

  // 9. Advance counters ONLY if strictly higher
  const maxRealMemberIdNum = computeContiguousMaxMemberId(realNumericMemberIds);
  const existingClientCounter = Number(existing.counters.clients?.lastId || 0);
  if (maxRealMemberIdNum > existingClientCounter) {
    ops.push({
      type: 'merge',
      col: 'counters',
      id: 'clients',
      data: { lastId: maxRealMemberIdNum, updatedAt: nowIso },
    });
    touchedColSet.add('counters');
  }
  const existingLeadCounter = Number(existing.counters.leads?.lastId || 0);
  if (maxLeadIdNum > existingLeadCounter) {
    ops.push({
      type: 'merge',
      col: 'counters',
      id: 'leads',
      data: { lastId: maxLeadIdNum, updatedAt: nowIso },
    });
    touchedColSet.add('counters');
  }

  const totalWritten =
    added.clients +
    added.leads +
    added.payments +
    added.checkIns +
    added.packages +
    added.invitations +
    added.coaches +
    added.salesReps +
    updated.clients +
    updated.checkIns;

  return {
    added,
    updated,
    skippedUnchanged,
    totalWritten,
    ops,
    touchedCols: Array.from(touchedColSet),
    summaryCounts: {
      activeMembers: totalActiveRows,
      expiredMembers: totalExpiredRows,
      leads: totalLeadRows,
      packages: totalScrapedPackages,
      payments: added.payments + skippedUnchanged.payments,
      staff: totalScrapedStaff,
      salesReps: added.salesReps,
      invitations: totalScrapedInvites,
      checkIns: scraped.liveCheckInRecords.length,
      unmaskedPhonesFetched: options.unmaskedPhonesFetched ?? scraped.fetchedPhonesByRedgitsId?.size ?? 0,
    },
  };
}

function simpleHash(str: string): string {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function splitSetCookieHeader(raw: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let inExpires = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === ',') {
      if (inExpires) {
        inExpires = false;
      } else {
        parts.push(raw.slice(start, i).trim());
        start = i + 1;
      }
    } else if (raw.slice(i, i + 8).toLowerCase() === 'expires=') {
      inExpires = true;
    }
  }
  const tail = raw.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

async function readCollectionDocsD1(db: D1Database, colPath: string): Promise<StoredDocRecord[]> {
  const res = await db
    .prepare(`SELECT doc_id, data, created_at FROM fs_docs WHERE col_path = ?`)
    .bind(colPath)
    .all<{ doc_id: string; data: string; created_at: number }>();
  const out: StoredDocRecord[] = [];
  for (const row of res.results ?? []) {
    try {
      out.push({
        id: row.doc_id,
        data: JSON.parse(row.data) as Record<string, unknown>,
        createdAt: row.created_at,
      });
    } catch {
      // Skip malformed row
    }
  }
  return out;
}

async function readRecentAttendanceD1(db: D1Database, fromYmd: string): Promise<StoredDocRecord[]> {
  const res = await db
    .prepare(
      `SELECT doc_id, data, created_at FROM fs_docs WHERE col_path = 'attendance' AND json_extract(data, '$.sessionDate') >= ?`
    )
    .bind(fromYmd)
    .all<{ doc_id: string; data: string; created_at: number }>();
  const out: StoredDocRecord[] = [];
  for (const row of res.results ?? []) {
    try {
      out.push({
        id: row.doc_id,
        data: JSON.parse(row.data) as Record<string, unknown>,
        createdAt: row.created_at,
      });
    } catch {
      // Skip malformed row
    }
  }
  return out;
}

export async function runWorkerRedgitsDiffSync(options: {
  db: D1Database;
  secondary?: SecondaryStore | null;
  mode: 'fast' | 'full' | 'leads';
  caller: { email: string; name?: string };
  username?: string;
  password?: string;
}): Promise<{
  ok: true;
  mode: 'fast' | 'full' | 'leads';
  startedAt: string;
  completedAt: string;
  syncedAt: string;
  lastSyncAt: string;
  durationMs: number;
  syncedBy: string;
  lastSyncBy: string;
  status: 'completed';
  redgitsAccountUsed: string;
  diff: {
    added: DiffCounters;
    updated: { clients: number; checkIns: number };
    skippedUnchanged: RedgitsDiffResult['skippedUnchanged'];
    totalWritten: number;
  };
  counts: RedgitsDiffResult['summaryCounts'];
  syncedLeads: Array<Record<string, unknown>>;
  syncedExpired: Array<Record<string, unknown>>;
  secondaryOps: SecondaryMutationOp[];
}> {
  const { db, mode, caller } = options;
  const startTimeMs = Date.now();
  const startedAt = new Date(startTimeMs).toISOString();
  const statusDocCol = 'settings';
  const statusDocId = 'redgits_sync_status';

  const persistStatus = async (payload: Record<string, unknown>) => {
    const nowMs = Date.now();
    const existingRow = await db
      .prepare(`SELECT data, created_at FROM fs_docs WHERE col_path = ? AND doc_id = ? LIMIT 1`)
      .bind(statusDocCol, statusDocId)
      .first<{ data: string; created_at: number }>();
    const prev = existingRow ? (JSON.parse(existingRow.data) as Record<string, unknown>) : {};
    const merged = { ...prev, ...payload, id: statusDocId };
    await db
      .prepare(
        `INSERT INTO fs_docs (col_path, doc_id, data, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(col_path, doc_id) DO UPDATE SET
           data = excluded.data,
           updated_at = excluded.updated_at`
      )
      .bind(statusDocCol, statusDocId, JSON.stringify(merged), existingRow?.created_at ?? nowMs, nowMs)
      .run();
    return merged;
  };

  const prevStatusRow = await db
    .prepare(`SELECT data FROM fs_docs WHERE col_path = 'settings' AND doc_id = 'redgits_sync_status' LIMIT 1`)
    .first<{ data: string }>();
  const prevStatus = prevStatusRow ? (JSON.parse(prevStatusRow.data) as Record<string, unknown>) : {};
  const previousLastSyncAt = String(prevStatus.lastSyncAt || prevStatus.completedAt || '').trim();

  let checkInDaysBack = mode === 'full' ? 45 : 10;
  if (mode === 'fast' && previousLastSyncAt) {
    const prevMs = Date.parse(previousLastSyncAt);
    if (!Number.isNaN(prevMs) && prevMs < startTimeMs) {
      const elapsedDays = Math.ceil((startTimeMs - prevMs) / 86400000) + 1;
      checkInDaysBack = Math.max(10, Math.min(30, elapsedDays));
    }
  }
  const checkInFromDate = new Date(startTimeMs - checkInDaysBack * 86400000).toISOString().slice(0, 10);
  const checkInToDate = new Date(startTimeMs + 86400000).toISOString().slice(0, 10);

  await persistStatus({
    status: 'running',
    mode,
    startedAt,
    lastSyncBy: caller.name || caller.email,
    error: null,
  });

  try {
    // 1. Resolve RedGITS credentials
    const credRow = await db
      .prepare(`SELECT data FROM fs_docs WHERE col_path = 'settings' AND doc_id = 'redgits_credentials' LIMIT 1`)
      .first<{ data: string }>();
    const cData = credRow ? (JSON.parse(credRow.data) as Record<string, unknown>) : {};
    const primaryUser = String(options.username || cData.username || DEFAULT_REDGITS_USER).trim();
    const primaryPass = String(options.password || cData.password || DEFAULT_REDGITS_PASS);
    const candidateAccounts: Array<{ username: string; password: string }> = [];
    const addCand = (u: string, p: string) => {
      const cu = u.trim();
      if (!cu || !p) return;
      if (!candidateAccounts.some((a) => a.username === cu && a.password === p)) {
        candidateAccounts.push({ username: cu, password: p });
      }
    };
    addCand(primaryUser, primaryPass);
    addCand(DEFAULT_REDGITS_USER, DEFAULT_REDGITS_PASS);
    addCand(
      String(cData.fallbackUsername || FALLBACK_REDGITS_USER),
      String(cData.fallbackPassword || FALLBACK_REDGITS_PASS)
    );

    // 2. Authenticate with RedGITS via fetch cookie jar (clean jar avoids triggering bot heuristics)
    const cookieJar = new Map<string, string>();

    const saveCookies = (response: Response) => {
      const hdrs = response.headers as unknown as { getSetCookie?: () => string[] };
      let setCookies: string[] = typeof hdrs.getSetCookie === 'function' ? hdrs.getSetCookie() : [];
      if (setCookies.length === 0) {
        const rawSetCookie = response.headers.get('set-cookie');
        if (rawSetCookie) setCookies = splitSetCookieHeader(rawSetCookie);
      }
      for (const c of setCookies) {
        const [kv] = c.split(';');
        if (!kv) continue;
        const eq = kv.indexOf('=');
        if (eq > 0) {
          const k = kv.slice(0, eq).trim();
          const v = kv.slice(eq + 1).trim();
          if (v && v !== 'deleted') cookieJar.set(k, v);
        }
      }
    };
    const getCookieHeader = () =>
      Array.from(cookieJar.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join('; ');

    let authenticatedAccount = '';
    const attemptDebugs: string[] = [];
    for (const acct of candidateAccounts) {
      cookieJar.clear();
      const loginPageRes = await fetch(`${REDGITS_ORIGIN}/admin/login`, {
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
        },
        signal: AbortSignal.timeout(15_000),
      });
      saveCookies(loginPageRes);
      const loginHtml = await loginPageRes.text().catch(() => '');
      const formParams = new URLSearchParams();
      const fakeRe = /<input[^>]+name=["'](fake_(?:user|pass)_[a-zA-Z0-9_]+)["']/gi;
      let fMatch: RegExpExecArray | null;
      while ((fMatch = fakeRe.exec(loginHtml)) !== null) {
        if (fMatch[1]) formParams.set(fMatch[1], '');
      }
      const sysIdMatch = loginHtml.match(/name=["']system_id["'][^>]+value=["']([^"']*)["']/i);
      if (sysIdMatch && sysIdMatch[1] !== undefined) {
        formParams.set('system_id', sysIdMatch[1]);
      }
      const clientInfoMatch = loginHtml.match(/name=["']client_info["'][^>]+value=["']([^"']*)["']/i);
      if (clientInfoMatch && clientInfoMatch[1] !== undefined) {
        formParams.set('client_info', clientInfoMatch[1]);
      }
      formParams.set('username', acct.username);
      formParams.set('password', acct.password);
      formParams.set('code', '');

      const loginRes = await fetch(`${REDGITS_ORIGIN}/admin/login/check_login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
          Cookie: getCookieHeader(),
          'User-Agent': USER_AGENT,
          Referer: `${REDGITS_ORIGIN}/admin/login`,
          Origin: REDGITS_ORIGIN,
        },
        body: formParams.toString(),
        redirect: 'manual',
        signal: AbortSignal.timeout(15_000),
      });
      saveCookies(loginRes);
      const loginLoc = loginRes.headers.get('location') || '';
      const hasSessionCookie = cookieJar.has('ci_session') || cookieJar.has('PHPSESSID');
      if ((loginRes.status === 302 || loginRes.status === 301 || loginRes.ok) && hasSessionCookie && !loginLoc.includes('/admin/login')) {
        authenticatedAccount = acct.username;
        break;
      }
      attemptDebugs.push(
        `${acct.username}:get=${loginPageRes.status},post=${loginRes.status},loc=${loginLoc || 'none'},cookies=${Array.from(cookieJar.keys()).join('+') || 'none'}`
      );
    }

    if (!authenticatedAccount) {
      throw new Error(
        `Could not authenticate with inzan.redgits.com (${attemptDebugs.join(' | ')}).`
      );
    }

    // 3. Fetch datasets strictly sequentially to respect CodeIgniter session locking
    const fetchDataTableJson = async (endpoint: string, maxRows = 50000): Promise<string[][]> => {
      try {
        const res = await fetch(`${REDGITS_ORIGIN}/admin/member_data/${endpoint}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            'X-Requested-With': 'XMLHttpRequest',
            Cookie: getCookieHeader(),
            'User-Agent': USER_AGENT,
            Referer: `${REDGITS_ORIGIN}/admin/members`,
          },
          body: new URLSearchParams({
            draw: '1',
            start: '0',
            length: String(maxRows),
            'search[value]': '',
            'order[0][column]': '0',
            'order[0][dir]': 'desc',
          }).toString(),
          signal: AbortSignal.timeout(25_000),
        });
        saveCookies(res);
        if (!res.ok) return [];
        const json = (await res.json().catch(() => null)) as { data?: unknown[][] } | null;
        if (!Array.isArray(json?.data)) return [];
        return json.data.map((row) => (Array.isArray(row) ? row.map((cell) => stripHtmlAndExtractId(cell)) : []));
      } catch {
        return [];
      }
    };

    const fetchHtmlTable = async (urlPath: string): Promise<string[][]> => {
      try {
        const res = await fetch(`${REDGITS_ORIGIN}${urlPath}`, {
          headers: {
            Cookie: getCookieHeader(),
            'User-Agent': USER_AGENT,
            Referer: `${REDGITS_ORIGIN}/admin`,
          },
          signal: AbortSignal.timeout(25_000),
        });
        saveCookies(res);
        if (!res.ok) return [];
        const html = await res.text();
        return parseHtmlTableRows(html);
      } catch {
        return [];
      }
    };

    const isLeadsOnly = mode === 'leads';
    const pkgCatalogRows = isLeadsOnly ? [] : await fetchHtmlTable('/admin/packages/show');
    const activeRows = isLeadsOnly ? [] : await fetchDataTableJson('active', 50000);
    const pkgListRows = isLeadsOnly ? [] : await fetchHtmlTable('/admin/packagelist');
    const natRows = isLeadsOnly ? [] : await fetchHtmlTable('/admin/reports/nationalMembers');
    const guestRows = await fetchDataTableJson('guest', mode === 'full' ? 1500 : isLeadsOnly ? 250 : 450);
    const invRows = isLeadsOnly ? [] : await fetchDataTableJson('viewinvitation', mode === 'full' ? 1500 : 400);
    const staffRows = isLeadsOnly ? [] : await fetchHtmlTable('/admin/staff/show');

    const guestReportFromDate =
      mode === 'full'
        ? '2025-01-01'
        : new Date(startTimeMs - (isLeadsOnly ? 45 : 120) * 86400000).toISOString().slice(0, 10);
    let guestReportByRedgitsId = new Map<string, ScrapedGuestReportEntry>();
    try {
      const grRes = await fetch(
        `${REDGITS_ORIGIN}/admin/reports/guest_member?salesID=&from=${encodeURIComponent(
          guestReportFromDate
        )}&to=${encodeURIComponent('2026-12-31')}&trainer=&comefrom=&source=`,
        {
          headers: {
            Cookie: getCookieHeader(),
            'User-Agent': USER_AGENT,
            Referer: `${REDGITS_ORIGIN}/admin/reports/guestmembers`,
          },
          signal: AbortSignal.timeout(20_000),
        }
      );
      saveCookies(grRes);
      if (grRes.ok) {
        guestReportByRedgitsId = parseGuestReportHtml(await grRes.text());
      }
    } catch {
      // Optional enrichment
    }

    const expiredRows = await fetchDataTableJson(
      'expiredmember',
      mode === 'full' ? 10000 : isLeadsOnly ? 300 : 1500
    );

    let liveCheckInRecords: ScrapedCheckInRecord[] = [];
    if (!isLeadsOnly) {
      try {
        const actRes = await fetch(
          `${REDGITS_ORIGIN}/admin/check/getactivitesday?fromdate=${encodeURIComponent(
            `${checkInFromDate} 00:00:00`
          )}&todate=${encodeURIComponent(`${checkInToDate} 23:59:59`)}&gender=&all=&note=`,
          {
            headers: {
              Cookie: getCookieHeader(),
              'User-Agent': USER_AGENT,
              Referer: `${REDGITS_ORIGIN}/admin/check/memberactivities`,
            },
            signal: AbortSignal.timeout(25_000),
          }
        );
        saveCookies(actRes);
        if (actRes.ok) {
          liveCheckInRecords = parseCheckInActivitiesHtml(await actRes.text());
        }
      } catch {
        // Optional check-in scrape
      }
    }

    if (isLeadsOnly) {
      if (guestRows.length === 0 && expiredRows.length === 0) {
        throw new Error(
          'RedGITS returned 0 leads and 0 expired members (session may have expired or been challenged). Existing CRM data was left untouched.'
        );
      }
    } else if (activeRows.length === 0 && pkgCatalogRows.length === 0) {
      throw new Error(
        'RedGITS returned 0 active members and 0 packages (session may have been challenged). Existing CRM data was left untouched.'
      );
    }

    // 4. Load existing D1 snapshot
    const [users, clients, payments, packages, coaches, nutritionistProfiles, guestInvites, attendance, countersRows] =
      isLeadsOnly
        ? await Promise.all([
            readCollectionDocsD1(db, 'users'),
            readCollectionDocsD1(db, 'clients'),
            Promise.resolve([] as StoredDocRecord[]),
            Promise.resolve([] as StoredDocRecord[]),
            Promise.resolve([] as StoredDocRecord[]),
            Promise.resolve([] as StoredDocRecord[]),
            Promise.resolve([] as StoredDocRecord[]),
            Promise.resolve([] as StoredDocRecord[]),
            readCollectionDocsD1(db, 'counters'),
          ])
        : await Promise.all([
            readCollectionDocsD1(db, 'users'),
            readCollectionDocsD1(db, 'clients'),
            readCollectionDocsD1(db, 'payments'),
            readCollectionDocsD1(db, 'packages'),
            readCollectionDocsD1(db, 'coaches'),
            readCollectionDocsD1(db, 'nutritionistProfiles'),
            readCollectionDocsD1(db, 'guestInvites'),
            readRecentAttendanceD1(db, checkInFromDate),
            readCollectionDocsD1(db, 'counters'),
          ]);

    const countersMap: Record<string, Record<string, unknown>> = {};
    for (const c of countersRows) {
      countersMap[c.id] = c.data;
    }

    // 5. Fetch unmasked phones ONLY for brand-new / missing-phone clients (capped at 20 per Worker run to respect subrequest limit)
    const existingClientMap = new Map(clients.map((c) => [c.id, c.data]));
    const fetchedPhonesByRedgitsId = new Map<string, string>();
    const checkedMobileIds = new Set<string>();
    const candidateMobileIds: string[] = [];

    const maxMobileLookups = isLeadsOnly ? 25 : 20;
    for (const row of activeRows) {
      const idMatch = row.join(' ').match(/\[ID:(\d+)\]/);
      const rId = idMatch?.[1] || (/^\d+$/.test(row[0] || '') ? String(row[0]) : '');
      if (!rId) continue;
      const c = existingClientMap.get(`redgits-${rId}`);
      if (!c || (isBlank(c.phone) && c.redgitsMobileChecked !== true)) {
        candidateMobileIds.push(rId);
        if (candidateMobileIds.length >= maxMobileLookups) break;
      }
    }
    if (candidateMobileIds.length < maxMobileLookups) {
      for (const gRow of guestRows) {
        const rId = /^\d+$/.test(gRow[0] || '') ? String(gRow[0]).trim() : '';
        if (!rId) continue;
        const c = existingClientMap.get(`redgits-${rId}`);
        if (!c || (isBlank(c.phone) && c.redgitsMobileChecked !== true)) {
          if (!candidateMobileIds.includes(rId)) {
            candidateMobileIds.push(rId);
            if (candidateMobileIds.length >= maxMobileLookups) break;
          }
        }
      }
    }
    if (isLeadsOnly && candidateMobileIds.length < maxMobileLookups) {
      for (const eRow of expiredRows) {
        const idMatch = eRow.join(' ').match(/\[ID:(\d+)\]/);
        const rId = idMatch?.[1] || (/^\d+$/.test(eRow[0] || '') ? String(eRow[0]) : '');
        if (!rId) continue;
        const c = existingClientMap.get(`redgits-${rId}`);
        if (!c || (isBlank(c.phone) && c.redgitsMobileChecked !== true)) {
          if (!candidateMobileIds.includes(rId)) {
            candidateMobileIds.push(rId);
            if (candidateMobileIds.length >= maxMobileLookups) break;
          }
        }
      }
    }

    for (const targetId of candidateMobileIds) {
      try {
        const mRes = await fetch(`${REDGITS_ORIGIN}/admin/member_data/get_mobile/${targetId}`, {
          headers: {
            Cookie: getCookieHeader(),
            'User-Agent': USER_AGENT,
            'X-Requested-With': 'XMLHttpRequest',
          },
          redirect: 'manual',
          signal: AbortSignal.timeout(5_000),
        });
        saveCookies(mRes);
        if (mRes.status >= 300 && mRes.status < 400) break;
        if (mRes.ok) {
          const j = (await mRes.json().catch(() => null)) as { mobile?: string } | null;
          checkedMobileIds.add(targetId);
          const clean = normalizePhone(j?.mobile);
          if (clean) fetchedPhonesByRedgitsId.set(targetId, clean);
        }
      } catch {
        // Ignore single phone failure
      }
    }

    // 6. Compute strict diff-only changes
    const nowIso = new Date().toISOString();
    const diff = computeRedgitsDiff(
      {
        users,
        clients,
        payments,
        packages,
        coaches,
        nutritionistProfiles,
        guestInvites,
        attendance,
        counters: countersMap,
      },
      {
        pkgCatalogRows,
        activeRows,
        expiredRows,
        guestRows,
        invRows,
        pkgListRows,
        natRows,
        staffRows,
        guestReportByRedgitsId,
        liveCheckInRecords,
        fetchedPhonesByRedgitsId,
        checkedMobileIds,
      },
      { nowIso, unmaskedPhonesFetched: fetchedPhonesByRedgitsId.size }
    );

    // 7. Apply ONLY diff ops to D1 in safe batches of 50 + update relational projections & FTS5
    const writeMs = Date.now();
    const projectionOps: ProjectionWriteOp[] = [];
    const upsertedClients: Array<{ id: string; data: Record<string, unknown> }> = [];
    if (diff.ops.length > 0) {
      const BATCH_LIMIT = 50;
      for (let i = 0; i < diff.ops.length; i += BATCH_LIMIT) {
        const chunk = diff.ops.slice(i, i + BATCH_LIMIT);
        const stmts: D1PreparedStatement[] = [];
        for (const op of chunk) {
          if (op.type === 'merge') {
            const existingRow = await db
              .prepare(`SELECT data, created_at FROM fs_docs WHERE col_path = ? AND doc_id = ? LIMIT 1`)
              .bind(op.col, op.id)
              .first<{ data: string; created_at: number }>();
            const base = existingRow ? (JSON.parse(existingRow.data) as Record<string, unknown>) : {};
            const merged = { ...base, ...(op.data || {}), id: op.id };
            if (isProjectionTrackedCol(op.col)) {
              projectionOps.push({ type: 'upsert', col: op.col, id: op.id, data: merged, updatedAt: writeMs });
            }
            if (op.col === 'clients') {
              upsertedClients.push({ id: op.id, data: merged });
            }
            stmts.push(
              db
                .prepare(
                  `INSERT INTO fs_docs (col_path, doc_id, data, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?)
                   ON CONFLICT(col_path, doc_id) DO UPDATE SET
                     data = excluded.data,
                     updated_at = excluded.updated_at`
                )
                .bind(op.col, op.id, JSON.stringify(merged), existingRow?.created_at ?? writeMs, writeMs)
            );
          } else {
            const docObj = { ...(op.data || {}), id: op.id };
            if (isProjectionTrackedCol(op.col)) {
              projectionOps.push({ type: 'upsert', col: op.col, id: op.id, data: docObj, updatedAt: writeMs });
            }
            if (op.col === 'clients') {
              upsertedClients.push({ id: op.id, data: docObj });
            }
            stmts.push(
              db
                .prepare(
                  `INSERT INTO fs_docs (col_path, doc_id, data, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?)
                   ON CONFLICT(col_path, doc_id) DO UPDATE SET
                     data = excluded.data,
                     updated_at = excluded.updated_at`
                )
                .bind(op.col, op.id, JSON.stringify(docObj), writeMs, writeMs)
            );
          }
        }
        if (stmts.length > 0) {
          await db.batch(stmts);
        }
      }
    }

    if (projectionOps.length > 0) {
      await syncProjectionsBestEffort(db, projectionOps);
    }
    if (upsertedClients.length > 0) {
      try {
        const ftsStmts: D1PreparedStatement[] = [];
        for (const item of upsertedClients) {
          ftsStmts.push(...buildSyncClientFtsStmts(db, item.id, item.data));
        }
        for (let i = 0; i < ftsStmts.length; i += 40) {
          await db.batch(ftsStmts.slice(i, i + 40));
        }
      } catch (ftsErr) {
        console.warn('[redgitsSync] Non-fatal FTS5 sync error:', ftsErr);
      }
    }

    const syncedLeads = upsertedClients
      .map((item) => item.data)
      .filter((d) => String(d.status || '').trim().toLowerCase() === 'lead')
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
      .slice(0, 60);

    const syncedExpired = upsertedClients
      .map((item) => item.data)
      .filter((d) => String(d.status || '').trim().toLowerCase() === 'expired')
      .sort((a, b) => String(b.membershipExpiry || '').localeCompare(String(a.membershipExpiry || '')))
      .slice(0, 60);

    // Bump fs_meta only for collections that actually received writes (+ settings)
    const colsToBump = Array.from(new Set([...diff.touchedCols, 'settings']));
    const validMetaStmts = colsToBump.map((col) =>
      db
        .prepare(
          `INSERT INTO fs_meta (col_path, version, updated_at)
           VALUES (?, 1, ?)
           ON CONFLICT(col_path) DO UPDATE SET
             version = fs_meta.version + 1,
             updated_at = excluded.updated_at`
        )
        .bind(col, writeMs)
    );
    for (let i = 0; i < validMetaStmts.length; i += 50) {
      await db.batch(validMetaStmts.slice(i, i + 50));
    }

    const completedAt = new Date().toISOString();
    const durationMs = Date.now() - startTimeMs;
    const syncedByLabel = caller.name || caller.email;

    const finalStatusPayload = await persistStatus({
      mode,
      startedAt,
      completedAt,
      lastSyncAt: completedAt,
      syncedAt: completedAt,
      durationMs,
      syncedBy: syncedByLabel,
      lastSyncBy: syncedByLabel,
      status: 'completed',
      error: null,
      redgitsAccountUsed: authenticatedAccount,
      diff: {
        added: diff.added,
        updated: diff.updated,
        skippedUnchanged: diff.skippedUnchanged,
        totalWritten: diff.totalWritten,
      },
      counts: diff.summaryCounts,
    });

    const secondaryOps: SecondaryMutationOp[] = [
      ...diff.ops,
      { type: 'set', col: 'settings', id: statusDocId, data: finalStatusPayload },
    ];

    return {
      ok: true,
      mode,
      startedAt,
      completedAt,
      syncedAt: completedAt,
      lastSyncAt: completedAt,
      durationMs,
      syncedBy: syncedByLabel,
      lastSyncBy: syncedByLabel,
      status: 'completed',
      redgitsAccountUsed: authenticatedAccount,
      diff: {
        added: diff.added,
        updated: diff.updated,
        skippedUnchanged: diff.skippedUnchanged,
        totalWritten: diff.totalWritten,
      },
      counts: diff.summaryCounts,
      syncedLeads,
      syncedExpired,
      secondaryOps,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Failed to sync with RedGITS';
    await persistStatus({
      status: 'failed',
      mode,
      startedAt,
      completedAt: new Date().toISOString(),
      error: errMsg,
    }).catch(() => {});
    throw err;
  }
}
