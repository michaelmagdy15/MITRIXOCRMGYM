import assert from 'node:assert/strict';
import { FieldPath, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { createInzanD1AdminFirestore } from './d1AdminFirestore.ts';
import {
  applyFieldOps,
  executeQueryInMemory,
  type SerializedQuery,
  type StoredDoc,
} from '../../apps/inzan-db/shared/queryEngine.ts';

class MockD1Server {
  cols = new Map<string, Map<string, StoredDoc>>();
  batchCalls = 0;

  private getCol(col: string): Map<string, StoredDoc> {
    let m = this.cols.get(col);
    if (!m) {
      m = new Map();
      this.cols.set(col, m);
    }
    return m;
  }

  async handleFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    const method = (init?.method || 'GET').toUpperCase();
    const headers = new Headers(init?.headers);
    if (headers.get('X-Inzan-Admin-Key') !== 'test-admin-secret') {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 });
    }
    const jsonRes = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

    if (url.pathname === '/v1/doc') {
      if (method === 'GET') {
        const col = url.searchParams.get('col') || '';
        const id = url.searchParams.get('id') || '';
        const found = this.getCol(col).get(id);
        return found
          ? jsonRes({ exists: true, id, col, data: found.data })
          : jsonRes({ exists: false, id, col });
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
        const next = applyFieldOps(existing, body.data, body.mode || 'set');
        colMap.set(id, { id, data: next });
        return jsonRes({ ok: true, id, col: body.col, data: next });
      }
      if (method === 'PATCH') {
        const body = JSON.parse(String(init?.body || '{}')) as {
          col: string;
          id: string;
          data: Record<string, unknown>;
        };
        const colMap = this.getCol(body.col);
        const existing = colMap.get(body.id);
        if (!existing) return jsonRes({ error: 'Not found', code: 'not-found' }, 404);
        const next = applyFieldOps(existing.data, body.data, 'update');
        colMap.set(body.id, { id: body.id, data: next });
        return jsonRes({ ok: true, id: body.id, col: body.col, data: next });
      }
      if (method === 'DELETE') {
        const col = url.searchParams.get('col') || '';
        const id = url.searchParams.get('id') || '';
        this.getCol(col).delete(id);
        return jsonRes({ ok: true, id, col });
      }
    }

    if (url.pathname === '/v1/query' && method === 'POST') {
      const q = JSON.parse(String(init?.body || '{}')) as SerializedQuery;
      const docs = executeQueryInMemory(Array.from(this.getCol(q.colPath).values()), q);
      return jsonRes({ col: q.colPath, version: 1, docs });
    }

    if (url.pathname === '/v1/batch' && method === 'POST') {
      this.batchCalls += 1;
      const body = JSON.parse(String(init?.body || '{}')) as {
        ops: Array<{ type: 'set' | 'merge' | 'update' | 'delete'; col: string; id: string; data?: Record<string, unknown> }>;
      };
      assert.ok(body.ops.length <= 100, 'Batch chunk must be <= 100 ops');
      for (const op of body.ops) {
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
      return jsonRes({ ok: true, count: body.ops.length });
    }

    return jsonRes({ error: 'Not found' }, 404);
  }
}

async function runTests() {
  const srv = new MockD1Server();
  const db = createInzanD1AdminFirestore('test-admin-secret', 'https://d1.admin.local', (i, init) =>
    srv.handleFetch(i, init)
  );

  // 1. doc().set, merge, get (Admin SDK snap.exists boolean), FieldValue sentinels & Timestamp
  const joined = Timestamp.fromDate(new Date('2026-11-15T12:00:00.000Z'));
  const clientRef = db.collection('clients').doc('redgits-100');
  await clientRef.set({
    name: 'Omar Adel',
    points: 10,
    tags: ['vip'],
    memberId: 'Q100',
    joinedAt: joined,
    updatedAt: FieldValue.serverTimestamp(),
    staleField: 'remove-me',
  });

  const snap1 = await clientRef.get();
  assert.equal(snap1.exists, true);
  assert.equal(snap1.data()?.name, 'Omar Adel');
  assert.ok(snap1.data()?.joinedAt instanceof Timestamp);
  assert.equal((snap1.data()?.joinedAt as Timestamp).toMillis(), joined.toMillis());
  assert.ok(snap1.data()?.updatedAt instanceof Timestamp);

  await clientRef.update({
    points: FieldValue.increment(15),
    tags: FieldValue.arrayUnion('boxing'),
    staleField: FieldValue.delete(),
  });
  let snap2 = await clientRef.get();
  assert.equal(snap2.data()?.points, 25);
  assert.deepEqual(snap2.data()?.tags, ['vip', 'boxing']);
  assert.equal('staleField' in (snap2.data() || {}), false);

  await clientRef.update({
    tags: FieldValue.arrayRemove('vip'),
  });
  snap2 = await clientRef.get();
  assert.deepEqual(snap2.data()?.tags, ['boxing']);

  // 2. collection().add, where, FieldPath.documentId(), select, orderBy, limit
  const reqRef = await db.collection('passwordResetRequests').add({
    email: 'member@inzan.com',
    status: 'pending',
    requestedAt: '2026-12-03T10:00:00Z',
  });
  assert.ok(reqRef.id.length > 0);

  const qSnap = await db
    .collection('clients')
    .where(FieldPath.documentId(), 'in', ['redgits-100'])
    .select('name', 'memberId')
    .get();
  assert.equal(qSnap.size, 1);
  assert.equal(qSnap.docs[0]!.data().name, 'Omar Adel');
  assert.equal('tags' in qSnap.docs[0]!.data(), false);

  // 3. Batch chunking (> 100 ops -> >= 2 HTTP calls)
  const batch = db.batch();
  for (let i = 0; i < 150; i++) {
    batch.set(db.collection('attendance').doc(`att_${i}`), { idx: i, sessionDate: '2026-12-03' }, { merge: true });
  }
  await batch.commit();
  assert.equal(srv.batchCalls, 2);
  const attAll = await db.collection('attendance').where('idx', '>=', 140).orderBy('idx', 'desc').limit(5).get();
  assert.equal(attAll.size, 5);
  assert.equal(attAll.docs[0]!.data().idx, 149);

  // 4. getAll & runTransaction & delete
  const all = await db.getAll(clientRef, db.doc('clients/missing'));
  assert.equal(all.length, 2);
  assert.equal(all[0]!.exists, true);
  assert.equal(all[1]!.exists, false);

  await db.runTransaction(async (tx) => {
    const cur = await tx.get(clientRef);
    const pts = Number(cur.data()?.points || 0);
    tx.update(clientRef, { points: pts + 5 });
  });
  assert.equal((await clientRef.get()).data()?.points, 30);

  await reqRef.delete();
  assert.equal((await reqRef.get()).exists, false);

  console.log('✅ All d1AdminFirestore integration tests passed!');
}

runTests().catch((err) => {
  console.error('❌ d1AdminFirestore tests failed:', err);
  process.exit(1);
});
