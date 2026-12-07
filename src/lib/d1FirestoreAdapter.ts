import { getAuth } from 'firebase/auth';
import {
  cacheDoc,
  cacheDocs,
  enqueueOutboxOp,
  flushOutbox,
  getCachedDoc,
  getCachedDocSync,
  getOutboxCount,
  isRetryableOfflineError,
  queryCachedDocs,
  removeCachedDoc,
} from './d1OfflineCache';

export type DocumentData = Record<string, unknown>;

export type WhereFilterOp =
  | '=='
  | '!='
  | '<'
  | '<='
  | '>'
  | '>='
  | 'in'
  | 'not-in'
  | 'array-contains'
  | 'array-contains-any';

export interface SetOptions {
  merge?: boolean;
  mergeFields?: Array<string | FieldPath>;
}

export type Unsubscribe = () => void;

// ---------------------------------------------------------------------------
// Configuration & Fetch Plumbing (injectable for tests)
// ---------------------------------------------------------------------------

interface AdapterConfig {
  baseUrl: string;
  pollIntervalMs: number;
  fetchImpl?: typeof fetch;
  getToken?: () => Promise<string | null>;
}

const envBaseUrl =
  typeof import.meta !== 'undefined' &&
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_INZAN_DB_URL;

const config: AdapterConfig = {
  baseUrl: (envBaseUrl || 'https://db.inzanathletics.com').replace(/\/+$/, ''),
  pollIntervalMs: 10000,
};

export function configureD1Adapter(partial: Partial<AdapterConfig>): void {
  if (partial.baseUrl !== undefined) {
    config.baseUrl = partial.baseUrl.replace(/\/+$/, '');
  }
  if (partial.pollIntervalMs !== undefined) {
    config.pollIntervalMs = partial.pollIntervalMs;
  }
  if ('fetchImpl' in partial) {
    config.fetchImpl = partial.fetchImpl;
  }
  if ('getToken' in partial) {
    config.getToken = partial.getToken;
  }
}

let cachedAuthToken: { uid: string; token: string; expiresAt: number } | null = null;
const AUTH_TOKEN_CACHE_TTL_MS = 45_000;

async function resolveAuthToken(forceRefresh = false): Promise<string | null> {
  if (config.getToken) {
    return config.getToken();
  }
  try {
    const auth = getAuth();
    const user = auth?.currentUser;
    if (!user) {
      cachedAuthToken = null;
      return null;
    }
    const now = Date.now();
    if (
      !forceRefresh &&
      cachedAuthToken &&
      cachedAuthToken.uid === user.uid &&
      cachedAuthToken.expiresAt > now
    ) {
      return cachedAuthToken.token;
    }
    const token = await user.getIdToken(forceRefresh);
    if (token) {
      cachedAuthToken = { uid: user.uid, token, expiresAt: now + AUTH_TOKEN_CACHE_TTL_MS };
    }
    return token;
  } catch {
    return null;
  }
}

