export type InstructorRange = 'today' | 'week' | 'next_week';
export type RosterBookingStatus = 'booked' | 'attended' | 'no-show' | 'cancelled';
export type RosterPaymentStatus = 'paid' | 'unpaid' | 'partially_paid' | 'covered_by_package';

export const ATTENDANCE_OPEN_BEFORE_MS = 30 * 60 * 1000;
export const ATTENDANCE_CLOSE_AFTER_MS = 120 * 60 * 1000;

export const INSTRUCTOR_ONLY_FORBIDDEN_COLS = new Set([
  'clients',
  'payments',
  'leads',
  'debtors',
  'auditLogs',
  'pendingAccounts',
  'passwordResetRequests',
  'privateConfig',
  'payoutRecords',
  'userTargets',
  'targets',
]);

export function isStaffAccountInactive(userData: Record<string, unknown> | null | undefined): boolean {
  if (!userData) return true;
  if (userData.disabled === true || userData.accountDeleted === true) return true;
  const status = String(userData.status || '').toLowerCase().trim();
  if (status === 'nonworking' || status === 'archived' || status === 'disabled' || status === 'deleted') {
    return true;
  }
  const archivedAt = userData.archivedAt;
  if (typeof archivedAt === 'string' && archivedAt.trim().length > 0) return true;
  return false;
}

export function isInstructorOrCoach(role?: string | null): boolean {
  const r = String(role || '').toLowerCase().trim();
  return r === 'coach' || r === 'instructor';
}

export function sessionOwnedByInstructor(
  sessionData: Record<string, unknown> | null | undefined,
  identity: { uid: string; coachId?: string }
): boolean {
  if (!sessionData) return false;
  const instructorId = String(sessionData.instructorId || '').trim();
  if (!instructorId) return false;
  if (identity.uid && instructorId === identity.uid.trim()) return true;
  if (identity.coachId && instructorId === identity.coachId.trim()) return true;
  return false;
}

export function toCairoYmdWorker(date: Date): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Cairo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // fallback
  }
  return date.toISOString().slice(0, 10);
}

export function getInstructorDateRange(
  range: string | null | undefined,
  now = new Date()
): { range: InstructorRange; from: string; to: string } {
  const cleanRange: InstructorRange =
    range === 'today' ? 'today' : range === 'next_week' ? 'next_week' : 'week';
  const todayStr = toCairoYmdWorker(now);
  const [y, m, d] = todayStr.split('-').map(Number);
  const anchor = new Date(Date.UTC(y, (m || 1) - 1, d || 1));

  if (cleanRange === 'today') {
    return { range: 'today', from: todayStr, to: todayStr };
  }
  const dayOfWeek = anchor.getUTCDay(); // 0 = Sunday
  const sunday = new Date(anchor);
  sunday.setUTCDate(anchor.getUTCDate() - dayOfWeek + (cleanRange === 'next_week' ? 7 : 0));
  const saturday = new Date(sunday);
  saturday.setUTCDate(sunday.getUTCDate() + 6);
  return {
    range: cleanRange,
    from: sunday.toISOString().slice(0, 10),
    to: saturday.toISOString().slice(0, 10),
  };
}

export function getSessionYmdCairo(sessionData: Record<string, unknown>): string {
  const explicit = typeof sessionData.date === 'string' ? sessionData.date.trim() : '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(explicit)) return explicit;
  const startRaw = typeof sessionData.startTime === 'string' ? sessionData.startTime : '';
  const ms = startRaw ? Date.parse(startRaw) : NaN;
  if (Number.isFinite(ms)) return toCairoYmdWorker(new Date(ms));
  return '';
}

export function checkAttendanceWindow(
  sessionData: Record<string, unknown>,
  nowMs = Date.now()
): { allowed: boolean; reason?: string; opensAtMs: number; closesAtMs: number } {
  if (String(sessionData.status || '').toLowerCase() === 'cancelled') {
    return { allowed: false, reason: 'This session has been cancelled.', opensAtMs: 0, closesAtMs: 0 };
  }
  const startRaw = typeof sessionData.startTime === 'string' ? sessionData.startTime : '';
  const endRaw = typeof sessionData.endTime === 'string' ? sessionData.endTime : '';
  const startMs = startRaw ? Date.parse(startRaw) : NaN;
  if (!Number.isFinite(startMs)) {
    return { allowed: false, reason: 'Session start time is missing or invalid.', opensAtMs: 0, closesAtMs: 0 };
  }
  const rawEndMs = endRaw ? Date.parse(endRaw) : NaN;
  const endMs = Number.isFinite(rawEndMs) && rawEndMs >= startMs ? rawEndMs : startMs + 60 * 60 * 1000;
  const opensAtMs = startMs - ATTENDANCE_OPEN_BEFORE_MS;
  const closesAtMs = endMs + ATTENDANCE_CLOSE_AFTER_MS;

  if (nowMs < opensAtMs) {
    return {
      allowed: false,
      reason: 'Attendance opens 30 minutes before class starts.',
      opensAtMs,
      closesAtMs,
    };
  }
  if (nowMs > closesAtMs) {
    return {
      allowed: false,
      reason: 'Attendance window closed 2 hours after class ended.',
      opensAtMs,
      closesAtMs,
    };
  }
  return { allowed: true, opensAtMs, closesAtMs };
}

