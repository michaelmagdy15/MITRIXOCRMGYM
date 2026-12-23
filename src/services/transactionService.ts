import { runTransaction, doc, collection, query, where, getDoc, getDocs, setDoc, addDoc } from 'firebase/firestore';
import { pickNextAvailableNumericId } from '../utils/memberIdAllocator';
import { extractLegacyNumericMemberId } from '../utils/memberIdProtection';
import { db, getTenantId, auth } from '../firebase';
import { cleanData } from '../utils';
import { Payment, Package, PaymentTenderLeg } from '../types';
import { buildPaymentTenderPayload } from '../utils/paymentTenders';
import { addAuditLog } from './auditService';
import { buildEntitlementPayload, inferEntitlementType } from './entitlementService';
import { buildPackageSnapshotForClient } from '../utils/packageVersioning';
import { PaymentCategory, resolvePaymentCategory } from '../utils/paymentCategories';
import { toCanonicalBranchId, MemberCategory, normalizeMemberCategory } from '../utils/memberCategories';
import { normalizeBranchName } from '../utils/branchUtils';
import { toValidDate, safeIsoDate, safeAddDays, safeFormatDate } from '../utils/dateUtils';
import {
  normalizeBasePackageName,
  isPrimaryMembershipPackage,
  isSecondaryPackageLike,
  isPackageExpired,
  computeActiveSessionSummary,
  sanitizeMemberCodeValue,
  sanitizeSecondaryBarcodesList,
  extractPreferredLetterCode,
} from '../utils/inzanNote2Helpers';
import { isAcademyOrExemptPackage } from '../utils/membershipRules';
import {
  isPrimaryGymMembershipPackage,
  getUpgradableAccountPrefix,
  hasStalePrefixedFlagOnNumericMember,
  buildGymMemberUpgradeIdentityUpdate,
} from '../utils/inzanPricingEngine';
import { awardSpendLoyaltyForPayment, awardPaidReferralBonus } from './pointsService';
import { fetchAccountingConfig, isPeriodBlockedForStaff } from './accountingService';

/**
 * Session-based, Secondary, PT, SGF, and Academy packages can be purchased
 * multiple times concurrently (e.g. a member buying two 8-session SGF packs
 * in one visit) without expiring the existing active pack.
 */
export function isStackableSessionOrAcademyPackage(pkg?: {
  name?: string;
  packageName?: string;
  sessions?: number | string;
  sessionsTotal?: number | string;
  totalSessions?: number | string;
  category?: string;
  hierarchy?: string;
  hierarchyType?: string;
  type?: string;
} | null): boolean {
  if (!pkg) return false;
  const sessionCount = Number(pkg.sessions ?? pkg.sessionsTotal ?? pkg.totalSessions ?? 0);
  if (Number.isFinite(sessionCount) && sessionCount > 0) return true;
  if (pkg.hierarchy === 'Secondary' || pkg.hierarchyType === 'Secondary') return true;
  if (pkg.type === 'Private') return true;
  if (isAcademyOrExemptPackage(pkg)) return true;
  const cat = String(pkg.category || '').toLowerCase().trim();
  if (
    cat === 'sgf' ||
    cat === 'sgf academy' ||
    cat === 'personal training' ||
    cat === 'personal training (pt)' ||
    cat === 'classes' ||
    cat === 'gymnastics' ||
    cat === 'mma' ||
    cat === 'nutrition' ||
    cat === 'physiotherapy'
  ) {
    return true;
  }
  const name = String(pkg.packageName || pkg.name || '').toLowerCase();
  return /\b(sgf|academy|mma|gymnastic|pt|private|session|sessions|partner)\b/.test(name);
}

export function resolveClientPackagesForPurchase(options: {
  clientPackages: any[];
  packageType: string;
  systemPackage?: Package | null;
  effectiveCategory: string;
  resolvedStartDateIso: string;
  todayDayStr: string;
  todayStartMs: number;
  isRenewal?: boolean;
  isUpgradePayment?: boolean;
  previousPackageName?: string;
  nowIso: string;
  auditCreatedBy: string;
  auditCreatedByName: string;
}): {
  updatedPkgs: any[];
  newPkgIsPrimary: boolean;
  newPkgIsStackable: boolean;
  shouldQueueNewPackage: boolean;
} {
  const {
    clientPackages,
    packageType,
    systemPackage,
    effectiveCategory,
    resolvedStartDateIso,
    todayDayStr,
    todayStartMs,
    isRenewal,
    isUpgradePayment,
    previousPackageName,
    nowIso,
    auditCreatedBy,
    auditCreatedByName,
  } = options;

  const newPkgIsPrimary = isPrimaryMembershipPackage(
    {
      packageName: packageType,
      hierarchy: systemPackage?.hierarchy,
      type: systemPackage?.type,
    },
    systemPackage?.category || effectiveCategory,
    systemPackage?.hierarchy
  );

  const newPkgIsStackable = isStackableSessionOrAcademyPackage({
    name: packageType,
    packageName: packageType,
    sessions: systemPackage?.sessions,
    category: systemPackage?.category || effectiveCategory,
    hierarchy: systemPackage?.hierarchy,
    type: systemPackage?.type,
  });

  const newBaseName = normalizeBasePackageName(packageType);
  const resolvedStartDay = resolvedStartDateIso.slice(0, 10);
  let hasOtherCurrentPrimary = false;

  const updatedPkgs = (clientPackages || []).map((p: any) => {
    const basePkg = {
      ...p,
      createdAt: p.createdAt || nowIso,
      createdBy: p.createdBy || auditCreatedBy,
      createdByName: p.createdByName || auditCreatedByName,
    };
    if (p.status !== 'Active') return basePkg;

    const pIsPrimary = isPrimaryMembershipPackage(p);
    const pEndDt = p.endDate ? toValidDate(p.endDate) : null;
    if (pEndDt && pEndDt.getTime() < todayStartMs) {
      return { ...basePkg, status: 'Expired' };
    }

    const sameNormalizedBase =
      newBaseName && normalizeBasePackageName(p.packageName || p.name) === newBaseName;
    const isQueuedFutureStart = resolvedStartDay > todayDayStr;

    const pTotalSessions = Number(p.totalSessions ?? p.sessionsTotal ?? 0);
    const pRemSessions = Number(p.sessionsRemaining ?? pTotalSessions);
    const pHasRemainingSessions = pTotalSessions > 0 && pRemSessions > 0;
    const preserveStackablePack =
      newPkgIsStackable && (pHasRemainingSessions || isStackableSessionOrAcademyPackage(p));

    if (isRenewal && sameNormalizedBase) {
      if (preserveStackablePack || isQueuedFutureStart) {
        return basePkg;
      }
      return { ...basePkg, status: 'Expired' };
    }

    if (
      isUpgradePayment &&
      previousPackageName &&
      (p.packageName === previousPackageName ||
        normalizeBasePackageName(p.packageName || p.name) ===
          normalizeBasePackageName(previousPackageName))
    ) {
      return {
        ...basePkg,
        status: 'Expired',
        upgradedTo: packageType,
        upgradedAt: nowIso,
        upgradeNote: `Upgraded to ${packageType}`,
      };
    }

    if (newPkgIsPrimary && pIsPrimary && sameNormalizedBase) {
      if (preserveStackablePack) {
        return basePkg;
      }
      if (isQueuedFutureStart) {
        hasOtherCurrentPrimary = true;
        return basePkg;
      }
      return { ...basePkg, status: 'Expired' };
    }

    if (newPkgIsPrimary && !newPkgIsStackable && pIsPrimary && isQueuedFutureStart) {
      hasOtherCurrentPrimary = true;
    }

    return basePkg;
  });

  const shouldQueueNewPackage =
    newPkgIsPrimary && !newPkgIsStackable && hasOtherCurrentPrimary && resolvedStartDay > todayDayStr;

  return {
    updatedPkgs,
    newPkgIsPrimary,
    newPkgIsStackable,
    shouldQueueNewPackage,
  };
}

/**
 * Merges a newly purchased same-day active session/PT/SGF package into an existing identical
 * active stackable pack (summing sessionsTotal, sessionsRemaining, and payment totals) rather than
 * hiding/splitting identical same-day purchases. Distinct start/end dates stay separate package entries.
 */
