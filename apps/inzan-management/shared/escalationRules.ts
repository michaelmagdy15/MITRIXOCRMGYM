import { QUADRANT_META } from './eisenhower';
import { findSupervisorStaff } from './inzanOrg';
import type { ApprovalRequest, StaffMember, TaskItem } from './types';

export interface TaskEscalationEvent {
  taskId: string;
  taskTitle: string;
  quadrant: TaskItem['quadrant'];
  newEscalationLevel: 1 | 2;
  recipient: StaffMember;
  ownerName: string;
  hoursOverdue: number;
}

export interface ApprovalEscalationEvent {
  approvalId: string;
  entityType: ApprovalRequest['entityType'];
  entityId: string;
  entityTitle: string;
  recipient: StaffMember;
  approverName: string;
  hoursOverSla: number;
}

export function evaluateTaskEscalations(
  tasks: TaskItem[],
  staffMembers: StaffMember[],
  now: Date = new Date(),
  overrides?: { q1Hours?: number; q2Hours?: number }
): TaskEscalationEvent[] {
  const events: TaskEscalationEvent[] = [];
  const staffMap = new Map(staffMembers.map((s) => [s.id, s]));
  const nowMs = now.getTime();

  for (const task of tasks) {
    if (task.status === 'completed' || !task.deadlineAt) continue;

    const baseThresholdHours =
      task.quadrant === 'Q1'
        ? (overrides?.q1Hours ?? QUADRANT_META.Q1.defaultEscalationHours ?? 2)
        : task.quadrant === 'Q2'
          ? (overrides?.q2Hours ?? QUADRANT_META.Q2.defaultEscalationHours ?? 24)
          : QUADRANT_META[task.quadrant].defaultEscalationHours;

    if (baseThresholdHours === null) continue;

    const deadlineMs = Date.parse(task.deadlineAt);
    if (Number.isNaN(deadlineMs) || deadlineMs >= nowMs) continue;

    const hoursOverdue = (nowMs - deadlineMs) / (1000 * 60 * 60);
    if (hoursOverdue < baseThresholdHours) continue;

    // Level 1 after baseThresholdHours; Level 2 after 2x baseThresholdHours (min +12h after deadline)
    const level2Threshold = Math.max(baseThresholdHours * 2, baseThresholdHours + 12);
    const desiredLevel: 1 | 2 = hoursOverdue >= level2Threshold ? 2 : 1;

    if (task.escalatedLevel >= desiredLevel) continue;

    const owner = staffMap.get(task.ownerId);
    if (!owner) continue;

    const skipLevels = desiredLevel === 2 ? 1 : 0;
    const recipient = findSupervisorStaff(owner, staffMembers, skipLevels);
    if (!recipient) continue;

    events.push({
      taskId: task.id,
      taskTitle: task.title,
      quadrant: task.quadrant,
      newEscalationLevel: desiredLevel,
      recipient,
      ownerName: owner.fullName,
      hoursOverdue: Math.round(hoursOverdue * 10) / 10,
    });
  }

  return events;
}

export function evaluateApprovalEscalations(
  approvals: ApprovalRequest[],
  staffMembers: StaffMember[],
  now: Date = new Date(),
  defaultSlaHours = 24
): ApprovalEscalationEvent[] {
  const events: ApprovalEscalationEvent[] = [];
  const staffMap = new Map(staffMembers.map((s) => [s.id, s]));
  const nowMs = now.getTime();

  for (const approval of approvals) {
    if (approval.status !== 'pending' || approval.escalatedAt) continue;

    const slaDueMs = approval.slaDueAt
      ? Date.parse(approval.slaDueAt)
      : Date.parse(approval.createdAt) + defaultSlaHours * 60 * 60 * 1000;

    if (Number.isNaN(slaDueMs) || slaDueMs >= nowMs) continue;

    const approver = staffMap.get(approval.approverId);
    if (!approver) continue;

    const recipient = findSupervisorStaff(approver, staffMembers, 0) ?? approver;
    const hoursOverSla = Math.round(((nowMs - slaDueMs) / (1000 * 60 * 60)) * 10) / 10;

    events.push({
      approvalId: approval.id,
      entityType: approval.entityType,
      entityId: approval.entityId,
      entityTitle: approval.entityTitle,
      recipient,
      approverName: approver.fullName,
      hoursOverSla,
    });
  }

  return events;
}
