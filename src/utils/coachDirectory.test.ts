import { describe, it, expect } from 'vitest';
import {
  buildAvailableCoachesList,
  buildSgfInstructorsList,
  buildUnifiedCoachRoster,
  computeNextStaffId,
  detectCoachStaffDuplicate,
  filterAssignableCoachUsers,
  findMatchingExistingCoachUser,
  isCanonicalInzanCoachEmail,
  isRealPersonalEmail,
  isSyntheticCoachPlaceholderEmail,
  mergeDistinctPhones,
  shouldRestrictClientCoachToSgf,
} from './coachDirectory';
import type { Client, Coach, User } from '../types';

describe('coachDirectory', () => {
  const sampleUsers: User[] = [
    {
      id: 'u1',
      name: 'Ahmed Tarek',
      email: 'ahmedtarek@inzan.com',
      emailAliases: ['ahmed@inzan.com'],
      phone: '01151714366',
      secondaryPhone: '01554368339',
      coachId: 'COACH-009',
      role: 'fitness_manager',
      isFitnessManager: true,
      status: 'working',
    },
    {
      id: 'u2',
      name: 'Ahmed Tarek',
      email: 'inzanathletics-coach-ahmed-009@mitrixogymcrm-coach.local',
      role: 'coach',
      status: 'working',
    },
    { id: 'u3', name: 'Akram', email: 'Akram@inzan.com', role: 'coach', status: 'working' },
    { id: 'u4', name: 'Akram Hammad', email: undefined as any, role: 'coach', status: 'working' },
    {
      id: 'u5',
      name: 'Akram Hammad',
      email: 'coach.coach-013@mitrixogymcrm-coach.local',
      role: 'coach',
      status: 'working',
    },
    {
      id: 'u6',
      name: 'Beezo',
      email: 'bezo@inzan.com',
      role: 'fitness_manager',
      isFitnessManager: true,
      status: 'working',
    },
    {
      id: 'u7',
      name: 'Ahmed Saleh',
      email: 'ahmedsaleh@inzan.com',
      phone: '+201126772506',
      coachId: 'COACH-004',
      role: 'coach',
      status: 'working',
    },
  ];

  const sampleCoaches: Coach[] = [
    {
      id: 'c1',
      userId: 'u6',
      name: 'Beezo',
      email: 'bezo@inzan.com',
      active: true,
      isFitnessManager: true,
    } as any,
    {
      id: 'c2',
      userId: 'u5',
      name: 'Akram Hammad',
      email: 'coach.coach-013@mitrixogymcrm-coach.local',
      active: true,
    } as any,
    {
      id: 'c-saleh',
      userId: 'u7',
      coachId: 'COACH-004',
      name: 'Ahmed Saleh',
      email: 'inzanathletics-coach-ahmed-004@mitrixogymcrm-coach.local',
      phone: '01126772506',
      active: true,
    },
    {
      id: 'c-ahmed',
      userId: 'u1',
      coachId: 'COACH-009',
      name: 'Ahmed',
      email: 'Ahmed@inzan.com',
      phone: '01554368339',
      active: true,
    },
  ];

  it('identifies synthetic vs canonical @inzan.com vs real personal emails', () => {
    expect(isSyntheticCoachPlaceholderEmail('inzanathletics-coach-ahmed-009@mitrixogymcrm-coach.local')).toBe(true);
    expect(isSyntheticCoachPlaceholderEmail('coach.coach-013@mitrixogymcrm-coach.local')).toBe(true);
    expect(isSyntheticCoachPlaceholderEmail('ahmedtarek@inzan.com')).toBe(false);
    expect(isCanonicalInzanCoachEmail('bezo@inzan.com')).toBe(true);
    expect(isRealPersonalEmail('ahmedtarek@inzan.com')).toBe(false);
    expect(isRealPersonalEmail('ahmed.tarek.personal@gmail.com')).toBe(true);
  });

  it('merges distinct primary and secondary phones without duplicating +20 vs 0 formats', () => {
    const same = mergeDistinctPhones('+201151714366', '01151714366');
    expect(same.phone).toBe('+201151714366');
    expect(same.secondaryPhone).toBeUndefined();

    const dual = mergeDistinctPhones('01151714366', '+201554368339', '01554368339');
    expect(dual.phone).toBe('01151714366');
    expect(dual.secondaryPhone).toBe('+201554368339');
  });

  it('filters out duplicate synthetic coaches on INZAN while preserving Strike behavior', () => {
    const inzanList = filterAssignableCoachUsers(sampleUsers, true);
    expect(inzanList.map((u) => u.email)).toEqual([
      'ahmedsaleh@inzan.com',
      'ahmedtarek@inzan.com',
      'Akram@inzan.com',
      'bezo@inzan.com',
    ]);

    const strikeList = filterAssignableCoachUsers(sampleUsers, false);
    expect(strikeList).toHaveLength(7);
  });

  it('builds merged availableCoaches list without duplicate local placeholders on INZAN', () => {
    const merged = buildAvailableCoachesList(sampleCoaches, sampleUsers, true);
    expect(merged.map((c) => c.email)).toEqual([
      'ahmedsaleh@inzan.com',
      'ahmedtarek@inzan.com',
      'Akram@inzan.com',
      'bezo@inzan.com',
    ]);
    expect(merged.find((c) => c.email === 'bezo@inzan.com')?.coachDocId).toBe('c1');
    const saleh = merged.find((c) => c.coachId === 'COACH-004');
    expect(saleh?.email).toBe('ahmedsaleh@inzan.com');
  });

  it('finds existing canonical user by email, emailAliases, primary/secondary phone, or exact name', () => {
    const byName = findMatchingExistingCoachUser(sampleUsers, 'Ahmed Tarek', '');
    expect(byName?.id).toBe('u1');

    const byAlias = findMatchingExistingCoachUser(sampleUsers, 'Coach Ahmed', 'Ahmed@inzan.com');
    expect(byAlias?.id).toBe('u1');

    const byPrimaryPhone = findMatchingExistingCoachUser(sampleUsers, 'Some Name', '', '+20 115 171 4366');
    expect(byPrimaryPhone?.id).toBe('u1');

    const bySecondPhone = findMatchingExistingCoachUser(sampleUsers, 'Some Name', '', '01554368339');
    expect(bySecondPhone?.id).toBe('u1');

    const byEmail = findMatchingExistingCoachUser(sampleUsers, 'Akram Hammad', 'akram@inzan.com');
    expect(byEmail?.id).toBe('u3');
  });

  it('detects exact phone/alias duplicates and prefix-name overlaps ("Ahmed" vs "Ahmed Tarek") without false-matching "Ahmed Saleh"', () => {
    const clients: Client[] = Array.from({ length: 6 }, (_, idx) => ({
      id: `m-${idx}`,
      name: `Athlete ${idx}`,
      assignedCoachId: 'u1',
      status: 'Active',
    })) as any;

    // 1. Prefix overlap ("Ahmed" -> matches "Ahmed Tarek" COACH-009 with 6 members & suggests 2nd phone)
    const prefixMatches = detectCoachStaffDuplicate(
      { name: 'Ahmed', phone: '01099988877', role: 'coach', isInzan: true },
      sampleUsers,
      sampleCoaches,
      clients
    );
    expect(prefixMatches.some((m) => m.coachId === 'COACH-009')).toBe(true);
    const ahmedTarekMatch = prefixMatches.find((m) => m.coachId === 'COACH-009')!;
    expect(ahmedTarekMatch.assignedMembersCount).toBe(6);
    expect(ahmedTarekMatch.suggestedSecondPhone).toBe('01099988877');

    // 2. Different last name ("Ahmed Gamal") does NOT false-match "Ahmed Tarek" or "Ahmed Saleh"
    const distinctLastName = detectCoachStaffDuplicate(
      { name: 'Ahmed Gamal', phone: '01012345678', role: 'coach', isInzan: true },
      sampleUsers,
      sampleCoaches,
      clients
    );
    expect(distinctLastName).toHaveLength(0);

    // 3. Matching secondary phone catches duplicate immediately
    const secondPhoneDup = detectCoachStaffDuplicate(
      { name: 'New Entry', phone: '+201554368339', role: 'coach', isInzan: true },
      sampleUsers,
      sampleCoaches,
      clients
    );
    expect(secondPhoneDup[0]?.coachId).toBe('COACH-009');
    expect(secondPhoneDup[0]?.matchType).toBe('exact');
    expect(secondPhoneDup[0]?.reasons).toContain('secondary_phone');
  });

  it('builds unified coach roster excluding SGF instructors, replacing .local emails, and surfacing Staff coaches without coach docs', () => {
    const usersExtended: User[] = [
      ...sampleUsers,
      {
        id: 'u-staff-only-coach',
        name: 'Coach Karim',
        email: 'karim@inzan.com',
        phone: '01022334455',
        coachId: 'COACH-020',
        role: 'coach',
        status: 'working',
      },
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
    const coachesExtended: Coach[] = [
      ...sampleCoaches,
      {
        id: 'sgf-c1',
        name: 'Amr El Shaer',
        active: true,
        status: 'Active',
        academyScope: 'sgf',
        isSgfInstructor: true,
      } as any,
    ];

    const roster = buildUnifiedCoachRoster(coachesExtended, usersExtended, true);
    expect(roster.some((c) => c.name === 'Amr El Shaer')).toBe(false);
    expect(roster.some((c) => c.name === 'Ezzat Heidar')).toBe(false);

    const saleh = roster.find((c) => c.coachId === 'COACH-004');
    expect(saleh?.email).toBe('ahmedsaleh@inzan.com');

    const ahmedTarek = roster.find((c) => c.coachId === 'COACH-009');
    expect(ahmedTarek?.name).toBe('Ahmed Tarek');
    expect(ahmedTarek?.email).toBe('ahmedtarek@inzan.com');
    expect(ahmedTarek?.phone).toBe('01151714366');
    expect(ahmedTarek?.secondaryPhone).toBe('01554368339');
    expect(ahmedTarek?.isFitnessManager).toBe(true);

    const surfaced = roster.find((c) => c.userId === 'u-staff-only-coach');
    expect(surfaced?.name).toBe('Coach Karim');
    expect(surfaced?._virtualFromUser).toBe(true);
  });

  it('computes sequential STAFF-XXX IDs skipping existing or reserved numbers', () => {
    expect(computeNextStaffId([])).toBe('STAFF-001');
    expect(computeNextStaffId(['STAFF-001', 'STAFF-002'], ['STAFF-003'])).toBe('STAFF-004');
    expect(computeNextStaffId(['STAFF-005'], [], 7)).toBe('STAFF-008');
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
