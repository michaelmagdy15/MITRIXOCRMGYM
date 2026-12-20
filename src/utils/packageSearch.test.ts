import { describe, it, expect } from 'vitest';
import type { Package } from '../types';
import { rankPackagesForSearch } from './packageSearch';
import { resolvePackageCategoryBucket } from './membershipRules';

function makePkg(id: string, name: string, opts: Partial<Package> & Record<string, any> = {}): Package {
  return {
    id,
    name,
    price: 3500,
    sessions: 8,
    expiryDays: 30,
    category: 'Personal Training',
    type: 'Group',
    status: 'Active',
    isActive: true,
    ...opts,
  } as Package;
}

const SAMPLE_CATALOG: Package[] = [
  makePkg('redgits-pkg-78', '8 Sessions MMA - Group (SGF)', {
    category: 'SGF',
    price: 3050,
    sessions: 8,
    legacyName: 'SGF - 8 Sessions Group Class',
    searchAliases: ['8 Sessions MMA - Group (SGF)', 'SGF - 8 Sessions Group Class', '8 Sessions MMA Group'],
  }),
  makePkg('redgits-pkg-80', '12 Sessions MMA - Group (SGF)', {
    category: 'SGF',
    price: 3750,
    sessions: 12,
    legacyName: 'SGF - 12 Sessions Group Class',
    searchAliases: ['12 Sessions MMA - Group (SGF)', 'SGF - 12 Sessions Group Class', '12 Sessions MMA Group'],
  }),
  makePkg('redgits-pkg-217', '36 Sessions MMA - Group (SGF)', {
    category: 'SGF',
    price: 8900,
    sessions: 36,
    expiryDays: 90,
    legacyName: '36 sessions - SGF Group Class',
    searchAliases: ['36 Sessions MMA - Group (SGF)', '36 sessions - SGF Group Class'],
  }),
  makePkg('redgits-pkg-84', '8 Sessions MMA - Partner (SGF)', {
    category: 'SGF',
    price: 4550,
    sessions: 8,
    legacyName: 'SGF - 8 Sessions Partner',
    searchAliases: ['8 Sessions MMA - Partner (SGF)', '8 Sessions MMA - Partener (SGF)', 'SGF - 8 Sessions Partner'],
  }),
  makePkg('redgits-pkg-188', '8 Sessions - Group PT From 3 to 5 YOUTH', {
    category: 'Personal Training',
    price: 5500,
    sessions: 8,
    legacyName: '8 Sessions - PT YOUTH Group [ 3 to 5 ]',
    searchAliases: ['8 Sessions - Group PT From 3 to 5 YOUTH', '8 Sessions - PT YOUTH Group [ 3 to 5 ]', '8 Sessions PT Youth'],
  }),
  makePkg('redgits-pkg-66', '12 Sessions - Group PT from 3 to 5 Persons', {
    category: 'Personal Training',
    price: 6380,
    sessions: 12,
    searchAliases: ['12 Sessions - Group PT From 3 to 5', '12 Sessions - Group PT from 3 to 5 Persons'],
  }),
  makePkg('redgits-pkg-142', '8 sessions Kids Ballet 4-6 YRS', {
    category: 'Classes',
    price: 2040,
    sessions: 8,
    expiryDays: 60,
  }),
  makePkg('redgits-pkg-16', '16 Sessions PT - YOUTH [ old rate ]', {
    category: 'Personal Training',
    price: 7560,
    sessions: 16,
  }),
];

describe('rankPackagesForSearch MMA & Youth sheet parity', () => {
  it('ranks literal YOUTH packages strictly above Kids Ballet when searching "youth"', () => {
    const res = rankPackagesForSearch(SAMPLE_CATALOG, 'youth');
    expect(res.length).toBeGreaterThan(0);
    const first = res[0]!.pkg;
    expect(first.name.toLowerCase()).toContain('youth');
    expect(res.some((r) => r.pkg.id === 'redgits-pkg-188')).toBe(true);
    const youthIdx = res.findIndex((r) => r.pkg.id === 'redgits-pkg-188');
    const balletIdx = res.findIndex((r) => r.pkg.id === 'redgits-pkg-142');
    expect(youthIdx).toBeGreaterThanOrEqual(0);
    expect(balletIdx).toBeGreaterThan(youthIdx);
  });

  it('finds 8 Sessions MMA - Group (SGF) and Partner (SGF) when searching "8 sessions mma"', () => {
    const res = rankPackagesForSearch(SAMPLE_CATALOG, '8 sessions mma');
    const topIds = res.slice(0, 3).map((r) => r.pkg.id);
    expect(topIds).toContain('redgits-pkg-78');
    expect(topIds).toContain('redgits-pkg-84');
  });

  it('handles sheet typo "8 sessions mma - partener" cleanly', () => {
    const res = rankPackagesForSearch(SAMPLE_CATALOG, '8 sessions mma - partener');
    expect(res[0]!.pkg.id).toBe('redgits-pkg-84');
  });

  it('handles stop-words cleanly in "8 sessions - group pt from 3 to 5 youth"', () => {
    const res = rankPackagesForSearch(SAMPLE_CATALOG, '8 sessions - group pt from 3 to 5 youth');
    expect(res[0]!.pkg.id).toBe('redgits-pkg-188');
  });

  it('finds 36 Sessions MMA - Group (SGF) and 12 Sessions MMA - Group (SGF) at #1', () => {
    expect(rankPackagesForSearch(SAMPLE_CATALOG, '36 sessions mma')[0]!.pkg.id).toBe('redgits-pkg-217');
    expect(rankPackagesForSearch(SAMPLE_CATALOG, '12 sessions mma')[0]!.pkg.id).toBe('redgits-pkg-80');
  });

  it('preserves legacy "sgf 8" lookups', () => {
    const res = rankPackagesForSearch(SAMPLE_CATALOG, 'sgf 8');
    const ids = res.slice(0, 2).map((r) => r.pkg.id);
    expect(ids).toContain('redgits-pkg-78');
    expect(ids).toContain('redgits-pkg-84');
  });

  it('strictly maps MMA Academy (Classes) vs MMA vs SGF without cross-category leakage', () => {
    const mmaAcademyClasses = makePkg('mma-acad-cls', 'MMA Academy', { category: 'Classes' });
    const mmaAcademy12 = makePkg('mma-acad-12', 'MMA Academy (12 Sessions)', { category: 'MMA' });
    const sgfPartner = makePkg('sgf-part', '8 Sessions MMA - Partner (SGF)', { category: 'SGF' });

    expect(resolvePackageCategoryBucket(mmaAcademyClasses)).toBe('Classes');
    expect(resolvePackageCategoryBucket(mmaAcademyClasses)).not.toBe('SGF');
    expect(resolvePackageCategoryBucket(mmaAcademyClasses)).not.toBe('MMA');

    expect(resolvePackageCategoryBucket(mmaAcademy12)).toBe('MMA');
    expect(resolvePackageCategoryBucket(sgfPartner)).toBe('SGF');
  });
});
