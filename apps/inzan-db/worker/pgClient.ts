import { Pool, type PoolClient, type QueryResultRow } from 'pg';

export interface HyperdriveBinding {
  connectionString: string;
}

export interface PostgresEnvBindings {
  HYPERDRIVE?: HyperdriveBinding;
  NEON_DATABASE_URL?: string;
}

export interface PgTxClient {
  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[]
  ): Promise<{ rows: R[]; rowCount: number | null }>;
}

export type PgPoolFactory = (connectionString: string) => {
  connect(): Promise<
    PgTxClient & {
      release: (err?: Error | boolean) => void;
    }
  >;
  end(): Promise<void>;
};

const TENANT_ID_REGEX = /^[a-z0-9][a-z0-9_-]{0,62}$/i;

export function normalizeTenantId(raw?: string | null, fallback = 'inzanathletics'): string {
  const candidate = String(raw || '').trim().toLowerCase();
  if (!candidate) return fallback;
  if (!TENANT_ID_REGEX.test(candidate)) {
    throw new Error(`Invalid tenant_id format: "${raw}"`);
  }
  return candidate;
}

export function resolvePostgresConnectionString(env: PostgresEnvBindings): string | null {
  const hd = env.HYPERDRIVE?.connectionString?.trim();
  if (hd) return hd;
  const neonUrl = env.NEON_DATABASE_URL?.trim();
  if (neonUrl) return neonUrl;
  return null;
}

const defaultPoolFactory: PgPoolFactory = (connectionString: string) => {
  const isLocalHyperdrive =
    connectionString.includes('localhost') ||
    connectionString.includes('127.0.0.1') ||
    connectionString.includes('.hyperdrive.local');

  return new Pool({
    connectionString,
    max: 5,
    connectionTimeoutMillis: 6_000,
    idleTimeoutMillis: 10_000,
    ...(isLocalHyperdrive ? {} : { ssl: { rejectUnauthorized: false } }),
  }) as unknown as ReturnType<PgPoolFactory>;
};

/**
 * Opens a pooled PostgreSQL transaction via Cloudflare Hyperdrive (or direct Neon fallback)
 * and enforces Row-Level Security by setting `app.current_tenant` transaction-locally
 * (`set_config(..., true)` === parameterized `SET LOCAL app.current_tenant`).
 */
export async function withTenantTx<T>(
  env: PostgresEnvBindings,
  tenantId: string,
  fn: (client: PgTxClient, resolvedTenantId: string) => Promise<T>,
  options?: { poolFactory?: PgPoolFactory }
): Promise<T> {
  const safeTenantId = normalizeTenantId(tenantId);
  const connectionString = resolvePostgresConnectionString(env);
  if (!connectionString) {
    throw new Error('PostgreSQL connection is not configured (missing HYPERDRIVE and NEON_DATABASE_URL)');
  }

  const factory = options?.poolFactory ?? defaultPoolFactory;
  const pool = factory(connectionString);
  let client: (PgTxClient & { release: (err?: Error | boolean) => void }) | null = null;

  try {
    client = await pool.connect();
    await client.query('BEGIN');
    // Switch out of Neon's BYPASSRLS owner role into the NOBYPASSRLS tenant role for strict kernel RLS enforcement
    await client.query('SET LOCAL ROLE mitrixo_tenant_app');
    // Equivalent to `SET LOCAL app.current_tenant = $1`, using parameterized set_config(..., is_local=true)
    await client.query(`SELECT set_config('app.current_tenant', $1, true)`, [safeTenantId]);

    const result = await fn(client, safeTenantId);
    await client.query('COMMIT');
    client.release();
    client = null;
    return result;
  } catch (err) {
    if (client) {
      await client.query('ROLLBACK').catch(() => {});
      client.release(err instanceof Error ? err : true);
      client = null;
    }
    throw err;
  } finally {
    await pool.end().catch(() => {});
  }
}
