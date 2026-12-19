import { neon } from '@neondatabase/serverless';
import { applyFieldOps, type StoredDoc } from './queryEngine';
import {
  deleteNormalizedBatch,
  upsertNormalizedBatch,
  type GenericPgExec,
} from './normalizedPgWriter';
import {
  normalizeTenantId,
  withTenantTx,
  type HyperdriveBinding,
  type PgPoolFactory,
  type PgTxClient,
} from '../worker/pgClient';

export interface SecondaryMutationOp {
  type: 'set' | 'merge' | 'update' | 'delete';
  col: string;
  id: string;
  data?: Record<string, unknown>;
}

export interface BulkSecondaryDoc {
  col: string;
  id: string;
  data: Record<string, unknown>;
  createdAt?: number;
  updatedAt?: number;
}

export interface BulkSecondaryMeta {
  col: string;
  version: number;
  updatedAt: number;
}

export interface SecondaryPingResult {
  ok: boolean;
  configured: boolean;
  provider: 'neon-postgres' | 'hyperdrive-postgres';
  latencyMs: number;
  error?: string;
}

export interface SecondaryStore {
  readonly provider: 'neon-postgres' | 'hyperdrive-postgres';
  readonly tenantId: string;
  ping(): Promise<SecondaryPingResult>;
  getDoc(col: string, id: string): Promise<StoredDoc | null>;
  getManyDocs(col: string, ids: string[]): Promise<Map<string, StoredDoc>>;
  queryCollection(col: string): Promise<StoredDoc[]>;
  getMetaVersions(cols: string[]): Promise<Record<string, number>>;
  applyOps(
    ops: SecondaryMutationOp[],
    nowMs?: number
  ): Promise<{ count: number; notFoundError?: string }>;
  upsertBulkDocs(docs: BulkSecondaryDoc[]): Promise<number>;
  upsertMeta(rows: BulkSecondaryMeta[]): Promise<number>;
  listUpdatedSince(sinceMs: number, limit?: number): Promise<BulkSecondaryDoc[]>;
}

