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

const CANONICAL_COACHES = [
  {
    userId: '2FhKL2cfyuMSKtxj4bztPpd5I6y2',
    name: 'Beezo',
    email: 'bezo@inzan.com',
    role: 'fitness_manager',
    isFitnessManager: true,
    coachId: 'COACH-014',
    department: 'Fitness',
    coachDocId: 'redgits-staff-10',
  },
  {
    userId: 'eIEG0YyqirhaR3H0Ca4AjhHh0I32',
    name: 'Akram',
    email: 'Akram@inzan.com',
    role: 'coach',
    isFitnessManager: false,
    coachId: 'COACH-013',
    department: 'Fitness',
    coachDocId: 'redgits-staff-72',
  },
  {
    userId: 'qwyzE5PwPdfIY3i0HMrzYZqfwt72',
    name: 'Ahmed',
    email: 'Ahmed@inzan.com',
    role: 'coach',
    isFitnessManager: false,
    coachId: 'COACH-010',
    department: 'Fitness',
    coachDocId: 'csihyCMkxqvtq9nehf36',
  },
  {
    userId: 'cu6zPhPBC9UY6ObZaYXHBTWsAa23',
    name: 'Mohamed Khaled',
    email: 'MK@inzan.com',
    role: 'coach',
    isFitnessManager: false,
    coachId: 'COACH-016',
    department: 'Fitness',
    coachDocId: 'O61tRlmoZ8YpcXv7rsFf',
  },
  {
    userId: 'KoiOrr02gAdnqQjh9qObBRrNk6O2',
    name: 'Kogy',
    email: 'kogy@inzan.com',
    role: 'coach',
    isFitnessManager: false,
    coachId: 'STAFF-030',
    department: 'Fitness',
    coachDocId: 'redgits-staff-30',
  },
  {
    userId: 'lTEDJ23DmRWoWfumvlSyrPebarC2',
    name: 'Ezzat',
    email: 'ezzat@inzan.com',
    role: 'coach',
    isFitnessManager: false,
    coachId: 'STAFF-128',
    department: 'Fitness',
    coachDocId: 'redgits-staff-128',
  },
  {
    userId: 'tJbANCoEfeQFmg7CdMHfzF5jFnA3',
    name: 'Moaz',
    email: 'moaz@inzan.com',
    role: 'coach',
    isFitnessManager: false,
    coachId: 'STAFF-033',
    department: 'Fitness',
    coachDocId: 'redgits-staff-33',
  },
  {
    userId: 'mH5Q8hxKnVZi83809x6xBY26RhS2',
    name: 'Marwan Farid',
    email: 'marwanj@inzan.com',
    role: 'coach',
    isFitnessManager: false,
    coachId: 'STAFF-093',
    department: 'Fitness',
    coachDocId: 'redgits-staff-93',
  },
];

const CANONICAL_BY_USER_ID = new Map(CANONICAL_COACHES.map((c) => [c.userId, c]));

