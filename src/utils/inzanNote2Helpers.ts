import { toValidDate, GYM_DEFAULT_TIMEZONE } from './dateUtils';

/**
 * Strips trailing RedGITS numeric suffixes like "( 15338 )" or "(0000)",
 * collapses whitespace, and lowercases for canonical package comparisons.
 */
export function normalizeBasePackageName(name?: string | null): string {
  return String(name || '')
    .replace(/\(\s*\d+\s*\)\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Strips RedGITS numeric IDs "( 15130 )" / "( 0 )" and "( Early Renewal )" markers
 * so overlapping active Basic/Primary memberships can be detected reliably.
 */
export function normalizeCoreMembershipName(name?: string | null): string {
  return String(name || '')
    .replace(/\(\s*early\s+renewal\s*\)/gi, '')
    .replace(/\(\s*\d+\s*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Strips `[ID:123]` artifacts, rejects corrupted `{}` / `[object Object]` / empty placeholders,
 * and canonicalizes letter-prefixed member codes (`Q1542`, `P20`, `O390`, `C238`).
 */
export function sanitizeMemberCodeValue(raw: unknown): string {
  if (raw === null || raw === undefined || typeof raw === 'object') return '';
  const s = String(raw).replace(/\[ID:\d+\]/g, '').trim();
  const lower = s.toLowerCase();
  if (
    !s ||
    s === '0' ||
    s === '-' ||
    s === '{}' ||
    lower === 'null' ||
    lower === 'none' ||
    lower === 'undefined' ||
    lower.includes('[object object]') ||
    /^code\s*\(/i.test(s)
  ) {
    return '';
  }
  const prefixMatch = s.match(/^([qcpo])\s*-?\s*(\d+)$/i);
  if (prefixMatch && prefixMatch[1] && prefixMatch[2]) {
    return `${prefixMatch[1].toUpperCase()}${prefixMatch[2]}`;
  }
  return s;
}

/**
 * Cleans and deduplicates a `secondaryBarcodes` array, stripping corrupted values.
 */
export function sanitizeSecondaryBarcodesList(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of values) {
    const clean = sanitizeMemberCodeValue(item);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

/**
 * Finds the first valid Inzan letter-prefixed code (`Q...`, `P...`, `O...`, `C...`) across candidates.
 */
export function extractPreferredLetterCode(candidates: unknown[]): string {
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) {
      for (const item of candidate) {
        const clean = sanitizeMemberCodeValue(item);
        if (/^[QCPO]\d+$/i.test(clean)) return clean.toUpperCase();
      }
    } else {
      const clean = sanitizeMemberCodeValue(candidate);
      if (/^[QCPO]\d+$/i.test(clean)) return clean.toUpperCase();
    }
  }
  return '';
}

/**
 * Distinguishes Secondary add-on / PT / SGF / Academy packages from Primary memberships.
 */
export function isSecondaryPackageLike(pkg: any, catalogCategory?: string, catalogHierarchy?: string): boolean {
  if (!pkg) return false;
  const pkgName = String(pkg.packageName || pkg.name || '');
  if (
    pkg.isPT === true ||
    String(pkg.type || '').toLowerCase() === 'pt' ||
    pkg.isComplimentary === true ||
    /complimentary\s*pt/i.test(pkgName) ||
    (/^(invitation|guest\s*pass|day\s*pass|free\s*trial)\b/i.test(pkgName.trim()) &&
      Number(pkg.amount ?? pkg.pricePaid ?? pkg.price ?? 0) <= 0)
  ) {
    return true;
  }
  if (
    (pkg.hierarchy === 'Primary' || pkg.hierarchyType === 'Primary') &&
    (/\b(annual|basic|premium|gold|vip|\d+\s*month)/i.test(pkgName) || /\bmembership\b/i.test(pkgName)) &&
    !/\bsession/i.test(pkgName)
  ) {
    return false;
  }
  if (
    pkg.hierarchyType === 'Secondary' ||
    pkg.hierarchy === 'Secondary' ||
    pkg.packageHierarchy === 'Secondary' ||
    catalogHierarchy === 'Secondary'
  ) {
    return true;
  }
  const haystack = `${pkg.category || pkg.packageCategory || catalogCategory || ''} ${pkgName}`;
  return /\bpt\b|\bsgf\b|academy|gymnastic|mma|private\s*train|personal\s*train|group\s*pt|semi\s*private|nutrition|physiotherapy|massage|assessment|recovery/i.test(
    haystack
  );
}

/**
 * Returns true for Primary gym memberships (Basic Membership, Annual, etc.), false for PT/add-ons.
 */
export function isPrimaryMembershipPackage(pkg: any, catalogCategory?: string, catalogHierarchy?: string): boolean {
  if (!pkg) return false;
  return !isSecondaryPackageLike(pkg, catalogCategory, catalogHierarchy);
}

function scorePackageRichness(pkg: Record<string, any>): number {
  const rawName = String(pkg.packageName || pkg.name || '');
  const rawId = String(pkg.id || '');
  const isZeroStub = /\(\s*0+\s*\)\s*$/i.test(rawName) || /^redgits-0+$/i.test(rawId);
  let score = isZeroStub ? 0 : 100;
  if (!/\(\s*\d+\s*\)\s*$/.test(rawName)) score += 2;
  if (pkg.salesRepName) score += 20;
  if (Number(pkg.amount || 0) > 0) score += 10;
  if (pkg.benefits && Object.keys(pkg.benefits).length > 0) score += 10;
  if (rawId && !/^redgits-0+$/i.test(rawId)) score += 5;
  return score;
}

function isRedgitsImportedPackage(pkg: Record<string, any>): boolean {
  if (!pkg || typeof pkg !== 'object') return false;
  const rawId = String(pkg.id || '').trim();
  const rawName = String(pkg.packageName || pkg.name || '').trim();
  return (
    /^(redgits-|pkg-sub-)/i.test(rawId) ||
    /\(\s*\d+\s*\)\s*$/.test(rawName) ||
    Boolean(pkg.serialNumber || pkg.receiptSn)
  );
}

const OVERLAP_DEDUPE_WINDOW_MS = 45 * 86400000;

/**
 * Collapses duplicate package entries:
 * 1) Exact duplicates sharing normalized base name, start day, end day, and status —
 *    EXCEPT distinct same-day CRM stacked session purchases (e.g. buying two 8-session SGF packs on the same day),
 *    which are combined cleanly by summing `sessionsTotal`, `sessionsRemaining`, and amounts.
 * 2) Overlapping redundant Active Primary memberships sharing core name with start dates within 45 days
 *    (e.g. legacy RedGITS "( 0 )" stubs alongside the real package), while preserving future-start renewals (>45d apart).
 */
export function deduplicateClientPackages<T extends Record<string, any>>(pkgs: T[]): T[] {
  if (!Array.isArray(pkgs) || pkgs.length <= 1) return Array.isArray(pkgs) ? pkgs : [];
  const exactIndexMap = new Map<string, number>();
  const out: T[] = [];

  for (const pkg of pkgs) {
    if (!pkg) continue;
    const rawName = pkg.packageName || pkg.name;
    const baseName = normalizeBasePackageName(rawName);
    const startDay = String(pkg.startDate || '').slice(0, 10);
    const endDay = String(pkg.endDate || '').slice(0, 10);
    const statusKey = String(pkg.status || '').trim().toLowerCase();
    const dedupeKey = `${baseName}|${startDay}|${endDay}|${statusKey}`;

    if (baseName && exactIndexMap.has(dedupeKey)) {
      const existingIdx = exactIndexMap.get(dedupeKey)!;
      const existing = out[existingIdx]!;
      const existingTotal = Number(existing.totalSessions ?? existing.sessionsTotal ?? 0);
      const curTotal = Number(pkg.totalSessions ?? pkg.sessionsTotal ?? 0);
      const isDistinctStackedSessionPurchase =
        statusKey === 'active' &&
        !isRedgitsImportedPackage(existing) &&
        !isRedgitsImportedPackage(pkg) &&
        Boolean(existing.id && pkg.id && existing.id !== pkg.id) &&
        Number.isFinite(existingTotal) &&
        existingTotal > 0 &&
        Number.isFinite(curTotal) &&
        curTotal > 0;

      if (isDistinctStackedSessionPurchase) {
        const existingRem = Number(existing.sessionsRemaining ?? existingTotal);
        const curRem = Number(pkg.sessionsRemaining ?? curTotal);
        const mergedTotal = existingTotal + curTotal;
        const mergedRem =
          (Number.isFinite(existingRem) ? existingRem : existingTotal) +
          (Number.isFinite(curRem) ? curRem : curTotal);
        const existingAmount = Number(existing.amount ?? existing.pricePaid ?? 0);
        const curAmount = Number(pkg.amount ?? pkg.pricePaid ?? 0);
        const existingPaid = Number(existing.amountPaid ?? existing.paidAmount ?? 0);
        const curPaid = Number(pkg.amountPaid ?? pkg.paidAmount ?? 0);
        const existingIds = Array.isArray(existing.stackedIds) ? existing.stackedIds : [existing.id];
        const incomingIds = Array.isArray(pkg.stackedIds) ? pkg.stackedIds : [pkg.id];
        out[existingIdx] = {
          ...existing,
          sessionsTotal: mergedTotal,
          totalSessions: mergedTotal,
          sessionsRemaining: mergedRem,
          amount: (Number.isFinite(existingAmount) ? existingAmount : 0) + (Number.isFinite(curAmount) ? curAmount : 0),
          amountPaid: (Number.isFinite(existingPaid) ? existingPaid : 0) + (Number.isFinite(curPaid) ? curPaid : 0),
          stackCount: Number(existing.stackCount || 1) + Number(pkg.stackCount || 1),
          stackedIds: Array.from(new Set([...existingIds, ...incomingIds].filter(Boolean))),
        } as T;
        continue;
      }

      if (scorePackageRichness(pkg) > scorePackageRichness(existing)) {
        out[existingIdx] = pkg;
      }
      continue;
    }

    // Check overlapping redundant Active Primary memberships (e.g. RedGITS "( 0 )" stubs within 45 days)
    if (statusKey === 'active' && isPrimaryMembershipPackage(pkg)) {
      const coreName = normalizeCoreMembershipName(rawName);
      const curStart = toValidDate(pkg.startDate);
      if (coreName && curStart) {
        const overlapIdx = out.findIndex((existing) => {
          if (String(existing.status || '').trim().toLowerCase() !== 'active') return false;
          if (!isPrimaryMembershipPackage(existing)) return false;
          const existingCore = normalizeCoreMembershipName(existing.packageName || existing.name);
          if (existingCore !== coreName) return false;
          const existingStart = toValidDate(existing.startDate);
          if (!existingStart) return false;
          return Math.abs(curStart.getTime() - existingStart.getTime()) <= OVERLAP_DEDUPE_WINDOW_MS;
        });
        if (overlapIdx !== -1) {
          const existing = out[overlapIdx]!;
          const curScore = scorePackageRichness(pkg);
          const existingScore = scorePackageRichness(existing);
          const curEndMs = toValidDate(pkg.endDate)?.getTime() || 0;
          const existingEndMs = toValidDate(existing.endDate)?.getTime() || 0;
          if (curScore > existingScore || (curScore === existingScore && curEndMs > existingEndMs)) {
            out[overlapIdx] = pkg;
            if (baseName) exactIndexMap.set(dedupeKey, overlapIdx);
          }
          continue;
        }
      }
    }

    const newIdx = out.length;
    if (baseName) exactIndexMap.set(dedupeKey, newIdx);
    out.push(pkg);
  }
  return out;
}

export interface ActiveSessionSummary<T extends Record<string, any> = any> {
  dedupedPackages: T[];
  activeSecondaryPaidPkgs: T[];
  paidPtTotal: number;
  paidPtRemaining: number;
  paidPtUsed: number;
  activeSecondaryCount: number;
  totalActiveNumericSessionsRemaining: number;
}

/**
 * Computes combined paid session quotas across ALL active, non-expired secondary/SGF/PT packages
 * without counting complimentary grants or calendar-day Primary memberships.
 */
export function computeActiveSessionSummary<T extends Record<string, any>>(
  pkgs: T[],
  nowMs: number = Date.now(),
  isSecondaryFn: (pkg: T) => boolean = (pkg) => isSecondaryPackageLike(pkg)
): ActiveSessionSummary<T> {
  const dedupedPackages = deduplicateClientPackages(Array.isArray(pkgs) ? pkgs : []);
  const activeSecondaryPaidPkgs: T[] = [];
  let paidPtTotal = 0;
  let paidPtRemaining = 0;
  let totalActiveNumericSessionsRemaining = 0;

  for (const pkg of dedupedPackages) {
    if (!pkg) continue;
    if (isPackageExpired(pkg, nowMs)) continue;
    const statusLower = String(pkg.status || '').trim().toLowerCase();
    if (statusLower !== 'active' && statusLower !== 'hold' && statusLower !== 'frozen') continue;

    const pkgName = String(pkg.packageName || pkg.name || '');
    const catLower = String(pkg.category || pkg.packageCategory || '').trim().toLowerCase();
    const isComplimentary =
      pkg.isComplimentary === true ||
      catLower === 'complimentary' ||
      /complimentary/i.test(pkgName);
    if (isComplimentary) continue;

    const rawTotal = pkg.totalSessions ?? pkg.sessionsTotal;
    const rawRem = pkg.sessionsRemaining;
    const isUnlimited =
      String(rawTotal ?? '').toLowerCase() === 'unlimited' ||
      String(rawRem ?? '').toLowerCase() === 'unlimited';
    if (isUnlimited) continue;

    const numTotal = Number(rawTotal ?? 0);
    const isCalendarMembershipDays =
      pkg.hierarchy === 'Primary' &&
      /\bmembership\b/i.test(pkgName) &&
      !/\bsession/i.test(pkgName) &&
      numTotal >= 30;
    if (isCalendarMembershipDays) continue;

    const safeTotal = Number.isFinite(numTotal) && numTotal > 0 ? numTotal : 0;
    const parsedRem = rawRem !== undefined && rawRem !== null ? Number(rawRem) : safeTotal;
    const safeRem = Number.isFinite(parsedRem) && parsedRem >= 0 ? parsedRem : 0;

    if (safeTotal > 0 || safeRem > 0) {
      totalActiveNumericSessionsRemaining += safeRem;
    }

    if (isSecondaryFn(pkg) && statusLower === 'active') {
      activeSecondaryPaidPkgs.push(pkg);
      paidPtTotal += safeTotal > 0 ? safeTotal : safeRem;
      paidPtRemaining += safeRem;
    }
  }

  return {
    dedupedPackages,
    activeSecondaryPaidPkgs,
    paidPtTotal,
    paidPtRemaining,
    paidPtUsed: Math.max(0, paidPtTotal - paidPtRemaining),
    activeSecondaryCount: activeSecondaryPaidPkgs.length,
    totalActiveNumericSessionsRemaining,
  };
}

/**
 * Determines whether a package is expired (either explicitly marked Expired/Cancelled,
 * or non-Queued / non-Hold whose endDate is strictly before today's start of day).
 */
export function isPackageExpired(pkg: any, nowMs: number = Date.now()): boolean {
  if (!pkg) return false;
  const statusLower = String(pkg.status || '').trim().toLowerCase();
  if (statusLower === 'expired' || statusLower === 'cancelled') return true;
  const isQueued = statusLower === 'queued' || Boolean(pkg.isQueuedRenewal);
  const isFrozen = statusLower === 'hold' || statusLower === 'frozen' || Boolean(pkg.isOnHold);
  if (isQueued || isFrozen) return false;
  const endDt = toValidDate(pkg.endDate);
  if (!endDt) return false;
  const todayStart = new Date(nowMs);
  todayStart.setHours(0, 0, 0, 0);
  return endDt.getTime() < todayStart.getTime();
}

/**
 * Formats a timestamp string or Date explicitly in Africa/Cairo timezone.
 * Timezone-less RedGITS SQL strings ("YYYY-MM-DD HH:mm:ss") are already in Cairo wall-clock time
 * and are preserved verbatim without shifting.
 */
export function formatCairoDateTime(val: any, fallback: string = '—'): string {
  if (typeof val === 'string') {
    const trimmed = val.trim();
    const naiveMatch = trimmed.match(
      /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/
    );
    if (naiveMatch) {
      const [, y, m, d, hh, mm, ss = '00'] = naiveMatch;
      const utcWall = new Date(
        Date.UTC(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), Number(ss))
      );
      if (!isNaN(utcWall.getTime())) {
        try {
          return new Intl.DateTimeFormat('en-GB', {
            timeZone: 'UTC',
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hour12: true,
          }).format(utcWall);
        } catch {
          return fallback;
        }
      }
    }
  }
  const d = toValidDate(val);
  if (!d) return fallback;
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: GYM_DEFAULT_TIMEZONE,
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(d);
  } catch {
    return fallback;
  }
}

/**
 * Validates Normal freeze requests strictly against remaining package freeze days.
 */
export function validateNormalFreezeRequest(
  remainingDays: number,
  requestedDays: number,
  freezeType: 'Normal' | 'Back' | 'Medical'
): { allowed: boolean; error?: string } {
  if (freezeType !== 'Normal') {
    return { allowed: true };
  }
  const safeRem = Number.isFinite(remainingDays) ? Math.max(0, remainingDays) : 0;
  if (safeRem <= 0) {
    return {
      allowed: false,
      error: 'This package has 0 Normal freeze days remaining.',
    };
  }
  if (requestedDays > safeRem) {
    return {
      allowed: false,
      error: `Cannot apply ${requestedDays} days Normal freeze — only ${safeRem} freeze day(s) remaining on this package.`,
    };
  }
  return { allowed: true };
}

export interface PackageUpgradeNoteInfo {
  isUpgraded: boolean;
  upgradedTo?: string;
  upgradedAt?: string;
  note?: string;
}

/**
 * Resolves whether an expired/superseded package was closed due to a package upgrade
 * (either via stored `upgradedTo`/`upgradeNote` or retroactively from upgrade payment records).
 */
export function resolvePackageUpgradeNote(
  pkg: any,
  clientPayments?: any[]
): PackageUpgradeNoteInfo {
  if (!pkg) return { isUpgraded: false };
  if (pkg.upgradedTo || pkg.upgradeNote) {
    const target = pkg.upgradedTo ? String(pkg.upgradedTo) : undefined;
    return {
      isUpgraded: true,
      upgradedTo: target,
      upgradedAt: pkg.upgradedAt || undefined,
      note: pkg.upgradeNote || (target ? `Upgraded to ${target}` : 'Upgraded'),
    };
  }

  const statusLower = String(pkg.status || '').trim().toLowerCase();
  if ((statusLower === 'expired' || isPackageExpired(pkg)) && Array.isArray(clientPayments)) {
    const curBase = normalizeBasePackageName(pkg.packageName || pkg.name);
    if (curBase) {
      const upgradePay = clientPayments.find((pay: any) => {
        if (!pay || pay.deleted_at !== null && pay.deleted_at !== undefined) return false;
        if (!pay.isUpgradePayment || !pay.previousPackageName) return false;
        return normalizeBasePackageName(pay.previousPackageName) === curBase;
      });
      if (upgradePay) {
        const targetPkgName = String(upgradePay.packageType || upgradePay.packageName || '').trim();
        return {
          isUpgraded: true,
          upgradedTo: targetPkgName || undefined,
          upgradedAt: upgradePay.created_at || upgradePay.createdAt || upgradePay.date || undefined,
          note: targetPkgName ? `Upgraded to ${targetPkgName}` : 'Upgraded',
        };
      }
    }
  }

  return { isUpgraded: false };
}

/**
 * Resolves the maximum allowed daily gym check-ins.
 * Inzan strictly enforces 1 gym check-in per day regardless of active PT/add-on packages;
 * PT sessions are deducted via the dedicated Desk PT action.
 */
export function resolveMaxDailyCheckins(params: {
  isInzan: boolean;
  ptSessionsToday?: number;
  groupClassesToday?: number;
}): number {
  if (params.isInzan) return 1;
  return Math.max(1, (Number(params.ptSessionsToday) || 0) + (Number(params.groupClassesToday) || 0));
}

function resolveCairoDateDay(rawDate: any): string {
  if (!rawDate) return '';
  if (typeof rawDate === 'string') {
    const trimmed = rawDate.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    const naiveDtMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})[ T]\d{2}:\d{2}(?::\d{2})?$/);
    if (naiveDtMatch?.[1]) return naiveDtMatch[1];
  }
  const parsed = toValidDate(rawDate);
  if (!parsed) return '';
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: GYM_DEFAULT_TIMEZONE }).format(parsed);
  } catch {
    return '';
  }
}

