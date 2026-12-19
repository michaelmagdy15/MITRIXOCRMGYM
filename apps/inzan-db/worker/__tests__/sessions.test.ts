import { describe, expect, it } from 'vitest';
import worker, { type Env } from '../index';
import { resetOverlayCache } from '../../shared/overlay';

function makeSessionAwareMockD1(
  initialDocs: Array<{ col_path: string; doc_id: string; data: Record<string, unknown> }> = []
) {
  const docs = new Map<
    string,
    { col_path: string; doc_id: string; data: string; created_at: number; updated_at: number }
  >();
  const meta = new Map<string, { col_path: string; version: number; updated_at: number }>();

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

  const sessionCalls: string[] = [];
  let idsScanCount = 0;
  let sessionCounter = 0;
  let bookmarkSeq = 0;

  function execStatement(sql: string, args: unknown[]) {
    const cleanSql = sql.replace(/\s+/g, ' ').trim();
    if (cleanSql.startsWith('SELECT doc_id, updated_at FROM fs_docs WHERE')) {
      idsScanCount += 1;
      const literalMatch = cleanSql.match(/WHERE col_path = '([^']+)'/);
      const col = literalMatch ? literalMatch[1] : String(args[0]);
      return {
        results: Array.from(docs.values())
          .filter((r) => r.col_path === col)
          .map((r) => ({ doc_id: r.doc_id, updated_at: r.updated_at })),
      };
    }
    if (cleanSql.startsWith('SELECT col_path, version FROM fs_meta WHERE col_path IN')) {
      const results = args
        .map((c) => meta.get(String(c)))
        .filter(Boolean)
        .map((m) => ({ col_path: m!.col_path, version: m!.version }));
      return { results };
    }
    if (cleanSql.startsWith('SELECT version FROM fs_meta')) {
      const m = meta.get(String(args[0]));
      return { results: m ? [{ version: m.version }] : [] };
    }
    if (cleanSql.startsWith('SELECT data, created_at FROM fs_docs WHERE col_path = ? AND doc_id = ?')) {
      const row = docs.get(`${args[0]}\u0000${args[1]}`);
      return { results: row ? [{ data: row.data, created_at: row.created_at }] : [] };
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
    if (cleanSql.startsWith('SELECT doc_id, data, created_at, updated_at FROM fs_docs WHERE')) {
      const literalMatch = cleanSql.match(/WHERE col_path = '([^']+)'/);
      const col = literalMatch ? literalMatch[1] : String(args[0]);
      const results = Array.from(docs.values()).filter((r) => r.col_path === col);
      return { results };
    }
    if (cleanSql.startsWith('SELECT COUNT(*) AS cnt FROM clients_idx')) {
      return { results: [{ cnt: 0 }] };
    }
    if (cleanSql.startsWith('SELECT f.doc_id, f.data, f.created_at, f.updated_at FROM clients_idx')) {
      return { results: [] };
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

  function makeExecutor(owner: string, onQuery?: () => void) {
    return {
      prepare(sql: string) {
        const makeBound = (args: unknown[]) => ({
          _sql: sql,
          _args: args,
          _owner: owner,
          async first<T = unknown>() {
            onQuery?.();
            const res = execStatement(sql, args);
            return (res.results[0] ?? null) as T | null;
          },
          async all<T = unknown>() {
            onQuery?.();
            const res = execStatement(sql, args);
            return { results: res.results as T[] };
          },
        });
        const unb = makeBound([]);
        return {
          ...unb,
          bind(...args: unknown[]) {
            return makeBound(args);
          },
        };
      },
      async batch(stmts: Array<{ _sql: string; _args: unknown[]; _owner?: string }>) {
        for (const s of stmts) {
          if (s._owner !== owner) {
            throw new Error(
              `Sessions API violation: statement prepared on "${s._owner ?? 'unknown'}" passed to "${owner}".batch()`
            );
          }
        }
        onQuery?.();
        return stmts.map((s) => execStatement(s._sql, s._args));
      },
    };
  }

  const rootExecutor = makeExecutor('root');

  const db = {
    docs,
    sessionCalls,
    get idsScanCount() {
      return idsScanCount;
    },
    prepare: rootExecutor.prepare,
    batch: rootExecutor.batch,
    withSession(constraintOrBookmark?: string) {
      sessionCounter += 1;
      const sessionId = `session-${sessionCounter}`;
      sessionCalls.push(constraintOrBookmark || 'first-unconstrained');
      let latestBookmark: string | null = null;
      const exec = makeExecutor(sessionId, () => {
        bookmarkSeq += 1;
        latestBookmark = `bk-${bookmarkSeq}`;
      });
      return {
        ...exec,
        getBookmark() {
          return latestBookmark;
        },
      };
    },
  };

  return db as unknown as D1Database & {
    docs: typeof docs;
    sessionCalls: string[];
    idsScanCount: number;
  };
}

describe('delta /v1/query active-id cache', () => {
  it('reuses the per-version id scan across polls and re-scans after a write bumps the version', async () => {
    resetOverlayCache();
    const db = makeSessionAwareMockD1([
      { col_path: 'clients', doc_id: 'a1', data: { name: 'A', status: 'Active' } },
      { col_path: 'clients', doc_id: 'a2', data: { name: 'B', status: 'Active' } },
    ]);
    const env: Env = {
      DB: db,
      FIREBASE_PROJECT_ID: 'inzan-crm-spark-26',
      ENVIRONMENT: 'test',
      D1_ADMIN_SECRET: 'super-secret-admin-key',
    };
    const poll = () =>
      worker.fetch(
        new Request('https://db.inzanathletics.com/v1/query', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Inzan-Admin-Key': 'super-secret-admin-key' },
          body: JSON.stringify({
            colPath: 'clients',
            filters: [{ kind: 'where', field: 'status', op: '==', value: 'Active' }],
            sinceUpdatedAt: 500,
          }),
        }),
        env
      );

    const before = db.idsScanCount;
    const r1 = await poll();
    expect(r1.status).toBe(200);
    const j1 = (await r1.json()) as { mode: string; activeIds: string[] };
    expect(j1.mode).toBe('delta');
    expect(j1.activeIds.sort()).toEqual(['a1', 'a2']);
    expect(db.idsScanCount - before).toBe(1);

    // Second poll at the same fs_meta version -> served from cache, zero new id scans
    const r2 = await poll();
    expect(((await r2.json()) as { activeIds: string[] }).activeIds.sort()).toEqual(['a1', 'a2']);
    expect(db.idsScanCount - before).toBe(1);

    // A write bumps the version -> next poll must rescan and see the new id
    await worker.fetch(
      new Request('https://db.inzanathletics.com/v1/doc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Inzan-Admin-Key': 'super-secret-admin-key' },
        body: JSON.stringify({ col: 'clients', id: 'a3', data: { name: 'C', status: 'Active' }, mode: 'set' }),
      }),
      env
    );
    const r3 = await poll();
    expect(((await r3.json()) as { activeIds: string[] }).activeIds.sort()).toEqual(['a1', 'a2', 'a3']);
    expect(db.idsScanCount - before).toBe(2);
  });
});