// Map any duplicate/placeholder userId, coachDocId, or placeholder email -> canonical coach
const REMAP_BY_ANY_ID = new Map([
  ['WZsiqoexL6RJfQLXiJCMLjKm8ce2', CANONICAL_BY_USER_ID.get('qwyzE5PwPdfIY3i0HMrzYZqfwt72')],
  ['dKnpr7KiHdaK0ylsUd9ohqIzVJ72', CANONICAL_BY_USER_ID.get('qwyzE5PwPdfIY3i0HMrzYZqfwt72')],
  ['csihyCMkxqvtq9nehf36', CANONICAL_BY_USER_ID.get('qwyzE5PwPdfIY3i0HMrzYZqfwt72')],
  ['qwyzE5PwPdfIY3i0HMrzYZqfwt72', CANONICAL_BY_USER_ID.get('qwyzE5PwPdfIY3i0HMrzYZqfwt72')],

  ['9qrlPEV9ROMtHyU9rsd82WGxZ3P2', CANONICAL_BY_USER_ID.get('KoiOrr02gAdnqQjh9qObBRrNk6O2')],
  ['redgits-staff-30', CANONICAL_BY_USER_ID.get('KoiOrr02gAdnqQjh9qObBRrNk6O2')],
  ['KoiOrr02gAdnqQjh9qObBRrNk6O2', CANONICAL_BY_USER_ID.get('KoiOrr02gAdnqQjh9qObBRrNk6O2')],

  ['TVXWX7mamKe8IR2w7JGhPh3jfee2', CANONICAL_BY_USER_ID.get('tJbANCoEfeQFmg7CdMHfzF5jFnA3')],
  ['redgits-staff-33', CANONICAL_BY_USER_ID.get('tJbANCoEfeQFmg7CdMHfzF5jFnA3')],
  ['tJbANCoEfeQFmg7CdMHfzF5jFnA3', CANONICAL_BY_USER_ID.get('tJbANCoEfeQFmg7CdMHfzF5jFnA3')],

  ['h8HTAijrDrgNzT6USGbHVMqKROY2', CANONICAL_BY_USER_ID.get('lTEDJ23DmRWoWfumvlSyrPebarC2')],
  ['redgits-staff-128', CANONICAL_BY_USER_ID.get('lTEDJ23DmRWoWfumvlSyrPebarC2')],
  ['lTEDJ23DmRWoWfumvlSyrPebarC2', CANONICAL_BY_USER_ID.get('lTEDJ23DmRWoWfumvlSyrPebarC2')],

  ['FS8CZXkiEaOO5TGePFtho8YdX9F3', CANONICAL_BY_USER_ID.get('cu6zPhPBC9UY6ObZaYXHBTWsAa23')],
  ['O61tRlmoZ8YpcXv7rsFf', CANONICAL_BY_USER_ID.get('cu6zPhPBC9UY6ObZaYXHBTWsAa23')],
  ['cu6zPhPBC9UY6ObZaYXHBTWsAa23', CANONICAL_BY_USER_ID.get('cu6zPhPBC9UY6ObZaYXHBTWsAa23')],

  ['qeEVXXdNNcVUhnEvo8M2xrFy4vi2', CANONICAL_BY_USER_ID.get('eIEG0YyqirhaR3H0Ca4AjhHh0I32')],
  ['sSL0TuKz0LT4yqjABWdzr3zmmSN2', CANONICAL_BY_USER_ID.get('eIEG0YyqirhaR3H0Ca4AjhHh0I32')],
  ['redgits-staff-72', CANONICAL_BY_USER_ID.get('eIEG0YyqirhaR3H0Ca4AjhHh0I32')],
  ['eIEG0YyqirhaR3H0Ca4AjhHh0I32', CANONICAL_BY_USER_ID.get('eIEG0YyqirhaR3H0Ca4AjhHh0I32')],

  ['vFCaxJgtIZZvatYL2mkNwiGufHH2', CANONICAL_BY_USER_ID.get('2FhKL2cfyuMSKtxj4bztPpd5I6y2')],
  ['redgits-staff-84', CANONICAL_BY_USER_ID.get('2FhKL2cfyuMSKtxj4bztPpd5I6y2')],
  ['redgits-staff-10', CANONICAL_BY_USER_ID.get('2FhKL2cfyuMSKtxj4bztPpd5I6y2')],
  ['2FhKL2cfyuMSKtxj4bztPpd5I6y2', CANONICAL_BY_USER_ID.get('2FhKL2cfyuMSKtxj4bztPpd5I6y2')],

  ['redgits-staff-93', CANONICAL_BY_USER_ID.get('mH5Q8hxKnVZi83809x6xBY26RhS2')],
  ['mH5Q8hxKnVZi83809x6xBY26RhS2', CANONICAL_BY_USER_ID.get('mH5Q8hxKnVZi83809x6xBY26RhS2')],
]);

