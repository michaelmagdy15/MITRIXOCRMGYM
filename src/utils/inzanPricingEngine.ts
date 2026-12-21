import type { Client, Package } from '../types';
import { hasActivePrimaryMembership, isPersonalTrainingPackage } from './membershipRules';
import { sanitizeMemberCodeValue, sanitizeSecondaryBarcodesList } from './inzanNote2Helpers';

export type InzanAnnualTier = 'premium_annual' | 'basic_annual';
export type InzanAccountPrefix = '' | 'Q' | 'O' | 'C' | 'P';

export function getAccountTypeFilterLabel(prefix: InzanAccountPrefix): string {
  switch (prefix) {
    case 'Q':
      return 'SGF / Outsider (Q-ID)';
    case 'O':
      return 'PT Youth / Kids (O-ID)';
    case 'C':
      return 'Cure Clinic Physio (C-ID)';
    case 'P':
      return 'Partner / Owner Family (P-ID)';
    default:
      return 'Auto (From Selected Package)';
  }
}

/**
 * Returns true if the package is a real Primary Gym Membership (Annual, Semi-Annual,
 * Quarterly, 1/3/6 Month Membership, Family, Student, Morning, Early Bird) that grants
 * full gym membership & numeric #ID. Short Drop-Ins, VIP Invitations, Complimentary,
 * SGF/MMA, PT, Classes, Gymnastics, Nutrition, and Physiotherapy return false.
 */
export function isPrimaryGymMembershipPackage(
  pkg?: Partial<Package> | null,
  fallbackName?: string,
  fallbackCategory?: string
): boolean {
  const name = String(pkg?.name || fallbackName || '').toLowerCase().trim();
  const cat = String(pkg?.category || fallbackCategory || '').toLowerCase().trim();
  const hierarchy = String(pkg?.hierarchy || '').trim();
  if (!name && !cat) return false;

  if (
    cat === 'complimentary' ||
    /\b(drop[\s-]?in|day\s*pass|vip\s*invitation|invitation|complimentary)\b/i.test(name)
  ) {
    return false;
  }

  if (
    hierarchy === 'Secondary' ||
    pkg?.type === 'Private' ||
    cat === 'sgf' ||
    cat === 'sgf academy' ||
    cat === 'mma' ||
    cat === 'personal training' ||
    cat === 'personal training (pt)' ||
    cat === 'pt' ||
    cat === 'classes' ||
    cat === 'gymnastics' ||
    cat === 'nutrition' ||
    cat === 'physiotherapy'
  ) {
    return false;
  }

  const hasLongMembershipKeyword =
    /\b(annual|semi[-\s]?annual|quarterly|\d+\s*months?\s*membership|basic\s*membership|premium\s*membership|student\s*membership|morning\s*membership|family\s*membership|early\s*bird)\b/i.test(
      name
    );

  const expiryDays = Number(pkg?.expiryDays || 0);
  if (expiryDays > 0 && expiryDays < 14 && !hasLongMembershipKeyword) {
    return false;
  }

  if (hierarchy === 'Primary') return true;
  if (cat === 'membership' || cat === 'memberships' || cat === 'gym memberships') {
    return hasLongMembershipKeyword || expiryDays === 0 || expiryDays >= 14;
  }

  return hasLongMembershipKeyword;
}

/**
 * Filters & prioritizes packages according to the selected INZAN Account Type prefix
 * (e.g., Q -> SGF / Outsider packages, O -> PT Youth / Kids, C -> Cure Clinic Physio, P -> Partner / Family).
 */