async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const fetcher = config.fetchImpl ?? globalThis.fetch;
  const method = (init.method || 'GET').toUpperCase();
  const isIdempotentRead = method === 'GET' || path === '/v1/query';
  const timeoutMs = isIdempotentRead ? 15_000 : 25_000;
  const maxAttempts = isIdempotentRead ? 3 : 1;

  let retriedAuth = false;
  let lastError: unknown;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const token = await resolveAuthToken(retriedAuth);
    const headers: Record<string, string> = {
      ...(init.headers as Record<string, string> | undefined),
    };
    if (init.body !== undefined && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    const useController = typeof AbortController !== 'undefined' && !init.signal;
    const controller = useController ? new AbortController() : null;
    const timeoutId = controller
      ? setTimeout(() => controller.abort(new Error(`D1 request timeout (${timeoutMs}ms): ${path}`)), timeoutMs)
      : null;

    try {
      const res = await fetcher(`${config.baseUrl}${path}`, {
        ...init,
        headers,
        ...(controller ? { signal: controller.signal } : {}),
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

      if (res.status === 401 && !retriedAuth && !config.getToken) {
        retriedAuth = true;
        cachedAuthToken = null;
        attempt -= 1;
        continue;
      }

      if (!res.ok) {
        const errObj = (parsed && typeof parsed === 'object' ? parsed : {}) as {
          error?: string;
          code?: string;
        };
        const error = new Error(errObj.error || `D1 API error (${res.status})`) as Error & {
          code?: string;
          status?: number;
        };
        error.code =
          errObj.code ||
          (res.status === 404 ? 'not-found' : res.status === 403 ? 'permission-denied' : 'unavailable');
        error.status = res.status;

        if (isIdempotentRead && attempt + 1 < maxAttempts && (res.status === 408 || res.status === 429 || res.status >= 500)) {
          lastError = error;
          const delayMs = config.fetchImpl ? 25 : 300 * Math.pow(3, attempt);
          await new Promise((r) => setTimeout(r, delayMs));
          continue;
        }
        throw error;
      }

      return parsed as T;
    } catch (err) {
      if (init.signal?.aborted) {
        throw err;
      }
      lastError = err;
      if (isIdempotentRead && attempt + 1 < maxAttempts && isRetryableOfflineError(err)) {
        const delayMs = config.fetchImpl ? 25 : 300 * Math.pow(3, attempt);
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      throw err;
    } finally {
      if (timeoutId !== null) clearTimeout(timeoutId);
    }
  }

  throw lastError;
}

// ---------------------------------------------------------------------------
// Timestamp, FieldPath, and Sentinels
// ---------------------------------------------------------------------------

export class Timestamp {
  readonly seconds: number;
  readonly nanoseconds: number;

  constructor(seconds: number, nanoseconds: number) {
    this.seconds = Math.floor(seconds);
    this.nanoseconds = Math.floor(nanoseconds);
  }

  static now(): Timestamp {
    return Timestamp.fromMillis(Date.now());
  }

  static fromDate(date: Date): Timestamp {
    return Timestamp.fromMillis(date.getTime());
  }

  static fromMillis(milliseconds: number): Timestamp {
    const seconds = Math.floor(milliseconds / 1000);
    const nanoseconds = Math.max(0, Math.floor((milliseconds - seconds * 1000) * 1_000_000));
    return new Timestamp(seconds, nanoseconds);
  }

  toDate(): Date {
    return new Date(this.toMillis());
  }

  toMillis(): number {
    return this.seconds * 1000 + Math.floor(this.nanoseconds / 1_000_000);
  }

  isEqual(other: Timestamp): boolean {
    return (
      other instanceof Timestamp &&
      this.seconds === other.seconds &&
      this.nanoseconds === other.nanoseconds
    );
  }

  valueOf(): string {
    return `Timestamp(seconds=${this.seconds}, nanoseconds=${this.nanoseconds})`;
  }

  toJSON(): { seconds: number; nanoseconds: number } {
    return { seconds: this.seconds, nanoseconds: this.nanoseconds };
  }
}

export class FieldPath {
  readonly segments: string[];
  constructor(...fieldNames: string[]) {
    this.segments = fieldNames;
  }
  toString(): string {
    return this.segments.join('.');
  }
}

const DOC_ID_SENTINEL = new FieldPath('__name__');
export function documentId(): FieldPath {
  return DOC_ID_SENTINEL;
}

export class FieldValue {
  readonly __op: string;
  constructor(op: string) {
    this.__op = op;
  }
}

class ServerTimestampSentinel extends FieldValue {
  constructor() {
    super('serverTimestamp');
  }
}

class IncrementSentinel extends FieldValue {
  readonly value: number;
  constructor(value: number) {
    super('increment');
    this.value = value;
  }
}

class ArrayUnionSentinel extends FieldValue {
  readonly elements: unknown[];
  constructor(elements: unknown[]) {
    super('arrayUnion');
    this.elements = elements;
  }
}

class ArrayRemoveSentinel extends FieldValue {
  readonly elements: unknown[];
  constructor(elements: unknown[]) {
    super('arrayRemove');
    this.elements = elements;
  }
}

class DeleteFieldSentinel extends FieldValue {
  constructor() {
    super('deleteField');
  }
}

export function serverTimestamp(): FieldValue {
  return new ServerTimestampSentinel();
}

export function increment(n: number): FieldValue {
  return new IncrementSentinel(n);
}

export function arrayUnion(...elements: unknown[]): FieldValue {
  return new ArrayUnionSentinel(elements);
}

export function arrayRemove(...elements: unknown[]): FieldValue {
  return new ArrayRemoveSentinel(elements);
}

export function deleteField(): FieldValue {
  return new DeleteFieldSentinel();
}

function fieldPathToString(fp: string | FieldPath): string {
  if (fp instanceof FieldPath) {
    return fp === DOC_ID_SENTINEL ? '__name__' : fp.toString();
  }
  return String(fp);
}

// ---------------------------------------------------------------------------
// Value Serialization & Hydration
// ---------------------------------------------------------------------------

function isTimestampLikeObject(v: unknown): v is { seconds?: number; nanoseconds?: number; _seconds?: number; _nanoseconds?: number; __type?: string } {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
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

export function serializeValue(val: unknown): unknown {
  if (val === undefined || val === null) return val;
  if (val instanceof Timestamp) {
    return { __type: 'timestamp', seconds: val.seconds, nanoseconds: val.nanoseconds };
  }
  if (val instanceof Date) {
    const ts = Timestamp.fromDate(val);
    return { __type: 'timestamp', seconds: ts.seconds, nanoseconds: ts.nanoseconds };
  }
  if (val instanceof ServerTimestampSentinel) {
    return { __op: 'serverTimestamp' };
  }
  if (val instanceof IncrementSentinel) {
    return { __op: 'increment', value: val.value };
  }
  if (val instanceof ArrayUnionSentinel) {
    return { __op: 'arrayUnion', elements: val.elements.map(serializeValue) };
  }
  if (val instanceof ArrayRemoveSentinel) {
    return { __op: 'arrayRemove', elements: val.elements.map(serializeValue) };
  }
  if (val instanceof DeleteFieldSentinel) {
    return { __op: 'deleteField' };
  }
  if (val instanceof DocumentReference) {
    return val.path;
  }
  if (Array.isArray(val)) {
    return val.map(serializeValue);
  }
  if (typeof val === 'object') {
    // Support duck-typed Timestamp from firebase/firestore or plain objects
    const rec = val as Record<string, unknown>;
    if (typeof rec.toMillis === 'function' && typeof rec.seconds === 'number' && typeof rec.nanoseconds === 'number') {
      return { __type: 'timestamp', seconds: rec.seconds, nanoseconds: rec.nanoseconds };
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rec)) {
      if (v === undefined) continue;
      out[k] = serializeValue(v);
    }
    return out;
  }
  return val;
}

export function hydrateValue(val: unknown): unknown {
  if (val === null || val === undefined || typeof val !== 'object') return val;
  if (Array.isArray(val)) return val.map(hydrateValue);
  if (isTimestampLikeObject(val)) {
    const sec = typeof val.seconds === 'number' ? val.seconds : (val._seconds ?? 0);
    const ns = typeof val.nanoseconds === 'number' ? val.nanoseconds : (val._nanoseconds ?? 0);
    return new Timestamp(sec, ns);
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    out[k] = hydrateValue(v);
  }
  return out;
}

function hydrateData(data: Record<string, unknown>): DocumentData {
  return hydrateValue(data) as DocumentData;
}

// ---------------------------------------------------------------------------
// Database & References
// ---------------------------------------------------------------------------

export class Firestore {
  readonly app: unknown;
  readonly databaseId: string;
  readonly type = 'firestore';
  constructor(app?: unknown, databaseId = '(default)') {
    this.app = app;
    this.databaseId = databaseId;
  }
}

export function getFirestore(app?: unknown): Firestore {
  return new Firestore(app);
}

export function initializeFirestore(
  app?: unknown,
  _settings?: unknown,
  databaseId?: string
): Firestore {
  return new Firestore(app, databaseId || '(default)');
}

export function persistentLocalCache(_settings?: unknown): Record<string, unknown> {
  return { kind: 'persistentLocalCache' };
}

export function persistentMultipleTabManager(): Record<string, unknown> {
  return { kind: 'persistentMultipleTabManager' };
}

function normalizeSegments(...segments: string[]): string[] {
  return segments
    .flatMap((s) => String(s).split('/'))
    .map((s) => s.trim())
    .filter(Boolean);
}

function generateAutoId(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let id = '';
  const cryptoObj = globalThis.crypto;
  if (cryptoObj?.getRandomValues) {
    const bytes = new Uint8Array(20);
    cryptoObj.getRandomValues(bytes);
    for (let i = 0; i < 20; i++) {
      id += chars.charAt((bytes[i] ?? 0) % chars.length);
    }
    return id;
  }
  for (let i = 0; i < 20; i++) {
    id += chars[Math.floor(Math.random() * chars.length)];
  }
  return id;
}

export class DocumentReference<T = DocumentData> {
  readonly type = 'document' as const;
  readonly firestore: Firestore;
  readonly path: string;
  readonly id: string;
  readonly colPath: string;

  constructor(firestore: Firestore, path: string) {
    this.firestore = firestore;
    this.path = normalizeSegments(path).join('/');
    const parts = this.path.split('/');
    this.id = parts[parts.length - 1] || '';
    this.colPath = parts.slice(0, -1).join('/');
  }

  get parent(): CollectionReference<T> {
    return new CollectionReference<T>(this.firestore, this.colPath);
  }

  withConverter<U>(_converter: unknown): DocumentReference<U> {
    return this as unknown as DocumentReference<U>;
  }
}

export class Query<T = DocumentData> {
  readonly type: 'query' | 'collection' = 'query';
  readonly firestore: Firestore;
  readonly path: string;
  readonly constraints: QueryConstraint[];

  constructor(firestore: Firestore, path: string, constraints: QueryConstraint[] = []) {
    this.firestore = firestore;
    this.path = normalizeSegments(path).join('/');
    this.constraints = constraints;
  }

  withConverter<U>(_converter: unknown): Query<U> {
    return this as unknown as Query<U>;
  }
}

export class CollectionReference<T = DocumentData> extends Query<T> {
  override readonly type = 'collection' as const;
  readonly id: string;

  constructor(firestore: Firestore, path: string) {
    const normalized = normalizeSegments(path).join('/');
    super(firestore, normalized, []);
    const parts = normalized.split('/');
    this.id = parts[parts.length - 1] || '';
  }

  get parent(): DocumentReference<DocumentData> | null {
    const parts = this.path.split('/');
    if (parts.length <= 1) return null;
    return new DocumentReference(this.firestore, parts.slice(0, -1).join('/'));
  }

  override withConverter<U>(_converter: unknown): CollectionReference<U> {
    return this as unknown as CollectionReference<U>;
  }
}

export function collection(
  parent: Firestore | CollectionReference<unknown> | DocumentReference<unknown>,
  ...pathSegments: string[]
): CollectionReference<DocumentData> {
  if (parent instanceof Firestore) {
    return new CollectionReference(parent, normalizeSegments(...pathSegments).join('/'));
  }
  const base = parent.path;
  return new CollectionReference(
    parent.firestore,
    normalizeSegments(base, ...pathSegments).join('/')
  );
}

export function doc(
  parent: Firestore | CollectionReference<unknown> | DocumentReference<unknown>,
  ...pathSegments: string[]
): DocumentReference<DocumentData> {
  if (parent instanceof CollectionReference && pathSegments.length === 0) {
    return new DocumentReference(parent.firestore, `${parent.path}/${generateAutoId()}`);
  }
  if (parent instanceof Firestore) {
    return new DocumentReference(parent, normalizeSegments(...pathSegments).join('/'));
  }
  return new DocumentReference(
    parent.firestore,
    normalizeSegments(parent.path, ...pathSegments).join('/')
  );
}

// ---------------------------------------------------------------------------
// Snapshots
// ---------------------------------------------------------------------------

export interface SnapshotMetadata {
  fromCache: boolean;
  hasPendingWrites: boolean;
}

export class DocumentSnapshot<T = DocumentData> {
  readonly id: string;
  readonly ref: DocumentReference<T>;
  readonly metadata: SnapshotMetadata;
  protected readonly _data: T | undefined;

  constructor(
    ref: DocumentReference<T>,
    data: T | undefined,
    metadata: SnapshotMetadata = { fromCache: false, hasPendingWrites: false }
  ) {
    this.ref = ref;
    this.id = ref.id;
    this._data = data;
    this.metadata = metadata;
  }

  exists(): this is QueryDocumentSnapshot<T> {
    return this._data !== undefined;
  }

  data(): T | undefined {
    return this._data;
  }

  get(fieldPath: string | FieldPath): unknown {
    if (!this._data || typeof this._data !== 'object') return undefined;
    const path = fieldPathToString(fieldPath);
    if (path === '__name__') return this.id;
    return path.split('.').reduce<unknown>((acc, key) => {
      if (acc && typeof acc === 'object') return (acc as Record<string, unknown>)[key];
      return undefined;
    }, this._data);
  }
}

export class QueryDocumentSnapshot<T = DocumentData> extends DocumentSnapshot<T> {
  constructor(
    ref: DocumentReference<T>,
    data: T,
    metadata: SnapshotMetadata = { fromCache: false, hasPendingWrites: false }
  ) {
    super(ref, data, metadata);
  }

  override exists(): this is QueryDocumentSnapshot<T> {
    return true;
  }

  override data(): T {
    return this._data as T;
  }
}

export type DocumentChangeType = 'added' | 'modified' | 'removed';

export interface DocumentChange<T = DocumentData> {
  type: DocumentChangeType;
  doc: QueryDocumentSnapshot<T>;
  oldIndex: number;
  newIndex: number;
}

export class QuerySnapshot<T = DocumentData> {
  readonly docs: QueryDocumentSnapshot<T>[];
  readonly query: Query<T>;
  readonly metadata: SnapshotMetadata;
  private readonly _changes?: DocumentChange<T>[];

  constructor(
    queryObj: Query<T>,
    docs: QueryDocumentSnapshot<T>[],
    metadata: SnapshotMetadata = { fromCache: false, hasPendingWrites: false },
    changes?: DocumentChange<T>[]
  ) {
    this.query = queryObj;
    this.docs = docs;
    this.metadata = metadata;
    this._changes = changes;
  }

  get size(): number {
    return this.docs.length;
  }

  get empty(): boolean {
    return this.docs.length === 0;
  }

  forEach(callback: (result: QueryDocumentSnapshot<T>) => void, thisArg?: unknown): void {
    for (const d of this.docs) {
      callback.call(thisArg, d);
    }
  }

  docChanges(): DocumentChange<T>[] {
    if (this._changes) return this._changes;
    return this.docs.map((d, index) => ({
      type: 'added' as const,
      doc: d,
      oldIndex: -1,
      newIndex: index,
    }));
  }
}

// ---------------------------------------------------------------------------
// Query Constraints & Serialization
// ---------------------------------------------------------------------------

export type QueryConstraintType =
  | 'where'
  | 'or'
  | 'and'
  | 'orderBy'
  | 'limit'
  | 'limitToLast'
  | 'startAt'
  | 'startAfter'
  | 'endAt'
  | 'endBefore';

export interface QueryConstraint {
  readonly type: QueryConstraintType;
  readonly _payload: unknown;
}

export interface QueryCompositeFilterConstraint extends QueryConstraint {
  readonly type: 'or' | 'and';
}

export interface QueryFieldFilterConstraint extends QueryConstraint {
  readonly type: 'where';
}

export function where(
  fieldPath: string | FieldPath,
  opStr: WhereFilterOp,
  value: unknown
): QueryFieldFilterConstraint {
  return {
    type: 'where',
    _payload: {
      kind: 'where',
      field: fieldPathToString(fieldPath),
      op: opStr,
      value: serializeValue(value),
    },
  };
}

export function or(
  ...queryConstraints: Array<QueryFieldFilterConstraint | QueryCompositeFilterConstraint>
): QueryCompositeFilterConstraint {
  return {
    type: 'or',
    _payload: {
      kind: 'or',
      filters: queryConstraints.map((c) => c._payload),
    },
  };
}

export function and(
  ...queryConstraints: Array<QueryFieldFilterConstraint | QueryCompositeFilterConstraint>
): QueryCompositeFilterConstraint {
  return {
    type: 'and',
    _payload: {
      kind: 'and',
      filters: queryConstraints.map((c) => c._payload),
    },
  };
}

export function orderBy(
  fieldPath: string | FieldPath,
  directionStr: 'asc' | 'desc' = 'asc'
): QueryConstraint {
  return {
    type: 'orderBy',
    _payload: { field: fieldPathToString(fieldPath), dir: directionStr },
  };
}

export function limit(n: number): QueryConstraint {
  return { type: 'limit', _payload: n };
}

export function limitToLast(n: number): QueryConstraint {
  return { type: 'limitToLast', _payload: n };
}

export function startAt(...docOrFieldValues: unknown[]): QueryConstraint {
  return { type: 'startAt', _payload: docOrFieldValues };
}

export function startAfter(...docOrFieldValues: unknown[]): QueryConstraint {
  return { type: 'startAfter', _payload: docOrFieldValues };
}

export function endAt(...docOrFieldValues: unknown[]): QueryConstraint {
  return { type: 'endAt', _payload: docOrFieldValues };
}

export function endBefore(...docOrFieldValues: unknown[]): QueryConstraint {
  return { type: 'endBefore', _payload: docOrFieldValues };
}

export function query<T = DocumentData>(
  baseQuery: Query<T>,
  ...queryConstraints: QueryConstraint[]
): Query<T> {
  const flatConstraints: QueryConstraint[] = [...baseQuery.constraints];
  for (const c of queryConstraints) {
    if (c) flatConstraints.push(c);
  }
  return new Query<T>(baseQuery.firestore, baseQuery.path, flatConstraints);
}

function buildCursorBound(
  rawArgs: unknown[],
  orderClauses: Array<{ field: string; dir: 'asc' | 'desc' }>,
  inclusive: boolean
): { values: unknown[]; docId?: string; inclusive: boolean } {
  if (rawArgs.length === 1 && rawArgs[0] instanceof DocumentSnapshot) {
    const snap = rawArgs[0];
    const effectiveOrder =
      orderClauses.length > 0 ? orderClauses : [{ field: '__name__', dir: 'asc' as const }];
    const values = effectiveOrder.map((clause) => serializeValue(snap.get(clause.field)));
    return { values, docId: snap.id, inclusive };
  }
  return {
    values: rawArgs.map(serializeValue),
    inclusive,
  };
}

function serializeQueryObj(q: Query<unknown>): Record<string, unknown> {
  const filters: unknown[] = [];
  const orderClauses: Array<{ field: string; dir: 'asc' | 'desc' }> = [];
  let limitVal: number | undefined;
  let limitToLastVal: number | undefined;
  let startBound: { values: unknown[]; docId?: string; inclusive: boolean } | undefined;
  let endBound: { values: unknown[]; docId?: string; inclusive: boolean } | undefined;

  // Extract filters & orderBy first so cursor snapshots know orderBy fields
  for (const c of q.constraints) {
    if (c.type === 'where' || c.type === 'or' || c.type === 'and') {
      filters.push(c._payload);
    } else if (c.type === 'orderBy') {
      orderClauses.push(c._payload as { field: string; dir: 'asc' | 'desc' });
    } else if (c.type === 'limit') {
      limitVal = c._payload as number;
    } else if (c.type === 'limitToLast') {
      limitToLastVal = c._payload as number;
    }
  }

  for (const c of q.constraints) {
    if (c.type === 'startAt') {
      startBound = buildCursorBound(c._payload as unknown[], orderClauses, true);
    } else if (c.type === 'startAfter') {
      startBound = buildCursorBound(c._payload as unknown[], orderClauses, false);
    } else if (c.type === 'endAt') {
      endBound = buildCursorBound(c._payload as unknown[], orderClauses, true);
    } else if (c.type === 'endBefore') {
      endBound = buildCursorBound(c._payload as unknown[], orderClauses, false);
    }
  }

  return {
    colPath: q.path,
    filters,
    orderBy: orderClauses,
    startBound,
    endBound,
    limit: limitVal,
    limitToLast: limitToLastVal,
  };
}

// ---------------------------------------------------------------------------
// CRUD Operations & In-flight Deduplication
// ---------------------------------------------------------------------------

interface DocApiResponse {
  exists: boolean;
  id: string;
  col: string;
  data?: Record<string, unknown>;
}

interface StoredQueryDocItem {
  id: string;
  data: Record<string, unknown>;
  updatedAt?: number;
}

interface QueryApiResponse {
  col: string;
  version: number;
  mode?: 'full' | 'delta';
  activeIds?: string[];
  maxUpdatedAt?: number;
  docs: StoredQueryDocItem[];
}

const inFlightDocReads = new Map<string, Promise<DocApiResponse>>();
const inFlightQueryReads = new Map<string, Promise<QueryApiResponse>>();

async function fetchDocRaw(colPath: string, id: string): Promise<DocApiResponse> {
  const key = `${colPath}\u0000${id}`;
  const pending = inFlightDocReads.get(key);
  if (pending) return pending;

  const promise = apiRequest<DocApiResponse>(
    `/v1/doc?col=${encodeURIComponent(colPath)}&id=${encodeURIComponent(id)}`
  ).finally(() => {
    inFlightDocReads.delete(key);
  });
  inFlightDocReads.set(key, promise);
  return promise;
}

async function fetchQueryRaw(serialized: Record<string, unknown>): Promise<QueryApiResponse> {
  const key = JSON.stringify(serialized);
  const pending = inFlightQueryReads.get(key);
  if (pending) return pending;

  const promise = apiRequest<QueryApiResponse>('/v1/query', {
    method: 'POST',
    body: key,
  }).finally(() => {
    inFlightQueryReads.delete(key);
  });
  inFlightQueryReads.set(key, promise);
  return promise;
}

let outboxFlushInFlight: Promise<number> | null = null;
let onlineListenerBound = false;

function ensureOnlineOutboxListener(): void {
  if (
    !onlineListenerBound &&
    typeof window !== 'undefined' &&
    typeof window.addEventListener === 'function'
  ) {
    onlineListenerBound = true;
    window.addEventListener('online', () => {
      void flushOfflineOutbox();
    });
  }
}

export async function flushOfflineOutbox(): Promise<number> {
  if (outboxFlushInFlight) return outboxFlushInFlight;
  outboxFlushInFlight = (async () => {
    try {
      const pending = await getOutboxCount();
      if (pending === 0) return 0;
      const result = await flushOutbox(async (entry) => {
        await apiRequest(entry.path, {
          method: entry.method,
          ...(entry.body !== undefined ? { body: entry.body } : {}),
        });
      });
      if (result.touchedCols.length > 0) {
        notifyLocalCollectionMutation(result.touchedCols);
      }
      return result.flushed;
    } finally {
      outboxFlushInFlight = null;
    }
  })();
  return outboxFlushInFlight;
}

export async function getDoc<T = DocumentData>(
  reference: DocumentReference<T>
): Promise<DocumentSnapshot<T>> {
  try {
    const res = await fetchDocRaw(reference.colPath, reference.id);
    if (!res.exists || !res.data) {
      void removeCachedDoc(reference.colPath, reference.id);
      return new DocumentSnapshot<T>(reference, undefined);
    }
    void cacheDoc(reference.colPath, reference.id, res.data);
    return new DocumentSnapshot<T>(reference, hydrateData(res.data) as T);
  } catch (err) {
    if (!isRetryableOfflineError(err)) throw err;
    const cached = await getCachedDoc(reference.colPath, reference.id);
    if (!cached.hit) throw err;
    if (!cached.exists || !cached.data) {
      return new DocumentSnapshot<T>(reference, undefined, {
        fromCache: true,
        hasPendingWrites: false,
      });
    }
    return new DocumentSnapshot<T>(reference, hydrateData(cached.data) as T, {
      fromCache: true,
      hasPendingWrites: false,
    });
  }
}

export async function getDocs<T = DocumentData>(
  queryObj: Query<T>
): Promise<QuerySnapshot<T>> {
  const serialized = serializeQueryObj(queryObj);
  try {
    const res = await fetchQueryRaw(serialized);
    void cacheDocs(queryObj.path, res.docs);
    const snaps = res.docs.map((item) => {
      const ref = new DocumentReference<T>(queryObj.firestore, `${queryObj.path}/${item.id}`);
      return new QueryDocumentSnapshot<T>(ref, hydrateData(item.data) as T);
    });
    return new QuerySnapshot<T>(queryObj, snaps);
  } catch (err) {
    if (!isRetryableOfflineError(err)) throw err;
    const cached = await queryCachedDocs(serialized);
    if (!cached.hit) throw err;
    const snaps = cached.docs.map((item) => {
      const ref = new DocumentReference<T>(queryObj.firestore, `${queryObj.path}/${item.id}`);
      return new QueryDocumentSnapshot<T>(ref, hydrateData(item.data) as T, {
        fromCache: true,
        hasPendingWrites: false,
      });
    });
    return new QuerySnapshot<T>(queryObj, snaps, {
      fromCache: true,
      hasPendingWrites: false,
    });
  }
}

export async function setDoc<T = DocumentData>(
  reference: DocumentReference<T>,
  data: Partial<T> | DocumentData,
  options?: SetOptions
): Promise<void> {
  const isMerge = Boolean(options?.merge || (options?.mergeFields && options.mergeFields.length > 0));
  const serializedData = serializeValue(data) as Record<string, unknown>;
  const body = JSON.stringify({
    col: reference.colPath,
    id: reference.id,
    data: serializedData,
    mode: isMerge ? 'merge' : 'set',
  });

  ensureOnlineOutboxListener();
  try {
    await apiRequest('/v1/doc', { method: 'POST', body });
    const prev = isMerge ? getCachedDocSync(reference.colPath, reference.id) : null;
    const nextCacheData =
      isMerge && prev?.exists && prev.data
        ? { ...prev.data, ...serializedData }
        : serializedData;
    void cacheDoc(reference.colPath, reference.id, nextCacheData);
    void flushOfflineOutbox();
    notifyLocalCollectionMutation([reference.colPath]);
  } catch (err) {
    if (!isRetryableOfflineError(err)) throw err;
    const prev = isMerge ? await getCachedDoc(reference.colPath, reference.id) : null;
    const nextCacheData =
      isMerge && prev?.exists && prev.data
        ? { ...prev.data, ...serializedData }
        : serializedData;
    void cacheDoc(reference.colPath, reference.id, nextCacheData);
    await enqueueOutboxOp({
      kind: 'doc',
      path: '/v1/doc',
      method: 'POST',
      body,
      cols: [reference.colPath],
      queuedAt: Date.now(),
    });
    notifyLocalCollectionMutation([reference.colPath]);
  }
}

export async function updateDoc<T = DocumentData>(
  reference: DocumentReference<T>,
  dataOrField: DocumentData | string | FieldPath,
  value?: unknown,
  ...moreFieldsAndValues: unknown[]
): Promise<void> {
  let payload: Record<string, unknown>;
  if (typeof dataOrField === 'string' || dataOrField instanceof FieldPath) {
    payload = {};
    payload[fieldPathToString(dataOrField)] = serializeValue(value);
    for (let i = 0; i < moreFieldsAndValues.length; i += 2) {
      const k = fieldPathToString(moreFieldsAndValues[i] as string | FieldPath);
      payload[k] = serializeValue(moreFieldsAndValues[i + 1]);
    }
  } else {
    payload = serializeValue(dataOrField) as Record<string, unknown>;
  }

  const body = JSON.stringify({
    col: reference.colPath,
    id: reference.id,
    data: payload,
  });

  ensureOnlineOutboxListener();
  try {
    await apiRequest('/v1/doc', { method: 'PATCH', body });
    const prev = getCachedDocSync(reference.colPath, reference.id);
    if (prev.exists && prev.data) {
      void cacheDoc(reference.colPath, reference.id, { ...prev.data, ...payload });
    } else {
      void cacheDoc(reference.colPath, reference.id, payload);
    }
    void flushOfflineOutbox();
    notifyLocalCollectionMutation([reference.colPath]);
  } catch (err) {
    if (!isRetryableOfflineError(err)) throw err;
    const prev = await getCachedDoc(reference.colPath, reference.id);
    const merged = prev.exists && prev.data ? { ...prev.data, ...payload } : payload;
    void cacheDoc(reference.colPath, reference.id, merged);
    await enqueueOutboxOp({
      kind: 'doc',
      path: '/v1/doc',
      method: 'PATCH',
      body,
      cols: [reference.colPath],
      queuedAt: Date.now(),
    });
    notifyLocalCollectionMutation([reference.colPath]);
  }
}

export async function addDoc<T = DocumentData>(
  reference: CollectionReference<T>,
  data: T | DocumentData
): Promise<DocumentReference<T>> {
  const serializedData = serializeValue(data) as Record<string, unknown>;
  ensureOnlineOutboxListener();
  try {
    const res = await apiRequest<{ ok: boolean; id: string }>('/v1/doc', {
      method: 'POST',
      body: JSON.stringify({
        col: reference.path,
        data: serializedData,
        mode: 'set',
      }),
    });
    void cacheDoc(reference.path, res.id, serializedData);
    void flushOfflineOutbox();
    notifyLocalCollectionMutation([reference.path]);
    return new DocumentReference<T>(reference.firestore, `${reference.path}/${res.id}`);
  } catch (err) {
    if (!isRetryableOfflineError(err)) throw err;
    const offlineId = generateAutoId();
    const body = JSON.stringify({
      col: reference.path,
      id: offlineId,
      data: serializedData,
      mode: 'set',
    });
    void cacheDoc(reference.path, offlineId, serializedData);
    await enqueueOutboxOp({
      kind: 'doc',
      path: '/v1/doc',
      method: 'POST',
      body,
      cols: [reference.path],
      queuedAt: Date.now(),
    });
    notifyLocalCollectionMutation([reference.path]);
    return new DocumentReference<T>(reference.firestore, `${reference.path}/${offlineId}`);
  }
}

export async function deleteDoc(reference: DocumentReference<unknown>): Promise<void> {
  const deletePath = `/v1/doc?col=${encodeURIComponent(reference.colPath)}&id=${encodeURIComponent(reference.id)}`;
  ensureOnlineOutboxListener();
  try {
    await apiRequest(deletePath, { method: 'DELETE' });
    void removeCachedDoc(reference.colPath, reference.id);
    void flushOfflineOutbox();
    notifyLocalCollectionMutation([reference.colPath]);
  } catch (err) {
    if (!isRetryableOfflineError(err)) throw err;
    void removeCachedDoc(reference.colPath, reference.id);
    await enqueueOutboxOp({
      kind: 'doc',
      path: deletePath,
      method: 'DELETE',
      cols: [reference.colPath],
      queuedAt: Date.now(),
    });
    notifyLocalCollectionMutation([reference.colPath]);
  }
}

// ---------------------------------------------------------------------------
// WriteBatch & Transaction
// ---------------------------------------------------------------------------

interface BatchOp {
  type: 'set' | 'merge' | 'update' | 'delete';
  col: string;
  id: string;
  data?: Record<string, unknown>;
}

export class WriteBatch {
  private ops: BatchOp[] = [];
  private committed = false;

  set<T = DocumentData>(
    documentRef: DocumentReference<T>,
    data: Partial<T> | DocumentData,
    options?: SetOptions
  ): WriteBatch {
    this.ensureOpen();
    const isMerge = Boolean(options?.merge || (options?.mergeFields && options.mergeFields.length > 0));
    this.ops.push({
      type: isMerge ? 'merge' : 'set',
      col: documentRef.colPath,
      id: documentRef.id,
      data: serializeValue(data) as Record<string, unknown>,
    });
    return this;
  }

  update<T = DocumentData>(
    documentRef: DocumentReference<T>,
    data: DocumentData
  ): WriteBatch {
    this.ensureOpen();
    this.ops.push({
      type: 'update',
      col: documentRef.colPath,
      id: documentRef.id,
      data: serializeValue(data) as Record<string, unknown>,
    });
    return this;
  }

  delete(documentRef: DocumentReference<unknown>): WriteBatch {
    this.ensureOpen();
    this.ops.push({
      type: 'delete',
      col: documentRef.colPath,
      id: documentRef.id,
    });
    return this;
  }

  async commit(): Promise<void> {
    this.ensureOpen();
    this.committed = true;
    if (this.ops.length === 0) return;

    const cols = Array.from(new Set(this.ops.map((o) => o.col)));
    const body = JSON.stringify({ ops: this.ops });
    const applyOptimisticCache = () => {
      for (const op of this.ops) {
        if (op.type === 'delete') {
          void removeCachedDoc(op.col, op.id);
        } else if (op.data) {
          const prev = op.type === 'set' ? null : getCachedDocSync(op.col, op.id);
          const next =
            op.type !== 'set' && prev?.exists && prev.data
              ? { ...prev.data, ...op.data }
              : op.data;
          void cacheDoc(op.col, op.id, next);
        }
      }
    };

    ensureOnlineOutboxListener();
    try {
      await apiRequest('/v1/batch', { method: 'POST', body });
      applyOptimisticCache();
      void flushOfflineOutbox();
      notifyLocalCollectionMutation(cols);
    } catch (err) {
      if (!isRetryableOfflineError(err)) throw err;
      applyOptimisticCache();
      await enqueueOutboxOp({
        kind: 'batch',
        path: '/v1/batch',
        method: 'POST',
        body,
        cols,
        queuedAt: Date.now(),
      });
      notifyLocalCollectionMutation(cols);
    }
  }

  private ensureOpen(): void {
    if (this.committed) {
      throw new Error('A WriteBatch can no longer be used after commit() has been called.');
    }
  }
}

export function writeBatch(_firestore?: Firestore): WriteBatch {
  return new WriteBatch();
}

export class Transaction {
  private batch = new WriteBatch();

  async get<T = DocumentData>(documentRef: DocumentReference<T>): Promise<DocumentSnapshot<T>> {
    return getDoc(documentRef);
  }

  set<T = DocumentData>(
    documentRef: DocumentReference<T>,
    data: Partial<T> | DocumentData,
    options?: SetOptions
  ): Transaction {
    this.batch.set(documentRef, data, options);
    return this;
  }

  update<T = DocumentData>(
    documentRef: DocumentReference<T>,
    data: DocumentData
  ): Transaction {
    this.batch.update(documentRef, data);
    return this;
  }

  delete(documentRef: DocumentReference<unknown>): Transaction {
    this.batch.delete(documentRef);
    return this;
  }

  async _commit(): Promise<void> {
    await this.batch.commit();
  }
}

export async function runTransaction<T>(
  _firestore: Firestore,
  updateFunction: (transaction: Transaction) => Promise<T>
): Promise<T> {
  const tx = new Transaction();
  const result = await updateFunction(tx);
  await tx._commit();
  return result;
}

// ---------------------------------------------------------------------------
// Smart Version-Polling onSnapshot Hub
// ---------------------------------------------------------------------------

interface SubscriptionEntry {
  id: number;
  kind: 'doc' | 'query';
  colPath: string;
  docId?: string;
  serializedQuery?: Record<string, unknown>;
  refOrQuery: DocumentReference<unknown> | Query<unknown>;
  onNext: (snapshot: unknown) => void;
  onError?: (error: Error) => void;
  lastVersion: number;
  lastHash: string | null;
  lastMaxUpdatedAt?: number;
  rawDocMap?: Map<string, StoredQueryDocItem>;
  unsubscribed: boolean;
  prevDocSigMap?: Map<
    string,
    { sig: string; updatedAt?: number; index: number; snap: QueryDocumentSnapshot<DocumentData> }
  >;
  inFlight?: boolean;
  pendingReload?: boolean;
}

const activeSubscriptions = new Map<number, SubscriptionEntry>();
let nextSubId = 1;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let pollInFlight = false;
let lastPollAt = 0;
let lastUserActivityAt = Date.now();
let visibilityBound = false;
let activityBound = false;

function markUserActivity(): void {
  const now = Date.now();
  if (now - lastUserActivityAt >= 1000) {
    lastUserActivityAt = now;
  }
}

function getEffectivePollIntervalMs(): number {
  const baseMs = config.pollIntervalMs;
  if (baseMs < 1000 || typeof window === 'undefined') {
    return baseMs;
  }
  const idleMs = Date.now() - lastUserActivityAt;
  if (idleMs >= 10 * 60_000) return baseMs * 12; // 120s deep idle
  if (idleMs >= 2 * 60_000) return baseMs * 3;   // 30s idle
  return baseMs;                                  // 10s active
}

function handleWindowFocus(): void {
  markUserActivity();
  if (
    activeSubscriptions.size > 0 &&
    (typeof document === 'undefined' || document.visibilityState === 'visible') &&
    Date.now() - lastPollAt >= 3000
  ) {
    void pollAllSubscriptions();
  }
}

function ensurePollerStarted(): void {
  getSyncBroadcastChannel();
  if (!activityBound && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    activityBound = true;
    lastUserActivityAt = Date.now();
    window.addEventListener('pointerdown', markUserActivity, { passive: true });
    window.addEventListener('keydown', markUserActivity, { passive: true });
    window.addEventListener('touchstart', markUserActivity, { passive: true });
    window.addEventListener('focus', handleWindowFocus, { passive: true });
  }

  if (!visibilityBound && typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    visibilityBound = true;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && activeSubscriptions.size > 0) {
        lastUserActivityAt = Date.now();
        if (Date.now() - lastPollAt >= 5000) {
          void pollAllSubscriptions();
        }
      }
    });
  }

  if (pollTimer !== null || config.pollIntervalMs <= 0) return;
  pollTimer = setInterval(() => {
    if (activeSubscriptions.size === 0) {
      stopPollerIfIdle();
      return;
    }
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      return;
    }
    if (Date.now() - lastPollAt < getEffectivePollIntervalMs() - 250) {
      return;
    }
    void pollAllSubscriptions();
  }, config.pollIntervalMs);
}

