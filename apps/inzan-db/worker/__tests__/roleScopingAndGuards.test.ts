import { describe, it, expect } from 'vitest';
import {
  buildSalesScopeIdentitiesWorker,
  buildStaffHistorySummaryWorker,
  checkCoachSlotAgainstScheduleWorker,
  checkTimeRangesOverlap,
  clientOnCoachRoster,
  isRecordOwnedBySalesIdentities,
  isSgfPackageTextWorker,
  isStrictCoachOrInstructorProfile,
  ptSessionOwnedByCoach,
  validateSgfInstructorRequiredWorker,
} from '../instructorAndStaffGuardrails';

describe('roleScopingAndGuards', () => {
  it('blocks deleting staff with login or history (incl. leads)', () => {
    const empty = buildStaffHistorySummaryWorker('u1', {}, {
      attendance: 0, classSchedules: 0, sessions: 0, payments: 0, notes: 0, auditLogs: 0, assignedClients: 0, tasks: 0,
    });
    expect(empty.canDelete).toBe(true);

    const withLead = buildStaffHistorySummaryWorker('u2', {}, {
      attendance: 0, classSchedules: 0, sessions: 0, payments: 0, notes: 0, auditLogs: 0, assignedClients: 0, tasks: 0, leads: 2,
    });
    expect(withLead.canDelete).toBe(false);
    expect(withLead.reasons[0]).toContain('2 assigned leads');

    const signedIn = buildStaffHistorySummaryWorker('u3', { lastLoginAt: '2026-12-20T10:00:00Z' }, {
      attendance: 0, classSchedules: 0, sessions: 0, payments: 0, notes: 0, auditLogs: 0, assignedClients: 0, tasks: 0,
    });
    expect(signedIn.canDelete).toBe(false);
    expect(signedIn.hasSignedIn).toBe(true);
  });

  it('scopes coaches strictly to own PT sessions and roster', () => {
    expect(isStrictCoachOrInstructorProfile({ role: 'coach', isAdmin: false, isFitnessManager: false })).toBe(true);
    expect(isStrictCoachOrInstructorProfile({ role: 'coach', isAdmin: false, isFitnessManager: true })).toBe(false);
    expect(ptSessionOwnedByCoach({ coachId: 'COACH-004' }, { uid: 'u-ahmed', coachId: 'COACH-004' })).toBe(true);
    expect(ptSessionOwnedByCoach({ coachId: 'COACH-009' }, { uid: 'u-ahmed', coachId: 'COACH-004' })).toBe(false);
    expect(clientOnCoachRoster({ assignedCoachId: 'COACH-004' }, { uid: 'u-ahmed', coachId: 'COACH-004' })).toBe(true);
    expect(clientOnCoachRoster({ assignedCoachId: 'COACH-009' }, { uid: 'u-ahmed', coachId: 'COACH-004' })).toBe(false);
  });

  it('scopes sales reps across canonical aliases', () => {
    const adelIds = buildSalesScopeIdentitiesWorker({ uid: 'redgits-rep-abdelrhman-adel', name: 'Abdelrhman Adel', email: 'a.adel@inzan.com' });
    expect(adelIds).toContain('3abkar');
    expect(adelIds).toContain('a.adel');
    expect(isRecordOwnedBySalesIdentities({ salesName: '3abkar' }, adelIds)).toBe(true);
    expect(isRecordOwnedBySalesIdentities({ salesName: 'Simary' }, adelIds)).toBe(false);
  });

  it('blocks booking inside prayer/break/one-off blocks and outside shift', () => {
    const sched = {
      days: {
        monday: {
          enabled: true,
          startTime: '09:00',
          endTime: '21:00',
          prayerBlocks: [{ label: 'Maghrib Prayer', startTime: '17:00', endTime: '17:30' }],
        },
      },
      oneOffBlocks: [{ date: '2026-12-28', startTime: '14:00', endTime: '15:00', label: 'Doctor Visit' }],
    };
    expect(checkCoachSlotAgainstScheduleWorker(sched, { date: '2026-12-28', startTime: '10:00', endTime: '11:00' }).allowed).toBe(true);
    expect(checkCoachSlotAgainstScheduleWorker(sched, { date: '2026-12-28', startTime: '17:00', endTime: '18:00' }).allowed).toBe(false);
    expect(checkCoachSlotAgainstScheduleWorker(sched, { date: '2026-12-28', startTime: '14:00', endTime: '15:00' }).allowed).toBe(false);
    expect(checkCoachSlotAgainstScheduleWorker(sched, { date: '2026-12-28', startTime: '07:00', endTime: '08:00' }).allowed).toBe(false);
    expect(checkTimeRangesOverlap(600, 660, 630, 690)).toBe(true);
    expect(checkTimeRangesOverlap(600, 660, 660, 720)).toBe(false);
  });

  it('requires instructor on SGF payments and classes', () => {
    expect(isSgfPackageTextWorker('Muythai Class', 'Classes')).toBe(true);
    expect(isSgfPackageTextWorker('Wing Chun Basics', 'Classes')).toBe(true);
    expect(isSgfPackageTextWorker('Yoga Flow', 'Classes')).toBe(false);

    expect(validateSgfInstructorRequiredWorker('payments', { packageType: 'SGF - 8 Sessions Group Class' }).allowed).toBe(false);
    expect(validateSgfInstructorRequiredWorker('payments', { packageType: 'SGF - 8 Sessions Group Class', instructorName: 'Ziad Gad' }).allowed).toBe(true);
    expect(validateSgfInstructorRequiredWorker('payments', { packageType: 'Basic Membership' }).allowed).toBe(true);
  });
});
