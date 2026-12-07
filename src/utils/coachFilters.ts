import { Coach } from '../types';

const NON_COACH_ROLE_REGEX =
  /\b(sales|salesman|sales\s*rep|sales\s*manager|operation|operations|reception|receptionist|front\s*desk|accountant|accountants|finance|management|ceo|gm|general\s*manager|marketing|marketer|hr|human\s*resources|housekeeping|cleaner|security|maintenance|kitchen|nutrition|nutritionist|dietitian)\b/i;

const PLACEHOLDER_COACH_NAME_REGEX =
  /^(inzan\s*athletics|black[\s-]*list|transfer|admin|system|test|walk[\s-]*in)$/i;

/**
 * Determines whether a raw `coaches` record represents an actual fitness coach/trainer
 * rather than Sales, Reception/Operation, Management, Accountants, Marketing, Nutrition,
 * placeholders, or numeric-only import artifacts.
 *
 * Multi-tenant safe: manual CRM coaches or Strike Boxing coaches without `department`
 * pass through unless their name/role explicitly indicates non-coach staff or garbage.
 */
export function isActualCoachRecord(coach: (Partial<Coach> & Record<string, any>) | null | undefined): boolean {
  if (!coach) return false;
  const cleanName = String(coach.name || '').trim();
  if (!cleanName) return false;
  if (/^\d+$/.test(cleanName)) return false;
  if (PLACEHOLDER_COACH_NAME_REGEX.test(cleanName)) return false;

  const dept = String(coach.department || '').trim();
  const roleText = `${coach.specialty || ''} ${coach.jobTitle || ''} ${coach.position || ''}`.trim();

  if (dept && NON_COACH_ROLE_REGEX.test(dept)) return false;
  if (roleText && NON_COACH_ROLE_REGEX.test(roleText)) return false;

  return true;
}

/**
 * Resolves the boolean `active` flag from either explicit `coach.active`
 * or string `coach.status` (`Active`/`Working` -> true, `Inactive`/`Suspend` -> false).
 */
export function resolveCoachActiveStatus(coach: (Partial<Coach> & Record<string, any>) | null | undefined): boolean {
  if (!coach) return false;
  if (typeof coach.active === 'boolean') return coach.active;
  if (typeof coach.active === 'number') return coach.active === 1;
  if (typeof coach.status === 'string' && coach.status.trim()) {
    const s = coach.status.trim().toLowerCase();
    return s === 'active' || s === 'working' || s === 'enabled';
  }
  return true;
}

/**
 * Normalizes a `coaches` record so UI components and dropdowns can rely on `active`
 * and `isFitnessManager` consistently across CRM-created and RedGITS-synced docs.
 */
export function normalizeCoachRecord<T extends Partial<Coach> & Record<string, any>>(raw: T): T & Coach {
  const roleText = `${raw.department || ''} ${raw.specialty || ''} ${raw.jobTitle || ''} ${raw.position || ''}`;
  const isFitnessManager = Boolean(raw.isFitnessManager || /fitness\s*manager/i.test(roleText));
  const active = resolveCoachActiveStatus(raw);
  return {
    ...raw,
    active,
    isFitnessManager,
  } as T & Coach;
}

/**
 * Sync-time filter for RedGITS `/admin/staff/show` rows (`[code, name, mobile, ..., dept, pos, ...]`).
 */
export function isCoachStaffRow(cleanStaffName: string, dept: string, pos: string): boolean {
  return isActualCoachRecord({
    name: cleanStaffName,
    department: dept,
    specialty: pos,
  });
}