function stopPollerIfIdle(): void {
  if (activeSubscriptions.size === 0) {
    if (pollTimer !== null) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    for (const timer of pendingMutationTimers.values()) {
      clearTimeout(timer);
    }
    pendingMutationTimers.clear();
    if (syncBroadcastChannel) {
      try {
        syncBroadcastChannel.close();
      } catch {
        // Ignore close errors
      }
      syncBroadcastChannel = null;
      syncBroadcastInitialized = false;
    }
  }
}

let localMutationEpoch = 0;
const pendingMutationTimers = new Map<number, ReturnType<typeof setTimeout>>();
let syncBroadcastChannel: BroadcastChannel | null = null;
let syncBroadcastInitialized = false;

function getSyncBroadcastChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  if (!syncBroadcastInitialized) {
    syncBroadcastInitialized = true;
    try {
      syncBroadcastChannel = new BroadcastChannel('inzan-d1-sync');
      if (typeof (syncBroadcastChannel as unknown as { unref?: () => void })?.unref === 'function') {
        (syncBroadcastChannel as unknown as { unref: () => void }).unref();
      }
      syncBroadcastChannel.addEventListener('message', (event: MessageEvent) => {
        const payload = event.data as { type?: string; cols?: unknown } | null;
        if (!payload || payload.type !== 'mutation' || !Array.isArray(payload.cols)) return;
        const colSet = new Set(payload.cols.map(String));
        for (const entry of activeSubscriptions.values()) {
          if (entry.unsubscribed || !colSet.has(entry.colPath)) continue;
          const existingTimer = pendingMutationTimers.get(entry.id);
          if (existingTimer) clearTimeout(existingTimer);
          const timer = setTimeout(() => {
            pendingMutationTimers.delete(entry.id);
            if (!entry.unsubscribed) {
              void emitEntry(entry, true);
            }
          }, 150);
          pendingMutationTimers.set(entry.id, timer);
        }
      });
    } catch {
      syncBroadcastChannel = null;
    }
  }
  return syncBroadcastChannel;
}

