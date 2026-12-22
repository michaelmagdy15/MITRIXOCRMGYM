import { describe, it, expect } from 'vitest';
import {
  buildAvailableCoachesList,
  buildSgfInstructorsList,
  filterAssignableCoachUsers,
  findMatchingExistingCoachUser,
  isCanonicalInzanCoachEmail,
  isSyntheticCoachPlaceholderEmail,
  shouldRestrictClientCoachToSgf,
} from './coachDirectory';
import type { Coach, User } from '../types';

describe('coachDirectory', () => {
  const sampleUsers: User[] = [
    { id: 'u1', name: 'Ahmed', email: 'Ahmed@inzan.com', role: 'coach', status: 'working' },
    { id: 'u2', name: 'Ahmed Tarek', email: 'inzanathletics-coach-ahmed-009@mitrixogymcrm-coach.local', role: 'coach', status: 'working' },
    { id: 'u3', name: 'Akram', email: 'Akram@inzan.com', role: 'coach', status: 'active' },
    { id: 'u4', name: 'Akram Hammad', email: undefined as any, role: 'coach', status: 'working' },
    { id: 'u5', name: 'Akram Hammad', email: 'coach.coach-013@mitrixogymcrm-coach.local', role: 'coach', status: 'working' },
    { id: 'u6', name: 'Beezo', email: 'bezo@inzan.com', role: 'fitness_manager', isFitnessManager: true, status: 'working' },
  ];

  const sampleCoaches: Coach[] = [
    { id: 'c1', userId: 'u6', name: 'Beezo', email: 'bezo@inzan.com', active: true, isFitnessManager: true } as any,
    { id: 'c2', userId: 'u5', name: 'Akram Hammad', email: 'coach.coach-013@mitrixogymcrm-coach.local', active: true } as any,
  ];

  it('identifies synthetic vs canonical @inzan.com coach emails', () => {
    expect(isSyntheticCoachPlaceholderEmail('inzanathletics-coach-ahmed-009@mitrixogymcrm-coach.local')).toBe(true);
    expect(isSyntheticCoachPlaceholderEmail('coach.coach-013@mitrixogymcrm-coach.local')).toBe(true);
    expect(isSyntheticCoachPlaceholderEmail('Ahmed@inzan.com')).toBe(false);
    expect(isCanonicalInzanCoachEmail('bezo@inzan.com')).toBe(true);
  });

  it('filters out duplicate synthetic coaches on INZAN while preserving Strike behavior', () => {
    const inzanList = filterAssignableCoachUsers(sampleUsers, true);
    expect(inzanList.map((u) => u.email)).toEqual(['Ahmed@inzan.com', 'Akram@inzan.com', 'bezo@inzan.com']);

    const strikeList = filterAssignableCoachUsers(sampleUsers, false);
    expect(strikeList).toHaveLength(6);
  });

  it('builds merged availableCoaches list without duplicate local placeholders on INZAN', () => {
    const merged = buildAvailableCoachesList(sampleCoaches, sampleUsers, true);
    expect(merged.map((c) => c.email)).toEqual(['Ahmed@inzan.com', 'Akram@inzan.com', 'bezo@inzan.com']);
    expect(merged.find((c) => c.email === 'bezo@inzan.com')?.coachDocId).toBe('c1');
  });

  it('finds existing canonical user by name before generating duplicate local accounts', () => {
    const match = findMatchingExistingCoachUser(sampleUsers, 'Ahmed', '');
    expect(match?.id).toBe('u1');
    const byEmail = findMatchingExistingCoachUser(sampleUsers, 'Akram Hammad', 'akram@inzan.com');
    expect(byEmail?.id).toBe('u3');
  });

  it('isolates SGF instructors from INZAN gym coaches and detects SGF clients', () => {
    const usersWithSgf: User[] = [
      ...sampleUsers,
      {
        id: 'sgf-ezzat',
        name: 'Ezzat Heidar',
        email: 'ezzat@sgf.com',
        role: 'coach',
        status: 'working',
        academyScope: 'sgf',
        isSgfInstructor: true,
      } as any,
    ];
    const coachesWithSgf: Coach[] = [
      ...sampleCoaches,
      {
        id: 'sgf-c1',
        name: 'Amr El Shaer',
        active: true,
        status: 'working',
        academyScope: 'sgf',
        isSgfInstructor: true,
      } as any,
    ];

    const regularInzanCoaches = buildAvailableCoachesList(coachesWithSgf, usersWithSgf, true);
    expect(regularInzanCoaches.some((c) => c.name === 'Ezzat Heidar')).toBe(false);
    expect(regularInzanCoaches.some((c) => c.name === 'Amr El Shaer')).toBe(false);

    const sgfOnlyList = buildSgfInstructorsList(coachesWithSgf, usersWithSgf);
    expect(sgfOnlyList.map((c) => c.name)).toEqual(['Amr El Shaer', 'Ezzat Heidar']);

    expect(
      shouldRestrictClientCoachToSgf({
        id: 'cl-1',
        name: 'Yousef hamzawy',
        memberId: 'Q1783',
        status: 'Active',
      } as any)
    ).toBe(true);

    expect(
      shouldRestrictClientCoachToSgf({
        id: 'cl-2',
        name: 'Gym Member With SGF Add-On',
        memberId: '1420',
        status: 'Active',
        packages: [{ packageName: 'SGF - 12 Sessions Group Class', status: 'Active' }],
      } as any)
    ).toBe(true);

    expect(
      shouldRestrictClientCoachToSgf({
        id: 'cl-3',
        name: 'Regular Gym Member',
        memberId: '1421',
        status: 'Active',
        packageType: 'Annual Membership',
        packages: [{ packageName: 'Annual Membership', status: 'Active' }],
      } as any)
    ).toBe(false);
  });
});
