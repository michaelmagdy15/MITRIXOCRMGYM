import type { Client, Payment, User } from '../types';
import { getPaymentTenderColumns } from './paymentTenders';
import { resolvePaymentCategory } from './paymentCategories';
import { validateEgyptianNationalId } from './validationRules';
import { toValidDate } from './dateUtils';
import { cairoDayKey } from './noteMeta';

/**
 * Exact INZAN December 2026 Excel formula constants:
 * - VAT = Achieved * 12.25%
 * - After VAT = Achieved - VAT
 * - Commission % tiered by Achieved / Target:
 *   >= 200% => 7.5%
 *   >= 150% => 7.0%
 *   >= 120% => 6.5%
 *   >= 100% => 5.0%
 *   >= 80%  => 4.0%
 *   < 80%   => 0%
 * - Commission = After VAT * Commission %
 */
export const INZAN_SHEET_VAT_RATE = 0.1225;

export const INZAN_DEFAULT_MONTHLY_TARGETS: Readonly<Record<string, number>> = {
  'abdelrhman adel': 350000,
  'abdelrahman adel': 350000,
  'a.adel': 350000,
  '3abkar': 350000,
  'kristen jacob': 330000,
  'kristen': 330000,
  'sherif ramadan': 270000,
  'sherif': 270000,
  'abdelrahman simary': 330000,
  'simary': 330000,
  'marwan emad': 250000,
  'marwan': 250000,
  'ahmed abdelsalam': 150000,
  'a.abdelsalam': 150000,
  'medo': 150000,
};

export function getInzanCommissionRate(achievementRatio: number): number {
  if (!Number.isFinite(achievementRatio) || achievementRatio < 0.8) return 0;
  if (achievementRatio >= 2.0) return 0.075;
  if (achievementRatio >= 1.5) return 0.07;
  if (achievementRatio >= 1.2) return 0.065;
  if (achievementRatio >= 1.0) return 0.05;
  return 0.04;
}

export interface SalesRepSheetSummaryRow {
  repKey: string;
  name: string;
  achieved: number;
  target: number;
  percent: number; // ratio e.g. 1.4086 = 140.86%
  isGreen: boolean; // >= 80%
  vat: number;
  afterVat: number;
  commissionRate: number;
  commission: number;
  dealCount: number;
}

export type SheetCategoryFilter = 'Memberships' | 'PT' | 'MMA_SGF' | 'Classes' | 'All';

export interface SalesPaymentSheetRow {
  paymentId: string;
  payment: Payment;
  date: string;
  memberId: string;
  receiptNumber: string;
  name: string;
  mobile: string;
  source: string;
  gender: string;
  age: number | null;
  ageGroup: string;
  type: string;
  packageName: string;
  cash: number;
  visa: number;
  instapay: number;
  other: number;
  discountPercent: number | null;
  receivedBy: string;
  targetRep: string;
  salesRepId: string;
  total: number;
  note: string;
}

export interface DemographicBreakdownBucket {
  label: string;
  count: number;
  total: number;
}

export interface SalesPaymentSheetReport {
  rows: SalesPaymentSheetRow[];
  repSummaries: SalesRepSheetSummaryRow[];
  grandTotal: number;
  grandCash: number;
  grandVisa: number;
  grandInstapay: number;
  grandOther: number;
  grandTarget: number;
  grandPercent: number;
  grandVat: number;
  grandAfterVat: number;
  grandCommission: number;
  bySource: DemographicBreakdownBucket[];
  byGender: DemographicBreakdownBucket[];
  byAgeGroup: DemographicBreakdownBucket[];
}

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

