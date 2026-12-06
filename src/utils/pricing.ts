/**
 * Shared pricing calculation for package sales.
 *
 * All checkout paths should use `calculatePricing` so discount, net amount,
 * collected amount, and remaining balance are computed consistently.
 *
 * Semantics:
 * - grossAmount: catalogue or list price (before upgrade credit / discount).
 * - upgradeCredit: value already paid from a previous package (upgrade flow).
 * - chargeBeforeDiscount: grossAmount - upgradeCredit (cannot be negative).
 * - discountAmount: computed discount applied to chargeBeforeDiscount.
 * - netAmount: chargeBeforeDiscount - discountAmount.
 * - amountPaid: actual money collected now (defaults to netAmount).
 * - remainingBalance: netAmount - amountPaid (cannot be negative).
 */

export type DiscountType = 'percentage' | 'amount' | 'none';

export type DiscountReason =
  | 'Promotional'
  | 'Referral'
  | 'Corporate'
  | 'Retention'
  | 'Other'
  | 'Standard';

export interface PricingInput {
  /** Catalogue or gross amount before any discount (must be >= 0). */
  grossAmount: number;
  /** Discount type; omit or 'none' for no discount. */
  discountType?: DiscountType;
  /** Percentage (0-100) or fixed amount (>= 0), depending on discountType. */
  discountValue?: number;
  /** Actual money collected now. Defaults to netAmount. Can be 0. */
  amountPaid?: number;
  /** Credit from previous package payment in upgrade flow (>= 0). */
  upgradeCredit?: number;
  /** Mandatory reason / justification text when applying a discount. */
  discountReasonText?: string;
}

export interface PricingResult {
  /** Original gross amount. */
  grossAmount: number;
  /** Upgrade credit applied. */
  upgradeCredit: number;
  /** Charge before discount but after upgrade credit. */
  chargeBeforeDiscount: number;
  /** Discount type used. */
  discountType: DiscountType;
  /** Raw discount value entered. */
  discountValue: number;
  /** Computed discount amount (>= 0). */
  discountAmount: number;
  /** Discount reason text if applied. */
  discountReasonText?: string;
  /** Net amount due after discount. */
  netAmount: number;
  /** Actual money collected. */
  amountPaid: number;
  /** Remaining balance (netAmount - amountPaid, >= 0). */
  remainingBalance: number;
  /** Whether the input was valid. */
  valid: boolean;
  /** Validation error message if invalid. */
  error?: string;
}

const CURRENCY_PRECISION = 2;
const SCALE = 10 ** CURRENCY_PRECISION;

/**
 * Round to configured currency precision using integer scaling to avoid
 * classic floating-point artifacts (e.g. 1.005 -> 1.01).
 */
export function roundCurrency(value: number): number {
  if (!Number.isFinite(value) || Number.isNaN(value)) return NaN;
  return Math.round((value + Number.EPSILON) * SCALE) / SCALE;
}

/**
 * Computes the equivalent fixed-amount discount when staff type the target final net price
 * (e.g. gross 6,000 LE and member pays 4,550 LE -> discountAmount 1,450 LE, netAmount 4,550 LE).
 */
export function computeFixedDiscountFromTargetPrice(
  chargeBeforeDiscount: number,
  targetFinalPrice: number
): { discountAmount: number; netAmount: number } {
  const safeCharge = roundCurrency(Math.max(0, Number(chargeBeforeDiscount) || 0));
  const safeTarget = roundCurrency(Math.max(0, Number(targetFinalPrice) || 0));
  const clampedTarget = Math.min(safeCharge, safeTarget);
  const discountAmount = roundCurrency(Math.max(0, safeCharge - clampedTarget));
  return {
    discountAmount,
    netAmount: roundCurrency(Math.max(0, safeCharge - discountAmount)),
  };
}

function isValidNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && !Number.isNaN(value);
}

/**
 * Compute a complete pricing breakdown from raw inputs.
 */
