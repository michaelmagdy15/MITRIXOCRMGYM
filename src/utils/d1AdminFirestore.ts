import { FieldPath, FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';

export interface D1AdminConfig {
  baseUrl: string;
  adminKey: string;
  fetchImpl?: typeof fetch;
}

const DEFAULT_BASE_URL = (process.env.INZAN_D1_URL || 'https://db.inzanathletics.com').replace(/\/+$/, '');

function generateAutoId(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  for (let i = 0; i < 20; i++) {
    out += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return out;
}

function normalizePath(...segments: string[]): string {
  return segments
    .flatMap((s) => String(s).split('/'))
    .map((s) => s.trim())
    .filter(Boolean)
    .join('/');
}

function fieldPathToString(fp: string | FieldPath): string {
  if (typeof fp === 'string') return fp;
  if (fp && typeof fp === 'object') {
    try {
      if (typeof (fp as FieldPath).isEqual === 'function' && (fp as FieldPath).isEqual(FieldPath.documentId())) {
        return '__name__';
      }
    } catch {
      // ignore
    }
    const anyFp = fp as unknown as {
      _segments?: string[];
      segments?: string[];
      formattedName?: string;
      toString?: () => string;
    };
    const segs = anyFp._segments ?? anyFp.segments;
    if (Array.isArray(segs) && segs.length > 0) {
      if (segs.length === 1 && segs[0] === '__name__') return '__name__';
      return segs.join('.');
    }
    if (anyFp.formattedName === '__name__') return '__name__';
  }
  return String(fp);
}

const DEL_SENTINEL = FieldValue.delete() as unknown as { isEqual?: (other: unknown) => boolean };
const TS_SENTINEL = FieldValue.serverTimestamp() as unknown as { isEqual?: (other: unknown) => boolean };

function serializeAdminValue(val: unknown): unknown {
  if (val === undefined || val === null) return val;

  if (val instanceof Timestamp) {
    return { __type: 'timestamp', seconds: val.seconds, nanoseconds: val.nanoseconds };
  }
  if (val instanceof Date) {
    const ts = Timestamp.fromDate(val);
    return { __type: 'timestamp', seconds: ts.seconds, nanoseconds: ts.nanoseconds };
  }
  if (val instanceof D1AdminDocRef) {
    return val.path;
  }

  if (typeof val === 'object') {
    const obj = val as Record<string, unknown> & { constructor?: { name?: string }; isEqual?: (o: unknown) => boolean };
    const ctorName = obj.constructor?.name || '';

    if (
      ctorName === 'DeleteTransform' ||
      (typeof DEL_SENTINEL.isEqual === 'function' && DEL_SENTINEL.isEqual(obj))
    ) {
      return { __op: 'deleteField' };
    }
    if (
      ctorName === 'ServerTimestampTransform' ||
      (typeof TS_SENTINEL.isEqual === 'function' && TS_SENTINEL.isEqual(obj))
    ) {
      return { __op: 'serverTimestamp' };
    }
    if (ctorName === 'NumericIncrementTransform') {
      const delta = typeof obj.operand === 'number' ? obj.operand : Number((obj as { value?: unknown }).value ?? 0);
      return { __op: 'increment', value: delta };
    }
    if (ctorName === 'ArrayUnionTransform') {
      const els = Array.isArray(obj.elements) ? obj.elements : [];
      return { __op: 'arrayUnion', elements: els.map(serializeAdminValue) };
    }
    if (ctorName === 'ArrayRemoveTransform') {
      const els = Array.isArray(obj.elements) ? obj.elements : [];
      return { __op: 'arrayRemove', elements: els.map(serializeAdminValue) };
    }

    // Duck-typed Timestamp
    if (typeof obj.toMillis === 'function' && typeof obj.seconds === 'number' && typeof obj.nanoseconds === 'number') {
      return { __type: 'timestamp', seconds: obj.seconds, nanoseconds: obj.nanoseconds };
    }

    if (Array.isArray(val)) {
      return val.map(serializeAdminValue);
    }

    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v === undefined) continue;
      out[k] = serializeAdminValue(v);
    }
    return out;
  }

  return val;
}

