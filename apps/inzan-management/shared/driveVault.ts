import type { InzanDepartment } from './inzanOrg';
import type { DriveSensitivity, DriveVaultItem, StaffMember } from './types';

export interface DriveClassification {
  department: InzanDepartment;
  pillar: string;
  sensitivity: DriveSensitivity;
  pinned: boolean;
}

const PINNED_NAME_PATTERNS = [
  /master dashboard/i,
  /organizational chart/i,
  /master schedule/i,
  /team data/i,
  /loyalty/i,
  /standard operating procedures/i,
  /operations manual/i,
  /experience.*manual/i,
  /fitness manual/i,
  /gm kpis/i,
  /brandbook/i,
  /pricelist|price list/i,
];

export function shouldSkipDriveAsset(name: string, subfolderPath: string): boolean {
  const lower = name.toLowerCase();
  if (lower === '.ds_store' || lower === 'thumbs.db' || lower.endsWith('.dwg') || lower.endsWith('.pcp')) {
    return true;
  }
  if (/\/drawings(\/|$)/i.test(subfolderPath)) {
    return true;
  }
  return false;
}

export function classifyDrivePath(
  topFolderName: string,
  subfolderPath: string,
  fileName: string
): DriveClassification {
  const topLower = topFolderName.toLowerCase();
  const subLower = subfolderPath.toLowerCase();
  const fileLower = fileName.toLowerCase();

  let department: InzanDepartment = 'Executive';
  if (topLower.includes('experience')) department = 'Experience';
  else if (topLower.includes('finance')) department = 'Finance';
  else if (topLower.includes('fitness')) department = 'Fitness';
  else if (topLower.includes('legal')) department = 'Legal';
  else if (topLower.includes('marketing')) department = 'Marketing';
  else if (topLower.includes('operation')) department = 'Operations';
  else if (topLower.includes('sales')) department = 'Sales';
  else department = 'Executive';

  let pillar = 'Documentation';
  if (subLower.includes('planning')) pillar = 'Planning';
  else if (subLower.includes('reporting') || subLower.includes('report') || subLower.includes('quarters')) {
    pillar = 'Reporting';
  } else if (subLower.includes('corporate')) pillar = 'Corporate Deals';
  else if (subLower.includes('minutes')) pillar = 'Meeting Minutes';
  else if (subLower.includes('prints')) pillar = 'Prints & Forms';
  else if (fileLower.includes('master dashboard') || department === 'Executive') {
    if (fileLower.includes('monthly plan') || fileLower.includes('action plan')) pillar = 'Planning';
    else if (fileLower.includes('report') || fileLower.includes('evaluation') || fileLower.includes('review')) {
      pillar = 'Reporting';
    }
  }

  let sensitivity: DriveSensitivity = 'department';
  if (department === 'Finance' || department === 'Legal') {
    sensitivity = 'executive_only';
  } else if (
    department === 'Executive' &&
    (/business plan|income|budget|turn over|turnover|kpis|warning|جزاءات|action plan/i.test(fileLower))
  ) {
    sensitivity = 'executive_only';
  } else if (
    subLower.includes('prints') ||
    /manual|sop|standard operating|code of conduct|code of ethics|org.*chart|schedule|pricelist|price list|brandbook|guidelines|checklist|check list|master dashboard|loyalty/i.test(
      fileLower
    )
  ) {
    sensitivity = 'public_staff';
  }

  const pinned = PINNED_NAME_PATTERNS.some((re) => re.test(fileName));

  return { department, pillar, sensitivity, pinned };
}

export function buildDriveEmbedUrl(googleFileId: string, mimeType: string, webViewLink: string): string | null {
  if (!googleFileId) return null;
  if (mimeType === 'application/vnd.google-apps.document') {
    return `https://docs.google.com/document/d/${googleFileId}/preview`;
  }
  if (mimeType === 'application/vnd.google-apps.spreadsheet') {
    return `https://docs.google.com/spreadsheets/d/${googleFileId}/preview`;
  }
  if (mimeType === 'application/vnd.google-apps.presentation') {
    return `https://docs.google.com/presentation/d/${googleFileId}/embed?start=false&loop=false&delayms=5000`;
  }
  if (mimeType === 'application/vnd.google-apps.folder') {
    return `https://drive.google.com/embeddedfolderview?id=${googleFileId}#list`;
  }
  if (webViewLink.includes('drive.google.com')) {
    return `https://drive.google.com/file/d/${googleFileId}/preview`;
  }
  return null;
}

export function canUserAccessDriveItem(
  user: Pick<StaffMember, 'roleLevel' | 'department'>,
  item: Pick<DriveVaultItem, 'department' | 'sensitivity'>
): boolean {
  if (user.roleLevel === 'executive') return true;
  if (item.sensitivity === 'public_staff') return true;
  if (item.department === user.department) {
    if (item.sensitivity === 'executive_only') {
      return user.roleLevel === 'manager' && (user.department === 'Finance' || user.department === 'Legal');
    }
    return true;
  }
  return false;
}

export function computeMonthlyPlanCompliance(
  items: DriveVaultItem[],
  monthKey: string
): Array<{
  department: InzanDepartment;
  planFileName: string | null;
  webViewLink: string | null;
  modifiedTime: string | null;
  updatedThisMonth: boolean;
}> {
  const depts: InzanDepartment[] = [
    'Executive',
    'Operations',
    'Experience',
    'Fitness',
    'Sales',
    'Marketing',
    'Finance',
  ];

  return depts.map((dept) => {
    const candidates = items
      .filter(
        (i) =>
          i.department === dept &&
          (i.pillar === 'Planning' || /monthly plan|action plan/i.test(i.name))
      )
      .sort((a, b) => b.modifiedTime.localeCompare(a.modifiedTime));

    const latest = candidates[0] ?? null;
    const updatedThisMonth = Boolean(latest && latest.modifiedTime.slice(0, 7) === monthKey);
    return {
      department: dept,
      planFileName: latest?.name ?? null,
      webViewLink: latest?.webViewLink ?? null,
      modifiedTime: latest?.modifiedTime ?? null,
      updatedThisMonth,
    };
  });
}
