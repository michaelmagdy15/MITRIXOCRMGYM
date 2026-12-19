import {
  WORKSPACE_FORM_SCHEMAS,
  evaluateFormCalculation,
} from '../../shared/g8WorkspaceCatalog';
import { INZAN_DEPARTMENTS, type InzanDepartment } from '../../shared/inzanOrg';
import {
  ApiError,
  jsonOk,
  newId,
  nowIso,
  parseJsonBody,
  safeJsonParse,
  type RequestContext,
} from '../env';
import { logActivity } from '../notifications';

function canAccessDepartmentWorkspace(
  userDept: InzanDepartment,
  roleLevel: string,
  targetDept: InzanDepartment
): boolean {
  if (roleLevel === 'executive') return true;
  if (targetDept === userDept) return true;
  // Managers can also view general Operations/Experience/Executive SOPs except Finance & Legal
  if (roleLevel === 'manager' && targetDept !== 'Finance' && targetDept !== 'Legal') {
    return true;
  }
  // All staff can view Experience, Operations & Sales manuals/forms unless strictly Finance/Legal
  return targetDept !== 'Finance' && targetDept !== 'Legal';
}

export async function handleWorkspaceModuleRoutes(
  request: Request,
  path: string,
  ctx: RequestContext
): Promise<Response | null> {
  const { env, user } = ctx;

  // 1. Overview across all 8 departments
  if (path === '/api/workspace/overview' && request.method === 'GET') {
    const [dsCountsRes, docCountsRes, formCountsRes] = await Promise.all([
      env.DB.prepare(
        'SELECT department, COUNT(*) as cnt FROM workspace_native_datasets GROUP BY department'
      )
        .all<{ department: string; cnt: number }>()
        .catch(() => ({ results: [] })),
      env.DB.prepare(
        'SELECT department, COUNT(*) as cnt FROM workspace_knowledge_docs GROUP BY department'
      )
        .all<{ department: string; cnt: number }>()
        .catch(() => ({ results: [] })),
      env.DB.prepare(
        'SELECT department, COUNT(*) as cnt FROM workspace_form_submissions GROUP BY department'
      )
        .all<{ department: string; cnt: number }>()
        .catch(() => ({ results: [] })),
    ]);

    const dsByDept: Record<string, number> = {};
    for (const r of dsCountsRes.results ?? []) dsByDept[r.department] = Number(r.cnt || 0);
    const docsByDept: Record<string, number> = {};
    for (const r of docCountsRes.results ?? []) docsByDept[r.department] = Number(r.cnt || 0);
    const subsByDept: Record<string, number> = {};
    for (const r of formCountsRes.results ?? []) subsByDept[r.department] = Number(r.cnt || 0);

    const departments = INZAN_DEPARTMENTS.map((dept) => {
      const restricted = !canAccessDepartmentWorkspace(user.department, user.roleLevel, dept);
      const formsCount = WORKSPACE_FORM_SCHEMAS.filter(
        (f) => f.department === dept || (dept === 'Executive' && f.formKey === 'dept_monthly_plan')
      ).length;
      return {
        department: dept,
        restricted,
        datasetsCount: restricted ? 0 : dsByDept[dept] ?? 0,
        docsCount: restricted ? 0 : docsByDept[dept] ?? 0,
        formsCount: restricted ? 0 : formsCount,
        submissionsCount: restricted ? 0 : subsByDept[dept] ?? 0,
      };
    });

    return jsonOk({ departments });
  }

  // 2. Department detail bundle (metadata for datasets, docs, form schemas & submissions)
  const deptMatch = path.match(/^\/api\/workspace\/department\/([^/]+)$/);
  if (deptMatch && request.method === 'GET') {
    const dept = decodeURIComponent(deptMatch[1]!) as InzanDepartment;
    if (!INZAN_DEPARTMENTS.includes(dept)) {
      throw new ApiError(400, `Unknown department: ${dept}`);
    }
    if (!canAccessDepartmentWorkspace(user.department, user.roleLevel, dept)) {
      throw new ApiError(403, `${dept} workspace is restricted to ${dept} & Executive leadership.`);
    }

    const [datasetsRes, docsRes, subsRes] = await Promise.all([
      env.DB.prepare(
        `SELECT dataset_key, department, title, source_file, category, columns_json, summary_json, updated_at
         FROM workspace_native_datasets WHERE department = ? ORDER BY title ASC`
      )
        .bind(dept)
        .all<Record<string, unknown>>()
        .catch(() => ({ results: [] })),
      env.DB.prepare(
        `SELECT doc_key, department, pillar, title, source_file, summary, updated_at
         FROM workspace_knowledge_docs WHERE department = ? ORDER BY pillar ASC, title ASC`
      )
        .bind(dept)
        .all<Record<string, unknown>>()
        .catch(() => ({ results: [] })),
      env.DB.prepare(
        `SELECT * FROM workspace_form_submissions WHERE department = ? ORDER BY created_at DESC LIMIT 120`
      )
        .bind(dept)
        .all<Record<string, unknown>>()
        .catch(() => ({ results: [] })),
    ]);

    const forms = WORKSPACE_FORM_SCHEMAS.filter(
      (f) => f.department === dept || f.formKey === 'dept_monthly_plan'
    );

    return jsonOk({
      department: dept,
      datasets: (datasetsRes.results ?? []).map((r) => ({
        datasetKey: String(r.dataset_key),
        department: String(r.department),
        title: String(r.title),
        sourceFile: String(r.source_file),
        category: String(r.category),
        columns: safeJsonParse<string[]>(String(r.columns_json), []),
        summary: safeJsonParse<Record<string, unknown>>(String(r.summary_json), {}),
        updatedAt: String(r.updated_at),
      })),
      docs: (docsRes.results ?? []).map((r) => ({
        docKey: String(r.doc_key),
        department: String(r.department),
        pillar: String(r.pillar),
        title: String(r.title),
        sourceFile: String(r.source_file),
        summary: String(r.summary),
        updatedAt: String(r.updated_at),
      })),
      forms,
      submissions: (subsRes.results ?? []).map((r) => ({
        id: String(r.id),
        department: String(r.department),
        formKey: String(r.form_key),
        formTitle: String(r.form_title),
        recordDate: String(r.record_date),
        subjectName: String(r.subject_name ?? ''),
        status: String(r.status ?? 'submitted'),
        score: r.score !== null && r.score !== undefined ? Number(r.score) : null,
        amountEgp: Number(r.amount_egp ?? 0),
        payload: safeJsonParse<Record<string, unknown>>(String(r.payload_json), {}),
        submittedById: String(r.submitted_by_id),
        submittedByName: String(r.submitted_by_name),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      })),
    });
  }

  // 3. Single full native dataset (with all rows) & inline row editing/append
  const dsMatch = path.match(/^\/api\/workspace\/datasets\/([^/]+)$/);
  if (dsMatch) {
    const datasetKey = decodeURIComponent(dsMatch[1]!);
    const row = await env.DB.prepare(
      'SELECT * FROM workspace_native_datasets WHERE dataset_key = ? LIMIT 1'
    )
      .bind(datasetKey)
      .first<Record<string, unknown>>();
    if (!row) {
      throw new ApiError(404, 'Dataset not found.');
    }
    const dept = String(row.department) as InzanDepartment;
    if (!canAccessDepartmentWorkspace(user.department, user.roleLevel, dept)) {
      throw new ApiError(403, `${dept} data is restricted.`);
    }

    if (request.method === 'GET') {
      return jsonOk({
        dataset: {
          datasetKey: String(row.dataset_key),
          department: dept,
          title: String(row.title),
          sourceFile: String(row.source_file),
          category: String(row.category),
          columns: safeJsonParse<string[]>(String(row.columns_json), []),
          rows: safeJsonParse<Array<Record<string, string>>>(String(row.rows_json), []),
          summary: safeJsonParse<Record<string, unknown>>(String(row.summary_json), {}),
          updatedAt: String(row.updated_at),
        },
      });
    }

    if (request.method === 'PUT') {
      const body = await parseJsonBody<{
        rows?: Array<Record<string, string>>;
        addRow?: Record<string, string>;
      }>(request);
      const currentRows = safeJsonParse<Array<Record<string, string>>>(String(row.rows_json), []);
      const nextRows = Array.isArray(body.rows)
        ? body.rows
        : body.addRow
        ? [body.addRow, ...currentRows]
        : currentRows;
      const now = nowIso();
      await env.DB.prepare(
        'UPDATE workspace_native_datasets SET rows_json = ?, updated_by = ?, updated_at = ? WHERE dataset_key = ?'
      )
        .bind(JSON.stringify(nextRows), user.fullName, now, datasetKey)
        .run();

      await logActivity(env, {
        actor: { id: user.id, fullName: user.fullName },
        entityType: 'workspace_dataset',
        entityId: datasetKey,
        action: body.addRow ? 'Added row to dataset' : 'Updated dataset rows',
        details: { summary: String(row.title) },
      });

      return jsonOk({ ok: true, rowCount: nextRows.length, updatedAt: now });
    }
  }

  // 4. Single full native document (sections, bullets, tables) — NO EMBEDS!
  const docMatch = path.match(/^\/api\/workspace\/docs\/([^/]+)$/);
  if (docMatch && request.method === 'GET') {
    const docKey = decodeURIComponent(docMatch[1]!);
    const row = await env.DB.prepare(
      'SELECT * FROM workspace_knowledge_docs WHERE doc_key = ? LIMIT 1'
    )
      .bind(docKey)
      .first<Record<string, unknown>>();
    if (!row) {
      throw new ApiError(404, 'Document not found.');
    }
    const dept = String(row.department) as InzanDepartment;
    if (!canAccessDepartmentWorkspace(user.department, user.roleLevel, dept)) {
      throw new ApiError(403, `${dept} document is restricted.`);
    }
    return jsonOk({
      doc: {
        docKey: String(row.doc_key),
        department: dept,
        pillar: String(row.pillar),
        title: String(row.title),
        sourceFile: String(row.source_file),
        summary: String(row.summary),
        sections: safeJsonParse<Array<Record<string, unknown>>>(String(row.sections_json), []),
        updatedAt: String(row.updated_at),
      },
    });
  }

  // 5. Global search across all recreated docs & datasets
  if (path === '/api/workspace/search' && request.method === 'GET') {
    const q = (new URL(request.url).searchParams.get('q') || '').trim().toLowerCase();
    if (q.length < 2) return jsonOk({ docs: [], datasets: [] });
    const like = `%${q}%`;
    const [docsRes, dsRes] = await Promise.all([
      env.DB.prepare(
        `SELECT doc_key, department, pillar, title, source_file, summary, updated_at
         FROM workspace_knowledge_docs
         WHERE lower(title) LIKE ? OR lower(searchable_text) LIKE ?
         LIMIT 30`
      )
        .bind(like, like)
        .all<Record<string, unknown>>(),
      env.DB.prepare(
        `SELECT dataset_key, department, title, source_file, category, updated_at
         FROM workspace_native_datasets
         WHERE lower(title) LIKE ? OR lower(source_file) LIKE ?
         LIMIT 25`
      )
        .bind(like, like)
        .all<Record<string, unknown>>(),
    ]);

    return jsonOk({
      docs: (docsRes.results ?? [])
        .filter((r) => canAccessDepartmentWorkspace(user.department, user.roleLevel, String(r.department) as InzanDepartment))
        .map((r) => ({
          docKey: String(r.doc_key),
          department: String(r.department),
          pillar: String(r.pillar),
          title: String(r.title),
          sourceFile: String(r.source_file),
          summary: String(r.summary),
        })),
      datasets: (dsRes.results ?? [])
        .filter((r) => canAccessDepartmentWorkspace(user.department, user.roleLevel, String(r.department) as InzanDepartment))
        .map((r) => ({
          datasetKey: String(r.dataset_key),
          department: String(r.department),
          title: String(r.title),
          sourceFile: String(r.source_file),
          category: String(r.category),
        })),
    });
  }

  // 6. Native Form Submissions
  if (path === '/api/workspace/forms' && request.method === 'POST') {
    const body = await parseJsonBody<{
      formKey: string;
      department?: InzanDepartment;
      recordDate?: string;
      subjectName?: string;
      payload: Record<string, unknown>;
    }>(request);

    const schema = WORKSPACE_FORM_SCHEMAS.find((s) => s.formKey === body.formKey);
    if (!schema) {
      throw new ApiError(400, `Unknown formKey: ${body.formKey}`);
    }
    const targetDept = (body.department || body.payload?.planDepartment || schema.department) as InzanDepartment;
    if (!canAccessDepartmentWorkspace(user.department, user.roleLevel, targetDept)) {
      throw new ApiError(403, `Not permitted to submit ${targetDept} forms.`);
    }

    const calc = evaluateFormCalculation(schema.formKey, body.payload || {});
    const derivedSubject =
      body.subjectName ||
      String(
        body.payload?.employeeName ||
          body.payload?.candidateName ||
          body.payload?.memberName ||
          body.payload?.clientName ||
          body.payload?.fullName ||
          body.payload?.prospectName ||
          body.payload?.companyName ||
          body.payload?.productionCompany ||
          body.payload?.brandName ||
          body.payload?.targetDepartment ||
          body.payload?.zone ||
          body.payload?.batchName ||
          body.payload?.headline ||
          body.payload?.description ||
          user.fullName
      );

    const id = newId('wsf');
    const now = nowIso();
    const recordDate = (body.recordDate || now.slice(0, 10)).slice(0, 10);

    await env.DB.prepare(
      `INSERT INTO workspace_form_submissions
       (id, department, form_key, form_title, record_date, subject_name, status, score, amount_egp, payload_json, submitted_by_id, submitted_by_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        id,
        targetDept,
        schema.formKey,
        schema.title,
        recordDate,
        derivedSubject,
        calc.gradeLabel || 'submitted',
        calc.score,
        calc.amountEgp,
        JSON.stringify(body.payload || {}),
        user.id,
        user.fullName,
        now,
        now
      )
      .run();

    await logActivity(env, {
      actor: { id: user.id, fullName: user.fullName },
      entityType: 'workspace_form',
      entityId: id,
      action: `Submitted ${schema.title}`,
      details: { summary: `${targetDept} · ${derivedSubject} (${calc.gradeLabel})` },
    });

    return jsonOk({
      submission: {
        id,
        department: targetDept,
        formKey: schema.formKey,
        formTitle: schema.title,
        recordDate,
        subjectName: derivedSubject,
        status: calc.gradeLabel || 'submitted',
        score: calc.score,
        amountEgp: calc.amountEgp,
        payload: body.payload || {},
        submittedById: user.id,
        submittedByName: user.fullName,
        createdAt: now,
        updatedAt: now,
      },
    });
  }

  const subDeleteMatch = path.match(/^\/api\/workspace\/forms\/([^/]+)$/);
  if (subDeleteMatch && request.method === 'DELETE') {
    const subId = decodeURIComponent(subDeleteMatch[1]!);
    const existing = await env.DB.prepare(
      'SELECT submitted_by_id FROM workspace_form_submissions WHERE id = ? LIMIT 1'
    )
      .bind(subId)
      .first<{ submitted_by_id: string }>();
    if (!existing) {
      throw new ApiError(404, 'Form submission not found.');
    }
    if (user.roleLevel === 'staff' && existing.submitted_by_id !== user.id) {
      throw new ApiError(403, 'You can only delete your own submissions.');
    }
    await env.DB.prepare('DELETE FROM workspace_form_submissions WHERE id = ?').bind(subId).run();
    return jsonOk({ ok: true });
  }

  return null;
}
