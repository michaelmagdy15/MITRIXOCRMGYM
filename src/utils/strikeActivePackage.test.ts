import { describe, it, expect } from 'vitest';
import {
  isStrikePackageUsable,
  pickBestStrikeActivePackage,
  normalizeStrikeClientPackages,
  resolveStrikeEffectiveClient,
} from './strikeActivePackage';
import type { Client, ClientPackage } from '../types';

const makePkg = (overrides: Partial<ClientPackage>): ClientPackage => ({
  id: 'pkg-1',
  packageName: 'Test Package',
  status: 'Active',
  ...overrides,
});

const makeClient = (overrides: Partial<Client>): Client => ({
  id: 'client-216',
  name: 'Member 216',
  phone: '01000000000',
  status: 'Expired',
  packageType: '20 S GT (Adult)',
  membershipExpiry: '2026-11-30',
  sessionsRemaining: 0,
  packages: [],
  ...overrides,
} as Client);

describe('strikeActivePackage', () => {
  const today = '2026-12-23';

  it('resolves Member #216 case: prefers active 30 S GT over finished 20 S GT still marked Active', () => {
    const oldPkg = makePkg({
      id: 'pkg-4',
      packageName: '20 S GT (Adult)',
      startDate: '2026-10-05',
      endDate: '2026-11-30',
      sessionsRemaining: 0,
      status: 'Active',
    });
    const newPkg = makePkg({
      id: 'pkg-5',
      packageName: '30 S GT (Adult) - NEW (6,350 LE)',
      startDate: '2026-12-21',
      endDate: '2027-03-21',
      sessionsRemaining: 30,
      status: 'Active',
    });

    const client = makeClient({ packages: [oldPkg, newPkg] });

    expect(isStrikePackageUsable(oldPkg, today)).toBe(false);
    expect(isStrikePackageUsable(newPkg, today)).toBe(true);

    const best = pickBestStrikeActivePackage([oldPkg, newPkg], today);
    expect(best?.id).toBe('pkg-5');

    const normalized = normalizeStrikeClientPackages([oldPkg, newPkg], today);
    expect(normalized[0].status).toBe('Expired');
    expect(normalized[1].status).toBe('Active');

    const resolved = resolveStrikeEffectiveClient(client, today);
    expect(resolved?.packageType).toBe('30 S GT (Adult) - NEW (6,350 LE)');
    expect(resolved?.status).toBe('Active');
    expect(resolved?.sessionsRemaining).toBe(30);
    expect(resolved?.membershipExpiry).toBe('2027-03-21');
    expect(resolved?.startDate).toBe('2026-12-21');
    expect(resolved?.packages?.[0].status).toBe('Expired');
  });

  it('treats unlimited and undefined sessionsRemaining packages as usable when endDate is valid', () => {
    const unlimitedPkg = makePkg({
      id: 'pkg-u',
      packageName: '3 Months Unlimited',
      endDate: '2027-02-01',
      sessionsRemaining: 'unlimited',
      status: 'Active',
    });
    const missingSessionsPkg = makePkg({
      id: 'pkg-m',
      packageName: 'Monthly Open Gym',
      endDate: '2027-01-20',
      sessionsRemaining: undefined,
      status: 'Active',
    });

    expect(isStrikePackageUsable(unlimitedPkg, today)).toBe(true);
    expect(isStrikePackageUsable(missingSessionsPkg, today)).toBe(true);
    expect(pickBestStrikeActivePackage([missingSessionsPkg, unlimitedPkg], today)?.id).toBe('pkg-u');
  });

  it('marks package with 0 sessions as unusable even if endDate is in the future', () => {
    const exhaustedPkg = makePkg({
      id: 'pkg-0',
      packageName: '10 S GT',
      endDate: '2027-04-01',
      sessionsRemaining: 0,
      status: 'Active',
    });
    const activePkg = makePkg({
      id: 'pkg-a',
      packageName: '20 S GT',
      endDate: '2027-03-01',
      sessionsRemaining: 12,
      status: 'Active',
    });

    expect(isStrikePackageUsable(exhaustedPkg, today)).toBe(false);
    expect(pickBestStrikeActivePackage([exhaustedPkg, activePkg], today)?.id).toBe('pkg-a');
  });

  it('falls back to Hold/Frozen package if no Active usable package exists', () => {
    const expiredPkg = makePkg({ id: 'e', endDate: '2026-10-01', sessionsRemaining: 0, status: 'Active' });
    const holdPkg = makePkg({ id: 'h', endDate: '2027-02-15', sessionsRemaining: 10, status: 'Hold' });

    const resolved = resolveStrikeEffectiveClient(makeClient({ packages: [expiredPkg, holdPkg] }), today);
    expect(resolved?.packageType).toBe('Test Package');
    expect(resolved?.membershipExpiry).toBe('2027-02-15');
    expect(resolved?.status).toBe('Hold');
  });

  it('returns Expired when all packages are expired or exhausted', () => {
    const p1 = makePkg({ id: 'p1', endDate: '2026-09-01', sessionsRemaining: 0, status: 'Expired' });
    const p2 = makePkg({ id: 'p2', endDate: '2026-11-15', sessionsRemaining: 5, status: 'Active' });

    const resolved = resolveStrikeEffectiveClient(makeClient({ packages: [p1, p2] }), today);
    expect(resolved?.status).toBe('Expired');
    expect(resolved?.membershipExpiry).toBe('2026-11-15');
    expect(resolved?.packages?.[1].status).toBe('Expired');
  });

  it('returns Nearly Expired when best active package ends within 7 days', () => {
    const p1 = makePkg({ id: 'soon', endDate: '2026-12-28', sessionsRemaining: 5, status: 'Active' });
    const resolved = resolveStrikeEffectiveClient(makeClient({ packages: [p1] }), today);
    expect(resolved?.status).toBe('Nearly Expired');
  });

  it('passes through clients with empty or missing packages unchanged', () => {
    const client = makeClient({ packages: [], status: 'Active', membershipExpiry: '2027-01-10' });
    expect(resolveStrikeEffectiveClient(client, today)).toBe(client);
    expect(resolveStrikeEffectiveClient(null, today)).toBeNull();
  });
});