function isSerializedTimestamp(v: unknown): v is { seconds?: number; nanoseconds?: number; _seconds?: number; _nanoseconds?: number; __type?: string } {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const obj = v as Record<string, unknown>;
  if (obj.__type === 'timestamp' && typeof obj.seconds === 'number') return true;
  const keys = Object.keys(obj);
  if (
    keys.length >= 2 &&
    keys.length <= 3 &&
    typeof obj.seconds === 'number' &&
    typeof obj.nanoseconds === 'number' &&
    !('__op' in obj)
  ) {
    return true;
  }
  if (
    keys.length >= 2 &&
    keys.length <= 3 &&
    typeof obj._seconds === 'number' &&
    typeof obj._nanoseconds === 'number'
  ) {
    return true;
  }
  return false;
}

function hydrateAdminValue(val: unknown): unknown {
  if (val === null || val === undefined || typeof val !== 'object') return val;
  if (Array.isArray(val)) return val.map(hydrateAdminValue);
  if (isSerializedTimestamp(val)) {
    const sec = typeof val.seconds === 'number' ? val.seconds : (val._seconds ?? 0);
    const ns = typeof val.nanoseconds === 'number' ? val.nanoseconds : (val._nanoseconds ?? 0);
    return new Timestamp(sec, ns);
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    out[k] = hydrateAdminValue(v);
  }
  return out;
}

function projectFields(data: Record<string, unknown>, fields?: string[]): Record<string, unknown> {
  if (!fields || fields.length === 0) return data;
  const out: Record<string, unknown> = {};
  for (const field of fields) {
    if (!field.includes('.')) {
      if (field in data) out[field] = data[field];
      continue;
    }
    const parts = field.split('.');
    let src: unknown = data;
    for (const part of parts) {
      if (!src || typeof src !== 'object') {
        src = undefined;
        break;
      }
      src = (src as Record<string, unknown>)[part];
    }
    if (src !== undefined) {
      let dst: Record<string, unknown> = out;
      for (let i = 0; i < parts.length - 1; i++) {
        const p = parts[i]!;
        if (!dst[p] || typeof dst[p] !== 'object') dst[p] = {};
        dst = dst[p] as Record<string, unknown>;
      }
      dst[parts[parts.length - 1]!] = src;
    }
  }
  return out;
}

class D1AdminClient {
  readonly baseUrl: string;
  readonly adminKey: string;
  readonly fetchImpl?: typeof fetch;

  constructor(cfg: D1AdminConfig) {
    this.baseUrl = cfg.baseUrl.replace(/\/+$/, '');
    this.adminKey = cfg.adminKey;
    this.fetchImpl = cfg.fetchImpl;
  }

  async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const fetcher = this.fetchImpl ?? globalThis.fetch;
    const headers: Record<string, string> = {
      'X-Inzan-Admin-Key': this.adminKey,
      ...(init.headers as Record<string, string> | undefined),
    };
    if (init.body !== undefined && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }

    const res = await fetcher(`${this.baseUrl}${path}`, {
      ...init,
      headers,
    });

    const text = await res.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = { error: text };
      }
    }

    if (!res.ok) {
      const errObj = (parsed && typeof parsed === 'object' ? parsed : {}) as {
        error?: string;
        code?: string;
      };
      const error = new Error(errObj.error || `D1 Admin API error (${res.status})`) as Error & {
        code?: string;
        status?: number;
      };
      error.code = errObj.code || (res.status === 404 ? 'not-found' : res.status === 403 ? 'permission-denied' : 'unavailable');
      error.status = res.status;
      throw error;
    }

    return parsed as T;
  }
}

export class D1AdminDocSnapshot {
  readonly id: string;
  readonly ref: D1AdminDocRef;
  readonly exists: boolean;
  private readonly _data: Record<string, unknown> | undefined;

