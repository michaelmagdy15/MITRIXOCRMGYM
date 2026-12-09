import {
  canUserAccessDriveItem,
  computeMonthlyPlanCompliance,
} from '../../shared/driveVault';
import { getCairoDateParts } from '../../shared/masterAnalytics';
import type { DriveSyncStatus, DriveVaultItem } from '../../shared/types';
import { ApiError, jsonOk, type RequestContext } from '../env';
import { syncDriveWorkspace } from '../driveSync';
import { logActivity } from '../notifications';

function mapDriveRow(row: Record<string, unknown>): DriveVaultItem {
  return {
    googleFileId: String(row.google_file_id),
    name: String(row.name),
    mimeType: String(row.mime_type),
    department: String(row.department) as DriveVaultItem['department'],
    pillar: String(row.pillar),
    subfolderPath: String(row.subfolder_path ?? ''),
    webViewLink: String(row.web_view_link),
    embedUrl: row.embed_url ? String(row.embed_url) : null,
    sizeBytes: Number(row.size_bytes ?? 0),
    modifiedTime: String(row.modified_time),
    ownerEmail: row.owner_email ? String(row.owner_email) : null,
    sensitivity: String(row.sensitivity) as DriveVaultItem['sensitivity'],
    pinned: Number(row.pinned ?? 0) === 1,
    syncedAt: String(row.synced_at),
  };
}

export async function handleDriveVaultRoutes(
  request: Request,
  path: string,
  ctx: RequestContext
): Promise<Response | null> {
  const { env, user } = ctx;

  if (path === '/api/drive/vault' && request.method === 'GET') {
    const url = new URL(request.url);
    const deptFilter = (url.searchParams.get('department') || '').trim();
    const pillarFilter = (url.searchParams.get('pillar') || '').trim();
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    const pinnedOnly = url.searchParams.get('pinned') === 'true';

    const [itemsRes, stateRow] = await Promise.all([
      env.DB.prepare(
        `SELECT * FROM drive_sync_items ORDER BY pinned DESC, modified_time DESC`
      )
        .all<Record<string, unknown>>()
        .catch(() => ({ results: [] })),
      env.DB.prepare("SELECT * FROM drive_sync_state WHERE id = 'workspace'")
        .first<Record<string, unknown>>()
        .catch(() => null),
    ]);

    const allPermitted = (itemsRes.results ?? [])
      .map(mapDriveRow)
      .filter((item) => canUserAccessDriveItem(user, item));

    const departmentCounts: Record<string, number> = {};
    const pillarCounts: Record<string, number> = {};
    for (const item of allPermitted) {
      departmentCounts[item.department] = (departmentCounts[item.department] ?? 0) + 1;
      pillarCounts[item.pillar] = (pillarCounts[item.pillar] ?? 0) + 1;
    }

    const filtered = allPermitted.filter((item) => {
      if (deptFilter && deptFilter !== 'all' && item.department !== deptFilter) return false;
      if (pillarFilter && pillarFilter !== 'all' && item.pillar !== pillarFilter) return false;
      if (pinnedOnly && !item.pinned) return false;
      if (q) {
        const hay = `${item.name} ${item.department} ${item.pillar} ${item.subfolderPath}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const cairo = getCairoDateParts();
    const planCompliance = computeMonthlyPlanCompliance(allPermitted, cairo.monthKey);

    const status: DriveSyncStatus = {
      rootFolderId: String(
        stateRow?.root_folder_id || env.DRIVE_ROOT_FOLDER_ID || '1Iz02lM9nf0-Ir8Q5dDXmEdcNHxBPrLPj'
      ),
      mode: String(stateRow?.mode || 'seeded_catalog'),
      lastSyncedAt: stateRow?.last_synced_at ? String(stateRow.last_synced_at) : null,
      itemCount: allPermitted.length,
      lastError: stateRow?.last_error ? String(stateRow.last_error) : null,
      serviceAccountConfigured: Boolean(env.GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON?.trim()),
    };

    return jsonOk({
      items: filtered,
      pinnedItems: allPermitted.filter((i) => i.pinned).slice(0, 14),
      departmentCounts,
      pillarCounts,
      planCompliance,
      status,
    });
  }

  if (path === '/api/drive/contextual' && request.method === 'GET') {
    const context = (new URL(request.url).searchParams.get('context') || 'checklists').trim().toLowerCase();
    const itemsRes = await env.DB.prepare(
      `SELECT * FROM drive_sync_items ORDER BY pinned DESC, modified_time DESC`
    )
      .all<Record<string, unknown>>()
      .catch(() => ({ results: [] }));

    const permitted = (itemsRes.results ?? []).map(mapDriveRow).filter((item) => canUserAccessDriveItem(user, item));

    const matchRules: Record<string, (it: DriveVaultItem) => boolean> = {
      checklists: (it) =>
        it.department === 'Operations' ||
        /checklist|opening|closing|sop|playbook|facility|housekeeping|shift/i.test(`${it.name} ${it.pillar} ${it.subfolderPath}`),
      incidents: (it) =>
        it.department === 'Operations' ||
        it.department === 'Legal' ||
        /incident|safety|emergency|maintenance|locker|policy|sop/i.test(`${it.name} ${it.pillar} ${it.subfolderPath}`),
      cases: (it) =>
        it.department === 'Experience' ||
        it.department === 'Finance' ||
        /complaint|refund|policy|experience|crm|client|case/i.test(`${it.name} ${it.pillar} ${it.subfolderPath}`),
      refunds: (it) =>
        it.department === 'Finance' ||
        it.department === 'Legal' ||
        /refund|freeze|policy|agreement|terms|finance/i.test(`${it.name} ${it.pillar} ${it.subfolderPath}`),
      sales: (it) => it.department === 'Sales' || /sales|commission|target|corporate|pricing/i.test(it.name),
      fitness: (it) => it.department === 'Fitness' || /pt|class|coach|instructor|nutrition|fitness/i.test(it.name),
    };

    const matcher = matchRules[context] ?? matchRules.checklists!;
    const matched = permitted.filter(matcher).slice(0, 6);
    return jsonOk({ items: matched });
  }

  if (path === '/api/drive/sync' && request.method === 'POST') {
    if (user.roleLevel === 'staff') {
      throw new ApiError(403, 'Only executives or department managers can trigger a Drive workspace sync.');
    }
    const result = await syncDriveWorkspace(env);
    await logActivity(env, {
      entityType: 'drive_sync',
      entityId: 'workspace',
      actor: user,
      action: result.configured ? 'live_synced' : 'checked_catalog',
      details: result,
    });
    return jsonOk(result);
  }

  return null;
}
