/**
 * Inzan Athletics Membership Hierarchy and Eligibility Rules
 *
 * Core Business Invariants:
 * 1. Primary Membership: Required ONLY when an adult member purchases or books
 *    Personal Training (PT) packages.
 * 2. Exempt External / Specialty Services (NO Primary Membership required):
 *    a. Academy, SGF, MMA, Gymnastics, Martial Arts, Studio Classes, Drop-in,
 *       Complimentary, Non-Member / Outsider, Nutrition, Physiotherapy/Recovery,
 *       and all other non-PT external packages do NOT require a primary membership.
 *    b. Young kids 16 years old and below (and explicit Youth/Kids PT packages)
 *       can purchase PT packages without a primary membership.
 *    c. Purchasing a Primary Membership itself never requires an existing membership.
 */

import { Client, Package } from '../types';
import { isTenantInzan } from './inzanOrg';
import { getTenantId } from '../firebase';
import { getGymDateTimeParts } from './dateUtils';
import {
  validateMemberIdCompliance,
  type MemberComplianceInput,
  type MemberComplianceResult
} from './nationalIdCompliance';

export { validateMemberIdCompliance, type MemberComplianceInput, type MemberComplianceResult };

export interface MembershipValidationResult {
  allowed: boolean;
  reason?: string;
  isPrimaryMembership: boolean;
  isExempt: boolean;
  exemptionReason?: string;
}

/**
 * Checks whether a package is a Primary Membership.
 * Primary memberships have hierarchy === 'Primary', or are categorized under 'Membership' or 'Gym Memberships'.
 */
export function isPrimaryMembershipPackage(
  pkg?: Package | null | { category?: string; name?: string; packageName?: string; type?: string; hierarchy?: string }
): boolean {
  if (!pkg) return false;
  if ((pkg as Package).hierarchy === 'Primary') return true;
  if ((pkg as Package).hierarchy === 'Secondary') return false;

  const cat = (pkg.category || '').toLowerCase().trim();
  const name = ((pkg as any).packageName || pkg.name || '').toLowerCase().trim();
  
  if (cat === 'membership' || cat === 'gym memberships' || cat === 'memberships') {
    return true;
  }
  // If no category is set, check name
  if (name.includes('membership') && !name.includes('pt') && !name.includes('trainer') && !name.includes('session')) {
    return true;
  }
  return false;
}

/**
 * Resolves the effective Hierarchy ('Primary' | 'Secondary') of a package for UI display and filtering.
 */
export function getEffectivePackageHierarchy(
  pkg?: Package | null | { category?: string; name?: string; packageName?: string; type?: string; hierarchy?: string; hierarchyType?: string }
): 'Primary' | 'Secondary' {
  if (!pkg) return 'Secondary';
  const explicit = (pkg as any).hierarchy || (pkg as any).hierarchyType;
  const cat = (pkg.category || '').toLowerCase().trim();
  const isSecondaryCat =
    cat === 'personal training' ||
    cat === 'personal training (pt)' ||
    cat === 'pt' ||
    cat === 'sgf' ||
    cat === 'classes' ||
    cat === 'gymnastics' ||
    cat === 'nutrition' ||
    cat === 'physiotherapy' ||
    cat === 'complimentary' ||
    cat === 'drop-in / day pass' ||
    cat === 'mma';

  if (explicit === 'Secondary') return 'Secondary';
  if (isSecondaryCat) return 'Secondary';
  if (explicit === 'Primary') return 'Primary';
  return isPrimaryMembershipPackage(pkg) ? 'Primary' : 'Secondary';
}

/**
 * Resolves a human-readable package category label.
 */
export function getEffectivePackageCategory(
  pkg?: Package | null | { category?: string; name?: string; packageName?: string; type?: string }
): string {
  if (!pkg) return 'Membership';
  if (pkg.category && pkg.category.trim()) return pkg.category.trim();
  const name = ((pkg as any).packageName || pkg.name || '').toLowerCase();
  if (pkg.type === 'Private' || name.includes('pt') || name.includes('personal training')) return 'Personal Training';
  if (name.includes('sgf')) return 'SGF';
  if (name.includes('gymnastic')) return 'Gymnastics';
  if (name.includes('nutrition')) return 'Nutrition';
  if (name.includes('physio') || name.includes('recovery')) return 'Physiotherapy';
  if (name.includes('complimentary')) return 'Complimentary';
  if (name.includes('class') || name.includes('academy') || name.includes('mma')) return 'Classes';
  return 'Membership';
}

