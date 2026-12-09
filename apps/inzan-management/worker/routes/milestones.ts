import { INZAN_DEPARTMENTS, type InzanDepartment } from '../../shared/inzanOrg';
import type { MilestoneStatus } from '../../shared/types';
import { loadAllStaff, mapDocumentRow, mapMilestoneRow } from '../db';
import { ApiError, jsonOk, newId, nowIso, parseJsonBody, type RequestContext } from '../env';
import { logActivity } from '../notifications';

const VALID_MS_STATUSES: MilestoneStatus[] = ['on_track', 'at_risk', 'delayed', 'completed'];

async function loadDocsAndTaskCounts(env: RequestContext['env'], staffById: Awaited<ReturnType<typeof loadAllStaff>>['byId']) {
  const [docsRes, tasksRes] = await Promise.all([
    env.DB.prepare('SELECT * FROM documents').all<Record<string, unknown>>(),
    env.DB.prepare('SELECT milestone_id, status FROM tasks WHERE milestone_id IS NOT NULL').all<{
      milestone_id: string;
      status: string;
    }>(),
  ]);

  const docsMap = new Map<string, { title: string; externalUrl: string }>();
  for (const r of docsRes.results ?? []) {
    const d = mapDocumentRow(r, staffById);
    docsMap.set(d.id, { title: d.title, externalUrl: d.externalUrl });
  }

  const taskCounts = new Map<string, { total: number; completed: number }>();
  for (const t of tasksRes.results ?? []) {
    const cur = taskCounts.get(t.milestone_id) ?? { total: 0, completed: 0 };
    cur.total += 1;
    if (t.status === 'completed') cur.completed += 1;
    taskCounts.set(t.milestone_id, cur);
  }

  return { docsMap, taskCounts };
}

