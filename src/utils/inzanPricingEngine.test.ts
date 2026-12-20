import { describe, it, expect } from 'vitest';
import type { Client, Package } from '../types';
import {
  INZAN_ANNUAL_MEMBERSHIP_BENEFITS,
  resolveInzanPackagePrice,
  inferRecommendedAccountPrefix,
  isClientOutsider,
  filterPackagesForAccountType,
  getAccountTypeFilterLabel,
  isPrimaryGymMembershipPackage,
  getUpgradableAccountPrefix,
  hasStalePrefixedFlagOnNumericMember,
  buildGymMemberUpgradeIdentityUpdate,
} from './inzanPricingEngine';
import { validateMembershipEligibility } from './membershipRules';
import { isRawDatabaseDocId, getSafeDisplayLeadId, getPreferredMemberCode } from '../constants';

const now = new Date('2026-12-14T12:00:00.000Z');

const activeMember: Client = {
  id: 'm1',
  name: 'Active Gym Member',
  phone: '01000000001',
  status: 'Active',
  memberId: '5001',
  packages: [
    {
      id: 'cp-1',
      packageName: 'Basic Membership',
      startDate: '2026-11-01',
      endDate: '2027-11-01',
      status: 'Active',
    },
  ],
};

const premiumAnnualMember: Client = {
  id: 'm2',
  name: 'Premium Annual Member',
  phone: '01000000002',
  status: 'Active',
  memberId: '5002',
  packages: [
    {
      id: 'cp-2',
      packageName: 'Premium Annual Membership',
      startDate: '2026-11-01',
      endDate: '2027-11-01',
      status: 'Active',
    },
  ],
};

const memberWithPt: Client = {
  id: 'm3',
  name: 'Member With PT',
  phone: '01000000003',
  status: 'Active',
  memberId: '5003',
  packages: [
    {
      id: 'cp-3a',
      packageName: 'Basic Membership',
      startDate: '2026-11-01',
      endDate: '2027-11-01',
      status: 'Active',
    },
    {
      id: 'cp-3b',
      packageName: '12 Sessions - PT 1 on 1',
      startDate: '2026-12-01',
      endDate: '2027-01-30',
      sessionsTotal: 12,
      sessionsRemaining: 8,
      status: 'Active',
    },
  ],
};

const sgfOutsiderQ: Client = {
  id: 'q1',
  name: 'SGF Outsider',
  phone: '01000000004',
  status: 'Active',
  memberId: 'Q1935',
  packages: [],
};

const youthPtO: Client = {
  id: 'o1',
  name: 'Youth Athlete',
  phone: '01000000005',
  status: 'Active',
  memberId: 'O1493',
  packages: [],
};

function makePkg(partial: Partial<Package>): Package {
  return {
    id: partial.id || 'pkg-test',
    name: partial.name || 'Test Package',
    price: partial.price ?? 0,
    sessions: partial.sessions ?? 8,
    expiryDays: partial.expiryDays ?? 30,
    branch: 'ALL',
    type: partial.type || 'Group',
    category: partial.category,
    ...partial,
  };
}

