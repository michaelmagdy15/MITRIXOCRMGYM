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
  updatedAt?: number;
}

const DB_VERSION = 1;
const STORE_DOCS = 'docs';
const STORE_OUTBOX = 'outbox';

let explicitCacheTenantId: string | null = null;

function sanitizeCacheTenantSlug(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const clean = raw.trim().toLowerCase();
  if (!clean) return null;
  if (clean === 'inzan') return 'inzanathletics';
  if (clean === 'strikeboxing') return 'strike';
  return /^[a-z0-9][a-z0-9_-]{0,62}$/.test(clean) ? clean : null;
}

export function resolveOfflineCacheTenantId(): string {
  if (explicitCacheTenantId) return explicitCacheTenantId;
  try {
    if (typeof window !== 'undefined') {
      const dynCfg = (window as unknown as { __FIREBASE_CONFIG__?: { tenantId?: string } })
        .__FIREBASE_CONFIG__;
      const fromCfg = sanitizeCacheTenantSlug(dynCfg?.tenantId);

      const search = window.location?.search || '';
      if (search) {
        const qTenant = sanitizeCacheTenantSlug(new URLSearchParams(search).get('tenant'));
        if (qTenant) return qTenant;
      }

      const host = (window.location?.hostname || '').toLowerCase();
      if (host === 'localhost' || host === '127.0.0.1') {
        try {
          const devTenant = sanitizeCacheTenantSlug(sessionStorage.getItem('__dev_tenant__'));
          if (devTenant) return devTenant;
        } catch {
          // ignore sessionStorage restrictions
        }
      }

      if (fromCfg) return fromCfg;
      if (host.includes('inzanathletics') || host.includes('inzan')) return 'inzanathletics';
      if (host.includes('strike-egy') || host.includes('strikeboxing') || host.startsWith('strike.')) {
        return 'strike';
      }
      if (host.startsWith('vbt.') || host.includes('vbt-camp')) return 'vbt';

      const parts = host.split('.');
      if (
        parts.length >= 3 &&
        !['www', 'admin', 'app', 'portal', 'db', 'api'].includes(parts[0] || '')
      ) {
        const sub = sanitizeCacheTenantSlug(parts[0]);
        if (sub) return sub;
      }
    }
  } catch {
    // non-browser / SSR fallback
  }
  return 'inzanathletics';
}

export function getOfflineCacheDbName(tenantId?: string): string {
  const resolved = sanitizeCacheTenantSlug(tenantId) || resolveOfflineCacheTenantId();
  return `mitrixo-cache-${resolved}-v2`;
}

export function setOfflineCacheTenantId(tenantId: string | null): void {
  const next = tenantId ? sanitizeCacheTenantSlug(tenantId) : null;
  if (next !== explicitCacheTenantId) {
    explicitCacheTenantId = next;
    dbPromise = null;
    dbPromiseName = null;
  }
}

// In-memory fallback store for SSR / Node / Vitest environments without IndexedDB
const memDocs = new Map<string, CachedDocRecord>();
const hydratedCollections = new Set<string>();
const lastColCacheWriteMs = new Map<string, number>();
const LARGE_COL_CACHE_THRESHOLD = 250;
const LARGE_COL_CACHE_COOLDOWN_MS = 60_000;
const pendingCacheQueue = new Map<string, { colPath: string; records: CachedDocRecord[] }>();
let pendingCacheTimer: ReturnType<typeof setTimeout> | null = null;
let pendingCacheIdleHandle: number | null = null;
let memOutbox: OfflineOutboxEntry[] = [];
let memOutboxSeq = 1;

let dbPromise: Promise<IDBPDatabase> | null = null;
let dbPromiseName: string | null = null;

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

