import assert from 'node:assert/strict';
import type { Client, Payment, User } from '../types';
import {
  buildSmartSalesWhatsAppUrl,
  computeCommissionEstimate,
  computeSalesLeaderboard,
  computeSalesRadar,
  OBJECTION_SCRIPTS,
  scoreLeadCloseProbability,
} from './salesIntelligence';

const now = new Date('2026-12-16T12:00:00Z');

// 1. Hot-lead scoring
const hotWalkin = scoreLeadCloseProbability(
  {
    id: 'l-hot',
    name: 'Karim Walkin',
    phone: '01001112223',
    source: 'Walk-in',
    stage: 'Trial',
    createdAt: '2026-12-16T08:00:00Z',
    nextReminderDate: '2026-12-17',
  },
  now
);
assert.equal(hotWalkin.tier, 'hot');
assert.ok(hotWalkin.score >= 85);

const coldOut = scoreLeadCloseProbability(
  {
    id: 'l-cold',
    name: 'Out Zone',
    phone: '01001112224',
    category: 'Out of area zone',
    stage: 'Lost',
  },
  now
);
assert.equal(coldOut.tier, 'cold');
assert.equal(coldOut.score, 5);

// 2. Callback radar (hot going cold, overdue follow-ups, 14d renewals)
const rep: User = {
  id: 'rep-hazem',
  name: 'Hazem',
  email: 'hazem@inzan.com',
  role: 'rep',
  createdAt: '2026-01-01T00:00:00Z',
};

const radar = computeSalesRadar(
  [
    {
      id: 'l-cold-walkin',
      name: 'Walkin Untouched',
      phone: '01012345678',
      status: 'Lead',
      source: 'Walk-in',
      createdAt: '2026-12-14T10:00:00Z',
    },
    {
      id: 'l-overdue',
      name: 'Overdue Lead',
      phone: '01098765432',
      status: 'Lead',
      stage: 'Follow Up',
      nextReminderDate: '2026-12-14',
      lastContactDate: '2026-12-13T10:00:00Z',
    },
  ],
  [
    {
      id: 'c-renew',
      name: 'Salma Expiring',
      phone: '01111112222',
      status: 'Active',
      assignedTo: 'rep-hazem',
      membershipExpiry: '2026-12-22',
    },
    {
      id: 'c-far',
      name: 'Not Soon',
      phone: '01111113333',
      status: 'Active',
      assignedTo: 'rep-hazem',
      membershipExpiry: '2027-06-01',
    },
  ],
  rep,
  now
);
assert.equal(radar.hotGoingCold.length, 1);
assert.equal(radar.overdueFollowUps.length, 1);
assert.equal(radar.renewalsDue14d.length, 1);
assert.equal(radar.renewalsDue14d[0]?.id, 'c-renew');

// 3. Bilingual objections (all 6 official objections) & WhatsApp URL
assert.equal(OBJECTION_SCRIPTS.length, 6);
const waUrl = buildSmartSalesWhatsAppUrl(
  { name: 'Hazem Lead', phone: '01001112223' },
  'missed_call',
  'ar',
  'Hazem'
);
assert.ok(waUrl?.startsWith('https://wa.me/201001112223?text='));
const waFollowUp = buildSmartSalesWhatsAppUrl(
  { name: 'Nadia Lead', phone: '01123456789' },
  'follow_up_offer',
  'en',
  'Adel'
);
assert.ok(waFollowUp?.startsWith('https://wa.me/201123456789?text='));
const waRenewal = buildSmartSalesWhatsAppUrl(
  { name: 'Karim Expired', phone: '01198765432', packageType: 'Annual Membership' },
  'renewal_vip',
  'ar',
  'Adel'
);
assert.ok(waRenewal?.startsWith('https://wa.me/201198765432?text='));

// 4. Leaderboard ranking
const users: User[] = [
  rep,
  { id: 'rep-sara', name: 'Sara', email: 'sara@inzan.com', role: 'rep', createdAt: '2026-01-01T00:00:00Z' },
];
const payments: Payment[] = [
  {
    id: 'p1',
    clientId: 'c1',
    amount: 24000,
    amount_paid: 24000,
    date: '2026-12-16',
    method: 'Card',
    packageType: '12M Gold',
    sales_rep_id: 'rep-sara',
    status: 'paid',
  },
  {
    id: 'p2',
    clientId: 'c2',
    amount: 12000,
    amount_paid: 12000,
    date: '2026-12-16',
    method: 'Cash',
    packageType: '6M',
    sales_rep_id: 'rep-hazem',
    status: 'paid',
  },
];
const board = computeSalesLeaderboard([], [], payments, users, now);
assert.equal(board[0]?.repId, 'rep-sara');
assert.equal(board[0]?.rank, 1);
assert.equal(board[1]?.repId, 'rep-hazem');
assert.equal(board[1]?.rank, 2);

// 5. Official INZAN Commission tiers (ex-14% VAT: <80% 0%, 80-99% 5%, 100-119% 5.5%, 120-149% 6%, 150-199% 6.5%, >=200% 7%)
const comm70 = computeCommissionEstimate(140_000, 200_000);
assert.equal(comm70.achievementPct, 70);
assert.equal(comm70.effectiveRatePct, 0);
assert.equal(comm70.projectedPayoutLe, 0);

const comm85 = computeCommissionEstimate(170_000, 200_000);
assert.equal(comm85.achievementPct, 85);
assert.equal(comm85.netRevenueExVatLe, Math.round(170_000 / 1.14));
assert.equal(comm85.effectiveRatePct, 5);
assert.equal(comm85.projectedPayoutLe, Math.round(Math.round(170_000 / 1.14) * 0.05));
assert.equal(comm85.quarterlyBonusEligible, false);

const comm125 = computeCommissionEstimate(250_000, 200_000);
assert.equal(comm125.achievementPct, 125);
assert.equal(comm125.effectiveRatePct, 6);
assert.equal(comm125.quarterlyBonusEligible, true);

const comm210 = computeCommissionEstimate(420_000, 200_000);
assert.equal(comm210.effectiveRatePct, 7);

console.log('salesIntelligence tests passed (5/5).');
