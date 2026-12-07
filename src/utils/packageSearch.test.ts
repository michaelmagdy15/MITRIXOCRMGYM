import assert from 'node:assert/strict';
import { Package } from '../types';
import { normalizePackageSearchText, rankPackagesForSearch } from './packageSearch';

const samplePackages: Package[] = [
  {
    id: 'p1',
    name: '16 Sessions - Group PT from 3 to 5 Persons',
    price: 7650,
    sessions: 16,
    expiryDays: 30,
    category: 'Personal Training',
    type: 'Group',
    hierarchy: 'Secondary',
  },
  {
    id: 'p2',
    name: '12 Sessions - PT 1 on 1 [ C.Bezo ]',
    price: 15900,
    sessions: 12,
    expiryDays: 30,
    category: 'Personal Training',
    type: 'Group',
    hierarchy: 'Secondary',
  },
  {
    id: 'p3',
    name: '6 Months Membership',
    price: 20300,
    sessions: 180,
    expiryDays: 180,
    category: 'Membership',
    type: 'Group',
    hierarchy: 'Primary',
  },
  {
    id: 'p4',
    name: '4 Sessions MAT PILATES',
    price: 2200,
    sessions: 4,
    expiryDays: 30,
    category: 'Classes',
    type: 'Group',
    hierarchy: 'Secondary',
  },
  {
    id: 'p5',
    name: 'Early Bird [3 Months]',
    price: 9650,
    sessions: 90,
    expiryDays: 90,
    category: 'Membership',
    type: 'Group',
    hierarchy: 'Primary',
  },
  {
    id: 'p6',
    name: 'SGF - 8 Sessions Group Class',
    price: 3050,
    sessions: 8,
    expiryDays: 30,
    category: 'SGF',
    type: 'Group',
    hierarchy: 'Secondary',
  },
];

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

test('normalizePackageSearchText expands shorthands and punctuation cleanly', () => {
  assert.ok(normalizePackageSearchText('16s PT 3-5').includes('16 sessions'));
  assert.ok(normalizePackageSearchText('PT 1on1 [C.Bezo]').includes('1 on 1'));
  assert.ok(normalizePackageSearchText('earlybird').includes('early bird'));
});

test('matches Group PT packages even when searching "pt 16" or "16s pt"', () => {
  const r1 = rankPackagesForSearch(samplePackages, 'pt 16');
  assert.equal(r1[0]?.pkg.id, 'p1');
  const r2 = rankPackagesForSearch(samplePackages, '16s pt');
  assert.equal(r2[0]?.pkg.id, 'p1');
});

test('tolerates typos like "memebrship 6m", "piltes", "16 sesions", "bezo 12"', () => {
  assert.equal(rankPackagesForSearch(samplePackages, 'memebrship 6m')[0]?.pkg.id, 'p3');
  assert.equal(rankPackagesForSearch(samplePackages, 'piltes')[0]?.pkg.id, 'p4');
  assert.equal(rankPackagesForSearch(samplePackages, '16 sesions')[0]?.pkg.id, 'p1');
  assert.equal(rankPackagesForSearch(samplePackages, 'bezo 12')[0]?.pkg.id, 'p2');
});

test('supports glued shorthand like "1on1" and "earlybird"', () => {
  assert.equal(rankPackagesForSearch(samplePackages, '1on1')[0]?.pkg.id, 'p2');
  assert.equal(rankPackagesForSearch(samplePackages, 'earlybird')[0]?.pkg.id, 'p5');
});

test('partial multi-token fallback still returns closest package instead of 0 results', () => {
  const res = rankPackagesForSearch(samplePackages, 'pilates xyzunknown');
  assert.ok(res.length > 0);
  assert.equal(res[0]?.pkg.id, 'p4');
});

console.log(`\nAll ${passed} packageSearch tests passed.`);