export function deriveRosterPaymentStatusWorker(input: {
  sessionPrice: number;
  classType?: string;
  bookingPaymentStatus?: string;
  hasActivePackage?: boolean;
  amountPaid?: number;
}): RosterPaymentStatus {
  const price = Math.max(0, Number(input.sessionPrice || 0));
  const isFree = price === 0 || String(input.classType || '').toLowerCase() === 'free';
  const bps = String(input.bookingPaymentStatus || '').toLowerCase().trim();
  const paid = Math.max(0, Number(input.amountPaid || 0));

  if (bps === 'completed' || bps === 'paid') return 'paid';
  if (isFree) return 'covered_by_package';
  if (price > 0 && paid >= price) return 'paid';
  if (paid > 0 && paid < price) return 'partially_paid';
  if (input.hasActivePackage && !bps) return 'covered_by_package';
  return 'unpaid';
}

export function computeSessionTotalsWorker(
  rows: Array<{ bookingStatus: RosterBookingStatus; paymentStatus: RosterPaymentStatus }>
) {
  let booked = 0;
  let attended = 0;
  let noShows = 0;
  let cancelled = 0;
  let paid = 0;
  let unpaid = 0;
  for (const r of rows) {
    if (r.bookingStatus === 'cancelled') {
      cancelled += 1;
      continue;
    }
    booked += 1;
    if (r.bookingStatus === 'attended') attended += 1;
    if (r.bookingStatus === 'no-show') noShows += 1;
    if (r.paymentStatus === 'paid' || r.paymentStatus === 'covered_by_package') {
      paid += 1;
    } else {
      unpaid += 1;
    }
  }
  return { booked, attended, noShows, cancelled, paid, unpaid };
}

export interface StaffHistoryCountsWorker {
  attendance: number;
  classSchedules: number;
  sessions: number;
  payments: number;
  notes: number;
  auditLogs: number;
  assignedClients: number;
  tasks: number;
}

export function buildStaffHistorySummaryWorker(
  userId: string,
  userData: Record<string, unknown> | null,
  counts: StaffHistoryCountsWorker
) {
  const lastSeenRaw = userData?.lastSeen;
  const lastSeen = typeof lastSeenRaw === 'string' && lastSeenRaw.trim().length > 0 ? lastSeenRaw : null;
  const hasSignedIn = Boolean(lastSeen);

  const reasons: string[] = [];
  if (hasSignedIn) reasons.push('Account has signed in before');
  if (counts.attendance > 0) reasons.push(`${counts.attendance} attendance record${counts.attendance === 1 ? '' : 's'}`);
  if (counts.classSchedules > 0) reasons.push(`${counts.classSchedules} class schedule${counts.classSchedules === 1 ? '' : 's'}`);
  if (counts.sessions > 0) reasons.push(`${counts.sessions} PT session${counts.sessions === 1 ? '' : 's'}`);
  if (counts.payments > 0) reasons.push(`${counts.payments} payment${counts.payments === 1 ? '' : 's'}`);
  if (counts.notes > 0) reasons.push(`${counts.notes} note${counts.notes === 1 ? '' : 's'}`);
  if (counts.auditLogs > 0) reasons.push(`${counts.auditLogs} audit log entr${counts.auditLogs === 1 ? 'y' : 'ies'}`);
  if (counts.assignedClients > 0) reasons.push(`${counts.assignedClients} assigned member${counts.assignedClients === 1 ? '' : 's'}/lead${counts.assignedClients === 1 ? '' : 's'}`);
  if (counts.tasks > 0) reasons.push(`${counts.tasks} task${counts.tasks === 1 ? '' : 's'}`);

  const totalRecords =
    counts.attendance +
    counts.classSchedules +
    counts.sessions +
    counts.payments +
    counts.notes +
    counts.auditLogs +
    counts.assignedClients +
    counts.tasks;

  return {
    userId,
    hasSignedIn,
    lastSeen,
    counts,
    totalRecords,
    canDelete: reasons.length === 0,
    reasons,
  };
}

// ── Strict Earth's Kitchen Admin Isolation Guardrails ──
export const KITCHEN_ONLY_FORBIDDEN_COLS = new Set([
  'leads',
  'debtors',
  'callCenterLog',
  'salesTransfers',
  'bodyRecords',
  'nutritionAppointments',
  'nutritionConsultations',
  'payroll',
  'expenses',
  'staffHandovers',
  'privateConfig',
  'corporateDeals',
  'classSchedules',
  'classBookings',
  'sessions',
  'freezeRequests',
  'pendingApprovals',
  'liveTelemetry',
  'liveTelemetrySessions',
  'coaches',
]);

export const KITCHEN_ALLOWED_WRITE_COLS = new Set([
  'juiceBarOrders',
  'payments',
  'inventoryProducts',
  'inventoryMovements',
  'notifications',
  'pointsWallets',
  'pointsTransactions',
  'auditLogs',
]);

export function isKitchenScopedPaymentData(data: Record<string, unknown> | null | undefined): boolean {
  if (!data) return false;
  const cat = String(data.package_category_type || '').trim().toLowerCase();
  if (cat === 'juice bar' || cat === 'kitchen' || cat === "earth's kitchen") return true;
  if (String(data.sales_rep_id || '').trim() === 'earths_kitchen_kiosk') return true;
  const pkg = String(data.packageType || '').trim().toLowerCase();
  if (
    pkg.includes('kitchen') ||
    pkg.includes('juice bar') ||
    pkg.includes('juicebar') ||
    pkg.includes("earth's") ||
    pkg.includes('smoothie') ||
    pkg.includes('shake')
  ) {
    return true;
  }
  const repName = String(data.salesName || '').trim().toLowerCase();
  if (repName.includes("earth's kitchen") || repName === 'kitchen') return true;
  return false;
}
