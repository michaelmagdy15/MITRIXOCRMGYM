import { getCairoDateParts } from '../shared/masterAnalytics';
import type { StaffMember } from '../shared/types';
import { loadAllStaff } from './db';
import { newId, nowIso, type Env, type RequestContext } from './env';
import { notifyAndMaybeEmail } from './notifications';

export interface RenewalBucketSpec {
  bucket: 'd1' | 'd7' | 'd14' | 'd30';
  quadrant: 'Q1' | 'Q2';
  slaHours: number;
  label: string;
}

export interface RenewalSweepResult {
  scannedActive: number;
  candidatesFound: number;
  tasksCreated: number;
  skippedExisting: number;
  buckets: {
    d1: number;
    d7: number;
    d14: number;
    d30: number;
  };
}

export function classifyRenewalBucket(daysLeft: number): RenewalBucketSpec | null {
  if (!Number.isFinite(daysLeft) || daysLeft < 0 || daysLeft > 30) return null;
  if (daysLeft <= 1) {
    return { bucket: 'd1', quadrant: 'Q1', slaHours: 24, label: 'Expires within 24h' };
  }
  if (daysLeft <= 7) {
    return { bucket: 'd7', quadrant: 'Q1', slaHours: 48, label: 'Expires within 7d' };
  }
  if (daysLeft <= 14) {
    return { bucket: 'd14', quadrant: 'Q2', slaHours: 96, label: 'Expires within 14d' };
  }
  return { bucket: 'd30', quadrant: 'Q2', slaHours: 168, label: 'Expires within 30d' };
}

export function buildRenewalTaskMarker(memberId: string, expiryDate: string, bucket: string): string {
  return `[RENEWAL:${memberId}:${expiryDate}:${bucket}]`;
}

function parseIsoDay(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  return /^\d{4}-\d{2}-\d{2}/.test(trimmed) ? trimmed.slice(0, 10) : '';
}

function resolveSalesOwner(
  rawRepName: string,
  staffList: StaffMember[],
  fallbackActor?: RequestContext['user']
): StaffMember | null {
  const active = staffList.filter((s) => s.active);
  const query = rawRepName.trim().toLowerCase();
  if (query && !/^system|admin$/i.test(query)) {
    const matched = active.find((s) => {
      const full = s.fullName.toLowerCase();
      return full === query || full.includes(query) || query.includes(full);
    });
    if (matched) return matched;
  }
  return (
    active.find((s) => s.jobTitle === 'Sales Manager') ||
    active.find((s) => s.department === 'Sales') ||
    fallbackActor ||
    active.find((s) => s.roleLevel === 'executive') ||
    null
  );
}

