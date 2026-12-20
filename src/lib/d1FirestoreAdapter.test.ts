import assert from 'node:assert/strict';
import {
  Timestamp,
  addDoc,
  arrayRemove,
  arrayUnion,
  collection,
  configureD1Adapter,
  deleteDoc,
  deleteField,
  doc,
  documentId,
  endAt,
  getDoc,
  getDocs,
  getLastD1Bookmark,
  increment,
  initializeFirestore,
  limit,
  onSnapshot,
  or,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  startAt,
  updateDoc,
  where,
  writeBatch,
} from './d1FirestoreAdapter.ts';
import {
  applyFieldOps,
  executeQueryInMemory,
  type SerializedQuery,
  type StoredDoc,
} from '../../apps/inzan-db/shared/queryEngine.ts';

// ---------------------------------------------------------------------------
// In-Memory Mock Server powered by apps/inzan-db/shared/queryEngine
// ---------------------------------------------------------------------------

class MockD1Backend {
  docs = new Map<string, Map<string, StoredDoc>>();
  versions = new Map<string, number>();
  transient503Count = 0;
  delayNextWriteMs = 0;
  failNextWriteStatus: number | null = null;
  bookmarkSeq = 0;
  receivedRequestHeaders: Array<Record<string, string>> = [];
  lastQueryPayloads: Array<Record<string, unknown>> = [];

  private getCol(colPath: string): Map<string, StoredDoc> {
    let m = this.docs.get(colPath);
    if (!m) {
      m = new Map();
      this.docs.set(colPath, m);
    }
    return m;
  }

  bumpVersion(colPath: string): number {
    const next = (this.versions.get(colPath) ?? 0) + 1;
    this.versions.set(colPath, next);
    return next;
  }

  async handleFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    const method = (init?.method || 'GET').toUpperCase();
    const hdrObj: Record<string, string> = {};
    if (init?.headers && typeof init.headers === 'object') {
      for (const [k, v] of Object.entries(init.headers as Record<string, string>)) {
        hdrObj[k] = String(v);
      }
    }
    this.receivedRequestHeaders.push(hdrObj);

    const jsonRes = (body: unknown, status = 200) => {
      this.bookmarkSeq += 1;
      return new Response(JSON.stringify(body), {
        status,
        headers: {
          'Content-Type': 'application/json',
          'X-D1-Bookmark': `bk_${this.bookmarkSeq}`,
        },
      });
    };

    const isMutation =
      (url.pathname === '/v1/doc' && (method === 'POST' || method === 'PATCH' || method === 'DELETE')) ||
      (url.pathname === '/v1/batch' && method === 'POST');
    if (isMutation && this.delayNextWriteMs > 0) {
      const waitMs = this.delayNextWriteMs;
      this.delayNextWriteMs = 0;
      await new Promise((r) => setTimeout(r, waitMs));
    }
    if (isMutation && this.failNextWriteStatus !== null) {
      const failStatus = this.failNextWriteStatus;
      this.failNextWriteStatus = null;
      return jsonRes({ error: `Simulated server reject (${failStatus})`, code: 'permission-denied' }, failStatus);
    }

    if (this.transient503Count > 0 && (method === 'GET' || url.pathname === '/v1/query')) {
      this.transient503Count -= 1;
      return jsonRes({ error: 'Temporary Edge 503' }, 503);
    }

    if (url.pathname === '/v1/sync-versions' && method === 'GET') {
      const cols = (url.searchParams.get('cols') || '').split(',').filter(Boolean);
      const versions: Record<string, number> = {};
      for (const c of cols) {
        versions[c] = this.versions.get(c) ?? 0;
      }
      return jsonRes({ versions, ts: Date.now() });
    }

