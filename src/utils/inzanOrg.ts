import { InzanDepartment, InzanJobTitle, User, UserRole } from '../types';

export const INZAN_DEPARTMENTS: InzanDepartment[] = [
  'Executive',
  'Operations',
  'Marketing',
  'Experience',
  'Fitness',
  'Finance',
  'Sales',
  'Legal'
];

export const INZAN_JOB_TITLES: Record<InzanDepartment, InzanJobTitle[]> = {
  Executive: ['Chairman', 'CEO', 'Executive Assistant / Business Development', 'General Manager', 'Marketing Director', 'Finance Director', 'HR Director'],
  Operations: [
    'Operations Manager',
    'Floor Manager I',
    'Floor Manager II',
    'Maintenance',
    'Male Housekeeping',
    'Female Housekeeping',
    'Housekeeping',
    'Kitchen'
  ],
  Marketing: [
    'Marketing Manager',
    'Content Creator',
    'Graphic Designer'
  ],
  Experience: [
    'Experience Manager',
    'Front Desk'
  ],
  Fitness: [
    'Fitness Manager',
    'Assistant Fitness Manager',
    'Studio Manager',
    'Nutritionist',
    'SGF Academy Owner',
    'Zone Head',
    'Full-Time Trainer',
    'Part-Time Trainer',
    'Group Class Instructor'
  ],
  Finance: [
    'Financial Manager',
    'Accountant'
  ],
  Sales: [
    'Sales Manager',
    'Assistant Sales Manager',
    'Client Relationship Manager'
  ],
  Legal: [
    'Legal Counsel'
  ]
};

// Maps reporting chain based on the INZAN Organizational Structure
export const INZAN_SUPERVISOR_TITLES: Record<InzanJobTitle, InzanJobTitle | null> = {
  'Chairman': null,
  'CEO': 'Chairman',
  'Executive Assistant / Business Development': 'CEO',
  'General Manager': 'CEO',
  'Marketing Director': 'CEO',
  'Finance Director': 'CEO',
  'HR Director': 'CEO',
  'Operations Manager': 'General Manager',
  'Floor Manager I': 'Operations Manager',
  'Floor Manager II': 'Operations Manager',
  'Maintenance': 'Operations Manager',
  'Male Housekeeping': 'Floor Manager I',
  'Female Housekeeping': 'Floor Manager II',
  'Housekeeping': 'Operations Manager',
  'Kitchen': 'Operations Manager',
  'Marketing Manager': 'Marketing Director',
  'Content Creator': 'Marketing Manager',
  'Graphic Designer': 'Marketing Manager',
  'Experience Manager': 'General Manager',
  'Front Desk': 'Experience Manager',
  'Fitness Manager': 'General Manager',
  'Assistant Fitness Manager': 'Fitness Manager',
  'Studio Manager': 'Fitness Manager',
  'Nutritionist': 'Fitness Manager',
  'SGF Academy Owner': 'General Manager',
  'Zone Head': 'Assistant Fitness Manager',
  'Full-Time Trainer': 'Zone Head',
  'Part-Time Trainer': 'Zone Head',
  'Group Class Instructor': 'Studio Manager',
  'Financial Manager': 'Finance Director',
  'Accountant': 'Financial Manager',
  'Sales Manager': 'General Manager',
  'Assistant Sales Manager': 'Sales Manager',
  'Client Relationship Manager': 'Assistant Sales Manager',
  'Legal Counsel': 'CEO'
};

export type InzanManagementTier =
  | 'executive'
  | 'upper_management'
  | 'middle_management'
  | 'lower_management'
  | 'team'
  | 'housekeeping';

export function getManagementTierForJobTitle(title?: InzanJobTitle | string): InzanManagementTier {
  const clean = String(title || '').trim();
  switch (clean) {
    case 'Chairman':
    case 'CEO':
    case 'Executive Assistant / Business Development':
    case 'Marketing Director':
    case 'Finance Director':
    case 'HR Director':
    case 'Legal Counsel':
      return 'executive';
    case 'General Manager':
      return 'upper_management';
    case 'Operations Manager':
    case 'Marketing Manager':
    case 'Experience Manager':
    case 'Fitness Manager':
    case 'Financial Manager':
    case 'Sales Manager':
    case 'SGF Academy Owner':
      return 'middle_management';
    case 'Floor Manager I':
    case 'Floor Manager II':
    case 'Assistant Fitness Manager':
    case 'Studio Manager':
    case 'Assistant Sales Manager':
    case 'Zone Head':
      return 'lower_management';
    case 'Male Housekeeping':
    case 'Female Housekeeping':
    case 'Housekeeping':
      return 'housekeeping';
    default:
      return 'team';
  }
}

export function isPlatformDeveloper(user?: Pick<Partial<User>, 'email' | 'role'> | null): boolean {
  if (!user) return false;
  const email = String(user.email || '').trim().toLowerCase();
  return email === 'michaelmitry13@gmail.com' || user.role === 'super_admin';
}

