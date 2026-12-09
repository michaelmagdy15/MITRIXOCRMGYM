import { describe, expect, it } from 'vitest';
import { evaluateApprovalEscalations, evaluateTaskEscalations } from '../../shared/escalationRules';
import { findSupervisorStaff } from '../../shared/inzanOrg';
import type { ApprovalRequest, StaffMember, TaskItem } from '../../shared/types';

function makeStaff(
  id: string,
  fullName: string,
  department: StaffMember['department'],
  jobTitle: StaffMember['jobTitle'],
  supervisorTitle: StaffMember['supervisorTitle']
): StaffMember {
  return {
    id,
    firebaseUid: null,
    email: `${id}@inzanathletics.com`,
    fullName,
    department,
    jobTitle,
    supervisorTitle,
    roleLevel: jobTitle === 'CEO' || jobTitle === 'General Manager' ? 'executive' : 'manager',
    active: true,
    createdAt: '2026-11-01T00:00:00Z',
    updatedAt: '2026-11-01T00:00:00Z',
  };
}

describe('7-Department Reporting Chain & Escalation Engine', () => {
  const ceo = makeStaff('ceo', 'Michael Mitry', 'Executive', 'CEO', null);
  const gm = makeStaff('gm', 'Karim El-Sayed', 'Executive', 'General Manager', 'CEO');
  const fitMgr = makeStaff('fit', 'Omar Farouk', 'Fitness', 'Fitness Manager', 'General Manager');
  const trainer = makeStaff('tr1', 'Coach Ali', 'Fitness', 'Full-Time Trainer', 'Zone Head');

  const staff = [ceo, gm, fitMgr, trainer];

  it('walks up the INZAN hierarchy skipping vacant intermediate seats (Zone Head -> Fitness Manager)', () => {
    const level1 = findSupervisorStaff(trainer, staff, 0);
    expect(level1?.id).toBe('fit');

    const level2 = findSupervisorStaff(trainer, staff, 1);
    expect(level2?.id).toBe('gm');
  });

  it('escalates overdue Q1 tasks after 2h and prevents duplicate escalation at the same level', () => {
    const now = new Date('2026-11-26T12:00:00Z');
    const overdueQ1: TaskItem = {
      id: 't1',
      title: 'Fix chiller outage',
      description: '',
      department: 'Fitness',
      isUrgent: true,
      isImportant: true,
      quadrant: 'Q1',
      status: 'in_progress',
      ownerId: 'fit',
      delegatedById: null,
      delegationStatus: 'none',
      delegationNote: '',
      reviewerId: null,
      approverId: null,
      requiresApproval: false,
      approvalStatus: 'not_required',
      deadlineAt: '2026-11-26T09:00:00Z', // 3h overdue -> Level 1 (>2h, <14h)
      milestoneId: null,
      sourceMeetingId: null,
      sourceCoordinationId: null,
      linkedDocUrl: null,
      checklist: [],
      progress: 0,
      escalatedLevel: 0,
      lastEscalatedAt: null,
      completedAt: null,
      createdAt: '2026-11-25T10:00:00Z',
      updatedAt: '2026-11-25T10:00:00Z',
    };

    const events = evaluateTaskEscalations([overdueQ1], staff, now);
    expect(events).toHaveLength(1);
    expect(events[0]?.newEscalationLevel).toBe(1);
    expect(events[0]?.recipient.id).toBe('gm');

    // Already escalated at level 1 -> should not fire again until level 2 threshold
    const rerun = evaluateTaskEscalations([{ ...overdueQ1, escalatedLevel: 1 }], staff, now);
    expect(rerun).toHaveLength(0);
  });

  it('escalates pending approval requests that breach SLA', () => {
    const now = new Date('2026-11-26T12:00:00Z');
    const staleApproval: ApprovalRequest = {
      id: 'apr1',
      entityType: 'document',
      entityId: 'doc1',
      entityTitle: 'Coach Review Rubric',
      department: 'Fitness',
      requesterId: 'fit',
      approverId: 'gm',
      status: 'pending',
      priority: 'high',
      submissionNote: '',
      decisionNote: '',
      slaDueAt: '2026-11-26T08:00:00Z',
      escalatedAt: null,
      createdAt: '2026-11-25T08:00:00Z',
      decidedAt: null,
    };

    const events = evaluateApprovalEscalations([staleApproval], staff, now);
    expect(events).toHaveLength(1);
    expect(events[0]?.recipient.id).toBe('ceo');
  });
});
