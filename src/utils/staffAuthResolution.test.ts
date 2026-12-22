import { describe, expect, it } from 'vitest';
import {
  formatMaskedPhoneLast2,
  isInternalNonInboxEmail,
  maskEmailAddress,
  matchesRegisteredStaffPhone,
  normalizeCoachCode,
  normalizeStaffCode,
  normalizeStaffPhoneCore,
  resolveStaffLoginCandidate,
  type StaffCandidateRecord,
} from './staffAuthResolution';

describe('staffAuthResolution', () => {
  const sampleUsers: StaffCandidateRecord[] = [
    // Active canonical Ahmed Tarek (COACH-009) with primary ahmedtarek@inzan.com, alias ahmed@inzan.com, and dual phones
    {
      id: 'uid-ahmed-tarek-active',
      name: 'Ahmed Tarek',
      email: 'ahmedtarek@inzan.com',
      emailAliases: ['ahmed@inzan.com'],
      role: 'fitness_manager',
      isFitnessManager: true,
      coachId: 'COACH-009',
      phone: '01151714366',
      secondaryPhone: '01554368339',
      status: 'working',
      authActivated: true,
      recoveryPinSet: true,
    },
    // Archived legacy duplicate record for Ahmed@inzan.com (must NEVER beat the active canonical record)
    {
      id: 'uid-ahmed-archived-dup',
      name: 'Coach Ahmed',
      email: 'Ahmed@inzan.com',
      role: 'coach',
      coachId: 'COACH-009',
      phone: '01151714366',
      status: 'nonworking',
      archivedAt: '2026-12-22T10:00:00.000Z',
    },
    // Non-coach front desk staff with STAFF-001 and real attached Gmail + old @inzan.com alias
    {
      id: 'uid-akram-staff',
      name: 'Akram Reception',
      email: 'akram.personal@gmail.com',
      emailAliases: ['akram@inzan.com'],
      recoveryEmail: 'akram.personal@gmail.com',
      realEmailAttached: true,
      role: 'rep',
      staffId: 'STAFF-001',
      phone: '+201001234567',
      secondaryPhone: '01229876543',
      status: 'working',
      authActivated: true,
    },
    // Archived former staff member with no active duplicate
    {
      id: 'uid-former-rep',
      name: 'Former Rep',
      email: 'former@inzan.com',
      role: 'rep',
      staffId: 'STAFF-099',
      phone: '01099998888',
      status: 'nonworking',
      archivedAt: '2026-11-01T00:00:00.000Z',
    },
    // Client account (must NEVER be matched by staff login resolution)
    {
      id: 'uid-client-1',
      name: 'Member Client',
      email: 'member-101@inzanathletics.mitrixo-member.local',
      role: 'client',
      phone: '01055554444',
    },
  ];

  const sampleCoaches: StaffCandidateRecord[] = [
    {
      id: 'coach-doc-9',
      userId: 'uid-ahmed-tarek-active',
      name: 'Ahmed Tarek',
      email: 'ahmedtarek@inzan.com',
      emailAliases: ['ahmed@inzan.com'],
      coachId: 'COACH-009',
      phone: '01151714366',
      secondaryPhone: '01554368339',
      active: true,
    },
    {
      id: 'coach-doc-4',
      userId: 'uid-ahmed-saleh',
      name: 'Ahmed Saleh',
      email: 'ahmedsaleh@inzan.com',
      coachId: 'COACH-004',
      phone: '01066778899',
      active: true,
    },
  ];

  describe('code & phone normalization', () => {
    it('normalizes Coach ID variants (9, 009, coach-9, COACH-009) without misclassifying STAFF IDs or phone numbers', () => {
      expect(normalizeCoachCode('9')).toBe('COACH-009');
      expect(normalizeCoachCode('009')).toBe('COACH-009');
      expect(normalizeCoachCode('#9')).toBe('COACH-009');
      expect(normalizeCoachCode('coach-9')).toBe('COACH-009');
      expect(normalizeCoachCode('COACH009')).toBe('COACH-009');
      expect(normalizeCoachCode('COACH-009')).toBe('COACH-009');
      expect(normalizeCoachCode('٠٩')).toBe('COACH-009');
      expect(normalizeCoachCode('STAFF-001')).toBeNull();
      expect(normalizeCoachCode('S001')).toBeNull();
      expect(normalizeCoachCode('01151714366')).toBeNull();
    });

    it('normalizes Staff ID variants (STAFF-001, STAFF001, staff-1, S001, s-1)', () => {
      expect(normalizeStaffCode('STAFF-001')).toBe('STAFF-001');
      expect(normalizeStaffCode('STAFF001')).toBe('STAFF-001');
      expect(normalizeStaffCode('staff-1')).toBe('STAFF-001');
      expect(normalizeStaffCode('S001')).toBe('STAFF-001');
      expect(normalizeStaffCode('s-01')).toBe('STAFF-001');
      expect(normalizeStaffCode('COACH-009')).toBeNull();
      expect(normalizeStaffCode('01151714366')).toBeNull();
    });

    it('normalizes Egyptian phone variants (+20, 0020, 01, last-10, Arabic digits)', () => {
      expect(normalizeStaffPhoneCore('01151714366')).toBe('1151714366');
      expect(normalizeStaffPhoneCore('+201151714366')).toBe('1151714366');
      expect(normalizeStaffPhoneCore('00201151714366')).toBe('1151714366');
      expect(normalizeStaffPhoneCore('201151714366')).toBe('1151714366');
      expect(normalizeStaffPhoneCore('1151714366')).toBe('1151714366');
      expect(normalizeStaffPhoneCore('٠١٥٥٤٣٦٨٣٣٩')).toBe('1554368339');
      expect(formatMaskedPhoneLast2('01151714366')).toBe('66');
    });

    it('masks real emails and classifies internal vs real inbox emails accurately', () => {
      expect(isInternalNonInboxEmail('ahmedtarek@inzan.com')).toBe(true);
      expect(isInternalNonInboxEmail('coach@mitrixogymcrm-coach.local')).toBe(true);
      expect(isInternalNonInboxEmail('akram.personal@gmail.com')).toBe(false);
      expect(maskEmailAddress('akram.personal@gmail.com')).toBe('a***l@gmail.com');
    });
  });

  describe('resolveStaffLoginCandidate', () => {
    it('resolves Coach ID variants (9, 009, COACH-009) to canonical active account', () => {
      for (const code of ['9', '009', 'coach-9', 'COACH-009']) {
        const res = resolveStaffLoginCandidate(code, {
          users: sampleUsers,
          coaches: sampleCoaches,
        });
        expect(res.matched).toBe(true);
        expect(res.candidate?.uid).toBe('uid-ahmed-tarek-active');
        expect(res.candidate?.email).toBe('ahmedtarek@inzan.com');
        expect(res.candidate?.coachId).toBe('COACH-009');
        expect(res.candidate?.recoveryPinSet).toBe(true);
      }
    });

    it('resolves BOTH primary phone and secondary phone across Egyptian phone formats', () => {
      for (const phoneInput of [
        '01151714366',
        '+201151714366',
        '01554368339',
        '00201554368339',
        '1554368339',
      ]) {
        const res = resolveStaffLoginCandidate(phoneInput, {
          users: sampleUsers,
          coaches: sampleCoaches,
        });
        expect(res.matched).toBe(true);
        expect(res.candidate?.uid).toBe('uid-ahmed-tarek-active');
        expect(res.candidate?.email).toBe('ahmedtarek@inzan.com');
      }
      expect(
        matchesRegisteredStaffPhone('+201554368339', ['1151714366', '1554368339'])
      ).toBe(true);
    });

    it('resolves emailAliases (e.g. Ahmed@inzan.com -> ahmedtarek@inzan.com) while ignoring archived duplicate docs', () => {
      const res = resolveStaffLoginCandidate('Ahmed@inzan.com', {
        users: sampleUsers,
        coaches: sampleCoaches,
      });
      expect(res.matched).toBe(true);
      expect(res.candidate?.uid).toBe('uid-ahmed-tarek-active');
      expect(res.candidate?.email).toBe('ahmedtarek@inzan.com');
      expect(res.candidate?.fallbackEmails).toContain('ahmed@inzan.com');
    });

    it('resolves STAFF-001 / STAFF001 / S001, @inzan.com alias, and secondary phone to attached real Gmail', () => {
      for (const ident of [
        'STAFF-001',
        'STAFF001',
        'S001',
        'akram@inzan.com',
        'akram.personal@gmail.com',
        '01001234567',
        '01229876543',
      ]) {
        const res = resolveStaffLoginCandidate(ident, {
          users: sampleUsers,
          coaches: sampleCoaches,
        });
        expect(res.matched).toBe(true);
        expect(res.candidate?.uid).toBe('uid-akram-staff');
        expect(res.candidate?.email).toBe('akram.personal@gmail.com');
        expect(res.candidate?.hasRealEmail).toBe(true);
        expect(res.candidate?.loginCode).toBe('STAFF-001');
      }
    });

    it('flags archived-only matches without allowing login and never matches client records', () => {
      const archivedRes = resolveStaffLoginCandidate('STAFF-099', {
        users: sampleUsers,
        coaches: sampleCoaches,
      });
      expect(archivedRes.matched).toBe(false);
      expect(archivedRes.archivedMatchOnly).toBe(true);

      const clientRes = resolveStaffLoginCandidate('01055554444', {
        users: sampleUsers,
        coaches: sampleCoaches,
      });
      expect(clientRes.matched).toBe(false);
    });
  });
});