function isDeltaEligibleSerializedQuery(serialized?: Record<string, unknown>): boolean {
  if (!serialized) return false;
  if (serialized.limit !== undefined || serialized.limitToLast !== undefined) return false;
  if (serialized.startBound || serialized.endBound) return false;
  if (Array.isArray(serialized.orderBy) && serialized.orderBy.length > 0) return false;
  return true;
}

function computeDocsSignature(
  docs: Array<{ id: string; data: Record<string, unknown> }>,
  version: number
): string {
  if (docs.length <= 200) {
    return `${version}:${localMutationEpoch}:${JSON.stringify(docs)}`;
  }
  const firstId = docs[0]?.id ?? '';
  const lastId = docs[docs.length - 1]?.id ?? '';
  let digest = 0;
  const step = Math.max(1, Math.floor(docs.length / 64));
  for (let i = 0; i < docs.length; i += step) {
    const d = docs[i];
    const idStr = d?.id || '';
    const upd = String((d?.data as any)?.updatedAt ?? (d?.data as any)?.status ?? '');
    digest = (digest * 31 + idStr.length + upd.length + (upd.charCodeAt(0) || 0)) >>> 0;
  }
  return `v:${version}|m:${localMutationEpoch}|len:${docs.length}|${firstId}|${lastId}|h:${digest}`;
}

