import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeBasePackageName,
  normalizeCoreMembershipName,
  isSecondaryPackageLike,
  isPrimaryMembershipPackage,
  deduplicateClientPackages,
  computeActiveSessionSummary,
  sanitizeMemberCodeValue,
  sanitizeSecondaryBarcodesList,
  extractPreferredLetterCode,
  removeDeletedPaymentPackageAndSyncClient,
  isPackageExpired,
  formatCairoDateTime,
  validateNormalFreezeRequest,
  resolvePackageUpgradeNote,
  resolveMaxDailyCheckins,
  findTodayCheckinForMember,
} from './inzanNote2Helpers';
import { matchesPhoneSearch, normalizeEgyptPhone, getEgyptPhoneVariants } from './phoneUtils';

test('normalizeBasePackageName strips RedGITS suffixes and classifies Primary vs Secondary', () => {
  assert.equal(normalizeBasePackageName('Basic Membership ( 15338 )'), 'basic membership');
  assert.equal(normalizeBasePackageName('  Basic   Membership  '), 'basic membership');
  assert.equal(normalizeCoreMembershipName('Basic Membership ( Early Renewal ) ( 15130 )'), 'basic membership');
  assert.equal(isPrimaryMembershipPackage({ packageName: 'Basic Membership' }), true);
  assert.equal(
    isPrimaryMembershipPackage({ packageName: 'Complimentary PT (3 Sessions - Basic Membership)', isPT: true }),
    false
  );
  assert.equal(
    isSecondaryPackageLike({ packageName: 'Complimentary PT (3 Sessions - Basic Membership)', isComplimentary: true }),
    true
  );
});

test('deduplicateClientPackages removes exact duplicate packages', () => {
  const pkgs = [
    { id: '1', packageName: 'Basic Membership', startDate: '2026-11-22', endDate: '2027-11-22', status: 'Active' },
    { id: '2', packageName: 'Basic Membership ( 9999 )', startDate: '2026-11-22', endDate: '2027-11-22', status: 'Active' },
    { id: '3', packageName: 'PT 10 Sessions', startDate: '2026-11-22', endDate: '2026-12-22', status: 'Active', hierarchy: 'Secondary' },
  ];
  const deduped = deduplicateClientPackages(pkgs);
  assert.equal(deduped.length, 2);
  assert.equal(deduped[0]?.id, '1');
  assert.equal(deduped[1]?.id, '3');
});

test('deduplicateClientPackages collapses overlapping RedGITS Basic stubs while keeping future early renewals', () => {
  // noura ayman case: ( Early Renewal ) 2026-06-18 vs ( 0 ) 2026-07-01
  const nouraDeduped = deduplicateClientPackages([
    { id: 'redgits-0', packageName: 'Basic Membership ( 0 )', startDate: '2026-07-01', endDate: '2027-07-01', status: 'Active' },
    { id: 'redgits-active-11901', packageName: 'Basic Membership ( Early Renewal )', startDate: '2026-06-18', endDate: '2027-06-18', status: 'Active' },
  ]);
  assert.equal(nouraDeduped.length, 1);
  assert.equal(nouraDeduped[0]?.id, 'redgits-active-11901');

  // Ahmed Housny case: Basic Membership 2026-02-26 vs ( 0 ) 2026-02-24
  const housnyDeduped = deduplicateClientPackages([
    { id: 'redgits-active-29248', packageName: 'Basic Membership', startDate: '2026-02-26', endDate: '2027-02-26', status: 'Active' },
    { id: 'redgits-0', packageName: 'Basic Membership ( 0 )', startDate: '2026-02-24', endDate: '2027-02-24', status: 'Active' },
  ]);
  assert.equal(housnyDeduped.length, 1);
  assert.equal(housnyDeduped[0]?.id, 'redgits-active-29248');

  // Gamila Hafez case: legitimate future-start early renewal (> 45d apart) must NOT be collapsed
  const gamilaDeduped = deduplicateClientPackages([
    { id: 'redgits-15130', packageName: 'Basic Membership ( Early Renewal ) ( 15130 )', startDate: '2026-10-20', endDate: '2027-10-30', status: 'Active' },
    { id: 'redgits-0', packageName: 'Basic Membership ( Early Renewal ) ( 0 )', startDate: '2027-09-30', endDate: '2028-09-29', status: 'Active' },
  ]);
  assert.equal(gamilaDeduped.length, 2);
});

