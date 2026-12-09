import { computeMasterCrmMetrics, getCairoDateParts } from '../../shared/masterAnalytics';
import { canUserAccessDriveItem } from '../../shared/driveVault';
import type {
  DriveVaultItem,
  IncidentLog,
  MasterDashboardPayload,
  MonthlyTargets,
  OpenCase,
  UnifiedSearchResult,
  WeeklyPlan,
} from '../../shared/types';
import { ApiError, jsonOk, parseJsonBody, safeJsonParse, type RequestContext } from '../env';
import { loadAllStaff } from '../db';
import { logActivity } from '../notifications';

interface RawCrmDoc {
  id: string;
  data: Record<string, unknown>;
}

async function readCrmCollection(
  crmDb: D1Database | undefined,
  colPath: string
): Promise<RawCrmDoc[]> {
  if (!crmDb) return [];
  try {
    const res = await crmDb
      .prepare(`SELECT doc_id, data FROM fs_docs WHERE col_path = ?`)
      .bind(colPath)
      .all<{ doc_id: string; data: string }>();
    const out: RawCrmDoc[] = [];
    for (const r of res.results ?? []) {
      try {
        out.push({ id: r.doc_id, data: JSON.parse(r.data) as Record<string, unknown> });
      } catch {
        // skip malformed row
      }
    }
    return out;
  } catch (err) {
    console.warn(`[masterDashboard] Failed reading CRM collection ${colPath}:`, err);
    return [];
  }
}

function defaultMonthlyTargets(monthKey: string): MonthlyTargets {
  return {
    monthKey,
    totalRevenueTarget: 1500000,
    salesRevenueTarget: 950000,
    fitnessRevenueTarget: 550000,
    acquisitionsTarget: 60,
    renewalsTarget: 90,
    activeMembersTarget: 1200,
    monthlyCheckinsTarget: 14000,
    dailyCheckinsTarget: 500,
  };
}

function getMondayIso(todayIso: string): string {
  const dt = new Date(`${todayIso}T00:00:00Z`);
  const day = dt.getUTCDay(); // 0=Sun..6=Sat
  const diffToMonday = day === 0 ? -6 : 1 - day;
  dt.setUTCDate(dt.getUTCDate() + diffToMonday);
  return dt.toISOString().slice(0, 10);
}