function computeDocChangeSig(item: { id: string; data: Record<string, unknown> }): string {
  return JSON.stringify(item.data);
}

function buildIncrementalQuerySnapshot(
  q: Query<DocumentData>,
  entry: SubscriptionEntry,
  rawDocs: StoredQueryDocItem[],
  metadata: SnapshotMetadata
): { snapshot: QuerySnapshot<DocumentData> | null; changedDocs: StoredQueryDocItem[] } {
  const prevMap = entry.prevDocSigMap;
  const nextMap = new Map<
    string,
    { sig: string; updatedAt?: number; index: number; snap: QueryDocumentSnapshot<DocumentData> }
  >();
  const snaps: QueryDocumentSnapshot<DocumentData>[] = [];
  const changes: DocumentChange<DocumentData>[] = [];
  const changedDocs: StoredQueryDocItem[] = [];

  for (let i = 0; i < rawDocs.length; i++) {
    const item = rawDocs[i]!;
    const prev = prevMap?.get(item.id);
    const serverUpdatedAt =
      !metadata.fromCache && typeof item.updatedAt === 'number' && item.updatedAt > 0
        ? item.updatedAt
        : undefined;

    if (prev && serverUpdatedAt !== undefined && prev.updatedAt === serverUpdatedAt) {
      // Fast O(1) reference reuse when server updated_at is unchanged (skips JSON.stringify across 7k+ rows)
      snaps.push(prev.snap);
      nextMap.set(item.id, {
        sig: prev.sig,
        updatedAt: serverUpdatedAt,
        index: i,
        snap: prev.snap,
      });
      continue;
    }

    const sig = computeDocChangeSig(item);
    if (prev && prev.sig === sig) {
      // Reuse existing hydrated snapshot instance when document payload is unchanged
      snaps.push(prev.snap);
      nextMap.set(item.id, {
        sig,
        updatedAt: serverUpdatedAt,
        index: i,
        snap: prev.snap,
      });
      continue;
    }

    const docRef = new DocumentReference<DocumentData>(q.firestore, `${q.path}/${item.id}`);
    const snap = new QueryDocumentSnapshot<DocumentData>(docRef, hydrateData(item.data), metadata);
    snaps.push(snap);
    nextMap.set(item.id, { sig, updatedAt: serverUpdatedAt, index: i, snap });
    changedDocs.push(item);

    if (!prevMap || !prev) {
      changes.push({ type: 'added', doc: snap, oldIndex: -1, newIndex: i });
    } else {
      changes.push({ type: 'modified', doc: snap, oldIndex: prev.index, newIndex: i });
    }
  }

  if (prevMap) {
    for (const [oldId, prev] of prevMap.entries()) {
      if (!nextMap.has(oldId)) {
        changes.push({ type: 'removed', doc: prev.snap, oldIndex: prev.index, newIndex: -1 });
      }
    }
  }

  entry.prevDocSigMap = nextMap;
  // On subsequent updates with 0 added/modified/removed docs, suppress redundant empty-diff re-emissions
  if (prevMap && changes.length === 0) {
    return { snapshot: null, changedDocs: [] };
  }
  return {
    snapshot: new QuerySnapshot<DocumentData>(q, snaps, metadata, changes),
    changedDocs,
  };
}

