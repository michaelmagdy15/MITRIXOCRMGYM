import { computeQuadrant, quadrantToFlags, type Quadrant } from '../../shared/eisenhower';
import { parseGoogleResourceUrl } from '../../shared/googleUrls';
import { INZAN_DEPARTMENTS, type InzanDepartment } from '../../shared/inzanOrg';
import type {
  AttendanceStatus,
  Meeting,
  MeetingActionItem,
  MeetingAgendaItem,
  MeetingParticipant,
  MeetingPrepDoc,
  MeetingStatus,
  RsvpStatus,
} from '../../shared/types';
import { loadAllStaff, mapMeetingParticipantRow, mapMeetingRow } from '../db';
import { ApiError, jsonOk, newId, nowIso, parseJsonBody, type RequestContext } from '../env';
import { logActivity, notifyAndMaybeEmail } from '../notifications';

async function loadMeetingById(env: RequestContext['env'], meetingId: string): Promise<Meeting | null> {
  const [{ byId: staffById }, row, partRes] = await Promise.all([
    loadAllStaff(env),
    env.DB.prepare('SELECT * FROM meetings WHERE id = ? LIMIT 1').bind(meetingId).first<Record<string, unknown>>(),
    env.DB.prepare('SELECT * FROM meeting_participants WHERE meeting_id = ?').bind(meetingId).all<Record<string, unknown>>(),
  ]);
  if (!row) return null;
  const participants = (partRes.results ?? []).map((p) => mapMeetingParticipantRow(p, staffById));
  return mapMeetingRow(row, staffById, participants);
}

