import { openDB, type IDBPDatabase } from 'idb';

export interface CachedDocRecord {
  key: string;
  colPath: string;
  docId: string;
  data: Record<string, unknown>;
  deleted?: boolean;
  updatedAt: number;
}

export interface OfflineOutboxEntry {
  id?: number;
  kind: 'doc' | 'batch';
  path: string;
  method: 'POST' | 'PATCH' | 'DELETE';
  body?: string;
  cols: string[];
  queuedAt: number;
}

export interface OfflineCachedDoc {
  id: string;
  data: Record<string, unknown>;
}

const DB_NAME = 'inzan-d1-cache-v1';
const DB_VERSION = 1;
const STORE_DOCS = 'docs';
const STORE_OUTBOX = 'outbox';

// In-memory fallback store for SSR / Node / Vitest environments without IndexedDB
const memDocs = new Map<string, CachedDocRecord>();
const hydratedCollections = new Set<string>();
const lastColCacheWriteMs = new Map<string, number>();
const LARGE_COL_CACHE_THRESHOLD = 250;
const LARGE_COL_CACHE_COOLDOWN_MS = 60_000;
let memOutbox: OfflineOutboxEntry[] = [];
let memOutboxSeq = 1;

let dbPromise: Promise<IDBPDatabase> | null = null;

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

async function getDb(): Promise<IDBPDatabase | null> {
  if (!hasIndexedDb()) return null;
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(STORE_DOCS)) {
          const docsStore = db.createObjectStore(STORE_DOCS, { keyPath: 'key' });
          docsStore.createIndex('by_col', 'colPath', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_OUTBOX)) {
          db.createObjectStore(STORE_OUTBOX, { keyPath: 'id', autoIncrement: true });
        }
      },
    }).catch(() => {
      dbPromise = null;
      return null as unknown as IDBPDatabase;
    });
  }
  const db = await dbPromise;
  return db || null;
}

function docKey(colPath: string, docId: string): string {
  return `${colPath}::${docId}`;
}

export function isRetryableOfflineError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { status?: number; code?: string; name?: string; message?: string };
  if (typeof e.status === 'number') {
    // Never mask validation, auth, permission, or not-found errors
    if (e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429) {
      return false;
    }
    if (e.status === 408 || e.status === 429 || e.status >= 500) {
      return true;
    }
  }
  if (
    e.code === 'not-found' ||
    e.code === 'permission-denied' ||
    e.code === 'unauthenticated' ||
    e.code === 'invalid-argument'
  ) {
    return false;
  }
  if (e.name === 'TypeError' || e.name === 'AbortError' || e.name === 'TimeoutError') {
    return true;
  }
  const msg = String(e.message || '').toLowerCase();
  if (
    msg.includes('failed to fetch') ||
    msg.includes('network') ||
    msg.includes('fetch') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('offline') ||
    msg.includes('econn') ||
    msg.includes('503') ||
    msg.includes('502') ||
    msg.includes('504')
  ) {
    return true;
  }
  return false;
}

export async function cacheDoc(
  colPath: string,
  docId: string,
  data: Record<string, unknown>
): Promise<void> {
  const record: CachedDocRecord = {
    key: docKey(colPath, docId),
    colPath,
    docId,
    data,
    deleted: false,
    updatedAt: Date.now(),
  };
  memDocs.set(record.key, record);
  try {
    const db = await getDb();
    if (db) {
      await db.put(STORE_DOCS, record);
    }
  } catch {
    // Non-fatal cache write error
  }
}