async function emitFromCacheIfAvailable(entry: SubscriptionEntry, forceEmit = false): Promise<void> {
  if (entry.unsubscribed || (!forceEmit && entry.lastHash !== null)) return;
  try {
    if (entry.kind === 'doc') {
      const ref = entry.refOrQuery as DocumentReference<DocumentData>;
      const cached = await getCachedDoc(entry.colPath, ref.id);
      if (entry.unsubscribed || (!forceEmit && entry.lastHash !== null) || !cached.hit) return;
      const hash = JSON.stringify({ exists: cached.exists, data: cached.data ?? null });
      if (hash !== entry.lastHash) {
        entry.lastHash = hash;
        const snap =
          cached.exists && cached.data
            ? new DocumentSnapshot(ref, hydrateData(cached.data), { fromCache: true, hasPendingWrites: false })
            : new DocumentSnapshot(ref, undefined, { fromCache: true, hasPendingWrites: false });
        entry.onNext(snap);
      }
    } else if (entry.serializedQuery) {
      const q = entry.refOrQuery as Query<DocumentData>;
      const cached = await queryCachedDocs(entry.serializedQuery);
      if (entry.unsubscribed || (!forceEmit && entry.lastHash !== null) || !cached.hit) return;
      const hash = computeDocsSignature(cached.docs, entry.lastVersion);
      if (hash !== entry.lastHash) {
        entry.lastHash = hash;
        const { snapshot } = buildIncrementalQuerySnapshot(q, entry, cached.docs, {
          fromCache: true,
          hasPendingWrites: false,
        });
        if (snapshot) entry.onNext(snapshot);
      }
    }
  } catch {
    // Cache hydration is best-effort only
  }
}

