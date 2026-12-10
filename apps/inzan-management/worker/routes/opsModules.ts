import type {
  ChecklistRun,
  ChecklistTemplate,
  ChecklistTemplateItem,
  IncidentLog,
  OpenCase,
  PhotoProof,
  WeeklyPlan,
  WeeklyPlanGoal,
} from '../../shared/types';
import { getCairoDateParts } from '../../shared/masterAnalytics';
import { loadAllStaff } from '../db';
import { ApiError, jsonOk, newId, nowIso, parseJsonBody, safeJsonParse, type Env, type RequestContext } from '../env';
import { logActivity, notifyAndMaybeEmail } from '../notifications';
import { invalidateMasterDashboardCache } from './masterDashboard';

async function loadProofsByEntity(
  db: D1Database,
  entityType: PhotoProof['entityType'],
  staffById: Map<string, { fullName: string }>
): Promise<Map<string, PhotoProof[]>> {
  const res = await db
    .prepare('SELECT * FROM ops_photo_proofs WHERE entity_type = ? ORDER BY created_at DESC LIMIT 200')
    .bind(entityType)
    .all<Record<string, unknown>>()
    .catch(() => ({ results: [] }));
  const map = new Map<string, PhotoProof[]>();
  for (const r of res.results ?? []) {
    const entityId = String(r.entity_id);
    const list = map.get(entityId) ?? [];
    list.push({
      id: String(r.id),
      entityType,
      entityId,
      caption: String(r.caption ?? ''),
      mimeType: String(r.mime_type),
      dataUrl: String(r.data_url),
      uploadedById: String(r.uploaded_by_id),
      uploadedByName: staffById.get(String(r.uploaded_by_id))?.fullName ?? 'Staff',
      createdAt: String(r.created_at),
    });
    map.set(entityId, list);
  }
  return map;
}

async function spawnQ1TaskForIncident(
  env: Env,
  actor: RequestContext['user'],
  incident: { id: string; title: string; zone: string; severity: string; description: string }
): Promise<string> {
  const { list: staffList } = await loadAllStaff(env);
  const opsOwner =
    staffList.find(
      (s) =>
        s.active &&
        (s.jobTitle === 'Operations Manager' ||
          s.jobTitle === 'Maintenance' ||
          s.jobTitle === 'Floor Manager I')
    ) ||
    staffList.find((s) => s.active && s.department === 'Operations') ||
    actor;

  const isCrit = incident.severity === 'critical' || incident.severity === 'high';
  const deadlineMs = Date.now() + (isCrit ? 2 : 24) * 60 * 60 * 1000;
  const taskId = newId('tsk');
  const now = nowIso();

  await env.DB.prepare(
    `INSERT INTO tasks (
       id, title, description, department, is_urgent, is_important, quadrant, status,
       owner_id, delegated_by_id, delegation_status, deadline_at, progress, created_at, updated_at
     ) VALUES (?, ?, ?, 'Operations', 1, 1, 'Q1', 'backlog', ?, ?, 'accepted', ?, 0, ?, ?)`
  )
    .bind(
      taskId,
      `[${incident.zone}] ${incident.title}`,
      `Auto-escalated from Incident ${incident.id} (${incident.severity.toUpperCase()}).\n${incident.description}`,
      opsOwner.id,
      actor.id,
      new Date(deadlineMs).toISOString(),
      now,
      now
    )
    .run();

  await notifyAndMaybeEmail(env, {
    recipientId: opsOwner.id,
    recipientEmail: opsOwner.email,
    recipientName: opsOwner.fullName,
    actorId: actor.id,
    type: 'task_assigned',
    severity: isCrit ? 'critical' : 'high',
    title: `Q1 Task Spawned: [${incident.zone}] ${incident.title}`,
    message: `${actor.fullName} escalated an open ${incident.severity} incident to a Q1 Do-First task.`,
    entityType: 'task',
    entityId: taskId,
    actionUrl: 'tasks',
  });

  return taskId;
}

function getMondayIso(todayIso: string): string {
  const dt = new Date(`${todayIso}T00:00:00Z`);
  const day = dt.getUTCDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  dt.setUTCDate(dt.getUTCDate() + diffToMonday);
  return dt.toISOString().slice(0, 10);
}

