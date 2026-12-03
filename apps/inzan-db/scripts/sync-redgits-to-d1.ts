import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInzanD1AdminFirestore } from '../../../src/utils/d1AdminFirestore.ts';
import { runInzanRedgitsSync } from '../../../src/routes/redgitsSync.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const APP_DIR = path.resolve(__dirname, '..');
const ADMIN_KEY_FILE = path.join(APP_DIR, '.tmp', '.admin-key');

async function main() {
  const adminKey =
    (process.env.INZAN_D1_ADMIN_KEY || '').trim() ||
    (fs.existsSync(ADMIN_KEY_FILE) ? fs.readFileSync(ADMIN_KEY_FILE, 'utf8').trim() : '');

  if (!adminKey) {
    throw new Error('Missing INZAN_D1_ADMIN_KEY env var or apps/inzan-db/.tmp/.admin-key');
  }

  const d1Url = (process.env.INZAN_D1_URL || 'https://db.inzanathletics.com').replace(/\/+$/, '');
  const d1Db = createInzanD1AdminFirestore(adminKey, d1Url);

  console.log(`Running live RedGITS full sync directly against live D1 (${d1Url})...`);
  const stats = await runInzanRedgitsSync({
    mode: 'full',
    bypassAgent: true,
    bypassWriteBudget: true,
    caller: {
      email: 'michaelmitry13@gmail.com',
      name: 'D1 Live RedGITS Sync',
    },
    dbOverride: d1Db,
  });

  console.log('\nLive RedGITS Sync Stats:');
  console.log(JSON.stringify(stats, null, 2));

  if ((stats.counts?.activeMembers ?? 0) < 500) {
    throw new Error(
      `Safety check failed: activeMembers=${stats.counts?.activeMembers ?? 0} (< 500)`
    );
  }
}

main().catch((err) => {
  console.error('RedGITS -> D1 sync failed:', err);
  process.exit(1);
});