test('isPackageExpired flags explicitly expired or past-endDate packages while sparing Queued/Hold', () => {
  const now = new Date('2026-11-22T12:00:00Z').getTime();
  assert.equal(isPackageExpired({ status: 'Expired', endDate: '2027-01-01' }, now), true);
  assert.equal(isPackageExpired({ status: 'Active', endDate: '2026-11-20' }, now), true);
  assert.equal(isPackageExpired({ status: 'Active', endDate: '2026-11-22' }, now), false);
  assert.equal(isPackageExpired({ status: 'Queued', isQueuedRenewal: true, endDate: '2026-11-01' }, now), false);
  assert.equal(isPackageExpired({ status: 'Hold', endDate: '2026-11-01' }, now), false);
});

test('formatCairoDateTime converts UTC and preserves naive Cairo timestamps', () => {
  const naive = formatCairoDateTime('2026-11-04 22:23:08');
  assert.match(naive, /04\s+Nov\s+2026/i);
  assert.match(naive, /10:23\s*pm/i);

  const utc = formatCairoDateTime('2026-11-22T13:41:15.350Z');
  assert.match(utc, /22\s+Nov\s+2026/i);
  assert.match(utc, /0?3:41\s*pm/i);

  assert.equal(formatCairoDateTime('invalid-date'), '—');
});

test('validateNormalFreezeRequest enforces remaining freeze allowance strictly on Normal freeze', () => {
  const zeroRes = validateNormalFreezeRequest(0, 5, 'Normal');
  assert.equal(zeroRes.allowed, false);
  assert.match(zeroRes.error || '', /0 Normal freeze days remaining/i);

  const exceedRes = validateNormalFreezeRequest(7, 10, 'Normal');
  assert.equal(exceedRes.allowed, false);
  assert.match(exceedRes.error || '', /only 7 freeze day\(s\) remaining/i);

  assert.equal(validateNormalFreezeRequest(7, 7, 'Normal').allowed, true);
  assert.equal(validateNormalFreezeRequest(0, 14, 'Medical').allowed, true);
  assert.equal(validateNormalFreezeRequest(0, 5, 'Back').allowed, true);
});

test('matchesPhoneSearch resolves Egyptian local and +20 numbers like 01123244783', () => {
  assert.equal(normalizeEgyptPhone('01123244783'), '+201123244783');
  assert.ok(getEgyptPhoneVariants('01123244783').includes('+201123244783'));
  assert.equal(matchesPhoneSearch('+201123244783', '01123244783'), true);
  assert.equal(matchesPhoneSearch('01123244783', '1123244783'), true);
});

test('resolvePackageUpgradeNote detects explicit upgrade notes and historical upgrade payments', () => {
  const explicit = resolvePackageUpgradeNote({
    packageName: '1 Month Membership',
    status: 'Expired',
    upgradedTo: 'Basic Membership',
    upgradedAt: '2026-11-23T09:00:00Z',
  });
  assert.equal(explicit.isUpgraded, true);
  assert.equal(explicit.upgradedTo, 'Basic Membership');
  assert.equal(explicit.note, 'Upgraded to Basic Membership');

  const retro = resolvePackageUpgradeNote(
    { packageName: '1 Month Membership ( 15000 )', status: 'Expired' },
    [
      {
        isUpgradePayment: true,
        previousPackageName: '1 Month Membership',
        packageType: 'Basic Membership',
        created_at: '2026-11-20T12:00:00Z',
      },
    ]
  );
  assert.equal(retro.isUpgraded, true);
  assert.equal(retro.upgradedTo, 'Basic Membership');
  assert.equal(retro.note, 'Upgraded to Basic Membership');

  const regularExpired = resolvePackageUpgradeNote({ packageName: 'Basic Membership', status: 'Expired' }, []);
  assert.equal(regularExpired.isUpgraded, false);
});

test('resolveMaxDailyCheckins enforces 1 daily check-in on Inzan regardless of active PT packages', () => {
  assert.equal(resolveMaxDailyCheckins({ isInzan: true, ptSessionsToday: 3, groupClassesToday: 2 }), 1);
  assert.equal(resolveMaxDailyCheckins({ isInzan: false, ptSessionsToday: 0, groupClassesToday: 0 }), 1);
  assert.equal(resolveMaxDailyCheckins({ isInzan: false, ptSessionsToday: 2, groupClassesToday: 1 }), 3);
});

