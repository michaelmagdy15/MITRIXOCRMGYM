import assert from 'node:assert/strict';
import { validateMemberNationalIdAndScan } from './validationRules';
import { calculatePricing, getEffectivePaymentCollected } from './pricing';

// 1. National ID & scan are optional when requireNationalId / requireScan are false (default CRM flow)
{
  const emptyRes = validateMemberNationalIdAndScan(null, '', '', {
    requireScan: false,
    requireNationalId: false,
  });
  assert.equal(emptyRes.valid, true);

  const defaultOptsRes = validateMemberNationalIdAndScan(null, '', '');
  assert.equal(defaultOptsRes.valid, true);

  // Valid Passport is also accepted when entered alongside optional settings
  const passportRes = validateMemberNationalIdAndScan(null, 'A12345678', '');
  assert.equal(passportRes.valid, true);

  // Valid 14-digit Egyptian National ID still parses cleanly
  const natRes = validateMemberNationalIdAndScan(null, '30501130106335', '');
  assert.equal(natRes.valid, true);
}

// 2. Upgrade pricing & payment collection clarity (Omar Osama screenshot scenario)
{
  // Catalog package = 37,500 LE, prorated 5d/30d of 6,000 LE = 1,000 LE upgrade credit -> Net Due = 36,500 LE
  const partialUpgrade = calculatePricing({
    grossAmount: 37500,
    upgradeCredit: 1000,
    amountPaid: 21849.96,
  });
  assert.equal(partialUpgrade.valid, true);
  assert.equal(partialUpgrade.chargeBeforeDiscount, 36500);
  assert.equal(partialUpgrade.netAmount, 36500);
  assert.equal(partialUpgrade.amountPaid, 21849.96);
  assert.equal(partialUpgrade.remainingBalance, 14650.04);

  // Effective collected revenue displayed on Payments table / receipts / reports is 21,849.96 LE (NOT 36,500 LE)
  assert.equal(
    getEffectivePaymentCollected({ amount: partialUpgrade.netAmount, amount_paid: partialUpgrade.amountPaid }),
    21849.96
  );

  // When staff chooses "Set Final Price to 21,849.96 (Discount 14,650.04 — 0 Debt)"
  const discountedUpgrade = calculatePricing({
    grossAmount: 37500,
    upgradeCredit: 1000,
    discountType: 'amount',
    discountValue: 14650.04,
    discountReasonText: 'Agreed upgrade price',
  });
  assert.equal(discountedUpgrade.valid, true);
  assert.equal(discountedUpgrade.netAmount, 21849.96);
  assert.equal(discountedUpgrade.amountPaid, 21849.96);
  assert.equal(discountedUpgrade.remainingBalance, 0);
}

console.log('upgradeAndNationalId tests passed (all assertions green).');