export function mergeOrAppendPurchasedPackage(
  updatedPkgs: any[],
  newClientPackage: any,
  options: {
    isStackablePurchase: boolean;
    isUpgradePayment?: boolean;
    paymentId?: string;
    nowIso?: string;
  }
): { nextPackages: any[]; wasStackedIntoExisting: boolean } {
  const { isStackablePurchase, isUpgradePayment, paymentId, nowIso } = options;
  const newSessions = Number(newClientPackage?.sessionsTotal ?? newClientPackage?.totalSessions ?? 0);
  const canStackIntoExisting =
    isStackablePurchase &&
    !isUpgradePayment &&
    String(newClientPackage?.status || '').trim().toLowerCase() === 'active' &&
    !newClientPackage?.isComplimentary &&
    Number.isFinite(newSessions) &&
    newSessions > 0;

  if (!canStackIntoExisting) {
    return { nextPackages: [...updatedPkgs, newClientPackage], wasStackedIntoExisting: false };
  }

  const newBaseName = normalizeBasePackageName(newClientPackage.packageName || newClientPackage.name);
  const newStartDay = String(newClientPackage.startDate || '').slice(0, 10);
  const newEndDay = String(newClientPackage.endDate || '').slice(0, 10);

  const matchIdx = updatedPkgs.findIndex((p: any) => {
    if (!p || String(p.status || '').trim().toLowerCase() !== 'active') return false;
    if (isPackageExpired(p)) return false;
    if (p.isComplimentary || String(p.category || '').trim().toLowerCase() === 'complimentary') return false;
    const pBaseName = normalizeBasePackageName(p.packageName || p.name);
    if (!pBaseName || pBaseName !== newBaseName) return false;
    const pStartDay = String(p.startDate || '').slice(0, 10);
    const pEndDay = String(p.endDate || '').slice(0, 10);
    if (pStartDay !== newStartDay || pEndDay !== newEndDay) return false;
    const pTotal = Number(p.totalSessions ?? p.sessionsTotal ?? 0);
    return Number.isFinite(pTotal) && pTotal > 0;
  });

  if (matchIdx === -1) {
    return { nextPackages: [...updatedPkgs, newClientPackage], wasStackedIntoExisting: false };
  }

  const existing = updatedPkgs[matchIdx];
  const prevTotal = Number(existing.totalSessions ?? existing.sessionsTotal ?? 0);
  const prevRem = Number(existing.sessionsRemaining ?? prevTotal);
  const safePrevRem = Number.isFinite(prevRem) ? prevRem : prevTotal;
  const prevAmount = Number(existing.amount ?? existing.pricePaid ?? 0);
  const prevPaid = Number(existing.amountPaid ?? existing.paidAmount ?? 0);
  const prevRemBal = Number(existing.remainingBalance ?? 0);
  const nextRemBal = prevRemBal + Number(newClientPackage.remainingBalance || 0);
  const existingHistory = Array.isArray(existing.stackedPurchases)
    ? existing.stackedPurchases
    : [
        {
          id: existing.id,
          sessions: prevTotal,
          amount: Number.isFinite(prevAmount) ? prevAmount : 0,
          amountPaid: Number.isFinite(prevPaid) ? prevPaid : 0,
          createdAt: existing.createdAt,
        },
      ];

  const mergedPkg = {
    ...existing,
    sessionsTotal: prevTotal + newSessions,
    totalSessions: prevTotal + newSessions,
    sessionsRemaining: safePrevRem + newSessions,
    amount: (Number.isFinite(prevAmount) ? prevAmount : 0) + Number(newClientPackage.amount || 0),
    amountPaid: (Number.isFinite(prevPaid) ? prevPaid : 0) + Number(newClientPackage.amountPaid || 0),
    remainingBalance: nextRemBal,
    isPartial: nextRemBal > 0,
    stackCount: Number(existing.stackCount || 1) + 1,
    stackedPurchases: [
      ...existingHistory,
      {
        id: newClientPackage.id,
        paymentId: paymentId || undefined,
        sessions: newSessions,
        amount: Number(newClientPackage.amount || 0),
        amountPaid: Number(newClientPackage.amountPaid || 0),
        createdAt: nowIso || newClientPackage.createdAt,
      },
    ],
    ...(newClientPackage.trainerName ? { trainerName: newClientPackage.trainerName } : {}),
    ...(newClientPackage.coachName ? { coachName: newClientPackage.coachName } : {}),
    ...(newClientPackage.coachId ? { coachId: newClientPackage.coachId } : {}),
    lastModifiedAt: nowIso || new Date().toISOString(),
  };

  const nextPackages = [...updatedPkgs];
  nextPackages[matchIdx] = mergedPkg;
  return { nextPackages, wasStackedIntoExisting: true };
}

function resolveTransactionDateIso(rawDate: any): string {
  if (typeof rawDate === 'string') {
    const trimmed = rawDate.trim();
    const todayLocal = new Date().toLocaleDateString('en-CA');
    // Preserve exact current wall-clock time when the selected date is today (avoid UTC midnight shift)
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      if (trimmed === todayLocal) return new Date().toISOString();
      const dt = toValidDate(`${trimmed}T12:00:00`);
      if (dt) return dt.toISOString();
    }
    const parsed = toValidDate(trimmed);
    if (parsed) {
      // If a date-picker ISO fell on local midnight for today, replace with exact current timestamp
      const parsedLocalDay = parsed.toLocaleDateString('en-CA');
      if (
        parsedLocalDay === todayLocal &&
        parsed.getHours() === 0 &&
        parsed.getMinutes() === 0 &&
        parsed.getSeconds() === 0
      ) {
        return new Date().toISOString();
      }
      return parsed.toISOString();
    }
  }
  return safeIsoDate(rawDate, true);
}

/**
 * Transaction Service: Handles member package upgrades and payments
 *
 * UPGRADE FLOW (Option A - Preferred):
 * 1. Member upgrade initiated from Members tab (Clients.tsx) or Payments tab (Payments.tsx)
 * 2. Calls processPaymentTransaction with isUpgradePayment: true
 * 3. Finds and updates previous active package payments to the new package category & name
 * 4. Expires only the previous active package and creates new active package
 * 5. Uses runTransaction for read-write isolation to prevent concurrent update conflicts (race conditions)
 *
 * MANUAL PAYMENT FLOW:
 * 1. Payment manually added from Payments tab (Payments.tsx)
 * 2. Calls processPaymentTransaction with isUpgradePayment: false (default)
 * 3. Validates that no active package exists for the same type (prevents duplicates)
 * 4. If validation fails, throws error - user must upgrade from Members tab or expire existing package
 */

export interface PaymentTransactionParams {
  clientId: string;
  clientName: string;
  clientBranch?: string;
  branch?: string;
  branchId?: string;
  clientStatus?: string;
  clientPackages?: any[];

  amount: number;
  /** Original catalogue/gross amount before discount (for audit/receipts). */
  originalAmount?: number;
  method: Payment['method'];
  instapayRef?: string;

  packageType: string;
  packageCategory: PaymentCategory;
  coachId?: string;
  coachName?: string;
  instructorName?: string;
  academyScope?: string;
  duplicateOverrideReason?: string;
  duplicateOverrideNote?: string;
  notes?: string;
  receiptSerial?: string;

  sales_rep_id: string;
  salesName: string;
  recordedBy: string;
  recordedByName: string; // for the comment author

  paymentDate: string; // ISO
  startDate: string; // ISO
  endDate?: string; // ISO

  amount_paid?: number; // Actual amount collected, defaults to amount if full

  discountType?: 'percentage' | 'amount';
  discountValue?: number;
  discountedAmount?: number;

  isMemberOnHold?: boolean;
  isUpgradePayment?: boolean; // True when payment is from Members tab upgrade (not manual Payments entry)
  upgradeCredit?: number; // Credit carried over from the previous package during upgrade
  isRenewal?: boolean; // True when payment is renewing an existing package
  isGuest?: boolean; // True when payment is for a drop-in / walk-in guest without a member profile
  systemPackage?: Package; // The matched package configuration, if any
  previousPackageName?: string;
  corporateProofUrl?: string;
  discountReason?: string;
  discountReasonText?: string;
  discountExplanation?: string;
  corporateCompanyId?: string;
  corporateCompanyName?: string;
  paymentStatus?: 'paid' | 'pending' | 'failed';
  isComplimentary?: boolean;
  installments?: any[];
  secondaryMethod?: Payment['method'];
  primaryTenderAmount?: number;
  secondaryTenderAmount?: number;
  paymentTenders?: PaymentTenderLeg[];
  /** Idempotency key. If a payment already exists with this key, the transaction is skipped. */
  operationId?: string;
  discountApprovalStatus?: Payment['discountApprovalStatus'];
  discountApprovedBy?: string;
  discountApprovedByName?: string;
  discountApprovedAt?: string;
  isFinanceOrGmActor?: boolean;
}

export interface ResolvedCoachAssignment {
  coachUserId?: string;
  coachDocId?: string;
  coachCustomId?: string;
  coachName: string;
  effectiveCoachId: string;
}