  constructor(ref: D1AdminDocRef, data: Record<string, unknown> | undefined) {
    this.ref = ref;
    this.id = ref.id;
    this._data = data;
    this.exists = data !== undefined;
  }

  data(): Record<string, unknown> | undefined {
    return this._data;
  }

  get(fieldPath: string | FieldPath): unknown {
    if (!this._data) return undefined;
    const path = fieldPathToString(fieldPath);
    if (path === '__name__') return this.id;
    return path.split('.').reduce<unknown>((acc, key) => {
      if (acc && typeof acc === 'object') return (acc as Record<string, unknown>)[key];
      return undefined;
    }, this._data);
  }
}

export class D1AdminQueryDocSnapshot extends D1AdminDocSnapshot {
  override readonly exists = true as const;

  constructor(ref: D1AdminDocRef, data: Record<string, unknown>) {
    super(ref, data);
  }

  override data(): Record<string, unknown> {
    return super.data()!;
  }
}

export class D1AdminQuerySnapshot {
  readonly docs: D1AdminQueryDocSnapshot[];

  constructor(docs: D1AdminQueryDocSnapshot[]) {
    this.docs = docs;
  }

  get empty(): boolean {
    return this.docs.length === 0;
  }

  get size(): number {
    return this.docs.length;
  }

  forEach(cb: (doc: D1AdminQueryDocSnapshot) => void, thisArg?: unknown): void {
    for (const d of this.docs) {
      cb.call(thisArg, d);
    }
  }
}

export class D1AdminDocRef {
  readonly id: string;
  readonly path: string;
  readonly colPath: string;
  private readonly client: D1AdminClient;
  private readonly firestoreRef: D1AdminFirestore;

  constructor(firestore: D1AdminFirestore, client: D1AdminClient, fullPath: string) {
    this.firestoreRef = firestore;
    this.client = client;
    this.path = normalizePath(fullPath);
    const parts = this.path.split('/');
    this.id = parts[parts.length - 1] || '';
    this.colPath = parts.slice(0, -1).join('/');
  }

  get parent(): D1AdminCollectionRef {
    return new D1AdminCollectionRef(this.firestoreRef, this.client, this.colPath);
  }

  get firestore(): D1AdminFirestore {
    return this.firestoreRef;
  }

  collection(collectionPath: string): D1AdminCollectionRef {
    return new D1AdminCollectionRef(
      this.firestoreRef,
      this.client,
      normalizePath(this.path, collectionPath)
    );
  }

  async get(): Promise<D1AdminDocSnapshot> {
    const res = await this.client.request<{
      exists: boolean;
      data?: Record<string, unknown>;
    }>(`/v1/doc?col=${encodeURIComponent(this.colPath)}&id=${encodeURIComponent(this.id)}`);

    if (!res.exists || !res.data) {
      return new D1AdminDocSnapshot(this, undefined);
    }
    return new D1AdminDocSnapshot(this, hydrateAdminValue(res.data) as Record<string, unknown>);
  }

  async set(data: Record<string, unknown>, options?: { merge?: boolean; mergeFields?: unknown[] }): Promise<{ writeTime: Timestamp }> {
    const isMerge = Boolean(options?.merge || (options?.mergeFields && options.mergeFields.length > 0));
    await this.client.request('/v1/doc', {
      method: 'POST',
      body: JSON.stringify({
        col: this.colPath,
        id: this.id,
        data: serializeAdminValue(data),
        mode: isMerge ? 'merge' : 'set',
      }),
    });
    return { writeTime: Timestamp.now() };
  }

  async create(data: Record<string, unknown>): Promise<{ writeTime: Timestamp }> {
    const existing = await this.get();
    if (existing.exists) {
      const err = new Error(`Document already exists: ${this.path}`) as Error & { code: string };
      err.code = 'already-exists';
      throw err;
    }
    return this.set(data);
  }

