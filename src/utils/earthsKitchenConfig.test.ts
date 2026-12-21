import assert from 'node:assert/strict';
import {
  computeCartMacros,
  getSmartKitchenRecommendations,
  isKitchenOnlyPayment,
  mergeEarthsKitchenMenu,
  sortKitchenOrdersNewestFirst,
} from './earthsKitchenConfig';
import { EARTHS_KITCHEN_CATEGORIES } from '../data/earthsKitchenMenu';

// 1. Verify all 12 official PDF categories & key new items exist
assert.equal(EARTHS_KITCHEN_CATEGORIES.length, 12);
const base = mergeEarthsKitchenMenu(null);
assert.ok(base.items.find((i) => i.id === 'ek-tamr-tahini')?.macros?.protein === 38);
assert.ok(base.items.find((i) => i.id === 'ek-banana-protein-cold-foam-latte')?.macros?.calories === 336);
assert.ok(base.items.find((i) => i.id === 'ek-custom-oat-jar')?.isOatBarBuilder === true);
assert.ok(base.items.find((i) => i.id === 'ek-molten-lava')?.tags?.includes('sugar_free'));
assert.ok(base.items.find((i) => i.id === 'ek-tres-leches')?.macros?.protein === 25);
assert.ok(base.items.find((i) => i.id === 'ek-mini-pancakes')?.choices?.options.length === 2);
assert.ok(base.items.find((i) => i.id === 'ek-date-cake'));
assert.ok(base.items.find((i) => i.id === 'ek-protein-puffs'));
assert.ok(base.oatBarAddons.length === 5);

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

// 3. Visbody-aware smart recommendations
const recCut = getSmartKitchenRecommendations(merged.items, {
  goal: 'auto',
  latestInBody: { bodyFat: 28, visceralFatLevel: 11 },
});
assert.equal(recCut.resolvedGoal, 'lean_cut');
assert.equal(recCut.matchedFromVisbody, true);
assert.ok(recCut.items.length > 0 && recCut.items.every((i) => !i.isOutOfStock));

const recGain = getSmartKitchenRecommendations(merged.items, {
  goal: 'auto',
  latestInBody: { bodyFat: 12 },
});
assert.equal(recGain.resolvedGoal, 'muscle_gain');
assert.equal(recGain.items[0]?.id, 'ek-nutz-for-gainz');

const recPre = getSmartKitchenRecommendations(merged.items, { goal: 'pre_workout' });
assert.equal(recPre.resolvedGoal, 'pre_workout');
assert.ok(!recPre.items.some((i) => i.id === 'ek-pre-pump'), 'Out-of-stock Pre Pump must be skipped');

// 4. Live Cart Macro calculator (includes Protein Scoop +24g P / +110 cal)
const macros = computeCartMacros([
  {
    item: matcha,
    qty: 1,
    addons: [{ proteinBonus: 24, caloriesBonus: 110 }],
  },
]);
assert.equal(macros.calories, 444);
assert.equal(macros.protein, 56);
assert.equal(macros.carbs, 36);
assert.equal(macros.fat, 8);

// 5. Sorting fallback handles legacy orders with only orderedAt alongside createdAt
const sorted = sortKitchenOrdersNewestFirst([
  { id: 'old', orderedAt: '2026-12-20T09:00:00.000Z' },
  { id: 'new_mobile', orderedAt: '2026-12-21T12:00:00.000Z' },
  { id: 'newest_pos', createdAt: '2026-12-21T13:30:00.000Z', orderedAt: '2026-12-21T13:30:00.000Z' },
]);
assert.deepEqual(
  sorted.map((o) => o.id),
  ['newest_pos', 'new_mobile', 'old']
);

// 6. Kitchen-only payment filter keeps memberships / PT / corporate strictly excluded
assert.equal(isKitchenOnlyPayment({ package_category_type: 'Juice Bar' }), true);
assert.equal(isKitchenOnlyPayment({ packageType: "Earth's Kitchen POS" }), true);
assert.equal(isKitchenOnlyPayment({ sales_rep_id: 'earths_kitchen_kiosk' }), true);
assert.equal(isKitchenOnlyPayment({ packageType: 'Protein Shake' }), true);
assert.equal(isKitchenOnlyPayment({ package_category_type: 'Membership', packageType: '12 Months VIP' }), false);
assert.equal(isKitchenOnlyPayment({ package_category_type: 'PT', packageType: '16 PT Sessions' }), false);

console.log('earthsKitchenConfig.test.ts: ALL TESTS PASSED');
