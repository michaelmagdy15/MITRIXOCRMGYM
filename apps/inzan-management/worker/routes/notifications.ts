import { loadAllStaff, mapNotificationRow } from '../db';
import { ApiError, jsonOk, type RequestContext } from '../env';
import { runEscalationSweep } from '../notifications';

export async function handleNotificationRoutes(
  request: Request,
  path: string,
  ctx: RequestContext
): Promise<Response | null> {
  const { env, user } = ctx;

  if (path === '/api/notifications' && request.method === 'GET') {
    const { byId: staffById } = await loadAllStaff(env);
    const rows = await env.DB.prepare(
      'SELECT * FROM notifications WHERE recipient_id = ? ORDER BY created_at DESC LIMIT 60'
    )
      .bind(user.id)
      .all<Record<string, unknown>>();

    const notifications = (rows.results ?? []).map((r) => mapNotificationRow(r, staffById));
    return jsonOk({ notifications });
  }

  if (path === '/api/notifications/read-all' && request.method === 'POST') {
    await env.DB.prepare('UPDATE notifications SET is_read = 1 WHERE recipient_id = ? AND is_read = 0')
      .bind(user.id)
      .run();
    return jsonOk({ ok: true });
  }

  const readMatch = path.match(/^\/api\/notifications\/([^/]+)\/read$/);
  if (readMatch && request.method === 'POST') {
    const notifId = decodeURIComponent(readMatch[1]!);
    await env.DB.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND recipient_id = ?')
      .bind(notifId, user.id)
      .run();
    return jsonOk({ ok: true });
  }

  if (path === '/api/admin/run-escalations' && request.method === 'POST') {
    if (user.roleLevel !== 'executive' && user.roleLevel !== 'manager') {
      throw new ApiError(403, 'Only executives or managers can trigger escalation sweeps.');
    }
    const result = await runEscalationSweep(env);
    return jsonOk(result);
  }

  return null;
}