export type PackageCategoryBucket =
  | 'Membership'
  | 'Personal Training'
  | 'SGF'
  | 'MMA'
  | 'Classes'
  | 'Gymnastics'
  | 'Nutrition'
  | 'Physiotherapy'
  | 'Complimentary'
  | 'Other';

/**
 * Strict 1-to-1 package category bucket resolver honoring explicit `pkg.category`
 * so packages like "MMA Academy" (category: "Classes") never leak into SGF/MMA filters.
 */
export function resolvePackageCategoryBucket(
  pkg?: Package | null | { category?: string; name?: string; packageName?: string; type?: string }
): PackageCategoryBucket {
  const effCat = getEffectivePackageCategory(pkg).toLowerCase().trim();
  if (effCat === 'membership' || effCat === 'memberships') return 'Membership';
  if (effCat === 'personal training' || effCat === 'pt' || effCat.includes('personal training')) return 'Personal Training';
  if (effCat === 'sgf' || effCat.includes('sgf')) return 'SGF';
  if (effCat === 'mma' || effCat.includes('martial')) return 'MMA';
  if (effCat === 'classes' || effCat.includes('class')) return 'Classes';
  if (effCat.includes('gymnastic')) return 'Gymnastics';
  if (effCat.includes('nutrition')) return 'Nutrition';
  if (effCat.includes('physio') || effCat.includes('recovery')) return 'Physiotherapy';
  if (effCat === 'complimentary' || effCat.includes('drop')) return 'Complimentary';
  return 'Other';
}

/**
 * Checks whether a package is a Personal Training (PT) package that requires an active
 * Primary Membership for adult members.
 *
 * Non-PT categories (Academy, SGF, MMA, Gymnastics, Classes, Nutrition, Physiotherapy/Recovery,
 * Drop-in, Complimentary, Non-Member / Outsider, and Primary Memberships themselves) return false.
 */
export function isPersonalTrainingPackage(
  pkg?: Package | null | { category?: string; name?: string; packageName?: string; type?: string; hierarchy?: string }
): boolean {
  if (!pkg) return false;
  if (isPrimaryMembershipPackage(pkg)) return false;

  const cat = (pkg.category || '').toLowerCase().trim();
  const name = ((pkg as any).packageName || pkg.name || '').toLowerCase().trim();

  // Explicit non-member / outsider / guest / drop-in / complimentary packages never require a primary membership
  if (
    cat === 'complimentary' ||
    cat === 'drop-in / day pass' ||
    cat === 'drop-in' ||
    cat === 'day pass' ||
    /\b(drop[\s-]?in|day\s+pass|complimentary|guest|non[\s-]*member|outsiders?)\b/i.test(name)
  ) {
    return false;
  }

  // Explicit Academy / SGF / MMA / Gymnastics / Martial Arts / Studio Class packages are never gym PT
  // (Checked before PT keyword match so items like "8 Sessions - PT 1 on 1 [Ballet]" or "SGF - 1 Session Private" stay exempt)
  if (
    /\b(sgf|academy|mma|gymnastics?|kickboxing|boxing|jiu[\s-]?jitsu|bjj|muay\s+thai|calisthenics|ballet|pilates|yoga|flexibility|dance|dancing|jumprope|jump\s+rope|jumprobe|peachy|afro\s+dancing|inversion|workshop)\b/i.test(
      name
    )
  ) {
    return false;
  }

  // True Personal Training packages require an active Primary Membership (for adults)
  if (
    cat === 'personal training' ||
    cat === 'personal training (pt)' ||
    cat === 'pt' ||
    cat.includes('personal training') ||
    /\b(pt|personal\s+training|private\s+training)\b/i.test(name)
  ) {
    return true;
  }

  const nonPtPrivateCategories = new Set([
    'classes',
    'group classes',
    'sgf',
    'sgf academy',
    'mma',
    'mma academy',
    'gymnastics',
    'gymnastics academy',
    'academy',
    'nutrition',
    'physiotherapy',
  ]);
  if (pkg.type === 'Private' && !nonPtPrivateCategories.has(cat)) {
    return true;
  }

  return false;
}

