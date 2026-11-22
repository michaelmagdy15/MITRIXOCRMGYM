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

/**
 * Collapses duplicate package entries that share the same normalized base package name,
 * start date day, end date day, and status (preserving the richest/first entry).
 */
export function deduplicateClientPackages<T extends Record<string, any>>(pkgs: T[]): T[] {
  if (!Array.isArray(pkgs) || pkgs.length <= 1) return Array.isArray(pkgs) ? pkgs : [];
  const seen = new Set<string>();
  const out: T[] = [];
  for (const pkg of pkgs) {
    if (!pkg) continue;
    const baseName = normalizeBasePackageName(pkg.packageName || pkg.name);
    const startDay = String(pkg.startDate || '').slice(0, 10);
    const endDay = String(pkg.endDate || '').slice(0, 10);
    const statusKey = String(pkg.status || '').trim().toLowerCase();
    const dedupeKey = `${baseName}|${startDay}|${endDay}|${statusKey}`;
    if (baseName && seen.has(dedupeKey)) {
      continue;
    }
    if (baseName) seen.add(dedupeKey);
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
 */
export function formatCairoDateTime(val: any, fallback: string = '—'): string {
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
