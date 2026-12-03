/**
 * Pure Schema, Templates, KPI Calculators, 1st-of-Month Reminder Evaluators,
 * and CEO Executive Digest Builders for Inzan Athletics' 7-Department Monthly Plans.
 *
 * Extracted directly from:
 * `C:\I _ A G8 Workspace\I _ A G8 Management\I _ A G8 Management Planning\Gym Monthly Department Plans.xlsx`
 */

export type MonthlyPlanDepartment =
  | 'Management'
  | 'Finance'
  | 'Sales'
  | 'Fitness'
  | 'Operations'
  | 'Experience'
  | 'Marketing';

export const MONTHLY_PLAN_DEPARTMENTS: MonthlyPlanDepartment[] = [
  'Management',
  'Finance',
  'Sales',
  'Fitness',
  'Operations',
  'Experience',
  'Marketing',
];

export interface MonthlyPlanGoal {
  index: 1 | 2 | 3;
  goal: string;
  measurement: string;
  target: string;
  owner: string;
  status: 'Not Started' | 'On Track' | 'At Risk' | 'Completed';
}

export interface MonthlyPlanKpi {
  key: string;
  label: string;
  unit: 'EGP' | '%' | 'count' | 'score' | 'hours';
  lowerIsBetter?: boolean;
  lastMonth: string;
  target: string;
  midMonth: string;
  finalValue: string;
}

export interface MonthlyPlanActionItem {
  id: string;
  task: string;
  goalIndex: 1 | 2 | 3;
  owner: string;
  dueDate: string;
  status: 'Pending' | 'In Progress' | 'Done' | 'Blocked';
  notes: string;
  syncedTaskId?: string;
}

export interface MonthlyPlanBudgetLine {
  key: string;
  line: string;
  budget: number;
  actual: number;
  notes: string;
}

export interface MonthlyPlanRiskItem {
  id: string;
  risk: string;
  impact: string;
  mitigation: string;
  helpNeededFrom: string;
}

export type MonthlyPlanStatus = 'draft' | 'submitted' | 'mid_month_checked' | 'closed';

export interface InzanMonthlyPlanDoc {
  id: string; // `${cycleMonth}_${department}`
  cycleMonth: string; // YYYY-MM
  department: MonthlyPlanDepartment;
  managerName: string;
  managerEmail?: string;
  preparedOn: string;
  focusThisMonth: string;
  status: MonthlyPlanStatus;
  goals: MonthlyPlanGoal[];
  kpis: MonthlyPlanKpi[];
  actionPlan: MonthlyPlanActionItem[];
  budget: MonthlyPlanBudgetLine[];
  risks: MonthlyPlanRiskItem[];
  submittedAt?: string;
  closedAt?: string;
  updatedAt: string;
  updatedBy?: string;
  reminderCount?: number;
  lastReminderAt?: string;
}

export interface DepartmentPlanTemplate {
  department: MonthlyPlanDepartment;
  kpis: Array<{ key: string; label: string; unit: MonthlyPlanKpi['unit']; lowerIsBetter?: boolean }>;
  budgetLines: Array<{ key: string; line: string }>;
}