export async function handleMilestoneRoutes(
  request: Request,
  path: string,
  ctx: RequestContext
): Promise<Response | null> {
  const { env, user } = ctx;
  const url = new URL(request.url);

  if (path === '/api/milestones' && request.method === 'GET') {
    const department = url.searchParams.get('department');
    const status = url.searchParams.get('status');
    const { byId: staffById } = await loadAllStaff(env);
    const { docsMap, taskCounts } = await loadDocsAndTaskCounts(env, staffById);

    const clauses: string[] = [];
    const params: unknown[] = [];
    if (department && department !== 'all') {
      clauses.push('department = ?');
      params.push(department);
    }
    if (status && status !== 'all') {
      clauses.push('status = ?');
      params.push(status);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = await env.DB.prepare(`SELECT * FROM milestones ${whereSql} ORDER BY target_date ASC`)
      .bind(...params)
      .all<Record<string, unknown>>();

    const milestones = (rows.results ?? []).map((r) =>
      mapMilestoneRow(r, staffById, docsMap, taskCounts)
    );
    return jsonOk({ milestones });
  }

  if (path === '/api/milestones' && request.method === 'POST') {
    const body = await parseJsonBody<{
      title?: string;
      description?: string;
      department?: string;
      ownerId?: string;
      linkedDocumentId?: string | null;
      targetDate?: string;
      status?: MilestoneStatus;
      manualProgress?: number | null;
    }>(request);

    const title = (body.title || '').trim();
    if (!title) throw new ApiError(400, 'Milestone title is required.');
    const targetDate = (body.targetDate || '').trim();
    if (!targetDate) throw new ApiError(400, 'Target date is required.');

    const dept = (body.department || user.department).trim() as InzanDepartment;
    if (!INZAN_DEPARTMENTS.includes(dept)) {
      throw new ApiError(400, `Invalid department: ${dept}`);
    }

    const status = body.status && VALID_MS_STATUSES.includes(body.status) ? body.status : 'on_track';
    const id = newId('ms');
    const ts = nowIso();

    await env.DB.prepare(
      `INSERT INTO milestones
       (id, title, description, department, owner_id, linked_document_id, target_date, status, manual_progress, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        id,
        title,
        (body.description || '').trim(),
        dept,
        body.ownerId || user.id,
        body.linkedDocumentId || null,
        targetDate,
        status,
        body.manualProgress !== undefined ? body.manualProgress : null,
        ts,
        ts
      )
      .run();

    await logActivity(env, {
      entityType: 'milestone',
      entityId: id,
      actor: user,
      action: 'milestone_created',
      details: { department: dept, targetDate },
    });

    const { byId: staffById } = await loadAllStaff(env);
    const { docsMap, taskCounts } = await loadDocsAndTaskCounts(env, staffById);
    const row = await env.DB.prepare('SELECT * FROM milestones WHERE id = ?').bind(id).first<Record<string, unknown>>();
    return jsonOk({ milestone: mapMilestoneRow(row!, staffById, docsMap, taskCounts) }, 201);
  }

  const itemMatch = path.match(/^\/api\/milestones\/([^/]+)$/);
  if (itemMatch && request.method === 'PATCH') {
    const msId = decodeURIComponent(itemMatch[1]!);
    const existing = await env.DB.prepare('SELECT * FROM milestones WHERE id = ? LIMIT 1')
      .bind(msId)
      .first<Record<string, unknown>>();
    if (!existing) throw new ApiError(404, 'Milestone not found.');

    const body = await parseJsonBody<{
      title?: string;
      description?: string;
      department?: InzanDepartment;
      ownerId?: string;
      linkedDocumentId?: string | null;
      targetDate?: string;
      status?: MilestoneStatus;
      manualProgress?: number | null;
    }>(request);

    const nextStatus =
      body.status && VALID_MS_STATUSES.includes(body.status)
        ? body.status
        : (String(existing.status) as MilestoneStatus);
    const ts = nowIso();

    await env.DB.prepare(
      `UPDATE milestones
       SET title = ?, description = ?, department = ?, owner_id = ?, linked_document_id = ?, target_date = ?, status = ?, manual_progress = ?, updated_at = ?
       WHERE id = ?`
    )
      .bind(
        typeof body.title === 'string' && body.title.trim() ? body.title.trim() : String(existing.title),
        typeof body.description === 'string' ? body.description.trim() : String(existing.description ?? ''),
        body.department && INZAN_DEPARTMENTS.includes(body.department)
          ? body.department
          : String(existing.department),
        body.ownerId || String(existing.owner_id),
        body.linkedDocumentId !== undefined ? body.linkedDocumentId : existing.linked_document_id,
        body.targetDate || String(existing.target_date),
        nextStatus,
        body.manualProgress !== undefined ? body.manualProgress : existing.manual_progress,
        ts,
        msId
      )
      .run();

    await logActivity(env, {
      entityType: 'milestone',
      entityId: msId,
      actor: user,
      action: 'milestone_updated',
      details: { status: nextStatus },
    });

    const { byId: staffById } = await loadAllStaff(env);
    const { docsMap, taskCounts } = await loadDocsAndTaskCounts(env, staffById);
    const updated = await env.DB.prepare('SELECT * FROM milestones WHERE id = ?').bind(msId).first<Record<string, unknown>>();
    return jsonOk({ milestone: mapMilestoneRow(updated!, staffById, docsMap, taskCounts) });
  }

  if (itemMatch && request.method === 'DELETE') {
    const msId = decodeURIComponent(itemMatch[1]!);
    const existing = await env.DB.prepare('SELECT id FROM milestones WHERE id = ? LIMIT 1').bind(msId).first();
    if (!existing) throw new ApiError(404, 'Milestone not found.');
    await env.DB.prepare('UPDATE tasks SET milestone_id = NULL WHERE milestone_id = ?').bind(msId).run();
    await env.DB.prepare('DELETE FROM milestones WHERE id = ?').bind(msId).run();
    await logActivity(env, {
      entityType: 'milestone',
      entityId: msId,
      actor: user,
      action: 'milestone_deleted',
    });
    return jsonOk({ ok: true });
  }

  return null;
}