export async function handleMeetingRoutes(
  request: Request,
  path: string,
  ctx: RequestContext
): Promise<Response | null> {
  const { env, user } = ctx;
  const url = new URL(request.url);

  if (path === '/api/meetings' && request.method === 'GET') {
    const department = url.searchParams.get('department');
    const status = url.searchParams.get('status');
    const [{ byId: staffById }, partRes] = await Promise.all([
      loadAllStaff(env),
      env.DB.prepare('SELECT * FROM meeting_participants').all<Record<string, unknown>>(),
    ]);

    const participantsByMeeting = new Map<string, MeetingParticipant[]>();
    for (const pr of partRes.results ?? []) {
      const p = mapMeetingParticipantRow(pr, staffById);
      const arr = participantsByMeeting.get(p.meetingId) ?? [];
      arr.push(p);
      participantsByMeeting.set(p.meetingId, arr);
    }

    const clauses: string[] = [];
    const params: unknown[] = [];
    if (department && department !== 'all') {
      clauses.push('department = ?');
      params.push(department);
    }
    if (status && status !== 'all') {
      clauses.push('status = ?');
      params.push(status);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = await env.DB.prepare(`SELECT * FROM meetings ${whereSql} ORDER BY scheduled_at DESC`)
      .bind(...params)
      .all<Record<string, unknown>>();

    const meetings = (rows.results ?? []).map((r) =>
      mapMeetingRow(r, staffById, participantsByMeeting.get(String(r.id)) ?? [])
    );
    return jsonOk({ meetings });
  }

  if (path === '/api/meetings' && request.method === 'POST') {
    const body = await parseJsonBody<{
      title?: string;
      department?: string;
      scheduledAt?: string;
      durationMinutes?: number;
      location?: string;
      meetUrl?: string;
      inviteeIds?: string[];
      agenda?: Array<{ topic: string; ownerName?: string; durationMin?: number }>;
      prepDocs?: Array<{ title: string; url: string }>;
    }>(request);

    const title = (body.title || '').trim();
    if (!title) throw new ApiError(400, 'Meeting title is required.');
    const scheduledAt = (body.scheduledAt || '').trim();
    if (!scheduledAt) throw new ApiError(400, 'Scheduled date and time are required.');

    const dept = (body.department || user.department).trim() as InzanDepartment;
    if (!INZAN_DEPARTMENTS.includes(dept)) {
      throw new ApiError(400, `Invalid department: ${dept}`);
    }

    const agenda: MeetingAgendaItem[] = Array.isArray(body.agenda)
      ? body.agenda
          .filter((a) => a && a.topic?.trim())
          .map((a, idx) => ({
            id: `ag-${idx + 1}`,
            topic: a.topic.trim(),
            ownerName: a.ownerName?.trim() || user.fullName,
            durationMin: Number(a.durationMin ?? 15),
            done: false,
          }))
      : [];

    const prepDocs: MeetingPrepDoc[] = Array.isArray(body.prepDocs)
      ? body.prepDocs
          .filter((d) => d && d.url?.trim())
          .map((d) => {
            const parsed = parseGoogleResourceUrl(d.url);
            return {
              title: d.title?.trim() || parsed.label,
              url: parsed.valid ? parsed.normalizedUrl : d.url.trim(),
              sourceType: parsed.sourceType,
              embedUrl: parsed.embedUrl,
            };
          })
      : [];

    const meetingId = newId('mtg');
    const ts = nowIso();
    await env.DB.prepare(
      `INSERT INTO meetings
       (id, title, department, organizer_id, scheduled_at, duration_minutes, location, meet_url, status, agenda_json, prep_docs_json, minutes_summary, decisions_json, action_items_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', ?, ?, '', '[]', '[]', ?, ?)`
    )
      .bind(
        meetingId,
        title,
        dept,
        user.id,
        scheduledAt,
        Number(body.durationMinutes ?? 45),
        (body.location || 'INZAN Boardroom').trim(),
        (body.meetUrl || '').trim(),
        JSON.stringify(agenda),
        JSON.stringify(prepDocs),
        ts,
        ts
      )
      .run();

    const uniqueInvitees = new Set<string>([user.id, ...(body.inviteeIds ?? [])]);
    for (const staffId of uniqueInvitees) {
      const isOrganizer = staffId === user.id;
      await env.DB.prepare(
        `INSERT OR IGNORE INTO meeting_participants
         (id, meeting_id, staff_id, rsvp_status, attendance_status, responded_at)
         VALUES (?, ?, ?, ?, 'pending', ?)`
      )
        .bind(
          newId('mp'),
          meetingId,
          staffId,
          isOrganizer ? 'confirmed' : 'pending',
          isOrganizer ? ts : null
        )
        .run();

      if (!isOrganizer) {
        await notifyAndMaybeEmail(env, {
          recipientId: staffId,
          actorId: user.id,
          type: 'meeting_invite',
          severity: 'high',
          title: `Meeting Invitation: ${title}`,
          message: `${user.fullName} invited you to "${title}" (${dept}) scheduled for ${scheduledAt}. Please confirm attendance & review prep docs.`,
          entityType: 'meeting',
          entityId: meetingId,
          actionUrl: 'meetings',
        });
      }
    }

    await logActivity(env, {
      entityType: 'meeting',
      entityId: meetingId,
      actor: user,
      action: 'meeting_scheduled',
      details: { department: dept, inviteeCount: uniqueInvitees.size },
    });

    const created = await loadMeetingById(env, meetingId);
    return jsonOk({ meeting: created }, 201);
  }

  const rsvpMatch = path.match(/^\/api\/meetings\/([^/]+)\/rsvp$/);
  if (rsvpMatch && request.method === 'POST') {
    const meetingId = decodeURIComponent(rsvpMatch[1]!);
    const body = await parseJsonBody<{ rsvpStatus?: RsvpStatus }>(request);
    const rsvp = body.rsvpStatus;
    if (!rsvp || !['confirmed', 'tentative', 'declined', 'pending'].includes(rsvp)) {
      throw new ApiError(400, 'Invalid RSVP status.');
    }

    const ts = nowIso();
    const existing = await env.DB.prepare(
      'SELECT id FROM meeting_participants WHERE meeting_id = ? AND staff_id = ? LIMIT 1'
    )
      .bind(meetingId, user.id)
      .first();

    if (existing) {
      await env.DB.prepare(
        'UPDATE meeting_participants SET rsvp_status = ?, responded_at = ? WHERE meeting_id = ? AND staff_id = ?'
      )
        .bind(rsvp, ts, meetingId, user.id)
        .run();
    } else {
      await env.DB.prepare(
        `INSERT INTO meeting_participants (id, meeting_id, staff_id, rsvp_status, attendance_status, responded_at)
         VALUES (?, ?, ?, ?, 'pending', ?)`
      )
        .bind(newId('mp'), meetingId, user.id, rsvp, ts)
        .run();
    }

    await logActivity(env, {
      entityType: 'meeting',
      entityId: meetingId,
      actor: user,
      action: 'meeting_rsvp',
      details: { rsvpStatus: rsvp },
    });

    const updated = await loadMeetingById(env, meetingId);
    return jsonOk({ meeting: updated });
  }

  const attendanceMatch = path.match(/^\/api\/meetings\/([^/]+)\/attendance$/);
  if (attendanceMatch && request.method === 'POST') {
    const meetingId = decodeURIComponent(attendanceMatch[1]!);
    const body = await parseJsonBody<{
      records?: Array<{ staffId: string; attendanceStatus: AttendanceStatus }>;
    }>(request);

    if (!Array.isArray(body.records)) {
      throw new ApiError(400, 'Attendance records array is required.');
    }

    for (const rec of body.records) {
      if (!['pending', 'present', 'late', 'absent', 'excused'].includes(rec.attendanceStatus)) {
        continue;
      }
      await env.DB.prepare(
        'UPDATE meeting_participants SET attendance_status = ? WHERE meeting_id = ? AND staff_id = ?'
      )
        .bind(rec.attendanceStatus, meetingId, rec.staffId)
        .run();
    }

    await logActivity(env, {
      entityType: 'meeting',
      entityId: meetingId,
      actor: user,
      action: 'meeting_attendance_updated',
      details: { count: body.records.length },
    });

    const updated = await loadMeetingById(env, meetingId);
    return jsonOk({ meeting: updated });
  }

  const spawnMatch = path.match(/^\/api\/meetings\/([^/]+)\/spawn-tasks$/);
  if (spawnMatch && request.method === 'POST') {
    const meetingId = decodeURIComponent(spawnMatch[1]!);
    const meeting = await loadMeetingById(env, meetingId);
    if (!meeting) throw new ApiError(404, 'Meeting not found.');

    const { byId: staffById } = await loadAllStaff(env);
    const ts = nowIso();
    const createdTaskIds: string[] = [];
    const updatedActionItems: MeetingActionItem[] = [];

    for (const item of meeting.actionItems) {
      if (item.convertedTaskId) {
        updatedActionItems.push(item);
        continue;
      }
      const assignee = staffById.get(item.assigneeId);
      const ownerId = assignee ? assignee.id : user.id;
      const flags = quadrantToFlags(item.quadrant || 'Q2');
      const quadrant = computeQuadrant(flags.isUrgent, flags.isImportant);
      const taskId = newId('task');
      const isDelegated = ownerId !== user.id;

      await env.DB.prepare(
        `INSERT INTO tasks
         (id, title, description, department, is_urgent, is_important, quadrant, status, owner_id, delegated_by_id, delegation_status, delegation_note, reviewer_id, approver_id, requires_approval, approval_status, deadline_at, milestone_id, source_meeting_id, source_coordination_id, linked_doc_url, checklist_json, progress, escalated_level, last_escalated_at, completed_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'backlog', ?, ?, ?, ?, ?, NULL, 0, 'not_required', ?, NULL, ?, NULL, NULL, '[]', 0, 0, NULL, NULL, ?, ?)`
      )
        .bind(
          taskId,
          item.title,
          `Action item from meeting: ${meeting.title}`,
          item.department || meeting.department,
          flags.isUrgent ? 1 : 0,
          flags.isImportant ? 1 : 0,
          quadrant,
          ownerId,
          isDelegated ? user.id : null,
          isDelegated ? 'pending_acceptance' : 'none',
          `Spawned from meeting "${meeting.title}"`,
          meeting.organizerId,
          item.deadlineAt || null,
          meeting.id,
          ts,
          ts
        )
        .run();

      createdTaskIds.push(taskId);
      updatedActionItems.push({
        ...item,
        assigneeName: staffById.get(ownerId)?.fullName ?? item.assigneeName,
        convertedTaskId: taskId,
      });

      if (ownerId !== user.id) {
        await notifyAndMaybeEmail(env, {
          recipientId: ownerId,
          actorId: user.id,
          type: 'task_delegated',
          severity: quadrant === 'Q1' ? 'high' : 'medium',
          title: `Meeting Action Assigned (${quadrant}): ${item.title}`,
          message: `From meeting "${meeting.title}" — ${user.fullName} assigned this action item to you.`,
          entityType: 'task',
          entityId: taskId,
          actionUrl: 'tasks',
        });
      }
    }

    await env.DB.prepare('UPDATE meetings SET action_items_json = ?, updated_at = ? WHERE id = ?')
      .bind(JSON.stringify(updatedActionItems), ts, meetingId)
      .run();

    await logActivity(env, {
      entityType: 'meeting',
      entityId: meetingId,
      actor: user,
      action: 'meeting_action_items_converted',
      details: { createdCount: createdTaskIds.length, createdTaskIds },
    });

    const refreshed = await loadMeetingById(env, meetingId);
    return jsonOk({ meeting: refreshed, createdTaskIds });
  }

  const itemMatch = path.match(/^\/api\/meetings\/([^/]+)$/);
  if (itemMatch && request.method === 'PATCH') {
    const meetingId = decodeURIComponent(itemMatch[1]!);
    const existing = await loadMeetingById(env, meetingId);
    if (!existing) throw new ApiError(404, 'Meeting not found.');

    const body = await parseJsonBody<{
      title?: string;
      scheduledAt?: string;
      durationMinutes?: number;
      location?: string;
      meetUrl?: string;
      status?: MeetingStatus;
      agenda?: MeetingAgendaItem[];
      prepDocs?: Array<{ title: string; url: string }>;
      minutesSummary?: string;
      decisions?: string[];
      actionItems?: Array<{
        id?: string;
        title: string;
        assigneeId: string;
        department: InzanDepartment;
        deadlineAt?: string | null;
        quadrant?: Quadrant;
        convertedTaskId?: string | null;
      }>;
    }>(request);

    const { byId: staffById } = await loadAllStaff(env);
    const nextPrepDocs: MeetingPrepDoc[] = Array.isArray(body.prepDocs)
      ? body.prepDocs.map((d) => {
          const parsed = parseGoogleResourceUrl(d.url);
          return {
            title: d.title?.trim() || parsed.label,
            url: parsed.valid ? parsed.normalizedUrl : d.url,
            sourceType: parsed.sourceType,
            embedUrl: parsed.embedUrl,
          };
        })
      : existing.prepDocs;

    const nextActionItems: MeetingActionItem[] = Array.isArray(body.actionItems)
      ? body.actionItems
          .filter((a) => a && a.title?.trim())
          .map((a, idx) => ({
            id: a.id || `ai-${Date.now()}-${idx}`,
            title: a.title.trim(),
            assigneeId: a.assigneeId || user.id,
            assigneeName: staffById.get(a.assigneeId || user.id)?.fullName,
            department: a.department || existing.department,
            deadlineAt: a.deadlineAt ?? null,
            quadrant: a.quadrant || 'Q2',
            convertedTaskId: a.convertedTaskId ?? null,
          }))
      : existing.actionItems;

    const ts = nowIso();
    await env.DB.prepare(
      `UPDATE meetings
       SET title = ?, scheduled_at = ?, duration_minutes = ?, location = ?, meet_url = ?, status = ?, agenda_json = ?, prep_docs_json = ?, minutes_summary = ?, decisions_json = ?, action_items_json = ?, updated_at = ?
       WHERE id = ?`
    )
      .bind(
        typeof body.title === 'string' && body.title.trim() ? body.title.trim() : existing.title,
        body.scheduledAt || existing.scheduledAt,
        body.durationMinutes !== undefined ? Number(body.durationMinutes) : existing.durationMinutes,
        body.location !== undefined ? body.location.trim() : existing.location,
        body.meetUrl !== undefined ? body.meetUrl.trim() : existing.meetUrl,
        body.status || existing.status,
        JSON.stringify(body.agenda ?? existing.agenda),
        JSON.stringify(nextPrepDocs),
        body.minutesSummary !== undefined ? body.minutesSummary : existing.minutesSummary,
        JSON.stringify(body.decisions ?? existing.decisions),
        JSON.stringify(nextActionItems),
        ts,
        meetingId
      )
      .run();

    await logActivity(env, {
      entityType: 'meeting',
      entityId: meetingId,
      actor: user,
      action: 'meeting_updated',
      details: { status: body.status || existing.status },
    });

    const refreshed = await loadMeetingById(env, meetingId);
    return jsonOk({ meeting: refreshed });
  }

  return null;
}