async function getDb(): Promise<IDBPDatabase | null> {
  if (!hasIndexedDb()) return null;
  const targetDbName = getOfflineCacheDbName();
  if (!dbPromise || dbPromiseName !== targetDbName) {
    dbPromiseName = targetDbName;
    dbPromise = openDB(targetDbName, DB_VERSION, {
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

function scheduleIdlePersistence(fn: () => void, fallbackMs = 180): void {
  if (typeof window !== 'undefined' && typeof (window as any).requestIdleCallback === 'function') {
    if (pendingCacheIdleHandle !== null && typeof (window as any).cancelIdleCallback === 'function') {
      (window as any).cancelIdleCallback(pendingCacheIdleHandle);
    }
    pendingCacheIdleHandle = (window as any).requestIdleCallback(
      () => {
        pendingCacheIdleHandle = null;
        fn();
      },
      { timeout: 1200 }
    );
    return;
  }
  if (pendingCacheTimer !== null) {
    clearTimeout(pendingCacheTimer);
  }
  pendingCacheTimer = setTimeout(() => {
    pendingCacheTimer = null;
    fn();
  }, fallbackMs);
}

async function flushPendingIdbWrites(): Promise<void> {
  if (pendingCacheQueue.size === 0) return;
  const jobs = Array.from(pendingCacheQueue.values());
  pendingCacheQueue.clear();
  try {
    const db = await getDb();
    if (!db) return;
    const chunkSize = 100;
    for (const job of jobs) {
      for (let i = 0; i < job.records.length; i += chunkSize) {
        const chunk = job.records.slice(i, i + chunkSize);
        const tx = db.transaction(STORE_DOCS, 'readwrite');
        for (const rec of chunk) {
          void tx.store.put(rec);
        }
        await tx.done;
        if (i + chunkSize < job.records.length) {
          await new Promise<void>((resolve) => setTimeout(resolve, 16));
        }
      }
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
      updatedAt: typeof d.updatedAt === 'number' && d.updatedAt > 0 ? d.updatedAt : nowMs,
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

  // Defer IndexedDB batch writes to browser idle time so frame rendering stays responsive
  if (typeof window === 'undefined') {
    pendingCacheQueue.set(colPath, { colPath, records });
    await flushPendingIdbWrites();
    return;
  }
  pendingCacheQueue.set(colPath, { colPath, records });
  scheduleIdlePersistence(() => {
    void flushPendingIdbWrites();
  });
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

export function markCollectionHydrated(colPath: string): void {
  if (colPath) hydratedCollections.add(colPath);
}

export async function restoreCachedDocState(
  colPath: string,
  docId: string,
  prev: { hit: boolean; exists: boolean; data?: Record<string, unknown> }
): Promise<void> {
  if (prev.exists && prev.data) {
    await cacheDoc(colPath, docId, prev.data);
    return;
  }
  if (prev.hit && !prev.exists) {
    await removeCachedDoc(colPath, docId);
    return;
  }
  const key = docKey(colPath, docId);
  memDocs.delete(key);
  try {
    const db = await getDb();
    if (db) {
      await db.delete(STORE_DOCS, key);
    }
  } catch {
    // Non-fatal rollback delete error
  }
}

function collectMemDocsForCol(colPath: string): CachedDocRecord[] {
  const list: CachedDocRecord[] = [];
  for (const r of memDocs.values()) {
    if (r.colPath === colPath && !r.deleted) {
      list.push(r);
    }
  }
  return list;
}

function listCachedColRecordsSync(colPath: string): CachedDocRecord[] | null {
  if (!hydratedCollections.has(colPath) && hasIndexedDb()) {
    return null;
  }
  return collectMemDocsForCol(colPath);
}

async function listCachedColRecords(colPath: string): Promise<CachedDocRecord[]> {
  if (hydratedCollections.has(colPath)) {
    return collectMemDocsForCol(colPath);
  }
  try {
    const db = await getDb();
    if (db) {
      const rows = (await db.getAllFromIndex(STORE_DOCS, 'by_col', colPath)) as CachedDocRecord[];
      // Yield off the IDBRequest success handler before hydrating thousands of records into memory
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      for (const r of rows) {
        memDocs.set(r.key, r);
      }
      hydratedCollections.add(colPath);
      return rows.filter((r) => !r.deleted);
    }
  } catch {
    // Fall back to memory map
  }
  return collectMemDocsForCol(colPath);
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

function filterAndSortCachedRecords(
  all: CachedDocRecord[],
  serialized: Record<string, unknown>
): OfflineCachedDoc[] {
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

  return filtered.map((rec) => ({ id: rec.docId, data: rec.data, updatedAt: rec.updatedAt }));
}

export function queryCachedDocsSync(
  serialized: Record<string, unknown>
): { hit: boolean; docs: OfflineCachedDoc[] } {
  const colPath = String(serialized.colPath || '');
  if (!colPath) return { hit: false, docs: [] };
  const all = listCachedColRecordsSync(colPath);
  if (!all) return { hit: false, docs: [] };
  if (all.length === 0) {
    return hydratedCollections.has(colPath) ? { hit: true, docs: [] } : { hit: false, docs: [] };
  }
  return {
    hit: true,
    docs: filterAndSortCachedRecords(all, serialized),
  };
}

export async function queryCachedDocs(
  serialized: Record<string, unknown>
): Promise<{ hit: boolean; docs: OfflineCachedDoc[] }> {
  const colPath = String(serialized.colPath || '');
  if (!colPath) return { hit: false, docs: [] };
  const all = await listCachedColRecords(colPath);
  if (all.length === 0) {
    return hydratedCollections.has(colPath) ? { hit: true, docs: [] } : { hit: false, docs: [] };
  }

  return {
    hit: true,
    docs: filterAndSortCachedRecords(all, serialized),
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
