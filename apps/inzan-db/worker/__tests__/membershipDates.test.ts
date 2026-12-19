import { describe, expect, it } from 'vitest';
import { correctMembershipPackages, getLatestPackageEnd } from '../membershipDates';

describe('membership date correction', () => {
  it('re-anchors a renewal shifted two years ahead to the purchase date', () => {
    const fixes = correctMembershipPackages([
      { id: 'a', hierarchyType: 'Primary', createdAt: '2026-11-27 13:25:53', startDate: '2028-11-29', endDate: '2029-11-29' },
    ]);
    expect(fixes[0]).toMatchObject({ changed: true, newStart: '2026-11-27', newEnd: '2027-11-27' });
  });

  it('keeps a legit early renewal that starts the day after the previous membership', () => {
    const fixes = correctMembershipPackages([
      { id: 'old', hierarchyType: 'Primary', createdAt: '2025-12-01', startDate: '2025-12-01', endDate: '2026-11-30' },
      { id: 'new', hierarchyType: 'Primary', createdAt: '2026-08-31', startDate: '2026-12-01', endDate: '2027-12-01' },
    ]);
    expect(fixes.every((f) => !f.changed)).toBe(true);
  });

  it('keeps freeze-extended lengths and ignores secondary PT packages', () => {
    const end = getLatestPackageEnd({
      packages: [
        { hierarchyType: 'Primary', createdAt: '2026-01-01', startDate: '2026-01-01', endDate: '2027-02-15' },
        { hierarchyType: 'Secondary', category: 'Personal Training', createdAt: '2026-06-01', startDate: '2030-01-01', endDate: '2031-01-01' },
      ],
    });
    expect(end?.toISOString().slice(0, 10)).toBe('2027-02-15');
  });
});