export async function resolveCoachAssignmentInfo(
  coachNameInput?: string,
  coachIdInput?: string
): Promise<ResolvedCoachAssignment | null> {
  const cleanName = (coachNameInput || '').trim();
  const cleanId = (coachIdInput || '').trim();
  if ((!cleanName || cleanName.toLowerCase() === 'unassigned') && (!cleanId || cleanId.toLowerCase() === 'unassigned')) {
    return null;
  }

  let coachUserId: string | undefined;
  let coachDocId: string | undefined;
  let coachCustomId: string | undefined;
  let resolvedName = cleanName && cleanName.toLowerCase() !== 'unassigned' ? cleanName : '';

  try {
    const [coachesSnap, usersSnap] = await Promise.all([
      getDocs(collection(db, 'coaches')),
      getDocs(query(collection(db, 'users'), where('role', 'in', ['coach', 'trainer', 'fitness_manager']))),
    ]);

    const nameLower = resolvedName.toLowerCase();

    for (const d of coachesSnap.docs) {
      const data = d.data() as any;
      const cName = String(data.name || '').trim();
      const matchesId = cleanId && (d.id === cleanId || data.userId === cleanId || data.coachId === cleanId);
      const matchesName = nameLower && cName.toLowerCase() === nameLower;
      if (matchesId || matchesName) {
        coachDocId = d.id;
        if (data.userId) coachUserId = data.userId;
        if (data.coachId) coachCustomId = data.coachId;
        if (cName && !resolvedName) resolvedName = cName;
        break;
      }
    }

    for (const d of usersSnap.docs) {
      const data = d.data() as any;
      const uId = String(data.id || d.id).trim();
      const uName = String(data.name || data.email || '').trim();
      const matchesId =
        (cleanId && (uId === cleanId || d.id === cleanId || data.coachId === cleanId)) ||
        (coachUserId && (uId === coachUserId || d.id === coachUserId));
      const matchesName = (resolvedName && uName.toLowerCase() === resolvedName.toLowerCase()) || (nameLower && uName.toLowerCase() === nameLower);
      if (matchesId || matchesName) {
        coachUserId = uId || d.id;
        if (data.coachId && !coachCustomId) coachCustomId = data.coachId;
        if (uName && !resolvedName) resolvedName = uName;
        break;
      }
    }
  } catch (err) {
    console.warn('[resolveCoachAssignmentInfo] Could not query coaches/users for coach resolution:', err);
  }

  if (!resolvedName && cleanId) {
    resolvedName = cleanId;
  }
  if (!resolvedName) return null;

  const effectiveCoachId = coachUserId || coachDocId || (cleanId && cleanId.toLowerCase() !== 'unassigned' ? cleanId : resolvedName);
  return {
    coachUserId,
    coachDocId,
    coachCustomId,
    coachName: resolvedName,
    effectiveCoachId,
  };
}

export async function notifyCoachClientAssigned(params: {
  coachId?: string;
  coachUserId?: string;
  coachDocId?: string;
  coachCustomId?: string;
  coachName: string;
  clientId: string;
  clientName: string;
  memberId?: string;
  packageName?: string;
  sessionsTotal?: number | string;
  branch?: string;
  assignedBy?: string;
}): Promise<void> {
  if (!params.coachName || params.coachName.toLowerCase() === 'unassigned') return;
  const nowIso = new Date().toISOString();
  const recipientUid = params.coachUserId || params.coachId || params.coachDocId || '';
  const pkgLabel = params.packageName || 'Personal Training Package';
  const sessionsSuffix =
    params.sessionsTotal !== undefined && params.sessionsTotal !== '' && params.sessionsTotal !== 0
      ? ` (${params.sessionsTotal} sessions)`
      : '';
  const title = `🏋️ New PT Client Assigned: ${params.clientName}`;
  const body = `${params.clientName}${params.memberId ? ` (#${params.memberId})` : ''} has been assigned to you for "${pkgLabel}"${sessionsSuffix}${params.assignedBy ? ` by ${params.assignedBy}` : ''}.`;

  try {
    await addDoc(
      collection(db, 'notifications'),
      cleanData({
        type: 'coach_client_assigned',
        recipientUid,
        recipientId: recipientUid,
        coachId: recipientUid || params.coachDocId || params.coachName,
        coachDocId: params.coachDocId || undefined,
        coachCustomId: params.coachCustomId || undefined,
        coachName: params.coachName,
        clientId: params.clientId,
        clientName: params.clientName,
        memberId: params.memberId || undefined,
        packageName: pkgLabel,
        sessionsTotal: params.sessionsTotal,
        branch: params.branch || undefined,
        title,
        body,
        description: body,
        message: body,
        read: false,
        assignedBy: params.assignedBy || 'Staff',
        createdAt: nowIso,
        tenantId: getTenantId(),
      })
    );
  } catch (err) {
    console.warn('[notifyCoachClientAssigned] Failed to write coach notification document:', err);
  }

  if (
    recipientUid &&
    import.meta.env.VITE_DB_BACKEND !== 'd1' &&
    typeof window !== 'undefined' &&
    'fetch' in window
  ) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 3000) : null;
    try {
      const idToken = await auth.currentUser?.getIdToken().catch(() => null);
      await fetch('/api/proxy-push', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
        },
        body: JSON.stringify({
          userId: recipientUid,
          title,
          body,
          data: {
            type: 'coach_client_assigned',
            clientId: params.clientId,
            clientName: params.clientName,
            packageName: pkgLabel,
          },
        }),
        ...(controller ? { signal: controller.signal } : {}),
      }).catch(() => {});
    } catch {} finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  }
}

