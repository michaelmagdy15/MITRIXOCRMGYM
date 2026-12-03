import { neon } from '@neondatabase/serverless';
import { applyFieldOps, type StoredDoc } from './queryEngine';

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
  provider: 'neon-postgres';
  latencyMs: number;
  error?: string;
}

export interface SecondaryStore {
  readonly provider: 'neon-postgres';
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

export class NeonHttpSecondaryStore implements SecondaryStore {
  readonly provider = 'neon-postgres' as const;
  private readonly sql: ReturnType<typeof neon>;

  constructor(connectionString: string) {
    this.sql = neon(connectionString);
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
    await Promise.all(
      Array.from(idsNeedingReadByCol.entries()).map(async ([col, idSet]) => {
        const loaded = await this.getManyDocs(col, Array.from(idSet));
        for (const [docId, doc] of loaded.entries()) {
          docCache.set(`${col}::${docId}`, doc);
        }
      })
    );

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
      const createdAt = op.type === 'set' ? existing?.createdAt ?? nowMs : existing?.createdAt ?? nowMs;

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

    if (upserts.length > 0) {
      await this.upsertBulkDocs(upserts);
    }

    if (deletes.length > 0) {
      for (let i = 0; i < deletes.length; i += 100) {
        const slice = deletes.slice(i, i + 100);
        const colParams: string[] = [];
        const idParams: string[] = [];
        for (const d of slice) {
          colParams.push(d.col);
          idParams.push(d.id);
        }
        await this.sql.query(
          `DELETE FROM fs_docs d
           USING UNNEST($1::text[], $2::text[]) AS t(col_path, doc_id)
           WHERE d.col_path = t.col_path AND d.doc_id = t.doc_id`,
          [colParams, idParams]
        );
      }
    }

    if (touchedCols.size > 0) {
      const colArray = Array.from(touchedCols);
      await this.sql.query(
        `INSERT INTO fs_meta (col_path, version, updated_at)
         SELECT c, 1, $2
         FROM UNNEST($1::text[]) AS c
         ON CONFLICT (col_path) DO UPDATE SET
           version = fs_meta.version + 1,
           updated_at = EXCLUDED.updated_at`,
        [colArray, nowMs]
      );
    }

    return { count: ops.length };
  }

  async upsertBulkDocs(docs: BulkSecondaryDoc[]): Promise<number> {
    if (docs.length === 0) return 0;
    let total = 0;
    const nowFallback = Date.now();

    for (let i = 0; i < docs.length; i += 100) {
      const chunk = docs.slice(i, i + 100);
      const cols: string[] = [];
      const ids: string[] = [];
      const payloads: string[] = [];
      const createdAts: number[] = [];
      const updatedAts: number[] = [];

      for (const doc of chunk) {
        cols.push(doc.col);
        ids.push(doc.id);
        payloads.push(JSON.stringify(doc.data ?? {}));
        createdAts.push(Number(doc.createdAt ?? nowFallback));
        updatedAts.push(Number(doc.updatedAt ?? nowFallback));
      }

      await this.sql.query(
        `INSERT INTO fs_docs (col_path, doc_id, data, created_at, updated_at)
         SELECT t.col_path, t.doc_id, t.data::jsonb, t.created_at, t.updated_at
         FROM UNNEST($1::text[], $2::text[], $3::text[], $4::bigint[], $5::bigint[])
           AS t(col_path, doc_id, data, created_at, updated_at)
         ON CONFLICT (col_path, doc_id) DO UPDATE SET
           data = EXCLUDED.data,
           updated_at = EXCLUDED.updated_at`,
        [cols, ids, payloads, createdAts, updatedAts]
      );
      total += chunk.length;
    }

    return total;
  }

  async upsertMeta(rows: BulkSecondaryMeta[]): Promise<number> {
    if (rows.length === 0) return 0;
    const cols: string[] = [];
    const versions: number[] = [];
    const updatedAts: number[] = [];
    for (const r of rows) {
      cols.push(r.col);
      versions.push(Number(r.version) || 1);
      updatedAts.push(Number(r.updatedAt) || Date.now());
    }
    await this.sql.query(
      `INSERT INTO fs_meta (col_path, version, updated_at)
       SELECT t.col_path, t.version, t.updated_at
       FROM UNNEST($1::text[], $2::bigint[], $3::bigint[])
         AS t(col_path, version, updated_at)
       ON CONFLICT (col_path) DO UPDATE SET
         version = GREATEST(fs_meta.version, EXCLUDED.version),
         updated_at = GREATEST(fs_meta.updated_at, EXCLUDED.updated_at)`,
      [cols, versions, updatedAts]
    );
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

export function createSecondaryStore(env: {
  NEON_DATABASE_URL?: string;
}): SecondaryStore | null {
  const neonUrl = (env.NEON_DATABASE_URL || '').trim();
  if (!neonUrl) return null;
  return new NeonHttpSecondaryStore(neonUrl);
}
