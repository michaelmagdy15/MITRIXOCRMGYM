import assert from 'node:assert/strict';
import { getGuardedWorkoutSections, groupWorkoutSections } from './workoutGuard';

// 1. Empty workout returns empty guarded state
{
  const view = getGuardedWorkoutSections([], 1, true);
  assert.equal(view.totalSections, 0);
  assert.equal(view.visibleSections.length, 0);
  assert.equal(view.lockedSections.length, 0);
  assert.equal(view.isFullyUnlocked, true);
}

// 2. Explicit .section / .blockName grouping preserves order and names
{
  const exercises = [
    { name: 'Foam Roll', section: 'Mobility' },
    { name: 'Band Pull-Apart', section: 'Mobility' },
    { name: 'Back Squat', blockName: 'Strength' },
    { name: 'RDL', blockName: 'Strength' },
    { name: 'Sled Push', section: 'Finisher' },
  ];
  const sections = groupWorkoutSections(exercises);
  assert.equal(sections.length, 3);
  assert.equal(sections[0].title, 'Mobility');
  assert.equal(sections[0].exercises.length, 2);
  assert.equal(sections[1].title, 'Strength');
  assert.equal(sections[2].title, 'Finisher');
}

// 3. Automatic chunking for 2, 5, and 8 exercises
{
  const two = groupWorkoutSections([{ name: 'A' }, { name: 'B' }]);
  assert.equal(two.length, 2);
  assert.equal(two[0].title, 'Section 1');
  assert.equal(two[1].title, 'Section 2');

  const five = groupWorkoutSections([1, 2, 3, 4, 5].map((n) => ({ name: `Ex ${n}` })));
  assert.equal(five.length, 3);
  assert.equal(five[0].title, 'Section 1: Warm-Up & Primer');
  assert.equal(five[1].title, 'Section 2: Main Block');
  assert.equal(five[2].title, 'Section 3: Strength / Accessory');
  assert.equal(five[2].exercises.length, 1);

  const eight = groupWorkoutSections([1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ name: `Ex ${n}` })));
  assert.equal(eight.length, 4);
  assert.equal(eight[3].title, 'Section 4: Conditioning / Finisher');
}

// 4. Strict hiding when guardEnabled = true & unlockedCount = 1
{
  const list = [1, 2, 3, 4, 5, 6].map((n) => ({ name: `Ex ${n}` }));
  const lockedView = getGuardedWorkoutSections(list, 1, true);
  assert.equal(lockedView.totalSections, 3);
  assert.equal(lockedView.visibleSections.length, 1);
  assert.equal(lockedView.lockedSections.length, 2);
  assert.equal(lockedView.isFullyUnlocked, false);

  // Progressive unlock to 2
  const stepTwo = getGuardedWorkoutSections(list, 2, true);
  assert.equal(stepTwo.unlockedCount, 2);
  assert.equal(stepTwo.visibleSections.length, 2);
  assert.equal(stepTwo.lockedSections.length, 1);
  assert.equal(stepTwo.isFullyUnlocked, false);

  // Clamp above max sections
  const clamped = getGuardedWorkoutSections(list, 99, true);
  assert.equal(clamped.unlockedCount, 3);
  assert.equal(clamped.visibleSections.length, 3);
  assert.equal(clamped.lockedSections.length, 0);
  assert.equal(clamped.isFullyUnlocked, true);
}

// 5. Full visibility when guardEnabled = false
{
  const list = [1, 2, 3, 4, 5, 6].map((n) => ({ name: `Ex ${n}` }));
  const openView = getGuardedWorkoutSections(list, 1, false);
  assert.equal(openView.totalSections, 3);
  assert.equal(openView.visibleSections.length, 3);
  assert.equal(openView.lockedSections.length, 0);
  assert.equal(openView.isFullyUnlocked, true);
}

console.log('workoutGuard.test.ts: all 5 test suites passed!');
