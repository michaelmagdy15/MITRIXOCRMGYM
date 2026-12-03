import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import dotenv from 'dotenv';
import { Pool } from 'pg';
import { createRealtime, rawSql } from '@neon/realtime/server';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

for (const envFile of ['.env.local', '.env']) {
  const fullPath = path.join(repoRoot, envFile);
  if (fs.existsSync(fullPath)) {
    dotenv.config({ path: fullPath, override: false });
  }
}

const PORT = 3199;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const SERVER_ENTRY = path.join(repoRoot, 'dist-server', 'server.cjs');

if (!fs.existsSync(SERVER_ENTRY)) {
  throw new Error(`Built server not found at ${SERVER_ENTRY}. Run npm run build first.`);
}

async function waitForServerReady(timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE_URL}/api/neon/postgres/ping`, {
        signal: AbortSignal.timeout(2_000),
      });
      if (res.status === 200 || res.status === 500) {
        return;
      }
    } catch {
      // Wait and retry
    }
    await new Promise((r) => setTimeout(r, 350));
  }
  throw new Error(`Timed out waiting for ${BASE_URL} to listen`);
}

function extractDbName(urlStr) {
  try {
    return new URL(urlStr).pathname.replace(/^\/+/, '').trim() || 'neondb';
  } catch {
    return 'neondb';
  }
}

async function testRealtimeWebSocket() {
  const secret = process.env.NEON_REALTIME_SECRET;
  const url = process.env.NEON_REALTIME_URL;
  assert.ok(secret && url, 'NEON_REALTIME_SECRET and NEON_REALTIME_URL required');

  const db = extractDbName(process.env.DATABASE_URL);
  const rt = createRealtime({ secret, db, url });
  const liveSql = rawSql(
    `SELECT col_path, version, updated_at FROM fs_meta ORDER BY updated_at DESC LIMIT 5`
  );

  try {
    const sub = await rt.subscribe(liveSql);
    await sub.awaitRows((rows) => rows.length > 0, 12_000);
    const snap = sub.getSnapshot();
    const rows = Array.isArray(snap.data) ? snap.data : [];
    sub.unsubscribe();
    return {
      ok: snap.status === 'live' && rows.length > 0,
      status: snap.status,
      rowCount: rows.length,
      sampleCol: rows[0]?.col_path ?? null,
    };
  } finally {
    rt.close();
  }
}

async function run() {
  const child = spawn(process.execPath, [SERVER_ENTRY], {
    cwd: repoRoot,
    env: {
      ...process.env,
      PORT: String(PORT),
      NODE_ENV: 'production',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stdoutTail = '';
  let stderrTail = '';
  child.stdout?.on('data', (chunk) => {
    stdoutTail = (stdoutTail + chunk.toString()).slice(-3000);
  });
  child.stderr?.on('data', (chunk) => {
    stderrTail = (stderrTail + chunk.toString()).slice(-3000);
  });

  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });

  try {
    await waitForServerReady();

    // 1. Postgres ping via Express + direct write/read/delete probe
    const pgRes = await fetch(`${BASE_URL}/api/neon/postgres/ping`);
    const pgJson = await pgRes.json();
    assert.equal(pgRes.status, 200, `Postgres ping failed: ${JSON.stringify(pgJson)}`);
    assert.equal(pgJson.ok, true);
    assert.ok(pgJson.fsDocsCount >= 20_000, `Expected >=20k synced docs, got ${pgJson.fsDocsCount}`);

    const probeId = `probe-${Date.now()}`;
    const nowMs = Date.now();
    await pool.query(
      `INSERT INTO fs_docs (col_path, doc_id, data, created_at, updated_at)
       VALUES ($1, $2, $3::jsonb, $4, $4)
       ON CONFLICT (col_path, doc_id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
      ['_neon_e2e_probe', probeId, JSON.stringify({ ok: true, probeId }), nowMs]
    );
    const readBack = await pool.query(
      `SELECT doc_id, data FROM fs_docs WHERE col_path = $1 AND doc_id = $2`,
      ['_neon_e2e_probe', probeId]
    );
    assert.equal(readBack.rows[0]?.doc_id, probeId);
    await pool.query(`DELETE FROM fs_docs WHERE col_path = $1 AND doc_id = $2`, ['_neon_e2e_probe', probeId]);

    // 2. Neon Auth JWKS via Express
    const authRes = await fetch(`${BASE_URL}/api/neon/auth/status`);
    const authJson = await authRes.json();
    assert.equal(authRes.status, 200, `Neon Auth failed: ${JSON.stringify(authJson)}`);
    assert.equal(authJson.ok, true);
    assert.ok(authJson.keyCount >= 1, 'Expected >=1 JWKS key from Neon Auth');

    // 3. Neon Object Storage Put -> Presigned GET -> Delete roundtrip via Express
    const storageRes = await fetch(`${BASE_URL}/api/neon/storage/roundtrip`, { method: 'POST' });
    const storageJson = await storageRes.json();
    assert.equal(storageRes.status, 200, `Object Storage roundtrip failed: ${JSON.stringify(storageJson)}`);
    assert.equal(storageJson.ok, true);
    assert.equal(storageJson.bytesMatched, true);
    assert.equal(storageJson.presignedStatus, 200);
    assert.equal(storageJson.cleanedUp, true);

    // 4. Neon Functions live invocation via Express
    const fnRes = await fetch(`${BASE_URL}/api/neon/functions/status`);
    const fnJson = await fnRes.json();
    assert.equal(fnRes.status, 200, `Neon Functions failed: ${JSON.stringify(fnJson)}`);
    assert.equal(fnJson.ok, true);
    assert.equal(fnJson.payload?.postgresOk, true);

    // 5. Neon AI Gateway model discovery via Express
    const aiRes = await fetch(`${BASE_URL}/api/neon/ai/status`);
    const aiJson = await aiRes.json();
    assert.equal(aiRes.status, 200, `Neon AI Gateway check failed: ${JSON.stringify(aiJson)}`);
    assert.equal(aiJson.reachable, true);
    assert.ok(aiJson.totalModels > 0, 'Expected AI Gateway /v1/models catalog to be non-empty');

    // 6. Neon Realtime seal endpoint + live WebSocket subscription
    const sealRes = await fetch(`${BASE_URL}/api/neon/realtime/seal`);
    const sealJson = await sealRes.json();
    assert.equal(sealRes.status, 200, `Neon Realtime seal failed: ${JSON.stringify(sealJson)}`);
    assert.equal(sealJson.ok, true);
    assert.ok(sealJson.sealedQuery, 'Expected sealedQuery payload');

    const realtimeWsResult = await testRealtimeWebSocket();
    assert.equal(realtimeWsResult.ok, true);
    assert.ok(realtimeWsResult.rowCount > 0, 'Expected live rows from Neon Realtime WebSocket');

    // 7. Unified /api/neon/status endpoint
    const summaryRes = await fetch(`${BASE_URL}/api/neon/status`);
    const summaryJson = await summaryRes.json();
    assert.equal(summaryRes.status, 200, `Combined /api/neon/status returned ${summaryRes.status}`);

    console.log(
      JSON.stringify(
        {
          ok: true,
          postgres: { ...pgJson, roundtripProbe: 'ok' },
          auth: { ok: authJson.ok, keyCount: authJson.keyCount, baseUrl: authJson.baseUrl },
          objectStorage: storageJson,
          functions: { ok: fnJson.ok, url: fnJson.url, status: fnJson.status, payload: fnJson.payload },
          aiGateway: {
            ok: aiJson.ok,
            reachable: aiJson.reachable,
            totalModels: aiJson.totalModels,
            enabledModels: aiJson.enabledModels,
            creditsRequired: aiJson.creditsRequired,
            sampleModels: aiJson.sampleModels,
          },
          realtime: {
            ok: true,
            sealedOk: sealJson.ok,
            wsRowsReceived: realtimeWsResult.rowCount,
            sampleCol: realtimeWsResult.sampleCol,
          },
          combinedStatusOk: summaryJson.ok,
        },
        null,
        2
      )
    );
  } catch (err) {
    console.error('[verify-neon-e2e] FAILED:', err);
    if (stdoutTail) console.error('--- Server stdout ---\n' + stdoutTail);
    if (stderrTail) console.error('--- Server stderr ---\n' + stderrTail);
    process.exitCode = 1;
  } finally {
    await pool.end().catch(() => {});
    if (!child.killed) {
      child.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 400));
      if (!child.killed) child.kill('SIGKILL');
    }
  }
}

await run();