export function calculatePricing(input: PricingInput): PricingResult {
  const result: PricingResult = {
    grossAmount: 0,
    upgradeCredit: 0,
    chargeBeforeDiscount: 0,
    discountType: 'none',
    discountValue: 0,
    discountAmount: 0,
    discountReasonText: input?.discountReasonText?.trim() || undefined,
    netAmount: 0,
    amountPaid: 0,
    remainingBalance: 0,
    valid: false,
  };

  if (!input || typeof input !== 'object') {
    result.error = 'Missing pricing input';
    return result;
  }

  if (!isValidNumber(input.grossAmount)) {
    result.error = 'Gross amount must be a valid number';
    return result;
  }
  if (input.grossAmount < 0) {
    result.error = 'Gross amount cannot be negative';
    return result;
  }

  const grossAmount = roundCurrency(input.grossAmount);
  result.grossAmount = grossAmount;

  let upgradeCredit = 0;
  if (input.upgradeCredit !== undefined) {
    if (!isValidNumber(input.upgradeCredit)) {
      result.error = 'Upgrade credit must be a valid number';
      return result;
    }
    if (input.upgradeCredit < 0) {
      result.error = 'Upgrade credit cannot be negative';
      return result;
    }
    upgradeCredit = roundCurrency(input.upgradeCredit);
  }
  result.upgradeCredit = upgradeCredit;

  const chargeBeforeDiscount = roundCurrency(Math.max(0, grossAmount - upgradeCredit));
  result.chargeBeforeDiscount = chargeBeforeDiscount;

  let discountType: DiscountType = 'none';
  let discountValue = 0;

  if (input.discountType && input.discountType !== 'none') {
    if (input.discountType !== 'percentage' && input.discountType !== 'amount') {
      result.error = 'Unsupported discount type';
      return result;
    }
    discountType = input.discountType;

    if (!isValidNumber(input.discountValue)) {
      result.error = 'Discount value must be a valid number';
      return result;
    }
    if (input.discountValue < 0) {
      result.error = 'Discount value cannot be negative';
      return result;
    }
    discountValue = roundCurrency(input.discountValue);

    if (discountType === 'percentage' && discountValue > 100) {
      result.error = 'Percentage discount cannot exceed 100%';
      return result;
    }
  }

  result.discountType = discountType;
  result.discountValue = discountValue;

  let discountAmount = 0;
  if (discountType === 'percentage') {
    discountAmount = roundCurrency(chargeBeforeDiscount * (discountValue / 100));
  } else if (discountType === 'amount') {
    discountAmount = Math.min(discountValue, chargeBeforeDiscount);
  }
  // Guard against floating-point edge cases that could exceed the charge.
  discountAmount = roundCurrency(Math.min(discountAmount, chargeBeforeDiscount));
  result.discountAmount = discountAmount;

  const netAmount = roundCurrency(Math.max(0, chargeBeforeDiscount - discountAmount));
  result.netAmount = netAmount;

  let amountPaid = netAmount;
  if (input.amountPaid !== undefined) {
    if (!isValidNumber(input.amountPaid)) {
      result.error = 'Amount paid must be a valid number';
      return result;
    }
    if (input.amountPaid < 0) {
      result.error = 'Amount paid cannot be negative';
      return result;
    }
    amountPaid = roundCurrency(input.amountPaid);
  }
  result.amountPaid = amountPaid;

  result.remainingBalance = roundCurrency(Math.max(0, netAmount - amountPaid));

  if (discountType !== 'none' && discountAmount > 0) {
    const reasonText = input.discountReasonText?.trim();
    if (!reasonText || reasonText.length < 3) {
      result.valid = false;
      result.error = 'Discount reason is mandatory when applying a discount.';
      return result;
    }
  }

  result.valid = true;
  return result;
}

export function formatCurrencyAmount(value: number, currency = 'LE'): string {
  if (!Number.isFinite(value)) return `— ${currency}`;
  return `${value.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })} ${currency}`;
}

