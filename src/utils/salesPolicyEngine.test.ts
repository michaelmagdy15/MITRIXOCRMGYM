import assert from 'node:assert/strict';
import type { Attendance, Client, Package, Payment, User } from '../types';
import {
  computeObjectionAnalytics,
  computePolicyNetVatCommission,
  computeRetentionRadarLanes,
  computeThreeMonthStreakMatrix,
  DEFAULT_SALES_POLICY_SETTINGS,
  evaluateSlaPulse,
  interpolateChannelScript,
  isLeadGoalAuditReady,
  matchPackagesAndTourRoute,
  normalizeSalesPolicy,
  validateEodCloseout,
} from './salesPolicyEngine';
import { evaluateLeadFollowUpExpiry } from './salesManualEngine';

const now = new Date('2026-12-16T12:00:00Z');

// 1. Policy normalization & overrides
const customPolicy = normalizeSalesPolicy({
  inboundSlaMinutes: 1440,
  weeklyToursTarget: 15,
  followupCadenceDays: [1, 3, 6, 11, 16],
});
assert.equal(customPolicy.inboundSlaMinutes, 1440);
assert.equal(customPolicy.weeklyToursTarget, 15);
assert.deepEqual(customPolicy.followupCadenceDays, [1, 3, 6, 11, 16]);

// 2. Live SLA Pulse Bar & Shark-Tank auto-release (15m claim expiry & 24h overdue release)
const freshWalkIn: Partial<Client> = {
  id: 'w1',
  status: 'Lead',
  source: 'Walk-in',
  assignedTo: 'rep-1',
  createdAt: '2026-12-16T11:59:00Z',
};
const walkInPulse = evaluateSlaPulse(freshWalkIn, DEFAULT_SALES_POLICY_SETTINGS, now);
assert.equal(walkInPulse.slaMinutes, 3);
assert.equal(walkInPulse.urgency, 'green');

const expiredClaimLead: Partial<Client> = {
  id: 'c1',
  status: 'Lead',
  source: 'Instagram',
  claimedBy: 'rep-1',
  claimedAt: '2026-12-16T11:30:00Z',
  claimExpiresAt: '2026-12-16T11:45:00Z',
  createdAt: '2026-12-16T11:25:00Z',
};
const expiredClaimPulse = evaluateSlaPulse(expiredClaimLead, DEFAULT_SALES_POLICY_SETTINGS, now);
assert.equal(expiredClaimPulse.claimState, 'shark_tank_pool');

const overdue24hLead: Partial<Client> = {
  id: 'o1',
  status: 'Lead',
  source: 'Instagram',
  assignedTo: 'rep-1',
  createdAt: '2026-12-10T10:00:00Z',
  lastContactDate: '2026-12-12T10:00:00Z',
  nextFollowUpDate: '2026-12-15T10:00:00Z',
};
const overduePulse = evaluateSlaPulse(overdue24hLead, DEFAULT_SALES_POLICY_SETTINGS, now);
assert.equal(overduePulse.isOverdueRelease, true);
assert.equal(overduePulse.claimState, 'shark_tank_pool');

// 3. Diagnose-First lock stays locked until mandatory fields + discipline/zone exist
const unreadyLead: Partial<Client> = {
  id: 'd1',
  name: 'Karim',
  phone: '01012345678',
  status: 'Lead',
  source: 'Instagram',
  fitnessGoal: 'Fat loss & strength',
  packageType: '3 Months Membership',
  nextReminderDate: '2026-12-18',
};
assert.equal(isLeadGoalAuditReady(unreadyLead).ready, false);

const readyLead: Partial<Client> = {
  ...unreadyLead,
  selectedDisciplines: ['Training', 'Recovery'],
  selectedZones: ['Boxing Arena', 'Mobility'],
};
assert.equal(isLeadGoalAuditReady(readyLead).ready, true);

const samplePkgs: Package[] = [
  { id: 'p1', name: '12M Gold', price: 20000, category: 'Gym', type: 'Group', sessions: 0, expiryDays: 365, branch: 'Garden 8' },
  { id: 'p2', name: 'Boxing & Recovery VIP', price: 12000, category: 'Classes', type: 'Private', sessions: 12, expiryDays: 90, branch: 'Garden 8' },
  { id: 'p3', name: '1M Basic', price: 3000, category: 'Gym', type: 'Group', sessions: 0, expiryDays: 30, branch: 'Garden 8' },
];
const matched = matchPackagesAndTourRoute(readyLead, samplePkgs, DEFAULT_SALES_POLICY_SETTINGS);
assert.equal(matched.recommendedPackages.length, 2);
assert.equal(matched.recommendedPackages[0]?.id, 'p2');
assert.equal(matched.suggestedTourStops.some((s) => s.highlighted), true);

