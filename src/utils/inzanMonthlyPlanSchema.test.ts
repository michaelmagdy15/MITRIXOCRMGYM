import assert from 'node:assert';
import {
  buildCeoExecutiveDigest,
  computeBudgetTotals,
  computeKpiAchievementPct,
  computePlanCompletionScore,
  createEmptyMonthlyPlan,
  DEPARTMENT_PLAN_TEMPLATES,
  MONTHLY_PLAN_DEPARTMENTS,
  resolveUserMonthlyDepartment,
  shouldPromptMonthlyPlanReminder,
} from './inzanMonthlyPlanSchema';

console.log('Running Inzan Monthly Plan Schema unit tests...');

// 1. All 7 departments present with exact 6 KPIs and 5 budget lines
(() => {
  assert.strictEqual(MONTHLY_PLAN_DEPARTMENTS.length, 7);
  for (const dept of MONTHLY_PLAN_DEPARTMENTS) {
    const tpl = DEPARTMENT_PLAN_TEMPLATES[dept];
    assert.strictEqual(tpl.kpis.length, 6, `${dept} should have 6 KPIs`);
    assert.strictEqual(tpl.budgetLines.length, 5, `${dept} should have 5 budget lines`);
    const blank = createEmptyMonthlyPlan(dept, '2026-12', 'Test Manager');
    assert.strictEqual(blank.id, '2026-12_' + dept);
    assert.strictEqual(blank.goals.length, 3);
    assert.strictEqual(blank.kpis.length, 6);
    assert.strictEqual(blank.budget.length, 5);
  }
  console.log('  ✓ All 7 department templates verified (6 KPIs & 5 budget lines each)');
})();

// 2. KPI achievement % (higher-is-better and lower-is-better) & Budget totals
(() => {
  const highPct = computeKpiAchievementPct({
    key: 'pt_sessions_delivered',
    label: 'PT sessions delivered',
    unit: 'count',
    lastMonth: '100',
    target: '120',
    midMonth: '60',
    finalValue: '150',
  });
  assert.strictEqual(highPct, 125);

  const lowerBetterPct = computeKpiAchievementPct({
    key: 'equipment_downtime_hours',
    label: 'Equipment downtime (hours)',
    unit: 'hours',
    lowerIsBetter: true,
    lastMonth: '10',
    target: '4',
    midMonth: '3',
    finalValue: '2',
  });
  assert.strictEqual(lowerBetterPct, 200);

  const zeroActualLower = computeKpiAchievementPct({
    key: 'safety_incidents',
    label: 'Safety incidents',
    unit: 'count',
    lowerIsBetter: true,
    lastMonth: '1',
    target: '0',
    midMonth: '0',
    finalValue: '0',
  });
  assert.strictEqual(zeroActualLower, 100);

  const budget = computeBudgetTotals([
    { key: 'a', line: 'Ads', budget: 50000, actual: 42000, notes: '' },
    { key: 'b', line: 'Content', budget: 30000, actual: 30000, notes: '' },
  ]);
  assert.strictEqual(budget.totalBudget, 80000);
  assert.strictEqual(budget.totalActual, 72000);
  assert.strictEqual(budget.totalDifference, 8000);
  assert.strictEqual(budget.variancePct, -10);
  console.log('  ✓ KPI % and Budget variance calculations verified');
})();

