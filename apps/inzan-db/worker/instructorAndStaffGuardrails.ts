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
  leads?: number;
  classBookings?: number;
  callCenterLog?: number;
  expenses?: number;
  juiceBarOrders?: number;
  freezeRequests?: number;
  pendingApprovals?: number;
  salesTransferLogs?: number;
  trainerTransferLogs?: number;
}

export function buildStaffHistorySummaryWorker(
  userId: string,
  userData: Record<string, unknown> | null,
  counts: StaffHistoryCountsWorker
) {
  const strOrNull = (v: unknown) => (typeof v === 'string' && v.trim().length > 0 ? v.trim() : null);
  const lastSeen = strOrNull(userData?.lastSeen) || strOrNull(userData?.lastLoginAt) || strOrNull(userData?.lastSignInAt);
  const hasPasswordChanged = userData?.mustChangePassword === false && Boolean(strOrNull(userData?.passwordChangedAt));
  const hasSignedIn = Boolean(lastSeen) || hasPasswordChanged;

  const extra = {
    leads: counts.leads ?? 0,
    classBookings: counts.classBookings ?? 0,
    callCenterLog: counts.callCenterLog ?? 0,
    expenses: counts.expenses ?? 0,
    juiceBarOrders: counts.juiceBarOrders ?? 0,
    freezeRequests: counts.freezeRequests ?? 0,
    pendingApprovals: counts.pendingApprovals ?? 0,
    salesTransferLogs: counts.salesTransferLogs ?? 0,
    trainerTransferLogs: counts.trainerTransferLogs ?? 0,
  };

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
  if (extra.leads > 0) reasons.push(`${extra.leads} assigned lead${extra.leads === 1 ? '' : 's'}`);
  if (extra.classBookings > 0) reasons.push(`${extra.classBookings} class booking${extra.classBookings === 1 ? '' : 's'}`);
  if (extra.callCenterLog > 0) reasons.push(`${extra.callCenterLog} call center log${extra.callCenterLog === 1 ? '' : 's'}`);
  if (extra.expenses > 0) reasons.push(`${extra.expenses} expense${extra.expenses === 1 ? '' : 's'}`);
  if (extra.juiceBarOrders > 0) reasons.push(`${extra.juiceBarOrders} juice bar order${extra.juiceBarOrders === 1 ? '' : 's'}`);
  if (extra.freezeRequests > 0) reasons.push(`${extra.freezeRequests} freeze request${extra.freezeRequests === 1 ? '' : 's'}`);
  if (extra.pendingApprovals > 0) reasons.push(`${extra.pendingApprovals} approval record${extra.pendingApprovals === 1 ? '' : 's'}`);
  if (extra.salesTransferLogs > 0) reasons.push(`${extra.salesTransferLogs} sales transfer log${extra.salesTransferLogs === 1 ? '' : 's'}`);
  if (extra.trainerTransferLogs > 0) reasons.push(`${extra.trainerTransferLogs} trainer transfer log${extra.trainerTransferLogs === 1 ? '' : 's'}`);

  const totalRecords =
    counts.attendance +
    counts.classSchedules +
    counts.sessions +
    counts.payments +
    counts.notes +
    counts.auditLogs +
    counts.assignedClients +
    counts.tasks +
    extra.leads +
    extra.classBookings +
    extra.callCenterLog +
    extra.expenses +
    extra.juiceBarOrders +
    extra.freezeRequests +
    extra.pendingApprovals +
    extra.salesTransferLogs +
    extra.trainerTransferLogs;

  return {
    userId,
    hasSignedIn,
    lastSeen,
    counts: { ...counts, ...extra },
    totalRecords,
    canDelete: reasons.length === 0,
    reasons,
  };
}

// ── Coach / Instructor Strict Scoping Helpers ──
export function isStrictCoachOrInstructorProfile(profile: {
  role?: string | null;
  isAdmin?: boolean;
  isFitnessManager?: boolean;
  isSgfOwner?: boolean;
} | null | undefined): boolean {
  if (!profile) return false;
  if (profile.isAdmin || profile.isFitnessManager || profile.isSgfOwner) return false;
  const r = String(profile.role || '').toLowerCase().trim();
  return r === 'coach' || r === 'instructor';
}