export function filterPackagesForAccountType(
  packages: Package[],
  prefix: InzanAccountPrefix
): Package[] {
  if (!prefix) return packages;

  const classify = (pkg: Package) => {
    const name = String(pkg.name || '').toLowerCase().trim();
    const cat = String(pkg.category || '').toLowerCase().trim();
    const team = String(pkg.targetTeam || '').toLowerCase().trim();

    const isPrimaryMembership =
      pkg.hierarchy === 'Primary' ||
      cat === 'membership' ||
      cat === 'memberships' ||
      cat === 'gym memberships' ||
      /\b(annual|semi[-\s]?annual|quarterly|\d+\s*months?\s*membership|early\s*bird)\b/i.test(name);

    const isSgfOrMma =
      cat === 'sgf' ||
      cat === 'mma' ||
      /\b(sgf|mma|kickboxing|boxing|jiu|ezzat)\b/i.test(name);

    const isPhysio =
      cat.includes('physio') ||
      /\b(physio|physiotherapy|recovery|rehab|cure)\b/i.test(name);

    const isYouthOrKids = /\b(youth|kids?|junior)\b/i.test(`${name} ${cat}`);

    const isPt =
      cat === 'personal training' ||
      cat === 'personal training (pt)' ||
      cat === 'pt' ||
      team === 'pt' ||
      /\b(pt|personal\s+training|private\s+training)\b/i.test(name);

    const isOutsiderClassOrZone =
      isSgfOrMma ||
      pkg.allowAsStandalonePrimary === true ||
      cat === 'classes' ||
      cat === 'gymnastics' ||
      cat === 'nutrition' ||
      /pilates|ballet|gymnastic|inversion|workshop|nutrition|class|drop[\s-]?in|day\s*pass/i.test(name);

    const isPartnerOrFamily =
      cat === 'complimentary' ||
      /partner|family|fady|complimentary|corporate|vip|couple/i.test(name);

    return {
      isPrimaryMembership,
      isSgfOrMma,
      isPhysio,
      isYouthOrKids,
      isPt,
      isOutsiderClassOrZone,
      isPartnerOrFamily,
    };
  };

  if (prefix === 'Q') {
    const filtered = packages.filter((pkg) => {
      const c = classify(pkg);
      return !c.isPrimaryMembership && !(c.isPt && !c.isSgfOrMma) && c.isOutsiderClassOrZone;
    });
    return filtered.sort((a, b) => Number(classify(b).isSgfOrMma) - Number(classify(a).isSgfOrMma));
  }

  if (prefix === 'O') {
    const filtered = packages.filter((pkg) => {
      const c = classify(pkg);
      const cat = String(pkg.category || '').toLowerCase().trim();
      const name = String(pkg.name || '').toLowerCase();
      return !c.isPrimaryMembership && (c.isYouthOrKids || cat === 'gymnastics' || /\bballet\b/i.test(name));
    });
    return filtered.sort((a, b) => {
      const ca = classify(a);
      const cb = classify(b);
      const pa = ca.isPt && ca.isYouthOrKids ? 1 : 0;
      const pb = cb.isPt && cb.isYouthOrKids ? 1 : 0;
      return pb - pa;
    });
  }

  if (prefix === 'C') {
    return packages.filter((pkg) => classify(pkg).isPhysio);
  }

  if (prefix === 'P') {
    const filtered = packages.filter((pkg) => {
      const c = classify(pkg);
      return c.isPartnerOrFamily || c.isPrimaryMembership;
    });
    return filtered.sort((a, b) => Number(classify(b).isPartnerOrFamily) - Number(classify(a).isPartnerOrFamily));
  }

  return packages;
}

export interface InzanAnnualTierBenefitsConfig {
  tier: InzanAnnualTier;
  label: string;
  price: number;
  listPrice: number;
  freezeAllowanceDays: number;
  freezeWeeksLabel: string;
  minFreezeDays: number;
  maxFreezeDays: number;
  guestInvitations: number;
  invitationBreakdown: string;
  paidClassesIncluded: number;
  paidClassDiscountPct: number;
  freeClassTrials: number;
  privateGroupSessionsIncluded: number;
  privateGroupNote: string;
  freeTrainerAssessments: number;
  freePhysioAssessments: number;
  recoveryDiscountPct: number;
  freeNutritionAssessments: number;
  nutritionDiscountPct: number;
  partnerDiscounts: string[];
  perksList: string[];
}

