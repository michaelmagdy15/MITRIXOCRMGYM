export interface LoyaltySpendTier {
  id: 'tier_8k' | 'tier_15k' | 'tier_25k';
  label: string;
  minMonthlySpendEGP: number;
  multiplier: number;
  monthlyBonusPoints: number;
}

export interface LoyaltyProgramConfig {
  enabled: boolean;
  excludeBaseMembershipSpend: boolean;
  basePointsPer100EGP: number;
  spendTiers: LoyaltySpendTier[];
  paidReferralRewardPoints: number;
  appDownloadWelcomePoints: number;
  updatedAt?: string;
  updatedBy?: string;
}

export const DEFAULT_INZAN_LOYALTY_CONFIG: LoyaltyProgramConfig = {
  enabled: true,
  excludeBaseMembershipSpend: true,
  basePointsPer100EGP: 10,
  spendTiers: [
    {
      id: 'tier_8k',
      label: 'Silver (>8k EGP/mo)',
      minMonthlySpendEGP: 8000,
      multiplier: 1.25,
      monthlyBonusPoints: 250,
    },
    {
      id: 'tier_15k',
      label: 'Gold (>15k EGP/mo)',
      minMonthlySpendEGP: 15000,
      multiplier: 1.5,
      monthlyBonusPoints: 600,
    },
    {
      id: 'tier_25k',
      label: 'Black VIP (25k+ EGP/mo)',
      minMonthlySpendEGP: 25000,
      multiplier: 2.0,
      monthlyBonusPoints: 1200,
    },
  ],
  paidReferralRewardPoints: 500,
  appDownloadWelcomePoints: 200,
};

export function getCairoMonthKey(date: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Cairo',
      year: 'numeric',
      month: '2-digit',
    }).formatToParts(date);
    const year = parts.find((p) => p.type === 'year')?.value;
    const month = parts.find((p) => p.type === 'month')?.value;
    if (year && month) return `${year}-${month}`;
  } catch {
    // Fallback below if Intl timeZone is unavailable
  }
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function isEligibleLoyaltySpendCategory(
  category?: string,
  packageName?: string,
  excludeBaseMembership = true
): boolean {
  if (!excludeBaseMembership) return true;
  const cat = String(category || '').trim().toLowerCase();
  const pkg = String(packageName || '').trim().toLowerCase();

  if (
    cat.includes('personal training') ||
    cat === 'pt' ||
    cat.includes('juice') ||
    cat.includes('kitchen') ||
    cat.includes('clinic') ||
    cat.includes('cure') ||
    cat.includes('event') ||
    cat.includes('merch') ||
    cat.includes('day pass') ||
    cat.includes('drop-in')
  ) {
    return true;
  }

  if (
    cat.includes('membership') ||
    cat.includes('gym memberships') ||
    cat === 'subscription' ||
    (pkg.includes('membership') && !pkg.includes('pt'))
  ) {
    return false;
  }

  return true;
}

export function sortTiersAscending(tiers: LoyaltySpendTier[]): LoyaltySpendTier[] {
  return [...tiers].sort((a, b) => a.minMonthlySpendEGP - b.minMonthlySpendEGP);
}

export function evaluateMonthlySpendTier(
  monthlyEligibleSpendEGP: number,
  config: LoyaltyProgramConfig = DEFAULT_INZAN_LOYALTY_CONFIG
): {
  currentTier: LoyaltySpendTier | null;
  nextTier: LoyaltySpendTier | null;
  amountToNextTierEGP: number;
  progressPercent: number;
} {
  const spend = Math.max(0, Number(monthlyEligibleSpendEGP) || 0);
  const ordered = sortTiersAscending(config.spendTiers);
  let currentTier: LoyaltySpendTier | null = null;
  let nextTier: LoyaltySpendTier | null = null;

  for (const tier of ordered) {
    if (spend >= tier.minMonthlySpendEGP) {
      currentTier = tier;
    } else if (!nextTier) {
      nextTier = tier;
    }
  }

  if (!nextTier) {
    return {
      currentTier,
      nextTier: null,
      amountToNextTierEGP: 0,
      progressPercent: ordered.length > 0 ? 100 : 0,
    };
  }

  const floor = currentTier ? currentTier.minMonthlySpendEGP : 0;
  const span = Math.max(1, nextTier.minMonthlySpendEGP - floor);
  const progressPercent = Math.min(100, Math.max(0, Math.round(((spend - floor) / span) * 100)));

  return {
    currentTier,
    nextTier,
    amountToNextTierEGP: Math.max(0, nextTier.minMonthlySpendEGP - spend),
    progressPercent,
  };
}

export interface CalculateSpendLoyaltyInput {
  amountPaidEGP: number;
  priorMonthlyEligibleSpendEGP: number;
  alreadyAwardedTierIds?: string[];
  category?: string;
  packageName?: string;
  config?: LoyaltyProgramConfig;
}

export interface CalculateSpendLoyaltyResult {
  eligible: boolean;
  newMonthlySpendEGP: number;
  activeTier: LoyaltySpendTier | null;
  basePoints: number;
  multiplierPoints: number;
  newlyCrossedTiers: LoyaltySpendTier[];
  tierBonusPoints: number;
  totalPoints: number;
}

export function calculateSpendLoyaltyAward(
  input: CalculateSpendLoyaltyInput
): CalculateSpendLoyaltyResult {
  const config = input.config || DEFAULT_INZAN_LOYALTY_CONFIG;
  const paid = Number(input.amountPaidEGP) || 0;
  const prior = Math.max(0, Number(input.priorMonthlyEligibleSpendEGP) || 0);

  if (!config.enabled || paid <= 0) {
    return {
      eligible: false,
      newMonthlySpendEGP: prior,
      activeTier: evaluateMonthlySpendTier(prior, config).currentTier,
      basePoints: 0,
      multiplierPoints: 0,
      newlyCrossedTiers: [],
      tierBonusPoints: 0,
      totalPoints: 0,
    };
  }

  const eligible = isEligibleLoyaltySpendCategory(
    input.category,
    input.packageName,
    config.excludeBaseMembershipSpend
  );

  if (!eligible) {
    return {
      eligible: false,
      newMonthlySpendEGP: prior,
      activeTier: evaluateMonthlySpendTier(prior, config).currentTier,
      basePoints: 0,
      multiplierPoints: 0,
      newlyCrossedTiers: [],
      tierBonusPoints: 0,
      totalPoints: 0,
    };
  }

  const newMonthlySpendEGP = prior + paid;
  const { currentTier: activeTier } = evaluateMonthlySpendTier(newMonthlySpendEGP, config);

  const basePoints = Math.floor((paid / 100) * Math.max(0, config.basePointsPer100EGP));
  const multiplier = activeTier ? Math.max(1, activeTier.multiplier) : 1;
  const multiplierPoints = Math.round(basePoints * multiplier);

  const awardedSet = new Set(input.alreadyAwardedTierIds || []);
  const newlyCrossedTiers = sortTiersAscending(config.spendTiers).filter(
    (tier) => newMonthlySpendEGP >= tier.minMonthlySpendEGP && !awardedSet.has(tier.id)
  );
  const tierBonusPoints = newlyCrossedTiers.reduce(
    (sum, tier) => sum + Math.max(0, tier.monthlyBonusPoints),
    0
  );

  return {
    eligible: true,
    newMonthlySpendEGP,
    activeTier,
    basePoints,
    multiplierPoints,
    newlyCrossedTiers,
    tierBonusPoints,
    totalPoints: multiplierPoints + tierBonusPoints,
  };
}
