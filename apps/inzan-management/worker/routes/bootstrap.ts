import { computeProductivityBalance, computeSlaStatus } from '../../shared/eisenhower';
import { INZAN_DEPARTMENTS } from '../../shared/inzanOrg';
import type { DashboardSummary, DepartmentHealthRow, MeetingParticipant } from '../../shared/types';
import {
  loadAllStaff,
  loadWorkspaceSettings,
  mapActivityRow,
  mapApprovalRow,
  mapDocumentRow,
  mapMeetingParticipantRow,
  mapMeetingRow,
  mapMilestoneRow,
  mapTaskRow,
} from '../db';
import { ApiError, jsonOk, newId, nowIso, parseJsonBody, type Env, type RequestContext } from '../env';
import { logActivity } from '../notifications';

export async function handleAuthMode(env: Env): Promise<Response> {
  const devMode = env.ALLOW_DEV_AUTH === 'true';
  if (!devMode) {
    return jsonOk({
      devMode: false,
      firebaseProjectId: env.FIREBASE_PROJECT_ID,
      devUsers: [],
    });
  }
  const { list } = await loadAllStaff(env);
  return jsonOk({
    devMode: true,
    firebaseProjectId: env.FIREBASE_PROJECT_ID,
    devUsers: list.filter((s) => s.active).map((s) => ({
      id: s.id,
      email: s.email,
      fullName: s.fullName,
      department: s.department,
      jobTitle: s.jobTitle,
      roleLevel: s.roleLevel,
    })),
  });
}