export const INZAN_ANNUAL_MEMBERSHIP_BENEFITS: Record<InzanAnnualTier, InzanAnnualTierBenefitsConfig> = {
  premium_annual: {
    tier: 'premium_annual',
    label: 'Premium Annual',
    price: 31500,
    listPrice: 40625,
    freezeAllowanceDays: 84,
    freezeWeeksLabel: '12 Weeks freezing period',
    minFreezeDays: 7,
    maxFreezeDays: 84,
    guestInvitations: 14,
    invitationBreakdown: '6 different persons + 1 three-day pass + 1 seven-day pass',
    paidClassesIncluded: 12,
    paidClassDiscountPct: 5,
    freeClassTrials: 12,
    privateGroupSessionsIncluded: 6,
    privateGroupNote: '6 Private group training sessions (3-5 Athletes, taken within 2 weeks)',
    freeTrainerAssessments: 1,
    freePhysioAssessments: 1,
    recoveryDiscountPct: 15,
    freeNutritionAssessments: 1,
    nutritionDiscountPct: 10,
    partnerDiscounts: [
      '10% Discount PADEL8 x Masr Italia',
      "5% Discount on any Earth's Kitchen item",
      "10% Discount on any Earth's Kitchen Home Product",
    ],
    perksList: [
      '12 Weeks freezing period',
      '14 Invitations (6 different persons, 1x 3-day pass, 1x 7-day pass)',
      '12 Paid classes (3 per zone) + 5% discount on any Paid Class',
      'Selected free classes',
      '6 Private group training sessions (3-5 Athletes, taken within 2 weeks)',
      '1 Free assessment with trainer',
      '1 Free physiotherapy assessment + 15% on any recovery',
      '1 Free nutrition assessment + 10% on any nutrition package',
      '10% Discount PADEL8 x Masr Italia',
      "5% Discount on any Earth's Kitchen item",
      "10% Discount on any Earth's Kitchen Home Product",
    ],
  },
  basic_annual: {
    tier: 'basic_annual',
    label: 'Basic Annual',
    price: 27850,
    listPrice: 37500,
    freezeAllowanceDays: 56,
    freezeWeeksLabel: '8 Weeks freezing period',
    minFreezeDays: 7,
    maxFreezeDays: 56,
    guestInvitations: 7,
    invitationBreakdown: '4 different persons + 1 three-day pass',
    paidClassesIncluded: 6,
    paidClassDiscountPct: 0,
    freeClassTrials: 6,
    privateGroupSessionsIncluded: 0,
    privateGroupNote: '',
    freeTrainerAssessments: 1,
    freePhysioAssessments: 1,
    recoveryDiscountPct: 0,
    freeNutritionAssessments: 1,
    nutritionDiscountPct: 0,
    partnerDiscounts: ['10% Discount PADEL8 x Masr Italia'],
    perksList: [
      '8 Weeks freezing period',
      '7 Invitations (4 different persons, 1x 3-day pass)',
      '6 Paid classes (3 per zone)',
      'Selected free classes',
      '1 Free assessment with trainer',
      '1 Free physiotherapy assessment',
      '1 Free nutrition assessment',
      '10% Discount PADEL8 x Masr Italia',
    ],
  },
};

export interface DualPricingMatch {
  kind: 'member_outsider' | 'with_pt';
  lowPrice: number; // member or withPt
  highPrice: number; // outsider or withoutPt
}

/**
 * Exact lookup table for INZAN Athletics Sheet 1 (MMA Zone [SGF]) and Sheet 2
 * (Nutrition With/Without PT, Classes, Kids/Youth, Mat Pilates, Inversion Workshop).
 */
