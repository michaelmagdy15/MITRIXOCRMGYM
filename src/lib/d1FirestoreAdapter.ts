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
  markCollectionHydrated,
  queryCachedDocs,
  queryCachedDocsSync,
  removeCachedDoc,
  restoreCachedDocState,
} from './d1OfflineCache';
import { applyFieldOps } from '../../apps/inzan-db/shared/queryEngine';
import { isLitePerfActive } from '../utils/lowSpecPerf';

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
  pollIntervalMs: 45000,
};

const D1_BOOKMARK_STORAGE_KEY = 'inzan_d1_bookmark';
let lastD1Bookmark: string | null = null;
try {
  if (typeof sessionStorage !== 'undefined') {
    lastD1Bookmark = sessionStorage.getItem(D1_BOOKMARK_STORAGE_KEY) || null;
  }
} catch {
  // Ignore sessionStorage read errors
}

function persistD1Bookmark(bookmark: string | null | undefined): void {
  const clean = typeof bookmark === 'string' ? bookmark.trim() : '';
  if (!clean || clean === lastD1Bookmark) return;
  lastD1Bookmark = clean;
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(D1_BOOKMARK_STORAGE_KEY, clean);
    }
  } catch {
    // Ignore sessionStorage write errors
  }
}

export function getLastD1Bookmark(): string | null {
  return lastD1Bookmark;
}