export const DEPARTMENT_PLAN_TEMPLATES: Record<MonthlyPlanDepartment, DepartmentPlanTemplate> = {
  Management: {
    department: 'Management',
    kpis: [
      { key: 'total_revenue_egp', label: 'Total revenue (EGP)', unit: 'EGP' },
      { key: 'net_profit_margin_pct', label: 'Net profit margin %', unit: '%' },
      { key: 'active_members', label: 'Active members', unit: 'count' },
      { key: 'member_retention_pct', label: 'Member retention %', unit: '%' },
      { key: 'staff_turnover_pct', label: 'Staff turnover %', unit: '%', lowerIsBetter: true },
      { key: 'member_satisfaction_score', label: 'Member satisfaction score', unit: 'score' },
    ],
    budgetLines: [
      { key: 'payroll_all_staff', line: 'Payroll (all staff)' },
      { key: 'rent_and_utilities', line: 'Rent and utilities' },
      { key: 'strategic_projects', line: 'Strategic projects' },
      { key: 'training_and_development', line: 'Training and development' },
      { key: 'other', line: 'Other' },
    ],
  },
  Finance: {
    department: 'Finance',
    kpis: [
      { key: 'revenue_collected_egp', label: 'Revenue collected (EGP)', unit: 'EGP' },
      { key: 'operating_expenses_egp', label: 'Operating expenses (EGP)', unit: 'EGP', lowerIsBetter: true },
      { key: 'net_profit_egp', label: 'Net profit (EGP)', unit: 'EGP' },
      { key: 'overdue_member_payments_egp', label: 'Overdue member payments (EGP)', unit: 'EGP', lowerIsBetter: true },
      { key: 'cost_per_member_egp', label: 'Cost per member (EGP)', unit: 'EGP', lowerIsBetter: true },
      { key: 'budget_variance_pct', label: 'Budget variance %', unit: '%', lowerIsBetter: true },
    ],
    budgetLines: [
      { key: 'finance_team_payroll', line: 'Finance team payroll' },
      { key: 'accounting_software', line: 'Accounting software' },
      { key: 'bank_and_payment_fees', line: 'Bank and payment fees' },
      { key: 'audit_and_professional_fees', line: 'Audit and professional fees' },
      { key: 'other', line: 'Other' },
    ],
  },
  Sales: {
    department: 'Sales',
    kpis: [
      { key: 'new_memberships', label: 'New memberships', unit: 'count' },
      { key: 'renewals', label: 'Renewals', unit: 'count' },
      { key: 'cancellations', label: 'Cancellations', unit: 'count', lowerIsBetter: true },
      { key: 'trial_to_member_conversion_pct', label: 'Trial-to-member conversion %', unit: '%' },
      { key: 'sales_revenue_egp', label: 'Sales revenue (EGP)', unit: 'EGP' },
      { key: 'leads_followed_up', label: 'Leads followed up', unit: 'count' },
    ],
    budgetLines: [
      { key: 'sales_payroll_and_commissions', line: 'Sales payroll and commissions' },
      { key: 'membership_offers_and_discounts', line: 'Membership offers and discounts' },
      { key: 'sales_materials', line: 'Sales materials' },
      { key: 'crm_and_lead_tools', line: 'CRM and lead tools' },
      { key: 'other', line: 'Other' },
    ],
  },
  Fitness: {
    department: 'Fitness',
    kpis: [
      { key: 'pt_sessions_delivered', label: 'PT sessions delivered', unit: 'count' },
      { key: 'pt_revenue_egp', label: 'PT revenue (EGP)', unit: 'EGP' },
      { key: 'trainer_utilisation_pct', label: 'Trainer utilisation %', unit: '%' },
      { key: 'group_classes_run', label: 'Group classes run', unit: 'count' },
      { key: 'average_class_attendance', label: 'Average class attendance', unit: 'count' },
      { key: 'pt_package_renewals', label: 'PT package renewals', unit: 'count' },
    ],
    budgetLines: [
      { key: 'trainer_and_instructor_payroll', line: 'Trainer and instructor payroll' },
      { key: 'new_equipment', line: 'New equipment' },
      { key: 'certifications_and_training', line: 'Certifications and training' },
      { key: 'class_supplies', line: 'Class supplies' },
      { key: 'other', line: 'Other' },
    ],
  },
  Operations: {
    department: 'Operations',
    kpis: [
      { key: 'equipment_downtime_hours', label: 'Equipment downtime (hours)', unit: 'hours', lowerIsBetter: true },
      { key: 'open_repair_tickets', label: 'Open repair tickets', unit: 'count', lowerIsBetter: true },
      { key: 'cleaning_checklist_completion_pct', label: 'Cleaning checklist completion %', unit: '%' },
      { key: 'safety_incidents', label: 'Safety incidents', unit: 'count', lowerIsBetter: true },
      { key: 'supplies_spend_egp', label: 'Supplies spend (EGP)', unit: 'EGP', lowerIsBetter: true },
      { key: 'stock_waste_egp', label: 'Stock waste / expired items (EGP)', unit: 'EGP', lowerIsBetter: true },
    ],
    budgetLines: [
      { key: 'maintenance_and_repairs', line: 'Maintenance and repairs' },
      { key: 'cleaning_supplies', line: 'Cleaning supplies' },
      { key: 'utilities', line: 'Utilities' },
      { key: 'contractors_and_services', line: 'Contractors and services' },
      { key: 'other', line: 'Other' },
    ],
  },
  Experience: {
    department: 'Experience',
    kpis: [
      { key: 'member_satisfaction_score', label: 'Member satisfaction score', unit: 'score' },
      { key: 'net_promoter_score', label: 'Net Promoter Score', unit: 'score' },
      { key: 'complaints_received', label: 'Complaints received', unit: 'count', lowerIsBetter: true },
      { key: 'complaints_resolved_48h_pct', label: 'Complaints resolved in 48h %', unit: '%' },
      { key: 'monthly_check_ins', label: 'Monthly check-ins', unit: 'count' },
      { key: 'member_events_held', label: 'Member events held', unit: 'count' },
    ],
    budgetLines: [
      { key: 'member_events', line: 'Member events' },
      { key: 'amenities', line: 'Amenities (towels, toiletries)' },
      { key: 'member_gifts_and_rewards', line: 'Member gifts and rewards' },
      { key: 'feedback_and_survey_tools', line: 'Feedback and survey tools' },
      { key: 'other', line: 'Other' },
    ],
  },
  Marketing: {
    department: 'Marketing',
    kpis: [
      { key: 'leads_generated', label: 'Leads generated', unit: 'count' },
      { key: 'cost_per_lead_egp', label: 'Cost per lead (EGP)', unit: 'EGP', lowerIsBetter: true },
      { key: 'lead_to_member_conversion_pct', label: 'Lead-to-member conversion %', unit: '%' },
      { key: 'social_media_followers_gained', label: 'Social media followers gained', unit: 'count' },
      { key: 'campaigns_launched', label: 'Campaigns launched', unit: 'count' },
      { key: 'website_and_enquiry_visits', label: 'Website and enquiry visits', unit: 'count' },
    ],
    budgetLines: [
      { key: 'paid_ads', line: 'Paid ads' },
      { key: 'content_photo_design', line: 'Content, photo and design' },
      { key: 'influencers_partnerships', line: 'Influencers and partnerships' },
      { key: 'printing_and_signage', line: 'Printing and signage' },
      { key: 'other', line: 'Other' },
    ],
  },
};

