import assert from 'node:assert/strict';
import {
  INZAN_OFFICIAL_EARNING_ACTIONS,
  computeMemberTenureYears,
  evaluateInzanLoyaltyStatus,
  validateLoyaltyActionEligibility,
} from './inzanLoyaltyProgram';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

test('Includes all 12 official INZAN Loyalty earning actions with exact PDF point values', () => {
  assert.equal(INZAN_OFFICIAL_EARNING_ACTIONS.length, 12);
  const byKey = new Map(INZAN_OFFICIAL_EARNING_ACTIONS.map((a) => [a.key, a.points]));
  assert.equal(byKey.get('refer_friend'), 200);
  assert.equal(byKey.get('yearly_renewal'), 100);
  assert.equal(byKey.get('complete_20_workouts'), 50);
  assert.equal(byKey.get('google_review'), 50);
  assert.equal(byKey.get('birthday_month'), 40);
  assert.equal(byKey.get('participate_challenge'), 30);
  assert.equal(byKey.get('nutrition_consultation'), 25);
  assert.equal(byKey.get('pt_session'), 20);
  assert.equal(byKey.get('physio_session'), 20);
  assert.equal(byKey.get('join_group_class'), 20);
  assert.equal(byKey.get('community_event'), 10);
  assert.equal(byKey.get('attend_class'), 5);
});

test('Dual requirement (tenure AND points) correctly classifies Building, Regular, Resilient, Resident', () => {
  // High points, under 1 year -> still Building
  const earlyHighPts = evaluateInzanLoyaltyStatus(0.6, 3500);
  assert.equal(earlyHighPts.tierKey, 'building');
  assert.equal(earlyHighPts.nextTierSpec?.key, 'regular');
  assert.equal(earlyHighPts.pointsRemaining, 0);
  assert.ok(earlyHighPts.monthsRemaining >= 4);

  // Regular (1+ yr & 1,000+ pts) -> 5% PT / 5% Nutrition / 0% Physio
  const reg = evaluateInzanLoyaltyStatus(1.2, 1200);
  assert.equal(reg.tierKey, 'regular');
  assert.deepEqual(reg.discounts, { ptPct: 5, nutritionPct: 5, physioPct: 0 });

  // Resilient (2+ yrs & 2,000+ pts) -> 10% PT / 10% Nutrition / 10% Physio
  const res = evaluateInzanLoyaltyStatus(2.4, 2400);
  assert.equal(res.tierKey, 'resilient');
  assert.deepEqual(res.discounts, { ptPct: 10, nutritionPct: 10, physioPct: 10 });

  // Resident (3+ yrs & 3,000+ pts) -> 20% PT / 20% Nutrition / 15% Physio
  const rsd = evaluateInzanLoyaltyStatus(3.1, 3100);
  assert.equal(rsd.tierKey, 'resident');
  assert.equal(rsd.nextTierSpec, null);
  assert.deepEqual(rsd.discounts, { ptPct: 20, nutritionPct: 20, physioPct: 15 });
});

test('Fair-play guard blocks self-award, second Google review, and duplicate same-year Birthday bonus', () => {
  const selfRes = validateLoyaltyActionEligibility({
    actionKey: 'attend_class',
    existingTransactions: [],
    actorEmail: 'coach@inzan.com',
    memberEmail: 'COACH@INZAN.COM',
  });
  assert.equal(selfRes.allowed, false);

  const dupReview = validateLoyaltyActionEligibility({
    actionKey: 'google_review',
    existingTransactions: [{ type: 'credit', description: 'Leave a Google review [action:google_review]', createdAt: '2026-03-01T10:00:00Z' }],
    actorEmail: 'desk@inzan.com',
    memberEmail: 'member@test.com',
  });
  assert.equal(dupReview.allowed, false);

  const dupBday = validateLoyaltyActionEligibility({
    actionKey: 'birthday_month',
    existingTransactions: [{ type: 'credit', description: 'Birthday month [action:birthday_month]', createdAt: '2026-12-01T09:00:00Z' }],
    actorEmail: 'desk@inzan.com',
    memberEmail: 'member@test.com',
    currentYear: 2026,
  });
  assert.equal(dupBday.allowed, false);
});

test('computeMemberTenureYears finds earliest valid join/payment date', () => {
  const nowMs = new Date('2026-12-12T00:00:00Z').getTime();
  const yrs = computeMemberTenureYears({ joinDate: '2024-06-12' }, [], nowMs);
  assert.ok(yrs >= 2.49 && yrs <= 2.51);
});

console.log(`ALL ${passed} INZAN LOYALTY PROGRAM TESTS PASSED`);
