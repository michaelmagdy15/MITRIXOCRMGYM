import { describe, expect, it } from 'vitest';
import { withTenantTx, type PgPoolFactory } from '../pgClient';
import { HyperdriveSecondaryStore } from '../secondaryStore';
import { bookOrLeaveClassAtomic } from '../classBookingTx';
import { inferTenantIdFromHostname, resolveTenantContext } from '../auth';

interface RecordedQuery {
  sql: string;
  params: unknown[];
}

function createMockPgPool(
  handler?: (sql: string, params: unknown[]) => { rows: any[]; rowCount: number } | undefined
): {
  poolFactory: PgPoolFactory;
  queries: RecordedQuery[];
  connectedUrls: string[];
} {
  const queries: RecordedQuery[] = [];
  const connectedUrls: string[] = [];

  const poolFactory: PgPoolFactory = (connectionString: string) => {
    connectedUrls.push(connectionString);
    return {
      async connect() {
        return {
          async query<R = any>(text: string, values: unknown[] = []) {
            queries.push({ sql: text, params: values });
            const custom = handler?.(text, values);
            if (custom) return custom as { rows: R[]; rowCount: number };
            return { rows: [] as R[], rowCount: 0 };
          },
          release() {},
        };
      },
      async end() {},
    };
  };

  return { poolFactory, queries, connectedUrls };
}

