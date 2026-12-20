import assert from 'node:assert/strict';
import { evaluateLeadFollowUpExpiry } from './salesManualEngine';
import { DEFAULT_SALES_POLICY_SETTINGS, normalizeSalesPolicy } from './salesPolicyEngine';

// 1. Default policy has Operation Day = 2027-01-01, 45d warning, 60d cutoff
const policy = normalizeSalesPolicy({});
assert.equal(policy.operationStartDate, '2027-01-01');
assert.equal(policy.leadWarningDays, 45);
assert.equal(policy.leadExpiryDays, 60);
assert.equal(policy.autoUnassignEnabled, true);

// 2. Before Operation Day (2026-12-16): even a 200-day-old imported lead is in pre_operation_grace
const oldLead: any = {
  id: 'l-1',
  name: 'Imported Lead',
  status: 'Lead',
  source: 'Social Media',
  assignedTo: 'rep-1',
  createdAt: '2026-05-01T10:00:00.000Z',
  lastContactDate: '2026-05-10T10:00:00.000Z',
};
const preOp = evaluateLeadFollowUpExpiry(oldLead, new Date('2026-12-16T12:00:00.000Z'), policy);
assert.equal(preOp.status, 'pre_operation_grace');
assert.equal(preOp.isPreOperationGrace, true);
assert.equal(preOp.isWarningDue, false);
assert.equal(preOp.isOwnershipExpired, false);

// 3. Even when policy argument is omitted, Operation Day default protects pre-operation leads
const preOpDefault = evaluateLeadFollowUpExpiry(oldLead, new Date('2026-12-16T12:00:00.000Z'));
assert.equal(preOpDefault.status, 'pre_operation_grace');
assert.equal(preOpDefault.isOwnershipExpired, false);

// 4. Day 45 after Operation Day (2027-02-15): triggers 1.5-month warning_due
const day45 = evaluateLeadFollowUpExpiry(oldLead, new Date('2027-02-15T12:00:00.000Z'), policy);
assert.equal(day45.status, 'warning_due');
assert.equal(day45.isWarningDue, true);
assert.equal(day45.isOwnershipExpired, false);
assert.equal(day45.daysRemaining, 15);

// 5. Day 60 after Operation Day (2027-03-02): triggers ownership_expired (60d auto-unassign)
const day60 = evaluateLeadFollowUpExpiry(oldLead, new Date('2027-03-02T12:00:00.000Z'), policy);
assert.equal(day60.status, 'ownership_expired');
assert.equal(day60.isOwnershipExpired, true);

// 6. Active Members are ALWAYS excluded even 90 days after Operation Day
const activeMember: any = {
  ...oldLead,
  id: 'm-1',
  status: 'Active',
};
const activeEval = evaluateLeadFollowUpExpiry(activeMember, new Date('2027-04-01T12:00:00.000Z'), policy);
assert.equal(activeEval.status, 'not_applicable');
assert.equal(activeEval.isOwnershipExpired, false);
assert.equal(activeEval.isWarningDue, false);

// 7. Source filter excludes sources not selected in autoUnassignSources
const scopedSourcePolicy = normalizeSalesPolicy({
  ...DEFAULT_SALES_POLICY_SETTINGS,
  autoUnassignSources: ['Walk-In'],
});
const socialSkipped = evaluateLeadFollowUpExpiry(oldLead, new Date('2027-04-01T12:00:00.000Z'), scopedSourcePolicy);
assert.equal(socialSkipped.status, 'not_applicable');
assert.equal(socialSkipped.isOwnershipExpired, false);

console.log('ALL salesManualEngine 45d/60d/OperationDay tests passed (7/7)!');
