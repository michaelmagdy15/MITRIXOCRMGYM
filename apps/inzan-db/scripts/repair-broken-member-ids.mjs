import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { Pool } from 'pg';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '../../..');

for (const envFile of ['.env.local', '.env']) {
  const fullPath = path.join(repoRoot, envFile);
  if (fs.existsSync(fullPath)) {
    dotenv.config({ path: fullPath, override: false });
  }
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 3 });

function cleanStr(val) {
  if (val === null || val === undefined || typeof val === 'object') return '';
  const s = String(val).replace(/^#/, '').trim();
  if (!s || s === '{}' || s === 'null' || s === 'undefined' || s.includes('[object Object]')) {
    return '';
  }
  return s;
}

try {
  const res = await pool.query(
    `SELECT doc_id, data
     FROM fs_docs
     WHERE col_path = 'clients'
       AND (
         jsonb_typeof(data->'memberId') = 'object'
         OR data->>'memberId' LIKE '%[object Object]%'
         OR data->>'barcode' LIKE '%[object Object]%'
         OR (data->'secondaryBarcodes')::text ILIKE '%[object Object]%'
       )`
  );

  let repaired = 0;
  const nowMs = Date.now();
  for (const row of res.rows) {
    const data = typeof row.data === 'string' ? JSON.parse(row.data) : { ...row.data };
    const cleanSec = Array.isArray(data.secondaryBarcodes)
      ? Array.from(new Set(data.secondaryBarcodes.map(cleanStr).filter(Boolean)))
      : [];
    const letterSec = cleanSec.find((c) => /^[qcpo]\s*-?\s*\d+$/i.test(c));
    const cleanBc = cleanStr(data.barcode);
    const cleanMc = cleanStr(data.memberCode);
    const cleanCard = cleanStr(data.cardId);
    const cleanRg = cleanStr(data.redgitsId);
    const prevMid = cleanStr(data.memberId);

    const nextMid =
      (prevMid && /^[qcpo]\s*-?\s*\d+$/i.test(prevMid) ? prevMid.toUpperCase() : '') ||
      (cleanBc && /^[qcpo]\s*-?\s*\d+$/i.test(cleanBc) ? cleanBc.toUpperCase() : '') ||
      (letterSec ? letterSec.toUpperCase() : '') ||
      prevMid ||
      cleanBc ||
      cleanMc ||
      cleanCard ||
      cleanRg;

    if (nextMid) {
      data.memberId = nextMid;
    } else {
      delete data.memberId;
    }

    const nextBc =
      (cleanBc && /^[qcpo]\s*-?\s*\d+$/i.test(cleanBc) ? cleanBc.toUpperCase() : '') ||
      (letterSec ? letterSec.toUpperCase() : '') ||
      cleanBc ||
      nextMid;
    if (nextBc) {
      data.barcode = nextBc;
    } else {
      delete data.barcode;
    }

    const finalSec = Array.from(
      new Set([
        ...cleanSec,
        ...(nextMid ? [nextMid] : []),
        ...(cleanMc ? [cleanMc] : []),
      ])
    );
    data.secondaryBarcodes = finalSec;
    data.updatedAt = new Date(nowMs).toISOString();

    await pool.query(
      `UPDATE fs_docs SET data = $1::jsonb, updated_at = $2 WHERE col_path = 'clients' AND doc_id = $3`,
      [JSON.stringify(data), nowMs, row.doc_id]
    );
    repaired += 1;
  }

  console.log(JSON.stringify({ ok: true, foundCorrupted: res.rows.length, repaired }));
} finally {
  await pool.end();
}