export const processPaymentTransaction = async (params: PaymentTransactionParams): Promise<void> => {
  const isComplimentaryZero = Boolean(
    params.isComplimentary ||
      (params.discountType === 'percentage' && Number(params.discountValue) >= 100) ||
      Number(params.amount) <= 0
  );
  const effectiveAmount = isComplimentaryZero ? 0 : params.amount;
  const rawPaid = params.amount_paid !== undefined ? params.amount_paid : effectiveAmount;
  const actualAmountPaid = isComplimentaryZero ? 0 : rawPaid;
  const effectiveDiscountedAmount = isComplimentaryZero ? 0 : params.discountedAmount;
  const nowIssueIso = new Date().toISOString();

  // Enforce accounting period lock & month-end grace window
  try {
    const cfg = await fetchAccountingConfig();
    const lockCheck = isPeriodBlockedForStaff(params.paymentDate, cfg, {
      userId: params.recordedBy,
      branch: params.branch || params.clientBranch,
      isFinanceOrGm: params.isFinanceOrGmActor,
    });
    if (lockCheck.blocked) {
      throw new Error(lockCheck.reason || `Accounting period is locked through ${cfg.lockedThroughDate}.`);
    }
  } catch (lockErr: any) {
    if (lockErr?.message && (lockErr.message.includes('locked') || lockErr.message.includes('grace'))) {
      throw lockErr;
    }
  }

  const hasDiscountApplied = Boolean(
    isComplimentaryZero ||
      Number(params.discountValue || 0) > 0 ||
      (params.originalAmount && Number(effectiveAmount) < Number(params.originalAmount) - 0.5)
  );
  const resolvedDiscountApprovalStatus: Payment['discountApprovalStatus'] =
    params.discountApprovalStatus ||
    (!hasDiscountApplied ? 'not_required' : params.isFinanceOrGmActor ? 'approved' : 'pending_gm');

  const isGuestClient = params.isGuest || !params.clientId || params.clientId === 'WALK-IN-GUEST' || params.clientId === 'GUEST' || params.clientId === 'GUEST-LEAD';

  // Fuzzy duplicate guard for non-guest payments without an explicit operationId.
  // Catches accidental double-submits within a short window without requiring UI wiring.
  if (!params.operationId && !isGuestClient) {
    const cutoff = new Date(Date.now() - 3000).toISOString();
    const dupQuery = query(
      collection(db, 'payments'),
      where('clientId', '==', params.clientId),
      where('created_at', '>=', cutoff)
    );
    const dupSnap = await getDocs(dupQuery);
    for (const d of dupSnap.docs) {
      const p = d.data() as Payment;
      if (
        p.packageType === params.packageType &&
        p.amount === params.amount &&
        p.amount_paid === actualAmountPaid &&
        p.recordedBy === params.recordedBy
      ) {
        console.warn(`[processPaymentTransaction] Recent duplicate payment detected within 3s window; skipping. Existing payment: ${p.id}`);
        return;
      }
    }
  }

  const rawBranch = params.branch || params.clientBranch || '';
  const effectiveBranch = normalizeBranchName(rawBranch);
  const effectiveBranchId = params.branchId || toCanonicalBranchId(effectiveBranch) || undefined;
  const effectiveCategory = params.packageCategory || resolvePaymentCategory(params.packageType);
  const isPrimaryGymMembershipBuy = isPrimaryGymMembershipPackage(
    params.systemPackage,
    params.packageType,
    effectiveCategory
  );
  const lockRef = params.operationId ? doc(db, 'operationLocks', params.operationId) : null;
  const resolvedCoachInfo = await resolveCoachAssignmentInfo(params.coachName, params.coachId);
  let resolvedClientMemberId = '';

  if (isGuestClient) {
    const paymentRef = doc(collection(db, 'payments'));
    const clientNameVal = params.clientName || 'Walk-in Guest';
    const remainingBalance = Math.max(0, effectiveAmount - actualAmountPaid);
    const paymentData: Partial<Payment> = {
      id: paymentRef.id,
      clientId: params.clientId || 'WALK-IN-GUEST',
      client_name: clientNameVal,
      clientName: clientNameVal,
      guestName: clientNameVal,
      amount: effectiveAmount,
      originalAmount: params.originalAmount,
      amount_paid: actualAmountPaid,
      remainingBalance,
      isPartialPayment: remainingBalance > 0,
      isComplimentary: isComplimentaryZero,
      status: params.paymentStatus || 'paid',
      method: params.method,
      date: resolveTransactionDateIso(params.paymentDate),
      issueDate: nowIssueIso,
      instapayRef: params.instapayRef,
      packageType: params.packageType,
      package_category_type: effectiveCategory,
      coachName: resolvedCoachInfo?.coachName || (params.coachName && params.coachName !== 'unassigned' ? params.coachName : undefined),
      coachId: resolvedCoachInfo?.effectiveCoachId || (params.coachId && params.coachId !== 'unassigned' ? params.coachId : undefined),
      ...(params.instructorName ? { instructorName: params.instructorName } : {}),
      ...(params.academyScope ? { academyScope: params.academyScope } : {}),
      ...(params.duplicateOverrideReason ? { duplicateOverrideReason: params.duplicateOverrideReason } : {}),
      ...(params.duplicateOverrideNote ? { duplicateOverrideNote: params.duplicateOverrideNote } : {}),
      notes: params.notes,
      receiptSerial: params.receiptSerial || undefined,
      recordedBy: params.recordedBy,
      recordedByName: params.recordedByName || params.salesName || 'Staff',
      salesName: params.salesName,
      sales_rep_id: params.sales_rep_id,
      branch: effectiveBranch || undefined,
      branchId: effectiveBranchId,
      clientBranch: effectiveBranch || undefined,
      discountType: params.discountType,
      discountValue: params.discountValue,
      discountedAmount: effectiveDiscountedAmount,
      discountApprovalStatus: resolvedDiscountApprovalStatus,
      discountApprovedBy: resolvedDiscountApprovalStatus === 'approved' ? (params.discountApprovedBy || params.recordedBy) : undefined,
      discountApprovedByName: resolvedDiscountApprovalStatus === 'approved' ? (params.discountApprovedByName || params.recordedByName) : undefined,
      discountApprovedAt: resolvedDiscountApprovalStatus === 'approved' ? (params.discountApprovedAt || nowIssueIso) : undefined,
      corporateProofUrl: params.corporateProofUrl || undefined,
      discountReason: params.discountReason || undefined,
      discountReasonText: params.discountReasonText || undefined,
      isUpgradePayment: false,
      isOnHold: params.isMemberOnHold || false,
      holdReason: params.isMemberOnHold ? (params.notes || 'Placed on hold at payment checkout') : undefined,
      holdDate: params.isMemberOnHold ? nowIssueIso : undefined,
      heldBy: params.isMemberOnHold ? params.recordedBy : undefined,
      operationId: params.operationId,
      created_at: nowIssueIso,
      deleted_at: null
    } as any;

    if (lockRef) {
      await runTransaction(db, async (txn) => {
        const lockSnap = await txn.get(lockRef);
        if (lockSnap.exists()) {
          console.warn(`[processPaymentTransaction] Duplicate guest operationId ${params.operationId}; skipping.`);
          return;
        }
        txn.set(lockRef, {
          operationId: params.operationId,
          clientId: params.clientId || 'WALK-IN-GUEST',
          status: 'COMMITTED',
          createdAt: new Date().toISOString()
        });
        txn.set(paymentRef, cleanData(paymentData));
      });
    } else {
      await setDoc(paymentRef, cleanData(paymentData), { merge: true });
    }
    return;
  }

  const clientRef = doc(db, 'clients', params.clientId);

  // 1. Fetch payments candidates for transfer before transaction (queries not allowed inside runTransaction gets)
  let paymentsToUpdateRefs: { ref: any; data: any }[] = [];
  let transferredPaymentsCount = 0;

  // Only transfer payments when upgrading to a different package type, not when renewing
  if (params.isUpgradePayment && !params.isRenewal && params.previousPackageName && params.previousPackageName !== params.packageType) {
    const paymentsRef = collection(db, 'payments');
    const q = query(
      paymentsRef,
      where('clientId', '==', params.clientId),
      where('packageType', '==', params.previousPackageName)
    );

    try {
      const querySnapshot = await getDocs(q);
      paymentsToUpdateRefs = querySnapshot.docs.map(docSnap => ({
        ref: docSnap.ref,
        data: docSnap.data()
      }));
    } catch (err) {
      console.error("Error querying previous payments for upgrade:", err);
    }
  }

  // 1b. Pre-probe next sequential Member ID when converting a Lead, upgrading Q/O/C -> Gym Member,
  // or when clientStatus is unknown.
  let probedNextMemberId: number | null = null;
  if (
    (!params.clientStatus || params.clientStatus === 'Lead' || isPrimaryGymMembershipBuy) &&
    params.paymentStatus !== 'pending' &&
    params.paymentStatus !== 'failed'
  ) {
    try {
      const preClientSnap = await getDoc(clientRef);
      if (preClientSnap.exists()) {
        const preData = preClientSnap.data() || {};
        const preExistingMemberId = sanitizeMemberCodeValue(preData.memberId);
        const preLetterCode = extractPreferredLetterCode([
          preData.memberId,
          preData.barcode,
          preData.secondaryBarcodes,
        ]);
        const preLeadId = sanitizeMemberCodeValue(preData.leadId || preData.redgitsId);
        const preLegacyNumericId = extractLegacyNumericMemberId({ id: params.clientId, ...preData });
        const preUpgradablePrefix = isPrimaryGymMembershipBuy ? getUpgradableAccountPrefix(preData) : null;
        const preNeedsNewId =
          Boolean(preUpgradablePrefix) ||
          (!preLetterCode &&
            !preLegacyNumericId &&
            (preData.status === 'Lead' ||
              !preExistingMemberId ||
              (preLeadId !== '' && preExistingMemberId === preLeadId)));

        if (preNeedsNewId) {
          const preCounterSnap = await getDoc(doc(db, 'counters', 'clients'));
          const baseLastId = preCounterSnap.exists() ? Number(preCounterSnap.data()?.lastId || 111) : 111;
          let cursor = Math.max(Number.isFinite(baseLastId) ? Math.floor(baseLastId) : 111, 111);
          probedNextMemberId = cursor + 1;

          for (let b = 0; b < 50; b++) {
            const batch = Array.from({ length: 10 }, (_, idx) => String(cursor + 1 + idx));
            const existingSnap = await getDocs(
              query(collection(db, 'clients'), where('memberId', 'in', batch))
            );
            const occupied = new Set<string>(
              existingSnap.docs.map((d) => String(d.data()?.memberId || '').trim()).filter(Boolean)
            );
            const nextFree = pickNextAvailableNumericId(cursor, occupied, 112);
            if (nextFree <= cursor + 10) {
              probedNextMemberId = nextFree;
              break;
            }
            cursor += 10;
            probedNextMemberId = cursor + 1;
          }
        }
      }
    } catch (probeErr) {
      console.warn('[processPaymentTransaction] Pre-probe next memberId failed, using counter fallback:', probeErr);
    }
  }

  // 2. Run Firestore transaction for write atomicity and read consistency
  const isInzanTenant = getTenantId() === 'inzanathletics';
  let createdPaymentId = '';
  let capturedReferredBy = '';
  let capturedReferredById = '';
  let capturedPendingOrFailed = false;

  await runTransaction(db, async (transaction) => {
    const isPrimaryWallet = params.method === 'Wallet Balance';
    const isSecondaryWallet = params.secondaryMethod === 'Wallet Balance';
    const explicitLegs =
      Array.isArray(params.paymentTenders) && params.paymentTenders.length > 0
        ? params.paymentTenders
        : params.secondaryMethod && Number(params.secondaryTenderAmount) > 0
          ? [
              {
                method: params.method,
                amount: Number(params.primaryTenderAmount ?? Math.max(0, actualAmountPaid - Number(params.secondaryTenderAmount))),
                instapayRef: params.method === 'Instapay' ? params.instapayRef : undefined,
              },
              {
                method: params.secondaryMethod,
                amount: Number(params.secondaryTenderAmount),
                instapayRef: params.secondaryMethod === 'Instapay' ? params.instapayRef : undefined,
              },
            ]
          : undefined;
    const tenderPayload = buildPaymentTenderPayload(
      explicitLegs,
      params.method,
      actualAmountPaid,
      params.instapayRef
    );
    const walletDeductionEGP = explicitLegs
      ? explicitLegs
          .filter((l) => l.method === 'Wallet Balance')
          .reduce((sum, l) => sum + Math.max(0, Number(l.amount) || 0), 0)
      : (isPrimaryWallet ? (params.primaryTenderAmount !== undefined ? Number(params.primaryTenderAmount) : actualAmountPaid) : 0) +
        (isSecondaryWallet ? Number(params.secondaryTenderAmount || 0) : 0);
    const nonWalletCashCollected = Math.max(0, actualAmountPaid - walletDeductionEGP);
    const pointsEarned = isInzanTenant ? 0 : Math.floor(nonWalletCashCollected / 100);
    const walletRef = doc(db, 'pointsWallets', params.clientId);
    const memberCounterRef = doc(db, 'counters', 'clients');
    const shouldPreFetchCounter =
      (!params.clientStatus || params.clientStatus === 'Lead' || isPrimaryGymMembershipBuy) &&
      params.paymentStatus !== 'pending' &&
      params.paymentStatus !== 'failed';

    // Parallelize independent transaction reads so checkout completes in a single round trip
    const [lockSnap, clientSnap, walletSnap, preFetchedCounterSnap] = await Promise.all([
      lockRef ? transaction.get(lockRef) : Promise.resolve(null),
      transaction.get(clientRef),
      pointsEarned > 0 || walletDeductionEGP > 0 ? transaction.get(walletRef) : Promise.resolve(null),
      shouldPreFetchCounter ? transaction.get(memberCounterRef).catch(() => null) : Promise.resolve(null),
    ]);

    // 0. Concurrency lock check: ensure this operation has not already been processed
    if (lockSnap?.exists()) {
      console.warn(`[processPaymentTransaction] Operation lock ${params.operationId} already held; skipping duplicate submission.`);
      return;
    }

    if (!clientSnap.exists()) {
      throw new Error("Client document not found.");
    }
    const clientData = clientSnap.data();
    const clientPackages = clientData.packages || [];
    const legacyStartDate = clientData.startDate || params.startDate;

    if (walletDeductionEGP > 0 && params.paymentStatus !== 'pending' && params.paymentStatus !== 'failed') {
      const currentWalletCash = walletSnap?.exists?.() ? Number(walletSnap.data()?.cashBalance || 0) : Number(clientData.walletBalance || 0);
      if (currentWalletCash < walletDeductionEGP) {
        throw new Error(
          `Insufficient Wallet Cash Balance. Available: ${currentWalletCash.toLocaleString()} EGP, Required: ${walletDeductionEGP.toLocaleString()} EGP`
        );
      }
    }

    const existingMemberId = sanitizeMemberCodeValue(clientData.memberId);
    const existingLetterCode = extractPreferredLetterCode([
      clientData.memberId,
      clientData.barcode,
      clientData.secondaryBarcodes,
    ]);
    const existingLeadId = sanitizeMemberCodeValue(clientData.leadId || clientData.redgitsId);
    const existingLegacyNumericId = extractLegacyNumericMemberId({ id: params.clientId, ...clientData });
    const upgradablePrefix = isPrimaryGymMembershipBuy ? getUpgradableAccountPrefix(clientData) : null;
    const isUpgradingPrefixedToGymMember = Boolean(upgradablePrefix);
    const needsNewMemberId =
      isUpgradingPrefixedToGymMember ||
      (!existingLetterCode &&
        !existingLegacyNumericId &&
        (clientData.status === 'Lead' ||
          !existingMemberId ||
          (existingLeadId !== '' && existingMemberId === existingLeadId)));
    let memberCounterSnap: any = preFetchedCounterSnap;
    if (!memberCounterSnap && needsNewMemberId && params.paymentStatus !== 'pending' && params.paymentStatus !== 'failed') {
      try {
        memberCounterSnap = await transaction.get(memberCounterRef);
      } catch {}
    }

    const isStackablePurchase = isStackableSessionOrAcademyPackage({
      name: params.packageType,
      packageName: params.packageType,
      sessions: params.systemPackage?.sessions,
      category: params.systemPackage?.category || effectiveCategory,
      hierarchy: params.systemPackage?.hierarchy,
      type: params.systemPackage?.type,
    });

    // A. Validation: Prevent duplicate active time-based Primary packages if not upgrading/renewing.
    // Stackable session / SGF / Academy / PT packages may be purchased multiple times concurrently.
    if (!params.isUpgradePayment && !params.isRenewal && !isStackablePurchase) {
      const existingActivePackage = clientPackages.find((p: any) => p.status === 'Active' && p.packageName === params.packageType);
      if (existingActivePackage) {
        throw new Error(`Member already has an active "${params.packageType}" package. Choose Renew to renew this package, or expire the existing package first.`);
      }
    }

    // B. If upgrading, find and transfer the payments of the previous active package to the new package type and category
    if (params.isUpgradePayment && !params.isRenewal && params.previousPackageName && params.previousPackageName !== params.packageType) {
      const prevActive = clientPackages.find(
        (p: any) => p.status === 'Active' && p.packageName === params.previousPackageName
      );
      const targetPackage = prevActive || clientPackages.find((p: any) => p.packageName === params.previousPackageName);
      const packageStartDateStr = targetPackage?.startDate || legacyStartDate;
      const packageStart = packageStartDateStr ? toValidDate(packageStartDateStr) : null;

      const filteredPayments = paymentsToUpdateRefs.filter(p => {
        const data = p.data;
        // Skip soft-deleted payments
        if (data.deleted_at !== null && data.deleted_at !== undefined) return false;

        // Filter payments belonging to the active package (on/after start date minus 10 days buffer)
        if (packageStart) {
          const paymentDate = toValidDate(data.date);
          if (!paymentDate) return false;
          const bufferTime = packageStart.getTime() - 10 * 24 * 60 * 60 * 1000;
          return paymentDate.getTime() >= bufferTime;
        }
        return true;
      });

      filteredPayments.forEach(p => {
        transaction.update(p.ref, {
          packageType: params.packageType,
          package_category_type: params.packageCategory,
          wasTransferredDueToUpgrade: true,
          transferredFromPackageName: params.previousPackageName,
          transferredAt: new Date().toISOString()
        });
      });
      transferredPaymentsCount = filteredPayments.length;
    }

    // C. Resolve package dates before creating documents
    const validPkgStart = toValidDate(params.startDate) || new Date();
    const resolvedStartDateIso = validPkgStart.toISOString();
    let resolvedEndDate = params.endDate ? safeIsoDate(params.endDate) : undefined;
    if (!resolvedEndDate && params.systemPackage) {
       const end = safeAddDays(validPkgStart, params.systemPackage.expiryDays);
       resolvedEndDate = end.toISOString();
    }

    const isPendingOrFailed = params.paymentStatus === 'pending' || params.paymentStatus === 'failed';
    const remainingBalance = Math.max(0, effectiveAmount - actualAmountPaid);

    // D. Create Payment and Entitlement documents atomically
    const paymentRef = doc(collection(db, 'payments'));
    createdPaymentId = paymentRef.id;
    capturedReferredBy = String(clientData.referredBy || '').trim();
    capturedReferredById = String((clientData as any).referredByClientId || '').trim();
    capturedPendingOrFailed = isPendingOrFailed;
    const entitlementRef = params.systemPackage ? doc(collection(db, 'entitlements')) : null;
    const paymentData: Partial<Payment> = {
      id: paymentRef.id,
      clientId: params.clientId,
      client_name: params.clientName,
      clientName: params.clientName,
      amount: effectiveAmount,
      originalAmount: params.originalAmount,
      amount_paid: actualAmountPaid,
      remainingBalance,
      isPartialPayment: remainingBalance > 0,
      isComplimentary: isComplimentaryZero,
      status: params.paymentStatus || 'paid',
      method: tenderPayload.method,
      date: resolveTransactionDateIso(params.paymentDate),
      issueDate: nowIssueIso,
      instapayRef: tenderPayload.instapayRef ?? params.instapayRef,
      packageType: params.packageType,
      package_category_type: effectiveCategory,
      coachName: resolvedCoachInfo?.coachName || (params.coachName && params.coachName !== 'unassigned' ? params.coachName : undefined),
      coachId: resolvedCoachInfo?.effectiveCoachId || (params.coachId && params.coachId !== 'unassigned' ? params.coachId : undefined),
      ...(params.instructorName ? { instructorName: params.instructorName } : {}),
      ...(params.academyScope ? { academyScope: params.academyScope } : {}),
      ...(params.duplicateOverrideReason ? { duplicateOverrideReason: params.duplicateOverrideReason } : {}),
      ...(params.duplicateOverrideNote ? { duplicateOverrideNote: params.duplicateOverrideNote } : {}),
      notes: params.notes,
      receiptSerial: params.receiptSerial || undefined,
      recordedBy: params.recordedBy,
      recordedByName: params.recordedByName || params.salesName || 'Staff',
      salesName: params.salesName,
      sales_rep_id: params.sales_rep_id,
      ...(params.systemPackage?.targetTeam ? { targetTeam: params.systemPackage.targetTeam } : {}),
      branch: effectiveBranch || undefined,
      branchId: effectiveBranchId,
      clientBranch: effectiveBranch || undefined,
      discountType: params.discountType,
      discountValue: params.discountValue,
      discountedAmount: effectiveDiscountedAmount,
      discountApprovalStatus: resolvedDiscountApprovalStatus,
      discountApprovedBy: resolvedDiscountApprovalStatus === 'approved' ? (params.discountApprovedBy || params.recordedBy) : undefined,
      discountApprovedByName: resolvedDiscountApprovalStatus === 'approved' ? (params.discountApprovedByName || params.recordedByName) : undefined,
      discountApprovedAt: resolvedDiscountApprovalStatus === 'approved' ? (params.discountApprovedAt || nowIssueIso) : undefined,
      corporateProofUrl: params.corporateProofUrl || undefined,
      discountReason: params.discountReason || undefined,
      discountReasonText: params.discountReasonText || params.discountExplanation || undefined,
      discountExplanation: params.discountExplanation || params.discountReasonText || undefined,
      corporateCompanyId: params.corporateCompanyId || undefined,
      corporateCompanyName: params.corporateCompanyName || undefined,
      isUpgradePayment: params.isUpgradePayment || false,
      upgradeCredit: params.upgradeCredit && params.upgradeCredit > 0 ? params.upgradeCredit : undefined,
      previousPackageName: params.previousPackageName,
      isOnHold: params.isMemberOnHold || false,
      holdReason: params.isMemberOnHold ? (params.notes || 'Placed on hold at payment checkout') : undefined,
      holdDate: params.isMemberOnHold ? new Date().toISOString() : undefined,
      heldBy: params.isMemberOnHold ? params.recordedBy : undefined,
      installments: params.installments && params.installments.length > 0 ? params.installments : undefined,
      secondaryMethod: tenderPayload.secondaryMethod ?? params.secondaryMethod ?? undefined,
      primaryTenderAmount: tenderPayload.primaryTenderAmount ?? params.primaryTenderAmount,
      secondaryTenderAmount: tenderPayload.secondaryTenderAmount ?? params.secondaryTenderAmount,
      paymentTenders: tenderPayload.paymentTenders,
      cashAmount: tenderPayload.cashAmount,
      cardAmount: tenderPayload.cardAmount,
      instapayAmount: tenderPayload.instapayAmount,
      otherTenderAmount: tenderPayload.otherTenderAmount,
      operationId: params.operationId,
      linkedEntitlementId: (!isPendingOrFailed && entitlementRef) ? entitlementRef.id : undefined,
      created_at: new Date().toISOString(),
      deleted_at: null
    } as any;

    if (lockRef) {
      transaction.set(lockRef, {
        operationId: params.operationId,
        clientId: params.clientId,
        status: 'COMMITTED',
        createdAt: new Date().toISOString()
      });
    }

    transaction.set(paymentRef, cleanData(paymentData));

    // Create entitlement ONLY for completed/paid payments
    if (!isPendingOrFailed && entitlementRef && params.systemPackage) {
      const entitlement = buildEntitlementPayload(
        entitlementRef.id,
        params.clientId,
        params.systemPackage,
        paymentRef.id,
        resolvedStartDateIso,
        resolvedEndDate,
        'active'
      );
      transaction.set(entitlementRef, cleanData(entitlement));
    }

    // E. Client Upgrade/Renewal Logic and Package Activation
    if (!isPendingOrFailed) {
      const nowIso = new Date().toISOString();
      const todayDayStr = new Date().toLocaleDateString('en-CA');
      const todayStartMs = new Date().setHours(0, 0, 0, 0);
      const auditCreatedBy = params.recordedBy || 'system';
      const auditCreatedByName = params.recordedByName || params.salesName || 'Staff';

      const {
        updatedPkgs,
        newPkgIsPrimary,
        newPkgIsStackable,
        shouldQueueNewPackage,
      } = resolveClientPackagesForPurchase({
        clientPackages,
        packageType: params.packageType,
        systemPackage: params.systemPackage,
        effectiveCategory,
        resolvedStartDateIso,
        todayDayStr,
        todayStartMs,
        isRenewal: params.isRenewal,
        isUpgradePayment: params.isUpgradePayment,
        previousPackageName: params.previousPackageName,
        nowIso,
        auditCreatedBy,
        auditCreatedByName,
      });

      let newClientPackage: any = {
        id: Math.random().toString(36).substr(2, 9),
        paymentId: paymentRef.id,
        linkedEntitlementId: (!isPendingOrFailed && entitlementRef) ? entitlementRef.id : undefined,
        packageName: params.packageType,
        category: params.systemPackage?.category || effectiveCategory,
        hierarchy: params.systemPackage?.hierarchy || (newPkgIsPrimary ? 'Primary' : 'Secondary'),
        startDate: resolvedStartDateIso,
        endDate: resolvedEndDate,
        status: shouldQueueNewPackage ? 'Queued' : 'Active',
        ...(shouldQueueNewPackage ? { isQueuedRenewal: true } : {}),
        amount: params.amount,
        amountPaid: actualAmountPaid,
        remainingBalance,
        isPartial: remainingBalance > 0,
        isComplimentary: params.isComplimentary || (params.amount === 0 && actualAmountPaid === 0),
        subscriptionType: params.isRenewal ? 'renew' : params.isUpgradePayment ? 'upgrade' : 'new',
        ...(params.isUpgradePayment && params.previousPackageName ? { upgradedFrom: params.previousPackageName } : {}),
        salesRepId: params.sales_rep_id || undefined,
        salesRepName: params.salesName || undefined,
        trainerName: resolvedCoachInfo?.coachName || (params.coachName && params.coachName !== 'unassigned' ? params.coachName : undefined),
        coachName: resolvedCoachInfo?.coachName || (params.coachName && params.coachName !== 'unassigned' ? params.coachName : undefined),
        coachId: resolvedCoachInfo?.effectiveCoachId || (params.coachId && params.coachId !== 'unassigned' ? params.coachId : undefined),
        createdAt: nowIso,
        createdBy: auditCreatedBy,
        createdByName: auditCreatedByName,
      };

      if (params.systemPackage) {
        const pkgSnapshot = buildPackageSnapshotForClient(params.systemPackage, nowIso);
        Object.assign(newClientPackage, pkgSnapshot);

        const isUnlimited = params.systemPackage.sessions === 0;
        const sessions = params.systemPackage.sessions;
        newClientPackage.sessionsTotal = isUnlimited ? 'unlimited' : sessions;
        newClientPackage.totalSessions = isUnlimited ? 'unlimited' : sessions;
        newClientPackage.sessionsRemaining = isUnlimited ? 'unlimited' : sessions;
      }

      const pkgStr = (params.packageType || '').toLowerCase();
      let inferredCategory: MemberCategory | undefined;
      if (pkgStr.includes('kid') || pkgStr.includes('junior')) {
        inferredCategory = normalizeMemberCategory(pkgStr);
      } else if (pkgStr.includes('welcome session')) {
        inferredCategory = 'Kids Welcome';
      } else if (pkgStr.includes('fighter team')) {
        inferredCategory = 'Junior Fighter';
      } else {
        inferredCategory = 'Adults';
      }

      const activePrimaryInExisting = updatedPkgs.find(
        (p: any) => !isSecondaryPackageLike(p) && !isPackageExpired(p) && p.status === 'Active'
      );
      const preserveExistingPrimaryFields = !newPkgIsPrimary && Boolean(activePrimaryInExisting);

      const clientUpdate: any = {
        status: params.isMemberOnHold ? 'Hold' : 'Active',
        hasDiscount: !!params.discountType,
        lastContactDate: nowIso,
      };

      if (preserveExistingPrimaryFields) {
        clientUpdate.secondaryPackageName = params.packageType;
        if (!clientData.packageType) {
          clientUpdate.packageType = activePrimaryInExisting?.packageName || params.packageType;
        }
      } else {
        clientUpdate.packageType = params.packageType;
        clientUpdate.startDate = resolvedStartDateIso;
        clientUpdate.memberCategory = inferredCategory;
        if (resolvedEndDate) {
          clientUpdate.membershipExpiry = resolvedEndDate;
        }
      }

      if (remainingBalance > 0) {
        clientUpdate.hasOutstandingBalance = true;
        clientUpdate.outstandingBalance = (clientData.outstandingBalance || 0) + remainingBalance;
      }

      const { nextPackages } = mergeOrAppendPurchasedPackage(updatedPkgs, newClientPackage, {
        isStackablePurchase: newPkgIsStackable,
        isUpgradePayment: params.isUpgradePayment,
        paymentId: paymentRef.id,
        nowIso,
      });

      if (params.systemPackage) {
        const benefitGuestInvites = Number(
          params.systemPackage.guestInvitations ?? params.systemPackage.benefits?.guestInvitations ?? 0
        );
        if (benefitGuestInvites > 0) {
          clientUpdate.guestInvitesRemaining = (Number(clientData.guestInvitesRemaining) || 0) + benefitGuestInvites;
        }
        const benefitClassTrials = Number(
          params.systemPackage.freeClassTrials ?? params.systemPackage.benefits?.freeClassTrials ?? 0
        );
        if (benefitClassTrials > 0) {
          clientUpdate.freeClassTrialsRemaining = (Number(clientData.freeClassTrialsRemaining) || 0) + benefitClassTrials;
        }

        const freePtSessions = Number(
          params.systemPackage.freePtSessions ?? params.systemPackage.benefits?.freePtSessions ?? 0
        );
        if (freePtSessions > 0) {
          const currentPtRemaining =
            typeof clientData.ptSessionsRemaining === 'number'
              ? clientData.ptSessionsRemaining
              : Number(clientData.ptSessionsRemaining) || 0;
          clientUpdate.ptSessionsRemaining = currentPtRemaining + freePtSessions;

          const complimentaryPtPackage: any = {
            id: Math.random().toString(36).substr(2, 9),
            paymentId: paymentRef.id,
            linkedEntitlementId: (!isPendingOrFailed && entitlementRef) ? entitlementRef.id : undefined,
            packageName: `Complimentary PT (${freePtSessions} Sessions - ${params.packageType})`,
            hierarchy: 'Secondary',
            hierarchyType: 'Secondary',
            type: 'pt',
            isPT: true,
            startDate: resolvedStartDateIso,
            endDate: resolvedEndDate,
            sessionsTotal: freePtSessions,
            sessionsRemaining: freePtSessions,
            status: 'Active',
            amount: 0,
            amountPaid: 0,
            remainingBalance: 0,
            isPartial: false,
            isComplimentary: true,
            subscriptionType: 'new',
            salesRepId: params.sales_rep_id || undefined,
            salesRepName: params.salesName || undefined,
            trainerName: params.coachName || undefined,
            createdAt: nowIso,
            createdBy: auditCreatedBy,
            createdByName: auditCreatedByName,
          };
          nextPackages.push(complimentaryPtPackage);

          if (inferEntitlementType(params.systemPackage.name) !== 'pt') {
            const compPtEntitlementRef = doc(collection(db, 'entitlements'));
            transaction.set(compPtEntitlementRef, cleanData({
              id: compPtEntitlementRef.id,
              memberId: params.clientId,
              productId: `${params.systemPackage.id}-comp-pt`,
              productName: 'Complimentary PT (' + params.packageType + ')',
              type: 'pt',
              status: 'active',
              sessionsTotal: freePtSessions,
              sessionsUsed: 0,
              validFrom: resolvedStartDateIso,
              validUntil: resolvedEndDate,
              paymentId: paymentRef.id,
              createdAt: nowIso,
              tenantId: getTenantId()
            }));
          }
        }
      }

      const sessionSummary = computeActiveSessionSummary(nextPackages);
      if (sessionSummary.activeSecondaryCount > 0) {
        clientUpdate.paidPtSessionsTotal = sessionSummary.paidPtTotal;
        clientUpdate.paidPtSessionsRemaining = sessionSummary.paidPtRemaining;
        clientUpdate.paidPtSessionsUsed = sessionSummary.paidPtUsed;
      }

      const existingPrimaryIsUnlimited =
        preserveExistingPrimaryFields &&
        (String(activePrimaryInExisting?.sessionsRemaining ?? '').toLowerCase() === 'unlimited' ||
          Number(activePrimaryInExisting?.sessionsTotal ?? activePrimaryInExisting?.totalSessions ?? 0) === 0);

      if (existingPrimaryIsUnlimited) {
        clientUpdate.sessionsRemaining = 'unlimited';
      } else if (params.systemPackage) {
        const isUnlimited = params.systemPackage.sessions === 0;
        const sessions = params.systemPackage.sessions;
        clientUpdate.sessionsRemaining = isUnlimited
          ? 'unlimited'
          : Math.max(sessions, sessionSummary.totalActiveNumericSessionsRemaining);
      } else if (sessionSummary.totalActiveNumericSessionsRemaining > 0) {
        clientUpdate.sessionsRemaining = sessionSummary.totalActiveNumericSessionsRemaining;
      }

      clientUpdate.packages = nextPackages;

      // Only overwrite assignedTo when a specific rep was explicitly selected
      if (params.sales_rep_id) {
        clientUpdate.assignedTo = params.sales_rep_id;
      }
      if (params.salesName) {
        clientUpdate.salesName = params.salesName;
      }
      const fallbackExplicitCoachName =
        (params.coachName && params.coachName !== 'unassigned' ? params.coachName.trim() : '') ||
        (params.instructorName && params.instructorName !== 'unassigned' ? params.instructorName.trim() : '');
      const effectiveAssignedCoachName = resolvedCoachInfo?.coachName || fallbackExplicitCoachName;
      const effectiveAssignedCoachId =
        resolvedCoachInfo?.effectiveCoachId ||
        (params.coachId && params.coachId !== 'unassigned' ? params.coachId : effectiveAssignedCoachName);
      if (effectiveAssignedCoachName) {
        clientUpdate.assignedCoachId = effectiveAssignedCoachId;
        clientUpdate.assignedCoachName = effectiveAssignedCoachName;
        clientUpdate.trainerName = effectiveAssignedCoachName;
        clientUpdate.coach = effectiveAssignedCoachName;
        clientUpdate.staffAssignments = {
          ...(clientData.staffAssignments || {}),
          coach: {
            staffId: effectiveAssignedCoachId,
            staffName: effectiveAssignedCoachName,
          },
        };
      }
      if (clientData.status === 'Lead') {
        clientUpdate.stage = 'Converted';
      }
      if (isUpgradingPrefixedToGymMember) {
        const lastId = memberCounterSnap?.exists?.() ? Number(memberCounterSnap.data()?.lastId || 111) : 111;
        const nextMemberId = Math.max(
          probedNextMemberId || 0,
          (Number.isFinite(lastId) ? Math.floor(lastId) : 111) + 1,
          112
        );
        transaction.set(memberCounterRef, { lastId: nextMemberId, updatedAt: nowIso }, { merge: true });
        const upgradeIdentity = buildGymMemberUpgradeIdentityUpdate(clientData, String(nextMemberId));
        clientUpdate.memberId = upgradeIdentity.memberId;
        clientUpdate.barcode = upgradeIdentity.barcode;
        clientUpdate.memberCodePrefix = '';
        clientUpdate.secondaryBarcodes = upgradeIdentity.secondaryBarcodes;
        if (upgradeIdentity.previousPrefixedMemberId) {
          clientUpdate.previousPrefixedMemberId = upgradeIdentity.previousPrefixedMemberId;
        }
        if (upgradeIdentity.upgradedFromPrefix) {
          clientUpdate.upgradedFromPrefix = upgradeIdentity.upgradedFromPrefix;
        }
        clientUpdate.upgradedToGymMemberAt = nowIso;
        resolvedClientMemberId = upgradeIdentity.memberId;
      } else if (existingLetterCode && (!existingMemberId || existingMemberId === existingLeadId || clientData.status === 'Lead')) {
        clientUpdate.memberId = existingLetterCode;
        clientUpdate.memberCodePrefix = existingLetterCode[0]!;
        if (!sanitizeMemberCodeValue(clientData.barcode)) {
          clientUpdate.barcode = existingLetterCode;
        }
        resolvedClientMemberId = existingLetterCode;
      } else if (!isUpgradingPrefixedToGymMember && existingLegacyNumericId && (!existingMemberId || existingMemberId === existingLeadId)) {
        clientUpdate.memberId = existingLegacyNumericId;
        resolvedClientMemberId = existingLegacyNumericId;
        if (existingLeadId && !clientData.leadId) {
          clientUpdate.leadId = existingLeadId;
        }
      } else if (needsNewMemberId) {
        const lastId = memberCounterSnap?.exists?.() ? Number(memberCounterSnap.data()?.lastId || 111) : 111;
        const nextMemberId = Math.max(
          probedNextMemberId || 0,
          (Number.isFinite(lastId) ? Math.floor(lastId) : 111) + 1,
          112
        );
        transaction.set(memberCounterRef, { lastId: nextMemberId, updatedAt: nowIso }, { merge: true });
        clientUpdate.memberId = String(nextMemberId);
        resolvedClientMemberId = String(nextMemberId);
        if (existingLeadId && !clientData.leadId) {
          clientUpdate.leadId = existingLeadId;
        }
      } else {
        resolvedClientMemberId = existingMemberId || existingLetterCode;
      }

      if (!isUpgradingPrefixedToGymMember && isPrimaryGymMembershipBuy && hasStalePrefixedFlagOnNumericMember(clientData)) {
        clientUpdate.memberCodePrefix = '';
      }

      if (!sanitizeMemberCodeValue(clientData.memberId) && !clientUpdate.memberId && resolvedClientMemberId) {
        clientUpdate.memberId = resolvedClientMemberId;
      }
      if (!isUpgradingPrefixedToGymMember && !sanitizeMemberCodeValue(clientData.barcode)) {
        const repairedBarcode = existingLetterCode || resolvedClientMemberId || existingLeadId;
        if (repairedBarcode) {
          clientUpdate.barcode = repairedBarcode;
        }
      }
      if (
        !isUpgradingPrefixedToGymMember &&
        Array.isArray(clientData.secondaryBarcodes) &&
        clientData.secondaryBarcodes.some((b: unknown) => !sanitizeMemberCodeValue(b))
      ) {
        clientUpdate.secondaryBarcodes = sanitizeSecondaryBarcodesList([
          ...clientData.secondaryBarcodes,
          existingLetterCode,
          existingLetterCode ? existingLetterCode.toLowerCase() : '',
          resolvedClientMemberId,
        ]);
      }

      // Deduct Wallet Cash Balance if paid via Wallet Balance (full or split tender) and award Points on new money collected
      if ((pointsEarned > 0 || walletDeductionEGP > 0) && walletSnap) {
        const walletData = walletSnap.exists() ? walletSnap.data() : {};
        const prevPoints = Number(walletData.balance ?? clientData.points ?? 0);
        const nextPoints = prevPoints + pointsEarned;
        const prevCash = Number(walletData.cashBalance ?? clientData.walletBalance ?? 0);
        const nextCash = Math.max(0, prevCash - walletDeductionEGP);

        if (pointsEarned > 0) {
          clientUpdate.points = nextPoints;
        }
        if (walletDeductionEGP > 0) {
          clientUpdate.walletBalance = nextCash;
        }

        const nextWalletPayload: Record<string, any> = {
          memberId: params.clientId,
          balance: nextPoints,
          totalEarned: Number(walletData.totalEarned || 0) + pointsEarned,
          totalSpent: Number(walletData.totalSpent || 0),
          cashBalance: nextCash,
          cashTotalDeposited: Number(walletData.cashTotalDeposited || 0),
          cashTotalSpent: Number(walletData.cashTotalSpent || 0) + walletDeductionEGP,
          lastUpdated: new Date().toISOString(),
        };

        if (walletSnap.exists()) {
          transaction.update(walletRef, nextWalletPayload);
        } else {
          transaction.set(walletRef, nextWalletPayload);
        }

        if (walletDeductionEGP > 0) {
          const cashTxnRef = doc(collection(db, 'pointsTransactions'));
          transaction.set(cashTxnRef, {
            memberId: params.clientId,
            walletType: 'cash',
            type: 'debit',
            amount: walletDeductionEGP,
            reason: 'cash_spend',
            description: `Paid for package: ${params.packageType}${walletDeductionEGP < actualAmountPaid ? ` (Split Tender: ${walletDeductionEGP.toLocaleString()} EGP Wallet + ${(actualAmountPaid - walletDeductionEGP).toLocaleString()} EGP)` : ''}`,
            referenceId: paymentRef.id,
            balanceBefore: prevCash,
            balanceAfter: nextCash,
            createdBy: params.recordedByName || 'System',
            createdAt: new Date().toISOString(),
          });
        }

        if (pointsEarned > 0) {
          const txnRef = doc(collection(db, 'pointsTransactions'));
          transaction.set(txnRef, {
            memberId: params.clientId,
            walletType: 'points',
            type: 'credit',
            amount: pointsEarned,
            reason: 'purchase',
            description: `Earned from package purchase: ${params.packageType}`,
            referenceId: paymentRef.id,
            balanceBefore: prevPoints,
            balanceAfter: nextPoints,
            createdBy: params.recordedByName || 'System',
            createdAt: new Date().toISOString(),
          });
        }
      }

      transaction.update(clientRef, cleanData(clientUpdate));
    } else {
      // Pending/Failed payment: record payment intent, but DO NOT grant package or activate membership
      const pendingClientUpdate: any = {
        lastContactDate: new Date().toISOString(),
        hasPendingPayment: true,
        lastPendingPaymentId: paymentRef.id
      };
      if (params.sales_rep_id) {
        pendingClientUpdate.assignedTo = params.sales_rep_id;
      }
      if (params.salesName) {
        pendingClientUpdate.salesName = params.salesName;
      }
      transaction.update(clientRef, cleanData(pendingClientUpdate));
    }

    // F. Comment Document
    const commentRef = doc(collection(db, 'clients', params.clientId, 'comments'));
    let commentMsg = '';
    const formattedStartDate = safeFormatDate(validPkgStart, 'd MMM yyyy');
    if (isPendingOrFailed) {
      commentMsg = `Payment ${params.paymentStatus}: "${params.packageType}". Amount: ${actualAmountPaid.toLocaleString()} LE. Service not activated pending confirmation.`;
    } else if (params.isRenewal) {
      commentMsg = `Package renewed: "${params.packageType}" starting ${formattedStartDate}. Amount collected: ${actualAmountPaid.toLocaleString()} LE.`;
    } else if (params.previousPackageName && params.isUpgradePayment) {
      commentMsg = `Package upgraded: "${params.previousPackageName}" → "${params.packageType}" starting ${formattedStartDate}. Amount collected: ${actualAmountPaid.toLocaleString()} LE.`;
      if (transferredPaymentsCount > 0) {
        commentMsg += ` Transferred ${transferredPaymentsCount} previous payment(s) from "${params.previousPackageName}" to the new package.`;
      }
    } else {
      commentMsg = `Payment recorded: "${params.packageType}" starting ${formattedStartDate}. Amount collected: ${actualAmountPaid.toLocaleString()} LE.`;
    }
    if (remainingBalance > 0 && !isPendingOrFailed) {
      commentMsg += ` (Partial payment: ${actualAmountPaid.toLocaleString()} LE paid, ${remainingBalance.toLocaleString()} LE remaining balance).`;
    }
    if (resolvedCoachInfo && !isPendingOrFailed) {
      commentMsg += ` Assigned Coach: ${resolvedCoachInfo.coachName}.`;
    }
    transaction.set(commentRef, {
      text: commentMsg,
      date: new Date().toISOString(),
      author: params.recordedByName || 'System'
    });
  });

  if (isInzanTenant && createdPaymentId && !capturedPendingOrFailed && !params.isComplimentary && actualAmountPaid > 0) {
    void awardSpendLoyaltyForPayment({
      memberId: params.clientId,
      memberName: params.clientName,
      amountPaidEGP: actualAmountPaid,
      category: effectiveCategory,
      packageName: params.packageType,
      referenceId: createdPaymentId,
      createdBy: params.recordedByName || 'System',
    }).catch((err) => console.warn('[InzanLoyalty] spend award failed:', err));

    if (capturedReferredBy || capturedReferredById) {
      (async () => {
        let referrerId = capturedReferredById;
        let referrerName: string | undefined;
        if (!referrerId && capturedReferredBy) {
          const refSnap = await getDocs(
            query(collection(db, 'clients'), where('referralCode', '==', capturedReferredBy))
          );
          if (!refSnap.empty) {
            const refDoc = refSnap.docs[0];
            if (refDoc) {
              referrerId = refDoc.id;
              referrerName = String((refDoc.data() as any)?.name || '').trim() || undefined;
            }
          }
        }
        if (referrerId && referrerId !== params.clientId) {
          await awardPaidReferralBonus({
            referrerMemberId: referrerId,
            referrerName,
            referredMemberId: params.clientId,
            referredName: params.clientName,
            paymentRefId: `first_paid_ref_${params.clientId}`,
            createdBy: params.recordedByName || 'Inzan Referral Program',
          });
        }
      })().catch((err) => console.warn('[InzanLoyalty] referral bonus failed:', err));
    }
  }

  if (resolvedCoachInfo && params.paymentStatus !== 'pending' && params.paymentStatus !== 'failed') {
    void notifyCoachClientAssigned({
      coachId: resolvedCoachInfo.effectiveCoachId,
      coachUserId: resolvedCoachInfo.coachUserId,
      coachDocId: resolvedCoachInfo.coachDocId,
      coachCustomId: resolvedCoachInfo.coachCustomId,
      coachName: resolvedCoachInfo.coachName,
      clientId: params.clientId,
      clientName: params.clientName,
      memberId: resolvedClientMemberId || undefined,
      packageName: params.packageType,
      sessionsTotal: params.systemPackage?.sessions,
      branch: effectiveBranch || undefined,
      assignedBy: params.recordedByName || params.salesName || 'Staff',
    }).catch((err) => console.warn('[notifyCoachClientAssigned] Background notification failed:', err));
  }

  // Log audit entry for payment creation/upgrade/renewal (non-blocking)
  const logAction = params.isRenewal ? 'UPDATE' : params.isUpgradePayment ? 'UPDATE' : 'CREATE';
  const logDetails = params.isRenewal
    ? `Renewed package "${params.packageType}" for ${params.clientName} (+${actualAmountPaid.toLocaleString()} LE)`
    : params.isUpgradePayment
    ? `Upgraded "${params.previousPackageName}" → "${params.packageType}" for ${params.clientName} (+${actualAmountPaid.toLocaleString()} LE)`
    : `Recorded payment of ${actualAmountPaid.toLocaleString()} LE for ${params.clientName} (${params.packageType})${params.paymentStatus ? ` [Status: ${params.paymentStatus}]` : ''}`;

  void addAuditLog(logAction as 'CREATE' | 'UPDATE' | 'DELETE', 'PAYMENT', params.clientId, logDetails, params.recordedByName);
};
