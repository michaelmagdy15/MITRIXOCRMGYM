import type { Package } from '../types';

/**
 * Returns true if a package name is empty, numeric-only (RedGITS import code
 * like "105", "40", "60"), or a literal CSV header placeholder ("Package Code").
 */
export function isJunkOrPlaceholderPackageName(name: string | null | undefined): boolean {
  const trimmed = String(name || '').trim();
  if (!trimmed) return true;
  if (/^\d+$/.test(trimmed)) return true;
  if (/^package\s*code$/i.test(trimmed)) return true;
  return false;
}

/**
 * Returns true for internal complimentary / VIP invitation entries that should
 * stay off public sales rate cards and standard paid checkout pickers.
 */
export function isInternalComplimentaryPackageName(name: string | null | undefined): boolean {
  const trimmed = String(name || '').trim();
  if (!trimmed) return false;
  return /\b(complimentary|vip\s+invitation)\b/i.test(trimmed);
}

/**
 * Shared predicate for determining whether a package is sellable in sales rate
 * cards and standard paid conversion/enrollment selectors.
 */
export function isSellableSalesPackage(
  pkg: Partial<Package> | null | undefined,
  opts?: { allowZeroPrice?: boolean; allowComplimentary?: boolean }
): boolean {
  if (!pkg) return false;
  if ((pkg as any).isDeleted) return false;
  if (pkg.status === 'Hold' || (pkg.status as string) === 'Inactive') return false;
  if (pkg.isActive === false || (pkg.isActive as any) === 0) return false;
  if (pkg.is_active === false || (pkg.is_active as any) === 0) return false;
  if (pkg.archivedAt) return false;

  const trimmedName = String(pkg.name || '').trim();
  if (isJunkOrPlaceholderPackageName(trimmedName)) return false;

  if (!opts?.allowComplimentary && isInternalComplimentaryPackageName(trimmedName)) {
    return false;
  }

  if (!opts?.allowZeroPrice && !(Number(pkg.price) > 0)) {
    return false;
  }

  return true;
}
