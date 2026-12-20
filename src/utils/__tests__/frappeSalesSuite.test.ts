import { describe, expect, it } from 'vitest';
import type { Client, User } from '../../types';
import {
  buildSalesNotifications,
  buildTemplateVariablesFromLead,
  classifyTaskTiming,
  computeCallLogMetrics,
  DEFAULT_INZAN_MESSAGE_TEMPLATES,
  extractUnifiedCallLogs,
  groupLeadsForView,
  matchesAssignmentRule,
  pickNextAssignedRep,
  renderSalesTemplate,
  type SalesAssignmentRule,
  type SalesTask,
} from '../frappeSalesSuite';

const mockReps: User[] = [
  { id: 'rep-1', name: 'Amr Khaled', username: 'amr', role: 'Sales Team Member' },
  { id: 'rep-2', name: 'Nourhan Adel', username: 'nour', role: 'Sales Team Member' },
  { id: 'rep-3', name: 'Youssef Samy', username: 'youssef', role: 'Senior Sales / Team Leader' },
];

const sampleLead: Client = {
  id: 'lead-101',
  name: 'Karim El-Sayed',
  phone: '01012345678',
  status: 'Lead',
  source: 'Instagram',
  branch: 'Garden 8',
  fitnessTarget: 'Fat Loss & Conditioning',
  packageType: '12 Months All-Access',
  membershipExpiry: '2027-01-15T00:00:00.000Z',
};

