import assert from 'node:assert/strict';
import type { Client, Payment, User } from '../types';
import {
  classifyLeadBuckets,
  computeSalesRepStats,
  getLatestLeadNote,
  isCalledToday,
  isConvertedLead,
  isExpiredMemberForSales,
  isOutOfSelectionLead,
} from './salesPipelineBuckets';

const now = new Date('2026-12-16T12:00:00Z');
const todayIso = '2026-12-16T09:30:00Z';
const yesterdayIso = '2026-12-15T14:00:00Z';

const repUser: User = {
  id: 'rep-hazem',
  name: 'Hazem',
  email: 'hazem@inzan.com',
  role: 'rep',
  createdAt: '2026-01-01T00:00:00Z',
};

const managers = new Set(['mgr-1', 'ahmed manager']);

// 1. Fresh lead created today, not called yet
const freshLead: Partial<Client> = {
  id: 'l1',
  name: 'Omar Fresh',
  phone: '01001112223',
  status: 'Lead',
  stage: 'New',
  source: 'Instagram',
  createdAt: '2026-12-15T10:00:00Z',
};
assert.equal(isConvertedLead(freshLead), false);
assert.equal(isCalledToday(freshLead, now), false);
assert.deepEqual(classifyLeadBuckets(freshLead, 'Hazem', managers, now), ['fresh']);

// 2. Walk-in + assigned by manager + called today + latest note
const walkinAssigned: Partial<Client> = {
  id: 'l2',
  name: 'Youssef Walkin',
  phone: '01112223334',
  status: 'Lead',
  stage: 'Contacted',
  source: 'Walk-in',
  assignedTo: 'rep-hazem',
  assignedBy: 'Ahmed Manager',
  createdAt: '2026-12-16T08:00:00Z',
  transferredAt: '2026-12-16T08:02:00Z',
  lastContactDate: todayIso,
  lastCall: {
    text: 'Asked for Evening PT pricing',
    date: todayIso,
    author: 'Hazem',
    outcome: 'Interested',
  },
};
assert.equal(isCalledToday(walkinAssigned, now), true);
assert.equal(getLatestLeadNote(walkinAssigned)?.text, 'Asked for Evening PT pricing');
const b2 = classifyLeadBuckets(walkinAssigned, 'Hazem', managers, now);
assert.equal(b2.includes('walkin'), true);
assert.equal(b2.includes('following'), true);
assert.equal(b2.includes('assigned_by_manager'), true);
assert.equal(b2.includes('rotated'), false);

// 3. Rotated lead (transferred > 5 min after creation) with No Answer
const rotatedNoAnswer: Partial<Client> = {
  id: 'l3',
  name: 'Kareem Rotated',
  phone: '01223334445',
  status: 'Lead',
  stage: 'Contacted',
  source: 'ADS',
  assignedTo: 'rep-hazem',
  createdAt: '2026-12-10T10:00:00Z',
  transferredAt: yesterdayIso,
  interactions: [
    {
      id: 'i1',
      type: 'Call',
      date: yesterdayIso,
      outcome: 'Not Answered',
      notes: 'Rang twice, no pickup',
    },
  ],
};
const b3 = classifyLeadBuckets(rotatedNoAnswer, 'Hazem', managers, now);
assert.equal(b3.includes('rotated'), true);
assert.equal(b3.includes('no_answer'), true);
assert.equal(isCalledToday(rotatedNoAnswer, now), false);
assert.equal(getLatestLeadNote(rotatedNoAnswer)?.text, 'Rang twice, no pickup');

// 4. Converted member
const convertedMember: Partial<Client> = {
  id: 'l4',
  name: 'Salma Member',
  phone: '01556667778',
  status: 'Active',
  stage: 'Converted',
  packageType: '12M Gold',
  createdAt: '2026-12-01T10:00:00Z',
  startDate: '2026-12-12',
};
assert.equal(isConvertedLead(convertedMember), true);
assert.deepEqual(classifyLeadBuckets(convertedMember, 'Hazem', managers, now), ['converted']);

// 5. Stats aggregation
const payments: Payment[] = [
  {
    id: 'p1',
    clientId: 'l4',
    amount: 12000,
    amount_paid: 12000,
    date: '2026-12-12',
    method: 'Card',
    packageType: '12M Gold',
    sales_rep_id: 'rep-hazem',
    salesName: 'Hazem',
    status: 'paid',
  },
  {
    id: 'p2',
    clientId: 'l9',
    amount: 5000,
    amount_paid: 5000,
    date: '2026-12-12',
    method: 'Cash',
    packageType: '3M',
    sales_rep_id: 'other-rep',
    salesName: 'Other',
    status: 'paid',
  },
];