describe('D1 Sessions API & X-D1-Bookmark consistency', () => {
  it('routes reads via bookmark/first-unconstrained, mutations via first-primary, and enforces session statement ownership in /v1/batch', async () => {
    resetOverlayCache();
    const db = makeSessionAwareMockD1([
      { col_path: 'clients', doc_id: 'c1', data: { name: 'Sara', status: 'Active' } },
      { col_path: 'clients', doc_id: 'c2', data: { name: 'ToDelete', status: 'Active' } },
    ]);
    const env: Env = {
      DB: db,
      FIREBASE_PROJECT_ID: 'inzan-crm-spark-26',
      ENVIRONMENT: 'test',
      D1_ADMIN_SECRET: 'super-secret-admin-key',
    };

    // 1. Read without bookmark -> first-unconstrained & returns X-D1-Bookmark
    const syncRes = await worker.fetch(
      new Request('https://db.inzanathletics.com/v1/sync-versions?cols=clients', {
        headers: { 'X-Inzan-Admin-Key': 'super-secret-admin-key' },
      }),
      env
    );
    expect(syncRes.status).toBe(200);
    expect(db.sessionCalls[0]).toBe('first-unconstrained');
    const bk1 = syncRes.headers.get('X-D1-Bookmark');
    expect(bk1).toBeTruthy();

    // 2. Read-only POST /v1/query with bookmark forwards the bookmark to withSession
    const queryRes = await worker.fetch(
      new Request('https://db.inzanathletics.com/v1/query', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Inzan-Admin-Key': 'super-secret-admin-key',
          'X-D1-Bookmark': bk1!,
        },
        body: JSON.stringify({ colPath: 'clients' }),
      }),
      env
    );
    expect(queryRes.status).toBe(200);
    expect(db.sessionCalls[1]).toBe(bk1);
    const bk2 = queryRes.headers.get('X-D1-Bookmark');
    expect(bk2).toBeTruthy();

    // 3. Read-only POST /v1/clients/transfer-filter must NOT force first-primary
    const tfRes = await worker.fetch(
      new Request('https://db.inzanathletics.com/v1/clients/transfer-filter', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Inzan-Admin-Key': 'super-secret-admin-key',
          'X-D1-Bookmark': bk2!,
        },
        body: JSON.stringify({ criteria: { types: ['all'] }, page: 1, pageSize: 10 }),
      }),
      env
    );
    expect(tfRes.status).toBe(200);
    expect(db.sessionCalls[2]).toBe(bk2);

    // 4. Write POST /v1/doc opens first-primary & returns advancing bookmark
    const docWriteRes = await worker.fetch(
      new Request('https://db.inzanathletics.com/v1/doc', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Inzan-Admin-Key': 'super-secret-admin-key',
          'X-D1-Bookmark': bk2!,
        },
        body: JSON.stringify({ col: 'clients', id: 'c3', data: { name: 'Omar', status: 'Active' }, mode: 'set' }),
      }),
      env
    );
    expect(docWriteRes.status).toBe(200);
    expect(db.sessionCalls[3]).toBe('first-primary');
    const bk3 = docWriteRes.headers.get('X-D1-Bookmark');
    expect(bk3).toBeTruthy();

    // 5. Batch write POST /v1/batch uses session-owned statements for set + update + delete
    const batchRes = await worker.fetch(
      new Request('https://db.inzanathletics.com/v1/batch', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Inzan-Admin-Key': 'super-secret-admin-key',
        },
        body: JSON.stringify({
          ops: [
            { type: 'set', col: 'tasks', id: 't1', data: { title: 'Follow up' } },
            { type: 'update', col: 'clients', id: 'c1', data: { name: 'Sara Updated' } },
            { type: 'delete', col: 'clients', id: 'c2' },
          ],
        }),
      }),
      env
    );
    expect(batchRes.status).toBe(200);
    expect(db.sessionCalls[4]).toBe('first-primary');
    expect(batchRes.headers.get('X-D1-Bookmark')).toBeTruthy();
    expect(db.docs.has('clients\u0000c2')).toBe(false);
    expect(JSON.parse(db.docs.get('clients\u0000c1')!.data).name).toBe('Sara Updated');
  });
});
