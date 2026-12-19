import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import dotenv from 'dotenv';
import { Pool } from 'pg';
import {
  upsertNormalizedBatch,
  type NormalizedMutationInput,
  type NormalizedWriteCounts,
} from '../shared/normalizedPgWriter';
import { normalizeTenantId } from '../worker/pgClient';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '../../..');
const workerDir = path.resolve(__dirname, '..');
const wranglerBin = path.join(workerDir, 'node_modules/wrangler/bin/wrangler.js');

for (const envFile of ['.env.local', '.env']) {
  const fullPath = path.join(repoRoot, envFile);
  if (fs.existsSync(fullPath)) {
    dotenv.config({ path: fullPath, override: false });
  }
}

function parseArg(flag: string, fallback: string): string {
  const prefix = `--${flag}=`;
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length).trim() : fallback;
}

const tenantId = normalizeTenantId(parseArg('tenant', 'inzanathletics'));
const batchSize = Math.max(200, Math.min(3000, Number(parseArg('batch-size', '1500')) || 1500));
const softStopMb = Math.max(100, Math.min(500, Number(parseArg('soft-stop-mb', '470')) || 470));
const truncateLegacyThresholdMb = Math.max(
  100,
  Math.min(480, Number(parseArg('truncate-legacy-mb', '420')) || 420)
);
const dryRun = process.argv.includes('--dry-run');
const skipStage1 = process.argv.includes('--skip-stage1');
const skipCallCenter = process.argv.includes('--skip-callcenter');
const skipStage2 = process.argv.includes('--skip-stage2');
const skipStage3 = process.argv.includes('--skip-stage3');

const connectionString =
  process.env.DATABASE_URL_UNPOOLED ||
  process.env.NEON_DATABASE_URL ||
  process.env.DATABASE_URL;

if (!connectionString) {
  console.error('Missing DATABASE_URL_UNPOOLED, NEON_DATABASE_URL, or DATABASE_URL in environment/.env');
  process.exit(1);
}

interface D1DocRow {
  col_path: string;
  doc_id: string;
  data: unknown;
  created_at: number | string;
  updated_at: number | string;
}

