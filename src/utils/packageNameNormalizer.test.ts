import assert from 'node:assert/strict';
import { mapOldToNewPackage } from './packageNameNormalizer';

let passed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    console.log(`PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`FAIL: ${name}`);
    throw err;
  }
}

test('Inzan tenant preserves exact package names without Strike Boxing rewriting', () => {
  const cases = [
    '16 Sessions - Group PT from 3 to 5 Persons',
    '12 Sessions - Group PT from 3 to 5 Persons',
    '8 Sessions Group Class',
    '3 Free PT Sessions',
    '12 Sessions Nutrition',
    '16 Sessions - PT 1 on 1',
    '6 Months Membership',
  ];
  for (const pkgName of cases) {
    assert.equal(mapOldToNewPackage(pkgName, {}, 'inzanathletics'), pkgName);
  }
});

test('Non-Inzan tenant preserves legacy Strike Boxing shorthand mappings', () => {
  assert.equal(mapOldToNewPackage('16 Sessions', {}, 'strike'), '20 S PT');
  assert.equal(mapOldToNewPackage('10 S GT (ADULTS)', {}, ''), '10 S GT (Adult)');
  assert.equal(mapOldToNewPackage('10 S KIDS/JUNIORS', { memberCategory: 'Kids' }, 'strike'), '10 S GT (Kids)');
});

console.log(`\nAll ${passed} packageNameNormalizer tests passed.`);
