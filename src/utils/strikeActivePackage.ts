import { Client, ClientPackage } from '../types';

const INVALID_PACKAGE_STATUSES = new Set([
  'expired',
  'completed',
  'inactive',
  'cancelled',
  'canceled',
  'void',
  'wrong entry',
]);

const HOLD_PACKAGE_STATUSES = new Set(['hold', 'frozen', 'pending', 'upcoming']);

/**
 * Returns YYYY-MM-DD for a date string or today (local calendar day).
 */
export function getIsoDateOnly(value?: string | Date | null): string {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return '';
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const raw = String(value || '').trim();
  if (!raw) return '';
  const match = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  if (match) return match[1];
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return '';
  const y = parsed.getFullYear();
  const m = String(parsed.getMonth() + 1).padStart(2, '0');
  const d = String(parsed.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getTodayIsoLocal(): string {
  return getIsoDateOnly(new Date());
}

/**
 * Checks whether `sessionsRemaining` is explicitly exhausted (numeric <= 0).
 * Returns false for 'unlimited', undefined, null, or empty string.
 */
export function isSessionsExhausted(sessionsRemaining: unknown): boolean {
  if (sessionsRemaining === undefined || sessionsRemaining === null) return false;
  if (typeof sessionsRemaining === 'string') {
    const trimmed = sessionsRemaining.trim().toLowerCase();
    if (!trimmed || trimmed === 'unlimited') return false;
    const num = Number(trimmed);
    return Number.isFinite(num) && num <= 0;
  }
  if (typeof sessionsRemaining === 'number') {
    return Number.isFinite(sessionsRemaining) && sessionsRemaining <= 0;
  }
  return false;
}

function getSortableSessions(sessionsRemaining: unknown): number {
  if (sessionsRemaining === undefined || sessionsRemaining === null) return Number.POSITIVE_INFINITY;
  if (typeof sessionsRemaining === 'string') {
    const trimmed = sessionsRemaining.trim().toLowerCase();
    if (!trimmed || trimmed === 'unlimited') return Number.POSITIVE_INFINITY;
    const num = Number(trimmed);
    return Number.isFinite(num) ? num : -1;
  }
  if (typeof sessionsRemaining === 'number' && Number.isFinite(sessionsRemaining)) {
    return sessionsRemaining;
  }
  return -1;
}

function getCalendarDayDiff(fromIso: string, toIso: string): number {
  const a = new Date(`${fromIso}T00:00:00Z`).getTime();
  const b = new Date(`${toIso}T00:00:00Z`).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 9999;
  return Math.round((b - a) / 86400000);
}

/**
 * Returns true if a Strike package is still usable (not wrong-entry/cancelled/expired,
 * endDate not in the past, and numeric sessionsRemaining not <= 0).
 */
export function isStrikePackageUsable(
  pkg: Partial<ClientPackage> | null | undefined,
  todayIso: string = getTodayIsoLocal()
): boolean {
  if (!pkg || pkg.isWrongEntry) return false;
  const statusLower = String(pkg.status || '').trim().toLowerCase();
  if (INVALID_PACKAGE_STATUSES.has(statusLower)) return false;

  const endIso = getIsoDateOnly(pkg.endDate);
  if (endIso && endIso < todayIso) return false;

  if (isSessionsExhausted(pkg.sessionsRemaining)) return false;

  return true;
}

function isHoldOrUpcomingStatus(status: unknown): boolean {
  return HOLD_PACKAGE_STATUSES.has(String(status || '').trim().toLowerCase());
}

function sortByEndDateThenSessionsDesc<T extends Partial<ClientPackage>>(a: T, b: T): number {
  const endA = getIsoDateOnly(a.endDate);
  const endB = getIsoDateOnly(b.endDate);
  if (endA !== endB) return endB.localeCompare(endA);
  const sessA = getSortableSessions(a.sessionsRemaining);
  const sessB = getSortableSessions(b.sessionsRemaining);
  if (sessA !== sessB) return sessB - sessA;
  return 0;
}

/**
 * Picks the best primary package for a Strike member:
 * 1. Usable Active / Nearly Expired (non-hold/upcoming) packages — latest endDate, tie-break highest sessionsRemaining
 * 2. Usable Hold / Frozen / Upcoming / Pending packages — latest endDate
 * 3. Non-wrong-entry package with latest endDate overall
 * 4. First valid entry fallback
 */
export function pickBestStrikeActivePackage<T extends Partial<ClientPackage>>(
  packages: ReadonlyArray<T> | null | undefined,
  todayIso: string = getTodayIsoLocal()
): T | undefined {
  if (!Array.isArray(packages) || packages.length === 0) return undefined;
  const valid = packages.filter((p): p is T => Boolean(p));
  if (valid.length === 0) return undefined;

  const nonWrongEntry = valid.filter((p) => {
    const s = String(p.status || '').trim().toLowerCase();
    return !p.isWrongEntry && s !== 'wrong entry' && s !== 'cancelled' && s !== 'canceled' && s !== 'void';
  });
  const pool = nonWrongEntry.length > 0 ? nonWrongEntry : valid;

  const tier1 = pool
    .filter((p) => isStrikePackageUsable(p, todayIso) && !isHoldOrUpcomingStatus(p.status) && !p.isOnHold)
    .sort(sortByEndDateThenSessionsDesc);
  if (tier1.length > 0) return tier1[0];

  const tier2 = pool
    .filter((p) => isStrikePackageUsable(p, todayIso))
    .sort(sortByEndDateThenSessionsDesc);
  if (tier2.length > 0) return tier2[0];

  return [...pool].sort(sortByEndDateThenSessionsDesc)[0] || valid[0];
}

/**
 * Normalizes a Strike member's packages array: marks any package currently labeled
 * 'Active' or 'Nearly Expired' that is past endDate or has numeric sessionsRemaining <= 0
 * as 'Expired' without mutating the input array.
 */
export function normalizeStrikeClientPackages<T extends Partial<ClientPackage>>(
  packages: ReadonlyArray<T>,
  todayIso: string = getTodayIsoLocal()
): T[] {
  return packages.map((pkg) => {
    if (!pkg || pkg.isWrongEntry) return pkg;
    const statusLower = String(pkg.status || '').trim().toLowerCase();
    if (statusLower !== 'active' && statusLower !== 'nearly expired') return pkg;

    const endIso = getIsoDateOnly(pkg.endDate);
    const pastEnd = Boolean(endIso && endIso < todayIso);
    const noSessions = isSessionsExhausted(pkg.sessionsRemaining);

    if (pastEnd || noSessions) {
      return {
        ...pkg,
        status: 'Expired' as ClientPackage['status'],
      };
    }
    return pkg;
  });
}

/**
 * Computes the effective top-level status ('Active' | 'Nearly Expired' | 'Hold' | 'Expired')
 * from a chosen best Strike package.
 */
export function deriveStrikeClientStatus(
  best: Partial<ClientPackage> | null | undefined,
  todayIso: string = getTodayIsoLocal()
): Client['status'] {
  if (!best) return 'Expired';
  const usable = isStrikePackageUsable(best, todayIso);
  if (!usable) return 'Expired';

  const statusLower = String(best.status || '').trim().toLowerCase();
  if (best.isOnHold || statusLower === 'hold' || statusLower === 'frozen') {
    return 'Hold';
  }

  const endIso = getIsoDateOnly(best.endDate);
  if (endIso) {
    const daysLeft = getCalendarDayDiff(todayIso, endIso);
    if (daysLeft >= 0 && daysLeft <= 7) {
      return 'Nearly Expired';
    }
  }

  const sessVal = getSortableSessions(best.sessionsRemaining);
  if (Number.isFinite(sessVal) && sessVal > 0 && sessVal <= 2) {
    return 'Nearly Expired';
  }

  return 'Active';
}

/**
 * Returns a shallow-normalized Client view for Strike so stale top-level fields
 * (like an expired 20-session package left ahead of an active 30-session package)
 * never cause false "Membership Expired" banners or notifications in the Member App.
 */
export function resolveStrikeEffectiveClient<T extends Client | null | undefined>(
  client: T,
  todayIso: string = getTodayIsoLocal()
): T {
  if (!client || !Array.isArray(client.packages) || client.packages.length === 0) {
    return client;
  }

  const normalizedPackages = normalizeStrikeClientPackages(client.packages, todayIso);
  const best = pickBestStrikeActivePackage(normalizedPackages, todayIso);
  if (!best) return client;

  const pkgName = best.packageName || (best as any).name || client.packageType;
  const derivedStatus = deriveStrikeClientStatus(best, todayIso);
  const nextExpiry = best.endDate !== undefined ? best.endDate : client.membershipExpiry;
  const nextStart = best.startDate !== undefined ? best.startDate : client.startDate;
  const nextSessions =
    best.sessionsRemaining !== undefined ? best.sessionsRemaining : client.sessionsRemaining;

  return {
    ...client,
    packages: normalizedPackages as ClientPackage[],
    packageType: pkgName,
    startDate: nextStart,
    membershipExpiry: nextExpiry,
    sessionsRemaining: nextSessions,
    status: derivedStatus,
  };
}