function parseJsonbData(raw: unknown): Record<string, unknown> {
  if (typeof raw === 'string') {
    return JSON.parse(raw) as Record<string, unknown>;
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  return {};
}

async function applyOpsAgainstExecutor(
  execRows: <R>(sqlText: string, params: unknown[]) => Promise<R[]>,
  tenantId: string,
  ops: SecondaryMutationOp[],
  nowMs = Date.now()
): Promise<{ count: number; notFoundError?: string }> {
  if (ops.length === 0) return { count: 0 };

  const idsNeedingReadByCol = new Map<string, Set<string>>();
  for (const op of ops) {
    if (op.type === 'merge' || op.type === 'update') {
      let set = idsNeedingReadByCol.get(op.col);
      if (!set) {
        set = new Set<string>();
        idsNeedingReadByCol.set(op.col, set);
      }
      set.add(op.id);
    }
  }

  const docCache = new Map<string, StoredDoc>();
  for (const [col, idSet] of idsNeedingReadByCol.entries()) {
    const ids = Array.from(idSet);
    if (ids.length === 0) continue;
    const rows = await execRows<{
      doc_id: string;
      data: unknown;
      created_at: string | number;
      updated_at: string | number;
    }>(
      `SELECT doc_id, data, created_at, updated_at
       FROM fs_docs
       WHERE col_path = $1 AND doc_id = ANY($2::text[])`,
      [col, ids]
    );
    for (const row of rows) {
      docCache.set(`${col}::${row.doc_id}`, {
        id: row.doc_id,
        data: parseJsonbData(row.data),
        createdAt: Number(row.created_at),
        updatedAt: Number(row.updated_at),
      });
    }
  }

  const pendingUpserts = new Map<string, BulkSecondaryDoc>();
  const pendingDeletes = new Map<string, { col: string; id: string }>();
  const touchedCols = new Set<string>();

  for (const op of ops) {
    touchedCols.add(op.col);
    const key = `${op.col}::${op.id}`;

    if (op.type === 'delete') {
      pendingUpserts.delete(key);
      docCache.delete(key);
      pendingDeletes.set(key, { col: op.col, id: op.id });
      continue;
    }

    const existing = docCache.get(key) ?? null;
    if (op.type === 'update' && !existing) {
      return { count: 0, notFoundError: `No document to update: ${op.col}/${op.id}` };
    }

    const nextData = applyFieldOps(
      op.type === 'set' ? null : existing?.data ?? null,
      op.data ?? {},
      op.type,
      nowMs
    );
    const createdAt = existing?.createdAt ?? nowMs;

    docCache.set(key, { id: op.id, data: nextData, createdAt, updatedAt: nowMs });
    pendingDeletes.delete(key);
    pendingUpserts.set(key, {
      col: op.col,
      id: op.id,
      data: nextData,
      createdAt,
      updatedAt: nowMs,
    });
  }

  const upserts = Array.from(pendingUpserts.values());
  const deletes = Array.from(pendingDeletes.values());

  // 1. Legacy fs_docs / fs_meta mirror (kept live until Phase 3 D1 cutover verification)
  for (let i = 0; i < upserts.length; i += 100) {
    const chunk = upserts.slice(i, i + 100);
    await execRows(
      `INSERT INTO fs_docs (col_path, doc_id, data, created_at, updated_at)
       SELECT t.col_path, t.doc_id, t.data::jsonb, t.created_at, t.updated_at
       FROM UNNEST($1::text[], $2::text[], $3::text[], $4::bigint[], $5::bigint[])
         AS t(col_path, doc_id, data, created_at, updated_at)
       ON CONFLICT (col_path, doc_id) DO UPDATE SET
         data = EXCLUDED.data,
         updated_at = EXCLUDED.updated_at`,
      [
        chunk.map((d) => d.col),
        chunk.map((d) => d.id),
        chunk.map((d) => JSON.stringify(d.data ?? {})),
        chunk.map((d) => Number(d.createdAt ?? nowMs)),
        chunk.map((d) => Number(d.updatedAt ?? nowMs)),
      ]
    );
  }

  for (let i = 0; i < deletes.length; i += 100) {
    const slice = deletes.slice(i, i + 100);
    await execRows(
      `DELETE FROM fs_docs d
       USING UNNEST($1::text[], $2::text[]) AS t(col_path, doc_id)
       WHERE d.col_path = t.col_path AND d.doc_id = t.doc_id`,
      [slice.map((d) => d.col), slice.map((d) => d.id)]
    );
  }

  if (touchedCols.size > 0) {
    await execRows(
      `INSERT INTO fs_meta (col_path, version, updated_at)
       SELECT c, 1, $2
       FROM UNNEST($1::text[]) AS c
       ON CONFLICT (col_path) DO UPDATE SET
         version = fs_meta.version + 1,
         updated_at = EXCLUDED.updated_at`,
      [Array.from(touchedCols), nowMs]
    );
  }

  // 2. Normalized Multi-Tenant Dual-Write (clients, attendance_logs, payments, crm_activity_logs, class_schedules, fs_docs_mt)
  const genericExec: GenericPgExec = async (sqlText, params) => {
    await execRows(sqlText, params);
  };

  if (upserts.length > 0) {
    await upsertNormalizedBatch(
      genericExec,
      tenantId,
      upserts.map((u) => ({
        col: u.col,
        id: u.id,
        data: u.data,
        createdAt: Number(u.createdAt ?? nowMs),
        updatedAt: Number(u.updatedAt ?? nowMs),
      })),
      { nowMs, bumpMetaMt: true }
    );
  }
  if (deletes.length > 0) {
    await deleteNormalizedBatch(genericExec, tenantId, deletes);
  }

  return { count: ops.length };
}

/**
 * Pooled PostgreSQL store backed by Cloudflare Hyperdrive (`env.HYPERDRIVE.connectionString`)
 * and `withTenantTx` (`SET LOCAL app.current_tenant` RLS enforcement).
 */
export class HyperdriveSecondaryStore implements SecondaryStore {
  readonly provider = 'hyperdrive-postgres' as const;
  readonly tenantId: string;
  private readonly env: { HYPERDRIVE?: HyperdriveBinding; NEON_DATABASE_URL?: string };
  private readonly poolFactory?: PgPoolFactory;

  constructor(
    env: { HYPERDRIVE?: HyperdriveBinding; NEON_DATABASE_URL?: string },
    tenantId = 'inzanathletics',
    options?: { poolFactory?: PgPoolFactory }
  ) {
    this.env = env;
    this.tenantId = normalizeTenantId(tenantId);
    this.poolFactory = options?.poolFactory;
  }

  private runInTx<T>(fn: (tx: PgTxClient, resolvedTenant: string) => Promise<T>): Promise<T> {
    return withTenantTx(this.env, this.tenantId, fn, { poolFactory: this.poolFactory });
  }

  async ping(): Promise<SecondaryPingResult> {
    const startedAt = Date.now();
    try {
      await this.runInTx(async (tx) => {
        await tx.query('SELECT 1 AS ok');
      });
      return {
        ok: true,
        configured: true,
        provider: this.provider,
        latencyMs: Date.now() - startedAt,
      };
    } catch (err) {
      return {
        ok: false,
        configured: true,
        provider: this.provider,
        latencyMs: Date.now() - startedAt,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async getDoc(col: string, id: string): Promise<StoredDoc | null> {
    return this.runInTx(async (tx) => {
      const res = await tx.query<{
        doc_id: string;
        data: unknown;
        created_at: string | number;
        updated_at: string | number;
      }>(
        `SELECT doc_id, data, created_at, updated_at
         FROM fs_docs
         WHERE col_path = $1 AND doc_id = $2
         LIMIT 1`,
        [col, id]
      );
      const row = res.rows[0];
      if (!row) return null;
      return {
        id: row.doc_id,
        data: parseJsonbData(row.data),
        createdAt: Number(row.created_at),
        updatedAt: Number(row.updated_at),
      };
    });
  }

  async getManyDocs(col: string, ids: string[]): Promise<Map<string, StoredDoc>> {
    const map = new Map<string, StoredDoc>();
    if (ids.length === 0) return map;
    return this.runInTx(async (tx) => {
      const res = await tx.query<{
        doc_id: string;
        data: unknown;
        created_at: string | number;
        updated_at: string | number;
      }>(
        `SELECT doc_id, data, created_at, updated_at
         FROM fs_docs
         WHERE col_path = $1 AND doc_id = ANY($2::text[])`,
        [col, ids]
      );
      for (const row of res.rows) {
        map.set(row.doc_id, {
          id: row.doc_id,
          data: parseJsonbData(row.data),
          createdAt: Number(row.created_at),
          updatedAt: Number(row.updated_at),
        });
      }
      return map;
    });
  }

  async queryCollection(col: string): Promise<StoredDoc[]> {
    return this.runInTx(async (tx) => {
      const res = await tx.query<{
        doc_id: string;
        data: unknown;
        created_at: string | number;
        updated_at: string | number;
      }>(`SELECT doc_id, data, created_at, updated_at FROM fs_docs WHERE col_path = $1`, [col]);
      return res.rows.map((row) => ({
        id: row.doc_id,
        data: parseJsonbData(row.data),
        createdAt: Number(row.created_at),
        updatedAt: Number(row.updated_at),
      }));
    });
  }

  async getMetaVersions(cols: string[]): Promise<Record<string, number>> {
    const versions: Record<string, number> = {};
    for (const c of cols) versions[c] = 0;
    if (cols.length === 0) return versions;
    return this.runInTx(async (tx) => {
      const res = await tx.query<{ col_path: string; version: string | number }>(
        `SELECT col_path, version FROM fs_meta WHERE col_path = ANY($1::text[])`,
        [cols]
      );
      for (const row of res.rows) {
        versions[row.col_path] = Number(row.version) || 0;
      }
      return versions;
    });
  }

  async applyOps(
    ops: SecondaryMutationOp[],
    nowMs = Date.now()
  ): Promise<{ count: number; notFoundError?: string }> {
    if (ops.length === 0) return { count: 0 };
    return this.runInTx(async (tx, resolvedTenant) =>
      applyOpsAgainstExecutor(
        async <R>(sqlText: string, params: unknown[]) => {
          const r = await tx.query<R & Record<string, unknown>>(sqlText, params);
          return r.rows as R[];
        },
        resolvedTenant,
        ops,
        nowMs
      )
    );
  }

  async upsertBulkDocs(docs: BulkSecondaryDoc[]): Promise<number> {
    if (docs.length === 0) return 0;
    const nowFallback = Date.now();
    return this.runInTx(async (tx, resolvedTenant) => {
      for (let i = 0; i < docs.length; i += 100) {
        const chunk = docs.slice(i, i + 100);
        await tx.query(
          `INSERT INTO fs_docs (col_path, doc_id, data, created_at, updated_at)
           SELECT t.col_path, t.doc_id, t.data::jsonb, t.created_at, t.updated_at
           FROM UNNEST($1::text[], $2::text[], $3::text[], $4::bigint[], $5::bigint[])
             AS t(col_path, doc_id, data, created_at, updated_at)
           ON CONFLICT (col_path, doc_id) DO UPDATE SET
             data = EXCLUDED.data,
             updated_at = EXCLUDED.updated_at`,
          [
            chunk.map((d) => d.col),
            chunk.map((d) => d.id),
            chunk.map((d) => JSON.stringify(d.data ?? {})),
            chunk.map((d) => Number(d.createdAt ?? nowFallback)),
            chunk.map((d) => Number(d.updatedAt ?? nowFallback)),
          ]
        );
      }

      await upsertNormalizedBatch(
        async (sqlText, params) => {
          await tx.query(sqlText, params);
        },
        resolvedTenant,
        docs.map((d) => ({
          col: d.col,
          id: d.id,
          data: d.data ?? {},
          createdAt: Number(d.createdAt ?? nowFallback),
          updatedAt: Number(d.updatedAt ?? nowFallback),
        })),
        { nowMs: nowFallback, bumpMetaMt: true }
      );
      return docs.length;
    });
  }

  async upsertMeta(rows: BulkSecondaryMeta[]): Promise<number> {
    if (rows.length === 0) return 0;
    return this.runInTx(async (tx, resolvedTenant) => {
      const cols = rows.map((r) => r.col);
      const versions = rows.map((r) => Number(r.version) || 1);
      const updatedAts = rows.map((r) => Number(r.updatedAt) || Date.now());
      await tx.query(
        `INSERT INTO fs_meta (col_path, version, updated_at)
         SELECT t.col_path, t.version, t.updated_at
         FROM UNNEST($1::text[], $2::bigint[], $3::bigint[])
           AS t(col_path, version, updated_at)
         ON CONFLICT (col_path) DO UPDATE SET
           version = GREATEST(fs_meta.version, EXCLUDED.version),
           updated_at = GREATEST(fs_meta.updated_at, EXCLUDED.updated_at)`,
        [cols, versions, updatedAts]
      );
      await tx.query(
        `INSERT INTO fs_meta_mt (tenant_id, col_path, version, updated_at)
         SELECT $1, t.col_path, t.version, t.updated_at
         FROM UNNEST($2::text[], $3::bigint[], $4::bigint[])
           AS t(col_path, version, updated_at)
         ON CONFLICT (tenant_id, col_path) DO UPDATE SET
           version = GREATEST(fs_meta_mt.version, EXCLUDED.version),
           updated_at = GREATEST(fs_meta_mt.updated_at, EXCLUDED.updated_at)`,
        [resolvedTenant, cols, versions, updatedAts]
      );
      return rows.length;
    });
  }

  async listUpdatedSince(sinceMs: number, limit = 400): Promise<BulkSecondaryDoc[]> {
    const safeLimit = Math.max(1, Math.min(1000, Math.floor(limit)));
    return this.runInTx(async (tx) => {
      const res = await tx.query<{
        col_path: string;
        doc_id: string;
        data: unknown;
        created_at: string | number;
        updated_at: string | number;
      }>(
        `SELECT col_path, doc_id, data, created_at, updated_at
         FROM fs_docs
         WHERE updated_at >= $1
         ORDER BY updated_at ASC
         LIMIT $2`,
        [sinceMs, safeLimit]
      );
      return res.rows.map((row) => ({
        col: row.col_path,
        id: row.doc_id,
        data: parseJsonbData(row.data),
        createdAt: Number(row.created_at),
        updatedAt: Number(row.updated_at),
      }));
    });
  }
}

export class NeonHttpSecondaryStore implements SecondaryStore {
  readonly provider = 'neon-postgres' as const;
  readonly tenantId: string;
  private readonly sql: ReturnType<typeof neon>;

  constructor(connectionString: string, tenantId = 'inzanathletics') {
    this.sql = neon(connectionString);
    this.tenantId = normalizeTenantId(tenantId);
  }

  private async withHttpTenant<T>(
    fn: (execRows: <R>(sqlText: string, params: unknown[]) => Promise<R[]>) => Promise<T>
  ): Promise<T> {
    return fn(async <R>(sqlText: string, params: unknown[]) => {
      // Stateless Neon HTTP runs each query in its own connection; for RLS-protected tables,
      // wrap mutations/queries with set_config CTE when needed or via transaction batch.
      const results = await this.sql.transaction([
        this.sql.query(`SELECT set_config('app.current_tenant', $1, true)`, [this.tenantId]),
        this.sql.query(sqlText, params),
      ]);
      return (results[1] as unknown as R[]) ?? [];
    });
  }

  async ping(): Promise<SecondaryPingResult> {
    const startedAt = Date.now();
    try {
      await this.sql.query('SELECT 1 AS ok');
      return {
        ok: true,
        configured: true,
        provider: this.provider,
        latencyMs: Date.now() - startedAt,
      };
    } catch (err) {
      return {
        ok: false,
        configured: true,
        provider: this.provider,
        latencyMs: Date.now() - startedAt,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async getDoc(col: string, id: string): Promise<StoredDoc | null> {
    const rows = (await this.sql.query(
      `SELECT doc_id, data, created_at, updated_at
       FROM fs_docs
       WHERE col_path = $1 AND doc_id = $2
       LIMIT 1`,
      [col, id]
    )) as Array<{
      doc_id: string;
      data: unknown;
      created_at: string | number;
      updated_at: string | number;
    }>;

    const row = rows[0];
    if (!row) return null;
    return {
      id: row.doc_id,
      data: parseJsonbData(row.data),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    };
  }

  async getManyDocs(col: string, ids: string[]): Promise<Map<string, StoredDoc>> {
    const map = new Map<string, StoredDoc>();
    if (ids.length === 0) return map;

    const rows = (await this.sql.query(
      `SELECT doc_id, data, created_at, updated_at
       FROM fs_docs
       WHERE col_path = $1 AND doc_id = ANY($2::text[])`,
      [col, ids]
    )) as Array<{
      doc_id: string;
      data: unknown;
      created_at: string | number;
      updated_at: string | number;
    }>;

    for (const row of rows) {
      map.set(row.doc_id, {
        id: row.doc_id,
        data: parseJsonbData(row.data),
        createdAt: Number(row.created_at),
        updatedAt: Number(row.updated_at),
      });
    }
    return map;
  }

  async queryCollection(col: string): Promise<StoredDoc[]> {
    const rows = (await this.sql.query(
      `SELECT doc_id, data, created_at, updated_at
       FROM fs_docs
       WHERE col_path = $1`,
      [col]
    )) as Array<{
      doc_id: string;
      data: unknown;
      created_at: string | number;
      updated_at: string | number;
    }>;

    return rows.map((row) => ({
      id: row.doc_id,
      data: parseJsonbData(row.data),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    }));
  }

  async getMetaVersions(cols: string[]): Promise<Record<string, number>> {
    const versions: Record<string, number> = {};
    for (const c of cols) versions[c] = 0;
    if (cols.length === 0) return versions;

    const rows = (await this.sql.query(
      `SELECT col_path, version
       FROM fs_meta
       WHERE col_path = ANY($1::text[])`,
      [cols]
    )) as Array<{ col_path: string; version: string | number }>;

    for (const row of rows) {
      versions[row.col_path] = Number(row.version) || 0;
    }
    return versions;
  }

  async applyOps(
    ops: SecondaryMutationOp[],
    nowMs = Date.now()
  ): Promise<{ count: number; notFoundError?: string }> {
    return this.withHttpTenant((execRows) =>
      applyOpsAgainstExecutor(execRows, this.tenantId, ops, nowMs)
    );
  }

  async upsertBulkDocs(docs: BulkSecondaryDoc[]): Promise<number> {
    if (docs.length === 0) return 0;
    const nowFallback = Date.now();
    await this.withHttpTenant(async (execRows) => {
      for (let i = 0; i < docs.length; i += 100) {
        const chunk = docs.slice(i, i + 100);
        await execRows(
          `INSERT INTO fs_docs (col_path, doc_id, data, created_at, updated_at)
           SELECT t.col_path, t.doc_id, t.data::jsonb, t.created_at, t.updated_at
           FROM UNNEST($1::text[], $2::text[], $3::text[], $4::bigint[], $5::bigint[])
             AS t(col_path, doc_id, data, created_at, updated_at)
           ON CONFLICT (col_path, doc_id) DO UPDATE SET
             data = EXCLUDED.data,
             updated_at = EXCLUDED.updated_at`,
          [
            chunk.map((d) => d.col),
            chunk.map((d) => d.id),
            chunk.map((d) => JSON.stringify(d.data ?? {})),
            chunk.map((d) => Number(d.createdAt ?? nowFallback)),
            chunk.map((d) => Number(d.updatedAt ?? nowFallback)),
          ]
        );
      }

      await upsertNormalizedBatch(
        async (sqlText, params) => {
          await execRows(sqlText, params);
        },
        this.tenantId,
        docs.map((d) => ({
          col: d.col,
          id: d.id,
          data: d.data ?? {},
          createdAt: Number(d.createdAt ?? nowFallback),
          updatedAt: Number(d.updatedAt ?? nowFallback),
        })),
        { nowMs: nowFallback, bumpMetaMt: true }
      );
    });
    return docs.length;
  }

  async upsertMeta(rows: BulkSecondaryMeta[]): Promise<number> {
    if (rows.length === 0) return 0;
    const cols = rows.map((r) => r.col);
    const versions = rows.map((r) => Number(r.version) || 1);
    const updatedAts = rows.map((r) => Number(r.updatedAt) || Date.now());
    await this.withHttpTenant(async (execRows) => {
      await execRows(
        `INSERT INTO fs_meta (col_path, version, updated_at)
         SELECT t.col_path, t.version, t.updated_at
         FROM UNNEST($1::text[], $2::bigint[], $3::bigint[])
           AS t(col_path, version, updated_at)
         ON CONFLICT (col_path) DO UPDATE SET
           version = GREATEST(fs_meta.version, EXCLUDED.version),
           updated_at = GREATEST(fs_meta.updated_at, EXCLUDED.updated_at)`,
        [cols, versions, updatedAts]
      );
      await execRows(
        `INSERT INTO fs_meta_mt (tenant_id, col_path, version, updated_at)
         SELECT $1, t.col_path, t.version, t.updated_at
         FROM UNNEST($2::text[], $3::bigint[], $4::bigint[])
           AS t(col_path, version, updated_at)
         ON CONFLICT (tenant_id, col_path) DO UPDATE SET
           version = GREATEST(fs_meta_mt.version, EXCLUDED.version),
           updated_at = GREATEST(fs_meta_mt.updated_at, EXCLUDED.updated_at)`,
        [this.tenantId, cols, versions, updatedAts]
      );
    });
    return rows.length;
  }

  async listUpdatedSince(sinceMs: number, limit = 400): Promise<BulkSecondaryDoc[]> {
    const safeLimit = Math.max(1, Math.min(1000, Math.floor(limit)));
    const rows = (await this.sql.query(
      `SELECT col_path, doc_id, data, created_at, updated_at
       FROM fs_docs
       WHERE updated_at >= $1
       ORDER BY updated_at ASC
       LIMIT $2`,
      [sinceMs, safeLimit]
    )) as Array<{
      col_path: string;
      doc_id: string;
      data: unknown;
      created_at: string | number;
      updated_at: string | number;
    }>;

    return rows.map((row) => ({
      col: row.col_path,
      id: row.doc_id,
      data: parseJsonbData(row.data),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    }));
  }
}

export function createSecondaryStore(
  env: {
    HYPERDRIVE?: HyperdriveBinding;
    NEON_DATABASE_URL?: string;
  },
  tenantId = 'inzanathletics'
): SecondaryStore | null {
  if (env.HYPERDRIVE?.connectionString?.trim()) {
    return new HyperdriveSecondaryStore(env, tenantId);
  }
  const neonUrl = (env.NEON_DATABASE_URL || '').trim();
  if (!neonUrl) return null;
  return new NeonHttpSecondaryStore(neonUrl, tenantId);
}
