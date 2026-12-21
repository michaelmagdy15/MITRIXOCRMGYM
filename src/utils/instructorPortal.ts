/**
 * Pure domain rules for the coach/instructor-scoped portal.
 * Used on both backend (worker) and frontend so ownership, date ranges,
 * attendance time windows, payment statuses, and totals stay 100% consistent.
 */

export type InstructorScheduleRange = 'today' | 'week' | 'next_week';
export type RosterBookingStatus = 'booked' | 'attended' | 'no-show' | 'cancelled';
export type RosterPaymentStatus = 'paid' | 'unpaid' | 'partially_paid' | 'covered_by_package';

export interface InstructorIdentity {
  uid: string;
  coachId?: string | null;
}

export interface SessionLike {
  id: string;
  instructorId?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  date?: string | null;
  price?: number | null;
  classType?: string | null;
  status?: string | null;
}

export interface RosterRowTotalsInput {
  bookingStatus: RosterBookingStatus;
  paymentStatus: RosterPaymentStatus;
}

/** Minutes before class start that attendance marking opens. */
export const ATTENDANCE_OPEN_BEFORE_MINUTES = 30;
/** Minutes after class end that attendance marking stays open. */
export const ATTENDANCE_CLOSE_AFTER_MINUTES = 120;

export function isCoachOrInstructorRole(role?: string | null): boolean {
  const r = String(role || '').toLowerCase().trim();
  return r === 'coach' || r === 'instructor';
}

/**
 * Strict backend ID-only ownership check (never matches by display name!).
 */
export function sessionBelongsToInstructor(
  session: Pick<SessionLike, 'instructorId'>,
  identity: InstructorIdentity
): boolean {
  const sid = String(session.instructorId || '').trim();
  if (!sid) return false;
  if (identity.uid && sid === String(identity.uid).trim()) return true;
  if (identity.coachId && sid === String(identity.coachId).trim()) return true;
  return false;
}

/**
 * Formats a Date as YYYY-MM-DD in Africa/Cairo timezone.
 */
export function toCairoYmd(date: Date): string {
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
    // fallback below
  }
  return date.toISOString().slice(0, 10);
}

/**
 * Returns bounded YYYY-MM-DD [from, to] in Africa/Cairo.
 * Weeks start on Sunday (matching the club's Sunday 8:00 AM Pilates schedule example).
 */
export function getBoundedInstructorDateRange(
  range: InstructorScheduleRange,
  now = new Date()
): { from: string; to: string } {
  const todayStr = toCairoYmd(now);
  const [y, m, d] = todayStr.split('-').map(Number);
  const anchor = new Date(Date.UTC(y, (m || 1) - 1, d || 1));

  if (range === 'today') {
    return { from: todayStr, to: todayStr };
  }

  const dayOfWeek = anchor.getUTCDay(); // 0 = Sunday
  const sunday = new Date(anchor);
  sunday.setUTCDate(anchor.getUTCDate() - dayOfWeek);

  if (range === 'next_week') {
    sunday.setUTCDate(sunday.getUTCDate() + 7);
  }

  const saturday = new Date(sunday);
  saturday.setUTCDate(sunday.getUTCDate() + 6);

  return {
    from: sunday.toISOString().slice(0, 10),
    to: saturday.toISOString().slice(0, 10),
  };
}

export function isWithinAttendanceWindow(
  session: Pick<SessionLike, 'startTime' | 'endTime' | 'status'>,
  nowMs = Date.now()
): { allowed: boolean; reason?: string; opensAtMs: number; closesAtMs: number } {
  if (String(session.status || '').toLowerCase() === 'cancelled') {
    return { allowed: false, reason: 'This session has been cancelled.', opensAtMs: 0, closesAtMs: 0 };
  }
  const startMs = session.startTime ? Date.parse(session.startTime) : NaN;
  if (!Number.isFinite(startMs)) {
    return { allowed: false, reason: 'Session start time is missing or invalid.', opensAtMs: 0, closesAtMs: 0 };
  }
  const rawEndMs = session.endTime ? Date.parse(session.endTime) : NaN;
  const endMs = Number.isFinite(rawEndMs) && rawEndMs >= startMs ? rawEndMs : startMs + 60 * 60 * 1000;

  const opensAtMs = startMs - ATTENDANCE_OPEN_BEFORE_MINUTES * 60 * 1000;
  const closesAtMs = endMs + ATTENDANCE_CLOSE_AFTER_MINUTES * 60 * 1000;

  if (nowMs < opensAtMs) {
    return {
      allowed: false,
      reason: `Attendance opens ${ATTENDANCE_OPEN_BEFORE_MINUTES} minutes before class starts.`,
      opensAtMs,
      closesAtMs,
    };
  }
  if (nowMs > closesAtMs) {
    return {
      allowed: false,
      reason: `Attendance window closed ${ATTENDANCE_CLOSE_AFTER_MINUTES / 60} hours after class ended.`,
      opensAtMs,
      closesAtMs,
    };
  }
  return { allowed: true, opensAtMs, closesAtMs };
}

export function deriveRosterPaymentStatus(input: {
  sessionPrice?: number | null;
  classType?: string | null;
  bookingPaymentStatus?: string | null;
  hasActivePackage?: boolean;
  amountPaid?: number;
}): RosterPaymentStatus {
  const price = Math.max(0, Number(input.sessionPrice || 0));
  const isFree = price === 0 || String(input.classType || '').toLowerCase() === 'free';
  const bps = String(input.bookingPaymentStatus || '').toLowerCase().trim();
  const paid = Math.max(0, Number(input.amountPaid || 0));

  if (bps === 'completed' || bps === 'paid') {
    return 'paid';
  }
  if (isFree) {
    return 'covered_by_package';
  }
  if (paid >= price && price > 0) {
    return 'paid';
  }
  if (paid > 0 && paid < price) {
    return 'partially_paid';
  }
  if (input.hasActivePackage && !bps) {
    return 'covered_by_package';
  }
  return 'unpaid';
}

export function computeSessionTotals(rows: RosterRowTotalsInput[]): {
  booked: number;
  attended: number;
  noShows: number;
  cancelled: number;
  paid: number;
  unpaid: number;
} {
  let booked = 0;
  let attended = 0;
  let noShows = 0;
  let cancelled = 0;
  let paid = 0;
  let unpaid = 0;

  for (const row of rows) {
    if (row.bookingStatus === 'cancelled') {
      cancelled += 1;
      continue;
    }
    booked += 1;
    if (row.bookingStatus === 'attended') attended += 1;
    if (row.bookingStatus === 'no-show') noShows += 1;

    if (row.paymentStatus === 'paid' || row.paymentStatus === 'covered_by_package') {
      paid += 1;
    } else {
      unpaid += 1;
    }
  }

  return { booked, attended, noShows, cancelled, paid, unpaid };
}
