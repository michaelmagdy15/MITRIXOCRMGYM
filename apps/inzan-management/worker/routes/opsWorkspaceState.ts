import type { CrmStaffEntry, LiveD1DocSummary } from '../../src/ops/opsPrototypeEngine';
import { ApiError, jsonOk, nowIso, parseJsonBody, safeJsonParse, type RequestContext, type Env } from '../env';
import { runOpsWorkspaceDailySweep } from '../opsCron';

const STATE_ROW_ID = 'main';

const DEMO_DOC_PATTERNS = [
  '1inzanOpeningSopDemo',
  '1FAIpQLSeInzanMaintenanceDemo',
  '1inzanFrontDeskManual',
  '1inzanQ4MasterPlan',
  '1inzanCoachReviewSheet',
  '1inzanFinanceReport',
];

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

export async function loadLiveCrmStaff(env: Env): Promise<CrmStaffEntry[]> {
  if (!env.CRM_DB) return [];
  try {
    const res = await env.CRM_DB.prepare(
      `SELECT doc_id, data
       FROM fs_docs
       WHERE col_path = 'users'
         AND COALESCE(json_extract(data, '$.role'), '') != 'client'
         AND COALESCE(json_extract(data, '$.status'), 'working') != 'nonworking'
       LIMIT 200`
    ).all<{ doc_id: string; data: string }>();

    const out: CrmStaffEntry[] = [];
    for (const row of res.results ?? []) {
      const parsed = safeJsonParse<Record<string, unknown>>(row.data, {});
      const role = String(parsed.role || '').trim().toLowerCase();
      if (!role || role === 'client') continue;
      const email = String(parsed.email || '').trim().toLowerCase();
      if (!email || email.endsWith('.mitrixo-member.local')) continue;
      const rawName = String(parsed.name || parsed.fullName || email.split('@')[0]).trim();
      out.push({
        uid: row.doc_id,
        name: rawName.replace(/\bMicheal Magdy\b/gi, 'Michael Magdy'),
        email,
        role,
        jobTitle: parsed.jobTitle ? String(parsed.jobTitle).trim() : null,
        department: parsed.department ? String(parsed.department).trim() : null,
        staffId: parsed.staffId ? String(parsed.staffId).trim() : null,
        coachId: parsed.coachId ? String(parsed.coachId).trim() : null,
        phone: parsed.phone ? String(parsed.phone).trim() : null,
      });
    }

    return out.sort((a, b) => a.name.localeCompare(b.name));
  } catch (err) {
    console.warn('[OpsOS] Failed loading CRM staff:', err);
    return [];
  }
}

async function loadLiveDriveAndDocs(db: D1Database): Promise<LiveD1DocSummary[]> {
  const out: LiveD1DocSummary[] = [];
  const seenUrls = new Set<string>();

  try {
    const driveRes = await db
      .prepare(
        `SELECT google_file_id, name, department, pillar, subfolder_path, web_view_link, sensitivity
         FROM drive_sync_items
         WHERE web_view_link IS NOT NULL AND web_view_link != ''
         ORDER BY pinned DESC, modified_time DESC
         LIMIT 500`
      )
      .all<{
        google_file_id: string;
        name: string;
        department: string;
        pillar: string;
        subfolder_path: string;
        web_view_link: string;
        sensitivity: string;
      }>();

    for (const r of driveRes.results ?? []) {
      if (seenUrls.has(r.web_view_link)) continue;
      seenUrls.add(r.web_view_link);
      out.push({
        id: r.google_file_id,
        title: r.name,
        category: `${r.pillar || ''} ${r.subfolder_path || ''}`.trim(),
        department: r.department || 'All',
        externalUrl: r.web_view_link,
        sensitivity: r.sensitivity || 'public_staff',
        source: 'drive',
      });
    }
  } catch (err) {
    console.warn('[OpsOS] Failed loading drive_sync_items:', err);
  }

  try {
    const docRes = await db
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

    for (const r of docRes.results ?? []) {
      if (!r.external_url || seenUrls.has(r.external_url)) continue;
      if (DEMO_DOC_PATTERNS.some((pat) => r.external_url.includes(pat))) continue;
      seenUrls.add(r.external_url);
      out.push({
        id: r.id,
        title: r.title,
        category: r.category,
        department: r.department,
        externalUrl: r.external_url,
        sensitivity: 'public_staff',
        source: 'd1',
      });
    }
  } catch (err) {
    console.warn('[OpsOS] Failed loading documents:', err);
  }

  return out;
}

export async function handleOpsWorkspaceStateRoutes(
  request: Request,
  path: string,
  ctx: RequestContext
): Promise<Response | null> {
  const { env, user } = ctx;

  if (path === '/api/ops-os/state' && request.method === 'GET') {
    await ensureTable(env.DB);

    const [row, crmStaff, driveDocs] = await Promise.all([
      env.DB.prepare(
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
        }>(),
      loadLiveCrmStaff(env),
      loadLiveDriveAndDocs(env.DB),
    ]);

    if (!row) {
      return jsonOk({
        seeded: false,
        state: null,
        version: 0,
        updatedAt: null,
        updatedBy: null,
        crmStaff,
        driveDocs,
        liveDocs: driveDocs,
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
        crmStaff,
        driveDocs,
        liveDocs: driveDocs,
      });
    }

    return jsonOk({
      seeded: true,
      state: parsed,
      version: Number(row.version) || 1,
      updatedAt: row.updated_at,
      updatedBy: row.updated_by,
      crmStaff,
      driveDocs,
      liveDocs: driveDocs,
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

    const existing = await env.DB.prepare(
      `SELECT state_json, version FROM ops_workspace_state WHERE id = ?`
    )
      .bind(STATE_ROW_ID)
      .first<{ state_json: string; version: number }>();

    const existingVersion = existing ? Number(existing.version) || 0 : 0;

    if (
      existing &&
      typeof body.expectedVersion === 'number' &&
      body.expectedVersion > 0 &&
      existingVersion !== body.expectedVersion
    ) {
      const latestState = safeJsonParse<Record<string, unknown> | null>(existing.state_json, null);
      return new Response(
        JSON.stringify({
          error: 'Workspace was updated by another manager.',
          conflict: true,
          version: existingVersion,
          state: latestState,
        }),
        {
          status: 409,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
          },
        }
      );
    }

    let nextStateObj = body.state as Record<string, unknown>;

    // Server-side RBAC: non-executives cannot alter seat assignments or governance matrices
    if (existing && user.roleLevel !== 'executive') {
      const prevState = safeJsonParse<Record<string, unknown>>(existing.state_json, {});
      nextStateObj = {
        ...nextStateObj,
        seatAssignments: prevState.seatAssignments ?? nextStateObj.seatAssignments,
        del: prevState.del ?? nextStateObj.del,
        app: prevState.app ?? nextStateObj.app,
        esc: prevState.esc ?? nextStateObj.esc,
      };
    }

    const serialized = JSON.stringify(nextStateObj);
    if (serialized.length > 2_000_000) {
      throw new ApiError(413, 'Workspace state payload exceeds maximum allowed size.');
    }

    const ts = nowIso();
    const updatedBy = user.email || user.fullName || user.id;
    const nextVersion = existing ? existingVersion + 1 : 1;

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

  if (path === '/api/ops-os/run-daily-sweep' && request.method === 'POST') {
    if (user.roleLevel !== 'executive') {
      throw new ApiError(403, 'Only executives can trigger the daily sweep manually.');
    }
    const result = await runOpsWorkspaceDailySweep(env);
    return jsonOk(result);
  }

  return null;
}
