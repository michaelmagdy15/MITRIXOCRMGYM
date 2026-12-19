import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import dotenv from 'dotenv';
import { Pool } from 'pg';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const workerDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(workerDir, '../..');
const tmpDir = path.join(workerDir, '.tmp');
const wranglerBin = path.join(workerDir, 'node_modules/wrangler/bin/wrangler.js');

for (const envFile of ['.env.local', '.env']) {
  const fullPath = path.join(repoRoot, envFile);
  if (fs.existsSync(fullPath)) {
    dotenv.config({ path: fullPath, override: false });
  }
}

const shouldApply = process.argv.includes('--apply');
const MAX_DISMISSED_IDS = 150;
const MAX_READ_IDS = 150;
const MAX_HISTORY_RECORDS = 40;

function runD1SqlJson(sql) {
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

function runD1File(sqlFilePath) {
  execFileSync(
    process.execPath,
    [wranglerBin, 'd1', 'execute', 'inzan-crm-db', '--remote', '--file', sqlFilePath],
    {
      cwd: workerDir,
      encoding: 'utf8',
      stdio: 'inherit',
    }
  );
}

const sqlEscape = (str) => `'${String(str).replace(/'/g, "''")}'`;

function dedupeTail(arr, maxLen) {
  if (!Array.isArray(arr)) return [];
  const seen = new Set();
  const outReversed = [];
  for (let i = arr.length - 1; i >= 0; i -= 1) {
    const val = typeof arr[i] === 'string' ? arr[i] : String(arr[i] ?? '');
    if (!val || seen.has(val)) continue;
    seen.add(val);
    outReversed.push(val);
    if (outReversed.length >= maxLen) break;
  }
  return outReversed.reverse();
}

function pruneHistory(arr, maxLen) {
  if (!Array.isArray(arr)) return [];
  const seen = new Set();
  const sorted = [...arr]
    .filter((item) => item && typeof item === 'object' && typeof item.id === 'string')
    .sort((a, b) => {
      const ta = new Date(b.dismissedAt || b.date || 0).getTime();
      const tb = new Date(a.dismissedAt || a.date || 0).getTime();
      return (Number.isFinite(ta) ? ta : 0) - (Number.isFinite(tb) ? tb : 0);
    });
  const out = [];
  for (const item of sorted) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
    if (out.length >= maxLen) break;
  }
  return out;
}

const nowMs = Date.now();
const nowIso = new Date(nowMs).toISOString();

const rows = runD1SqlJson(
  `SELECT doc_id, data, created_at, LENGTH(data) AS byte_len FROM fs_docs WHERE col_path = 'users';`
);

let totalBeforeBytes = 0;
let totalAfterBytes = 0;
const stmts = [];
const neonUpserts = [];

for (const row of rows) {
  const docId = String(row.doc_id);
  const rawStr = String(row.data || '{}');
  totalBeforeBytes += Buffer.byteLength(rawStr, 'utf8');
  const d = JSON.parse(rawStr);

  const dismissedLen = Array.isArray(d.dismissedNotifications) ? d.dismissedNotifications.length : 0;
  const readLen = Array.isArray(d.readNotifications) ? d.readNotifications.length : 0;
  const histLen = Array.isArray(d.dismissedNotificationHistory) ? d.dismissedNotificationHistory.length : 0;

  if (dismissedLen <= MAX_DISMISSED_IDS && readLen <= MAX_READ_IDS && histLen <= MAX_HISTORY_RECORDS) {
    totalAfterBytes += Buffer.byteLength(rawStr, 'utf8');
    continue;
  }

  const nextData = {
    ...d,
    ...(Array.isArray(d.dismissedNotifications)
      ? { dismissedNotifications: dedupeTail(d.dismissedNotifications, MAX_DISMISSED_IDS) }
      : {}),
    ...(Array.isArray(d.readNotifications)
      ? { readNotifications: dedupeTail(d.readNotifications, MAX_READ_IDS) }
      : {}),
    ...(Array.isArray(d.dismissedNotificationHistory)
      ? { dismissedNotificationHistory: pruneHistory(d.dismissedNotificationHistory, MAX_HISTORY_RECORDS) }
      : {}),
    updatedAt: nowIso,
  };

  const nextStr = JSON.stringify(nextData);
  const afterBytes = Buffer.byteLength(nextStr, 'utf8');
  totalAfterBytes += afterBytes;

  console.log(
    `[PRUNE] ${docId} (${d.name || d.email || 'user'}): ${Buffer.byteLength(rawStr, 'utf8')} B -> ${afterBytes} B ` +
      `(dismissed ${dismissedLen}->${nextData.dismissedNotifications?.length ?? 0}, ` +
      `read ${readLen}->${nextData.readNotifications?.length ?? 0}, ` +
      `history ${histLen}->${nextData.dismissedNotificationHistory?.length ?? 0})`
  );

  stmts.push(
    `UPDATE fs_docs SET data = ${sqlEscape(nextStr)}, updated_at = ${nowMs} WHERE col_path = 'users' AND doc_id = ${sqlEscape(docId)};`
  );
  neonUpserts.push({
    colPath: 'users',
    docId,
    data: nextStr,
    createdAt: Number(row.created_at) || nowMs,
    updatedAt: nowMs,
  });
}

