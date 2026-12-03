export type WhereOp =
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

export type FilterNode =
  | {
      kind: 'where';
      field: string;
      op: WhereOp;
      value: unknown;
    }
  | {
      kind: 'or';
      filters: FilterNode[];
    }
  | {
      kind: 'and';
      filters: FilterNode[];
    };

export interface OrderByClause {
  field: string;
  dir: 'asc' | 'desc';
}

export interface CursorBound {
  values: unknown[];
  docId?: string;
  inclusive: boolean;
}

export interface SerializedQuery {
  colPath: string;
  filters?: FilterNode[];
  orderBy?: OrderByClause[];
  startBound?: CursorBound;
  endBound?: CursorBound;
  limit?: number;
  limitToLast?: number;
}

export interface StoredDoc {
  id: string;
  data: Record<string, unknown>;
  createdAt?: number;
  updatedAt?: number;
}

export interface SerializedTimestamp {
  __type: 'timestamp';
  seconds: number;
  nanoseconds: number;
}

export type FieldSentinel =
  | { __op: 'serverTimestamp' }
  | { __op: 'increment'; value: number }
  | { __op: 'arrayUnion'; elements: unknown[] }
  | { __op: 'arrayRemove'; elements: unknown[] }
  | { __op: 'deleteField' };

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function isSerializedTimestamp(value: unknown): value is SerializedTimestamp {
  if (!isPlainObject(value)) return false;
  if (value.__type === 'timestamp' && typeof value.seconds === 'number') return true;
  // Also recognize raw Firestore JSON shapes from KV backups ({ seconds, nanoseconds } or { _seconds, _nanoseconds })
  if (
    typeof value.seconds === 'number' &&
    typeof value.nanoseconds === 'number' &&
    Object.keys(value).length <= 3 &&
    !('__op' in value)
  ) {
    return true;
  }
  if (
    typeof value._seconds === 'number' &&
    typeof value._nanoseconds === 'number' &&
    Object.keys(value).length <= 3
  ) {
    return true;
  }
  return false;
}

export function timestampToMillis(value: unknown): number | null {
  if (!isPlainObject(value)) return null;
  if (typeof value.seconds === 'number') {
    const ns = typeof value.nanoseconds === 'number' ? value.nanoseconds : 0;
    return value.seconds * 1000 + ns / 1_000_000;
  }
  if (typeof value._seconds === 'number') {
    const ns = typeof value._nanoseconds === 'number' ? value._nanoseconds : 0;
    return value._seconds * 1000 + ns / 1_000_000;
  }
  return null;
}

export function isSentinel(value: unknown): value is FieldSentinel {
  return isPlainObject(value) && typeof value.__op === 'string';
}

