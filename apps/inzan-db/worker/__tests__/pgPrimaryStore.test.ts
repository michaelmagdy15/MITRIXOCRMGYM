import { describe, expect, it } from 'vitest';
import type { PgPoolFactory } from '../pgClient';
import {
  isTransientPgPrimaryError,
  pgAllocateNextCounter,
  pgApplyMutations,
  pgCheckinLookup,
  pgGetClientsPage,
  pgGetDashboardSummary,
  pgGetMemberBootstrap,
  pgGetReportsSummary,
  pgGetSalesHubSummary,
  pgQueryCollection,
  pgSearchClients,
  resolvePrimaryBackend,
} from '../pgPrimaryStore';

interface RecordedQuery {
  sql: string;
  params: unknown[];
}

function createMockPgPool(
  handler?: (sql: string, params: unknown[]) => { rows: any[]; rowCount: number } | undefined
): {
  poolFactory: PgPoolFactory;
  queries: RecordedQuery[];
} {
  const queries: RecordedQuery[] = [];

  const poolFactory: PgPoolFactory = () => ({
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
  });

  return { poolFactory, queries };
}

const pgEnv = {
  HYPERDRIVE: { connectionString: 'postgres://hyperdrive.local:5432/inzan' },
};

describe('pgPrimaryStore', () => {
  it('resolvePrimaryBackend enables postgres only when PRIMARY_BACKEND="postgres" and connection exists', () => {
    expect(resolvePrimaryBackend({ PRIMARY_BACKEND: 'd1', ...pgEnv })).toBe('d1');
    expect(resolvePrimaryBackend({ PRIMARY_BACKEND: 'postgres' })).toBe('d1');
    expect(resolvePrimaryBackend({ PRIMARY_BACKEND: 'postgres', ...pgEnv })).toBe('postgres');
  });

  it('pgGetDashboardSummary aggregates client KPIs, today check-ins, and payment totals', async () => {
    const mock = createMockPgPool((sql) => {
      if (sql.includes('FROM clients')) {
        return {
          rowCount: 1,
          rows: [
            {
              active_members: '1250',
              nearly_expired_members: '42',
              hold_members: '38',
              expired_members: '840',
              total_leads: '310',
              total_clients: '2480',
            },
          ],
        };
      }
      if (sql.includes('FROM attendance_logs')) {
        return { rowCount: 1, rows: [{ today_check_ins: '187' }] };
      }
      if (sql.includes('FROM payments')) {
        return {
          rowCount: 1,
          rows: [
            {
              month_revenue: '485000',
              month_payments_count: '94',
              today_revenue: '22500',
              today_payments_count: '5',
            },
          ],
        };
      }
      return undefined;
    });

    const summary = await pgGetDashboardSummary(pgEnv, 'inzanathletics', {
      today: '2026-12-16',
      monthPrefix: '2026-12',
      poolFactory: mock.poolFactory,
    });

    expect(summary).toEqual({
      activeMembers: 1250,
      nearlyExpiredMembers: 42,
      holdMembers: 38,
      expiredMembers: 840,
      totalLeads: 310,
      totalClients: 2480,
      todayCheckIns: 187,
      todayRevenue: 22500,
      todayPaymentsCount: 5,
      monthRevenue: 485000,
      monthPaymentsCount: 94,
      today: '2026-12-16',
      monthPrefix: '2026-12',
      source: 'postgres',
    });
    expect(mock.queries.some((q) => q.sql.includes('SET LOCAL ROLE mitrixo_tenant_app'))).toBe(true);
  });

  it('pgSearchClients scores and ranks matches and strips bulky fields unless includeFull=true', async () => {
    const mock = createMockPgPool((sql) => {
      if (sql.includes('FROM clients')) {
        return {
          rowCount: 2,
          rows: [
            {
              doc_id: 'c-other',
              data: {
                name: 'Ahmed Hassan',
                phone: '01099998888',
                memberId: 'INZ-200',
                status: 'Active',
                freezeHistory: [{ days: 7 }],
              },
              created_at: 1000,
              updated_at: 2000,
            },
            {
              doc_id: 'c-exact',
              data: {
                name: 'Ahmed Aly',
                phone: '01012345678',
                memberId: 'INZ-101',
                status: 'Active',
                freezeHistory: [{ days: 3 }],
              },
              created_at: 1000,
              updated_at: 3000,
            },
          ],
        };
      }
      return undefined;
    });

    const res = await pgSearchClients(pgEnv, 'inzanathletics', {
      q: 'INZ-101',
      scope: 'all',
      limit: 10,
      includeFull: false,
      poolFactory: mock.poolFactory,
    });

    expect(res.source).toBe('postgres');
    expect(res.total).toBe(1);
    expect(res.docs[0]?.id).toBe('c-exact');
    expect(res.docs[0]?.data.freezeHistory).toBeUndefined();
    expect(res.docs[0]?.data.freezeCount).toBe(1);
  });

  it('pgCheckinLookup resolves member by barcode/memberId, today attendance, and unpaid debt total', async () => {
    const mock = createMockPgPool((sql) => {
      if (sql.includes('FROM clients')) {
        return {
          rowCount: 1,
          rows: [
            {
              doc_id: 'client-55',
              data: {
                name: 'Kareem Tarek',
                memberId: 'INZ-550',
                barcode: '550055',
                phone: '01012345678',
                status: 'Active',
              },
              created_at: 100,
              updated_at: 200,
            },
          ],
        };
      }
      if (sql.includes('FROM attendance_logs')) {
        return {
          rowCount: 1,
          rows: [
            {
              doc_id: 'att-1',
              data: { clientId: 'client-55', date: '2026-12-16', branch: 'Garden 8' },
              created_at: 500,
              updated_at: 500,
            },
          ],
        };
      }
      if (sql.includes('FROM payments')) {
        return {
          rowCount: 1,
          rows: [{ debt_count: '2', debt_total: '1500' }],
        };
      }
      return undefined;
    });

    const lookup = await pgCheckinLookup(pgEnv, 'inzanathletics', {
      code: 'INZ-550',
      todayIso: '2026-12-16',
      poolFactory: mock.poolFactory,
    });

    expect(lookup.source).toBe('postgres');
    expect(lookup.client?.id).toBe('client-55');
    expect(lookup.checkedInToday).toBe(true);
    expect(lookup.todayCheckIns).toHaveLength(1);
    expect(lookup.unpaidDebtCount).toBe(2);
    expect(lookup.unpaidDebtTotal).toBe(1500);
  });

  it('pgAllocateNextCounter locks counters row FOR UPDATE and atomically increments', async () => {
    const mock = createMockPgPool((sql) => {
      if (sql.includes('FOR UPDATE')) {
        return {
          rowCount: 1,
          rows: [{ data: { value: 104, prefix: 'INZ-' }, created_at: 1000 }],
        };
      }
      return undefined;
    });

    const counter = await pgAllocateNextCounter(pgEnv, 'inzanathletics', 'memberId', {
      prefix: 'INZ-',
      padLength: 4,
      poolFactory: mock.poolFactory,
    });

    expect(counter.value).toBe(105);
    expect(counter.formatted).toBe('INZ-0105');
    expect(counter.source).toBe('postgres');
    expect(mock.queries.some((q) => q.sql.includes('FOR UPDATE'))).toBe(true);
    expect(mock.queries.some((q) => q.sql.includes('INSERT INTO fs_docs_mt'))).toBe(true);
    expect(mock.queries.some((q) => q.sql.includes('INSERT INTO fs_meta_mt'))).toBe(true);
  });

  it('pgApplyMutations merges existing rows, enforces update not-found 404, and handles deletes', async () => {
    const mockNotFound = createMockPgPool();
    const miss = await pgApplyMutations(
      pgEnv,
      'inzanathletics',
      [{ type: 'update', col: 'clients', id: 'missing-1', data: { name: 'Test' } }],
      5000,
      { poolFactory: mockNotFound.poolFactory }
    );
    expect(miss.notFoundError).toContain('No document to update');

    const mockOk = createMockPgPool((sql) => {
      if (sql.includes('FROM clients') && sql.includes('WHERE tenant_id = $1 AND doc_id = $2')) {
        return {
          rowCount: 1,
          rows: [
            {
              doc_id: 'c-1',
              data: { name: 'Omar', status: 'Lead', visits: 1 },
              created_at: 1000,
              updated_at: 2000,
            },
          ],
        };
      }
      return undefined;
    });

    const applied = await pgApplyMutations(
      pgEnv,
      'inzanathletics',
      [
        { type: 'merge', col: 'clients', id: 'c-1', data: { status: 'Active' } },
        { type: 'delete', col: 'guestInvites', id: 'inv-9' },
      ],
      9000,
      { poolFactory: mockOk.poolFactory }
    );

    expect(applied.count).toBe(2);
    expect(applied.results[0]?.data?.name).toBe('Omar');
    expect(applied.results[0]?.data?.status).toBe('Active');
    expect(applied.results[1]?.data).toBeNull();
    expect(mockOk.queries.some((q) => q.sql.includes('INSERT INTO clients'))).toBe(true);
    expect(mockOk.queries.some((q) => q.sql.includes('DELETE FROM fs_docs_mt'))).toBe(true);
  });

  it('pgGetReportsSummary computes revenue breakdowns, clientStats, and chronological attendance byDay', async () => {
    const mock = createMockPgPool((sql) => {
      if (sql.includes('FROM clients')) {
        return {
          rowCount: 1,
          rows: [{ active: '100', nearly_expired: '5', hold: '2', expired: '30', leads: '20', total: '157' }],
        };
      }
      if (sql.includes('total_collected')) {
        return { rowCount: 1, rows: [{ total_collected: '30000', total_transactions: '3' }] };
      }
      if (sql.includes('GROUP BY month_prefix')) {
        return { rowCount: 1, rows: [{ month: '2026-12', revenue: '30000', count: '3' }] };
      }
      if (sql.includes('GROUP BY branch_id')) {
        return { rowCount: 1, rows: [{ branch: 'Garden 8', revenue: '30000', count: '3' }] };
      }
      if (sql.includes('GROUP BY method_lower')) {
        return { rowCount: 1, rows: [{ method: 'card', revenue: '30000', count: '3' }] };
      }
      if (sql.includes('GROUP BY package_category')) {
        return { rowCount: 1, rows: [{ category: 'Membership', revenue: '30000', count: '3' }] };
      }
      if (sql.includes('GROUP BY sales_name_lower')) {
        return { rowCount: 1, rows: [{ sales_rep: 'amr khaled', revenue: '30000', count: '3' }] };
      }
      if (sql.includes('unique_members')) {
        return { rowCount: 1, rows: [{ total_check_ins: '240', unique_members: '80' }] };
      }
      if (sql.includes('GROUP BY date_iso')) {
        return {
          rowCount: 2,
          rows: [
            { date: '2026-12-16', count: '50' },
            { date: '2026-12-15', count: '40' },
          ],
        };
      }
      return undefined;
    });

    const rep = await pgGetReportsSummary(pgEnv, 'inzanathletics', {
      dateFrom: '2026-12-01',
      dateTo: '2026-12-16',
      allTime: false,
      branch: 'all',
      poolFactory: mock.poolFactory,
    });

    expect(rep.source).toBe('postgres');
    expect(rep.clientStats.active).toBe(100);
    expect(rep.revenueSummary).toEqual({ totalCollected: 30000, totalTransactions: 3, avgTicket: 10000 });
    expect(rep.attendanceSummary.byDay.map((d) => d.date)).toEqual(['2026-12-15', '2026-12-16']);
  });

  it('pgGetMemberBootstrap resolves user, primaryClient (slimmed), linkedClients, and check-ins', async () => {
    const mock = createMockPgPool((sql, params) => {
      if (sql.includes('FROM fs_docs_mt')) {
        return {
          rowCount: 1,
          rows: [{ doc_id: 'uid-99', data: { clientDocId: 'c-99', phone: '01012345678' }, created_at: 10, updated_at: 20 }],
        };
      }
      if (sql.includes('FROM clients') && sql.includes('doc_id <> $2')) {
        return {
          rowCount: 1,
          rows: [
            {
              doc_id: 'c-kid',
              data: { name: 'Kid Aly', parentId: 'c-99', status: 'Active', freezeHistory: [{ days: 2 }] },
              created_at: 10,
              updated_at: 20,
            },
          ],
        };
      }
      if (sql.includes('FROM clients') && sql.includes('portal_user_id = $2')) {
        return {
          rowCount: 1,
          rows: [
            {
              doc_id: 'c-99',
              data: {
                name: 'Aly Tarek',
                portalUserId: params[1],
                phone: '01012345678',
                normalized_phone: '01012345678',
                memberId: 'INZ-99',
                freezeHistory: [{ days: 5 }],
              },
              created_at: 10,
              updated_at: 20,
            },
          ],
        };
      }
      if (sql.includes('FROM attendance_logs')) {
        return {
          rowCount: 1,
          rows: [{ doc_id: 'att-99', data: { clientId: 'c-99', date: '2026-12-16' }, created_at: 30, updated_at: 30 }],
        };
      }
      return undefined;
    });

    const boot = await pgGetMemberBootstrap(pgEnv, 'inzanathletics', {
      userUid: 'uid-99',
      userEmail: 'aly@inzan.com',
      poolFactory: mock.poolFactory,
    });

    expect(boot.source).toBe('postgres');
    expect(boot.primaryClient?.id).toBe('c-99');
    expect(boot.primaryClient?.data.freezeHistory).toBeUndefined();
    expect(boot.linkedClients).toHaveLength(1);
    expect(boot.attendances).toHaveLength(1);
  });

  it('pgQueryCollection pushes date range filters, ORDER BY, and LIMIT into SQL', async () => {
    const mock = createMockPgPool((sql) => {
      if (sql.includes('FROM fs_meta_mt')) {
        return { rowCount: 1, rows: [{ version: '14' }] };
      }
      if (sql.includes('FROM attendance_logs')) {
        return {
          rowCount: 1,
          rows: [
            {
              doc_id: 'att-latest',
              data: { clientId: 'c-1', date: '2026-12-16' },
              created_at: 1000,
              updated_at: 2000,
            },
          ],
        };
      }
      return undefined;
    });

    const res = await pgQueryCollection(pgEnv, 'inzanathletics', {
      query: {
        colPath: 'attendance',
        filters: [{ kind: 'where', field: 'date', op: '>=', value: '2026-12-01' }],
        orderBy: [{ field: 'date', dir: 'desc' }],
        limit: 50,
      },
      poolFactory: mock.poolFactory,
    });

    expect(res.docs).toHaveLength(1);
    const selectSql = mock.queries.find((q) => q.sql.includes('FROM attendance_logs'))?.sql || '';
    expect(selectSql).toContain('date_iso >=');
    expect(selectSql).toContain('ORDER BY date_iso DESC NULLS LAST');
    expect(selectSql).toContain('LIMIT 50');
  });

  it('pgQueryCollection strips bulky fields inside Postgres SQL when slimList=true on clients', async () => {
    const mock = createMockPgPool((sql) => {
      if (sql.includes('FROM fs_meta_mt')) {
        return { rowCount: 1, rows: [{ version: '99' }] };
      }
      if (sql.includes('FROM clients')) {
        return {
          rowCount: 1,
          rows: [
            {
              doc_id: 'c-slim',
              data: { name: 'Slim Member', freezeCount: 2 },
              created_at: 10,
              updated_at: 20,
            },
          ],
        };
      }
      return undefined;
    });

    const res = await pgQueryCollection(pgEnv, 'inzanathletics', {
      query: { colPath: 'clients', limit: 25 },
      slimList: true,
      poolFactory: mock.poolFactory,
    });

    expect(res.docs[0]?.id).toBe('c-slim');
    const selectSql = mock.queries.find((q) => q.sql.includes('FROM clients'))?.sql || '';
    expect(selectSql).toContain("data - 'freezeHistory'");
    expect(selectSql).toContain("'rawRedgits'");
  });

  it('isTransientPgPrimaryError triggers D1 fallback on Neon quota or transfer limits', () => {
    expect(isTransientPgPrimaryError(new Error('Your project has exceeded its public network transfer quota'))).toBe(true);
    expect(isTransientPgPrimaryError(new Error('Endpoint is suspended due to compute quota limit'))).toBe(true);
    expect(isTransientPgPrimaryError(new Error('No document to update: clients/abc'))).toBe(false);
  });

  it('pgGetSalesHubSummary computes full bucketCounts, max callsToday, followUpsDueToday, and rep filter', async () => {
    const mock = createMockPgPool((sql) => {
      if (sql.includes('FROM clients')) {
        return {
          rowCount: 1,
          rows: [
            {
              fresh: '295',
              walkin: '10663',
              rotated: '0',
              assigned_by_manager: '75',
              following: '15',
              no_answer: '4060',
              expired_members: '5259',
              out_of_selection: '1054',
              converted: '1380',
              total_leads: '25618',
              total_expired: '5271',
              client_calls_today: '4',
              follow_ups_due_today: '3',
            },
          ],
        };
      }
      if (sql.includes('FROM crm_activity_logs')) {
        return { rowCount: 1, rows: [{ calls_cnt: '7' }] };
      }
      if (sql.includes('FROM fs_docs_mt')) {
        return {
          rowCount: 1,
          rows: [
            {
              data: {
                lastSyncAt: '2026-12-17T07:00:00Z',
                status: 'completed',
                error: null,
              },
            },
          ],
        };
      }
      return undefined;
    });

    const res = await pgGetSalesHubSummary(pgEnv, 'inzanathletics', {
      today: '2026-12-17',
      repId: 'rep-1',
      repName: 'Hazem',
      poolFactory: mock.poolFactory,
    });

    expect(res.source).toBe('postgres');
    expect(res.bucketCounts).toEqual({
      fresh: 295,
      walkin: 10663,
      rotated: 0,
      assigned_by_manager: 75,
      following: 15,
      no_answer: 4060,
      expired_members: 5259,
      out_of_selection: 1054,
      converted: 1380,
    });
    expect(res.callsToday).toBe(7);
    expect(res.followUpsDueToday).toBe(3);
    expect(res.lastRedgitsSyncStatus).toBe('completed');
    const clientQ = mock.queries.find((q) => q.sql.includes('FROM clients'));
    expect(clientQ?.params).toContainEqual(['rep-1', 'hazem']);
  });

  it('pgGetClientsPage applies SQL bucket predicate and SLIM_CLIENT_DATA_SQL', async () => {
    const mock = createMockPgPool((sql) => {
      if (sql.includes('COUNT(*)::bigint AS cnt')) {
        return { rowCount: 1, rows: [{ cnt: '295' }] };
      }
      if (sql.includes('FROM clients')) {
        return {
          rowCount: 1,
          rows: [
            {
              doc_id: 'redgits-34685',
              data: { name: 'Ahmed Ashraf', status: 'Lead', stage: 'New', source: 'Walk-in' },
              created_at: 100,
              updated_at: 200,
            },
          ],
        };
      }
      return undefined;
    });

    const walkinRes = await pgGetClientsPage(pgEnv, 'inzanathletics', {
      status: 'leads',
      bucket: 'walkin',
      today: '2026-12-17',
      page: 1,
      pageSize: 60,
      poolFactory: mock.poolFactory,
    });
    expect(walkinRes.total).toBe(295);
    expect(walkinRes.docs[0]?.id).toBe('redgits-34685');
    const walkinSql = mock.queries.find((q) => q.sql.includes('LIMIT $'))?.sql || '';
    expect(walkinSql).toContain("data - 'freezeHistory'");
    expect(walkinSql).toContain('walk-in');

    const freshRes = await pgGetClientsPage(pgEnv, 'inzanathletics', {
      status: 'leads',
      bucket: 'fresh',
      today: '2026-12-17',
      page: 1,
      pageSize: 60,
      poolFactory: mock.poolFactory,
    });
    expect(freshRes.total).toBe(295);
    const freshCountQ = mock.queries.filter((q) => q.sql.includes('COUNT(*)::bigint AS cnt')).pop();
    expect(freshCountQ?.params).toContain('2026-11-17');
    expect(freshCountQ?.params).toContain('2026-10-18');
    expect(freshCountQ?.params).toContain('2026-12-10');
  });

  it('treats Neon 402 quota and 403 disabled endpoint errors as transient failover errors', () => {
    expect(
      isTransientPgPrimaryError({ status: 402, message: 'Your project has exceeded the compute time quota' })
    ).toBe(true);
    expect(
      isTransientPgPrimaryError({ status: 403, message: 'The endpoint is disabled' })
    ).toBe(true);
    expect(
      isTransientPgPrimaryError({ status: 400, message: 'Malformed filter value' })
    ).toBe(false);
  });
});
