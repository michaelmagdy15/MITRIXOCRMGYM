import assert from 'node:assert/strict';
import {
  isKitchenOnlyPayment,
  mergeEarthsKitchenMenu,
  sortKitchenOrdersNewestFirst,
} from './earthsKitchenConfig';

// 1. Default menu returns all base items in stock
const base = mergeEarthsKitchenMenu(null);
assert.ok(base.items.length > 10);
assert.equal(base.items.filter((i) => i.isOutOfStock).length, 0);

// 2. Price overrides + out-of-stock + custom item + addon override
const merged = mergeEarthsKitchenMenu({
  priceOverrides: { 'ek-big-matcha-energy': 240 },
  outOfStockIds: ['ek-pre-pump'],
  addonPriceOverrides: { 'addon-creatine': 75 },
  customItems: [
    {
      id: 'ek-custom-date-shake',
      name: 'Cairo Date Protein Shake',
      category: 'Protein Shakes',
      price: 195,
      supportsAddons: true,
    },
  ],
});

const matcha = merged.items.find((i) => i.id === 'ek-big-matcha-energy');
assert.equal(matcha?.price, 240);
assert.equal(matcha?.basePrice, 200);
assert.equal(matcha?.isOutOfStock, false);

const prepump = merged.items.find((i) => i.id === 'ek-pre-pump');
assert.equal(prepump?.isOutOfStock, true);

const custom = merged.items.find((i) => i.id === 'ek-custom-date-shake');
assert.equal(custom?.name, 'Cairo Date Protein Shake');
assert.equal(custom?.isCustom, true);

const creatine = merged.addons.find((a) => a.id === 'addon-creatine');
assert.equal(creatine?.price, 75);

// 3. Sorting fallback handles legacy orders with only orderedAt alongside createdAt
const sorted = sortKitchenOrdersNewestFirst([
  { id: 'old', orderedAt: '2026-12-20T09:00:00.000Z' },
  { id: 'new_mobile', orderedAt: '2026-12-21T12:00:00.000Z' },
  { id: 'newest_pos', createdAt: '2026-12-21T13:30:00.000Z', orderedAt: '2026-12-21T13:30:00.000Z' },
]);
assert.deepEqual(
  sorted.map((o) => o.id),
  ['newest_pos', 'new_mobile', 'old']
);

// 4. Kitchen-only payment filter keeps memberships / PT / corporate strictly excluded
assert.equal(isKitchenOnlyPayment({ package_category_type: 'Juice Bar' }), true);
assert.equal(isKitchenOnlyPayment({ packageType: "Earth's Kitchen POS" }), true);
assert.equal(isKitchenOnlyPayment({ sales_rep_id: 'earths_kitchen_kiosk' }), true);
assert.equal(isKitchenOnlyPayment({ packageType: 'Protein Shake' }), true);
assert.equal(isKitchenOnlyPayment({ package_category_type: 'Membership', packageType: '12 Months VIP' }), false);
assert.equal(isKitchenOnlyPayment({ package_category_type: 'PT', packageType: '16 PT Sessions' }), false);

console.log('earthsKitchenConfig.test.ts: ALL TESTS PASSED');