export function lookupSheetDualPricing(pkg?: Partial<Package> | null): DualPricingMatch | null {
  if (!pkg) return null;

  if (typeof pkg.withPtPrice === 'number' && typeof pkg.withoutPtPrice === 'number' && pkg.withPtPrice > 0) {
    return { kind: 'with_pt', lowPrice: pkg.withPtPrice, highPrice: pkg.withoutPtPrice };
  }
  if (typeof pkg.memberPrice === 'number' && typeof pkg.outsiderPrice === 'number' && pkg.memberPrice > 0) {
    return { kind: 'member_outsider', lowPrice: pkg.memberPrice, highPrice: pkg.outsiderPrice };
  }

  const name = String(pkg.name || '').toLowerCase().trim();
  const cat = String(pkg.category || '').toLowerCase().trim();
  const sess = Number(pkg.sessions || 0);
  const price = Number(pkg.price || 0);

  // Sheet 2: Nutrition (With PT vs Without PT)
  if (cat === 'nutrition' || name.includes('nutrition')) {
    if (sess === 4 || /\b4\s*sess/i.test(name)) {
      if (price === 2750 || price === 3300 || name.includes('nutrition')) {
        return { kind: 'with_pt', lowPrice: 2750, highPrice: 3300 };
      }
    }
    if (sess === 8 || /\b8\s*sess/i.test(name)) {
      if (price === 4950 || price === 5500 || name.includes('nutrition')) {
        return { kind: 'with_pt', lowPrice: 4950, highPrice: 5500 };
      }
    }
    if (sess === 12 || /\b12\s*sess/i.test(name)) {
      if (price === 6600 || price === 7150 || name.includes('nutrition')) {
        return { kind: 'with_pt', lowPrice: 6600, highPrice: 7150 };
      }
    }
  }

  // Sheet 1: SGF MMA Zone
  if (cat === 'sgf' || name.includes('sgf') || name.includes('mma')) {
    // Private With Ezzat Heidar
    if (name.includes('ezzat')) {
      if (name.includes('partner')) {
        if (sess === 8) return { kind: 'member_outsider', lowPrice: 4200, highPrice: 5200 };
        if (sess === 12) return { kind: 'member_outsider', lowPrice: 5200, highPrice: 6800 };
      } else {
        if (sess === 1) return { kind: 'member_outsider', lowPrice: 1000, highPrice: 1200 };
        if (sess === 8) return { kind: 'member_outsider', lowPrice: 6200, highPrice: 7600 };
        if (sess === 12) return { kind: 'member_outsider', lowPrice: 8500, highPrice: 10000 };
      }
    }
    // SGF Group Class
    if (name.includes('group')) {
      if (sess === 1) return { kind: 'member_outsider', lowPrice: 700, highPrice: 800 };
      if (sess === 8) return { kind: 'member_outsider', lowPrice: 2750, highPrice: 3050 };
      if (sess === 24) return { kind: 'member_outsider', lowPrice: 6650, highPrice: 7300 };
      if (sess === 12 && !name.includes('academy')) return { kind: 'member_outsider', lowPrice: 3500, highPrice: 3750 };
      if (sess === 36) return { kind: 'member_outsider', lowPrice: 8350, highPrice: 8900 };
    }
    // SGF Private Training (general coaches)
    if (name.includes('partner')) {
      if (sess === 8) return { kind: 'member_outsider', lowPrice: 3650, highPrice: 4550 };
      if (sess === 12) return { kind: 'member_outsider', lowPrice: 4550, highPrice: 6000 };
    }
    if (name.includes('1 on 1') || name.includes('1-on-1') || name.includes('private')) {
      if (sess === 1) return { kind: 'member_outsider', lowPrice: 850, highPrice: 1000 };
      if (sess === 8) return { kind: 'member_outsider', lowPrice: 5650, highPrice: 6650 };
      if (sess === 12) return { kind: 'member_outsider', lowPrice: 7450, highPrice: 8700 };
    }
  }

  // Sheet 2: Mat Pilates
  if (name.includes('pilates')) {
    if (sess === 1) return { kind: 'member_outsider', lowPrice: 500, highPrice: 750 };
    if (sess === 4) return { kind: 'member_outsider', lowPrice: 1800, highPrice: 2200 };
  }

  // Sheet 2: Inversion Workshop with Nanita
  if (name.includes('inversion') && name.includes('nanita')) {
    return { kind: 'member_outsider', lowPrice: 700, highPrice: 800 };
  }

  // Sheet 2: General Classes (Group Class, Partner, 1 on 1)
  if (name.includes('1 session class') || name.includes('drop in')) {
    if (name.includes('private')) return { kind: 'member_outsider', lowPrice: 800, highPrice: 1000 };
    if (name.includes('class')) return { kind: 'member_outsider', lowPrice: 650, highPrice: 750 };
  }
  if (name.includes('8 sessions group class')) return { kind: 'member_outsider', lowPrice: 2800, highPrice: 3120 };
  if (name.includes('8 sessions class') && name.includes('partner')) return { kind: 'member_outsider', lowPrice: 3750, highPrice: 4680 };
  if ((name.includes('8 sessions class') && name.includes('1 on 1')) || name === '8 sessions class - 1 on 1') {
    return { kind: 'member_outsider', lowPrice: 5800, highPrice: 6840 };
  }

  // Sheet 2: Drop-in gym pass
  if (name === 'drop-in' || name === 'drop in [member offer]') {
    return { kind: 'member_outsider', lowPrice: 800, highPrice: 1000 };
  }

  return null;
}

