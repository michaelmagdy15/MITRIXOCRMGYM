import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const INZAN_ONLY_PATTERNS = [
  /^apps\/inzan-db\//,
  /^apps\/inzan-dns-guard\//,
  /^apps\/inzan-management\//,
  /^scripts\/build-inzan-d1\.mjs$/,
  /^scripts\/prepare-inzan-pages\.mjs$/,
  /^src\/config\/inzanFirebaseConfig\.ts$/,
  /^src\/components\/Inzan/,
  /^src\/components\/Sgf/,
  /^src\/utils\/inzan/,
  /^src\/utils\/sgfScope\.ts$/,
];

const STRIKE_ONLY_PATTERNS = [
  /^mobile\//,
  /^mobile-native\//,
  /^server\.ts$/,
  /^firestore-tenant\.rules$/,
  /^firebase\.standalone\.json$/,
  /^src\/config\/strikeDedicatedConfig\.ts$/,
  /^\.github\/workflows\/deploy-strike-dedicated\.yml$/,
];

function normalizePath(p) {
  return String(p || '').trim().replace(/\\/g, '/').replace(/^\.\//, '');
}

export function classifyTenantFile(filePath) {
  const norm = normalizePath(filePath);
  if (!norm) return 'shared';
  if (INZAN_ONLY_PATTERNS.some((rx) => rx.test(norm))) return 'inzan';
  if (STRIKE_ONLY_PATTERNS.some((rx) => rx.test(norm))) return 'strike';
  return 'shared';
}

export function parseLabels(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map((l) => String(l || '').trim().toLowerCase()).filter(Boolean);
  }
  const s = String(raw).trim();
  if (!s) return [];
  if (s.startsWith('[')) {
    try {
      const parsed = JSON.parse(s);
      if (Array.isArray(parsed)) {
        return parsed.map((l) => String(l || '').trim().toLowerCase()).filter(Boolean);
      }
    } catch {
      // fall through to comma split
    }
  }
  return s.split(',').map((l) => l.trim().toLowerCase()).filter(Boolean);
}

export function evaluateTenantBoundary(files, labels = []) {
  const cleanFiles = (files || []).map(normalizePath).filter(Boolean);
  const labelList = parseLabels(labels);
  const hasCrossTenantLabel = labelList.includes('cross-tenant');

  const inzanFiles = [];
  const strikeFiles = [];
  const sharedFiles = [];

  for (const f of cleanFiles) {
    const kind = classifyTenantFile(f);
    if (kind === 'inzan') inzanFiles.push(f);
    else if (kind === 'strike') strikeFiles.push(f);
    else sharedFiles.push(f);
  }

  const mixesTenants = inzanFiles.length > 0 && strikeFiles.length > 0;
  if (mixesTenants && !hasCrossTenantLabel) {
    return {
      ok: false,
      scope: 'mixed-blocked',
      hasCrossTenantLabel,
      inzanFiles,
      strikeFiles,
      sharedFiles,
      message: [
        'ERROR: This PR mixes INZAN-only and Strike-only paths without the `cross-tenant` label.',
        '',
        `INZAN-only files (${inzanFiles.length}):`,
        ...inzanFiles.map((f) => `  - ${f}`),
        '',
        `Strike-only files (${strikeFiles.length}):`,
        ...strikeFiles.map((f) => `  - ${f}`),
        '',
        'How to resolve:',
        '  1. Split this PR into separate `feat/inzan-*` and `feat/strike-*` PRs (preferred), OR',
        '  2. If a coordinated change is intentional, add the `cross-tenant` label to the PR and re-run checks.',
      ].join('\n'),
    };
  }

  let scope = 'Shared Core';
  if (mixesTenants && hasCrossTenantLabel) {
    scope = 'Cross-Tenant (approved via label)';
  } else if (inzanFiles.length > 0) {
    scope = 'INZAN-only';
  } else if (strikeFiles.length > 0) {
    scope = 'Strike-only';
  }

  return {
    ok: true,
    scope,
    hasCrossTenantLabel,
    inzanFiles,
    strikeFiles,
    sharedFiles,
    message: `OK: Tenant boundary check passed. Detected scope: ${scope} (inzan=${inzanFiles.length}, strike=${strikeFiles.length}, shared=${sharedFiles.length}).`,
  };
}

function readFilesFromCli() {
  const args = process.argv.slice(2);
  const baseIdx = args.indexOf('--base');
  if (baseIdx !== -1 && args[baseIdx + 1]) {
    const baseRef = args[baseIdx + 1];
    const out = execSync(`git diff --name-only ${baseRef}...HEAD`, { encoding: 'utf8' });
    return out.split(/\r?\n/).filter(Boolean);
  }
  if (!process.stdin.isTTY) {
    const piped = fs.readFileSync(0, 'utf8');
    if (piped.trim().length > 0) {
      return piped.split(/\r?\n/).filter(Boolean);
    }
  }
  const out = execSync('git diff --name-only HEAD', { encoding: 'utf8' });
  return out.split(/\r?\n/).filter(Boolean);
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const files = readFilesFromCli();
  const labels = parseLabels(process.env.PR_LABELS || '');
  const result = evaluateTenantBoundary(files, labels);
  if (!result.ok) {
    console.error(result.message);
    process.exit(1);
  }
  console.log(result.message);
}