const REMAP_BY_EMAIL = new Map([
  ['inzanathletics-coach-ahmed-009@mitrixogymcrm-coach.local', CANONICAL_BY_USER_ID.get('qwyzE5PwPdfIY3i0HMrzYZqfwt72')],
  ['inzanathletics-coach-ahmed-011@mitrixogymcrm-coach.local', CANONICAL_BY_USER_ID.get('qwyzE5PwPdfIY3i0HMrzYZqfwt72')],
  ['inzanathletics-coach-kogy-030@mitrixogymcrm-coach.local', CANONICAL_BY_USER_ID.get('KoiOrr02gAdnqQjh9qObBRrNk6O2')],
  ['inzanathletics-coach-moaz-033@mitrixogymcrm-coach.local', CANONICAL_BY_USER_ID.get('tJbANCoEfeQFmg7CdMHfzF5jFnA3')],
  ['inzanathletics-coach-ahmed-128@mitrixogymcrm-coach.local', CANONICAL_BY_USER_ID.get('lTEDJ23DmRWoWfumvlSyrPebarC2')],
  ['inzanathletics-coach-mohamed-015@mitrixogymcrm-coach.local', CANONICAL_BY_USER_ID.get('cu6zPhPBC9UY6ObZaYXHBTWsAa23')],
  ['coach.coach-013@mitrixogymcrm-coach.local', CANONICAL_BY_USER_ID.get('eIEG0YyqirhaR3H0Ca4AjhHh0I32')],
  ['inzanathletics-coach-begad-084@mitrixogymcrm-coach.local', CANONICAL_BY_USER_ID.get('2FhKL2cfyuMSKtxj4bztPpd5I6y2')],
]);

const DUPLICATE_USER_IDS_TO_DELETE = [
  'MJ9KdNC6EqOid2G1SECBuBgXz2C3',
  'WZsiqoexL6RJfQLXiJCMLjKm8ce2',
  'dKnpr7KiHdaK0ylsUd9ohqIzVJ72',
  '9qrlPEV9ROMtHyU9rsd82WGxZ3P2',
  'TVXWX7mamKe8IR2w7JGhPh3jfee2',
  'h8HTAijrDrgNzT6USGbHVMqKROY2',
  'vFCaxJgtIZZvatYL2mkNwiGufHH2',
  'FS8CZXkiEaOO5TGePFtho8YdX9F3',
  'qeEVXXdNNcVUhnEvo8M2xrFy4vi2',
  'sSL0TuKz0LT4yqjABWdzr3zmmSN2',
];

const DUPLICATE_COACH_DOC_IDS_TO_DELETE = ['redgits-staff-84'];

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

function buildD1PatchSql(colPath, docId, fullJsonStr, jsonPatches, updatedAtMs) {
  if (fullJsonStr.length <= 45000) {
    return `UPDATE fs_docs SET data = ${sqlEscape(fullJsonStr)}, updated_at = ${updatedAtMs} WHERE col_path = ${sqlEscape(colPath)} AND doc_id = ${sqlEscape(docId)};`;
  }
  const setArgs = [];
  for (const [jsonPath, val] of jsonPatches) {
    setArgs.push(sqlEscape(`$.${jsonPath}`));
    if (typeof val === 'number') {
      setArgs.push(String(val));
    } else if (typeof val === 'boolean') {
      setArgs.push(val ? 'true' : 'false');
    } else if (val === null) {
      setArgs.push('null');
    } else {
      setArgs.push(sqlEscape(String(val)));
    }
  }
  return `UPDATE fs_docs SET data = json_set(data, ${setArgs.join(', ')}), updated_at = ${updatedAtMs} WHERE col_path = ${sqlEscape(colPath)} AND doc_id = ${sqlEscape(docId)};`;
}

const nowMs = Date.now();
const nowIso = new Date(nowMs).toISOString();

const stmts = [];
const neonUpserts = [];
const neonDeletes = [];
const touchedCols = new Set();

function resolveCanonical(...candidates) {
  for (const cand of candidates) {
    const clean = String(cand || '').trim();
    if (!clean) continue;
    const byId = REMAP_BY_ANY_ID.get(clean);
    if (byId) return byId;
    const byEmail = REMAP_BY_EMAIL.get(clean.toLowerCase());
    if (byEmail) return byEmail;
  }
  return null;
}

// 1. Normalize the 8 canonical users docs & delete the 10 duplicate placeholder user docs
const userRows = runD1SqlJson(
  `SELECT doc_id, data, created_at FROM fs_docs WHERE col_path = 'users';`
);
const userMap = new Map(userRows.map((r) => [String(r.doc_id), r]));

