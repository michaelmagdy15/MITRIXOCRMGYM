import { describe, expect, it } from 'vitest';
import { sweepExpiredAndFrozenClients } from '../cronTasks';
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
