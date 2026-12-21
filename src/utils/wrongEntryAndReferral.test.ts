import assert from 'node:assert/strict';
import type { Client, Package, Payment, User } from '../types';
import { isWrongEntryPackage, isPackageCurrentlyActiveOrHold } from './memberLifecycle';
import { isFreshLeadRecord, getClientSearchBadge, matchMemberAccountInfo } from './memberSearch';
import { getAttributionSourceKind, resolveReferrerClient } from './referralLinkHelpers';
import { isSgfAcademyOwnerUser } from './permissions';
import {
  canClientBookSgfClass,
  computeSgfOwnerMetrics,
  isSgfOnlyClient,
  isSgfOnlyInstructor,
  normalizeSgfProgramKey,
} from './sgfScope';
import { convertRfidUid } from './inzanLockerClient';

// 1. Package Wrong Entry (soft strike-through, excluded from active membership)
const wrongPkg = {
  id: 'p1',
  packageName: '12 Months Annual',
  status: 'Wrong Entry' as const,
  isWrongEntry: true,
  endDate: '2027-12-31',
};
const activePkg = {
  id: 'p2',
  packageName: '1 Month Basic',
  status: 'Active' as const,
  endDate: '2027-01-31',
};
assert.equal(isWrongEntryPackage(wrongPkg), true);
assert.equal(isWrongEntryPackage({ id: 'p3', packageName: 'X', status: 'Active', subscriptionType: 'wrongentry' }), true);
assert.equal(isWrongEntryPackage(activePkg), false);
assert.equal(isPackageCurrentlyActiveOrHold(wrongPkg, '2026-12-21'), false);
assert.equal(isPackageCurrentlyActiveOrHold(activePkg, '2026-12-21'), true);

// 2. Global search: leads, fresh leads, whatsapp
const freshLead: Client = {
  id: 'lead-1',
  name: 'Omar Fresh',
  phone: '01012345678',
  whatsapp: '01199887766',
  status: 'Lead',
  stage: 'New',
  leadId: 'L-9021',
  createdAt: '2026-12-21T10:00:00Z',
} as any;
assert.equal(isFreshLeadRecord(freshLead), true);
assert.equal(getClientSearchBadge(freshLead).kind, 'fresh_lead');
assert.equal(matchMemberAccountInfo(freshLead, 'L-9021').matched, true);
assert.equal(matchMemberAccountInfo(freshLead, '01199887766').matched, true);

const blacklistedLead: Client = {
  ...freshLead,
  id: 'lead-bl',
  isBlacklisted: true,
};
assert.equal(isFreshLeadRecord(blacklistedLead), false);
assert.equal(getClientSearchBadge(blacklistedLead).kind, 'blacklisted');

// 3. Referral & Invitation attribution hyperlinks
const hostMember: Client = {
  id: 'm-host-1',
  name: 'Karim Host',
  phone: '01000000001',
  status: 'Active',
  memberId: '3042',
};
const invitedLead: Client = {
  id: 'lead-inv',
  name: 'Salma Guest',
  phone: '01000000002',
  status: 'Lead',
  source: 'Guest Invitation',
  invitedById: 'm-host-1',
  invitedByName: 'Karim Host',
} as any;
assert.equal(getAttributionSourceKind(invitedLead), 'invitation');
const invRef = resolveReferrerClient(invitedLead, [hostMember, invitedLead]);
assert.equal(invRef.referrerClientId, 'm-host-1');
assert.equal(invRef.referrerLabel, 'Karim Host');
assert.equal(invRef.referrerMemberId, '3042');

const referredLead: Client = {
  id: 'lead-ref',
  name: 'Tarek Ref',
  phone: '01000000003',
  status: 'Lead',
  source: 'Referral',
  referredByName: 'Karim Host',
} as any;
assert.equal(getAttributionSourceKind(referredLead), 'referral');
const refRes = resolveReferrerClient(referredLead, [hostMember, referredLead]);
assert.equal(refRes.referrerClientId, 'm-host-1');

