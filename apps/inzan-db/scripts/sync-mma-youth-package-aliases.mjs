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

const PACKAGE_UPDATES = {
  'redgits-pkg-78': {
    name: '8 Sessions MMA - Group (SGF)',
    legacyName: 'SGF - 8 Sessions Group Class',
    searchAliases: ['8 Sessions MMA - Group (SGF)', 'SGF - 8 Sessions Group Class', '8 Sessions MMA Group'],
  },
  'redgits-pkg-80': {
    name: '12 Sessions MMA - Group (SGF)',
    legacyName: 'SGF - 12 Sessions Group Class',
    searchAliases: ['12 Sessions MMA - Group (SGF)', 'SGF - 12 Sessions Group Class', '12 Sessions MMA Group'],
  },
  'redgits-pkg-216': {
    name: '24 Sessions MMA - Group (SGF)',
    legacyName: '24 sessions - SGF Group Class',
    searchAliases: ['24 Sessions MMA - Group (SGF)', '24 sessions - SGF Group Class'],
  },
  'redgits-pkg-217': {
    name: '36 Sessions MMA - Group (SGF)',
    legacyName: '36 sessions - SGF Group Class',
    searchAliases: ['36 Sessions MMA - Group (SGF)', '36 sessions - SGF Group Class'],
  },
  'redgits-pkg-84': {
    name: '8 Sessions MMA - Partner (SGF)',
    legacyName: 'SGF - 8 Sessions Partner',
    searchAliases: ['8 Sessions MMA - Partner (SGF)', '8 Sessions MMA - Partener (SGF)', 'SGF - 8 Sessions Partner'],
  },
  'redgits-pkg-85': {
    name: '12 Sessions MMA - Partner (SGF)',
    legacyName: 'SGF - 12 Sessions Partner',
    searchAliases: ['12 Sessions MMA - Partner (SGF)', 'SGF - 12 Sessions Partner'],
  },
  'redgits-pkg-188': {
    name: '8 Sessions - Group PT From 3 to 5 YOUTH',
    legacyName: '8 Sessions - PT YOUTH Group [ 3 to 5 ]',
    searchAliases: ['8 Sessions - Group PT From 3 to 5 YOUTH', '8 Sessions - PT YOUTH Group [ 3 to 5 ]', '8 Sessions PT Youth'],
  },
  'redgits-pkg-66': {
    name: '12 Sessions - Group PT from 3 to 5 Persons',
    searchAliases: ['12 Sessions - Group PT From 3 to 5', '12 Sessions - Group PT from 3 to 5 Persons'],
  },
};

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

const targetIds = Object.keys(PACKAGE_UPDATES);
const idListSql = targetIds.map(sqlEscape).join(', ');
const rows = runD1SqlJson(
  `SELECT doc_id, data, created_at, updated_at FROM fs_docs WHERE col_path = 'packages' AND doc_id IN (${idListSql});`
);

const nowMs = Date.now();
const nowIso = new Date(nowMs).toISOString();
const stmts = [];
const neonRows = [];

for (const row of rows) {
  const docId = String(row.doc_id);
  const spec = PACKAGE_UPDATES[docId];
  if (!spec) continue;
  const parsed = JSON.parse(String(row.data || '{}'));
  const prevName = String(parsed.name || '');
  const nextData = {
    ...parsed,
    name: spec.name,
    ...(spec.legacyName ? { legacyName: spec.legacyName } : {}),
    searchAliases: spec.searchAliases,
    updatedAt: nowIso,
  };
  const jsonStr = JSON.stringify(nextData);
  stmts.push(
    `UPDATE fs_docs SET data = ${sqlEscape(jsonStr)}, updated_at = ${nowMs} WHERE col_path = 'packages' AND doc_id = ${sqlEscape(docId)};`
  );
  neonRows.push({
    docId,
    data: jsonStr,
    createdAt: Number(row.created_at) || nowMs,
    updatedAt: nowMs,
  });
  console.log(`${docId}: "${prevName}" -> "${spec.name}" (aliases: ${spec.searchAliases.join(' | ')})`);
}

if (stmts.length === 0) {
  console.error('No matching target packages found in D1!');
  process.exit(1);
}

stmts.push(
  `INSERT INTO fs_meta (col_path, version, updated_at) VALUES ('packages', 1, ${nowMs}) ON CONFLICT(col_path) DO UPDATE SET version = version + 1, updated_at = ${nowMs};`
);

if (!shouldApply) {
  console.log('\nDry run complete. Pass --apply to execute updates on D1 & Neon.');
  process.exit(0);
}

fs.mkdirSync(tmpDir, { recursive: true });
const sqlFilePath = path.join(tmpDir, 'sync-mma-youth-packages.sql');
fs.writeFileSync(sqlFilePath, `${stmts.join('\n')}\n`, 'utf8');
runD1File(sqlFilePath);
console.log(`\nApplied ${neonRows.length} package updates to remote D1 and bumped fs_meta(packages).`);

const databaseUrl = process.env.DATABASE_URL;
if (databaseUrl) {
  const pool = new Pool({ connectionString: databaseUrl, max: 2 });
  try {
    const metaRes = runD1SqlJson(`SELECT col_path, version, updated_at FROM fs_meta WHERE col_path = 'packages' LIMIT 1;`);
    const metaVer = Number(metaRes[0]?.version || 1);
    const metaUpd = Number(metaRes[0]?.updated_at || nowMs);
    await pool.query(
      `INSERT INTO fs_meta (col_path, version, updated_at) VALUES ('packages', $1, $2)
       ON CONFLICT (col_path) DO UPDATE SET version = GREATEST(fs_meta.version, EXCLUDED.version), updated_at = GREATEST(fs_meta.updated_at, EXCLUDED.updated_at)`,
      [metaVer, metaUpd]
    );
    for (const nr of neonRows) {
      await pool.query(
        `INSERT INTO fs_docs (col_path, doc_id, data, created_at, updated_at)
         VALUES ('packages', $1, $2::jsonb, $3, $4)
         ON CONFLICT (col_path, doc_id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
        [nr.docId, nr.data, nr.createdAt, nr.updatedAt]
      );
    }
    console.log(`Mirrored ${neonRows.length} package updates to Neon Postgres failover.`);
  } finally {
    await pool.end();
  }
}
