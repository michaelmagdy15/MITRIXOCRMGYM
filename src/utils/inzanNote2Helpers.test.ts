import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeBasePackageName,
  isSecondaryPackageLike,
  isPrimaryMembershipPackage,
  deduplicateClientPackages,
  isPackageExpired,
  formatCairoDateTime,
  validateNormalFreezeRequest,
} from './inzanNote2Helpers';
import { matchesPhoneSearch, normalizeEgyptPhone, getEgyptPhoneVariants } from './phoneUtils';

test('normalizeBasePackageName strips RedGITS suffixes and classifies Primary vs Secondary', () => {
  assert.equal(normalizeBasePackageName('Basic Membership ( 15338 )'), 'basic membership');
  assert.equal(normalizeBasePackageName('  Basic   Membership  '), 'basic membership');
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

test('isPackageExpired flags explicitly expired or past-endDate packages while sparing Queued/Hold', () => {
  const now = new Date('2026-11-22T12:00:00Z').getTime();
  assert.equal(isPackageExpired({ status: 'Expired', endDate: '2027-01-01' }, now), true);
  assert.equal(isPackageExpired({ status: 'Active', endDate: '2026-11-20' }, now), true);
  assert.equal(isPackageExpired({ status: 'Active', endDate: '2026-11-22' }, now), false);
  assert.equal(isPackageExpired({ status: 'Queued', isQueuedRenewal: true, endDate: '2026-11-01' }, now), false);
  assert.equal(isPackageExpired({ status: 'Hold', endDate: '2026-11-01' }, now), false);
});

test('formatCairoDateTime converts UTC timestamp to Africa/Cairo local time accurately', () => {
  const formatted = formatCairoDateTime('2026-11-22T13:35:43.833Z');
  assert.match(formatted, /22\s+Nov\s+2026/i);
  assert.match(formatted, /0?3:35/i);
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
