import { computeQuadrant, quadrantToFlags, type Quadrant } from '../../shared/eisenhower';
import { findSupervisorStaff, INZAN_DEPARTMENTS, type InzanDepartment } from '../../shared/inzanOrg';
import type { TaskChecklistItem, TaskStatus } from '../../shared/types';
import { loadAllStaff, loadWorkspaceSettings, mapTaskRow } from '../db';
import { ApiError, jsonOk, newId, nowIso, parseJsonBody, type RequestContext } from '../env';
import { logActivity, notifyAndMaybeEmail } from '../notifications';

const VALID_STATUSES: TaskStatus[] = ['backlog', 'in_progress', 'in_review', 'blocked', 'completed'];

function computeChecklistProgress(checklist: TaskChecklistItem[], fallbackProgress = 0): number {
  if (checklist.length === 0) return fallbackProgress;
  const doneCount = checklist.filter((c) => c.done).length;
  return Math.round((doneCount / checklist.length) * 100);
}

async function loadMilestoneTitlesMap(env: RequestContext['env']): Promise<Map<string, string>> {
  const res = await env.DB.prepare('SELECT id, title FROM milestones').all<{ id: string; title: string }>();
  return new Map((res.results ?? []).map((r) => [r.id, r.title]));
}

export async function handleTaskRoutes(
  request: Request,
  path: string,
  ctx: RequestContext
): Promise<Response | null> {
  const { env, user } = ctx;
  const url = new URL(request.url);

  if (path === '/api/tasks' && request.method === 'GET') {
    const [{ byId: staffById }, milestoneTitles] = await Promise.all([
      loadAllStaff(env),
      loadMilestoneTitlesMap(env),
    ]);

    const quadrant = url.searchParams.get('quadrant');
    const status = url.searchParams.get('status');
    const department = url.searchParams.get('department');
    const ownerId = url.searchParams.get('ownerId');
    const delegatedById = url.searchParams.get('delegatedById');
    const milestoneId = url.searchParams.get('milestoneId');
    const search = (url.searchParams.get('q') || '').trim().toLowerCase();

    const clauses: string[] = [];
    const params: unknown[] = [];

    if (quadrant && quadrant !== 'all') {
      clauses.push('quadrant = ?');
      params.push(quadrant);
    }
    if (status && status !== 'all') {
      clauses.push('status = ?');
      params.push(status);
    }
    if (department && department !== 'all') {
      clauses.push('department = ?');
      params.push(department);
    }
    if (ownerId) {
      clauses.push('owner_id = ?');
      params.push(ownerId);
    }
    if (delegatedById) {
      clauses.push('delegated_by_id = ?');
      params.push(delegatedById);
    }
    if (milestoneId) {
      clauses.push('milestone_id = ?');
      params.push(milestoneId);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = await env.DB.prepare(
      `SELECT * FROM tasks ${whereSql} ORDER BY CASE WHEN status = 'completed' THEN 1 ELSE 0 END, quadrant ASC, COALESCE(deadline_at, '9999-12-31') ASC`
    )
      .bind(...params)
      .all<Record<string, unknown>>();

    let tasks = (rows.results ?? []).map((r) => mapTaskRow(r, staffById, milestoneTitles));
    if (search) {
      tasks = tasks.filter(
        (t) =>
          t.title.toLowerCase().includes(search) ||
          t.description.toLowerCase().includes(search) ||
          (t.ownerName || '').toLowerCase().includes(search)
      );
    }

    return jsonOk({ tasks });
  }

  if (path === '/api/tasks' && request.method === 'POST') {
    const body = await parseJsonBody<{
      title?: string;
      description?: string;
      department?: string;
      isUrgent?: boolean;
      isImportant?: boolean;
      quadrant?: Quadrant;
      ownerId?: string;
      delegated?: boolean;
      delegationNote?: string;
      reviewerId?: string | null;
      approverId?: string | null;
      requiresApproval?: boolean;
      deadlineAt?: string | null;
      milestoneId?: string | null;
      linkedDocUrl?: string | null;
      checklist?: Array<{ id?: string; text: string; done?: boolean }>;
    }>(request);

    const title = (body.title || '').trim();
    if (!title) throw new ApiError(400, 'Task title is required.');

    const deptRaw = (body.department || user.department).trim() as InzanDepartment;
    if (!INZAN_DEPARTMENTS.includes(deptRaw)) {
      throw new ApiError(400, `Invalid department: ${deptRaw}`);
    }

    const flags = body.quadrant
      ? quadrantToFlags(body.quadrant)
      : {
          isUrgent: Boolean(body.isUrgent),
          isImportant: body.isImportant !== undefined ? Boolean(body.isImportant) : true,
        };
    const quadrant = computeQuadrant(flags.isUrgent, flags.isImportant);
    const ownerId = (body.ownerId || user.id).trim();
    const isDelegated = Boolean(body.delegated) || ownerId !== user.id;

    const checklist: TaskChecklistItem[] = Array.isArray(body.checklist)
      ? body.checklist
          .filter((c) => c && typeof c.text === 'string' && c.text.trim())
          .map((c, idx) => ({
            id: c.id || `chk-${idx + 1}`,
            text: c.text.trim(),
            done: Boolean(c.done),
          }))
      : [];

    const progress = computeChecklistProgress(checklist, 0);
    const requiresApproval = Boolean(body.requiresApproval);
    const ts = nowIso();
    const id = newId('task');

    await env.DB.prepare(
      `INSERT INTO tasks
       (id, title, description, department, is_urgent, is_important, quadrant, status, owner_id, delegated_by_id, delegation_status, delegation_note, reviewer_id, approver_id, requires_approval, approval_status, deadline_at, milestone_id, source_meeting_id, source_coordination_id, linked_doc_url, checklist_json, progress, escalated_level, last_escalated_at, completed_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'backlog', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, 0, NULL, NULL, ?, ?)`
    )
      .bind(
        id,
        title,
        (body.description || '').trim(),
        deptRaw,
        flags.isUrgent ? 1 : 0,
        flags.isImportant ? 1 : 0,
        quadrant,
        ownerId,
        isDelegated ? user.id : null,
        isDelegated ? 'pending_acceptance' : 'none',
        (body.delegationNote || '').trim(),
        body.reviewerId || null,
        body.approverId || null,
        requiresApproval ? 1 : 0,
        requiresApproval ? 'draft' : 'not_required',
        body.deadlineAt || null,
        body.milestoneId || null,
        body.linkedDocUrl ? body.linkedDocUrl.trim() : null,
        JSON.stringify(checklist),
        progress,
        ts,
        ts
      )
      .run();

    if (ownerId !== user.id || quadrant === 'Q1') {
      await notifyAndMaybeEmail(env, {
        recipientId: ownerId,
        actorId: user.id,
        type: isDelegated ? 'task_delegated' : 'task_assigned',
        severity: quadrant === 'Q1' ? 'high' : 'medium',
        title: `${quadrant} ${isDelegated ? 'Delegated Task' : 'Task Assigned'}: ${title}`,
        message: isDelegated
          ? `${user.fullName} delegated "${title}" to you.${body.delegationNote ? ` Note: ${body.delegationNote}` : ''}`
          : `You have a new ${quadrant} priority task: "${title}".`,
        entityType: 'task',
        entityId: id,
        actionUrl: 'tasks',
      });
    }

    await logActivity(env, {
      entityType: 'task',
      entityId: id,
      actor: user,
      action: 'task_created',
      details: { quadrant, ownerId, department: deptRaw, delegated: isDelegated },
    });

    const [{ byId: staffById }, milestoneTitles, row] = await Promise.all([
      loadAllStaff(env),
      loadMilestoneTitlesMap(env),
      env.DB.prepare('SELECT * FROM tasks WHERE id = ?').bind(id).first<Record<string, unknown>>(),
    ]);

    return jsonOk({ task: mapTaskRow(row!, staffById, milestoneTitles) }, 201);
  }

  const delegateMatch = path.match(/^\/api\/tasks\/([^/]+)\/delegate$/);
  if (delegateMatch && request.method === 'POST') {
    const taskId = decodeURIComponent(delegateMatch[1]!);
    const [{ byId: staffById }, milestoneTitles] = await Promise.all([
      loadAllStaff(env),
      loadMilestoneTitlesMap(env),
    ]);
    const row = await env.DB.prepare('SELECT * FROM tasks WHERE id = ? LIMIT 1')
      .bind(taskId)
      .first<Record<string, unknown>>();
    if (!row) throw new ApiError(404, 'Task not found.');
    const task = mapTaskRow(row, staffById, milestoneTitles);

    const body = await parseJsonBody<{ ownerId?: string; delegationNote?: string; deadlineAt?: string | null }>(request);
    const nextOwnerId = (body.ownerId || '').trim();
    if (!nextOwnerId || !staffById.has(nextOwnerId)) {
      throw new ApiError(400, 'Please select a valid staff member to delegate to.');
    }

    const ts = nowIso();
    const nextDeadline = body.deadlineAt !== undefined ? body.deadlineAt : task.deadlineAt;
    await env.DB.prepare(
      `UPDATE tasks
       SET owner_id = ?, delegated_by_id = ?, delegation_status = 'pending_acceptance', delegation_note = ?, deadline_at = ?, updated_at = ?
       WHERE id = ?`
    )
      .bind(nextOwnerId, user.id, (body.delegationNote || '').trim(), nextDeadline, ts, taskId)
      .run();

    await notifyAndMaybeEmail(env, {
      recipientId: nextOwnerId,
      actorId: user.id,
      type: 'task_delegated',
      severity: task.quadrant === 'Q1' ? 'high' : 'medium',
      title: `Delegation Request (${task.quadrant}): ${task.title}`,
      message: `${user.fullName} delegated "${task.title}" to you. Please accept or request clarification.${body.delegationNote ? ` Brief: ${body.delegationNote}` : ''}`,
      entityType: 'task',
      entityId: taskId,
      actionUrl: 'tasks',
    });

    await logActivity(env, {
      entityType: 'task',
      entityId: taskId,
      actor: user,
      action: 'task_delegated',
      details: { toOwnerId: nextOwnerId, note: body.delegationNote || '' },
    });

    const updated = await env.DB.prepare('SELECT * FROM tasks WHERE id = ?').bind(taskId).first<Record<string, unknown>>();
    return jsonOk({ task: mapTaskRow(updated!, staffById, milestoneTitles) });
  }

  const delegationRespMatch = path.match(/^\/api\/tasks\/([^/]+)\/delegation-response$/);
  if (delegationRespMatch && request.method === 'POST') {
    const taskId = decodeURIComponent(delegationRespMatch[1]!);
    const [{ byId: staffById }, milestoneTitles] = await Promise.all([
      loadAllStaff(env),
      loadMilestoneTitlesMap(env),
    ]);
    const row = await env.DB.prepare('SELECT * FROM tasks WHERE id = ? LIMIT 1')
      .bind(taskId)
      .first<Record<string, unknown>>();
    if (!row) throw new ApiError(404, 'Task not found.');
    const task = mapTaskRow(row, staffById, milestoneTitles);

    const body = await parseJsonBody<{ response?: string; note?: string }>(request);
    const resp = (body.response || '').trim();
    if (resp !== 'accepted' && resp !== 'clarification_needed') {
      throw new ApiError(400, 'Response must be accepted or clarification_needed.');
    }

    const ts = nowIso();
    const nextStatus = resp === 'accepted' && task.status === 'backlog' ? 'in_progress' : task.status;
    await env.DB.prepare(
      `UPDATE tasks SET delegation_status = ?, status = ?, updated_at = ? WHERE id = ?`
    )
      .bind(resp, nextStatus, ts, taskId)
      .run();

    if (task.delegatedById) {
      await notifyAndMaybeEmail(env, {
        recipientId: task.delegatedById,
        actorId: user.id,
        type: 'delegation_response',
        severity: resp === 'clarification_needed' ? 'high' : 'info',
        title:
          resp === 'accepted'
            ? `Delegation Accepted: ${task.title}`
            : `Clarification Requested: ${task.title}`,
        message:
          resp === 'accepted'
            ? `${user.fullName} accepted delegated task "${task.title}" and started execution.`
            : `${user.fullName} requested clarification on "${task.title}".${body.note ? ` Question: ${body.note}` : ''}`,
        entityType: 'task',
        entityId: taskId,
        actionUrl: 'tasks',
      });
    }

    await logActivity(env, {
      entityType: 'task',
      entityId: taskId,
      actor: user,
      action: `delegation_${resp}`,
      details: { note: body.note || '' },
    });

    const updated = await env.DB.prepare('SELECT * FROM tasks WHERE id = ?').bind(taskId).first<Record<string, unknown>>();
    return jsonOk({ task: mapTaskRow(updated!, staffById, milestoneTitles) });
  }

  const submitAprMatch = path.match(/^\/api\/tasks\/([^/]+)\/submit-approval$/);
  if (submitAprMatch && request.method === 'POST') {
    const taskId = decodeURIComponent(submitAprMatch[1]!);
    const [{ list: staffList, byId: staffById }, milestoneTitles, settings] = await Promise.all([
      loadAllStaff(env),
      loadMilestoneTitlesMap(env),
      loadWorkspaceSettings(env),
    ]);

    const row = await env.DB.prepare('SELECT * FROM tasks WHERE id = ? LIMIT 1')
      .bind(taskId)
      .first<Record<string, unknown>>();
    if (!row) throw new ApiError(404, 'Task not found.');
    const task = mapTaskRow(row, staffById, milestoneTitles);

    const body = await parseJsonBody<{ approverId?: string; submissionNote?: string }>(request);
    const approverId =
      body.approverId?.trim() || task.approverId || findSupervisorStaff(user, staffList)?.id;
    if (!approverId) {
      throw new ApiError(400, 'Please assign an approver before submitting this task for approval.');
    }

    const ts = nowIso();
    const slaDueAt = new Date(Date.now() + settings.approvalSlaHours * 3600 * 1000).toISOString();

    await env.DB.prepare(
      `UPDATE tasks
       SET requires_approval = 1, approver_id = ?, approval_status = 'pending', status = 'in_review', updated_at = ?
       WHERE id = ?`
    )
      .bind(approverId, ts, taskId)
      .run();

    const aprId = newId('apr');
    await env.DB.prepare(
      `INSERT INTO approval_requests
       (id, entity_type, entity_id, entity_title, department, requester_id, approver_id, status, priority, submission_note, decision_note, sla_due_at, escalated_at, created_at, decided_at)
       VALUES (?, 'task', ?, ?, ?, ?, ?, 'pending', ?, ?, '', ?, NULL, ?, NULL)`
    )
      .bind(
        aprId,
        taskId,
        task.title,
        task.department,
        user.id,
        approverId,
        task.quadrant === 'Q1' ? 'urgent' : 'high',
        (body.submissionNote || 'Task completed and submitted for manager approval.').trim(),
        slaDueAt,
        ts
      )
      .run();

    await notifyAndMaybeEmail(env, {
      recipientId: approverId,
      actorId: user.id,
      type: 'approval_requested',
      severity: task.quadrant === 'Q1' ? 'critical' : 'high',
      title: `Task Approval Needed: ${task.title}`,
      message: `${user.fullName} submitted task "${task.title}" for completion sign-off.`,
      entityType: 'task',
      entityId: taskId,
      actionUrl: 'approvals',
    });

    await logActivity(env, {
      entityType: 'task',
      entityId: taskId,
      actor: user,
      action: 'task_submitted_for_approval',
      details: { approverId },
    });

    const updated = await env.DB.prepare('SELECT * FROM tasks WHERE id = ?').bind(taskId).first<Record<string, unknown>>();
    return jsonOk({ task: mapTaskRow(updated!, staffById, milestoneTitles), approvalRequestId: aprId });
  }

  const itemMatch = path.match(/^\/api\/tasks\/([^/]+)$/);
  if (itemMatch && request.method === 'PATCH') {
    const taskId = decodeURIComponent(itemMatch[1]!);
    const [{ byId: staffById }, milestoneTitles] = await Promise.all([
      loadAllStaff(env),
      loadMilestoneTitlesMap(env),
    ]);

    const row = await env.DB.prepare('SELECT * FROM tasks WHERE id = ? LIMIT 1')
      .bind(taskId)
      .first<Record<string, unknown>>();
    if (!row) throw new ApiError(404, 'Task not found.');
    const task = mapTaskRow(row, staffById, milestoneTitles);

    const body = await parseJsonBody<{
      title?: string;
      description?: string;
      department?: InzanDepartment;
      quadrant?: Quadrant;
      isUrgent?: boolean;
      isImportant?: boolean;
      status?: TaskStatus;
      ownerId?: string;
      deadlineAt?: string | null;
      milestoneId?: string | null;
      linkedDocUrl?: string | null;
      checklist?: TaskChecklistItem[];
      progress?: number;
      requiresApproval?: boolean;
      approverId?: string | null;
    }>(request);

    let nextUrgent = task.isUrgent;
    let nextImportant = task.isImportant;
    if (body.quadrant) {
      const f = quadrantToFlags(body.quadrant);
      nextUrgent = f.isUrgent;
      nextImportant = f.isImportant;
    } else {
      if (body.isUrgent !== undefined) nextUrgent = Boolean(body.isUrgent);
      if (body.isImportant !== undefined) nextImportant = Boolean(body.isImportant);
    }
    const nextQuadrant = computeQuadrant(nextUrgent, nextImportant);

    const nextStatus = body.status ? body.status : task.status;
    if (!VALID_STATUSES.includes(nextStatus)) {
      throw new ApiError(400, `Invalid task status: ${nextStatus}`);
    }

    const nextRequiresApproval =
      body.requiresApproval !== undefined ? Boolean(body.requiresApproval) : task.requiresApproval;

    // Approval guardrail: tasks requiring approval must pass approval queue before completion
    if (nextStatus === 'completed' && nextRequiresApproval && task.approvalStatus !== 'approved') {
      throw new ApiError(
        409,
        'This task requires sign-off before marking completed. Use "Submit for Approval" first.'
      );
    }

    const nextChecklist = Array.isArray(body.checklist) ? body.checklist : task.checklist;
    const nextProgress =
      nextStatus === 'completed'
        ? 100
        : body.checklist !== undefined
          ? computeChecklistProgress(nextChecklist, task.progress)
          : body.progress !== undefined
            ? Math.max(0, Math.min(100, Number(body.progress)))
            : task.progress;

    const ts = nowIso();
    const nextCompletedAt =
      nextStatus === 'completed' ? task.completedAt || ts : null;

    await env.DB.prepare(
      `UPDATE tasks
       SET title = ?, description = ?, department = ?, is_urgent = ?, is_important = ?, quadrant = ?, status = ?, owner_id = ?, deadline_at = ?, milestone_id = ?, linked_doc_url = ?, checklist_json = ?, progress = ?, requires_approval = ?, approver_id = ?, completed_at = ?, updated_at = ?
       WHERE id = ?`
    )
      .bind(
        typeof body.title === 'string' && body.title.trim() ? body.title.trim() : task.title,
        typeof body.description === 'string' ? body.description.trim() : task.description,
        body.department && INZAN_DEPARTMENTS.includes(body.department) ? body.department : task.department,
        nextUrgent ? 1 : 0,
        nextImportant ? 1 : 0,
        nextQuadrant,
        nextStatus,
        body.ownerId || task.ownerId,
        body.deadlineAt !== undefined ? body.deadlineAt : task.deadlineAt,
        body.milestoneId !== undefined ? body.milestoneId : task.milestoneId,
        body.linkedDocUrl !== undefined ? body.linkedDocUrl : task.linkedDocUrl,
        JSON.stringify(nextChecklist),
        nextProgress,
        nextRequiresApproval ? 1 : 0,
        body.approverId !== undefined ? body.approverId : task.approverId,
        nextCompletedAt,
        ts,
        taskId
      )
      .run();

    await logActivity(env, {
      entityType: 'task',
      entityId: taskId,
      actor: user,
      action: 'task_updated',
      details: { quadrant: nextQuadrant, status: nextStatus, progress: nextProgress },
    });

    const updated = await env.DB.prepare('SELECT * FROM tasks WHERE id = ?').bind(taskId).first<Record<string, unknown>>();
    return jsonOk({ task: mapTaskRow(updated!, staffById, milestoneTitles) });
  }

  if (itemMatch && request.method === 'DELETE') {
    const taskId = decodeURIComponent(itemMatch[1]!);
    const existing = await env.DB.prepare('SELECT id FROM tasks WHERE id = ? LIMIT 1').bind(taskId).first();
    if (!existing) throw new ApiError(404, 'Task not found.');
    await env.DB.prepare('DELETE FROM tasks WHERE id = ?').bind(taskId).run();
    await logActivity(env, {
      entityType: 'task',
      entityId: taskId,
      actor: user,
      action: 'task_deleted',
    });
    return jsonOk({ ok: true });
  }

  return null;
}
