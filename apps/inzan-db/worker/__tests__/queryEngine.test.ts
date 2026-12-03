import { describe, expect, it } from 'vitest';
import {
  applyFieldOps,
  executeQueryInMemory,
  matchesFilter,
  type StoredDoc,
} from '../../shared/queryEngine';

const sampleDocs: StoredDoc[] = [
  {
    id: 'c1',
    data: {
      name: 'Ahmed Ali',
      age: 28,
      status: 'active',
      tags: ['vip', 'boxing'],
      meta: { branch: 'garden8', visits: 12 },
      createdAt: { __type: 'timestamp', seconds: 1700000100, nanoseconds: 0 },
    },
  },
  {
    id: 'c2',
    data: {
      name: 'Ahmed Samir',
      age: 34,
      status: 'frozen',
      tags: ['pt', 'nutrition'],
      meta: { branch: 'sheikh-zayed', visits: 4 },
      createdAt: { __type: 'timestamp', seconds: 1700000200, nanoseconds: 0 },
    },
  },
  {
    id: 'c3',
    data: {
      name: 'Mona Hassan',
      age: 22,
      status: 'active',
      tags: ['yoga'],
      meta: { branch: 'garden8', visits: 25 },
      createdAt: { __type: 'timestamp', seconds: 1700000300, nanoseconds: 0 },
    },
  },
  {
    id: 'c4',
    data: {
      name: 'Ziad Tarek',
      age: 40,
      status: 'expired',
      tags: ['boxing', 'recovery'],
      meta: { branch: 'garden8', visits: 1 },
      createdAt: { __type: 'timestamp', seconds: 1700000400, nanoseconds: 0 },
    },
  },
];

describe('queryEngine filters & ordering', () => {
  it('handles ==, !=, <, <=, >, >=', () => {
    expect(
      executeQueryInMemory(sampleDocs, {
        colPath: 'clients',
        filters: [{ kind: 'where', field: 'status', op: '==', value: 'active' }],
      }).map((d) => d.id)
    ).toEqual(['c1', 'c3']);

    expect(
      executeQueryInMemory(sampleDocs, {
        colPath: 'clients',
        filters: [{ kind: 'where', field: 'status', op: '!=', value: 'active' }],
      }).map((d) => d.id)
    ).toEqual(['c2', 'c4']);

    expect(
      executeQueryInMemory(sampleDocs, {
        colPath: 'clients',
        filters: [
          { kind: 'where', field: 'age', op: '>=', value: 28 },
          { kind: 'where', field: 'age', op: '<', value: 40 },
        ],
      }).map((d) => d.id)
    ).toEqual(['c1', 'c2']);
  });

  it('handles in, not-in, array-contains, array-contains-any', () => {
    expect(
      executeQueryInMemory(sampleDocs, {
        colPath: 'clients',
        filters: [{ kind: 'where', field: 'status', op: 'in', value: ['frozen', 'expired'] }],
      }).map((d) => d.id)
    ).toEqual(['c2', 'c4']);

    expect(
      executeQueryInMemory(sampleDocs, {
        colPath: 'clients',
        filters: [{ kind: 'where', field: 'status', op: 'not-in', value: ['frozen', 'expired'] }],
      }).map((d) => d.id)
    ).toEqual(['c1', 'c3']);

    expect(
      executeQueryInMemory(sampleDocs, {
        colPath: 'clients',
        filters: [{ kind: 'where', field: 'tags', op: 'array-contains', value: 'boxing' }],
      }).map((d) => d.id)
    ).toEqual(['c1', 'c4']);

    expect(
      executeQueryInMemory(sampleDocs, {
        colPath: 'clients',
        filters: [
          { kind: 'where', field: 'tags', op: 'array-contains-any', value: ['yoga', 'pt'] },
        ],
      }).map((d) => d.id)
    ).toEqual(['c2', 'c3']);
  });

  it('handles or() composite filter, dot paths, and __name__', () => {
    const res = executeQueryInMemory(sampleDocs, {
      colPath: 'clients',
      filters: [
        {
          kind: 'or',
          filters: [
            { kind: 'where', field: 'meta.branch', op: '==', value: 'sheikh-zayed' },
            { kind: 'where', field: '__name__', op: 'in', value: ['c3'] },
          ],
        },
      ],
    });
    expect(res.map((d) => d.id)).toEqual(['c2', 'c3']);
  });

  it('handles Timestamp comparisons accurately', () => {
    const res = executeQueryInMemory(sampleDocs, {
      colPath: 'clients',
      filters: [
        {
          kind: 'where',
          field: 'createdAt',
          op: '>=',
          value: { __type: 'timestamp', seconds: 1700000250, nanoseconds: 0 },
        },
      ],
      orderBy: [{ field: 'createdAt', dir: 'desc' }],
    });
    expect(res.map((d) => d.id)).toEqual(['c4', 'c3']);
  });

  it('handles prefix range query (orderBy + startAt + endAt) and limit', () => {
    const res = executeQueryInMemory(sampleDocs, {
      colPath: 'clients',
      orderBy: [{ field: 'name', dir: 'asc' }],
      startBound: { values: ['Ahmed'], inclusive: true },
      endBound: { values: ['Ahmed\uf8ff'], inclusive: true },
      limit: 5,
    });
    expect(res.map((d) => d.id)).toEqual(['c1', 'c2']);
  });

  it('handles startAfter pagination and desc cursors', () => {
    const page1 = executeQueryInMemory(sampleDocs, {
      colPath: 'clients',
      orderBy: [{ field: 'age', dir: 'desc' }],
      limit: 2,
    });
    expect(page1.map((d) => d.id)).toEqual(['c4', 'c2']);

    const page2 = executeQueryInMemory(sampleDocs, {
      colPath: 'clients',
      orderBy: [{ field: 'age', dir: 'desc' }],
      startBound: { values: [34], docId: 'c2', inclusive: false },
      limit: 2,
    });
    expect(page2.map((d) => d.id)).toEqual(['c1', 'c3']);
  });

  it('handles limitToLast', () => {
    const res = executeQueryInMemory(sampleDocs, {
      colPath: 'clients',
      orderBy: [{ field: 'age', dir: 'asc' }],
      limitToLast: 2,
    });
    expect(res.map((d) => d.id)).toEqual(['c2', 'c4']);
  });
});