    if (url.pathname === '/v1/doc') {
      if (method === 'GET') {
        const col = url.searchParams.get('col') || '';
        const id = url.searchParams.get('id') || '';
        const found = this.getCol(col).get(id);
        if (!found) return jsonRes({ exists: false, id, col });
        return jsonRes({ exists: true, id, col, data: found.data });
      }
      if (method === 'POST') {
        const body = JSON.parse(String(init?.body || '{}')) as {
          col: string;
          id?: string;
          data: Record<string, unknown>;
          mode?: 'set' | 'merge';
        };
        const id = body.id || `auto_${Math.random().toString(36).slice(2, 10)}`;
        const colMap = this.getCol(body.col);
        const existing = body.mode === 'merge' ? colMap.get(id)?.data ?? null : null;
        const nextData = applyFieldOps(existing, body.data, body.mode || 'set');
        colMap.set(id, { id, data: nextData, updatedAt: Date.now() });
        this.bumpVersion(body.col);
        return jsonRes({ ok: true, id, col: body.col, data: nextData });
      }
      if (method === 'PATCH') {
        const body = JSON.parse(String(init?.body || '{}')) as {
          col: string;
          id: string;
          data: Record<string, unknown>;
        };
        const colMap = this.getCol(body.col);
        const existing = colMap.get(body.id);
        if (!existing) {
          return jsonRes({ error: 'Not found', code: 'not-found' }, 404);
        }
        const nextData = applyFieldOps(existing.data, body.data, 'update');
        colMap.set(body.id, { id: body.id, data: nextData, updatedAt: Date.now() });
        this.bumpVersion(body.col);
        return jsonRes({ ok: true, id: body.id, col: body.col, data: nextData });
      }
      if (method === 'DELETE') {
        const col = url.searchParams.get('col') || '';
        const id = url.searchParams.get('id') || '';
        this.getCol(col).delete(id);
        this.bumpVersion(col);
        return jsonRes({ ok: true, id, col });
      }
    }

    if (url.pathname === '/v1/query' && method === 'POST') {
      const q = JSON.parse(String(init?.body || '{}')) as SerializedQuery & { sinceUpdatedAt?: number };
      this.lastQueryPayloads.push(q as unknown as Record<string, unknown>);
      const allDocs = Array.from(this.getCol(q.colPath).values());
      const docs = executeQueryInMemory(allDocs, q);
      const maxUpdatedAt = docs.reduce(
        (acc, d) => Math.max(acc, typeof d.updatedAt === 'number' ? d.updatedAt : 0),
        0
      );
      if (typeof q.sinceUpdatedAt === 'number' && q.sinceUpdatedAt > 0) {
        const deltaDocs = docs.filter((d) => (d.updatedAt ?? 0) > q.sinceUpdatedAt!);
        return jsonRes({
          col: q.colPath,
          version: this.versions.get(q.colPath) ?? 0,
          mode: 'delta',
          docs: deltaDocs,
          activeIds: docs.map((d) => d.id),
          maxUpdatedAt: Math.max(q.sinceUpdatedAt, maxUpdatedAt),
        });
      }
      return jsonRes({
        col: q.colPath,
        version: this.versions.get(q.colPath) ?? 0,
        mode: 'full',
        maxUpdatedAt,
        docs,
      });
    }

    if (url.pathname === '/v1/batch' && method === 'POST') {
      const body = JSON.parse(String(init?.body || '{}')) as {
        ops: Array<{ type: 'set' | 'merge' | 'update' | 'delete'; col: string; id: string; data?: Record<string, unknown> }>;
      };
      const touched = new Set<string>();
      for (const op of body.ops) {
        touched.add(op.col);
        const colMap = this.getCol(op.col);
        if (op.type === 'delete') {
          colMap.delete(op.id);
        } else if (op.type === 'update') {
          const existing = colMap.get(op.id);
          if (!existing) return jsonRes({ error: 'Not found', code: 'not-found' }, 404);
          colMap.set(op.id, { id: op.id, data: applyFieldOps(existing.data, op.data ?? {}, 'update') });
        } else {
          const existing = op.type === 'merge' ? colMap.get(op.id)?.data ?? null : null;
          colMap.set(op.id, { id: op.id, data: applyFieldOps(existing, op.data ?? {}, op.type) });
        }
      }
      for (const c of touched) this.bumpVersion(c);
      return jsonRes({ ok: true, count: body.ops.length });
    }

    return jsonRes({ error: 'Unknown route' }, 404);
  }
}