export async function runRenewalFollowupSweep(
  env: Env,
  actor?: RequestContext['user']
): Promise<RenewalSweepResult> {
  const result: RenewalSweepResult = {
    scannedActive: 0,
    candidatesFound: 0,
    tasksCreated: 0,
    skippedExisting: 0,
    buckets: { d1: 0, d7: 0, d14: 0, d30: 0 },
  };

  if (!env.CRM_DB) return result;

  const [{ list: staffList }, clientRows, openRenewalTasks] = await Promise.all([
    loadAllStaff(env),
    env.CRM_DB.prepare("SELECT doc_id, data FROM fs_docs WHERE col_path = 'clients'")
      .all<{ doc_id: string; data: string }>()
      .catch(() => ({ results: [] })),
    env.DB.prepare("SELECT description FROM tasks WHERE status != 'completed' AND description LIKE '%[RENEWAL:%'")
      .all<{ description: string }>()
      .catch(() => ({ results: [] })),
  ]);

  const existingMarkers = new Set<string>();
  const markerRegex = /\[RENEWAL:[^\]]+\]/g;
  for (const row of openRenewalTasks.results ?? []) {
    const matches = String(row.description ?? '').match(markerRegex);
    if (matches) {
      for (const m of matches) existingMarkers.add(m);
    }
  }

  const cairo = getCairoDateParts();
  const todayMs = Date.parse(`${cairo.todayIso}T00:00:00Z`) || Date.now();
  const fallbackActor =
    actor || staffList.find((s) => s.active && s.roleLevel === 'executive') || staffList[0];

  const createdPerOwner = new Map<string, { owner: StaffMember; count: number; urgentCount: number }>();
  const MAX_TASKS_PER_SWEEP = 40;

  for (const row of clientRows.results ?? []) {
    let c: Record<string, unknown>;
    try {
      c = JSON.parse(row.data) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (c.mergedInto || String(c.status || '').trim() !== 'Active') continue;
    result.scannedActive += 1;

    const expiryDate = parseIsoDay(c.membershipExpiry ?? c.expiryDate ?? c.endDate);
    if (!expiryDate) continue;
    const expMs = Date.parse(`${expiryDate}T00:00:00Z`);
    if (!Number.isFinite(expMs)) continue;

    const daysLeft = Math.round((expMs - todayMs) / (24 * 60 * 60 * 1000));
    const spec = classifyRenewalBucket(daysLeft);
    if (!spec) continue;

    result.candidatesFound += 1;
    const rawMemberId = c.memberId;
    const memberId =
      (typeof rawMemberId === 'string' || typeof rawMemberId === 'number') && String(rawMemberId).trim()
        ? String(rawMemberId).trim()
        : row.doc_id;
    const marker = buildRenewalTaskMarker(memberId, expiryDate, spec.bucket);
    if (existingMarkers.has(marker)) {
      result.skippedExisting += 1;
      continue;
    }

    if (result.tasksCreated >= MAX_TASKS_PER_SWEEP) continue;

    const owner = resolveSalesOwner(
      String(c.salesName || c.assignedSales || c.salesRep || ''),
      staffList,
      actor
    );
    if (!owner) continue;

    const memberName = String(c.name || c.fullName || 'Member').trim();
    const memberPhone = String(c.phone || c.mobile || 'no phone').trim();
    const packageName = String(c.packageName || c.currentPackage || 'Membership').trim();
    const now = nowIso();
    const taskId = newId('tsk');
    const deadlineIso = new Date(Date.now() + spec.slaHours * 60 * 60 * 1000).toISOString();
    const title = `Renewal (${spec.bucket.toUpperCase()}): ${memberName} — Exp ${expiryDate}`;
    const description =
      `${spec.label}. Member: ${memberName} (${memberPhone}) on "${packageName}" expires ${expiryDate}.\n` +
      `Contact via WhatsApp/Call and record renewal in CRM before expiry.\n${marker}`;

    await env.DB.prepare(
      `INSERT INTO tasks (
         id, title, description, department, is_urgent, is_important, quadrant, status,
         owner_id, delegated_by_id, delegation_status, deadline_at, progress, created_at, updated_at
       ) VALUES (?, ?, ?, 'Sales', ?, 1, ?, 'backlog', ?, ?, 'accepted', ?, 0, ?, ?)`
    )
      .bind(
        taskId,
        title,
        description,
        spec.quadrant === 'Q1' ? 1 : 0,
        spec.quadrant,
        owner.id,
        fallbackActor?.id ?? owner.id,
        deadlineIso,
        now,
        now
      )
      .run();

    existingMarkers.add(marker);
    result.tasksCreated += 1;
    result.buckets[spec.bucket] += 1;

    const summary = createdPerOwner.get(owner.id) ?? { owner, count: 0, urgentCount: 0 };
    summary.count += 1;
    if (spec.quadrant === 'Q1') summary.urgentCount += 1;
    createdPerOwner.set(owner.id, summary);
  }

  for (const { owner, count, urgentCount } of createdPerOwner.values()) {
    await notifyAndMaybeEmail(env, {
      recipientId: owner.id,
      recipientEmail: owner.email,
      recipientName: owner.fullName,
      actorId: actor?.id ?? null,
      type: 'task_assigned',
      severity: urgentCount > 0 ? 'high' : 'medium',
      title: `${count} Renewal Follow-Up Task${count === 1 ? '' : 's'} Assigned`,
      message: `Automated Renewal Engine assigned ${count} expiring member follow-up${count === 1 ? '' : 's'} (${urgentCount} urgent Q1). Check Tasks → Sales.`,
      entityType: 'task',
      actionUrl: 'tasks',
      sendEmailIfConfigured: urgentCount > 0,
    });
  }

  return result;
}
