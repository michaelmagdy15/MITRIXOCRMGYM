/**
 * Pure business logic helpers for Inzan Athletics Coach KPIs, Commission Step-Downs,
 * Future-Only Freeze Validation, and Management-Only Feedback Privacy.
 */

export type CoachPositionTier =
  | 'Junior Trainer'
  | 'Full-Time Trainer'
  | 'Senior Trainer'
  | 'Zone Head'
  | 'Part-Time Trainer';

export const COACH_POSITION_MIN_ATHLETES: Record<CoachPositionTier, number> = {
  'Part-Time Trainer': 4,
  'Junior Trainer': 6,
  'Full-Time Trainer': 8,
  'Senior Trainer': 10,
  'Zone Head': 12,
};

export interface CoachMinAthleteKpiInput {
  minAthletes: number;
  activeAthletesCount: number;
  consecutiveLowMonths: number;
  baseCommissionPct: number;
  penaltyStepPct?: number;
  isLowSeason: boolean;
}

export type CoachMinAthleteKpiStatus =
  | 'low_season_exempt'
  | 'healthy'
  | 'month1_grace'
  | 'month2_warning'
  | 'month3_penalty';

export interface CoachMinAthleteKpiResult {
  status: CoachMinAthleteKpiStatus;
  effectiveCommissionPct: number;
  penaltyAppliedPct: number;
  meetsMinimum: boolean;
  label: string;
  message: string;
}

/**
 * Evaluates a coach's active athlete count against their position minimum:
 * - Summer / Low-Season overrides any penalty and restores base commission.
 * - Month 1 at/below minimum -> grace period.
 * - Month 2 at/below minimum -> formal warning before commission step-down.
 * - Month 3+ at/below minimum -> commission decreases automatically by penaltyStepPct (default 5%).
 */
export function evaluateCoachMinAthleteKpi(input: CoachMinAthleteKpiInput): CoachMinAthleteKpiResult {
  const minAthletes = Math.max(0, Number(input.minAthletes) || 0);
  const activeAthletesCount = Math.max(0, Number(input.activeAthletesCount) || 0);
  const consecutiveLowMonths = Math.max(0, Math.floor(Number(input.consecutiveLowMonths) || 0));
  const baseCommissionPct = Math.max(0, Number(input.baseCommissionPct) || 0);
  const penaltyStepPct = Math.max(0, input.penaltyStepPct !== undefined ? Number(input.penaltyStepPct) || 0 : 5);

  if (input.isLowSeason) {
    return {
      status: 'low_season_exempt',
      effectiveCommissionPct: baseCommissionPct,
      penaltyAppliedPct: 0,
      meetsMinimum: true,
      label: 'Summer Exempt',
      message: 'Low-season exemption active: minimum athlete commission penalty is paused.',
    };
  }

  // Strictly above minimum (or no minimum configured) is healthy
  if (minAthletes <= 0 || activeAthletesCount > minAthletes) {
    return {
      status: 'healthy',
      effectiveCommissionPct: baseCommissionPct,
      penaltyAppliedPct: 0,
      meetsMinimum: true,
      label: 'Healthy',
      message:
        minAthletes <= 0
          ? 'No minimum athlete threshold configured.'
          : `Exceeds minimum threshold (${activeAthletesCount} / >${minAthletes} active athletes).`,
    };
  }

  if (consecutiveLowMonths <= 1) {
    return {
      status: 'month1_grace',
      effectiveCommissionPct: baseCommissionPct,
      penaltyAppliedPct: 0,
      meetsMinimum: false,
      label: 'Month 1 Grace',
      message: `At/below minimum (${activeAthletesCount}/${minAthletes}). Month 1 grace period — no commission change.`,
    };
  }

  if (consecutiveLowMonths === 2) {
    return {
      status: 'month2_warning',
      effectiveCommissionPct: baseCommissionPct,
      penaltyAppliedPct: 0,
      meetsMinimum: false,
      label: 'Month 2 Warning',
      message: `Warning (Month 2 at ${activeAthletesCount}/${minAthletes}): staying at/below minimum next month reduces commission by ${penaltyStepPct}%.`,
    };
  }

  const effectiveCommissionPct = Math.max(0, baseCommissionPct - penaltyStepPct);
  return {
    status: 'month3_penalty',
    effectiveCommissionPct,
    penaltyAppliedPct: penaltyStepPct,
    meetsMinimum: false,
    label: `Month 3 (-${penaltyStepPct}% Active)`,
    message: `Month ${consecutiveLowMonths} at/below minimum (${activeAthletesCount}/${minAthletes}): commission automatically reduced by ${penaltyStepPct}% (${baseCommissionPct}% → ${effectiveCommissionPct}%).`,
  };
}

function formatLocalYmd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Ensures membership/PT freeze requests can only start today or in the future (blocks retroactive backdating).
 */
export function validateFutureFreezeStartDate(
  startDateStr: string,
  today: Date = new Date()
): { valid: boolean; reason?: string } {
  const clean = String(startDateStr || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    return { valid: false, reason: 'Please select a valid freeze start date (YYYY-MM-DD).' };
  }
  const [yStr, mStr, dStr] = clean.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  const parsed = new Date(y, m - 1, d);
  if (parsed.getFullYear() !== y || parsed.getMonth() !== m - 1 || parsed.getDate() !== d) {
    return { valid: false, reason: 'Please select a valid calendar date for the freeze.' };
  }
  const todayYmd = formatLocalYmd(today);
  if (clean < todayYmd) {
    return {
      valid: false,
      reason: `Freeze start date (${clean}) cannot be in the past. Only today (${todayYmd}) or future dates are allowed.`,
    };
  }
  return { valid: true };
}

const MANAGEMENT_FEEDBACK_ROLES = new Set([
  'admin',
  'crm_admin',
  'super_admin',
  'manager',
  'fitness_manager',
  'studio_manager',
]);

/**
 * Strips confidential member written comments when viewed by a regular coach/trainer.
 * Management roles (admin, crm_admin, super_admin, manager, fitness_manager, studio_manager) see full feedback.
 */
export function sanitizeFeedbackForRole<T extends { rating?: number; comment?: string; feedback?: string }>(
  record: T,
  role?: string
): T {
  const cleanRole = String(role || '').trim().toLowerCase();
  if (MANAGEMENT_FEEDBACK_ROLES.has(cleanRole)) {
    return record;
  }
  return {
    ...record,
    comment: undefined,
    feedback: undefined,
  };
}