export function canViewExecutivePayroll(user?: Pick<User, 'email' | 'role' | 'jobTitle'> | null): boolean {
  if (!user) return false;
  if (isPlatformDeveloper(user)) return true;
  const title = String(user.jobTitle || '').trim();
  return (
    title === 'Chairman' ||
    title === 'CEO' ||
    title === 'Finance Director' ||
    title === 'HR Director'
  );
}

export interface ScopedManagementHubCapabilities {
  hasAnyAccess: boolean;
  canAccessFeatureAdminHub: boolean;
  canAddTrainers: boolean;
  canAddInstructors: boolean;
  canAddSalesTeam: boolean;
  canAddOperationsTeam: boolean;
  canAddExperienceTeam: boolean;
  canAddMarketingTeam: boolean;
  canAddFinanceTeam: boolean;
  canAddAnyStaff: boolean;
  canManagePackages: boolean;
  canManageClasses: boolean;
  canConfigureApprovals: boolean;
  scopedDepartments: InzanDepartment[];
  tier: InzanManagementTier;
}

/**
 * Returns strict role-scoped Management Hub & Schedules action capabilities.
 * - Platform Developer (Michael): everything + Feature Admin Hub
 * - Executive (Chairman / CEO / Directors / Exec Assistant) & GM: full operational hub (no Feature Admin Hub)
 * - Sales Manager: add Sales team members & view sales resources
 * - Operations Manager: add Operations / Housekeeping / Maintenance / Kitchen staff
 * - Experience Manager: add Front Desk staff
 * - Marketing Manager: add Content Creator / Graphic Designer staff
 * - Financial Manager: add Accountants
 * - Fitness Manager (Middle Mgmt): add Trainers + Instructors
 * - Assistant Fitness Manager (Lower Mgmt): add Trainers only
 * - Studio Manager (Lower Mgmt): add Instructors only + manage classes
 */
export function getScopedManagementHubCapabilities(
  user?: (Partial<User> & { isFitnessManager?: boolean }) | null
): ScopedManagementHubCapabilities {
  if (!user || user.role === 'client') {
    return {
      hasAnyAccess: false,
      canAccessFeatureAdminHub: false,
      canAddTrainers: false,
      canAddInstructors: false,
      canAddSalesTeam: false,
      canAddOperationsTeam: false,
      canAddExperienceTeam: false,
      canAddMarketingTeam: false,
      canAddFinanceTeam: false,
      canAddAnyStaff: false,
      canManagePackages: false,
      canManageClasses: false,
      canConfigureApprovals: false,
      scopedDepartments: [],
      tier: 'team',
    };
  }

  const dev = isPlatformDeveloper(user);
  const title = String(user.jobTitle || '').trim();
  const titleLower = title.toLowerCase();
  const roleLower = String(user.role || '').trim().toLowerCase();
  const tier = getManagementTierForJobTitle(user.jobTitle);

  const isSpecificDeptManager =
    titleLower.includes('sales') ||
    titleLower.includes('fitness') ||
    titleLower.includes('studio') ||
    titleLower.includes('operations') ||
    titleLower.includes('experience') ||
    titleLower.includes('marketing manager') ||
    titleLower.includes('financial manager');

  const isExecOrGm =
    dev ||
    roleLower === 'crm_admin' ||
    roleLower === 'admin' ||
    title === 'Chairman' ||
    title === 'CEO' ||
    title === 'Executive Assistant / Business Development' ||
    title === 'General Manager' ||
    titleLower.includes('chief executive') ||
    title === 'Marketing Director' ||
    title === 'Finance Director' ||
    title === 'HR Director' ||
    (roleLower === 'manager' && !isSpecificDeptManager);

  const isAssistantFitnessMgr = titleLower.includes('assistant fitness manager');
  const isFitnessMgr =
    !isAssistantFitnessMgr &&
    (roleLower === 'fitness_manager' || user.isFitnessManager === true || titleLower === 'fitness manager');
  const isStudioMgr = roleLower === 'studio_manager' || titleLower.includes('studio manager');
  const isSalesMgr = titleLower.includes('sales manager') || roleLower === 'sales_manager';
  const isOperationsMgr = titleLower.includes('operations manager');
  const isExperienceMgr = titleLower.includes('experience manager');
  const isMarketingMgr = titleLower.includes('marketing manager');
  const isFinanceMgr = titleLower.includes('financial manager');

  const canAddTrainers = isExecOrGm || isFitnessMgr || isAssistantFitnessMgr;
  const canAddInstructors = isExecOrGm || isFitnessMgr || isStudioMgr;
  const canAddSalesTeam = isExecOrGm || isSalesMgr;
  const canAddOperationsTeam = isExecOrGm || isOperationsMgr;
  const canAddExperienceTeam = isExecOrGm || isExperienceMgr;
  const canAddMarketingTeam = isExecOrGm || isMarketingMgr;
  const canAddFinanceTeam = isExecOrGm || isFinanceMgr;
  const canAddAnyStaff = isExecOrGm;
  const canManagePackages = isExecOrGm;
  const canManageClasses = isExecOrGm || isFitnessMgr || isStudioMgr;
  const canConfigureApprovals =
    dev || title === 'Chairman' || title === 'CEO' || title === 'General Manager' || roleLower === 'crm_admin' || roleLower === 'admin';

  const scopedDepartments: InzanDepartment[] = isExecOrGm
    ? [...INZAN_DEPARTMENTS]
    : Array.from(
        new Set<InzanDepartment>([
          ...(isFitnessMgr || isAssistantFitnessMgr || isStudioMgr ? (['Fitness'] as InzanDepartment[]) : []),
          ...(isSalesMgr ? (['Sales'] as InzanDepartment[]) : []),
          ...(isOperationsMgr ? (['Operations'] as InzanDepartment[]) : []),
          ...(isExperienceMgr ? (['Experience'] as InzanDepartment[]) : []),
          ...(isMarketingMgr ? (['Marketing'] as InzanDepartment[]) : []),
          ...(isFinanceMgr ? (['Finance'] as InzanDepartment[]) : []),
        ])
      );

  const hasAnyAccess =
    dev ||
    canAddTrainers ||
    canAddInstructors ||
    canAddSalesTeam ||
    canAddOperationsTeam ||
    canAddExperienceTeam ||
    canAddMarketingTeam ||
    canAddFinanceTeam ||
    canAddAnyStaff ||
    canManagePackages ||
    canConfigureApprovals;

  return {
    hasAnyAccess,
    canAccessFeatureAdminHub: dev,
    canAddTrainers,
    canAddInstructors,
    canAddSalesTeam,
    canAddOperationsTeam,
    canAddExperienceTeam,
    canAddMarketingTeam,
    canAddFinanceTeam,
    canAddAnyStaff,
    canManagePackages,
    canManageClasses,
    canConfigureApprovals,
    scopedDepartments,
    tier: dev ? 'executive' : tier,
  };
}

