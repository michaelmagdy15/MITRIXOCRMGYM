import type { StaffMember } from './types';

export type InzanDepartment =
  | 'Executive'
  | 'Operations'
  | 'Marketing'
  | 'Experience'
  | 'Fitness'
  | 'Finance'
  | 'Sales'
  | 'Legal';

export type InzanJobTitle =
  | 'CEO'
  | 'General Manager'
  | 'Operations Manager'
  | 'Floor Manager I'
  | 'Floor Manager II'
  | 'Maintenance'
  | 'Male Housekeeping'
  | 'Female Housekeeping'
  | 'Housekeeping'
  | 'Kitchen'
  | 'Marketing Manager'
  | 'Content Creator'
  | 'Graphic Designer'
  | 'Experience Manager'
  | 'Front Desk'
  | 'Fitness Manager'
  | 'Studio Manager'
  | 'Nutritionist'
  | 'SGF Academy Owner'
  | 'Zone Head'
  | 'Full-Time Trainer'
  | 'Part-Time Trainer'
  | 'Financial Manager'
  | 'Accountant'
  | 'Sales Manager'
  | 'Assistant Sales Manager'
  | 'Client Relationship Manager'
  | 'Legal Counsel';

export type RoleLevel = 'executive' | 'manager' | 'staff';

export const INZAN_DEPARTMENTS: InzanDepartment[] = [
  'Executive',
  'Operations',
  'Marketing',
  'Experience',
  'Fitness',
  'Finance',
  'Sales',
  'Legal',
];

export const INZAN_JOB_TITLES: Record<InzanDepartment, InzanJobTitle[]> = {
  Executive: ['CEO', 'General Manager'],
  Operations: [
    'Operations Manager',
    'Floor Manager I',
    'Floor Manager II',
    'Maintenance',
    'Male Housekeeping',
    'Female Housekeeping',
    'Housekeeping',
    'Kitchen',
  ],
  Marketing: ['Marketing Manager', 'Content Creator', 'Graphic Designer'],
  Experience: ['Experience Manager', 'Front Desk'],
  Fitness: [
    'Fitness Manager',
    'Studio Manager',
    'Nutritionist',
    'SGF Academy Owner',
    'Zone Head',
    'Full-Time Trainer',
    'Part-Time Trainer',
  ],
  Finance: ['Financial Manager', 'Accountant'],
  Sales: ['Sales Manager', 'Assistant Sales Manager', 'Client Relationship Manager'],
  Legal: ['Legal Counsel'],
};

export const INZAN_SUPERVISOR_TITLES: Record<InzanJobTitle, InzanJobTitle | null> = {
  CEO: null,
  'General Manager': 'CEO',
  'Operations Manager': 'General Manager',
  'Floor Manager I': 'Operations Manager',
  'Floor Manager II': 'Operations Manager',
  Maintenance: 'Operations Manager',
  'Male Housekeeping': 'Floor Manager I',
  'Female Housekeeping': 'Floor Manager II',
  Housekeeping: 'Operations Manager',
  Kitchen: 'Operations Manager',
  'Marketing Manager': 'General Manager',
  'Content Creator': 'Marketing Manager',
  'Graphic Designer': 'Marketing Manager',
  'Experience Manager': 'General Manager',
  'Front Desk': 'Experience Manager',
  'Fitness Manager': 'General Manager',
  'Studio Manager': 'Fitness Manager',
  Nutritionist: 'Fitness Manager',
  'SGF Academy Owner': 'General Manager',
  'Zone Head': 'Fitness Manager',
  'Full-Time Trainer': 'Zone Head',
  'Part-Time Trainer': 'Zone Head',
  'Financial Manager': 'General Manager',
  Accountant: 'Financial Manager',
  'Sales Manager': 'General Manager',
  'Assistant Sales Manager': 'Sales Manager',
  'Client Relationship Manager': 'Assistant Sales Manager',
  'Legal Counsel': 'CEO',
};

export const DEPARTMENT_META: Record<
  InzanDepartment,
  { code: string; accent: string; badgeClass: string; summary: string }