export async function handleBootstrapRoutes(
  request: Request,
  path: string,
  ctx: RequestContext
): Promise<Response | null> {
  const { env, user, isDevMode } = ctx;

  if (path === '/api/me' && request.method === 'GET') {
    const [unreadRow, pendingApprovalsRow] = await Promise.all([
      env.DB.prepare('SELECT COUNT(*) AS cnt FROM notifications WHERE recipient_id = ? AND is_read = 0')
        .bind(user.id)
        .first<{ cnt: number }>(),
      env.DB.prepare("SELECT COUNT(*) AS cnt FROM approval_requests WHERE approver_id = ? AND status = 'pending'")
        .bind(user.id)
        .first<{ cnt: number }>(),
    ]);
    return jsonOk({
      user,
      isDevMode,
      unreadNotifications: Number(unreadRow?.cnt ?? 0),
      pendingMyApprovals: Number(pendingApprovalsRow?.cnt ?? 0),
    });
  }

  if (path === '/api/dashboard' && request.method === 'GET') {
    const [
      { byId: staffById },
      tasksRes,
      approvalsRes,
      docsRes,
      milestonesRes,
      meetingsRes,
      participantsRes,
      coordRes,
      notifRow,
      activityRes,
    ] = await Promise.all([
      loadAllStaff(env),
      env.DB.prepare('SELECT * FROM tasks ORDER BY created_at DESC').all<Record<string, unknown>>(),
      env.DB.prepare('SELECT * FROM approval_requests ORDER BY created_at DESC').all<Record<string, unknown>>(),
      env.DB.prepare('SELECT * FROM documents').all<Record<string, unknown>>(),
      env.DB.prepare('SELECT * FROM milestones ORDER BY target_date ASC').all<Record<string, unknown>>(),
      env.DB.prepare("SELECT * FROM meetings WHERE status != 'cancelled' ORDER BY scheduled_at ASC").all<
        Record<string, unknown>
      >(),
      env.DB.prepare('SELECT * FROM meeting_participants').all<Record<string, unknown>>(),
      env.DB.prepare("SELECT * FROM coordination_items WHERE status NOT IN ('completed', 'rejected')").all<
        Record<string, unknown>
      >(),
      env.DB.prepare('SELECT COUNT(*) AS cnt FROM notifications WHERE recipient_id = ? AND is_read = 0')
        .bind(user.id)
        .first<{ cnt: number }>(),
      env.DB.prepare('SELECT * FROM activity_logs ORDER BY created_at DESC LIMIT 12').all<
        Record<string, unknown>
      >(),
    ]);

    const docMetaById = new Map<string, { title: string; externalUrl: string; embedUrl: string | null }>();
    for (const r of docsRes.results ?? []) {
      const d = mapDocumentRow(r, staffById);
      docMetaById.set(d.id, { title: d.title, externalUrl: d.externalUrl, embedUrl: d.embedUrl });
    }

    const milestoneTitles = new Map<string, string>();
    const taskCountsByMilestone = new Map<string, { total: number; completed: number }>();
    for (const r of milestonesRes.results ?? []) {
      milestoneTitles.set(String(r.id), String(r.title));
    }

    const tasks = (tasksRes.results ?? []).map((r) => {
      const t = mapTaskRow(r, staffById, milestoneTitles);
      if (t.milestoneId) {
        const cur = taskCountsByMilestone.get(t.milestoneId) ?? { total: 0, completed: 0 };
        cur.total += 1;
        if (t.status === 'completed') cur.completed += 1;
        taskCountsByMilestone.set(t.milestoneId, cur);
      }
      return t;
    });

    const milestones = (milestonesRes.results ?? []).map((r) =>
      mapMilestoneRow(r, staffById, docMetaById, taskCountsByMilestone)
    );
    const approvals = (approvalsRes.results ?? []).map((r) =>
      mapApprovalRow(r, staffById, docMetaById)
    );

    const participantsByMeeting = new Map<string, MeetingParticipant[]>();
    for (const pr of participantsRes.results ?? []) {
      const p = mapMeetingParticipantRow(pr, staffById);
      const arr = participantsByMeeting.get(p.meetingId) ?? [];
      arr.push(p);
      participantsByMeeting.set(p.meetingId, arr);
    }

    const now = new Date();
    const meetings = (meetingsRes.results ?? []).map((r) =>
      mapMeetingRow(r, staffById, participantsByMeeting.get(String(r.id)) ?? [])
    );
    const upcomingMeetings = meetings
      .filter((m) => m.status === 'scheduled' || m.status === 'in_progress')
      .slice(0, 5);

    const openTasks = tasks.filter((t) => t.status !== 'completed');
    const overdueTasks = openTasks.filter(
      (t) => computeSlaStatus(t.deadlineAt, t.status, now) === 'overdue'
    );
    const pendingApprovals = approvals.filter((a) => a.status === 'pending');
    const pendingMyApprovals = pendingApprovals.filter((a) => a.approverId === user.id);
    const myDelegationsToConfirm = openTasks.filter(
      (t) => t.ownerId === user.id && t.delegationStatus === 'pending_acceptance'
    );

    const departmentHealth: DepartmentHealthRow[] = INZAN_DEPARTMENTS.map((dept) => {
      const deptTasks = openTasks.filter((t) => t.department === dept);
      return {
        department: dept,
        openTasks: deptTasks.length,
        q1Urgent: deptTasks.filter((t) => t.quadrant === 'Q1').length,
        overdueTasks: deptTasks.filter(
          (t) => computeSlaStatus(t.deadlineAt, t.status, now) === 'overdue'
        ).length,
        pendingApprovals: pendingApprovals.filter((a) => a.department === dept).length,
        activeMilestones: milestones.filter(
          (m) => m.department === dept && m.status !== 'completed'
        ).length,
      };
    });

    const summary: DashboardSummary = {
      kpis: {
        openTasks: openTasks.length,
        q1UrgentTasks: openTasks.filter((t) => t.quadrant === 'Q1').length,
        overdueTasks: overdueTasks.length,
        pendingApprovals: pendingApprovals.length,
        pendingMyApprovals: pendingMyApprovals.length,
        delegatedPendingAcceptance: openTasks.filter(
          (t) => t.delegationStatus === 'pending_acceptance'
        ).length,
        activeMilestones: milestones.filter((m) => m.status !== 'completed').length,
        upcomingMeetings: upcomingMeetings.length,
        openCoordination: (coordRes.results ?? []).length,
        unreadNotifications: Number(notifRow?.cnt ?? 0),
      },
      productivityBalance: computeProductivityBalance(tasks),
      departmentHealth,
      myQ1Tasks: openTasks.filter((t) => t.quadrant === 'Q1').slice(0, 6),
      myPendingApprovals: pendingMyApprovals.slice(0, 6),
      myDelegationsToConfirm: myDelegationsToConfirm.slice(0, 6),
      upcomingMeetings,
      activeMilestones: milestones.filter((m) => m.status !== 'completed').slice(0, 6),
      recentActivity: (activityRes.results ?? []).map(mapActivityRow),
    };

    return jsonOk(summary);
  }

  if (path === '/api/settings' && request.method === 'GET') {
    const settings = await loadWorkspaceSettings(env);
    return jsonOk({ settings });
  }

  if (path === '/api/settings' && request.method === 'PUT') {
    if (user.roleLevel !== 'executive' && user.roleLevel !== 'manager') {
      throw new ApiError(403, 'Only executives or managers can update workspace settings.');
    }
    const body = await parseJsonBody<Record<string, unknown>>(request);
    const current = await loadWorkspaceSettings(env);
    const updated = {
      companyName:
        typeof body.companyName === 'string' && body.companyName.trim()
          ? body.companyName.trim()
          : current.companyName,
      googleClientId:
        typeof body.googleClientId === 'string'
          ? body.googleClientId.trim()
          : current.googleClientId,
      googleApiKey:
        typeof body.googleApiKey === 'string'
          ? body.googleApiKey.trim()
          : current.googleApiKey,
      driveRootFolderUrl:
        typeof body.driveRootFolderUrl === 'string'
          ? body.driveRootFolderUrl.trim()
          : current.driveRootFolderUrl,
      escalationQ1Hours:
        typeof body.escalationQ1Hours === 'number' && body.escalationQ1Hours > 0
          ? body.escalationQ1Hours
          : current.escalationQ1Hours,
      escalationQ2Hours:
        typeof body.escalationQ2Hours === 'number' && body.escalationQ2Hours > 0
          ? body.escalationQ2Hours
          : current.escalationQ2Hours,
      approvalSlaHours:
        typeof body.approvalSlaHours === 'number' && body.approvalSlaHours > 0
          ? body.approvalSlaHours
          : current.approvalSlaHours,
    };

    await env.DB.prepare(
      `INSERT INTO app_settings (key, value_json, updated_at)
       VALUES ('workspace', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
    )
      .bind(JSON.stringify(updated), nowIso())
      .run();

    await logActivity(env, {
      entityType: 'settings',
      entityId: 'workspace',
      actor: user,
      action: 'settings_updated',
      details: { escalationQ1Hours: updated.escalationQ1Hours, approvalSlaHours: updated.approvalSlaHours },
    });

    const refreshed = await loadWorkspaceSettings(env);
    return jsonOk({ settings: refreshed });
  }

  if (path === '/api/admin/seed-templates' && request.method === 'POST') {
    if (user.roleLevel !== 'executive') {
      throw new ApiError(403, 'Only executives can load corporate starter templates.');
    }

    const ts = nowIso();
    const starterTemplates = [
      {
        id: 'tpl-sop-shift-handover',
        title: 'Front Desk & Floor Manager Shift Handover Template',
        category: 'commons',
        department: 'Experience',
        description: 'Standardized shift handover Google Doc template with cash, locker, and incident checklist.',
        sourceType: 'google_doc',
        url: 'https://docs.google.com/document/d/1inzanShiftHandoverTpl/edit',
        embedUrl: 'https://docs.google.com/document/d/1inzanShiftHandoverTpl/preview',
        fileId: '1inzanShiftHandoverTpl',
        tags: ['Template', 'Commons', 'Handover'],
      },
      {
        id: 'tpl-plan-monthly-dept',
        title: 'Monthly Department Operating Plan & KPI Template',
        category: 'plans',
        department: 'Executive',
        description: 'Corporate monthly planning sheet covering objectives, Q2 initiatives, and resource requests.',
        sourceType: 'google_sheet',
        url: 'https://docs.google.com/spreadsheets/d/1inzanMonthlyPlanTpl/edit',
        embedUrl: 'https://docs.google.com/spreadsheets/d/1inzanMonthlyPlanTpl/preview',
        fileId: '1inzanMonthlyPlanTpl',
        tags: ['Template', 'Plan', 'KPI'],
      },
      {
        id: 'tpl-report-incident',
        title: 'Facility Incident & Member Escalation Report Form',
        category: 'reports',
        department: 'Operations',
        description: 'Google Form template for logging equipment failures, safety incidents, or urgent member escalations.',
        sourceType: 'google_form',
        url: 'https://docs.google.com/forms/d/e/1FAIpQLSeInzanIncidentTpl/viewform',
        embedUrl: 'https://docs.google.com/forms/d/e/1FAIpQLSeInzanIncidentTpl/viewform?embedded=true',
        fileId: '1FAIpQLSeInzanIncidentTpl',
        tags: ['Form', 'Safety', 'Report'],
      },
    ];

    let inserted = 0;
    for (const tpl of starterTemplates) {
      const res = await env.DB.prepare(
        `INSERT OR IGNORE INTO documents
         (id, title, category, department, description, source_type, external_url, embed_url, google_file_id, version, owner_id, approver_id, approval_status, tags_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL, 'approved', ?, ?, ?)`
      )
        .bind(
          tpl.id,
          tpl.title,
          tpl.category,
          tpl.department,
          tpl.description,
          tpl.sourceType,
          tpl.url,
          tpl.embedUrl,
          tpl.fileId,
          user.id,
          JSON.stringify(tpl.tags),
          ts,
          ts
        )
        .run();
      if ((res.meta?.changes ?? 0) > 0) inserted += 1;
    }

    await logActivity(env, {
      entityType: 'settings',
      entityId: newId('tpl'),
      actor: user,
      action: 'starter_templates_loaded',
      details: { inserted },
    });

    return jsonOk({ ok: true, inserted });
  }

  return null;
}