async function runTests() {
  const backend = new MockD1Backend();
  let fetchCalls = 0;

  configureD1Adapter({
    baseUrl: 'https://db.test.local',
    pollIntervalMs: 40,
    getToken: async () => 'mock-jwt-token',
    fetchImpl: (input, init) => {
      fetchCalls += 1;
      return backend.handleFetch(input, init);
    },
  });

  const db = initializeFirestore({ name: 'test-app' }, {}, 'ignored-db-id');

  // 1. setDoc (replace & merge), getDoc (exists & missing), Timestamp round-trip
  const ref1 = doc(db, 'clients', 'c1');
  const joinedAt = Timestamp.fromDate(new Date('2026-12-01T10:00:00.000Z'));
  await setDoc(ref1, {
    name: 'Ahmed Ali',
    age: 29,
    status: 'active',
    tags: ['vip'],
    meta: { branch: 'garden8', visits: 1 },
    joinedAt,
    updatedAt: serverTimestamp(),
  });

  const missingSnap = await getDoc(doc(db, 'clients', 'missing-id'));
  assert.equal(missingSnap.exists(), false);
  assert.equal(missingSnap.data(), undefined);

  const snap1 = await getDoc(ref1);
  assert.equal(snap1.exists(), true);
  assert.equal(snap1.data()?.name, 'Ahmed Ali');
  assert.ok(snap1.data()?.joinedAt instanceof Timestamp);
  assert.equal((snap1.data()?.joinedAt as Timestamp).toMillis(), joinedAt.toMillis());
  assert.ok(snap1.data()?.updatedAt instanceof Timestamp);

  // Merge nested field
  await setDoc(ref1, { meta: { tier: 'gold' } }, { merge: true });
  const mergedSnap = await getDoc(ref1);
  assert.deepEqual(mergedSnap.data()?.meta, { branch: 'garden8', visits: 1, tier: 'gold' });

  // 2. updateDoc with dot-paths, increment, arrayUnion, arrayRemove, deleteField + 404 on missing
  await updateDoc(ref1, {
    'meta.visits': increment(4),
    tags: arrayUnion('boxing', 'vip'),
  });
  let afterUpdate = await getDoc(ref1);
  assert.equal((afterUpdate.data()?.meta as Record<string, unknown>).visits, 5);
  assert.deepEqual(afterUpdate.data()?.tags, ['vip', 'boxing']);

  await updateDoc(ref1, {
    tags: arrayRemove('vip'),
    'meta.tier': deleteField(),
  });
  afterUpdate = await getDoc(ref1);
  assert.deepEqual(afterUpdate.data()?.tags, ['boxing']);
  assert.equal('tier' in (afterUpdate.data()?.meta as Record<string, unknown>), false);

  await assert.rejects(() => updateDoc(doc(db, 'clients', 'does-not-exist'), { a: 1 }));

  // 3. addDoc, auto-ID doc(colRef), deleteDoc, and subcollections
  const addedRef = await addDoc(collection(db, 'clients'), {
    name: 'Ahmed Samir',
    age: 35,
    status: 'frozen',
    tags: ['pt'],
  });
  assert.ok(addedRef.id.length === 20 || addedRef.id.startsWith('auto_'));

  const autoRef = doc(collection(db, 'clients'));
  assert.equal(autoRef.id.length, 20);
  await setDoc(autoRef, { name: 'Ziad Tarek', age: 21, status: 'active', tags: ['yoga'] });

  const commentRef = doc(db, 'clients', 'c1', 'comments', 'note1');
  await setDoc(commentRef, { text: 'Prefers morning sessions' });
  const subSnap = await getDocs(collection(db, 'clients', 'c1', 'comments'));
  assert.equal(subSnap.size, 1);
  assert.equal(subSnap.docs[0].data().text, 'Prefers morning sessions');

  // 4. Complex queries: where, or(), documentId(), orderBy, prefix startAt/endAt, startAfter(snap), limit
  const prefixRes = await getDocs(
    query(
      collection(db, 'clients'),
      orderBy('name', 'asc'),
      startAt('Ahmed'),
      endAt('Ahmed\uf8ff'),
      limit(10)
    )
  );
  assert.deepEqual(
    prefixRes.docs.map((d) => d.data().name),
    ['Ahmed Ali', 'Ahmed Samir']
  );

  const orRes = await getDocs(
    query(
      collection(db, 'clients'),
      or(where('status', '==', 'frozen'), where(documentId(), 'in', ['c1']))
    )
  );
  assert.equal(orRes.size, 2);

  const page1 = await getDocs(query(collection(db, 'clients'), orderBy('age', 'asc'), limit(2)));
  assert.equal(page1.size, 2);
  const page2 = await getDocs(
    query(collection(db, 'clients'), orderBy('age', 'asc'), startAfter(page1.docs[1]), limit(2))
  );
  assert.equal(page2.size, 1);
  assert.equal(page2.docs[0].data().age, 35);

  // 5. writeBatch & runTransaction & deleteDoc
  const batch = writeBatch(db);
  batch.set(doc(db, 'payments', 'p1'), { amount: 1500, status: 'paid' });
  batch.set(doc(db, 'payments', 'p2'), { amount: 2500, status: 'paid' });
  await batch.commit();

  await runTransaction(db, async (tx) => {
    const p1Snap = await tx.get(doc(db, 'payments', 'p1'));
    assert.equal(p1Snap.data()?.amount, 1500);
    tx.update(doc(db, 'payments', 'p1'), { amount: increment(500) });
  });
  const p1After = await getDoc(doc(db, 'payments', 'p1'));
  assert.equal(p1After.data()?.amount, 2000);

  await deleteDoc(doc(db, 'payments', 'p2'));
  assert.equal((await getDoc(doc(db, 'payments', 'p2'))).exists(), false);

  // 6. onSnapshot: initial emit, instant local invalidation, remote version poll, unsubscribe
  const receivedAmounts: number[] = [];
  const unsub = onSnapshot(doc(db, 'payments', 'p1'), (s) => {
    if (s.exists()) receivedAmounts.push(Number(s.data()?.amount));
  });

  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(receivedAmounts, [2000]);

  await updateDoc(doc(db, 'payments', 'p1'), { amount: 2250 });
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(receivedAmounts, [2000, 2250]);

  // Simulate remote write by another client + version bump picked up by poll
  backend.docs.get('payments')?.set('p1', { id: 'p1', data: { amount: 3000, status: 'paid' } });
  backend.bumpVersion('payments');
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(receivedAmounts, [2000, 2250, 3000]);

  unsub();

  // 7. In-flight read deduplication (2 concurrent getDoc calls -> 1 fetch call)
  const beforeDedup = fetchCalls;
  await Promise.all([getDoc(ref1), getDoc(ref1)]);
  assert.equal(fetchCalls - beforeDedup, 1);

  // 8. Incremental QuerySnapshot.docChanges() emits only changed/added/removed docs on updates
  const observedChangeBatches: Array<Array<{ type: string; id: string }>> = [];
  const unsubCol = onSnapshot(query(collection(db, 'clients'), orderBy('age', 'asc')), (snap) => {
    observedChangeBatches.push(snap.docChanges().map((c) => ({ type: c.type, id: c.doc.id })));
  });

  await new Promise((r) => setTimeout(r, 40));
  assert.ok(observedChangeBatches.length >= 1);
  assert.equal(observedChangeBatches[0].length, 3);
  assert.ok(observedChangeBatches[0].every((c) => c.type === 'added'));
  if (observedChangeBatches.length > 1) {
    // Subsequent server confirmation of identical docs emits 0 spurious docChanges
    assert.deepEqual(observedChangeBatches[1], []);
  }

  // Modify 1 doc -> next docChanges() must report ONLY that 1 modified doc
  await updateDoc(doc(db, 'clients', 'c1'), { age: 31 });
  await new Promise((r) => setTimeout(r, 40));
  const latestBatch = observedChangeBatches[observedChangeBatches.length - 1];
  assert.deepEqual(latestBatch, [{ type: 'modified', id: 'c1' }]);

  unsubCol();

  // 9. Incremental delta sync (no orderBy/limit) merges remote upserts & deletes via activeIds
  const nowBase = Date.now();
  backend.docs.set(
    'deltaCol',
    new Map([
      ['d1', { id: 'd1', data: { name: 'One', status: 'Active' }, updatedAt: nowBase }],
      ['d2', { id: 'd2', data: { name: 'Two', status: 'Active' }, updatedAt: nowBase }],
    ])
  );
  backend.bumpVersion('deltaCol');
  const deltaSnapshots: Array<string[]> = [];
  const unsubDelta = onSnapshot(query(collection(db, 'deltaCol'), where('status', '==', 'Active')), (snap) => {
    deltaSnapshots.push(snap.docs.map((d) => `${d.id}:${String(d.data().name)}`).sort());
  });
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(deltaSnapshots[deltaSnapshots.length - 1], ['d1:One', 'd2:Two']);

  // Remote adds d3 + removes d2
  backend.docs.get('deltaCol')!.set('d3', {
    id: 'd3',
    data: { name: 'Three', status: 'Active' },
    updatedAt: nowBase + 50,
  });
  backend.docs.get('deltaCol')!.delete('d2');
  backend.bumpVersion('deltaCol');
  await new Promise((r) => setTimeout(r, 100));

  assert.deepEqual(deltaSnapshots[deltaSnapshots.length - 1], ['d1:One', 'd3:Three']);
  const deltaQueryCall = backend.lastQueryPayloads.find(
    (p) => p.colPath === 'deltaCol' && typeof p.sinceUpdatedAt === 'number'
  );
  assert.ok(deltaQueryCall, 'Expected follow-up query to send sinceUpdatedAt delta watermark');
  unsubDelta();

  // 10. Idempotent read retry recovers automatically from transient 503
  backend.transient503Count = 2;
  const recoveredSnap = await getDoc(doc(db, 'clients', 'c1'));
  assert.equal(recoveredSnap.exists(), true);
  assert.equal(backend.transient503Count, 0);

  // 11. Optimistic write updates UI synchronously (< 5ms) BEFORE slow Worker responds
  const optAmounts: number[] = [];
  const unsubOpt = onSnapshot(doc(db, 'payments', 'p1'), (s) => {
    if (s.exists()) optAmounts.push(Number(s.data()?.amount));
  });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(optAmounts[optAmounts.length - 1], 3000);

  backend.delayNextWriteMs = 90;
  const slowWritePromise = updateDoc(doc(db, 'payments', 'p1'), { amount: 4444 });
  // Check within 10ms — long before the 90ms network response returns!
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(
    optAmounts[optAmounts.length - 1],
    4444,
    'Expected optimistic UI update to fire immediately before delayed fetch resolves'
  );
  await slowWritePromise;
  assert.equal((await getDoc(doc(db, 'payments', 'p1'))).data()?.amount, 4444);

  // 12. Rejected server write (403) cleanly rolls back optimistic cache + UI listener
  backend.failNextWriteStatus = 403;
  await assert.rejects(() => updateDoc(doc(db, 'payments', 'p1'), { amount: 9999 }));
  assert.equal(
    optAmounts[optAmounts.length - 1],
    4444,
    'Expected rejected optimistic write to roll back listener state cleanly to 4444'
  );
  assert.equal((await getDoc(doc(db, 'payments', 'p1'))).data()?.amount, 4444);

  // Also test rejected setDoc on non-existent document leaves no ghost cache record
  backend.failNextWriteStatus = 403;
  await assert.rejects(() => setDoc(doc(db, 'payments', 'ghost_doc'), { amount: 111 }));
  assert.equal((await getDoc(doc(db, 'payments', 'ghost_doc'))).exists(), false);
  unsubOpt();

  // 13. D1 Read-Replica session bookmark (X-D1-Bookmark) captured and propagated
  const bk = getLastD1Bookmark();
  assert.ok(bk && bk.startsWith('bk_'), `Expected X-D1-Bookmark captured, got ${bk}`);
  const lastHeaders = backend.receivedRequestHeaders[backend.receivedRequestHeaders.length - 1] || {};
  assert.ok(
    lastHeaders['X-D1-Bookmark']?.startsWith('bk_'),
    'Expected follow-up Worker request to send X-D1-Bookmark header'
  );

  console.log('✅ All d1FirestoreAdapter integration tests passed!');
}

runTests().catch((err) => {
  console.error('❌ d1FirestoreAdapter tests failed:', err);
  process.exit(1);
});