export function createEmptyMonthlyPlan(
  department: MonthlyPlanDepartment,
  cycleMonth: string,
  managerName: string = '',
  managerEmail: string = ''
): InzanMonthlyPlanDoc {
  const template = DEPARTMENT_PLAN_TEMPLATES[department];
  const todayIso = new Date().toISOString();
  return {
    id: `${cycleMonth}_${department}`,
    cycleMonth,
    department,
    managerName,
    managerEmail,
    preparedOn: todayIso.slice(0, 10),
    focusThisMonth: '',
    status: 'draft',
    goals: [
      { index: 1, goal: '', measurement: '', target: '', owner: managerName, status: 'Not Started' },
      { index: 2, goal: '', measurement: '', target: '', owner: managerName, status: 'Not Started' },
      { index: 3, goal: '', measurement: '', target: '', owner: managerName, status: 'Not Started' },
    ],
    kpis: template.kpis.map((k) => ({
      ...k,
      lastMonth: '',
      target: '',
      midMonth: '',
      finalValue: '',
    })),
    actionPlan: [
      {
        id: `act_${department}_1`,
        task: '',
        goalIndex: 1,
        owner: managerName,
        dueDate: '',
        status: 'Pending',
        notes: '',
      },
    ],
    budget: template.budgetLines.map((b) => ({
      key: b.key,
      line: b.line,
      budget: 0,
      actual: 0,
      notes: '',
    })),
    risks: [
      {
        id: `risk_${department}_1`,
        risk: '',
        impact: '',
        mitigation: '',
        helpNeededFrom: 'Management',
      },
    ],
    updatedAt: todayIso,
    reminderCount: 0,
  };
}