/**
 * Authoritative collected revenue for a payment record.
 * - Preserves genuine partial payments where `amount_paid < amount`.
 * - Clamps stale `amount_paid > amount` (e.g. from historical edits before `amount_paid` sync)
 *   to `amount` so Dashboard, Leaderboard, and Payments totals always agree.
 */
export function getEffectivePaymentCollected(
  payment?: { amount?: number | null; amount_paid?: number | null } | null
): number {
  const amount = Number(payment?.amount) || 0;
  if (amount <= 0) return 0;
  if (payment?.amount_paid === undefined || payment?.amount_paid === null) return amount;
  const paid = Number(payment.amount_paid);
  if (!Number.isFinite(paid)) return amount;
  return Math.min(amount, Math.max(0, paid));
}

/**
 * Computes consistent amount-related fields when staff edits an existing payment's amount.
 * Ensures `amount_paid`, `discountedAmount`, `remainingBalance`, and `isPartialPayment`
 * stay synchronized with the edited `amount`.
 */
export function buildSyncedPaymentAmountUpdates(
  existing: {
    amount?: number | null;
    amount_paid?: number | null;
    remainingBalance?: number | null;
    isPartialPayment?: boolean | null;
  } | null | undefined,
  newAmount: number
): {
  amount: number;
  amount_paid: number;
  discountedAmount: number;
  remainingBalance: number;
  isPartialPayment: boolean;
} {
  const safeNew = roundCurrency(Math.max(0, Number(newAmount) || 0));
  const oldAmount = Number(existing?.amount) || 0;
  const oldPaid =
    existing?.amount_paid !== undefined && existing?.amount_paid !== null
      ? Number(existing.amount_paid)
      : oldAmount;
  const wasPartial =
    Boolean(existing?.isPartialPayment) ||
    (Number(existing?.remainingBalance) > 0 && oldPaid < oldAmount);
  const nextPaid =
    wasPartial && oldPaid < safeNew ? roundCurrency(Math.max(0, oldPaid)) : safeNew;
  const nextRemaining = roundCurrency(Math.max(0, safeNew - nextPaid));

  return {
    amount: safeNew,
    amount_paid: nextPaid,
    discountedAmount: safeNew,
    remainingBalance: nextRemaining,
    isPartialPayment: nextRemaining > 0,
  };
}

/**
 * Extended Edit Payment helper that also auto-recalculates the discount fields
 * when staff change the collected / net amount relative to an Original Package Price
 * (so editing 6,380 -> 4,555 automatically records an 1,825 LE discount unless Partial Balance is chosen).
 */
export function buildSyncedEditPaymentUpdates(
  existing: {
    amount?: number | null;
    originalAmount?: number | null;
    amount_paid?: number | null;
    remainingBalance?: number | null;
    isPartialPayment?: boolean | null;
    discountType?: string | null;
    discountValue?: number | null;
    discountReason?: string | null;
    discountReasonText?: string | null;
  } | null | undefined,
  newAmount: number,
  options?: {
    originalGrossAmount?: number | null;
    applyDifferenceAsDiscount?: boolean;
    discountReasonText?: string;
  }
): {
  amount: number;
  amount_paid: number;
  originalAmount?: number;
  discountedAmount: number;
  remainingBalance: number;
  isPartialPayment: boolean;
  discountType?: 'amount' | 'percentage';
  discountValue?: number;
  discountReasonText?: string;
} {
  const applyAsDiscount = options?.applyDifferenceAsDiscount !== false;
  const safeNew = roundCurrency(Math.max(0, Number(newAmount) || 0));
  const candidateOriginal = roundCurrency(
    Math.max(
      0,
      Number(options?.originalGrossAmount ?? existing?.originalAmount ?? existing?.amount ?? 0) || 0
    )
  );
  const effectiveOriginal =
    candidateOriginal > 0 ? Math.max(candidateOriginal, safeNew) : safeNew;

  if (applyAsDiscount && effectiveOriginal > safeNew) {
    const { discountAmount, netAmount } = computeFixedDiscountFromTargetPrice(
      effectiveOriginal,
      safeNew
    );
    const reasonText =
      options?.discountReasonText !== undefined
        ? options.discountReasonText.trim() || undefined
        : existing?.discountReasonText || undefined;
    return {
      amount: netAmount,
      amount_paid: netAmount,
      originalAmount: effectiveOriginal,
      discountedAmount: netAmount,
      remainingBalance: 0,
      isPartialPayment: false,
      discountType: discountAmount > 0 ? 'amount' : undefined,
      discountValue: discountAmount > 0 ? discountAmount : 0,
      ...(reasonText ? { discountReasonText: reasonText } : {}),
    };
  }

  const synced = buildSyncedPaymentAmountUpdates(existing, safeNew);
  return {
    ...synced,
    ...(candidateOriginal > 0 ? { originalAmount: effectiveOriginal } : {}),
    ...(applyAsDiscount ? { discountType: undefined, discountValue: 0 } : {}),
  };
}