describe('inzanPricingEngine', () => {
  it('resolves Sheet 1 SGF Group, Private, and Ezzat Heidar Member vs Outsider prices accurately', () => {
    const sgf1mGroup8 = makePkg({ name: '8 Sessions MMA - Group (SGF)', category: 'SGF', sessions: 8, price: 3050 });
    expect(resolveInzanPackagePrice(sgf1mGroup8, activeMember, { now }).effectivePrice).toBe(2750);
    expect(resolveInzanPackagePrice(sgf1mGroup8, sgfOutsiderQ, { now }).effectivePrice).toBe(3050);

    const sgf3mGroup36 = makePkg({ name: '36 Sessions MMA - Group (SGF)', category: 'SGF', sessions: 36, price: 8900 });
    expect(resolveInzanPackagePrice(sgf3mGroup36, activeMember, { now }).effectivePrice).toBe(8350);
    expect(resolveInzanPackagePrice(sgf3mGroup36, null, { forcedPrefix: 'Q', now }).effectivePrice).toBe(8900);

    const sgfPartner8 = makePkg({ name: '8 Sessions MMA - Partner (SGF)', category: 'SGF', sessions: 8, price: 4550, type: 'Private' });
    expect(resolveInzanPackagePrice(sgfPartner8, activeMember, { now }).effectivePrice).toBe(3650);
    expect(resolveInzanPackagePrice(sgfPartner8, sgfOutsiderQ, { now }).effectivePrice).toBe(4550);

    const sgf1on1_12 = makePkg({ name: 'SGF - 12 Sessions 1 on 1', category: 'SGF', sessions: 12, price: 8700, type: 'Private' });
    expect(resolveInzanPackagePrice(sgf1on1_12, activeMember, { now }).effectivePrice).toBe(7450);
    expect(resolveInzanPackagePrice(sgf1on1_12, sgfOutsiderQ, { now }).effectivePrice).toBe(8700);

    const ezzatPartner12 = makePkg({ name: 'SGF - 12 Sessions Partner [EZZAT HEIDAR]', category: 'SGF', sessions: 12, price: 6800, type: 'Private' });
    expect(resolveInzanPackagePrice(ezzatPartner12, activeMember, { now }).effectivePrice).toBe(5200);
    expect(resolveInzanPackagePrice(ezzatPartner12, sgfOutsiderQ, { now }).effectivePrice).toBe(6800);

    const ezzat1on1_1 = makePkg({ name: 'SGF - 1 Session Private [EZZAT HEIDAR]', category: 'SGF', sessions: 1, price: 1200, type: 'Private' });
    expect(resolveInzanPackagePrice(ezzat1on1_1, activeMember, { now }).effectivePrice).toBe(1000);
    expect(resolveInzanPackagePrice(ezzat1on1_1, sgfOutsiderQ, { now }).effectivePrice).toBe(1200);
  });

  it('resolves Sheet 2 Classes, Mat Pilates, Inversion Workshop, and Nutrition With/Without PT pricing', () => {
    const class8Group = makePkg({ name: '8 Sessions Group Class', category: 'Classes', sessions: 8, price: 3120 });
    expect(resolveInzanPackagePrice(class8Group, activeMember, { now }).effectivePrice).toBe(2800);
    expect(resolveInzanPackagePrice(class8Group, sgfOutsiderQ, { now }).effectivePrice).toBe(3120);

    const pilates4 = makePkg({ name: '4 Sessions MAT PILATES', category: 'Classes', sessions: 4, price: 2200 });
    expect(resolveInzanPackagePrice(pilates4, activeMember, { now }).effectivePrice).toBe(1800);
    expect(resolveInzanPackagePrice(pilates4, sgfOutsiderQ, { now }).effectivePrice).toBe(2200);

    const nanita = makePkg({ name: 'Inversion Workshop with Nanita', category: 'Classes', sessions: 1, price: 800 });
    expect(resolveInzanPackagePrice(nanita, activeMember, { now }).effectivePrice).toBe(700);
    expect(resolveInzanPackagePrice(nanita, sgfOutsiderQ, { now }).effectivePrice).toBe(800);

    const nutr4 = makePkg({ name: '4 Sessions Nutrition', category: 'Nutrition', sessions: 4, price: 3300 });
    expect(resolveInzanPackagePrice(nutr4, memberWithPt, { now }).effectivePrice).toBe(2750);
    expect(resolveInzanPackagePrice(nutr4, activeMember, { now }).effectivePrice).toBe(3300);

    const nutr12 = makePkg({ name: '12 Sessions Nutrition', category: 'Nutrition', sessions: 12, price: 7150 });
    expect(resolveInzanPackagePrice(nutr12, memberWithPt, { now }).effectivePrice).toBe(6600);
    expect(resolveInzanPackagePrice(nutr12, sgfOutsiderQ, { now }).effectivePrice).toBe(7150);
  });

  it('applies Sheet 4 Premium Annual perk discounts without changing base lookup', () => {
    const class8Group = makePkg({ name: '8 Sessions Group Class', category: 'Classes', sessions: 8, price: 3120 });
    const resClass = resolveInzanPackagePrice(class8Group, premiumAnnualMember, { now });
    expect(resClass.effectivePrice).toBe(2800);
    expect(resClass.annualPerkDiscountPct).toBe(5);

    const nutr8 = makePkg({ name: '8 Sessions Nutrition', category: 'Nutrition', sessions: 8, price: 5500 });
    const resNutr = resolveInzanPackagePrice(nutr8, premiumAnnualMember, { now });
    expect(resNutr.annualPerkDiscountPct).toBe(10);

    const physio = makePkg({ name: 'Physiotherapy Recovery Session', category: 'Physiotherapy', sessions: 1, price: 900 });
    const resPhysio = resolveInzanPackagePrice(physio, premiumAnnualMember, { now });
    expect(resPhysio.annualPerkDiscountPct).toBe(15);

    expect(INZAN_ANNUAL_MEMBERSHIP_BENEFITS.premium_annual.price).toBe(31500);
    expect(INZAN_ANNUAL_MEMBERSHIP_BENEFITS.basic_annual.price).toBe(27850);
    expect(INZAN_ANNUAL_MEMBERSHIP_BENEFITS.premium_annual.freezeAllowanceDays).toBe(84);
    expect(INZAN_ANNUAL_MEMBERSHIP_BENEFITS.basic_annual.freezeAllowanceDays).toBe(56);
  });

  it('allows SGF Q-accounts and Youth PT O-accounts standalone without primary membership', () => {
    const sgfPkg = makePkg({ name: '8 Sessions MMA - Group (SGF)', category: 'SGF', sessions: 8, price: 3050 });
    expect(inferRecommendedAccountPrefix(sgfPkg)).toBe('Q');
    expect(isClientOutsider(sgfOutsiderQ, 'Q', now)).toBe(true);
    expect(validateMembershipEligibility(sgfOutsiderQ, sgfPkg, now, 'inzanathletics').allowed).toBe(true);

    const ptAdultPkg = makePkg({ name: '12 Sessions - PT 1 on 1', category: 'Personal Training', sessions: 12, price: 9000, type: 'Private' });
    const ptYouthPkg = makePkg({ name: '8 Sessions - Group PT From 3 to 5 YOUTH', category: 'Personal Training', sessions: 8, price: 5500, type: 'Private' });
    expect(inferRecommendedAccountPrefix(ptYouthPkg)).toBe('O');
    expect(validateMembershipEligibility(youthPtO, ptYouthPkg, now, 'inzanathletics').allowed).toBe(true);
    expect(validateMembershipEligibility(youthPtO, ptAdultPkg, now, 'inzanathletics').allowed).toBe(true);
  });

  it('hides raw 20-char database document IDs while preserving numeric, Q, and O codes', () => {
    expect(isRawDatabaseDocId('olfjiJBxlkUEq5nJB9V4')).toBe(true);
    expect(isRawDatabaseDocId('34557')).toBe(false);
    expect(isRawDatabaseDocId('Q1935')).toBe(false);
    expect(isRawDatabaseDocId('O1493')).toBe(false);
    expect(getSafeDisplayLeadId({ id: 'olfjiJBxlkUEq5nJB9V4', leadId: 'olfjiJBxlkUEq5nJB9V4' })).toBe('');
    expect(getSafeDisplayLeadId({ id: 'abc', leadId: '34557' })).toBe('34557');
    expect(getPreferredMemberCode({ memberId: 'olfjiJBxlkUEq5nJB9V4', barcode: 'Q1935' })).toBe('Q1935');
  });

  it('filters packages dynamically by Account Type prefix (Q, O, C, P, standard)', () => {
    const earlyBird3m = makePkg({ id: 'eb3', name: 'Early Bird [3 Months]', category: 'Membership', hierarchy: 'Primary', price: 9650 });
    const morning3m = makePkg({ id: 'm3', name: 'Morning 3 Months Membership', category: 'Membership', hierarchy: 'Primary', price: 9500 });
    const sgf8 = makePkg({ id: 'sgf8', name: '8 Sessions MMA - Group (SGF)', category: 'SGF', hierarchy: 'Secondary', price: 3050 });
    const pilates1 = makePkg({ id: 'pil1', name: '1 Session MAT PILATES', category: 'Classes', hierarchy: 'Secondary', price: 750 });
    const adultPt12 = makePkg({ id: 'pt12', name: '12 Sessions - PT 1 on 1', category: 'Personal Training', hierarchy: 'Secondary', price: 9000 });
    const ptYouth = makePkg({ id: 'pty8', name: '8 Sessions - Group PT From 3 to 5 YOUTH', category: 'Personal Training', hierarchy: 'Secondary', price: 5500 });
    const kidsBallet = makePkg({ id: 'kb8', name: '8 Sessions Ballet - KIDS', category: 'Classes', hierarchy: 'Secondary', price: 2400 });
    const physioRec = makePkg({ id: 'phy1', name: 'Recovery Full Body', category: 'Physiotherapy', hierarchy: 'Secondary', price: 900 });
    const famAnnual = makePkg({ id: 'fady1', name: "Basic Membership Annual [FADY'S FAMILY]", category: 'Complimentary', hierarchy: 'Secondary', price: 37500 });

    const all = [earlyBird3m, morning3m, sgf8, pilates1, adultPt12, ptYouth, kidsBallet, physioRec, famAnnual];

    expect(filterPackagesForAccountType(all, '').length).toBe(all.length);
    expect(getAccountTypeFilterLabel('Q')).toContain('SGF');

    const qList = filterPackagesForAccountType(all, 'Q');
    expect(qList.map((p) => p.id)).toContain('sgf8');
    expect(qList.map((p) => p.id)).toContain('pil1');
    expect(qList[0]?.id).toBe('sgf8');
    expect(qList.map((p) => p.id)).not.toContain('eb3');
    expect(qList.map((p) => p.id)).not.toContain('m3');
    expect(qList.map((p) => p.id)).not.toContain('pt12');

    const oList = filterPackagesForAccountType(all, 'O');
    expect(oList.map((p) => p.id)).toEqual(['pty8', 'kb8']);

    const cList = filterPackagesForAccountType(all, 'C');
    expect(cList.map((p) => p.id)).toEqual(['phy1']);

    const pList = filterPackagesForAccountType(all, 'P');
    expect(pList.map((p) => p.id)).toContain('fady1');
    expect(pList[0]?.id).toBe('fady1');
  });

  it('distinguishes Primary Gym Memberships from Drop-Ins, SGF, PT, Physio, and Nutrition', () => {
    expect(isPrimaryGymMembershipPackage(makePkg({ name: 'Basic Annual Membership', category: 'Membership', hierarchy: 'Primary', expiryDays: 365 }))).toBe(true);
    expect(isPrimaryGymMembershipPackage(makePkg({ name: 'Premium Annual Membership', category: 'Membership', hierarchy: 'Primary', expiryDays: 365 }))).toBe(true);
    expect(isPrimaryGymMembershipPackage(makePkg({ name: '3 Months Membership', category: 'Membership', hierarchy: 'Primary', expiryDays: 90 }))).toBe(true);
    expect(isPrimaryGymMembershipPackage(makePkg({ name: 'Early Bird [3 Months]', category: 'Membership', hierarchy: 'Primary', expiryDays: 90 }))).toBe(true);

    expect(isPrimaryGymMembershipPackage(makePkg({ name: 'Drop-In', category: 'Membership', hierarchy: 'Primary', expiryDays: 1 }))).toBe(false);
    expect(isPrimaryGymMembershipPackage(makePkg({ name: 'VIP Invitation', category: 'Complimentary', hierarchy: 'Primary', expiryDays: 7 }))).toBe(false);
    expect(isPrimaryGymMembershipPackage(makePkg({ name: '8 Sessions MMA - Group (SGF)', category: 'SGF', hierarchy: 'Secondary', expiryDays: 30 }))).toBe(false);
    expect(isPrimaryGymMembershipPackage(makePkg({ name: '12 Sessions - PT 1 on 1', category: 'Personal Training', type: 'Private', hierarchy: 'Secondary', expiryDays: 60 }))).toBe(false);
    expect(isPrimaryGymMembershipPackage(makePkg({ name: '4 Sessions MAT PILATES', category: 'Classes', hierarchy: 'Secondary', expiryDays: 30 }))).toBe(false);
    expect(isPrimaryGymMembershipPackage(makePkg({ name: 'Recovery Full Body', category: 'Physiotherapy', hierarchy: 'Secondary', expiryDays: 30 }))).toBe(false);
    expect(isPrimaryGymMembershipPackage(makePkg({ name: '8 Sessions Nutrition', category: 'Nutrition', hierarchy: 'Secondary', expiryDays: 60 }))).toBe(false);
  });

  it('infers package-first account ID prefixes (Primary -> null, SGF -> Q, Youth/Gymnastics -> O, Physio -> C)', () => {
    expect(inferRecommendedAccountPrefix(makePkg({ name: 'Basic Annual Membership', category: 'Membership', hierarchy: 'Primary', expiryDays: 365 }))).toBe(null);
    expect(inferRecommendedAccountPrefix(makePkg({ name: '8 Sessions MMA - Group (SGF)', category: 'SGF', hierarchy: 'Secondary' }))).toBe('Q');
    expect(inferRecommendedAccountPrefix(makePkg({ name: '8 Sessions - Group PT From 3 to 5 YOUTH', category: 'Personal Training', type: 'Private' }))).toBe('O');
    expect(inferRecommendedAccountPrefix(makePkg({ name: 'Youth Gymnastics Monthly', category: 'Gymnastics', hierarchy: 'Secondary' }))).toBe('O');
    expect(inferRecommendedAccountPrefix(makePkg({ name: '8 Sessions Ballet - KIDS', category: 'Classes', hierarchy: 'Secondary' }))).toBe('O');
    expect(inferRecommendedAccountPrefix(makePkg({ name: 'Cure Clinic Physio Assessment', category: 'Physiotherapy', hierarchy: 'Secondary' }))).toBe('C');
    expect(getAccountTypeFilterLabel('')).toBe('Auto (From Selected Package)');
  });

  it('upgrades Q/O/C profiles to regular numeric Gym Member #IDs while preserving legacy barcodes and respecting P & numeric accounts', () => {
    expect(getUpgradableAccountPrefix({ memberId: 'Q1935' })).toBe('Q');
    expect(getUpgradableAccountPrefix({ memberId: 'O1493' })).toBe('O');
    expect(getUpgradableAccountPrefix({ memberId: 'C201' })).toBe('C');
    expect(getUpgradableAccountPrefix({ memberId: 'P20', memberCodePrefix: 'P' })).toBe(null);
    expect(getUpgradableAccountPrefix({ memberId: '4812', memberCodePrefix: 'O', barcode: 'O1131' })).toBe(null);

    expect(hasStalePrefixedFlagOnNumericMember({ memberId: '4812', memberCodePrefix: 'O' })).toBe(true);
    expect(hasStalePrefixedFlagOnNumericMember({ memberId: '5001', memberCodePrefix: '' })).toBe(false);
    expect(hasStalePrefixedFlagOnNumericMember({ memberId: 'Q1935', memberCodePrefix: 'Q' })).toBe(false);

    const qUpgrade = buildGymMemberUpgradeIdentityUpdate(
      { memberId: 'Q1935', barcode: 'q1935', memberCodePrefix: 'Q', secondaryBarcodes: ['9988'] },
      '5740'
    );
    expect(qUpgrade.memberId).toBe('5740');
    expect(qUpgrade.barcode).toBe('5740');
    expect(qUpgrade.memberCodePrefix).toBe('');
    expect(qUpgrade.previousPrefixedMemberId).toBe('Q1935');
    expect(qUpgrade.upgradedFromPrefix).toBe('Q');
    expect(qUpgrade.secondaryBarcodes).toContain('Q1935');
    expect(qUpgrade.secondaryBarcodes).toContain('9988');
    expect(qUpgrade.secondaryBarcodes).not.toContain('5740');

    const oUpgrade = buildGymMemberUpgradeIdentityUpdate({ memberId: 'O1493', memberCodePrefix: 'O' }, '5741');
    expect(oUpgrade.memberId).toBe('5741');
    expect(oUpgrade.previousPrefixedMemberId).toBe('O1493');
    expect(oUpgrade.upgradedFromPrefix).toBe('O');
    expect(oUpgrade.secondaryBarcodes).toEqual(['O1493']);

    const cUpgrade = buildGymMemberUpgradeIdentityUpdate({ memberId: 'C201', memberCodePrefix: 'C' }, '5742');
    expect(cUpgrade.memberId).toBe('5742');
    expect(cUpgrade.previousPrefixedMemberId).toBe('C201');
    expect(cUpgrade.upgradedFromPrefix).toBe('C');
    expect(cUpgrade.secondaryBarcodes).toEqual(['C201']);
  });
});