for (const canon of CANONICAL_COACHES) {
  const row = userMap.get(canon.userId);
  if (!row) {
    throw new Error(`Canonical @inzan.com user ${canon.userId} (${canon.email}) missing from D1 users!`);
  }
  const existing = JSON.parse(String(row.data || '{}'));
  const nextData = {
    ...existing,
    id: canon.userId,
    name: canon.name,
    email: canon.email,
    role: canon.role,
    isFitnessManager: canon.isFitnessManager,
    coachId: existing.coachId || canon.coachId,
    department: canon.department,
    status: 'working',
    updatedAt: nowIso,
  };
  const jsonStr = JSON.stringify(nextData);
  stmts.push(
    buildD1PatchSql(
      'users',
      canon.userId,
      jsonStr,
      [
        ['id', canon.userId],
        ['name', canon.name],
        ['email', canon.email],
        ['role', canon.role],
        ['isFitnessManager', canon.isFitnessManager],
        ['coachId', nextData.coachId],
        ['department', canon.department],
        ['status', 'working'],
        ['updatedAt', nowIso],
      ],
      nowMs
    )
  );
  neonUpserts.push({ colPath: 'users', docId: canon.userId, data: jsonStr, createdAt: Number(row.created_at) || nowMs, updatedAt: nowMs });
  touchedCols.add('users');
}

for (const dupUid of DUPLICATE_USER_IDS_TO_DELETE) {
  const row = userMap.get(dupUid);
  if (!row) continue;
  const parsed = JSON.parse(String(row.data || '{}'));
  console.log(`[users DELETE] ${dupUid} | ${parsed.name} | ${parsed.email}`);
  stmts.push(
    `DELETE FROM fs_docs WHERE col_path = 'users' AND doc_id = ${sqlEscape(dupUid)};`
  );
  neonDeletes.push({ colPath: 'users', docId: dupUid });
  touchedCols.add('users');
}

// 2. Align canonical coaches docs to @inzan.com users & delete duplicate coach doc redgits-staff-84
const coachRows = runD1SqlJson(
  `SELECT doc_id, data, created_at FROM fs_docs WHERE col_path = 'coaches';`
);
const coachDocMap = new Map(coachRows.map((r) => [String(r.doc_id), r]));

for (const canon of CANONICAL_COACHES) {
  const row = coachDocMap.get(canon.coachDocId);
  if (!row) {
    throw new Error(`Canonical coach doc ${canon.coachDocId} for ${canon.email} missing from D1 coaches!`);
  }
  const existing = JSON.parse(String(row.data || '{}'));
  const nextData = {
    ...existing,
    id: canon.coachDocId,
    name: canon.name,
    email: canon.email,
    userId: canon.userId,
    uid: canon.userId,
    coachId: existing.coachId || canon.coachId,
    customId: canon.coachId,
    department: canon.isFitnessManager ? 'Fitness Manager' : 'Fitness',
    specialty: canon.isFitnessManager ? 'Fitness Manager' : (existing.specialty || 'Trainer'),
    isFitnessManager: canon.isFitnessManager,
    active: true,
    status: 'Active',
    updatedAt: nowIso,
  };
  const jsonStr = JSON.stringify(nextData);
  console.log(`[coaches SYNC] ${canon.coachDocId} -> ${canon.name} (${canon.email}, userId=${canon.userId})`);
  stmts.push(
    `UPDATE fs_docs SET data = ${sqlEscape(jsonStr)}, updated_at = ${nowMs} WHERE col_path = 'coaches' AND doc_id = ${sqlEscape(canon.coachDocId)};`
  );
  neonUpserts.push({ colPath: 'coaches', docId: canon.coachDocId, data: jsonStr, createdAt: Number(row.created_at) || nowMs, updatedAt: nowMs });
  touchedCols.add('coaches');
}

for (const dupCoachId of DUPLICATE_COACH_DOC_IDS_TO_DELETE) {
  const row = coachDocMap.get(dupCoachId);
  if (!row) continue;
  const parsed = JSON.parse(String(row.data || '{}'));
  console.log(`[coaches DELETE] ${dupCoachId} | ${parsed.name} | ${parsed.email}`);
  stmts.push(
    `DELETE FROM fs_docs WHERE col_path = 'coaches' AND doc_id = ${sqlEscape(dupCoachId)};`
  );
  neonDeletes.push({ colPath: 'coaches', docId: dupCoachId });
  touchedCols.add('coaches');
}

