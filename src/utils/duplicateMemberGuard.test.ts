import assert from 'node:assert/strict';
import { findPotentialDuplicateMembers } from './duplicateMemberGuard';

const pool = [
  {
    id: 'm1',
    name: 'Ahmed Tarek Hassan',
    phone: '01012345678',
    normalized_phone: '+201012345678',
    nationalId: '29901012101234',
    email: 'ahmed@inzan.com',
    status: 'Active' as const,
  },
  {
    id: 'm2',
    name: 'Mariam Khaled',
    phone: '01155556666',
    status: 'Expired' as const,
  },
  {
    id: 'm1-dup',
    name: 'Ahmed Tarek',
    phone: '01012345678',
    mergedInto: 'm1',
  } as any,
];

// 1. Catches Egyptian phone formats and skips merged duplicates
{
  const hits = findPotentialDuplicateMembers({ phone: '+20 101 234 5678' }, pool);
  assert.equal(hits.length, 1);
  assert.equal(hits[0]!.client.id, 'm1');
  assert.equal(hits[0]!.reason, 'Exact Phone');
}

// 2. Catches National ID and Email duplicates
{
  const natHits = findPotentialDuplicateMembers({ nationalId: '2990101-2101234' }, pool);
  assert.equal(natHits[0]!.reason, 'Exact National ID');

  const emailHits = findPotentialDuplicateMembers({ email: 'AHMED@inzan.com' }, pool);
  assert.equal(emailHits[0]!.reason, 'Exact Email');
}

// 3. Catches multi-word full name overlap without noise on single first name
{
  const singleToken = findPotentialDuplicateMembers({ name: 'Mariam' }, pool);
  assert.equal(singleToken.length, 0);

  const fullHits = findPotentialDuplicateMembers({ name: 'mariam khaled' }, pool);
  assert.equal(fullHits.length, 1);
  assert.equal(fullHits[0]!.reason, 'Similar Name');
}

console.log('All duplicateMemberGuard tests passed.');
