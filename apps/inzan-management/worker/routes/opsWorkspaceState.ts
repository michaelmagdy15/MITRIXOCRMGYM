import { ApiError, jsonOk, nowIso, parseJsonBody, safeJsonParse, type RequestContext } from '../env';

const STATE_ROW_ID = 'main';

async function ensureTable(db: D1Database): Promise<void> {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS ops_workspace_state (
         id TEXT PRIMARY KEY,
         state_json TEXT NOT NULL,
         version INTEGER NOT NULL DEFAULT 1,
         updated_by TEXT,
         updated_at TEXT NOT NULL
       )`
    )
    .run();
}

export interface LiveD1DocSummary {
  id: string;
  title: string;
  category: string;
  department: string;
  externalUrl: string;
}

async function loadLiveD1Docs(db: D1Database): Promise<LiveD1DocSummary[]> {
  try {
    const res = await db
      .prepare(
        `SELECT id, title, category, department, external_url
         FROM documents
         ORDER BY updated_at DESC
         LIMIT 250`
      )
      .all<{
        id: string;
        title: string;
        category: string;
        department: string;
        external_url: string;
      }>();
    return (res.results ?? []).map((r) => ({
      id: r.id,
      title: r.title,
      category: r.category,
      department: r.department,
      externalUrl: r.external_url,
    }));
  } catch {
    return [];
  }
}

export async function handleOpsWorkspaceStateRoutes(
  request: Request,
  path: string,
  ctx: RequestContext
): Promise<Response | null> {
  const { env, user } = ctx;

  if (path === '/api/ops-os/state' && request.method === 'GET') {
    await ensureTable(env.DB);

    const row = await env.DB.prepare(
      `SELECT state_json, version, updated_by, updated_at
       FROM ops_workspace_state
       WHERE id = ?`
    )
      .bind(STATE_ROW_ID)
      .first<{
        state_json: string;
        version: number;
        updated_by: string | null;
        updated_at: string;
      }>();

    const liveDocs = await loadLiveD1Docs(env.DB);

    if (!row) {
      return jsonOk({
        seeded: false,
        state: null,
        version: 0,
        updatedAt: null,
        updatedBy: null,
        liveDocs,
      });
    }

    const parsed = safeJsonParse<Record<string, unknown> | null>(row.state_json, null);
    if (!parsed || typeof parsed !== 'object') {
      return jsonOk({
        seeded: false,
        state: null,
        version: 0,
        updatedAt: null,
        updatedBy: null,
        liveDocs,
      });
    }

    return jsonOk({
      seeded: true,
      state: parsed,
      version: Number(row.version) || 1,
      updatedAt: row.updated_at,
      updatedBy: row.updated_by,
      liveDocs,
    });
  }

  if (path === '/api/ops-os/state' && request.method === 'PUT') {
    await ensureTable(env.DB);

    const body = await parseJsonBody<{
      state?: unknown;
      expectedVersion?: number;
    }>(request);

    if (!body.state || typeof body.state !== 'object' || Array.isArray(body.state)) {
      throw new ApiError(400, 'State payload must be a JSON object.');
    }

    const serialized = JSON.stringify(body.state);
    if (serialized.length > 1_500_000) {
      throw new ApiError(413, 'Workspace state payload exceeds maximum allowed size.');
    }

    const ts = nowIso();
    const updatedBy = user.email || user.fullName || user.id;

    const existing = await env.DB.prepare(
      `SELECT version FROM ops_workspace_state WHERE id = ?`
    )
      .bind(STATE_ROW_ID)
      .first<{ version: number }>();

    const nextVersion = existing ? (Number(existing.version) || 0) + 1 : 1;

    await env.DB.prepare(
      `INSERT INTO ops_workspace_state (id, state_json, version, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         state_json = excluded.state_json,
         version = excluded.version,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`
    )
      .bind(STATE_ROW_ID, serialized, nextVersion, updatedBy, ts)
      .run();

    return jsonOk({
      ok: true,
      version: nextVersion,
      updatedAt: ts,
      updatedBy,
    });
  }

  return null;
}
