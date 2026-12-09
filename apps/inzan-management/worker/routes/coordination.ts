import { computeQuadrant, quadrantToFlags, type Quadrant } from '../../shared/eisenhower';
import { INZAN_DEPARTMENTS, type InzanDepartment } from '../../shared/inzanOrg';
import type { ApprovalStatus, CoordinationStatus, CoordinationTrack } from '../../shared/types';
import { loadAllStaff, loadWorkspaceSettings, mapCoordinationRow } from '../db';
import { ApiError, jsonOk, newId, nowIso, parseJsonBody, type RequestContext } from '../env';
import { logActivity, notifyAndMaybeEmail } from '../notifications';

const VALID_TRACKS: CoordinationTrack[] = ['workflow', 'social_media', 'bookings', 'finance_ops'];
const VALID_STATUSES: CoordinationStatus[] = [
  'requested',
  'in_progress',
  'needs_approval',
  'approved',
  'scheduled',
  'completed',
  'rejected',
];

export async function handleCoordinationRoutes(
  request: Request,
  path: string,
  ctx: RequestContext
): Promise<Response | null> {
  const { env, user } = ctx;
  const url = new URL(request.url);

  if (path === '/api/coordination' && request.method === 'GET') {
    const track = url.searchParams.get('track');
    const department = url.searchParams.get('department');
    const status = url.searchParams.get('status');
    const { byId: staffById } = await loadAllStaff(env);

    const clauses: string[] = [];
    const params: unknown[] = [];

    if (track && track !== 'all') {
      clauses.push('track = ?');
      params.push(track);
    }
    if (department && department !== 'all') {
      clauses.push('(source_department = ? OR target_department = ?)');
      params.push(department, department);
    }
    if (status && status !== 'all') {
      clauses.push('status = ?');
      params.push(status);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = await env.DB.prepare(
      `SELECT * FROM coordination_items ${whereSql} ORDER BY updated_at DESC`
    )
      .bind(...params)
      .all<Record<string, unknown>>();

    const items = (rows.results ?? []).map((r) => mapCoordinationRow(r, staffById));
    return jsonOk({ items });
  }

  if (path === '/api/coordination' && request.method === 'POST') {
    const body = await parseJsonBody<{
      track?: string;
      title?: string;
      description?: string;
      sourceDepartment?: string;
      targetDepartment?: string;
      ownerId?: string | null;
      approverId?: string | null;
      priority?: 'low' | 'medium' | 'high' | 'urgent';
      dueAt?: string | null;
      metadata?: Record<string, string | number | boolean | null>;
      linkedDocUrl?: string | null;
    }>(request);

    const track = (body.track || 'workflow').trim() as CoordinationTrack;
    if (!VALID_TRACKS.includes(track)) {
      throw new ApiError(400, `Invalid coordination track: ${track}`);
    }
    const title = (body.title || '').trim();
    if (!title) throw new ApiError(400, 'Title is required.');

    const sourceDept = (body.sourceDepartment || user.department).trim() as InzanDepartment;
    const targetDept = (body.targetDepartment || sourceDept).trim() as InzanDepartment;
    if (!INZAN_DEPARTMENTS.includes(sourceDept) || !INZAN_DEPARTMENTS.includes(targetDept)) {
      throw new ApiError(400, 'Valid source and target departments are required.');
    }

    const { list: staffList, byId: staffById } = await loadAllStaff(env);
    const settings = await loadWorkspaceSettings(env);

    const ownerId =
      body.ownerId ||
      staffList.find((s) => s.active && s.department === targetDept && s.roleLevel !== 'staff')?.id ||
      null;
    const approverId = body.approverId || null;
    const status: CoordinationStatus = approverId ? 'needs_approval' : 'requested';
    const approvalStatus: ApprovalStatus = approverId ? 'pending' : 'not_required';
    const priority = body.priority || 'medium';
    const id = newId('coord');
    const ts = nowIso();

    await env.DB.prepare(
      `INSERT INTO coordination_items
       (id, track, title, description, source_department, target_department, requester_id, owner_id, approver_id, status, priority, due_at, metadata_json, linked_doc_url, linked_task_id, approval_status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`
    )
      .bind(
        id,
        track,
        title,
        (body.description || '').trim(),
        sourceDept,
        targetDept,
        user.id,
        ownerId,
        approverId,
        status,
        priority,
        body.dueAt || null,
        JSON.stringify(body.metadata ?? {}),
        body.linkedDocUrl ? body.linkedDocUrl.trim() : null,
        approvalStatus,
        ts,
        ts
      )
      .run();

    if (approverId) {
      const slaDueAt = new Date(Date.now() + settings.approvalSlaHours * 3600 * 1000).toISOString();
      await env.DB.prepare(
        `INSERT INTO approval_requests
         (id, entity_type, entity_id, entity_title, department, requester_id, approver_id, status, priority, submission_note, decision_note, sla_due_at, escalated_at, created_at, decided_at)
         VALUES (?, 'coordination', ?, ?, ?, ?, ?, 'pending', ?, ?, '', ?, NULL, ?, NULL)`
      )
        .bind(
          newId('apr'),
          id,
          title,
          targetDept,
          user.id,
          approverId,
          priority,
          `${sourceDept} -> ${targetDept} coordination handoff (${track}).`,
          slaDueAt,
          ts
        )
        .run();

      await notifyAndMaybeEmail(env, {
        recipientId: approverId,
        actorId: user.id,
        type: 'approval_requested',
        severity: priority === 'urgent' ? 'critical' : 'high',
        title: `Coordination Approval (${sourceDept} -> ${targetDept}): ${title}`,
        message: `${user.fullName} requested sign-off on a ${track.replace('_', ' ')} item.`,
        entityType: 'coordination',
        entityId: id,
        actionUrl: 'approvals',
      });
    } else if (ownerId && ownerId !== user.id) {
      await notifyAndMaybeEmail(env, {
        recipientId: ownerId,
        actorId: user.id,
        type: 'coordination_handoff',
        severity: priority === 'urgent' || priority === 'high' ? 'high' : 'medium',
        title: `Department Handoff (${sourceDept} -> ${targetDept}): ${title}`,
        message: `${user.fullName} routed "${title}" to ${targetDept}.`,
        entityType: 'coordination',
        entityId: id,
        actionUrl: 'coordination',
      });
    }

    await logActivity(env, {
      entityType: 'coordination',
      entityId: id,
      actor: user,
      action: 'coordination_created',
      details: { track, sourceDept, targetDept },
    });

    const row = await env.DB.prepare('SELECT * FROM coordination_items WHERE id = ?')
      .bind(id)
      .first<Record<string, unknown>>();
    return jsonOk({ item: mapCoordinationRow(row!, staffById) }, 201);
  }

  const createTaskMatch = path.match(/^\/api\/coordination\/([^/]+)\/create-task$/);
  if (createTaskMatch && request.method === 'POST') {
    const coordId = decodeURIComponent(createTaskMatch[1]!);
    const { byId: staffById } = await loadAllStaff(env);
    const row = await env.DB.prepare('SELECT * FROM coordination_items WHERE id = ? LIMIT 1')
      .bind(coordId)
      .first<Record<string, unknown>>();
    if (!row) throw new ApiError(404, 'Coordination item not found.');
    const item = mapCoordinationRow(row, staffById);

    const body = await parseJsonBody<{ ownerId?: string; quadrant?: Quadrant }>(request);
    const ownerId = body.ownerId || item.ownerId || user.id;
    const quadrant: Quadrant = body.quadrant || (item.priority === 'urgent' ? 'Q1' : 'Q2');
    const flags = quadrantToFlags(quadrant);
    const computedQ = computeQuadrant(flags.isUrgent, flags.isImportant);
    const taskId = newId('task');
    const ts = nowIso();
    const isDelegated = ownerId !== user.id;

    await env.DB.prepare(
      `INSERT INTO tasks
       (id, title, description, department, is_urgent, is_important, quadrant, status, owner_id, delegated_by_id, delegation_status, delegation_note, reviewer_id, approver_id, requires_approval, approval_status, deadline_at, milestone_id, source_meeting_id, source_coordination_id, linked_doc_url, checklist_json, progress, escalated_level, last_escalated_at, completed_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'backlog', ?, ?, ?, ?, ?, ?, 0, 'not_required', ?, NULL, NULL, ?, ?, '[]', 0, 0, NULL, NULL, ?, ?)`
    )
      .bind(
        taskId,
        item.title,
        item.description || `Cross-department handoff from ${item.sourceDepartment} to ${item.targetDepartment}`,
        item.targetDepartment,
        flags.isUrgent ? 1 : 0,
        flags.isImportant ? 1 : 0,
        computedQ,
        ownerId,
        isDelegated ? user.id : null,
        isDelegated ? 'pending_acceptance' : 'none',
        `Coordination handoff (${item.track})`,
        item.requesterId,
        item.approverId,
        item.dueAt,
        item.id,
        item.linkedDocUrl,
        ts,
        ts
      )
      .run();

    await env.DB.prepare(
      'UPDATE coordination_items SET linked_task_id = ?, updated_at = ? WHERE id = ?'
    )
      .bind(taskId, ts, coordId)
      .run();

    if (ownerId !== user.id) {
      await notifyAndMaybeEmail(env, {
        recipientId: ownerId,
        actorId: user.id,
        type: 'task_delegated',
        severity: computedQ === 'Q1' ? 'high' : 'medium',
        title: `Task Created from Coordination: ${item.title}`,
        message: `${user.fullName} converted "${item.title}" into an executable ${computedQ} task for ${item.targetDepartment}.`,
        entityType: 'task',
        entityId: taskId,
        actionUrl: 'tasks',
      });
    }

    const updated = await env.DB.prepare('SELECT * FROM coordination_items WHERE id = ?')
      .bind(coordId)
      .first<Record<string, unknown>>();
    return jsonOk({ item: mapCoordinationRow(updated!, staffById), taskId });
  }

  const itemMatch = path.match(/^\/api\/coordination\/([^/]+)$/);
  if (itemMatch && request.method === 'PATCH') {
    const coordId = decodeURIComponent(itemMatch[1]!);
    const { byId: staffById } = await loadAllStaff(env);
    const existingRow = await env.DB.prepare('SELECT * FROM coordination_items WHERE id = ? LIMIT 1')
      .bind(coordId)
      .first<Record<string, unknown>>();
    if (!existingRow) throw new ApiError(404, 'Coordination item not found.');
    const existing = mapCoordinationRow(existingRow, staffById);

    const body = await parseJsonBody<{
      title?: string;
      description?: string;
      status?: CoordinationStatus;
      ownerId?: string | null;
      priority?: 'low' | 'medium' | 'high' | 'urgent';
      dueAt?: string | null;
      metadata?: Record<string, string | number | boolean | null>;
      linkedDocUrl?: string | null;
    }>(request);

    const nextStatus =
      body.status && VALID_STATUSES.includes(body.status) ? body.status : existing.status;
    const ts = nowIso();

    await env.DB.prepare(
      `UPDATE coordination_items
       SET title = ?, description = ?, status = ?, owner_id = ?, priority = ?, due_at = ?, metadata_json = ?, linked_doc_url = ?, updated_at = ?
       WHERE id = ?`
    )
      .bind(
        typeof body.title === 'string' && body.title.trim() ? body.title.trim() : existing.title,
        typeof body.description === 'string' ? body.description.trim() : existing.description,
        nextStatus,
        body.ownerId !== undefined ? body.ownerId : existing.ownerId,
        body.priority || existing.priority,
        body.dueAt !== undefined ? body.dueAt : existing.dueAt,
        JSON.stringify(body.metadata ?? existing.metadata),
        body.linkedDocUrl !== undefined ? body.linkedDocUrl : existing.linkedDocUrl,
        ts,
        coordId
      )
      .run();

    await logActivity(env, {
      entityType: 'coordination',
      entityId: coordId,
      actor: user,
      action: 'coordination_updated',
      details: { status: nextStatus },
    });

    const updated = await env.DB.prepare('SELECT * FROM coordination_items WHERE id = ?')
      .bind(coordId)
      .first<Record<string, unknown>>();
    return jsonOk({ item: mapCoordinationRow(updated!, staffById) });
  }

  if (itemMatch && request.method === 'DELETE') {
    const coordId = decodeURIComponent(itemMatch[1]!);
    const existing = await env.DB.prepare('SELECT id FROM coordination_items WHERE id = ? LIMIT 1')
      .bind(coordId)
      .first();
    if (!existing) throw new ApiError(404, 'Coordination item not found.');
    await env.DB.prepare('DELETE FROM coordination_items WHERE id = ?').bind(coordId).run();
    await env.DB.prepare("DELETE FROM approval_requests WHERE entity_type = 'coordination' AND entity_id = ?")
      .bind(coordId)
      .run();
    return jsonOk({ ok: true });
  }

  return null;
}