describe('frappeSalesSuite utilities', () => {
  it('renders message templates with merged lead and rep variables', () => {
    const tpl = DEFAULT_INZAN_MESSAGE_TEMPLATES.find((t) => t.id === 'tpl-cadence-day0-en')!;
    const vars = buildTemplateVariablesFromLead(sampleLead, 'Amr Khaled');
    const rendered = renderSalesTemplate(tpl.body, vars);

    expect(rendered).toContain('Hey Karim');
    expect(rendered).toContain('Amr Khaled');
    expect(rendered).toContain('Fat Loss & Conditioning');
    expect(rendered).toContain('Garden 8');
    expect(rendered).not.toContain('{{');
  });

  it('matches sources cleanly and rotates round-robin vs least-loaded assignment', () => {
    const rrRule: SalesAssignmentRule = {
      id: 'rr-1',
      name: 'Social Round Robin',
      enabled: true,
      strategy: 'round_robin',
      matchSources: ['Instagram', 'Facebook'],
      matchCorporate: false,
      eligibleRepIds: [],
      lastAssignedIndex: 0,
    };

    expect(matchesAssignmentRule(rrRule, sampleLead)).toBe(true);
    expect(matchesAssignmentRule(rrRule, { ...sampleLead, source: 'Walk-in' })).toBe(false);

    const pick1 = pickNextAssignedRep(rrRule, mockReps, { 'rep-1': 5, 'rep-2': 1, 'rep-3': 9 });
    expect(pick1.rep?.id).toBe('rep-2');
    expect(pick1.nextIndex).toBe(1);

    const leastRule: SalesAssignmentRule = {
      ...rrRule,
      strategy: 'least_loaded',
      lastAssignedIndex: -1,
    };
    const pick2 = pickNextAssignedRep(leastRule, mockReps, { 'rep-1': 5, 'rep-2': 2, 'rep-3': 1 });
    expect(pick2.rep?.id).toBe('rep-3');
  });

  it('classifies task timing accurately across overdue, today, upcoming, and done', () => {
    const now = new Date(2026, 11, 16, 12, 0, 0).getTime();
    const earlierToday = new Date(2026, 11, 16, 9, 0, 0).toISOString();
    const laterToday = new Date(2026, 11, 16, 18, 0, 0).toISOString();
    const nextWeek = new Date(2026, 11, 23, 12, 0, 0).toISOString();

    expect(classifyTaskTiming(earlierToday, 'todo', now)).toBe('overdue');
    expect(classifyTaskTiming(laterToday, 'in_progress', now)).toBe('today');
    expect(classifyTaskTiming(nextWeek, 'todo', now)).toBe('upcoming');
    expect(classifyTaskTiming(earlierToday, 'done', now)).toBe('done');
  });

  it('groups leads and masks other reps when maskRepNames is true', () => {
    const leads: Client[] = [
      { ...sampleLead, id: 'l1', assignedTo: 'rep-1', source: 'Instagram' },
      { ...sampleLead, id: 'l2', assignedTo: 'rep-2', source: 'Walk-in' },
    ];

    const groupedBySource = groupLeadsForView(leads, {
      groupBy: 'source',
      resolveRepName: (id) => mockReps.find((r) => r.id === id)?.name || 'Unassigned',
      resolveBucketLabel: () => 'Fresh',
    });
    expect(groupedBySource).toHaveLength(2);

    const maskedByRep = groupLeadsForView(leads, {
      groupBy: 'salesRep',
      resolveRepName: (id) => mockReps.find((r) => r.id === id)?.name || 'Unassigned',
      resolveBucketLabel: () => 'Fresh',
      maskRepNames: true,
    });
    expect(maskedByRep).toHaveLength(1);
    expect(maskedByRep[0]?.label).toBe('My Assigned Pipeline');
  });

  it('extracts unified call logs, computes answer metrics, and builds prioritized notifications', () => {
    const now = new Date('2026-12-17T09:00:00.000Z').getTime();
    const leads: Client[] = [
      {
        ...sampleLead,
        id: 'l-call-1',
        assignedTo: 'rep-1',
        salesName: 'Amr Khaled',
        interactions: [
          {
            id: 'i-1',
            date: '2026-12-17T08:00:00.000Z',
            type: 'Call',
            outcome: 'Scheduled Trial',
            notes: 'Booked 7PM tour',
            author: 'Amr Khaled',
          },
          {
            id: 'i-2',
            date: '2026-12-16T10:00:00.000Z',
            type: 'Call',
            outcome: 'Not Answered',
            notes: 'No answer',
            author: 'Amr Khaled',
          },
        ],
      },
      {
        ...sampleLead,
        id: 'l-stale-2',
        name: 'Stale Prospect',
        assignedTo: 'rep-2',
        assignedAt: '2026-10-15T10:00:00.000Z',
        lastCall: {
          text: 'Left voicemail',
          date: '2026-10-15T10:00:00.000Z',
          author: 'Nourhan Adel',
          outcome: 'Interested',
          type: 'Call',
        },
      },
    ];

    const repOnlyLogs = extractUnifiedCallLogs(leads, {
      canSeeAllSalesNumbers: false,
      currentUserId: 'rep-1',
      currentUserName: 'Amr Khaled',
    });
    expect(repOnlyLogs).toHaveLength(2);
    expect(repOnlyLogs[0]?.id).toBe('i-1');

    const metrics = computeCallLogMetrics(
      extractUnifiedCallLogs(leads, { canSeeAllSalesNumbers: true })
    );
    expect(metrics.totalCalls).toBe(3);
    expect(metrics.answeredCount).toBe(2);
    expect(metrics.trialsScheduled).toBe(1);
    expect(metrics.interestedCount).toBe(1);

    const tasks: SalesTask[] = [
      {
        id: 't-1',
        title: 'Confirm tour',
        leadId: 'l-call-1',
        leadName: 'Karim El-Sayed',
        assigneeId: 'rep-1',
        assigneeName: 'Amr Khaled',
        priority: 'high',
        status: 'todo',
        dueAt: '2026-12-17T07:00:00.000Z',
        createdBy: 'rep-1',
        createdAt: '2026-12-16T10:00:00.000Z',
      },
    ];

    const notifs = buildSalesNotifications({
      tasks,
      leads,
      currentUserId: 'rep-1',
      canSeeAllSalesNumbers: true,
      nowMs: now,
    });
    expect(notifs).toHaveLength(2);
    expect(notifs.some((n) => n.kind === 'overdue_task')).toBe(true);
    expect(notifs.some((n) => n.kind === 'stale_lead')).toBe(true);
  });
});
