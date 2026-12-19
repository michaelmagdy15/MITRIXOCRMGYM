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

const migrationsDir = path.resolve(__dirname, '../migrations/postgres');
const migrationFiles = fs
  .readdirSync(migrationsDir)
  .filter((f) => f.endsWith('.sql'))
  .sort();

const isLocalDb =
  directUrl.includes('localhost') || directUrl.includes('127.0.0.1');

const pool = new Pool({
  connectionString: directUrl,
  max: 2,
  ...(isLocalDb ? {} : { ssl: { rejectUnauthorized: false } }),
});

try {
  for (const file of migrationFiles) {
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    await pool.query(sql);
  }
  const res = await pool.query(
    `SELECT table_name
     FROM information_schema.tables
     WHERE table_schema = 'public'
       AND table_name IN (
         'fs_docs', 'fs_meta',
         'tenants', 'branches', 'clients', 'attendance_logs',
         'class_schedules', 'class_bookings', 'payments',
         'crm_activity_logs', 'fs_docs_mt', 'fs_meta_mt'
       )
     ORDER BY table_name ASC`
  );
  const tables = res.rows.map((r) => r.table_name);
  if (!tables.includes('fs_docs') || !tables.includes('tenants') || !tables.includes('clients')) {
    throw new Error(`Expected core & multi-tenant tables, found: ${tables.join(', ')}`);
  }
  console.log(
    JSON.stringify({
      ok: true,
      applied: migrationFiles,
      tables,
      usedUnpooled: Boolean(process.env.DATABASE_URL_UNPOOLED),
    })
  );
} finally {
  await pool.end();
}
