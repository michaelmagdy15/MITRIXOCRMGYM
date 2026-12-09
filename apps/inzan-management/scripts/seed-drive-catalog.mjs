import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT_FOLDER_ID = '1Iz02lM9nf0-Ir8Q5dDXmEdcNHxBPrLPj';
const OUTPUT_SQL =
  process.argv[2] ||
  path.join(process.cwd(), 'scratch_seed_drive_vault.sql');

const PINNED_PATTERNS = [
  /master dashboard/i,
  /organizational chart/i,
  /master schedule/i,
  /team data/i,
  /loyalty/i,
  /standard operating procedures/i,
  /operations manual/i,
  /experience.*manual/i,
  /fitness manual/i,
  /gm kpis/i,
  /brandbook/i,
  /pricelist|price list/i,
];

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function sqlEsc(val) {
  if (val === null || val === undefined) return 'NULL';
  return `'${String(val).replace(/'/g, "''")}'`;
}

function shouldSkip(name, relPath) {
  const lower = name.toLowerCase();
  if (lower === '.ds_store' || lower === 'thumbs.db' || lower.endsWith('.dwg') || lower.endsWith('.pcp')) {
    return true;
  }
  return /\/drawings(\/|$)/i.test(relPath);
}

function classify(topName, relPath, fileName) {
  const topLower = topName.toLowerCase();
  const subLower = relPath.toLowerCase();
  const fileLower = fileName.toLowerCase();

  let department = 'Executive';
  if (topLower.includes('experience')) department = 'Experience';
  else if (topLower.includes('finance')) department = 'Finance';
  else if (topLower.includes('fitness')) department = 'Fitness';
  else if (topLower.includes('legal')) department = 'Legal';
  else if (topLower.includes('marketing')) department = 'Marketing';
  else if (topLower.includes('operation')) department = 'Operations';
  else if (topLower.includes('sales')) department = 'Sales';

  let pillar = 'Documentation';
  if (subLower.includes('planning')) pillar = 'Planning';
  else if (subLower.includes('reporting') || subLower.includes('report') || subLower.includes('quarters')) {
    pillar = 'Reporting';
  } else if (subLower.includes('corporate')) pillar = 'Corporate Deals';
  else if (subLower.includes('minutes')) pillar = 'Meeting Minutes';
  else if (subLower.includes('prints')) pillar = 'Prints & Forms';
  else if (department === 'Executive') {
    if (fileLower.includes('monthly plan') || fileLower.includes('action plan')) pillar = 'Planning';
    else if (fileLower.includes('report') || fileLower.includes('evaluation') || fileLower.includes('review')) {
      pillar = 'Reporting';
    }
  }

  let sensitivity = 'department';
  if (department === 'Finance' || department === 'Legal') {
    sensitivity = 'executive_only';
  } else if (
    department === 'Executive' &&
    /business plan|income|budget|turn over|turnover|kpis|warning|جزاءات|action plan/i.test(fileLower)
  ) {
    sensitivity = 'executive_only';
  } else if (
    subLower.includes('prints') ||
    /manual|sop|standard operating|code of conduct|code of ethics|org.*chart|schedule|pricelist|price list|brandbook|guidelines|checklist|check list|master dashboard|loyalty/i.test(
      fileLower
    )
  ) {
    sensitivity = 'public_staff';
  }

  const pinned = PINNED_PATTERNS.some((re) => re.test(fileName)) ? 1 : 0;
  return { department, pillar, sensitivity, pinned };
}

function buildEmbedUrl(id, mimeType, webLink) {
  if (mimeType === 'application/vnd.google-apps.document') {
    return `https://docs.google.com/document/d/${id}/preview`;
  }
  if (mimeType === 'application/vnd.google-apps.spreadsheet') {
    return `https://docs.google.com/spreadsheets/d/${id}/preview`;
  }
  if (mimeType === 'application/vnd.google-apps.presentation') {
    return `https://docs.google.com/presentation/d/${id}/embed?start=false&loop=false&delayms=5000`;
  }
  if (webLink.includes('drive.google.com')) {
    return `https://drive.google.com/file/d/${id}/preview`;
  }
  return null;
}

function buildWebLink(id, mimeType) {
  if (mimeType === 'application/vnd.google-apps.document') {
    return `https://docs.google.com/document/d/${id}/edit`;
  }
  if (mimeType === 'application/vnd.google-apps.spreadsheet') {
    return `https://docs.google.com/spreadsheets/d/${id}/edit`;
  }
  if (mimeType === 'application/vnd.google-apps.presentation') {
    return `https://docs.google.com/presentation/d/${id}/edit`;
  }
  if (mimeType === 'application/vnd.google-apps.folder') {
    return `https://drive.google.com/drive/folders/${id}`;
  }
  return `https://drive.google.com/file/d/${id}/view`;
}