describe('applyFieldOps mutations', () => {
  it('supports set, merge, update with dot-paths and all sentinels', () => {
    const now = 1700000500123;
    const created = applyFieldOps(
      null,
      {
        name: 'Tariq',
        points: 10,
        tags: ['a', 'b'],
        meta: { visits: 1, tier: 'gold', obsolete: true },
        updatedAt: { __op: 'serverTimestamp' },
      },
      'set',
      now
    );

    expect(created.points).toBe(10);
    expect(created.updatedAt).toEqual({
      __type: 'timestamp',
      seconds: 1700000500,
      nanoseconds: 123_000_000,
    });

    const merged = applyFieldOps(
      created,
      { meta: { branch: 'zayed' }, points: { __op: 'increment', value: 5 } },
      'merge',
      now + 1000
    );
    expect(merged.points).toBe(15);
    expect(merged.meta).toEqual({ visits: 1, tier: 'gold', obsolete: true, branch: 'zayed' });

    const updated = applyFieldOps(
      merged,
      {
        'meta.visits': { __op: 'increment', value: 3 },
        'meta.obsolete': { __op: 'deleteField' },
        tags: { __op: 'arrayUnion', elements: ['b', 'c'] },
      },
      'update',
      now + 2000
    );
    expect((updated.meta as Record<string, unknown>).visits).toBe(4);
    expect('obsolete' in (updated.meta as Record<string, unknown>)).toBe(false);
    expect(updated.tags).toEqual(['a', 'b', 'c']);

    const removed = applyFieldOps(
      updated,
      { tags: { __op: 'arrayRemove', elements: ['a', 'missing'] } },
      'update',
      now + 3000
    );
    expect(removed.tags).toEqual(['b', 'c']);
  });
});
