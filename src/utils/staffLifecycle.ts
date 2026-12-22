/**
 * Shared staff lifecycle rules for Working / Non-Working status,
 * Archive (soft removal preserving all history), Restore, and Hard Delete (empty accounts only).
 */

export interface StaffLike {
  id: string;
  name?: string;
  email?: string;
  role?: string;
  status?: string;
  lastSeen?: string | null;
  archivedAt?: string | null;
  archivedBy?: string | null;
  archivedByName?: string | null;
  archivedReason?: string | null;
  disabled?: boolean;
  accountDeleted?: boolean;
  isPending?: boolean;
}

export interface StaffHistoryCounts {
  attendance: number;
  classSchedules: number;
  sessions: number;
  payments: number;
  notes: number;
  auditLogs: number;
  assignedClients: number;
  tasks: number;
}

export interface StaffHistorySummary {
  userId: string;
  hasSignedIn: boolean;
  lastSeen: string | null;
  counts: StaffHistoryCounts;
  totalRecords: number;
  canDelete: boolean;
  reasons: string[];
}

export function isArchivedStaff(user?: Partial<StaffLike> | null): boolean {
  if (!user) return false;
  const st = String(user.status || '').toLowerCase().trim();
  return (
    Boolean(user.archivedAt) ||
    st === 'nonworking' ||
    st === 'archived' ||
    st === 'disabled' ||
    user.disabled === true
  );
}

export function isActiveStaff(user?: Partial<StaffLike> | null): boolean {
  if (!user) return false;
  if (user.accountDeleted === true) return false;
  return !isArchivedStaff(user);
}

export function getStaffStatusLabel(user?: Partial<StaffLike> | null): 'Working' | 'Non-Working' {
  return isArchivedStaff(user) ? 'Non-Working' : 'Working';
}

export function evaluateStaffDeleteEligibility(
  user: Partial<StaffLike>,
  counts: Partial<StaffHistoryCounts>
): { canDelete: boolean; reasons: string[]; totalRecords: number } {
  const safe: StaffHistoryCounts = {
    attendance: Math.max(0, Number(counts.attendance || 0)),
    classSchedules: Math.max(0, Number(counts.classSchedules || 0)),
    sessions: Math.max(0, Number(counts.sessions || 0)),
    payments: Math.max(0, Number(counts.payments || 0)),
    notes: Math.max(0, Number(counts.notes || 0)),
    auditLogs: Math.max(0, Number(counts.auditLogs || 0)),
    assignedClients: Math.max(0, Number(counts.assignedClients || 0)),
    tasks: Math.max(0, Number(counts.tasks || 0)),
  };

  const reasons: string[] = [];
  if (user.lastSeen && String(user.lastSeen).trim().length > 0) {
    reasons.push('Account has signed in before');
  }
  if (safe.attendance > 0) reasons.push(`${safe.attendance} attendance record${safe.attendance === 1 ? '' : 's'}`);
  if (safe.classSchedules > 0) reasons.push(`${safe.classSchedules} class schedule${safe.classSchedules === 1 ? '' : 's'}`);
  if (safe.sessions > 0) reasons.push(`${safe.sessions} PT session${safe.sessions === 1 ? '' : 's'}`);
  if (safe.payments > 0) reasons.push(`${safe.payments} payment${safe.payments === 1 ? '' : 's'}`);
  if (safe.notes > 0) reasons.push(`${safe.notes} note${safe.notes === 1 ? '' : 's'}`);
  if (safe.auditLogs > 0) reasons.push(`${safe.auditLogs} audit log entr${safe.auditLogs === 1 ? 'y' : 'ies'}`);
  if (safe.assignedClients > 0) reasons.push(`${safe.assignedClients} assigned member${safe.assignedClients === 1 ? '' : 's'}/lead${safe.assignedClients === 1 ? '' : 's'}`);
  if (safe.tasks > 0) reasons.push(`${safe.tasks} task${safe.tasks === 1 ? '' : 's'}`);

  const totalRecords =
    safe.attendance +
    safe.classSchedules +
    safe.sessions +
    safe.payments +
    safe.notes +
    safe.auditLogs +
    safe.assignedClients +
    safe.tasks;

  return {
    canDelete: reasons.length === 0,
    reasons,
    totalRecords,
  };
}

export function buildArchiveUserPayload(
  actor: { id?: string; name?: string; email?: string },
  reason?: string,
  nowIso = new Date().toISOString()
) {
  return {
    status: 'nonworking' as const,
    archivedAt: nowIso,
    archivedBy: actor.id || 'system',
    archivedByName: actor.name || actor.email || 'Admin',
    archivedReason: (reason || 'Archived from staff roster').trim(),
    excludeFromSalesLeaderboard: true,
  };
}

export function buildRestoreUserPayload() {
  return {
    status: 'working' as const,
    archivedAt: null as any,
    archivedBy: null as any,
    archivedByName: null as any,
    archivedReason: null as any,
    excludeFromSalesLeaderboard: false,
  };
}

export function formatHistoricalUserLabel(
  value: string | undefined | null,
  users?: ReadonlyArray<StaffLike> | null,
  fallback = '—'
): string {
  if (!value || typeof value !== 'string') return fallback;
  if (!Array.isArray(users) || users.length === 0) return value;
  const user = users.find((u) => u && u.id === value);
  if (user) {
    const base = user.name || user.email || fallback;
    return isArchivedStaff(user) ? `${base} (Archived)` : base;
  }
  const byName = users.find(
    (u) => u && u.name && u.name.trim().toLowerCase() === value.trim().toLowerCase()
  );
  if (byName && isArchivedStaff(byName)) {
    return `${byName.name || value} (Archived)`;
  }
  return value;
}
