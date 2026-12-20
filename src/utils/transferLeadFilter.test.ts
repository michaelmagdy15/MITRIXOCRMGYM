import assert from 'node:assert/strict';
import {
  applyAutoReportPreset,
  buildRotationSliceTargets,
  clientMatchesTransferCriteria,
  computeEqualQuotaSplit,
  DEFAULT_TRANSFER_FILTERS,
  parseMultiMemberIds,
  type TransferFilterCriteria,
} from './transferLeadFilter';

const sampleExpired = {
  id: 'redgits-1001',
  memberId: '5400',
  redgitsId: '1001',
  barcode: 'Q5400',
  name: 'Ahmed Samir',
  status: 'Expired',
  gender: 'Male',
  salesName: 'Nadine Amr',
  trainerName: 'Abdallah',
  packageType: 'Premium Membership [OLD]',
  memberCategory: 'Adults',
  createdAt: '2025-11-01T10:00:00Z',
  membershipExpiry: '2026-12-01',
  dateOfBirth: '1994-12-18',
  comeFromType: 'Walk In',
  advertisingSource: 'Instagram',
  nationality: 'Egyptian',
  askFor: '12 Month',
  lastCallText: 'Interested in 12 Month renewal',
};

const sampleLead = {
  id: 'redgits-34717',
  leadId: '34717',
  redgitsId: '34717',
  name: 'Nermin el shazly',
  status: 'Lead',
  stage: 'New',
  gender: 'Female',
  salesName: '',
  createdAt: '2026-12-16T14:47:15Z',
  comeFromType: 'Calls in',
  advertisingSource: 'WordOfMouth',
  askFor: '3 Month',
  nationality: 'Egyptian',
};

// 1. Multi Member IDs parser & matcher
assert.deepEqual(parseMultiMemberIds('5400, #34717\n5400'), ['5400', '34717']);
const fMulti: TransferFilterCriteria = {
  ...DEFAULT_TRANSFER_FILTERS,
  multiMemberIds: '5400, 9999',
};
assert.equal(clientMatchesTransferCriteria(sampleExpired, fMulti), true);
assert.equal(clientMatchesTransferCriteria(sampleLead, fMulti), false);

// 2. Numeric ID From .. To range
const fRange: TransferFilterCriteria = {
  ...DEFAULT_TRANSFER_FILTERS,
  idFrom: '34000',
  idTo: '35000',
};
assert.equal(clientMatchesTransferCriteria(sampleExpired, fRange), false);
assert.equal(clientMatchesTransferCriteria(sampleLead, fRange), true);

// 3. Type, Gender, Sales Man (including Unassigned)
const fExpiredFemale: TransferFilterCriteria = {
  ...DEFAULT_TRANSFER_FILTERS,
  types: ['expired'],
  genders: ['male'],
  salesReps: ['Nadine Amr'],
};
assert.equal(clientMatchesTransferCriteria(sampleExpired, fExpiredFemale), true);
assert.equal(clientMatchesTransferCriteria(sampleLead, fExpiredFemale), false);

const fUnassignedLeads: TransferFilterCriteria = {
  ...DEFAULT_TRANSFER_FILTERS,
  types: ['lead'],
  salesReps: ['unassigned'],
  callFilter: 'no_call',
};
assert.equal(clientMatchesTransferCriteria(sampleLead, fUnassignedLeads), true);
assert.equal(clientMatchesTransferCriteria(sampleExpired, fUnassignedLeads), false);

// 4. Trainer, Package, Category, Ask For, Nationality, Birthday Month
const fRich: TransferFilterCriteria = {
  ...DEFAULT_TRANSFER_FILTERS,
  trainers: ['Abdallah'],
  packages: ['Premium Membership'],
  packageCategories: ['Adults'],
  askFor: ['12 Month'],
  nationality: 'Egypt',
  birthDayMonth: '12',
  leadFrom: 'Walk In',
  advertising: 'Instagram',
};
assert.equal(clientMatchesTransferCriteria(sampleExpired, fRich), true);
assert.equal(clientMatchesTransferCriteria(sampleLead, fRich), false);

// 5. Expire Date Range & Auto Report preset
const fAuto = {
  ...DEFAULT_TRANSFER_FILTERS,
  ...applyAutoReportPreset('expired_30d', new Date('2026-12-16T12:00:00Z')),
};
assert.equal(clientMatchesTransferCriteria(sampleExpired, fAuto), true);
assert.equal(clientMatchesTransferCriteria(sampleLead, fAuto), false);

const fUntouched = {
  ...DEFAULT_TRANSFER_FILTERS,
  ...applyAutoReportPreset('untouched_leads', new Date('2026-12-16T12:00:00Z')),
};
assert.equal(clientMatchesTransferCriteria(sampleLead, fUntouched), true);
assert.equal(clientMatchesTransferCriteria(sampleExpired, fUntouched), false);

// 6. Odd equal quota split guarantees exact sum & remaining === 0
const oddSplit = computeEqualQuotaSplit(25, ['rep-a', 'rep-b']);
assert.deepEqual(oddSplit, { 'rep-a': 13, 'rep-b': 12 });
assert.equal(oddSplit['rep-a'] + oddSplit['rep-b'], 25);

const threeWaySplit = computeEqualQuotaSplit(10, ['rep-1', 'rep-2', 'rep-3']);
assert.deepEqual(threeWaySplit, { 'rep-1': 4, 'rep-2': 3, 'rep-3': 3 });
assert.deepEqual(computeEqualQuotaSplit(0, ['rep-1', 'rep-2']), { 'rep-1': 0, 'rep-2': 0 });

