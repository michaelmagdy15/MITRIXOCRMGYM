import assert from 'node:assert/strict';
import {
  evaluateSessionIncomplete,
  evaluateLeadIncomplete,
  evaluateClientIncomplete,
  evaluatePaymentIncomplete,
} from './incompleteRecords';

// Sessions
const pastUnlogged = evaluateSessionIncomplete({ status: 'Scheduled', date: '2026-12-10' }, '2026-12-22');
assert.equal(pastUnlogged.complete, false);
assert.equal(pastUnlogged.label, 'Unlogged — Attendance Pending');

const futureScheduled = evaluateSessionIncomplete({ status: 'Scheduled', date: '2026-12-25' }, '2026-12-22');
assert.equal(futureScheduled.complete, true);

const completedNoLog = evaluateSessionIncomplete({ status: 'Completed', date: '2026-12-20' }, '2026-12-22');
assert.equal(completedNoLog.complete, false);
assert.equal(completedNoLog.label, 'Workout Not Logged');

const completedWithLog = evaluateSessionIncomplete(
  { status: 'Completed', date: '2026-12-20', workoutSummary: { totalSets: 12 } },
  '2026-12-22'
);
assert.equal(completedWithLog.complete, true);

// Clients
const incompleteClient = evaluateClientIncomplete({ name: 'Test', phone: '01001234567' });
assert.equal(incompleteClient.complete, false);
assert.ok(incompleteClient.missingFields.includes('Verification photo'));

const completeClient = evaluateClientIncomplete({
  name: 'Test',
  phone: '01001234567',
  photoUrl: 'https://example.com/a.jpg',
  gender: 'Male',
  assignedTo: 'rep-1',
});
assert.equal(completeClient.complete, true);

// Payments
const sgfNoInstructor = evaluatePaymentIncomplete({
  packageType: 'SGF - 8 Sessions Group Class',
  method: 'Cash',
  salesName: 'Ezzat Heidar',
});
assert.equal(sgfNoInstructor.complete, false);
assert.ok(sgfNoInstructor.missingFields.includes('SGF instructor'));

const sgfWithInstructor = evaluatePaymentIncomplete({
  packageType: 'SGF - 8 Sessions Group Class',
  method: 'Cash',
  salesName: 'Ezzat Heidar',
  instructorName: 'Ziad Gad',
});
assert.equal(sgfWithInstructor.complete, true);

// Strike Boxing payments must never be flagged for an SGF instructor
const strikeBoxingPayment = evaluatePaymentIncomplete(
  {
    packageType: 'Adult Boxing (Mivida)',
    method: 'Cash',
    salesName: 'Rep',
  },
  { isInzan: false }
);
assert.equal(strikeBoxingPayment.complete, true);

const inzanBoxingNoInstructor = evaluatePaymentIncomplete(
  {
    packageType: 'Adult Boxing (Mivida)',
    method: 'Cash',
    salesName: 'Rep',
  },
  { isInzan: true }
);
assert.equal(inzanBoxingNoInstructor.complete, false);
assert.ok(inzanBoxingNoInstructor.missingFields.includes('SGF instructor'));

const instapayNoRef = evaluatePaymentIncomplete({
  packageType: 'Basic Membership',
  method: 'Instapay',
  salesName: 'Abdelrahman Simary',
});
assert.equal(instapayNoRef.complete, false);
assert.ok(instapayNoRef.missingFields.includes('InstaPay reference number'));

// Leads
const emptyLead = evaluateLeadIncomplete({ name: 'Lead A', phone: '01001234567' });
assert.equal(emptyLead.complete, false);

console.log('incompleteRecords.test.ts: ALL PASSED');