export const DISCOUNT_REASONS: Exclude<DiscountReason, 'Standard'>[] = [
  'Promotional',
  'Referral',
  'Corporate',
  'Retention',
  'Other',
];

export function isValidDiscountReason(reason?: string): reason is DiscountReason {
  if (!reason) return false;
  return ['Promotional', 'Referral', 'Corporate', 'Retention', 'Other', 'Standard'].includes(reason);
}

/**
 * Coerce a free-form discount type string into the canonical union.
 */
export function normalizeDiscountType(value?: string | null): DiscountType {
  if (value === 'percentage' || value === 'amount') return value;
  return 'none';
}

/**
 * Parse a discount value entered by a user, returning NaN for invalid input.
 */
export function parseDiscountValue(raw: string): number {
  const trimmed = raw.trim();
  if (trimmed === '') return NaN;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return NaN;
  return parsed;
}

export interface ProrationDetails {
  totalDays: number;
  daysUsed: number;
  daysRemaining: number;
  prorationRatio: number;
  proratedCredit: number;
  isProrated: boolean;
}

/**
 * Calculates exact proration credit for a package upgrade.
 * Computes unused calendar days value against original purchase price.
 */
export function calculateProratedUpgradeCredit(
  previousPrice: number,
  startDateStr?: string | Date,
  endDateStr?: string | Date,
  upgradeDateStr?: string | Date
): ProrationDetails {
  if (!previousPrice || previousPrice <= 0 || !startDateStr || !endDateStr) {
    return {
      totalDays: 0,
      daysUsed: 0,
      daysRemaining: 0,
      prorationRatio: 0,
      proratedCredit: 0,
      isProrated: false,
    };
  }

  const start = new Date(startDateStr);
  const end = new Date(endDateStr);
  const now = upgradeDateStr ? new Date(upgradeDateStr) : new Date();

  // Reset times to midnight for precise calendar day calculation
  start.setHours(0, 0, 0, 0);
  end.setHours(0, 0, 0, 0);
  now.setHours(0, 0, 0, 0);

  const MS_PER_DAY = 1000 * 60 * 60 * 24;
  const totalDays = Math.max(1, Math.round((end.getTime() - start.getTime()) / MS_PER_DAY));
  const daysUsed = Math.max(0, Math.min(totalDays, Math.round((now.getTime() - start.getTime()) / MS_PER_DAY)));
  const daysRemaining = Math.max(0, totalDays - daysUsed);

  const prorationRatio = daysRemaining / totalDays;
  const proratedCredit = roundCurrency(previousPrice * prorationRatio);

  return {
    totalDays,
    daysUsed,
    daysRemaining,
    prorationRatio,
    proratedCredit,
    isProrated: true,
  };
}

export type UpgradeCreditMode = 'full_paid' | 'prorated' | 'custom';

export interface UpgradeMatchedPayment {
  id: string;
  date: string;
  method: string;
  amount: number;
  packageType: string;
  notes?: string;
}

