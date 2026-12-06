import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  isPrimaryMembershipPackage,
  isPersonalTrainingPackage,
  isAcademyOrExemptPackage,
  isClientUnder16OrJunior,
  hasActivePrimaryMembership,
  validateMembershipEligibility,
  validatePackageTimeWindow,
  validateFreezeDurationLimits
} from './membershipRules';
import { Client, Package } from '../types';

describe('Inzan Athletics Membership Hierarchy & Eligibility Rules', () => {
  const primaryPackage: Package = {
    id: 'pkg-basic',
    name: 'Basic Membership',
    category: 'Membership',
    price: 37500,
    sessions: 0,
    expiryDays: 365,
    branch: 'ALL',
    type: 'Group'
  };

  const ptPackage: Package = {
    id: 'pkg-pt-12',
    name: '1-on-1 PT (12 Sessions)',
    category: 'Personal Training',
    price: 6000,
    sessions: 12,
    expiryDays: 60,
    branch: 'ALL',
    type: 'Private'
  };

  const nutritionPackage: Package = {
    id: 'pkg-nut',
    name: 'Nutrition Consultation Plan',
    category: 'Nutrition',
    price: 2500,
    sessions: 4,
    expiryDays: 60,
    branch: 'ALL',
    type: 'Other'
  };

  const sgfPackage: Package = {
    id: 'pkg-sgf',
    name: 'SGF Academy Monthly',
    category: 'SGF',
    price: 4500,
    sessions: 12,
    expiryDays: 30,
    branch: 'ALL',
    type: 'Group'
  };

  const mmaPackage: Package = {
    id: 'pkg-mma',
    name: 'MMA Academy Classes',
    category: 'Classes',
    price: 4000,
    sessions: 12,
    expiryDays: 30,
    branch: 'ALL',
    type: 'Group'
  };

  const adultWithoutMembership: Client = {
    id: 'client-adult-none',
    name: 'Adult Non-Member',
    phone: '01000000001',
    status: 'Expired',
    dateOfBirth: '1995-05-15',
    memberCategory: 'Adults'
  };

  const adultWithMembership: Client = {
    id: 'client-adult-active',
    name: 'Adult Active Member',
    phone: '01000000002',
    status: 'Active',
    dateOfBirth: '1995-05-15',
    memberCategory: 'Adults',
    membershipExpiry: '2027-01-01T00:00:00.000Z',
    packages: [
      {
        id: 'cp-1',
        packageName: 'Basic Membership',
        status: 'Active',
        startDate: '2026-01-01T00:00:00.000Z',
        endDate: '2027-01-01T00:00:00.000Z'
      }
    ]
  };

  const kidUnder16: Client = {
    id: 'client-kid',
    name: 'Junior Athlete',
    phone: '01000000003',
    status: 'Active',
    dateOfBirth: '2012-08-20', // Age 14 in 2026
    memberCategory: 'Kids Only'
  };

  it('1. Primary membership package detection (including explicit hierarchy)', () => {
    assert.strictEqual(isPrimaryMembershipPackage(primaryPackage), true);
    assert.strictEqual(isPrimaryMembershipPackage({ name: 'Annual Membership' }), true);
    assert.strictEqual(isPrimaryMembershipPackage(ptPackage), false);
    assert.strictEqual(isPrimaryMembershipPackage(nutritionPackage), false);
    assert.strictEqual(isPrimaryMembershipPackage(sgfPackage), false);

    // Explicit hierarchy overrides category/name heuristics
    assert.strictEqual(isPrimaryMembershipPackage({ name: 'Custom Access Plan', category: 'Custom', hierarchy: 'Primary' }), true);
    assert.strictEqual(isPrimaryMembershipPackage({ name: 'Bonus Membership Addon', category: 'Membership', hierarchy: 'Secondary' }), false);
  });

  it('2. PT vs exempt package detection (only PT requires primary; Academy, SGF, MMA, Nutrition, Physio, Drop-in are exempt)', () => {
    assert.strictEqual(isAcademyOrExemptPackage(sgfPackage), true);
    assert.strictEqual(isAcademyOrExemptPackage(mmaPackage), true);
    assert.strictEqual(isAcademyOrExemptPackage({ category: 'Gymnastics', name: 'Gymnastics Kids' }), true);
    assert.strictEqual(isAcademyOrExemptPackage({ category: 'Drop-in / Day Pass', name: 'Day Pass' }), true);
    assert.strictEqual(isAcademyOrExemptPackage(nutritionPackage), true);
    assert.strictEqual(isAcademyOrExemptPackage({ category: 'Physiotherapy', name: '3 Sessions Physio' }), true);
    assert.strictEqual(isAcademyOrExemptPackage({ category: 'Complimentary', name: 'Complimentary Trial' }), true);
    assert.strictEqual(isAcademyOrExemptPackage({ category: 'Personal Training', name: '20 Sessions Private Training - BASSEM YOUSSEF [NON- MEMBER]' }), true);
    assert.strictEqual(isAcademyOrExemptPackage(ptPackage), false);
    assert.strictEqual(isAcademyOrExemptPackage(primaryPackage), false);

    assert.strictEqual(isPersonalTrainingPackage(ptPackage), true);
    assert.strictEqual(isPersonalTrainingPackage(sgfPackage), false);
    assert.strictEqual(isPersonalTrainingPackage(mmaPackage), false);
    assert.strictEqual(isPersonalTrainingPackage(nutritionPackage), false);
    assert.strictEqual(isPersonalTrainingPackage(primaryPackage), false);
  });

  it('3. Under-16 kid detection via date of birth and category', () => {
    assert.strictEqual(isClientUnder16OrJunior(kidUnder16), true);
    assert.strictEqual(isClientUnder16OrJunior(adultWithoutMembership), false);
    assert.strictEqual(isClientUnder16OrJunior({ id: 'c1', name: 'Junior', phone: '010', memberCategory: 'Junior Only', status: 'Active' }), true);
  });

  it('4. Purchasing a primary membership is always allowed', () => {
    const res = validateMembershipEligibility(adultWithoutMembership, primaryPackage);
    assert.strictEqual(res.allowed, true);
    assert.strictEqual(res.isPrimaryMembership, true);
  });

  it('5. Adult without primary membership cannot purchase PT', () => {
    const res = validateMembershipEligibility(adultWithoutMembership, ptPackage);
    assert.strictEqual(res.allowed, false);
    assert.match(res.reason || '', /primary gym membership is required/i);
  });

  it('6. Adult with active primary membership can purchase PT', () => {
    const res = validateMembershipEligibility(adultWithMembership, ptPackage);
    assert.strictEqual(res.allowed, true);
  });

  it('7. Adult without primary membership CAN purchase Nutrition, Physio, and external non-PT packages', () => {
    const resNut = validateMembershipEligibility(adultWithoutMembership, nutritionPackage);
    assert.strictEqual(resNut.allowed, true);
    assert.strictEqual(resNut.isExempt, true);

    const resPhysio = validateMembershipEligibility(adultWithoutMembership, {
      id: 'pkg-physio',
      name: '3 Sessions Physio',
      category: 'Physiotherapy',
      price: 1500,
      sessions: 3,
      expiryDays: 30,
      branch: 'ALL',
      type: 'Other',
      hierarchy: 'Secondary',
    });
    assert.strictEqual(resPhysio.allowed, true);
    assert.strictEqual(resPhysio.isExempt, true);
  });

  it('8. Adult with active primary membership can purchase Nutrition or PT', () => {
    const res = validateMembershipEligibility(adultWithMembership, nutritionPackage);
    assert.strictEqual(res.allowed, true);
  });

  it('9. Young kids 16 and below CAN purchase PT without a primary membership', () => {
    const res = validateMembershipEligibility(kidUnder16, ptPackage);
    assert.strictEqual(res.allowed, true);
    assert.match(res.exemptionReason || '', /Kids 16 and below/i);
  });

  it('10. Anyone can purchase Academy classes (SGF, MMA) without a primary membership', () => {
    const resSgf = validateMembershipEligibility(adultWithoutMembership, sgfPackage);
    assert.strictEqual(resSgf.allowed, true);

    const resMma = validateMembershipEligibility(adultWithoutMembership, mmaPackage);
    assert.strictEqual(resMma.allowed, true);
  });

  it('11. Non-Inzan tenants (like Strike Boxing) are 100% exempt from primary membership requirements', () => {
    const resStrike = validateMembershipEligibility(adultWithoutMembership, ptPackage, new Date(), 'strike');
    assert.strictEqual(resStrike.allowed, true);
    assert.strictEqual(resStrike.isExempt, true);
  });

  it('12. Only adult Personal Training requires primary membership; Academy/SGF/MMA/Nutrition/Physio/External stay exempt even with hierarchy === Secondary', () => {
    const exemptSecondaryPackages: Array<Partial<Package>> = [
      { id: '1F2l7k56eak56uBKvIWF', name: 'MMA Academy', category: 'Classes', hierarchy: 'Secondary' },
      { id: 'inzan-mma-12', name: 'MMA Academy (12 Sessions)', category: 'MMA', hierarchy: 'Secondary' },
      { id: 'redgits-pkg-126', name: 'MMA - 8 Sessions - partner - Ezzat', category: 'SGF', hierarchy: 'Secondary' },
      { id: 'redgits-pkg-183', name: '8 Sessions Gymnastics', category: 'Gymnastics', hierarchy: 'Secondary' },
      { id: 'redgits-pkg-sgf', name: 'SGF - 12 Sessions Group Class', category: 'SGF', hierarchy: 'Secondary' },
      { id: 'inzan-comp', name: 'Complimentary Trial', category: 'Complimentary', hierarchy: 'Secondary' },
      { id: 'nut-plan', name: '8 Sessions Nutrition', category: 'Nutrition', hierarchy: 'Secondary' },
      { id: 'physio-3', name: '3 Sessions Physio', category: 'Physiotherapy', hierarchy: 'Secondary' },
      { id: 's1', name: 'Recovery Add-on', hierarchy: 'Secondary' },
      { id: 'non-mem-pt', name: '20 Sessions Private Training - BASSEM YOUSSEF [NON- MEMBER]', category: 'Personal Training', hierarchy: 'Secondary' },
      { id: 'ballet-pt', name: '8 Sessions - PT 1 on 1 [Ballet]', category: 'Classes', hierarchy: 'Secondary' },
    ];

    for (const pkg of exemptSecondaryPackages) {
      const res = validateMembershipEligibility(adultWithoutMembership, pkg as Package);
      assert.strictEqual(res.allowed, true, `Expected ${pkg.name} (${pkg.category}) to be exempt without primary membership`);
      assert.strictEqual(res.isExempt, true);
    }

    // Adult Personal Training packages (including Nutrition+PT combo and misclassified gym PT under SGF) STILL require active primary membership for adults
    const ptPackagesRequiringPrimary: Array<Partial<Package>> = [
      { ...ptPackage, hierarchy: 'Secondary' },
      { id: 'redgits-pkg-26', name: '12 Sessions - PT 1 on 1', category: 'SGF', hierarchy: 'Secondary' },
      { id: 'nut-pt-8', name: '8 Sessions Nutrition + PT Sessions', category: 'Nutrition', hierarchy: 'Secondary' },
    ];

    for (const pkg of ptPackagesRequiringPrimary) {
      const deniedRes = validateMembershipEligibility(adultWithoutMembership, pkg as Package);
      assert.strictEqual(deniedRes.allowed, false, `Expected ${pkg.name} to require active primary membership for adult without one`);

      const allowedRes = validateMembershipEligibility(adultWithMembership, pkg as Package);
      assert.strictEqual(allowedRes.allowed, true, `Expected ${pkg.name} to be allowed for adult with active primary membership`);
    }

    // Kids <= 16 and explicit Youth PT packages remain exempt for PT
    const secondaryPtPkg: Package = { ...ptPackage, hierarchy: 'Secondary' };
    assert.strictEqual(validateMembershipEligibility(kidUnder16, secondaryPtPkg).allowed, true);

    const adultMissingDob: Client = { id: 'client-no-dob', name: 'Young Member', phone: '01000000009', status: 'Expired' };
    const youthPtPkg: Package = {
      ...ptPackage,
      id: 'youth-pt-20',
      name: '20 Sessions - PT 1 on 1 YOUTH',
      hierarchy: 'Secondary',
    };
    const youthRes = validateMembershipEligibility(adultMissingDob, youthPtPkg);
    assert.strictEqual(youthRes.allowed, true);
    assert.strictEqual(youthRes.isExempt, true);
  });

  it('13. validatePackageTimeWindow enforces time-restricted packages', () => {
    // Non-restricted package is always allowed
    assert.strictEqual(validatePackageTimeWindow(primaryPackage, new Date('2026-06-01T21:00:00')).allowed, true);

    const morningPackage: Partial<Package> = {
      name: 'Morning Access',
      isTimeRestricted: true,
      allowedStartTime: '06:00',
      allowedEndTime: '14:00'
    };

    const at10am = new Date(2026, 5, 1, 10, 30, 0);
    const resInside = validatePackageTimeWindow(morningPackage, at10am);
    assert.strictEqual(resInside.allowed, true);

    const at6pm = new Date(2026, 5, 1, 18, 15, 0);
    const resOutside = validatePackageTimeWindow(morningPackage, at6pm);
    assert.strictEqual(resOutside.allowed, false);
    assert.match(resOutside.reason || '', /06:00 and 14:00/);
  });

  it('14. validateFreezeDurationLimits enforces min, max, and total freeze allowance days', () => {
    const pkgWithFreezeLimits: Partial<Package> = {
      name: 'Annual Membership',
      minFreezeDays: 7,
      maxFreezeDays: 30,
      freezeAllowanceDays: 45
    };

    // Valid freeze request
    const validRes = validateFreezeDurationLimits(pkgWithFreezeLimits, 14, 10);
    assert.strictEqual(validRes.allowed, true);

    // Below minimum freeze days
    const belowMinRes = validateFreezeDurationLimits(pkgWithFreezeLimits, 3, 0);
    assert.strictEqual(belowMinRes.allowed, false);
    assert.match(belowMinRes.reason || '', /Minimum freeze duration is 7/);

    // Above maximum freeze days
    const aboveMaxRes = validateFreezeDurationLimits(pkgWithFreezeLimits, 35, 0);
    assert.strictEqual(aboveMaxRes.allowed, false);
    assert.match(aboveMaxRes.reason || '', /Maximum single freeze duration is 30/);

    // Exceeds total freeze allowance
    const exceedsTotalRes = validateFreezeDurationLimits(pkgWithFreezeLimits, 20, 30);
    assert.strictEqual(exceedsTotalRes.allowed, false);
    assert.match(exceedsTotalRes.reason || '', /exceeds total freeze allowance of 45/);
  });
});