export function hasActivePtPackage(client?: Client | null, now: Date = new Date()): boolean {
  if (!client || !Array.isArray(client.packages)) return false;
  return client.packages.some((cp) => {
    if ((cp as any).isWrongEntry === true || String(cp.subscriptionType || '').toLowerCase() === 'wrongentry') return false;
    if (cp.status !== 'Active') return false;
    if (cp.endDate && new Date(cp.endDate) < now) return false;
    if (!isPersonalTrainingPackage({ name: cp.packageName, hierarchy: (cp as any).hierarchy })) return false;
    if (typeof cp.sessionsTotal === 'number' && cp.sessionsTotal > 0 && typeof cp.sessionsRemaining === 'number') {
      return cp.sessionsRemaining > 0;
    }
    return true;
  });
}

export function getClientAnnualTier(client?: Client | null, now: Date = new Date()): InzanAnnualTier | null {
  if (!client) return null;
  const detectFromName = (rawName?: string): InzanAnnualTier | null => {
    const n = String(rawName || '').toLowerCase();
    if (!n) return null;
    if (n.includes('premium') && (n.includes('annual') || n.includes('membership'))) return 'premium_annual';
    if (n.includes('basic') && (n.includes('annual') || n.includes('membership'))) return 'basic_annual';
    return null;
  };
  if (Array.isArray(client.packages)) {
    for (const cp of client.packages) {
      if ((cp as any).isWrongEntry === true || String(cp.subscriptionType || '').toLowerCase() === 'wrongentry') continue;
      if (cp.status !== 'Active') continue;
      if (cp.endDate && new Date(cp.endDate) < now) continue;
      const tier = detectFromName(cp.packageName);
      if (tier) return tier;
    }
  }
  if (client.status === 'Active' && (!client.membershipExpiry || new Date(client.membershipExpiry) >= now)) {
    return detectFromName(client.packageType);
  }
  return null;
}

export function isClientOutsider(
  client?: Client | null,
  forcedPrefix?: 'Q' | 'O' | 'C' | 'P' | null,
  now: Date = new Date()
): boolean {
  if (forcedPrefix === 'Q') return true;
  return !hasActivePrimaryMembership(client, now, 'inzanathletics');
}

