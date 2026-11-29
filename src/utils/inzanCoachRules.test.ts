import assert from 'node:assert/strict';
import {
  COACH_POSITION_MIN_ATHLETES,
  evaluateCoachMinAthleteKpi,
  validateFutureFreezeStartDate,
  sanitizeFeedbackForRole,
} from './inzanCoachRules';

console.log('--- Running Inzan Coach KPI & Policy Rules Tests ---');

// 1. Default position minimums
assert.equal(COACH_POSITION_MIN_ATHLETES['Senior Trainer'], 10);
assert.equal(COACH_POSITION_MIN_ATHLETES['Zone Head'], 12);

// 2. Healthy (> minAthletes)
const healthy = evaluateCoachMinAthleteKpi({
  minAthletes: 10,
  activeAthletesCount: 11,
  consecutiveLowMonths: 3,
  baseCommissionPct: 20,
  isLowSeason: false,
});
assert.equal(healthy.status, 'healthy');
assert.equal(healthy.effectiveCommissionPct, 20);
assert.equal(healthy.penaltyAppliedPct, 0);

// 3. Month 1 grace (at/below minAthletes)
const m1 = evaluateCoachMinAthleteKpi({
  minAthletes: 10,
  activeAthletesCount: 10,
  consecutiveLowMonths: 1,
  baseCommissionPct: 20,
  isLowSeason: false,
});
assert.equal(m1.status, 'month1_grace');
assert.equal(m1.effectiveCommissionPct, 20);

// 4. Month 2 warning
const m2 = evaluateCoachMinAthleteKpi({
  minAthletes: 10,
  activeAthletesCount: 8,
  consecutiveLowMonths: 2,
  baseCommissionPct: 20,
  isLowSeason: false,
});
assert.equal(m2.status, 'month2_warning');
assert.equal(m2.effectiveCommissionPct, 20);
assert.match(m2.message, /Warning/i);

// 5. Month 3 automatic -5% commission penalty
const m3 = evaluateCoachMinAthleteKpi({
  minAthletes: 10,
  activeAthletesCount: 7,
  consecutiveLowMonths: 3,
  baseCommissionPct: 20,
  isLowSeason: false,
});
assert.equal(m3.status, 'month3_penalty');
assert.equal(m3.effectiveCommissionPct, 15);
assert.equal(m3.penaltyAppliedPct, 5);

// 6. Custom penalty step (%) and floor at 0
const customPen = evaluateCoachMinAthleteKpi({
  minAthletes: 10,
  activeAthletesCount: 5,
  consecutiveLowMonths: 4,
  baseCommissionPct: 6,
  penaltyStepPct: 8,
  isLowSeason: false,
});
assert.equal(customPen.effectiveCommissionPct, 0);
assert.equal(customPen.penaltyAppliedPct, 8);

// 7. Summer / Low-Season exemption overrides penalty
const summer = evaluateCoachMinAthleteKpi({
  minAthletes: 10,
  activeAthletesCount: 4,
  consecutiveLowMonths: 4,
  baseCommissionPct: 20,
  penaltyStepPct: 5,
  isLowSeason: true,
});
assert.equal(summer.status, 'low_season_exempt');
assert.equal(summer.effectiveCommissionPct, 20);
assert.equal(summer.penaltyAppliedPct, 0);

// 8. Future-only freeze date validation
const today = new Date(2026, 10, 29); // Nov 29, 2026
assert.equal(validateFutureFreezeStartDate('', today).valid, false);
assert.equal(validateFutureFreezeStartDate('2026-11-28', today).valid, false);
assert.equal(validateFutureFreezeStartDate('2026-02-30', today).valid, false);
assert.equal(validateFutureFreezeStartDate('2026-11-29', today).valid, true);
assert.equal(validateFutureFreezeStartDate('2026-12-05', today).valid, true);

// 9. Management vs Coach feedback sanitization
const sampleRating = { rating: 5, comment: 'Great coach, music a bit loud', feedback: 'Private note' };
const forCoach = sanitizeFeedbackForRole(sampleRating, 'coach');
assert.equal(forCoach.rating, 5);
assert.equal(forCoach.comment, undefined);
assert.equal(forCoach.feedback, undefined);

for (const mgrRole of ['fitness_manager', 'studio_manager', 'admin', 'crm_admin', 'manager']) {
  const forMgr = sanitizeFeedbackForRole(sampleRating, mgrRole);
  assert.equal(forMgr.rating, 5);
  assert.equal(forMgr.comment, 'Great coach, music a bit loud');
  assert.equal(forMgr.feedback, 'Private note');
}

console.log('✅ All Inzan Coach KPI & Policy Rules Tests Passed!');
