import { describe, expect, it } from 'vitest';
import worker, { type Env } from '../index';
import { resetOverlayCache } from '../../shared/overlay';

function makeMockKv(options: { failList?: boolean } = {}) {
  const store = new Map<string, { value: string; metadata?: unknown }>();
  let listCalls = 0;
  return {
    store,
    get listCalls() {
      return listCalls;
    },
    async get<T = unknown>(key: string, type?: string): Promise<T | null> {
      const entry = store.get(key);
      if (entry === undefined) return null;
      return (type === 'json' ? JSON.parse(entry.value) : entry.value) as T;
    },
    async put(key: string, value: string, putOpts?: { metadata?: unknown }): Promise<void> {
      store.set(key, { value, metadata: putOpts?.metadata });
    },
    async delete(key: string): Promise<void> {
      store.delete(key);
    },
    async list<T = unknown>(listOpts?: { prefix?: string; limit?: number }): Promise<{
      keys: Array<{ name: string; metadata?: T }>;
      list_complete: boolean;
      cursor: string;
    }> {
      listCalls += 1;
      if (options.failList) {
        throw new Error('KV list() limit exceeded for the day.');
      }
      const prefix = listOpts?.prefix || '';
      const keys = Array.from(store.entries())
        .filter(([name]) => name.startsWith(prefix))
        .slice(0, listOpts?.limit ?? 1000)
        .map(([name, entry]) => ({ name, metadata: entry.metadata as T | undefined }));
      return { keys, list_complete: true, cursor: '' };
    },
  } as unknown as KVNamespace & { store: Map<string, { value: string; metadata?: unknown }>; listCalls: number };
}

