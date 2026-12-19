import { describe, expect, it } from 'vitest';
import { sweepExpiredAndFrozenClients, sweepStaleLeadAssignments } from '../cronTasks';
import type { StoredDoc } from '../../shared/queryEngine';

function makeDoc(id: string, data: Record<string, unknown>): StoredDoc {
  return { id, data, createdAt: 1000, updatedAt: 2000 };
}

describe('worker cronTasks sweepExpiredAndFrozenClients', () => {
  it('expires overdue Active members and packages cleanly', () => {
    const docs: StoredDoc[] = [
      makeDoc('c1', {
        name: 'Expired Member',
        status: 'Active',
        expiryDate: '2026-12-05',
        packages: [
          { id: 'p1', name: '6 Months', status: 'Active', endDate: '2026-12-05' },
        ],
      }),
      makeDoc('c2', {
        name: 'Still Active Member',
        status: 'Active',
        expiryDate: '2026-12-20',
        packages: [
          { id: 'p2', name: '6 Months', status: 'Active', endDate: '2026-12-20' },
        ],
      }),
    ];

    const res = sweepExpiredAndFrozenClients(docs, '2026-12-07');
    expect(res.expiredCount).toBe(1);
    expect(res.resumedCount).toBe(0);
    expect(res.changedDocs).toHaveLength(1);
    expect(res.changedDocs[0]!.id).toBe('c1');
    expect(res.changedDocs[0]!.data.status).toBe('Expired');
    expect((res.changedDocs[0]!.data.packages as any[])[0].status).toBe('Expired');
  });

  it('auto-resumes frozen packages whose freezeEndDate has passed and skips merged duplicates', () => {
    const docs: StoredDoc[] = [
      makeDoc('c3', {
        name: 'Resumed Freeze Member',
        status: 'Frozen',
        isFrozen: true,
        packages: [
          {
            id: 'p3',
            name: '12 Months',
            status: 'Frozen',
            isFrozen: true,
            freezeEndDate: '2026-12-07',
            endDate: '2027-02-01',
          },
        ],
      }),
      makeDoc('c4-dup', {
        name: 'Merged Duplicate',
        status: 'Active',
        expiryDate: '2026-01-01',
        mergedInto: 'c2',
      }),
    ];

    const res = sweepExpiredAndFrozenClients(docs, '2026-12-07');
    expect(res.resumedCount).toBe(1);
    expect(res.changedDocs).toHaveLength(1);
    expect(res.changedDocs[0]!.id).toBe('c3');
    expect(res.changedDocs[0]!.data.status).toBe('Active');
    expect(res.changedDocs[0]!.data.isFrozen).toBe(false);
    expect((res.changedDocs[0]!.data.packages as any[])[0].status).toBe('Active');
  });

  it('keeps top-level member Active if another package is still valid', () => {
    const docs: StoredDoc[] = [
      makeDoc('c5', {
        name: 'Multi Pack',
        status: 'Active',
        expiryDate: '2027-03-01',
        packages: [
          { id: 'old', name: '1 Month', status: 'Active', endDate: '2026-12-01' },
          { id: 'cur', name: '6 Months', status: 'Active', endDate: '2027-03-01' },
        ],
      }),
    ];

    const res = sweepExpiredAndFrozenClients(docs, '2026-12-07');
    expect(res.changedDocs).toHaveLength(1);
    expect(res.changedDocs[0]!.data.status).toBe('Active');
    expect((res.changedDocs[0]!.data.packages as any[])[0].status).toBe('Expired');
    expect((res.changedDocs[0]!.data.packages as any[])[1].status).toBe('Active');
  });
});

