import { applyFieldOps, type StoredDoc } from './queryEngine';

export const OVERLAY_COL_INDEX_PREFIX = 'overlay:ci:';
export const OVERLAY_SUMMARY_KEY = 'overlay:summary';
const SHARDED_COLS = new Set(['clients', 'attendance', 'payments']);

export interface OverlayDocEntry {
  data: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
}

export interface OverlayShardData {
  upserts: Record<string, OverlayDocEntry>;
  deletes: Record<string, number>;
}

export interface OverlayColIndex {
  version: number;
  shards: Record<string, number>; // shardId -> pending doc count
}

export interface OverlayIndexMeta {
  v: number;
  c: number;
}

export interface OverlaySummary {
  cols: Record<string, { version: number; count: number }>;
  totalPending: number;
}

export interface OverlayMutationOp {
  type: 'set' | 'merge' | 'update' | 'delete';
  col: string;
  id: string;
  data?: Record<string, unknown>;
}

export function isD1WriteLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /daily row write limit|exceeded.*write limit|rows_written/i.test(msg);
}

export function getShardCount(colPath: string): number {
  return SHARDED_COLS.has(colPath) ? 32 : 1;
}

export function getShardId(colPath: string, docId: string): number {
  const count = getShardCount(colPath);
  if (count <= 1) return 0;
  let hash = 2166136261;
  for (let i = 0; i < docId.length; i++) {
    hash ^= docId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % count;
}

export function shardKey(colPath: string, shardId: number | string): string {
  return `overlay:s:${colPath}:${shardId}`;
}

export function colIndexKey(colPath: string): string {
  return `${OVERLAY_COL_INDEX_PREFIX}${colPath}`;
}

let cachedSummary: OverlaySummary | null = null;
let cachedSummaryUntil = 0;
let kvListBackoffUntil = 0;
const SUMMARY_CACHE_TTL_MS = 10_000;
const KV_ERROR_BACKOFF_MS = 300_000;

export function resetOverlayCache(): void {
  cachedSummary = null;
  cachedSummaryUntil = 0;
  kvListBackoffUntil = 0;
}

export async function loadOverlaySummary(
  kv?: KVNamespace,
  bypassCache = false
): Promise<OverlaySummary> {
  if (!kv) return { cols: {}, totalPending: 0 };
  const now = Date.now();
  if (!bypassCache && cachedSummary && cachedSummaryUntil > now) {
    return cachedSummary;
  }

  let stored: OverlaySummary | null = null;
  try {
    const raw = await kv.get<OverlaySummary>(OVERLAY_SUMMARY_KEY, 'json');
    if (
      raw &&
      typeof raw === 'object' &&
      raw.cols &&
      typeof raw.cols === 'object' &&
      typeof raw.totalPending === 'number'
    ) {
      cachedSummary = raw;
      cachedSummaryUntil = now + SUMMARY_CACHE_TTL_MS;
      return raw;
    }
    stored = raw;
  } catch (err) {
    console.warn('[inzan-db] KV get(overlay:summary) failed:', err instanceof Error ? err.message : String(err));
    cachedSummary = { cols: {}, totalPending: 0 };
    cachedSummaryUntil = now + 60_000;
    return cachedSummary;
  }

  if (stored === null && now >= kvListBackoffUntil) {
    try {
      const listed = await kv.list<OverlayIndexMeta>({ prefix: OVERLAY_COL_INDEX_PREFIX, limit: 200 });
      const cols: Record<string, { version: number; count: number }> = {};
      let totalPending = 0;
      for (const k of listed.keys ?? []) {
        const colPath = k.name.slice(OVERLAY_COL_INDEX_PREFIX.length);
        const version = Number(k.metadata?.v ?? 1);
        const count = Number(k.metadata?.c ?? 1);
        cols[colPath] = { version, count };
        totalPending += count;
      }
      const summary: OverlaySummary = { cols, totalPending };
      cachedSummary = summary;
      cachedSummaryUntil = now + SUMMARY_CACHE_TTL_MS;
      await kv.put(OVERLAY_SUMMARY_KEY, JSON.stringify(summary)).catch(() => {});
      return summary;
    } catch (err) {
      console.warn('[inzan-db] KV list(overlay:ci:) failed:', err instanceof Error ? err.message : String(err));
      kvListBackoffUntil = now + KV_ERROR_BACKOFF_MS;
      cachedSummary = { cols: {}, totalPending: 0 };
      cachedSummaryUntil = now + 60_000;
      return cachedSummary;
    }
  }

  return { cols: {}, totalPending: 0 };
}

async function syncOverlaySummaryKey(
  kv: KVNamespace,
  colUpdates: Record<string, { version: number; count: number } | null>
): Promise<void> {
  const base =
    cachedSummary ??
    (await kv.get<OverlaySummary>(OVERLAY_SUMMARY_KEY, 'json').catch(() => null)) ??
    { cols: {}, totalPending: 0 };
  const nextCols: Record<string, { version: number; count: number }> = { ...(base.cols || {}) };
  for (const [col, val] of Object.entries(colUpdates)) {
    if (val === null) {
      delete nextCols[col];
    } else {
      nextCols[col] = val;
    }
  }
  let totalPending = 0;
  for (const entry of Object.values(nextCols)) {
    totalPending += Number(entry.count) || 0;
  }
  const nextSummary: OverlaySummary = { cols: nextCols, totalPending };
  cachedSummary = nextSummary;
  cachedSummaryUntil = Date.now() + SUMMARY_CACHE_TTL_MS;
  await kv.put(OVERLAY_SUMMARY_KEY, JSON.stringify(nextSummary)).catch(() => {});
}

async function loadColIndex(kv: KVNamespace, colPath: string): Promise<OverlayColIndex | null> {
  const existing = await kv.get<OverlayColIndex>(colIndexKey(colPath), 'json');
  if (!existing || !existing.shards || Object.keys(existing.shards).length === 0) {
    return null;
  }
  return existing;
}

async function persistColIndex(
  kv: KVNamespace,
  colPath: string,
  colIndex: OverlayColIndex
): Promise<number> {
  let count = 0;
  for (const n of Object.values(colIndex.shards)) {
    count += n;
  }
  if (count === 0 || Object.keys(colIndex.shards).length === 0) {
    await kv.delete(colIndexKey(colPath));
    return 0;
  } else {
    await kv.put(colIndexKey(colPath), JSON.stringify(colIndex), {
      metadata: { v: colIndex.version, c: count } satisfies OverlayIndexMeta,
    });
    return count;
  }
}

async function loadShard(
  kv: KVNamespace,
  colPath: string,
  shardId: number | string
): Promise<OverlayShardData> {
  const existing = await kv.get<OverlayShardData>(shardKey(colPath, shardId), 'json');
  if (existing && typeof existing === 'object') {
    return {
      upserts: existing.upserts || {},
      deletes: existing.deletes || {},
    };
  }
  return { upserts: {}, deletes: {} };
}

export async function getOverlayDoc(
  kv: KVNamespace | undefined,
  summary: OverlaySummary,
  colPath: string,
  docId: string
): Promise<'deleted' | OverlayDocEntry | null> {
  if (!kv || !summary.cols[colPath]) return null;
  try {
    const colIndex = await loadColIndex(kv, colPath);
    if (!colIndex) return null;
    const sid = String(getShardId(colPath, docId));
    if (!(sid in colIndex.shards)) return null;

    const shard = await loadShard(kv, colPath, sid);
    if (docId in shard.upserts) return shard.upserts[docId]!;
    if (docId in shard.deletes) return 'deleted';
    return null;
  } catch (err) {
    console.warn('[inzan-db] KV getOverlayDoc failed:', err instanceof Error ? err.message : String(err));
    return null;
  }
}

export async function loadOverlayShardsForCollection(
  kv: KVNamespace | undefined,
  summary: OverlaySummary,
  colPath: string
): Promise<OverlayShardData[]> {
  if (!kv || !summary.cols[colPath]) return [];
  try {
    const colIndex = await loadColIndex(kv, colPath);
    if (!colIndex) return [];
    const shardIds = Object.keys(colIndex.shards);
    if (shardIds.length === 0) return [];
    return await Promise.all(shardIds.map((sid) => loadShard(kv, colPath, sid)));
  } catch (err) {
    console.warn('[inzan-db] KV loadOverlayShardsForCollection failed:', err instanceof Error ? err.message : String(err));
    return [];
  }
}

export function mergeOverlayShardsIntoDocs(
  shards: OverlayShardData[],
  d1Docs: StoredDoc[],
  filterFn?: (docId: string) => boolean
): StoredDoc[] {
  if (shards.length === 0) return d1Docs;

  const deletes = new Set<string>();
  for (const s of shards) {
    for (const id of Object.keys(s.deletes)) {
      deletes.add(id);
    }
  }

  const byId = new Map<string, StoredDoc>();
  for (const d of d1Docs) {
    if (deletes.has(d.id)) continue;
    byId.set(d.id, d);
  }
  for (const s of shards) {
    for (const [docId, entry] of Object.entries(s.upserts)) {
      if (filterFn && !filterFn(docId)) continue;
      byId.set(docId, {
        id: docId,
        data: entry.data,
        createdAt: entry.createdAt,
        updatedAt: entry.updatedAt,
      });
    }
  }
  return Array.from(byId.values());
}

export async function clearSyncedKeysFromShardedOverlay(
  kv: KVNamespace | undefined,
  summary: OverlaySummary,
  keys: Array<{ col: string; id: string }>
): Promise<void> {
  if (!kv || summary.totalPending === 0 || keys.length === 0) return;

  try {
    const byCol = new Map<string, string[]>();
    for (const { col, id } of keys) {
      if (!summary.cols[col]) continue;
      let list = byCol.get(col);
      if (!list) {
        list = [];
        byCol.set(col, list);
      }
      list.push(id);
    }

    const colUpdates: Record<string, { version: number; count: number } | null> = {};

    for (const [col, docIds] of byCol.entries()) {
      const colIndex = await loadColIndex(kv, col);
      if (!colIndex) continue;

      const shardGroups = new Map<string, string[]>();
      for (const id of docIds) {
        const sid = String(getShardId(col, id));
        if (!(sid in colIndex.shards)) continue;
        let list = shardGroups.get(sid);
        if (!list) {
          list = [];
          shardGroups.set(sid, list);
        }
        list.push(id);
      }

      let colDirty = false;
      const writes: Array<Promise<unknown>> = [];

      for (const [sid, ids] of shardGroups.entries()) {
        const shard = await loadShard(kv, col, sid);
        let shardDirty = false;
        for (const id of ids) {
          if (id in shard.upserts) {
            delete shard.upserts[id];
            shardDirty = true;
          }
          if (id in shard.deletes) {
            delete shard.deletes[id];
            shardDirty = true;
          }
        }
        if (!shardDirty) continue;
        colDirty = true;
        const count = Object.keys(shard.upserts).length + Object.keys(shard.deletes).length;
        if (count === 0) {
          delete colIndex.shards[sid];
          writes.push(kv.delete(shardKey(col, sid)));
        } else {
          colIndex.shards[sid] = count;
          writes.push(kv.put(shardKey(col, sid), JSON.stringify(shard)));
        }
      }

      if (colDirty) {
        const remainingCount = await persistColIndex(kv, col, colIndex);
        await Promise.all(writes);
        colUpdates[col] = remainingCount === 0 ? null : { version: colIndex.version, count: remainingCount };
      }
    }

    if (Object.keys(colUpdates).length > 0) {
      await syncOverlaySummaryKey(kv, colUpdates);
    }
  } catch (err) {
    console.warn('[inzan-db] KV clearSyncedKeysFromShardedOverlay failed:', err instanceof Error ? err.message : String(err));
  }
}

export async function applyOverlayOps(
  kv: KVNamespace,
  ops: OverlayMutationOp[],
  readManyFromD1: (col: string, ids: string[]) => Promise<Map<string, { data: Record<string, unknown>; createdAt: number }>>,
  nowMs = Date.now()
): Promise<{
  results: Array<{ col: string; id: string; data?: Record<string, unknown> }>;
  notFoundError?: string;
}> {
  const touchedCols = Array.from(new Set(ops.map((o) => o.col)));
  const colIndexEntries = await Promise.all(touchedCols.map((c) => loadColIndex(kv, c)));
  const colIndices = new Map<string, OverlayColIndex>();
  for (let i = 0; i < touchedCols.length; i++) {
    colIndices.set(
      touchedCols[i]!,
      colIndexEntries[i] ?? { version: 0, shards: {} }
    );
  }

  const shardMap = new Map<string, OverlayShardData>();
  const needD1IdsByCol = new Map<string, Set<string>>();

  for (const op of ops) {
    const sid = String(getShardId(op.col, op.id));
    const sKey = `${op.col}\u0000${sid}`;
    if (!shardMap.has(sKey)) {
      const hasShard = Boolean(colIndices.get(op.col)?.shards[sid]);
      shardMap.set(sKey, hasShard ? await loadShard(kv, op.col, sid) : { upserts: {}, deletes: {} });
    }
    if (op.type === 'merge' || op.type === 'update') {
      const shard = shardMap.get(sKey)!;
      if (!(op.id in shard.upserts) && !(op.id in shard.deletes)) {
        let set = needD1IdsByCol.get(op.col);
        if (!set) {
          set = new Set();
          needD1IdsByCol.set(op.col, set);
        }
        set.add(op.id);
      }
    }
  }

  const d1Cache = new Map<string, { data: Record<string, unknown>; createdAt: number }>();
  for (const [col, idSet] of needD1IdsByCol.entries()) {
    const fetched = await readManyFromD1(col, Array.from(idSet));
    for (const [id, entry] of fetched.entries()) {
      d1Cache.set(`${col}\u0000${id}`, entry);
    }
  }

  const results: Array<{ col: string; id: string; data?: Record<string, unknown> }> = [];
  const dirtyShards = new Set<string>();

  for (const op of ops) {
    const sid = String(getShardId(op.col, op.id));
    const sKey = `${op.col}\u0000${sid}`;
    const shard = shardMap.get(sKey)!;
    dirtyShards.add(sKey);

    if (op.type === 'delete') {
      delete shard.upserts[op.id];
      shard.deletes[op.id] = nowMs;
      results.push({ col: op.col, id: op.id });
      continue;
    }

    let existing: { data: Record<string, unknown>; createdAt: number } | null = null;
    if (op.type === 'merge' || op.type === 'update') {
      if (op.id in shard.upserts) {
        const cur = shard.upserts[op.id]!;
        existing = { data: cur.data, createdAt: cur.createdAt };
      } else if (!(op.id in shard.deletes)) {
        existing = d1Cache.get(`${op.col}\u0000${op.id}`) ?? null;
      }
    }

    if (op.type === 'update' && !existing) {
      return {
        results,
        notFoundError: `No document to update: ${op.col}/${op.id}`,
      };
    }

    const nextData = applyFieldOps(
      existing ? existing.data : null,
      op.data ?? {},
      op.type,
      nowMs
    );
    const createdAt = existing?.createdAt ?? nowMs;
    delete shard.deletes[op.id];
    shard.upserts[op.id] = {
      data: nextData,
      createdAt,
      updatedAt: nowMs,
    };
    results.push({ col: op.col, id: op.id, data: nextData });
  }

  const kvWrites: Array<Promise<unknown>> = [];
  for (const sKey of dirtyShards) {
    const [col, sid] = sKey.split('\u0000') as [string, string];
    const shard = shardMap.get(sKey)!;
    const colIndex = colIndices.get(col)!;
    const count = Object.keys(shard.upserts).length + Object.keys(shard.deletes).length;
    if (count === 0) {
      delete colIndex.shards[sid];
      kvWrites.push(kv.delete(shardKey(col, sid)));
    } else {
      colIndex.shards[sid] = count;
      kvWrites.push(kv.put(shardKey(col, sid), JSON.stringify(shard)));
    }
  }

  const colUpdates: Record<string, { version: number; count: number } | null> = {};
  for (const col of touchedCols) {
    const colIndex = colIndices.get(col)!;
    colIndex.version += 1;
    let totalCount = 0;
    for (const n of Object.values(colIndex.shards)) {
      totalCount += n;
    }
    colUpdates[col] = totalCount === 0 ? null : { version: colIndex.version, count: totalCount };
    kvWrites.push(persistColIndex(kv, col, colIndex));
  }

  await Promise.all(kvWrites);
  await syncOverlaySummaryKey(kv, colUpdates);
  return { results };
}

export async function flushAllOverlayToD1(
  kv: KVNamespace | undefined,
  db: D1Database,
  buildBumpMetaStmt: (db: D1Database, colPath: string, nowMs: number) => D1PreparedStatement
): Promise<number> {
  if (!kv) return 0;
  // Discover all shards directly so nothing in KV is ever orphaned
  let shardListed: { keys: Array<{ name: string }> } = { keys: [] };
  let ciListed: { keys: Array<{ name: string }> } = { keys: [] };
  try {
    shardListed = await kv.list({ prefix: 'overlay:s:', limit: 500 });
    ciListed = await kv.list({ prefix: OVERLAY_COL_INDEX_PREFIX, limit: 200 });
  } catch (err) {
    console.warn('[inzan-db] KV list() failed during flushAllOverlayToD1:', err instanceof Error ? err.message : String(err));
    return 0;
  }
  if (shardListed.keys.length === 0 && ciListed.keys.length === 0) {
    const emptySummary: OverlaySummary = { cols: {}, totalPending: 0 };
    cachedSummary = emptySummary;
    cachedSummaryUntil = Date.now() + SUMMARY_CACHE_TTL_MS;
    await kv.put(OVERLAY_SUMMARY_KEY, JSON.stringify(emptySummary)).catch(() => {});
    return 0;
  }

  const stmts: D1PreparedStatement[] = [];
  const deleteKeys: string[] = [];
  const touchedCols = new Set<string>();
  const flushNow = Date.now();
  let totalFlushed = 0;

  const shardReads = await Promise.all(
    shardListed.keys.map(async (k) => ({
      key: k.name,
      data: await kv.get<OverlayShardData>(k.name, 'json'),
    }))
  );

  for (const item of shardReads) {
    deleteKeys.push(item.key);
    const rest = item.key.slice('overlay:s:'.length);
    const lastColon = rest.lastIndexOf(':');
    const colPath = lastColon > 0 ? rest.slice(0, lastColon) : rest;
    const shard = item.data;
    if (!shard) continue;

    for (const [docId, entry] of Object.entries(shard.upserts || {})) {
      touchedCols.add(colPath);
      totalFlushed += 1;
      stmts.push(
        db
          .prepare(
            `INSERT INTO fs_docs (col_path, doc_id, data, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(col_path, doc_id) DO UPDATE SET
               data = excluded.data,
               updated_at = excluded.updated_at`
          )
          .bind(colPath, docId, JSON.stringify(entry.data), entry.createdAt, entry.updatedAt)
      );
    }
    for (const docId of Object.keys(shard.deletes || {})) {
      touchedCols.add(colPath);
      totalFlushed += 1;
      stmts.push(db.prepare(`DELETE FROM fs_docs WHERE col_path = ? AND doc_id = ?`).bind(colPath, docId));
    }
  }

  for (const colPath of touchedCols) {
    stmts.push(buildBumpMetaStmt(db, colPath, flushNow));
  }

  for (let i = 0; i < stmts.length; i += 80) {
    await db.batch(stmts.slice(i, i + 80));
  }

  for (const k of ciListed.keys) {
    deleteKeys.push(k.name);
  }
  await Promise.all(deleteKeys.map((k) => kv.delete(k)));
  const emptySummary: OverlaySummary = { cols: {}, totalPending: 0 };
  cachedSummary = emptySummary;
  cachedSummaryUntil = Date.now() + SUMMARY_CACHE_TTL_MS;
  await kv.put(OVERLAY_SUMMARY_KEY, JSON.stringify(emptySummary)).catch(() => {});
  return totalFlushed;
}