function makeMockD1(initialDocs: Array<{ col_path: string; doc_id: string; data: Record<string, unknown> }> = []) {
  const docs = new Map<string, { col_path: string; doc_id: string; data: string; created_at: number; updated_at: number }>();
  const meta = new Map<string, { col_path: string; version: number; updated_at: number }>();
  let failWrites = false;

  for (const item of initialDocs) {
    docs.set(`${item.col_path}\u0000${item.doc_id}`, {
      col_path: item.col_path,
      doc_id: item.doc_id,
      data: JSON.stringify(item.data),
      created_at: 1000,
      updated_at: 1000,
    });
    meta.set(item.col_path, { col_path: item.col_path, version: 1, updated_at: 1000 });
  }

  function execStatement(sql: string, args: unknown[]) {
    const cleanSql = sql.replace(/\s+/g, ' ').trim();
    if (cleanSql.startsWith('SELECT 1')) {
      return { results: [{ ok: 1 }] };
    }
    if (cleanSql.startsWith('SELECT version FROM fs_meta')) {
      const m = meta.get(String(args[0]));
      return { results: m ? [{ version: m.version }] : [] };
    }
    if (cleanSql.startsWith('SELECT col_path, version FROM fs_meta WHERE col_path IN')) {
      const results = args
        .map((c) => meta.get(String(c)))
        .filter(Boolean)
        .map((m) => ({ col_path: m!.col_path, version: m!.version }));
      return { results };
    }
    if (cleanSql.startsWith('SELECT data, created_at FROM fs_docs WHERE col_path = ? AND doc_id = ?')) {
      const row = docs.get(`${args[0]}\u0000${args[1]}`);
      return { results: row ? [{ data: row.data, created_at: row.created_at }] : [] };
    }
    if (cleanSql.startsWith('SELECT doc_id, data, created_at, updated_at FROM fs_docs WHERE col_path = ? AND doc_id = ?')) {
      const row = docs.get(`${args[0]}\u0000${args[1]}`);
      return { results: row ? [row] : [] };
    }
    if (cleanSql.startsWith('SELECT doc_id, data, created_at FROM fs_docs WHERE col_path = ? AND doc_id IN')) {
      const col = String(args[0]);
      const ids = args.slice(1).map(String);
      const results = ids
        .map((id) => docs.get(`${col}\u0000${id}`))
        .filter(Boolean)
        .map((r) => ({ doc_id: r!.doc_id, data: r!.data, created_at: r!.created_at }));
      return { results };
    }
    if (cleanSql.startsWith("SELECT json_extract(data, '$.role')")) {
      const uidOrEmail = String(args[0] || '').toLowerCase();
      const hit = Array.from(docs.values()).find((r) => {
        if (r.col_path !== 'users') return false;
        if (r.doc_id.toLowerCase() === uidOrEmail) return true;
        try {
          const parsed = JSON.parse(r.data);
          return String(parsed.email || '').toLowerCase() === uidOrEmail;
        } catch {
          return false;
        }
      });
      if (!hit) return { results: [] };
      const p = JSON.parse(hit.data);
      return {
        results: [
          {
            role: p.role ?? null,
            disabled: p.disabled ?? null,
            status: p.status ?? null,
            email: p.email ?? null,
          },
        ],
      };
    }
    if (cleanSql.startsWith('SELECT doc_id, updated_at FROM fs_docs WHERE')) {
      const literalMatch = cleanSql.match(/WHERE col_path = '([^']+)'/);
      const col = literalMatch ? literalMatch[1] : String(args[0]);
      const results = Array.from(docs.values())
        .filter((r) => r.col_path === col)
        .map((r) => ({ doc_id: r.doc_id, updated_at: r.updated_at }));
      return { results };
    }
    if (cleanSql.startsWith('SELECT doc_id, data, created_at, updated_at FROM fs_docs WHERE')) {
      const literalMatch = cleanSql.match(/WHERE col_path = '([^']+)'/);
      const col = literalMatch ? literalMatch[1] : String(args[0]);
      const hasSince = cleanSql.includes('AND updated_at > ?');
      const sinceVal = hasSince ? Number(args[args.length - 1]) : 0;
      const results = Array.from(docs.values()).filter(
        (r) => r.col_path === col && (!hasSince || r.updated_at > sinceVal)
      );
      return { results };
    }
    if (failWrites) {
      throw new Error(
        "D1_ERROR: Your account has exceeded D1's free tier daily row write limit. Upgrade to a paid plan or wait until tomorrow (midnight UTC) to continue."
      );
    }
    if (cleanSql.startsWith('INSERT INTO fs_docs')) {
      const [col, id, data, createdAt, updatedAt] = args as [string, string, string, number, number];
      const existing = docs.get(`${col}\u0000${id}`);
      docs.set(`${col}\u0000${id}`, {
        col_path: col,
        doc_id: id,
        data,
        created_at: existing?.created_at ?? createdAt,
        updated_at: updatedAt,
      });
      return { results: [] };
    }
    if (cleanSql.startsWith('DELETE FROM fs_docs')) {
      docs.delete(`${args[0]}\u0000${args[1]}`);
      return { results: [] };
    }
    if (cleanSql.startsWith('INSERT INTO fs_meta')) {
      const [col, , updatedAt] = args as [string, number, number];
      const prev = meta.get(col)?.version ?? 0;
      meta.set(col, { col_path: col, version: prev + 1, updated_at: updatedAt });
      return { results: [] };
    }
    return { results: [] };
  }

  const db = {
    docs,
    meta,
    setFailWrites(val: boolean) {
      failWrites = val;
    },
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          return {
            _sql: sql,
            _args: args,
            async first<T = unknown>() {
              const res = execStatement(sql, args);
              return (res.results[0] ?? null) as T | null;
            },
            async all<T = unknown>() {
              const res = execStatement(sql, args);
              return { results: res.results as T[] };
            },
          };
        },
        async first<T = unknown>() {
          const res = execStatement(sql, []);
          return (res.results[0] ?? null) as T | null;
        },
      };
    },
    async batch(stmts: Array<{ _sql: string; _args: unknown[] }>) {
      return stmts.map((s) => execStatement(s._sql, s._args));
    },
  };

  return db as unknown as D1Database & {
    docs: typeof docs;
    setFailWrites: (v: boolean) => void;
  };
}