test('findTodayCheckinForMember finds today Cairo check-in and ignores older days', () => {
  const attendances = [
    { id: 'old-1', clientId: 'redgits-4938', date: '2026-11-09T09:17:18.632Z' },
    { id: 'today-1', clientId: 'redgits-4938', memberId: '290', date: '2026-11-23T09:10:22.056Z' },
  ];
  const byClientId = findTodayCheckinForMember(attendances, { id: 'redgits-4938', memberId: '290' }, '2026-11-23');
  assert.equal(byClientId?.id, 'today-1');

  const byMemberIdOnly = findTodayCheckinForMember(attendances, { id: 'other-doc', memberId: '290' }, '2026-11-23');
  assert.equal(byMemberIdOnly?.id, 'today-1');

  const missDay = findTodayCheckinForMember(attendances, { id: 'redgits-4938', memberId: '290' }, '2026-11-24');
  assert.equal(missDay, null);
});

test('deduplicateClientPackages combines same-day stacked CRM session packs while preserving RedGITS stub collapsing', () => {
  const now = new Date('2026-12-03T12:40:00Z').getTime();
  const hamzaPackages = [
    {
      id: 'redgits-active-28911',
      packageName: 'SGF - 8 Sessions Partner',
      hierarchy: 'Primary',
      hierarchyType: 'Secondary',
      startDate: '2026-11-05',
      endDate: '2026-12-05',
      totalSessions: 8,
      sessionsRemaining: 8,
      status: 'Active',
    },
    {
      id: 'pqo3n2us9',
      packageName: 'SGF - 8 Sessions Partner',
      category: 'SGF',
      hierarchy: 'Secondary',
      startDate: '2026-12-02T22:00:00.000Z',
      endDate: '2027-01-01T22:00:00.000Z',
      sessionsTotal: 8,
      sessionsRemaining: 8,
      amount: 4550,
      amountPaid: 4550,
      status: 'Active',
    },
    {
      id: 'e7tdqvawn',
      packageName: 'SGF - 8 Sessions Partner',
      category: 'SGF',
      hierarchy: 'Secondary',
      startDate: '2026-12-02T22:00:00.000Z',
      endDate: '2027-01-01T22:00:00.000Z',
      sessionsTotal: 8,
      sessionsRemaining: 8,
      amount: 4550,
      amountPaid: 4550,
      status: 'Active',
    },
  ];

  const deduped = deduplicateClientPackages(hamzaPackages);
  assert.equal(deduped.length, 2);
  const stackedDec3 = deduped.find((p) => p.id === 'pqo3n2us9');
  assert.equal(stackedDec3?.sessionsTotal, 16);
  assert.equal(stackedDec3?.sessionsRemaining, 16);
  assert.equal((stackedDec3 as any)?.stackCount, 2);

  // Compute summary including both active SGF cards (8 + 16 = 24), excluding Annual Membership [PT ONLY]
  const summary = computeActiveSessionSummary(
    [
      ...hamzaPackages,
      {
        id: 'redgits-active-4938',
        packageName: 'Annual Membership [PT ONLY]',
        hierarchy: 'Primary',
        hierarchyType: 'Secondary',
        category: 'Complimentary',
        totalSessions: 365,
        sessionsRemaining: 365,
        startDate: '2026-10-12',
        endDate: '2027-10-12',
        status: 'Active',
      },
    ],
    now
  );
  assert.equal(summary.paidPtTotal, 24);
  assert.equal(summary.paidPtRemaining, 24);
  assert.equal(summary.activeSecondaryCount, 2);

  // RedGITS imported stub pair still collapses without doubling sessions
  const seifDeduped = deduplicateClientPackages([
    {
      id: 'pkg-sub-4938-15351',
      packageName: '12 Sessions - Group PT from 3 to 5 Persons',
      startDate: '2026-10-30',
      endDate: '2026-11-29',
      totalSessions: 12,
      sessionsRemaining: 0,
      status: 'Expired',
    },
    {
      id: 'redgits-15351',
      packageName: '12 Sessions - Group PT from 3 to 5 Persons ( 15351 )',
      startDate: '2026-10-30',
      endDate: '2026-11-29',
      serialNumber: '15351',
      status: 'Expired',
    },
  ]);
  assert.equal(seifDeduped.length, 1);
  assert.equal(seifDeduped[0]?.totalSessions, 12);
});

