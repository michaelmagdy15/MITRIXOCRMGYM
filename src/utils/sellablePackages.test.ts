import assert from 'node:assert/strict';
import {
  isInternalComplimentaryPackageName,
  isJunkOrPlaceholderPackageName,
  isSellableSalesPackage,
} from './sellablePackages';

// Junk / placeholder names
for (const bad of ['', '   ', '105', '108', '113', '40', '60', '61', 'Package Code', '  package code  ']) {
  assert.equal(isJunkOrPlaceholderPackageName(bad), true, `Expected junk name: "${bad}"`);
}
for (const good of ['1 Month Membership', '12 PT Sessions', 'Recovery Upper Body', '36 Sessions Physio']) {
  assert.equal(isJunkOrPlaceholderPackageName(good), false, `Expected valid name: "${good}"`);
}

// Complimentary / VIP invitation names
assert.equal(isInternalComplimentaryPackageName('1 month Complimentary'), true);
assert.equal(isInternalComplimentaryPackageName('3 months Complimentary'), true);
assert.equal(isInternalComplimentaryPackageName('Vip Invitation'), true);
assert.equal(isInternalComplimentaryPackageName('Annual Membership'), false);

// Full sellable checks
assert.equal(isSellableSalesPackage({ name: '105', price: 0, category: 'Group' as any }), false);
assert.equal(isSellableSalesPackage({ name: '105', price: 1500, category: 'Group' as any }), false);
assert.equal(isSellableSalesPackage({ name: 'Package Code', price: 0 }), false);
assert.equal(isSellableSalesPackage({ name: '1 Session Physio', price: 0 }), false);
assert.equal(isSellableSalesPackage({ name: 'Recovery Upper Body', price: 0 }), false);
assert.equal(isSellableSalesPackage({ name: 'Annual Membership [PT ONLY]', price: 0 }), false);
assert.equal(isSellableSalesPackage({ name: 'Vip Invitation', price: 0 }), false);
assert.equal(isSellableSalesPackage({ name: '1 month Complimentary', price: 0 }), false);
assert.equal(isSellableSalesPackage({ name: '1 month Complimentary', price: 100 }), false);
assert.equal(
  isSellableSalesPackage({ name: '1 Month Membership', price: 2500, isActive: false }),
  false
);
assert.equal(
  isSellableSalesPackage({ name: '1 Month Membership', price: 2500, archivedAt: '2026-01-01' }),
  false
);
assert.equal(
  isSellableSalesPackage({ name: '1 Month Membership', price: 2500, isDeleted: true } as any),
  false
);
assert.equal(
  isSellableSalesPackage({ name: '1 Month Membership', price: 2500, status: 'Hold' as any }),
  false
);

// Valid sellable packages
assert.equal(isSellableSalesPackage({ name: '1 Month Membership', price: 2500, isActive: true }), true);
assert.equal(isSellableSalesPackage({ name: '12 PT Sessions', price: 12000 }), true);

// Opt-in flags
assert.equal(
  isSellableSalesPackage({ name: '1 month Complimentary', price: 0 }, { allowZeroPrice: true, allowComplimentary: true }),
  true
);

console.log('sellablePackages tests passed (100%).');