describe('worker overlay failover & RBAC', () => {
  it('routes writes to sharded KV overlay on D1 daily write limit, serves overlaid reads, and flushes cleanly', async () => {
    resetOverlayCache();
    const db = makeMockD1([
      { col_path: 'clients', doc_id: 'c1', data: { name: 'Omar', phone: '', redgitsId: '101' } },
      { col_path: 'clients', doc_id: 'c2', data: { name: 'DeleteMe', phone: '01000000000' } },
      { col_path: 'privateConfig', doc_id: 'brevo', data: { apiKey: 'secret-key' } },
    ]);
    const kv = makeMockKv();
    const env: Env = {
      DB: db,
      FIREBASE_PROJECT_ID: 'inzan-crm-spark-26',
      ENVIRONMENT: 'test',
      D1_ADMIN_SECRET: 'super-secret-admin-key',
      WRITE_OVERLAY: kv,
    };

    // 1. Unauthenticated caller cannot read privateConfig or passwordResetRequests
    const privUnauth = await worker.fetch(
      new Request('https://db.inzanathletics.com/v1/doc?col=privateConfig&id=brevo'),
      env
    );
    expect(privUnauth.status).toBe(401);

    // Trigger D1 daily row write limit
    db.setFailWrites(true);

    // 2. Unauthenticated user CAN submit a passwordResetRequests doc (auto-ID) even during D1 write cap
    const resetCreate = await worker.fetch(
      new Request('https://db.inzanathletics.com/v1/doc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          col: 'passwordResetRequests',
          data: { email: 'coach@inzan.com', status: 'pending' },
        }),
      }),
      env
    );
    expect(resetCreate.status).toBe(200);
    const resetBody = (await resetCreate.json()) as { ok: boolean; id: string; overlayFallback?: boolean };
    expect(resetBody.ok).toBe(true);
    expect(resetBody.overlayFallback).toBe(true);

    // Explicit ID blocked for unauthenticated passwordResetRequests
    const explicitBlocked = await worker.fetch(
      new Request('https://db.inzanathletics.com/v1/doc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          col: 'passwordResetRequests',
          id: 'custom-overwrite',
          data: { email: 'coach@inzan.com' },
        }),
      }),
      env
    );
    expect(explicitBlocked.status).toBe(403);

    // Unauthenticated read of passwordResetRequests blocked
    const readResetUnauth = await worker.fetch(
      new Request(`https://db.inzanathletics.com/v1/doc?col=passwordResetRequests&id=${resetBody.id}`),
      env
    );
    expect(readResetUnauth.status).toBe(401);

    // 3. Admin can write/patch/batch/delete during D1 write cap
    const batchRes = await worker.fetch(
      new Request('https://db.inzanathletics.com/v1/batch', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Inzan-Admin-Key': 'super-secret-admin-key',
        },
        body: JSON.stringify({
          ops: [
            { type: 'merge', col: 'clients', id: 'c1', data: { phone: '01012345678', redgitsMobileChecked: true } },
            { type: 'delete', col: 'clients', id: 'c2' },
          ],
        }),
      }),
      env
    );
    expect(batchRes.status).toBe(200);

    // 4. Overlaid reads, query, sync-versions, and health reflect the new state immediately
    const c1Get = await worker.fetch(
      new Request('https://db.inzanathletics.com/v1/doc?col=clients&id=c1', {
        headers: { 'X-Inzan-Admin-Key': 'super-secret-admin-key' },
      }),
      env
    );
    const c1Json = (await c1Get.json()) as { exists: boolean; data: Record<string, unknown> };
    expect(c1Json.exists).toBe(true);
    expect(c1Json.data.phone).toBe('01012345678');

    const c2Get = await worker.fetch(
      new Request('https://db.inzanathletics.com/v1/doc?col=clients&id=c2', {
        headers: { 'X-Inzan-Admin-Key': 'super-secret-admin-key' },
      }),
      env
    );
    const c2Json = (await c2Get.json()) as { exists: boolean };
    expect(c2Json.exists).toBe(false);

    const queryRes = await worker.fetch(
      new Request('https://db.inzanathletics.com/v1/query', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Inzan-Admin-Key': 'super-secret-admin-key',
        },
        body: JSON.stringify({ colPath: 'clients' }),
      }),
      env
    );
    const queryJson = (await queryRes.json()) as { version: number; docs: Array<{ id: string }> };
    expect(queryJson.docs.map((d) => d.id)).toEqual(['c1']);
    expect(queryJson.version).toBeGreaterThan(1);

    const health1 = (await (
      await worker.fetch(new Request('https://db.inzanathletics.com/v1/health'), env)
    ).json()) as { overlayActive: boolean; overlayPendingDocs: number };
    expect(health1.overlayActive).toBe(true);
    expect(health1.overlayPendingDocs).toBe(3);

    // Verify per-collection & sharded KV keys (overlay:ci:* + overlay:s:*)
    expect(kv.store.has('overlay:ci:clients')).toBe(true);
    expect(kv.store.has('overlay:ci:passwordResetRequests')).toBe(true);
    expect(Array.from(kv.store.keys()).some((k) => k.startsWith('overlay:s:clients:'))).toBe(true);
    expect(kv.store.has('overlay:s:passwordResetRequests:0')).toBe(true);

    // Verify /v1/sync-versions includes overlay delta
    const verRes = (await (
      await worker.fetch(new Request('https://db.inzanathletics.com/v1/sync-versions?cols=clients,passwordResetRequests'), env)
    ).json()) as { versions: Record<string, number> };
    expect(verRes.versions.clients).toBeGreaterThan(1);
    expect(verRes.versions.passwordResetRequests).toBeGreaterThan(0);

    // 5. Once D1 write limit resets, POST /v1/flush-overlay persists everything to D1 and clears KV
    db.setFailWrites(false);
    const flushRes = await worker.fetch(
      new Request('https://db.inzanathletics.com/v1/flush-overlay', {
        method: 'POST',
        headers: { 'X-Inzan-Admin-Key': 'super-secret-admin-key' },
      }),
      env
    );
    expect(flushRes.status).toBe(200);
    const flushJson = (await flushRes.json()) as { ok: boolean; flushed: number; remaining: number };
    expect(flushJson.ok).toBe(true);
    expect(flushJson.flushed).toBe(3);
    expect(flushJson.remaining).toBe(0);

    expect(db.docs.has('clients\u0000c2')).toBe(false);
    expect(JSON.parse(db.docs.get('clients\u0000c1')!.data).phone).toBe('01012345678');

    const health2 = (await (
      await worker.fetch(new Request('https://db.inzanathletics.com/v1/health'), env)
    ).json()) as { overlayActive: boolean; overlayPendingDocs: number };
    expect(health2.overlayActive).toBe(false);
    expect(health2.overlayPendingDocs).toBe(0);
    // Strictly ZERO kv.list() calls across cold start, writes, reads, health, sync-versions, and flush
    expect(kv.listCalls).toBe(0);
  });

  it('survives KV list() daily limit errors cleanly for health, writes, DELETE, and full flush-overlay', async () => {
    resetOverlayCache();
    const db = makeMockD1([
      { col_path: 'tasks', doc_id: 't1', data: { title: 'Test Task' } },
    ]);
    const kv = makeMockKv({ failList: true });
    const env: Env = {
      DB: db,
      FIREBASE_PROJECT_ID: 'inzan-crm-spark-26',
      ENVIRONMENT: 'test',
      D1_ADMIN_SECRET: 'super-secret-admin-key',
      WRITE_OVERLAY: kv,
    };

    const healthRes = await worker.fetch(new Request('https://db.inzanathletics.com/v1/health'), env);
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as { ok: boolean };
    expect(healthJson.ok).toBe(true);

    const postRes = await worker.fetch(
      new Request('https://db.inzanathletics.com/v1/doc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Inzan-Admin-Key': 'super-secret-admin-key' },
        body: JSON.stringify({ col: 'tasks', id: 't2', data: { title: 'Created' }, mode: 'set' }),
      }),
      env
    );
    expect(postRes.status).toBe(200);
    expect(db.docs.has('tasks\u0000t2')).toBe(true);

    const delRes = await worker.fetch(
      new Request('https://db.inzanathletics.com/v1/doc?col=tasks&id=t1', {
        method: 'DELETE',
        headers: { 'X-Inzan-Admin-Key': 'super-secret-admin-key' },
      }),
      env
    );
    expect(delRes.status).toBe(200);
    expect(db.docs.has('tasks\u0000t1')).toBe(false);

    // Simulate D1 write quota error -> failover write to KV -> D1 recovery -> flush-overlay without kv.list()
    db.setFailWrites(true);
    const ovWriteRes = await worker.fetch(
      new Request('https://db.inzanathletics.com/v1/doc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Inzan-Admin-Key': 'super-secret-admin-key' },
        body: JSON.stringify({ col: 'tasks', id: 't3', data: { title: 'Overlay Only' }, mode: 'set' }),
      }),
      env
    );
    expect(ovWriteRes.status).toBe(200);

    const ovReadRes = await worker.fetch(
      new Request('https://db.inzanathletics.com/v1/doc?col=tasks&id=t3', {
        headers: { 'X-Inzan-Admin-Key': 'super-secret-admin-key' },
      }),
      env
    );
    expect(ovReadRes.status).toBe(200);
    const ovReadJson = (await ovReadRes.json()) as { exists: boolean; data: { title: string } };
    expect(ovReadJson.exists).toBe(true);
    expect(ovReadJson.data.title).toBe('Overlay Only');

    db.setFailWrites(false);
    const flushRes = await worker.fetch(
      new Request('https://db.inzanathletics.com/v1/flush-overlay', {
        method: 'POST',
        headers: { 'X-Inzan-Admin-Key': 'super-secret-admin-key' },
      }),
      env
    );
    expect(flushRes.status).toBe(200);
    const flushJson = (await flushRes.json()) as { ok: boolean; flushed: number; remaining: number };
    expect(flushJson.ok).toBe(true);
    expect(flushJson.flushed).toBe(1);
    expect(flushJson.remaining).toBe(0);
    expect(JSON.parse(db.docs.get('tasks\u0000t3')!.data).title).toBe('Overlay Only');
    expect(kv.listCalls).toBe(0);
  });

  it('serves incremental delta /v1/query results and invalidates cached user profiles on write', async () => {
    resetOverlayCache();
    const db = makeMockD1([
      { col_path: 'clients', doc_id: 'c1', data: { name: 'Alpha', status: 'Active' } },
      { col_path: 'clients', doc_id: 'c2', data: { name: 'Beta', status: 'Active' } },
    ]);
    const kv = makeMockKv();
    const env: Env = {
      DB: db,
      FIREBASE_PROJECT_ID: 'inzan-crm-spark-26',
      ENVIRONMENT: 'test',
      D1_ADMIN_SECRET: 'super-secret-admin-key',
      WRITE_OVERLAY: kv,
    };

    // 1. Initial full query returns maxUpdatedAt
    const fullRes = await worker.fetch(
      new Request('https://db.inzanathletics.com/v1/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Inzan-Admin-Key': 'super-secret-admin-key' },
        body: JSON.stringify({ colPath: 'clients' }),
      }),
      env
    );
    expect(fullRes.status).toBe(200);
    const fullJson = (await fullRes.json()) as {
      mode: string;
      maxUpdatedAt: number;
      docs: Array<{ id: string }>;
    };
    expect(fullJson.mode).toBe('full');
    expect(fullJson.docs.map((d) => d.id)).toEqual(['c1', 'c2']);
    expect(fullJson.maxUpdatedAt).toBe(1000);

    // 2. Insert c3 and delete c2 via worker API
    await new Promise((r) => setTimeout(r, 5));
    await worker.fetch(
      new Request('https://db.inzanathletics.com/v1/doc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Inzan-Admin-Key': 'super-secret-admin-key' },
        body: JSON.stringify({ col: 'clients', id: 'c3', data: { name: 'Gamma', status: 'Active' }, mode: 'set' }),
      }),
      env
    );
    await worker.fetch(
      new Request('https://db.inzanathletics.com/v1/doc?col=clients&id=c2', {
        method: 'DELETE',
        headers: { 'X-Inzan-Admin-Key': 'super-secret-admin-key' },
      }),
      env
    );

    // 3. Delta query with sinceUpdatedAt returns ONLY c3 + activeIds [c1, c3]
    const deltaRes = await worker.fetch(
      new Request('https://db.inzanathletics.com/v1/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Inzan-Admin-Key': 'super-secret-admin-key' },
        body: JSON.stringify({ colPath: 'clients', sinceUpdatedAt: fullJson.maxUpdatedAt }),
      }),
      env
    );
    expect(deltaRes.status).toBe(200);
    const deltaJson = (await deltaRes.json()) as {
      mode: string;
      docs: Array<{ id: string; data: { name: string } }>;
      activeIds: string[];
      maxUpdatedAt: number;
    };
    expect(deltaJson.mode).toBe('delta');
    expect(deltaJson.docs.map((d) => d.id)).toEqual(['c3']);
    expect(deltaJson.docs[0]?.data.name).toBe('Gamma');
    expect(deltaJson.activeIds.sort()).toEqual(['c1', 'c3']);
    expect(deltaJson.maxUpdatedAt).toBeGreaterThan(fullJson.maxUpdatedAt);

    // 4. Write to users triggers cleanly without errors
    const userWriteRes = await worker.fetch(
      new Request('https://db.inzanathletics.com/v1/doc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Inzan-Admin-Key': 'super-secret-admin-key' },
        body: JSON.stringify({ col: 'users', id: 'u1', data: { role: 'rep', email: 'u1@inzan.com' }, mode: 'set' }),
      }),
      env
    );
    expect(userWriteRes.status).toBe(200);
  });
});