/**
 * Checks whether a package is an Academy / SGF / MMA / Gymnastics / Classes / External / Non-PT package
 * which does NOT require an active primary membership.
 */
export function isAcademyOrExemptPackage(
  pkg?: Package | null | { category?: string; name?: string; packageName?: string; type?: string; hierarchy?: string }
): boolean {
  if (!pkg) return false;
  if (isPrimaryMembershipPackage(pkg)) return false;
  return !isPersonalTrainingPackage(pkg);
}

/**
 * Checks whether a client is a junior / kid (16 years old and below),
 * who is exempt from the primary membership requirement for PT packages.
 */
export function isClientUnder16OrJunior(client?: Client | null): boolean {
  if (!client) return false;
  if ((client as any).isUnder16 === true) return true;
  if ((client as any).memberCodePrefix === 'O') return true;
  const code = String(client.memberId || client.barcode || '').replace(/^#/, '').trim();
  if (/^O\s*-?\s*\d+$/i.test(code)) return true;
  
  // 1. Check memberCategory
  const cat = (client.memberCategory || '').toLowerCase();
  if (cat.includes('kids') || cat.includes('junior')) {
    return true;
  }
  
  // 2. Check dateOfBirth
  if (client.dateOfBirth) {
    const dob = new Date(client.dateOfBirth);
    if (!isNaN(dob.getTime())) {
      const today = new Date();
      let age = today.getFullYear() - dob.getFullYear();
      const m = today.getMonth() - dob.getMonth();
      if (m < 0 || (m === 0 && today.getDate() < dob.getDate())) {
        age--;
      }
      if (age <= 16) {
        return true;
      }
    }
  }
  
  return false;
}

export function isTenantExemptFromPrimaryRules(tenantId?: string): boolean {
  try {
    if (typeof window !== 'undefined') {
      const tenant = (tenantId || getTenantId()).toLowerCase();
      return !tenant.includes('inzan') && !isTenantInzan();
    }
    if (tenantId) {
      return !tenantId.toLowerCase().includes('inzan');
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Checks whether a client holds an active Primary Membership.
 */
export function hasActivePrimaryMembership(client?: Client | null, now: Date = new Date(), tenantId?: string): boolean {
  if (!client) return false;

  // Multi-tenant isolation: non-Inzan gyms (like Strike Boxing) do not require primary memberships
  if (isTenantExemptFromPrimaryRules(tenantId)) {
    return true;
  }

  // 1. Check client.packages array
  if (Array.isArray(client.packages) && client.packages.length > 0) {
    const hasActive = client.packages.some(p => {
      if ((p as any).isWrongEntry === true || String(p.status || '').toLowerCase() === 'wrong entry' || String(p.subscriptionType || '').toLowerCase() === 'wrongentry') return false;
      if (p.status !== 'Active') return false;
      const isPrimary = isPrimaryMembershipPackage(p as any);
      if (!isPrimary) return false;
      if (p.endDate) {
        return new Date(p.endDate) >= now;
      }
      return true;
    });
    if (hasActive) return true;
  }

  // 2. Check client-level status and membershipExpiry
  if (client.status === 'Active' && client.membershipExpiry) {
    const expiry = new Date(client.membershipExpiry);
    if (expiry >= now) {
      const pType = (client.packageType || '').toLowerCase();
      // If packageType is explicitly a primary membership
      if (pType.includes('membership') && !pType.includes('pt') && !pType.includes('private')) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Validates whether a client is eligible to purchase or book a given package
 * according to Inzan Athletics gym rules:
 * - ONLY Personal Training (PT) packages require an active Primary Membership for adults.
 * - Exemptions:
 *   1. Young kids 16 and below (or explicit Youth/Kids PT packages) can get PT packages without a primary membership.
 *   2. Academy, SGF, MMA, Gymnastics, Classes, Nutrition, Physiotherapy, Drop-in, Complimentary, Non-Member,
 *      and all other external / non-PT packages do NOT require a primary membership.
 *   3. Purchasing a Primary Membership itself does not require an existing membership.
 */
export function validateMembershipEligibility(
  client?: Client | null,
  targetPackage?: Package | null | { category?: string; name?: string; type?: string; hierarchy?: string },
  now: Date = new Date(),
  tenantId?: string
): MembershipValidationResult {
  if (!targetPackage) {
    return { allowed: true, isPrimaryMembership: false, isExempt: true };
  }

  // Multi-tenant isolation: This invariant is strictly unique to INZAN ATHLETICS.
  // For Strike Boxing Club (and other tenants), return allowed: true immediately!
  if (isTenantExemptFromPrimaryRules(tenantId)) {
    return { allowed: true, isPrimaryMembership: true, isExempt: true };
  }

  // 1. If the target package IS a primary membership, allowed!
  if (isPrimaryMembershipPackage(targetPackage)) {
    return {
      allowed: true,
      isPrimaryMembership: true,
      isExempt: true,
      exemptionReason: 'Package is a primary gym membership'
    };
  }

  // 2. Only Personal Training (PT) requires an active primary membership; all other packages (Academy, SGF, MMA, Classes, Nutrition, Physio, external) are exempt!
  if (!isPersonalTrainingPackage(targetPackage)) {
    return {
      allowed: true,
      isPrimaryMembership: false,
      isExempt: true,
      exemptionReason:
        'Only Personal Training (PT) packages require an active primary membership; Academy, SGF, MMA, Classes, Nutrition, Physiotherapy, and other external packages are exempt.'
    };
  }

  // 3. Target IS Personal Training: Kids 16 and below (or explicit Youth/Kids PT packages) are exempt from primary membership!
  const isKid = isClientUnder16OrJunior(client);
  const pkgName = targetPackage.name || '';
  const isYouthOrKidsPackage = /\b(youth|kids?|junior)\b/i.test(pkgName);

  if (isKid || isYouthOrKidsPackage) {
    return {
      allowed: true,
      isPrimaryMembership: false,
      isExempt: true,
      exemptionReason: 'Kids 16 and below can purchase PT packages without a primary membership'
    };
  }

  // 4. Otherwise, adult Personal Training requires an active Primary Membership!
  const hasActivePrimary = hasActivePrimaryMembership(client, now, tenantId);
  if (hasActivePrimary) {
    return {
      allowed: true,
      isPrimaryMembership: false,
      isExempt: false
    };
  }

  // 5. Blocked with clear, actionable explanation
  const serviceName = (targetPackage.name || targetPackage.category || 'Personal Training');
  return {
    allowed: false,
    isPrimaryMembership: false,
    isExempt: false,
    reason: `A primary gym membership is required to purchase or book Personal Training (${serviceName}). Adult members must hold an active Primary Membership before adding PT packages. (Exemption: Kids 16 and below; Academy, SGF, MMA, Classes, and other external packages do not require a primary membership).`
  };
}

function parseTimeToMinutes(timeStr: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(timeStr.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
}

/**
 * Validates whether a check-in time falls within the package's allowed time window.
 */
export function validatePackageTimeWindow(
  pkg?: Partial<Package> | null,
  checkInTime: Date = new Date(),
  timeZone?: string
): { allowed: boolean; reason?: string } {
  if (!pkg || !pkg.isTimeRestricted || !pkg.allowedStartTime || !pkg.allowedEndTime) {
    return { allowed: true };
  }

  const startMinutes = parseTimeToMinutes(pkg.allowedStartTime);
  const endMinutes = parseTimeToMinutes(pkg.allowedEndTime);
  if (startMinutes === null || endMinutes === null) {
    return { allowed: true };
  }

  let hours = checkInTime.getHours();
  let minutes = checkInTime.getMinutes();
  if (timeZone) {
    const parts = getGymDateTimeParts(checkInTime, timeZone);
    hours = parts.hours;
    minutes = parts.minutes;
  }

  const checkMinutes = hours * 60 + minutes;
  const isWithinWindow =
    startMinutes <= endMinutes
      ? checkMinutes >= startMinutes && checkMinutes <= endMinutes
      : checkMinutes >= startMinutes || checkMinutes <= endMinutes;

  if (!isWithinWindow) {
    const checkInFormatted = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
    return {
      allowed: false,
      reason: `Package "${pkg.name || 'Time-Restricted Package'}" only allows access between ${pkg.allowedStartTime} and ${pkg.allowedEndTime} (current time: ${checkInFormatted}).`
    };
  }

  return { allowed: true };
}

/**
 * Validates whether a requested freeze duration satisfies the package's minimum, maximum, and total allowance limits.
 */
export function validateFreezeDurationLimits(
  pkg?: Partial<Package> | null,
  requestedDays: number = 0,
  alreadyFrozenDays: number = 0
): { allowed: boolean; reason?: string } {
  if (!pkg) {
    return { allowed: true };
  }

  const minFreezeDays =
    pkg.minFreezeDays && pkg.minFreezeDays > 0
      ? pkg.minFreezeDays
      : pkg.benefits?.minFreezeDays && pkg.benefits.minFreezeDays > 0
      ? pkg.benefits.minFreezeDays
      : 1;

  const maxFreezeDays =
    pkg.maxFreezeDays && pkg.maxFreezeDays > 0
      ? pkg.maxFreezeDays
      : pkg.benefits?.maxFreezeDays && pkg.benefits.maxFreezeDays > 0
      ? pkg.benefits.maxFreezeDays
      : 365;

  const freezeAllowanceDays =
    pkg.freezeAllowanceDays && pkg.freezeAllowanceDays > 0
      ? pkg.freezeAllowanceDays
      : pkg.benefits?.freezeAllowanceDays && pkg.benefits.freezeAllowanceDays > 0
      ? pkg.benefits.freezeAllowanceDays
      : 365;

  if (requestedDays < minFreezeDays) {
    return {
      allowed: false,
      reason: `Minimum freeze duration is ${minFreezeDays} day(s) (requested: ${requestedDays}).`
    };
  }

  if (requestedDays > maxFreezeDays) {
    return {
      allowed: false,
      reason: `Maximum single freeze duration is ${maxFreezeDays} day(s) (requested: ${requestedDays}).`
    };
  }

  if (alreadyFrozenDays + requestedDays > freezeAllowanceDays) {
    const remaining = Math.max(0, freezeAllowanceDays - alreadyFrozenDays);
    return {
      allowed: false,
      reason: `Freeze request of ${requestedDays} day(s) exceeds total freeze allowance of ${freezeAllowanceDays} day(s) (${alreadyFrozenDays} already used, ${remaining} remaining).`
    };
  }

  return { allowed: true };
}

export interface MembershipComplianceAssertionResult {
  compliant: boolean;
  allowed: boolean;
  missingFields: string[];
  errors: string[];
  reason?: string;
}

export class MembershipComplianceError extends Error {
  missingFields: string[];
  errors: string[];

  constructor(message: string, missingFields: string[] = [], errors: string[] = []) {
    super(message);
    this.name = 'MembershipComplianceError';
    this.missingFields = missingFields;
    this.errors = errors;
  }
}

/**
 * Asserts / validates National ID and document upload compliance on memberships.
 * Enforced on all new memberships ('new') and renewals ('renewal').
 * Kids under 16 (where national ID may not be issued yet, or birth certificate used)
 * can use birth certificate or guardian's national ID with flag `isUnder16`.
 */
export function assertMembershipCompliance(
  member: MemberComplianceInput | Client | null | undefined,
  actionType: 'new' | 'renewal' | string,
  options?: { throwOnError?: boolean }
): MembershipComplianceAssertionResult {
  // If not 'new' or 'renewal', National ID compliance check is bypassed
  if (actionType !== 'new' && actionType !== 'renewal') {
    return {
      compliant: true,
      allowed: true,
      missingFields: [],
      errors: []
    };
  }

  const isUnder16 = Boolean(
    (member as any)?.isUnder16 === true ||
    isClientUnder16OrJunior(member as Client)
  );

  const compliance = validateMemberIdCompliance({
    ...(member || {}),
    isUnder16
  });

  const result: MembershipComplianceAssertionResult = {
    compliant: compliance.compliant,
    allowed: compliance.compliant,
    missingFields: compliance.missingFields,
    errors: compliance.errors,
    reason: compliance.errors.length > 0 ? compliance.errors.join('; ') : undefined
  };

  if (options?.throwOnError && !result.compliant) {
    throw new MembershipComplianceError(
      result.reason || 'Membership National ID compliance validation failed.',
      result.missingFields,
      result.errors
    );
  }

  return result;
}
