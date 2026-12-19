import pg from 'pg';
import fs from 'node:fs';
import { correctMembershipPackages, parseDay } from '../src/utils/membershipDaysLeft.ts';

const APPLY = process.argv.includes('--apply');
async function main() {
  const c = new pg.Client({ connectionString: process.env.U, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const { rows } = await c.query(
    `select tenant_id, doc_id, member_id, name, data from clients
     where tenant_id='inzanathletics' and coalesce(is_deleted,false)=false and jsonb_typeof(data->'packages')='array'`
  );
  const report: any[] = [];
  for (const r of rows) {
    const pk = r.data.packages as any[];
    const fixes = correctMembershipPackages(pk).filter((f) => f.changed);
    if (!fixes.length) continue;
    const newPk = pk.map((p) => ({ ...p }));
    for (const f of fixes) {
      newPk[f.index].startDate = f.newStart;
      newPk[f.index].endDate = f.newEnd;
    }
    const all = correctMembershipPackages(newPk);
    const latestEnd = all.reduce((m, f) => (f.newEnd > m ? f.newEnd : m), '');
    const oldExp = String(r.data.membershipExpiry || '').slice(0, 10);
    const today = new Date().toISOString().slice(0, 10);
    // Only touch members whose current expiry actually changes and who are not long expired.
    if ((oldExp && oldExp < today && latestEnd < today)) continue;
    // Only fix impossible expiries: more than 400 days away (longest plan is 1 year + freezes).
    const oldExpMs = Math.max(parseDay(oldExp) ?? 0, ...fixes.map((f) => parseDay(f.oldEnd) ?? 0));
    if (!oldExpMs || oldExpMs - Date.parse(`${today}T00:00:00Z`) <= 400 * 86_400_000) continue;
    if ((parseDay(latestEnd) ?? 0) - Date.parse(`${today}T00:00:00Z`) > 400 * 86_400_000) {
      console.log(`SKIP (needs manual review) #${r.member_id} ${r.name}: still ${latestEnd}`);
      continue;
    }
    report.push({ member: r.member_id, name: r.name, oldExpiry: oldExp, newExpiry: latestEnd, fixes });
    if (APPLY) {
      const data = { ...r.data, packages: newPk, membershipExpiry: latestEnd, membershipEndDate: latestEnd };
      await c.query(
        `update clients set data=$3::jsonb, packages=$4::jsonb, membership_expiry=$5, updated_at=(extract(epoch from now())*1000)::bigint
         where tenant_id=$1 and doc_id=$2`,
        [r.tenant_id, r.doc_id, JSON.stringify(data), JSON.stringify(newPk), latestEnd]
      );
    }
  }
  fs.writeFileSync(process.env.OUT || 'membership_fix_report.json', JSON.stringify(report, null, 2));
  console.log(`${APPLY ? 'APPLIED' : 'DRY RUN'}: ${report.length} members, ${report.reduce((n, x) => n + x.fixes.length, 0)} packages`);
  for (const x of report.slice(0, 40)) console.log(`#${x.member} ${x.name}: ${x.oldExpiry} -> ${x.newExpiry}`);
  await c.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