// 3. Remap ALL client coach assignments that reference duplicate IDs/emails
const clientRows = runD1SqlJson(
  `SELECT doc_id, data, created_at FROM fs_docs WHERE col_path = 'clients';`
);

let clientUpdatedCount = 0;
for (const row of clientRows) {
  const docId = String(row.doc_id);
  const d = JSON.parse(String(row.data || '{}'));
  const beforeStr = JSON.stringify(d);

  // Special case: unassigned client with stale assignedCoachDocId / assignedCoachEmail
  if (!String(d.assignedCoachId || '').trim() && !String(d.assignedCoachName || '').trim()) {
    delete d.assignedCoachDocId;
    delete d.assignedCoachEmail;
    delete d.assignedCoachCustomId;
    if (d.staffAssignments && typeof d.staffAssignments === 'object' && d.staffAssignments.coach) {
      const nextStaff = { ...d.staffAssignments };
      delete nextStaff.coach;
      d.staffAssignments = nextStaff;
    }
  } else {
    const canon = resolveCanonical(
      d.assignedCoachId,
      d.assignedCoachDocId,
      d.assignedCoachEmail,
      d.staffAssignments?.coach?.uid,
      d.staffAssignments?.coach?.staffId,
      d.staffAssignments?.coach?.docId,
      d.staffAssignments?.coach?.email
    );
    if (canon) {
      d.assignedCoachId = canon.userId;
      d.assignedCoachDocId = canon.coachDocId;
      d.assignedCoachCustomId = canon.coachId;
      d.assignedCoachEmail = canon.email;
      d.assignedCoachName = canon.name;
      d.trainerName = canon.name;
      d.coach = canon.name;
      d.staffAssignments = {
        ...(d.staffAssignments || {}),
        coach: {
          uid: canon.userId,
          staffId: canon.userId,
          docId: canon.coachDocId,
          customId: canon.coachId,
          email: canon.email,
          name: canon.name,
          staffName: canon.name,
        },
      };
    }
  }

  if (Array.isArray(d.packages)) {
    d.packages = d.packages.map((p) => {
      if (!p || typeof p !== 'object') return p;
      const pkgCanon = resolveCanonical(p.coachId, p.trainerId, p.coachEmail);
      if (!pkgCanon) return p;
      return {
        ...p,
        coachId: pkgCanon.userId,
        trainerId: pkgCanon.userId,
        coachName: pkgCanon.name,
        trainerName: pkgCanon.name,
      };
    });
  }

  const afterStr = JSON.stringify(d);
  if (beforeStr !== afterStr) {
    d.updatedAt = nowIso;
    const jsonStr = JSON.stringify(d);
    stmts.push(
      `UPDATE fs_docs SET data = ${sqlEscape(jsonStr)}, updated_at = ${nowMs} WHERE col_path = 'clients' AND doc_id = ${sqlEscape(docId)};`
    );
    neonUpserts.push({ colPath: 'clients', docId, data: jsonStr, createdAt: Number(row.created_at) || nowMs, updatedAt: nowMs });
    touchedCols.add('clients');
    clientUpdatedCount += 1;
    console.log(`[clients REMAP] ${docId} (${d.name}) -> coach=${d.assignedCoachName || '(cleared unassigned)'} <${d.assignedCoachEmail || '-'}>`);
  }
}

