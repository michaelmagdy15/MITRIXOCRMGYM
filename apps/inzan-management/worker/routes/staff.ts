import {
  getDepartmentForJobTitle,
  getRoleLevelForJobTitle,
  getSupervisorTitle,
  INZAN_SUPERVISOR_TITLES,
  type InzanJobTitle,
} from '../../shared/inzanOrg';
import { loadAllStaff, mapStaffRow } from '../db';
import { ApiError, jsonOk, newId, nowIso, parseJsonBody, type RequestContext } from '../env';
import { logActivity } from '../notifications';

function assertValidJobTitle(title: string): InzanJobTitle {
  if (!(title in INZAN_SUPERVISOR_TITLES)) {
    throw new ApiError(400, `Unsupported INZAN job title: ${title}`);
  }
  return title as InzanJobTitle;
}

export async function handleStaffRoutes(
  request: Request,
  path: string,
  ctx: RequestContext
): Promise<Response | null> {
  const { env, user } = ctx;

  if (path === '/api/staff' && request.method === 'GET') {
    const { list } = await loadAllStaff(env);
    return jsonOk({ staff: list });
  }

  if (path === '/api/staff' && request.method === 'POST') {
    if (user.roleLevel !== 'executive' && user.roleLevel !== 'manager') {
      throw new ApiError(403, 'Only executives or managers can add staff members.');
    }
    const body = await parseJsonBody<{
      email?: string;
      fullName?: string;
      jobTitle?: string;
    }>(request);

    const email = (body.email || '').trim().toLowerCase();
    const fullName = (body.fullName || '').trim();
    if (!email || !email.includes('@')) {
      throw new ApiError(400, 'Valid staff email is required.');
    }
    if (!fullName) {
      throw new ApiError(400, 'Full name is required.');
    }

    const jobTitle = assertValidJobTitle((body.jobTitle || 'Front Desk').trim());
    const department = getDepartmentForJobTitle(jobTitle);
    const supervisorTitle = getSupervisorTitle(jobTitle);
    const roleLevel = getRoleLevelForJobTitle(jobTitle);

    const existing = await env.DB.prepare('SELECT id FROM staff_members WHERE lower(email) = ? LIMIT 1')
      .bind(email)
      .first();
    if (existing) {
      throw new ApiError(409, 'A staff member with this email already exists.');
    }

    const id = newId('staff');
    const ts = nowIso();
    await env.DB.prepare(
      `INSERT INTO staff_members
       (id, firebase_uid, email, full_name, department, job_title, supervisor_title, role_level, active, created_at, updated_at)
       VALUES (?, NULL, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
    )
      .bind(id, email, fullName, department, jobTitle, supervisorTitle, roleLevel, ts, ts)
      .run();

    await logActivity(env, {
      entityType: 'staff',
      entityId: id,
      actor: user,
      action: 'staff_created',
      details: { email, jobTitle, department },
    });

    const row = await env.DB.prepare('SELECT * FROM staff_members WHERE id = ?').bind(id).first<Record<string, unknown>>();
    return jsonOk({ staff: mapStaffRow(row!) }, 201);
  }

  const patchMatch = path.match(/^\/api\/staff\/([^/]+)$/);
  if (patchMatch && request.method === 'PATCH') {
    if (user.roleLevel !== 'executive' && user.roleLevel !== 'manager') {
      throw new ApiError(403, 'Only executives or managers can update staff members.');
    }
    const staffId = decodeURIComponent(patchMatch[1]!);
    const existingRow = await env.DB.prepare('SELECT * FROM staff_members WHERE id = ? LIMIT 1')
      .bind(staffId)
      .first<Record<string, unknown>>();
    if (!existingRow) {
      throw new ApiError(404, 'Staff member not found.');
    }
    const current = mapStaffRow(existingRow);

    const body = await parseJsonBody<{
      fullName?: string;
      jobTitle?: string;
      active?: boolean;
    }>(request);

    const nextFullName =
      typeof body.fullName === 'string' && body.fullName.trim()
        ? body.fullName.trim()
        : current.fullName;
    const nextJobTitle =
      typeof body.jobTitle === 'string' && body.jobTitle.trim()
        ? assertValidJobTitle(body.jobTitle.trim())
        : current.jobTitle;
    const nextDept = getDepartmentForJobTitle(nextJobTitle);
    const nextSupervisor = getSupervisorTitle(nextJobTitle);
    const nextRoleLevel = getRoleLevelForJobTitle(nextJobTitle);
    const nextActive = typeof body.active === 'boolean' ? (body.active ? 1 : 0) : current.active ? 1 : 0;
    const ts = nowIso();

    await env.DB.prepare(
      `UPDATE staff_members
       SET full_name = ?, department = ?, job_title = ?, supervisor_title = ?, role_level = ?, active = ?, updated_at = ?
       WHERE id = ?`
    )
      .bind(nextFullName, nextDept, nextJobTitle, nextSupervisor, nextRoleLevel, nextActive, ts, staffId)
      .run();

    await logActivity(env, {
      entityType: 'staff',
      entityId: staffId,
      actor: user,
      action: 'staff_updated',
      details: { jobTitle: nextJobTitle, department: nextDept, active: nextActive === 1 },
    });

    const updatedRow = await env.DB.prepare('SELECT * FROM staff_members WHERE id = ?').bind(staffId).first<Record<string, unknown>>();
    return jsonOk({ staff: mapStaffRow(updatedRow!) });
  }

  return null;
}
