import type { UiDisplayMode, UiModePolicy, User } from '../types';

export const ADVANCED_DEFAULT_EMAILS = new Set([
  'michaelmitry13@gmail.com',
  'fadi@inzan.com',
  'fady@inzan.com',
  'magd.gallab@gmail.com',
]);

/**
 * Returns true if the user is an owner / platform architect who defaults to
 * Advanced Mode access unless explicitly restricted in Users & Roles.
 * (michaelmitry13@gmail.com always retains Advanced Mode access.)
 */
export function isDefaultAdvancedOwner(user: Pick<User, 'email' | 'name' | 'role' | 'jobTitle'> | null | undefined): boolean {
  if (!user) return false;
  const email = String(user.email || '').trim().toLowerCase();
  if (ADVANCED_DEFAULT_EMAILS.has(email)) return true;

  const jobTitle = String(user.jobTitle || '').trim().toLowerCase();
  if (jobTitle === 'ceo') return true;

  const name = String(user.name || '').trim();
  const isOwnerExecRole =
    user.role === 'super_admin' ||
    user.role === 'crm_admin' ||
    user.role === 'admin' ||
    user.role === 'manager';
  if (isOwnerExecRole && /\b(mr\.?\s*)?fad[iy]\b/i.test(name)) {
    return true;
  }

  return false;
}

/**
 * Determines whether a staff user is permitted to switch between Simple Mode
 * and Advanced Mode. By default 90% of staff are locked to `simple_only`.
 */
export function canUserAccessAdvancedMode(
  user: Pick<User, 'email' | 'name' | 'role' | 'jobTitle' | 'uiModePolicy'> | null | undefined
): boolean {
  if (!user || user.role === 'client') return false;
  const email = String(user.email || '').trim().toLowerCase();

  // Platform creator safeguard: never allow locking out michaelmitry13@gmail.com
  if (email === 'michaelmitry13@gmail.com') return true;

  if (user.uiModePolicy === 'allow_advanced') return true;
  if (user.uiModePolicy === 'simple_only') return false;

  return isDefaultAdvancedOwner(user);
}

/**
 * Returns the stored policy badge value for UI display in Users & Roles.
 */
export function getEffectiveUiModePolicy(
  user: Pick<User, 'email' | 'name' | 'role' | 'jobTitle' | 'uiModePolicy'> | null | undefined
): UiModePolicy {
  return canUserAccessAdvancedMode(user) ? 'allow_advanced' : 'simple_only';
}

/**
 * Resolves the active display mode at runtime.
 * Regular staff locked to `simple_only` always get `'simple'`.
 * Owners / platform architects (`canUserAccessAdvancedMode`) default to `'advanced'`
 * (Full/Desktop Executive Mode) unless they explicitly pick `'simple'`.
 */
export function resolveEffectiveUiMode(
  user: Pick<User, 'email' | 'name' | 'role' | 'jobTitle' | 'uiModePolicy' | 'preferredUiMode'> | null | undefined,
  storedMode?: string | null
): UiDisplayMode {
  if (!canUserAccessAdvancedMode(user)) return 'simple';
  if (storedMode === 'simple' || storedMode === 'advanced') return storedMode;
  if (user?.preferredUiMode === 'simple' || user?.preferredUiMode === 'advanced') {
    return user.preferredUiMode;
  }
  return 'advanced';
}

/**
 * Returns true when the tenant uses the unified single-mode Dad-Proof POS & Members experience
 * (eliminating the Simple vs Advanced POS split on INZAN while preserving Strike behavior).
 */
export function isUnifiedSinglePosMode(isInzanTenant: boolean): boolean {
  return Boolean(isInzanTenant);
}

/**
 * Formats raw or legacy-prefixed sales rep identifiers into a clean human-readable name.
 */
export function formatCleanSalesRepLabel(raw?: string | null): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed || trimmed.toLowerCase() === 'unassigned') return 'Unassigned';
  if (/^redgits-/i.test(trimmed)) {
    return trimmed
      .replace(/^redgits-(?:rep|staff|user)-/i, '')
      .replace(/[-_]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/\b\w/g, (ch) => ch.toUpperCase());
  }
  if (trimmed.includes('@') && !trimmed.includes(' ')) {
    const local = trimmed.split('@')[0] || trimmed;
    return local
      .replace(/[._-]+/g, ' ')
      .trim()
      .replace(/\b\w/g, (ch) => ch.toUpperCase());
  }
  return trimmed;
}

/**
 * Builds a concise live badge label for collapsed Discount / Corporate drawers.
 */
export function formatActiveDiscountBadge(params: {
  discountType?: string | null;
  discountValue?: string | number | null;
  discountAmount?: number | null;
  corporateName?: string | null;
  currency?: string;
}): string | null {
  const currency = params.currency || 'LE';
  const parts: string[] = [];
  const corp = String(params.corporateName || '').trim();
  if (corp) {
    parts.push(`Corporate: ${corp}`);
  }
  const discAmt = Number(params.discountAmount || 0);
  const discVal = Number(params.discountValue || 0);
  if (params.discountType === 'percentage' && discVal > 0) {
    parts.push(
      discAmt > 0
        ? `${discVal}% Discount (-${Math.round(discAmt).toLocaleString()} ${currency})`
        : `${discVal}% Discount`
    );
  } else if (discAmt > 0) {
    parts.push(`-${Math.round(discAmt).toLocaleString()} ${currency} Discount`);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}
