import type { Express, Request, Response } from "express";
import crypto from "node:crypto";
import { Pool } from "pg";
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { createRealtime, rawSql, type RealtimeDirectServer, type RealtimeServer } from "@neon/realtime/server";

// ---------------------------------------------------------------------------
// 1. Neon Lakebase Postgres (node-postgres Pool on long-running Express host)
// ---------------------------------------------------------------------------

let pgPool: Pool | null = null;

export function isNeonPostgresConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL && process.env.DATABASE_URL.includes("neon.tech"));
}

export function getNeonPgPool(): Pool {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not configured");
  }
  if (!pgPool) {
    pgPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 5,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 8_000,
    });
    pgPool.on("error", (err) => {
      console.error("[Neon Postgres] Idle pool error:", err.message);
    });
  }
  return pgPool;
}

export async function pingNeonPostgres(): Promise<{
  ok: boolean;
  configured: boolean;
  latencyMs: number;
  fsDocsCount: number;
  fsMetaCount: number;
  branch: string;
  error?: string;
}> {
  const configured = isNeonPostgresConfigured();
  const startedAt = Date.now();
  if (!process.env.DATABASE_URL) {
    return {
      ok: false,
      configured: false,
      latencyMs: 0,
      fsDocsCount: 0,
      fsMetaCount: 0,
      branch: process.env.NEON_BRANCH || "production",
      error: "DATABASE_URL is not set",
    };
  }
  try {
    const pool = getNeonPgPool();
    await pool.query("SELECT 1");
    const [docsRes, metaRes] = await Promise.all([
      pool.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM fs_docs"),
      pool.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM fs_meta"),
    ]);
    return {
      ok: true,
      configured,
      latencyMs: Date.now() - startedAt,
      fsDocsCount: Number(docsRes.rows[0]?.count ?? 0),
      fsMetaCount: Number(metaRes.rows[0]?.count ?? 0),
      branch: process.env.NEON_BRANCH || "production",
    };
  } catch (err) {
    return {
      ok: false,
      configured,
      latencyMs: Date.now() - startedAt,
      fsDocsCount: 0,
      fsMetaCount: 0,
      branch: process.env.NEON_BRANCH || "production",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function getNeonDoc(
  colPath: string,
  docId: string
): Promise<{ exists: boolean; id: string; col: string; data?: Record<string, unknown>; createdAt?: number; updatedAt?: number }> {
  const pool = getNeonPgPool();
  const res = await pool.query<{
    doc_id: string;
    data: Record<string, unknown> | string;
    created_at: string | number;
    updated_at: string | number;
  }>(
    `SELECT doc_id, data, created_at, updated_at
     FROM fs_docs
     WHERE col_path = $1 AND doc_id = $2
     LIMIT 1`,
    [colPath, docId]
  );
  const row = res.rows[0];
  if (!row) {
    return { exists: false, id: docId, col: colPath };
  }
  const parsed = typeof row.data === "string" ? (JSON.parse(row.data) as Record<string, unknown>) : row.data;
  return {
    exists: true,
    id: row.doc_id,
    col: colPath,
    data: parsed,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

export async function upsertNeonDoc(
  colPath: string,
  docId: string,
  data: Record<string, unknown>,
  nowMs = Date.now()
): Promise<void> {
  const pool = getNeonPgPool();
  await pool.query(
    `INSERT INTO fs_docs (col_path, doc_id, data, created_at, updated_at)
     VALUES ($1, $2, $3::jsonb, $4, $4)
     ON CONFLICT (col_path, doc_id) DO UPDATE SET
       data = EXCLUDED.data,
       updated_at = EXCLUDED.updated_at`,
    [colPath, docId, JSON.stringify(data), nowMs]
  );
  await pool.query(
    `INSERT INTO fs_meta (col_path, version, updated_at)
     VALUES ($1, 1, $2)
     ON CONFLICT (col_path) DO UPDATE SET
       version = fs_meta.version + 1,
       updated_at = EXCLUDED.updated_at`,
    [colPath, nowMs]
  );
}

export async function deleteNeonDoc(colPath: string, docId: string, nowMs = Date.now()): Promise<void> {
  const pool = getNeonPgPool();
  await pool.query(`DELETE FROM fs_docs WHERE col_path = $1 AND doc_id = $2`, [colPath, docId]);
  await pool.query(
    `INSERT INTO fs_meta (col_path, version, updated_at)
     VALUES ($1, 1, $2)
     ON CONFLICT (col_path) DO UPDATE SET
       version = fs_meta.version + 1,
       updated_at = EXCLUDED.updated_at`,
    [colPath, nowMs]
  );
}

// ---------------------------------------------------------------------------
// 2. Neon Auth (Managed Better Auth JWKS verification alongside Firebase Auth)
// ---------------------------------------------------------------------------

interface CachedJwks {
  keys: Array<Record<string, unknown>>;
  fetchedAt: number;
}

let cachedNeonJwks: CachedJwks | null = null;

async function fetchNeonJwks(): Promise<Array<Record<string, unknown>>> {
  const jwksUrl = process.env.NEON_AUTH_JWKS_URL;
  if (!jwksUrl) {
    throw new Error("NEON_AUTH_JWKS_URL is not configured");
  }
  if (cachedNeonJwks && Date.now() - cachedNeonJwks.fetchedAt < 5 * 60_000) {
    return cachedNeonJwks.keys;
  }
  const res = await fetch(jwksUrl, { signal: AbortSignal.timeout(8_000) });
  if (!res.ok) {
    throw new Error(`Neon Auth JWKS fetch failed with HTTP ${res.status}`);
  }
  const body = (await res.json()) as { keys?: Array<Record<string, unknown>> };
  const keys = Array.isArray(body.keys) ? body.keys : [];
  cachedNeonJwks = { keys, fetchedAt: Date.now() };
  return keys;
}

export async function checkNeonAuthStatus(): Promise<{
  ok: boolean;
  configured: boolean;
  baseUrl?: string;
  jwksUrl?: string;
  keyCount: number;
  error?: string;
}> {
  const baseUrl = process.env.NEON_AUTH_BASE_URL;
  const jwksUrl = process.env.NEON_AUTH_JWKS_URL;
  if (!baseUrl || !jwksUrl) {
    return { ok: false, configured: false, keyCount: 0, error: "NEON_AUTH_BASE_URL or NEON_AUTH_JWKS_URL missing" };
  }
  try {
    const keys = await fetchNeonJwks();
    return {
      ok: keys.length > 0,
      configured: true,
      baseUrl,
      jwksUrl,
      keyCount: keys.length,
    };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      baseUrl,
      jwksUrl,
      keyCount: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function verifyNeonAuthJwt(token: string): Promise<Record<string, unknown> | null> {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) return null;
  const header = JSON.parse(Buffer.from(headerB64, "base64url").toString("utf8")) as { alg?: string; kid?: string };
  const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as Record<string, unknown>;
  const keys = await fetchNeonJwks();
  const candidates = header.kid ? keys.filter((k) => k.kid === header.kid) : keys;
  const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, "utf8");
  const signature = Buffer.from(sigB64, "base64url");

  for (const jwk of candidates) {
    try {
      const keyObj = crypto.createPublicKey({ key: jwk as crypto.JsonWebKey, format: "jwk" });
      const verified = crypto.verify(null, signingInput, keyObj, signature);
      if (verified) {
        if (typeof payload.exp === "number" && payload.exp * 1000 < Date.now()) {
          return null;
        }
        return payload;
      }
    } catch {
      // Try next key
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// 3. Neon Object Storage (S3-compatible with forcePathStyle: true)
// ---------------------------------------------------------------------------

export const DEFAULT_NEON_BUCKET = "uploads";
let s3Client: S3Client | null = null;

export function getNeonS3Client(): S3Client {
  if (!process.env.AWS_ENDPOINT_URL_S3 || !process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY) {
    throw new Error("Neon Object Storage AWS_* env vars are not configured");
  }
  if (!s3Client) {
    s3Client = new S3Client({
      endpoint: process.env.AWS_ENDPOINT_URL_S3,
      region: process.env.AWS_REGION || "eu-central-1",
      forcePathStyle: true,
      credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
      },
    });
  }
  return s3Client;
}

export async function uploadNeonObject(
  key: string,
  body: Buffer | Uint8Array | string,
  contentType = "application/octet-stream",
  bucket = DEFAULT_NEON_BUCKET
): Promise<void> {
  await getNeonS3Client().send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: body,
      ContentType: contentType,
    })
  );
}

export async function getNeonPresignedUrl(
  key: string,
  expiresIn = 3600,
  bucket = DEFAULT_NEON_BUCKET
): Promise<string> {
  return getSignedUrl(
    getNeonS3Client(),
    new GetObjectCommand({ Bucket: bucket, Key: key }),
    { expiresIn }
  );
}

export async function deleteNeonObject(key: string, bucket = DEFAULT_NEON_BUCKET): Promise<void> {
  await getNeonS3Client().send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}

export async function checkNeonStorageStatus(bucket = DEFAULT_NEON_BUCKET): Promise<{
  ok: boolean;
  configured: boolean;
  bucket: string;
  endpoint?: string;
  region: string;
  sampleKeyCount: number;
  error?: string;
}> {
  const endpoint = process.env.AWS_ENDPOINT_URL_S3;
  const region = process.env.AWS_REGION || "eu-central-1";
  if (!endpoint || !process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY) {
    return { ok: false, configured: false, bucket, region, sampleKeyCount: 0, error: "S3 env vars missing" };
  }
  try {
    const out = await getNeonS3Client().send(new ListObjectsV2Command({ Bucket: bucket, MaxKeys: 5 }));
    return {
      ok: true,
      configured: true,
      bucket,
      endpoint,
      region,
      sampleKeyCount: out.KeyCount ?? 0,
    };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      bucket,
      endpoint,
      region,
      sampleKeyCount: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function runNeonStorageRoundtrip(bucket = DEFAULT_NEON_BUCKET): Promise<{
  ok: boolean;
  bucket: string;
  key: string;
  presignedStatus: number;
  bytesMatched: boolean;
  cleanedUp: boolean;
  error?: string;
}> {
  const key = `_health/neon-e2e-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.json`;
  const payload = JSON.stringify({ service: "neon-object-storage", ok: true, ts: Date.now() });
  let cleanedUp = false;
  try {
    await uploadNeonObject(key, payload, "application/json", bucket);
    const url = await getNeonPresignedUrl(key, 300, bucket);
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    const bodyText = await res.text();
    await deleteNeonObject(key, bucket);
    cleanedUp = true;
    return {
      ok: res.ok && bodyText === payload,
      bucket,
      key,
      presignedStatus: res.status,
      bytesMatched: bodyText === payload,
      cleanedUp,
    };
  } catch (err) {
    if (!cleanedUp) {
      await deleteNeonObject(key, bucket).catch(() => {});
    }
    return {
      ok: false,
      bucket,
      key,
      presignedStatus: 0,
      bytesMatched: false,
      cleanedUp,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

// ---------------------------------------------------------------------------
// 4. Neon Functions
// ---------------------------------------------------------------------------

export function getNeonFunctionUrl(slug = "hello"): string | null {
  const branchId = (process.env.NEON_BRANCH_ID || "").trim();
  const suffix = (process.env.NEON_FUNCTION_HOST_SUFFIX || "").trim().replace(/^\.+/, "");
  if (!branchId || !suffix) return null;
  return `https://${branchId}-${slug}.${suffix}/`;
}

export async function checkNeonFunctionHealth(slug = "hello"): Promise<{
  ok: boolean;
  configured: boolean;
  url?: string;
  status: number;
  latencyMs: number;
  payload?: unknown;
  error?: string;
}> {
  const fnUrl = getNeonFunctionUrl(slug);
  if (!fnUrl) {
    return {
      ok: false,
      configured: false,
      status: 0,
      latencyMs: 0,
      error: "NEON_BRANCH_ID or NEON_FUNCTION_HOST_SUFFIX missing",
    };
  }
  const startedAt = Date.now();
  try {
    const res = await fetch(fnUrl, { signal: AbortSignal.timeout(10_000) });
    const text = await res.text();
    let payload: unknown = text;
    try {
      payload = JSON.parse(text);
    } catch {
      // keep raw text
    }
    return {
      ok: res.ok,
      configured: true,
      url: fnUrl,
      status: res.status,
      latencyMs: Date.now() - startedAt,
      payload,
    };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      url: fnUrl,
      status: 0,
      latencyMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

// ---------------------------------------------------------------------------
// 5. Neon AI Gateway
// ---------------------------------------------------------------------------

interface NeonModelEntry {
  id: string;
  enabled?: boolean;
  unavailable_reason?: string;
  recovery_url?: string;
}

export async function checkNeonAiGatewayStatus(): Promise<{
  ok: boolean;
  configured: boolean;
  reachable: boolean;
  baseUrl?: string;
  totalModels: number;
  enabledModels: number;
  creditsRequired: boolean;
  recoveryUrl?: string;
  sampleModels: string[];
  error?: string;
}> {
  const baseUrl = process.env.NEON_AI_GATEWAY_BASE_URL;
  const token = process.env.NEON_AI_GATEWAY_TOKEN;
  if (!baseUrl || !token) {
    return {
      ok: false,
      configured: false,
      reachable: false,
      totalModels: 0,
      enabledModels: 0,
      creditsRequired: false,
      sampleModels: [],
      error: "NEON_AI_GATEWAY_BASE_URL or NEON_AI_GATEWAY_TOKEN missing",
    };
  }
  try {
    const res = await fetch(`${baseUrl}/v1/models`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) {
      return {
        ok: false,
        configured: true,
        reachable: true,
        baseUrl,
        totalModels: 0,
        enabledModels: 0,
        creditsRequired: res.status === 403,
        sampleModels: [],
        error: `AI Gateway /v1/models returned HTTP ${res.status}`,
      };
    }
    const body = (await res.json()) as { data?: NeonModelEntry[] };
    const models = Array.isArray(body.data) ? body.data : [];
    const enabled = models.filter((m) => m.enabled !== false);
    const creditsRequired =
      models.length > 0 &&
      enabled.length === 0 &&
      models.some((m) => m.unavailable_reason === "paid_plan_required");
    const recoveryUrl = models.find((m) => m.recovery_url)?.recovery_url;

    return {
      ok: true,
      configured: true,
      reachable: true,
      baseUrl,
      totalModels: models.length,
      enabledModels: enabled.length,
      creditsRequired,
      ...(recoveryUrl ? { recoveryUrl } : {}),
      sampleModels: models.slice(0, 5).map((m) => m.id),
    };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      reachable: false,
      baseUrl,
      totalModels: 0,
      enabledModels: 0,
      creditsRequired: false,
      sampleModels: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function callNeonAiChat(
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>,
  model = "gpt-5-mini"
): Promise<{ ok: boolean; status: number; data: unknown }> {
  const baseUrl = process.env.NEON_AI_GATEWAY_BASE_URL;
  const token = process.env.NEON_AI_GATEWAY_TOKEN;
  if (!baseUrl || !token) {
    throw new Error("Neon AI Gateway env vars missing");
  }
  const res = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ model, messages }),
    signal: AbortSignal.timeout(30_000),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

// ---------------------------------------------------------------------------
// 6. Neon Realtime (Live SQL Query sealing + direct server WebSocket support)
// ---------------------------------------------------------------------------

function extractDbNameFromUrl(databaseUrl?: string): string {
  if (!databaseUrl) return "neondb";
  try {
    const parsed = new URL(databaseUrl);
    const name = parsed.pathname.replace(/^\/+/, "").trim();
    return name || "neondb";
  } catch {
    return "neondb";
  }
}

let realtimeInstance: RealtimeDirectServer<any> | RealtimeServer<any> | null = null;

export function getNeonRealtimeServer(): RealtimeDirectServer<any> | RealtimeServer<any> {
  const secret = process.env.NEON_REALTIME_SECRET;
  const url = process.env.NEON_REALTIME_URL;
  if (!secret) {
    throw new Error("NEON_REALTIME_SECRET is not configured");
  }
  if (!realtimeInstance) {
    const db = extractDbNameFromUrl(process.env.DATABASE_URL);
    if (url) {
      realtimeInstance = createRealtime({ secret, db, url });
    } else {
      realtimeInstance = createRealtime({ secret, db });
    }
  }
  return realtimeInstance;
}

export const FS_META_LIVE_SQL = rawSql<{ col_path: string; version: string; updated_at: string }>(
  `SELECT col_path, version, updated_at FROM fs_meta ORDER BY updated_at DESC LIMIT 50`
);

export async function sealFsMetaLiveQuery() {
  const rt = getNeonRealtimeServer();
  return rt.seal({ query: FS_META_LIVE_SQL });
}

export async function checkNeonRealtimeStatus(): Promise<{
  ok: boolean;
  configured: boolean;
  realtimeUrl?: string;
  dbName: string;
  error?: string;
}> {
  const realtimeUrl = process.env.NEON_REALTIME_URL;
  const secret = process.env.NEON_REALTIME_SECRET;
  const dbName = extractDbNameFromUrl(process.env.DATABASE_URL);
  if (!realtimeUrl || !secret) {
    return { ok: false, configured: false, dbName, error: "NEON_REALTIME_URL or NEON_REALTIME_SECRET missing" };
  }
  try {
    const sealed = await sealFsMetaLiveQuery();
    return {
      ok: Boolean(sealed && typeof sealed === "object"),
      configured: true,
      realtimeUrl,
      dbName,
    };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      realtimeUrl,
      dbName,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

// ---------------------------------------------------------------------------
// Express Route Registration (strictly additive; no impact on Strike/VBT)
// ---------------------------------------------------------------------------

function isAuthorizedNeonAdminRequest(req: Request): boolean {
  const remoteIp = req.ip || req.socket?.remoteAddress || "";
  const isLoopback =
    remoteIp === "127.0.0.1" ||
    remoteIp === "::1" ||
    remoteIp === "::ffff:127.0.0.1";
  if (isLoopback && !req.headers["x-forwarded-for"]) {
    return true;
  }
  const configuredKey = process.env.INZAN_D1_ADMIN_KEY || process.env.CRON_SECRET;
  const providedKey = String(req.headers["x-inzan-d1-key"] || req.headers["x-cron-secret"] || "");
  if (configuredKey && providedKey && providedKey === configuredKey) {
    return true;
  }
  return false;
}

export function registerNeonRoutes(app: Express): void {
  app.get("/api/neon/status", async (_req: Request, res: Response) => {
    const [postgres, auth, objectStorage, functions, aiGateway, realtime] = await Promise.all([
      pingNeonPostgres(),
      checkNeonAuthStatus(),
      checkNeonStorageStatus(),
      checkNeonFunctionHealth("hello"),
      checkNeonAiGatewayStatus(),
      checkNeonRealtimeStatus(),
    ]);
    const allCoreOk = postgres.ok && auth.ok && objectStorage.ok && functions.ok && aiGateway.reachable && realtime.ok;
    res.status(allCoreOk ? 200 : 207).json({
      ok: allCoreOk,
      branch: process.env.NEON_BRANCH || "production",
      branchId: process.env.NEON_BRANCH_ID || null,
      services: {
        postgres,
        auth,
        objectStorage,
        functions,
        aiGateway,
        realtime,
      },
      ts: Date.now(),
    });
  });

  app.get("/api/neon/postgres/ping", async (_req: Request, res: Response) => {
    const result = await pingNeonPostgres();
    res.status(result.ok ? 200 : 500).json(result);
  });

  app.get("/api/neon/auth/status", async (_req: Request, res: Response) => {
    const result = await checkNeonAuthStatus();
    res.status(result.ok ? 200 : 500).json(result);
  });

  app.get("/api/neon/storage/status", async (_req: Request, res: Response) => {
    const result = await checkNeonStorageStatus();
    res.status(result.ok ? 200 : 500).json(result);
  });

  app.post("/api/neon/storage/roundtrip", async (req: Request, res: Response) => {
    if (!isAuthorizedNeonAdminRequest(req)) {
      return res.status(403).json({ error: "Forbidden: admin key or localhost required" });
    }
    const result = await runNeonStorageRoundtrip();
    return res.status(result.ok ? 200 : 500).json(result);
  });

  app.get("/api/neon/functions/status", async (_req: Request, res: Response) => {
    const result = await checkNeonFunctionHealth("hello");
    res.status(result.ok ? 200 : 500).json(result);
  });

  app.get("/api/neon/ai/status", async (_req: Request, res: Response) => {
    const result = await checkNeonAiGatewayStatus();
    res.status(result.reachable ? 200 : 500).json(result);
  });

  app.get("/api/neon/realtime/seal", async (_req: Request, res: Response) => {
    try {
      const sealedQuery = await sealFsMetaLiveQuery();
      res.json({
        ok: true,
        realtimeUrl: process.env.NEON_REALTIME_URL || null,
        sealedQuery,
        ts: Date.now(),
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });
}