test('sanitizeMemberCodeValue and sanitizeSecondaryBarcodesList strip [object Object] and {} placeholders', () => {
  assert.equal(sanitizeMemberCodeValue({}), '');
  assert.equal(sanitizeMemberCodeValue('{}'), '');
  assert.equal(sanitizeMemberCodeValue('[object Object]'), '');
  assert.equal(sanitizeMemberCodeValue('[OBJECT OBJECT]'), '');
  assert.equal(sanitizeMemberCodeValue('q1542'), 'Q1542');
  assert.equal(sanitizeMemberCodeValue('p-20'), 'P20');
  assert.equal(sanitizeMemberCodeValue('290'), '290');

  assert.deepEqual(
    sanitizeSecondaryBarcodesList(['28911', '[object Object]', '[OBJECT OBJECT]', '{}', 'q1542', 'Q1542']),
    ['28911', 'Q1542']
  );
  assert.equal(
    extractPreferredLetterCode(['[object Object]', '28911', ['28911', 'q1542']]),
    'Q1542'
  );
});

test('removeDeletedPaymentPackageAndSyncClient removes or un-stacks linked member package when payment is deleted', () => {
  const nowMs = new Date('2026-12-03T13:00:00Z').getTime();

  // Case 1: Deleting one of two stacked SGF purchases un-stacks 16 -> 8
  const stackedClient = {
    id: 'redgits-28911',
    status: 'Active',
    packageType: 'SGF - 8 Sessions Partner',
    paidPtSessionsTotal: 16,
    paidPtSessionsRemaining: 16,
    outstandingBalance: 0,
    packages: [
      {
        id: 'pqo3n2us9',
        packageName: 'SGF - 8 Sessions Partner',
        hierarchy: 'Secondary',
        status: 'Active',
        startDate: '2026-12-02T22:00:00.000Z',
        endDate: '2027-01-01T22:00:00.000Z',
        sessionsTotal: 16,
        totalSessions: 16,
        sessionsRemaining: 16,
        amount: 9100,
        amountPaid: 9100,
        stackCount: 2,
        stackedPurchases: [
          { id: 'pqo3n2us9', paymentId: 'pay_1', sessions: 8, amount: 4550, amountPaid: 4550, createdAt: '2026-12-03T12:34:26.575Z' },
          { id: 'e7tdqvawn', paymentId: 'pay_2', sessions: 8, amount: 4550, amountPaid: 4550, createdAt: '2026-12-03T12:35:03.955Z' },
        ],
      },
    ],
  };
  const unstackRes = removeDeletedPaymentPackageAndSyncClient(
    stackedClient,
    { id: 'pay_2', packageType: 'SGF - 8 Sessions Partner', amount: 4550 },
    nowMs
  );
  assert.equal(unstackRes.changed, true);
  assert.equal(unstackRes.clientUpdates.packages.length, 1);
  assert.equal(unstackRes.clientUpdates.packages[0].sessionsRemaining, 8);
  assert.equal(unstackRes.clientUpdates.paidPtSessionsRemaining, 8);
  assert.equal(unstackRes.clientUpdates.status, 'Active');

  // Case 2: Deleting sole payment marks member Expired and clears remaining sessions + outstanding debt
  const singlePkgClient = {
    id: 'c_single',
    status: 'Active',
    packageType: '1 Month Membership',
    outstandingBalance: 500,
    packages: [
      {
        id: 'pkg_only',
        paymentId: 'pay_only',
        packageName: '1 Month Membership',
        hierarchy: 'Primary',
        status: 'Active',
        startDate: '2026-12-03',
        endDate: '2027-01-03',
        sessionsRemaining: 'unlimited',
        createdAt: '2026-12-03T12:00:00Z',
      },
    ],
  };
  const singleRes = removeDeletedPaymentPackageAndSyncClient(
    singlePkgClient,
    { id: 'pay_only', packageType: '1 Month Membership', remainingBalance: 500 },
    nowMs
  );
  assert.equal(singleRes.changed, true);
  assert.equal(singleRes.clientUpdates.packages.length, 0);
  assert.equal(singleRes.clientUpdates.status, 'Expired');
  assert.equal(singleRes.clientUpdates.sessionsRemaining, 0);
  assert.equal(singleRes.clientUpdates.outstandingBalance, 0);
  assert.equal(singleRes.clientUpdates.hasOutstandingBalance, false);
});