  async update(
    dataOrField: Record<string, unknown> | string | FieldPath,
    value?: unknown,
    ...more: unknown[]
  ): Promise<{ writeTime: Timestamp }> {
    let payload: Record<string, unknown>;
    if (typeof dataOrField === 'string' || (dataOrField && typeof (dataOrField as FieldPath).isEqual === 'function')) {
      payload = {};
      payload[fieldPathToString(dataOrField as string | FieldPath)] = serializeAdminValue(value);
      for (let i = 0; i < more.length; i += 2) {
        const k = fieldPathToString(more[i] as string | FieldPath);
        payload[k] = serializeAdminValue(more[i + 1]);
      }
    } else {
      payload = serializeAdminValue(dataOrField) as Record<string, unknown>;
    }

    await this.client.request('/v1/doc', {
      method: 'PATCH',
      body: JSON.stringify({
        col: this.colPath,
        id: this.id,
        data: payload,
      }),
    });
    return { writeTime: Timestamp.now() };
  }

  async delete(): Promise<{ writeTime: Timestamp }> {
    await this.client.request(
      `/v1/doc?col=${encodeURIComponent(this.colPath)}&id=${encodeURIComponent(this.id)}`,
      { method: 'DELETE' }
    );
    return { writeTime: Timestamp.now() };
  }
}

interface AdminCursorSpec {
  args: unknown[];
  inclusive: boolean;
}

interface QueryState {
  filters: Array<{ kind: 'where'; field: string; op: string; value: unknown }>;
  orderBy: Array<{ field: string; dir: 'asc' | 'desc' }>;
  limit?: number;
  limitToLast?: number;
  startBound?: AdminCursorSpec;
  endBound?: AdminCursorSpec;
  selectFields?: string[];
}

export class D1AdminQuery {
  readonly path: string;
  protected readonly firestoreRef: D1AdminFirestore;
  protected readonly client: D1AdminClient;
  protected readonly state: QueryState;

  constructor(
    firestore: D1AdminFirestore,
    client: D1AdminClient,
    colPath: string,
    state: QueryState = { filters: [], orderBy: [] }
  ) {
    this.firestoreRef = firestore;
    this.client = client;
    this.path = normalizePath(colPath);
    this.state = state;
  }

  where(fieldPath: string | FieldPath, opStr: string, value: unknown): D1AdminQuery {
    return new D1AdminQuery(this.firestoreRef, this.client, this.path, {
      ...this.state,
      filters: [
        ...this.state.filters,
        {
          kind: 'where',
          field: fieldPathToString(fieldPath),
          op: opStr,
          value: serializeAdminValue(value),
        },
      ],
    });
  }

  orderBy(fieldPath: string | FieldPath, directionStr: 'asc' | 'desc' = 'asc'): D1AdminQuery {
    return new D1AdminQuery(this.firestoreRef, this.client, this.path, {
      ...this.state,
      orderBy: [...this.state.orderBy, { field: fieldPathToString(fieldPath), dir: directionStr }],
    });
  }

  limit(n: number): D1AdminQuery {
    return new D1AdminQuery(this.firestoreRef, this.client, this.path, {
      ...this.state,
      limit: n,
    });
  }

  limitToLast(n: number): D1AdminQuery {
    return new D1AdminQuery(this.firestoreRef, this.client, this.path, {
      ...this.state,
      limitToLast: n,
    });
  }

  select(...fields: Array<string | FieldPath>): D1AdminQuery {
    return new D1AdminQuery(this.firestoreRef, this.client, this.path, {
      ...this.state,
      selectFields: fields.map(fieldPathToString),
    });
  }

  startAt(...args: unknown[]): D1AdminQuery {
    return new D1AdminQuery(this.firestoreRef, this.client, this.path, {
      ...this.state,
      startBound: { args, inclusive: true },
    });
  }

  startAfter(...args: unknown[]): D1AdminQuery {
    return new D1AdminQuery(this.firestoreRef, this.client, this.path, {
      ...this.state,
      startBound: { args, inclusive: false },
    });
  }