// 4. Remap classSchedules pointing at removed redgits-staff-84 / Begad Amr -> Beezo (bezo@inzan.com)
const schedRows = runD1SqlJson(
  `SELECT doc_id, data, created_at FROM fs_docs WHERE col_path = 'classSchedules';`
);
let schedUpdatedCount = 0;
for (const row of schedRows) {
  const docId = String(row.doc_id);
  const d = JSON.parse(String(row.data || '{}'));
  const canon = resolveCanonical(d.instructorId, d.coachUserId, d.coachId);
  if (!canon) continue;
  const nextData = {
    ...d,
    instructorId: canon.coachDocId,
    coachUserId: canon.userId,
    coachName: canon.name,
    instructorName: canon.name,
    ...(typeof d.description === 'string' && d.description.includes('Begad Amr')
      ? { description: d.description.replace(/Begad Amr/g, canon.name) }
      : {}),
    updatedAt: nowIso,
  };
  const jsonStr = JSON.stringify(nextData);
  stmts.push(
    `UPDATE fs_docs SET data = ${sqlEscape(jsonStr)}, updated_at = ${nowMs} WHERE col_path = 'classSchedules' AND doc_id = ${sqlEscape(docId)};`
  );
  neonUpserts.push({ colPath: 'classSchedules', docId, data: jsonStr, createdAt: Number(row.created_at) || nowMs, updatedAt: nowMs });
  touchedCols.add('classSchedules');
  schedUpdatedCount += 1;
  console.log(`[classSchedules REMAP] ${docId} -> ${canon.name} (${canon.coachDocId})`);
}

for (const colPath of touchedCols) {
  stmts.push(
    `INSERT INTO fs_meta (col_path, version, updated_at) VALUES (${sqlEscape(colPath)}, 1, ${nowMs}) ON CONFLICT(col_path) DO UPDATE SET version = version + 1, updated_at = ${nowMs};`
  );
}

console.log('\n=== SUMMARY ===');
console.log(`Canonical @inzan.com coaches synced: ${CANONICAL_COACHES.length}`);
console.log(`Duplicate users to delete: ${neonDeletes.filter((x) => x.colPath === 'users').length}`);
console.log(`Duplicate coaches docs to delete: ${neonDeletes.filter((x) => x.colPath === 'coaches').length}`);
console.log(`Client docs remapped: ${clientUpdatedCount}`);
console.log(`ClassSchedule docs remapped: ${schedUpdatedCount}`);
console.log(`Touched collections: ${Array.from(touchedCols).join(', ')}`);

if (!shouldApply) {
  console.log('\nDry run complete. Pass --apply to execute on D1 & Neon.');
  process.exit(0);
}

fs.mkdirSync(tmpDir, { recursive: true });
const batchSize = 20;
for (let i = 0; i < stmts.length; i += batchSize) {
  const chunk = stmts.slice(i, i + batchSize);
  const batchIdx = Math.floor(i / batchSize) + 1;
  const sqlFilePath = path.join(tmpDir, `cleanup-duplicate-coaches-${batchIdx}.sql`);
  fs.writeFileSync(sqlFilePath, `${chunk.join('\n')}\n`, 'utf8');
  runD1File(sqlFilePath);
}
console.log(`\nApplied ${stmts.length} SQL statements to remote D1.`);

const databaseUrl = process.env.DATABASE_URL;
if (databaseUrl) {
  const pool = new Pool({ connectionString: databaseUrl, max: 2 });
  try {
    for (const del of neonDeletes) {
      await pool.query(
        `DELETE FROM fs_docs WHERE col_path = $1 AND doc_id = $2`,
        [del.colPath, del.docId]
      );
    }
    for (const up of neonUpserts) {
      await pool.query(
        `INSERT INTO fs_docs (col_path, doc_id, data, created_at, updated_at)
         VALUES ($1, $2, $3::jsonb, $4, $5)
         ON CONFLICT (col_path, doc_id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
        [up.colPath, up.docId, up.data, up.createdAt, up.updatedAt]
      );
    }
    for (const colPath of touchedCols) {
      const metaRes = runD1SqlJson(
        `SELECT version, updated_at FROM fs_meta WHERE col_path = ${sqlEscape(colPath)} LIMIT 1;`
      );
      const metaVer = Number(metaRes[0]?.version || 1);
      const metaUpd = Number(metaRes[0]?.updated_at || nowMs);
      await pool.query(
        `INSERT INTO fs_meta (col_path, version, updated_at) VALUES ($1, $2, $3)
         ON CONFLICT (col_path) DO UPDATE SET version = GREATEST(fs_meta.version, EXCLUDED.version), updated_at = GREATEST(fs_meta.updated_at, EXCLUDED.updated_at)`,
        [colPath, metaVer, metaUpd]
      );
    }
    console.log(`Mirrored ${neonUpserts.length} upserts and ${neonDeletes.length} deletes to Neon Postgres.`);
  } finally {
    await pool.end();
  }
}