export async function handleMasterDashboardRoutes(
  request: Request,
  path: string,
  ctx: RequestContext
): Promise<Response | null> {
  const { env, user } = ctx;

  if (path === '/api/master-dashboard' && request.method === 'GET') {
    const url = new URL(request.url);
    const cairo = getCairoDateParts();
    const requestedMonth = (url.searchParams.get('month') || cairo.monthKey).trim();
    const monthKey = /^\d{4}-\d{2}$/.test(requestedMonth) ? requestedMonth : cairo.monthKey;
    const weekStart = getMondayIso(cairo.todayIso);

    const [
      { byId: staffById },
      payments,
      clients,
      attendance,
      classSchedules,
      coaches,
      lockers,
      pointsWallets,
      targetRow,
      weeklyPlansRes,
      tasksRes,
      approvalsRes,
      coordRes,
      casesRes,
      incidentsRes,
      templatesRes,
      runsRes,
      driveStateRow,
      driveCountRow,
    ] = await Promise.all([
      loadAllStaff(env),
      readCrmCollection(env.CRM_DB, 'payments'),
      readCrmCollection(env.CRM_DB, 'clients'),
      readCrmCollection(env.CRM_DB, 'attendance'),
      readCrmCollection(env.CRM_DB, 'classSchedules'),
      readCrmCollection(env.CRM_DB, 'coaches'),
      readCrmCollection(env.CRM_DB, 'lockers'),
      readCrmCollection(env.CRM_DB, 'pointsWallets'),
      env.DB.prepare('SELECT * FROM monthly_targets WHERE month_key = ?')
        .bind(monthKey)
        .first<Record<string, unknown>>()
        .catch(() => null),
      env.DB.prepare('SELECT * FROM weekly_plans WHERE week_start = ? AND status != ?')
        .bind(weekStart, 'archived')
        .all<Record<string, unknown>>()
        .catch(() => ({ results: [] })),
      env.DB.prepare("SELECT status, quadrant, deadline_at FROM tasks WHERE status != 'completed'")
        .all<Record<string, unknown>>()
        .catch(() => ({ results: [] })),
      env.DB.prepare("SELECT COUNT(*) AS cnt FROM approval_requests WHERE status = 'pending'")
        .first<{ cnt: number }>()
        .catch(() => ({ cnt: 0 })),
      env.DB.prepare(
        "SELECT COUNT(*) AS cnt FROM coordination_items WHERE status NOT IN ('completed', 'rejected')"
      )
        .first<{ cnt: number }>()
        .catch(() => ({ cnt: 0 })),
      env.DB.prepare('SELECT * FROM open_cases ORDER BY opened_at DESC')
        .all<Record<string, unknown>>()
        .catch(() => ({ results: [] })),
      env.DB.prepare('SELECT * FROM incident_logs ORDER BY occurred_at DESC')
        .all<Record<string, unknown>>()
        .catch(() => ({ results: [] })),
      env.DB.prepare('SELECT COUNT(*) AS cnt FROM checklist_templates WHERE active = 1')
        .first<{ cnt: number }>()
        .catch(() => ({ cnt: 0 })),
      env.DB.prepare('SELECT * FROM checklist_runs WHERE run_date = ?')
        .bind(cairo.todayIso)
        .all<Record<string, unknown>>()
        .catch(() => ({ results: [] })),
      env.DB.prepare("SELECT * FROM drive_sync_state WHERE id = 'workspace'")
        .first<Record<string, unknown>>()
        .catch(() => null),
      env.DB.prepare('SELECT COUNT(*) AS cnt FROM drive_sync_items')
        .first<{ cnt: number }>()
        .catch(() => ({ cnt: 0 })),
    ]);

    const crmMetrics = computeMasterCrmMetrics({
      payments,
      clients,
      attendance,
      classSchedules,
      coaches,
      lockers,
      pointsWallets,
      monthKey,
      todayIso: cairo.todayIso,
    });

    const targets: MonthlyTargets = targetRow
      ? {
          monthKey: String(targetRow.month_key),
          totalRevenueTarget: Number(targetRow.total_revenue_target ?? 1500000),
          salesRevenueTarget: Number(targetRow.sales_revenue_target ?? 950000),
          fitnessRevenueTarget: Number(targetRow.fitness_revenue_target ?? 550000),
          acquisitionsTarget: Number(targetRow.acquisitions_target ?? 60),
          renewalsTarget: Number(targetRow.renewals_target ?? 90),
          activeMembersTarget: Number(targetRow.active_members_target ?? 1200),
          monthlyCheckinsTarget: Number(targetRow.monthly_checkins_target ?? 14000),
          dailyCheckinsTarget: Number(targetRow.daily_checkins_target ?? 500),
          updatedBy: targetRow.updated_by ? String(targetRow.updated_by) : null,
          updatedAt: targetRow.updated_at ? String(targetRow.updated_at) : undefined,
        }
      : defaultMonthlyTargets(monthKey);

    const weeklyPlans = weeklyPlansRes.results ?? [];
    const weeklyPlanAvgProgressPct =
      weeklyPlans.length > 0
        ? Math.round(weeklyPlans.reduce((s, r) => s + Number(r.progress ?? 0), 0) / weeklyPlans.length)
        : 0;

    const nowMs = Date.now();
    const openTasks = tasksRes.results ?? [];
    const q1TasksCount = openTasks.filter((t) => String(t.quadrant) === 'Q1').length;
    const overdueTasksCount = openTasks.filter(
      (t) => t.deadline_at && Date.parse(String(t.deadline_at)) < nowMs
    ).length;

    const mappedCases: OpenCase[] = (casesRes.results ?? []).map((r) => ({
      id: String(r.id),
      caseType: String(r.case_type) as OpenCase['caseType'],
      memberName: String(r.member_name ?? ''),
      memberId: String(r.member_id ?? ''),
      memberPhone: String(r.member_phone ?? ''),
      department: String(r.department) as OpenCase['department'],
      priority: String(r.priority) as OpenCase['priority'],
      subject: String(r.subject),
      details: String(r.details ?? ''),
      amountEgp: Number(r.amount_egp ?? 0),
      status: String(r.status) as OpenCase['status'],
      ownerId: r.owner_id ? String(r.owner_id) : null,
      ownerName: r.owner_id ? staffById.get(String(r.owner_id))?.fullName ?? null : null,
      resolutionNote: String(r.resolution_note ?? ''),
      openedAt: String(r.opened_at),
      resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));

    const activeOpenCases = mappedCases.filter(
      (c) => c.status !== 'resolved' && c.status !== 'closed'
    );
    const resolvedCases = mappedCases.filter((c) => c.resolvedAt && c.openedAt);
    const avgCaseResolutionHours =
      resolvedCases.length > 0
        ? Math.round(
            resolvedCases.reduce((sum, c) => {
              const diffH = Math.max(0, (Date.parse(c.resolvedAt!) - Date.parse(c.openedAt)) / 36e5);
              return sum + diffH;
            }, 0) / resolvedCases.length
          )
        : 0;

    const mappedIncidents: IncidentLog[] = (incidentsRes.results ?? []).map((r) => ({
      id: String(r.id),
      title: String(r.title),
      category: String(r.category) as IncidentLog['category'],
      severity: String(r.severity) as IncidentLog['severity'],
      zone: String(r.zone ?? 'Main Floor'),
      description: String(r.description ?? ''),
      reportedById: String(r.reported_by_id),
      reportedByName: staffById.get(String(r.reported_by_id))?.fullName ?? 'Staff',
      ownerId: r.owner_id ? String(r.owner_id) : null,
      ownerName: r.owner_id ? staffById.get(String(r.owner_id))?.fullName ?? null : null,
      status: String(r.status) as IncidentLog['status'],
      resolutionNote: String(r.resolution_note ?? ''),
      linkedDocUrl: r.linked_doc_url ? String(r.linked_doc_url) : null,
      occurredAt: String(r.occurred_at),
      resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
    const openIncidents = mappedIncidents.filter(
      (i) => i.status === 'open' || i.status === 'investigating'
    );

    const templateTotal = Number(templatesRes?.cnt ?? 0);
    const todayRuns = runsRes.results ?? [];
    const todayChecklistCompletedCount = todayRuns.filter((r) => String(r.status) === 'completed').length;
    const todayChecklistCompletionPct =
      templateTotal > 0
        ? Math.round(
            todayRuns.reduce((sum, r) => sum + Number(r.completion_pct ?? 0), 0) /
              Math.max(templateTotal, todayRuns.length)
          )
        : 0;

    const payload: MasterDashboardPayload = {
      monthKey,
      todayIso: cairo.todayIso,
      monthElapsedPct: cairo.monthElapsedPct,
      crmConnected: Boolean(env.CRM_DB),
      targets,
      ...crmMetrics,
      workflows: {
        weeklyPlansCount: weeklyPlans.length,
        weeklyPlanAvgProgressPct,
        openTasksCount: openTasks.length,
        q1TasksCount,
        overdueTasksCount,
        openRequestsCount: Number(coordRes?.cnt ?? 0),
        pendingApprovalsCount: Number(approvalsRes?.cnt ?? 0),
        openCasesTotal: activeOpenCases.length,
        casesByType: {
          complaints: activeOpenCases.filter((c) => c.caseType === 'complaint').length,
          concerns: activeOpenCases.filter((c) => c.caseType === 'concern').length,
          refunds: activeOpenCases.filter((c) => c.caseType === 'refund').length,
        },
        avgCaseResolutionHours,
        openIncidentsCount: openIncidents.length,
        criticalIncidentsCount: openIncidents.filter(
          (i) => i.severity === 'critical' || i.severity === 'high'
        ).length,
        latestIncidents: mappedIncidents.slice(0, 5),
        latestCases: activeOpenCases.slice(0, 5),
        todayChecklistCompletionPct,
        todayChecklistCompletedCount,
        todayChecklistTotalCount: templateTotal,
      },
      driveStatus: {
        rootFolderId: String(
          driveStateRow?.root_folder_id || env.DRIVE_ROOT_FOLDER_ID || '1Iz02lM9nf0-Ir8Q5dDXmEdcNHxBPrLPj'
        ),
        mode: String(driveStateRow?.mode || 'seeded_catalog'),
        lastSyncedAt: driveStateRow?.last_synced_at ? String(driveStateRow.last_synced_at) : null,
        itemCount: Number(driveCountRow?.cnt ?? driveStateRow?.item_count ?? 0),
        lastError: driveStateRow?.last_error ? String(driveStateRow.last_error) : null,
        serviceAccountConfigured: Boolean(env.GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON?.trim()),
      },
    };

    return jsonOk(payload);
  }

  if (path === '/api/master-dashboard/targets' && request.method === 'PUT') {
    if (user.roleLevel === 'staff') {
      throw new ApiError(403, 'Only executives or department managers can update monthly KPI targets.');
    }
    const body = await parseJsonBody<Partial<MonthlyTargets>>(request);
    const cairo = getCairoDateParts();
    const monthKey =
      body.monthKey && /^\d{4}-\d{2}$/.test(body.monthKey) ? body.monthKey : cairo.monthKey;
    const now = new Date().toISOString();

    const salesTarget = Math.max(0, Number(body.salesRevenueTarget ?? 950000));
    const fitnessTarget = Math.max(0, Number(body.fitnessRevenueTarget ?? 550000));
    const totalTarget =
      body.totalRevenueTarget !== undefined
        ? Math.max(0, Number(body.totalRevenueTarget))
        : salesTarget + fitnessTarget;

    const acq = Math.max(1, Math.round(Number(body.acquisitionsTarget ?? 60)));
    const ren = Math.max(1, Math.round(Number(body.renewalsTarget ?? 90)));
    const active = Math.max(1, Math.round(Number(body.activeMembersTarget ?? 1200)));
    const monthlyCk = Math.max(1, Math.round(Number(body.monthlyCheckinsTarget ?? 14000)));
    const dailyCk = Math.max(1, Math.round(Number(body.dailyCheckinsTarget ?? 500)));

    await env.DB.prepare(
      `INSERT INTO monthly_targets (
         month_key, total_revenue_target, sales_revenue_target, fitness_revenue_target,
         acquisitions_target, renewals_target, active_members_target,
         monthly_checkins_target, daily_checkins_target, updated_by, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(month_key) DO UPDATE SET
         total_revenue_target = excluded.total_revenue_target,
         sales_revenue_target = excluded.sales_revenue_target,
         fitness_revenue_target = excluded.fitness_revenue_target,
         acquisitions_target = excluded.acquisitions_target,
         renewals_target = excluded.renewals_target,
         active_members_target = excluded.active_members_target,
         monthly_checkins_target = excluded.monthly_checkins_target,
         daily_checkins_target = excluded.daily_checkins_target,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`
    )
      .bind(
        monthKey,
        totalTarget,
        salesTarget,
        fitnessTarget,
        acq,
        ren,
        active,
        monthlyCk,
        dailyCk,
        user.fullName,
        now
      )
      .run();

    await logActivity(env, {
      entityType: 'monthly_targets',
      entityId: monthKey,
      actor: user,
      action: 'updated',
      details: { totalTarget, salesTarget, fitnessTarget },
    });

    return jsonOk({
      targets: {
        monthKey,
        totalRevenueTarget: totalTarget,
        salesRevenueTarget: salesTarget,
        fitnessRevenueTarget: fitnessTarget,
        acquisitionsTarget: acq,
        renewalsTarget: ren,
        activeMembersTarget: active,
        monthlyCheckinsTarget: monthlyCk,
        dailyCheckinsTarget: dailyCk,
        updatedBy: user.fullName,
        updatedAt: now,
      },
    });
  }

  if (path === '/api/search/unified' && request.method === 'GET') {
    const q = (new URL(request.url).searchParams.get('q') || '').trim();
    if (!q) {
      return jsonOk({ results: [] });
    }
    const like = `%${q}%`;
    const [
      driveRows,
      taskRows,
      planRows,
      incidentRows,
      caseRows,
      checklistRows,
      staffRows,
    ] = await Promise.all([
      env.DB.prepare(
        `SELECT * FROM drive_sync_items WHERE (name LIKE ? OR pillar LIKE ? OR subfolder_path LIKE ?) LIMIT 40`
      )
        .bind(like, like, like)
        .all<Record<string, unknown>>()
        .catch(() => ({ results: [] })),
      env.DB.prepare(`SELECT id, title, department, quadrant, status FROM tasks WHERE title LIKE ? LIMIT 8`)
        .bind(like)
        .all<Record<string, unknown>>(),
      env.DB.prepare(`SELECT id, title, department, week_start, progress FROM weekly_plans WHERE title LIKE ? OR focus_summary LIKE ? LIMIT 6`)
        .bind(like, like)
        .all<Record<string, unknown>>()
        .catch(() => ({ results: [] })),
      env.DB.prepare(`SELECT id, title, zone, severity, status FROM incident_logs WHERE title LIKE ? OR zone LIKE ? LIMIT 6`)
        .bind(like, like)
        .all<Record<string, unknown>>()
        .catch(() => ({ results: [] })),
      env.DB.prepare(`SELECT id, subject, member_name, case_type, status, department FROM open_cases WHERE subject LIKE ? OR member_name LIKE ? OR member_id LIKE ? LIMIT 6`)
        .bind(like, like, like)
        .all<Record<string, unknown>>()
        .catch(() => ({ results: [] })),
      env.DB.prepare(`SELECT id, title, department, zone FROM checklist_templates WHERE active = 1 AND (title LIKE ? OR zone LIKE ?) LIMIT 5`)
        .bind(like, like)
        .all<Record<string, unknown>>()
        .catch(() => ({ results: [] })),
      env.DB.prepare(`SELECT id, full_name, job_title, department FROM staff_members WHERE active = 1 AND (full_name LIKE ? OR job_title LIKE ?) LIMIT 6`)
        .bind(like, like)
        .all<Record<string, unknown>>(),
    ]);

    const results: UnifiedSearchResult[] = [];

    for (const r of driveRows.results ?? []) {
      const item: Pick<DriveVaultItem, 'department' | 'sensitivity'> = {
        department: String(r.department) as DriveVaultItem['department'],
        sensitivity: String(r.sensitivity) as DriveVaultItem['sensitivity'],
      };
      if (!canUserAccessDriveItem(user, item)) continue;
      results.push({
        kind: 'drive_doc',
        id: String(r.google_file_id),
        title: String(r.name),
        subtitle: `${String(r.department)} • ${String(r.pillar)}`,
        department: item.department,
        badge: 'Drive',
        url: String(r.web_view_link),
        embedUrl: r.embed_url ? String(r.embed_url) : null,
      });
    }

    for (const r of taskRows.results ?? []) {
      results.push({
        kind: 'task',
        id: String(r.id),
        title: String(r.title),
        subtitle: `${String(r.quadrant)} • ${String(r.status)}`,
        department: String(r.department) as UnifiedSearchResult['department'],
        badge: 'Task',
      });
    }

    for (const r of planRows.results ?? []) {
      results.push({
        kind: 'weekly_plan',
        id: String(r.id),
        title: String(r.title),
        subtitle: `Week of ${String(r.week_start)} • ${Number(r.progress ?? 0)}%`,
        department: String(r.department) as UnifiedSearchResult['department'],
        badge: 'Weekly Plan',
      });
    }

    for (const r of incidentRows.results ?? []) {
      results.push({
        kind: 'incident',
        id: String(r.id),
        title: String(r.title),
        subtitle: `${String(r.zone)} • ${String(r.severity).toUpperCase()} (${String(r.status)})`,
        badge: 'Incident',
      });
    }

    for (const r of caseRows.results ?? []) {
      results.push({
        kind: 'case',
        id: String(r.id),
        title: String(r.subject),
        subtitle: `${String(r.case_type).toUpperCase()} • ${String(r.member_name || 'Member')} (${String(r.status)})`,
        department: String(r.department) as UnifiedSearchResult['department'],
        badge: 'Case',
      });
    }

    for (const r of checklistRows.results ?? []) {
      results.push({
        kind: 'checklist',
        id: String(r.id),
        title: String(r.title),
        subtitle: `Zone: ${String(r.zone)}`,
        department: String(r.department) as UnifiedSearchResult['department'],
        badge: 'Checklist',
      });
    }

    for (const r of staffRows.results ?? []) {
      results.push({
        kind: 'staff',
        id: String(r.id),
        title: String(r.full_name),
        subtitle: `${String(r.job_title)}`,
        department: String(r.department) as UnifiedSearchResult['department'],
        badge: 'Team',
      });
    }

    return jsonOk({ results: results.slice(0, 30) });
  }

  return null;
}