// 3. Plan completion & 1st-of-month reminder evaluator
(() => {
  const plan = createEmptyMonthlyPlan('Sales', '2026-12', 'Ramo');
  let comp = computePlanCompletionScore(plan);
  assert.strictEqual(comp.isReadyToSubmit, false);

  const day1Missing = shouldPromptMonthlyPlanReminder({
    today: new Date('2026-12-01T09:00:00Z'),
    userDepartment: 'Sales',
    existingPlan: null,
    isManagerOrExec: true,
  });
  assert.strictEqual(day1Missing.shouldPrompt, true);
  assert.strictEqual(day1Missing.urgency, 'due');

  const day5Draft = shouldPromptMonthlyPlanReminder({
    today: new Date('2026-12-05T09:00:00Z'),
    userDepartment: 'Sales',
    existingPlan: plan,
    isManagerOrExec: true,
  });
  assert.strictEqual(day5Draft.shouldPrompt, true);
  assert.strictEqual(day5Draft.urgency, 'overdue');

  plan.focusThisMonth = 'Close corporate memberships & Q4 renewals';
  plan.goals[0]!.goal = 'Reach 45% conversion';
  plan.kpis[0]!.target = '50';
  plan.kpis[1]!.target = '40';
  plan.kpis[4]!.target = '650000';
  plan.actionPlan[0]!.task = 'Audit CRM leads daily';
  plan.budget[0]!.budget = 40000;
  comp = computePlanCompletionScore(plan);
  assert.strictEqual(comp.pct, 100);
  assert.strictEqual(comp.isReadyToSubmit, true);

  plan.status = 'submitted';
  const day6Submitted = shouldPromptMonthlyPlanReminder({
    today: new Date('2026-12-06T09:00:00Z'),
    userDepartment: 'Sales',
    existingPlan: plan,
    isManagerOrExec: true,
  });
  assert.strictEqual(day6Submitted.shouldPrompt, false);

  const day16MidMonth = shouldPromptMonthlyPlanReminder({
    today: new Date('2026-12-16T09:00:00Z'),
    userDepartment: 'Sales',
    existingPlan: plan,
    isManagerOrExec: true,
  });
  assert.strictEqual(day16MidMonth.shouldPrompt, true);
  assert.strictEqual(day16MidMonth.urgency, 'mid_month');

  const nonManager = shouldPromptMonthlyPlanReminder({
    today: new Date('2026-12-02T09:00:00Z'),
    userDepartment: 'Sales',
    existingPlan: null,
    isManagerOrExec: false,
  });
  assert.strictEqual(nonManager.shouldPrompt, false);
  console.log('  ✓ Completion score & 1st-of-month / overdue / mid-month reminder rules verified');
})();

// 4. CEO Executive Digest & User department mapping
(() => {
  const salesPlan = createEmptyMonthlyPlan('Sales', '2026-12', 'Ramo');
  salesPlan.status = 'closed';
  salesPlan.focusThisMonth = 'Enterprise & Renewals';
  salesPlan.goals[0]!.goal = 'New members';
  salesPlan.kpis[0]!.target = '100';
  salesPlan.kpis[0]!.finalValue = '50'; // 50% (<75% at-risk alert)
  salesPlan.budget[0]!.budget = 100000;
  salesPlan.budget[0]!.actual = 90000;
  salesPlan.risks[0] = {
    id: 'r1',
    risk: 'Corporate contract legal review slow',
    impact: 'Delays Q4 closing',
    mitigation: 'Escalate weekly',
    helpNeededFrom: 'CEO',
  };

  const digest = buildCeoExecutiveDigest('2026-12', [salesPlan]);
  assert.strictEqual(digest.totalDepartments, 7);
  assert.strictEqual(digest.submittedOrClosedCount, 1);
  assert.strictEqual(digest.closedCount, 1);
  assert.strictEqual(digest.missingOrDraftCount, 6);
  assert.strictEqual(digest.clubTotalBudget, 100000);
  assert.strictEqual(digest.clubTotalActual, 90000);
  assert.strictEqual(digest.atRiskAlerts.length, 1);
  assert.strictEqual(digest.consolidatedRisks.length, 1);

  assert.strictEqual(resolveUserMonthlyDepartment({ department: 'Fitness', jobTitle: 'Fitness Manager' }), 'Fitness');
  assert.strictEqual(resolveUserMonthlyDepartment({ jobTitle: 'Front Desk' }), 'Experience');
  assert.strictEqual(resolveUserMonthlyDepartment({ role: 'super_admin' }), 'Management');
  assert.strictEqual(resolveUserMonthlyDepartment({ department: 'Operation' }), 'Operations');
  console.log('  ✓ CEO Executive Digest & department resolution verified');
})();

console.log('All Inzan Monthly Plan Schema tests passed! ✅');