export function configureD1Adapter(partial: Partial<AdapterConfig>): void {
  if (partial.baseUrl !== undefined) {
    config.baseUrl = partial.baseUrl.replace(/\/+$/, '');
    lastD1Bookmark = null;
  }
  if (partial.pollIntervalMs !== undefined) {
    config.pollIntervalMs = partial.pollIntervalMs;
  }
  if ('fetchImpl' in partial) {
    config.fetchImpl = partial.fetchImpl;
    lastD1Bookmark = null;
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
    if (lastD1Bookmark && !headers['X-D1-Bookmark']) {
      headers['X-D1-Bookmark'] = lastD1Bookmark;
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

      const nextBookmark = typeof res.headers?.get === 'function' ? res.headers.get('X-D1-Bookmark') : null;
      if (nextBookmark) {
        persistD1Bookmark(nextBookmark);
      }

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

const SCALAR_CLIENT_TEXT_FIELDS = new Set([
  'memberId',
  'leadId',
  'name',
  'phone',
  'source',
  'stage',
  'assignedBy',
  'salesName',
  'packageType',
  'category',
  'interest',
  'status',
]);

function hydrateData(data: Record<string, unknown>): DocumentData {
  const hydrated = hydrateValue(data) as DocumentData;
  if (hydrated && typeof hydrated === 'object') {
    for (const field of SCALAR_CLIENT_TEXT_FIELDS) {
      const val = hydrated[field];
      if (val && typeof val === 'object') {
        hydrated[field] = '';
      }
    }
  }
  return hydrated;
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

type OptimisticOpMode = 'set' | 'merge' | 'update' | 'delete';

interface OptimisticOpSpec {
  col: string;
  id: string;
  mode: OptimisticOpMode;
  payload?: Record<string, unknown>;
}

interface MutatedDocHint {
  col: string;
  id: string;
  deleted?: boolean;
  data?: Record<string, unknown>;
  changedKeys?: string[];
  isCreateOrDelete?: boolean;
}

interface PendingRollbackEntry {
  col: string;
  id: string;
  prev: { hit: boolean; exists: boolean; data?: Record<string, unknown> };
  prevRawSubs: Map<number, StoredQueryDocItem | undefined>;
}

function readDocFromRamOrSubs(
  colPath: string,
  docId: string
): { hit: boolean; exists: boolean; data?: Record<string, unknown> } {
  const fromMem = getCachedDocSync(colPath, docId);
  if (fromMem.hit) return fromMem;

  for (const entry of activeSubscriptions.values()) {
    if (entry.unsubscribed || entry.colPath !== colPath) continue;
    const rawFromMap = entry.rawDocMap?.get(docId)?.data;
    if (rawFromMap) {
      return { hit: true, exists: true, data: rawFromMap };
    }
    const rawFromPrev = entry.prevDocSigMap?.get(docId)?.rawData;
    if (rawFromPrev) {
      return { hit: true, exists: true, data: rawFromPrev };
    }
  }
  return { hit: false, exists: false };
}

function isUnfilteredDeltaSub(entry: SubscriptionEntry): boolean {
  if (entry.kind !== 'query' || !entry.serializedQuery) return false;
  if (!isDeltaEligibleSerializedQuery(entry.serializedQuery)) return false;
  const filters = entry.serializedQuery.filters;
  return !Array.isArray(filters) || filters.length === 0;
}

function patchRawSubMaps(
  colPath: string,
  docId: string,
  deleted: boolean,
  data?: Record<string, unknown>,
  updatedAt?: number
): void {
  const ts = typeof updatedAt === 'number' && updatedAt > 0 ? updatedAt : Date.now();
  for (const entry of activeSubscriptions.values()) {
    if (entry.unsubscribed || entry.colPath !== colPath || !entry.rawDocMap) continue;
    if (deleted) {
      entry.rawDocMap.delete(docId);
    } else if (data && (isUnfilteredDeltaSub(entry) || entry.rawDocMap.has(docId))) {
      entry.rawDocMap.set(docId, { id: docId, data, updatedAt: ts });
    }
  }
}

const inFlightDocWrites = new Map<string, number>();
const inFlightColWrites = new Map<string, number>();

function incrementInFlightWrites(docKeys: string[], cols: string[]): void {
  for (const k of docKeys) {
    inFlightDocWrites.set(k, (inFlightDocWrites.get(k) ?? 0) + 1);
  }
  for (const c of cols) {
    inFlightColWrites.set(c, (inFlightColWrites.get(c) ?? 0) + 1);
  }
}

function decrementInFlightWrites(docKeys: string[], cols: string[]): void {
  for (const k of docKeys) {
    const next = (inFlightDocWrites.get(k) ?? 0) - 1;
    if (next <= 0) inFlightDocWrites.delete(k);
    else inFlightDocWrites.set(k, next);
  }
  for (const c of cols) {
    const next = (inFlightColWrites.get(c) ?? 0) - 1;
    if (next <= 0) inFlightColWrites.delete(c);
    else inFlightColWrites.set(c, next);
  }
}

function hasInFlightOptimisticWrite(entry: SubscriptionEntry): boolean {
  if (entry.kind === 'doc') {
    const id = entry.docId || (entry.refOrQuery as DocumentReference<unknown>).id;
    return (inFlightDocWrites.get(`${entry.colPath}::${id}`) ?? 0) > 0;
  }
  return (inFlightColWrites.get(entry.colPath) ?? 0) > 0;
}

function stageOptimisticOps(specs: OptimisticOpSpec[]): {
  rollbackEntries: PendingRollbackEntry[];
  hints: MutatedDocHint[];
  cols: string[];
  docKeys: string[];
} {
  localMutationEpoch += 1;
  const nowMs = Date.now();
  const rollbackMap = new Map<string, PendingRollbackEntry>();
  const stagedState = new Map<string, { hit: boolean; exists: boolean; data?: Record<string, unknown> }>();
  const hints: MutatedDocHint[] = [];
  const touchedCols = new Set<string>();

  for (const spec of specs) {
    touchedCols.add(spec.col);
    const key = `${spec.col}::${spec.id}`;
    if (!rollbackMap.has(key)) {
      const initialPrev = readDocFromRamOrSubs(spec.col, spec.id);
      const prevRawSubs = new Map<number, StoredQueryDocItem | undefined>();
      for (const entry of activeSubscriptions.values()) {
        if (!entry.unsubscribed && entry.colPath === spec.col && entry.rawDocMap) {
          prevRawSubs.set(entry.id, entry.rawDocMap.get(spec.id));
        }
      }
      rollbackMap.set(key, { col: spec.col, id: spec.id, prev: initialPrev, prevRawSubs });
      stagedState.set(key, initialPrev);
    }

    const cur = stagedState.get(key) ?? { hit: false, exists: false };
    if (spec.mode === 'delete') {
      stagedState.set(key, { hit: true, exists: false });
      void removeCachedDoc(spec.col, spec.id);
      patchRawSubMaps(spec.col, spec.id, true, undefined, nowMs);
      hints.push({ col: spec.col, id: spec.id, deleted: true, isCreateOrDelete: true });
    } else if (spec.mode === 'update') {
      const changedKeys = Object.keys(spec.payload ?? {}).map((k) => k.split('.')[0] || k);
      if (cur.exists && cur.data) {
        const nextData = applyFieldOps(cur.data, spec.payload ?? {}, 'update', nowMs);
        stagedState.set(key, { hit: true, exists: true, data: nextData });
        void cacheDoc(spec.col, spec.id, nextData);
        patchRawSubMaps(spec.col, spec.id, false, nextData, nowMs);
        hints.push({
          col: spec.col,
          id: spec.id,
          data: nextData,
          changedKeys,
          isCreateOrDelete: false,
        });
      } else {
        hints.push({
          col: spec.col,
          id: spec.id,
          changedKeys,
          isCreateOrDelete: false,
        });
      }
    } else {
      const wasExisting = cur.exists;
      const existingData = spec.mode === 'merge' && cur.exists && cur.data ? cur.data : null;
      const nextData = applyFieldOps(existingData, spec.payload ?? {}, spec.mode, nowMs);
      stagedState.set(key, { hit: true, exists: true, data: nextData });
      void cacheDoc(spec.col, spec.id, nextData);
      patchRawSubMaps(spec.col, spec.id, false, nextData, nowMs);
      const changedKeys =
        spec.mode === 'merge'
          ? Object.keys(spec.payload ?? {}).map((k) => k.split('.')[0] || k)
          : undefined;
      hints.push({
        col: spec.col,
        id: spec.id,
        data: nextData,
        changedKeys,
        isCreateOrDelete: spec.mode === 'set' && !wasExisting,
      });
    }
  }

  const cols = Array.from(touchedCols);
  const docKeys = Array.from(rollbackMap.keys());
  incrementInFlightWrites(docKeys, cols);
  applyTargetedCacheMutation(cols, hints);
  emitSubscriptionsFromCacheNow(cols, hints, true);

  return {
    rollbackEntries: Array.from(rollbackMap.values()),
    hints,
    cols,
    docKeys,
  };
}

function rollbackOptimisticOps(
  rollbackEntries: PendingRollbackEntry[],
  cols: string[],
  hints: MutatedDocHint[],
  docKeys?: string[]
): void {
  localMutationEpoch += 1;
  if (docKeys) {
    decrementInFlightWrites(docKeys, cols);
  }
  const rollbackHints: MutatedDocHint[] = [];
  for (const rb of rollbackEntries) {
    void restoreCachedDocState(rb.col, rb.id, rb.prev);
    for (const [subId, oldItem] of rb.prevRawSubs.entries()) {
      const entry = activeSubscriptions.get(subId);
      if (entry?.rawDocMap) {
        if (oldItem) {
          entry.rawDocMap.set(rb.id, oldItem);
        } else {
          entry.rawDocMap.delete(rb.id);
        }
      }
    }
    const origHint = hints.find((h) => h.col === rb.col && h.id === rb.id);
    if (rb.prev.exists && rb.prev.data) {
      rollbackHints.push({
        col: rb.col,
        id: rb.id,
        data: rb.prev.data,
        changedKeys: origHint?.changedKeys,
        isCreateOrDelete: origHint?.deleted ?? false,
      });
    } else {
      rollbackHints.push({
        col: rb.col,
        id: rb.id,
        deleted: rb.prev.hit && !rb.prev.exists,
        changedKeys: origHint?.changedKeys,
        isCreateOrDelete: true,
      });
    }
  }
  applyTargetedCacheMutation(cols, rollbackHints, true);
  emitSubscriptionsFromCacheNow(cols, rollbackHints, false);
}

function finalizeAuthoritativeDocs(
  cols: string[],
  hints: MutatedDocHint[],
  docKeys: string[],
  confirmedDocs?: Array<{ col: string; id: string; deleted?: boolean; data?: Record<string, unknown>; updatedAt?: number }>
): void {
  decrementInFlightWrites(docKeys, cols);
  const confirmedDocKeys = new Set<string>();
  if (confirmedDocs) {
    for (const cd of confirmedDocs) {
      confirmedDocKeys.add(`${cd.col}::${cd.id}`);
      if (cd.deleted) {
        void removeCachedDoc(cd.col, cd.id);
        patchRawSubMaps(cd.col, cd.id, true, undefined, cd.updatedAt);
      } else if (cd.data) {
        void cacheDoc(cd.col, cd.id, cd.data);
        patchRawSubMaps(cd.col, cd.id, false, cd.data, cd.updatedAt);
        const hint = hints.find((h) => h.col === cd.col && h.id === cd.id);
        if (hint) {
          hint.data = cd.data;
        }
      }
    }
  }
  notifyLocalCollectionMutation(cols, hints, {
    confirmedDocKeys: confirmedDocKeys.size > 0 ? confirmedDocKeys : undefined,
    hasPendingWrites: false,
  });
}

export async function setDoc<T = DocumentData>(
  reference: DocumentReference<T>,
  data: Partial<T> | DocumentData,
  options?: SetOptions
): Promise<void> {
  const isMerge = Boolean(options?.merge || (options?.mergeFields && options.mergeFields.length > 0));
  const mode: 'set' | 'merge' = isMerge ? 'merge' : 'set';
  const serializedData = serializeValue(data) as Record<string, unknown>;
  const body = JSON.stringify({
    col: reference.colPath,
    id: reference.id,
    data: serializedData,
    mode,
  });

  ensureOnlineOutboxListener();
  const staged = stageOptimisticOps([
    { col: reference.colPath, id: reference.id, mode, payload: serializedData },
  ]);

  try {
    const res = await apiRequest<{ ok?: boolean; id?: string; data?: Record<string, unknown>; updatedAt?: number }>(
      '/v1/doc',
      { method: 'POST', body }
    );
    finalizeAuthoritativeDocs(staged.cols, staged.hints, staged.docKeys, [
      {
        col: reference.colPath,
        id: reference.id,
        data: res?.data ?? staged.hints[0]?.data,
        updatedAt: res?.updatedAt,
      },
    ]);
    void flushOfflineOutbox();
  } catch (err) {
    if (!isRetryableOfflineError(err)) {
      rollbackOptimisticOps(staged.rollbackEntries, staged.cols, staged.hints, staged.docKeys);
      throw err;
    }
    decrementInFlightWrites(staged.docKeys, staged.cols);
    await enqueueOutboxOp({
      kind: 'doc',
      path: '/v1/doc',
      method: 'POST',
      body,
      cols: [reference.colPath],
      queuedAt: Date.now(),
    });
    notifyLocalCollectionMutation(staged.cols, staged.hints, { skipRemoteSync: true, hasPendingWrites: false });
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
  const staged = stageOptimisticOps([
    { col: reference.colPath, id: reference.id, mode: 'update', payload },
  ]);

  try {
    const res = await apiRequest<{ ok?: boolean; id?: string; data?: Record<string, unknown>; updatedAt?: number }>(
      '/v1/doc',
      { method: 'PATCH', body }
    );
    const fallbackPrev = staged.rollbackEntries[0]?.prev;
    const confirmedData =
      res?.data ??
      staged.hints[0]?.data ??
      (fallbackPrev?.exists && fallbackPrev.data
        ? applyFieldOps(fallbackPrev.data, payload, 'update')
        : undefined);
    finalizeAuthoritativeDocs(staged.cols, staged.hints, staged.docKeys, [
      {
        col: reference.colPath,
        id: reference.id,
        data: confirmedData,
        updatedAt: res?.updatedAt,
      },
    ]);
    void flushOfflineOutbox();
  } catch (err) {
    if (!isRetryableOfflineError(err)) {
      rollbackOptimisticOps(staged.rollbackEntries, staged.cols, staged.hints, staged.docKeys);
      throw err;
    }
    decrementInFlightWrites(staged.docKeys, staged.cols);
    if (!staged.hints[0]?.data) {
      const prev = await getCachedDoc(reference.colPath, reference.id);
      const merged =
        prev.exists && prev.data ? applyFieldOps(prev.data, payload, 'update') : applyFieldOps(null, payload, 'update');
      void cacheDoc(reference.colPath, reference.id, merged);
      if (staged.hints[0]) staged.hints[0].data = merged;
    }
    await enqueueOutboxOp({
      kind: 'doc',
      path: '/v1/doc',
      method: 'PATCH',
      body,
      cols: [reference.colPath],
      queuedAt: Date.now(),
    });
    notifyLocalCollectionMutation(staged.cols, staged.hints, { skipRemoteSync: true, hasPendingWrites: false });
  }
}

export async function addDoc<T = DocumentData>(
  reference: CollectionReference<T>,
  data: T | DocumentData
): Promise<DocumentReference<T>> {
  const serializedData = serializeValue(data) as Record<string, unknown>;
  const optimisticId = generateAutoId();
  const body = JSON.stringify({
    col: reference.path,
    id: optimisticId,
    data: serializedData,
    mode: 'set',
  });

  ensureOnlineOutboxListener();
  const staged = stageOptimisticOps([
    { col: reference.path, id: optimisticId, mode: 'set', payload: serializedData },
  ]);

  try {
    const res = await apiRequest<{ ok: boolean; id: string; data?: Record<string, unknown>; updatedAt?: number }>(
      '/v1/doc',
      {
        method: 'POST',
        body,
      }
    );
    const finalId = res?.id || optimisticId;
    if (finalId !== optimisticId) {
      rollbackOptimisticOps(staged.rollbackEntries, staged.cols, staged.hints, staged.docKeys);
      finalizeAuthoritativeDocs(staged.cols, staged.hints, [], [
        {
          col: reference.path,
          id: finalId,
          data: res?.data ?? serializedData,
          updatedAt: res?.updatedAt,
        },
      ]);
    } else {
      finalizeAuthoritativeDocs(staged.cols, staged.hints, staged.docKeys, [
        {
          col: reference.path,
          id: finalId,
          data: res?.data ?? serializedData,
          updatedAt: res?.updatedAt,
        },
      ]);
    }
    void flushOfflineOutbox();
    return new DocumentReference<T>(reference.firestore, `${reference.path}/${finalId}`);
  } catch (err) {
    if (!isRetryableOfflineError(err)) {
      rollbackOptimisticOps(staged.rollbackEntries, staged.cols, staged.hints, staged.docKeys);
      throw err;
    }
    decrementInFlightWrites(staged.docKeys, staged.cols);
    await enqueueOutboxOp({
      kind: 'doc',
      path: '/v1/doc',
      method: 'POST',
      body,
      cols: [reference.path],
      queuedAt: Date.now(),
    });
    notifyLocalCollectionMutation(staged.cols, staged.hints, { skipRemoteSync: true, hasPendingWrites: false });
    return new DocumentReference<T>(reference.firestore, `${reference.path}/${optimisticId}`);
  }
}

export async function deleteDoc(reference: DocumentReference<unknown>): Promise<void> {
  const deletePath = `/v1/doc?col=${encodeURIComponent(reference.colPath)}&id=${encodeURIComponent(reference.id)}`;
  ensureOnlineOutboxListener();
  const staged = stageOptimisticOps([
    { col: reference.colPath, id: reference.id, mode: 'delete' },
  ]);

  try {
    await apiRequest(deletePath, { method: 'DELETE' });
    finalizeAuthoritativeDocs(staged.cols, staged.hints, staged.docKeys, [
      { col: reference.colPath, id: reference.id, deleted: true },
    ]);
    void flushOfflineOutbox();
  } catch (err) {
    if (!isRetryableOfflineError(err)) {
      rollbackOptimisticOps(staged.rollbackEntries, staged.cols, staged.hints, staged.docKeys);
      throw err;
    }
    decrementInFlightWrites(staged.docKeys, staged.cols);
    await enqueueOutboxOp({
      kind: 'doc',
      path: deletePath,
      method: 'DELETE',
      cols: [reference.colPath],
      queuedAt: Date.now(),
    });
    notifyLocalCollectionMutation(staged.cols, staged.hints, { skipRemoteSync: true, hasPendingWrites: false });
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

    const body = JSON.stringify({ ops: this.ops });
    ensureOnlineOutboxListener();
    const staged = stageOptimisticOps(
      this.ops.map((op) => ({
        col: op.col,
        id: op.id,
        mode: op.type,
        payload: op.data,
      }))
    );

    try {
      await apiRequest('/v1/batch', { method: 'POST', body });
      finalizeAuthoritativeDocs(staged.cols, staged.hints, staged.docKeys);
      void flushOfflineOutbox();
    } catch (err) {
      if (!isRetryableOfflineError(err)) {
        rollbackOptimisticOps(staged.rollbackEntries, staged.cols, staged.hints, staged.docKeys);
        throw err;
      }
      decrementInFlightWrites(staged.docKeys, staged.cols);
      await enqueueOutboxOp({
        kind: 'batch',
        path: '/v1/batch',
        method: 'POST',
        body,
        cols: staged.cols,
        queuedAt: Date.now(),
      });
      notifyLocalCollectionMutation(staged.cols, staged.hints, { skipRemoteSync: true, hasPendingWrites: false });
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
    {
      sig: string;
      rawData?: Record<string, unknown>;
      updatedAt?: number;
      index: number;
      snap: QueryDocumentSnapshot<DocumentData>;
    }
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
  const lite = isLitePerfActive();
  const idleMs = Date.now() - lastUserActivityAt;
  if (idleMs >= 10 * 60_000) return lite ? Math.max(baseMs * 9, 240_000) : baseMs * 9;  // 180s-240s deep idle
  if (idleMs >= 2 * 60_000) return lite ? Math.max(baseMs * 3, 120_000) : baseMs * 3;   // 60s-120s idle
  return lite ? Math.max(baseMs, 45_000) : baseMs;                                        // 45s Lite / 20s normal
}

function handleWindowFocus(): void {
  markUserActivity();
  const cooldownMs = isLitePerfActive() ? 45_000 : 15_000;
  if (
    activeSubscriptions.size > 0 &&
    (typeof document === 'undefined' || document.visibilityState === 'visible') &&
    Date.now() - lastPollAt >= cooldownMs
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
        const payload = event.data as { type?: string; cols?: unknown; bookmark?: unknown } | null;
        if (!payload || payload.type !== 'mutation' || !Array.isArray(payload.cols)) return;
        if (typeof payload.bookmark === 'string') {
          persistD1Bookmark(payload.bookmark);
        }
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
  docs: Array<{ id: string; data: Record<string, unknown>; updatedAt?: number }>,
  version: number
): string {
  if (docs.length > 0 && docs.every((d) => typeof d.updatedAt === 'number' && d.updatedAt > 0)) {
    let digest = 0;
    for (let i = 0; i < docs.length; i++) {
      const d = docs[i]!;
      digest = (digest * 31 + d.id.length + ((d.updatedAt as number) % 1_000_000_007)) >>> 0;
    }
    const firstId = docs[0]?.id ?? '';
    const lastId = docs[docs.length - 1]?.id ?? '';
    return `v:${version}|m:${localMutationEpoch}|len:${docs.length}|${firstId}|${lastId}|u:${digest}`;
  }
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
    const upd =
      typeof d?.updatedAt === 'number' && d.updatedAt > 0
        ? String(d.updatedAt)
        : String((d?.data as any)?.updatedAt ?? (d?.data as any)?.status ?? '');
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
    {
      sig: string;
      rawData?: Record<string, unknown>;
      updatedAt?: number;
      index: number;
      snap: QueryDocumentSnapshot<DocumentData>;
    }
  >();
  const snaps: QueryDocumentSnapshot<DocumentData>[] = [];
  const changes: DocumentChange<DocumentData>[] = [];
  const changedDocs: StoredQueryDocItem[] = [];

  for (let i = 0; i < rawDocs.length; i++) {
    const item = rawDocs[i]!;
    const prev = prevMap?.get(item.id);
    const serverUpdatedAt =
      typeof item.updatedAt === 'number' && item.updatedAt > 0
        ? item.updatedAt
        : undefined;

    if (prev && serverUpdatedAt !== undefined && prev.updatedAt === serverUpdatedAt) {
      // Fast O(1) reference reuse when server/cached updated_at is unchanged (skips JSON.stringify across 7k+ rows)
      snaps.push(prev.snap);
      nextMap.set(item.id, {
        sig: prev.sig,
        rawData: prev.rawData,
        updatedAt: serverUpdatedAt,
        index: i,
        snap: prev.snap,
      });
      continue;
    }

    let sig = '';
    if (prev) {
      sig = computeDocChangeSig(item);
      const prevSig = prev.sig || (prev.rawData ? JSON.stringify(prev.rawData) : '');
      if (prevSig === sig) {
        // Reuse existing hydrated snapshot instance when document payload is unchanged
        snaps.push(prev.snap);
        nextMap.set(item.id, {
          sig,
          rawData: item.data,
          updatedAt: serverUpdatedAt,
          index: i,
          snap: prev.snap,
        });
        continue;
      }
    } else if (serverUpdatedAt === undefined) {
      sig = computeDocChangeSig(item);
    }

    const docRef = new DocumentReference<DocumentData>(q.firestore, `${q.path}/${item.id}`);
    const snap = new QueryDocumentSnapshot<DocumentData>(docRef, hydrateData(item.data), metadata);
    snaps.push(snap);
    nextMap.set(item.id, { sig, rawData: item.data, updatedAt: serverUpdatedAt, index: i, snap });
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

function emitDocSnapshotResult(
  entry: SubscriptionEntry,
  cached: { hit: boolean; exists: boolean; data?: Record<string, unknown> },
  forceEmit: boolean,
  hasPendingWrites: boolean
): boolean {
  if (entry.unsubscribed || (!forceEmit && entry.lastHash !== null) || !cached.hit) return false;
  const ref = entry.refOrQuery as DocumentReference<DocumentData>;
  const hash = JSON.stringify({ exists: cached.exists, data: cached.data ?? null });
  if (hash !== entry.lastHash) {
    entry.lastHash = hash;
    const snap =
      cached.exists && cached.data
        ? new DocumentSnapshot(ref, hydrateData(cached.data), { fromCache: true, hasPendingWrites })
        : new DocumentSnapshot(ref, undefined, { fromCache: true, hasPendingWrites });
    entry.onNext(snap);
  }
  return true;
}

function seedDeltaRawMapIfNeeded(
  entry: SubscriptionEntry,
  docs: Array<{ id: string; data: Record<string, unknown>; updatedAt?: number }>
): void {
  if (
    docs.length >= 100 &&
    !entry.rawDocMap &&
    isDeltaEligibleSerializedQuery(entry.serializedQuery)
  ) {
    const seededMap = new Map<string, StoredQueryDocItem>();
    let maxCachedUpd = 0;
    let allValidEpoch = true;
    for (const cd of docs) {
      if (typeof cd.updatedAt !== 'number' || cd.updatedAt < 1_000_000_000_000) {
        allValidEpoch = false;
        break;
      }
      if (cd.updatedAt > maxCachedUpd) maxCachedUpd = cd.updatedAt;
      seededMap.set(cd.id, {
        id: cd.id,
        data: cd.data,
        updatedAt: cd.updatedAt,
      });
    }
    if (allValidEpoch && maxCachedUpd > 60_000) {
      entry.rawDocMap = seededMap;
      entry.lastMaxUpdatedAt = maxCachedUpd - 60_000;
    }
  }
}

function emitQuerySnapshotFromDocs(
  entry: SubscriptionEntry,
  docs: Array<{ id: string; data: Record<string, unknown>; updatedAt?: number }>,
  forceEmit: boolean,
  hasPendingWrites: boolean
): void {
  if (entry.unsubscribed || (!forceEmit && entry.lastHash !== null)) return;
  const q = entry.refOrQuery as Query<DocumentData>;
  seedDeltaRawMapIfNeeded(entry, docs);
  const hash = computeDocsSignature(docs, entry.lastVersion);
  if (hash !== entry.lastHash) {
    entry.lastHash = hash;
    const { snapshot } = buildIncrementalQuerySnapshot(q, entry, docs, {
      fromCache: true,
      hasPendingWrites,
    });
    if (snapshot) entry.onNext(snapshot);
  }
}

function emitSingleEntryFromMemCache(
  entry: SubscriptionEntry,
  forceEmit: boolean,
  hasPendingWrites: boolean
): boolean {
  if (entry.unsubscribed || (!forceEmit && entry.lastHash !== null)) return true;
  if (entry.kind === 'doc') {
    const ref = entry.refOrQuery as DocumentReference<DocumentData>;
    const cached = getCachedDocSync(entry.colPath, ref.id);
    if (!cached.hit) return false;
    return emitDocSnapshotResult(entry, cached, forceEmit, hasPendingWrites);
  }
  if (entry.serializedQuery) {
    const cached = queryCachedDocsSync(entry.serializedQuery);
    if (cached.hit) {
      emitQuerySnapshotFromDocs(entry, cached.docs, forceEmit, hasPendingWrites);
      return true;
    }
  }
  return false;
}

async function emitFromCacheIfAvailable(entry: SubscriptionEntry, forceEmit = false): Promise<void> {
  if (entry.unsubscribed || (!forceEmit && entry.lastHash !== null)) return;
  try {
    if (emitSingleEntryFromMemCache(entry, forceEmit, false)) {
      return;
    }
    if (entry.kind === 'doc') {
      const ref = entry.refOrQuery as DocumentReference<DocumentData>;
      const cached = await getCachedDoc(entry.colPath, ref.id);
      emitDocSnapshotResult(entry, cached, forceEmit, false);
    } else if (entry.serializedQuery) {
      const cached = await queryCachedDocs(entry.serializedQuery);
      if (entry.unsubscribed || (!forceEmit && entry.lastHash !== null) || !cached.hit) return;
      if (cached.docs.length > 200) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        if (entry.unsubscribed || (!forceEmit && entry.lastHash !== null)) return;
      }
      emitQuerySnapshotFromDocs(entry, cached.docs, forceEmit, false);
    }
  } catch {
    // Cache hydration is best-effort only
  }
}

async function emitEntry(entry: SubscriptionEntry, forceCacheEmit = false): Promise<void> {
  if (entry.unsubscribed || hasInFlightOptimisticWrite(entry)) return;
  if (entry.inFlight) {
    entry.pendingReload = true;
    return;
  }
  const startMutationEpoch = localMutationEpoch;
  entry.inFlight = true;
  try {
    if (entry.kind === 'doc') {
      const ref = entry.refOrQuery as DocumentReference<DocumentData>;
      const res = await fetchDocRaw(entry.colPath, ref.id);
      if (entry.unsubscribed || hasInFlightOptimisticWrite(entry) || localMutationEpoch !== startMutationEpoch) {
        return;
      }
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
      const isBroadClientsList =
        entry.colPath === 'clients' && isDeltaEligibleSerializedQuery(entry.serializedQuery);
      const queryPayload = canSendDelta
        ? {
            ...entry.serializedQuery!,
            sinceUpdatedAt: entry.lastMaxUpdatedAt,
            ...(isBroadClientsList ? { slimList: true } : {}),
          }
        : {
            ...entry.serializedQuery!,
            ...(isBroadClientsList ? { slimList: true } : {}),
          };
      const res = await fetchQueryRaw(queryPayload);
      if (entry.unsubscribed || hasInFlightOptimisticWrite(entry) || localMutationEpoch !== startMutationEpoch) {
        return;
      }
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
      } else if (
        res.mode !== 'delta' &&
        isUnfilteredDeltaSub(entry)
      ) {
        markCollectionHydrated(entry.colPath);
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
      if (entry.unsubscribed || hasInFlightOptimisticWrite(entry)) continue;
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

// Bounded in-memory LRU caches for RedGITS-speed instant repeat queries & hover-prefetched profiles
const MAX_ADAPTER_CACHE_ENTRIES = 40;
const searchClientsCache = new Map<string, { value: FastClientSearchResult<any>; expiresAt: number }>();
const clientsPageCache = new Map<string, { value: ClientsPageResult<any>; expiresAt: number }>();
const clientBundleCache = new Map<string, { value: ClientBundleResult; expiresAt: number }>();
const clientBundleInFlight = new Map<string, Promise<ClientBundleResult | null>>();
const dashboardSummaryCache = new Map<string, { value: DashboardSummaryD1; expiresAt: number }>();
const salesHubSummaryCache = new Map<string, { value: SalesHubSummaryD1; expiresAt: number }>();
const paymentsPageCache = new Map<string, { value: PaymentsPageD1Response<any>; expiresAt: number }>();
const debtorsPageCache = new Map<string, { value: DebtorsPageD1Response<any>; expiresAt: number }>();
const reportsSummaryCache = new Map<string, { value: ReportsSummaryD1; expiresAt: number }>();
const checkinLookupCache = new Map<string, { value: CheckinLookupD1Response<any>; expiresAt: number }>();
const memberBootstrapCache = new Map<string, { value: MemberBootstrapD1Response; expiresAt: number }>();

const STRUCTURAL_CLIENT_FIELDS = new Set([
  'name',
  'fullName',
  'phone',
  'memberId',
  'code',
  'branch',
  'status',
  'expirationDate',
  'endDate',
  'startDate',
  'membershipStart',
  'membershipEnd',
  'package',
  'packageName',
  'sales',
  'assignedSales',
  'salesRep',
  'isFrozen',
  'frozen',
  'remainingFreezeDays',
  'blacklist',
  'blacklisted',
  'comeFrom',
  'source',
  'deleted',
  'category',
  'gender',
  'coach',
  'confirmationStatus',
  'confirmed',
]);

function setBoundedCache<T>(map: Map<string, T>, key: string, entry: T): void {
  if (map.has(key)) map.delete(key);
  map.set(key, entry);
  if (map.size > MAX_ADAPTER_CACHE_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
}

function patchClientRowInListCaches(
  cache: Map<string, { value: { docs: Array<Record<string, unknown> & { id: string }> }; expiresAt: number }>,
  docId: string,
  hydratedDoc: Record<string, unknown>
): void {
  for (const entry of cache.values()) {
    const docs = entry.value?.docs;
    if (!Array.isArray(docs)) continue;
    for (let i = 0; i < docs.length; i++) {
      if (docs[i]?.id === docId) {
        docs[i] = { ...(hydratedDoc as Record<string, unknown>), id: docId };
      }
    }
  }
}

function applyTargetedCacheMutation(
  colPaths: string[],
  hints?: MutatedDocHint[],
  isRollback = false
): void {
  if (!hints || hints.length === 0) {
    if (colPaths.includes('clients')) {
      searchClientsCache.clear();
      clientsPageCache.clear();
      clientBundleCache.clear();
      dashboardSummaryCache.clear();
      salesHubSummaryCache.clear();
      reportsSummaryCache.clear();
      checkinLookupCache.clear();
      memberBootstrapCache.clear();
    } else if (colPaths.some((p) => p === 'callCenterLog' || p.startsWith('clients/'))) {
      clientBundleCache.clear();
    }
    if (colPaths.includes('payments')) {
      paymentsPageCache.clear();
      debtorsPageCache.clear();
      dashboardSummaryCache.clear();
      reportsSummaryCache.clear();
      checkinLookupCache.clear();
    }
    if (colPaths.includes('attendance')) {
      dashboardSummaryCache.clear();
      reportsSummaryCache.clear();
      checkinLookupCache.clear();
      memberBootstrapCache.clear();
    }
    return;
  }

  let clearClientSummaries = false;
  let clearClientLists = false;
  let clearPaymentsCaches = false;
  let clearAttendanceCaches = false;

  for (const hint of hints) {
    if (hint.col === 'clients') {
      const bundle = clientBundleCache.get(hint.id);
      if (bundle) {
        if (hint.deleted || !hint.data) {
          clientBundleCache.delete(hint.id);
        } else {
          bundle.value.client = { ...(hydrateData(hint.data) as DocumentData), id: hint.id };
        }
      }

      const touchesStructuralField =
        Boolean(hint.isCreateOrDelete) ||
        !hint.changedKeys ||
        hint.changedKeys.some((k) => STRUCTURAL_CLIENT_FIELDS.has(k));

      if (hint.data && !hint.deleted && !touchesStructuralField) {
        const hydrated = hydrateData(hint.data) as Record<string, unknown>;
        patchClientRowInListCaches(
          searchClientsCache as unknown as Map<string, { value: { docs: Array<Record<string, unknown> & { id: string }> }; expiresAt: number }>,
          hint.id,
          hydrated
        );
        patchClientRowInListCaches(
          clientsPageCache as unknown as Map<string, { value: { docs: Array<Record<string, unknown> & { id: string }> }; expiresAt: number }>,
          hint.id,
          hydrated
        );
      } else {
        clearClientLists = true;
        if (touchesStructuralField || isRollback) {
          clearClientSummaries = true;
        }
      }
    } else if (hint.col.startsWith('clients/')) {
      const targetClientId = hint.col.split('/')[1] || '';
      if (targetClientId) {
        clientBundleCache.delete(targetClientId);
      }
    } else if (hint.col === 'callCenterLog') {
      const targetClientId = hint.data?.clientDocId ? String(hint.data.clientDocId) : '';
      if (targetClientId) {
        clientBundleCache.delete(targetClientId);
      } else {
        clientBundleCache.clear();
      }
    } else if (hint.col === 'payments') {
      clearPaymentsCaches = true;
    } else if (hint.col === 'attendance') {
      clearAttendanceCaches = true;
    }
  }

  if (clearClientLists) {
    searchClientsCache.clear();
    clientsPageCache.clear();
  }
  if (clearClientSummaries) {
    dashboardSummaryCache.clear();
    salesHubSummaryCache.clear();
    reportsSummaryCache.clear();
    checkinLookupCache.clear();
    memberBootstrapCache.clear();
  }
  if (clearPaymentsCaches) {
    paymentsPageCache.clear();
    debtorsPageCache.clear();
    dashboardSummaryCache.clear();
    reportsSummaryCache.clear();
    checkinLookupCache.clear();
  }
  if (clearAttendanceCaches) {
    dashboardSummaryCache.clear();
    reportsSummaryCache.clear();
    checkinLookupCache.clear();
    memberBootstrapCache.clear();
  }
}

function buildMutatedIdsByCol(hints?: MutatedDocHint[]): Map<string, Set<string>> | null {
  if (!hints || hints.length === 0) return null;
  const map = new Map<string, Set<string>>();
  for (const h of hints) {
    let set = map.get(h.col);
    if (!set) {
      set = new Set<string>();
      map.set(h.col, set);
    }
    set.add(h.id);
  }
  return map;
}

function subscriptionMatchesMutation(
  entry: SubscriptionEntry,
  colSet: Set<string>,
  mutatedByCol: Map<string, Set<string>> | null
): boolean {
  if (entry.unsubscribed || !colSet.has(entry.colPath)) return false;
  if (entry.kind === 'doc' && mutatedByCol) {
    const idSet = mutatedByCol.get(entry.colPath);
    if (idSet && idSet.size > 0 && !idSet.has((entry.refOrQuery as DocumentReference<unknown>).id)) {
      return false;
    }
  }
  return true;
}

function emitSubscriptionsFromCacheNow(
  colPaths: string[],
  hints?: MutatedDocHint[],
  hasPendingWrites = false
): void {
  const colSet = new Set(colPaths);
  const mutatedByCol = buildMutatedIdsByCol(hints);
  for (const entry of activeSubscriptions.values()) {
    if (!subscriptionMatchesMutation(entry, colSet, mutatedByCol)) continue;
    if (!emitSingleEntryFromMemCache(entry, true, hasPendingWrites)) {
      void emitFromCacheIfAvailable(entry, true);
    }
  }
}

function notifyLocalCollectionMutation(
  colPaths: string[],
  hints?: MutatedDocHint[],
  options?: {
    skipRemoteSync?: boolean;
    confirmedDocKeys?: Set<string>;
    hasPendingWrites?: boolean;
  }
): void {
  applyTargetedCacheMutation(colPaths, hints);
  localMutationEpoch += 1;
  try {
    getSyncBroadcastChannel()?.postMessage({
      type: 'mutation',
      cols: colPaths,
      ts: Date.now(),
      bookmark: lastD1Bookmark,
    });
  } catch {
    // Ignore cross-tab post errors (e.g. closed channel)
  }

  const colSet = new Set(colPaths);
  const mutatedByCol = buildMutatedIdsByCol(hints);
  const pendingFlag = options?.hasPendingWrites ?? false;

  for (const entry of activeSubscriptions.values()) {
    if (!subscriptionMatchesMutation(entry, colSet, mutatedByCol)) continue;
    if (!emitSingleEntryFromMemCache(entry, true, pendingFlag)) {
      void emitFromCacheIfAvailable(entry, true);
    }
    if (options?.skipRemoteSync) continue;

    if (entry.kind === 'doc' && options?.confirmedDocKeys) {
      const docKeyStr = `${entry.colPath}::${(entry.refOrQuery as DocumentReference<unknown>).id}`;
      if (options.confirmedDocKeys.has(docKeyStr)) {
        // Single-doc response from Worker already returned the authoritative committed document
        continue;
      }
    }

    const existingTimer = pendingMutationTimers.get(entry.id);
    if (existingTimer) {
      clearTimeout(existingTimer);
    }
    const delayMs = LARGE_DEBOUNCED_COLS.has(entry.colPath) ? 1200 : 350;
    const timer = setTimeout(() => {
      pendingMutationTimers.delete(entry.id);
      if (!entry.unsubscribed) {
        void emitEntry(entry, true);
      }
    }, delayMs);
    pendingMutationTimers.set(entry.id, timer);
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

export interface ClientsPageResult<T = DocumentData> {
  docs: Array<T & { id: string }>;
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  source?: string;
}

export interface ClientBundleResult {
  client: (DocumentData & { id: string }) | null;
  comments: Array<DocumentData & { id: string }>;
  interactions: Array<DocumentData & { id: string }>;
  callCenterLogs: Array<DocumentData & { id: string }>;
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

  const cacheKey = `${scope}|${limit}|${q.toLowerCase()}`;
  const cached = searchClientsCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value as FastClientSearchResult<T>;
  }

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

  const formatted: FastClientSearchResult<T> = {
    docs: rawDocs.map((item) => ({
      ...(hydrateData(item.data) as T),
      id: item.id,
    })),
    total: typeof res?.total === 'number' ? res.total : rawDocs.length,
    source: res?.source,
  };
  setBoundedCache(searchClientsCache, cacheKey, {
    value: formatted,
    expiresAt: Date.now() + 20_000,
  });
  return formatted;
}

const recentLeadsCache = new Map<
  number,
  { value: FastClientSearchResult<any>; expiresAt: number }
>();

/**
 * Fetches the latest N registered leads from the backend (/v1/leads/recent).
 * Used when staff press Enter on an empty global top search bar.
 */
export async function fetchRecentLeadsFastD1<T = DocumentData>(
  limit = 10,
  signal?: AbortSignal,
  bypassCache = false
): Promise<FastClientSearchResult<T>> {
  const safeLimit = Math.max(1, Math.min(25, Math.floor(limit || 10)));
  if (!bypassCache) {
    const cached = recentLeadsCache.get(safeLimit);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value as FastClientSearchResult<T>;
    }
  }

  const res = await apiRequest<{
    docs: Array<{ id: string; data: Record<string, unknown>; createdAt?: number; updatedAt?: number }>;
    total: number;
    source?: string;
  }>(`/v1/leads/recent?limit=${encodeURIComponent(String(safeLimit))}`, {
    method: 'GET',
    signal,
  });

  const rawDocs = Array.isArray(res?.docs) ? res.docs : [];
  if (rawDocs.length > 0) {
    void cacheDocs('clients', rawDocs).catch(() => {});
  }

  const formatted: FastClientSearchResult<T> = {
    docs: rawDocs.map((item) => ({
      ...(hydrateData(item.data) as T),
      id: item.id,
    })),
    total: typeof res?.total === 'number' ? res.total : rawDocs.length,
    source: res?.source,
  };
  setBoundedCache(recentLeadsCache, safeLimit, {
    value: formatted,
    expiresAt: Date.now() + 8_000,
  });
  return formatted;
}

/**
 * RedGITS-style server-side paginated directory fetch (/v1/clients/page).
 * Transfers only the active page (20-25 slim rows) instead of hydrating thousands of historical records.
 */
export async function fetchClientsPageD1<T = DocumentData>(
  opts: {
    status?: 'all' | 'active' | 'nearly_expired' | 'expired' | 'hold' | 'leads' | 'unconfirmed';
    bucket?: string;
    page?: number;
    pageSize?: number;
    q?: string;
    branch?: string;
    salesRep?: string;
    category?: string;
    gender?: string;
    coach?: string;
  } = {},
  signal?: AbortSignal
): Promise<ClientsPageResult<T>> {
  const status = opts.status || 'all';
  const bucket = String(opts.bucket || '').trim().toLowerCase();
  const page = Math.max(1, opts.page || 1);
  const pageSize = Math.min(100, Math.max(10, opts.pageSize || 25));
  const q = String(opts.q || '').trim();
  const branch = String(opts.branch || '').trim();
  const salesRep = String(opts.salesRep || '').trim();
  const category = String(opts.category || '').trim();
  const gender = String(opts.gender || '').trim();
  const coach = String(opts.coach || '').trim();

  const cacheKey = `${status}|${bucket}|${page}|${pageSize}|${q.toLowerCase()}|${branch}|${salesRep.toLowerCase()}|${category.toLowerCase()}|${gender.toLowerCase()}|${coach.toLowerCase()}`;
  const cached = clientsPageCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value as ClientsPageResult<T>;
  }

  const params = new URLSearchParams({
    status,
    page: String(page),
    pageSize: String(pageSize),
  });
  if (bucket) params.set('bucket', bucket);
  if (q) params.set('q', q);
  if (branch && branch !== 'All' && branch !== 'All Branches') params.set('branch', branch);
  if (salesRep && salesRep.toLowerCase() !== 'all') params.set('salesRep', salesRep);
  if (category && category.toLowerCase() !== 'all') params.set('category', category);
  if (gender && gender.toLowerCase() !== 'all') params.set('gender', gender);
  if (coach && coach.toLowerCase() !== 'all') params.set('coach', coach);

  const res = await apiRequest<{
    docs: Array<{ id: string; data: Record<string, unknown>; createdAt?: number; updatedAt?: number }>;
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
    source?: string;
  }>(`/v1/clients/page?${params.toString()}`, {
    method: 'GET',
    signal,
  });

  const rawDocs = Array.isArray(res?.docs) ? res.docs : [];
  const result: ClientsPageResult<T> = {
    docs: rawDocs.map((item) => ({
      ...(hydrateData(item.data) as T),
      id: item.id,
    })),
    page: res?.page ?? page,
    pageSize: res?.pageSize ?? pageSize,
    total: res?.total ?? rawDocs.length,
    totalPages: res?.totalPages ?? 1,
    source: res?.source,
  };
  setBoundedCache(clientsPageCache, cacheKey, {
    value: result,
    expiresAt: Date.now() + 30_000,
  });
  return result;
}

export interface RedgitsLiveLeadsSyncResult<T = DocumentData> {
  ok: boolean;
  mode: string;
  added?: { leads?: number; clients?: number };
  updated?: { clients?: number };
  counts?: {
    activeMembers?: number;
    expiredMembers?: number;
    leads?: number;
    unmaskedPhonesFetched?: number;
  };
  syncedLeads: T[];
  syncedExpired: T[];
  lastSyncAt?: string;
  durationMs?: number;
}

/**
 * Pull live leads & recently expired members from inzan.redgits.com via D1 Worker
 * and return hydrated records ready for immediate Sales Hub & Power Dialer injection.
 */
export async function syncRedgitsLiveLeadsD1<T = DocumentData>(): Promise<RedgitsLiveLeadsSyncResult<T>> {
  const res = await apiRequest<{
    ok: boolean;
    mode: string;
    added?: { leads?: number; clients?: number };
    updated?: { clients?: number };
    counts?: RedgitsLiveLeadsSyncResult['counts'];
    syncedLeads?: Array<Record<string, unknown>>;
    syncedExpired?: Array<Record<string, unknown>>;
    lastSyncAt?: string;
    durationMs?: number;
  }>('/v1/redgits-sync', {
    method: 'POST',
    body: JSON.stringify({ mode: 'leads' }),
  });

  clientsPageCache.clear();
  searchClientsCache.clear();
  salesHubSummaryCache.clear();

  const hydrateList = (items?: Array<Record<string, unknown>>): T[] =>
    Array.isArray(items)
      ? items.map((docItem) => ({
          ...(hydrateData(docItem) as T),
          id: String(docItem.id || ''),
        }))
      : [];

  return {
    ok: Boolean(res?.ok),
    mode: res?.mode || 'leads',
    added: res?.added,
    updated: res?.updated,
    counts: res?.counts,
    syncedLeads: hydrateList(res?.syncedLeads),
    syncedExpired: hydrateList(res?.syncedExpired),
    lastSyncAt: res?.lastSyncAt,
    durationMs: res?.durationMs,
  };
}

export interface TransferFilterPreviewResponse<T = DocumentData> {
  ok: boolean;
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  capped?: boolean;
  matchedIds: string[];
  repBreakdown?: Array<{ rep: string; count: number }>;
  preview: T[];
}

export async function previewTransferFilterD1<T = DocumentData>(
  criteria: Record<string, unknown>,
  repAliasLookup?: Record<string, string[]>,
  limit = 5000,
  options?: { page?: number; pageSize?: number; tableSearch?: string }
): Promise<TransferFilterPreviewResponse<T>> {
  const page = options?.page ?? 1;
  const pageSize = options?.pageSize ?? 25;
  const tableSearch = options?.tableSearch ?? '';
  const res = await apiRequest<{
    ok: boolean;
    total: number;
    page?: number;
    pageSize?: number;
    totalPages?: number;
    capped?: boolean;
    matchedIds?: string[];
    repBreakdown?: Array<{ rep: string; count: number }>;
    preview?: Array<{ id: string; data: Record<string, unknown> }>;
  }>('/v1/clients/transfer-filter', {
    method: 'POST',
    body: JSON.stringify({ criteria, repAliasLookup, limit, page, pageSize, tableSearch }),
  });

  const rawPreview = Array.isArray(res?.preview) ? res.preview : [];
  const total = Number(res?.total || 0);
  const resolvedPageSize = Number(res?.pageSize || pageSize);
  return {
    ok: Boolean(res?.ok),
    total,
    page: Number(res?.page || page),
    pageSize: resolvedPageSize,
    totalPages: Number(res?.totalPages || Math.max(1, Math.ceil(total / resolvedPageSize))),
    capped: Boolean(res?.capped),
    matchedIds: Array.isArray(res?.matchedIds) ? res.matchedIds : [],
    repBreakdown: Array.isArray(res?.repBreakdown) ? res.repBreakdown : [],
    preview: rawPreview.map((item) => ({
      ...(hydrateData(item.data) as T),
      id: item.id,
    })),
  };
}

export async function executeBulkTransferD1(payload: {
  clientIds: string[];
  targets: Array<{ assignedTo: string; salesName: string; salesRep: string; count?: number }>;
  sourceLabel?: string;
}): Promise<{ ok: boolean; transferred: number }> {
  const res = await apiRequest<{ ok: boolean; transferred: number }>('/v1/clients/transfer-execute', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  clientsPageCache.clear();
  searchClientsCache.clear();
  salesHubSummaryCache.clear();
  return {
    ok: Boolean(res?.ok),
    transferred: Number(res?.transferred || 0),
  };
}

export async function blacklistClientsD1(payload: {
  clientIds: string[];
  blacklisted: boolean;
  reason?: string;
}): Promise<{ ok: boolean; updated: number; blacklisted: boolean }> {
  const res = await apiRequest<{ ok: boolean; updated: number; blacklisted: boolean }>(
    '/v1/clients/blacklist',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  clientsPageCache.clear();
  searchClientsCache.clear();
  salesHubSummaryCache.clear();
  return {
    ok: Boolean(res?.ok),
    updated: Number(res?.updated || 0),
    blacklisted: Boolean(res?.blacklisted),
  };
}

export async function syncRedgitsBlacklistD1(): Promise<{
  ok: boolean;
  backfilled: number;
  totalBlacklisted: number;
}> {
  const res = await apiRequest<{ ok: boolean; backfilled: number; totalBlacklisted: number }>(
    '/v1/clients/blacklist/sync-redgits',
    {
      method: 'POST',
      body: JSON.stringify({}),
    }
  );
  clientsPageCache.clear();
  searchClientsCache.clear();
  salesHubSummaryCache.clear();
  return {
    ok: Boolean(res?.ok),
    backfilled: Number(res?.backfilled || 0),
    totalBlacklisted: Number(res?.totalBlacklisted || 0),
  };
}

let cachedVapidPublicKey: string | null = null;

export async function fetchVapidPublicKeyD1(): Promise<string | null> {
  if (cachedVapidPublicKey) {
    return cachedVapidPublicKey;
  }
  try {
    const res = await apiRequest<{ ok: boolean; publicKey?: string }>('/v1/push/vapid-public-key', {
      method: 'GET',
    });
    const key = typeof res?.publicKey === 'string' ? res.publicKey.trim() : '';
    if (res?.ok && key) {
      cachedVapidPublicKey = key;
      return key;
    }
    return null;
  } catch {
    return null;
  }
}

export async function sendExpoPushD1(payload: {
  messages?: Array<Record<string, unknown>>;
  webPushSubscriptions?: Array<Record<string, unknown>>;
  webPushPayload?: Record<string, unknown>;
  userId?: string;
  title?: string;
  body?: string;
  data?: Record<string, unknown>;
  tag?: string;
  url?: string;
  categoryId?: string;
  channelId?: string;
  interruptionLevel?: string;
  ttl?: number;
}): Promise<{
  ok: boolean;
  sentCount: number;
  expoSentCount?: number;
  webPushSentCount?: number;
  failedCount?: number;
  ticketIds?: string[];
  errors?: Array<{ message?: string; error?: string }>;
  skipped?: boolean;
  data?: unknown[];
}> {
  const res = await apiRequest<{
    ok: boolean;
    sentCount: number;
    expoSentCount?: number;
    webPushSentCount?: number;
    failedCount?: number;
    ticketIds?: string[];
    errors?: Array<{ message?: string; error?: string }>;
    skipped?: boolean;
    data?: unknown[];
  }>('/v1/push/send', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return {
    ok: Boolean(res?.ok),
    sentCount: Number(res?.sentCount || 0),
    expoSentCount: Number(res?.expoSentCount || 0),
    webPushSentCount: Number(res?.webPushSentCount || 0),
    failedCount: Number(res?.failedCount || 0),
    ticketIds: Array.isArray(res?.ticketIds) ? res.ticketIds : [],
    errors: Array.isArray(res?.errors) ? res.errors : [],
    skipped: Boolean(res?.skipped),
    data: Array.isArray(res?.data) ? res.data : [],
  };
}

/**
 * Single-hop member profile bundle loader (/v1/clients/:id/bundle) with deduplication & 45s LRU cache.
 */
export async function fetchClientBundleD1(clientId: string): Promise<ClientBundleResult | null> {
  const cleanId = String(clientId || '').trim();
  if (!cleanId) return null;

  const cached = clientBundleCache.get(cleanId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const existingPromise = clientBundleInFlight.get(cleanId);
  if (existingPromise) {
    return existingPromise;
  }

  const promise = (async (): Promise<ClientBundleResult | null> => {
    try {
      const res = await apiRequest<{
        client: { id: string; data: Record<string, unknown> } | null;
        comments: Array<{ id: string; data: Record<string, unknown> }>;
        interactions: Array<{ id: string; data: Record<string, unknown> }>;
        callCenterLogs: Array<{ id: string; data: Record<string, unknown> }>;
        source?: string;
      }>(`/v1/clients/${encodeURIComponent(cleanId)}/bundle`, { method: 'GET' });

      const bundle: ClientBundleResult = {
        client: res?.client ? { ...(hydrateData(res.client.data) as DocumentData), id: res.client.id } : null,
        comments: (res?.comments || []).map((d) => ({ ...(hydrateData(d.data) as DocumentData), id: d.id })),
        interactions: (res?.interactions || []).map((d) => ({ ...(hydrateData(d.data) as DocumentData), id: d.id })),
        callCenterLogs: (res?.callCenterLogs || []).map((d) => ({ ...(hydrateData(d.data) as DocumentData), id: d.id })),
        source: res?.source,
      };
      setBoundedCache(clientBundleCache, cleanId, {
        value: bundle,
        expiresAt: Date.now() + 45_000,
      });
      return bundle;
    } catch {
      return null;
    } finally {
      clientBundleInFlight.delete(cleanId);
    }
  })();

  clientBundleInFlight.set(cleanId, promise);
  return promise;
}

export function prefetchClientBundleD1(clientId: string): void {
  if (!clientId || !isD1AdapterActive()) return;
  const cached = clientBundleCache.get(clientId);
  if (cached && cached.expiresAt > Date.now()) return;
  void fetchClientBundleD1(clientId);
}

export interface DashboardSummaryD1 {
  activeMembers: number;
  nearlyExpiredMembers: number;
  holdMembers: number;
  expiredMembers: number;
  totalLeads: number;
  totalClients: number;
  todayCheckIns: number;
  todayRevenue: number;
  todayPaymentsCount: number;
  monthRevenue: number;
  monthPaymentsCount: number;
  today: string;
  monthPrefix: string;
  source?: string;
}

export async function fetchDashboardSummaryD1(
  params?: { today?: string; monthPrefix?: string },
  signal?: AbortSignal
): Promise<DashboardSummaryD1 | null> {
  if (!isD1AdapterActive()) return null;
  const qs = new URLSearchParams();
  if (params?.today) qs.set('today', params.today.slice(0, 10));
  if (params?.monthPrefix) qs.set('monthPrefix', params.monthPrefix.slice(0, 7));
  const key = qs.toString() || 'default';
  const cached = dashboardSummaryCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }
  try {
    const res = await apiRequest<DashboardSummaryD1>(
      `/v1/dashboard/summary${qs.toString() ? `?${qs.toString()}` : ''}`,
      { method: 'GET', signal }
    );
    if (res) {
      setBoundedCache(dashboardSummaryCache, key, {
        value: res,
        expiresAt: Date.now() + 30_000,
      });
    }
    return res ?? null;
  } catch {
    return null;
  }
}

export interface SalesHubSummaryD1 {
  bucketCounts: {
    fresh: number;
    walkin: number;
    rotated: number;
    assigned_by_manager: number;
    following: number;
    no_answer: number;
    expired_members: number;
    out_of_selection: number;
    converted: number;
  };
  totalLeads: number;
  totalExpired: number;
  callsToday: number;
  followUpsDueToday: number;
  today: string;
  lastRedgitsSyncAt: string | null;
  lastRedgitsSyncStatus: string | null;
  lastRedgitsSyncError: string | null;
  source?: string;
}

export async function fetchSalesHubSummaryD1(
  opts?: { repId?: string; repName?: string; bypassCache?: boolean },
  signal?: AbortSignal
): Promise<SalesHubSummaryD1 | null> {
  if (!isD1AdapterActive()) return null;
  const qs = new URLSearchParams();
  if (opts?.repId) qs.set('repId', opts.repId);
  if (opts?.repName) qs.set('repName', opts.repName);
  const key = qs.toString() || 'all';
  if (!opts?.bypassCache) {
    const cached = salesHubSummaryCache.get(key);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }
  }
  try {
    const res = await apiRequest<SalesHubSummaryD1>(
      `/v1/sales/hub-summary${qs.toString() ? `?${qs.toString()}` : ''}`,
      { method: 'GET', signal }
    );
    if (res) {
      setBoundedCache(salesHubSummaryCache, key, {
        value: res,
        expiresAt: Date.now() + 30_000,
      });
    }
    return res ?? null;
  } catch {
    return null;
  }
}

export interface PaymentsPageD1Response<T = DocumentData> {
  docs: Array<T & { id: string }>;
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  totalCollected: number;
  source?: string;
}

export async function fetchPaymentsPageD1<T = DocumentData>(
  options: {
    page?: number;
    pageSize?: number;
    dateFrom?: string;
    dateTo?: string;
    q?: string;
    branch?: string;
    clientId?: string;
    method?: string;
    status?: string;
    salesRep?: string;
    duplicatesMode?: 'exclude' | 'only' | 'all';
  } = {},
  signal?: AbortSignal
): Promise<PaymentsPageD1Response<T> | null> {
  if (!isD1AdapterActive()) return null;
  const page = Math.max(1, options.page || 1);
  const pageSize = Math.min(100, Math.max(5, options.pageSize || 25));
  const qs = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
  });
  if (options.dateFrom) qs.set('dateFrom', options.dateFrom.slice(0, 10));
  if (options.dateTo) qs.set('dateTo', options.dateTo.slice(0, 10));
  if (options.q?.trim()) qs.set('q', options.q.trim());
  if (options.branch && options.branch !== 'all' && options.branch !== 'All') qs.set('branch', options.branch);
  if (options.clientId) qs.set('clientId', options.clientId);
  if (options.method && options.method !== 'all' && options.method !== 'All') qs.set('method', options.method);
  if (options.status && options.status !== 'all' && options.status !== 'All') qs.set('status', options.status);
  if (options.salesRep && options.salesRep !== 'all' && options.salesRep !== 'All') qs.set('salesRep', options.salesRep);
  if (options.duplicatesMode) qs.set('duplicatesMode', options.duplicatesMode);

  const cacheKey = qs.toString();
  const cached = paymentsPageCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value as PaymentsPageD1Response<T>;
  }

  try {
    const res = await apiRequest<{
      docs: Array<{ id: string; data: Record<string, unknown>; createdAt?: number; updatedAt?: number }>;
      page: number;
      pageSize: number;
      total: number;
      totalPages: number;
      totalCollected: number;
      source?: string;
    }>(`/v1/payments/page?${cacheKey}`, { method: 'GET', signal });

    const rawDocs = Array.isArray(res?.docs) ? res.docs : [];
    const formatted: PaymentsPageD1Response<T> = {
      docs: rawDocs.map((item) => ({
        ...(hydrateData(item.data) as T),
        id: item.id,
      })),
      page: res?.page ?? page,
      pageSize: res?.pageSize ?? pageSize,
      total: res?.total ?? rawDocs.length,
      totalPages: res?.totalPages ?? 1,
      totalCollected: Number(res?.totalCollected ?? 0),
      source: res?.source,
    };
    setBoundedCache(paymentsPageCache, cacheKey, {
      value: formatted,
      expiresAt: Date.now() + 30_000,
    });
    return formatted;
  } catch {
    return null;
  }
}

export interface MemberBootstrapD1Response {
  primaryClient: (DocumentData & { id: string }) | null;
  linkedClients: Array<DocumentData & { id: string }>;
  attendances: Array<DocumentData & { id: string }>;
  source?: string;
}

const MEMBER_BOOTSTRAP_STORAGE_PREFIX = 'inzan_member_bootstrap_v1:';

export function readCachedMemberBootstrap(uid?: string): MemberBootstrapD1Response | null {
  if (!uid || typeof window === 'undefined') return null;
  const mem = memberBootstrapCache.get(uid);
  if (mem && mem.expiresAt > Date.now()) {
    return mem.value;
  }
  try {
    const raw = window.localStorage.getItem(`${MEMBER_BOOTSTRAP_STORAGE_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: number; payload?: MemberBootstrapD1Response };
    if (!parsed?.payload || !parsed.savedAt || Date.now() - parsed.savedAt > 24 * 60 * 60 * 1000) {
      return null;
    }
    return parsed.payload;
  } catch {
    return null;
  }
}

export async function fetchMemberBootstrapD1(
  uid?: string,
  signal?: AbortSignal
): Promise<MemberBootstrapD1Response | null> {
  if (!isD1AdapterActive()) return null;
  const key = uid || '__self__';
  const mem = memberBootstrapCache.get(key);
  if (mem && mem.expiresAt > Date.now()) {
    return mem.value;
  }
  try {
    const res = await apiRequest<{
      primaryClient: { id: string; data: Record<string, unknown> } | null;
      linkedClients: Array<{ id: string; data: Record<string, unknown> }>;
      attendances: Array<{ id: string; data: Record<string, unknown> }>;
      source?: string;
    }>('/v1/member/bootstrap', { method: 'GET', signal });

    const payload: MemberBootstrapD1Response = {
      primaryClient: res?.primaryClient
        ? { ...(hydrateData(res.primaryClient.data) as DocumentData), id: res.primaryClient.id }
        : null,
      linkedClients: (res?.linkedClients || []).map((item) => ({
        ...(hydrateData(item.data) as DocumentData),
        id: item.id,
      })),
      attendances: (res?.attendances || []).map((item) => ({
        ...(hydrateData(item.data) as DocumentData),
        id: item.id,
      })),
      source: res?.source,
    };

    setBoundedCache(memberBootstrapCache, key, {
      value: payload,
      expiresAt: Date.now() + 30_000,
    });
    if (uid && payload.primaryClient && typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(
          `${MEMBER_BOOTSTRAP_STORAGE_PREFIX}${uid}`,
          JSON.stringify({
            savedAt: Date.now(),
            payload: {
              primaryClient: payload.primaryClient,
              linkedClients: payload.linkedClients,
              attendances: [],
              source: 'cache',
            },
          })
        );
      } catch {}
    }
    return payload;
  } catch {
    return null;
  }
}

export interface DebtorsPageD1Response<T = DocumentData> {
  docs: Array<
    T & {
      id: string;
      clientMeta?: { name?: string; phone?: string; memberId?: string; branch?: string };
    }
  >;
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  totalOutstanding: number;
  source?: string;
}

export async function fetchDebtorsPageD1<T = DocumentData>(
  options: {
    page?: number;
    pageSize?: number;
    branch?: string;
    dateFrom?: string;
    dateTo?: string;
    q?: string;
  } = {},
  signal?: AbortSignal
): Promise<DebtorsPageD1Response<T> | null> {
  if (!isD1AdapterActive()) return null;
  const page = Math.max(1, options.page || 1);
  const pageSize = Math.min(100, Math.max(10, options.pageSize || 50));
  const qs = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (options.branch && options.branch.toUpperCase() !== 'ALL') qs.set('branch', options.branch);
  if (options.dateFrom) qs.set('dateFrom', options.dateFrom.slice(0, 10));
  if (options.dateTo) qs.set('dateTo', options.dateTo.slice(0, 10));
  if (options.q?.trim()) qs.set('q', options.q.trim());

  const cacheKey = qs.toString();
  const cached = debtorsPageCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value as DebtorsPageD1Response<T>;
  }

  try {
    const res = await apiRequest<{
      docs: Array<{
        id: string;
        data: Record<string, unknown>;
        clientMeta?: { name?: string; phone?: string; memberId?: string; branch?: string };
      }>;
      page: number;
      pageSize: number;
      total: number;
      totalPages: number;
      totalOutstanding: number;
      source?: string;
    }>(`/v1/debtors/page?${cacheKey}`, { method: 'GET', signal });

    const rawDocs = Array.isArray(res?.docs) ? res.docs : [];
    const formatted: DebtorsPageD1Response<T> = {
      docs: rawDocs.map((item) => ({
        ...(hydrateData(item.data) as T),
        id: item.id,
        clientMeta: item.clientMeta,
      })),
      page: res?.page ?? page,
      pageSize: res?.pageSize ?? pageSize,
      total: Number(res?.total ?? rawDocs.length),
      totalPages: Number(res?.totalPages ?? 1),
      totalOutstanding: Number(res?.totalOutstanding ?? 0),
      source: res?.source,
    };
    setBoundedCache(debtorsPageCache, cacheKey, {
      value: formatted,
      expiresAt: Date.now() + 30_000,
    });
    return formatted;
  } catch {
    return null;
  }
}

export interface ReportsSummaryD1 {
  dateFrom: string;
  dateTo: string;
  allTime: boolean;
  clientStats: {
    active: number;
    nearlyExpired: number;
    hold: number;
    expired: number;
    leads: number;
    total: number;
  };
  revenueSummary: {
    totalCollected: number;
    totalTransactions: number;
    avgTicket: number;
  };
  revenueByMonth: Array<{ month: string; revenue: number; count: number }>;
  revenueByBranch: Array<{ branch: string; revenue: number; count: number }>;
  revenueByMethod: Array<{ method: string; revenue: number; count: number }>;
  revenueByCategory: Array<{ category: string; revenue: number; count: number }>;
  topSalesReps: Array<{ salesRep: string; revenue: number; count: number }>;
  attendanceSummary: {
    totalCheckIns: number;
    uniqueMembers: number;
    byDay: Array<{ date: string; count: number }>;
  };
  source?: string;
}

export async function fetchReportsSummaryD1(
  options: { dateFrom?: string; dateTo?: string; branch?: string; allTime?: boolean } = {},
  signal?: AbortSignal
): Promise<ReportsSummaryD1 | null> {
  if (!isD1AdapterActive()) return null;
  const qs = new URLSearchParams();
  if (options.allTime) qs.set('allTime', '1');
  if (options.dateFrom) qs.set('dateFrom', options.dateFrom.slice(0, 10));
  if (options.dateTo) qs.set('dateTo', options.dateTo.slice(0, 10));
  if (options.branch && options.branch.toLowerCase() !== 'all') qs.set('branch', options.branch);

  const key = qs.toString() || 'default';
  const cached = reportsSummaryCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  try {
    const res = await apiRequest<ReportsSummaryD1>(
      `/v1/reports/summary${qs.toString() ? `?${qs.toString()}` : ''}`,
      { method: 'GET', signal }
    );
    if (res) {
      setBoundedCache(reportsSummaryCache, key, {
        value: res,
        expiresAt: Date.now() + 45_000,
      });
    }
    return res ?? null;
  } catch {
    return null;
  }
}

export interface CheckinLookupD1Response<T = DocumentData> {
  client: (T & { id: string }) | null;
  checkedInToday: boolean;
  todayCheckIns: Array<DocumentData & { id: string }>;
  unpaidDebtCount: number;
  unpaidDebtTotal: number;
  source?: string;
}

export async function lookupCheckinMemberD1<T = DocumentData>(
  code: string,
  signal?: AbortSignal
): Promise<CheckinLookupD1Response<T> | null> {
  const cleanCode = String(code || '').trim();
  if (!cleanCode || !isD1AdapterActive()) return null;
  const key = cleanCode.toLowerCase();
  const cached = checkinLookupCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value as CheckinLookupD1Response<T>;
  }

  try {
    const res = await apiRequest<{
      client: { id: string; data: Record<string, unknown> } | null;
      checkedInToday: boolean;
      todayCheckIns: Array<{ id: string; data: Record<string, unknown> }>;
      unpaidDebtCount: number;
      unpaidDebtTotal: number;
      source?: string;
    }>(`/v1/attendance/checkin-lookup?code=${encodeURIComponent(cleanCode)}`, {
      method: 'GET',
      signal,
    });

    const formatted: CheckinLookupD1Response<T> = {
      client: res?.client ? { ...(hydrateData(res.client.data) as T), id: res.client.id } : null,
      checkedInToday: Boolean(res?.checkedInToday),
      todayCheckIns: (res?.todayCheckIns || []).map((item) => ({
        ...(hydrateData(item.data) as DocumentData),
        id: item.id,
      })),
      unpaidDebtCount: Number(res?.unpaidDebtCount ?? 0),
      unpaidDebtTotal: Number(res?.unpaidDebtTotal ?? 0),
      source: res?.source,
    };
    setBoundedCache(checkinLookupCache, key, {
      value: formatted,
      expiresAt: Date.now() + 5_000,
    });
    return formatted;
  } catch {
    return null;
  }
}

export interface GuestReportDbTotals {
  totalAccounts: number;
  activeCount: number;
  expiredCount: number;
  holdCount: number;
  leadCount: number;
}

export interface GuestConversionSummary {
  stillGuests: number;
  becameMembers: number;
  conversionPct: number;
  guestsNoCall: number;
}

export interface GuestSalespersonBreakdownRow {
  salesRep: string;
  guests: number;
  members: number;
  conversionPct: number;
}

export interface GuestLeadSourceBreakdownRow {
  comeFrom: string;
  guests: number;
  members: number;
  conversionPct: number;
}

export interface GuestNoCallRow {
  id: string;
  code: string;
  name: string;
  phone: string;
  salesName: string;
  comeFrom: string;
  source: string;
  createdAt: string;
}

export interface GuestReportRow extends GuestNoCallRow {
  lastCallText: string;
  lastCallDate: string;
  lastCallAuthor: string;
  lastCallOutcome: string;
}

export interface GuestConversionReportResponse {
  dbTotals: GuestReportDbTotals;
  summary: GuestConversionSummary;
  bySalesperson: GuestSalespersonBreakdownRow[];
  byLeadSource: GuestLeadSourceBreakdownRow[];
  noCallNewest: GuestNoCallRow[];
  rows: GuestReportRow[];
  totalMatchingGuests: number;
  page: number;
  pageSize: number;
  salesOptions: string[];
  comeFromOptions: string[];
  source?: string;
}

export interface GuestReportQueryParams {
  dateFrom?: string;
  dateTo?: string;
  salesRep?: string;
  comeFrom?: string;
  search?: string;
  onlyNoCall?: boolean;
  page?: number;
  pageSize?: number;
}

/**
 * Fetches server-side global CRM totals and RedGITS Guest Conversion Report metrics
 * across all 32,274+ accounts from the Cloudflare D1 Worker (/v1/reports/guests).
 */
export async function fetchGuestConversionReportD1(
  params: GuestReportQueryParams = {},
  signal?: AbortSignal
): Promise<GuestConversionReportResponse> {
  const qs = new URLSearchParams();
  if (params.dateFrom) qs.set('dateFrom', params.dateFrom.slice(0, 10));
  if (params.dateTo) qs.set('dateTo', params.dateTo.slice(0, 10));
  if (params.salesRep && params.salesRep !== 'all') qs.set('salesRep', params.salesRep);
  if (params.comeFrom && params.comeFrom !== 'all') qs.set('comeFrom', params.comeFrom);
  if (params.search?.trim()) qs.set('search', params.search.trim());
  if (params.onlyNoCall) qs.set('onlyNoCall', '1');
  if (params.page && params.page > 1) qs.set('page', String(params.page));
  if (params.pageSize) qs.set('pageSize', String(params.pageSize));

  const queryStr = qs.toString();
  return apiRequest<GuestConversionReportResponse>(
    `/v1/reports/guests${queryStr ? `?${queryStr}` : ''}`,
    { method: 'GET', signal }
  );
}

// ─── Live Visbody-M60 / InBody Integration Helpers ───

export interface VisbodyStatusResponse {
  ok: boolean;
  configured: boolean;
  email: string | null;
  storeId: number | null;
  storeName: string | null;
  deviceCount: number | null;
  autoSyncEnabled: boolean;
  lastSyncedAt: string | null;
  lastSyncSummary: Record<string, unknown> | null;
  totalBodyRecords: number;
  totalVisbodyScans: number;
  linkedCount: number;
  unmatchedCount: number;
}

export interface VisbodySyncResponse {
  ok: boolean;
  totalVisbodyScans: number;
  storedVisbodyScans: number;
  newlySynced: number;
  updated: number;
  linkedCount: number;
  unmatchedCount: number;
  unboundQueueCount: number;
  touchedClients: number;
  fetchErrors: number;
  remainingToFetch: number;
  hasMore: boolean;
  syncedAt: string;
  triggeredBy?: string;
  syncedRecordsPreview?: Array<Record<string, unknown>>;
}

export interface VisbodyUnmatchedResponse {
  ok: boolean;
  unmatched: Array<Record<string, unknown> & {
    id: string;
    suggestedClients?: Array<{ id: string; name: string; phone: string; memberId: string; status: string }>;
  }>;
  unboundQueue: Array<{
    id: number;
    scanId: string;
    scanTime: string;
    deviceName: string;
    deviceSn: string | null;
  }>;
}

export async function fetchVisbodyStatusD1(): Promise<VisbodyStatusResponse> {
  return apiRequest<VisbodyStatusResponse>('/v1/visbody/status', { method: 'GET' });
}

export async function saveVisbodyConfigD1(payload: {
  email: string;
  password: string;
  autoSyncEnabled?: boolean;
}): Promise<{ ok: boolean; email: string; storeId: number; storeName: string; deviceCount: number; autoSyncEnabled: boolean }> {
  return apiRequest('/v1/visbody/config', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function syncVisbodyScansD1(payload?: {
  forceRefresh?: boolean;
  limit?: number;
}): Promise<VisbodySyncResponse> {
  return apiRequest<VisbodySyncResponse>('/v1/visbody/sync', {
    method: 'POST',
    body: JSON.stringify(payload || {}),
  });
}

export async function fetchVisbodyUnmatchedD1(): Promise<VisbodyUnmatchedResponse> {
  return apiRequest<VisbodyUnmatchedResponse>('/v1/visbody/unmatched', { method: 'GET' });
}

export async function linkVisbodyScanD1(payload: {
  recordId?: string;
  visbodyUserId?: number;
  visbodyStudentId?: number;
  clientId: string;
  linkAllForVisbodyUser?: boolean;
}): Promise<{ ok: boolean; linkedCount: number; clientId: string; latestInBody: Record<string, unknown> | null }> {
  return apiRequest('/v1/visbody/link', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function unlinkVisbodyScanD1(recordId: string): Promise<{ ok: boolean; recordId: string; unlinkedFrom: string | null }> {
  return apiRequest('/v1/visbody/unlink', {
    method: 'POST',
    body: JSON.stringify({ recordId }),
  });
}

export async function fetchVisbodyScanLinksD1(numericId: number): Promise<{
  ok: boolean;
  numericId: number;
  pdfUrl: string | null;
  htmlUrl: string | null;
}> {
  return apiRequest(`/v1/visbody/scan/${encodeURIComponent(String(numericId))}/links`, {
    method: 'GET',
  });
}