/**
 * Finds an existing check-in record for the given member on the given Cairo date (`YYYY-MM-DD`).
 */
export function findTodayCheckinForMember(
  attendances: any[],
  member: { id?: string; memberId?: any } | null,
  cairoDateStr: string
): any | null {
  if (!member || !cairoDateStr || !Array.isArray(attendances) || attendances.length === 0) {
    return null;
  }
  const targetClientId = String(member.id || '').trim();
  const rawMid = member.memberId && typeof member.memberId !== 'object' ? String(member.memberId).trim() : '';
  const targetMemberId = rawMid && rawMid !== '[object Object]' ? rawMid : '';

  for (const a of attendances) {
    if (!a) continue;
    const attClientId = String(a.clientId || '').trim();
    const attMemberId = String(a.memberId || '').trim();
    const matchesClient =
      (targetClientId && attClientId === targetClientId) ||
      (targetMemberId && attMemberId === targetMemberId);
    if (!matchesClient) continue;

    const attDay = a.sessionDate ? String(a.sessionDate).slice(0, 10) : resolveCairoDateDay(a.date || a.checkedInAt);
    if (attDay === cairoDateStr) {
      return a;
    }
  }
  return null;
}

/**
 * Removes or un-stacks the member package(s) created by a deleted payment and
 * recalculates top-level member status, active packageType, expiry, and session balances.
 */