if (stmts.length > 0) {
  stmts.push(
    `INSERT INTO fs_meta (col_path, version, updated_at) VALUES ('users', 1, ${nowMs}) ON CONFLICT(col_path) DO UPDATE SET version = version + 1, updated_at = ${nowMs};`
  );
}

console.log('\n=== PRUNE SUMMARY ===');
console.log(`Users checked: ${rows.length}`);
console.log(`Users needing prune: ${neonUpserts.length}`);
console.log(`Total bytes before: ${totalBeforeBytes} (${(totalBeforeBytes / 1024).toFixed(1)} KB)`);
console.log(`Total bytes after:  ${totalAfterBytes} (${(totalAfterBytes / 1024).toFixed(1)} KB)`);

if (!shouldApply) {
  console.log('\nDry run complete. Pass --apply to execute on D1 & Neon.');
  process.exit(0);
}

if (stmts.length === 0) {
  console.log('\nNo user docs exceeded thresholds. Nothing to update.');
  process.exit(0);
}

fs.mkdirSync(tmpDir, { recursive: true });
const batchSize = 10;
for (let i = 0; i < stmts.length; i += batchSize) {
  const chunk = stmts.slice(i, i + batchSize);
  const batchIdx = Math.floor(i / batchSize) + 1;
  const sqlFilePath = path.join(tmpDir, `prune-user-notifications-${batchIdx}.sql`);
  fs.writeFileSync(sqlFilePath, `${chunk.join('\n')}\n`, 'utf8');
  runD1File(sqlFilePath);
}
console.log(`\nApplied ${stmts.length} SQL statements to remote D1.`);

const databaseUrl = process.env.DATABASE_URL;
if (databaseUrl && neonUpserts.length > 0) {
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 2,
    ssl: { rejectUnauthorized: false },
  });
  try {
    for (const up of neonUpserts) {
      await pool.query(
        `INSERT INTO fs_docs (col_path, doc_id, data, created_at, updated_at)
         VALUES ($1, $2, $3::jsonb, $4, $5)
         ON CONFLICT (col_path, doc_id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
        [up.colPath, up.docId, up.data, up.createdAt, up.updatedAt]
      );
    }
    const metaRes = runD1SqlJson(
      `SELECT version, updated_at FROM fs_meta WHERE col_path = 'users' LIMIT 1;`
    );
    const metaVer = Number(metaRes[0]?.version || 1);
    const metaUpd = Number(metaRes[0]?.updated_at || nowMs);
    await pool.query(
      `INSERT INTO fs_meta (col_path, version, updated_at) VALUES ($1, $2, $3)
       ON CONFLICT (col_path) DO UPDATE SET version = GREATEST(fs_meta.version, EXCLUDED.version), updated_at = GREATEST(fs_meta.updated_at, EXCLUDED.updated_at)`,
      ['users', metaVer, metaUpd]
    );
    console.log(`Mirrored ${neonUpserts.length} pruned user docs and fs_meta('users') to Neon Postgres.`);
  } finally {
    await pool.end();
  }
}
