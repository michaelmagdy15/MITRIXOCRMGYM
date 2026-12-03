import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const APP_DIR = path.resolve(__dirname, '..');
const TMP_DIR = path.join(APP_DIR, '.tmp');
const CHUNK_DIR = path.join(TMP_DIR, 'seed_chunks');
const BACKUP_JSON_PATH = path.join(TMP_DIR, 'kv-backup.json');

const KV_NAMESPACE_ID = 'f5c1425902a7479cad5b3c7809c477a2';
const KV_KEY = 'backup:inzanathletics:latest';
const D1_DB_NAME = 'inzan-crm-db';

const MAX_ROWS_PER_FILE = 200;
const MAX_BYTES_PER_FILE = 300_000;
const MAX_SINGLE_DOC_BYTES = 800_000;
const SQL_SLICE_CHARS = 40_000;

function compactOversizedDoc(colPath, docId, docData) {
  let jsonStr = JSON.stringify(docData);
  if (Buffer.byteLength(jsonStr, 'utf8') <= MAX_SINGLE_DOC_BYTES) {
    return jsonStr;
  }
  const cloned = JSON.parse(jsonStr);
  if (Array.isArray(cloned.users)) {
    // Strip null/redundant bloat inside hardware user dump while preserving all non-null fields
    cloned.users = cloned.users.map((u) => {
      if (!u || typeof u !== 'object') return u;
      const out = {};
      for (const [k, v] of Object.entries(u)) {
        if (v !== null && v !== undefined && v !== '') out[k] = v;
      }
      return out;
    });
  }
  jsonStr = JSON.stringify(cloned);
  if (Buffer.byteLength(jsonStr, 'utf8') > MAX_SINGLE_DOC_BYTES && Array.isArray(cloned.users)) {
    cloned.users = cloned.users.filter((u) => u && (u.locker_id || u.rfid_tag || u.role !== 'guest'));
    jsonStr = JSON.stringify(cloned);
  }
  console.log(
    `  (compacted oversized doc ${colPath}/${docId} to ${(Buffer.byteLength(jsonStr, 'utf8') / 1024).toFixed(1)} KB)`
  );
  return jsonStr;
}

function buildDocUpsertStatements(colPath, docId, jsonStr, nowMs) {
  const eCol = sqlEscape(colPath);
  const eId = sqlEscape(docId);
  if (jsonStr.length <= SQL_SLICE_CHARS) {
    return [
      `INSERT OR REPLACE INTO fs_docs (col_path, doc_id, data, created_at, updated_at) VALUES ('${eCol}', '${eId}', '${sqlEscape(jsonStr)}', ${nowMs}, ${nowMs});`,
    ];
  }
  const stmts = [];
  for (let offset = 0; offset < jsonStr.length; offset += SQL_SLICE_CHARS) {
    const slice = jsonStr.slice(offset, offset + SQL_SLICE_CHARS);
    if (offset === 0) {
      stmts.push(
        `INSERT OR REPLACE INTO fs_docs (col_path, doc_id, data, created_at, updated_at) VALUES ('${eCol}', '${eId}', '${sqlEscape(slice)}', ${nowMs}, ${nowMs});`
      );
    } else {
      stmts.push(
        `UPDATE fs_docs SET data = data || '${sqlEscape(slice)}' WHERE col_path = '${eCol}' AND doc_id = '${eId}';`
      );
    }
  }
  return stmts;
}

