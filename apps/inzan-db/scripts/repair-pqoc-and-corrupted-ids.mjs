import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const workerDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(workerDir, '../..');
const tmpDir = path.join(workerDir, '.tmp');
const redgitsJsonPath = path.join(repoRoot, 'docs/redgits_pages/redgits_inzan_database.json');
const wranglerBin = path.join(workerDir, 'node_modules/wrangler/bin/wrangler.js');

const shouldApply = process.argv.includes('--apply');

const CODE_GROUP_META = {
  Q: { prefix: 'Q', group: 'SGF / Kickboxing Member' },
  C: { prefix: 'C', group: 'Cure Clinic Clients (Physiotherapy)' },
  P: { prefix: 'P', group: 'Partners & Gym Owners Family' },
  O: { prefix: 'O', group: 'Youth Clients (PT Youth & Classes)' },
};

function cleanCodeStr(val) {
  if (val === null || val === undefined || typeof val === 'object') return '';
  const s = String(val).replace(/\[ID:\d+\]/g, '').trim();
  const lower = s.toLowerCase();
  if (
    !s ||
    s === '0' ||
    s === '-' ||
    s === '{}' ||
    lower === 'null' ||
    lower === 'none' ||
    lower === 'undefined' ||
    lower.includes('[object object]') ||
    /^code\s*\(/i.test(s)
  ) {
    return '';
  }
  const prefixMatch = s.match(/^([qcpo])\s*-?\s*(\d+)$/i);
  if (prefixMatch && prefixMatch[1] && prefixMatch[2]) {
    return `${prefixMatch[1].toUpperCase()}${prefixMatch[2]}`;
  }
  return s;
}

function hasCorruption(data) {
  const mid = data.memberId;
  const bc = data.barcode;
  if (mid !== undefined && mid !== null && typeof mid === 'object') return true;
  if (bc !== undefined && bc !== null && typeof bc === 'object') return true;
  if (typeof mid === 'string' && (mid.trim() === '{}' || mid.toLowerCase().includes('[object object]'))) return true;
  if (typeof bc === 'string' && (bc.trim() === '{}' || bc.toLowerCase().includes('[object object]'))) return true;
  if (Array.isArray(data.secondaryBarcodes)) {
    for (const item of data.secondaryBarcodes) {
      if (item && typeof item === 'object') return true;
      const s = String(item ?? '').trim().toLowerCase();
      if (s === '{}' || s.includes('[object object]')) return true;
    }
  }
  return false;
}

function isRedgitsPkg(pkg) {
  if (!pkg || typeof pkg !== 'object') return false;
  const rawId = String(pkg.id || '').trim();
  const rawName = String(pkg.packageName || pkg.name || '').trim();
  return /^(redgits-|pkg-sub-)/i.test(rawId) || /\(\s*\d+\s*\)\s*$/.test(rawName) || Boolean(pkg.serialNumber || pkg.receiptSn);
}

function normalizeBasePkgName(name) {
  return String(name || '')
    .replace(/\(\s*\d+\s*\)\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function stackSameDayCrmSessionPacks(pkgs) {
  if (!Array.isArray(pkgs) || pkgs.length <= 1) return { nextPkgs: pkgs, changed: false };
  const byKey = new Map();
  const out = [];
  let changed = false;

  for (const pkg of pkgs) {
    if (!pkg || typeof pkg !== 'object') continue;
    const baseName = normalizeBasePkgName(pkg.packageName || pkg.name);
    const startDay = String(pkg.startDate || '').slice(0, 10);
    const endDay = String(pkg.endDate || '').slice(0, 10);
    const statusKey = String(pkg.status || '').trim().toLowerCase();
    const key = `${baseName}|${startDay}|${endDay}|${statusKey}`;

    if (baseName && statusKey === 'active' && !isRedgitsPkg(pkg) && byKey.has(key)) {
      const idx = byKey.get(key);
      const existing = out[idx];
      const existingTotal = Number(existing.totalSessions ?? existing.sessionsTotal ?? 0);
      const curTotal = Number(pkg.totalSessions ?? pkg.sessionsTotal ?? 0);
      if (
        !isRedgitsPkg(existing) &&
        existing.id &&
        pkg.id &&
        existing.id !== pkg.id &&
        Number.isFinite(existingTotal) &&
        existingTotal > 0 &&
        Number.isFinite(curTotal) &&
        curTotal > 0
      ) {
        const existingRem = Number(existing.sessionsRemaining ?? existingTotal);
        const curRem = Number(pkg.sessionsRemaining ?? curTotal);
        const mergedTotal = existingTotal + curTotal;
        const mergedRem = existingRem + curRem;
        const prevAmount = Number(existing.amount ?? existing.pricePaid ?? 0);
        const curAmount = Number(pkg.amount ?? pkg.pricePaid ?? 0);
        const prevPaid = Number(existing.amountPaid ?? existing.paidAmount ?? 0);
        const curPaid = Number(pkg.amountPaid ?? pkg.paidAmount ?? 0);
        const prevHistory = Array.isArray(existing.stackedPurchases)
          ? existing.stackedPurchases
          : [{ id: existing.id, sessions: existingTotal, amount: prevAmount, amountPaid: prevPaid, createdAt: existing.createdAt }];

        out[idx] = {
          ...existing,
          sessionsTotal: mergedTotal,
          totalSessions: mergedTotal,
          sessionsRemaining: mergedRem,
          amount: prevAmount + curAmount,
          amountPaid: prevPaid + curPaid,
          stackCount: Number(existing.stackCount || 1) + Number(pkg.stackCount || 1),
          stackedPurchases: [
            ...prevHistory,
            { id: pkg.id, sessions: curTotal, amount: curAmount, amountPaid: curPaid, createdAt: pkg.createdAt },
          ],
          stackedIds: Array.from(new Set([...(existing.stackedIds || [existing.id]), ...(pkg.stackedIds || [pkg.id])])),
        };
        changed = true;
        continue;
      }
    }

    const newIdx = out.length;
    if (baseName) byKey.set(key, newIdx);
    out.push(pkg);
  }
  return { nextPkgs: out, changed };
}

function runD1Command(sql) {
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
  return execFileSync(
    process.execPath,
    [wranglerBin, 'd1', 'execute', 'inzan-crm-db', '--remote', '--yes', '--file', sqlFilePath],
    {
      cwd: workerDir,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    }
  );
}

async function main() {
  if (!fs.existsSync(redgitsJsonPath)) {
    throw new Error(`Missing RedGITS database export at ${redgitsJsonPath}`);
  }
  const rgDb = JSON.parse(fs.readFileSync(redgitsJsonPath, 'utf8'));
  const redgitsLetterById = new Map();
  const redgitsNumericCodeById = new Map();
  for (const m of rgDb.members || []) {
    const rId = String(m.redgitsId || '').trim();
    if (!rId) continue;
    const rawBc = cleanCodeStr(m.fields?.['Bar-code / RFID']);
    const rawMc = cleanCodeStr(m.fields?.['Member Code']);
    if (/^[QCPO]\d+$/i.test(rawBc)) {
      redgitsLetterById.set(rId, rawBc.toUpperCase());
    } else if (/^[QCPO]\d+$/i.test(rawMc)) {
      redgitsLetterById.set(rId, rawMc.toUpperCase());
    }
    if (rawMc && rawMc !== rId) {
      redgitsNumericCodeById.set(rId, rawMc);
    }
  }

  console.log(`Loaded RedGITS map: ${rgDb.members?.length || 0} members, ${redgitsLetterById.size} letter barcodes (Q/P/O/C).`);

  const countRows = runD1Command(`SELECT COUNT(*) AS total FROM fs_docs WHERE col_path = 'clients'`);
  const totalClients = Number(countRows[0]?.total ?? 0);
  console.log(`Fetching ${totalClients} clients from live D1...`);

  const allClients = [];
  const pageSize = 1000;
  for (let offset = 0; offset < totalClients; offset += pageSize) {
    const pageRows = runD1Command(
      `SELECT doc_id, data, updated_at FROM fs_docs WHERE col_path = 'clients' ORDER BY doc_id LIMIT ${pageSize} OFFSET ${offset}`
    );
    if (pageRows.length === 0) break;
    allClients.push(...pageRows);
  }
  console.log(`Fetched ${allClients.length} client rows.`);

  const stats = {
    totalClients: allClients.length,
    corruptedFound: 0,
    corruptedFixed: 0,
    corruptedLeadDeletedMemberId: 0,
    letterCodesRestored: 0,
    prefixCountsRestored: { Q: 0, P: 0, O: 0, C: 0 },
    stackedPackagesFixed: 0,
    updatesToWrite: 0,
  };

  const samples = [];
  const updates = [];
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  for (const row of allClients) {
    const originalStr = typeof row.data === 'string' ? row.data : JSON.stringify(row.data ?? {});
    const origData = JSON.parse(originalStr);
    const data = JSON.parse(originalStr);

    const isCorrupted = hasCorruption(origData);
    if (isCorrupted) stats.corruptedFound++;

    const rId = String(data.redgitsId || data.leadId || row.doc_id.replace(/^redgits-/, '')).trim();
    const rgLetter = redgitsLetterById.get(rId) || '';

    const prevMid = cleanCodeStr(data.memberId);
    const prevBc = cleanCodeStr(data.barcode);
    const prevMc = cleanCodeStr(data.memberCode);
    const prevCard = cleanCodeStr(data.cardId);
    const cleanSec = Array.isArray(data.secondaryBarcodes)
      ? Array.from(new Set(data.secondaryBarcodes.map(cleanCodeStr).filter(Boolean)))
      : [];

    const existingSecLetter = cleanSec.find((c) => /^[QCPO]\d+$/i.test(c)) || '';
    const existingMainLetter =
      (/^[QCPO]\d+$/i.test(prevMid) ? prevMid : '') ||
      (/^[QCPO]\d+$/i.test(prevBc) ? prevBc : '');
    const letterCode = rgLetter || existingMainLetter || existingSecLetter;

    const isLead = String(data.status || '').trim().toLowerCase() === 'lead';
    const prevMidIsRealDistinct = Boolean(
      prevMid &&
      prevMid !== rId &&
      prevMid !== prevMc &&
      prevMid !== prevCard &&
      !/^redgits-/i.test(prevMid)
    );

    let needsUpdate = false;

    // 1. Determine clean next memberId
    let nextMid = prevMid;
    if (isLead && !rgLetter) {
      nextMid = '';
    } else if (letterCode && !prevMidIsRealDistinct) {
      nextMid = letterCode;
    } else if (!nextMid) {
      const rgNum = redgitsNumericCodeById.get(rId) || '';
      const secShortNum = cleanSec.find((c) => /^\d+$/.test(c) && c !== rId && c.length <= 5) || '';
      nextMid = rgLetter || rgNum || secShortNum || '';
    }

    // Check if memberId actually changed from original (or needs un-objectifying)
    const origMidIsBad =
      origData.memberId !== undefined &&
      origData.memberId !== null &&
      (typeof origData.memberId === 'object' ||
        String(origData.memberId).trim() === '{}' ||
        String(origData.memberId).toLowerCase().includes('[object object]'));

    if (origMidIsBad) {
      needsUpdate = true;
      if (!nextMid) stats.corruptedLeadDeletedMemberId++;
    }
    if (nextMid) {
      if (data.memberId !== nextMid) {
        data.memberId = nextMid;
        needsUpdate = true;
      }
    } else if ('memberId' in data) {
      delete data.memberId;
      needsUpdate = true;
    }

    // 2. Determine clean next barcode (only rewrite when RedGITS letter code exists, or existing barcode was corrupted/empty placeholder)
    const origBcIsBad =
      origData.barcode !== undefined &&
      origData.barcode !== null &&
      (typeof origData.barcode === 'object' ||
        String(origData.barcode).trim() === '{}' ||
        String(origData.barcode).toLowerCase().includes('[object object]'));

    let nextBc = prevBc;
    if (rgLetter) {
      nextBc = rgLetter;
    } else if (origBcIsBad) {
      nextBc = letterCode || nextMid || prevCard || (rId && /^\d+$/.test(rId) ? rId : '');
    } else if (!prevBc && (letterCode || nextMid)) {
      nextBc = letterCode || nextMid;
    }

    if (origBcIsBad) needsUpdate = true;
    if (nextBc) {
      if (data.barcode !== nextBc) {
        data.barcode = nextBc;
        needsUpdate = true;
      }
    } else if ('barcode' in data && origBcIsBad) {
      delete data.barcode;
      needsUpdate = true;
    }

    // 3. Apply prefix metadata when a Q/P/O/C code is restored/present
    const activeLetter =
      (/^[QCPO]\d+$/i.test(nextMid) ? nextMid.toUpperCase() : '') ||
      (/^[QCPO]\d+$/i.test(nextBc) ? nextBc.toUpperCase() : '') ||
      rgLetter;
    if (activeLetter && CODE_GROUP_META[activeLetter[0]]) {
      const meta = CODE_GROUP_META[activeLetter[0]];
      if (data.memberCodePrefix !== meta.prefix || data.memberCodeGroup !== meta.group) {
        data.memberCodePrefix = meta.prefix;
        data.memberCodeGroup = meta.group;
        needsUpdate = true;
      }
      if (rgLetter && (!prevMidIsRealDistinct && prevMid !== rgLetter || prevBc !== rgLetter)) {
        stats.letterCodesRestored++;
        stats.prefixCountsRestored[meta.prefix]++;
      }
    }

    // 4. Rebuild clean secondaryBarcodes
    const nextSec = Array.from(
      new Set(
        [
          ...cleanSec,
          nextMid,
          nextMid ? nextMid.toUpperCase() : '',
          nextMid ? nextMid.toLowerCase() : '',
          nextBc,
          nextBc ? nextBc.toUpperCase() : '',
          nextBc ? nextBc.toLowerCase() : '',
          rgLetter,
          rgLetter ? rgLetter.toLowerCase() : '',
          prevMc,
          rId && /^\d+$/.test(rId) ? rId : '',
        ]
          .map(cleanCodeStr)
          .filter(Boolean)
      )
    );
    if (JSON.stringify(origData.secondaryBarcodes || []) !== JSON.stringify(nextSec)) {
      if (nextSec.length > 0) {
        data.secondaryBarcodes = nextSec;
      } else {
        delete data.secondaryBarcodes;
      }
      needsUpdate = true;
    }

    // 5. Consolidate same-day duplicate CRM stacked session packages AND reconcile stale paidPt/primary fields
    if (Array.isArray(data.packages) && data.packages.length > 0) {
      const { nextPkgs, changed: pkgStacked } = stackSameDayCrmSessionPacks(data.packages);
      if (pkgStacked) {
        data.packages = nextPkgs;
        stats.stackedPackagesFixed++;
        needsUpdate = true;
      }

      const activePkgsList = pkgStacked ? nextPkgs : data.packages;
      let activePaidPtTotal = 0;
      let activePaidPtRem = 0;
      let totalNumericRem = 0;
      let activePrimaryPkg = null;

      for (const p of activePkgsList) {
        if (!p || String(p.status || '').trim().toLowerCase() !== 'active') continue;
        const endStr = String(p.endDate || '').slice(0, 10);
        if (endStr && endStr < nowIso.slice(0, 10)) continue;
        const pkgNameStr = String(p.packageName || p.name || '');
        const isExplicitPrimaryMembership =
          p.hierarchy === 'Primary' &&
          /\b(annual|basic|premium|gold|vip)\b.*\bmembership\b/i.test(pkgNameStr) &&
          !/\bsession/i.test(pkgNameStr);
        const isComp =
          !isExplicitPrimaryMembership &&
          (p.isComplimentary === true ||
            String(p.category || '').trim().toLowerCase() === 'complimentary' ||
            /complimentary/i.test(pkgNameStr));
        const isSec =
          !isExplicitPrimaryMembership &&
          (p.hierarchy === 'Secondary' ||
            p.hierarchyType === 'Secondary' ||
            /\b(pt|sgf|academy|gymnastic|mma|nutrition|physiotherapy|private)\b/i.test(`${p.category || ''} ${pkgNameStr}`));
        if (!isSec && !activePrimaryPkg) {
          activePrimaryPkg = p;
        }
        if (isComp) continue;
        const t = Number(p.totalSessions ?? p.sessionsTotal ?? 0);
        const rem = Number(p.sessionsRemaining ?? t);
        const isCalendarMembership = (isExplicitPrimaryMembership || p.hierarchy === 'Primary') && /\bmembership\b/i.test(pkgNameStr) && t >= 30;
        if (isCalendarMembership) continue;
        if (Number.isFinite(t) && t > 0) {
          totalNumericRem += Number.isFinite(rem) ? rem : 0;
          if (isSec) {
            activePaidPtTotal += t;
            activePaidPtRem += Number.isFinite(rem) ? rem : 0;
          }
        }
      }

      if (activePaidPtTotal > 0) {
        if (
          data.paidPtSessionsTotal !== activePaidPtTotal ||
          data.paidPtSessionsRemaining !== activePaidPtRem
        ) {
          data.paidPtSessionsTotal = activePaidPtTotal;
          data.paidPtSessionsRemaining = activePaidPtRem;
          data.paidPtSessionsUsed = Math.max(0, activePaidPtTotal - activePaidPtRem);
          needsUpdate = true;
        }
        if (!activePrimaryPkg && totalNumericRem > 0 && data.sessionsRemaining !== totalNumericRem) {
          data.sessionsRemaining = totalNumericRem;
          needsUpdate = true;
        }
      }
      if (activePrimaryPkg && activePrimaryPkg.packageName && data.packageType !== activePrimaryPkg.packageName) {
        // Restore Primary membership packageType if a secondary PT renewal accidentally overwrote it
        const curTypeIsSec = /\b(pt|sessions|sgf|nutrition|physiotherapy)\b/i.test(String(data.packageType || ''));
        if (curTypeIsSec) {
          data.secondaryPackageName = data.packageType;
          data.packageType = activePrimaryPkg.packageName;
          if (activePrimaryPkg.startDate) data.startDate = activePrimaryPkg.startDate;
          if (activePrimaryPkg.endDate) data.membershipExpiry = activePrimaryPkg.endDate;
          needsUpdate = true;
        }
      }
    }

    if (needsUpdate) {
      if (isCorrupted) stats.corruptedFixed++;
      data.updatedAt = nowIso;
      updates.push({
        docId: row.doc_id,
        jsonStr: JSON.stringify(data),
      });
      if (
        ['redgits-28911', 'redgits-27137', 'redgits-4938'].includes(row.doc_id) ||
        samples.length < 10
      ) {
        samples.push({
          docId: row.doc_id,
          name: data.name,
          beforeMid: origData.memberId,
          afterMid: data.memberId,
          beforeBc: origData.barcode,
          afterBc: data.barcode,
          prefix: data.memberCodePrefix,
          paidPtRem: data.paidPtSessionsRemaining,
          sessRem: data.sessionsRemaining,
        });
      }
    }
  }

  stats.updatesToWrite = updates.length;
  console.log('\n=== Repair Plan Summary ===');
  console.log(JSON.stringify(stats, null, 2));
  console.log('\n=== Sample Records ===');
  console.log(JSON.stringify(samples, null, 2));

  if (!shouldApply) {
    console.log('\nDry-run complete. Re-run with --apply to write changes to remote D1.');
    return;
  }

  fs.mkdirSync(tmpDir, { recursive: true });
  const BATCH_SIZE = 150;
  const batchFiles = [];
  for (let i = 0; i < updates.length; i += BATCH_SIZE) {
    const slice = updates.slice(i, i + BATCH_SIZE);
    const statements = slice.map((u) => {
      const escapedJson = u.jsonStr.replace(/'/g, "''");
      const escapedId = String(u.docId).replace(/'/g, "''");
      return `UPDATE fs_docs SET data = '${escapedJson}', updated_at = ${nowMs} WHERE col_path = 'clients' AND doc_id = '${escapedId}';`;
    });
    const filePath = path.join(tmpDir, `repair_clients_batch_${String(batchFiles.length).padStart(3, '0')}.sql`);
    fs.writeFileSync(filePath, statements.join('\n'), 'utf8');
    batchFiles.push(filePath);
  }

  console.log(`\nExecuting ${batchFiles.length} SQL batch files against remote D1...`);
  for (let i = 0; i < batchFiles.length; i++) {
    const bf = batchFiles[i];
    runD1File(bf);
    fs.unlinkSync(bf);
    console.log(`  ✓ Batch ${i + 1}/${batchFiles.length} applied`);
  }

  // Bump fs_meta version for 'clients' so browser IndexedDB/KV caches invalidate immediately
  runD1Command(
    `UPDATE fs_meta SET version = version + 1, updated_at = ${nowMs} WHERE col_path = 'clients';`
  );
  console.log('✓ Bumped fs_meta version for clients.');
}

main().catch((err) => {
  console.error('Repair script failed:', err);
  process.exit(1);
});