export function removeDeletedPaymentPackageAndSyncClient(
  clientData: Record<string, any> | null | undefined,
  deletedPayment: Record<string, any> | null | undefined,
  nowMs: number = Date.now()
): {
  changed: boolean;
  removedPackageNames: string[];
  clientUpdates: Record<string, any>;
} {
  if (!clientData || !deletedPayment) {
    return { changed: false, removedPackageNames: [], clientUpdates: {} };
  }

  const pkgs = Array.isArray(clientData.packages) ? [...clientData.packages] : [];
  const paymentId = String(deletedPayment.id || '').trim();
  const linkedEntitlementId = String(deletedPayment.linkedEntitlementId || '').trim();
  const paymentPkgNorm = normalizeBasePackageName(deletedPayment.packageType || deletedPayment.packageName);
  const paymentTs = toValidDate(deletedPayment.created_at || deletedPayment.createdAt || deletedPayment.date)?.getTime() || 0;
  const paymentDay = String(deletedPayment.created_at || deletedPayment.createdAt || deletedPayment.date || '').slice(0, 10);
  const paymentReceipt = String(deletedPayment.receiptSerial || deletedPayment.receiptSn || '').trim();
  const paymentAmount = Number(deletedPayment.amount ?? NaN);

  const removedPackageNames: string[] = [];
  let updatedPkgs: any[] = [];
  let matchedAny = false;

  // Step 1: Remove exact direct matches (`paymentId`, `linkedEntitlementId`, or `stackedPurchases` slice)
  for (const pkg of pkgs) {
    if (!pkg || typeof pkg !== 'object') continue;

    if (paymentId && (pkg.paymentId === paymentId || (linkedEntitlementId && pkg.linkedEntitlementId === linkedEntitlementId))) {
      matchedAny = true;
      removedPackageNames.push(String(pkg.packageName || pkg.name || paymentPkgNorm || 'Package'));
      continue;
    }

    if (
      paymentId &&
      Array.isArray(pkg.stackedPurchases) &&
      pkg.stackedPurchases.some((sp: any) => sp && sp.paymentId === paymentId)
    ) {
      const spIdx = pkg.stackedPurchases.findIndex((sp: any) => sp && sp.paymentId === paymentId);
      const removedSlice = pkg.stackedPurchases[spIdx];
      const nextStacked = pkg.stackedPurchases.filter((_: any, i: number) => i !== spIdx);
      matchedAny = true;
      removedPackageNames.push(String(pkg.packageName || pkg.name || paymentPkgNorm || 'Package'));

      if (nextStacked.length === 0) {
        continue;
      }

      const sliceSessions = Number(removedSlice?.sessions || 0);
      const curTotal = Number(pkg.totalSessions ?? pkg.sessionsTotal ?? 0);
      const curRem = Number(pkg.sessionsRemaining ?? curTotal);
      const nextTotal = Math.max(0, curTotal - sliceSessions);
      const nextRem = Math.max(0, curRem - sliceSessions);
      const nextAmount = Math.max(0, Number(pkg.amount ?? pkg.pricePaid ?? 0) - Number(removedSlice?.amount || 0));
      const nextPaid = Math.max(0, Number(pkg.amountPaid ?? pkg.paidAmount ?? 0) - Number(removedSlice?.amountPaid || 0));
      updatedPkgs.push({
        ...pkg,
        sessionsTotal: nextTotal,
        totalSessions: nextTotal,
        sessionsRemaining: nextRem,
        amount: nextAmount,
        amountPaid: nextPaid,
        stackCount: nextStacked.length,
        stackedPurchases: nextStacked,
        stackedIds: nextStacked.map((sp: any) => sp.id).filter(Boolean),
      });
      continue;
    }

    updatedPkgs.push(pkg);
  }

  // Step 2: Heuristic fallback for historical/legacy packages lacking `paymentId`
  if (!matchedAny && paymentPkgNorm && updatedPkgs.length > 0) {
    let bestIdx = -1;
    let bestScore = 0;

    updatedPkgs.forEach((pkg, idx) => {
      const pNorm = normalizeBasePackageName(pkg.packageName || pkg.name);
      if (!pNorm || pNorm !== paymentPkgNorm) return;

      let score = 0;
      const pkgReceipt = String(pkg.receiptSn || pkg.serialNumber || '').trim();
      if (paymentReceipt && pkgReceipt && pkgReceipt === paymentReceipt) score += 80;

      const pkgCreatedTs = toValidDate(pkg.createdAt)?.getTime() || 0;
      if (paymentTs > 0 && pkgCreatedTs > 0 && Math.abs(paymentTs - pkgCreatedTs) <= 180_000) {
        score += 60;
      }

      const pkgCreatedDay = String(pkg.createdAt || '').slice(0, 10);
      const pkgStartDay = String(pkg.startDate || '').slice(0, 10);
      if (paymentDay && (pkgCreatedDay === paymentDay || pkgStartDay === paymentDay)) {
        score += 25;
      }

      const pkgAmt = Number(pkg.amount ?? pkg.pricePaid ?? pkg.paidAmount ?? NaN);
      if (Number.isFinite(paymentAmount) && Number.isFinite(pkgAmt) && pkgAmt === paymentAmount) {
        score += 15;
      }

      // If client only has one package of this normalized name, allow removal on weaker match
      if (score < 20 && updatedPkgs.filter((other) => normalizeBasePackageName(other.packageName || other.name) === paymentPkgNorm).length === 1) {
        score += 20;
      }

      if (score > bestScore) {
        bestScore = score;
        bestIdx = idx;
      }
    });

    if (bestIdx !== -1 && bestScore >= 20) {
      const targetPkg = updatedPkgs[bestIdx];
      matchedAny = true;
      removedPackageNames.push(String(targetPkg.packageName || targetPkg.name || paymentPkgNorm));

      // If targetPkg is a stacked container (e.g. repaired 2x Dec 3 card), peel off one slice instead of deleting both
      if (Array.isArray(targetPkg.stackedPurchases) && targetPkg.stackedPurchases.length > 1) {
        let sliceIdx = targetPkg.stackedPurchases.findIndex((sp: any) => {
          const spTs = toValidDate(sp?.createdAt)?.getTime() || 0;
          return paymentTs > 0 && spTs > 0 && Math.abs(paymentTs - spTs) <= 180_000;
        });
        if (sliceIdx === -1) {
          sliceIdx = targetPkg.stackedPurchases.length - 1;
        }
        const removedSlice = targetPkg.stackedPurchases[sliceIdx];
        const nextStacked = targetPkg.stackedPurchases.filter((_: any, i: number) => i !== sliceIdx);
        const sliceSessions = Number(removedSlice?.sessions || 0);
        const curTotal = Number(targetPkg.totalSessions ?? targetPkg.sessionsTotal ?? 0);
        const curRem = Number(targetPkg.sessionsRemaining ?? curTotal);
        updatedPkgs[bestIdx] = {
          ...targetPkg,
          sessionsTotal: Math.max(0, curTotal - sliceSessions),
          totalSessions: Math.max(0, curTotal - sliceSessions),
          sessionsRemaining: Math.max(0, curRem - sliceSessions),
          amount: Math.max(0, Number(targetPkg.amount ?? targetPkg.pricePaid ?? 0) - Number(removedSlice?.amount || 0)),
          amountPaid: Math.max(0, Number(targetPkg.amountPaid ?? targetPkg.paidAmount ?? 0) - Number(removedSlice?.amountPaid || 0)),
          stackCount: nextStacked.length,
          stackedPurchases: nextStacked,
          stackedIds: nextStacked.map((sp: any) => sp.id).filter(Boolean),
        };
      } else {
        const targetCreatedTs = toValidDate(targetPkg.createdAt)?.getTime() || 0;
        const targetDay = String(targetPkg.createdAt || '').slice(0, 10);
        const targetReceipt = String(targetPkg.receiptSn || targetPkg.serialNumber || '').trim();
        updatedPkgs = updatedPkgs.filter((p, i) => {
          if (i === bestIdx) return false;
          // Also remove duplicate copies of the SAME purchase (e.g. pkg-primary-X + redgits-X mirrors),
          // otherwise the member still shows the package after the payment is deleted.
          if (normalizeBasePackageName(p.packageName || p.name) === paymentPkgNorm) {
            const pReceipt = String(p.receiptSn || p.serialNumber || '').trim();
            const pDay = String(p.createdAt || '').slice(0, 10);
            if ((targetReceipt && pReceipt === targetReceipt) || (targetDay && pDay === targetDay)) {
              return false;
            }
          }
          // Also remove complimentary PT bundled alongside a deleted Primary package at the exact same timestamp
          if (p.isComplimentary && targetCreatedTs > 0) {
            const cTs = toValidDate(p.createdAt)?.getTime() || 0;
            const pName = String(p.packageName || '').toLowerCase();
            if (Math.abs(targetCreatedTs - cTs) <= 5_000 && pName.includes(paymentPkgNorm)) {
              return false;
            }
          }
          return true;
        });
      }
    }
  }

  // Fallback for legacy single-package clients without `packages[]` array
  const legacyClientPkgMatch =
    !matchedAny &&
    pkgs.length === 0 &&
    paymentPkgNorm &&
    normalizeBasePackageName(clientData.packageType) === paymentPkgNorm;

  if (!matchedAny && !legacyClientPkgMatch) {
    return { changed: false, removedPackageNames: [], clientUpdates: {} };
  }

  if (legacyClientPkgMatch) {
    removedPackageNames.push(String(clientData.packageType));
  }

  const sessionSummary = computeActiveSessionSummary(updatedPkgs, nowMs);
  const activePrimary = updatedPkgs.find(
    (p: any) => !isSecondaryPackageLike(p) && !isPackageExpired(p, nowMs) && (p.status === 'Active' || p.status === 'Hold' || p.status === 'Frozen')
  );
  const activeSecondary = updatedPkgs.find(
    (p: any) => isSecondaryPackageLike(p) && !isPackageExpired(p, nowMs) && (p.status === 'Active' || p.status === 'Hold' || p.status === 'Frozen')
  );
  const bestActive = activePrimary || activeSecondary || null;

  const clientUpdates: Record<string, any> = {
    packages: updatedPkgs,
    paidPtSessionsTotal: sessionSummary.paidPtTotal,
    paidPtSessionsRemaining: sessionSummary.paidPtRemaining,
    paidPtSessionsUsed: sessionSummary.paidPtUsed,
  };

  // Tombstones so the RedGITS sync never re-adds a package whose payment was deleted in the CRM.
  {
    const removedNow = pkgs.filter((p: any) => p && !updatedPkgs.includes(p));
    const keys = new Set<string>(Array.isArray(clientData.deletedPackageKeys) ? clientData.deletedPackageKeys : []);
    for (const p of removedNow) {
      const name = String(p.packageName || p.name || '').trim().toLowerCase();
      const day = String(p.createdAt || '').slice(0, 10);
      const receipt = String(p.receiptSn || p.serialNumber || '').trim();
      if (name && day) keys.add(`${name}|${day}`);
      if (receipt) keys.add(`receipt:${receipt}`);
    }
    if (paymentReceipt) keys.add(`receipt:${paymentReceipt}`);
    if (keys.size > 0) clientUpdates.deletedPackageKeys = Array.from(keys).slice(-200);
  }

  if (bestActive) {
    clientUpdates.status = bestActive.status === 'Hold' || bestActive.status === 'Frozen' ? 'Hold' : 'Active';
    clientUpdates.packageType = bestActive.packageName || bestActive.name || '';
    if (bestActive.startDate) clientUpdates.startDate = bestActive.startDate;
    clientUpdates.membershipExpiry = bestActive.endDate || '';
    if (activeSecondary && !activePrimary) {
      clientUpdates.secondaryPackageName = activeSecondary.packageName || activeSecondary.name || '';
    } else if (!activeSecondary) {
      clientUpdates.secondaryPackageName = '';
    }
    const isUnlimited =
      String(bestActive.sessionsRemaining ?? bestActive.sessionsTotal ?? '').toLowerCase() === 'unlimited';
    clientUpdates.sessionsRemaining = isUnlimited
      ? 'unlimited'
      : activePrimary
      ? Number(bestActive.sessionsRemaining ?? 0)
      : sessionSummary.totalActiveNumericSessionsRemaining;
  } else {
    const fallbackExpired = updatedPkgs[0] || null;
    clientUpdates.status = 'Expired';
    clientUpdates.packageType = fallbackExpired ? (fallbackExpired.packageName || fallbackExpired.name || '') : '';
    clientUpdates.secondaryPackageName = '';
    clientUpdates.startDate = fallbackExpired?.startDate || '';
    clientUpdates.membershipExpiry = fallbackExpired?.endDate || '';
    clientUpdates.sessionsRemaining = 0;
    clientUpdates.daysRemaining = 0;
  }

  const deletedRemBal = Number(deletedPayment.remainingBalance || 0);
  if (deletedRemBal > 0 && Number(clientData.outstandingBalance || 0) > 0) {
    const nextOutstanding = Math.max(0, Math.round((Number(clientData.outstandingBalance || 0) - deletedRemBal) * 100) / 100);
    clientUpdates.outstandingBalance = nextOutstanding;
    clientUpdates.hasOutstandingBalance = nextOutstanding > 0;
  }

  return {
    changed: true,
    removedPackageNames,
    clientUpdates,
  };
}