const SHEET_REP_CANONICAL: Readonly<Record<string, string>> = {
  'a.adel': 'Abdelrhman Adel',
  'a adel': 'Abdelrhman Adel',
  '3abkar': 'Abdelrhman Adel',
  'akar': 'Abdelrhman Adel',
  'abdelrahman adel': 'Abdelrhman Adel',
  'abdelrhman adel': 'Abdelrhman Adel',
  'kristen': 'kristen Jacob',
  'kristen jacob': 'kristen Jacob',
  'sherif': 'Sherif Ramadan',
  'sherif ramadan': 'Sherif Ramadan',
  'simary': 'Abdelrahman Simary',
  'a.simary': 'Abdelrahman Simary',
  'abdelrahman simary': 'Abdelrahman Simary',
  'marwan': 'Marwan Emad',
  'marwan emad': 'Marwan Emad',
  'medo': 'Ahmed Abdelsalam',
  'a.abdelsalam': 'Ahmed Abdelsalam',
  'ahmed abdelsalam': 'Ahmed Abdelsalam',
  'mr.khalid': 'Khaled Afifi',
  'mr.khaled': 'Khaled Afifi',
  'khaled afifi': 'Khaled Afifi',
  'hazem': 'Hazem Tarek',
  'h.hawas': 'Hazem Tarek',
  'hazem tarek': 'Hazem Tarek',
};

export function canonicalizeSheetRepName(raw: unknown): string {
  const s = String(raw || '').trim();
  if (!s) return 'Unassigned';
  const low = s.toLowerCase();
  return SHEET_REP_CANONICAL[low] || s;
}

export function computeAgeFromClient(client?: Partial<Client> | null, refDate = new Date()): number | null {
  if (!client) return null;
  let dob: Date | null = null;
  const rawDob = (client as any).dateOfBirth || (client as any).dob || (client as any).birthDate;
  if (rawDob) {
    dob = toValidDate(rawDob);
  }
  if (!dob && client.nationalId) {
    const parsed = validateEgyptianNationalId(String(client.nationalId));
    if (parsed.valid && parsed.birthDate) {
      dob = parsed.birthDate;
    }
  }
  if (!dob) return null;
  let age = refDate.getFullYear() - dob.getFullYear();
  const m = refDate.getMonth() - dob.getMonth();
  if (m < 0 || (m === 0 && refDate.getDate() < dob.getDate())) {
    age--;
  }
  if (age < 3 || age > 105) return null;
  return age;
}

export function getAgeGroup(age: number | null): string {
  if (age === null) return 'Unknown';
  if (age < 18) return '<18';
  if (age <= 24) return '18–24';
  if (age <= 34) return '25–34';
  if (age <= 44) return '35–44';
  return '45+';
}

export function classifySheetPaymentType(payment: Partial<Payment>): {
  category: SheetCategoryFilter;
  label: string;
} {
  const pkg = String(payment.packageType || '').toLowerCase();
  const rawCat = String(payment.package_category_type || '').toLowerCase();
  const combined = `${rawCat} ${pkg}`;
  if (
    combined.includes('sgf') ||
    combined.includes('mma') ||
    combined.includes('boxing') ||
    combined.includes('kickboxing') ||
    combined.includes('jiu')
  ) {
    return { category: 'MMA_SGF', label: 'MMA / SGF' };
  }
  const cat = resolvePaymentCategory(String(payment.packageType || ''), payment.package_category_type);
  if (cat === 'PT') {
    const isRenew = pkg.includes('renew') || String((payment as any).saleType || '').toLowerCase() === 'renew';
    return { category: 'PT', label: isRenew ? 'PT [Renew]' : 'PT [New]' };
  }
  if (cat === 'Classes') {
    return { category: 'Classes', label: 'Classes' };
  }
  const saleType = String((payment as any).saleType || (payment as any).type || '').toLowerCase();
  const isRenew = saleType.includes('renew') || pkg.includes('renew');
  return { category: 'Memberships', label: isRenew ? 'Renew Membership' : 'New Membership' };
}

export function matchesSheetCategory(payment: Partial<Payment>, filter: SheetCategoryFilter): boolean {
  if (filter === 'All') return true;
  return classifySheetPaymentType(payment).category === filter;
}

export function computeRepSummaryRow(params: {
  name: string;
  achieved: number;
  target: number;
  dealCount: number;
}): SalesRepSheetSummaryRow {
  const achieved = round2(params.achieved);
  const target = round2(Math.max(0, params.target));
  const percent = target > 0 ? achieved / target : 0;
  const vat = round2(achieved * INZAN_SHEET_VAT_RATE);
  const afterVat = round2(achieved - vat);
  const commissionRate = getInzanCommissionRate(percent);
  const commission = round2(afterVat * commissionRate);
  return {
    repKey: params.name.toLowerCase(),
    name: params.name,
    achieved,
    target,
    percent,
    isGreen: target > 0 ? percent >= 0.8 : false,
    vat,
    afterVat,
    commissionRate,
    commission,
    dealCount: params.dealCount,
  };
}

