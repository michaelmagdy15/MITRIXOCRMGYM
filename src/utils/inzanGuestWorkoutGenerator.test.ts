import assert from 'node:assert/strict';
import { generateInzanGuestWorkout } from './inzanGuestWorkoutGenerator';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

test('Generates structured 4-block bodyweight protocol for home & travel', () => {
  const plan = generateInzanGuestWorkout({
    gender: 'male',
    goal: 'strength',
    durationMin: 30,
    location: 'travel_hotel',
  });
  assert.equal(plan.blocks.length, 4);
  assert.equal(plan.headline, 'STRENGTH · 30 MIN');
  assert.ok(plan.blocks[1]!.exercises.every((e) => e.setsReps.startsWith('4 ×')));
});

test('Adapts volume cleanly for 20 vs 45 min durations', () => {
  const shortPlan = generateInzanGuestWorkout({
    gender: 'female',
    goal: 'mobility',
    durationMin: 20,
    location: 'home',
  });
  const longPlan = generateInzanGuestWorkout({
    gender: 'female',
    goal: 'fat_loss',
    durationMin: 45,
    location: 'home',
  });
  assert.ok(shortPlan.blocks[1]!.exercises[0]!.setsReps.startsWith('3 ×'));
  assert.ok(longPlan.blocks[1]!.exercises[0]!.setsReps.startsWith('5 ×'));
});

console.log(`ALL ${passed} GUEST WORKOUT GENERATOR TESTS PASSED`);