// 4. Coach Ezzat Heidar SGF ownership & SGF-only isolation + single-class entitlement
const ezzatUser: User = {
  id: 'redgits-rep-ezzat-heidar',
  name: 'Ezzat Heidar',
  email: 'ezzat-heidar@inzanathletics.com',
  role: 'studio_manager',
};
assert.equal(isSgfAcademyOwnerUser(ezzatUser), true);

const sgfCoach: User = {
  id: 'sgf-c1',
  name: 'Coach Fighter',
  email: 'fighter@sgf.com',
  role: 'instructor',
  academyScope: 'sgf',
  isSgfInstructor: true,
};
const inzanCoach: User = {
  id: 'inzan-c1',
  name: 'Coach Gym',
  email: 'gym@inzan.com',
  role: 'coach',
  department: 'Fitness',
};
assert.equal(isSgfOnlyInstructor(sgfCoach), true);
assert.equal(isSgfOnlyInstructor(inzanCoach), false);

const sgfMmaClient: Client = {
  id: 'c-mma',
  name: 'Hassan MMA',
  phone: '01022223333',
  status: 'Active',
  memberId: 'Q500',
  memberCodePrefix: 'Q',
  assignedCoachId: 'sgf-c1',
  assignedCoachName: 'Coach Fighter',
  packages: [
    {
      id: 'pkg-mma',
      packageName: 'SGF - MMA Advanced (8 Sessions)',
      packageCategory: 'SGF Academy',
      status: 'Active',
      startDate: '2026-12-01',
      endDate: '2027-01-01',
      sessionsRemaining: 6,
    },
  ],
};
assert.equal(isSgfOnlyClient(sgfMmaClient, [], new Date('2026-12-21T12:00:00Z')), true);
assert.equal(normalizeSgfProgramKey('MMA Advanced'), 'mma_advanced');
assert.equal(normalizeSgfProgramKey('Muay Thai Adults'), 'muay_thai');

const mmaAdvAllowed = canClientBookSgfClass(
  sgfMmaClient,
  { id: 'cls1', name: 'MMA Advanced', category: 'SGF Academy', academyScope: 'sgf' },
  [],
  new Date('2026-12-21T12:00:00Z')
);
assert.equal(mmaAdvAllowed.allowed, true);

const muayThaiBlocked = canClientBookSgfClass(
  sgfMmaClient,
  { id: 'cls2', name: 'Muay Thai', category: 'SGF Academy', academyScope: 'sgf' },
  [],
  new Date('2026-12-21T12:00:00Z')
);
assert.equal(muayThaiBlocked.allowed, false);

const sgfPayments: Payment[] = [
  {
    id: 'p-sgf-1',
    clientId: 'c-mma',
    amount: 3500,
    amount_paid: 3500,
    date: '2026-12-19',
    method: 'Cash',
    packageType: 'SGF - MMA Advanced (8 Sessions)',
    status: 'paid',
  },
];
const weeklyMetrics = computeSgfOwnerMetrics(sgfPayments, [sgfMmaClient], [] as Package[], 'week', new Date('2026-12-21T12:00:00Z'), [sgfCoach]);
assert.equal(weeklyMetrics.totalRevenue, 3500);
assert.equal(weeklyMetrics.byInstructor[0]?.instructorName, 'Coach Fighter');
assert.equal(weeklyMetrics.byInstructor[0]?.revenue, 3500);
assert.equal(weeklyMetrics.byInstructor[0]?.activeAthletes, 1);

const yearlyMetrics = computeSgfOwnerMetrics(sgfPayments, [sgfMmaClient], [] as Package[], 'year', new Date('2026-12-21T12:00:00Z'), [sgfCoach]);
assert.equal(yearlyMetrics.totalRevenue, 3500);

// 5. RFID UID converter consistency
assert.equal(convertRfidUid('12345678'), '4E61BC00');

console.log('ALL_NEW_FEATURE_ASSERTIONS_PASSED');
