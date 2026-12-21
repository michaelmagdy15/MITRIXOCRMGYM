export type InBodyBookingStatus = 'booked' | 'completed' | 'cancelled' | 'no-show';

export const INBODY_SLOT_DURATION_MINUTES = 20;

export interface InBodyBookingRecord {
  id: string;
  bookingType: 'inbody';
  type: 'inbody';
  clientId: string;
  memberId?: string;
  memberName: string;
  memberPhone?: string;
  branch: string;
  date: string; // YYYY-MM-DD
  timeSlot: string; // HH:mm (24h)
  endTimeSlot?: string; // HH:mm (24h)
  durationMinutes?: number;
  status: InBodyBookingStatus;
  notes?: string;
  source?: 'member_app' | 'admin_crm';
  bookedAt: string;
  updatedAt: string;
  completedAt?: string | null;
  cancelledAt?: string | null;
}

export const INBODY_TIME_SLOTS: readonly string[] = (() => {
  const slots: string[] = [];
  for (let hour = 9; hour <= 21; hour += 1) {
    for (let minute = 0; minute < 60; minute += INBODY_SLOT_DURATION_MINUTES) {
      slots.push(`${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`);
    }
  }
  return slots;
})();

export function parseTimeSlotToMinutes(slot: string): number | null {
  const [hStr, mStr] = String(slot || '').split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return null;
  }
  return h * 60 + m;
}