async function emitEntry(entry: SubscriptionEntry, forceCacheEmit = false): Promise<void> {
  if (entry.unsubscribed) return;
  if (entry.inFlight) {
    entry.pendingReload = true;
    return;
  }
  entry.inFlight = true;
  try {
    if (entry.kind === 'doc') {
      const ref = entry.refOrQuery as DocumentReference<DocumentData>;
      const res = await fetchDocRaw(entry.colPath, ref.id);
      if (entry.unsubscribed) return;
      if (res.exists && res.data) {
        void cacheDoc(entry.colPath, ref.id, res.data);
      } else {
        void removeCachedDoc(entry.colPath, ref.id);
      }
      const hash = JSON.stringify({ exists: res.exists, data: res.data ?? null });
      if (hash !== entry.lastHash) {
        entry.lastHash = hash;
        const snap =
          res.exists && res.data
            ? new DocumentSnapshot(ref, hydrateData(res.data))
            : new DocumentSnapshot(ref, undefined);
        entry.onNext(snap);
      }
    } else {
      const q = entry.refOrQuery as Query<DocumentData>;
      const hadPrevMap = Boolean(entry.prevDocSigMap);
      const canSendDelta =
        Boolean(entry.lastMaxUpdatedAt && entry.lastMaxUpdatedAt > 0 && entry.rawDocMap) &&
        isDeltaEligibleSerializedQuery(entry.serializedQuery);
      const queryPayload = canSendDelta
        ? { ...entry.serializedQuery!, sinceUpdatedAt: entry.lastMaxUpdatedAt }
        : entry.serializedQuery!;
      const res = await fetchQueryRaw(queryPayload);
      if (entry.unsubscribed) return;
      entry.lastVersion = res.version ?? entry.lastVersion;

      let effectiveDocs: StoredQueryDocItem[];
      let docsToCache: StoredQueryDocItem[];

      if (res.mode === 'delta' && Array.isArray(res.activeIds) && entry.rawDocMap) {
        const activeSet = new Set(res.activeIds);
        for (const d of res.docs) {
          entry.rawDocMap.set(d.id, d);
        }
        let hadRemovals = false;
        for (const existingId of Array.from(entry.rawDocMap.keys())) {
          if (!activeSet.has(existingId)) {
            entry.rawDocMap.delete(existingId);
            hadRemovals = true;
            void removeCachedDoc(entry.colPath, existingId);
          }
        }
        if (typeof res.maxUpdatedAt === 'number' && res.maxUpdatedAt > (entry.lastMaxUpdatedAt ?? 0)) {
          entry.lastMaxUpdatedAt = res.maxUpdatedAt;
        }
        effectiveDocs = Array.from(entry.rawDocMap.values());
        docsToCache = res.docs;
        if (res.docs.length === 0 && !hadRemovals && hadPrevMap) {
          return;
        }
      } else {
        effectiveDocs = res.docs;
        docsToCache = res.docs;
        const nextRawMap = new Map<string, StoredQueryDocItem>();
        let maxUpdated = typeof res.maxUpdatedAt === 'number' ? res.maxUpdatedAt : 0;
        for (const d of res.docs) {
          nextRawMap.set(d.id, d);
          if (typeof d.updatedAt === 'number' && d.updatedAt > maxUpdated) {
            maxUpdated = d.updatedAt;
          }
        }
        entry.rawDocMap = nextRawMap;
        if (maxUpdated > 0) {
          entry.lastMaxUpdatedAt = maxUpdated;
        }
      }

      const hash = computeDocsSignature(effectiveDocs, res.version ?? entry.lastVersion);
      if (hash !== entry.lastHash) {
        entry.lastHash = hash;
        const { snapshot, changedDocs } = buildIncrementalQuerySnapshot(q, entry, effectiveDocs, {
          fromCache: false,
          hasPendingWrites: false,
        });
        if (res.mode !== 'delta' && hadPrevMap) {
          docsToCache = changedDocs;
        }
        if (snapshot) entry.onNext(snapshot);
      } else if (hadPrevMap && res.mode !== 'delta') {
        docsToCache = [];
      }
      if (docsToCache.length > 0) {
        void cacheDocs(entry.colPath, docsToCache);
      }
    }
  } catch (err) {
    if (isRetryableOfflineError(err)) {
      await emitFromCacheIfAvailable(entry, forceCacheEmit);
      return;
    }
    if (!entry.unsubscribed && entry.onError) {
      entry.onError(err instanceof Error ? err : new Error(String(err)));
    }
  } finally {
    entry.inFlight = false;
    if (entry.pendingReload && !entry.unsubscribed) {
      entry.pendingReload = false;
      void emitEntry(entry, forceCacheEmit);
    }
  }
}

