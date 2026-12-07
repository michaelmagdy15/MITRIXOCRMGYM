export interface PaymentGuardrailInput {
  op: 'set' | 'merge' | 'update' | 'delete';
  existingData: Record<string, unknown> | null;
  existingCreatedAt?: number | null;
  nextData: Record<string, unknown>;
  isAdmin: boolean;
  nowMs?: number;
}

export interface GuardrailDecision {
  allowed: boolean;
  status: number;
  reason?: string;
}

const EDIT_LOCK_WINDOW_MS = 24 * 60 * 60 * 1000;

function isRedgitsSyncOrImportRecord(
  nextData: Record<string, unknown>,
  existingData: Record<string, unknown> | null
): boolean {
  return Boolean(
    nextData.redgitsId ||
      nextData.importedFromRedgits ||
      nextData.source === 'redgits' ||
      existingData?.source === 'redgits'
  );
}

/**
 * Enforces server-side financial guardrails on payments writes inside the D1 worker
 * so stale client tabs or crafted payloads cannot bypass accounting locks or rules.
 */
export function validatePaymentMutation(input: PaymentGuardrailInput): GuardrailDecision {
  const { op, existingData, existingCreatedAt, nextData, isAdmin, nowMs = Date.now() } = input;

  if (isRedgitsSyncOrImportRecord(nextData, existingData)) {
    return { allowed: true, status: 200 };
  }

  if (existingData && !isAdmin) {
    if (existingData.accountingLocked === true || existingData.lockedByAccounting === true) {
      return {
        allowed: false,
        status: 403,
        reason: 'Payment is locked by accounting. Admin approval is required.',
      };
    }
    if (
      typeof existingCreatedAt === 'number' &&
      existingCreatedAt > 0 &&
      nowMs - existingCreatedAt > EDIT_LOCK_WINDOW_MS
    ) {
      return {
        allowed: false,
        status: 403,
        reason: 'Payment is locked after 24 hours. Admin approval is required to modify or delete.',
      };
    }
  }

  if (op === 'delete') {
    return { allowed: true, status: 200 };
  }

  for (const field of ['amount', 'amount_paid', 'originalAmount', 'discountedAmount'] as const) {
    if (field in nextData && nextData[field] !== undefined && nextData[field] !== null && nextData[field] !== '') {
      const num = Number(nextData[field]);
      if (!Number.isFinite(num) || num < 0) {
        return {
          allowed: false,
          status: 400,
          reason: `Invalid payment ${field}: amount cannot be negative or non-numeric.`,
        };
      }
    }
  }

  if (!isAdmin) {
    const discountVal = Number(nextData.discountValue ?? 0);
    const discountAmt = Number(nextData.discountAmount ?? 0);
    const hasDiscount =
      (Number.isFinite(discountVal) && discountVal > 0) ||
      (Number.isFinite(discountAmt) && discountAmt > 0);
    if (hasDiscount) {
      const reasonText = String(
        nextData.discountReason ?? nextData.discountReasonText ?? nextData.discountExplanation ?? ''
      ).trim();
      if (reasonText.length < 3) {
        return {
          allowed: false,
          status: 400,
          reason: 'Discount justification reason (minimum 3 characters) is required.',
        };
      }
    }
  }

  return { allowed: true, status: 200 };
}
