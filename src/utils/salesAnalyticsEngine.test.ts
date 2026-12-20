import assert from 'node:assert/strict';
import type { Attendance, Client, Payment, User, UserSalesTarget } from '../types';
import {
  computeCategoryQuotaBreakdown,
  computeIndividualTargetTrackers,
  computeMoMKpiDeltas,
  computeMonthlyOwnerHeatmap,
  computeMonthlySourceHeatmap,
  computeMultiMonthTrends,
  computePipelineProbabilityHistogram,
  computeQuotaWhatIf,
  computeRepComparisonMatrix,
  computeSalesAgenda,
  computeSalesDeepAnalytics,
  computeSalesMemberPortfolio,
  computeSpeedToLeadSla,
} from './salesAnalyticsEngine';

const now = new Date('2026-12-16T15:00:00Z');

const rep: User = {
  id: 'rep-1',
  name: 'Hazem',
  email: 'hazem@inzan.com',
  role: 'rep',
  createdAt: '2026-01-01T00:00:00Z',
};

const leads: Client[] = [
  {
    id: 'l-conv',
    name: 'Mariam Walkin',
    phone: '01001112223',
    status: 'Active',
    stage: 'Converted',
    source: 'Walk-in',
    assignedTo: 'rep-1',
    createdAt: '2026-12-01T10:00:00Z',
    startDate: '2026-12-05',
    interactions: [
      {
        id: 'i1',
        type: 'Call',
        date: '2026-12-02T14:15:00Z',
        outcome: 'Scheduled Trial',
        notes: 'Booked tour',
      },
    ],
  },
  {
    id: 'l-trial',
    name: 'Adel Insta',
    phone: '01001112224',
    status: 'Lead',
    stage: 'Trial',
    source: 'Instagram',
    assignedTo: 'rep-1',
    createdAt: '2026-12-14T10:00:00Z',
    interactions: [
      {
        id: 'i2',
        type: 'Call',
        date: '2026-12-15T14:30:00Z',
        outcome: 'Interested',
        notes: 'Answered at 2 PM',
      },
    ],
  },
  {
    id: 'l-out',
    name: 'Farida Out',
    phone: '01001112225',
    status: 'Lead',
    stage: 'Lost',
    source: 'ADS',
    category: 'Out of area zone',
    assignedTo: 'rep-1',
    createdAt: '2026-12-10T10:00:00Z',
    interactions: [
      {
        id: 'i3',
        type: 'Call',
        date: '2026-12-10T18:00:00Z',
        outcome: 'Not Answered',
        notes: 'No pickup',
      },
    ],
  },
];

const payments: Payment[] = [
  {
    id: 'p1',
    clientId: 'l-conv',
    amount: 24000,
    amount_paid: 24000,
    date: '2026-12-05',
    method: 'Card',
    packageType: '12M Annual Gold',
    sales_rep_id: 'rep-1',
    status: 'paid',
  },
  {
    id: 'p2',
    clientId: 'm-debtor',
    amount: 10000,
    amount_paid: 4000,
    date: '2026-12-10',
    method: 'Cash',
    packageType: '6M Membership',
    sales_rep_id: 'rep-1',
    status: 'paid',
  },
];

const analytics = computeSalesDeepAnalytics(
  leads,
  leads,
  payments,
  rep,
  'month',
  200_000,
  now
);

assert.equal(analytics.totalLeads, 3);
assert.equal(analytics.contactedLeads, 3);
assert.equal(analytics.engagedLeads, 2);
assert.equal(analytics.trialLeads, 2);
assert.equal(analytics.convertedLeads, 1);
assert.equal(analytics.totalRevenueLe, 28000);
assert.equal(analytics.avgDealSizeLe, 14000);
assert.equal(analytics.avgDaysToConvert, 4);
assert.equal(analytics.lossReasons[0]?.reason, 'Out of area zone');
assert.equal(analytics.sourceRoi[0]?.source, 'Walk-in');
assert.equal(analytics.sourceRoi[0]?.revenueLe, 24000);
assert.equal(analytics.answerRatePct, 67); // 2 of 3 calls answered
assert.ok(analytics.pipelineWeightedForecastLe > 0);
assert.ok(analytics.projectedMonthEndLe > 0);

// Member Lifecycle Portfolio tests
const members: Client[] = [
  {
    id: 'm-expiring',
    name: 'Salma Soon',
    phone: '01111111111',
    status: 'Active',
    assignedTo: 'rep-1',
    membershipExpiry: '2026-12-21',
  },
  {
    id: 'm-winback',
    name: 'Tamer Expired',
    phone: '01111111112',
    status: 'Expired',
    assignedTo: 'rep-1',
    membershipExpiry: '2026-12-01',
  },
  {
    id: 'm-debtor',
    name: 'Nour Debtor',
    phone: '01111111113',
    status: 'Active',
    assignedTo: 'rep-1',
    membershipExpiry: '2027-06-01',
  },
  {
    id: 'm-frozen',
    name: 'Karim Hold',
    phone: '01111111114',
    status: 'Hold',
    assignedTo: 'rep-1',
  },
];