export function getFieldValue(doc: { id: string; data: Record<string, unknown> }, field: string): unknown {
  if (field === '__name__') return doc.id;
  if (!field.includes('.')) {
    return doc.data[field];
  }
  const parts = field.split('.');
  let current: unknown = doc.data;
  for (const part of parts) {
    if (current === null || current === undefined || typeof current !== 'object') {
      return undefined;
    }
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

function stableStringify(value: unknown): string {
  if (isSerializedTimestamp(value)) {
    return `__ts:${timestampToMillis(value)}`;
  }
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  const keys = Object.keys(value as Record<string, unknown>).sort();
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${stableStringify((value as Record<string, unknown>)[k])}`)
    .join(',')}}`;
}

export function valuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return a === b;
  if (a === null || b === null) return a === b;

  const tsA = timestampToMillis(a);
  const tsB = timestampToMillis(b);
  if (tsA !== null && tsB !== null) {
    return tsA === tsB;
  }

  if (typeof a === 'number' && typeof b === 'number') {
    return Number.isNaN(a) && Number.isNaN(b) ? true : a === b;
  }

  if (typeof a === 'object' && typeof b === 'object') {
    return stableStringify(a) === stableStringify(b);
  }

  return false;
}

function getTypeRank(v: unknown): number {
  if (v === undefined) return 0;
  if (v === null) return 1;
  if (typeof v === 'boolean') return 2;
  if (typeof v === 'number') return 3;
  if (isSerializedTimestamp(v)) return 4;
  if (typeof v === 'string') return 5;
  if (Array.isArray(v)) return 6;
  if (typeof v === 'object') return 7;
  return 8;
}

/**
 * Firestore-compatible total ordering across scalar/timestamp/string/array/map values.
 * Returns -1 if a < b, 0 if equal, 1 if a > b.
 */
export function compareValues(a: unknown, b: unknown): number {
  // Handle ISO date strings compared against Timestamp objects if mixed data exists
  const tsA = timestampToMillis(a);
  const tsB = timestampToMillis(b);
  if (tsA !== null && tsB !== null) {
    return tsA < tsB ? -1 : tsA > tsB ? 1 : 0;
  }

  const rankA = getTypeRank(a);
  const rankB = getTypeRank(b);
  if (rankA !== rankB) {
    return rankA < rankB ? -1 : 1;
  }

  if (rankA <= 1) return 0; // undefined or null
  if (rankA === 2) {
    return a === b ? 0 : a ? 1 : -1;
  }
  if (rankA === 3) {
    const na = a as number;
    const nb = b as number;
    if (Number.isNaN(na) && Number.isNaN(nb)) return 0;
    if (Number.isNaN(na)) return -1;
    if (Number.isNaN(nb)) return 1;
    return na < nb ? -1 : na > nb ? 1 : 0;
  }
  if (rankA === 5) {
    const sa = a as string;
    const sb = b as string;
    return sa < sb ? -1 : sa > sb ? 1 : 0;
  }
  if (rankA === 6) {
    const arrA = a as unknown[];
    const arrB = b as unknown[];
    const len = Math.min(arrA.length, arrB.length);
    for (let i = 0; i < len; i++) {
      const cmp = compareValues(arrA[i], arrB[i]);
      if (cmp !== 0) return cmp;
    }
    return arrA.length < arrB.length ? -1 : arrA.length > arrB.length ? 1 : 0;
  }

  // Plain object comparison by sorted keys
  const objA = a as Record<string, unknown>;
  const objB = b as Record<string, unknown>;
  const keysA = Object.keys(objA).sort();
  const keysB = Object.keys(objB).sort();
  const len = Math.min(keysA.length, keysB.length);
  for (let i = 0; i < len; i++) {
    if (keysA[i] !== keysB[i]) {
      return keysA[i] < keysB[i] ? -1 : 1;
    }
    const cmp = compareValues(objA[keysA[i]], objB[keysB[i]]);
    if (cmp !== 0) return cmp;
  }
  return keysA.length < keysB.length ? -1 : keysA.length > keysB.length ? 1 : 0;
}

export function matchesFilter(doc: StoredDoc, filter: FilterNode): boolean {
  if (filter.kind === 'and') {
    return filter.filters.every((child) => matchesFilter(doc, child));
  }
  if (filter.kind === 'or') {
    return filter.filters.some((child) => matchesFilter(doc, child));
  }

  const fieldVal = getFieldValue(doc, filter.field);
  const target = filter.value;

  switch (filter.op) {
    case '==':
      return fieldVal !== undefined && valuesEqual(fieldVal, target);
    case '!=':
      // Firestore semantics: missing field is excluded unless comparing explicitly? Actually in Firestore `!=` requires field existence.
      return fieldVal !== undefined && !valuesEqual(fieldVal, target);
    case '<':
    case '<=':
    case '>':
    case '>=': {
      if (fieldVal === undefined || fieldVal === null) return false;
      // Only compare compatible types cleanly (number vs number, string vs string, ts vs ts, array vs array)
      const rankF = getTypeRank(fieldVal);
      const rankT = getTypeRank(target);
      if (rankF !== rankT) {
        // Allow ISO string vs Timestamp fallback if target/field mixed
        const tsF = timestampToMillis(fieldVal);
        const tsT = timestampToMillis(target);
        if (tsF === null || tsT === null) return false;
      }
      const cmp = compareValues(fieldVal, target);
      if (filter.op === '<') return cmp < 0;
      if (filter.op === '<=') return cmp <= 0;
      if (filter.op === '>') return cmp > 0;
      return cmp >= 0;
    }
    case 'in': {
      if (!Array.isArray(target) || fieldVal === undefined) return false;
      return target.some((candidate) => valuesEqual(fieldVal, candidate));
    }
    case 'not-in': {
      if (!Array.isArray(target) || fieldVal === undefined) return false;
      return !target.some((candidate) => valuesEqual(fieldVal, candidate));
    }
    case 'array-contains': {
      if (!Array.isArray(fieldVal)) return false;
      return fieldVal.some((el) => valuesEqual(el, target));
    }
    case 'array-contains-any': {
      if (!Array.isArray(fieldVal) || !Array.isArray(target)) return false;
      return fieldVal.some((el) => target.some((candidate) => valuesEqual(el, candidate)));
    }
    default:
      return false;
  }
}

function compareDocWithOrderBy(a: StoredDoc, b: StoredDoc, orderBy: OrderByClause[]): number {
  for (const clause of orderBy) {
    const valA = getFieldValue(a, clause.field);
    const valB = getFieldValue(b, clause.field);

    // Put missing (undefined) last regardless of direction so incomplete legacy docs don't jump to top
    if (valA === undefined && valB === undefined) continue;
    if (valA === undefined) return 1;
    if (valB === undefined) return -1;

    const cmp = compareValues(valA, valB);
    if (cmp !== 0) {
      return clause.dir === 'desc' ? -cmp : cmp;
    }
  }
  // Tie-break deterministically by __name__
  const lastDir = orderBy.length > 0 ? orderBy[orderBy.length - 1].dir : 'asc';
  const idCmp = a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  return lastDir === 'desc' ? -idCmp : idCmp;
}

function compareDocWithCursor(
  doc: StoredDoc,
  bound: CursorBound,
  orderBy: OrderByClause[]
): number | null {
  const len = Math.min(bound.values.length, orderBy.length);
  for (let i = 0; i < len; i++) {
    const clause = orderBy[i];
    const docVal = getFieldValue(doc, clause.field);
    if (docVal === undefined) {
      // Documents lacking an orderBy field cannot satisfy range cursors
      return null;
    }
    const cmp = compareValues(docVal, bound.values[i]);
    if (cmp !== 0) {
      return clause.dir === 'desc' ? -cmp : cmp;
    }
  }

  if (bound.docId !== undefined) {
    const lastDir = orderBy.length > 0 ? orderBy[orderBy.length - 1].dir : 'asc';
    const idCmp = doc.id < bound.docId ? -1 : doc.id > bound.docId ? 1 : 0;
    return lastDir === 'desc' ? -idCmp : idCmp;
  }

  return 0;
}

export function executeQueryInMemory(docs: StoredDoc[], query: SerializedQuery): StoredDoc[] {
  const filters = query.filters ?? [];
  let result =
    filters.length > 0
      ? docs.filter((doc) => filters.every((f) => matchesFilter(doc, f)))
      : docs.slice();

  const orderBy = query.orderBy ?? [];

  if (orderBy.length > 0) {
    result.sort((a, b) => compareDocWithOrderBy(a, b, orderBy));
  } else {
    result.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  const effectiveOrder: OrderByClause[] =
    orderBy.length > 0 ? orderBy : [{ field: '__name__', dir: 'asc' }];

  if (query.startBound) {
    const sb = query.startBound;
    result = result.filter((doc) => {
      const cmp = compareDocWithCursor(doc, sb, effectiveOrder);
      if (cmp === null) return false;
      return sb.inclusive ? cmp >= 0 : cmp > 0;
    });
  }

  if (query.endBound) {
    const eb = query.endBound;
    result = result.filter((doc) => {
      const cmp = compareDocWithCursor(doc, eb, effectiveOrder);
      if (cmp === null) return false;
      return eb.inclusive ? cmp <= 0 : cmp < 0;
    });
  }

  if (typeof query.limit === 'number' && query.limit >= 0) {
    result = result.slice(0, query.limit);
  } else if (typeof query.limitToLast === 'number' && query.limitToLast >= 0) {
    result = query.limitToLast === 0 ? [] : result.slice(-query.limitToLast);
  }

  return result;
}

function nowTimestamp(nowMs: number): SerializedTimestamp {
  const seconds = Math.floor(nowMs / 1000);
  const nanoseconds = Math.max(0, Math.floor((nowMs % 1000) * 1_000_000));
  return { __type: 'timestamp', seconds, nanoseconds };
}

function resolveSentinel(sentinel: FieldSentinel, currentVal: unknown, nowMs: number): unknown {
  switch (sentinel.__op) {
    case 'serverTimestamp':
      return nowTimestamp(nowMs);
    case 'increment': {
      const base = typeof currentVal === 'number' && Number.isFinite(currentVal) ? currentVal : 0;
      return base + sentinel.value;
    }
    case 'arrayUnion': {
      const existing = Array.isArray(currentVal) ? currentVal.slice() : [];
      for (const el of sentinel.elements) {
        const resolved = resolveValueRecursive(el, undefined, nowMs);
        if (!existing.some((item) => valuesEqual(item, resolved))) {
          existing.push(resolved);
        }
      }
      return existing;
    }
    case 'arrayRemove': {
      if (!Array.isArray(currentVal)) return [];
      const toRemove = sentinel.elements.map((el) => resolveValueRecursive(el, undefined, nowMs));
      return currentVal.filter((item) => !toRemove.some((rem) => valuesEqual(item, rem)));
    }
    case 'deleteField':
      return DELETE_MARKER;
  }
}

const DELETE_MARKER = Symbol('deleteField');

function resolveValueRecursive(
  value: unknown,
  currentVal: unknown,
  nowMs: number,
  mergeObjects = false
): unknown {
  if (isSentinel(value)) {
    return resolveSentinel(value, currentVal, nowMs);
  }
  if (Array.isArray(value)) {
    return value
      .map((item) => resolveValueRecursive(item, undefined, nowMs, false))
      .filter((item) => item !== DELETE_MARKER);
  }
  if (isPlainObject(value) && !isSerializedTimestamp(value)) {
    const base: Record<string, unknown> =
      mergeObjects && isPlainObject(currentVal) && !isSerializedTimestamp(currentVal)
        ? { ...currentVal }
        : {};
    for (const [k, v] of Object.entries(value)) {
      if (v === undefined) continue;
      const resolved = resolveValueRecursive(v, base[k], nowMs, mergeObjects);
      if (resolved === DELETE_MARKER) {
        delete base[k];
      } else {
        base[k] = resolved;
      }
    }
    return base;
  }
  return value;
}

function setByDotPath(
  root: Record<string, unknown>,
  path: string,
  value: unknown,
  nowMs: number
): void {
  const parts = path.split('.');
  let current: Record<string, unknown> = root;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i];
    const next = current[key];
    if (!isPlainObject(next) || isSerializedTimestamp(next)) {
      if (isSentinel(value) && value.__op === 'deleteField') {
        return; // Nothing to delete along non-existent path
      }
      current[key] = {};
    } else {
      current[key] = { ...next };
    }
    current = current[key] as Record<string, unknown>;
  }

  const leaf = parts[parts.length - 1];
  const resolved = resolveValueRecursive(value, current[leaf], nowMs, false);
  if (resolved === DELETE_MARKER) {
    delete current[leaf];
  } else {
    current[leaf] = resolved;
  }
}