async function pollAllSubscriptions(): Promise<void> {
  if (pollInFlight || activeSubscriptions.size === 0) return;
  pollInFlight = true;
  lastPollAt = Date.now();
  try {
    await flushOfflineOutbox();
    const cols = Array.from(new Set(Array.from(activeSubscriptions.values()).map((s) => s.colPath)));
    if (cols.length === 0) return;

    const { versions } = await apiRequest<{ versions: Record<string, number> }>(
      `/v1/sync-versions?cols=${encodeURIComponent(cols.join(','))}`
    );

    const refreshTasks: Promise<void>[] = [];
    for (const entry of activeSubscriptions.values()) {
      if (entry.unsubscribed) continue;
      const serverVer = versions?.[entry.colPath] ?? 0;
      if (serverVer !== entry.lastVersion) {
        entry.lastVersion = serverVer;
        refreshTasks.push(emitEntry(entry));
      }
    }
    if (refreshTasks.length > 0) {
      await Promise.allSettled(refreshTasks);
    }
  } catch {
    // Transient polling failure should not crash subscribers; retry on next tick
  } finally {
    pollInFlight = false;
  }
}

const LARGE_DEBOUNCED_COLS = new Set(['clients', 'payments', 'attendance']);

function notifyLocalCollectionMutation(colPaths: string[]): void {
  localMutationEpoch += 1;
  try {
    getSyncBroadcastChannel()?.postMessage({
      type: 'mutation',
      cols: colPaths,
      ts: Date.now(),
    });
  } catch {
    // Ignore cross-tab post errors (e.g. closed channel)
  }
  const colSet = new Set(colPaths);
  for (const entry of activeSubscriptions.values()) {
    if (!entry.unsubscribed && colSet.has(entry.colPath)) {
      // Emit immediately from in-memory cache for snappy UI feedback while coalescing background sync
      void emitFromCacheIfAvailable(entry, true);
      const existingTimer = pendingMutationTimers.get(entry.id);
      if (existingTimer) {
        clearTimeout(existingTimer);
      }
      const delayMs = LARGE_DEBOUNCED_COLS.has(entry.colPath) ? 2500 : 350;
      const timer = setTimeout(() => {
        pendingMutationTimers.delete(entry.id);
        if (!entry.unsubscribed) {
          void emitEntry(entry, true);
        }
      }, delayMs);
      pendingMutationTimers.set(entry.id, timer);
    }
  }
}

interface SnapshotObserver<T> {
  next?: (snapshot: T) => void;
  error?: (error: Error) => void;
  complete?: () => void;
}

export function onSnapshot<T = DocumentData>(
  reference: DocumentReference<T>,
  onNext: ((snapshot: DocumentSnapshot<T>) => void) | SnapshotObserver<DocumentSnapshot<T>>,
  onError?: ((error: Error) => void) | SnapshotObserver<DocumentSnapshot<T>>,
  onCompletion?: (error: Error) => void
): Unsubscribe;
export function onSnapshot<T = DocumentData>(
  queryObj: Query<T>,
  onNext: ((snapshot: QuerySnapshot<T>) => void) | SnapshotObserver<QuerySnapshot<T>>,
  onError?: ((error: Error) => void) | SnapshotObserver<QuerySnapshot<T>>,
  onCompletion?: (error: Error) => void
): Unsubscribe;
export function onSnapshot(
  refOrQuery: DocumentReference<unknown> | Query<unknown>,
  arg2: unknown,
  arg3?: unknown,
  arg4?: unknown
): Unsubscribe {
  // Handle overloaded signatures: (ref, options, observerOrFn) OR (ref, observerOrFn, onError)
  let nextHandler: (snap: unknown) => void;
  let errorHandler: ((err: Error) => void) | undefined;

  let observerOrFn = arg2;
  let errArg = arg3;
  // Detect optional SnapshotListenOptions object { includeMetadataChanges?: boolean }
  if (
    observerOrFn &&
    typeof observerOrFn === 'object' &&
    !('next' in observerOrFn) &&
    (typeof arg3 === 'function' || (arg3 && typeof arg3 === 'object'))
  ) {
    observerOrFn = arg3;
    errArg = arg4;
  }

  if (typeof observerOrFn === 'function') {
    nextHandler = observerOrFn as (snap: unknown) => void;
    errorHandler = typeof errArg === 'function' ? (errArg as (e: Error) => void) : undefined;
  } else if (observerOrFn && typeof observerOrFn === 'object') {
    const obs = observerOrFn as SnapshotObserver<unknown>;
    nextHandler = (snap) => obs.next?.(snap);
    errorHandler = obs.error ? (err) => obs.error?.(err) : undefined;
  } else {
    nextHandler = () => {};
  }

  const isDoc = refOrQuery instanceof DocumentReference;
  const entry: SubscriptionEntry = {
    id: nextSubId++,
    kind: isDoc ? 'doc' : 'query',
    colPath: isDoc ? refOrQuery.colPath : refOrQuery.path,
    docId: isDoc ? refOrQuery.id : undefined,
    serializedQuery: isDoc ? undefined : serializeQueryObj(refOrQuery),
    refOrQuery,
    onNext: nextHandler,
    onError: errorHandler,
    lastVersion: -1,
    lastHash: null,
    unsubscribed: false,
  };

  activeSubscriptions.set(entry.id, entry);
  ensureOnlineOutboxListener();
  ensurePollerStarted();
  void emitFromCacheIfAvailable(entry).then(() => emitEntry(entry));

  return () => {
    entry.unsubscribed = true;
    activeSubscriptions.delete(entry.id);
    stopPollerIfIdle();
  };
}

export function isD1AdapterActive(): boolean {
  try {
    if (
      typeof import.meta !== 'undefined' &&
      (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_DB_BACKEND === 'd1'
    ) {
      return true;
    }
  } catch {
    // Ignore env read failure
  }
  return false;
}

export interface FastClientSearchResult<T = DocumentData> {
  docs: Array<T & { id: string }>;
  total: number;
  source?: string;
}

/**
 * Single-hop server-side client search against the Cloudflare D1 Worker (/v1/search/clients).
 * Avoids firing 10+ sequential /v1/query round-trips when searching members in header/Ctrl+K/Clients tab.
 */
export async function searchClientsFastD1<T = DocumentData>(
  queryText: string,
  scope: 'id' | 'all' = 'all',
  limit = 25,
  signal?: AbortSignal
): Promise<FastClientSearchResult<T>> {
  const q = String(queryText || '').trim();
  if (!q) return { docs: [], total: 0 };

  const params = new URLSearchParams({
    q,
    scope,
    limit: String(limit),
  });

  const res = await apiRequest<{
    docs: Array<{ id: string; data: Record<string, unknown>; createdAt?: number; updatedAt?: number }>;
    total: number;
    source?: string;
  }>(`/v1/search/clients?${params.toString()}`, {
    method: 'GET',
    signal,
  });

  const rawDocs = Array.isArray(res?.docs) ? res.docs : [];
  if (rawDocs.length > 0) {
    void cacheDocs('clients', rawDocs).catch(() => {});
  }

  return {
    docs: rawDocs.map((item) => ({
      ...(hydrateData(item.data) as T),
      id: item.id,
    })),
    total: typeof res?.total === 'number' ? res.total : rawDocs.length,
    source: res?.source,
  };
}
