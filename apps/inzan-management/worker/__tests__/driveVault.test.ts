import { describe, expect, it } from 'vitest';
import {
  buildDriveEmbedUrl,
  canUserAccessDriveItem,
  classifyDrivePath,
  shouldSkipDriveAsset,
} from '../../shared/driveVault';
import { getDepartmentForJobTitle, getRoleLevelForJobTitle } from '../../shared/inzanOrg';

describe('driveVault RBAC and classification', () => {
  it('classifies department, pillar, sensitivity, and pinned status cleanly', () => {
    const masterDoc = classifyDrivePath(
      'I | A G8 Management',
      'I | A G8 Management',
      'Master Dashboard'
    );
    expect(masterDoc.department).toBe('Executive');
    expect(masterDoc.pinned).toBe(true);
    expect(masterDoc.sensitivity).toBe('public_staff');

    const pnl = classifyDrivePath(
      'I | A G8 Finance',
      'I | A G8 Finance/Reporting',
      'Income Statement Actual 2026.pdf'
    );
    expect(pnl.department).toBe('Finance');
    expect(pnl.pillar).toBe('Reporting');
    expect(pnl.sensitivity).toBe('executive_only');

    const checklist = classifyDrivePath(
      'I | A G8 Experience',
      'I | A G8 Experience/Documentation/Prints',
      'check list - 7_3-2.pdf'
    );
    expect(checklist.department).toBe('Experience');
    expect(checklist.pillar).toBe('Prints & Forms');
    expect(checklist.sensitivity).toBe('public_staff');
  });

  it('skips heavy CAD/OS clutter files', () => {
    expect(shouldSkipDriveAsset('Ground.dwg', 'Marketing/Design')).toBe(true);
    expect(shouldSkipDriveAsset('.DS_Store', 'Experience/Prints')).toBe(true);
    expect(shouldSkipDriveAsset('SOP.docx', 'Management/Documentation')).toBe(false);
  });

  it('enforces RBAC between Executive, Department Manager, Finance Manager, and Front Desk', () => {
    const ceo = { roleLevel: 'executive' as const, department: 'Executive' as const };
    const fitnessMgr = { roleLevel: 'manager' as const, department: 'Fitness' as const };
    const financeMgr = { roleLevel: 'manager' as const, department: 'Finance' as const };
    const frontDesk = { roleLevel: 'staff' as const, department: 'Experience' as const };

    const finDoc = { department: 'Finance' as const, sensitivity: 'executive_only' as const };
    const legalDoc = { department: 'Legal' as const, sensitivity: 'executive_only' as const };
    const fitPlan = { department: 'Fitness' as const, sensitivity: 'department' as const };
    const sopDoc = { department: 'Operations' as const, sensitivity: 'public_staff' as const };

    expect(canUserAccessDriveItem(ceo, finDoc)).toBe(true);
    expect(canUserAccessDriveItem(ceo, legalDoc)).toBe(true);

    expect(canUserAccessDriveItem(financeMgr, finDoc)).toBe(true);
    expect(canUserAccessDriveItem(financeMgr, legalDoc)).toBe(false);

    expect(canUserAccessDriveItem(fitnessMgr, fitPlan)).toBe(true);
    expect(canUserAccessDriveItem(fitnessMgr, finDoc)).toBe(false);

    expect(canUserAccessDriveItem(frontDesk, sopDoc)).toBe(true);
    expect(canUserAccessDriveItem(frontDesk, finDoc)).toBe(false);
    expect(canUserAccessDriveItem(frontDesk, fitPlan)).toBe(false);

    // P0-3 regression check: SGF Academy Owner is a Fitness Manager in Ops OS, NOT executive
    const sgfRoleLevel = getRoleLevelForJobTitle('SGF Academy Owner');
    const sgfDept = getDepartmentForJobTitle('SGF Academy Owner');
    expect(sgfRoleLevel).toBe('manager');
    expect(sgfDept).toBe('Fitness');
    expect(canUserAccessDriveItem({ roleLevel: sgfRoleLevel, department: sgfDept }, finDoc)).toBe(false);
    expect(canUserAccessDriveItem({ roleLevel: sgfRoleLevel, department: sgfDept }, legalDoc)).toBe(false);
    expect(canUserAccessDriveItem({ roleLevel: sgfRoleLevel, department: sgfDept }, fitPlan)).toBe(true);
  });

  it('builds Google embed URLs accurately', () => {
    expect(
      buildDriveEmbedUrl(
        'abc123',
        'application/vnd.google-apps.document',
        'https://docs.google.com/document/d/abc123/edit'
      )
    ).toBe('https://docs.google.com/document/d/abc123/preview');
  });
});