function escapeSqlLiteral(val: string): string {
  return String(val).replace(/'/g, "''");
}

function runD1Sql<T = Record<string, unknown>>(sql: string): T[] {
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
  if (entry && entry.success === false) {
    throw new Error(`D1 query failed: ${JSON.stringify(entry)}`);
  }
  return (entry?.results ?? []) as T[];
}

function parseRowData(raw: unknown): Record<string, unknown> {
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  return {};
}

async function getNeonDbSizeBytes(pool: Pool): Promise<number> {
  const res = await pool.query<{ size_bytes: string }>(
    `SELECT pg_database_size(current_database())::text AS size_bytes`
  );
  return Number(res.rows[0]?.size_bytes || 0);
}

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function writeBatchToNeon(
  pool: Pool,
  docs: NormalizedMutationInput[]
): Promise<NormalizedWriteCounts> {
  if (docs.length === 0 || dryRun) {
    return {
      clients: 0,
      attendance_logs: 0,
      payments: 0,
      crm_activity_logs: 0,
      class_schedules: 0,
      fs_docs_mt: 0,
    };
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL ROLE mitrixo_tenant_app`);
    await client.query(`SELECT set_config('app.current_tenant', $1, true)`, [tenantId]);
    const counts = await upsertNormalizedBatch(
      async (sqlText, params) => {
        await client.query(sqlText, params);
      },
      tenantId,
      docs,
      { chunkSize: 500, bumpMetaMt: false }
    );
    await client.query('COMMIT');
    return counts;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

interface StreamOptions {
  label: string;
  baseWhere: string;
  limit: number;
  checkSizeEveryBatches?: number;
}

async function streamD1FilterToNeon(
  pool: Pool,
  cumulative: NormalizedWriteCounts,
  opts: StreamOptions
): Promise<{ rowsSynced: number; stoppedOnSizeLimit: boolean; dbSizeBytes: number }> {
  let cursorCol = '';
  let cursorId = '';
  let hasCursor = false;
  let batchNum = 0;
  let rowsSynced = 0;
  let stoppedOnSizeLimit = false;
  let currentSizeBytes = await getNeonDbSizeBytes(pool);
  const softStopBytes = softStopMb * 1024 * 1024;
  const checkEvery = opts.checkSizeEveryBatches ?? 3;

  while (true) {
    if (currentSizeBytes >= softStopBytes) {
      console.warn(
        `[sync] Reached soft-stop size limit (${formatMb(currentSizeBytes)} >= ${softStopMb} MB) during "${opts.label}". Pausing cleanly.`
      );
      stoppedOnSizeLimit = true;
      break;
    }

    const cursorClause = hasCursor
      ? ` AND (col_path > '${escapeSqlLiteral(cursorCol)}' OR (col_path = '${escapeSqlLiteral(
          cursorCol
        )}' AND doc_id > '${escapeSqlLiteral(cursorId)}'))`
      : '';
    const sql = `SELECT col_path, doc_id, data, created_at, updated_at FROM fs_docs WHERE (${opts.baseWhere})${cursorClause} ORDER BY col_path ASC, doc_id ASC LIMIT ${opts.limit}`;
    const rows = runD1Sql<D1DocRow>(sql);
    if (rows.length === 0) break;

    batchNum += 1;
    rowsSynced += rows.length;
    const last = rows[rows.length - 1]!;
    cursorCol = String(last.col_path);
    cursorId = String(last.doc_id);
    hasCursor = true;

    const docs: NormalizedMutationInput[] = rows.map((r) => {
      const createdAt = Number(r.created_at) || Date.now();
      const updatedAt = Number(r.updated_at) || createdAt;
      return {
        col: String(r.col_path),
        id: String(r.doc_id),
        data: parseRowData(r.data),
        createdAt,
        updatedAt,
      };
    });

    const wrote = await writeBatchToNeon(pool, docs);
    cumulative.clients += wrote.clients;
    cumulative.attendance_logs += wrote.attendance_logs;
    cumulative.payments += wrote.payments;
    cumulative.crm_activity_logs += wrote.crm_activity_logs;
    cumulative.class_schedules += wrote.class_schedules;
    cumulative.fs_docs_mt += wrote.fs_docs_mt;

    if (batchNum % checkEvery === 0 || rows.length < opts.limit) {
      currentSizeBytes = await getNeonDbSizeBytes(pool);
    }

    console.log(
      `[sync:${opts.label}] Batch #${batchNum}: +${rows.length} rows (total=${rowsSynced}, dbSize=${formatMb(
        currentSizeBytes
      )}, cursor=${cursorCol}/${cursorId})`
    );
  }

  currentSizeBytes = await getNeonDbSizeBytes(pool);
  return { rowsSynced, stoppedOnSizeLimit, dbSizeBytes: currentSizeBytes };
}

async function getD1ExactCounts(): Promise<Record<string, number>> {
  const queries = [
    { key: 'clients', sql: `SELECT COUNT(*) AS cnt FROM fs_docs WHERE col_path = 'clients'` },
    { key: 'payments', sql: `SELECT COUNT(*) AS cnt FROM fs_docs WHERE col_path = 'payments'` },
    {
      key: 'classSchedules',
      sql: `SELECT COUNT(*) AS cnt FROM fs_docs WHERE col_path = 'classSchedules'`,
    },
    {
      key: 'fs_docs_mt_stage1',
      sql: `SELECT COUNT(*) AS cnt FROM fs_docs WHERE col_path NOT IN ('clients','payments','classSchedules','callCenterLog','attendance') AND col_path NOT LIKE '%/comments' AND col_path NOT LIKE '%/interactions' AND col_path NOT LIKE '%/attendance_history'`,
    },
    {
      key: 'callCenterLog',
      sql: `SELECT COUNT(*) AS cnt FROM fs_docs WHERE col_path = 'callCenterLog'`,
    },
    {
      key: 'subcollections_crm',
      sql: `SELECT COUNT(*) AS cnt FROM fs_docs WHERE col_path LIKE '%/comments' OR col_path LIKE '%/interactions'`,
    },
    {
      key: 'attendance',
      sql: `SELECT COUNT(*) AS cnt FROM fs_docs WHERE col_path = 'attendance'`,
    },
    {
      key: 'attendance_history_skipped',
      sql: `SELECT COUNT(*) AS cnt FROM fs_docs WHERE col_path LIKE '%/attendance_history'`,
    },
  ];

  const out: Record<string, number> = {};
  for (const q of queries) {
    const res = runD1Sql<{ cnt: number }>(q.sql);
    out[q.key] = Number(res[0]?.cnt ?? 0);
  }
  return out;
}

async function getNeonNormalizedCounts(pool: Pool): Promise<Record<string, number>> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL ROLE mitrixo_tenant_app`);
    await client.query(`SELECT set_config('app.current_tenant', $1, true)`, [tenantId]);
    const q = await client.query<{
      clients: string;
      payments: string;
      class_schedules: string;
      fs_docs_mt: string;
      fs_meta_mt: string;
      crm_activity_logs: string;
      attendance_logs: string;
    }>(`
      SELECT
        (SELECT COUNT(*) FROM clients WHERE tenant_id = $1)::text AS clients,
        (SELECT COUNT(*) FROM payments WHERE tenant_id = $1)::text AS payments,
        (SELECT COUNT(*) FROM class_schedules WHERE tenant_id = $1)::text AS class_schedules,
        (SELECT COUNT(*) FROM fs_docs_mt WHERE tenant_id = $1)::text AS fs_docs_mt,
        (SELECT COUNT(*) FROM fs_meta_mt WHERE tenant_id = $1)::text AS fs_meta_mt,
        (SELECT COUNT(*) FROM crm_activity_logs WHERE tenant_id = $1)::text AS crm_activity_logs,
        (SELECT COUNT(*) FROM attendance_logs WHERE tenant_id = $1)::text AS attendance_logs
    `, [tenantId]);
    await client.query('COMMIT');
    const row = q.rows[0]!;
    return {
      clients: Number(row.clients),
      payments: Number(row.payments),
      class_schedules: Number(row.class_schedules),
      fs_docs_mt: Number(row.fs_docs_mt),
      fs_meta_mt: Number(row.fs_meta_mt),
      crm_activity_logs: Number(row.crm_activity_logs),
      attendance_logs: Number(row.attendance_logs),
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function main(): Promise<void> {
  const startedAt = Date.now();
  const isLocalDb =
    connectionString.includes('localhost') || connectionString.includes('127.0.0.1');
  const pool = new Pool({
    connectionString,
    max: 4,
    connectionTimeoutMillis: 20_000,
    ...(isLocalDb ? {} : { ssl: { rejectUnauthorized: false } }),
  });

  const cumulative: NormalizedWriteCounts = {
    clients: 0,
    attendance_logs: 0,
    payments: 0,
    crm_activity_logs: 0,
    class_schedules: 0,
    fs_docs_mt: 0,
  };

  try {
    const initialSizeBytes = await getNeonDbSizeBytes(pool);
    console.log(
      `[sync] Starting D1 -> Neon normalized sync for tenant="${tenantId}" (batchSize=${batchSize}, softStop=${softStopMb} MB, initialDbSize=${formatMb(
        initialSizeBytes
      )}, dryRun=${dryRun})`
    );

    const d1Counts = await getD1ExactCounts();
    console.log('[sync] D1 source row counts:', JSON.stringify(d1Counts));

    // Sync fs_meta -> fs_meta_mt
    const metaRows = runD1Sql<{ col_path: string; version: number; updated_at: number }>(
      `SELECT col_path, version, updated_at FROM fs_meta`
    );
    if (!dryRun && metaRows.length > 0) {
      const cols = metaRows.map((r) => String(r.col_path));
      const versions = metaRows.map((r) => Number(r.version) || 1);
      const updatedAts = metaRows.map((r) => Number(r.updated_at) || Date.now());
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(`SET LOCAL ROLE mitrixo_tenant_app`);
        await client.query(`SELECT set_config('app.current_tenant', $1, true)`, [tenantId]);
        await client.query(
          `INSERT INTO fs_meta_mt (tenant_id, col_path, version, updated_at)
           SELECT $1, t.col_path, t.version, t.updated_at
           FROM UNNEST($2::text[], $3::bigint[], $4::bigint[])
             AS t(col_path, version, updated_at)
           ON CONFLICT (tenant_id, col_path) DO UPDATE SET
             version = GREATEST(fs_meta_mt.version, EXCLUDED.version),
             updated_at = GREATEST(fs_meta_mt.updated_at, EXCLUDED.updated_at)`,
          [tenantId, cols, versions, updatedAts]
        );
        await client.query('COMMIT');
        console.log(`[sync] Synced ${metaRows.length} fs_meta rows -> fs_meta_mt`);
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    }

    // STAGE 1: Core priority collections (clients, payments, classSchedules, and all other non-log/non-attendance collections)
    // Optional --since-ms=<epoch ms>: only copy rows changed in D1 after that time (incremental top-up).
    const sinceMs = Number(parseArg('since-ms', '0')) || 0;
    const sinceClause = sinceMs > 0 ? ` AND updated_at > ${sinceMs}` : '';
    const stage1Targets: Array<{ label: string; where: string; limit: number }> = [
      { label: 'clients', where: `col_path = 'clients'${sinceClause}`, limit: Math.min(batchSize, 1200) },
      { label: 'payments', where: `col_path = 'payments'${sinceClause}`, limit: batchSize },
      { label: 'classSchedules', where: `col_path = 'classSchedules'${sinceClause}`, limit: batchSize },
      {
        label: 'fs_docs_mt_stage1',
        where: `col_path NOT IN ('clients','payments','classSchedules','callCenterLog','attendance') AND col_path NOT LIKE '%/comments' AND col_path NOT LIKE '%/interactions' AND col_path NOT LIKE '%/attendance_history'${sinceClause}`,
        limit: batchSize,
      },
    ];

    let stopped = false;
    if (!skipStage1) {
      for (const target of stage1Targets) {
        if (stopped) break;
        const res = await streamD1FilterToNeon(pool, cumulative, {
          label: target.label,
          baseWhere: target.where,
          limit: target.limit,
          checkSizeEveryBatches: 2,
        });
        if (res.stoppedOnSizeLimit) {
          stopped = true;
        }
      }
    }

    const postStage1Counts = await getNeonNormalizedCounts(pool);
    const postStage1Size = await getNeonDbSizeBytes(pool);
    console.log('[sync] Post-Stage 1 Neon counts:', JSON.stringify(postStage1Counts));
    console.log(`[sync] Post-Stage 1 Neon DB size: ${formatMb(postStage1Size)}`);

    const stage1ParityOk =
      postStage1Counts.clients >= d1Counts.clients &&
      postStage1Counts.payments >= d1Counts.payments &&
      postStage1Counts.class_schedules >= d1Counts.classSchedules &&
      postStage1Counts.fs_docs_mt >= d1Counts.fs_docs_mt_stage1;
    console.log(`[sync] Stage 1 Core Parity Achieved: ${stage1ParityOk}`);

    // Free legacy 53 MB fs_docs only if Stage 1 has 100% parity and we are approaching threshold
    if (!dryRun && !stopped && stage1ParityOk && postStage1Size >= truncateLegacyThresholdMb * 1024 * 1024) {
      const legacyCheck = await pool.query<{ exists: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'fs_docs') AS exists`
      );
      if (legacyCheck.rows[0]?.exists) {
        console.log(
          `[sync] Stage 1 100% verified and DB size (${formatMb(
            postStage1Size
          )}) >= ${truncateLegacyThresholdMb} MB. Truncating legacy fs_docs to reclaim space...`
        );
        await pool.query(`TRUNCATE TABLE fs_docs`);
        const afterTruncSize = await getNeonDbSizeBytes(pool);
        console.log(`[sync] Neon DB size after TRUNCATE fs_docs: ${formatMb(afterTruncSize)}`);
      }
    }

    // STAGE 2: CRM Activity Logs (callCenterLog, comments, interactions)
    if (!stopped && !skipStage2) {
      const stage2Targets = [
        ...(!skipCallCenter
          ? [{ label: 'callCenterLog', where: `col_path = 'callCenterLog'`, limit: batchSize }]
          : []),
        {
          label: 'crm_subcollections',
          where: `col_path LIKE '%/comments' OR col_path LIKE '%/interactions'`,
          limit: batchSize,
        },
      ];
      for (const target of stage2Targets) {
        if (stopped) break;
        const res = await streamD1FilterToNeon(pool, cumulative, {
          label: target.label,
          baseWhere: target.where,
          limit: target.limit,
          checkSizeEveryBatches: 3,
        });
        if (res.stoppedOnSizeLimit) stopped = true;
      }
    }

    // STAGE 3: Top-level attendance (skipping redundant clients/*/attendance_history)
    if (!stopped && !skipStage3) {
      const res = await streamD1FilterToNeon(pool, cumulative, {
        label: 'attendance',
        baseWhere: `col_path = 'attendance'`,
        limit: batchSize,
        checkSizeEveryBatches: 3,
      });
      if (res.stoppedOnSizeLimit) stopped = true;
    }

    const finalCounts = await getNeonNormalizedCounts(pool);
    const finalSize = await getNeonDbSizeBytes(pool);
    const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);

    console.log('\n=== D1 -> NEON NORMALIZED SYNC REPORT ===');
    console.log(`Elapsed: ${elapsedSec}s | Soft-stop triggered: ${stopped}`);
    console.log(`Neon DB Size: ${formatMb(finalSize)}`);
    console.log('D1 Source Counts:  ', JSON.stringify(d1Counts));
    console.log('Neon Target Counts:', JSON.stringify(finalCounts));
    console.log('Upserted This Run: ', JSON.stringify(cumulative));
    console.log(
      `Core Parity (clients=${finalCounts.clients}/${d1Counts.clients}, payments=${finalCounts.payments}/${d1Counts.payments}, class_schedules=${finalCounts.class_schedules}/${d1Counts.classSchedules}, fs_docs_mt=${finalCounts.fs_docs_mt}/${d1Counts.fs_docs_mt_stage1}): ${
        finalCounts.clients >= d1Counts.clients &&
        finalCounts.payments >= d1Counts.payments &&
        finalCounts.class_schedules >= d1Counts.classSchedules &&
        finalCounts.fs_docs_mt >= d1Counts.fs_docs_mt_stage1
      }`
    );
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('[sync] Fatal error:', err);
  process.exit(1);
});
