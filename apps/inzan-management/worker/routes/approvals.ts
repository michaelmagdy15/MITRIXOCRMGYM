import type { ApprovalDecisionStatus } from '../../shared/types';
import { loadAllStaff, mapApprovalRow, mapDocumentRow } from '../db';
import { ApiError, jsonOk, nowIso, parseJsonBody, safeJsonParse, type RequestContext } from '../env';
import { logActivity, notifyAndMaybeEmail } from '../notifications';
import { invalidateMasterDashboardCache } from './masterDashboard';

export async function handleApprovalRoutes(
  request: Request,
  path: string,
  ctx: RequestContext
): Promise<Response | null> {
  const { env, user } = ctx;
  const url = new URL(request.url);

  if (path === '/api/approvals' && request.method === 'GET') {
    const scope = url.searchParams.get('scope') || 'all';
    const status = url.searchParams.get('status') || 'all';
    const [{ byId: staffById }, docsRes] = await Promise.all([
      loadAllStaff(env),
      env.DB.prepare('SELECT * FROM documents').all<Record<string, unknown>>(),
    ]);

    const docUrlMap = new Map<string, { externalUrl: string; embedUrl: string | null }>();
    for (const r of docsRes.results ?? []) {
      const d = mapDocumentRow(r, staffById);
      docUrlMap.set(d.id, { externalUrl: d.externalUrl, embedUrl: d.embedUrl });
    }

    const clauses: string[] = [];
    const params: unknown[] = [];

    if (scope === 'assigned') {
      clauses.push('approver_id = ?');
      params.push(user.id);
    } else if (scope === 'submitted') {
      clauses.push('requester_id = ?');
      params.push(user.id);
    }

    if (status && status !== 'all') {
      clauses.push('status = ?');
      params.push(status);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = await env.DB.prepare(
      `SELECT * FROM approval_requests ${whereSql} ORDER BY CASE WHEN status = 'pending' THEN 0 ELSE 1 END, created_at DESC`
    )
      .bind(...params)
      .all<Record<string, unknown>>();

    const approvals = (rows.results ?? []).map((r) => mapApprovalRow(r, staffById, docUrlMap));
    return jsonOk({ approvals });
  }

  const decideMatch = path.match(/^\/api\/approvals\/([^/]+)\/decide$/);
  if (decideMatch && request.method === 'POST') {
    const approvalId = decodeURIComponent(decideMatch[1]!);
    const { byId: staffById } = await loadAllStaff(env);

    const row = await env.DB.prepare('SELECT * FROM approval_requests WHERE id = ? LIMIT 1')
      .bind(approvalId)
      .first<Record<string, unknown>>();
    if (!row) throw new ApiError(404, 'Approval request not found.');
    const apr = mapApprovalRow(row, staffById);

    if (apr.approverId !== user.id && user.roleLevel !== 'executive') {
      throw new ApiError(403, 'Only the assigned approver or an executive can decide this approval.');
    }
    if (apr.status !== 'pending') {
      throw new ApiError(409, `Approval request is already ${apr.status}.`);
    }

    const body = await parseJsonBody<{
      decision?: string;
      decisionNote?: string;
    }>(request);

    const decision = (body.decision || '').trim() as ApprovalDecisionStatus;
    if (!['approved', 'changes_requested', 'rejected'].includes(decision)) {
      throw new ApiError(400, 'Decision must be approved, changes_requested, or rejected.');
    }
    const decisionNote = (body.decisionNote || '').trim();
    if ((decision === 'changes_requested' || decision === 'rejected') && !decisionNote) {
      throw new ApiError(400, 'Please include a clear decision note when requesting changes or rejecting.');
    }

    const ts = nowIso();
    await env.DB.prepare(
      `UPDATE approval_requests SET status = ?, decision_note = ?, decided_at = ? WHERE id = ?`
    )
      .bind(decision, decisionNote, ts, approvalId)
      .run();

    // Sync linked entity state atomically
    if (apr.entityType === 'document') {
      await env.DB.prepare(
        `UPDATE documents SET approval_status = ?, updated_at = ? WHERE id = ?`
      )
        .bind(decision, ts, apr.entityId)
        .run();
    } else if (apr.entityType === 'task') {
      if (decision === 'approved') {
        await env.DB.prepare(
          `UPDATE tasks SET approval_status = 'approved', status = 'completed', progress = 100, completed_at = COALESCE(completed_at, ?), updated_at = ? WHERE id = ?`
        )
          .bind(ts, ts, apr.entityId)
          .run();
      } else {
        await env.DB.prepare(
          `UPDATE tasks SET approval_status = ?, status = 'in_progress', updated_at = ? WHERE id = ?`
        )
          .bind(decision, ts, apr.entityId)
          .run();
      }
    } else if (apr.entityType === 'coordination') {
      const nextCoordStatus = decision === 'approved' ? 'approved' : decision === 'rejected' ? 'rejected' : 'in_progress';
      await env.DB.prepare(
        `UPDATE coordination_items SET approval_status = ?, status = ?, updated_at = ? WHERE id = ?`
      )
        .bind(decision, nextCoordStatus, ts, apr.entityId)
        .run();

      const coordRow = await env.DB.prepare('SELECT metadata_json FROM coordination_items WHERE id = ? LIMIT 1')
        .bind(apr.entityId)
        .first<{ metadata_json: string }>()
        .catch(() => null);
      if (coordRow?.metadata_json) {
        const meta = safeJsonParse<{ openCaseId?: string }>(coordRow.metadata_json, {});
        if (meta.openCaseId) {
          const nextCaseStatus =
            decision === 'approved' ? 'resolved' : decision === 'rejected' ? 'open' : 'in_progress';
          const resolvedAt = decision === 'approved' ? ts : null;
          await env.DB.prepare(
            `UPDATE open_cases SET status = ?, resolution_note = CASE WHEN ? != '' THEN ? ELSE resolution_note END, resolved_at = COALESCE(?, resolved_at), updated_at = ? WHERE id = ?`
          )
            .bind(nextCaseStatus, decisionNote, decisionNote, resolvedAt, ts, meta.openCaseId)
            .run()
            .catch(() => {});
        }
      }
      await invalidateMasterDashboardCache(env);
    }

    const label =
      decision === 'approved'
        ? 'Approved'
        : decision === 'changes_requested'
          ? 'Changes Requested'
          : 'Rejected';

    await notifyAndMaybeEmail(env, {
      recipientId: apr.requesterId,
      actorId: user.id,
      type: 'approval_decided',
      severity: decision === 'approved' ? 'info' : 'high',
      title: `${label}: ${apr.entityTitle}`,
      message: `${user.fullName} marked "${apr.entityTitle}" as ${label}.${decisionNote ? ` Note: ${decisionNote}` : ''}`,
      entityType: apr.entityType,
      entityId: apr.entityId,
      actionUrl: 'approvals',
    });

    await logActivity(env, {
      entityType: 'approval_request',
      entityId: approvalId,
      actor: user,
      action: `approval_${decision}`,
      details: { entityType: apr.entityType, entityId: apr.entityId, decisionNote },
    });

    const updated = await env.DB.prepare('SELECT * FROM approval_requests WHERE id = ?')
      .bind(approvalId)
      .first<Record<string, unknown>>();
    return jsonOk({ approval: mapApprovalRow(updated!, staffById) });
  }

  return null;
}
