import { parseGoogleResourceUrl } from '../../shared/googleUrls';
import { findSupervisorStaff, INZAN_DEPARTMENTS, type InzanDepartment } from '../../shared/inzanOrg';
import type { ApprovalStatus, DocumentCategory } from '../../shared/types';
import { loadAllStaff, loadWorkspaceSettings, mapDocumentRow } from '../db';
import { ApiError, jsonOk, newId, nowIso, parseJsonBody, type RequestContext } from '../env';
import { logActivity, notifyAndMaybeEmail } from '../notifications';

const VALID_CATEGORIES: DocumentCategory[] = [
  'systems_processes',
  'commons',
  'manuals',
  'plans',
  'reviews',
  'reports',
];

function assertCategory(val: string): DocumentCategory {
  if (!VALID_CATEGORIES.includes(val as DocumentCategory)) {
    throw new ApiError(400, `Invalid document category: ${val}`);
  }
  return val as DocumentCategory;
}

function assertDepartment(val: string): InzanDepartment {
  if (!INZAN_DEPARTMENTS.includes(val as InzanDepartment)) {
    throw new ApiError(400, `Invalid department: ${val}`);
  }
  return val as InzanDepartment;
}

export async function handleDocumentRoutes(
  request: Request,
  path: string,
  ctx: RequestContext
): Promise<Response | null> {
  const { env, user } = ctx;
  const url = new URL(request.url);

  if (path === '/api/documents' && request.method === 'GET') {
    const { byId: staffById } = await loadAllStaff(env);
    const category = url.searchParams.get('category');
    const department = url.searchParams.get('department');
    const approvalStatus = url.searchParams.get('approvalStatus');
    const search = (url.searchParams.get('q') || '').trim().toLowerCase();

    const clauses: string[] = [];
    const params: unknown[] = [];

    if (category && category !== 'all') {
      clauses.push('category = ?');
      params.push(category);
    }
    if (department && department !== 'all') {
      clauses.push('department = ?');
      params.push(department);
    }
    if (approvalStatus && approvalStatus !== 'all') {
      clauses.push('approval_status = ?');
      params.push(approvalStatus);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const res = await env.DB.prepare(`SELECT * FROM documents ${whereSql} ORDER BY updated_at DESC`)
      .bind(...params)
      .all<Record<string, unknown>>();

    let docs = (res.results ?? []).map((r) => mapDocumentRow(r, staffById));
    if (search) {
      docs = docs.filter(
        (d) =>
          d.title.toLowerCase().includes(search) ||
          d.description.toLowerCase().includes(search) ||
          d.tags.some((t) => t.toLowerCase().includes(search))
      );
    }

    return jsonOk({ documents: docs });
  }

  if (path === '/api/documents' && request.method === 'POST') {
    const body = await parseJsonBody<{
      title?: string;
      category?: string;
      department?: string;
      description?: string;
      externalUrl?: string;
      approverId?: string | null;
      submitForApproval?: boolean;
      submissionNote?: string;
      tags?: string[];
    }>(request);

    const title = (body.title || '').trim();
    if (!title) throw new ApiError(400, 'Document title is required.');

    const parsedResource = parseGoogleResourceUrl(body.externalUrl || '');
    if (!parsedResource.valid) {
      throw new ApiError(400, parsedResource.error || 'Valid document URL is required.');
    }

    const category = assertCategory((body.category || 'systems_processes').trim());
    const department = assertDepartment((body.department || user.department).trim());
    const { list: staffList, byId: staffById } = await loadAllStaff(env);
    const settings = await loadWorkspaceSettings(env);

    let approverId: string | null = body.approverId ? body.approverId.trim() : null;
    if (body.submitForApproval && !approverId) {
      approverId = findSupervisorStaff(user, staffList)?.id ?? null;
    }

    if (body.submitForApproval && !approverId) {
      throw new ApiError(400, 'Please select an approver before submitting for approval.');
    }

    const approvalStatus: ApprovalStatus = body.submitForApproval ? 'pending' : 'draft';
    const id = newId('doc');
    const ts = nowIso();
    const tags = Array.isArray(body.tags)
      ? body.tags.map((t) => String(t).trim()).filter(Boolean)
      : [];

    await env.DB.prepare(
      `INSERT INTO documents
       (id, title, category, department, description, source_type, external_url, embed_url, google_file_id, version, owner_id, approver_id, approval_status, tags_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        id,
        title,
        category,
        department,
        (body.description || '').trim(),
        parsedResource.sourceType,
        parsedResource.normalizedUrl,
        parsedResource.embedUrl,
        parsedResource.googleFileId,
        user.id,
        approverId,
        approvalStatus,
        JSON.stringify(tags),
        ts,
        ts
      )
      .run();

    let approvalRequestId: string | null = null;
    if (body.submitForApproval && approverId) {
      approvalRequestId = newId('apr');
      const slaDueAt = new Date(Date.now() + settings.approvalSlaHours * 3600 * 1000).toISOString();
      await env.DB.prepare(
        `INSERT INTO approval_requests
         (id, entity_type, entity_id, entity_title, department, requester_id, approver_id, status, priority, submission_note, decision_note, sla_due_at, escalated_at, created_at, decided_at)
         VALUES (?, 'document', ?, ?, ?, ?, ?, 'pending', 'high', ?, '', ?, NULL, ?, NULL)`
      )
        .bind(
          approvalRequestId,
          id,
          title,
          department,
          user.id,
          approverId,
          (body.submissionNote || 'Submitted for corporate sign-off.').trim(),
          slaDueAt,
          ts
        )
        .run();

      await notifyAndMaybeEmail(env, {
        recipientId: approverId,
        actorId: user.id,
        type: 'approval_requested',
        severity: 'high',
        title: `Document Approval Needed: ${title}`,
        message: `${user.fullName} (${department}) submitted a ${parsedResource.label} for your approval.`,
        entityType: 'document',
        entityId: id,
        actionUrl: 'approvals',
      });
    }

    await logActivity(env, {
      entityType: 'document',
      entityId: id,
      actor: user,
      action: body.submitForApproval ? 'document_created_and_submitted' : 'document_created',
      details: { category, department, sourceType: parsedResource.sourceType },
    });

    const row = await env.DB.prepare('SELECT * FROM documents WHERE id = ?').bind(id).first<Record<string, unknown>>();
    return jsonOk({ document: mapDocumentRow(row!, staffById), approvalRequestId }, 201);
  }

  const submitMatch = path.match(/^\/api\/documents\/([^/]+)\/submit$/);
  if (submitMatch && request.method === 'POST') {
    const docId = decodeURIComponent(submitMatch[1]!);
    const { list: staffList, byId: staffById } = await loadAllStaff(env);
    const settings = await loadWorkspaceSettings(env);

    const row = await env.DB.prepare('SELECT * FROM documents WHERE id = ? LIMIT 1')
      .bind(docId)
      .first<Record<string, unknown>>();
    if (!row) throw new ApiError(404, 'Document not found.');
    const doc = mapDocumentRow(row, staffById);

    const body = await parseJsonBody<{ approverId?: string; submissionNote?: string; priority?: string }>(request);
    const approverId =
      body.approverId?.trim() || doc.approverId || findSupervisorStaff(user, staffList)?.id;
    if (!approverId) {
      throw new ApiError(400, 'Approver is required to submit a document.');
    }

    const nextVersion =
      doc.approvalStatus === 'changes_requested' || doc.approvalStatus === 'rejected'
        ? doc.version + 1
        : doc.version;
    const ts = nowIso();
    const slaDueAt = new Date(Date.now() + settings.approvalSlaHours * 3600 * 1000).toISOString();
    const priority = ['low', 'medium', 'high', 'urgent'].includes(body.priority || '')
      ? body.priority!
      : 'high';

    await env.DB.prepare(
      `UPDATE documents SET approval_status = 'pending', approver_id = ?, version = ?, updated_at = ? WHERE id = ?`
    )
      .bind(approverId, nextVersion, ts, docId)
      .run();

    const aprId = newId('apr');
    await env.DB.prepare(
      `INSERT INTO approval_requests
       (id, entity_type, entity_id, entity_title, department, requester_id, approver_id, status, priority, submission_note, decision_note, sla_due_at, escalated_at, created_at, decided_at)
       VALUES (?, 'document', ?, ?, ?, ?, ?, 'pending', ?, ?, '', ?, NULL, ?, NULL)`
    )
      .bind(
        aprId,
        docId,
        doc.title,
        doc.department,
        user.id,
        approverId,
        priority,
        (body.submissionNote || `Submitted v${nextVersion} for approval.`).trim(),
        slaDueAt,
        ts
      )
      .run();

    await notifyAndMaybeEmail(env, {
      recipientId: approverId,
      actorId: user.id,
      type: 'approval_requested',
      severity: priority === 'urgent' ? 'critical' : 'high',
      title: `Document Approval Needed (v${nextVersion}): ${doc.title}`,
      message: `${user.fullName} submitted "${doc.title}" for sign-off.`,
      entityType: 'document',
      entityId: docId,
      actionUrl: 'approvals',
    });

    await logActivity(env, {
      entityType: 'document',
      entityId: docId,
      actor: user,
      action: 'document_submitted_for_approval',
      details: { version: nextVersion, approverId },
    });

    const updated = await env.DB.prepare('SELECT * FROM documents WHERE id = ?').bind(docId).first<Record<string, unknown>>();
    return jsonOk({ document: mapDocumentRow(updated!, staffById), approvalRequestId: aprId });
  }

  const itemMatch = path.match(/^\/api\/documents\/([^/]+)$/);
  if (itemMatch && request.method === 'PATCH') {
    const docId = decodeURIComponent(itemMatch[1]!);
    const { byId: staffById } = await loadAllStaff(env);
    const existingRow = await env.DB.prepare('SELECT * FROM documents WHERE id = ? LIMIT 1')
      .bind(docId)
      .first<Record<string, unknown>>();
    if (!existingRow) throw new ApiError(404, 'Document not found.');
    const doc = mapDocumentRow(existingRow, staffById);

    const body = await parseJsonBody<{
      title?: string;
      category?: string;
      department?: string;
      description?: string;
      externalUrl?: string;
      tags?: string[];
      bumpVersion?: boolean;
    }>(request);

    let nextSourceType = doc.sourceType;
    let nextExternalUrl = doc.externalUrl;
    let nextEmbedUrl = doc.embedUrl;
    let nextFileId = doc.googleFileId;

    if (typeof body.externalUrl === 'string' && body.externalUrl.trim()) {
      const parsed = parseGoogleResourceUrl(body.externalUrl);
      if (!parsed.valid) throw new ApiError(400, parsed.error || 'Invalid URL.');
      nextSourceType = parsed.sourceType;
      nextExternalUrl = parsed.normalizedUrl;
      nextEmbedUrl = parsed.embedUrl;
      nextFileId = parsed.googleFileId;
    }

    const nextTitle = typeof body.title === 'string' && body.title.trim() ? body.title.trim() : doc.title;
    const nextCategory = body.category ? assertCategory(body.category) : doc.category;
    const nextDept = body.department ? assertDepartment(body.department) : doc.department;
    const nextDesc = typeof body.description === 'string' ? body.description.trim() : doc.description;
    const nextTags = Array.isArray(body.tags)
      ? body.tags.map((t) => String(t).trim()).filter(Boolean)
      : doc.tags;
    const nextVersion = body.bumpVersion ? doc.version + 1 : doc.version;
    const ts = nowIso();

    await env.DB.prepare(
      `UPDATE documents
       SET title = ?, category = ?, department = ?, description = ?, source_type = ?, external_url = ?, embed_url = ?, google_file_id = ?, version = ?, tags_json = ?, updated_at = ?
       WHERE id = ?`
    )
      .bind(
        nextTitle,
        nextCategory,
        nextDept,
        nextDesc,
        nextSourceType,
        nextExternalUrl,
        nextEmbedUrl,
        nextFileId,
        nextVersion,
        JSON.stringify(nextTags),
        ts,
        docId
      )
      .run();

    await logActivity(env, {
      entityType: 'document',
      entityId: docId,
      actor: user,
      action: 'document_updated',
      details: { version: nextVersion },
    });

    const updated = await env.DB.prepare('SELECT * FROM documents WHERE id = ?').bind(docId).first<Record<string, unknown>>();
    return jsonOk({ document: mapDocumentRow(updated!, staffById) });
  }

  if (itemMatch && request.method === 'DELETE') {
    const docId = decodeURIComponent(itemMatch[1]!);
    const existing = await env.DB.prepare('SELECT id, owner_id FROM documents WHERE id = ? LIMIT 1')
      .bind(docId)
      .first<{ id: string; owner_id: string }>();
    if (!existing) throw new ApiError(404, 'Document not found.');
    if (existing.owner_id !== user.id && user.roleLevel !== 'executive' && user.roleLevel !== 'manager') {
      throw new ApiError(403, 'Only document owner or manager can delete this document.');
    }

    await env.DB.prepare('DELETE FROM documents WHERE id = ?').bind(docId).run();
    await env.DB.prepare("DELETE FROM approval_requests WHERE entity_type = 'document' AND entity_id = ?").bind(docId).run();
    await logActivity(env, {
      entityType: 'document',
      entityId: docId,
      actor: user,
      action: 'document_deleted',
    });

    return jsonOk({ ok: true });
  }

  return null;
}
