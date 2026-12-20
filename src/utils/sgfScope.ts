import type { Client, Package, Payment } from '../types';
import { toValidDate } from './dateUtils';
import { getEffectivePaymentCollected } from './pricing';
import { resolvePaymentBranch } from './branchUtils';

export type SgfDateRange = 'today' | 'month' | 'quarter' | 'all';

const SGF_POSITIVE_REGEX =
  /\b(sgf|mma|kickboxing|boxing|jiu[\s-]?jitsu|bjj|muay\s*thai|gymnastics?|calisthenics|ballet|pilates|flexibility|afro\s*danc(?:e|ing)|peachy|inversion|jumprope|jump\s*rope|jumprobe|combat|martial\s*arts?)\b/i;

const SGF_EXCLUSION_REGEX =
  /\b(physio|physiotherapy|cure\s*clinic|chiro|nutrition|diet|inbody|visbody|kitchen|smoothie|shake|coffee|pt\s*only|personal\s*training)\b/i;

export function isSgfAcademyPackageName(name?: string, category?: string): boolean {
  const catLower = String(category || '').trim().toLowerCase();
  if (catLower === 'sgf' || catLower === 'sgf academy' || catLower === 'mma' || catLower.includes('sgf')) {
    return true;
  }
  const combined = `${name || ''} ${category || ''}`.trim();
  if (!combined) return false;
  if (SGF_EXCLUSION_REGEX.test(combined) && !/\bsgf\b/i.test(combined)) {
    return false;
  }
  return SGF_POSITIVE_REGEX.test(combined);
}

export function isSgfAcademyPayment(payment: Payment, packages: Package[] = []): boolean {
  if (!payment || payment.deleted_at || payment.status === 'refunded' || payment.status === 'failed') {
    return false;
  }
  const pkgName = String(payment.packageType || '').trim();
  const rawCat = String((payment as any).packageCategory || '').trim();
  if (isSgfAcademyPackageName(pkgName, rawCat)) {
    return true;
  }
  const matchedPkg = packages.find(
    (p) => p.name.trim().toLowerCase() === pkgName.toLowerCase()
  );
  if (matchedPkg && isSgfAcademyPackageName(matchedPkg.name, matchedPkg.category || matchedPkg.tier)) {
    return true;
  }
  return false;
}

export function isSgfAcademyClient(client: Client, packages: Package[] = []): boolean {
  if (!client || client.isDeleted) return false;
  const memberId = String(client.memberId || '').trim().toUpperCase();
  const barcode = String(client.barcode || '').trim().toUpperCase();
  const prefix = String(client.memberCodePrefix || '').trim().toUpperCase();

  if (prefix === 'Q' || /^Q\d+/i.test(memberId) || /^Q\d+/i.test(barcode)) {
    return true;
  }
  if (
    Array.isArray(client.secondaryBarcodes) &&
    client.secondaryBarcodes.some((bc) => /^Q\d+/i.test(String(bc || '').trim()))
  ) {
    return true;
  }
  if (client.packageType && isSgfAcademyPackageName(client.packageType)) {
    return true;
  }
  if (Array.isArray(client.packages)) {
    for (const cp of client.packages) {
      if (isSgfAcademyPackageName(cp?.packageName, cp?.packageCategory || cp?.category)) {
        return true;
      }
      const catalogMatch = packages.find(
        (p) => p.name.trim().toLowerCase() === String(cp?.packageName || '').trim().toLowerCase()
      );
      if (catalogMatch && isSgfAcademyPackageName(catalogMatch.name, catalogMatch.category)) {
        return true;
      }
    }
  }
  return false;
}

function getLocalDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export interface SgfOwnerMetrics {
  totalRevenue: number;
  todayRevenue: number;
  monthRevenue: number;
  transactionCount: number;
  memberRateRevenue: number;
  outsiderQRevenue: number;
  activeSgfMembers: number;
  expiredSgfMembers: number;
  byPaymentMethod: Array<{ method: string; amount: number; count: number }>;
  byPackage: Array<{ packageName: string; amount: number; count: number }>;
  byBranch: Array<{ branch: string; amount: number; count: number }>;
  monthlyTrend: Array<{ month: string; label: string; amount: number; count: number }>;
  scopedPayments: Payment[];
  scopedClients: Client[];
}