export interface UpgradePreviousPaymentSummary {
  currentPkg: Record<string, any> | null;
  currentPackageName: string;
  startDate?: string;
  endDate?: string;
  catalogPrice: number;
  actualAmountPaid: number;
  paidSource: 'payments' | 'package_record' | 'catalog_fallback' | 'none';
  matchedPayments: UpgradeMatchedPayment[];
  proration: ProrationDetails;
}

function normalizeUpgradeBasePackageName(name?: string | null): string {
  return String(name || '')
    .replace(/\s*\(\s*\d+\s*\)\s*$/, '')
    .trim()
    .toLowerCase();
}

function isPrimaryCandidatePackage(pkg?: Record<string, any> | null): boolean {
  if (!pkg) return false;
  const h = String(pkg.hierarchy || pkg.hierarchyType || '').toLowerCase();
  if (h === 'primary') return true;
  if (h === 'secondary') return false;
  const cat = String(pkg.category || '').toLowerCase().trim();
  if (cat === 'membership' || cat === 'gym memberships' || cat === 'memberships') return true;
  const pName = normalizeUpgradeBasePackageName(pkg.packageName || pkg.name);
  return (
    (pName.includes('membership') || pName.includes('early bird')) &&
    !pName.includes('pt') &&
    !pName.includes('private')
  );
}

/**
 * Resolves how much a member actually paid for their current package so upgrades
 * show the real payment history & amount paid and can subtract full credit cleanly.
 */
