import assert from 'node:assert/strict';
import { rankClientsForPicker } from './memberSearch';
import { rankPackagesForSearch } from './packageSearch';
import type { Package } from '../types';

const sampleClients = [
  {
    id: 'c_2821',
    memberId: '2821',
    name: 'mohamed magd',
    phone: '01004200782',
    status: 'Active',
  },
  {
    id: 'c_3663',
    memberId: '3663',
    name: 'Sandy',
    phone: '01282129357',
    status: 'Active',
  },
  {
    id: 'c_8210',
    memberId: '8210',
    name: 'Karim Nabil',
    phone: '01001112233',
    status: 'Active',
  },
  {
    id: 'c_821',
    memberId: '821',
    name: 'Tarek Hassan',
    phone: '01112223344',
    status: 'Expired',
  },
  {
    id: 'c_p20',
    memberId: 'P20',
    name: 'Ziad Samir',
    phone: '+201001234567',
    status: 'Active',
  },
  {
    id: 'c_deleted',
    memberId: '821',
    name: 'Deleted Ghost',
    phone: '01000000000',
    status: 'Active',
    isDeleted: true,
  },
  {
    id: 'c_merged',
    memberId: '821',
    name: 'Merged Ghost',
    phone: '01000000001',
    status: 'Merged',
    mergedInto: 'c_821',
  },
];

// 1. Exact ID "821" strictly ranks #821 first above #8210, #2821, and phone "01282129357"
{
  const res = rankClientsForPicker(sampleClients, '821', 40);
  assert.equal(res[0]?.client.id, 'c_821');
  assert.equal(res[0]?.exact, true);
  assert.equal(res[0]?.matchReason, 'Member ID');
  // #8210 (ID prefix) ranks above #2821 (ID substring), which ranks above phone substring "01282129357"
  const ids = res.map((r) => r.client.id);
  assert.ok(ids.indexOf('c_8210') < ids.indexOf('c_2821'));
  assert.ok(ids.indexOf('c_2821') < ids.indexOf('c_3663'));
  // Deleted & merged records are excluded
  assert.equal(ids.includes('c_deleted'), false);
  assert.equal(ids.includes('c_merged'), false);
}

// 2. Hash prefix "#821" & Arabic numerals "٨٢١" both resolve #821 at index 0
{
  assert.equal(rankClientsForPicker(sampleClients, '#821', 10)[0]?.client.id, 'c_821');
  assert.equal(rankClientsForPicker(sampleClients, '٨٢١', 10)[0]?.client.id, 'c_821');
}

// 3. Alphanumeric code "P20" matches Member ID P20 cleanly and does not collide with "+20" phones
{
  const res = rankClientsForPicker(sampleClients, 'P20', 10);
  assert.equal(res.length, 1);
  assert.equal(res[0]?.client.id, 'c_p20');
}

// 3b. RedGITS row ID collision: memberId 4705 (Lama) strictly ranks #1 above legacy redgitsId 4705 (Sayed)
{
  const sayed = {
    id: 'redgits-4705',
    memberId: 'O451',
    barcode: 'O451',
    cardId: '4705',
    redgitsId: '4705',
    secondaryBarcodes: ['O451', '4705'],
    name: 'Sayed el salamony',
    phone: '01066229228',
    status: 'Active',
  };
  const lama = {
    id: 'redgits-5575',
    memberId: '4705',
    barcode: 'Q1469',
    cardId: '5575',
    memberCode: '5575',
    redgitsId: '5575',
    secondaryBarcodes: ['4705', '5575', 'Q1469'],
    name: 'Lama Tourky',
    phone: '01210766336',
    status: 'Active',
  };
  const ranked = rankClientsForPicker([sayed, lama], '4705', 10);
  assert.equal(ranked[0]?.client.id, 'redgits-5575');
  assert.equal(ranked[0]?.matchReason, 'Member ID');
  assert.ok(ranked[0]!.score > ranked[1]!.score);
}

// 4. Smart Package Search tests
const samplePackages: Package[] = [
  {
    id: 'pkg-1m',
    name: '1 Month Gym Membership',
    category: 'Membership',
    hierarchy: 'Primary',
    sessions: -1,
    expiryDays: 30,
    price: 2500,
    branch: 'All Branches',
    type: 'Group',
  },
  {
    id: 'pkg-3m',
    name: '3 Months Gym Membership',
    category: 'Membership',
    hierarchy: 'Primary',
    sessions: -1,
    expiryDays: 90,
    price: 6000,
    branch: 'All Branches',
    type: 'Group',
  },
  {
    id: 'pkg-6m-am',
    name: 'Morning 6 Months Off-Peak Membership',
    category: 'Membership',
    hierarchy: 'Primary',
    sessions: -1,
    expiryDays: 180,
    price: 7200,
    branch: 'All Branches',
    type: 'Group',
    isTimeRestricted: true,
    allowedStartTime: '06:00',
    allowedEndTime: '14:00',
  },
  {
    id: 'pkg-pt-12',
    name: '12 PT Sessions',
    category: 'Personal Training',
    hierarchy: 'Secondary',
    sessions: 12,
    expiryDays: 60,
    price: 9000,
    branch: 'All Branches',
    type: 'Private',
  },
  {
    id: 'pkg-sgf-8',
    name: 'SGF - 8 Sessions',
    category: 'SGF',
    hierarchy: 'Secondary',
    sessions: 8,
    expiryDays: 30,
    price: 3800,
    branch: 'All Branches',
    type: 'Group',
  },
  {
    id: 'pkg-drop',
    name: 'Single Day Pass',
    category: 'Complimentary',
    hierarchy: 'Secondary',
    sessions: 1,
    expiryDays: 1,
    price: 400,
    branch: 'All Branches',
    type: 'Group',
  },
];

assert.equal(rankPackagesForSearch(samplePackages, 'pt 12')[0]?.pkg.id, 'pkg-pt-12');
assert.equal(rankPackagesForSearch(samplePackages, '3m')[0]?.pkg.id, 'pkg-3m');
assert.equal(rankPackagesForSearch(samplePackages, 'morning 6m')[0]?.pkg.id, 'pkg-6m-am');
assert.equal(rankPackagesForSearch(samplePackages, 'drop')[0]?.pkg.id, 'pkg-drop');
assert.equal(rankPackagesForSearch(samplePackages, '2500')[0]?.pkg.id, 'pkg-1m');
assert.equal(rankPackagesForSearch(samplePackages, 'sgf')[0]?.pkg.id, 'pkg-sgf-8');
// Typo-tolerant fallback
assert.ok(rankPackagesForSearch(samplePackages, 'membeship').length > 0);

console.log('smartSearch tests passed (all assertions green).');
