import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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
const batchSize = Math.max(100, Math.min(10_000, Number(parseArg('batch-size', '5000')) || 5000));
const dryRun = process.argv.includes('--dry-run');

const connectionString =
  process.env.DATABASE_URL_UNPOOLED ||
  process.env.NEON_DATABASE_URL ||
  process.env.DATABASE_URL;

if (!connectionString) {
  console.error('Missing DATABASE_URL_UNPOOLED, NEON_DATABASE_URL, or DATABASE_URL in environment/.env');
  process.exit(1);
}

interface LegacyFsDocRow {
  col_path: string;
  doc_id: string;
  data: unknown;
  created_at: string | number;
  updated_at: string | number;
}

function parseRowData(raw: unknown): Record<string, unknown> {
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  return {};
}

async function main(): Promise<void> {
  const startedAt = Date.now();
  const pool = new Pool({
    connectionString,
    max: 4,
    connectionTimeoutMillis: 15_000,
  });

  const cumulative: NormalizedWriteCounts = {
    clients: 0,
    attendance_logs: 0,
    payments: 0,
    crm_activity_logs: 0,
    class_schedules: 0,
    fs_docs_mt: 0,
  };

  let cursorCol = '';
  let cursorId = '';
  let totalRead = 0;
  let batchNum = 0;

  try {
    const legacyTotalRes = await pool.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM fs_docs`
    );
    const legacyTotal = Number(legacyTotalRes.rows[0]?.cnt || 0);
    console.log(
      `[backfill] Starting idempotent normalized backfill for tenant="${tenantId}" (legacy fs_docs=${legacyTotal}, batchSize=${batchSize}, dryRun=${dryRun})`
    );

    while (true) {
      const pageRes = await pool.query<LegacyFsDocRow>(
        cursorCol === '' && cursorId === ''
          ? `SELECT col_path, doc_id, data, created_at, updated_at
             FROM fs_docs
             ORDER BY col_path ASC, doc_id ASC
             LIMIT $1`
          : `SELECT col_path, doc_id, data, created_at, updated_at
             FROM fs_docs
             WHERE (col_path, doc_id) > ($1, $2)
             ORDER BY col_path ASC, doc_id ASC
             LIMIT $3`,
        cursorCol === '' && cursorId === '' ? [batchSize] : [cursorCol, cursorId, batchSize]
      );

      const rows = pageRes.rows;
      if (rows.length === 0) break;

      batchNum += 1;
      totalRead += rows.length;
      const lastRow = rows[rows.length - 1]!;
      cursorCol = lastRow.col_path;
      cursorId = lastRow.doc_id;

      const normalizedDocs: NormalizedMutationInput[] = rows.map((r) => {
        const createdMs = Number(r.created_at) || Date.now();
        const updatedMs = Number(r.updated_at) || createdMs;
        return {
          col: r.col_path,
          id: r.doc_id,
          data: parseRowData(r.data),
          createdAt: createdMs,
          updatedAt: updatedMs,
        };
      });

      if (!dryRun) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          await client.query(`SELECT set_config('app.current_tenant', $1, true)`, [tenantId]);
          const batchCounts = await upsertNormalizedBatch(
            async (sqlText, params) => {
              await client.query(sqlText, params);
            },
            tenantId,
            normalizedDocs,
            { chunkSize: 500, bumpMetaMt: false }
          );
          await client.query('COMMIT');

          cumulative.clients += batchCounts.clients;
          cumulative.attendance_logs += batchCounts.attendance_logs;
          cumulative.payments += batchCounts.payments;
          cumulative.crm_activity_logs += batchCounts.crm_activity_logs;
          cumulative.class_schedules += batchCounts.class_schedules;
          cumulative.fs_docs_mt += batchCounts.fs_docs_mt;
        } catch (err) {
          await client.query('ROLLBACK').catch(() => {});
          throw err;
        } finally {
          client.release();
        }
      }

      console.log(
        `[backfill] Batch #${batchNum}: processed ${totalRead}/${legacyTotal} (${Math.round(
          (totalRead / Math.max(1, legacyTotal)) * 100
        )}%) — cursor=(${cursorCol}, ${cursorId})`
      );
    }

    // Sync fs_meta -> fs_meta_mt
    if (!dryRun) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(`SELECT set_config('app.current_tenant', $1, true)`, [tenantId]);
        await client.query(
          `INSERT INTO fs_meta_mt (tenant_id, col_path, version, updated_at)
           SELECT $1, col_path, version, updated_at
           FROM fs_meta
           ON CONFLICT (tenant_id, col_path) DO UPDATE SET
             version = GREATEST(fs_meta_mt.version, EXCLUDED.version),
             updated_at = GREATEST(fs_meta_mt.updated_at, EXCLUDED.updated_at)`,
          [tenantId]
        );
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    }

    // Verification query under tenant RLS context
    const verifyClient = await pool.connect();
    try {
      await verifyClient.query('BEGIN');
      await verifyClient.query(`SELECT set_config('app.current_tenant', $1, true)`, [tenantId]);

      const [legacyBreakRes, normCountsRes] = await Promise.all([
        verifyClient.query<{ bucket: string; cnt: string }>(
          `SELECT
             CASE
               WHEN col_path = 'clients' THEN 'clients'
               WHEN col_path = 'attendance' OR col_path LIKE 'clients/%/attendance_history' THEN 'attendance_logs'
               WHEN col_path = 'payments' THEN 'payments'
               WHEN col_path = 'callCenterLog' OR col_path LIKE 'clients/%/interactions' OR col_path LIKE 'clients/%/comments' THEN 'crm_activity_logs'
               WHEN col_path = 'classSchedules' THEN 'class_schedules'
               ELSE 'fs_docs_mt'
             END AS bucket,
             COUNT(*)::text AS cnt
           FROM fs_docs
           GROUP BY bucket
           ORDER BY bucket`
        ),
        verifyClient.query<{ tbl: string; cnt: string }>(
          `SELECT 'clients' AS tbl, COUNT(*)::text AS cnt FROM clients
           UNION ALL SELECT 'attendance_logs', COUNT(*)::text FROM attendance_logs
           UNION ALL SELECT 'payments', COUNT(*)::text FROM payments
           UNION ALL SELECT 'crm_activity_logs', COUNT(*)::text FROM crm_activity_logs
           UNION ALL SELECT 'class_schedules', COUNT(*)::text FROM class_schedules
           UNION ALL SELECT 'fs_docs_mt', COUNT(*)::text FROM fs_docs_mt
           UNION ALL SELECT 'fs_meta_mt', COUNT(*)::text FROM fs_meta_mt`
        ),
      ]);
      await verifyClient.query('COMMIT');

      const legacyByBucket: Record<string, number> = {};
      for (const r of legacyBreakRes.rows) legacyByBucket[r.bucket] = Number(r.cnt);
      const normalizedTableCounts: Record<string, number> = {};
      for (const r of normCountsRes.rows) normalizedTableCounts[r.tbl] = Number(r.cnt);

      console.log(
        JSON.stringify(
          {
            ok: true,
            tenantId,
            dryRun,
            durationSec: Math.round(((Date.now() - startedAt) / 1000) * 10) / 10,
            totalLegacyRead: totalRead,
            upsertedInRun: cumulative,
            legacyExpectedBuckets: legacyByBucket,
            normalizedVerifiedCounts: normalizedTableCounts,
          },
          null,
          2
        )
      );
    } finally {
      verifyClient.release();
    }
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('[backfill] Fatal error:', err);
  process.exit(1);
});