> = {
  Executive: {
    code: 'EXEC',
    accent: '#a855f7',
    badgeClass: 'bg-purple-500/15 text-purple-600 dark:text-purple-300 border-purple-500/30',
    summary: 'Strategic governance, quarterly plans, final sign-offs & cross-department alignment',
  },
  Operations: {
    code: 'OPS',
    accent: '#3b82f6',
    badgeClass: 'bg-blue-500/15 text-blue-600 dark:text-blue-300 border-blue-500/30',
    summary: 'Facility readiness, maintenance SLAs, floor management, housekeeping & kitchen SOPs',
  },
  Marketing: {
    code: 'MKT',
    accent: '#ec4899',
    badgeClass: 'bg-pink-500/15 text-pink-600 dark:text-pink-300 border-pink-500/30',
    summary: 'Campaigns, social media production calendar, creative assets & brand guidelines',
  },
  Experience: {
    code: 'EXP',
    accent: '#14b8a6',
    badgeClass: 'bg-teal-500/15 text-teal-600 dark:text-teal-300 border-teal-500/30',
    summary: 'Front desk standards, event/space bookings, hospitality & member journey reviews',
  },
  Fitness: {
    code: 'FIT',
    accent: '#22c55e',
    badgeClass: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/30',
    summary: 'Coaching standards, zone heads, nutrition protocols, SGF Academy & class programming',
  },
  Finance: {
    code: 'FIN',
    accent: '#f59e0b',
    badgeClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
    summary: 'Budgets, procurement approvals, vendor reconciliation & monthly P&L reports',
  },
  Sales: {
    code: 'SLS',
    accent: '#f97316',
    badgeClass: 'bg-orange-500/15 text-orange-600 dark:text-orange-300 border-orange-500/30',
    summary: 'Pipeline playbooks, corporate partnerships, CRM scripts & monthly revenue targets',
  },
  Legal: {
    code: 'LGL',
    accent: '#d4a95b',
    badgeClass: 'bg-amber-500/10 text-amber-700 dark:text-amber-200 border-amber-500/25',
    summary: 'Contracts, vendor agreements, terms & conditions, shoot permits & legal governance',
  },
};

export function getDepartmentForJobTitle(title: InzanJobTitle): InzanDepartment {
  for (const [dept, titles] of Object.entries(INZAN_JOB_TITLES)) {
    if ((titles as InzanJobTitle[]).includes(title)) {
      return dept as InzanDepartment;
    }
  }
  return 'Operations';
}

export function getRoleLevelForJobTitle(title: InzanJobTitle): RoleLevel {
  switch (title) {
    case 'CEO':
    case 'General Manager':
      return 'executive';
    case 'SGF Academy Owner':
    case 'Operations Manager':
    case 'Floor Manager I':
    case 'Floor Manager II':
    case 'Marketing Manager':
    case 'Experience Manager':
    case 'Fitness Manager':
    case 'Studio Manager':
    case 'Zone Head':
    case 'Financial Manager':
    case 'Sales Manager':
    case 'Assistant Sales Manager':
    case 'Legal Counsel':
      return 'manager';
    default:
      return 'staff';
  }
}

export function getSupervisorTitle(title: InzanJobTitle): InzanJobTitle | null {
  return INZAN_SUPERVISOR_TITLES[title] ?? 'General Manager';
}

/**
 * Returns the ordered supervisor job-title chain starting from the direct supervisor up to CEO.
 */
export function getSupervisorChain(title: InzanJobTitle): InzanJobTitle[] {
  const chain: InzanJobTitle[] = [];
  const visited = new Set<InzanJobTitle>([title]);
  let current: InzanJobTitle | null = INZAN_SUPERVISOR_TITLES[title] ?? null;
  while (current && !visited.has(current)) {
    chain.push(current);
    visited.add(current);
    current = INZAN_SUPERVISOR_TITLES[current] ?? null;
  }
  return chain;
}

/**
 * Resolves the highest-priority active supervisor StaffMember along the 7-department reporting chain.
 * If an intermediate role is vacant, continues walking up to General Manager / CEO.
 */
export function findSupervisorStaff(
  staff: Pick<StaffMember, 'id' | 'jobTitle'>,
  allStaff: StaffMember[],
  skipLevels = 0
): StaffMember | null {
  const chain = getSupervisorChain(staff.jobTitle);
  const candidates: StaffMember[] = [];
  for (const supTitle of chain) {
    const match = allStaff.find((s) => s.active && s.id !== staff.id && s.jobTitle === supTitle);
    if (match) {
      candidates.push(match);
    }
  }
  if (candidates.length > skipLevels) {
    return candidates[skipLevels] ?? null;
  }
  if (candidates.length > 0) {
    return candidates[candidates.length - 1] ?? null;
  }
  // Final fallback to any active executive
  const fallbackExec = allStaff.find(
    (s) => s.active && s.id !== staff.id && (s.jobTitle === 'General Manager' || s.jobTitle === 'CEO')
  );
  return fallbackExec ?? null;
}
