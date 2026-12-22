import {
  isAssignableSalesUser,
  resolveClientSalesRep,
  toCanonical,
  type ClientSalesRepClientLike,
  type ClientSalesRepUserLike,
  type ResolvedClientSalesRep,
} from '../constants';

export interface StaffDropdownUserLike {
  id: string;
  name?: string;
  email?: string;
  role?: string;
  department?: string;
  jobTitle?: string;
  status?: string;
  isPlatformCreator?: boolean;
  archivedAt?: string | null;
}

const CREATOR_EMAILS = new Set([
  'michaelmitry13@gmail.com',
]);

const CREATOR_NAMES = new Set([
  'micheal magdy',
  'michael magdy',
  'michael mitry',
  'micheal mitry',
]);

/**
 * Identifies CRM platform creator / `crm_admin` accounts (e.g. Micheal Magdy)
 * that retain full administrative permissions (such as reassigning sales reps),
 * but must NEVER appear as selectable Sales Rep / Recorded By staff options
 * or be auto-defaulted into Sales Rep / Recorded By fields.
 */
export function isCrmAdminOrPlatformCreator(
  user?: {
    id?: string;
    name?: string;
    email?: string;
    role?: string;
    isPlatformCreator?: boolean;
  } | null
): boolean {
  if (!user) return false;
  if ((user as any).isPlatformCreator === true) return true;

  const role = String(user.role || '').trim().toLowerCase();
  if (role === 'crm_admin') return true;

  const email = String(user.email || '').trim().toLowerCase();
  if (
    CREATOR_EMAILS.has(email) ||
    email.endsWith('@mitrixo.com') ||
    email.endsWith('@mitrixo.io')
  ) {
    return true;
  }

  const normalizedName = String(user.name || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  if (CREATOR_NAMES.has(normalizedName)) {
    return true;
  }

  return false;
}

/**
 * Normalizes a staff member's display name for duplicate-person detection in dropdowns.
 * Collapses repeated consecutive letters (e.g. "Khaled Afiifi" -> "khaled afifi")
 * and maps canonical aliases while keeping distinct two-part names separate.
 */
export function normalizeStaffDropdownDedupeKey(rawName?: string | null): string {
  const trimmed = String(rawName || '').trim();
  if (!trimmed) return '';
  const canonical =
    trimmed.toLowerCase() === 'sama mahmoud' ? 'Sama Mahmoud' : toCanonical(trimmed);
  return canonical
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/([a-z])\1+/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function scoreStaffUserCandidate(u: StaffDropdownUserLike, preferredUserId?: string | null): number {
  let score = 0;
  if (preferredUserId && u.id === preferredUserId) score += 1000;
  if (u.status !== 'nonworking' && !u.archivedAt) score += 200;
  if (u.status === 'working') score += 40;
  if (!String(u.id || '').startsWith('redgits-rep-')) score += 25;
  const email = String(u.email || '').trim().toLowerCase();
  if (email && !email.endsWith('.local')) score += 15;
  const name = String(u.name || '').trim();
  // Prefer clean spelling without double-i / triple-letter typos when status ties
  if (name && !/([a-zA-Z])\1\1|ii|uu/i.test(name)) score += 10;
  if (name && name.charAt(0) === name.charAt(0).toUpperCase()) score += 5;
  return score;
}

/**
 * Deduplicates near-identical staff user records (such as legacy "Khaled Afiifi"
 * vs "Khaled Afifi" or active vs archived duplicate imports), keeping the highest
 * priority active record.
 */
export function dedupeStaffDropdownUsers<T extends StaffDropdownUserLike>(
  users: T[],
  preferredUserId?: string | null
): T[] {
  const byKey = new Map<string, { user: T; score: number }>();

  for (const u of users) {
    if (!u) continue;
    const rawLabel = (u.name || u.email || u.id || '').trim();
    const key = normalizeStaffDropdownDedupeKey(rawLabel) || String(u.id);
    const candidateScore = scoreStaffUserCandidate(u, preferredUserId);
    const existing = byKey.get(key);
    if (!existing || candidateScore > existing.score) {
      byKey.set(key, { user: u, score: candidateScore });
    }
  }

  return Array.from(byKey.values()).map((entry) => entry.user);
}

/**
 * Dropdown-safe assignable sales rep check: excludes `crm_admin` and platform
 * creator accounts while preserving standard sales rep eligibility rules.
 */
export function isAssignableSalesUserForDropdown(
  user?: StaffDropdownUserLike | null
): boolean {
  if (!user) return false;
  if (isCrmAdminOrPlatformCreator(user)) return false;
  return isAssignableSalesUser(user);
}

/**
 * Filters and deduplicates selectable Sales Rep users for POS, Member Profile,
 * Renewal, Upgrade, and Add Package dropdowns.
 */
export function filterAssignableSalesUsers<T extends StaffDropdownUserLike>(
  users: T[],
  options?: {
    includeUserId?: string | null;
    excludeNonWorking?: boolean;
  }
): T[] {
  const includeId =
    options?.includeUserId && options.includeUserId !== 'unassigned'
      ? options.includeUserId
      : null;
  const excludeNonWorking = options?.excludeNonWorking ?? true;

  const filtered = (users || []).filter((u) => {
    if (!u) return false;
    if (isCrmAdminOrPlatformCreator(u)) return false;
    if (includeId && u.id === includeId) return true;
    if (excludeNonWorking && (u.status === 'nonworking' || Boolean(u.archivedAt))) {
      return false;
    }
    return isAssignableSalesUserForDropdown(u);
  });

  return dedupeStaffDropdownUsers(filtered, includeId);
}

/**
 * Filters and deduplicates selectable "Recorded By" staff users, excluding
 * `crm_admin` / platform creator accounts and nonworking/duplicate records.
 */
export function filterRecordedByUsers<T extends StaffDropdownUserLike>(
  users: T[],
  options?: { includeUserId?: string | null }
): T[] {
  const includeId = options?.includeUserId || null;
  const allowedRoles = new Set(['admin', 'super_admin', 'manager', 'sales_manager']);

  const filtered = (users || []).filter((u) => {
    if (!u) return false;
    if (isCrmAdminOrPlatformCreator(u)) return false;
    if (includeId && u.id === includeId) return true;
    if (u.status === 'nonworking' || Boolean(u.archivedAt)) return false;
    const role = String(u.role || '').trim().toLowerCase();
    return allowedRoles.has(role);
  });

  return dedupeStaffDropdownUsers(filtered, includeId);
}

/**
 * Resolves a member's sales representative for POS / Renewal / Add-Package forms
 * without EVER auto-defaulting an unassigned member to a `crm_admin` or platform
 * creator account.
 */
export function resolveClientSalesRepForForm(
  client: ClientSalesRepClientLike | null | undefined,
  users: ClientSalesRepUserLike[],
  currentUser?: {
    id?: string;
    name?: string;
    email?: string;
    role?: string;
    isPlatformCreator?: boolean;
  } | null
): ResolvedClientSalesRep {
  const safeFallback = isCrmAdminOrPlatformCreator(currentUser) ? null : currentUser;
  const resolved = resolveClientSalesRep(client, users, safeFallback);

  // If the member happens to be explicitly assigned to a crm_admin in legacy data,
  // check whether it was an actual member assignment vs an unassigned fallback.
  if (!resolved.hasAssignedRep && isCrmAdminOrPlatformCreator(currentUser)) {
    return {
      hasAssignedRep: false,
      repId: 'unassigned',
      repName: '',
      isLegacyUnmatched: false,
    };
  }

  // Also ensure an explicit assignment to the platform creator account never auto-populates
  const matchedAssignedUser = resolved.hasAssignedRep
    ? users.find((u) => u.id === resolved.repId)
    : undefined;
  if (
    matchedAssignedUser &&
    CREATOR_NAMES.has(
      String(matchedAssignedUser.name || '')
        .trim()
        .toLowerCase()
        .replace(/\s+/g, ' ')
    )
  ) {
    return {
      hasAssignedRep: false,
      repId: 'unassigned',
      repName: '',
      isLegacyUnmatched: false,
    };
  }

  return resolved;
}
