import type { InzanDepartment } from '../shared/inzanOrg';
import type { ExecutiveBriefRecord, MasterDashboardPayload } from '../shared/types';
import { canUserAccessDriveItem, computeMonthlyPlanCompliance } from '../shared/driveVault';
import { getCairoDateParts } from '../shared/masterAnalytics';
import { computeMasterCrmMetrics } from '../shared/masterAnalytics';
import { loadAllStaff } from './db';
import { newId, nowIso, type Env } from './env';
import { sendEmailFreeTier } from './email';

export function buildExecutiveBrief(
  payload: MasterDashboardPayload,
  planCompliance: Array<{
    department: InzanDepartment;
    updatedThisMonth: boolean;
    planFileName: string | null;
  }>
): { subject: string; markdownText: string; htmlText: string } {
  const { financials, memberships, checkIns, lockers, workflows, targets, loyalty, billingIntegrity, retentionRadar } = payload;
  const revPct =
    targets.totalRevenueTarget > 0
      ? Math.round((financials.totalMtdRevenue / targets.totalRevenueTarget) * 100)
      : 0;
  const pendingPlans = planCompliance.filter((p) => !p.updatedThisMonth).map((p) => p.department);

  const subject = `[INZAN Morning Brief · ${payload.todayIso}] MTD ${Math.round(financials.totalMtdRevenue).toLocaleString()} EGP (${revPct}% Goal)`;

  const markdownLines = [
    `*INZAN ATHLETICS — EXECUTIVE MORNING BRIEF (${payload.todayIso})*`,
    ``,
    `*Revenue Pulse (${payload.monthKey} · ${payload.monthElapsedPct}% month elapsed)*`,
    `• Total MTD Revenue: *${Math.round(financials.totalMtdRevenue).toLocaleString()} EGP* (${revPct}% of ${targets.totalRevenueTarget.toLocaleString()} EGP goal · ${financials.momDeltaPct >= 0 ? '+' : ''}${financials.momDeltaPct}% MoM)`,
    `• Sales MTD: ${Math.round(financials.salesMtdRevenue).toLocaleString()} EGP (${financials.salesMtdCount} txns)`,
    `• Fitness MTD: ${Math.round(financials.fitnessMtdRevenue).toLocaleString()} EGP (${financials.fitnessMtdCount} txns)`,
    ``,
    `*Membership & Attendance*`,
    `• Active Members: ${memberships.activeMembers.toLocaleString()} (${memberships.expiringIn7Days} expiring within 7 days)`,
    `• Acquisitions: ${memberships.acquisitionsCount} | Renewals: ${memberships.renewalsCount} | Churn Est: ${memberships.churnRatePct}%`,
    `• Check-ins: ${checkIns.dailyCount} today (Peak: ${checkIns.peakHourLabel}) | ${checkIns.monthlyCount.toLocaleString()} MTD`,
    `• Retention & PT Radar: Attendance-Drop (50%+ / 3w): ${retentionRadar.attendanceDropCount} · Win-Back (30–90d): ${retentionRadar.winBackCount} · Stalled PT Packages: ${retentionRadar.ptAlertsCount} (${retentionRadar.ptUnusedSessionsAtRisk} sessions at risk)`,
    ``,
    `*Operations & Risk*`,
    `• Lockers: ${lockers.assigned}/${lockers.total} assigned | ${lockers.issuesCount} hardware/fault issues`,
    `• Shift Checklists Today: ${workflows.todayChecklistCompletionPct}% (${workflows.todayChecklistCompletedCount}/${workflows.todayChecklistTotalCount})`,
    `• Open Incidents: ${workflows.openIncidentsCount} (${workflows.criticalIncidentsCount} high/critical)`,
    `• Open Cases: ${workflows.openCasesTotal} (${workflows.casesByType.complaints} complaints, ${workflows.casesByType.concerns} concerns, ${workflows.casesByType.refunds} refunds)`,
    `• Billing & Discount Integrity: ${billingIntegrity.totalFlagged} flagged anomal${billingIntegrity.totalFlagged === 1 ? 'y' : 'ies'} (${billingIntegrity.totalAtRiskEgp.toLocaleString()} EGP at risk)`,
    `• Pending Approvals: ${workflows.pendingApprovalsCount} | Overdue Tasks: ${workflows.overdueTasksCount}`,
    ``,
    `*Loyalty & Drive Alignment*`,
    `• Loyalty Tiers: ${loyalty.tiers.resident} Resident · ${loyalty.tiers.resilient} Resilient · ${loyalty.tiers.regular} Regular`,
    pendingPlans.length > 0
      ? `• Pending Monthly Drive Plans: ${pendingPlans.join(', ')}`
      : `• Monthly Drive Plans: All departments updated for ${payload.monthKey}`,
  ];

  const markdownText = markdownLines.join('\n');

  const htmlText = `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#09090b;color:#f4f4f5;padding:24px;border-radius:12px;border:1px solid #1e1e24;max-width:680px;">
      <div style="font-size:11px;letter-spacing:0.18em;text-transform:uppercase;color:#d4a95b;margin-bottom:6px;">[ INZAN MORNING EXECUTIVE BRIEF ]</div>
      <h2 style="margin:0 0 12px;font-size:20px;color:#ffffff;">${payload.todayIso} · ${payload.monthKey} (${payload.monthElapsedPct}% Pace)</h2>
      <div style="background:#101014;border:1px solid #1e1e24;border-radius:10px;padding:16px;margin-bottom:14px;">
        <div style="font-size:12px;color:#9ca3af;">Total MTD Revenue</div>
        <div style="font-size:26px;font-weight:700;color:#d4a95b;margin:4px 0;">${Math.round(financials.totalMtdRevenue).toLocaleString()} EGP</div>
        <div style="font-size:12px;color:#d4d4d8;">${revPct}% of ${targets.totalRevenueTarget.toLocaleString()} EGP target · Sales ${Math.round(financials.salesMtdRevenue).toLocaleString()} EGP · Fitness ${Math.round(financials.fitnessMtdRevenue).toLocaleString()} EGP</div>
      </div>
      <table style="width:100%;border-collapse:collapse;font-size:13px;color:#e4e4e7;">
        <tr><td style="padding:6px 0;color:#9ca3af;">Active Members</td><td style="text-align:right;font-weight:600;">${memberships.activeMembers.toLocaleString()} (${memberships.expiringIn7Days} exp 7d)</td></tr>
        <tr><td style="padding:6px 0;color:#9ca3af;">Acquisitions / Renewals</td><td style="text-align:right;font-weight:600;">${memberships.acquisitionsCount} / ${memberships.renewalsCount}</td></tr>
        <tr><td style="padding:6px 0;color:#9ca3af;">Check-ins (Today / MTD)</td><td style="text-align:right;font-weight:600;">${checkIns.dailyCount} (${checkIns.peakHourLabel}) / ${checkIns.monthlyCount.toLocaleString()}</td></tr>
        <tr><td style="padding:6px 0;color:#9ca3af;">Retention &amp; PT Radar</td><td style="text-align:right;font-weight:600;">${retentionRadar.attendanceDropCount} drop · ${retentionRadar.winBackCount} win-back · ${retentionRadar.ptAlertsCount} PT (${retentionRadar.ptUnusedSessionsAtRisk} sess)</td></tr>
        <tr><td style="padding:6px 0;color:#9ca3af;">Lockers Issues</td><td style="text-align:right;font-weight:600;">${lockers.issuesCount} flagged (${lockers.occupancyPct}% occupied)</td></tr>
        <tr><td style="padding:6px 0;color:#9ca3af;">Checklist Readiness</td><td style="text-align:right;font-weight:600;">${workflows.todayChecklistCompletionPct}%</td></tr>
        <tr><td style="padding:6px 0;color:#9ca3af;">Open Cases &amp; Incidents</td><td style="text-align:right;font-weight:600;">${workflows.openCasesTotal} cases · ${workflows.openIncidentsCount} incidents</td></tr>
        <tr><td style="padding:6px 0;color:#9ca3af;">Billing &amp; Discount Integrity</td><td style="text-align:right;font-weight:600;">${billingIntegrity.totalFlagged} flagged (${billingIntegrity.totalAtRiskEgp.toLocaleString()} EGP)</td></tr>
        <tr><td style="padding:6px 0;color:#9ca3af;">Pending Approvals</td><td style="text-align:right;font-weight:600;">${workflows.pendingApprovalsCount}</td></tr>
      </table>
      <div style="margin-top:14px;padding-top:12px;border-top:1px solid #1e1e24;font-size:12px;color:#9ca3af;">
        ${
          pendingPlans.length > 0
            ? `Pending Monthly Drive Plans: <strong style="color:#f4f4f5;">${pendingPlans.join(', ')}</strong>`
            : `Monthly Drive Plans: <strong style="color:#34d399;">All departments current</strong>`
        }
      </div>
    </div>
  `.trim();

  return { subject, markdownText, htmlText };
}

