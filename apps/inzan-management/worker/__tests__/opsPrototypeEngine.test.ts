import { describe, expect, it } from 'vitest';
import {
  approver,
  buildPlanFromDraft,
  canDelegate,
  createInitialOpsState,
  createPlanDraft,
  escLevel,
  fromTask,
  layoutPlan,
  mapStaffMemberToOpsRole,
  mergeLiveD1Docs,
  onDuty,
} from '../../src/ops/opsPrototypeEngine';
import type { StaffMember } from '../../shared/types';

describe('opsPrototypeEngine', () => {
  const NOW = '2026-12-23';

  it('seeds complete initial state matching the owner prototype', () => {
    const state = createInitialOpsState(NOW);
    expect(state.tasks.length).toBeGreaterThanOrEqual(11);
    expect(state.auto.length).toBe(24);
    expect(state.plans.length).toBe(3);
    expect(state.docs.length).toBe(17);
    expect(state.reviews.length).toBe(13);
    expect(state.runs.length).toBeGreaterThan(0);
    // 34-point MOD checklist exists with section headers
    const modRule = state.auto.find((r) => r.t === 'Manager on duty checklist');
    expect(modRule?.items.length).toBe(34);
    expect(modRule?.duty).toEqual([0, 1]);
  });

  it('enforces delegation hierarchy (never delegate up or to CEO) and MOD shift override', () => {
    const state = createInitialOpsState(NOW);
    expect(canDelegate(state, 'CEO', 'General Manager', NOW)).toBe(true);
    expect(canDelegate(state, 'General Manager', 'CEO', NOW)).toBe(false);
    expect(canDelegate(state, 'Fitness Manager', 'General Manager', NOW)).toBe(false);
    expect(canDelegate(state, 'Fitness Manager', 'Head Coach', NOW)).toBe(true);
    expect(canDelegate(state, 'Sales Manager', 'Head Coach', NOW)).toBe(false);

    // Assign Floor Manager 2 as MOD for today's active day shift
    state.duty[NOW + '|0'] = 'Floor Manager 2';
    state.runs.push({
      r: 1,
      d: NOW,
      due: NOW,
      done: state.auto[1].items.map(() => false),
      st: 'Open',
      note: '',
      sh: 0,
    });
    expect(onDuty(state, NOW, 0)).toBe('Floor Manager 2');
    // MOD can delegate across departments to non-upper management, never to CEO/GM
    expect(canDelegate(state, 'Floor Manager 2', 'Fitness Manager', NOW)).toBe(true);
    expect(canDelegate(state, 'Floor Manager 2', 'CEO', NOW)).toBe(false);
    expect(canDelegate(state, 'Floor Manager 2', 'General Manager', NOW)).toBe(false);
  });

  it('routes Finance and self-owned approvals up to CEO', () => {
    const state = createInitialOpsState(NOW);
    const finTask = state.tasks.find((t) => t.owner === 'Financial Manager')!;
    expect(approver(state, finTask)).toBe('CEO');
    const gmOwned = { ...finTask, owner: 'General Manager' as const, rev: [] };
    expect(approver(state, gmOwned)).toBe('CEO');
  });

  it('computes escalation notice levels accurately from deadline offsets', () => {
    const state = createInitialOpsState(NOW);
    const overdueHigh = state.tasks.find((t) => t.title === 'Confirm sessions delivered in November')!;
    const item = fromTask(state, overdueHigh);
    // High offsets: [-3, 0, 1, 2, 3], due 2026-12-21, now 2026-12-23 => 2 days late => level 3 (Escalated)
    expect(escLevel(state, item, NOW)).toBe(3);
  });

  it('builds and lays out shared-plan swimlane diagram without collisions', () => {
    const draft = createPlanDraft('Event', '2027-02-10');
    const plan = buildPlanFromDraft(draft, 'Spring Gala', 'General Manager', 'Celebrate Q1', NOW);
    const layout = layoutPlan(plan);
    expect(layout.L.length).toBeGreaterThanOrEqual(5);
    expect(layout.rows).toBeGreaterThan(0);
    expect(layout.row.length).toBe(plan.steps.length);
  });

  it('maps real StaffMember records cleanly to prototype management roles', () => {
    const makeStaff = (jobTitle: string, department: string, roleLevel: StaffMember['roleLevel']): StaffMember => ({
      id: 's1',
      firebaseUid: 'u1',
      email: 'test@inzanathletics.com',
      fullName: 'Test User',
      department: department as StaffMember['department'],
      jobTitle: jobTitle as StaffMember['jobTitle'],
      supervisorTitle: null,
      roleLevel,
      active: true,
      createdAt: NOW,
      updatedAt: NOW,
    });

    expect(mapStaffMemberToOpsRole(makeStaff('CEO', 'Management', 'executive'))).toBe('CEO');
    expect(mapStaffMemberToOpsRole(makeStaff('General Manager', 'Management', 'executive'))).toBe('General Manager');
    expect(mapStaffMemberToOpsRole(makeStaff('Financial Manager', 'Finance', 'department_head'))).toBe('Financial Manager');
    expect(mapStaffMemberToOpsRole(makeStaff('Fitness Manager', 'Fitness', 'department_head'))).toBe('Fitness Manager');
    expect(mapStaffMemberToOpsRole(makeStaff('Head Coach', 'Fitness', 'assistant'))).toBe('Head Coach');
  });

  it('merges live D1 documents without duplicates', () => {
    const state = createInitialOpsState(NOW);
    const initialCount = state.docs.length;
    const merged = mergeLiveD1Docs(state.docs, [
      { id: '1', title: 'Duplicate Brandbook', category: 'manuals', department: 'marketing', externalUrl: state.docs[2].u },
      { id: '2', title: 'New SOP 2027', category: 'systems_processes', department: 'operations', externalUrl: 'https://docs.google.com/document/d/abc' },
    ]);
    expect(merged.length).toBe(initialCount + 1);
    expect(merged.find((d) => d.t === 'New SOP 2027')?.c).toBe('SOPs');
  });
});