// 7. Sequential rotation slice assignment
const ids = Array.from({ length: 25 }, (_, i) => `c-${i + 1}`);
const sliced = buildRotationSliceTargets(ids, [
  { assignedTo: 'u1', salesName: 'Abdelrahman Simary', count: 10 },
  { assignedTo: 'u2', salesName: 'Abdelrhman Adel', count: 15 },
]);
assert.equal(sliced.length, 25);
assert.equal(sliced.filter((x) => x.target.assignedTo === 'u1').length, 10);
assert.equal(sliced.filter((x) => x.target.assignedTo === 'u2').length, 15);
assert.equal(sliced[0].clientId, 'c-1');
assert.equal(sliced[9].target.assignedTo, 'u1');
assert.equal(sliced[10].target.assignedTo, 'u2');
assert.equal(sliced[24].clientId, 'c-25');

// 8. RedGITS Black-List account & explicit Blacklisted matching
const redgitsBlacklisted = {
  id: 'redgits-999',
  name: 'Blacklisted Lead',
  status: 'Lead',
  salesName: 'Black-List',
  assignedTo: 'redgits-rep-black-list',
};
assert.equal(
  clientMatchesTransferCriteria(redgitsBlacklisted, { ...DEFAULT_TRANSFER_FILTERS, types: ['blacklisted'] }),
  true
);
assert.equal(
  clientMatchesTransferCriteria(redgitsBlacklisted, {
    ...DEFAULT_TRANSFER_FILTERS,
    ...applyAutoReportPreset('blacklisted'),
  }),
  true
);
assert.equal(
  clientMatchesTransferCriteria(redgitsBlacklisted, {
    ...DEFAULT_TRANSFER_FILTERS,
    salesReps: ['redgits-rep-black-list'],
  }),
  true
);
assert.equal(
  clientMatchesTransferCriteria(sampleLead, { ...DEFAULT_TRANSFER_FILTERS, types: ['blacklisted'] }),
  false
);

// 9. 60-Day Comment-Reset Expired Follow-Up preset (Referrals & Invitations excluded)
const fixedNow = new Date('2026-12-16T12:00:00Z');
const expiredFollowupLead = {
  id: 'lead-stale-65d',
  name: 'Stale Standard Lead',
  status: 'Lead',
  source: 'Walk-in',
  createdAt: '2026-09-01T10:00:00Z',
};
const resetFollowupLead = {
  id: 'lead-reset-noanswer',
  name: 'Recent No Answer Lead',
  status: 'Lead',
  source: 'Instagram',
  createdAt: '2026-09-01T10:00:00Z',
  lastComment: { text: 'No Answer', date: '2026-12-01T10:00:00Z', author: 'Michael' },
};
const protectedInvitationLead = {
  id: 'lead-invite-90d',
  name: 'VIP Invitation Lead',
  status: 'Lead',
  comeFromType: 'Invitation',
  createdAt: '2026-09-01T10:00:00Z',
};
const protectedReferralLead = {
  id: 'lead-referral-90d',
  name: 'Referral Lead',
  status: 'Lead',
  source: 'Referral',
  createdAt: '2026-09-01T10:00:00Z',
};
const fExpired60 = {
  ...DEFAULT_TRANSFER_FILTERS,
  ...applyAutoReportPreset('expired_followup_60d', fixedNow),
};
assert.equal(clientMatchesTransferCriteria(expiredFollowupLead, fExpired60, undefined, fixedNow), true);
assert.equal(clientMatchesTransferCriteria(resetFollowupLead, fExpired60, undefined, fixedNow), false);
assert.equal(clientMatchesTransferCriteria(protectedInvitationLead, fExpired60, undefined, fixedNow), false);
assert.equal(clientMatchesTransferCriteria(protectedReferralLead, fExpired60, undefined, fixedNow), false);

// 10. Server-parity Out-of-Selection Sweep & Comment Keyword Match (Excludes already Black-List)
const abqarOosLead = {
  id: 'lead-abqar-oos',
  name: 'Bad Actor Lead',
  status: 'Lead',
  salesName: 'Abqar',
  lastComment: { text: 'Out of selection by appearance and behavior', date: '2026-11-01T10:00:00Z' },
};
const malakFlaggedOosLead = {
  id: 'lead-malak-oos',
  name: 'Rejected Walkin',
  status: 'Lead',
  salesName: 'Malak',
  outOfSelection: true,
};
const alreadyBlacklistedOos = {
  id: 'lead-bl-oos',
  name: 'Already Blacklisted',
  status: 'Lead',
  salesName: 'Black-List',
  isBlacklisted: true,
  outOfSelection: true,
  lastComment: { text: 'out of selection', date: '2026-10-01T10:00:00Z' },
};
const harassmentLead = {
  id: 'lead-harass',
  name: 'Harassment Case',
  status: 'Lead',
  salesName: 'Christine',
  comments: [{ id: 'c1', text: 'Reported harassment at front desk', date: '2026-12-01T10:00:00Z', author: 'Christine' }],
};
const fOosSweep = {
  ...DEFAULT_TRANSFER_FILTERS,
  ...applyAutoReportPreset('out_of_selection_unblacklisted'),
};
assert.equal(clientMatchesTransferCriteria(abqarOosLead, fOosSweep), true);
assert.equal(clientMatchesTransferCriteria(malakFlaggedOosLead, fOosSweep), true);
assert.equal(clientMatchesTransferCriteria(alreadyBlacklistedOos, fOosSweep), false);
assert.equal(clientMatchesTransferCriteria(sampleLead, fOosSweep), false);
assert.equal(
  clientMatchesTransferCriteria(harassmentLead, { ...DEFAULT_TRANSFER_FILTERS, commentQuery: 'harassment' }),
  true
);

console.log('transferLeadFilter tests passed (10/10).');
