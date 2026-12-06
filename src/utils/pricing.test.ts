import assert from 'assert';
import {
  calculatePricing,
  computeFixedDiscountFromTargetPrice,
  buildSyncedEditPaymentUpdates,
  roundCurrency,
  normalizeDiscountType,
  resolveUpgradePreviousPaymentSummary,
  resolveSelectedUpgradeCredit,
} from './pricing';

function test(name: string, fn: () => void) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    throw err;
  }
}

function runPricingTests() {
  console.log('Running pricing tests...');

  test('No discount, full payment', () => {
    const r = calculatePricing({ grossAmount: 1000 });
    assert.strictEqual(r.valid, true);
    assert.strictEqual(r.grossAmount, 1000);
    assert.strictEqual(r.netAmount, 1000);
    assert.strictEqual(r.amountPaid, 1000);
    assert.strictEqual(r.remainingBalance, 0);
    assert.strictEqual(r.discountAmount, 0);
  });

  test('Percentage discount', () => {
    const r = calculatePricing({ grossAmount: 1000, discountType: 'percentage', discountValue: 15, discountReasonText: 'Promo / Campaign' });
    assert.strictEqual(r.valid, true);
    assert.strictEqual(r.discountAmount, 150);
    assert.strictEqual(r.netAmount, 850);
    assert.strictEqual(r.amountPaid, 850);
    assert.strictEqual(r.remainingBalance, 0);
    assert.strictEqual(r.discountReasonText, 'Promo / Campaign');
  });

  test('Fixed amount discount', () => {
    const r = calculatePricing({ grossAmount: 1000, discountType: 'amount', discountValue: 125, discountReasonText: 'Corporate Deal' });
    assert.strictEqual(r.valid, true);
    assert.strictEqual(r.discountAmount, 125);
    assert.strictEqual(r.netAmount, 875);
    assert.strictEqual(r.discountReasonText, 'Corporate Deal');
  });

  test('Partial payment with discount', () => {
    const r = calculatePricing({ grossAmount: 1000, discountType: 'percentage', discountValue: 10, amountPaid: 400, discountReasonText: 'Family / Sibling' });
    assert.strictEqual(r.valid, true);
    assert.strictEqual(r.netAmount, 900);
    assert.strictEqual(r.amountPaid, 400);
    assert.strictEqual(r.remainingBalance, 500);
  });

  test('Full 100% discount', () => {
    const r = calculatePricing({ grossAmount: 1000, discountType: 'percentage', discountValue: 100, amountPaid: 0, discountReasonText: 'Management Discretion' });
    assert.strictEqual(r.valid, true);
    assert.strictEqual(r.netAmount, 0);
    assert.strictEqual(r.amountPaid, 0);
    assert.strictEqual(r.remainingBalance, 0);
    assert.strictEqual(r.discountAmount, 1000);
  });

  test('Upgrade with discount on additional charge', () => {
    const r = calculatePricing({ grossAmount: 500, discountType: 'percentage', discountValue: 10, upgradeCredit: 0, discountReasonText: 'Promo / Campaign' });
    assert.strictEqual(r.valid, true);
    assert.strictEqual(r.netAmount, 450);
    assert.strictEqual(r.upgradeCredit, 0);
  });

  test('Upgrade credit reduces chargeable amount', () => {
    const r = calculatePricing({ grossAmount: 1000, upgradeCredit: 600 });
    assert.strictEqual(r.valid, true);
    assert.strictEqual(r.chargeBeforeDiscount, 400);
    assert.strictEqual(r.netAmount, 400);
  });

  test('Discount applies after upgrade credit', () => {
    const r = calculatePricing({ grossAmount: 1000, upgradeCredit: 600, discountType: 'amount', discountValue: 100, discountReasonText: 'Retention / Renewal' });
    assert.strictEqual(r.valid, true);
    assert.strictEqual(r.chargeBeforeDiscount, 400);
    assert.strictEqual(r.discountAmount, 100);
    assert.strictEqual(r.netAmount, 300);
  });

  test('Fixed discount capped at charge amount', () => {
    const r = calculatePricing({ grossAmount: 1000, discountType: 'amount', discountValue: 2000, discountReasonText: 'Management Discretion' });
    assert.strictEqual(r.valid, true);
    assert.strictEqual(r.discountAmount, 1000);
    assert.strictEqual(r.netAmount, 0);
  });

  test('Negative gross amount rejected', () => {
    const r = calculatePricing({ grossAmount: -100 });
    assert.strictEqual(r.valid, false);
    assert.ok(r.error);
  });

  test('Percentage above 100 rejected', () => {
    const r = calculatePricing({ grossAmount: 1000, discountType: 'percentage', discountValue: 101 });
    assert.strictEqual(r.valid, false);
    assert.ok(r.error);
  });

  test('Negative discount value rejected', () => {
    const r = calculatePricing({ grossAmount: 1000, discountType: 'amount', discountValue: -50 });
    assert.strictEqual(r.valid, false);
    assert.ok(r.error);
  });

  test('Negative amount paid rejected', () => {
    const r = calculatePricing({ grossAmount: 1000, amountPaid: -10 });
    assert.strictEqual(r.valid, false);
    assert.ok(r.error);
  });

  test('NaN gross amount rejected', () => {
    const r = calculatePricing({ grossAmount: NaN });
    assert.strictEqual(r.valid, false);
  });

  test('Infinity rejected', () => {
    const r = calculatePricing({ grossAmount: Infinity });
    assert.strictEqual(r.valid, false);
  });

  test('Zero-price package valid', () => {
    const r = calculatePricing({ grossAmount: 0 });
    assert.strictEqual(r.valid, true);
    assert.strictEqual(r.netAmount, 0);
    assert.strictEqual(r.amountPaid, 0);
  });

  test('Rounding: fractional price + percentage', () => {
    const r = calculatePricing({ grossAmount: 99.99, discountType: 'percentage', discountValue: 12.5, discountReasonText: 'Promo / Campaign' });
    assert.strictEqual(r.valid, true);
    // 99.99 * 0.125 = 12.49875 -> 12.50
    assert.strictEqual(r.discountAmount, 12.5);
    assert.strictEqual(r.netAmount, 87.49);
    assert.strictEqual(roundCurrency(r.discountAmount + r.netAmount), r.grossAmount);
  });

  test('Mandatory discount reason: rejected when missing', () => {
    const r1 = calculatePricing({ grossAmount: 1000, discountType: 'percentage', discountValue: 10 });
    assert.strictEqual(r1.valid, false);
    assert.strictEqual(r1.error, 'Discount reason is mandatory when applying a discount.');

    const r2 = calculatePricing({ grossAmount: 1000, discountType: 'amount', discountValue: 100, discountReasonText: '' });
    assert.strictEqual(r2.valid, false);
    assert.strictEqual(r2.error, 'Discount reason is mandatory when applying a discount.');

    const r3 = calculatePricing({ grossAmount: 1000, discountType: 'amount', discountValue: 100, discountReasonText: '   ' });
    assert.strictEqual(r3.valid, false);
    assert.strictEqual(r3.error, 'Discount reason is mandatory when applying a discount.');
  });

  test('Mandatory discount reason: rejected when shorter than 3 characters', () => {
    const r1 = calculatePricing({ grossAmount: 1000, discountType: 'percentage', discountValue: 10, discountReasonText: 'ab' });
    assert.strictEqual(r1.valid, false);
    assert.strictEqual(r1.error, 'Discount reason is mandatory when applying a discount.');

    const r2 = calculatePricing({ grossAmount: 1000, discountType: 'amount', discountValue: 50, discountReasonText: '  x ' });
    assert.strictEqual(r2.valid, false);
    assert.strictEqual(r2.error, 'Discount reason is mandatory when applying a discount.');
  });

  test('Mandatory discount reason: accepted when >= 3 characters and populated on result', () => {
    const r = calculatePricing({
      grossAmount: 1000,
      discountType: 'percentage',
      discountValue: 10,
      discountReasonText: 'Corporate Deal: Approved by GM',
    });
    assert.strictEqual(r.valid, true);
    assert.strictEqual(r.discountReasonText, 'Corporate Deal: Approved by GM');
    assert.strictEqual(r.discountAmount, 100);
    assert.strictEqual(r.netAmount, 900);
  });

  test('Discount reason not mandatory when discountType is none or discountAmount is 0', () => {
    const r1 = calculatePricing({ grossAmount: 1000, discountType: 'none', discountValue: 100 });
    assert.strictEqual(r1.valid, true);
    assert.strictEqual(r1.discountAmount, 0);

    const r2 = calculatePricing({ grossAmount: 1000, discountType: 'percentage', discountValue: 0 });
    assert.strictEqual(r2.valid, true);
    assert.strictEqual(r2.discountAmount, 0);
  });

  test('No discount when type is none even if value supplied', () => {
    const r = calculatePricing({ grossAmount: 1000, discountType: 'none', discountValue: 500 });
    assert.strictEqual(r.valid, true);
    assert.strictEqual(r.discountAmount, 0);
    assert.strictEqual(r.netAmount, 1000);
  });

  test('normalizeDiscountType coerces values', () => {
    assert.strictEqual(normalizeDiscountType('percentage'), 'percentage');
    assert.strictEqual(normalizeDiscountType('amount'), 'amount');
    assert.strictEqual(normalizeDiscountType(''), 'none');
    assert.strictEqual(normalizeDiscountType(null), 'none');
    assert.strictEqual(normalizeDiscountType(undefined), 'none');
    assert.strictEqual(normalizeDiscountType('invalid'), 'none');
  });

  test('computeFixedDiscountFromTargetPrice computes discount cleanly for target final price', () => {
    assert.deepStrictEqual(computeFixedDiscountFromTargetPrice(6000, 4550), {
      discountAmount: 1450,
      netAmount: 4550,
    });
    assert.deepStrictEqual(computeFixedDiscountFromTargetPrice(6380, 4555), {
      discountAmount: 1825,
      netAmount: 4555,
    });
    assert.deepStrictEqual(computeFixedDiscountFromTargetPrice(6000, 7500), {
      discountAmount: 0,
      netAmount: 6000,
    });
    assert.deepStrictEqual(computeFixedDiscountFromTargetPrice(6000, 0), {
      discountAmount: 6000,
      netAmount: 0,
    });
  });

  test('buildSyncedEditPaymentUpdates auto-updates discount when editing paid amount', () => {
    const edited = buildSyncedEditPaymentUpdates(
      { amount: 6380, originalAmount: 6380, amount_paid: 6380, remainingBalance: 0, isPartialPayment: false },
      4555
    );
    assert.strictEqual(edited.amount, 4555);
    assert.strictEqual(edited.amount_paid, 4555);
    assert.strictEqual(edited.originalAmount, 6380);
    assert.strictEqual(edited.discountType, 'amount');
    assert.strictEqual(edited.discountValue, 1825);
    assert.strictEqual(edited.remainingBalance, 0);

    const partial = buildSyncedEditPaymentUpdates(
      { amount: 6380, originalAmount: 6380, amount_paid: 2000, remainingBalance: 4380, isPartialPayment: true },
      3000,
      { applyDifferenceAsDiscount: false }
    );
    assert.strictEqual(partial.amount, 3000);
    assert.strictEqual(partial.remainingBalance, 1000);
    assert.strictEqual(partial.amount_paid, 2000);
  });

  test('resolveUpgradePreviousPaymentSummary sums multi-payment RedGITS history & subtracts full paid credit cleanly', () => {
    const ranaSummary = resolveUpgradePreviousPaymentSummary({
      clientPackages: [
        {
          id: 'redgits-1336',
          packageName: 'Early Bird [3 Months]',
          hierarchy: 'Primary',
          status: 'Active',
          startDate: '2026-08-14',
          endDate: '2026-12-06',
          paidAmount: 1650,
          pricePaid: 9650,
        },
        {
          id: 'redgits-14487',
          packageName: 'Early Bird [3 Months] ( 14487 )',
          hierarchy: 'Primary',
          status: 'Active',
          startDate: '2026-08-14',
          endDate: '2026-12-06',
          paidAmount: 8000,
        },
      ],
      clientPackageType: 'Early Bird [3 Months]',
      clientPayments: [
        { id: 'old-cycle-pay', amount: 5000, date: '2025-05-01', packageType: 'Early Bird [3 Months]', status: 'paid' },
        { id: 'redgits-sub-32319-1', amount: 1650, amount_paid: 1650, date: '2026-08-14', method: 'Cash', packageType: 'Early Bird [3 Months]', status: 'paid' },
        { id: 'redgits-fin-32319-14487', amount: 8000, amount_paid: 8000, date: '2026-08-14', method: 'Cash', packageType: 'Early Bird [3 Months] ( 14487 )', status: 'paid' },
      ],
      systemPackages: [
        { name: 'Early Bird [3 Months]', price: 9650, category: 'Membership', hierarchy: 'Primary' },
        { name: 'Early Bird [Basic]', price: 37500, category: 'Membership', hierarchy: 'Primary' },
      ],
      upgradeDateStr: '2026-12-06',
    });

    assert.strictEqual(ranaSummary.currentPackageName, 'Early Bird [3 Months]');
    assert.strictEqual(ranaSummary.actualAmountPaid, 9650);
    assert.strictEqual(ranaSummary.paidSource, 'payments');
    assert.strictEqual(ranaSummary.matchedPayments.length, 2);
    assert.strictEqual(ranaSummary.proration.daysRemaining, 0);
    assert.strictEqual(ranaSummary.proration.proratedCredit, 0);

    const fullCredit = resolveSelectedUpgradeCredit(ranaSummary, 'full_paid', '');
    assert.strictEqual(fullCredit, 9650);
    const upgradeCalc = calculatePricing({ grossAmount: 37500, upgradeCredit: fullCredit, discountType: 'none' });
    assert.strictEqual(upgradeCalc.valid, true);
    assert.strictEqual(upgradeCalc.netAmount, 27850);
    assert.strictEqual(upgradeCalc.discountAmount, 0);

    assert.strictEqual(resolveSelectedUpgradeCredit(ranaSummary, 'prorated', ''), 0);
    assert.strictEqual(resolveSelectedUpgradeCredit(ranaSummary, 'custom', '5000'), 5000);
    assert.strictEqual(resolveSelectedUpgradeCredit(ranaSummary, 'custom', ''), 0);
  });

  test('resolveUpgradePreviousPaymentSummary prefers active Primary over Secondary & falls back safely', () => {
    const pkgRecordOnly = resolveUpgradePreviousPaymentSummary({
      clientPackages: [
        { id: 'sgf-1', packageName: 'SGF - 12 Sessions', category: 'SGF', hierarchy: 'Secondary', status: 'Active', paidAmount: 3750, startDate: '2026-11-01', endDate: '2026-12-01' },
        { id: 'mem-1', packageName: 'Basic Membership', category: 'Membership', hierarchy: 'Primary', status: 'Active', paidAmount: 25000, startDate: '2026-10-01', endDate: '2027-10-01' },
      ],
      clientPayments: [],
      systemPackages: [
        { name: 'Basic Membership', price: 37500, category: 'Membership', hierarchy: 'Primary' },
      ],
      upgradeDateStr: '2026-12-06',
    });
    assert.strictEqual(pkgRecordOnly.currentPackageName, 'Basic Membership');
    assert.strictEqual(pkgRecordOnly.actualAmountPaid, 25000);
    assert.strictEqual(pkgRecordOnly.paidSource, 'package_record');

    const catalogFallback = resolveUpgradePreviousPaymentSummary({
      clientPackages: [{ id: 'mem-2', packageName: 'Basic Membership', status: 'Active' }],
      clientPayments: [],
      systemPackages: [{ name: 'Basic Membership', price: 37500, category: 'Membership', hierarchy: 'Primary' }],
    });
    assert.strictEqual(catalogFallback.actualAmountPaid, 37500);
    assert.strictEqual(catalogFallback.paidSource, 'catalog_fallback');
  });

  console.log('\nAll pricing tests passed ✅');
}

runPricingTests();
