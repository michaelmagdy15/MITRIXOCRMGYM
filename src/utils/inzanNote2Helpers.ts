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
 * Distinguishes Secondary add-on / PT packages from Primary memberships.
 */
export function isSecondaryPackageLike(pkg: any, catalogCategory?: string, catalogHierarchy?: string): boolean {
  if (!pkg) return false;
  if (
    pkg.hierarchyType === 'Secondary' ||
    pkg.hierarchy === 'Secondary' ||
    pkg.packageHierarchy === 'Secondary' ||
    catalogHierarchy === 'Secondary'
  ) {
    return true;
  }
  if (
    pkg.isPT === true ||
    String(pkg.type || '').toLowerCase() === 'pt' ||
    pkg.isComplimentary === true ||
    /complimentary\s*pt/i.test(String(pkg.packageName || pkg.name || ''))
  ) {
    return true;
  }
  const haystack = `${pkg.category || pkg.packageCategory || catalogCategory || ''} ${pkg.packageName || pkg.name || ''}`;
  return /\bpt\b|private\s*train|personal\s*train|group\s*pt|semi\s*private|nutrition|physiotherapy|massage|assessment|recovery/i.test(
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

const OVERLAP_DEDUPE_WINDOW_MS = 45 * 86400000;

/**
 * Collapses duplicate package entries:
 * 1) Exact duplicates sharing normalized base name, start day, end day, and status.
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
      if (scorePackageRichness(pkg) > scorePackageRichness(out[existingIdx]!)) {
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