export function ptSessionOwnedByCoach(
  sessionData: Record<string, unknown> | null | undefined,
  identity: { uid: string; coachId?: string; coachDocId?: string; name?: string }
): boolean {
  if (!sessionData) return false;
  const candidates = [
    identity.uid,
    identity.coachId,
    identity.coachDocId,
  ]
    .map((v) => String(v || '').trim())
    .filter(Boolean);
  const fields = [
    sessionData.coachId,
    sessionData.coachUid,
    sessionData.trainerId,
    sessionData.instructorId,
  ]
    .map((v) => String(v || '').trim())
    .filter(Boolean);
  for (const f of fields) {
    if (candidates.includes(f)) return true;
  }
  const nameLower = String(identity.name || '').trim().toLowerCase();
  if (nameLower) {
    const sn = String(sessionData.coachName || sessionData.trainerName || sessionData.instructorName || '')
      .trim()
      .toLowerCase();
    if (sn && sn === nameLower) return true;
  }
  return false;
}

export function clientOnCoachRoster(
  clientData: Record<string, unknown> | null | undefined,
  identity: { uid: string; coachId?: string; coachDocId?: string; name?: string },
  extraBookedClientIds?: Set<string>,
  clientDocId?: string
): boolean {
  if (clientDocId && extraBookedClientIds?.has(clientDocId)) return true;
  if (!clientData) return false;
  const idSet = new Set(
    [identity.uid, identity.coachId, identity.coachDocId]
      .map((v) => String(v || '').trim().toLowerCase())
      .filter(Boolean)
  );
  const coachIdFields = [
    clientData.assignedCoachId,
    clientData.coachId,
    clientData.trainerId,
    clientData.ptCoachId,
  ];
  for (const v of coachIdFields) {
    const s = String(v || '').trim().toLowerCase();
    if (s && idSet.has(s)) return true;
  }
  const nameLower = String(identity.name || '').trim().toLowerCase();
  if (nameLower) {
    const cname = String(clientData.assignedCoachName || clientData.coachName || clientData.trainerName || '')
      .trim()
      .toLowerCase();
    if (cname && cname === nameLower) return true;
  }
  return false;
}

// ── Sales Rep Alias & Ownership Helpers ──
export const REP_CANONICAL_ALIASES_WORKER: Record<string, string[]> = {
  'abdelrahman simary': ['simary', 'a.simary', 'abdelrahman simary', 'simary@inzan.com'],
  'abdelrhman adel': ['a.adel', '3abkar', 'abkar', 'akar', 'abdelrahman adel', 'abdelrhman adel', 'a.adel@inzan.com'],
  'sherif ramadan': ['sherif', 'sherif ramadan', 's.ramadan'],
  'kristen jacob': ['kristen', 'kristen jacob', 'christine'],
  'marwan emad': ['marwan', 'marwan emad'],
  'khaled afifi': ['mr.khalid', 'mr.khaled', 'khaled afifi', 'khaled afiifi', 'khaled-afifi@inzanathletics.com'],
  'ahmed abdelsalam': ['a.abdelsalam', 'medo', 'ahmed abdelsalam'],
  'hazem tarek': ['hazem', 'hazem tarek'],
};

export function buildSalesScopeIdentitiesWorker(profile: {
  uid: string;
  email?: string;
  name?: string;
}): string[] {
  const out = new Set<string>();
  const add = (v?: string | null) => {
    const s = String(v || '').trim().toLowerCase();
    if (s) out.add(s);
  };
  add(profile.uid);
  add(profile.email);
  add(profile.name);
  const nameNorm = String(profile.name || '').trim().toLowerCase();
  for (const [canon, aliases] of Object.entries(REP_CANONICAL_ALIASES_WORKER)) {
    if (nameNorm === canon || aliases.includes(nameNorm) || aliases.includes(String(profile.email || '').trim().toLowerCase())) {
      add(canon);
      for (const a of aliases) add(a);
    }
  }
  return Array.from(out);
}

export function isRecordOwnedBySalesIdentities(
  docData: Record<string, unknown> | null | undefined,
  identities: string[]
): boolean {
  if (!docData || identities.length === 0) return false;
  const set = new Set(identities.map((x) => x.trim().toLowerCase()).filter(Boolean));
  const fields = [
    docData.assignedTo,
    docData.salesRep,
    docData.sales_rep,
    docData.sales_rep_id,
    docData.salesName,
    docData.salesRepName,
    docData.collectedById,
    docData.ownerId,
  ];
  for (const f of fields) {
    const s = String(f || '').trim().toLowerCase();
    if (s && set.has(s)) return true;
  }
  return false;
}

