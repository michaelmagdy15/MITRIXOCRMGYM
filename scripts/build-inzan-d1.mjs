import { spawnSync } from 'node:child_process';
import path from 'node:path';

const ROOT = process.cwd();
const isWin = process.platform === 'win32';
const npxCmd = isWin ? 'npx.cmd' : 'npx';
const nodeCmd = process.execPath;

const env = {
  ...process.env,
  VITE_DB_BACKEND: 'd1',
  VITE_INZAN_DB_URL: process.env.VITE_INZAN_DB_URL || 'https://db.inzanathletics.com',
};

console.log(
  `[build-inzan-d1] Building Inzan bundle with VITE_DB_BACKEND=${env.VITE_DB_BACKEND} (${env.VITE_INZAN_DB_URL})...`
);

const viteBuild = spawnSync(npxCmd, ['vite', 'build'], {
  cwd: ROOT,
  env,
  stdio: 'inherit',
  shell: isWin,
});

if (viteBuild.status !== 0) {
  process.exit(viteBuild.status || 1);
}

const preparePages = spawnSync(nodeCmd, [path.join(ROOT, 'scripts', 'prepare-inzan-pages.mjs')], {
  cwd: ROOT,
  env,
  stdio: 'inherit',
});

if (preparePages.status !== 0) {
  process.exit(preparePages.status || 1);
}

console.log('[build-inzan-d1] Completed dist-inzan/ D1 production build.');
