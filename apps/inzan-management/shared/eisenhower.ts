import type { ProductivityBalance, TaskItem } from './types';

export type Quadrant = 'Q1' | 'Q2' | 'Q3' | 'Q4';

export type SlaStatus = 'completed' | 'no_deadline' | 'overdue' | 'due_soon' | 'on_track';

export interface QuadrantMeta {
  id: Quadrant;
  label: string;
  actionWord: string;
  subtitle: string;
  corporateRule: string;
  defaultEscalationHours: number | null;
  badgeClass: string;
  borderClass: string;
  headerBgClass: string;
  dotColor: string;
}

export const QUADRANT_ORDER: Quadrant[] = ['Q1', 'Q2', 'Q3', 'Q4'];

export const QUADRANT_META: Record<Quadrant, QuadrantMeta> = {
  Q1: {
    id: 'Q1',
    label: 'Q1 · Do First',
    actionWord: 'Do Now',
    subtitle: 'Urgent & Important',
    corporateRule: 'Immediate owner execution. Escalates to supervisor 2h after deadline.',
    defaultEscalationHours: 2,
    badgeClass: 'bg-red-500/15 text-red-600 dark:text-red-300 border-red-500/30',
    borderClass: 'border-red-500/35',
    headerBgClass: 'bg-red-500/8',
    dotColor: '#ef4444',
  },
  Q2: {
    id: 'Q2',
    label: 'Q2 · Schedule',
    actionWord: 'Plan & Protect',
    subtitle: 'Not Urgent & Important',
    corporateRule: 'Systems, SOPs, milestones, growth plans. Target >=40% of active team focus.',
    defaultEscalationHours: 24,
    badgeClass: 'bg-blue-500/15 text-blue-600 dark:text-blue-300 border-blue-500/30',
    borderClass: 'border-blue-500/35',
    headerBgClass: 'bg-blue-500/8',
    dotColor: '#3b82f6',
  },
  Q3: {
    id: 'Q3',
    label: 'Q3 · Delegate',
    actionWord: 'Delegate',
    subtitle: 'Urgent & Not Important',
    corporateRule: 'Assign with clear brief, deadline, and acceptance tracking to free leadership time.',
    defaultEscalationHours: 48,
    badgeClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
    borderClass: 'border-amber-500/35',
    headerBgClass: 'bg-amber-500/8',
    dotColor: '#f59e0b',
  },
  Q4: {
    id: 'Q4',
    label: 'Q4 · Eliminate / Backlog',
    actionWord: 'Trim or Defer',
    subtitle: 'Not Urgent & Not Important',
    corporateRule: 'Low-leverage items. Review weekly and archive anything without measurable impact.',
    defaultEscalationHours: null,
    badgeClass: 'bg-zinc-500/15 text-zinc-600 dark:text-zinc-300 border-zinc-500/30',
    borderClass: 'border-zinc-500/30',
    headerBgClass: 'bg-zinc-500/6',
    dotColor: '#71717a',
  },
};

export function computeQuadrant(isUrgent: boolean, isImportant: boolean): Quadrant {
  if (isUrgent && isImportant) return 'Q1';
  if (!isUrgent && isImportant) return 'Q2';
  if (isUrgent && !isImportant) return 'Q3';
  return 'Q4';
}

export function quadrantToFlags(quadrant: Quadrant): { isUrgent: boolean; isImportant: boolean } {
  switch (quadrant) {
    case 'Q1':
      return { isUrgent: true, isImportant: true };
    case 'Q2':
      return { isUrgent: false, isImportant: true };
    case 'Q3':
      return { isUrgent: true, isImportant: false };
    case 'Q4':
      return { isUrgent: false, isImportant: false };
  }
}

export function computeSlaStatus(
  deadlineAt: string | null | undefined,
  status: string,
  now: Date = new Date()
): SlaStatus {
  if (status === 'completed') return 'completed';
  if (!deadlineAt) return 'no_deadline';
  const deadlineMs = Date.parse(deadlineAt);
  if (Number.isNaN(deadlineMs)) return 'no_deadline';
  const diffMs = deadlineMs - now.getTime();
  if (diffMs < 0) return 'overdue';
  if (diffMs <= 24 * 60 * 60 * 1000) return 'due_soon';
  return 'on_track';
}