export function buildSalesPaymentSheetReport(params: {
  payments: Payment[];
  clients: Client[];
  users?: User[];
  userTargets?: Record<string, number>;
  categoryFilter: SheetCategoryFilter;
  dateFilter?: string; // YYYY-MM-DD (daily mode) or YYYY-MM (monthly mode)
  branchFilter?: string;
  search?: string;
}): SalesPaymentSheetReport {
  const {
    payments,
    clients,
    users = [],
    userTargets = {},
    categoryFilter,
    dateFilter = '',
    branchFilter = 'All',
    search = '',
  } = params;

  const clientById = new Map<string, Client>();
  for (const c of clients || []) {
    if (c?.id) clientById.set(c.id, c);
  }
  const userById = new Map<string, User>();
  for (const u of users || []) {
    if (u?.id) userById.set(u.id, u);
  }

  const q = search.trim().toLowerCase();
  const rows: SalesPaymentSheetRow[] = [];

  for (const p of payments || []) {
    if (!p || p.deleted_at || (p as any).excludeFromTotals === true || (p as any).isDuplicate === true || p.status === 'refunded' || p.status === 'failed') continue;
    const pDay = cairoDayKey(p.date || (p as any).created_at);
    if (dateFilter && (!pDay || !pDay.startsWith(dateFilter))) continue;
    if (branchFilter && branchFilter !== 'All') {
      const b = String(p.branch || clientById.get(p.clientId)?.branch || '').trim();
      if (b.toLowerCase() !== branchFilter.toLowerCase()) continue;
    }
    if (!matchesSheetCategory(p, categoryFilter)) continue;

    const client = p.clientId ? clientById.get(p.clientId) : undefined;
    const tenders = getPaymentTenderColumns(p);
    const typeInfo = classifySheetPaymentType(p);
    const age = computeAgeFromClient(client);
    const ageGroup = getAgeGroup(age);
    const rawGender = String(client?.gender || (p as any).gender || '').trim();
    const gender = rawGender ? (rawGender.toLowerCase().startsWith('f') ? 'Female' : rawGender.toLowerCase().startsWith('m') ? 'Male' : rawGender) : 'Unknown';
    const source = String((p as any).leadSource || client?.source || (client as any)?.comeFromType || 'Unknown').trim() || 'Unknown';

    const repUser = p.sales_rep_id ? userById.get(p.sales_rep_id) : undefined;
    const targetRep = canonicalizeSheetRepName(p.salesName || repUser?.name || p.salesRep || 'Unassigned');
    const receiverUser = p.recordedBy ? userById.get(p.recordedBy) : undefined;
    const receivedBy = String((p as any).receivedBy || receiverUser?.name || p.recordedBy || '').trim();

    const recRaw = String(
      (p as any).receiptNumber ||
      (p as any).receipt_number ||
      (p as any).serialNumber ||
      (p.id.match(/^redgits-fin-\d+-(\d+)$/)?.[1] ?? '')
    ).trim();

    const row: SalesPaymentSheetRow = {
      paymentId: p.id,
      payment: p,
      date: pDay || String(p.date || '').slice(0, 10),
      memberId: String(client?.memberId || (p as any).memberId || client?.barcode || '').trim(),
      receiptNumber: recRaw,
      name: String(client?.name || p.clientName || (p as any).client_name || (p as any).guestName || 'Member').trim(),
      mobile: String(client?.phone || (p as any).phone || '').trim(),
      source,
      gender,
      age,
      ageGroup,
      type: typeInfo.label,
      packageName: String(p.packageType || '').trim(),
      cash: tenders.cash,
      visa: tenders.card,
      instapay: tenders.instapay,
      other: tenders.other,
      discountPercent:
        (p as any).discountPercent !== undefined && (p as any).discountPercent !== null
          ? Number((p as any).discountPercent)
          : p.originalAmount && p.originalAmount > tenders.total && tenders.total > 0
          ? round2(((p.originalAmount - tenders.total) / p.originalAmount) * 100)
          : null,
      receivedBy,
      targetRep,
      salesRepId: String(p.sales_rep_id || ''),
      total: tenders.total,
      note: String(p.notes || '').trim(),
    };

    if (q) {
      const hay = `${row.name} ${row.memberId} ${row.receiptNumber} ${row.mobile} ${row.packageName} ${row.targetRep} ${row.source} ${row.note}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }

    rows.push(row);
  }

  rows.sort((a, b) => a.date.localeCompare(b.date) || a.receiptNumber.localeCompare(b.receiptNumber));

  // Aggregate per rep
  const repTotals = new Map<string, { name: string; achieved: number; count: number; repId: string }>();
  const sourceTotals = new Map<string, { count: number; total: number }>();
  const genderTotals = new Map<string, { count: number; total: number }>();
  const ageTotals = new Map<string, { count: number; total: number }>();

  let grandTotal = 0;
  let grandCash = 0;
  let grandVisa = 0;
  let grandInstapay = 0;
  let grandOther = 0;

  for (const r of rows) {
    grandTotal += r.total;
    grandCash += r.cash;
    grandVisa += r.visa;
    grandInstapay += r.instapay;
    grandOther += r.other;

    const rKey = r.targetRep.toLowerCase();
    const cur = repTotals.get(rKey) || { name: r.targetRep, achieved: 0, count: 0, repId: r.salesRepId };
    cur.achieved += r.total;
    cur.count += 1;
    if (!cur.repId && r.salesRepId) cur.repId = r.salesRepId;
    repTotals.set(rKey, cur);

    const sCur = sourceTotals.get(r.source) || { count: 0, total: 0 };
    sCur.count += 1;
    sCur.total += r.total;
    sourceTotals.set(r.source, sCur);

    const gCur = genderTotals.get(r.gender) || { count: 0, total: 0 };
    gCur.count += 1;
    gCur.total += r.total;
    genderTotals.set(r.gender, gCur);

    const aCur = ageTotals.get(r.ageGroup) || { count: 0, total: 0 };
    aCur.count += 1;
    aCur.total += r.total;
    ageTotals.set(r.ageGroup, aCur);
  }

  const repSummaries: SalesRepSheetSummaryRow[] = Array.from(repTotals.values())
    .map((entry) => {
      const target =
        (entry.repId && userTargets[entry.repId] ? Number(userTargets[entry.repId]) : 0) ||
        INZAN_DEFAULT_MONTHLY_TARGETS[entry.name.toLowerCase()] ||
        0;
      return computeRepSummaryRow({
        name: entry.name,
        achieved: entry.achieved,
        target,
        dealCount: entry.count,
      });
    })
    .sort((a, b) => b.achieved - a.achieved);

  const grandTarget = round2(repSummaries.reduce((s, r) => s + r.target, 0));
  const grandVat = round2(repSummaries.reduce((s, r) => s + r.vat, 0));
  const grandAfterVat = round2(repSummaries.reduce((s, r) => s + r.afterVat, 0));
  const grandCommission = round2(repSummaries.reduce((s, r) => s + r.commission, 0));

  const toBuckets = (m: Map<string, { count: number; total: number }>): DemographicBreakdownBucket[] =>
    Array.from(m.entries())
      .map(([label, v]) => ({ label, count: v.count, total: round2(v.total) }))
      .sort((a, b) => b.total - a.total);

  return {
    rows,
    repSummaries,
    grandTotal: round2(grandTotal),
    grandCash: round2(grandCash),
    grandVisa: round2(grandVisa),
    grandInstapay: round2(grandInstapay),
    grandOther: round2(grandOther),
    grandTarget,
    grandPercent: grandTarget > 0 ? round2(grandTotal) / grandTarget : 0,
    grandVat,
    grandAfterVat,
    grandCommission,
    bySource: toBuckets(sourceTotals),
    byGender: toBuckets(genderTotals),
    byAgeGroup: toBuckets(ageTotals),
  };
}