export function computeSgfOwnerMetrics(
  payments: Payment[],
  clients: Client[],
  packages: Package[],
  dateRange: SgfDateRange = 'month',
  now = new Date()
): SgfOwnerMetrics {
  const todayKey = getLocalDayKey(now);
  const monthPrefix = todayKey.slice(0, 7);
  const quarterStart = new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1);

  const clientById = new Map<string, Client>();
  for (const c of clients) {
    if (c?.id) clientById.set(c.id, c);
  }

  let totalRevenue = 0;
  let todayRevenue = 0;
  let monthRevenue = 0;
  let memberRateRevenue = 0;
  let outsiderQRevenue = 0;

  const methodMap = new Map<string, { method: string; amount: number; count: number }>();
  const packageMap = new Map<string, { packageName: string; amount: number; count: number }>();
  const branchMap = new Map<string, { branch: string; amount: number; count: number }>();
  const monthMap = new Map<string, { month: string; label: string; amount: number; count: number }>();

  for (let offset = 5; offset >= 0; offset -= 1) {
    const dt = new Date(now.getFullYear(), now.getMonth() - offset, 1);
    const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
    const label = dt.toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
    monthMap.set(key, { month: key, label, amount: 0, count: 0 });
  }

  const scopedPayments: Payment[] = [];

  for (const p of payments) {
    if (!isSgfAcademyPayment(p, packages)) continue;
    const dt = toValidDate(p.date || p.created_at);
    const collected = getEffectivePaymentCollected(p);
    const dayKey = dt ? getLocalDayKey(dt) : '';

    if (dayKey === todayKey) {
      todayRevenue += collected;
    }
    if (dayKey.startsWith(monthPrefix)) {
      monthRevenue += collected;
    }
    if (dayKey) {
      const mEntry = monthMap.get(dayKey.slice(0, 7));
      if (mEntry) {
        mEntry.amount += collected;
        mEntry.count += 1;
      }
    }

    let inSelectedRange = dateRange === 'all';
    if (dateRange === 'today') {
      inSelectedRange = dayKey === todayKey;
    } else if (dateRange === 'month') {
      inSelectedRange = dayKey.startsWith(monthPrefix);
    } else if (dateRange === 'quarter' && dt) {
      inSelectedRange = dt.getTime() >= quarterStart.getTime();
    }

    if (!inSelectedRange) continue;

    scopedPayments.push(p);
    totalRevenue += collected;

    const client = clientById.get(p.clientId);
    const isOutsiderQ =
      String(client?.memberCodePrefix || '').toUpperCase() === 'Q' ||
      /^Q\d+/i.test(String(client?.memberId || '')) ||
      String(p.packageType || '').toLowerCase().includes('outsider');

    if (isOutsiderQ) {
      outsiderQRevenue += collected;
    } else {
      memberRateRevenue += collected;
    }

    const methodKey = p.method || 'Cash';
    const methodEntry = methodMap.get(methodKey) || { method: methodKey, amount: 0, count: 0 };
    methodEntry.amount += collected;
    methodEntry.count += 1;
    methodMap.set(methodKey, methodEntry);

    const pkgKey = p.packageType || 'SGF Program';
    const pkgEntry = packageMap.get(pkgKey) || { packageName: pkgKey, amount: 0, count: 0 };
    pkgEntry.amount += collected;
    pkgEntry.count += 1;
    packageMap.set(pkgKey, pkgEntry);

    const branchKey = resolvePaymentBranch(p, client);
    const brEntry = branchMap.get(branchKey) || { branch: branchKey, amount: 0, count: 0 };
    brEntry.amount += collected;
    brEntry.count += 1;
    branchMap.set(branchKey, brEntry);
  }

  scopedPayments.sort(
    (a, b) =>
      (toValidDate(b.date || b.created_at)?.getTime() || 0) -
      (toValidDate(a.date || a.created_at)?.getTime() || 0)
  );

  const scopedClients = clients.filter((c) => isSgfAcademyClient(c, packages));
  const activeSgfMembers = scopedClients.filter(
    (c) => c.status === 'Active' || c.status === 'Nearly Expired'
  ).length;
  const expiredSgfMembers = scopedClients.filter((c) => c.status === 'Expired').length;

  return {
    totalRevenue,
    todayRevenue,
    monthRevenue,
    transactionCount: scopedPayments.length,
    memberRateRevenue,
    outsiderQRevenue,
    activeSgfMembers,
    expiredSgfMembers,
    byPaymentMethod: Array.from(methodMap.values()).sort((a, b) => b.amount - a.amount),
    byPackage: Array.from(packageMap.values()).sort((a, b) => b.amount - a.amount),
    byBranch: Array.from(branchMap.values()).sort((a, b) => b.amount - a.amount),
    monthlyTrend: Array.from(monthMap.values()),
    scopedPayments,
    scopedClients,
  };
}