export function resolveUpgradePreviousPaymentSummary(options: {
  clientPackages?: Array<Record<string, any>>;
  clientPackageType?: string;
  clientPayments?: Array<Record<string, any>>;
  systemPackages?: Array<{
    name: string;
    price: number;
    category?: string;
    hierarchy?: string;
    hierarchyType?: string;
  }>;
  upgradeDateStr?: string | Date;
}): UpgradePreviousPaymentSummary {
  const {
    clientPackages = [],
    clientPackageType = '',
    clientPayments = [],
    systemPackages = [],
    upgradeDateStr,
  } = options;

  const pkgs = Array.isArray(clientPackages) ? clientPackages.filter(Boolean) : [];
  const activePkgs = pkgs.filter((p) => p.status === 'Active');
  const activePrimary = activePkgs.find((p) => isPrimaryCandidatePackage(p));
  const mostRecentAny = [...pkgs].sort((a, b) =>
    String(b.endDate || '0000-00-00').localeCompare(String(a.endDate || '0000-00-00'))
  )[0];
  const currentPkg = activePrimary || activePkgs[0] || mostRecentAny || null;

  const rawPkgName = String(currentPkg?.packageName || clientPackageType || '').trim();
  const basePkgName = normalizeUpgradeBasePackageName(rawPkgName);
  const currentSysPkg =
    systemPackages.find((sp) => normalizeUpgradeBasePackageName(sp.name) === basePkgName) || null;
  const currentPackageName = currentSysPkg?.name || rawPkgName.replace(/\s*\(\s*\d+\s*\)\s*$/, '').trim();
  const catalogPrice = roundCurrency(Number(currentSysPkg?.price || 0) || 0);

  const startDate = currentPkg?.startDate ? String(currentPkg.startDate).slice(0, 10) : undefined;
  const endDate = currentPkg?.endDate ? String(currentPkg.endDate).slice(0, 10) : undefined;

  let minPaymentDateStr = '';
  if (startDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
    const startMs = Date.parse(`${startDate}T00:00:00Z`);
    if (Number.isFinite(startMs)) {
      minPaymentDateStr = new Date(startMs - 14 * 86400000).toISOString().slice(0, 10);
    }
  }

  const matchedPayments: UpgradeMatchedPayment[] = [];
  const seenPaymentIds = new Set<string>();
  for (const pay of clientPayments) {
    if (!pay || pay.deleted_at) continue;
    const st = pay.status ? String(pay.status).toLowerCase() : 'paid';
    if (st !== 'paid') continue;

    const pPkg = normalizeUpgradeBasePackageName(pay.packageType);
    const pTransferredFrom = normalizeUpgradeBasePackageName(pay.transferredFromPackageName);
    const matchesName =
      Boolean(basePkgName) &&
      (pPkg === basePkgName ||
        pTransferredFrom === basePkgName ||
        (basePkgName.length >= 4 && (pPkg.includes(basePkgName) || basePkgName.includes(pPkg))));
    if (!matchesName) continue;

    const payYmd = String(pay.date || pay.created_at || '').slice(0, 10);
    if (minPaymentDateStr && /^\d{4}-\d{2}-\d{2}$/.test(payYmd) && payYmd < minPaymentDateStr) {
      continue;
    }

    const collected = getEffectivePaymentCollected(pay);
    if (collected <= 0) continue;

    const payId = String(pay.id || `${payYmd}-${collected}-${matchedPayments.length}`);
    if (seenPaymentIds.has(payId)) continue;
    seenPaymentIds.add(payId);

    matchedPayments.push({
      id: payId,
      date: payYmd || startDate || '',
      method: String(pay.method || 'Cash'),
      amount: roundCurrency(collected),
      packageType: String(pay.packageType || currentPackageName),
      notes: pay.notes ? String(pay.notes) : undefined,
    });
  }

  matchedPayments.sort((a, b) => a.date.localeCompare(b.date));
  const paymentsTotal = roundCurrency(matchedPayments.reduce((sum, p) => sum + p.amount, 0));

  // Fallback sum across split RedGITS/CRM entries of the same cycle
  const sameCyclePkgs = pkgs.filter((p) => {
    const pBase = normalizeUpgradeBasePackageName(p.packageName);
    if (!basePkgName || pBase !== basePkgName) return false;
    if (startDate && p.startDate) {
      return String(p.startDate).slice(0, 10) === startDate;
    }
    return true;
  });

  const sumPaidAmount = roundCurrency(
    sameCyclePkgs.reduce((sum, p) => sum + (Number((p as any).paidAmount || 0) || 0), 0)
  );
  const maxPricePaid = roundCurrency(
    sameCyclePkgs.reduce((mx, p) => {
      const candidate = Math.max(
        Number((p as any).amountPaid || 0) || 0,
        Number((p as any).pricePaid || 0) || 0,
        Number((p as any).amount || 0) || 0,
        Number(p.price || 0) || 0
      );
      return Math.max(mx, candidate);
    }, 0)
  );
  const pkgRecordedPaid = roundCurrency(Math.max(sumPaidAmount, maxPricePaid));

  let actualAmountPaid = 0;
  let paidSource: UpgradePreviousPaymentSummary['paidSource'] = 'none';
  if (paymentsTotal > 0) {
    actualAmountPaid = paymentsTotal;
    paidSource = 'payments';
  } else if (pkgRecordedPaid > 0) {
    actualAmountPaid = pkgRecordedPaid;
    paidSource = 'package_record';
  } else if (catalogPrice > 0) {
    actualAmountPaid = catalogPrice;
    paidSource = 'catalog_fallback';
  }

  const proration = calculateProratedUpgradeCredit(
    actualAmountPaid,
    startDate,
    endDate,
    upgradeDateStr
  );

  return {
    currentPkg,
    currentPackageName,
    startDate,
    endDate,
    catalogPrice,
    actualAmountPaid,
    paidSource,
    matchedPayments,
    proration,
  };
}

/**
 * Resolves the active upgrade credit to subtract from the new package based on staff mode choice.
 */
export function resolveSelectedUpgradeCredit(
  summary: UpgradePreviousPaymentSummary,
  mode: UpgradeCreditMode,
  customCreditStr: string = ''
): number {
  if (mode === 'custom') {
    const trimmed = String(customCreditStr || '').trim();
    if (!trimmed) return 0;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) && parsed >= 0 ? roundCurrency(parsed) : 0;
  }
  if (mode === 'prorated') {
    return summary.proration.isProrated
      ? roundCurrency(summary.proration.proratedCredit)
      : summary.actualAmountPaid;
  }
  return summary.actualAmountPaid;
}
