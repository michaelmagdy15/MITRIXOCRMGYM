import { describe, expect, it } from 'vitest';
import { validatePaymentMutation } from '../financialGuardrails';

describe('worker financialGuardrails', () => {
  const now = 1_800_000_000_000;

  it('rejects negative or non-finite payment amounts', () => {
    const res = validatePaymentMutation({
      op: 'set',
      existingData: null,
      nextData: { amount: -250 },
      isAdmin: true,
      nowMs: now,
    });
    expect(res.allowed).toBe(false);
    expect(res.status).toBe(400);
  });

  it('requires discount justification (>= 3 chars) for non-admin writes with discount', () => {
    const missingReason = validatePaymentMutation({
      op: 'set',
      existingData: null,
      nextData: { amount: 5000, discountValue: 500 },
      isAdmin: false,
      nowMs: now,
    });
    expect(missingReason.allowed).toBe(false);
    expect(missingReason.status).toBe(400);

    const validReason = validatePaymentMutation({
      op: 'set',
      existingData: null,
      nextData: { amount: 5000, discountValue: 500, discountReason: 'Corporate CIB Deal' },
      isAdmin: false,
      nowMs: now,
    });
    expect(validReason.allowed).toBe(true);
  });

  it('locks existing payments after 24 hours or accountingLocked for non-admin, while allowing admins and RedGITS imports', () => {
    const oldCreatedAt = now - 25 * 60 * 60 * 1000;
    const blockedOld = validatePaymentMutation({
      op: 'update',
      existingData: { amount: 1000 },
      existingCreatedAt: oldCreatedAt,
      nextData: { amount: 1200 },
      isAdmin: false,
      nowMs: now,
    });
    expect(blockedOld.allowed).toBe(false);
    expect(blockedOld.status).toBe(403);

    const blockedLocked = validatePaymentMutation({
      op: 'delete',
      existingData: { amount: 1000, accountingLocked: true },
      existingCreatedAt: now - 1000,
      nextData: {},
      isAdmin: false,
      nowMs: now,
    });
    expect(blockedLocked.allowed).toBe(false);
    expect(blockedLocked.status).toBe(403);

    const adminOverride = validatePaymentMutation({
      op: 'update',
      existingData: { amount: 1000, accountingLocked: true },
      existingCreatedAt: oldCreatedAt,
      nextData: { amount: 1200 },
      isAdmin: true,
      nowMs: now,
    });
    expect(adminOverride.allowed).toBe(true);

    const redgitsImport = validatePaymentMutation({
      op: 'set',
      existingData: { amount: 1000 },
      existingCreatedAt: oldCreatedAt,
      nextData: { amount: 1000, redgitsId: 'rg_9988' },
      isAdmin: false,
      nowMs: now,
    });
    expect(redgitsImport.allowed).toBe(true);
  });
});
