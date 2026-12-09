import { describe, expect, it } from 'vitest';
import {
  computeProductivityBalance,
  computeQuadrant,
  computeSlaStatus,
  quadrantToFlags,
  scoreEisenhowerTask,
} from '../../shared/eisenhower';

describe('Eisenhower Matrix rules', () => {
  it('maps urgent/important flags cleanly across all 4 quadrants', () => {
    expect(computeQuadrant(true, true)).toBe('Q1');
    expect(computeQuadrant(false, true)).toBe('Q2');
    expect(computeQuadrant(true, false)).toBe('Q3');
    expect(computeQuadrant(false, false)).toBe('Q4');

    expect(quadrantToFlags('Q1')).toEqual({ isUrgent: true, isImportant: true });
    expect(quadrantToFlags('Q2')).toEqual({ isUrgent: false, isImportant: true });
    expect(quadrantToFlags('Q3')).toEqual({ isUrgent: true, isImportant: false });
    expect(quadrantToFlags('Q4')).toEqual({ isUrgent: false, isImportant: false });
  });

  it('computes SLA status accurately relative to reference time', () => {
    const now = new Date('2026-11-26T12:00:00Z');
    expect(computeSlaStatus('2026-11-26T09:00:00Z', 'completed', now)).toBe('completed');
    expect(computeSlaStatus(null, 'in_progress', now)).toBe('no_deadline');
    expect(computeSlaStatus('2026-11-26T08:00:00Z', 'in_progress', now)).toBe('overdue');
    expect(computeSlaStatus('2026-11-27T06:00:00Z', 'in_progress', now)).toBe('due_soon');
    expect(computeSlaStatus('2026-11-30T12:00:00Z', 'backlog', now)).toBe('on_track');
  });

  it('detects firefighting alert when Q1 > 40% and strategic execution when Q2 >= 40%', () => {
    const firefighting = computeProductivityBalance([
      { quadrant: 'Q1', status: 'in_progress' },
      { quadrant: 'Q1', status: 'backlog' },
      { quadrant: 'Q1', status: 'in_progress' },
      { quadrant: 'Q2', status: 'backlog' },
      { quadrant: 'Q2', status: 'completed' },
    ]);
    expect(firefighting.totalActive).toBe(4);
    expect(firefighting.q1Pct).toBe(75);
    expect(firefighting.healthMode).toBe('firefighting_alert');

    const strategic = computeProductivityBalance([
      { quadrant: 'Q1', status: 'in_progress' },
      { quadrant: 'Q2', status: 'in_progress' },
      { quadrant: 'Q2', status: 'backlog' },
      { quadrant: 'Q3', status: 'backlog' },
    ]);
    expect(strategic.q2Pct).toBe(50);
    expect(strategic.healthMode).toBe('strategic_execution');
  });

  it('algorithmically scores Q1, Q2, Q3, and Q4 tasks without manual guesswork', () => {
    const q1 = scoreEisenhowerTask({
      deadlineHours: 12,
      blocksOtherDepartments: true,
      memberOrRevenueImpact: 'high',
      onlyOwnerCanDo: true,
      complianceOrSafetyRisk: false,
    });
    expect(q1.quadrant).toBe('Q1');
    expect(q1.isUrgent).toBe(true);
    expect(q1.isImportant).toBe(true);

    const q2 = scoreEisenhowerTask({
      deadlineHours: 168,
      blocksOtherDepartments: false,
      memberOrRevenueImpact: 'high',
      onlyOwnerCanDo: true,
      complianceOrSafetyRisk: false,
    });
    expect(q2.quadrant).toBe('Q2');
    expect(q2.isUrgent).toBe(false);
    expect(q2.isImportant).toBe(true);

    const q3 = scoreEisenhowerTask({
      deadlineHours: 18,
      blocksOtherDepartments: false,
      memberOrRevenueImpact: 'low',
      onlyOwnerCanDo: false,
      complianceOrSafetyRisk: false,
    });
    expect(q3.quadrant).toBe('Q3');
    expect(q3.isUrgent).toBe(true);
    expect(q3.isImportant).toBe(false);

    const q4 = scoreEisenhowerTask({
      deadlineHours: null,
      blocksOtherDepartments: false,
      memberOrRevenueImpact: 'low',
      onlyOwnerCanDo: false,
      complianceOrSafetyRisk: false,
    });
    expect(q4.quadrant).toBe('Q4');
    expect(q4.isUrgent).toBe(false);
    expect(q4.isImportant).toBe(false);
  });
});
