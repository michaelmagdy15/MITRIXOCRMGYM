import assert from 'node:assert/strict';
import {
  DEFAULT_INZAN_NUTRITION_PROFILE,
  DEFAULT_MARKET_PICKS,
  INZAN_FOOD_GROUPS,
  INZAN_NUTRITION_PRINCIPLES,
  buildProfileOverridesFromClient,
  calculateInzanNutritionTargets,
  formatMarketListText,
} from './inzanNutritionCalculator';

// 1. Default profile produces exact values from the INZAN nutrition guidelines artifact
{
  const res = calculateInzanNutritionTargets(DEFAULT_INZAN_NUTRITION_PROFILE);
  assert.equal(res.valid, true);
  assert.equal(Math.round(res.bmr), 1768);
  assert.equal(Math.round(res.tdee), 2430);
  assert.equal(res.kcal, 1950);
  assert.equal(res.protein, 160);
  assert.equal(res.fat, 43);
  assert.equal(res.carb, 231);
  assert.equal(res.waterLiters, 3);
  assert.equal(res.preWorkoutRatio, '1 : 2');
  assert.equal(res.raisedToFloor, false);
  assert.deepEqual(res.workoutRatios, [2]);
  assert.equal(res.macros.length, 3);
}

// 2. Low-weight female fat loss triggers safe 1200 kcal floor
{
  const res = calculateInzanNutritionTargets({
    client: 'Sara',
    sex: 'f',
    age: 26,
    ht: 155,
    wt: 45,
    freq: '1.2',
    type: 'end',
    int: 'low',
    goal: 'loss',
  });
  assert.equal(res.valid, true);
  assert.equal(res.floor, 1200);
  assert.equal(res.raisedToFloor, true);
  assert.equal(res.kcal, 1200);
  assert.equal(res.preWorkoutRatio, '1 : 3');
  assert.ok(res.kcalNote.includes('(raised to a safe minimum)'));
}

// 3. High intensity bumps gPerKg by +0.1 when below 2.0 (maintain 1.6 -> 1.7)
{
  const res = calculateInzanNutritionTargets({
    ...DEFAULT_INZAN_NUTRITION_PROFILE,
    wt: 80,
    freq: '1.725',
    type: 'mix',
    int: 'high',
    goal: 'keep',
  });
  assert.equal(res.valid, true);
  assert.equal(Number(res.gPerKg.toFixed(1)), 1.7);
  assert.equal(res.protein, 136);
  assert.equal(res.waterLiters, 3.25);
  assert.deepEqual(res.workoutRatios, [2, 3]);
  assert.equal(res.preWorkoutRatio, '1 : 2–3');
}

// 4. Out-of-bounds profile returns valid: false
{
  const badAge = calculateInzanNutritionTargets({ ...DEFAULT_INZAN_NUTRITION_PROFILE, age: 10 });
  assert.equal(badAge.valid, false);
  assert.equal(badAge.macros.length, 0);

  const badWeight = calculateInzanNutritionTargets({ ...DEFAULT_INZAN_NUTRITION_PROFILE, wt: 20 });
  assert.equal(badWeight.valid, false);
}

// 5. Principles & food groups match handbook specification
assert.equal(INZAN_NUTRITION_PRINCIPLES.length, 8);
assert.equal(INZAN_FOOD_GROUPS.length, 5);
const totalFoodEntries = INZAN_FOOD_GROUPS.reduce((sum, g) => sum + g.foods.length, 0);
assert.equal(totalFoodEntries, 55);

// 6. Market list formatter handles client name and shared "Nuts" across Protein & Fat
{
  const txtNamed = formatMarketListText(['Chicken breast', 'Nuts', 'Broccoli'], 'Karim');
  assert.ok(txtNamed.startsWith('Market list for Karim\n\n'));
  assert.ok(txtNamed.includes('Vegetables\n- Broccoli'));
  assert.ok(txtNamed.includes('Protein\n- Chicken breast\n- Nuts'));
  assert.ok(txtNamed.includes('Fat\n- Nuts'));

  const txtDefault = formatMarketListText(DEFAULT_MARKET_PICKS);
  assert.ok(txtDefault.startsWith('Market list\n\n'));
  assert.ok(txtDefault.includes('Grains\n- Steel cut oats'));
}

// 7. Client profile overrides map gender, age, and latest body metrics safely
{
  const overrides = buildProfileOverridesFromClient(
    { name: 'Nour', gender: 'Female', age: 29 },
    { weight: 63.4, height: 168.2 }
  );
  assert.equal(overrides.client, 'Nour');
  assert.equal(overrides.sex, 'f');
  assert.equal(overrides.age, 29);
  assert.equal(overrides.ht, 168);
  assert.equal(overrides.wt, 63.5);
}

console.log('INZAN_NUTRITION_CALCULATOR_TESTS_PASS');
