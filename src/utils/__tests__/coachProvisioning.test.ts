import { describe, expect, it } from 'vitest';
import type { Coach } from '../../types';
import {
  buildCanonicalCoachEmail,
  computeNextCoachId,
  detectMissingCoachAccounts,
  isPlaceholderCoachUserId,
  rebindAssignmentsToCoach,
} from '../coachProvisioning';

describe('coachProvisioning', () => {
  it('computes collision-free next COACH-XXX ID even when counter is stale', () => {
    expect(
      computeNextCoachId(['COACH-001', 'COACH-015', 'COACH-016', 'STAFF-122'], 4)
    ).toBe('COACH-017');
    expect(computeNextCoachId([], 12)).toBe('COACH-013');
    expect(computeNextCoachId(['STAFF-030', null, undefined], 0)).toBe('COACH-001');
  });

  it('builds canonical @inzan.com coach emails with collision handling and preserves non-INZAN format', () => {
    expect(buildCanonicalCoachEmail('Mariam', 'COACH-017', 'inzanathletics', [])).toBe('mariam@inzan.com');
    expect(
      buildCanonicalCoachEmail('Mariam', 'COACH-017', 'inzanathletics', ['MARIAM@inzan.com'])
    ).toBe('mariam.017@inzan.com');
    expect(
      buildCanonicalCoachEmail('Bassem Youssef', 'COACH-018', 'inzanathletics', [])
    ).toBe('bassem.youssef@inzan.com');
    expect(
      buildCanonicalCoachEmail('Mariam', 'COACH-005', 'strike', [])
    ).toBe('strike-coach-mariam-005@mitrixogymcrm-coach.local');
  });

  it('flags placeholder coach userIds accurately', () => {
    expect(isPlaceholderCoachUserId('coach-mariam')).toBe(true);
    expect(isPlaceholderCoachUserId('redgits-staff-122')).toBe(true);
    expect(isPlaceholderCoachUserId('')).toBe(true);
    expect(isPlaceholderCoachUserId('2FhKL2cfyuMSKtxj4bztPpd5I6y2')).toBe(false);
  });

  it('detects missing coach accounts (no_coach_record vs no_portal_login) and skips provisioned coaches', () => {
    const coaches: Coach[] = [
      { id: 'redgits-staff-10', name: 'Beezo', active: true, userId: '2FhKL2cfyuMSKtxj4bztPpd5I6y2', coachId: 'STAFF-010' },
      { id: 'redgits-staff-33', name: 'Moaz', active: true, userId: 'tJbANCoEfeQFmg7CdMHfzF5jFnA3', coachId: 'COACH-001' },
      { id: 'redgits-staff-122', name: 'Bassem Youssef', active: true, coachId: 'STAFF-122' },
    ];
    const users = [
      { id: '2FhKL2cfyuMSKtxj4bztPpd5I6y2', name: 'Beezo', email: 'bezo@inzan.com', role: 'coach', coachId: 'COACH-014' },
      { id: 'tJbANCoEfeQFmg7CdMHfzF5jFnA3', name: 'Moaz', email: 'moaz@inzan.com', role: 'coach', coachId: 'COACH-001' },
      { id: 'cu6zPhPBC9UY6ObZaYXHBTWsAa23', name: 'Mohamed Khaled', email: 'MK@inzan.com', role: 'coach', coachId: 'COACH-016' },
    ];
    const assignments = [
      { coachName: 'Beezo', coachUserId: '2FhKL2cfyuMSKtxj4bztPpd5I6y2' },
      { coachName: 'Moaz', coachUserId: 'tJbANCoEfeQFmg7CdMHfzF5jFnA3' },
      { coachName: 'Mariam', coachUserId: 'coach-mariam' },
      { coachName: 'Mariam', coachUserId: 'coach-mariam' },
      { coachName: 'Bassem Youssef', coachUserId: 'redgits-staff-122' },
    ];

    const missing = detectMissingCoachAccounts(assignments, coaches, users, 'inzanathletics');
    expect(missing).toHaveLength(2);

    const mariam = missing.find((m) => m.coachName === 'Mariam');
    expect(mariam).toBeDefined();
    expect(mariam?.memberCount).toBe(2);
    expect(mariam?.reason).toBe('no_coach_record');
    expect(mariam?.existingCoachDoc).toBeUndefined();
    expect(mariam?.suggestedEmail).toBe('mariam@inzan.com');

    const bassem = missing.find((m) => m.coachName === 'Bassem Youssef');
    expect(bassem).toBeDefined();
    expect(bassem?.memberCount).toBe(1);
    expect(bassem?.reason).toBe('no_portal_login');
    expect(bassem?.existingCoachDoc?.id).toBe('redgits-staff-122');
    expect(bassem?.suggestedEmail).toBe('bassem.youssef@inzan.com');
  });

  it('rebinds only the target coach assignments without mutating other rows', () => {
    const original = [
      { name: 'Mahy Mohamed', coachName: 'Mariam', coachUserId: 'coach-mariam', coachDocId: '', coachCustomId: '' },
      { name: 'Amna ElMenawy', coachName: 'Mariam', coachUserId: 'coach-mariam', coachDocId: '', coachCustomId: '' },
      { name: 'Fatima Ibrahim', coachName: 'Beezo', coachUserId: '2FhKL2cfyuMSKtxj4bztPpd5I6y2', coachDocId: 'redgits-staff-10', coachCustomId: 'COACH-014' },
    ];

    const updated = rebindAssignmentsToCoach(original, 'Mariam', {
      coachName: 'Mariam',
      coachUserId: 'real-mariam-uid-123',
      coachDocId: 'mariam-doc-456',
      coachCustomId: 'COACH-017',
    });

    expect(updated[0]).toEqual({
      name: 'Mahy Mohamed',
      coachName: 'Mariam',
      coachUserId: 'real-mariam-uid-123',
      coachDocId: 'mariam-doc-456',
      coachCustomId: 'COACH-017',
    });
    expect(updated[1]).toEqual({
      name: 'Amna ElMenawy',
      coachName: 'Mariam',
      coachUserId: 'real-mariam-uid-123',
      coachDocId: 'mariam-doc-456',
      coachCustomId: 'COACH-017',
    });
    expect(updated[2]).toEqual(original[2]);
    expect(original[0].coachUserId).toBe('coach-mariam');
  });
});