const attendances: Attendance[] = [
  {
    id: 'a1',
    clientId: 'm-debtor',
    branch: 'Garden 8',
    date: '2026-11-20T10:00:00Z', // 26 days ago -> at-risk inactive!
    recordedBy: 'staff-1',
  },
];

const portfolio = computeSalesMemberPortfolio(members, payments, attendances, rep, now);
assert.equal(portfolio.expiringSoon.length, 1);
assert.equal(portfolio.expiringSoon[0]?.client.id, 'm-expiring');
assert.equal(portfolio.recentlyExpired.length, 1);
assert.equal(portfolio.debtors.length, 1);
assert.equal(portfolio.debtors[0]?.balanceDueLe, 6000);
assert.equal(portfolio.totalDebtLe, 6000);
assert.equal(portfolio.frozen.length, 1);
assert.equal(portfolio.atRiskInactive.length, 1);
assert.equal(portfolio.atRiskInactive[0]?.client.id, 'm-debtor');

// 3. Multi-Month Trends (6 months)
const novPayment: Payment = {
  id: 'p-nov',
  clientId: 'l-conv',
  amount: 12000,
  amount_paid: 12000,
  date: '2026-11-18',
  method: 'Card',
  packageType: 'PT 12 Sessions',
  sales_rep_id: 'rep-1',
  status: 'paid',
  isRenewal: true,
};
const trends = computeMultiMonthTrends(leads, [...payments, novPayment], rep, 6, now);
assert.equal(trends.length, 6);
assert.equal(trends[5]?.month, '2026-12');
assert.equal(trends[5]?.totalRevenueLe, 28000);
assert.equal(trends[4]?.month, '2026-11');
assert.equal(trends[4]?.renewalRevenueLe, 12000);
assert.equal(trends[4]?.newRevenueLe, 0);

// 4. Speed-to-Lead SLA
const untouchedOldLead: Client = {
  id: 'l-untouched',
  name: 'Untouched Old',
  phone: '01099988877',
  status: 'Lead',
  stage: 'New',
  assignedTo: 'rep-1',
  createdAt: '2026-12-10T09:00:00Z',
};
const fastLead: Client = {
  id: 'l-fast',
  name: 'Fast Callback',
  phone: '01099988878',
  status: 'Lead',
  stage: 'Follow Up',
  assignedTo: 'rep-1',
  createdAt: '2026-12-15T10:00:00Z',
  interactions: [
    {
      id: 'i-fast',
      type: 'Call',
      date: '2026-12-15T10:30:00Z',
      outcome: 'Interested',
      notes: 'Called in 30m',
    },
  ],
};
const sla = computeSpeedToLeadSla([...leads, untouchedOldLead, fastLead], now);
assert.equal(sla.measuredCount, 4);
assert.equal(sla.untouchedOver24hCount, 1);
assert.equal(sla.pctUnder1Hour, 25);

// 5. Category Quota Breakdown + Quota What-If
const ptMonthPayment: Payment = {
  id: 'p-pt-dec',
  clientId: 'm-debtor',
  amount: 7500,
  amount_paid: 7500,
  date: '2026-12-14',
  method: 'Cash',
  packageType: 'PT 10 Sessions',
  sales_rep_id: 'rep-1',
  status: 'paid',
};
const sgfMonthPayment: Payment = {
  id: 'p-sgf-dec',
  clientId: 'm-expiring',
  amount: 3000,
  amount_paid: 3000,
  date: '2026-12-15',
  method: 'Cash',
  packageType: 'SGF Kids MMA',
  sales_rep_id: 'rep-1',
  status: 'paid',
};
const catBreakdown = computeCategoryQuotaBreakdown(
  [...payments, ptMonthPayment, sgfMonthPayment],
  rep,
  now
);
assert.equal(catBreakdown.membershipsLe, 28000);
assert.equal(catBreakdown.ptLe, 7500);
assert.equal(catBreakdown.classesLe, 3000);
assert.equal(catBreakdown.totalLe, 38500);

const whatIf = computeQuotaWhatIf(100_000, 200_000, now);
assert.equal(whatIf.achievementPct, 50);
assert.equal(whatIf.remainingTo100Le, 100_000);
assert.equal(whatIf.annualsNeeded, 6); // ceil(100000 / 18000)

