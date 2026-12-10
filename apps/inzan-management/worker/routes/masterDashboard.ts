import {
  LOYALTY_EARNING_ACTIONS,
  buildDrilldownPayload,
  classifyLoyaltyTier,
  computeMasterCrmMetrics,
  getCairoDateParts,
} from '../../shared/masterAnalytics';
import { canUserAccessDriveItem } from '../../shared/driveVault';
import type {
  CrmMemberMatch,
  DrilldownKind,
  DriveVaultItem,
  IncidentLog,
  LoyaltyLedgerEntry,
  MasterDashboardPayload,
  MonthlyTargets,
  OpenCase,
  UnifiedSearchResult,
  WeeklyPlan,
} from '../../shared/types';
import { ApiError, jsonOk, newId, nowIso, parseJsonBody, safeJsonParse, type Env, type RequestContext } from '../env';
import { loadAllStaff } from '../db';
import { generateAndStoreExecutiveBrief } from '../executiveBrief';
import { logActivity } from '../notifications';
import { runRenewalFollowupSweep } from '../renewalEngine';

export async function invalidateMasterDashboardCache(env: Env): Promise<void> {
  await env.DB.prepare('DELETE FROM master_dashboard_cache').run().catch(() => {});
}

async function upsertCrmPointsWallet(
  crmDb: D1Database,
  memberId: string,
  memberName: string,
  pointsDelta: number
): Promise<number> {
  const existing = await crmDb
    .prepare("SELECT data FROM fs_docs WHERE col_path = 'pointsWallets' AND doc_id = ? LIMIT 1")
    .bind(memberId)
    .first<{ data: string }>()
    .catch(() => null);

  let wallet: Record<string, unknown> = {
    memberId,
    memberName,
    balance: 0,
    totalEarned: 0,
    totalRedeemed: 0,
  };
  if (existing?.data) {
    try {
      wallet = { ...wallet, ...(JSON.parse(existing.data) as Record<string, unknown>) };
    } catch {
      // keep defaults
    }
  }
  const nextBalance = Math.max(0, Number(wallet.balance ?? 0) + pointsDelta);
  const nextEarned = Math.max(0, Number(wallet.totalEarned ?? 0) + pointsDelta);
  wallet.balance = nextBalance;
  wallet.totalEarned = nextEarned;
  if (memberName) wallet.memberName = memberName;
  const nowMs = Date.now();
  wallet.updatedAt = new Date(nowMs).toISOString();

  await crmDb
    .prepare(
      `INSERT INTO fs_docs (col_path, doc_id, data, created_at, updated_at)
       VALUES ('pointsWallets', ?, ?, ?, ?)
       ON CONFLICT(col_path, doc_id) DO UPDATE SET
         data = excluded.data,
         updated_at = excluded.updated_at`
    )
    .bind(memberId, JSON.stringify(wallet), nowMs, nowMs)
    .run();

  return nextBalance;
}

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
    const forceRefresh = url.searchParams.get('refresh') === '1' || url.searchParams.get('refresh') === 'true';
    const cacheKey = `master:${monthKey}`;
    const nowMs = Date.now();

    if (!forceRefresh) {
      const cached = await env.DB.prepare(
        'SELECT payload_json, computed_at, expires_at FROM master_dashboard_cache WHERE cache_key = ? LIMIT 1'
      )
        .bind(cacheKey)
        .first<{ payload_json: string; computed_at: string; expires_at: string }>()
        .catch(() => null);
      if (cached && Date.parse(cached.expires_at) > nowMs) {
        const parsed = safeJsonParse<MasterDashboardPayload | null>(cached.payload_json, null);
        if (parsed) {
          return jsonOk({ ...parsed, cachedAt: cached.computed_at, fromCache: true });
        }
      }
    }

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
      openCases: (casesRes.results ?? []).map((r) => ({
        caseType: String(r.case_type),
        status: String(r.status),
        memberName: String(r.member_name ?? ''),
        memberId: String(r.member_id ?? ''),
        amountEgp: Number(r.amount_egp ?? 0),
      })),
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

    const computedAt = new Date().toISOString();
    const payload: MasterDashboardPayload = {
      monthKey,
      todayIso: cairo.todayIso,
      monthElapsedPct: cairo.monthElapsedPct,
      crmConnected: Boolean(env.CRM_DB),
      cachedAt: computedAt,
      fromCache: false,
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

    const expiresAt = new Date(Date.now() + 2 * 60 * 1000).toISOString();
    await env.DB.prepare(
      `INSERT INTO master_dashboard_cache (cache_key, payload_json, computed_at, expires_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(cache_key) DO UPDATE SET
         payload_json = excluded.payload_json,
         computed_at = excluded.computed_at,
         expires_at = excluded.expires_at`
    )
      .bind(cacheKey, JSON.stringify(payload), computedAt, expiresAt)
      .run()
      .catch(() => {});

    return jsonOk(payload);
  }

  if (path === '/api/master-dashboard/drilldown' && request.method === 'GET') {
    const url = new URL(request.url);
    const cairo = getCairoDateParts();
    const requestedMonth = (url.searchParams.get('month') || cairo.monthKey).trim();
    const monthKey = /^\d{4}-\d{2}$/.test(requestedMonth) ? requestedMonth : cairo.monthKey;
    const kind = (url.searchParams.get('kind') || '').trim() as DrilldownKind;
    const key = (url.searchParams.get('key') || '').trim();
    if (!kind) throw new ApiError(400, 'Drilldown kind is required.');

    const needAttendance =
      kind === 'win_back' || kind === 'attendance_drop' || kind === 'pt_utilisation';
    const needWallets = kind === 'win_back';

    const [payments, clients, lockers, attendance, pointsWallets, casesRows] = await Promise.all([
      readCrmCollection(env.CRM_DB, 'payments'),
      readCrmCollection(env.CRM_DB, 'clients'),
      readCrmCollection(env.CRM_DB, 'lockers'),
      needAttendance
        ? readCrmCollection(env.CRM_DB, 'attendance')
        : Promise.resolve([] as RawCrmDoc[]),
      needWallets
        ? readCrmCollection(env.CRM_DB, 'pointsWallets')
        : Promise.resolve([] as RawCrmDoc[]),
      kind === 'billing_anomalies'
        ? env.DB.prepare('SELECT case_type, status, member_name, member_id, amount_egp FROM open_cases')
            .all<Record<string, unknown>>()
            .catch(() => ({ results: [] }))
        : Promise.resolve({ results: [] as Record<string, unknown>[] }),
    ]);

    const res = buildDrilldownPayload(
      {
        payments,
        clients,
        attendance,
        classSchedules: [],
        coaches: [],
        lockers,
        pointsWallets,
        openCases: (casesRows.results ?? []).map((r) => ({
          caseType: String(r.case_type),
          status: String(r.status),
          memberName: String(r.member_name ?? ''),
          memberId: String(r.member_id ?? ''),
          amountEgp: Number(r.amount_egp ?? 0),
        })),
        monthKey,
        todayIso: cairo.todayIso,
      },
      kind,
      key || undefined
    );
    return jsonOk(res);
  }

  if (path === '/api/crm/members/search' && request.method === 'GET') {
    const q = (new URL(request.url).searchParams.get('q') || '').trim().toLowerCase();
    if (!q || q.length < 2) {
      return jsonOk({ members: [] as CrmMemberMatch[] });
    }
    const [clients, wallets] = await Promise.all([
      readCrmCollection(env.CRM_DB, 'clients'),
      readCrmCollection(env.CRM_DB, 'pointsWallets'),
    ]);

    const walletMap = new Map<string, number>();
    for (const w of wallets) {
      const d = w.data || {};
      const earned = Math.round(Number(d.totalEarned ?? d.balance ?? 0));
      if (d.memberId) walletMap.set(String(d.memberId), earned);
      walletMap.set(w.id, earned);
    }

    const todayMs = Date.now();
    const members: CrmMemberMatch[] = [];
    for (const row of clients) {
      const c = row.data || {};
      if (c.mergedInto) continue;
      const name = String(c.name || c.fullName || '').trim();
      const phone = String(c.phone || c.mobile || '').trim();
      const memberId = String(c.memberId || row.id).trim();
      if (
        !name.toLowerCase().includes(q) &&
        !phone.toLowerCase().includes(q) &&
        !memberId.toLowerCase().includes(q)
      ) {
        continue;
      }
      const startMs = Date.parse(String(c.startDate || c.createdAt || ''));
      const tenureYears = Number.isFinite(startMs)
        ? Math.max(0, (todayMs - startMs) / (365.25 * 24 * 60 * 60 * 1000))
        : 0;
      const pts =
        walletMap.get(row.id) ?? walletMap.get(memberId) ?? Math.round(Number(c.loyaltyPoints ?? 0));

      members.push({
        id: row.id,
        memberId,
        name: name || 'Member',
        phone,
        status: String(c.status || 'Unknown'),
        packageName: String(c.packageName || c.currentPackage || '—'),
        expiryDate: String(c.expiryDate || c.endDate || '').slice(0, 10),
        points: pts,
        loyaltyTier: classifyLoyaltyTier(tenureYears, pts),
      });
      if (members.length >= 12) break;
    }

    return jsonOk({ members });
  }

  if (path === '/api/loyalty/overview' && request.method === 'GET') {
    const cairo = getCairoDateParts();
    const [{ byId: staffById }, payments, clients, attendance, classSchedules, coaches, lockers, pointsWallets, ledgerRes] =
      await Promise.all([
        loadAllStaff(env),
        readCrmCollection(env.CRM_DB, 'payments'),
        readCrmCollection(env.CRM_DB, 'clients'),
        readCrmCollection(env.CRM_DB, 'attendance'),
        readCrmCollection(env.CRM_DB, 'classSchedules'),
        readCrmCollection(env.CRM_DB, 'coaches'),
        readCrmCollection(env.CRM_DB, 'lockers'),
        readCrmCollection(env.CRM_DB, 'pointsWallets'),
        env.DB.prepare('SELECT * FROM loyalty_action_ledger ORDER BY awarded_at DESC LIMIT 30')
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] })),
      ]);

    const crmMetrics = computeMasterCrmMetrics({
      payments,
      clients,
      attendance,
      classSchedules,
      coaches,
      lockers,
      pointsWallets,
      monthKey: cairo.monthKey,
      todayIso: cairo.todayIso,
    });

    const recentAwards: LoyaltyLedgerEntry[] = (ledgerRes.results ?? []).map((r) => ({
      id: String(r.id),
      memberId: String(r.member_id),
      memberName: String(r.member_name),
      actionKey: String(r.action_key),
      points: Number(r.points ?? 0),
      note: String(r.note ?? ''),
      awardedById: String(r.awarded_by_id),
      awardedByName: staffById.get(String(r.awarded_by_id))?.fullName ?? 'Staff',
      awardedAt: String(r.awarded_at),
    }));

    return jsonOk({
      loyalty: crmMetrics.loyalty,
      actions: LOYALTY_EARNING_ACTIONS,
      recentAwards,
    });
  }

  if (path === '/api/loyalty/award' && request.method === 'POST') {
    const body = await parseJsonBody<{
      memberId?: string;
      memberName?: string;
      actionKey?: string;
      note?: string;
    }>(request);
    if (!body.memberId?.trim()) throw new ApiError(400, 'memberId is required.');
    const spec = LOYALTY_EARNING_ACTIONS.find((a) => a.key === body.actionKey);
    if (!spec) throw new ApiError(400, 'Invalid loyalty actionKey.');

    const memberId = body.memberId.trim();
    const memberName = (body.memberName || memberId).trim();
    const now = nowIso();
    const id = newId('loy');

    await env.DB.prepare(
      `INSERT INTO loyalty_action_ledger (id, dedupe_key, member_id, member_name, action_key, points, note, awarded_by_id, awarded_at)
       VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(id, memberId, memberName, spec.key, spec.points, (body.note || '').trim(), user.id, now)
      .run();

    let newBalance = spec.points;
    if (env.CRM_DB) {
      newBalance = await upsertCrmPointsWallet(env.CRM_DB, memberId, memberName, spec.points);
    }

    await Promise.all([
      invalidateMasterDashboardCache(env),
      logActivity(env, {
        entityType: 'loyalty',
        entityId: memberId,
        actor: user,
        action: 'awarded_points',
        details: { memberName, actionKey: spec.key, points: spec.points, newBalance },
      }),
    ]);

    return jsonOk({ ok: true, id, points: spec.points, newBalance });
  }

  if (path === '/api/loyalty/sync-crm' && request.method === 'POST') {
    if (user.roleLevel === 'staff') {
      throw new ApiError(403, 'Only executives or department managers can run CRM loyalty sync.');
    }
    if (!env.CRM_DB) {
      throw new ApiError(503, 'CRM database binding is not available.');
    }

    const cairo = getCairoDateParts();
    const monthKey = cairo.monthKey;
    const [attendance, payments, clients] = await Promise.all([
      readCrmCollection(env.CRM_DB, 'attendance'),
      readCrmCollection(env.CRM_DB, 'payments'),
      readCrmCollection(env.CRM_DB, 'clients'),
    ]);

    const nameById = new Map<string, string>();
    for (const c of clients) {
      const d = c.data || {};
      const nm = String(d.name || d.fullName || '').trim();
      if (nm) {
        nameById.set(c.id, nm);
        if (d.memberId) nameById.set(String(d.memberId), nm);
      }
    }

    // Track distinct attendance days per member this month
    const memberVisitDays = new Map<string, Set<string>>();
    for (const row of attendance) {
      const a = row.data || {};
      const day = String(a.date || a.createdAt || '').slice(0, 10);
      if (!day.startsWith(monthKey)) continue;
      const mid = String(a.clientId || a.memberId || '').trim();
      if (!mid) continue;
      const set = memberVisitDays.get(mid) ?? new Set<string>();
      set.add(day);
      memberVisitDays.set(mid, set);
    }

    const candidates: Array<{
      dedupeKey: string;
      memberId: string;
      memberName: string;
      actionKey: string;
      points: number;
      note: string;
    }> = [];

    for (const [mid, days] of memberVisitDays.entries()) {
      const mName = nameById.get(mid) || mid;
      for (const day of days) {
        candidates.push({
          dedupeKey: `auto:${day}:${mid}:class_checkin`,
          memberId: mid,
          memberName: mName,
          actionKey: 'class_checkin',
          points: 5,
          note: `Auto check-in credit (${day})`,
        });
      }
      if (days.size >= 20) {
        candidates.push({
          dedupeKey: `auto:${monthKey}:${mid}:workouts_20`,
          memberId: mid,
          memberName: mName,
          actionKey: 'workouts_20',
          points: 50,
          note: `20-workout milestone (${monthKey})`,
        });
      }
    }

    for (const row of payments) {
      const p = row.data || {};
      const day = String(p.date || p.created_at || '').slice(0, 10);
      if (!day.startsWith(monthKey)) continue;
      const isRenewal =
        Boolean(p.isRenewal) || String(p.type || '').toLowerCase() === 'renew';
      if (!isRenewal) continue;
      const mid = String(p.clientId || p.memberId || '').trim();
      if (!mid) continue;
      candidates.push({
        dedupeKey: `auto:${monthKey}:${mid}:yearly_renewal:${row.id}`,
        memberId: mid,
        memberName: String(p.clientName || p.memberName || nameById.get(mid) || mid),
        actionKey: 'yearly_renewal',
        points: 100,
        note: `Auto renewal credit (${day})`,
      });
    }

    const existingKeysRes = await env.DB.prepare(
      'SELECT dedupe_key FROM loyalty_action_ledger WHERE dedupe_key IS NOT NULL'
    )
      .all<{ dedupe_key: string }>()
      .catch(() => ({ results: [] }));
    const existingKeys = new Set((existingKeysRes.results ?? []).map((r) => r.dedupe_key));

    const newCredits = candidates.filter((c) => !existingKeys.has(c.dedupeKey)).slice(0, 200);
    const deltaByMember = new Map<string, { name: string; delta: number }>();
    const now = nowIso();

    for (const c of newCredits) {
      const res = await env.DB.prepare(
        `INSERT OR IGNORE INTO loyalty_action_ledger
         (id, dedupe_key, member_id, member_name, action_key, points, note, awarded_by_id, awarded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(newId('loy'), c.dedupeKey, c.memberId, c.memberName, c.actionKey, c.points, c.note, user.id, now)
        .run();

      if ((res.meta?.changes ?? 0) > 0) {
        const cur = deltaByMember.get(c.memberId) ?? { name: c.memberName, delta: 0 };
        cur.delta += c.points;
        deltaByMember.set(c.memberId, cur);
      }
    }

    let walletsUpdated = 0;
    for (const [mid, info] of deltaByMember.entries()) {
      await upsertCrmPointsWallet(env.CRM_DB, mid, info.name, info.delta);
      walletsUpdated += 1;
    }

    await invalidateMasterDashboardCache(env);
    return jsonOk({
      ok: true,
      monthKey,
      creditsApplied: newCredits.length,
      walletsUpdated,
    });
  }

  if (path === '/api/executive-brief/latest' && request.method === 'GET') {
    const row = await env.DB.prepare(
      'SELECT * FROM executive_brief_logs ORDER BY created_at DESC LIMIT 1'
    )
      .first<Record<string, unknown>>()
      .catch(() => null);

    if (row) {
      return jsonOk({
        brief: {
          id: String(row.id),
          briefDate: String(row.brief_date),
          subject: String(row.subject),
          markdownText: String(row.markdown_text),
          htmlText: String(row.html_text),
          recipients: safeJsonParse<string[]>(String(row.recipients_json ?? '[]'), []),
          deliveryStatus: String(row.delivery_status),
          createdAt: String(row.created_at),
        },
      });
    }

    const generated = await generateAndStoreExecutiveBrief(env, false);
    return jsonOk({ brief: generated });
  }

  if (path === '/api/executive-brief/send' && request.method === 'POST') {
    if (user.roleLevel === 'staff') {
      throw new ApiError(403, 'Only executives or department managers can send an Executive Brief.');
    }
    const brief = await generateAndStoreExecutiveBrief(env, true);
    await logActivity(env, {
      entityType: 'executive_brief',
      entityId: brief.id,
      actor: user,
      action: 'sent',
      details: { subject: brief.subject, deliveryStatus: brief.deliveryStatus },
    });
    return jsonOk({ brief });
  }

  if (path === '/api/renewals/run-sweep' && request.method === 'POST') {
    if (user.roleLevel === 'staff') {
      throw new ApiError(403, 'Only executives or managers can trigger the Renewal Follow-Up Sweep.');
    }
    const sweep = await runRenewalFollowupSweep(env, user);
    await invalidateMasterDashboardCache(env);
    await logActivity(env, {
      entityType: 'renewal_sweep',
      entityId: getCairoDateParts().todayIso,
      actor: user,
      action: 'executed',
      details: { ...sweep },
    });
    return jsonOk({ sweep });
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

    await invalidateMasterDashboardCache(env);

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
      approvalRows,
      coordinationRows,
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
      env.DB.prepare(
        `SELECT id, entity_title, department, status, priority FROM approval_requests WHERE entity_title LIKE ? OR submission_note LIKE ? LIMIT 6`
      )
        .bind(like, like)
        .all<Record<string, unknown>>()
        .catch(() => ({ results: [] })),
      env.DB.prepare(
        `SELECT id, title, track, status, target_department FROM coordination_items WHERE title LIKE ? OR description LIKE ? LIMIT 6`
      )
        .bind(like, like)
        .all<Record<string, unknown>>()
        .catch(() => ({ results: [] })),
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

    for (const r of approvalRows.results ?? []) {
      results.push({
        kind: 'approval',
        id: String(r.id),
        title: String(r.entity_title),
        subtitle: `${String(r.status).toUpperCase()} • ${String(r.priority)} priority`,
        department: String(r.department) as UnifiedSearchResult['department'],
        badge: 'Approval',
      });
    }

    for (const r of coordinationRows.results ?? []) {
      results.push({
        kind: 'request',
        id: String(r.id),
        title: String(r.title),
        subtitle: `${String(r.track)} • ${String(r.status)}`,
        department: String(r.target_department) as UnifiedSearchResult['department'],
        badge: 'Request',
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
