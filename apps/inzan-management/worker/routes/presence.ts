import {
  isPresenceActive,
  sanitizePresenceInput,
  type LiveActivityItem,
  type PresenceRecord,
} from '../../shared/presence';
import { jsonOk, nowIso, parseJsonBody, type RequestContext } from '../env';
import { logActivity } from '../notifications';

function safeParseDetails(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'string' || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export async function handlePresenceRoutes(
  request: Request,
  path: string,
  ctx: RequestContext
): Promise<Response | null> {
  const { env, user } = ctx;

  if (path === '/api/presence/heartbeat' && request.method === 'POST') {
    const body = await parseJsonBody<{
      activeView?: unknown;
      entityTitle?: unknown;
      logOpen?: unknown;
    }>(request).catch(() => ({}));

    const { activeView, entityTitle, logOpen } = sanitizePresenceInput(body || {});
    const lastSeenAt = nowIso();

    await env.DB.prepare(
      `INSERT INTO staff_presence (staff_id, full_name, department, job_title, active_view, entity_title, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(staff_id) DO UPDATE SET
         full_name = excluded.full_name,
         department = excluded.department,
         job_title = excluded.job_title,
         active_view = excluded.active_view,
         entity_title = excluded.entity_title,
         last_seen_at = excluded.last_seen_at`
    )
      .bind(
        user.id,
        user.fullName,
        user.department,
        user.jobTitle || '',
        activeView,
        entityTitle,
        lastSeenAt
      )
      .run();

    if (logOpen && entityTitle) {
      await logActivity(env, {
        entityType: 'workspace',
        entityId: activeView,
        actor: user,
        action: 'opened',
        details: {
          activeView,
          entityTitle,
          department: user.department,
        },
      });
    }

    return jsonOk({ ok: true, lastSeenAt });
  }

  if (path === '/api/presence/live' && request.method === 'GET') {
    const now = Date.now();
    const [presenceRes, activityRes] = await Promise.all([
      env.DB.prepare('SELECT * FROM staff_presence ORDER BY last_seen_at DESC').all<
        Record<string, unknown>
      >(),
      env.DB.prepare('SELECT * FROM activity_logs ORDER BY created_at DESC LIMIT 20').all<
        Record<string, unknown>
      >(),
    ]);

    const activeStaff: PresenceRecord[] = (presenceRes.results ?? [])
      .filter((row) => isPresenceActive(String(row.last_seen_at || ''), now))
      .map((row) => ({
        staffId: String(row.staff_id || ''),
        fullName: String(row.full_name || ''),
        department: String(row.department || ''),
        jobTitle: String(row.job_title || ''),
        activeView: String(row.active_view || 'dashboard'),
        entityTitle: String(row.entity_title || ''),
        lastSeenAt: String(row.last_seen_at || ''),
      }));

    const recentActivity: LiveActivityItem[] = (activityRes.results ?? []).map((row) => ({
      id: String(row.id || ''),
      entityType: String(row.entity_type || ''),
      entityId: String(row.entity_id || ''),
      actorName: String(row.actor_name || 'Staff'),
      action: String(row.action || ''),
      details: safeParseDetails(row.details_json),
      createdAt: String(row.created_at || ''),
    }));

    return jsonOk({
      activeStaff,
      recentActivity,
      serverTime: new Date(now).toISOString(),
    });
  }

  return null;
}
