import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { Pool } from 'pg';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '../../..');

// Load .env (and .env.local if present) without overriding pre-set process env vars
for (const envFile of ['.env.local', '.env']) {
  const fullPath = path.join(repoRoot, envFile);
  if (fs.existsSync(fullPath)) {
    dotenv.config({ path: fullPath, override: false });
  }
}

const directUrl = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!directUrl) {
  console.error('Missing DATABASE_URL_UNPOOLED or DATABASE_URL in environment/.env');
  process.exit(1);
}

const sqlPath = path.resolve(__dirname, '../migrations/postgres/0001_firestore_compat.sql');
const migrationSql = fs.readFileSync(sqlPath, 'utf8');

const pool = new Pool({
  connectionString: directUrl,
  max: 2,
});

try {
  await pool.query(migrationSql);
  const res = await pool.query(
    `SELECT table_name
     FROM information_schema.tables
     WHERE table_schema = 'public'
       AND table_name IN ('fs_docs', 'fs_meta')
     ORDER BY table_name ASC`
  );
  const tables = res.rows.map((r) => r.table_name);
  if (!tables.includes('fs_docs') || !tables.includes('fs_meta')) {
    throw new Error(`Expected fs_docs and fs_meta, found: ${tables.join(', ')}`);
  }
  console.log(
    JSON.stringify({
      ok: true,
      applied: '0001_firestore_compat.sql',
      tables,
      usedUnpooled: Boolean(process.env.DATABASE_URL_UNPOOLED),
    })
  );
} finally {
  await pool.end();
}