// ── Coach Shift, Prayer/Break Blocks, One-Off Blocks & Double-Booking Guard ──
function parseHmToMinutes(hm?: unknown): number | null {
  if (typeof hm !== 'string') return null;
  const m = hm.trim().match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(min) || h < 0 || h > 24 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

function getWeekdayNameFromYmd(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
  return ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'][dt.getUTCDay()] || 'monday';
}

export function checkTimeRangesOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

export function checkCoachSlotAgainstScheduleWorker(
  scheduleData: Record<string, unknown> | null | undefined,
  input: { date: string; startTime: string; endTime?: string }
): { allowed: boolean; reason?: string } {
  if (!scheduleData) return { allowed: true };
  const sMin = parseHmToMinutes(input.startTime);
  if (sMin === null) return { allowed: true };
  const eMin = parseHmToMinutes(input.endTime) ?? sMin + 60;

  // 1. Check one-off date-specific blocks
  const oneOffBlocks = Array.isArray(scheduleData.oneOffBlocks)
    ? (scheduleData.oneOffBlocks as Array<Record<string, unknown>>)
    : [];
  for (const blk of oneOffBlocks) {
    if (String(blk?.date || '').slice(0, 10) !== input.date.slice(0, 10)) continue;
    const bs = parseHmToMinutes(blk?.startTime);
    const be = parseHmToMinutes(blk?.endTime) ?? (bs !== null ? bs + 60 : null);
    if (bs !== null && be !== null && checkTimeRangesOverlap(sMin, eMin, bs, be)) {
      const label = String(blk?.label || blk?.category || 'Blocked').trim();
      return { allowed: false, reason: `Slot is blocked on ${input.date} (${label}).` };
    }
  }

  // 2. Check weekday recurring shift + break/prayer blocks
  const days = scheduleData.days as Record<string, Record<string, unknown>> | undefined;
  const weekday = getWeekdayNameFromYmd(input.date);
  const dayCfg = days?.[weekday];
  if (dayCfg) {
    if (dayCfg.enabled === false) {
      return { allowed: false, reason: `Coach is off shift on ${weekday}.` };
    }
    const shiftStart = parseHmToMinutes(dayCfg.startTime);
    const shiftEnd = parseHmToMinutes(dayCfg.endTime);
    if (shiftStart !== null && shiftEnd !== null && (sMin < shiftStart || eMin > shiftEnd)) {
      return {
        allowed: false,
        reason: `Outside coach shift hours (${dayCfg.startTime}–${dayCfg.endTime}).`,
      };
    }
    const blockedSlots = Array.isArray(dayCfg.blockedSlots) ? dayCfg.blockedSlots : [];
    for (const bsEntry of blockedSlots) {
      if (typeof bsEntry === 'string') {
        const parts = bsEntry.split('-');
        const bs = parseHmToMinutes(parts[0]);
        const be = parseHmToMinutes(parts[1]) ?? (bs !== null ? bs + 60 : null);
        if (bs !== null && be !== null && checkTimeRangesOverlap(sMin, eMin, bs, be)) {
          return { allowed: false, reason: `Slot is blocked (${bsEntry}).` };
        }
      } else if (bsEntry && typeof bsEntry === 'object') {
        const bObj = bsEntry as Record<string, unknown>;
        const bs = parseHmToMinutes(bObj.startTime);
        const be = parseHmToMinutes(bObj.endTime) ?? (bs !== null ? bs + 30 : null);
        if (bs !== null && be !== null && checkTimeRangesOverlap(sMin, eMin, bs, be)) {
          return { allowed: false, reason: `Slot is blocked (${String(bObj.label || 'Break / Prayer')}).` };
        }
      }
    }
    const extraRules = [
      ...(Array.isArray(dayCfg.breakBlocks) ? (dayCfg.breakBlocks as Array<Record<string, unknown>>) : []),
      ...(Array.isArray(dayCfg.prayerBlocks) ? (dayCfg.prayerBlocks as Array<Record<string, unknown>>) : []),
      ...(Array.isArray(scheduleData.prayerBlocks) ? (scheduleData.prayerBlocks as Array<Record<string, unknown>>) : []),
      ...(Array.isArray(scheduleData.breakBlocks) ? (scheduleData.breakBlocks as Array<Record<string, unknown>>) : []),
    ];
    for (const blk of extraRules) {
      if (blk?.enabled === false) continue;
      const bs = parseHmToMinutes(blk?.startTime);
      const be = parseHmToMinutes(blk?.endTime) ?? (bs !== null ? bs + 30 : null);
      if (bs !== null && be !== null && checkTimeRangesOverlap(sMin, eMin, bs, be)) {
        return { allowed: false, reason: `Slot is blocked (${String(blk?.label || 'Break / Prayer')}).` };
      }
    }
  }
  return { allowed: true };
}

// ── SGF Academy Scope & Instructor Attribution Guardrails (Items 12 & 12b) ──
const SGF_POSITIVE_REGEX_WORKER =
  /\b(sgf|mma|kick[\s-]?boxing|boxing|jiu[\s-]?jitsu|bjj|muay\s*thai|muy\s*thai|muythai|wing\s*chun|grappling|wrestling|fighter|combat|martial\s*arts?)\b/i;

const SGF_EXCLUSION_REGEX_WORKER =
  /\b(physio|physiotherapy|cure\s*clinic|chiro|nutrition|diet|inbody|visbody|kitchen|smoothie|shake|coffee|pt\s*only|personal\s*training|pilates|ballet|gymnastics?|calisthenics|flexibility|afro\s*danc(?:e|ing)|peachy|inversion|jump\s*rope|jumprope|jumprobe|yoga|spinning|zumba|bootcamp|crossfit|hyrox|hiit|functional|mobility|stretch)\b/i;

export function isSgfPackageTextWorker(name?: unknown, category?: unknown): boolean {
  const catLower = String(category || '').trim().toLowerCase();
  if (catLower === 'sgf' || catLower === 'sgf academy' || catLower === 'mma' || catLower.includes('sgf')) {
    return true;
  }
  const combined = `${String(name || '')} ${String(category || '')}`.trim();
  if (!combined) return false;
  if (SGF_EXCLUSION_REGEX_WORKER.test(combined) && !/\bsgf\b/i.test(combined)) return false;
  return SGF_POSITIVE_REGEX_WORKER.test(combined);
}

export function isSgfUserOwnerWorker(userData: Record<string, unknown> | null | undefined): boolean {
  if (!userData) return false;
  const role = String(userData.role || '').trim().toLowerCase();
  if (role === 'sgf_owner') return true;
  const email = String(userData.email || '').trim().toLowerCase();
  if (email === 'ezzat@sgf.com' || email === 'ezzat-heidar@inzanathletics.com') return true;
  const tpl = String(userData.permissionTemplateId || '').trim().toLowerCase();
  if (tpl.includes('sgf')) return true;
  const title = String(userData.jobTitle || '').trim().toLowerCase();
  if (title.includes('sgf') && title.includes('owner')) return true;
  return false;
}

export function isSgfCoachWorker(userData: Record<string, unknown> | null | undefined): boolean {
  if (!userData) return false;
  if (userData.academyScope === 'sgf' || userData.isSgfInstructor === true) return true;
  const dept = String(userData.department || '').trim().toLowerCase();
  return dept === 'sgf academy' || dept === 'sgf';
}

export function validateSgfInstructorRequiredWorker(
  col: string,
  data: Record<string, unknown>,
  options: { allowPendingSettlement?: boolean } = {}
): { allowed: boolean; status?: number; reason?: string } {
  const isSgfPay =
    col === 'payments' &&
    isSgfPackageTextWorker(data.packageType || data.packageName, data.packageCategory || data.package_category_type || data.academyScope);
  const isSgfClass =
    col === 'classSchedules' &&
    (data.academyScope === 'sgf' || isSgfPackageTextWorker(data.name || data.title, data.category));
  if (!isSgfPay && !isSgfClass) return { allowed: true };
  if (options.allowPendingSettlement && data.instructorPendingSettlement === true) {
    return { allowed: true };
  }
  const hasInst = [data.instructorName, data.instructorId, data.coachName, data.coachId, data.instructor]
    .some((v) => typeof v === 'string' && v.trim().length > 0 && v.trim() !== '-' && v.trim() !== '—');
  if (!hasInst) {
    return {
      allowed: false,
      status: 400,
      reason: 'Instructor is required for every SGF payment and class.',
    };
  }
  return { allowed: true };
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

// ── Placeholder Instructor / SGF Normalization Helpers ──
export const SGF_DEFAULT_SHARE_RATE = 0.7;

export function isPlaceholderInstructorName(raw: unknown): boolean {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return true;
  return (
    s === '-' ||
    s === '—' ||
    s === 'n/a' ||
    s === 'na' ||
    s === 'none' ||
    s === 'null' ||
    s === 'unknown' ||
    s === 'unassigned' ||
    s === 'unattributed' ||
    s === 'group class' ||
    s === 'group classes'
  );
}

export function normalizeSgfInstructorName(raw: unknown): string {
  const s = String(raw || '').trim();
  return isPlaceholderInstructorName(s) ? '' : s;
}

// ── Section B: Server-Side Duplicate Validation Helpers ──
export const ALLOWED_PAYMENT_DUPLICATE_REASONS = new Set([
  'installment',
  'correction',
  'second_package',
]);

export function normalizeEgyptPhoneIdentityWorker(raw: unknown): string {
  let d = String(raw || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.startsWith('0020')) d = d.slice(4);
  else if (d.startsWith('20') && d.length >= 12) d = d.slice(2);
  if (d.length === 10 && d.startsWith('1')) d = `0${d}`;
  return d;
}

export function validateSgfEnrollmentOnClientWorker(
  existingData: Record<string, unknown> | null | undefined,
  nextData: Record<string, unknown> | null | undefined,
  options: { allowPendingSettlement?: boolean } = {}
): { allowed: boolean; status?: number; reason?: string } {
  if (!nextData) return { allowed: true };
  if (options.allowPendingSettlement && nextData.instructorPendingSettlement === true) {
    return { allowed: true };
  }

  const hasValidInstructor = (obj: Record<string, unknown> | null | undefined): boolean => {
    if (!obj) return false;
    return [obj.instructorName, obj.instructorId, obj.coachName, obj.coachId, obj.instructor].some(
      (v) => typeof v === 'string' && !isPlaceholderInstructorName(v)
    );
  };

  // Check newly added packages in data.packages array
  const existingPkgs = Array.isArray(existingData?.packages)
    ? (existingData!.packages as Array<Record<string, unknown>>)
    : [];
  const nextPkgs = Array.isArray(nextData.packages)
    ? (nextData.packages as Array<Record<string, unknown>>)
    : [];

  if (nextPkgs.length > existingPkgs.length) {
    const existingKeys = new Set(
      existingPkgs.map((p) => String(p?.id || `${p?.packageType || p?.name || ''}|${p?.startDate || ''}|${p?.createdAt || ''}`))
    );
    for (const p of nextPkgs) {
      if (!p || typeof p !== 'object') continue;
      const pk = String(p.id || `${p.packageType || p.name || ''}|${p.startDate || ''}|${p.createdAt || ''}`);
      if (existingKeys.has(pk)) continue;
      const isSgf =
        String(p.academyScope || '').toLowerCase() === 'sgf' ||
        isSgfPackageTextWorker(p.packageType || p.name || p.packageName, p.packageCategory || p.category || p.academyScope);
      if (isSgf && !hasValidInstructor(p) && !hasValidInstructor(nextData)) {
        if (options.allowPendingSettlement && p.instructorPendingSettlement === true) continue;
        return {
          allowed: false,
          status: 400,
          reason: 'Instructor is required for every SGF enrollment.',
        };
      }
    }
  }

  // On fresh member creation with direct SGF package fields
  if (!existingData) {
    const isDirectSgf =
      String(nextData.academyScope || '').toLowerCase() === 'sgf' ||
      isSgfPackageTextWorker(
        nextData.packageType || nextData.activePackage || nextData.packageName,
        nextData.packageCategory || nextData.academyScope
      );
    if (isDirectSgf && !hasValidInstructor(nextData)) {
      return {
        allowed: false,
        status: 400,
        reason: 'Instructor is required for every SGF enrollment.',
      };
    }
  }

  return { allowed: true };
}

export function validateDuplicateMemberPhoneServer(
  candidate: Record<string, unknown>,
  existingClients: Array<{ id: string; data: Record<string, unknown> }>,
  excludeId?: string
): {
  allowed: boolean;
  status?: number;
  code?: string;
  reason?: string;
  existing?: { id: string; name: string; memberId: string; phone: string; createdBy: string; createdAt: string };
} {
  const statusLower = String(candidate.status || '').trim().toLowerCase();
  // Leads match on name + phone separately; only hard-block duplicate phone for members
  if (statusLower === 'lead') return { allowed: true };
  if (candidate.sharedPhone === true && String(candidate.sharedPhoneReason || '').trim().length > 0) {
    return { allowed: true };
  }
  const candPhone = normalizeEgyptPhoneIdentityWorker(candidate.phone || candidate.mobile || candidate.whatsapp);
  if (candPhone.length < 10) return { allowed: true };

  for (const row of existingClients) {
    if (!row || row.id === excludeId) continue;
    const d = row.data || {};
    if (d.deleted_at || d.mergedInto || String(d.status || '').toLowerCase() === 'merged') continue;
    if (String(d.status || '').toLowerCase() === 'lead') continue;
    const exPhone = normalizeEgyptPhoneIdentityWorker(d.normalized_phone || d.phone || d.mobile || d.whatsapp);
    if (exPhone && exPhone === candPhone) {
      const name = String(d.name || 'Unnamed Member');
      const memberId = String(d.memberId || d.member_id || '');
      return {
        allowed: false,
        status: 409,
        code: 'DUPLICATE_MEMBER_PHONE',
        reason: `Phone ${candPhone} already belongs to ${name}${memberId ? ` (#${memberId})` : ''}. Tick "Shared number" with a reason to override.`,
        existing: {
          id: row.id,
          name,
          memberId,
          phone: String(d.phone || exPhone),
          createdBy: String(d.createdByName || d.createdBy || d.salesRep || 'Unknown'),
          createdAt: String(d.createdAt || d.joinDate || ''),
        },
      };
    }
  }
  return { allowed: true };
}

export function validateDuplicatePaymentServer(
  candidate: Record<string, unknown>,
  existingPayments: Array<{ id: string; data: Record<string, unknown> }>,
  excludeId?: string
): {
  allowed: boolean;
  status?: number;
  code?: string;
  reason?: string;
  existing?: { id: string; date: string; amount: number; createdBy: string; packageType: string };
} {
  const overrideReason = String(candidate.duplicateOverrideReason || '').trim().toLowerCase();
  const hasValidOverride = ALLOWED_PAYMENT_DUPLICATE_REASONS.has(overrideReason);
  if (hasValidOverride) return { allowed: true };

  const candClientId = String(candidate.clientId || '').trim();
  const candDate = String(candidate.date || '').slice(0, 10);
  const candAmount = Number(candidate.amount_paid ?? candidate.amount ?? 0);
  const candRef = String(candidate.instapayRef || candidate.receiptSerial || candidate.receiptNumber || '')
    .trim()
    .toLowerCase();

  for (const row of existingPayments) {
    if (!row || row.id === excludeId) continue;
    const d = row.data || {};
    if (d.deleted_at || d.excludeFromTotals === true || d.isDuplicate === true) continue;
    const st = String(d.status || '').toLowerCase();
    if (st === 'refunded' || st === 'failed') continue;

    const exRef = String(d.instapayRef || d.receiptSerial || d.receiptNumber || '')
      .trim()
      .toLowerCase();
    if (candRef && candRef.length >= 3 && exRef && exRef === candRef) {
      return {
        allowed: false,
        status: 409,
        code: 'DUPLICATE_PAYMENT',
        reason: `Payment reference "${candRef}" already exists on payment ${row.id}. Choose an override reason (installment, correction, or second_package) to save.`,
        existing: {
          id: row.id,
          date: String(d.date || '').slice(0, 10),
          amount: Number(d.amount_paid ?? d.amount ?? 0),
          createdBy: String(d.recordedByName || d.collectedByName || d.salesName || d.createdBy || 'Unknown'),
          packageType: String(d.packageType || ''),
        },
      };
    }

    const exClientId = String(d.clientId || '').trim();
    const exDate = String(d.date || '').slice(0, 10);
    const exAmount = Number(d.amount_paid ?? d.amount ?? 0);
    if (
      candClientId &&
      exClientId === candClientId &&
      candDate &&
      exDate === candDate &&
      candAmount > 0 &&
      Math.abs(exAmount - candAmount) < 0.01
    ) {
      return {
        allowed: false,
        status: 409,
        code: 'DUPLICATE_PAYMENT',
        reason: `A payment of ${candAmount} EGP for this member already exists on ${exDate} (${row.id}). Choose an override reason (installment, correction, or second_package) to save.`,
        existing: {
          id: row.id,
          date: exDate,
          amount: exAmount,
          createdBy: String(d.recordedByName || d.collectedByName || d.salesName || d.createdBy || 'Unknown'),
          packageType: String(d.packageType || ''),
        },
      };
    }
  }
  return { allowed: true };
}

function parseIsoOrHmToMin(raw: unknown): number | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const timeMatch = trimmed.match(/T(\d{1,2}):(\d{2})/) || trimmed.match(/^(\d{1,2}):(\d{2})/);
  if (!timeMatch) return null;
  const h = Number(timeMatch[1]);
  const m = Number(timeMatch[2]);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 24 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

export function validateDuplicateClassBookingServer(
  candidate: Record<string, unknown>,
  existingBookings: Array<{ id: string; data: Record<string, unknown> }>,
  classSchedules: Array<{ id: string; data: Record<string, unknown> }>,
  excludeId?: string
): {
  allowed: boolean;
  status?: number;
  code?: string;
  reason?: string;
} {
  if (String(candidate.status || '').toLowerCase() === 'cancelled') return { allowed: true };
  const clientId = String(candidate.clientId || '').trim();
  const classId = String(candidate.classId || '').trim();
  if (!clientId || !classId) return { allowed: true };

  const schedMap = new Map<string, Record<string, unknown>>();
  for (const s of classSchedules) schedMap.set(s.id, s.data || {});
  const candSched = schedMap.get(classId);
  const candDate = String(candidate.date || candSched?.date || candSched?.startTime || '').slice(0, 10);
  const candStart = parseIsoOrHmToMin(candidate.classStartTime || candSched?.startTime);
  const candEnd = parseIsoOrHmToMin(candSched?.endTime) ?? (candStart !== null ? candStart + 60 : null);
  const candTitle = String(candidate.className || candSched?.name || candSched?.title || classId);

  for (const b of existingBookings) {
    if (!b || b.id === excludeId) continue;
    const d = b.data || {};
    if (String(d.status || '').toLowerCase() === 'cancelled') continue;
    if (String(d.clientId || '').trim() !== clientId) continue;
    const exClassId = String(d.classId || '').trim();
    const exSched = schedMap.get(exClassId);
    const exDate = String(d.date || exSched?.date || exSched?.startTime || '').slice(0, 10);

    if (exClassId === classId && (!candDate || !exDate || candDate === exDate)) {
      return {
        allowed: false,
        status: 409,
        code: 'DUPLICATE_BOOKING',
        reason: `Member is already booked in "${candTitle}" on ${candDate || exDate || 'this date'}.`,
      };
    }

    if (candDate && exDate === candDate && candStart !== null && candEnd !== null) {
      const exStart = parseIsoOrHmToMin(d.classStartTime || exSched?.startTime);
      const exEnd = parseIsoOrHmToMin(exSched?.endTime) ?? (exStart !== null ? exStart + 60 : null);
      const exTitle = String(d.className || exSched?.name || exSched?.title || exClassId);
      if (exStart !== null && exEnd !== null && checkTimeRangesOverlap(candStart, candEnd, exStart, exEnd)) {
        return {
          allowed: false,
          status: 409,
          code: 'OVERLAPPING_CLASS_BOOKING',
          reason: `Overlapping classes on ${candDate}: "${candTitle}" conflicts with "${exTitle}".`,
        };
      }
    }
  }
  return { allowed: true };
}

export function validateDuplicateExpenseInvoiceServer(
  candidate: Record<string, unknown>,
  existingExpenses: Array<{ id: string; data: Record<string, unknown> }>,
  excludeId?: string
): {
  allowed: boolean;
  status?: number;
  code?: string;
  reason?: string;
} {
  const inv = String(candidate.invoiceNumber || '').trim().toLowerCase();
  if (!inv) return { allowed: true };
  for (const row of existingExpenses) {
    if (!row || row.id === excludeId) continue;
    const d = row.data || {};
    if (d.deleted_at) continue;
    const exInv = String(d.invoiceNumber || '').trim().toLowerCase();
    if (exInv && exInv === inv) {
      return {
        allowed: false,
        status: 409,
        code: 'DUPLICATE_INVOICE_NUMBER',
        reason: `Invoice number "${candidate.invoiceNumber}" already exists on bill ${row.id} (${String(d.vendorName || 'Vendor')}).`,
      };
    }
  }
  return { allowed: true };
}
