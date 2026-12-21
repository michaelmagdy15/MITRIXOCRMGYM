import { describe, expect, it } from 'vitest';
import {
  isStaffAccountInactive,
  sessionOwnedByInstructor,
  getInstructorDateRange,
  checkAttendanceWindow,
  deriveRosterPaymentStatusWorker,
  computeSessionTotalsWorker,
  buildStaffHistorySummaryWorker,
  KITCHEN_ONLY_FORBIDDEN_COLS,
  KITCHEN_ALLOWED_WRITE_COLS,
  isKitchenScopedPaymentData,
} from '../instructorAndStaffGuardrails';

describe('instructorAndStaffGuardrails', () => {
  it('blocks archived and non-working accounts at backend boundary', () => {
    expect(isStaffAccountInactive({ status: 'working' })).toBe(false);
    expect(isStaffAccountInactive({ status: 'nonworking' })).toBe(true);
    expect(isStaffAccountInactive({ status: 'archived' })).toBe(true);
    expect(isStaffAccountInactive({ status: 'working', archivedAt: '2026-12-21T10:00:00Z' })).toBe(true);
    expect(isStaffAccountInactive({ disabled: true })).toBe(true);
    expect(isStaffAccountInactive(null)).toBe(true);
  });

  it('strictly checks instructor ownership by ID only', () => {
    expect(
      sessionOwnedByInstructor({ instructorId: 'coach-1', instructorName: 'Coach Two' }, { uid: 'coach-2' })
    ).toBe(false);
    expect(
      sessionOwnedByInstructor({ instructorId: 'coach-1' }, { uid: 'coach-1' })
    ).toBe(true);
    expect(
      sessionOwnedByInstructor({ instructorId: 'COACH-007' }, { uid: 'uid-7', coachId: 'COACH-007' })
    ).toBe(true);
  });

  it('computes bounded Cairo week ranges (Sunday-Saturday)', () => {
    const mon = new Date('2026-12-21T10:00:00+02:00');
    expect(getInstructorDateRange('today', mon)).toEqual({ range: 'today', from: '2026-12-21', to: '2026-12-21' });
    expect(getInstructorDateRange('week', mon)).toEqual({ range: 'week', from: '2026-12-20', to: '2026-12-26' });
    expect(getInstructorDateRange('next_week', mon)).toEqual({ range: 'next_week', from: '2026-12-27', to: '2027-01-02' });
  });

  it('enforces attendance window (30m before to 2h after)', () => {
    const s = { startTime: '2026-12-20T08:00:00+02:00', endTime: '2026-12-20T09:00:00+02:00', status: 'active' };
    const startMs = Date.parse(s.startTime);
    const endMs = Date.parse(s.endTime);
    expect(checkAttendanceWindow(s, startMs - 31 * 60_000).allowed).toBe(false);
    expect(checkAttendanceWindow(s, startMs - 10 * 60_000).allowed).toBe(true);
    expect(checkAttendanceWindow(s, endMs + 60 * 60_000).allowed).toBe(true);
    expect(checkAttendanceWindow(s, endMs + 125 * 60_000).allowed).toBe(false);
  });

  it('derives roster payment statuses and totals accurately', () => {
    expect(deriveRosterPaymentStatusWorker({ sessionPrice: 0, classType: 'Free' })).toBe('covered_by_package');
    expect(deriveRosterPaymentStatusWorker({ sessionPrice: 250, amountPaid: 250 })).toBe('paid');
    expect(deriveRosterPaymentStatusWorker({ sessionPrice: 250, amountPaid: 100 })).toBe('partially_paid');
    expect(deriveRosterPaymentStatusWorker({ sessionPrice: 250, amountPaid: 0, hasActivePackage: true })).toBe('covered_by_package');
    expect(deriveRosterPaymentStatusWorker({ sessionPrice: 250, amountPaid: 0 })).toBe('unpaid');

    expect(
      computeSessionTotalsWorker([
        { bookingStatus: 'attended', paymentStatus: 'paid' },
        { bookingStatus: 'booked', paymentStatus: 'covered_by_package' },
        { bookingStatus: 'no-show', paymentStatus: 'unpaid' },
        { bookingStatus: 'cancelled', paymentStatus: 'unpaid' },
      ])
    ).toEqual({ booked: 3, attended: 1, noShows: 1, cancelled: 1, paid: 2, unpaid: 1 });
  });

  it('blocks deletion when staff signed in or has any history', () => {
    const empty = buildStaffHistorySummaryWorker('u1', { lastSeen: null }, {
      attendance: 0, classSchedules: 0, sessions: 0, payments: 0, notes: 0, auditLogs: 0, assignedClients: 0, tasks: 0,
    });
    expect(empty.canDelete).toBe(true);

    const withHist = buildStaffHistorySummaryWorker('u2', { lastSeen: '2026-12-20T09:00:00Z' }, {
      attendance: 3, classSchedules: 0, sessions: 0, payments: 0, notes: 0, auditLogs: 1, assignedClients: 0, tasks: 0,
    });
    expect(withHist.canDelete).toBe(false);
    expect(withHist.reasons.length).toBeGreaterThanOrEqual(3);
  });

  it('strictly isolates Earths Kitchen Admin to kitchen collections and kitchen payments', () => {
    expect(KITCHEN_ONLY_FORBIDDEN_COLS.has('leads')).toBe(true);
    expect(KITCHEN_ONLY_FORBIDDEN_COLS.has('debtors')).toBe(true);
    expect(KITCHEN_ONLY_FORBIDDEN_COLS.has('payroll')).toBe(true);
    expect(KITCHEN_ONLY_FORBIDDEN_COLS.has('privateConfig')).toBe(true);
    expect(KITCHEN_ONLY_FORBIDDEN_COLS.has('bodyRecords')).toBe(true);
    expect(KITCHEN_ONLY_FORBIDDEN_COLS.has('coaches')).toBe(true);
    expect(KITCHEN_ONLY_FORBIDDEN_COLS.has('juiceBarOrders')).toBe(false);
    expect(KITCHEN_ONLY_FORBIDDEN_COLS.has('payments')).toBe(false);

    expect(KITCHEN_ALLOWED_WRITE_COLS.has('juiceBarOrders')).toBe(true);
    expect(KITCHEN_ALLOWED_WRITE_COLS.has('payments')).toBe(true);
    expect(KITCHEN_ALLOWED_WRITE_COLS.has('inventoryProducts')).toBe(true);
    expect(KITCHEN_ALLOWED_WRITE_COLS.has('clients')).toBe(false);
    expect(KITCHEN_ALLOWED_WRITE_COLS.has('packages')).toBe(false);

    expect(isKitchenScopedPaymentData({ package_category_type: 'Juice Bar' })).toBe(true);
    expect(isKitchenScopedPaymentData({ sales_rep_id: 'earths_kitchen_kiosk' })).toBe(true);
    expect(isKitchenScopedPaymentData({ packageType: "Earth's Kitchen POS" })).toBe(true);
    expect(isKitchenScopedPaymentData({ package_category_type: 'Membership', packageType: 'Annual' })).toBe(false);
    expect(isKitchenScopedPaymentData({ package_category_type: 'PT', packageType: '12 Sessions' })).toBe(false);
  });
});