describe('Phase 1 & 2 Multi-Tenant Postgres + Hyperdrive Migration', () => {
  it('withTenantTx connects via HYPERDRIVE.connectionString, sets LOCAL app.current_tenant, and commits/rolls back', async () => {
    const mock = createMockPgPool();
    const env = {
      HYPERDRIVE: { connectionString: 'postgres://hyperdrive.local:5432/inzan' },
      NEON_DATABASE_URL: 'postgres://fallback.neon.tech/inzan',
    };

    const res = await withTenantTx(
      env,
      'inzanathletics',
      async (tx, tid) => {
        await tx.query('SELECT * FROM clients WHERE tenant_id = $1', [tid]);
        return tid;
      },
      { poolFactory: mock.poolFactory }
    );

    expect(res).toBe('inzanathletics');
    expect(mock.connectedUrls[0]).toBe('postgres://hyperdrive.local:5432/inzan');
    expect(mock.queries[0]!.sql).toBe('BEGIN');
    expect(mock.queries[1]!.sql).toBe('SET LOCAL ROLE mitrixo_tenant_app');
    expect(mock.queries[2]!.sql).toContain("set_config('app.current_tenant', $1, true)");
    expect(mock.queries[2]!.params).toEqual(['inzanathletics']);
    expect(mock.queries[4]!.sql).toBe('COMMIT');

    // Rollback on failure
    const failMock = createMockPgPool();
    await expect(
      withTenantTx(
        env,
        'strike',
        async () => {
          throw new Error('boom');
        },
        { poolFactory: failMock.poolFactory }
      )
    ).rejects.toThrow('boom');
    expect(failMock.queries.some((q) => q.sql === 'ROLLBACK')).toBe(true);
  });

  it('HyperdriveSecondaryStore dual-writes clients, attendance, payments, CRM logs, classSchedules, and fs_docs_mt', async () => {
    const mock = createMockPgPool();
    const store = new HyperdriveSecondaryStore(
      { HYPERDRIVE: { connectionString: 'postgres://hyperdrive.local:5432/inzan' } },
      'inzanathletics',
      { poolFactory: mock.poolFactory }
    );

    const out = await store.applyOps(
      [
        {
          type: 'set',
          col: 'clients',
          id: 'c-1',
          data: { name: 'Karim Athlete', phone: '+201012345678', status: 'Active', memberId: '1042' },
        },
        {
          type: 'set',
          col: 'attendance',
          id: 'att-1',
          data: { clientId: 'c-1', date: '2026-12-16', checkedInAt: '2026-12-16T09:00:00.000Z' },
        },
        {
          type: 'set',
          col: 'payments',
          id: 'pay-1',
          data: { clientId: 'c-1', amount: 6500, amount_paid: 4000, date: '2026-12-16', status: 'partial' },
        },
        {
          type: 'set',
          col: 'clients/c-1/comments',
          id: 'cmt-1',
          data: { text: 'Confirmed PT tour', author: 'Abqar', date: '2026-12-16T10:00:00.000Z' },
        },
        {
          type: 'set',
          col: 'classSchedules',
          id: 'cls-sgf-1',
          data: { name: 'SGF 1:6 Platform', capacity: 6, attendees: ['c-1'], waitlist: [] },
        },
        {
          type: 'set',
          col: 'packages',
          id: 'pkg-1',
          data: { name: 'Annual VIP', price: 24000 },
        },
      ],
      1700000000000
    );

    expect(out.count).toBe(6);
    const sqlTextAll = mock.queries.map((q) => q.sql).join('\n');
    expect(sqlTextAll).toContain('INSERT INTO clients');
    expect(sqlTextAll).toContain('INSERT INTO attendance_logs');
    expect(sqlTextAll).toContain('INSERT INTO payments');
    expect(sqlTextAll).toContain('INSERT INTO crm_activity_logs');
    expect(sqlTextAll).toContain('INSERT INTO class_schedules');
    expect(sqlTextAll).toContain('INSERT INTO fs_docs_mt');
    expect(sqlTextAll).toContain('INSERT INTO fs_meta_mt');
  });

  it('bookOrLeaveClassAtomic locks class_schedules FOR UPDATE, enforces 1:6 capacity, and FIFO-promotes waitlist', async () => {
    let state = {
      capacity: 6,
      booked_count: 5,
      waitlist_count: 0,
      attendees: ['m1', 'm2', 'm3', 'm4', 'm5'],
      waitlist: [] as string[],
      data: { name: 'SGF Platform 1:6', capacity: 6 },
    };

    const mock = createMockPgPool((sql, params) => {
      if (sql.includes('FROM class_schedules') && sql.includes('FOR UPDATE')) {
        return { rows: [{ ...state }], rowCount: 1 };
      }
      if (sql.includes('UPDATE class_schedules') && sql.includes('SET booked_count = $3')) {
        state = {
          ...state,
          booked_count: Number(params[2]),
          waitlist_count: Number(params[3]),
          attendees: JSON.parse(String(params[4])),
          waitlist: JSON.parse(String(params[5])),
          data: JSON.parse(String(params[6])),
        };
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('UPDATE class_schedules') && sql.includes('SET waitlist_count = $3')) {
        state = {
          ...state,
          waitlist_count: Number(params[2]),
          waitlist: JSON.parse(String(params[3])),
          data: JSON.parse(String(params[4])),
        };
        return { rows: [], rowCount: 1 };
      }
      return undefined;
    });

    const env = { HYPERDRIVE: { connectionString: 'postgres://hyperdrive.local:5432/inzan' } };

    // 6th member claims the final 1:6 platform spot
    const sixth = await bookOrLeaveClassAtomic(
      env,
      { tenantId: 'inzanathletics', classId: 'cls-1', clientId: 'm6', action: 'join' },
      { poolFactory: mock.poolFactory }
    );
    expect(sixth.ok).toBe(true);
    expect(sixth.status).toBe('booked');
    expect(sixth.bookedCount).toBe(6);
    expect(mock.queries.some((q) => q.sql.includes('FOR UPDATE'))).toBe(true);

    // 7th member cannot exceed 6/6 capacity -> waitlisted (or rejected when allowWaitlist=false)
    const seventhReject = await bookOrLeaveClassAtomic(
      env,
      {
        tenantId: 'inzanathletics',
        classId: 'cls-1',
        clientId: 'm7',
        action: 'join',
        allowWaitlist: false,
      },
      { poolFactory: mock.poolFactory }
    );
    expect(seventhReject.ok).toBe(false);
    expect(seventhReject.status).toBe('capacity_full');
    expect(seventhReject.bookedCount).toBe(6);

    const seventhWait = await bookOrLeaveClassAtomic(
      env,
      { tenantId: 'inzanathletics', classId: 'cls-1', clientId: 'm7', action: 'join' },
      { poolFactory: mock.poolFactory }
    );
    expect(seventhWait.ok).toBe(true);
    expect(seventhWait.status).toBe('waitlisted');
    expect(seventhWait.bookedCount).toBe(6);
    expect(seventhWait.waitlistCount).toBe(1);

    // m2 leaves -> m7 is atomically FIFO-promoted into the 6th spot while holding FOR UPDATE
    const leaveRes = await bookOrLeaveClassAtomic(
      env,
      { tenantId: 'inzanathletics', classId: 'cls-1', clientId: 'm2', action: 'leave' },
      { poolFactory: mock.poolFactory }
    );
    expect(leaveRes.ok).toBe(true);
    expect(leaveRes.promotedClientId).toBe('m7');
    expect(leaveRes.bookedCount).toBe(6);
    expect(leaveRes.waitlistCount).toBe(0);
    expect(leaveRes.attendees).toContain('m7');
    expect(leaveRes.attendees).not.toContain('m2');
  });

  it('resolveTenantContext resolves dynamic tenants by claim, project, or hostname and blocks spoofing', () => {
    expect(inferTenantIdFromHostname('admin.inzanathletics.com')).toBe('inzanathletics');
    expect(inferTenantIdFromHostname('strike-egy.com')).toBe('strike');
    expect(inferTenantIdFromHostname('vbt.mitrixo.com')).toBe('vbt');
    expect(inferTenantIdFromHostname('goldsgym.mitrixo.com')).toBe('goldsgym');

    const reqClaim = new Request('https://api.mitrixo.com/v1/query', {
      headers: { 'x-tenant-id': 'goldsgym' },
    });
    const ctx = resolveTenantContext({
      request: reqClaim,
      verifiedUser: {
        uid: 'u1',
        projectId: 'goldsgym-prod',
        tenantId: 'goldsgym',
        claims: { tenant_id: 'goldsgym' },
      },
    });
    expect(ctx.tenantId).toBe('goldsgym');
    expect(ctx.source).toBe('jwt_claim');

    // Cross-tenant header spoofing against verified claim must throw
    const spoofReq = new Request('https://db.inzanathletics.com/v1/query', {
      headers: { 'x-tenant-id': 'inzanathletics' },
    });
    expect(() =>
      resolveTenantContext({
        request: spoofReq,
        verifiedUser: {
          uid: 'u2',
          projectId: 'strike-production-f5242',
          tenantId: 'strike',
          claims: { tenant_id: 'strike' },
        },
      })
    ).toThrow(/Cross-tenant access denied/);
  });
});
