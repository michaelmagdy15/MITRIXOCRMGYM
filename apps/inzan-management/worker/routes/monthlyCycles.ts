import { getCairoDateParts } from '../../shared/monthlyBully';
import { loadAllStaff } from '../db';
import { ApiError, jsonOk, nowIso, parseJsonBody, type RequestContext } from '../env';
import { ensureMonthlyCycleRows, logActivity, runMonthlyBullySweep } from '../notifications';

export async function handleMonthlyCycleRoutes(
  request: Request,
  path: string,
  ctx: RequestContext
): Promise<Response | null> {
  if (path === '/api/monthly-cycles' && request.method === 'GET') {
    const url = new URL(request.url);
    const cycleMonth = url.searchParams.get('cycleMonth') || getCairoDateParts().cycleMonth;

    const [{ byId: staffById }, rows] = await Promise.all([
      loadAllStaff(ctx.env),
      ensureMonthlyCycleRows(ctx.env, cycleMonth),
    ]);

    const items = rows.map((r) => {
      const head = staffById.get(r.head_staff_id);
      return {
        id: r.id,
        cycleMonth: r.cycle_month,
        department: r.department,
        headStaffId: r.head_staff_id,
        headName: head?.fullName || 'Department Head',
        headEmail: head?.email || '',
        planDocUrl: r.plan_doc_url,
        reportDocUrl: r.report_doc_url,
        planSubmittedAt: r.plan_submitted_at,
        reportSubmittedAt: r.report_submitted_at,
        bullyPingsSent: r.bully_pings_sent,
        lastBullyPingAt: r.last_bully_ping_at,
      };
    });

    return jsonOk({ cycleMonth, items });
  }

  if (path === '/api/monthly-cycles/submit' && request.method === 'POST') {
    const body = await parseJsonBody<{
      cycleMonth?: string;
      department: string;
      kind: 'plan' | 'report' | 'both';
      docUrl?: string;
    }>(request);

    if (!body.department || !body.kind) {
      throw new ApiError(400, 'department and kind (plan | report | both) are required.');
    }

    const cycleMonth = body.cycleMonth || getCairoDateParts().cycleMonth;
    const rows = await ensureMonthlyCycleRows(ctx.env, cycleMonth);
    const row = rows.find((r) => r.department === body.department);
    if (!row) {
      throw new ApiError(404, `Monthly submission row not found for ${body.department}.`);
    }

    const now = nowIso();
    const docUrl = (body.docUrl || '').trim();
    const planAt = body.kind === 'plan' || body.kind === 'both' ? now : row.plan_submitted_at;
    const reportAt = body.kind === 'report' || body.kind === 'both' ? now : row.report_submitted_at;
    const planUrl = body.kind === 'plan' || body.kind === 'both' ? docUrl || row.plan_doc_url : row.plan_doc_url;
    const reportUrl =
      body.kind === 'report' || body.kind === 'both' ? docUrl || row.report_doc_url : row.report_doc_url;

    await ctx.env.DB.prepare(
      `UPDATE monthly_submissions
       SET plan_doc_url = ?, report_doc_url = ?, plan_submitted_at = ?, report_submitted_at = ?, updated_at = ?
       WHERE id = ?`
    )
      .bind(planUrl, reportUrl, planAt, reportAt, now, row.id)
      .run();

    await logActivity(ctx.env, {
      entityType: 'monthly_submission',
      entityId: row.id,
      actor: ctx.user,
      action: 'monthly_submission_updated',
      details: { cycleMonth, department: body.department, kind: body.kind, docUrl },
    });

    return jsonOk({ ok: true, cycleMonth, department: body.department, planSubmittedAt: planAt, reportSubmittedAt: reportAt });
  }

  if (path === '/api/monthly-cycles/trigger-bully' && request.method === 'POST') {
    if (ctx.user.roleLevel !== 'executive' && ctx.user.roleLevel !== 'manager') {
      throw new ApiError(403, 'Only executives and managers can trigger manual reminder sweeps.');
    }
    const body = await parseJsonBody<{ force?: boolean }>(request).catch(() => ({ force: false }));
    const result = await runMonthlyBullySweep(ctx.env, { force: Boolean(body.force) });
    return jsonOk(result);
  }

  return null;
}
