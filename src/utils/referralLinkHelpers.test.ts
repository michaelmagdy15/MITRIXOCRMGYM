import assert from 'node:assert/strict';
import {
  buildReferralRelationships,
  buildReferrerLeaderboard,
  resolveReferralTargetClient,
  resolveReferrerClient,
} from './referralLinkHelpers';
import type { Client } from '../types';

const makeClient = (overrides: Partial<Client>): Client => ({
  id: 'c-1',
  name: 'Test Member',
  phone: '01000000000',
  status: 'Lead',
  branch: 'Garden 8',
  ...overrides,
});

const hostAli = makeClient({
  id: 'redgits-29708',
  name: 'Ali shahen',
  phone: '01011111111',
  status: 'Active',
  memberId: '5001',
  referrals: [
    {
      id: 'ref-1',
      leadClientId: 'xhaVaGuzdwTYSYXHuADl',
      leadCode: 'REF-558600',
      name: 'omar shahen',
      phone: '31640232026',
      createdAt: '2026-12-04T09:29:18.600Z',
    },
    {
      id: 'ref-2',
      leadClientId: 'lead-embedded-only',
      leadCode: 'REF-777888',
      name: 'Embedded Friend',
      phone: '01233334444',
      notes: 'Interested in 3M',
      createdAt: '2026-12-04T10:00:00.000Z',
    },
  ],
} as any);

const omarConverted = makeClient({
  id: 'xhaVaGuzdwTYSYXHuADl',
  name: 'omar shahen',
  phone: '31640232026',
  status: 'Active',
  stage: 'Converted',
  memberId: '5718',
  leadId: 'REF-558600',
  packageType: 'Drop In [Member Offer]',
  referredBy: 'redgits-29708',
  referredByMemberId: '5001',
  referredByName: 'Ali shahen',
  createdAt: '2026-12-04T09:29:18.600Z',
} as any);

const ahmedLeadByMemberId = makeClient({
  id: 'lead-2',
  name: 'Ahmed Mostafa',
  phone: '+201012345678',
  status: 'Lead',
  leadId: 'REF-991122',
  referredBy: '#5001',
  createdAt: '2026-12-03T12:00:00.000Z',
});

const selfRefMember = makeClient({
  id: 'member-self',
  name: 'Self Edge',
  phone: '01500000000',
  status: 'Active',
  memberId: '5100',
  referredBy: 'member-self',
});

const externalReferrerLead = makeClient({
  id: 'lead-ext',
  name: 'Laila Karim',
  phone: '01122223333',
  status: 'Expired',
  memberId: '4999',
  packageType: '3 Months',
  referredByName: 'Legacy Host Outside Cache',
  createdAt: '2026-11-20T09:00:00.000Z',
});

const clients: Client[] = [hostAli, omarConverted, ahmedLeadByMemberId, selfRefMember, externalReferrerLead];

// 1. Target lookup: ID, leadCode, normalized phone, and fresh-ID fallback
assert.equal(
  resolveReferralTargetClient({ leadClientId: 'xhaVaGuzdwTYSYXHuADl' }, clients).targetClientId,
  'xhaVaGuzdwTYSYXHuADl'
);
assert.equal(resolveReferralTargetClient({ leadCode: 'REF-991122' }, clients).targetClientId, 'lead-2');
assert.equal(resolveReferralTargetClient({ phone: '01012345678' }, clients).targetClientId, 'lead-2');
assert.equal(
  resolveReferralTargetClient({ guestClientId: 'fresh-lead-99', guestPhone: '01100000000' }, clients)
    .targetClientId,
  'fresh-lead-99'
);

// 2. Referrer resolution: doc ID, memberId (#5001), self-exclusion, and fallback label
const refOmar = resolveReferrerClient(omarConverted, clients);
assert.equal(refOmar.referrerClientId, 'redgits-29708');
assert.equal(refOmar.referrerLabel, 'Ali shahen');
assert.equal(refOmar.referrerMemberId, '5001');

const refAhmed = resolveReferrerClient(ahmedLeadByMemberId, clients);
assert.equal(refAhmed.referrerClientId, 'redgits-29708');
assert.equal(refAhmed.referrerLabel, 'Ali shahen');

const refSelf = resolveReferrerClient(selfRefMember, clients);
assert.equal(refSelf.referrerClientId, null);

const refExt = resolveReferrerClient(externalReferrerLead, clients);
assert.equal(refExt.referrerClientId, null);
assert.equal(refExt.referrerLabel, 'Legacy Host Outside Cache');

// 3. Unified "Who Referred Whom" relationship builder merges & deduplicates Pass 1 + Pass 2
const relationships = buildReferralRelationships(clients);
assert.equal(relationships.length, 4, 'Expected 4 unique referral relationships (deduped omar)');

const omarRel = relationships.find((r) => r.referredClientId === 'xhaVaGuzdwTYSYXHuADl');
assert.ok(omarRel);
assert.equal(omarRel.isConverted, true);
assert.equal(omarRel.statusLabel, 'Active Member');
assert.equal(omarRel.referrerName, 'Ali shahen');
assert.equal(omarRel.referredMemberId, '5718');

const embeddedRel = relationships.find((r) => r.referredClientId === 'lead-embedded-only');
assert.ok(embeddedRel);
assert.equal(embeddedRel.isConverted, false);
assert.equal(embeddedRel.statusLabel, 'Lead');

const expiredRel = relationships.find((r) => r.referredClientId === 'lead-ext');
assert.ok(expiredRel);
assert.equal(expiredRel.isConverted, true);
assert.equal(expiredRel.statusLabel, 'Expired Member');

// 4. Referrer leaderboard grouping & ranking
const leaderboard = buildReferrerLeaderboard(relationships);
assert.equal(leaderboard[0]?.referrerClientId, 'redgits-29708');
assert.equal(leaderboard[0]?.totalReferred, 3);
assert.equal(leaderboard[0]?.convertedCount, 1);
assert.equal(leaderboard[0]?.leadCount, 2);

console.log('✅ All Referral Link & Graph Helper Unit Tests Passed!');
