import { describe, expect, it } from 'vitest';
import {
  buildCoachAssignmentPatch,
  matchClientForCoachAssignment,
  normalizeMemberCodeForMatch,
  normalizeNameForMatch,
  normalizePhoneDigitsForMatch,
  type MatchableCoachClient,
} from '../coachAssignmentSync';

describe('coachAssignmentSync', () => {
  const sampleClients: MatchableCoachClient[] = [
    {
      id: 'c-o1191',
      data: { memberId: 'O1191', name: 'Hamza Sabry', phone: '01000039085', status: 'Active' },
    },
    {
      id: 'c-gorani-1',
      data: { memberId: 'Q1666', name: 'Ali Gorani', phone: '01070132292', status: 'Active' },
    },
    {
      id: 'c-gorani-2',
      data: { memberId: 'Q1667', name: 'Mohamed Gorani', phone: '01070132292', status: 'Active' },
    },
    {
      id: 'c-sandra',
      data: { memberId: '5710', name: 'Sandra Gobran', phone: '971528835691', status: 'Active' },
    },
    {
      id: 'c-deleted',
      data: { memberId: '399', name: 'Fatima Old', phone: '01025717515', status: 'Expired', isDeleted: true },
    },
    {
      id: 'c-active-399',
      data: {
        memberId: '399',
        name: 'Fatima Ibrahim',
        phone: '01025717515',
        status: 'Active',
        packages: [
          { packageName: '12M Annual Membership', type: 'Membership', status: 'Active', coachName: 'Keep Empty' },
          { packageName: '12 Sessions - Group PT From 3 to 5', type: 'Private', status: 'Active' },
        ],
      },
    },
  ];

  it('normalizes codes, Egyptian/international phones, and bracketed names', () => {
    expect(normalizeMemberCodeForMatch(' o1191 ')).toBe('O1191');
    expect(normalizeMemberCodeForMatch('#q1666')).toBe('Q1666');
    expect(normalizePhoneDigitsForMatch('201025717515')).toBe('1025717515');
    expect(normalizePhoneDigitsForMatch('01025717515')).toBe('1025717515');
    expect(normalizePhoneDigitsForMatch('1025717515')).toBe('1025717515');
    expect(normalizePhoneDigitsForMatch('971528835691')).toBe('528835691');
    expect(normalizeNameForMatch('sandra gobran [kris]')).toBe('sandra gobran');
  });

  it('matches by case-insensitive memberId and skips deleted records', () => {
    const res1 = matchClientForCoachAssignment(
      { memberId: 'o1191', name: 'Hamza Sabry', phone: '201000039085', coachName: 'Marwan Farid', coachUserId: 'u1' },
      sampleClients
    );
    expect(res1.client?.id).toBe('c-o1191');
    expect(res1.matchedBy).toBe('memberId');

    const res2 = matchClientForCoachAssignment(
      { memberId: '399', name: 'Fatima Ibrahim', phone: '201025717515', coachName: 'Beezo', coachUserId: 'u2' },
      sampleClients
    );
    expect(res2.client?.id).toBe('c-active-399');
  });

  it('disambiguates siblings sharing the same phone by name', () => {
    const ali = matchClientForCoachAssignment(
      { name: 'Ali Gorani', phone: '201070132292X', coachName: 'Marwan Farid', coachUserId: 'u1' },
      sampleClients
    );
    const moh = matchClientForCoachAssignment(
      { name: 'Mohamed Gorani', phone: '201070132292XX', coachName: 'Marwan Farid', coachUserId: 'u1' },
      sampleClients
    );
    expect(ali.client?.id).toBe('c-gorani-1');
    expect(moh.client?.id).toBe('c-gorani-2');
  });

  it('matches international phones with bracket notes in name', () => {
    const res = matchClientForCoachAssignment(
      { name: 'sandra gobran [kris]', phone: '971528835691', coachName: 'Ahmed Tarek', coachUserId: 'u3' },
      sampleClients
    );
    expect(res.client?.id).toBe('c-sandra');
  });

  it('patches assigned coach and active PT packages only, and is idempotent', () => {
    const coach = {
      coachName: 'Beezo',
      coachUserId: '2FhKL2cfyuMSKtxj4bztPpd5I6y2',
      coachDocId: 'redgits-staff-10',
      coachCustomId: 'COACH-014',
    };
    const first = buildCoachAssignmentPatch(sampleClients[5]!.data, coach);
    expect(first.changed).toBe(true);
    expect(first.nextData.assignedCoachName).toBe('Beezo');
    expect(first.nextData.assignedCoachId).toBe(coach.coachUserId);
    const pkgs = first.nextData.packages as Array<Record<string, unknown>>;
    // Gym membership untouched
    expect(pkgs[0]!.coachName).toBe('Keep Empty');
    // Active PT package updated
    expect(pkgs[1]!.coachName).toBe('Beezo');
    expect(pkgs[1]!.trainerId).toBe(coach.coachUserId);

    const second = buildCoachAssignmentPatch(first.nextData, coach);
    expect(second.changed).toBe(false);
  });
});