const stats = computeSalesRepStats(
  [freshLead as Client, walkinAssigned as Client, rotatedNoAnswer as Client, convertedMember as Client],
  payments,
  repUser,
  managers,
  now
);

assert.equal(stats.callsToday, 1);
assert.equal(stats.dailyCallTarget, 45);
assert.equal(stats.conversionsThisMonth, 1);
assert.equal(stats.revenueThisMonth, 12000);
assert.equal(stats.bucketCounts.fresh, 1);
assert.equal(stats.bucketCounts.walkin, 1);
assert.equal(stats.bucketCounts.rotated, 1);
assert.equal(stats.bucketCounts.assigned_by_manager, 1);
assert.equal(stats.bucketCounts.no_answer, 1);
assert.equal(stats.bucketCounts.converted, 1);
assert.equal(stats.last7DaysTrend.length, 7);

// 6. Out of Selection removes lead cleanly from all active slots
const outOfAreaLead: Partial<Client> = {
  id: 'l5',
  name: 'Tarek Far',
  phone: '01099887766',
  status: 'Lead',
  stage: 'New',
  source: 'Walk-in',
  category: 'Out of area zone',
  createdAt: '2026-12-16T09:00:00Z',
};
assert.equal(isOutOfSelectionLead(outOfAreaLead), true);
assert.deepEqual(classifyLeadBuckets(outOfAreaLead, 'Hazem', managers, now), ['out_of_selection']);

const explicitOutLead: Partial<Client> = {
  id: 'l6',
  name: 'Mona Skip',
  phone: '01099887755',
  status: 'Lead',
  stage: 'Lost',
  source: 'Instagram',
  outOfSelection: true,
} as any;
assert.equal(isOutOfSelectionLead(explicitOutLead), true);
assert.deepEqual(classifyLeadBuckets(explicitOutLead, 'Hazem', managers, now), ['out_of_selection']);

// 7. Expired member with historical package routes to expired_members (not converted)
const expiredMember: Partial<Client> = {
  id: 'l7',
  name: 'Hossam Expired',
  phone: '01012345678',
  status: 'Expired',
  packageType: '3M Gold',
  membershipExpiry: '2026-12-01',
  createdAt: '2026-09-01T10:00:00Z',
};
assert.equal(isExpiredMemberForSales(expiredMember), true);
assert.deepEqual(classifyLeadBuckets(expiredMember, 'Hazem', managers, now), ['expired_members']);
const statsWithExpired = computeSalesRepStats(
  [freshLead as Client, convertedMember as Client, expiredMember as Client],
  payments,
  repUser,
  managers,
  now
);
assert.equal(statsWithExpired.bucketCounts.expired_members, 1);
assert.equal(statsWithExpired.conversionsThisMonth, 1);

// 8. RedGITS Black-List expired member / lead routes strictly to out_of_selection and never active dialer queues
const blacklistedExpired: Partial<Client> = {
  id: 'l8',
  name: 'Blocked User',
  phone: '01000001111',
  status: 'Expired',
  salesName: 'Black-List',
  assignedTo: 'redgits-rep-black-list',
  membershipExpiry: '2026-11-15',
  createdAt: '2026-08-01T10:00:00Z',
};
assert.equal(isExpiredMemberForSales(blacklistedExpired), false);
assert.deepEqual(classifyLeadBuckets(blacklistedExpired, 'Hazem', managers, now), ['out_of_selection']);

// 9. RedGITS lead with packageType: 'Prospect' and source: 'Walk-in' is NOT converted and enters walkin + fresh
const redgitsProspectLead: Partial<Client> = {
  id: 'redgits-34683',
  name: 'Makarem',
  phone: '01099881122',
  status: 'Lead',
  stage: 'New',
  packageType: 'Prospect',
  source: 'Walk-in',
  packages: [],
  createdAt: '2026-12-14 19:33:42',
};
assert.equal(isConvertedLead(redgitsProspectLead), false);
const b9 = classifyLeadBuckets(redgitsProspectLead, 'Hazem', managers, now);
assert.equal(b9.includes('walkin'), true);
assert.equal(b9.includes('fresh'), true);

console.log('salesPipelineBuckets tests passed (9/9).');