  endAt(...args: unknown[]): D1AdminQuery {
    return new D1AdminQuery(this.firestoreRef, this.client, this.path, {
      ...this.state,
      endBound: { args, inclusive: true },
    });
  }

  endBefore(...args: unknown[]): D1AdminQuery {
    return new D1AdminQuery(this.firestoreRef, this.client, this.path, {
      ...this.state,
      endBound: { args, inclusive: false },
    });
  }

  private resolveBound(spec?: AdminCursorSpec) {
    if (!spec) return undefined;
    if (spec.args.length === 1 && spec.args[0] instanceof D1AdminDocSnapshot) {
      const snap = spec.args[0];
      const effectiveOrder =
        this.state.orderBy.length > 0
          ? this.state.orderBy
          : [{ field: '__name__', dir: 'asc' as const }];
      return {
        values: effectiveOrder.map((c) => serializeAdminValue(snap.get(c.field))),
        docId: snap.id,
        inclusive: spec.inclusive,
      };
    }
    return {
      values: spec.args.map(serializeAdminValue),
      inclusive: spec.inclusive,
    };
  }

  async get(): Promise<D1AdminQuerySnapshot> {
    const payload = {
      colPath: this.path,
      filters: this.state.filters,
      orderBy: this.state.orderBy,
      startBound: this.resolveBound(this.state.startBound),
      endBound: this.resolveBound(this.state.endBound),
      limit: this.state.limit,
      limitToLast: this.state.limitToLast,
    };

    const res = await this.client.request<{
      docs: Array<{ id: string; data: Record<string, unknown> }>;
    }>('/v1/query', {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    const docs = res.docs.map((row) => {
      const ref = new D1AdminDocRef(this.firestoreRef, this.client, `${this.path}/${row.id}`);
      const hydrated = hydrateAdminValue(row.data) as Record<string, unknown>;
      const projected = projectFields(hydrated, this.state.selectFields);
      return new D1AdminQueryDocSnapshot(ref, projected);
    });

    return new D1AdminQuerySnapshot(docs);
  }
}

export class D1AdminCollectionRef extends D1AdminQuery {
  readonly id: string;

  constructor(firestore: D1AdminFirestore, client: D1AdminClient, colPath: string) {
    super(firestore, client, colPath);
    const parts = this.path.split('/');
    this.id = parts[parts.length - 1] || '';
  }

  get parent(): D1AdminDocRef | null {
    const parts = this.path.split('/');
    if (parts.length <= 1) return null;
    return new D1AdminDocRef(this.firestoreRef, this.client, parts.slice(0, -1).join('/'));
  }

  doc(documentPath?: string): D1AdminDocRef {
    const seg = documentPath && documentPath.trim() ? documentPath.trim() : generateAutoId();
    return new D1AdminDocRef(this.firestoreRef, this.client, normalizePath(this.path, seg));
  }

  async add(data: Record<string, unknown>): Promise<D1AdminDocRef> {
    const res = await this.client.request<{ ok: boolean; id: string }>('/v1/doc', {
      method: 'POST',
      body: JSON.stringify({
        col: this.path,
        data: serializeAdminValue(data),
        mode: 'set',
      }),
    });
    return new D1AdminDocRef(this.firestoreRef, this.client, `${this.path}/${res.id}`);
  }
}

interface BatchOp {
  type: 'set' | 'merge' | 'update' | 'delete';
  col: string;
  id: string;
  data?: Record<string, unknown>;
}

const MAX_OPS_PER_BATCH_REQUEST = 100;

export class D1AdminWriteBatch {
  private ops: BatchOp[] = [];
  private readonly client: D1AdminClient;

  constructor(client: D1AdminClient) {
    this.client = client;
  }

  set(ref: D1AdminDocRef, data: Record<string, unknown>, options?: { merge?: boolean; mergeFields?: unknown[] }): this {
    const isMerge = Boolean(options?.merge || (options?.mergeFields && options.mergeFields.length > 0));
    this.ops.push({
      type: isMerge ? 'merge' : 'set',
      col: ref.colPath,
      id: ref.id,
      data: serializeAdminValue(data) as Record<string, unknown>,
    });
    return this;
  }

  create(ref: D1AdminDocRef, data: Record<string, unknown>): this {
    return this.set(ref, data);
  }

  update(ref: D1AdminDocRef, data: Record<string, unknown>): this {
    this.ops.push({
      type: 'update',
      col: ref.colPath,
      id: ref.id,
      data: serializeAdminValue(data) as Record<string, unknown>,
    });
    return this;
  }

  delete(ref: D1AdminDocRef): this {
    this.ops.push({
      type: 'delete',
      col: ref.colPath,
      id: ref.id,
    });
    return this;
  }

  async commit(): Promise<Array<{ writeTime: Timestamp }>> {
    if (this.ops.length === 0) return [];
    const results: Array<{ writeTime: Timestamp }> = [];
    for (let i = 0; i < this.ops.length; i += MAX_OPS_PER_BATCH_REQUEST) {
      const chunk = this.ops.slice(i, i + MAX_OPS_PER_BATCH_REQUEST);
      await this.client.request('/v1/batch', {
        method: 'POST',
        body: JSON.stringify({ ops: chunk }),
      });
      for (let j = 0; j < chunk.length; j++) {
        results.push({ writeTime: Timestamp.now() });
      }
    }
    this.ops = [];
    return results;
  }
}

export class D1AdminTransaction {
  private readonly batchObj: D1AdminWriteBatch;

  constructor(client: D1AdminClient) {
    this.batchObj = new D1AdminWriteBatch(client);
  }

  async get(refOrQuery: D1AdminDocRef | D1AdminQuery): Promise<D1AdminDocSnapshot | D1AdminQuerySnapshot> {
    return refOrQuery.get();
  }

  set(ref: D1AdminDocRef, data: Record<string, unknown>, options?: { merge?: boolean }): this {
    this.batchObj.set(ref, data, options);
    return this;
  }

  create(ref: D1AdminDocRef, data: Record<string, unknown>): this {
    this.batchObj.create(ref, data);
    return this;
  }

  update(ref: D1AdminDocRef, data: Record<string, unknown>): this {
    this.batchObj.update(ref, data);
    return this;
  }

  delete(ref: D1AdminDocRef): this {
    this.batchObj.delete(ref);
    return this;
  }

  async _commit(): Promise<void> {
    await this.batchObj.commit();
  }
}

export class D1AdminFirestore {
  readonly __isD1Admin = true;
  readonly _databaseId = { projectId: 'inzan-crm-spark-26' };
  private readonly client: D1AdminClient;

  constructor(cfg: D1AdminConfig) {
    this.client = new D1AdminClient(cfg);
  }

  collection(collectionPath: string): D1AdminCollectionRef {
    return new D1AdminCollectionRef(this, this.client, collectionPath);
  }

  doc(documentPath: string): D1AdminDocRef {
    return new D1AdminDocRef(this, this.client, documentPath);
  }

  batch(): D1AdminWriteBatch {
    return new D1AdminWriteBatch(this.client);
  }

  async getAll(...refs: D1AdminDocRef[]): Promise<D1AdminDocSnapshot[]> {
    return Promise.all(refs.map((r) => r.get()));
  }

  async runTransaction<T>(fn: (tx: D1AdminTransaction) => Promise<T>): Promise<T> {
    const tx = new D1AdminTransaction(this.client);
    const out = await fn(tx);
    await tx._commit();
    return out;
  }
}

export function createInzanD1AdminFirestore(
  adminKey: string,
  baseUrl: string = DEFAULT_BASE_URL,
  fetchImpl?: typeof fetch
): Firestore {
  return new D1AdminFirestore({
    adminKey,
    baseUrl,
    fetchImpl,
  }) as unknown as Firestore;
}
