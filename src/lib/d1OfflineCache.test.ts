import assert from 'node:assert/strict';
import {
  getOutboxCount,
  isRetryableOfflineError,
  queryCachedDocs,
  resetOfflineCacheForTests,
} from './d1OfflineCache';
import {
  collection,
  configureD1Adapter,
  doc,
  flushOfflineOutbox,
  getDoc,
  getDocs,
  initializeFirestore,
  limit,
  orderBy,
  query,
  setDoc,
  where,
  writeBatch,
} from './d1FirestoreAdapter';

async function runTests() {
  await resetOfflineCacheForTests();

  // 1. Error classification: never mask 400/401/403/404, always retry network/5xx
  assert.equal(isRetryableOfflineError(Object.assign(new Error('Unauthorized'), { status: 401 })), false);
  assert.equal(isRetryableOfflineError(Object.assign(new Error('Forbidden'), { status: 403 })), false);
  assert.equal(isRetryableOfflineError(Object.assign(new Error('Missing'), { status: 404 })), false);
  assert.equal(isRetryableOfflineError(Object.assign(new Error('Bad Request'), { status: 400 })), false);
  assert.equal(isRetryableOfflineError(Object.assign(new Error('Service Unavailable'), { status: 503 })), true);
  assert.equal(isRetryableOfflineError(new TypeError('Failed to fetch')), true);

  const db = initializeFirestore({});
  let online = true;
  let forceHttpStatus: number | null = null;
  const serverWrites: Array<{ path: string; method: string; body: string }> = [];

  configureD1Adapter({
    baseUrl: 'https://db.inzanathletics.com',
    pollIntervalMs: 0,
    getToken: async () => 'test-token',
    fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (forceHttpStatus !== null) {
        return new Response(JSON.stringify({ error: `HTTP ${forceHttpStatus}` }), {
          status: forceHttpStatus,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (!online) {
        throw new TypeError('Failed to fetch');
      }

      if (url.includes('/v1/doc') && (!init?.method || init.method === 'GET')) {
        return new Response(
          JSON.stringify({
            exists: true,
            id: 'mem-1',
            col: 'clients',
            data: { name: 'Omar Adel', branch: 'Garden 8', status: 'active' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/v1/query')) {
        return new Response(
          JSON.stringify({
            col: 'clients',
            version: 5,
            docs: [
              { id: 'mem-1', data: { name: 'Omar Adel', status: 'active', score: 90 } },
              { id: 'mem-2', data: { name: 'Sara', status: 'expired', score: 50 } },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      serverWrites.push({
        path: new URL(url).pathname,
        method: init?.method || 'POST',
        body: String(init?.body || ''),
      });
      return new Response(JSON.stringify({ ok: true, id: 'mem-1' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch,
  });

  // 2. Online reads hydrate cache; offline reads fall back to cache with fromCache=true
  const snapOnline = await getDoc(doc(db, 'clients', 'mem-1'));
  assert.equal(snapOnline.exists(), true);
  assert.equal(snapOnline.metadata.fromCache, false);
  assert.equal(snapOnline.data()?.name, 'Omar Adel');

  const qOnline = await getDocs(
    query(collection(db, 'clients'), where('status', '==', 'active'), orderBy('score', 'desc'), limit(5))
  );
  assert.equal(qOnline.size, 2);

  online = false;
  const snapOffline = await getDoc(doc(db, 'clients', 'mem-1'));
  assert.equal(snapOffline.exists(), true);
  assert.equal(snapOffline.metadata.fromCache, true);
  assert.equal(snapOffline.data()?.name, 'Omar Adel');

  const cachedQuery = await queryCachedDocs({
    colPath: 'clients',
    filters: [{ kind: 'where', field: 'status', op: '==', value: 'active' }],
    orderBy: [{ field: 'score', dir: 'desc' }],
    limit: 5,
  });
  assert.equal(cachedQuery.hit, true);
  assert.equal(cachedQuery.docs.length, 1);
  assert.equal(cachedQuery.docs[0].id, 'mem-1');

  // 3. 403 error must throw and must NOT enter outbox
  online = true;
  forceHttpStatus = 403;
  await assert.rejects(
    () => setDoc(doc(db, 'clients', 'mem-1'), { name: 'Blocked' }),
    /HTTP 403/
  );
  assert.equal(await getOutboxCount(), 0);
  forceHttpStatus = null;

  // 4. Offline writes update cache immediately, enqueue FIFO outbox, and replay on recovery
  online = false;
  await setDoc(doc(db, 'clients', 'mem-3'), { name: 'Offline Checkin', status: 'active' });
  const batch = writeBatch(db);
  batch.set(doc(db, 'attendance', 'att-1'), { clientId: 'mem-3', branch: 'Garden 8' });
  await batch.commit();

  assert.equal(await getOutboxCount(), 2);
  const optimistic = await getDoc(doc(db, 'clients', 'mem-3'));
  assert.equal(optimistic.exists(), true);
  assert.equal(optimistic.metadata.fromCache, true);
  assert.equal(optimistic.data()?.name, 'Offline Checkin');

  // Recover network & flush outbox
  online = true;
  const flushedCount = await flushOfflineOutbox();
  assert.equal(flushedCount, 2);
  assert.equal(await getOutboxCount(), 0);
  assert.equal(serverWrites.length, 2);
  assert.equal(serverWrites[0].path, '/v1/doc');
  assert.equal(serverWrites[1].path, '/v1/batch');

  console.log('d1OfflineCache tests passed (4/4).');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