export function inferRecommendedAccountPrefix(pkg?: Partial<Package> | null): 'Q' | 'O' | 'C' | null {
  if (!pkg) return null;
  if (isPrimaryGymMembershipPackage(pkg)) return null;
  if (pkg.recommendedAccountPrefix === 'Q' || pkg.recommendedAccountPrefix === 'O' || pkg.recommendedAccountPrefix === 'C') {
    return pkg.recommendedAccountPrefix;
  }
  const cat = String(pkg.category || '').toLowerCase().trim();
  const name = String(pkg.name || '').toLowerCase().trim();
  if (cat === 'physiotherapy' || name.includes('physio') || name.includes('cure')) return 'C';
  if (cat === 'sgf' || cat === 'sgf academy' || cat === 'mma' || name.includes('sgf') || name.includes('mma')) return 'Q';
  if (
    cat === 'gymnastics' ||
    (/\b(youth|kids?|junior)\b/i.test(`${name} ${cat}`) &&
      (cat.includes('personal training') || cat === 'pt' || name.includes('pt') || name.includes('ballet') || name.includes('gymn')))
  ) {
    return 'O';
  }
  return null;
}

/**
 * Returns `'Q' | 'O' | 'C'` if this client currently holds a prefixed non-gym outsider ID
 * (and does NOT already hold a regular numeric Gym Member #ID). Partner/Family ('P') never auto-promotes.
 */
