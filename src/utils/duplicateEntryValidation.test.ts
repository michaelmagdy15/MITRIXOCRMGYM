import assert from 'node:assert/strict';
import {
  checkDuplicateBooking,
  checkDuplicateExpense,
  checkDuplicateMemberOrLead,
  checkDuplicatePayment,
  isExcludedDuplicatePayment,
  isPlaceholderInstructorName,
  normalizeEgyptPhoneIdentity,
} from './duplicateEntryValidation';

// 1. Egypt phone normalization
assert.equal(normalizeEgyptPhoneIdentity('01012345678'), '01012345678');
assert.equal(normalizeEgyptPhoneIdentity('+201012345678'), '01012345678');
assert.equal(normalizeEgyptPhoneIdentity('00201012345678'), '01012345678');
assert.equal(normalizeEgyptPhoneIdentity('201012345678'), '01012345678');
assert.equal(normalizeEgyptPhoneIdentity('+20 10 1234 5678'), '01012345678');

// 2. Duplicate payment checks
const existingPayments = [
  {
    id: 'pay-1',
    clientId: 'c-1',
    clientName: 'Ali Hassan',
    amount_paid: 3000,
    date: '2026-12-20',
    packageType: 'Monthly Gym',
    instapayRef: 'IP-8899',
    recordedByName: 'Sherif',
  },
  {
    id: 'pay-dup-excluded',
    clientId: 'c-2',
    amount_paid: 4000,
    date: '2026-12-20',
    packageType: 'Monthly Gym',
    excludeFromTotals: true,
    isDuplicate: true,
  },
];

assert.equal(isExcludedDuplicatePayment(existingPayments[1]), true);
assert.equal(isExcludedDuplicatePayment(existingPayments[0]), false);

// Same member + same amount + same day
assert.equal(
  checkDuplicatePayment({ clientId: 'c-1', amount: 3000, date: '2026-12-20', packageType: 'Other' }, existingPayments).length,
  1
);
// Same member + same amount + same package within 7 days
assert.equal(
  checkDuplicatePayment({ clientId: 'c-1', amount: 3000, date: '2026-12-25', packageType: 'Monthly Gym' }, existingPayments).length,
  1
);
// Same reference anywhere
assert.equal(
  checkDuplicatePayment({ clientId: 'c-999', amount: 500, date: '2026-12-29', instapayRef: 'ip-8899' }, existingPayments).length,
  1
);
// Different package & different amount on same day -> NOT flagged!
assert.equal(
  checkDuplicatePayment({ clientId: 'c-1', amount: 1200, date: '2026-12-20', packageType: 'InBody Scan' }, existingPayments).length,
  0
);
// Flagged duplicate rows ignored when checking new entries
assert.equal(
  checkDuplicatePayment({ clientId: 'c-2', amount: 4000, date: '2026-12-20', packageType: 'Monthly Gym' }, existingPayments).length,
  0
);

// 3. Members & Leads duplicate checks
const existingClients = [
  { id: 'm1', memberId: '1001', name: 'Sara Ahmed', phone: '+201012345678', email: 'sara@example.com', status: 'Active', createdByName: 'Mona' },
  { id: 'l1', name: 'Omar Tarek', phone: '00201299887766', email: 'omar@example.com', status: 'Lead', createdByName: 'Karim' },
];
// Member phone match blocks
const memPhoneHit = checkDuplicateMemberOrLead({ name: 'Different Name', phone: '01012345678' }, existingClients, 'member');
assert.equal(memPhoneHit.length, 1);
assert.equal(memPhoneHit[0].severity, 'block');
// Member email match warns (does NOT block)
const memEmailHit = checkDuplicateMemberOrLead({ name: 'New Person', phone: '01155554444', email: 'SARA@example.com' }, existingClients, 'member');
assert.equal(memEmailHit.length, 1);
assert.equal(memEmailHit[0].severity, 'warn');
// Lead matches on name + phone
const leadHit = checkDuplicateMemberOrLead({ name: 'Omar Tarek', phone: '01299887766' }, existingClients, 'lead');
assert.equal(leadHit.length, 1);
assert.equal(leadHit[0].severity, 'block');
// Lead different name on same phone -> NOT matched on lead name+phone rule
assert.equal(checkDuplicateMemberOrLead({ name: 'Youssef Tarek', phone: '01299887766' }, existingClients, 'lead').length, 0);

// 4. Bookings & overlapping classes
const schedules = [
  { id: 'cl-mma', name: 'MMA Fundamentals', date: '2026-12-22', startTime: '2026-12-22T17:00:00', endTime: '2026-12-22T18:00:00' },
  { id: 'cl-box', name: 'Boxing', date: '2026-12-22', startTime: '2026-12-22T17:30:00', endTime: '2026-12-22T18:30:00' },
  { id: 'cl-mob', name: 'Mobility', date: '2026-12-22', startTime: '2026-12-22T19:00:00', endTime: '2026-12-22T20:00:00' },
];
const classBookings = [
  { id: 'bk-1', clientId: 'm1', classId: 'cl-mma', className: 'MMA Fundamentals', date: '2026-12-22', status: 'booked' },
];
assert.equal(
  checkDuplicateBooking({ clientId: 'm1', classId: 'cl-mma', date: '2026-12-22' }, classBookings, schedules).length,
  1
);
const overlapHits = checkDuplicateBooking({ clientId: 'm1', classId: 'cl-box', date: '2026-12-22' }, classBookings, schedules);
assert.equal(overlapHits.length, 1);
assert.ok(overlapHits[0].title.includes('Boxing') && overlapHits[0].title.includes('MMA Fundamentals'));
assert.equal(
  checkDuplicateBooking({ clientId: 'm1', classId: 'cl-mob', date: '2026-12-22' }, classBookings, schedules).length,
  0
);

// 5. Expenses & Invoices
const expenses = [
  { id: 'exp-1', date: '2026-12-20', vendorName: 'Power Co', subtotal: 5000, invoiceNumber: 'INV-77', recordedByName: 'Admin' },
];
const invHit = checkDuplicateExpense({ date: '2026-12-22', amount: 1200, vendorName: 'Other', invoiceNumber: 'inv-77' }, expenses);
assert.equal(invHit.length, 1);
assert.equal(invHit[0].severity, 'block');
const softHit = checkDuplicateExpense({ date: '2026-12-20', amount: 5000, vendorName: 'Power Co' }, expenses);
assert.equal(softHit.length, 1);
assert.equal(softHit[0].severity, 'warn');

// 6. Placeholder instructor check
assert.equal(isPlaceholderInstructorName('Group Class'), true);
assert.equal(isPlaceholderInstructorName('—'), true);
assert.equal(isPlaceholderInstructorName('Ziad Gad'), false);

console.log('ALL duplicateEntryValidation tests PASSED!');
