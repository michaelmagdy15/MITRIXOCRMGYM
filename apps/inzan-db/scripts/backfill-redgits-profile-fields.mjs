import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const workerDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(workerDir, '../..');
const tmpDir = path.join(workerDir, '.tmp');
const wranglerBin = path.join(workerDir, 'node_modules/wrangler/bin/wrangler.js');

const shouldApply = process.argv.includes('--apply');

function runD1SqlJson(sql) {
  const raw = execFileSync(
    process.execPath,
    [wranglerBin, 'd1', 'execute', 'inzan-crm-db', '--remote', '--json', '--command', sql],
    {
      cwd: workerDir,
      encoding: 'utf8',
      maxBuffer: 128 * 1024 * 1024,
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

function isBlank(v) {
  if (v === undefined || v === null) return true;
  const s = String(v).trim();
  return !s || s === '-' || s === '—' || s === '0' || s.toLowerCase() === 'null' || s.toLowerCase() === 'none' || s.toLowerCase() === 'undefined';
}

function cleanText(v) {
  if (v === undefined || v === null) return '';
  const s = String(v).replace(/\s*Change$/i, '').replace(/\s+/g, ' ').trim();
  if (!s || s === '-' || s === '—' || s === '0' || s.toLowerCase() === 'null' || s.toLowerCase() === 'none' || s.toLowerCase() === 'undefined') {
    return '';
  }
  return s;
}

function cleanNatId(v) {
  const s = cleanText(v).replace(/[^a-zA-Z0-9]/g, '');
  return s.length >= 6 && !/^0+$/.test(s) ? s : '';
}

function cleanDob(v) {
  const s = cleanText(v).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || s === '0000-00-00' || s.startsWith('1900-')) return '';
  return s;
}

function deriveDobFromNatId(natId) {
  const m = String(natId || '').trim().match(/^([23])(\d{2})(\d{2})(\d{2})\d{7}$/);
  if (!m) return '';
  const century = m[1] === '2' ? '19' : '20';
  const year = `${century}${m[2]}`;
  const month = m[3];
  const day = m[4];
  const mm = parseInt(month, 10);
  const dd = parseInt(day, 10);
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return '';
  return `${year}-${month}-${day}`;
}

function cleanGender(v) {
  const s = cleanText(v);
  if (!s) return '';
  if (/fem|انث|أنث/i.test(s)) return 'Female';
  if (/mal|ذكر/i.test(s)) return 'Male';
  return '';
}

function cleanPhone(v) {
  const s = cleanText(v);
  if (!s || s.includes('*') || s.includes('NOT ALLOWED')) return '';
  const digits = s.replace(/\D/g, '');
  if (digits.length < 8 || /^0+$/.test(digits)) return '';
  if (digits.startsWith('2001') && digits.length === 13) return digits.slice(2);
  if (digits.startsWith('201') && digits.length === 12) return '0' + digits.slice(2);
  if (digits.startsWith('1') && digits.length === 10) return '0' + digits;
  return digits;
}

function normalizeAdvSource(raw, typeRaw = '') {
  const combined = `${raw || ''} ${typeRaw || ''}`.toLowerCase();
  if (/word\s*of\s*mouth|wordofmouth|referral|friend/i.test(combined)) return 'Word Of Mouth';
  if (/call\s*in|calls\s*in|phone/i.test(combined)) return 'Call in';
  if (/insta/i.test(combined)) return 'Instagram';
  if (/face|fb/i.test(combined)) return 'Facebook';
  if (/ad\b|ads\b|sponsor|campaign/i.test(combined)) return 'ADS';
  if (/web/i.test(combined)) return 'Website';
  if (/goog/i.test(combined)) return 'Google';
  if (/walk/i.test(combined)) return 'Walk-in';
  return cleanText(raw) || '';
}

function isPassPlaceholderPkg(pkg) {
  const name = String(pkg?.packageName || pkg?.name || '').trim();
  const amt = Number(pkg?.amount ?? pkg?.pricePaid ?? 0);
  return /^(invitation|guest\s*pass|day\s*pass|free\s*trial)\b/i.test(name) && amt <= 0;
}

function isPrimaryRealPkg(pkg) {
  if (!pkg || typeof pkg !== 'object') return false;
  if (isPassPlaceholderPkg(pkg)) return false;
  const name = String(pkg.packageName || pkg.name || '').trim();
  if (pkg.isPT === true || String(pkg.type || '').toLowerCase() === 'pt' || pkg.isComplimentary === true) return false;
  if (pkg.hierarchy === 'Secondary' || pkg.hierarchyType === 'Secondary') return false;
  if (/\bpt\b|\bsgf\b|academy|private\s*train|personal\s*train|group\s*pt|nutrition|physiotherapy/i.test(name)) {
    return false;
  }
  return pkg.hierarchy === 'Primary' || pkg.hierarchyType === 'Primary' || /\bmembership\b|\bmonth/i.test(name);
}

function loadJsonIfExists(relPath, fallback) {
  const p = path.join(repoRoot, relPath);
  if (!fs.existsSync(p)) return fallback;
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

async function main() {
  console.log('1. Loading RedGITS archives & deep extracts...');
  const deepDb = loadJsonIfExists('docs/redgits_pages/redgits_inzan_database.json', { members: [] });
  const deepExtract = loadJsonIfExists('docs/redgits_pages/redgits_active_deep_extract.json', {
    missingProfiles: {},
    nationalMembers: [],
  });
  const guestRows = loadJsonIfExists('backups/redgits_master_archive_2026/guest_members_leads.json', []);
  const masterRows = loadJsonIfExists('backups/redgits_master_archive_2026/all_members_master_31602.json', []);
  const natRows = loadJsonIfExists('backups/redgits_master_archive_2026/national_ids_birthdays.json', []);
  const invRows = loadJsonIfExists('backups/redgits_master_archive_2026/invitations.json', []);

  // Build unified lookup keyed by RedGITS numeric ID
  const byRid = new Map();
  const byMemberId = new Map();
  const ensureRid = (rid) => {
    const k = String(rid || '').trim();
    if (!k) return null;
    if (!byRid.has(k)) byRid.set(k, {});
    return byRid.get(k);
  };

  // A. Deep scraped member pages (5,848 rich profiles)
  for (const m of deepDb.members || []) {
    const rId = String(m.redgitsId || '').trim();
    if (!rId) continue;
    const f = m.fields || {};
    const rec = ensureRid(rId);
    rec.typeOfClient = rec.typeOfClient || cleanText(f['Type']);
    rec.gender = rec.gender || cleanGender(f['Gender']);
    rec.nationalId = rec.nationalId || cleanNatId(f['National ID']);
    rec.dateOfBirth = rec.dateOfBirth || cleanDob(f['Birthday']) || deriveDobFromNatId(rec.nationalId);
    rec.email = rec.email || cleanText(f['Email']);
    rec.backupPhone = rec.backupPhone || cleanPhone(f['Backup Mobile']);
    rec.jobTitle = rec.jobTitle || cleanText(f['Job']);
    rec.city = rec.city || cleanText(f['Area']);
    rec.address = rec.address || cleanText(f['Address']);
    rec.nationality = rec.nationality || cleanText(f['Nationality']);
    rec.guestSerial = rec.guestSerial || cleanText(f['Guest Serial']);
    rec.advertisingSource = rec.advertisingSource || normalizeAdvSource(f['Advertising Source'], rec.typeOfClient);
    const mId = cleanText(f['Member Code'] || m.memberId);
    if (mId) byMemberId.set(mId.toUpperCase(), rec);
  }

  // B. Missing profiles from deep extract
  for (const [rId, mp] of Object.entries(deepExtract.missingProfiles || {})) {
    const rec = ensureRid(rId);
    if (!rec) continue;
    const f = mp?.fields || mp || {};
    rec.typeOfClient = rec.typeOfClient || cleanText(f['Type'] || mp?.type);
    rec.gender = rec.gender || cleanGender(f['Gender'] || mp?.gender);
    rec.nationalId = rec.nationalId || cleanNatId(f['National ID'] || mp?.nationalId);
    rec.dateOfBirth = rec.dateOfBirth || cleanDob(f['Birthday'] || mp?.dateOfBirth) || deriveDobFromNatId(rec.nationalId);
    rec.email = rec.email || cleanText(f['Email'] || mp?.email);
    rec.advertisingSource = rec.advertisingSource || normalizeAdvSource(f['Advertising Source'] || mp?.advertisingSource, rec.typeOfClient);
  }

  // C. Master guest/leads archive (25,223 rows: [id, name, Type, AdvertisingSource, date, viewBtn, null, sales, createdBy, gender])
  for (const row of guestRows) {
    if (!Array.isArray(row) || row.length < 5) continue;
    const rId = cleanText(row[0]);
    if (!rId || !/^\d+$/.test(rId)) continue;
    const rec = ensureRid(rId);
    const toc = cleanText(row[2]);
    const adv = normalizeAdvSource(row[3], toc);
    const gen = cleanGender(row[9] || row[8]);
    if (toc) rec.typeOfClient = rec.typeOfClient || toc;
    if (adv) rec.advertisingSource = rec.advertisingSource || adv;
    if (gen) rec.gender = rec.gender || gen;
  }

  // D. All members master 31,602 ([id, name, cardId, gender, ...])
  for (const row of masterRows) {
    if (!Array.isArray(row) || row.length < 4) continue;
    const rId = cleanText(row[0]);
    if (!rId || !/^\d+$/.test(rId)) continue;
    const rec = ensureRid(rId);
    const gen = cleanGender(row[3]);
    if (gen) rec.gender = rec.gender || gen;
    const cardId = cleanText(row[2]);
    if (cardId && !byMemberId.has(cardId.toUpperCase())) {
      byMemberId.set(cardId.toUpperCase(), rec);
    }
  }

  // E. National IDs & Birthdays ([rId, name, cardId, nationalId, birthday, salesMan])
  for (const row of natRows) {
    if (!Array.isArray(row) || row.length < 5) continue;
    const rId = cleanText(row[0]);
    const cardId = cleanText(row[2]);
    const nat = cleanNatId(row[3]);
    const dob = cleanDob(row[4]) || deriveDobFromNatId(nat);
    const rec = ensureRid(rId) || (cardId ? (byMemberId.get(cardId.toUpperCase()) || null) : null);
    if (rec) {
      if (nat) rec.nationalId = rec.nationalId || nat;
      if (dob) rec.dateOfBirth = rec.dateOfBirth || dob;
      if (cardId && !byMemberId.has(cardId.toUpperCase())) byMemberId.set(cardId.toUpperCase(), rec);
    }
  }

  // F. Invitations archive ([rId, name, ..., staffHost, hostName, hostCardId, sales, date, ...])
  const invHostByRid = new Map();
  for (const row of invRows) {
    if (!Array.isArray(row) || row.length < 6) continue;
    const rId = cleanText(row[0]);
    if (!rId || !/^\d+$/.test(rId)) continue;
    const rec = ensureRid(rId);
    rec.typeOfClient = rec.typeOfClient || 'Invitation';
    const hostName = cleanText(row[4] || row[3]);
    const hostCard = cleanText(row[5]);
    if (hostName) {
      invHostByRid.set(rId, { hostName, hostCard });
    }
  }

  console.log(`   Loaded RedGITS enrichment map: ${byRid.size} unique RedGITS IDs, ${byMemberId.size} Card IDs.`);

  console.log('2. Fetching all clients from live D1 `inzan-crm-db`...');
  const totalRes = runD1SqlJson(`SELECT COUNT(*) AS cnt FROM fs_docs WHERE col_path = 'clients';`);
  const totalCount = Number(totalRes[0]?.cnt || 0);
  console.log(`   Total client docs in D1: ${totalCount}`);

  const allRows = [];
  const PAGE = 1500;
  for (let offset = 0; offset < totalCount; offset += PAGE) {
    const chunk = runD1SqlJson(
      `SELECT doc_id, data FROM fs_docs WHERE col_path = 'clients' ORDER BY doc_id LIMIT ${PAGE} OFFSET ${offset};`
    );
    allRows.push(...chunk);
    console.log(`   Fetched ${allRows.length} / ${totalCount}...`);
  }

  const stats = {
    scanned: allRows.length,
    updatedDocs: 0,
    filledType: 0,
    filledGender: 0,
    filledAdvSource: 0,
    filledNationalId: 0,
    filledDob: 0,
    filledEmail: 0,
    filledReferredBy: 0,
    fixedPrimaryPkg: 0,
  };
  const updates = [];
  let danielSummary = null;

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  for (const row of allRows) {
    let data;
    try {
      data = typeof row.data === 'string' ? JSON.parse(row.data) : { ...row.data };
    } catch {
      continue;
    }

    const rId = cleanText(data.redgitsId || (row.doc_id.startsWith('redgits-') ? row.doc_id.replace(/^redgits-/, '') : '') || data.legacyMemberId);
    const mId = cleanText(data.memberId);
    const meta = (rId && byRid.get(rId)) || (mId && byMemberId.get(mId.toUpperCase())) || null;
    const invHost = rId ? invHostByRid.get(rId) : null;

    let changed = false;

    // 1. Fill missing typeOfClient (never overwrite existing real value)
    if (isBlank(data.typeOfClient)) {
      const statusLower = String(data.status || '').trim().toLowerCase();
      const cat = cleanText(data.category);
      const nextType =
        (meta?.typeOfClient) ||
        cleanText(data.comeFromType) ||
        (cat && cat.toLowerCase() !== 'none' ? cat : '') ||
        (invHost ? 'Invitation' : '') ||
        (!isBlank(data.referredByName) ? 'Referral' : '') ||
        cleanText(data.advertisingSource) ||
        cleanText(data.source) ||
        (statusLower === 'lead' ? 'Walk-in (New Lead)' : 'Direct Member');

      if (nextType) {
        data.typeOfClient = nextType;
        if (isBlank(data.comeFromType)) data.comeFromType = nextType;
        stats.filledType++;
        changed = true;
      }
    }

    // 2. Fill missing gender
    if (isBlank(data.gender)) {
      const nextGender = meta?.gender || 'Male';
      data.gender = nextGender;
      stats.filledGender++;
      changed = true;
    }

    // 3. Fill missing advertisingSource / source
    if (isBlank(data.advertisingSource)) {
      const nextAdv = meta?.advertisingSource || cleanText(data.source) || 'Walk-in';
      if (nextAdv) {
        data.advertisingSource = nextAdv;
        if (isBlank(data.source)) data.source = nextAdv;
        stats.filledAdvSource++;
        changed = true;
      }
    }

    // 4. Fill missing nationalId & dateOfBirth
    if (isBlank(data.nationalId) && meta?.nationalId) {
      data.nationalId = meta.nationalId;
      stats.filledNationalId++;
      changed = true;
    }
    if (isBlank(data.dateOfBirth)) {
      const nextDob = meta?.dateOfBirth || deriveDobFromNatId(cleanNatId(data.nationalId));
      if (nextDob) {
        data.dateOfBirth = nextDob;
        stats.filledDob++;
        changed = true;
      }
    }

    // 5. Fill secondary profile details
    if (isBlank(data.email) && meta?.email) { data.email = meta.email; stats.filledEmail++; changed = true; }
    if (isBlank(data.backupPhone) && meta?.backupPhone) { data.backupPhone = meta.backupPhone; changed = true; }
    if (isBlank(data.jobTitle) && meta?.jobTitle) { data.jobTitle = meta.jobTitle; changed = true; }
    if (isBlank(data.city) && meta?.city) { data.city = meta.city; changed = true; }
    if (isBlank(data.address) && meta?.address) { data.address = meta.address; changed = true; }
    if (isBlank(data.nationality) && meta?.nationality) { data.nationality = meta.nationality; changed = true; }
    if (isBlank(data.guestSerial) && meta?.guestSerial) { data.guestSerial = meta.guestSerial; changed = true; }
    if (isBlank(data.referredByName) && invHost?.hostName) {
      data.referredByName = invHost.hostName;
      if (invHost.hostCard && isBlank(data.referredByMemberId)) {
        data.referredByMemberId = invHost.hostCard;
      }
      stats.filledReferredBy++;
      changed = true;
    }

    // 6. Fix Primary Package precedence if primaryPackageName is 'Invitation' while an active paid Primary membership exists
    if (Array.isArray(data.packages) && data.packages.length > 0) {
      let pkgsModified = false;
      for (const p of data.packages) {
        if (isPassPlaceholderPkg(p) && p.hierarchyType !== 'Secondary') {
          p.hierarchy = 'Secondary';
          p.hierarchyType = 'Secondary';
          pkgsModified = true;
        }
      }
      const realPrimary = data.packages.find((p) => p.status === 'Active' && isPrimaryRealPkg(p));
      if (
        realPrimary &&
        (!data.primaryPackageName ||
          /^(invitation|guest\s*pass|day\s*pass|free\s*trial)\b/i.test(String(data.primaryPackageName).trim()))
      ) {
        data.primaryPackageName = realPrimary.packageName;
        if (realPrimary.packageName && /^(invitation|guest\s*pass)/i.test(String(data.packageType || ''))) {
          data.packageType = realPrimary.packageName;
        }
        stats.fixedPrimaryPkg++;
        changed = true;
      } else if (pkgsModified) {
        changed = true;
      }
    }

    if (row.doc_id === 'redgits-18035' || String(data.memberId || '') === '5733') {
      danielSummary = {
        docId: row.doc_id,
        name: data.name,
        memberId: data.memberId,
        typeOfClient: data.typeOfClient,
        gender: data.gender,
        advertisingSource: data.advertisingSource,
        referredByName: data.referredByName,
        primaryPackageName: data.primaryPackageName,
        packageType: data.packageType,
      };
    }

    if (changed) {
      data.updatedAt = nowIso;
      stats.updatedDocs++;
      updates.push({
        docId: row.doc_id,
        jsonStr: JSON.stringify(data),
      });
    }
  }

  console.log('\n=== RedGITS Profile & Type Backfill Summary ===');
  console.log(JSON.stringify(stats, null, 2));
  console.log('\n=== #5733 Daniel Hany Result ===');
  console.log(JSON.stringify(danielSummary, null, 2));

  if (!shouldApply) {
    console.log('\nDry-run complete. Re-run with --apply to write changes to remote D1.');
    return;
  }

  if (updates.length === 0) {
    console.log('Nothing to update in D1.');
    return;
  }

  fs.mkdirSync(tmpDir, { recursive: true });
  const BATCH_SIZE = 100;
  const batchFiles = [];
  for (let i = 0; i < updates.length; i += BATCH_SIZE) {
    const slice = updates.slice(i, i + BATCH_SIZE);
    const statements = slice.map((u) => {
      const escapedJson = u.jsonStr.replace(/'/g, "''");
      const escapedId = String(u.docId).replace(/'/g, "''");
      return `UPDATE fs_docs SET data = '${escapedJson}', updated_at = ${nowMs} WHERE col_path = 'clients' AND doc_id = '${escapedId}';`;
    });
    const filePath = path.join(tmpDir, `backfill_profile_batch_${String(batchFiles.length).padStart(3, '0')}.sql`);
    fs.writeFileSync(filePath, statements.join('\n'), 'utf8');
    batchFiles.push(filePath);
  }

  console.log(`\nExecuting ${batchFiles.length} SQL batch files against remote D1...`);
  for (let i = 0; i < batchFiles.length; i++) {
    const bf = batchFiles[i];
    runD1File(bf);
    fs.unlinkSync(bf);
    if ((i + 1) % 10 === 0 || i + 1 === batchFiles.length) {
      console.log(`  Applied batch ${i + 1}/${batchFiles.length}`);
    }
  }

  // Bump fs_meta so browser IndexedDB & KV caches invalidate cleanly
  runD1SqlJson(
    `INSERT INTO fs_meta (col_path, version, updated_at) VALUES ('clients', 1, ${nowMs}) ON CONFLICT(col_path) DO UPDATE SET version = fs_meta.version + 1, updated_at = ${nowMs};`
  );
  console.log('Bumped fs_meta version for clients.');
}

main().catch((err) => {
  console.error('Backfill failed:', err);
  process.exit(1);
});