export function getUpgradableAccountPrefix(
  client?: Partial<Client> | Record<string, any> | null
): 'Q' | 'O' | 'C' | null {
  if (!client) return null;
  const cleanMemberId = String(client.memberId || '').trim().replace(/^#/, '');
  if (/^\d+$/.test(cleanMemberId)) return null;

  const prefixMatch = cleanMemberId.match(/^([QOC])\d+$/i);
  if (prefixMatch && prefixMatch[1]) {
    return prefixMatch[1].toUpperCase() as 'Q' | 'O' | 'C';
  }

  const explicitPrefix = String((client as any).memberCodePrefix || '').trim().toUpperCase();
  if (explicitPrefix === 'Q' || explicitPrefix === 'O' || explicitPrefix === 'C') {
    return explicitPrefix as 'Q' | 'O' | 'C';
  }

  return null;
}

/**
 * Detects legacy profiles that already have a numeric Gym Member #ID (e.g. `#4812`)
 * while carrying a stale `memberCodePrefix` (`Q`/`O`/`C`).
 */
export function hasStalePrefixedFlagOnNumericMember(
  client?: Partial<Client> | Record<string, any> | null
): boolean {
  if (!client) return false;
  const cleanMemberId = String(client.memberId || '').trim().replace(/^#/, '');
  if (!/^\d+$/.test(cleanMemberId)) return false;
  const explicitPrefix = String((client as any).memberCodePrefix || '').trim().toUpperCase();
  return explicitPrefix === 'Q' || explicitPrefix === 'O' || explicitPrefix === 'C';
}

export interface GymMemberUpgradeIdentityUpdate {
  memberId: string;
  barcode: string;
  memberCodePrefix: '';
  secondaryBarcodes: string[];
  previousPrefixedMemberId?: string;
  upgradedFromPrefix?: 'Q' | 'O' | 'C';
}

/**
 * Builds an atomic identity update promoting an existing Q/O/C outsider profile to a regular
 * numeric Gym Member #ID while preserving their legacy prefixed code in `secondaryBarcodes[]`.
 */
export function buildGymMemberUpgradeIdentityUpdate(
  clientData: Record<string, any>,
  nextNumericMemberId: string
): GymMemberUpgradeIdentityUpdate {
  const normalizedNextId = String(nextNumericMemberId || '').trim().replace(/^#/, '');
  const existingCandidates = [
    clientData?.memberId,
    clientData?.barcode,
    ...(Array.isArray(clientData?.secondaryBarcodes) ? clientData.secondaryBarcodes : []),
  ];

  let previousPrefixedMemberId = '';
  for (const raw of existingCandidates) {
    const clean = sanitizeMemberCodeValue(raw);
    if (/^[QOC]\d+$/i.test(clean)) {
      previousPrefixedMemberId = clean.toUpperCase();
      break;
    }
  }

  const upgradedFromPrefix = getUpgradableAccountPrefix(clientData) || undefined;
  const nextSecondaryBarcodes = sanitizeSecondaryBarcodesList([
    ...(Array.isArray(clientData?.secondaryBarcodes) ? clientData.secondaryBarcodes : []),
    previousPrefixedMemberId,
    sanitizeMemberCodeValue(clientData?.memberId),
    sanitizeMemberCodeValue(clientData?.barcode),
  ]).filter((code) => code !== normalizedNextId);

  return {
    memberId: normalizedNextId,
    barcode: normalizedNextId,
    memberCodePrefix: '',
    secondaryBarcodes: nextSecondaryBarcodes,
    ...(previousPrefixedMemberId ? { previousPrefixedMemberId } : {}),
    ...(upgradedFromPrefix ? { upgradedFromPrefix } : {}),
  };
}

export interface ResolvedInzanPackagePrice {
  effectivePrice: number;
  basePrice: number;
  tierLabel: 'Member Rate' | 'Outsider Rate' | 'With PT Rate' | 'Without PT Rate' | 'Standard Rate';
  alternatePrice?: number;
  alternateLabel?: string;
  savingsAmount: number;
  annualPerkDiscountPct: number;
  annualPerkLabel?: string;
}

export function resolveInzanPackagePrice(
  pkg: Package,
  client?: Client | null,
  options?: {
    forcedPrefix?: 'Q' | 'O' | 'C' | 'P' | null;
    forceHasActivePt?: boolean;
    now?: Date;
  }
): ResolvedInzanPackagePrice {
  const now = options?.now || new Date();
  const basePrice = Number(pkg.price || 0);
  const match = lookupSheetDualPricing(pkg);

  let effectivePrice = basePrice;
  let tierLabel: ResolvedInzanPackagePrice['tierLabel'] = 'Standard Rate';
  let alternatePrice: number | undefined;
  let alternateLabel: string | undefined;

  if (match) {
    if (match.kind === 'with_pt') {
      const hasPt = options?.forceHasActivePt ?? hasActivePtPackage(client, now);
      if (hasPt) {
        effectivePrice = match.lowPrice;
        tierLabel = 'With PT Rate';
        alternatePrice = match.highPrice;
        alternateLabel = 'Without PT Rate';
      } else {
        effectivePrice = match.highPrice;
        tierLabel = 'Without PT Rate';
        alternatePrice = match.lowPrice;
        alternateLabel = 'With PT Rate';
      }
    } else {
      const outsider = isClientOutsider(client, options?.forcedPrefix, now);
      if (!outsider) {
        effectivePrice = match.lowPrice;
        tierLabel = 'Member Rate';
        alternatePrice = match.highPrice;
        alternateLabel = 'Outsider Rate';
      } else {
        effectivePrice = match.highPrice;
        tierLabel = 'Outsider Rate';
        alternatePrice = match.lowPrice;
        alternateLabel = 'Member Rate';
      }
    }
  }

  const savingsAmount =
    alternatePrice && alternatePrice > effectivePrice ? alternatePrice - effectivePrice : 0;

  let annualPerkDiscountPct = 0;
  let annualPerkLabel: string | undefined;
  const annualTier = getClientAnnualTier(client, now);
  if (annualTier === 'premium_annual') {
    const cat = String(pkg.category || '').toLowerCase().trim();
    const name = String(pkg.name || '').toLowerCase().trim();
    if (cat === 'physiotherapy' || name.includes('physio') || name.includes('recovery')) {
      annualPerkDiscountPct = 15;
      annualPerkLabel = 'Premium Annual: 15% Recovery Discount';
    } else if (cat === 'nutrition' || name.includes('nutrition')) {
      annualPerkDiscountPct = 10;
      annualPerkLabel = 'Premium Annual: 10% Nutrition Discount';
    } else if (cat === 'classes' || cat === 'sgf' || cat === 'mma' || cat === 'gymnastics' || name.includes('pilates')) {
      annualPerkDiscountPct = 5;
      annualPerkLabel = 'Premium Annual: 5% Paid Class Discount';
    }
  }

  return {
    effectivePrice,
    basePrice,
    tierLabel,
    alternatePrice,
    alternateLabel,
    savingsAmount,
    annualPerkDiscountPct,
    annualPerkLabel,
  };
}