export function addMinutesToTimeSlot(slot: string, minutes: number): string {
  const start = parseTimeSlotToMinutes(slot);
  if (start === null) return slot;
  const total = Math.max(0, start + minutes) % (24 * 60);
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatInBodyTimeSlot(slot: string): string {
  const mins = parseTimeSlotToMinutes(slot);
  if (mins === null) return slot;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  const period = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${period}`;
}

export function formatInBodyTimeRange(
  slot: string,
  durationMinutes: number = INBODY_SLOT_DURATION_MINUTES
): string {
  const safeDuration =
    Number.isFinite(durationMinutes) && durationMinutes > 0
      ? durationMinutes
      : INBODY_SLOT_DURATION_MINUTES;
  const endSlot = addMinutesToTimeSlot(slot, safeDuration);
  return `${formatInBodyTimeSlot(slot)} – ${formatInBodyTimeSlot(endSlot)}`;
}

export function intervalsOverlap(
  startA: number,
  endA: number,
  startB: number,
  endB: number
): boolean {
  return startA < endB && startB < endA;
}

export function normalizeInBodyBranchKey(branch: string): string {
  return (
    String(branch || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'main'
  );
}

export function buildInBodyBookingId(
  clientId: string,
  date: string,
  timeSlot: string,
  branch: string
): string {
  const cleanClient = String(clientId || 'member').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  const cleanDate = String(date || '').trim().replace(/[^0-9-]/g, '');
  const cleanSlot = String(timeSlot || '').trim().replace(':', '');
  const cleanBranch = normalizeInBodyBranchKey(branch);
  return `inbody_${cleanBranch}_${cleanDate}_${cleanSlot}_${cleanClient}`;
}

export function isInBodyBookingDoc(docData: any): docData is InBodyBookingRecord {
  if (!docData || typeof docData !== 'object') return false;
  const bookingType = String(docData.bookingType || '').toLowerCase();
  const type = String(docData.type || '').toLowerCase();
  const id = String(docData.id || '').toLowerCase();
  return bookingType === 'inbody' || type === 'inbody' || id.startsWith('inbody_');
}

function getLocalYmdAndMinutes(now: Date): { ymd: string; minutes: number } {
  const y = now.getFullYear();
  const mo = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return {
    ymd: `${y}-${mo}-${d}`,
    minutes: now.getHours() * 60 + now.getMinutes(),
  };
}

export function isInBodySlotPast(
  date: string,
  timeSlot: string,
  now: Date = new Date(),
  bufferMinutes = 15
): boolean {
  const { ymd, minutes } = getLocalYmdAndMinutes(now);
  if (date < ymd) return true;
  if (date > ymd) return false;
  const slotMins = parseTimeSlotToMinutes(timeSlot);
  if (slotMins === null) return false;
  return slotMins <= minutes + bufferMinutes;
}

export function hasInBodySlotOverlap(params: {
  date: string;
  timeSlot: string;
  durationMinutes?: number;
  branch: string;
  existingBookings: Partial<InBodyBookingRecord>[];
  ignoreBookingId?: string;
}): boolean {
  const {
    date,
    timeSlot,
    durationMinutes = INBODY_SLOT_DURATION_MINUTES,
    branch,
    existingBookings,
    ignoreBookingId,
  } = params;

  const targetStart = parseTimeSlotToMinutes(timeSlot);
  if (targetStart === null) return false;
  const targetEnd = targetStart + durationMinutes;
  const branchKey = normalizeInBodyBranchKey(branch);

  for (const b of existingBookings) {
    if (!b) continue;
    if (!isInBodyBookingDoc(b)) continue;
    if (ignoreBookingId && b.id === ignoreBookingId) continue;
    if (String(b.date || '') !== date) continue;
    if (normalizeInBodyBranchKey(String(b.branch || '')) !== branchKey) continue;
    const status = normalizeInBodyStatus(b.status);
    // Only active/completed slots block the machine; cancelled and no-show reopen the slot.
    if (status === 'cancelled' || status === 'no-show') continue;
    if (!b.timeSlot) continue;

    const existingStart = parseTimeSlotToMinutes(String(b.timeSlot));
    if (existingStart === null) continue;
    const existingEndFromField = b.endTimeSlot ? parseTimeSlotToMinutes(String(b.endTimeSlot)) : null;
    const existingDuration =
      Number.isFinite(Number(b.durationMinutes)) && Number(b.durationMinutes) > 0
        ? Number(b.durationMinutes)
        : INBODY_SLOT_DURATION_MINUTES;
    const existingEnd =
      existingEndFromField !== null && existingEndFromField > existingStart
        ? existingEndFromField
        : existingStart + existingDuration;

    if (intervalsOverlap(targetStart, targetEnd, existingStart, existingEnd)) {
      return true;
    }
  }

  return false;
}

export function getMemberActiveBookingOnDate(params: {
  date: string;
  clientIds: (string | undefined | null)[];
  existingBookings: Partial<InBodyBookingRecord>[];
  ignoreBookingId?: string;
}): InBodyBookingRecord | null {
  const { date, clientIds, existingBookings, ignoreBookingId } = params;
  const idSet = new Set(clientIds.filter(Boolean).map(String));
  if (idSet.size === 0 || !date) return null;

  for (const b of existingBookings) {
    if (!b) continue;
    if (!isInBodyBookingDoc(b)) continue;
    if (ignoreBookingId && b.id === ignoreBookingId) continue;
    if (String(b.date || '') !== date) continue;
    if (normalizeInBodyStatus(b.status) !== 'booked') continue;

    const matchesClient =
      (b.clientId && idSet.has(String(b.clientId))) ||
      (b.memberId && idSet.has(String(b.memberId)));
    if (matchesClient) {
      return {
        ...b,
        status: 'booked',
      } as InBodyBookingRecord;
    }
  }

  return null;
}

export interface AvailableInBodySlot {
  timeSlot: string;
  endTimeSlot: string;
  label: string;
  rangeLabel: string;
  available: boolean;
  reason?: 'past' | 'booked';
}

export function getAvailableInBodySlots(params: {
  date: string;
  branch: string;
  existingBookings: Partial<InBodyBookingRecord>[];
  now?: Date;
  bufferMinutes?: number;
  durationMinutes?: number;
}): AvailableInBodySlot[] {
  const {
    date,
    branch,
    existingBookings,
    now = new Date(),
    bufferMinutes = 15,
    durationMinutes = INBODY_SLOT_DURATION_MINUTES,
  } = params;

  return INBODY_TIME_SLOTS.map((timeSlot) => {
    const endTimeSlot = addMinutesToTimeSlot(timeSlot, durationMinutes);
    const label = formatInBodyTimeSlot(timeSlot);
    const rangeLabel = formatInBodyTimeRange(timeSlot, durationMinutes);
    if (isInBodySlotPast(date, timeSlot, now, bufferMinutes)) {
      return { timeSlot, endTimeSlot, label, rangeLabel, available: false, reason: 'past' as const };
    }
    if (
      hasInBodySlotOverlap({
        date,
        timeSlot,
        durationMinutes,
        branch,
        existingBookings,
      })
    ) {
      return { timeSlot, endTimeSlot, label, rangeLabel, available: false, reason: 'booked' as const };
    }
    return { timeSlot, endTimeSlot, label, rangeLabel, available: true };
  });
}

export function normalizeInBodyStatus(raw: any): InBodyBookingStatus {
  const s = String(raw || '').toLowerCase();
  if (s === 'completed' || s === 'attended') return 'completed';
  if (s === 'cancelled' || s === 'canceled') return 'cancelled';
  if (s === 'no-show' || s === 'no show' || s === 'noshow') return 'no-show';
  return 'booked';
}
