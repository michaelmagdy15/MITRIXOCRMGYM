import { Pool } from "pg";
import { attachDatabasePool } from "@neon/functions";

const pool = process.env.DATABASE_URL
  ? new Pool({ connectionString: process.env.DATABASE_URL, max: 5 })
  : null;

if (pool) {
  attachDatabasePool(pool);
}

export default async function hello(_request?: Request): Promise<Response> {
  const startedAt = Date.now();
  let postgresOk = false;
  let fsDocsCount: number | null = null;
  let fsMetaCount: number | null = null;
  let error: string | undefined;

  if (pool) {
    try {
      const [docsRes, metaRes] = await Promise.all([
        pool.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM fs_docs"),
        pool.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM fs_meta"),
      ]);
      postgresOk = true;
      fsDocsCount = Number(docsRes.rows[0]?.count ?? 0);
      fsMetaCount = Number(metaRes.rows[0]?.count ?? 0);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  } else {
    error = "DATABASE_URL not configured";
  }

  return Response.json(
    {
      ok: postgresOk,
      service: "neon-functions",
      message: "Hello from Neon Functions",
      branch: process.env.NEON_BRANCH || "production",
      postgresOk,
      fsDocsCount,
      fsMetaCount,
      latencyMs: Date.now() - startedAt,
      ...(error ? { error } : {}),
      ts: Date.now(),
    },
    { status: postgresOk ? 200 : 500 }
  );
}
