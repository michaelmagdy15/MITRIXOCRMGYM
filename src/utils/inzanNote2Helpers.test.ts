import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeBasePackageName,
  normalizeCoreMembershipName,
  isSecondaryPackageLike,
  isPrimaryMembershipPackage,
  deduplicateClientPackages,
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
