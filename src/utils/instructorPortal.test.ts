import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isCoachOrInstructorRole,
  sessionBelongsToInstructor,
  getBoundedInstructorDateRange,
  isWithinAttendanceWindow,
  deriveRosterPaymentStatus,
  computeSessionTotals,
} from './instructorPortal';

test('coach & instructor strict ID-only ownership check', () => {
  assert.equal(isCoachOrInstructorRole('coach'), true);
  assert.equal(isCoachOrInstructorRole('instructor'), true);
  assert.equal(isCoachOrInstructorRole('rep'), false);

  assert.equal(
    sessionBelongsToInstructor({ instructorId: 'uid-coach-1' }, { uid: 'uid-coach-1', coachId: 'COACH-001' }),
    true
  );
  assert.equal(
    sessionBelongsToInstructor({ instructorId: 'COACH-001' }, { uid: 'uid-coach-1', coachId: 'COACH-001' }),
    true
  );
  // Second coach MUST NOT access first coach's session
  assert.equal(
    sessionBelongsToInstructor({ instructorId: 'uid-coach-1' }, { uid: 'uid-coach-2', coachId: 'COACH-002' }),
    false
  );
  // Missing instructorId fails closed
  assert.equal(
    sessionBelongsToInstructor({ instructorId: '' }, { uid: 'uid-coach-1' }),
    false
  );
});

test('bounded Cairo date ranges (today, Sunday-Saturday week, next week)', () => {
  // Monday 2026-12-21 in Cairo
  const mon = new Date('2026-12-21T10:00:00+02:00');
  assert.deepEqual(getBoundedInstructorDateRange('today', mon), { from: '2026-12-21', to: '2026-12-21' });
  assert.deepEqual(getBoundedInstructorDateRange('week', mon), { from: '2026-12-20', to: '2026-12-26' });
  assert.deepEqual(getBoundedInstructorDateRange('next_week', mon), { from: '2026-12-27', to: '2027-01-02' });
});

test('attendance window enforces 30m before start through 2h after end', () => {
  const session = {
    startTime: '2026-12-20T08:00:00+02:00',
    endTime: '2026-12-20T09:00:00+02:00',
    status: 'active',
  };
  const startMs = Date.parse(session.startTime);
  const endMs = Date.parse(session.endTime);

  assert.equal(isWithinAttendanceWindow(session, startMs - 31 * 60_000).allowed, false);
  assert.equal(isWithinAttendanceWindow(session, startMs - 25 * 60_000).allowed, true);
  assert.equal(isWithinAttendanceWindow(session, startMs + 15 * 60_000).allowed, true);
  assert.equal(isWithinAttendanceWindow(session, endMs + 119 * 60_000).allowed, true);
  assert.equal(isWithinAttendanceWindow(session, endMs + 121 * 60_000).allowed, false);
  assert.equal(isWithinAttendanceWindow({ ...session, status: 'cancelled' }, startMs).allowed, false);
});

test('payment status derivation and session totals', () => {
  assert.equal(deriveRosterPaymentStatus({ sessionPrice: 0, classType: 'Free' }), 'covered_by_package');
  assert.equal(deriveRosterPaymentStatus({ sessionPrice: 200, amountPaid: 200 }), 'paid');
  assert.equal(deriveRosterPaymentStatus({ sessionPrice: 200, amountPaid: 100 }), 'partially_paid');
  assert.equal(deriveRosterPaymentStatus({ sessionPrice: 200, hasActivePackage: true }), 'covered_by_package');
  assert.equal(deriveRosterPaymentStatus({ sessionPrice: 200, amountPaid: 0 }), 'unpaid');

  const totals = computeSessionTotals([
    { bookingStatus: 'attended', paymentStatus: 'paid' },
    { bookingStatus: 'booked', paymentStatus: 'covered_by_package' },
    { bookingStatus: 'no-show', paymentStatus: 'unpaid' },
    { bookingStatus: 'booked', paymentStatus: 'partially_paid' },
    { bookingStatus: 'cancelled', paymentStatus: 'unpaid' },
  ]);
  assert.deepEqual(totals, {
    booked: 4,
    attended: 1,
    noShows: 1,
    cancelled: 1,
    paid: 2,
    unpaid: 2,
  });
});
