import pg from 'pg';
import fs from 'node:fs';

/**
 * Finds active membership packages that are duplicates (same package name, same purchase day).
 * Keeps the most complete copy; marks the others status='Merged' (nothing deleted).
 * Usage: U=<pg url> OUT=<report.json> npx tsx scripts/dedupe_active_packages.ts [--apply]
 */
const APPLY = process.argv.includes('--apply');
const completeness = (p: any) =>
  Object.values(p).filter((v) => v !== null && v !== undefined && v !== '').length +
  (String(p.id || '').startsWith('pkg-primary-') ? 2 : 0) +
  (p.financeConfirmed ? 1 : 0);

async function main() {
  const c = new pg.Client({ connectionString: process.env.U, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const { rows } = await c.query(
    `select tenant_id, doc_id, member_id, name, data from clients
     where tenant_id='inzanathletics' and coalesce(is_deleted,false)=false and jsonb_typeof(data->'packages')='array'`
  );
  const report: any[] = [];
  for (const r of rows) {
    const pk: any[] = r.data.packages;
    const groups = new Map<string, number[]>();
    pk.forEach((p, i) => {
      if (p?.status !== 'Active') return;
      const key = `${String(p.packageName || '').trim().toLowerCase()}|${String(p.createdAt || '').slice(0, 10)}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(i);
    });
    const merges: any[] = [];
    const newPk = pk.map((p) => ({ ...p }));
    for (const idxs of groups.values()) {
      if (idxs.length < 2) continue;
      const keep = [...idxs].sort((a, b) => completeness(pk[b]) - completeness(pk[a]))[0]!;
      for (const i of idxs) {
        if (i === keep) continue;
        newPk[i] = { ...newPk[i], status: 'Merged', mergedDuplicateOf: pk[keep].id, mergedAt: new Date().toISOString() };
        merges.push({
          package: pk[i].packageName,
          purchased: String(pk[i].createdAt || '').slice(0, 10),
          kept: `${pk[keep].id} (${pk[keep].startDate} → ${pk[keep].endDate})`,
          merged: `${pk[i].id} (${pk[i].startDate} → ${pk[i].endDate})`,
        });
      }
    }
    if (!merges.length) continue;
    report.push({ member: r.member_id, name: r.name, merges });
    if (APPLY) {
      await c.query(
        `update clients set data=jsonb_set(data,'{packages}',$3::jsonb), packages=$3::jsonb,
         updated_at=(extract(epoch from now())*1000)::bigint where tenant_id=$1 and doc_id=$2`,
        [r.tenant_id, r.doc_id, JSON.stringify(newPk)]
      );
    }
  }
  fs.writeFileSync(process.env.OUT || 'dedupe_report.json', JSON.stringify(report, null, 2));
  console.log(`${APPLY ? 'APPLIED' : 'DRY RUN'}: ${report.length} members, ${report.reduce((n, x) => n + x.merges.length, 0)} duplicate packages`);
  await c.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