export async function cacheDocs(
  colPath: string,
  docs: OfflineCachedDoc[]
): Promise<void> {
  if (docs.length === 0) return;
  const nowMs = Date.now();
  const records: CachedDocRecord[] = docs.map((d) => {
    const rec: CachedDocRecord = {
      key: docKey(colPath, d.id),
      colPath,
      docId: d.id,
      data: d.data,
      deleted: false,
      updatedAt: nowMs,
    };
    memDocs.set(rec.key, rec);
    return rec;
  });
  hydratedCollections.add(colPath);

  if (
    docs.length > LARGE_COL_CACHE_THRESHOLD &&
    nowMs - (lastColCacheWriteMs.get(colPath) ?? 0) < LARGE_COL_CACHE_COOLDOWN_MS
  ) {
    return;
  }
  lastColCacheWriteMs.set(colPath, nowMs);

  try {
    const db = await getDb();
    if (db) {
      const chunkSize = 250;
      for (let i = 0; i < records.length; i += chunkSize) {
        const chunk = records.slice(i, i + chunkSize);
        const tx = db.transaction(STORE_DOCS, 'readwrite');
        for (const rec of chunk) {
          void tx.store.put(rec);
        }
        await tx.done;
        if (i + chunkSize < records.length) {
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
      }
    }
  } catch {
    // Non-fatal cache write error
  }
}

export async function removeCachedDoc(colPath: string, docId: string): Promise<void> {
  const key = docKey(colPath, docId);
  const tomb: CachedDocRecord = {
    key,
    colPath,
    docId,
    data: {},
    deleted: true,
    updatedAt: Date.now(),
  };
  memDocs.set(key, tomb);
  try {
    const db = await getDb();
    if (db) {
      await db.put(STORE_DOCS, tomb);
    }
  } catch {
    // Non-fatal
  }
}

export function getCachedDocSync(
  colPath: string,
  docId: string
): { hit: boolean; exists: boolean; data?: Record<string, unknown> } {
  const fromMem = memDocs.get(docKey(colPath, docId));
  if (!fromMem) return { hit: false, exists: false };
  return fromMem.deleted
    ? { hit: true, exists: false }
    : { hit: true, exists: true, data: fromMem.data };
}

export async function getCachedDoc(
  colPath: string,
  docId: string
): Promise<{ hit: boolean; exists: boolean; data?: Record<string, unknown> }> {
  const key = docKey(colPath, docId);
  const fromMem = memDocs.get(key);
  if (fromMem) {
    return fromMem.deleted
      ? { hit: true, exists: false }
      : { hit: true, exists: true, data: fromMem.data };
  }
  try {
    const db = await getDb();
    if (db) {
      const row = (await db.get(STORE_DOCS, key)) as CachedDocRecord | undefined;
      if (row) {
        memDocs.set(key, row);
        return row.deleted
          ? { hit: true, exists: false }
          : { hit: true, exists: true, data: row.data };
      }
    }
  } catch {
    // Ignore read failures
  }
  return { hit: false, exists: false };
}

async function listCachedColRecords(colPath: string): Promise<CachedDocRecord[]> {
  if (hydratedCollections.has(colPath)) {
    const memList: CachedDocRecord[] = [];
    for (const r of memDocs.values()) {
      if (r.colPath === colPath && !r.deleted) {
        memList.push(r);
      }
    }
    return memList;
  }
  try {
    const db = await getDb();
    if (db) {
      const rows = (await db.getAllFromIndex(STORE_DOCS, 'by_col', colPath)) as CachedDocRecord[];
      for (const r of rows) {
        memDocs.set(r.key, r);
      }
      hydratedCollections.add(colPath);
      return rows.filter((r) => !r.deleted);
    }
  } catch {
    // Fall back to memory map
  }
  const list: CachedDocRecord[] = [];
  for (const r of memDocs.values()) {
    if (r.colPath === colPath && !r.deleted) {
      list.push(r);
    }
  }
  return list;
}

// ---------------------------------------------------------------------------
// Lightweight local query evaluation over cached collection records
// ---------------------------------------------------------------------------

function normalizeComparable(val: unknown): unknown {
  if (val && typeof val === 'object' && !Array.isArray(val)) {
    const obj = val as Record<string, unknown>;
    if (
      (obj.__type === 'timestamp' || (typeof obj.seconds === 'number' && typeof obj.nanoseconds === 'number')) &&
      typeof obj.seconds === 'number'
    ) {
      return obj.seconds * 1000 + Math.floor(Number(obj.nanoseconds || 0) / 1e6);
    }
    if (typeof obj._seconds === 'number') {
      return obj._seconds * 1000 + Math.floor(Number(obj._nanoseconds || 0) / 1e6);
    }
  }
  return val;
}

function getFieldValue(doc: CachedDocRecord, field: string): unknown {
  if (field === '__name__') return doc.docId;
  const parts = field.split('.');
  let cur: unknown = doc.data;
  for (const part of parts) {
    if (!cur || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function compareValues(a: unknown, b: unknown): number {
  const va = normalizeComparable(a);
  const vb = normalizeComparable(b);
  if (va === vb) return 0;
  if (va === undefined || va === null) return -1;
  if (vb === undefined || vb === null) return 1;
  if (typeof va === 'number' && typeof vb === 'number') return va - vb;
  if (typeof va === 'boolean' && typeof vb === 'boolean') return Number(va) - Number(vb);
  return String(va).localeCompare(String(vb));
}

function matchesFilterNode(doc: CachedDocRecord, node: unknown): boolean {
  if (!node || typeof node !== 'object') return true;
  const f = node as {
    kind?: string;
    field?: string;
    op?: string;
    value?: unknown;
    filters?: unknown[];
  };
  if (f.kind === 'and' && Array.isArray(f.filters)) {
    return f.filters.every((sub) => matchesFilterNode(doc, sub));
  }
  if (f.kind === 'or' && Array.isArray(f.filters)) {
    return f.filters.some((sub) => matchesFilterNode(doc, sub));
  }
  if (f.kind === 'where' && typeof f.field === 'string' && typeof f.op === 'string') {
    const actual = getFieldValue(doc, f.field);
    const target = f.value;
    switch (f.op) {
      case '==':
        return compareValues(actual, target) === 0;
      case '!=':
        return compareValues(actual, target) !== 0;
      case '<':
        return actual !== undefined && compareValues(actual, target) < 0;
      case '<=':
        return actual !== undefined && compareValues(actual, target) <= 0;
      case '>':
        return actual !== undefined && compareValues(actual, target) > 0;
      case '>=':
        return actual !== undefined && compareValues(actual, target) >= 0;
      case 'in':
        return Array.isArray(target) && target.some((item) => compareValues(actual, item) === 0);
      case 'not-in':
        return Array.isArray(target) && !target.some((item) => compareValues(actual, item) === 0);
      case 'array-contains':
        return Array.isArray(actual) && actual.some((item) => compareValues(item, target) === 0);
      case 'array-contains-any':
        return (
          Array.isArray(actual) &&
          Array.isArray(target) &&
          target.some((t) => actual.some((item) => compareValues(item, t) === 0))
        );
      default:
        return true;
    }
  }
  return true;
}

export async function queryCachedDocs(
  serialized: Record<string, unknown>
): Promise<{ hit: boolean; docs: OfflineCachedDoc[] }> {
  const colPath = String(serialized.colPath || '');
  if (!colPath) return { hit: false, docs: [] };
  const all = await listCachedColRecords(colPath);
  if (all.length === 0) {
    return { hit: false, docs: [] };
  }

  const filters = Array.isArray(serialized.filters) ? serialized.filters : [];
  let filtered = all.filter((rec) => filters.every((node) => matchesFilterNode(rec, node)));

  const orderBy = Array.isArray(serialized.orderBy)
    ? (serialized.orderBy as Array<{ field: string; dir: 'asc' | 'desc' }>)
    : [];
  if (orderBy.length > 0) {
    filtered = [...filtered].sort((a, b) => {
      for (const clause of orderBy) {
        const cmp = compareValues(getFieldValue(a, clause.field), getFieldValue(b, clause.field));
        if (cmp !== 0) {
          return clause.dir === 'desc' ? -cmp : cmp;
        }
      }
      return a.docId.localeCompare(b.docId);
    });
  }

  const limitVal = typeof serialized.limit === 'number' ? serialized.limit : undefined;
  const limitToLastVal =
    typeof serialized.limitToLast === 'number' ? serialized.limitToLast : undefined;
  if (limitVal !== undefined && limitVal >= 0) {
    filtered = filtered.slice(0, limitVal);
  } else if (limitToLastVal !== undefined && limitToLastVal >= 0) {
    filtered = filtered.slice(-limitToLastVal);
  }

  return {
    hit: true,
    docs: filtered.map((rec) => ({ id: rec.docId, data: rec.data })),
  };
}

// ---------------------------------------------------------------------------
// FIFO Offline Mutation Outbox
// ---------------------------------------------------------------------------

export async function enqueueOutboxOp(entry: Omit<OfflineOutboxEntry, 'id'>): Promise<OfflineOutboxEntry> {
  try {
    const db = await getDb();
    if (db) {
      const id = Number(await db.add(STORE_OUTBOX, entry));
      const saved = { ...entry, id };
      memOutbox.push(saved);
      return saved;
    }
  } catch {
    // Fallback to memory queue
  }
  const saved: OfflineOutboxEntry = { ...entry, id: memOutboxSeq++ };
  memOutbox.push(saved);
  return saved;
}

export async function listOutboxOps(): Promise<OfflineOutboxEntry[]> {
  try {
    const db = await getDb();
    if (db) {
      const items = (await db.getAll(STORE_OUTBOX)) as OfflineOutboxEntry[];
      items.sort((a, b) => (a.id ?? 0) - (b.id ?? 0));
      memOutbox = items;
      return items;
    }
  } catch {
    // Use memory queue
  }
  return [...memOutbox].sort((a, b) => (a.id ?? 0) - (b.id ?? 0));
}

export async function getOutboxCount(): Promise<number> {
  const items = await listOutboxOps();
  return items.length;
}

export async function removeOutboxOp(id: number): Promise<void> {
  memOutbox = memOutbox.filter((item) => item.id !== id);
  try {
    const db = await getDb();
    if (db) {
      await db.delete(STORE_OUTBOX, id);
    }
  } catch {
    // Ignore delete failure
  }
}

export async function flushOutbox(
  sendFn: (entry: OfflineOutboxEntry) => Promise<void>
): Promise<{ flushed: number; remaining: number; touchedCols: string[] }> {
  const items = await listOutboxOps();
  if (items.length === 0) {
    return { flushed: 0, remaining: 0, touchedCols: [] };
  }

  let flushed = 0;
  const touchedCols = new Set<string>();

  for (const item of items) {
    try {
      await sendFn(item);
      if (typeof item.id === 'number') {
        await removeOutboxOp(item.id);
      }
      flushed += 1;
      for (const c of item.cols) touchedCols.add(c);
    } catch (err) {
      if (isRetryableOfflineError(err)) {
        // Still offline or server degraded — stop FIFO replay so order is preserved
        break;
      }
      // Non-retryable 4xx error — drop poisoned entry so subsequent writes aren't stuck forever
      if (typeof item.id === 'number') {
        await removeOutboxOp(item.id);
      }
    }
  }

  const remaining = await getOutboxCount();
  return {
    flushed,
    remaining,
    touchedCols: Array.from(touchedCols),
  };
}

export async function resetOfflineCacheForTests(): Promise<void> {
  memDocs.clear();
  hydratedCollections.clear();
  lastColCacheWriteMs.clear();
  memOutbox = [];
  memOutboxSeq = 1;
  try {
    const db = await getDb();
    if (db) {
      await db.clear(STORE_DOCS);
      await db.clear(STORE_OUTBOX);
    }
  } catch {
    // Ignore
  }
}