export function computeProductivityBalance(
  tasks: Array<Pick<TaskItem, 'quadrant' | 'status'>>
): ProductivityBalance {
  const active = tasks.filter((t) => t.status !== 'completed');
  const counts = { Q1: 0, Q2: 0, Q3: 0, Q4: 0 };
  for (const t of active) {
    counts[t.quadrant] = (counts[t.quadrant] ?? 0) + 1;
  }
  const totalActive = active.length;
  if (totalActive === 0) {
    return {
      ...counts,
      totalActive: 0,
      q1Pct: 0,
      q2Pct: 0,
      q3Pct: 0,
      q4Pct: 0,
      healthMode: 'empty',
      healthNote: 'No active tasks yet. Populate Q2 systems & Q1 priorities to start tracking.',
    };
  }
  const pct = (n: number) => Math.round((n / totalActive) * 100);
  const q1Pct = pct(counts.Q1);
  const q2Pct = pct(counts.Q2);
  const q3Pct = pct(counts.Q3);
  const q4Pct = pct(counts.Q4);

  let healthMode: ProductivityBalance['healthMode'] = 'balanced';
  let healthNote = 'Healthy balance between immediate execution and structured planning.';

  if (q1Pct > 40) {
    healthMode = 'firefighting_alert';
    healthNote = `Firefighting alert: ${q1Pct}% of active work is Q1 Urgent. Delegate Q3 items and stabilize SOPs in Q2.`;
  } else if (q2Pct >= 40) {
    healthMode = 'strategic_execution';
    healthNote = `Corporate execution mode: ${q2Pct}% of active work sits in Q2 (systems, milestones & preventive planning).`;
  }

  return {
    ...counts,
    totalActive,
    q1Pct,
    q2Pct,
    q3Pct,
    q4Pct,
    healthMode,
    healthNote,
  };
}

export interface EisenhowerRubricInput {
  deadlineHours: number | null;
  blocksOtherDepartments: boolean;
  memberOrRevenueImpact: 'high' | 'medium' | 'low';
  onlyOwnerCanDo: boolean;
  complianceOrSafetyRisk: boolean;
}

export interface EisenhowerScoreResult {
  quadrant: Quadrant;
  isUrgent: boolean;
  isImportant: boolean;
  urgencyScore: number;
  importanceScore: number;
  explanation: string;
}

/**
 * Algorithmic priority scorer so floor staff never guess urgency or importance manually.
 */
export function scoreEisenhowerTask(input: EisenhowerRubricInput): EisenhowerScoreResult {
  let urgencyScore = 0;
  let importanceScore = 0;
  const reasons: string[] = [];

  if (input.deadlineHours !== null) {
    if (input.deadlineHours <= 24) {
      urgencyScore += 60;
      reasons.push('due within 24h');
    } else if (input.deadlineHours <= 48) {
      urgencyScore += 45;
      reasons.push('due within 48h');
    } else if (input.deadlineHours <= 120) {
      urgencyScore += 20;
    }
  }
  if (input.blocksOtherDepartments) {
    urgencyScore += 35;
    reasons.push('blocks another department');
  }
  if (input.complianceOrSafetyRisk) {
    urgencyScore += 45;
    importanceScore += 55;
    reasons.push('safety/compliance impact');
  }

  if (input.memberOrRevenueImpact === 'high') {
    importanceScore += 55;
    reasons.push('high member/revenue impact');
  } else if (input.memberOrRevenueImpact === 'medium') {
    importanceScore += 30;
  } else {
    importanceScore += 10;
  }

  if (input.onlyOwnerCanDo) {
    importanceScore += 25;
  } else if (importanceScore < 50 && urgencyScore >= 50) {
    reasons.push('can be delegated with a brief');
  }

  const isUrgent = urgencyScore >= 50;
  const isImportant = importanceScore >= 50;
  const quadrant = computeQuadrant(isUrgent, isImportant);

  return {
    quadrant,
    isUrgent,
    isImportant,
    urgencyScore,
    importanceScore,
    explanation: reasons.length > 0 ? reasons.join(' · ') : QUADRANT_META[quadrant].corporateRule,
  };
}