// 4. Contextual Script & Corporate escalation
const corpScript = interpolateChannelScript({ name: 'Vodafone HR', source: 'Corporate B2B' });
assert.equal(corpScript.requiresManagerEscalation, true);
const refScript = interpolateChannelScript({ name: 'Ali', source: 'Referral', referredByName: 'Omar' });
assert.equal(refScript.requiresManagerEscalation, false);
assert.equal(refScript.scriptText.includes('Omar'), true);

// 5. Net-VAT Commission Simulator (refunds deducted first, then 14% VAT stripped) & What-If slider
const comm = computePolicyNetVatCommission({
  grossCollectedLe: 125400, // after 11400 refund = 114000 / 1.14 = 100000 ex-VAT = 100% -> 5.5%
  refundedOrCancelledLe: 11400,
  monthlyTargetLe: 100000,
  whatIfExtraDeals: 2,
  avgDealValueLe: 11400, // +20000 ex-VAT -> 120000 ex-VAT = 120% -> jumps to 6% + Q-Bonus
  policy: DEFAULT_SALES_POLICY_SETTINGS,
});
assert.equal(comm.netExVatLe, 100000);
assert.equal(comm.effectiveRatePct, 5.5);
assert.equal(comm.projectedPayoutLe, 5500);
assert.equal(comm.simulated?.effectiveRatePct, 6);
assert.equal(comm.simulated?.quarterlyBonusEligible, true);

// 6. Retention Radar: Ghost Athletes, 30/14/7d Renewals & Advocates
const clientsForRadar: Client[] = [
  { id: 'm-ghost', name: 'Ghost', phone: '0101', status: 'Active', startDate: '2026-12-01' } as Client,
  { id: 'm-advocate', name: 'Streak', phone: '0102', status: 'Active', startDate: '2026-08-01', membershipExpiry: '2026-12-22' } as Client,
];
const attendancesForRadar: Attendance[] = [
  { id: 'a1', clientId: 'm-ghost', date: '2026-12-02T10:00:00Z' } as Attendance,
  ...Array.from({ length: 13 }, (_, idx) => ({
    id: `adv-${idx}`,
    clientId: 'm-advocate',
    date: `2026-12-${String(Math.min(16, idx + 1)).padStart(2, '0')}T10:00:00Z`,
  })) as Attendance[],
];
const radar = computeRetentionRadarLanes(clientsForRadar, attendancesForRadar, DEFAULT_SALES_POLICY_SETTINGS, null, now);
assert.equal(radar.ghostAthletes.length, 1);
assert.equal(radar.ghostAthletes[0]?.client.id, 'm-ghost');
assert.equal(radar.advocateUpsellReady.length, 1);
assert.equal(radar.renewalWindows.find((w) => w.windowDays === 7)?.rows.length, 1);

// 7. 3-Month Target Streak Matrix
const reps: User[] = [{ id: 'u1', name: 'Ramo', email: 'r@inzan.com', role: 'rep', active: true } as User];
const pays: Payment[] = [
  { id: 'p-oct', date: '2026-10-15T10:00:00Z', amount: 114000, collectedById: 'u1' } as any,
  { id: 'p-nov', date: '2026-11-15T10:00:00Z', amount: 114000, collectedById: 'u1' } as any,
  { id: 'p-dec', date: '2026-12-15T10:00:00Z', amount: 114000, collectedById: 'u1' } as any,
];
const matrix = computeThreeMonthStreakMatrix(reps, pays, { u1: { targetAmount: 100000 } }, DEFAULT_SALES_POLICY_SETTINGS, now);
assert.equal(matrix[0]?.status, 'promotion_ready');
assert.equal(matrix[0]?.consecutiveHit90, 3);

// 8. EOD Closeout Gate + Objection Analytics + Referral Forever Lock
const touchedIncomplete: Client = {
  id: 'eod-1',
  name: 'Incomplete Lead',
  phone: '01099',
  status: 'Lead',
  lastContactDate: '2026-12-16T09:00:00Z',
  objectionsRaised: ['price', 'competitor'],
} as Client;
const eod = validateEodCloseout([touchedIncomplete], now);
assert.equal(eod.ready, false);
assert.equal(eod.incompleteItems.length, 1);
assert.equal(computeObjectionAnalytics([touchedIncomplete]).totalTagged, 2);

const oldRef: Client = { id: 'r1', status: 'Lead', source: 'Referral', createdAt: '2024-01-01T00:00:00Z' } as Client;
assert.equal(evaluateLeadFollowUpExpiry(oldRef, now, DEFAULT_SALES_POLICY_SETTINGS).isOwnershipExpired, false);
assert.equal(evaluateLeadFollowUpExpiry(oldRef, now, DEFAULT_SALES_POLICY_SETTINGS).isReminderDue, true);

console.log('salesPolicyEngine tests passed (8/8).');