export function applyFieldOps(
  existingData: Record<string, unknown> | null,
  payload: Record<string, unknown>,
  mode: 'set' | 'merge' | 'update',
  nowMs = Date.now()
): Record<string, unknown> {
  if (mode === 'set') {
    const resolved = resolveValueRecursive(payload, {}, nowMs, false);
    return isPlainObject(resolved) ? resolved : {};
  }

  if (mode === 'merge') {
    const base = isPlainObject(existingData) ? { ...existingData } : {};
    const resolved = resolveValueRecursive(payload, base, nowMs, true);
    return isPlainObject(resolved) ? resolved : base;
  }

  // mode === 'update': handles dot-paths and shallow/nested sentinels
  const base = isPlainObject(existingData) ? structuredCloneSafe(existingData) : {};
  for (const [key, val] of Object.entries(payload)) {
    if (val === undefined) continue;
    if (key.includes('.')) {
      setByDotPath(base, key, val, nowMs);
    } else {
      const resolved = resolveValueRecursive(val, base[key], nowMs, false);
      if (resolved === DELETE_MARKER) {
        delete base[key];
      } else {
        base[key] = resolved;
      }
    }
  }
  return base;
}

function structuredCloneSafe<T>(obj: T): T {
  return JSON.parse(JSON.stringify(obj)) as T;
}
