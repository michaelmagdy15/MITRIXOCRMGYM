import assert from 'node:assert/strict';
import {
  DEFAULT_INZAN_LOYALTY_CONFIG,
  calculateSpendLoyaltyAward,
  evaluateMonthlySpendTier,
  getCairoMonthKey,
  isEligibleLoyaltySpendCategory,
} from './inzanLoyaltyRules';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

test('getCairoMonthKey formats YYYY-MM cleanly', () => {
  const key = getCairoMonthKey(new Date('2026-12-01T22:30:00Z')); // 00:30 Dec 2 in Cairo (+02:00)
  assert.equal(key, '2026-12');
});

test('isEligibleLoyaltySpendCategory excludes base Gym Memberships and includes PT / Kitchen / Clinic', () => {
  assert.equal(isEligibleLoyaltySpendCategory('Gym Memberships', '1 Year Membership', true), false);
  assert.equal(isEligibleLoyaltySpendCategory('Membership', 'Monthly Pass', true), false);
  assert.equal(isEligibleLoyaltySpendCategory('Personal Training', '12 PT Sessions', true), true);
  assert.equal(isEligibleLoyaltySpendCategory("Earth's Kitchen", 'Protein Shake', true), true);
  assert.equal(isEligibleLoyaltySpendCategory('Cure Clinic', 'Physio Recovery', true), true);
  assert.equal(isEligibleLoyaltySpendCategory('Gym Memberships', '1 Year Membership', false), true);
});

test('evaluateMonthlySpendTier tracks 0 -> 8k -> 15k -> 25k+ boundaries', () => {
  const t0 = evaluateMonthlySpendTier(0);
  assert.equal(t0.currentTier, null);
  assert.equal(t0.nextTier?.id, 'tier_8k');
  assert.equal(t0.amountToNextTierEGP, 8000);

  const t7999 = evaluateMonthlySpendTier(7999);
  assert.equal(t7999.currentTier, null);
  assert.equal(t7999.amountToNextTierEGP, 1);

  const t8k = evaluateMonthlySpendTier(8000);
  assert.equal(t8k.currentTier?.id, 'tier_8k');
  assert.equal(t8k.nextTier?.id, 'tier_15k');
  assert.equal(t8k.amountToNextTierEGP, 7000);

  const t15k = evaluateMonthlySpendTier(15000);
  assert.equal(t15k.currentTier?.id, 'tier_15k');
  assert.equal(t15k.nextTier?.id, 'tier_25k');

  const t25k = evaluateMonthlySpendTier(25000);
  assert.equal(t25k.currentTier?.id, 'tier_25k');
  assert.equal(t25k.nextTier, null);
  assert.equal(t25k.progressPercent, 100);
});

test('calculateSpendLoyaltyAward skips base membership spend and grants 0 points', () => {
  const res = calculateSpendLoyaltyAward({
    amountPaidEGP: 12000,
    priorMonthlyEligibleSpendEGP: 0,
    category: 'Gym Memberships',
    packageName: 'Annual Base Membership',
  });
  assert.equal(res.eligible, false);
  assert.equal(res.totalPoints, 0);
  assert.equal(res.newMonthlySpendEGP, 0);
});

test('calculateSpendLoyaltyAward awards multiplier + single milestone bonus when crossing 8k', () => {
  const res = calculateSpendLoyaltyAward({
    amountPaidEGP: 8500,
    priorMonthlyEligibleSpendEGP: 0,
    alreadyAwardedTierIds: [],
    category: 'Personal Training',
    packageName: '10 PT Pack',
  });
  assert.equal(res.eligible, true);
  assert.equal(res.activeTier?.id, 'tier_8k');
  assert.equal(res.basePoints, 850);
  assert.equal(res.multiplierPoints, Math.round(850 * 1.25)); // 1063
  assert.deepEqual(res.newlyCrossedTiers.map((t) => t.id), ['tier_8k']);
  assert.equal(res.tierBonusPoints, 250);
  assert.equal(res.totalPoints, 1063 + 250);
});

test('calculateSpendLoyaltyAward is idempotent for already-awarded tier bonuses and awards multi-tier jump cleanly', () => {
  const jump = calculateSpendLoyaltyAward({
    amountPaidEGP: 26000,
    priorMonthlyEligibleSpendEGP: 0,
    alreadyAwardedTierIds: ['tier_8k'], // simulate 8k already rewarded earlier
    category: 'Personal Training',
    packageName: 'VIP PT Bundle',
  });
  assert.equal(jump.activeTier?.id, 'tier_25k');
  assert.deepEqual(jump.newlyCrossedTiers.map((t) => t.id), ['tier_15k', 'tier_25k']);
  assert.equal(jump.tierBonusPoints, 600 + 1200);
  assert.equal(jump.multiplierPoints, 2600 * 2);
  assert.equal(jump.totalPoints, 5200 + 1800);
});

test('calculateSpendLoyaltyAward returns 0 when disabled or amount <= 0', () => {
  const disabledRes = calculateSpendLoyaltyAward({
    amountPaidEGP: 5000,
    priorMonthlyEligibleSpendEGP: 0,
    category: 'Personal Training',
    config: { ...DEFAULT_INZAN_LOYALTY_CONFIG, enabled: false },
  });
  assert.equal(disabledRes.totalPoints, 0);
  assert.equal(disabledRes.eligible, false);

  const zeroRes = calculateSpendLoyaltyAward({
    amountPaidEGP: 0,
    priorMonthlyEligibleSpendEGP: 0,
    category: 'Personal Training',
  });
  assert.equal(zeroRes.totalPoints, 0);
});

console.log(`All ${passed} inzanLoyaltyRules tests passed.`);