async function readCrmCol(crmDb: D1Database | undefined, colPath: string) {
  if (!crmDb) return [];
  const res = await crmDb
    .prepare('SELECT doc_id, data FROM fs_docs WHERE col_path = ?')
    .bind(colPath)
    .all<{ doc_id: string; data: string }>()
    .catch(() => ({ results: [] }));
  return (res.results ?? []).flatMap((r) => {
    try {
      return [{ id: r.doc_id, data: JSON.parse(r.data) as Record<string, unknown> }];
    } catch {
      return [];
    }
  });
}

export async function generateAndStoreExecutiveBrief(
  env: Env,
  sendEmail: boolean
): Promise<ExecutiveBriefRecord> {
  const cairo = getCairoDateParts();
  const monthKey = cairo.monthKey;

  const [
    { list: staffList },
    payments,
    clients,
    attendance,
    classSchedules,
    coaches,
    lockers,
    pointsWallets,
    targetRow,
    casesRes,
    incidentsRes,
    templatesCountRow,
    runsRes,
    approvalsCountRow,
    tasksCountRow,
    driveRows,
  ] = await Promise.all([
    loadAllStaff(env),
    readCrmCol(env.CRM_DB, 'payments'),
    readCrmCol(env.CRM_DB, 'clients'),
    readCrmCol(env.CRM_DB, 'attendance'),
    readCrmCol(env.CRM_DB, 'classSchedules'),
    readCrmCol(env.CRM_DB, 'coaches'),
    readCrmCol(env.CRM_DB, 'lockers'),
    readCrmCol(env.CRM_DB, 'pointsWallets'),
    env.DB.prepare('SELECT * FROM monthly_targets WHERE month_key = ?')
      .bind(monthKey)
      .first<Record<string, unknown>>()
      .catch(() => null),
    env.DB.prepare('SELECT case_type, status, member_name, member_id, amount_egp FROM open_cases').all<Record<string, unknown>>().catch(() => ({ results: [] })),
    env.DB.prepare('SELECT severity, status FROM incident_logs').all<Record<string, unknown>>().catch(() => ({ results: [] })),
    env.DB.prepare('SELECT COUNT(*) AS cnt FROM checklist_templates WHERE active = 1').first<{ cnt: number }>().catch(() => ({ cnt: 0 })),
    env.DB.prepare('SELECT completion_pct FROM checklist_runs WHERE run_date = ?').bind(cairo.todayIso).all<Record<string, unknown>>().catch(() => ({ results: [] })),
    env.DB.prepare("SELECT COUNT(*) AS cnt FROM approval_requests WHERE status = 'pending'").first<{ cnt: number }>().catch(() => ({ cnt: 0 })),
    env.DB.prepare("SELECT status, deadline_at FROM tasks WHERE status != 'completed'").all<Record<string, unknown>>().catch(() => ({ results: [] })),
    env.DB.prepare('SELECT * FROM drive_sync_items').all<Record<string, unknown>>().catch(() => ({ results: [] })),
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

  const openCases = (casesRes.results ?? []).filter(
    (c) => String(c.status) !== 'resolved' && String(c.status) !== 'closed'
  );
  const openIncidents = (incidentsRes.results ?? []).filter(
    (i) => String(i.status) !== 'resolved' && String(i.status) !== 'closed'
  );
  const totalChecklists = Math.max(Number(templatesCountRow?.cnt ?? 0), 6);
  const runs = runsRes.results ?? [];
  const todayChecklistCompletionPct =
    totalChecklists > 0
      ? Math.round(runs.reduce((s, r) => s + Number(r.completion_pct ?? 0), 0) / totalChecklists)
      : 0;
  const nowMs = Date.now();
  const overdueTasksCount = (tasksCountRow.results ?? []).filter(
    (t) => t.deadline_at && Date.parse(String(t.deadline_at)) < nowMs
  ).length;

  const syntheticPayload: MasterDashboardPayload = {
    monthKey,
    todayIso: cairo.todayIso,
    monthElapsedPct: cairo.monthElapsedPct,
    crmConnected: Boolean(env.CRM_DB),
    historicalTrends: crmMetrics.historicalTrends,
    targets: {
      monthKey,
      totalRevenueTarget: Number(targetRow?.total_revenue_target ?? 1500000),
      salesRevenueTarget: Number(targetRow?.sales_revenue_target ?? 950000),
      fitnessRevenueTarget: Number(targetRow?.fitness_revenue_target ?? 550000),
      acquisitionsTarget: Number(targetRow?.acquisitions_target ?? 60),
      renewalsTarget: Number(targetRow?.renewals_target ?? 90),
      activeMembersTarget: Number(targetRow?.active_members_target ?? 1200),
      monthlyCheckinsTarget: Number(targetRow?.monthly_checkins_target ?? 14000),
      dailyCheckinsTarget: Number(targetRow?.daily_checkins_target ?? 500),
    },
    financials: crmMetrics.financials,
    memberships: crmMetrics.memberships,
    fitnessPerformance: crmMetrics.fitnessPerformance,
    leaderboards: crmMetrics.leaderboards,
    checkIns: crmMetrics.checkIns,
    lockers: crmMetrics.lockers,
    loyalty: crmMetrics.loyalty,
    billingIntegrity: crmMetrics.billingIntegrity,
    retentionRadar: crmMetrics.retentionRadar,
    workflows: {
      weeklyPlansCount: 0,
      weeklyPlanAvgProgressPct: 0,
      openTasksCount: (tasksCountRow.results ?? []).length,
      q1TasksCount: 0,
      overdueTasksCount,
      openRequestsCount: 0,
      pendingApprovalsCount: Number(approvalsCountRow?.cnt ?? 0),
      openCasesTotal: openCases.length,
      casesByType: {
        complaints: openCases.filter((c) => c.case_type === 'complaint').length,
        concerns: openCases.filter((c) => c.case_type === 'concern').length,
        refunds: openCases.filter((c) => c.case_type === 'refund').length,
      },
      avgCaseResolutionHours: 0,
      openIncidentsCount: openIncidents.length,
      criticalIncidentsCount: openIncidents.filter(
        (i) => i.severity === 'high' || i.severity === 'critical'
      ).length,
      latestIncidents: [],
      latestCases: [],
      todayChecklistCompletionPct,
      todayChecklistCompletedCount: runs.filter((r) => Number(r.completion_pct ?? 0) === 100).length,
      todayChecklistTotalCount: totalChecklists,
    },
    driveStatus: {
      rootFolderId: env.DRIVE_ROOT_FOLDER_ID || '1Iz02lM9nf0-Ir8Q5dDXmEdcNHxBPrLPj',
      mode: 'live',
      lastSyncedAt: null,
      itemCount: (driveRows.results ?? []).length,
      lastError: null,
      serviceAccountConfigured: Boolean(env.GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON?.trim()),
    },
  };

  const execActor = staffList.find((s) => s.active && s.roleLevel === 'executive');
  const driveItems = (driveRows.results ?? [])
    .map((r) => ({
      googleFileId: String(r.google_file_id),
      name: String(r.name),
      mimeType: String(r.mime_type),
      department: String(r.department) as InzanDepartment,
      pillar: String(r.pillar),
      subfolderPath: String(r.subfolder_path ?? ''),
      webViewLink: String(r.web_view_link),
      embedUrl: r.embed_url ? String(r.embed_url) : null,
      sizeBytes: Number(r.size_bytes ?? 0),
      modifiedTime: String(r.modified_time),
      ownerEmail: r.owner_email ? String(r.owner_email) : null,
      sensitivity: String(r.sensitivity) as 'public_staff' | 'department' | 'executive_only',
      pinned: Number(r.pinned ?? 0) === 1,
      syncedAt: String(r.synced_at),
    }))
    .filter((it) => (execActor ? canUserAccessDriveItem(execActor, it) : true));

  const compliance = computeMonthlyPlanCompliance(driveItems, monthKey);
  const { subject, markdownText, htmlText } = buildExecutiveBrief(syntheticPayload, compliance);

  const execEmails = staffList
    .filter((s) => s.active && s.roleLevel === 'executive' && s.email)
    .map((s) => s.email);

  let deliveryStatus = 'generated';
  if (sendEmail && execEmails.length > 0) {
    let anySent = false;
    for (const email of execEmails) {
      const res = await sendEmailFreeTier(env, {
        to: email,
        subject,
        html: htmlText,
        text: markdownText,
      });
      if (res.status === 'sent') anySent = true;
    }
    deliveryStatus = anySent ? 'sent' : 'skipped_no_email_provider';
  }

  const id = newId('brief');
  const now = nowIso();
  await env.DB.prepare(
    `INSERT INTO executive_brief_logs (id, brief_date, subject, markdown_text, html_text, recipients_json, delivery_status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(id, cairo.todayIso, subject, markdownText, htmlText, JSON.stringify(execEmails), deliveryStatus, now)
    .run();

  return {
    id,
    briefDate: cairo.todayIso,
    subject,
    markdownText,
    htmlText,
    recipients: execEmails,
    deliveryStatus,
    createdAt: now,
  };
}
