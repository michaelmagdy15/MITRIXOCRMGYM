import {
  evaluateApprovalEscalations,
  evaluateTaskEscalations,
} from '../shared/escalationRules';
import { INZAN_DEPARTMENTS } from '../shared/inzanOrg';
import { getCairoDateParts, shouldSendMonthlyBullyPing } from '../shared/monthlyBully';
import type {
  NotificationSeverity,
  NotificationType,
  StaffMember,
} from '../shared/types';
import {
  loadAllStaff,
  loadWorkspaceSettings,
  mapApprovalRow,
  mapTaskRow,
} from './db';
import { sendEmailFreeTier } from './email';
import { newId, nowIso, type Env } from './env';

export interface CreateNotificationInput {
  recipientId: string;
  recipientEmail?: string;
  recipientName?: string;
  actorId: string | null;
  type: NotificationType;
  severity: NotificationSeverity;
  title: string;
  message: string;
  entityType?: string | null;
  entityId?: string | null;
  actionUrl?: string | null;
  sendEmailIfConfigured?: boolean;
}

export async function logActivity(
  env: Env,
  input: {
    entityType: string;
    entityId: string;
    actor: Pick<StaffMember, 'id' | 'fullName'> | null;
    action: string;
    details?: Record<string, unknown>;
  }
): Promise<void> {
  try {
    await env.DB.prepare(
      `INSERT INTO activity_logs (id, entity_type, entity_id, actor_id, actor_name, action, details_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        newId('act'),
        input.entityType,
        input.entityId,
        input.actor?.id ?? null,
        input.actor?.fullName ?? 'System Automation',
        input.action,
        JSON.stringify(input.details ?? {}),
        nowIso()
      )
      .run();
  } catch (err) {
    console.error('[Audit] Failed to log activity', err);
  }
}

export async function notifyAndMaybeEmail(
  env: Env,
  input: CreateNotificationInput
): Promise<string> {
  const id = newId('notif');
  const createdAt = nowIso();
  let emailStatus: 'pending' | 'sent' | 'skipped' | 'failed' = 'skipped';

  let targetEmail = input.recipientEmail;
  if (!targetEmail && input.sendEmailIfConfigured !== false && (input.severity === 'critical' || input.severity === 'high')) {
    const row = await env.DB.prepare('SELECT email FROM staff_members WHERE id = ? LIMIT 1')
      .bind(input.recipientId)
      .first<{ email: string }>();
    targetEmail = row?.email;
  }

  if (
    targetEmail &&
    input.sendEmailIfConfigured !== false &&
    (input.severity === 'critical' || input.severity === 'high')
  ) {
    const appUrl = env.APP_BASE_URL || 'https://ops.inzanathletics.com';
    const result = await sendEmailFreeTier(env, {
      to: targetEmail,
      subject: `[INZAN Management OS] ${input.title}`,
      text: `${input.title}\n\n${input.message}\n\nOpen workspace: ${appUrl}`,
      html: `
        <div style="font-family:system-ui,-apple-system,sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e4e4e7;border-radius:12px;">
          <p style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#71717a;margin:0 0 8px;">INZAN Athletics · Management OS</p>
          <h2 style="margin:0 0 12px;font-size:18px;color:#18181b;">${escapeHtml(input.title)}</h2>
          <p style="margin:0 0 20px;font-size:14px;line-height:1.5;color:#3f3f46;">${escapeHtml(input.message)}</p>
          <a href="${escapeHtml(appUrl)}" style="display:inline-block;padding:10px 16px;background:#18181b;color:#ffffff;text-decoration:none;border-radius:8px;font-size:13px;font-weight:600;">Open Management OS</a>
        </div>
      `,
    });
    emailStatus = result.status;
  }

  await env.DB.prepare(
    `INSERT INTO notifications
     (id, recipient_id, actor_id, type, severity, title, message, entity_type, entity_id, action_url, is_read, email_status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
  )
    .bind(
      id,
      input.recipientId,
      input.actorId,
      input.type,
      input.severity,
      input.title,
      input.message,
      input.entityType ?? null,
      input.entityId ?? null,
      input.actionUrl ?? null,
      emailStatus,
      createdAt
    )
    .run();

  return id;
}

export async function runEscalationSweep(env: Env): Promise<{
  taskEscalations: number;
  approvalEscalations: number;
  checkedAt: string;
}> {
  const [{ list: staffList, byId: staffById }, settings, taskRows, approvalRows] = await Promise.all([
    loadAllStaff(env),
    loadWorkspaceSettings(env),
    env.DB.prepare("SELECT * FROM tasks WHERE status != 'completed' AND deadline_at IS NOT NULL").all<
      Record<string, unknown>
    >(),
    env.DB.prepare("SELECT * FROM approval_requests WHERE status = 'pending' AND escalated_at IS NULL").all<
      Record<string, unknown>
    >(),
  ]);

  const tasks = (taskRows.results ?? []).map((r) => mapTaskRow(r, staffById));
  const approvals = (approvalRows.results ?? []).map((r) => mapApprovalRow(r, staffById));
  const now = new Date();
  const checkedAt = now.toISOString();

  const taskEvents = evaluateTaskEscalations(tasks, staffList, now, {
    q1Hours: settings.escalationQ1Hours,
    q2Hours: settings.escalationQ2Hours,
  });

  for (const evt of taskEvents) {
    await env.DB.prepare(
      'UPDATE tasks SET escalated_level = ?, last_escalated_at = ?, updated_at = ? WHERE id = ?'
    )
      .bind(evt.newEscalationLevel, checkedAt, checkedAt, evt.taskId)
      .run();

    await notifyAndMaybeEmail(env, {
      recipientId: evt.recipient.id,
      recipientEmail: evt.recipient.email,
      recipientName: evt.recipient.fullName,
      actorId: null,
      type: 'escalation',
      severity: 'critical',
      title: `Escalation L${evt.newEscalationLevel}: ${evt.quadrant} Task Overdue (${evt.hoursOverdue}h)`,
      message: `${evt.ownerName}'s ${evt.quadrant} task "${evt.taskTitle}" is ${evt.hoursOverdue}h past deadline and was escalated along the reporting chain.`,
      entityType: 'task',
      entityId: evt.taskId,
      actionUrl: 'tasks',
    });

    await logActivity(env, {
      entityType: 'task',
      entityId: evt.taskId,
      actor: null,
      action: 'task_escalated',
      details: {
        level: evt.newEscalationLevel,
        recipientId: evt.recipient.id,
        recipientName: evt.recipient.fullName,
        hoursOverdue: evt.hoursOverdue,
      },
    });
  }

  const approvalEvents = evaluateApprovalEscalations(
    approvals,
    staffList,
    now,
    settings.approvalSlaHours
  );

  for (const evt of approvalEvents) {
    await env.DB.prepare('UPDATE approval_requests SET escalated_at = ? WHERE id = ?')
      .bind(checkedAt, evt.approvalId)
      .run();

    await notifyAndMaybeEmail(env, {
      recipientId: evt.recipient.id,
      recipientEmail: evt.recipient.email,
      recipientName: evt.recipient.fullName,
      actorId: null,
      type: 'escalation',
      severity: 'critical',
      title: `Approval SLA Breached: ${evt.entityTitle}`,
      message: `Approval assigned to ${evt.approverName} is ${evt.hoursOverSla}h past its SLA target.`,
      entityType: evt.entityType,
      entityId: evt.entityId,
      actionUrl: 'approvals',
    });

    await logActivity(env, {
      entityType: 'approval_request',
      entityId: evt.approvalId,
      actor: null,
      action: 'approval_escalated',
      details: {
        recipientId: evt.recipient.id,
        recipientName: evt.recipient.fullName,
        hoursOverSla: evt.hoursOverSla,
      },
    });
  }

  return {
    taskEscalations: taskEvents.length,
    approvalEscalations: approvalEvents.length,
    checkedAt,
  };
}

export async function runDailyDigestSweep(env: Env): Promise<{
  sentCount: number;
  skippedCount: number;
}> {
  const { list: staffList } = await loadAllStaff(env);
  const [openTasksRes, pendingApprovalsRes] = await Promise.all([
    env.DB.prepare("SELECT id, title, quadrant, owner_id, deadline_at FROM tasks WHERE status != 'completed'").all<{
      id: string;
      title: string;
      quadrant: string;
      owner_id: string;
      deadline_at: string | null;
    }>(),
    env.DB.prepare("SELECT id, entity_title, approver_id FROM approval_requests WHERE status = 'pending'").all<{
      id: string;
      entity_title: string;
      approver_id: string;
    }>(),
  ]);

  const tasks = openTasksRes.results ?? [];
  const approvals = pendingApprovalsRes.results ?? [];
  let sentCount = 0;
  let skippedCount = 0;

  for (const staff of staffList.filter((s) => s.active)) {
    const myQ1 = tasks.filter((t) => t.owner_id === staff.id && t.quadrant === 'Q1');
    const myApprovals = approvals.filter((a) => a.approver_id === staff.id);
    if (myQ1.length === 0 && myApprovals.length === 0) continue;

    const lines = [
      `Daily Action Brief for ${staff.fullName} (${staff.jobTitle})`,
      `• Q1 Do First Tasks: ${myQ1.length}`,
      `• Pending Approvals Waiting on You: ${myApprovals.length}`,
      ...myQ1.slice(0, 5).map((t) => `  - [Q1] ${t.title}`),
      ...myApprovals.slice(0, 5).map((a) => `  - [Approval] ${a.entity_title}`),
    ];

    const res = await sendEmailFreeTier(env, {
      to: staff.email,
      subject: `INZAN Daily Brief: ${myQ1.length} Q1 urgent · ${myApprovals.length} approvals`,
      text: lines.join('\n'),
      html: `<pre style="font-family:system-ui,sans-serif;font-size:14px;line-height:1.5;">${escapeHtml(lines.join('\n'))}</pre>`,
    });

    if (res.status === 'sent') sentCount += 1;
    else skippedCount += 1;
  }

  return { sentCount, skippedCount };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface MonthlySubmissionRow {
  id: string;
  cycle_month: string;
  department: string;
  head_staff_id: string;
  plan_doc_url: string;
  report_doc_url: string;
  plan_submitted_at: string | null;
  report_submitted_at: string | null;
  bully_pings_sent: number;
  last_bully_ping_at: string | null;
  created_at: string;
  updated_at: string;
}

export async function ensureMonthlyCycleRows(env: Env, cycleMonth: string): Promise<MonthlySubmissionRow[]> {
  const { list: staffList } = await loadAllStaff(env);
  const activeStaff = staffList.filter((s) => s.active);
  const fallbackExec =
    activeStaff.find((s) => s.roleLevel === 'executive') ?? activeStaff[0];

  const existing = await env.DB.prepare(
    'SELECT * FROM monthly_submissions WHERE cycle_month = ? ORDER BY department ASC'
  )
    .bind(cycleMonth)
    .all<MonthlySubmissionRow>();

  const rowsByDept = new Map<string, MonthlySubmissionRow>();
  for (const r of existing.results ?? []) {
    rowsByDept.set(r.department, r);
  }

  const now = nowIso();
  for (const dept of INZAN_DEPARTMENTS) {
    if (rowsByDept.has(dept)) continue;
    const deptHead =
      activeStaff.find((s) => s.department === dept && s.roleLevel === 'manager') ??
      activeStaff.find((s) => s.department === dept && s.roleLevel === 'executive') ??
      activeStaff.find((s) => s.department === dept) ??
      fallbackExec;
    if (!deptHead) continue;

    const row: MonthlySubmissionRow = {
      id: newId('mcyc'),
      cycle_month: cycleMonth,
      department: dept,
      head_staff_id: deptHead.id,
      plan_doc_url: '',
      report_doc_url: '',
      plan_submitted_at: null,
      report_submitted_at: null,
      bully_pings_sent: 0,
      last_bully_ping_at: null,
      created_at: now,
      updated_at: now,
    };

    await env.DB.prepare(
      `INSERT OR IGNORE INTO monthly_submissions
       (id, cycle_month, department, head_staff_id, plan_doc_url, report_doc_url, plan_submitted_at, report_submitted_at, bully_pings_sent, last_bully_ping_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, '', '', NULL, NULL, 0, NULL, ?, ?)`
    )
      .bind(row.id, row.cycle_month, row.department, row.head_staff_id, now, now)
      .run();

    rowsByDept.set(dept, row);
  }

  const refreshed = await env.DB.prepare(
    'SELECT * FROM monthly_submissions WHERE cycle_month = ? ORDER BY department ASC'
  )
    .bind(cycleMonth)
    .all<MonthlySubmissionRow>();

  return refreshed.results ?? [];
}

/**
 * 1st-of-month Monthly Plan & Report "Bully" Engine:
 * Pings every department head with missing Plan/Report every 3 hours until submitted.
 */
export async function runMonthlyBullySweep(
  env: Env,
  options?: { force?: boolean }
): Promise<{ cycleMonth: string; pingsSent: number; checkedAt: string }> {
  const now = new Date();
  const checkedAt = now.toISOString();
  const { cycleMonth } = getCairoDateParts(now);

  try {
    const [{ byId: staffById }, rows] = await Promise.all([
      loadAllStaff(env),
      ensureMonthlyCycleRows(env, cycleMonth),
    ]);

    let pingsSent = 0;
    for (const row of rows) {
      if (row.department === 'Executive' && row.plan_submitted_at && row.report_submitted_at) {
        continue;
      }

      const evalRes = shouldSendMonthlyBullyPing({
        cycleMonth,
        now,
        planSubmittedAt: row.plan_submitted_at,
        reportSubmittedAt: row.report_submitted_at,
        lastBullyPingAt: options?.force ? null : row.last_bully_ping_at,
      });

      if (!evalRes.shouldPing) continue;

      const head = staffById.get(row.head_staff_id);
      if (!head || !head.active) continue;

      await env.DB.prepare(
        `UPDATE monthly_submissions
         SET bully_pings_sent = bully_pings_sent + 1, last_bully_ping_at = ?, updated_at = ?
         WHERE id = ?`
      )
        .bind(checkedAt, checkedAt, row.id)
        .run();

      await notifyAndMaybeEmail(env, {
        recipientId: head.id,
        recipientEmail: head.email,
        recipientName: head.fullName,
        actorId: null,
        type: 'monthly_bully_reminder' as NotificationType,
        severity: 'high',
        title: `[${cycleMonth}] ${row.department}: Submit Monthly Plan & Report`,
        message: `Missing: ${evalRes.missingItems.join(' & ')}. Automated 3-hour reminder #${row.bully_pings_sent + 1} until submitted for CEO review.`,
        entityType: 'monthly_submission',
        entityId: row.id,
        actionUrl: 'docs',
      });

      await logActivity(env, {
        entityType: 'monthly_submission',
        entityId: row.id,
        actor: null,
        action: 'monthly_bully_ping_sent',
        details: {
          cycleMonth,
          department: row.department,
          missingItems: evalRes.missingItems,
          pingCount: row.bully_pings_sent + 1,
        },
      });

      pingsSent += 1;
    }

    return { cycleMonth, pingsSent, checkedAt };
  } catch (err) {
    console.warn('[MonthlyBully] Sweep skipped (migration pending or table missing):', err);
    return { cycleMonth, pingsSent: 0, checkedAt };
  }
}