/**
 * Parses numeric values cleanly (strips commas, %, EGP, whitespace).
 */
export function parseNumericMetric(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const cleaned = String(raw).replace(/[,%a-zA-Z\s]/g, '').trim();
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

/**
 * Computes % of target achieved for a KPI row using `finalValue` (or `midMonth` fallback).
 * Returns null if target or actual cannot be computed meaningfully.
 */
export function computeKpiAchievementPct(kpi: MonthlyPlanKpi, useMidMonthFallback = true): number | null {
  const target = parseNumericMetric(kpi.target);
  const actualRaw = kpi.finalValue?.trim() ? kpi.finalValue : useMidMonthFallback ? kpi.midMonth : '';
  const actual = parseNumericMetric(actualRaw);
  if (target === null || actual === null) return null;

  if (kpi.lowerIsBetter) {
    if (actual <= 0 && target >= 0) return 100;
    if (target === 0) return actual === 0 ? 100 : 0;
    const rawPct = (target / actual) * 100;
    return Math.round(Math.min(200, Math.max(0, rawPct)));
  }

  if (target <= 0) return null;
  const rawPct = (actual / target) * 100;
  return Math.round(Math.min(200, Math.max(0, rawPct)));
}

export function computeBudgetTotals(budget: MonthlyPlanBudgetLine[]): {
  totalBudget: number;
  totalActual: number;
  totalDifference: number;
  variancePct: number | null;
} {
  let totalBudget = 0;
  let totalActual = 0;
  for (const row of budget) {
    totalBudget += Number(row.budget) || 0;
    totalActual += Number(row.actual) || 0;
  }
  const totalDifference = totalBudget - totalActual;
  const variancePct =
    totalBudget > 0 ? Math.round(((totalActual - totalBudget) / totalBudget) * 1000) / 10 : null;
  return { totalBudget, totalActual, totalDifference, variancePct };
}

export function computePlanCompletionScore(plan: InzanMonthlyPlanDoc): {
  pct: number;
  missingItems: string[];
  isReadyToSubmit: boolean;
} {
  const missingItems: string[] = [];
  let points = 0;
  const maxPoints = 5;

  if (plan.managerName.trim() && plan.focusThisMonth.trim()) {
    points += 1;
  } else {
    missingItems.push('Department manager name & focus this month');
  }

  const filledGoals = plan.goals.filter((g) => g.goal.trim().length > 0);
  if (filledGoals.length >= 1) {
    points += 1;
  } else {
    missingItems.push('At least 1 goal in Top 3 Goals');
  }

  const filledKpiTargets = plan.kpis.filter((k) => String(k.target || '').trim().length > 0);
  if (filledKpiTargets.length >= 3) {
    points += 1;
  } else {
    missingItems.push(`KPI targets (${filledKpiTargets.length}/3 minimum entered)`);
  }

  const filledActions = plan.actionPlan.filter((a) => a.task.trim().length > 0);
  if (filledActions.length >= 1) {
    points += 1;
  } else {
    missingItems.push('At least 1 action plan task');
  }

  const hasBudget = plan.budget.some((b) => Number(b.budget) > 0 || Number(b.actual) > 0);
  const hasRisks = plan.risks.some((r) => r.risk.trim().length > 0);
  if (hasBudget || hasRisks) {
    points += 1;
  } else {
    missingItems.push('Budget lines or Risks & support notes');
  }

  const pct = Math.round((points / maxPoints) * 100);
  const isReadyToSubmit =
    plan.focusThisMonth.trim().length > 0 && filledGoals.length >= 1 && filledKpiTargets.length >= 3;

  return { pct, missingItems, isReadyToSubmit };
}

export interface MonthlyReminderEvalInput {
  today?: Date;
  userDepartment: MonthlyPlanDepartment;
  existingPlan?: InzanMonthlyPlanDoc | null;
  isManagerOrExec: boolean;
}

export interface MonthlyReminderEvalResult {
  shouldPrompt: boolean;
  urgency: 'due' | 'overdue' | 'mid_month' | 'none';
  daysIntoMonth: number;
  message: string;
}

/**
 * Evaluates whether a department manager should see the 1st-of-month Monthly Plan popup / follow-up nudge.
 */
export function shouldPromptMonthlyPlanReminder(
  input: MonthlyReminderEvalInput
): MonthlyReminderEvalResult {
  const today = input.today || new Date();
  const daysIntoMonth = today.getDate();

  if (!input.isManagerOrExec) {
    return {
      shouldPrompt: false,
      urgency: 'none',
      daysIntoMonth,
      message: '',
    };
  }

  const plan = input.existingPlan;
  if (!plan || plan.status === 'draft') {
    const urgency = daysIntoMonth >= 4 ? 'overdue' : 'due';
    const message =
      urgency === 'overdue'
        ? `${input.userDepartment} Monthly Plan is ${daysIntoMonth} days past month start and not yet submitted.`
        : `Start of month (${daysIntoMonth === 1 ? '1st' : `Day ${daysIntoMonth}`}): Please complete and submit your ${input.userDepartment} Monthly Plan.`;
    return {
      shouldPrompt: true,
      urgency,
      daysIntoMonth,
      message,
    };
  }

  if (daysIntoMonth >= 15 && plan.status === 'submitted') {
    const hasMidMonthValues = plan.kpis.some((k) => String(k.midMonth || '').trim().length > 0);
    if (!hasMidMonthValues) {
      return {
        shouldPrompt: true,
        urgency: 'mid_month',
        daysIntoMonth,
        message: `Mid-month check-in due (Day ${daysIntoMonth}): Update mid-month KPI progress for ${input.userDepartment}.`,
      };
    }
  }

  return {
    shouldPrompt: false,
    urgency: 'none',
    daysIntoMonth,
    message: '',
  };
}

export interface DepartmentDigestRow {
  department: MonthlyPlanDepartment;
  status: MonthlyPlanStatus | 'missing';
  managerName: string;
  focusThisMonth: string;
  completionPct: number;
  avgKpiAchievementPct: number | null;
  totalBudget: number;
  totalActual: number;
  budgetDifference: number;
  atRiskKpis: Array<{ label: string; pct: number }>;
  openRisksCount: number;
  reminderCount: number;
}

export interface CeoExecutiveDigest {
  cycleMonth: string;
  totalDepartments: number;
  submittedOrClosedCount: number;
  closedCount: number;
  missingOrDraftCount: number;
  clubTotalBudget: number;
  clubTotalActual: number;
  clubBudgetDifference: number;
  rows: DepartmentDigestRow[];
  consolidatedRisks: Array<{
    department: MonthlyPlanDepartment;
    risk: string;
    impact: string;
    mitigation: string;
    helpNeededFrom: string;
  }>;
  atRiskAlerts: Array<{
    department: MonthlyPlanDepartment;
    kpiLabel: string;
    pct: number;
  }>;
}

/**
 * Consolidates all 7 departments' monthly plans/reports into a single CEO Executive Digest for Fady.
 */
export function buildCeoExecutiveDigest(
  cycleMonth: string,
  plans: InzanMonthlyPlanDoc[]
): CeoExecutiveDigest {
  const byDept = new Map<MonthlyPlanDepartment, InzanMonthlyPlanDoc>();
  for (const p of plans) {
    if (p.cycleMonth === cycleMonth) {
      byDept.set(p.department, p);
    }
  }

  let submittedOrClosedCount = 0;
  let closedCount = 0;
  let clubTotalBudget = 0;
  let clubTotalActual = 0;
  const rows: DepartmentDigestRow[] = [];
  const consolidatedRisks: CeoExecutiveDigest['consolidatedRisks'] = [];
  const atRiskAlerts: CeoExecutiveDigest['atRiskAlerts'] = [];

  for (const dept of MONTHLY_PLAN_DEPARTMENTS) {
    const plan = byDept.get(dept);
    if (!plan) {
      rows.push({
        department: dept,
        status: 'missing',
        managerName: 'Unassigned',
        focusThisMonth: '',
        completionPct: 0,
        avgKpiAchievementPct: null,
        totalBudget: 0,
        totalActual: 0,
        budgetDifference: 0,
        atRiskKpis: [],
        openRisksCount: 0,
        reminderCount: 0,
      });
      continue;
    }

    if (plan.status === 'submitted' || plan.status === 'mid_month_checked' || plan.status === 'closed') {
      submittedOrClosedCount++;
    }
    if (plan.status === 'closed') {
      closedCount++;
    }

    const { pct } = computePlanCompletionScore(plan);
    const budgetTotals = computeBudgetTotals(plan.budget);
    clubTotalBudget += budgetTotals.totalBudget;
    clubTotalActual += budgetTotals.totalActual;

    const kpiPcts: number[] = [];
    const atRiskKpis: Array<{ label: string; pct: number }> = [];
    for (const k of plan.kpis) {
      const kPct = computeKpiAchievementPct(k, true);
      if (kPct !== null) {
        kpiPcts.push(kPct);
        if (kPct < 75) {
          atRiskKpis.push({ label: k.label, pct: kPct });
          atRiskAlerts.push({ department: dept, kpiLabel: k.label, pct: kPct });
        }
      }
    }

    const activeRisks = plan.risks.filter((r) => r.risk.trim().length > 0);
    for (const r of activeRisks) {
      consolidatedRisks.push({
        department: dept,
        risk: r.risk,
        impact: r.impact,
        mitigation: r.mitigation,
        helpNeededFrom: r.helpNeededFrom,
      });
    }

    rows.push({
      department: dept,
      status: plan.status,
      managerName: plan.managerName || 'Manager',
      focusThisMonth: plan.focusThisMonth || '',
      completionPct: pct,
      avgKpiAchievementPct:
        kpiPcts.length > 0 ? Math.round(kpiPcts.reduce((a, b) => a + b, 0) / kpiPcts.length) : null,
      totalBudget: budgetTotals.totalBudget,
      totalActual: budgetTotals.totalActual,
      budgetDifference: budgetTotals.totalDifference,
      atRiskKpis,
      openRisksCount: activeRisks.length,
      reminderCount: plan.reminderCount || 0,
    });
  }

  return {
    cycleMonth,
    totalDepartments: MONTHLY_PLAN_DEPARTMENTS.length,
    submittedOrClosedCount,
    closedCount,
    missingOrDraftCount: MONTHLY_PLAN_DEPARTMENTS.length - submittedOrClosedCount,
    clubTotalBudget,
    clubTotalActual,
    clubBudgetDifference: clubTotalBudget - clubTotalActual,
    rows,
    consolidatedRisks,
    atRiskAlerts,
  };
}

/**
 * Resolves a CRM User profile (`department`, `jobTitle`, `role`) to one of the 7 Inzan Monthly Plan departments.
 */
export function resolveUserMonthlyDepartment(user?: {
  department?: string;
  jobTitle?: string;
  role?: string;
} | null): MonthlyPlanDepartment {
  const combined = `${user?.department || ''} ${user?.jobTitle || ''} ${user?.role || ''}`.toLowerCase();
  if (combined.includes('finance') || combined.includes('account')) return 'Finance';
  if (combined.includes('sales') || combined.includes('relationship manager')) return 'Sales';
  if (combined.includes('market') || combined.includes('content') || combined.includes('graphic')) return 'Marketing';
  if (combined.includes('experience') || combined.includes('front desk') || combined.includes('reception') || combined.includes('rep')) {
    return 'Experience';
  }
  if (
    combined.includes('fitness') ||
    combined.includes('trainer') ||
    combined.includes('coach') ||
    combined.includes('nutrition') ||
    combined.includes('zone head') ||
    combined.includes('sgf')
  ) {
    return 'Fitness';
  }
  if (
    combined.includes('exec') ||
    combined.includes('ceo') ||
    combined.includes('general manager') ||
    combined.includes('super_admin')
  ) {
    return 'Management';
  }
  if (combined.includes('operat') || combined.includes('maint') || combined.includes('housekeep') || combined.includes('kitchen') || combined.includes('floor manager')) {
    return 'Operations';
  }
  return 'Management';
}