// Maps INZAN Job Title to base system UserRole
export const getSystemRoleForJobTitle = (title: InzanJobTitle): UserRole => {
  switch (title) {
    case 'Chairman':
    case 'CEO':
    case 'Executive Assistant / Business Development':
    case 'General Manager':
    case 'Marketing Director':
    case 'Finance Director':
    case 'HR Director':
      return 'manager';
    case 'Operations Manager':
    case 'Floor Manager I':
    case 'Floor Manager II':
    case 'Marketing Manager':
    case 'Experience Manager':
    case 'Financial Manager':
    case 'Sales Manager':
    case 'Assistant Sales Manager':
    case 'SGF Academy Owner':
    case 'Legal Counsel':
      return 'manager';
    case 'Fitness Manager':
    case 'Assistant Fitness Manager':
      return 'fitness_manager';
    case 'Studio Manager':
      return 'studio_manager';
    case 'Kitchen':
      return 'kitchen';
    case 'Group Class Instructor':
      return 'instructor';
    case 'Full-Time Trainer':
    case 'Part-Time Trainer':
    case 'Zone Head':
      return 'coach';
    case 'Client Relationship Manager':
    case 'Front Desk':
    case 'Nutritionist':
    case 'Content Creator':
    case 'Graphic Designer':
    case 'Accountant':
    case 'Maintenance':
    case 'Male Housekeeping':
    case 'Female Housekeeping':
    case 'Housekeeping':
    default:
      return 'rep';
  }
};

export const getDepartmentForJobTitle = (title: InzanJobTitle): InzanDepartment => {
  for (const [dept, titles] of Object.entries(INZAN_JOB_TITLES)) {
    if ((titles as InzanJobTitle[]).includes(title)) {
      return dept as InzanDepartment;
    }
  }
  return 'Operations';
};

export const isTenantInzan = (companyName?: string): boolean => {
  try {
    // Check hostname, document dataset, or branding name
    if (typeof window !== 'undefined') {
      const hostname = window.location.hostname.toLowerCase();
      if (hostname.includes('inzan')) return true;
      if (document.documentElement.dataset.tenantTheme === 'inzanathletics') return true;
    }
    const comp = (companyName || '').toLowerCase();
    if (comp.includes('inzan')) return true;
    return false;
  } catch {
    return false;
  }
};

export const isValidNationalIdOrPassport = (val?: string): boolean => {
  if (!val) return false;
  const clean = val.trim();
  // Egyptian National ID (14 digits) or Passport (6-12 alphanumeric chars)
  return /^\d{14}$/.test(clean) || /^[a-zA-Z0-9]{6,12}$/.test(clean);
};

export const isValidEgyptianMobile = (val?: string): boolean => {
  if (!val) return false;
  const clean = String(val).replace(/[\s\-().]/g, '');
  return /^(?:(?:\+?20)|0)?1[0125]\d{8}$/.test(clean);
};