describe('worker cronTasks sweepStaleLeadAssignments (45d warning + 60d auto-unassign + Operation Day)', () => {
  const users: StoredDoc[] = [
    makeDoc('rep-1', { name: 'Karim Sales', role: 'sales' }),
    makeDoc('mgr-1', { name: 'Abqar Manager', role: 'sales_manager' }),
  ];

  const policy = {
    autoUnassignEnabled: true,
    leadWarningDays: 45,
    leadExpiryDays: 60,
    operationStartDate: '2027-01-01',
    autoUnassignSources: ['Social Media', 'Walk-In', 'Expired Member'],
    exemptReferralsFromAutoUnassign: true,
  };

  it('never unassigns or warns before Official Operation Day even on 180-day-old imported leads', () => {
    const docs: StoredDoc[] = [
      makeDoc('lead-old', {
        name: 'Old RedGITS Lead',
        status: 'Lead',
        source: 'Social Media',
        assignedTo: 'rep-1',
        salesName: 'Karim Sales',
        lastCommentDate: '2026-06-01T10:00:00.000Z',
      }),
    ];

    const res = sweepStaleLeadAssignments(
      docs,
      users,
      policy,
      '2026-12-20',
      Date.parse('2026-12-20T02:00:00.000Z')
    );

    expect(res.graceActive).toBe(true);
    expect(res.warningCount).toBe(0);
    expect(res.unassignedCount).toBe(0);
    expect(res.changedClientDocs).toHaveLength(0);
    expect(res.notifications).toHaveLength(0);
  });

  it('clamps pre-operation timestamps to Operation Day, fires 45d warning once on Day 45, and auto-unassigns on Day 60', () => {
    const baseLead = makeDoc('lead-1', {
      name: 'Omar Prospect',
      status: 'Lead',
      source: 'Social Media',
      assignedTo: 'rep-1',
      salesName: 'Karim Sales',
      lastCommentDate: '2026-10-15T10:00:00.000Z', // Before Operation Day 2027-01-01!
    });

    // Day 30 after 2027-01-01 -> 2027-01-31 -> still inside normal window (0 warnings, 0 unassigns)
    const day30 = sweepStaleLeadAssignments(
      [baseLead],
      users,
      policy,
      '2027-01-31',
      Date.parse('2027-01-31T02:00:00.000Z')
    );
    expect(day30.graceActive).toBe(false);
    expect(day30.warningCount).toBe(0);
    expect(day30.unassignedCount).toBe(0);

    // Day 45 after 2027-01-01 -> 2027-02-15 -> triggers 1.5-month warning alarm!
    const day45 = sweepStaleLeadAssignments(
      [baseLead],
      users,
      policy,
      '2027-02-15',
      Date.parse('2027-02-15T02:00:00.000Z')
    );
    expect(day45.warningCount).toBe(1);
    expect(day45.unassignedCount).toBe(0);
    expect(day45.notifications).toHaveLength(1);
    expect(day45.notifications[0]!.data.userId).toBe('rep-1');
    expect(day45.changedClientDocs[0]!.data.noCommentWarningAnchor).toBe('2027-01-01');

    // Day 46 -> does NOT spam duplicate warning notification for the same anchor
    const day46 = sweepStaleLeadAssignments(
      day45.changedClientDocs,
      users,
      policy,
      '2027-02-16',
      Date.parse('2027-02-16T02:00:00.000Z')
    );
    expect(day46.warningCount).toBe(1);
    expect(day46.notifications).toHaveLength(0);

    // Day 60 after 2027-01-01 -> 2027-03-02 -> automatically unassigns lead and notifies rep + manager!
    const day60 = sweepStaleLeadAssignments(
      day45.changedClientDocs,
      users,
      policy,
      '2027-03-02',
      Date.parse('2027-03-02T02:00:00.000Z')
    );
    expect(day60.unassignedCount).toBe(1);
    expect(day60.changedClientDocs[0]!.data.assignedTo).toBe('');
    expect(day60.changedClientDocs[0]!.data.salesName).toBe('');
    expect(day60.changedClientDocs[0]!.data.previousAssignedTo).toBe('Karim Sales');
    expect(day60.changedClientDocs[0]!.data.previousAssignedUid).toBe('rep-1');
    expect(day60.notifications.some((n) => n.data.userId === 'rep-1')).toBe(true);
    expect(day60.notifications.some((n) => n.data.userId === 'mgr-1')).toBe(true);
  });

  it('strictly excludes Active/Frozen/Hold members, referrals, and non-matching sources, and resets clock on fresh comment', () => {
    const docs: StoredDoc[] = [
      makeDoc('active-mem', {
        name: 'Active Athlete',
        status: 'Active',
        source: 'Social Media',
        assignedTo: 'rep-1',
        lastCommentDate: '2026-08-01T10:00:00.000Z',
      }),
      makeDoc('frozen-mem', {
        name: 'Frozen Athlete',
        status: 'Frozen',
        isFrozen: true,
        source: 'Walk-In',
        assignedTo: 'rep-1',
        lastCommentDate: '2026-08-01T10:00:00.000Z',
      }),
      makeDoc('referral-lead', {
        name: 'VIP Referral',
        status: 'Lead',
        source: 'Referral',
        referredByClientId: 'active-mem',
        assignedTo: 'rep-1',
        lastCommentDate: '2026-08-01T10:00:00.000Z',
      }),
      makeDoc('corp-lead', {
        name: 'Corporate B2B',
        status: 'Lead',
        source: 'Corporate B2B', // Not in autoUnassignSources
        assignedTo: 'rep-1',
        lastCommentDate: '2026-08-01T10:00:00.000Z',
      }),
      makeDoc('commented-lead', {
        name: 'Commented After Warning',
        status: 'Lead',
        source: 'Walk-In',
        assignedTo: 'rep-1',
        lastCommentDate: '2027-02-20T12:00:00.000Z', // Fresh comment resets clock!
      }),
      makeDoc('expired-mem-stale', {
        name: 'Stale Expired Member',
        status: 'Expired',
        source: 'Walk-In',
        assignedTo: 'rep-1',
        lastCommentDate: '2026-09-01T10:00:00.000Z',
      }),
    ];

    const res = sweepStaleLeadAssignments(
      docs,
      users,
      policy,
      '2027-03-05',
      Date.parse('2027-03-05T02:00:00.000Z')
    );

    expect(res.unassignedCount).toBe(1);
    expect(res.changedClientDocs).toHaveLength(1);
    expect(res.changedClientDocs[0]!.id).toBe('expired-mem-stale');
  });
});
