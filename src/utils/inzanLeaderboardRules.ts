import type { Coach, User } from '../types';

const SALES_JOB_TITLES = new Set([
  'Sales Manager',
  'Assistant Sales Manager',
  'Client Relationship Manager',
]);

const NON_SALES_EXCLUDED_TITLES = new Set([
  'Chairman',
  'CEO',
  'Executive Assistant / Business Development',
  'General Manager',
  'Marketing Director',
  'Finance Director',
  'HR Director',
  'Operations Manager',
  'Floor Manager I',
  'Floor Manager II',
  'Maintenance',
  'Male Housekeeping',
  'Female Housekeeping',
  'Housekeeping',
  'Kitchen',
  'Marketing Manager',
  'Content Creator',
  'Graphic Designer',
  'Experience Manager',
  'Front Desk',
  'Fitness Manager',
  'Assistant Fitness Manager',
  'Studio Manager',
  'Nutritionist',
  'SGF Academy Owner',
  'Zone Head',
  'Full-Time Trainer',
  'Part-Time Trainer',
  'Group Class Instructor',
  'Financial Manager',
  'Accountant',
  'Legal Counsel',
]);

const FITNESS_JOB_TITLES = new Set([
  'Fitness Manager',
  'Assistant Fitness Manager',
  'Studio Manager',
  'Zone Head',
  'Full-Time Trainer',
  'Part-Time Trainer',
  'Group Class Instructor',
  'Nutritionist',
  'SGF Academy Owner',
]);

function isInactiveOrArchivedUser(user: Partial<User> & Record<string, any>): boolean {
  if (!user) return true;
  if (user.role === 'client') return true;
  if (user.active === false) return true;
  if (user.disabled === true || user.isArchived === true || user.deleted_at) return true;
  if (String(user.status || '').toLowerCase() === 'nonworking') return true;
  return false;
}

/**
 * Strictly scopes the Sales Leaderboard on INZAN to active Sales department personnel.
 * Fixes the bug where non-sales admins, front desk, or test accounts appeared on the
 * Sales Leaderboard simply because they recorded a transaction in the CRM.
 */
export function isEligibleSalesLeaderboardUser(
  user: (Partial<User> & Record<string, any>) | null | undefined
): boolean {
  if (!user || isInactiveOrArchivedUser(user)) return false;

  // Explicit opt-out always wins
  if (user.excludeFromSalesLeaderboard === true) return false;
  // Explicit Sales Leaderboard opt-in
  if (user.includeInSalesLeaderboard === true) return true;

  const dept = String(user.department || '').trim();
  const title = String(user.jobTitle || '').trim();
  const roleStr = String(user.role || '').trim().toLowerCase();

  // Never allow Executive / Operations / Experience / Fitness / Finance / Marketing titles unless explicitly opted in above
  if (title && NON_SALES_EXCLUDED_TITLES.has(title)) return false;
  if (dept && dept !== 'Sales') return false;

  // Strictly match Sales department or explicit Sales titles / legacy sales roles
  if (dept === 'Sales') return true;
  if (SALES_JOB_TITLES.has(title)) return true;
  if (roleStr === 'sales_rep' || roleStr === 'sales' || roleStr === 'sales_manager') return true;

  // Anyone else (Executive, Operations, Front Desk, Finance, Marketing, Fitness, Super Admin, unassigned reps) is excluded
  return false;
}

/**
 * Strictly scopes the Fitness Leaderboard to active Trainers, Instructors, and Zone Heads.
 */
export function isEligibleFitnessLeaderboardUser(
  user: (Partial<User> & Record<string, any>) | null | undefined
): boolean {
  if (!user || isInactiveOrArchivedUser(user)) return false;
  const dept = String(user.department || '').trim();
  const title = String(user.jobTitle || '').trim();
  const roleStr = String(user.role || '').trim().toLowerCase();

  if (dept === 'Fitness') return true;
  if (FITNESS_JOB_TITLES.has(title)) return true;
  if (roleStr === 'coach' || roleStr === 'trainer' || roleStr === 'fitness_manager' || roleStr === 'studio_manager') {
    return true;
  }
  return false;
}

export function isEligibleCoachRecord(coach: Partial<Coach> | null | undefined): boolean {
  if (!coach) return false;
  return coach.active !== false;
}

export function isGhostOrUnassignedTeamMember(
  user: (Partial<User> & Record<string, any>) | null | undefined
): boolean {
  if (!user || user.role === 'client') return false;
  const hasDept = Boolean(String(user.department || '').trim());
  const hasTitle = Boolean(String(user.jobTitle || '').trim());
  const isPlatformArchitect = String(user.email || '').trim().toLowerCase() === 'michaelmitry13@gmail.com';
  if (isPlatformArchitect) return false;
  return !hasDept || !hasTitle;
}