function mapWeeklyPlanRow(
  row: Record<string, unknown>,
  staffById: Map<string, { fullName: string }>
): WeeklyPlan {
  const ownerId = String(row.owner_id);
  return {
    id: String(row.id),
    weekStart: String(row.week_start),
    department: String(row.department) as WeeklyPlan['department'],
    title: String(row.title),
    focusSummary: String(row.focus_summary ?? ''),
    goals: safeJsonParse<WeeklyPlanGoal[]>(String(row.goals_json ?? '[]'), []),
    ownerId,
    ownerName: staffById.get(ownerId)?.fullName ?? 'Unknown',
    status: String(row.status) as WeeklyPlan['status'],
    linkedDocUrl: row.linked_doc_url ? String(row.linked_doc_url) : null,
    progress: Number(row.progress ?? 0),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapIncidentRow(
  row: Record<string, unknown>,
  staffById: Map<string, { fullName: string }>
): IncidentLog {
  const reportedById = String(row.reported_by_id);
  const ownerId = row.owner_id ? String(row.owner_id) : null;
  return {
    id: String(row.id),
    title: String(row.title),
    category: String(row.category) as IncidentLog['category'],
    severity: String(row.severity) as IncidentLog['severity'],
    zone: String(row.zone ?? 'Main Floor'),
    description: String(row.description ?? ''),
    reportedById,
    reportedByName: staffById.get(reportedById)?.fullName ?? 'Staff',
    ownerId,
    ownerName: ownerId ? staffById.get(ownerId)?.fullName ?? null : null,
    status: String(row.status) as IncidentLog['status'],
    resolutionNote: String(row.resolution_note ?? ''),
    linkedDocUrl: row.linked_doc_url ? String(row.linked_doc_url) : null,
    occurredAt: String(row.occurred_at),
    resolvedAt: row.resolved_at ? String(row.resolved_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapOpenCaseRow(
  row: Record<string, unknown>,
  staffById: Map<string, { fullName: string }>
): OpenCase {
  const ownerId = row.owner_id ? String(row.owner_id) : null;
  return {
    id: String(row.id),
    caseType: String(row.case_type) as OpenCase['caseType'],
    memberName: String(row.member_name ?? ''),
    memberId: String(row.member_id ?? ''),
    memberPhone: String(row.member_phone ?? ''),
    department: String(row.department) as OpenCase['department'],
    priority: String(row.priority) as OpenCase['priority'],
    subject: String(row.subject),
    details: String(row.details ?? ''),
    amountEgp: Number(row.amount_egp ?? 0),
    status: String(row.status) as OpenCase['status'],
    ownerId,
    ownerName: ownerId ? staffById.get(ownerId)?.fullName ?? null : null,
    resolutionNote: String(row.resolution_note ?? ''),
    openedAt: String(row.opened_at),
    resolvedAt: row.resolved_at ? String(row.resolved_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export async function handleOpsModuleRoutes(
  request: Request,
  path: string,
  ctx: RequestContext
): Promise<Response | null> {
  const { env, user } = ctx;
  const cairo = getCairoDateParts();

  // ================= WEEKLY PLANS =================
  if (path === '/api/weekly-plans' && request.method === 'GET') {
    const url = new URL(request.url);
    const weekStart = (url.searchParams.get('weekStart') || getMondayIso(cairo.todayIso)).trim();
    const department = (url.searchParams.get('department') || '').trim();

    const [{ byId: staffById }, res] = await Promise.all([
      loadAllStaff(env),
      env.DB.prepare('SELECT * FROM weekly_plans WHERE week_start = ? ORDER BY department ASC, created_at DESC')
        .bind(weekStart)
        .all<Record<string, unknown>>(),
    ]);
    let plans = (res.results ?? []).map((r) => mapWeeklyPlanRow(r, staffById));
    if (department && department !== 'all') {
      plans = plans.filter((p) => p.department === department);
    }
    return jsonOk({ weekStart, plans });
  }

  if (path === '/api/weekly-plans' && request.method === 'POST') {
    const body = await parseJsonBody<Partial<WeeklyPlan>>(request);
    if (!body.title?.trim()) throw new ApiError(400, 'Weekly plan title is required.');
    const weekStart = body.weekStart?.trim() || getMondayIso(cairo.todayIso);
    const department = body.department || user.department;
    const goals: WeeklyPlanGoal[] = Array.isArray(body.goals)
      ? body.goals.map((g, idx) => ({
          id: g.id || `goal-${idx + 1}-${Date.now()}`,
          text: String(g.text || '').trim(),
          done: Boolean(g.done),
          ownerName: g.ownerName,
        }))
      : [];
    const doneCount = goals.filter((g) => g.done).length;
    const progress =
      goals.length > 0 ? Math.round((doneCount / goals.length) * 100) : Math.max(0, Math.min(100, Number(body.progress ?? 0)));
    const id = newId('wp');
    const now = nowIso();

    await env.DB.prepare(
      `INSERT INTO weekly_plans (id, week_start, department, title, focus_summary, goals_json, owner_id, status, linked_doc_url, progress, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        id,
        weekStart,
        department,
        body.title.trim(),
        (body.focusSummary || '').trim(),
        JSON.stringify(goals),
        body.ownerId || user.id,
        progress === 100 ? 'completed' : body.status || 'active',
        body.linkedDocUrl || null,
        progress,
        now,
        now
      )
      .run();

    await Promise.all([
      invalidateMasterDashboardCache(env),
      logActivity(env, {
        entityType: 'weekly_plan',
        entityId: id,
        actor: user,
        action: 'created',
        details: { title: body.title.trim(), weekStart, department },
      }),
    ]);

    const { byId } = await loadAllStaff(env);
    const created = await env.DB.prepare('SELECT * FROM weekly_plans WHERE id = ?').bind(id).first<Record<string, unknown>>();
    return jsonOk({ plan: mapWeeklyPlanRow(created!, byId) }, 201);
  }

  const wpMatch = path.match(/^\/api\/weekly-plans\/([^/]+)$/);
  if (wpMatch && request.method === 'PATCH') {
    const id = decodeURIComponent(wpMatch[1]!);
    const existing = await env.DB.prepare('SELECT * FROM weekly_plans WHERE id = ?').bind(id).first<Record<string, unknown>>();
    if (!existing) throw new ApiError(404, 'Weekly plan not found.');
    const body = await parseJsonBody<Partial<WeeklyPlan>>(request);
    const nextGoals =
      Array.isArray(body.goals)
        ? body.goals
        : safeJsonParse<WeeklyPlanGoal[]>(String(existing.goals_json ?? '[]'), []);
    const computedProgress =
      nextGoals.length > 0
        ? Math.round((nextGoals.filter((g) => g.done).length / nextGoals.length) * 100)
        : body.progress !== undefined
        ? Math.max(0, Math.min(100, Number(body.progress)))
        : Number(existing.progress ?? 0);
    const nextStatus =
      body.status ?? (computedProgress === 100 ? 'completed' : String(existing.status || 'active'));
    const now = nowIso();

    await env.DB.prepare(
      `UPDATE weekly_plans SET title = ?, focus_summary = ?, goals_json = ?, status = ?, linked_doc_url = ?, progress = ?, updated_at = ? WHERE id = ?`
    )
      .bind(
        body.title?.trim() ?? String(existing.title),
        body.focusSummary !== undefined ? body.focusSummary.trim() : String(existing.focus_summary ?? ''),
        JSON.stringify(nextGoals),
        nextStatus,
        body.linkedDocUrl !== undefined ? body.linkedDocUrl : existing.linked_doc_url,
        computedProgress,
        now,
        id
      )
      .run();

    const { byId } = await loadAllStaff(env);
    const updated = await env.DB.prepare('SELECT * FROM weekly_plans WHERE id = ?').bind(id).first<Record<string, unknown>>();
    return jsonOk({ plan: mapWeeklyPlanRow(updated!, byId) });
  }

  if (wpMatch && request.method === 'DELETE') {
    const id = decodeURIComponent(wpMatch[1]!);
    await env.DB.prepare('DELETE FROM weekly_plans WHERE id = ?').bind(id).run();
    return jsonOk({ ok: true });
  }

  // ================= INCIDENT LOG =================
  if (path === '/api/incidents' && request.method === 'GET') {
    const url = new URL(request.url);
    const status = (url.searchParams.get('status') || '').trim();
    const severity = (url.searchParams.get('severity') || '').trim();
    const [{ byId: staffById }, res] = await Promise.all([
      loadAllStaff(env),
      env.DB.prepare('SELECT * FROM incident_logs ORDER BY occurred_at DESC LIMIT 200').all<Record<string, unknown>>(),
    ]);
    const proofsMap = await loadProofsByEntity(env.DB, 'incident', staffById);
    let incidents = (res.results ?? []).map((r) => {
      const inc = mapIncidentRow(r, staffById);
      inc.proofs = proofsMap.get(inc.id) ?? [];
      return inc;
    });
    if (status && status !== 'all') incidents = incidents.filter((i) => i.status === status);
    if (severity && severity !== 'all') incidents = incidents.filter((i) => i.severity === severity);
    return jsonOk({ incidents });
  }

  if (path === '/api/incidents' && request.method === 'POST') {
    const body = await parseJsonBody<Partial<IncidentLog> & { createQ1Task?: boolean }>(request);
    if (!body.title?.trim()) throw new ApiError(400, 'Incident title is required.');
    const id = newId('inc');
    const now = nowIso();
    const sev = body.severity || 'medium';
    const zone = (body.zone || 'Main Gym Floor').trim();
    const desc = (body.description || '').trim();
    await env.DB.prepare(
      `INSERT INTO incident_logs (
         id, title, category, severity, zone, description, reported_by_id, owner_id,
         status, resolution_note, linked_doc_url, occurred_at, resolved_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, NULL, ?, ?)`
    )
      .bind(
        id,
        body.title.trim(),
        body.category || 'facility',
        sev,
        zone,
        desc,
        user.id,
        body.ownerId || user.id,
        'open',
        body.linkedDocUrl || null,
        body.occurredAt || now,
        now,
        now
      )
      .run();

    let spawnedTaskId: string | null = null;
    if (body.createQ1Task) {
      spawnedTaskId = await spawnQ1TaskForIncident(env, user, {
        id,
        title: body.title.trim(),
        zone,
        severity: sev,
        description: desc,
      });
    }

    await Promise.all([
      invalidateMasterDashboardCache(env),
      logActivity(env, {
        entityType: 'incident',
        entityId: id,
        actor: user,
        action: 'logged',
        details: { title: body.title.trim(), severity: sev, zone, spawnedTaskId },
      }),
    ]);

    const { byId } = await loadAllStaff(env);
    const row = await env.DB.prepare('SELECT * FROM incident_logs WHERE id = ?').bind(id).first<Record<string, unknown>>();
    const incident = mapIncidentRow(row!, byId);
    incident.proofs = [];
    return jsonOk({ incident, spawnedTaskId }, 201);
  }

  const incEscMatch = path.match(/^\/api\/incidents\/([^/]+)\/escalate-task$/);
  if (incEscMatch && request.method === 'POST') {
    const id = decodeURIComponent(incEscMatch[1]!);
    const existing = await env.DB.prepare('SELECT * FROM incident_logs WHERE id = ?').bind(id).first<Record<string, unknown>>();
    if (!existing) throw new ApiError(404, 'Incident not found.');
    const taskId = await spawnQ1TaskForIncident(env, user, {
      id,
      title: String(existing.title),
      zone: String(existing.zone ?? 'Main Gym Floor'),
      severity: String(existing.severity ?? 'medium'),
      description: String(existing.description ?? ''),
    });
    await invalidateMasterDashboardCache(env);
    return jsonOk({ ok: true, taskId }, 201);
  }

  const incMatch = path.match(/^\/api\/incidents\/([^/]+)$/);
  if (incMatch && request.method === 'PATCH') {
    const id = decodeURIComponent(incMatch[1]!);
    const existing = await env.DB.prepare('SELECT * FROM incident_logs WHERE id = ?').bind(id).first<Record<string, unknown>>();
    if (!existing) throw new ApiError(404, 'Incident not found.');
    const body = await parseJsonBody<Partial<IncidentLog>>(request);
    const now = nowIso();
    const nextStatus = body.status ?? (String(existing.status) as IncidentLog['status']);
    const resolvedAt =
      (nextStatus === 'resolved' || nextStatus === 'closed') && !existing.resolved_at
        ? now
        : nextStatus === 'open' || nextStatus === 'investigating'
        ? null
        : existing.resolved_at
        ? String(existing.resolved_at)
        : null;

    await env.DB.prepare(
      `UPDATE incident_logs SET status = ?, severity = ?, owner_id = ?, resolution_note = ?, resolved_at = ?, updated_at = ? WHERE id = ?`
    )
      .bind(
        nextStatus,
        body.severity ?? String(existing.severity),
        body.ownerId !== undefined ? body.ownerId : existing.owner_id,
        body.resolutionNote !== undefined ? body.resolutionNote.trim() : String(existing.resolution_note ?? ''),
        resolvedAt,
        now,
        id
      )
      .run();

    const { byId } = await loadAllStaff(env);
    const updated = await env.DB.prepare('SELECT * FROM incident_logs WHERE id = ?').bind(id).first<Record<string, unknown>>();
    return jsonOk({ incident: mapIncidentRow(updated!, byId) });
  }

  if (incMatch && request.method === 'DELETE') {
    const id = decodeURIComponent(incMatch[1]!);
    await env.DB.prepare('DELETE FROM incident_logs WHERE id = ?').bind(id).run();
    return jsonOk({ ok: true });
  }

  // ================= OPEN CASES (Complaints, Concerns, Refunds) =================
  if (path === '/api/cases' && request.method === 'GET') {
    const url = new URL(request.url);
    const caseType = (url.searchParams.get('caseType') || '').trim();
    const status = (url.searchParams.get('status') || '').trim();
    const [{ byId: staffById }, res] = await Promise.all([
      loadAllStaff(env),
      env.DB.prepare('SELECT * FROM open_cases ORDER BY opened_at DESC LIMIT 200').all<Record<string, unknown>>(),
    ]);
    const proofsMap = await loadProofsByEntity(env.DB, 'open_case', staffById);
    let cases = (res.results ?? []).map((r) => {
      const c = mapOpenCaseRow(r, staffById);
      c.proofs = proofsMap.get(c.id) ?? [];
      return c;
    });
    if (caseType && caseType !== 'all') cases = cases.filter((c) => c.caseType === caseType);
    if (status && status !== 'all') cases = cases.filter((c) => c.status === status);
    return jsonOk({ cases });
  }

  if (path === '/api/cases' && request.method === 'POST') {
    const body = await parseJsonBody<Partial<OpenCase> & { autoRouteApproval?: boolean }>(request);
    if (!body.subject?.trim()) throw new ApiError(400, 'Case subject is required.');
    const id = newId('case');
    const now = nowIso();
    const caseType = body.caseType || 'concern';
    const shouldRouteApproval = caseType === 'refund' && body.autoRouteApproval !== false;
    const initialStatus: OpenCase['status'] = shouldRouteApproval ? 'awaiting_approval' : 'open';
    const memberName = (body.memberName || '').trim();
    const amountEgp = Number(body.amountEgp ?? 0);

    await env.DB.prepare(
      `INSERT INTO open_cases (
         id, case_type, member_name, member_id, member_phone, department, priority,
         subject, details, amount_egp, status, owner_id, resolution_note, opened_at, resolved_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, NULL, ?, ?)`
    )
      .bind(
        id,
        caseType,
        memberName,
        (body.memberId || '').trim(),
        (body.memberPhone || '').trim(),
        body.department || 'Experience',
        body.priority || 'medium',
        body.subject.trim(),
        (body.details || '').trim(),
        amountEgp,
        initialStatus,
        body.ownerId || user.id,
        now,
        now,
        now
      )
      .run();

    let approvalId: string | null = null;
    if (shouldRouteApproval) {
      const { list: staffList } = await loadAllStaff(env);
      const approver =
        staffList.find((s) => s.active && s.jobTitle === 'Financial Manager') ||
        staffList.find((s) => s.active && s.jobTitle === 'General Manager') ||
        staffList.find((s) => s.active && s.roleLevel === 'executive') ||
        user;

      const coordId = newId('crd');
      approvalId = newId('apr');
      const approvalTitle = `Refund Request (${amountEgp.toLocaleString()} EGP) — ${memberName || body.subject.trim()}`;

      await env.DB.prepare(
        `INSERT INTO coordination_items (
           id, track, title, description, source_department, target_department,
           requester_id, owner_id, approver_id, status, priority, metadata_json, approval_status, created_at, updated_at
         ) VALUES (?, 'finance_ops', ?, ?, ?, 'Finance', ?, ?, ?, 'needs_approval', ?, ?, 'pending', ?, ?)`
      )
        .bind(
          coordId,
          approvalTitle,
          (body.details || '').trim(),
          body.department || 'Experience',
          user.id,
          approver.id,
          approver.id,
          body.priority || 'high',
          JSON.stringify({ openCaseId: id, memberName, amountEgp }),
          now,
          now
        )
        .run();

      await env.DB.prepare(
        `INSERT INTO approval_requests (
           id, entity_type, entity_id, entity_title, department, requester_id, approver_id,
           status, priority, submission_note, created_at
         ) VALUES (?, 'coordination', ?, ?, 'Finance', ?, ?, 'pending', ?, ?, ?)`
      )
        .bind(
          approvalId,
          coordId,
          approvalTitle,
          user.id,
          approver.id,
          body.priority || 'high',
          `Auto-routed from Refund Case ${id}${memberName ? ` for ${memberName}` : ''}`,
          now
        )
        .run();

      await notifyAndMaybeEmail(env, {
        recipientId: approver.id,
        recipientEmail: approver.email,
        recipientName: approver.fullName,
        actorId: user.id,
        type: 'approval_requested',
        severity: 'high',
        title: `Refund Approval Needed: ${amountEgp.toLocaleString()} EGP`,
        message: `${user.fullName} opened refund case "${body.subject.trim()}" requiring sign-off.`,
        entityType: 'coordination',
        entityId: coordId,
        actionUrl: 'approvals',
      });
    }

    await Promise.all([
      invalidateMasterDashboardCache(env),
      logActivity(env, {
        entityType: 'open_case',
        entityId: id,
        actor: user,
        action: 'opened',
        details: { caseType, subject: body.subject.trim(), approvalId },
      }),
    ]);

    const { byId } = await loadAllStaff(env);
    const row = await env.DB.prepare('SELECT * FROM open_cases WHERE id = ?').bind(id).first<Record<string, unknown>>();
    const caseItem = mapOpenCaseRow(row!, byId);
    caseItem.proofs = [];
    return jsonOk({ caseItem, approvalId }, 201);
  }

  const caseMatch = path.match(/^\/api\/cases\/([^/]+)$/);
  if (caseMatch && request.method === 'PATCH') {
    const id = decodeURIComponent(caseMatch[1]!);
    const existing = await env.DB.prepare('SELECT * FROM open_cases WHERE id = ?').bind(id).first<Record<string, unknown>>();
    if (!existing) throw new ApiError(404, 'Case not found.');
    const body = await parseJsonBody<Partial<OpenCase>>(request);
    const now = nowIso();
    const nextStatus = body.status ?? (String(existing.status) as OpenCase['status']);
    const resolvedAt =
      (nextStatus === 'resolved' || nextStatus === 'closed') && !existing.resolved_at
        ? now
        : nextStatus === 'open' || nextStatus === 'in_progress' || nextStatus === 'awaiting_approval'
        ? null
        : existing.resolved_at
        ? String(existing.resolved_at)
        : null;

    await env.DB.prepare(
      `UPDATE open_cases SET status = ?, priority = ?, owner_id = ?, resolution_note = ?, resolved_at = ?, updated_at = ? WHERE id = ?`
    )
      .bind(
        nextStatus,
        body.priority ?? String(existing.priority),
        body.ownerId !== undefined ? body.ownerId : existing.owner_id,
        body.resolutionNote !== undefined ? body.resolutionNote.trim() : String(existing.resolution_note ?? ''),
        resolvedAt,
        now,
        id
      )
      .run();

    const { byId } = await loadAllStaff(env);
    const updated = await env.DB.prepare('SELECT * FROM open_cases WHERE id = ?').bind(id).first<Record<string, unknown>>();
    return jsonOk({ caseItem: mapOpenCaseRow(updated!, byId) });
  }

  if (caseMatch && request.method === 'DELETE') {
    const id = decodeURIComponent(caseMatch[1]!);
    await env.DB.prepare('DELETE FROM open_cases WHERE id = ?').bind(id).run();
    return jsonOk({ ok: true });
  }

  // ================= CHECKLISTS =================
  if (path === '/api/checklists' && request.method === 'GET') {
    const url = new URL(request.url);
    const runDate = (url.searchParams.get('date') || cairo.todayIso).trim();
    const [{ byId: staffById }, templatesRes, runsRes] = await Promise.all([
      loadAllStaff(env),
      env.DB.prepare('SELECT * FROM checklist_templates WHERE active = 1 ORDER BY department ASC, title ASC').all<
        Record<string, unknown>
      >(),
      env.DB.prepare('SELECT * FROM checklist_runs WHERE run_date = ?').bind(runDate).all<Record<string, unknown>>(),
    ]);
    const proofsMap = await loadProofsByEntity(env.DB, 'checklist_run', staffById);

    const templates: ChecklistTemplate[] = (templatesRes.results ?? []).map((r) => ({
      id: String(r.id),
      title: String(r.title),
      department: String(r.department) as ChecklistTemplate['department'],
      zone: String(r.zone ?? 'General'),
      frequency: String(r.frequency) as ChecklistTemplate['frequency'],
      items: safeJsonParse<ChecklistTemplateItem[]>(String(r.items_json ?? '[]'), []),
      sourceDocUrl: r.source_doc_url ? String(r.source_doc_url) : null,
      active: Number(r.active ?? 1) === 1,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));

    const runs: ChecklistRun[] = (runsRes.results ?? []).map((r) => {
      const id = String(r.id);
      return {
        id,
        templateId: String(r.template_id),
        runDate: String(r.run_date),
        shift: String(r.shift),
        completedItemIds: safeJsonParse<string[]>(String(r.completed_items_json ?? '[]'), []),
        completionPct: Number(r.completion_pct ?? 0),
        completedById: r.completed_by_id ? String(r.completed_by_id) : null,
        completedByName: r.completed_by_id ? staffById.get(String(r.completed_by_id))?.fullName ?? null : null,
        status: String(r.status) as ChecklistRun['status'],
        notes: String(r.notes ?? ''),
        updatedAt: String(r.updated_at),
        proofs: proofsMap.get(id) ?? [],
      };
    });

    return jsonOk({ runDate, templates, runs });
  }

  if (path === '/api/checklists/templates' && request.method === 'POST') {
    const body = await parseJsonBody<Partial<ChecklistTemplate>>(request);
    if (!body.title?.trim()) throw new ApiError(400, 'Checklist title is required.');
    const items = Array.isArray(body.items)
      ? body.items.map((it, idx) => ({
          id: it.id || `ci-${idx + 1}-${Date.now()}`,
          label: String(it.label || '').trim(),
          critical: Boolean(it.critical),
        })).filter((it) => it.label.length > 0)
      : [];
    if (items.length === 0) throw new ApiError(400, 'At least one checklist item is required.');
    const id = newId('chk');
    const now = nowIso();
    await env.DB.prepare(
      `INSERT INTO checklist_templates (id, title, department, zone, frequency, items_json, source_doc_url, active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
    )
      .bind(
        id,
        body.title.trim(),
        body.department || user.department,
        (body.zone || 'General').trim(),
        body.frequency || 'daily',
        JSON.stringify(items),
        body.sourceDocUrl || null,
        now,
        now
      )
      .run();

    const row = await env.DB.prepare('SELECT * FROM checklist_templates WHERE id = ?').bind(id).first<Record<string, unknown>>();
    return jsonOk(
      {
        template: {
          id: String(row!.id),
          title: String(row!.title),
          department: String(row!.department) as ChecklistTemplate['department'],
          zone: String(row!.zone),
          frequency: String(row!.frequency) as ChecklistTemplate['frequency'],
          items: safeJsonParse<ChecklistTemplateItem[]>(String(row!.items_json), []),
          sourceDocUrl: row!.source_doc_url ? String(row!.source_doc_url) : null,
          active: true,
          createdAt: String(row!.created_at),
          updatedAt: String(row!.updated_at),
        },
      },
      201
    );
  }

  if (path === '/api/checklists/runs' && request.method === 'POST') {
    const body = await parseJsonBody<{
      templateId: string;
      runDate?: string;
      shift?: string;
      completedItemIds: string[];
      notes?: string;
    }>(request);
    if (!body.templateId) throw new ApiError(400, 'templateId is required.');
    const tpl = await env.DB.prepare('SELECT items_json FROM checklist_templates WHERE id = ?')
      .bind(body.templateId)
      .first<{ items_json: string }>();
    if (!tpl) throw new ApiError(404, 'Checklist template not found.');

    const items = safeJsonParse<ChecklistTemplateItem[]>(tpl.items_json, []);
    const completedSet = new Set(Array.isArray(body.completedItemIds) ? body.completedItemIds : []);
    const validCompleted = items.filter((it) => completedSet.has(it.id)).map((it) => it.id);
    const completionPct = items.length > 0 ? Math.round((validCompleted.length / items.length) * 100) : 100;
    const status: ChecklistRun['status'] = completionPct === 100 ? 'completed' : 'in_progress';
    const runDate = (body.runDate || cairo.todayIso).trim();
    const shift = (body.shift || 'Morning').trim();
    const now = nowIso();
    const id = newId('run');

    await env.DB.prepare(
      `INSERT INTO checklist_runs (id, template_id, run_date, shift, completed_items_json, completion_pct, completed_by_id, status, notes, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(template_id, run_date, shift) DO UPDATE SET
         completed_items_json = excluded.completed_items_json,
         completion_pct = excluded.completion_pct,
         completed_by_id = excluded.completed_by_id,
         status = excluded.status,
         notes = excluded.notes,
         updated_at = excluded.updated_at`
    )
      .bind(
        id,
        body.templateId,
        runDate,
        shift,
        JSON.stringify(validCompleted),
        completionPct,
        user.id,
        status,
        (body.notes || '').trim(),
        now
      )
      .run();

    await invalidateMasterDashboardCache(env);

    const row = await env.DB.prepare(
      'SELECT * FROM checklist_runs WHERE template_id = ? AND run_date = ? AND shift = ?'
    )
      .bind(body.templateId, runDate, shift)
      .first<Record<string, unknown>>();

    const existingProofs = (await loadProofsByEntity(env.DB, 'checklist_run', new Map())).get(String(row!.id)) ?? [];

    return jsonOk({
      run: {
        id: String(row!.id),
        templateId: String(row!.template_id),
        runDate: String(row!.run_date),
        shift: String(row!.shift),
        completedItemIds: safeJsonParse<string[]>(String(row!.completed_items_json), []),
        completionPct: Number(row!.completion_pct),
        completedById: user.id,
        completedByName: user.fullName,
        status: String(row!.status) as ChecklistRun['status'],
        notes: String(row!.notes ?? ''),
        updatedAt: String(row!.updated_at),
        proofs: existingProofs,
      },
    });
  }

  // ================= PHOTO PROOFS (Incidents / Checklists / Cases) =================
  if (path === '/api/proofs' && request.method === 'GET') {
    const url = new URL(request.url);
    const entityType = (url.searchParams.get('entityType') || '').trim();
    const entityId = (url.searchParams.get('entityId') || '').trim();
    if (!entityType || !entityId) {
      throw new ApiError(400, 'entityType and entityId are required.');
    }
    const { byId: staffById } = await loadAllStaff(env);
    const res = await env.DB.prepare(
      'SELECT * FROM ops_photo_proofs WHERE entity_type = ? AND entity_id = ? ORDER BY created_at DESC'
    )
      .bind(entityType, entityId)
      .all<Record<string, unknown>>()
      .catch(() => ({ results: [] }));
    const proofs: PhotoProof[] = (res.results ?? []).map((r) => ({
      id: String(r.id),
      entityType: String(r.entity_type) as PhotoProof['entityType'],
      entityId: String(r.entity_id),
      caption: String(r.caption ?? ''),
      mimeType: String(r.mime_type),
      dataUrl: String(r.data_url),
      uploadedById: String(r.uploaded_by_id),
      uploadedByName: staffById.get(String(r.uploaded_by_id))?.fullName ?? 'Staff',
      createdAt: String(r.created_at),
    }));
    return jsonOk({ proofs });
  }

  if (path === '/api/proofs' && request.method === 'POST') {
    const body = await parseJsonBody<{
      entityType?: PhotoProof['entityType'];
      entityId?: string;
      caption?: string;
      mimeType?: string;
      dataUrl?: string;
    }>(request);

    if (!body.entityType || !['incident', 'checklist_run', 'open_case'].includes(body.entityType)) {
      throw new ApiError(400, 'Invalid entityType for photo proof.');
    }
    if (!body.entityId?.trim()) throw new ApiError(400, 'entityId is required.');
    if (!body.dataUrl || !body.dataUrl.startsWith('data:image/')) {
      throw new ApiError(400, 'Valid compressed image dataUrl is required.');
    }
    if (body.dataUrl.length > 650_000) {
      throw new ApiError(413, 'Compressed photo proof exceeds 650KB limit.');
    }

    const id = newId('prf');
    const now = nowIso();
    const mimeType = (body.mimeType || 'image/jpeg').trim();
    const caption = (body.caption || '').trim();
    await env.DB.prepare(
      `INSERT INTO ops_photo_proofs (id, entity_type, entity_id, caption, mime_type, data_url, uploaded_by_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(id, body.entityType, body.entityId.trim(), caption, mimeType, body.dataUrl, user.id, now)
      .run();

    await logActivity(env, {
      entityType: body.entityType,
      entityId: body.entityId.trim(),
      actor: user,
      action: 'attached_photo_proof',
      details: { proofId: id, caption },
    });

    return jsonOk(
      {
        proof: {
          id,
          entityType: body.entityType,
          entityId: body.entityId.trim(),
          caption,
          mimeType,
          dataUrl: body.dataUrl,
          uploadedById: user.id,
          uploadedByName: user.fullName,
          createdAt: now,
        } satisfies PhotoProof,
      },
      201
    );
  }

  const proofMatch = path.match(/^\/api\/proofs\/([^/]+)$/);
  if (proofMatch && request.method === 'DELETE') {
    const id = decodeURIComponent(proofMatch[1]!);
    await env.DB.prepare('DELETE FROM ops_photo_proofs WHERE id = ?').bind(id).run();
    return jsonOk({ ok: true });
  }

  return null;
}