function sqlEscape(str) {
  return String(str).replace(/'/g, "''");
}

function runWrangler(args, options = {}) {
  const cmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  return spawnSync(cmd, ['wrangler', ...args], {
    cwd: APP_DIR,
    maxBuffer: 128 * 1024 * 1024,
    shell: process.platform === 'win32',
    ...options,
  });
}

function pullKvBackupJson() {
  if (process.argv.includes('--cached') && fs.existsSync(BACKUP_JSON_PATH)) {
    console.log(`Using cached KV backup at ${BACKUP_JSON_PATH}`);
    return JSON.parse(fs.readFileSync(BACKUP_JSON_PATH, 'utf8'));
  }

  console.log(`Downloading ${KV_KEY} from Cloudflare KV (${KV_NAMESPACE_ID})...`);
  const res = runWrangler(
    ['kv', 'key', 'get', KV_KEY, '--namespace-id', KV_NAMESPACE_ID, '--remote'],
    { encoding: null }
  );

  if (res.status !== 0) {
    const errText = res.stderr ? res.stderr.toString('utf8') : '';
    throw new Error(`wrangler kv key get failed (code ${res.status}): ${errText}`);
  }

  let raw = res.stdout;
  if (!raw || raw.length === 0) {
    throw new Error('Empty payload returned from KV');
  }

  // Locate gzip header if wrangler printed any leading bytes
  let gzBuf = raw;
  if (!(raw[0] === 0x1f && raw[1] === 0x8b)) {
    const gzOffset = raw.indexOf(Buffer.from([0x1f, 0x8b, 0x08]));
    if (gzOffset > 0) {
      gzBuf = raw.subarray(gzOffset);
    }
  }

  let jsonText;
  if (gzBuf[0] === 0x1f && gzBuf[1] === 0x8b) {
    jsonText = zlib.gunzipSync(gzBuf).toString('utf8');
  } else {
    jsonText = raw.toString('utf8');
  }

  const parsed = JSON.parse(jsonText);
  fs.mkdirSync(TMP_DIR, { recursive: true });
  fs.writeFileSync(BACKUP_JSON_PATH, JSON.stringify(parsed, null, 2), 'utf8');
  console.log(
    `Saved decompressed backup to ${BACKUP_JSON_PATH} (${(Buffer.byteLength(jsonText) / 1024 / 1024).toFixed(2)} MB, exportedAt=${parsed.exportedAt || parsed.updatedAt || 'unknown'})`
  );
  return parsed;
}

function main() {
  const backup = pullKvBackupJson();
  const collections = backup?.collections;
  if (!collections || typeof collections !== 'object') {
    throw new Error('Invalid backup format: missing .collections object');
  }

  // Ensure CEO account users/fR6YyCmjBYPLeFmoBLoU3oSi2C92 is always present as super_admin
  if (!collections.users || typeof collections.users !== 'object') {
    collections.users = {};
  }
  const ceoUid = 'fR6YyCmjBYPLeFmoBLoU3oSi2C92';
  const existingCeo = collections.users[ceoUid] || {};
  collections.users[ceoUid] = {
    ...existingCeo,
    id: ceoUid,
    email: existingCeo.email || 'fady@inzanathletics.com',
    name: existingCeo.name || 'Fady',
    role: 'super_admin',
    active: true,
    updatedAt: existingCeo.updatedAt || new Date().toISOString(),
  };

  fs.rmSync(CHUNK_DIR, { recursive: true, force: true });
  fs.mkdirSync(CHUNK_DIR, { recursive: true });

  const nowMs = Date.now();
  const chunkFiles = [];
  let currentStatements = [];
  let currentBytes = 0;
  const colCounts = {};

  function flushChunk() {
    if (currentStatements.length === 0) return;
    const fileIndex = String(chunkFiles.length + 1).padStart(4, '0');
    const filePath = path.join(CHUNK_DIR, `seed_${fileIndex}.sql`);
    fs.writeFileSync(filePath, currentStatements.join('\n') + '\n', 'utf8');
    chunkFiles.push(filePath);
    currentStatements = [];
    currentBytes = 0;
  }

  for (const [colPath, docsMap] of Object.entries(collections)) {
    if (!docsMap || typeof docsMap !== 'object') continue;
    const entries = Object.entries(docsMap);
    colCounts[colPath] = entries.length;

    for (const [docId, docData] of entries) {
      if (!docId || docData === undefined || docData === null) continue;
      const jsonStr = compactOversizedDoc(colPath, docId, docData);
      const stmts = buildDocUpsertStatements(colPath, docId, jsonStr, nowMs);
      for (const stmt of stmts) {
        const stmtBytes = Buffer.byteLength(stmt, 'utf8') + 1;
        if (
          currentStatements.length >= MAX_ROWS_PER_FILE ||
          (currentStatements.length > 0 && currentBytes + stmtBytes > MAX_BYTES_PER_FILE)
        ) {
          flushChunk();
        }
        currentStatements.push(stmt);
        currentBytes += stmtBytes;
      }
    }
  }

  // Upsert fs_meta for all seeded collections
  for (const colPath of Object.keys(colCounts)) {
    const stmt = `INSERT INTO fs_meta (col_path, version, updated_at) VALUES ('${sqlEscape(colPath)}', 1, ${nowMs}) ON CONFLICT(col_path) DO UPDATE SET version = CASE WHEN fs_meta.version < 1 THEN 1 ELSE fs_meta.version END, updated_at = excluded.updated_at;`;
    currentStatements.push(stmt);
    currentBytes += Buffer.byteLength(stmt, 'utf8') + 1;
    if (currentStatements.length >= MAX_ROWS_PER_FILE) {
      flushChunk();
    }
  }
  flushChunk();

  console.log('\nKV Collection Counts:');
  for (const [col, count] of Object.entries(colCounts)) {
    console.log(`  - ${col}: ${count}`);
  }
  console.log(`\nGenerated ${chunkFiles.length} SQL chunk file(s). Executing against remote D1 '${D1_DB_NAME}'...`);

  for (let i = 0; i < chunkFiles.length; i++) {
    const filePath = chunkFiles[i];
    const relPath = path.relative(APP_DIR, filePath);
    process.stdout.write(`  [${i + 1}/${chunkFiles.length}] Executing ${relPath}... `);
    const execRes = runWrangler(
      ['d1', 'execute', D1_DB_NAME, '--remote', '--yes', '--file', filePath],
      { encoding: 'utf8' }
    );
    if (execRes.status !== 0) {
      console.log('FAILED');
      console.error(execRes.stdout || '');
      console.error(execRes.stderr || '');
      process.exit(execRes.status || 1);
    }
    console.log('OK');
  }

  console.log('\n✅ KV backup baseline seed into inzan-crm-db completed!');
}

main();