async function listFolder(folderId) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const raw = execFileSync('gdrive', ['readonly', 'ls', folderId, '--json'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        shell: process.platform === 'win32',
      });
      return JSON.parse(raw || '[]');
    } catch (err) {
      const stderr = String(err?.stderr || err?.message || '');
      if (stderr.includes('RATE_LIMIT_EXCEEDED') && attempt < 2) {
        console.warn(`[seed-drive] Rate limited on ${folderId}, waiting 12s...`);
        await sleep(12000);
        continue;
      }
      throw err;
    }
  }
  return [];
}

async function main() {
  const nowIso = new Date().toISOString();
  const topFolders = await listFolder(ROOT_FOLDER_ID);
  const collected = [];

  async function walk(folderId, topName, relPath, depth) {
    if (depth > 4) return;
    await sleep(180);
    const items = await listFolder(folderId);
    for (const entry of items) {
      if (entry.mimeType === 'application/vnd.google-apps.folder') {
        if (/drawings|renders|facility photos|equipment|furniture/i.test(entry.name)) {
          // Index heavy asset folders as a single folder shortcut entry so users can still open them
          const cls = classify(topName, `${relPath}/${entry.name}`, entry.name);
          const webLink = buildWebLink(entry.id, entry.mimeType);
          collected.push({
            id: entry.id,
            name: `${entry.name} [Folder]`,
            mimeType: entry.mimeType,
            ...cls,
            subfolderPath: relPath,
            webLink,
            embedUrl: `https://drive.google.com/embeddedfolderview?id=${entry.id}#list`,
            sizeBytes: 0,
            modifiedTime: entry.modifiedTime || nowIso,
          });
          continue;
        }
        await walk(entry.id, topName, `${relPath}/${entry.name}`, depth + 1);
        continue;
      }
      if (shouldSkip(entry.name, relPath)) continue;
      const cls = classify(topName, relPath, entry.name);
      const webLink = buildWebLink(entry.id, entry.mimeType);
      collected.push({
        id: entry.id,
        name: entry.name,
        mimeType: entry.mimeType,
        ...cls,
        subfolderPath: relPath,
        webLink,
        embedUrl: buildEmbedUrl(entry.id, entry.mimeType, webLink),
        sizeBytes: Number(entry.size || 0),
        modifiedTime: entry.modifiedTime || nowIso,
      });
    }
  }

  for (const top of topFolders) {
    if (top.mimeType === 'application/vnd.google-apps.folder') {
      await walk(top.id, top.name, top.name, 1);
    }
  }

  const lines = ['DELETE FROM drive_sync_items;'];
  for (const item of collected) {
    lines.push(
      `INSERT OR REPLACE INTO drive_sync_items (google_file_id, name, mime_type, department, pillar, subfolder_path, web_view_link, embed_url, size_bytes, modified_time, owner_email, sensitivity, pinned, synced_at) VALUES (${sqlEsc(item.id)}, ${sqlEsc(item.name)}, ${sqlEsc(item.mimeType)}, ${sqlEsc(item.department)}, ${sqlEsc(item.pillar)}, ${sqlEsc(item.subfolderPath)}, ${sqlEsc(item.webLink)}, ${sqlEsc(item.embedUrl)}, ${item.sizeBytes}, ${sqlEsc(item.modifiedTime)}, 'inzanathletics@gmail.com', ${sqlEsc(item.sensitivity)}, ${item.pinned}, ${sqlEsc(nowIso)});`
    );
  }
  lines.push(
    `INSERT OR REPLACE INTO drive_sync_state (id, root_folder_id, mode, last_synced_at, item_count, last_error, updated_at) VALUES ('workspace', ${sqlEsc(ROOT_FOLDER_ID)}, 'seeded_catalog', ${sqlEsc(nowIso)}, ${collected.length}, NULL, ${sqlEsc(nowIso)});`
  );

  fs.mkdirSync(path.dirname(OUTPUT_SQL), { recursive: true });
  fs.writeFileSync(OUTPUT_SQL, lines.join('\n') + '\n', 'utf8');
  console.log(`[seed-drive] Exported ${collected.length} real Drive items to ${OUTPUT_SQL}`);
}

main().catch((err) => {
  console.error('[seed-drive] Failed:', err);
  process.exit(1);
});
