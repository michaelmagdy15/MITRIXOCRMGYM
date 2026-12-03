import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import dotenv from 'dotenv';
import { Pool } from 'pg';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '../../..');
const workerDir = path.resolve(__dirname, '..');

for (const envFile of ['.env.local', '.env']) {
  const fullPath = path.join(repoRoot, envFile);
  if (fs.existsSync(fullPath)) {
    dotenv.config({ path: fullPath, override: false });
  }
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error('Missing DATABASE_URL in environment/.env');
  process.exit(1);
}

function runD1Sql(sql) {
  const wranglerBin = path.join(workerDir, 'node_modules/wrangler/bin/wrangler.js');
  const raw = execFileSync(
    process.execPath,
    [wranglerBin, 'd1', 'execute', 'inzan-crm-db', '--remote', '--json', '--command', sql],
    {
      cwd: workerDir,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    }
  );
  const parsed = JSON.parse(raw);
  const entry = Array.isArray(parsed) ? parsed[0] : parsed;
  return entry?.results ?? [];
}

const pool = new Pool({
  connectionString: databaseUrl,
  max: 4,
});

try {
  // 1. Sync fs_meta
  const metaRows = runD1Sql(`SELECT col_path, version, updated_at FROM fs_meta`);
  if (metaRows.length > 0) {
    const cols = metaRows.map((r) => String(r.col_path));
    const versions = metaRows.map((r) => Number(r.version) || 1);
    const updatedAts = metaRows.map((r) => Number(r.updated_at) || Date.now());
    await pool.query(
      `INSERT INTO fs_meta (col_path, version, updated_at)
       SELECT t.col_path, t.version, t.updated_at
       FROM UNNEST($1::text[], $2::bigint[], $3::bigint[])
         AS t(col_path, version, updated_at)
       ON CONFLICT (col_path) DO UPDATE SET
         version = GREATEST(fs_meta.version, EXCLUDED.version),
         updated_at = GREATEST(fs_meta.updated_at, EXCLUDED.updated_at)`,
      [cols, versions, updatedAts]
    );
  }

  // 2. Sync fs_docs in chunks of 800 rows (safe for Windows arg/stdout buffer + Postgres param array)
  const countRes = runD1Sql(`SELECT COUNT(*) AS total FROM fs_docs`);
  const totalD1Docs = Number(countRes[0]?.total ?? 0);
  const pageSize = 800;
  let offset = 0;
  let syncedDocs = 0;

  while (offset < totalD1Docs) {
    const rows = runD1Sql(
      `SELECT col_path, doc_id, data, created_at, updated_at FROM fs_docs ORDER BY col_path, doc_id LIMIT ${pageSize} OFFSET ${offset}`
    );
    if (rows.length === 0) break;

    const cols = [];
    const ids = [];
    const payloads = [];
    const createdAts = [];
    const updatedAts = [];

    for (const r of rows) {
      cols.push(String(r.col_path));
      ids.push(String(r.doc_id));
      const strData = typeof r.data === 'string' ? r.data : JSON.stringify(r.data ?? {});
      // Ensure valid JSON before sending to ::jsonb
      JSON.parse(strData);
      payloads.push(strData);
      createdAts.push(Number(r.created_at) || Date.now());
      updatedAts.push(Number(r.updated_at) || Date.now());
    }

    await pool.query(
      `INSERT INTO fs_docs (col_path, doc_id, data, created_at, updated_at)
       SELECT t.col_path, t.doc_id, t.data::jsonb, t.created_at, t.updated_at
       FROM UNNEST($1::text[], $2::text[], $3::text[], $4::bigint[], $5::bigint[])
         AS t(col_path, doc_id, data, created_at, updated_at)
       ON CONFLICT (col_path, doc_id) DO UPDATE SET
         data = CASE WHEN EXCLUDED.updated_at >= fs_docs.updated_at THEN EXCLUDED.data ELSE fs_docs.data END,
         updated_at = GREATEST(fs_docs.updated_at, EXCLUDED.updated_at)`,
      [cols, ids, payloads, createdAts, updatedAts]
    );

    syncedDocs += rows.length;
    offset += rows.length;
    console.log(`[sync-d1-to-neon] Synced ${syncedDocs}/${totalD1Docs} fs_docs rows...`);
  }

  const finalCounts = await pool.query(
    `SELECT (SELECT COUNT(*) FROM fs_docs) AS neon_docs, (SELECT COUNT(*) FROM fs_meta) AS neon_meta`
  );
  console.log(
    JSON.stringify({
      ok: true,
      d1DocsTotal: totalD1Docs,
      metaRowsSynced: metaRows.length,
      neonDocs: Number(finalCounts.rows[0]?.neon_docs ?? 0),
      neonMeta: Number(finalCounts.rows[0]?.neon_meta ?? 0),
    })
  );
} finally {
  await pool.end();
}