// 6. Rep Comparison Matrix
const rep2: User = {
  id: 'rep-2',
  name: 'Omar',
  email: 'omar@inzan.com',
  role: 'rep',
  createdAt: '2026-01-01T00:00:00Z',
};
const excludedCoach: User = {
  id: 'coach-1',
  name: 'Coach Sam',
  email: 'sam@inzan.com',
  role: 'coach',
  createdAt: '2026-01-01T00:00:00Z',
};
const matrix = computeRepComparisonMatrix(
  [...leads, untouchedOldLead],
  members,
  payments,
  [rep, rep2, excludedCoach],
  'month',
  now
);
assert.equal(matrix.length, 2);
assert.equal(matrix[0]?.repId, 'rep-1');
assert.equal(matrix[0]?.totalRevenueLe, 28000);
assert.equal(matrix[0]?.memberDebtLe, 6000);
assert.equal(matrix[0]?.untouched24h, 1);

// 7. Sales Agenda (Overdue / Today / Tomorrow / Upcoming 5d)
const agendaLeads: Client[] = [
  {
    id: 'ag-overdue',
    name: 'Overdue Lead',
    phone: '01200000001',
    status: 'Lead',
    stage: 'Follow Up',
    assignedTo: 'rep-1',
    nextFollowUpDate: '2026-12-14',
  } as any,
  {
    id: 'ag-today-trial',
    name: 'Today Trial Lead',
    phone: '01200000002',
    status: 'Lead',
    stage: 'Trial',
    assignedTo: 'rep-1',
    trialDate: '2026-12-16',
  },
  {
    id: 'ag-tomorrow',
    name: 'Tomorrow Callback',
    phone: '01200000003',
    status: 'Lead',
    stage: 'Follow Up',
    assignedTo: 'rep-1',
    nextFollowUpDate: '2026-12-17',
  } as any,
];
const agenda = computeSalesAgenda(agendaLeads, members, rep, now);
assert.equal(agenda.overdue.length, 1);
assert.equal(agenda.today.length, 1);
assert.equal(agenda.today[0]?.kind, 'trial');
assert.equal(agenda.tomorrow.length, 1);
assert.equal(agenda.upcoming5d.length, 1); // m-expiring on 2026-12-21 -> 5d away
assert.equal(agenda.upcoming5d[0]?.kind, 'renewal');

// 8. MoM KPI Deltas
const mom = computeMoMKpiDeltas(leads, [...payments, novPayment], rep, now);
assert.equal(mom.revenueThisMonthLe, 28000);
assert.equal(mom.revenueLastMonthLe, 12000);
assert.equal(mom.dealsThisMonth, 2);
assert.equal(mom.dealsLastMonth, 1);
assert.ok(mom.revenueDeltaPct > 100);
assert.ok(mom.avgActivityPerLead > 0);

// 9. Pipeline Probability Histogram
const probHist = computePipelineProbabilityHistogram([...leads, fastLead, untouchedOldLead], 7000, now);
assert.equal(probHist.length, 5);
const totalHistogramLeads = probHist.reduce((s, r) => s + r.count, 0);
assert.equal(totalHistogramLeads, 3); // only open leads: l-trial, fastLead, untouchedOldLead

// 10. Monthly Owner Heatmap
const ownerHeatmap = computeMonthlyOwnerHeatmap([...leads, fastLead], [...payments, novPayment], [rep, rep2, excludedCoach], 4, now);
assert.equal(ownerHeatmap.months.length, 4);
assert.equal(ownerHeatmap.rows.length, 2);
assert.equal(ownerHeatmap.rows[0]?.repId, 'rep-1');
assert.equal(ownerHeatmap.rows[0]?.totalConverted, 1);

// 11. Monthly Source Heatmap
const sourceHeatmap = computeMonthlySourceHeatmap([...leads, fastLead], 4, now);
assert.equal(sourceHeatmap.months.length, 4);
assert.ok(sourceHeatmap.rows.length >= 2);
assert.ok(sourceHeatmap.maxCount >= 1);

// 12. Individual Target Trackers
const mockTargets: UserSalesTarget[] = [
  {
    id: 'ut-1',
    userId: 'rep-1',
    sales_rep_id: 'rep-1',
    month: '2026-12',
    month_year: '2026-12',
    targetAmount: 100_000,
    setBy: 'mgr-1',
    createdAt: '2026-12-01T00:00:00Z',
  },
];
const trackers = computeIndividualTargetTrackers(payments, [rep, rep2, excludedCoach], mockTargets, 250_000, now);
assert.equal(trackers.length, 2);
assert.equal(trackers[0]?.repId, 'rep-1');
assert.equal(trackers[0]?.actualLe, 28000);
assert.equal(trackers[0]?.targetLe, 100000);
assert.equal(trackers[0]?.pct, 28);
assert.equal(trackers[0]?.remainingLe, 72000);

console.log('salesAnalyticsEngine tests passed (12/12 suites).');
