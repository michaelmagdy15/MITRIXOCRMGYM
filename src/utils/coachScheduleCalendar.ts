import type { Client, Coach, User } from '../types';
import { getPreferredMemberCode } from '../constants';
import { getCorePhoneDigits } from './phoneUtils';

export type CalendarViewMode = 'week' | 'month';

export type CoachCalendarSessionStatus =
  | 'Scheduled'
  | 'Attended'
  | 'Cancelled'
  | 'No-Show';

export type DayOfWeekName =
  | 'Monday'
  | 'Tuesday'
  | 'Wednesday'
  | 'Thursday'
  | 'Friday'
  | 'Saturday'
  | 'Sunday';

export type DayOfWeekKey =
  | 'monday'
  | 'tuesday'
  | 'wednesday'
  | 'thursday'
  | 'friday'
  | 'saturday'
  | 'sunday';

export interface CoachCalendarSlotSession {
  id: string;
  coachId: string;
  coachName: string;
  coachDocId?: string;
  coachUserId?: string;
  coachCustomId?: string;
  clientId: string;
  clientName: string;
  memberId: string;
  clientPhone?: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:mm (24h)
  endTime: string; // HH:mm (24h)
  durationMinutes: number; // default 60
  status: CoachCalendarSessionStatus;
  notes?: string;
  packageName?: string;
  branch?: string;
  type?: string;
}

export interface RawCoachWorkingDayConfig {
  enabled?: boolean;
  isOpen?: boolean;
  active?: boolean;
  start?: string;
  from?: string;
  startTime?: string;
  end?: string;
  to?: string;
  endTime?: string;
  blockedSlots?: Array<string | { startTime?: string; endTime?: string; label?: string }>;
  breakBlocks?: Array<{ enabled?: boolean; startTime?: string; endTime?: string; label?: string }>;
  prayerBlocks?: Array<{ enabled?: boolean; startTime?: string; endTime?: string; label?: string }>;
}

export type CoachWorkingHoursInput =
  | Record<string, RawCoachWorkingDayConfig | undefined>
  | {
      days?: Record<string, RawCoachWorkingDayConfig | undefined>;
      oneOffBlocks?: Array<{ date?: string; startTime?: string; endTime?: string; label?: string }>;
      breakBlocks?: Array<{ enabled?: boolean; startTime?: string; endTime?: string; label?: string }>;
      prayerBlocks?: Array<{ enabled?: boolean; startTime?: string; endTime?: string; label?: string }>;
    }
  | null
  | undefined;

export interface CoachDayShift {
  enabled: boolean;
  startHour: number;
  endHour: number;
  startMinutes: number;
  endMinutes: number;
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  label: string;
}

export type CoachWorkingHoursMap = Record<DayOfWeekName, CoachDayShift>;

export interface WeekDayDescriptor {
  date: Date;
  dateIso: string; // YYYY-MM-DD
  dayName: DayOfWeekName;
  dayKey: DayOfWeekKey;
  shortLabel: string; // Mon..Sun
  dayNumber: number; // 1..31
  monthShort: string; // Jan..Dec
  isToday: boolean;
  shift: CoachDayShift;
}

export interface MonthGridDayCell {
  date: Date;
  dateIso: string; // YYYY-MM-DD
  dayName: DayOfWeekName;
  shortLabel: string;
  dayNumber: number;
  inCurrentMonth: boolean;
  isToday: boolean;
  isWorkingDay: boolean;
  shift: CoachDayShift;
  shiftLabel: string;
  sessions: CoachCalendarSlotSession[];
  freeHours: string[];
}

export interface TimeAxisSlot {
  hour: number;
  time: string; // "06:00".."22:00"
  timeHHmm: string; // alias for time ("06:00".."22:00")
  label: string; // "6:00 AM".."10:00 PM"
  shortLabel: string; // "6 AM".."10 PM"
}

export interface SlotConflictResult {
  hasConflict: boolean;
  conflictingSessions: CoachCalendarSlotSession[];
}

export interface CoachIdentityLike {
  id: string;
  name: string;
  coachId?: string;
  userId?: string;
  coachDocId?: string;
  customId?: string;
  email?: string;
  phone?: string;
  workingHours?: CoachWorkingHoursInput;
  linkedUser?: Partial<User> | null;
}

export interface CoachSidebarClientItem {
  client: Client;
  id: string;
  name: string;
  phone: string;
  memberId: string;
  photoURL?: string;
  initials: string;
  isAssignedToCoach: boolean;
  ptSessionsRemaining: number;
  ptBadgeLabel: string;
  activePackageName?: string;
  scheduledCountInRange: number;
}

const JS_DAY_TO_NAME: DayOfWeekName[] = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

const ALL_DAY_NAMES: DayOfWeekName[] = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

const MONTH_SHORT_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

export const DEFAULT_SHIFT_START_HHMM = '09:00';
export const DEFAULT_SHIFT_END_HHMM = '21:00';

/**
 * Formats a Date (or YYYY-MM-DD string) into local `YYYY-MM-DD` without UTC day-shift bugs.
 */
export function toDateIsoLocal(input: Date | string): string {
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return trimmed;
    }
    const isoPrefix = trimmed.match(/^(\d{4}-\d{2}-\d{2})T/);
    if (isoPrefix?.[1]) {
      return isoPrefix[1];
    }
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) {
      return toDateIsoLocal(parsed);
    }
    return '';
  }
  const y = input.getFullYear();
  const m = String(input.getMonth() + 1).padStart(2, '0');
  const d = String(input.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Parses `YYYY-MM-DD` (or Date) into a local noon Date so DST transitions never shift calendar days.
 */
export function parseDateIsoLocal(input: Date | string): Date {
  if (input instanceof Date) {
    return new Date(input.getFullYear(), input.getMonth(), input.getDate(), 12, 0, 0, 0);
  }
  const ymd = toDateIsoLocal(input);
  const [yStr, mStr, dStr] = ymd.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  if (Number.isFinite(y) && Number.isFinite(m) && Number.isFinite(d) && y > 1900) {
    return new Date(y, m - 1, d, 12, 0, 0, 0);
  }
  const fallback = new Date();
  return new Date(fallback.getFullYear(), fallback.getMonth(), fallback.getDate(), 12, 0, 0, 0);
}

export function getDayNameFromDate(input: Date | string): DayOfWeekName {
  const dt = parseDateIsoLocal(input);
  return JS_DAY_TO_NAME[dt.getDay()] || 'Monday';
}

/**
 * Parses both 24-hour (`"09:00"`, `"21:30"`) and 12-hour (`"09:00 AM"`, `"9:30 PM"`, `"9PM"`)
 * as well as full ISO timestamps (`"2026-12-23T14:30:00"`) into total minutes from midnight `[0..1440]`.
 */
export function parseTimeToMinutes(raw?: string | null): number | null {
  if (typeof raw !== 'string') return null;
  let clean = raw.trim();
  if (!clean) return null;

  // Handle full ISO timestamp e.g. "2026-12-23T14:30:00"
  const isoTimeMatch = clean.match(/^\d{4}-\d{2}-\d{2}[T\s](\d{1,2}:\d{2}(?:\s*[AaPp][Mm])?)/);
  if (isoTimeMatch?.[1]) {
    clean = isoTimeMatch[1].trim();
  }

  // Match 12h or 24h time: "09:00", "9:00 AM", "09:30pm", "9AM", "9 pm"
  const match = clean.match(/^(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*([AaPp][Mm])?$/);
  if (!match) return null;

  let hours = Number(match[1]);
  const minutes = match[2] !== undefined ? Number(match[2]) : 0;
  const meridiem = match[3]?.toUpperCase();

  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || minutes < 0 || minutes > 59) {
    return null;
  }

  if (meridiem) {
    if (hours < 1 || hours > 12) return null;
    if (meridiem === 'AM') {
      hours = hours === 12 ? 0 : hours;
    } else if (meridiem === 'PM') {
      hours = hours === 12 ? 12 : hours + 12;
    }
  } else {
    if (hours === 24 && minutes === 0) {
      return 1440;
    }
    if (hours < 0 || hours > 23) return null;
  }

  return hours * 60 + minutes;
}

export function minutesToHHmm(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMinutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function normalizeTimeHHmm(raw?: string | null, fallback = '09:00'): string {
  const mins = parseTimeToMinutes(raw);
  if (mins === null) return fallback;
  if (mins >= 1440) return '23:59';
  return minutesToHHmm(mins);
}

export function addMinutesToHHmm(timeHHmm: string, durationMinutes: number): string {
  const start = parseTimeToMinutes(timeHHmm) ?? 9 * 60;
  const end = Math.max(0, Math.min(23 * 60 + 59, start + Math.max(1, durationMinutes)));
  return minutesToHHmm(end);
}

export function formatTime12h(timeHHmm: string): string {
  const mins = parseTimeToMinutes(timeHHmm);
  if (mins === null) return timeHHmm;
  const normalized = Math.max(0, Math.min(1439, mins));
  const h24 = Math.floor(normalized / 60);
  const m = normalized % 60;
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

export function formatCompactTime12h(timeHHmm: string): string {
  const mins = parseTimeToMinutes(timeHHmm);
  if (mins === null) return timeHHmm;
  const normalized = Math.max(0, Math.min(1439, mins));
  const h24 = Math.floor(normalized / 60);
  const m = normalized % 60;
  const suffix = h24 >= 12 ? 'p' : 'a';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return m === 0 ? `${h12}${suffix}` : `${h12}:${String(m).padStart(2, '0')}${suffix}`;
}

function formatShiftEndpointCompact(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(1440, totalMinutes));
  if (clamped === 1440) return '12AM';
  const h24 = Math.floor(clamped / 60);
  const m = clamped % 60;
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return m === 0 ? `${h12}${suffix}` : `${h12}:${String(m).padStart(2, '0')}${suffix}`;
}

function extractDaysMap(
  workingHours?: CoachWorkingHoursInput
): Record<string, RawCoachWorkingDayConfig | undefined> | null {
  if (!workingHours || typeof workingHours !== 'object') return null;
  if ('days' in workingHours && workingHours.days && typeof workingHours.days === 'object') {
    const maybeDays = workingHours.days as Record<string, RawCoachWorkingDayConfig | undefined>;
    // Guard against `{ days: ... }` actually having weekday keys directly if someone named something else
    return maybeDays;
  }
  return workingHours as Record<string, RawCoachWorkingDayConfig | undefined>;
}

function lookupRawDayConfig(
  workingHours: CoachWorkingHoursInput,
  dayName: DayOfWeekName
): RawCoachWorkingDayConfig | undefined {
  const map = extractDaysMap(workingHours);
  if (!map) return undefined;

  const lower = dayName.toLowerCase();
  const shortLower = lower.slice(0, 3);
  const shortCap = dayName.slice(0, 3);

  if (map[dayName]) return map[dayName];
  if (map[lower]) return map[lower];
  if (map[shortCap]) return map[shortCap];
  if (map[shortLower]) return map[shortLower];

  for (const [k, v] of Object.entries(map)) {
    const kl = k.trim().toLowerCase();
    if (kl === lower || kl === shortLower) {
      return v;
    }
  }
  return undefined;
}

export function parseCoachDayShift(
  workingHours: CoachWorkingHoursInput,
  dayName: DayOfWeekName
): CoachDayShift {
  const raw = lookupRawDayConfig(workingHours, dayName);

  // Default shift matches Coaches.tsx: Mon–Sat 09:00–21:00 enabled, Sunday disabled
  if (!raw) {
    const defaultEnabled = dayName !== 'Sunday';
    const startMinutes = 9 * 60;
    const endMinutes = 21 * 60;
    return {
      enabled: defaultEnabled,
      startHour: 9,
      endHour: 21,
      startMinutes,
      endMinutes,
      startTime: DEFAULT_SHIFT_START_HHMM,
      endTime: DEFAULT_SHIFT_END_HHMM,
      label: defaultEnabled ? '9AM–9PM' : 'Day Off',
    };
  }

  const enabled =
    raw.enabled !== undefined
      ? Boolean(raw.enabled)
      : raw.isOpen !== undefined
        ? Boolean(raw.isOpen)
        : raw.active !== undefined
          ? Boolean(raw.active)
          : true;

  const rawStart = raw.startTime ?? raw.start ?? raw.from ?? DEFAULT_SHIFT_START_HHMM;
  const rawEnd = raw.endTime ?? raw.end ?? raw.to ?? DEFAULT_SHIFT_END_HHMM;

  const parsedStart = parseTimeToMinutes(rawStart) ?? 9 * 60;
  const parsedEndRaw = parseTimeToMinutes(rawEnd) ?? 21 * 60;
  const startMinutes = Math.max(0, Math.min(1439, parsedStart));
  const endMinutes =
    parsedEndRaw > startMinutes ? Math.min(1440, parsedEndRaw) : Math.min(1440, startMinutes + 60);

  const startHour = Math.floor(startMinutes / 60);
  const endHour = Math.ceil(endMinutes / 60);
  const startTime = minutesToHHmm(startMinutes);
  const endTime = endMinutes >= 1440 ? '23:59' : minutesToHHmm(endMinutes);

  return {
    enabled,
    startHour,
    endHour,
    startMinutes,
    endMinutes,
    startTime,
    endTime,
    label: enabled
      ? `${formatShiftEndpointCompact(startMinutes)}–${formatShiftEndpointCompact(endMinutes)}`
      : 'Day Off',
  };
}

export function normalizeCoachWorkingHours(
  workingHours?: CoachWorkingHoursInput
): CoachWorkingHoursMap {
  const result = {} as CoachWorkingHoursMap;
  for (const dayName of ALL_DAY_NAMES) {
    result[dayName] = parseCoachDayShift(workingHours, dayName);
  }
  return result;
}

export function normalizeCalendarSessionStatus(rawStatus?: unknown): CoachCalendarSessionStatus {
  const s = String(rawStatus || '').trim().toLowerCase();
  if (s === 'attended' || s === 'completed') return 'Attended';
  if (s === 'cancelled' || s === 'canceled') return 'Cancelled';
  if (s === 'no-show' || s === 'no show' || s === 'noshow' || s === 'coach no show') {
    return 'No-Show';
  }
  return 'Scheduled';
}

export function toFirestoreSessionStatus(
  status: CoachCalendarSessionStatus | string
): 'Scheduled' | 'Attended' | 'Cancelled' | 'No Show' {
  const normalized = normalizeCalendarSessionStatus(status);
  if (normalized === 'No-Show') return 'No Show';
  return normalized;
}

export function normalizeRawSessionToCalendarSlot(
  id: string,
  raw: Record<string, any>,
  fallbackCoach?: Partial<CoachIdentityLike> | null,
  clientLookup?: Map<string, Client>
): CoachCalendarSlotSession {
  const date = toDateIsoLocal(String(raw.date || raw.startTime || ''));
  const time = normalizeTimeHHmm(raw.time || raw.startTime, '09:00');
  const startMins = parseTimeToMinutes(time) ?? 9 * 60;
  const parsedEndMins = parseTimeToMinutes(raw.endTime);

  const explicitDuration = Number(raw.durationMinutes ?? raw.duration);
  const durationMinutes =
    Number.isFinite(explicitDuration) && explicitDuration > 0
      ? Math.round(explicitDuration)
      : parsedEndMins !== null && parsedEndMins > startMins
        ? parsedEndMins - startMins
        : 60;

  const endTime =
    parsedEndMins !== null && parsedEndMins > startMins
      ? minutesToHHmm(Math.min(1439, parsedEndMins))
      : addMinutesToHHmm(time, durationMinutes);

  const clientId = String(raw.clientId || '').trim();
  const matchedClient = clientId && clientLookup ? clientLookup.get(clientId) : undefined;
  const memberId =
    String(raw.memberId || '').replace(/^#/, '').trim() ||
    (matchedClient ? getPreferredMemberCode(matchedClient) : '');

  return {
    id,
    coachId: String(
      raw.coachId || raw.trainerId || fallbackCoach?.userId || fallbackCoach?.id || ''
    ).trim(),
    coachName: String(
      raw.coachName || raw.trainerName || fallbackCoach?.name || 'Coach'
    ).trim(),
    ...(raw.coachDocId || fallbackCoach?.coachDocId
      ? { coachDocId: String(raw.coachDocId || fallbackCoach?.coachDocId) }
      : {}),
    ...(raw.coachUserId || raw.coachUid || fallbackCoach?.userId
      ? { coachUserId: String(raw.coachUserId || raw.coachUid || fallbackCoach?.userId) }
      : {}),
    ...(raw.coachCustomId || fallbackCoach?.coachId
      ? { coachCustomId: String(raw.coachCustomId || fallbackCoach?.coachId) }
      : {}),
    clientId,
    clientName: String(raw.clientName || matchedClient?.name || 'Member').trim(),
    memberId,
    ...(raw.clientPhone || matchedClient?.phone
      ? { clientPhone: String(raw.clientPhone || matchedClient?.phone) }
      : {}),
    date,
    time,
    endTime,
    durationMinutes,
    status: normalizeCalendarSessionStatus(raw.status),
    ...(raw.notes ? { notes: String(raw.notes) } : {}),
    ...(raw.packageName ? { packageName: String(raw.packageName) } : {}),
    ...(raw.branch ? { branch: String(raw.branch) } : {}),
    ...(raw.type ? { type: String(raw.type) } : {}),
  };
}

/**
 * Builds 7 day descriptors for the week containing `anchorDate`.
 * Supports:
 * - `buildWeekDays(anchorDate, weekStartsOn, workingHours)`
 * - `buildWeekDays(anchorDate, workingHours)` (defaults `weekStartsOn = 1` Monday)
 * - `buildWeekDays(anchorDate)`
 */
export function buildWeekDays(
  anchorDate: Date | string,
  weekStartsOn?: 0 | 1,
  coachWorkingHours?: CoachWorkingHoursInput
): WeekDayDescriptor[];
export function buildWeekDays(
  anchorDate: Date | string,
  coachWorkingHours?: CoachWorkingHoursInput
): WeekDayDescriptor[];
export function buildWeekDays(
  anchorDate: Date | string,
  weekStartsOnOrWorkingHours?: 0 | 1 | CoachWorkingHoursInput,
  maybeWorkingHours?: CoachWorkingHoursInput
): WeekDayDescriptor[] {
  let weekStartsOn: 0 | 1 = 1;
  let workingHours: CoachWorkingHoursInput = maybeWorkingHours;

  if (weekStartsOnOrWorkingHours === 0 || weekStartsOnOrWorkingHours === 1) {
    weekStartsOn = weekStartsOnOrWorkingHours;
  } else if (weekStartsOnOrWorkingHours && typeof weekStartsOnOrWorkingHours === 'object') {
    workingHours = weekStartsOnOrWorkingHours;
  }

  const anchor = parseDateIsoLocal(anchorDate);
  const currentJsDay = anchor.getDay(); // 0 = Sun..6 = Sat
  const diff = (currentJsDay - weekStartsOn + 7) % 7;
  const startOfWeek = new Date(
    anchor.getFullYear(),
    anchor.getMonth(),
    anchor.getDate() - diff,
    12,
    0,
    0,
    0
  );

  const todayIso = toDateIsoLocal(new Date());
  const days: WeekDayDescriptor[] = [];

  for (let i = 0; i < 7; i++) {
    const dt = new Date(
      startOfWeek.getFullYear(),
      startOfWeek.getMonth(),
      startOfWeek.getDate() + i,
      12,
      0,
      0,
      0
    );
    const dateIso = toDateIsoLocal(dt);
    const dayName = JS_DAY_TO_NAME[dt.getDay()] || 'Monday';
    const dayKey = dayName.toLowerCase() as DayOfWeekKey;
    const shift = parseCoachDayShift(workingHours, dayName);

    days.push({
      date: dt,
      dateIso,
      dayName,
      dayKey,
      shortLabel: dayName.slice(0, 3),
      dayNumber: dt.getDate(),
      monthShort: MONTH_SHORT_NAMES[dt.getMonth()] || '',
      isToday: dateIso === todayIso,
      shift,
    });
  }

  return days;
}

/**
 * Builds hourly time-axis descriptors (`"06:00"`..`"22:00"`, `"6:00 AM"`..`"10:00 PM"`).
 */
export function buildTimeAxis(startHour = 6, endHour = 22): TimeAxisSlot[] {
  const safeStart = Math.max(0, Math.min(23, Math.floor(startHour)));
  const safeEnd = Math.max(safeStart, Math.min(23, Math.floor(endHour)));
  const slots: TimeAxisSlot[] = [];

  for (let hour = safeStart; hour <= safeEnd; hour++) {
    const time = `${String(hour).padStart(2, '0')}:00`;
    const suffix = hour >= 12 ? 'PM' : 'AM';
    const h12 = hour % 12 === 0 ? 12 : hour % 12;
    slots.push({
      hour,
      time,
      timeHHmm: time,
      label: `${h12}:00 ${suffix}`,
      shortLabel: `${h12} ${suffix}`,
    });
  }

  return slots;
}

function checkIntervalsOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

/**
 * Checks if a slot on `dateIso` starting at `timeHHmm` for `durationMinutes` falls cleanly
 * within the coach's enabled working hours (and does not overlap configured break/one-off blocks).
 */
export function isSlotWithinWorkingHours(
  coachWorkingHours: CoachWorkingHoursInput,
  dateIso: string,
  timeHHmm: string,
  durationMinutes = 60
): boolean {
  const dayName = getDayNameFromDate(dateIso);
  const shift = parseCoachDayShift(coachWorkingHours, dayName);
  if (!shift.enabled) return false;

  const slotStart = parseTimeToMinutes(timeHHmm);
  if (slotStart === null) return false;
  const dur = Math.max(1, durationMinutes);
  const slotEnd = slotStart + dur;

  if (slotStart < shift.startMinutes || slotEnd > shift.endMinutes) {
    return false;
  }

  // Check optional one-off date blocks or break/prayer blocks if a full schedule doc was passed
  const rawDay = lookupRawDayConfig(coachWorkingHours, dayName);
  const ymd = toDateIsoLocal(dateIso);

  if (coachWorkingHours && typeof coachWorkingHours === 'object' && 'oneOffBlocks' in coachWorkingHours) {
    const oneOffs = Array.isArray(coachWorkingHours.oneOffBlocks)
      ? coachWorkingHours.oneOffBlocks
      : [];
    for (const blk of oneOffs) {
      if (toDateIsoLocal(String(blk?.date || '')) !== ymd) continue;
      const bs = parseTimeToMinutes(blk?.startTime);
      const be = parseTimeToMinutes(blk?.endTime) ?? (bs !== null ? bs + 60 : null);
      if (bs !== null && be !== null && checkIntervalsOverlap(slotStart, slotEnd, bs, be)) {
        return false;
      }
    }
  }

  if (rawDay?.blockedSlots && Array.isArray(rawDay.blockedSlots)) {
    for (const entry of rawDay.blockedSlots) {
      if (typeof entry === 'string') {
        const [sPart, ePart] = entry.split('-');
        const bs = parseTimeToMinutes(sPart);
        const be = parseTimeToMinutes(ePart) ?? (bs !== null ? bs + 60 : null);
        if (bs !== null && be !== null && checkIntervalsOverlap(slotStart, slotEnd, bs, be)) {
          return false;
        }
      } else if (entry && typeof entry === 'object') {
        const bs = parseTimeToMinutes(entry.startTime);
        const be = parseTimeToMinutes(entry.endTime) ?? (bs !== null ? bs + 30 : null);
        if (bs !== null && be !== null && checkIntervalsOverlap(slotStart, slotEnd, bs, be)) {
          return false;
        }
      }
    }
  }

  const ruleBlocks = [
    ...(Array.isArray(rawDay?.breakBlocks) ? rawDay!.breakBlocks! : []),
    ...(Array.isArray(rawDay?.prayerBlocks) ? rawDay!.prayerBlocks! : []),
    ...(coachWorkingHours &&
    typeof coachWorkingHours === 'object' &&
    'breakBlocks' in coachWorkingHours &&
    Array.isArray(coachWorkingHours.breakBlocks)
      ? coachWorkingHours.breakBlocks
      : []),
    ...(coachWorkingHours &&
    typeof coachWorkingHours === 'object' &&
    'prayerBlocks' in coachWorkingHours &&
    Array.isArray(coachWorkingHours.prayerBlocks)
      ? coachWorkingHours.prayerBlocks
      : []),
  ];

  for (const blk of ruleBlocks) {
    if (blk?.enabled === false) continue;
    const bs = parseTimeToMinutes(blk?.startTime);
    const be = parseTimeToMinutes(blk?.endTime) ?? (bs !== null ? bs + 30 : null);
    if (bs !== null && be !== null && checkIntervalsOverlap(slotStart, slotEnd, bs, be)) {
      return false;
    }
  }

  return true;
}

/**
 * Detects time-range overlap conflicts on `targetDateIso` for `[targetTimeHHmm, +durationMinutes)`,
 * ignoring `'Cancelled'` sessions and an optional `ignoreSessionId` (when dragging/rescheduling an existing card).
 */
export function detectSlotConflict(
  sessions: CoachCalendarSlotSession[],
  targetDateIso: string,
  targetTimeHHmm: string,
  durationMinutes = 60,
  ignoreSessionId?: string
): SlotConflictResult {
  const cleanDate = toDateIsoLocal(targetDateIso);
  const startMin = parseTimeToMinutes(targetTimeHHmm);
  if (!cleanDate || startMin === null) {
    return { hasConflict: false, conflictingSessions: [] };
  }
  const endMin = startMin + Math.max(1, durationMinutes);

  const conflictingSessions = (sessions || []).filter((s) => {
    if (!s) return false;
    if (ignoreSessionId && s.id === ignoreSessionId) return false;
    if (s.status === 'Cancelled') return false;
    if (toDateIsoLocal(s.date) !== cleanDate) return false;

    const sStart = parseTimeToMinutes(s.time);
    if (sStart === null) return false;
    const parsedEnd = parseTimeToMinutes(s.endTime);
    const sEnd =
      parsedEnd !== null && parsedEnd > sStart
        ? parsedEnd
        : sStart + Math.max(1, s.durationMinutes || 60);

    return checkIntervalsOverlap(startMin, endMin, sStart, sEnd);
  });

  return {
    hasConflict: conflictingSessions.length > 0,
    conflictingSessions,
  };
}

/**
 * Computes all free hourly `HH:mm` slots within the coach's shift on `dateIso`.
 */
export function getFreeWorkingHoursForDay(
  coachWorkingHours: CoachWorkingHoursInput,
  sessions: CoachCalendarSlotSession[],
  dateIso: string,
  durationMinutes = 60
): string[] {
  const dayName = getDayNameFromDate(dateIso);
  const shift = parseCoachDayShift(coachWorkingHours, dayName);
  if (!shift.enabled) return [];

  const dur = Math.max(1, durationMinutes);
  const free: string[] = [];

  // Step hourly aligned to shift start (e.g. 09:00, 10:00.. or 09:30, 10:30..)
  for (let m = shift.startMinutes; m + dur <= shift.endMinutes; m += 60) {
    const candidate = minutesToHHmm(m);
    if (!isSlotWithinWorkingHours(coachWorkingHours, dateIso, candidate, dur)) continue;
    const conflict = detectSlotConflict(sessions, dateIso, candidate, dur);
    if (!conflict.hasConflict) {
      free.push(candidate);
    }
  }

  return free;
}

/**
 * Picks the best free `HH:mm` slot on `dateIso` when dropping a client onto a Month-view day cell.
 * Prefers `preferredTimeHHmm` if within working hours & conflict-free, otherwise picks the next
 * free working hour at/after `preferredTimeHHmm` (wrapping to earlier free working hours, and
 * gracefully falling back to standard gym hours `09:00`..`21:00` if off-shift or full).
 */
export function pickNextAvailableTimeForDay(
  coachWorkingHours: CoachWorkingHoursInput,
  sessions: CoachCalendarSlotSession[],
  dateIso: string,
  preferredTimeHHmm?: string,
  durationMinutes = 60
): string {
  const dur = Math.max(1, durationMinutes);
  const preferredMins = preferredTimeHHmm ? parseTimeToMinutes(preferredTimeHHmm) : null;
  const preferredNormalized =
    preferredMins !== null ? minutesToHHmm(preferredMins) : null;

  if (
    preferredNormalized &&
    isSlotWithinWorkingHours(coachWorkingHours, dateIso, preferredNormalized, dur) &&
    !detectSlotConflict(sessions, dateIso, preferredNormalized, dur).hasConflict
  ) {
    return preferredNormalized;
  }

  const freeWorkingHours = getFreeWorkingHoursForDay(
    coachWorkingHours,
    sessions,
    dateIso,
    dur
  );

  if (freeWorkingHours.length > 0) {
    if (preferredMins !== null) {
      const atOrAfter = freeWorkingHours.find((hm) => {
        const m = parseTimeToMinutes(hm);
        return m !== null && m >= preferredMins;
      });
      if (atOrAfter) return atOrAfter;
    }
    return freeWorkingHours[0] || DEFAULT_SHIFT_START_HHMM;
  }

  // Fallback when dropping onto an off-shift day or fully booked shift: find first conflict-free gym hour
  const dayShift = parseCoachDayShift(coachWorkingHours, getDayNameFromDate(dateIso));
  const fallbackBase = preferredMins ?? (dayShift.enabled ? dayShift.startMinutes : 9 * 60);

  for (let offset = 0; offset <= 16; offset++) {
    const hour = 6 + ((Math.floor(fallbackBase / 60) - 6 + offset + 17) % 17);
    const candidate = `${String(Math.max(6, Math.min(22, hour))).padStart(2, '0')}:00`;
    if (!detectSlotConflict(sessions, dateIso, candidate, dur).hasConflict) {
      return candidate;
    }
  }

  return preferredNormalized || dayShift.startTime || DEFAULT_SHIFT_START_HHMM;
}

/**
 * Builds a 35- or 42-cell month calendar grid (`Mon`..`Sun` by default when `weekStartsOn = 1`),
 * enriched with working-day shift labels, sorted daily sessions, and free working hours.
 */
export function buildMonthGrid(
  anchorDate: Date | string,
  workingHours?: CoachWorkingHoursInput,
  sessions: CoachCalendarSlotSession[] = [],
  weekStartsOn: 0 | 1 = 1
): MonthGridDayCell[] {
  const anchor = parseDateIsoLocal(anchorDate);
  const year = anchor.getFullYear();
  const month = anchor.getMonth();

  const firstOfMonth = new Date(year, month, 1, 12, 0, 0, 0);
  const lastOfMonth = new Date(year, month + 1, 0, 12, 0, 0, 0);

  const leadingDays = (firstOfMonth.getDay() - weekStartsOn + 7) % 7;
  const totalCovered = leadingDays + lastOfMonth.getDate();
  const cellCount = totalCovered <= 35 ? 35 : 42;

  const gridStart = new Date(year, month, 1 - leadingDays, 12, 0, 0, 0);
  const todayIso = toDateIsoLocal(new Date());

  // Group sessions by YYYY-MM-DD once for O(1) cell lookup
  const sessionsByDay = new Map<string, CoachCalendarSlotSession[]>();
  for (const s of sessions || []) {
    if (!s || !s.date) continue;
    const key = toDateIsoLocal(s.date);
    if (!key) continue;
    const list = sessionsByDay.get(key) || [];
    list.push(s);
    sessionsByDay.set(key, list);
  }

  for (const list of sessionsByDay.values()) {
    list.sort((a, b) => (parseTimeToMinutes(a.time) ?? 0) - (parseTimeToMinutes(b.time) ?? 0));
  }

  const cells: MonthGridDayCell[] = [];
  for (let i = 0; i < cellCount; i++) {
    const dt = new Date(
      gridStart.getFullYear(),
      gridStart.getMonth(),
      gridStart.getDate() + i,
      12,
      0,
      0,
      0
    );
    const dateIso = toDateIsoLocal(dt);
    const dayName = JS_DAY_TO_NAME[dt.getDay()] || 'Monday';
    const shift = parseCoachDayShift(workingHours, dayName);
    const daySessions = sessionsByDay.get(dateIso) || [];
    const freeHours = getFreeWorkingHoursForDay(workingHours, daySessions, dateIso, 60);

    cells.push({
      date: dt,
      dateIso,
      dayName,
      shortLabel: dayName.slice(0, 3),
      dayNumber: dt.getDate(),
      inCurrentMonth: dt.getMonth() === month && dt.getFullYear() === year,
      isToday: dateIso === todayIso,
      isWorkingDay: shift.enabled,
      shift,
      shiftLabel: shift.label,
      sessions: daySessions,
      freeHours,
    });
  }

  return cells;
}

export function normalizeCoachComparableName(name?: string | null): string {
  return String(name || '')
    .toLowerCase()
    .replace(/^\s*(coach|c\s*\/)\s*/i, '')
    .replace(/\(sgf\)/gi, '')
    .replace(/[^a-z0-9\s]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function collectCoachIdentityTokens(
  coach?: Partial<CoachIdentityLike> | Partial<Coach> | null
): { ids: Set<string>; normalizedName: string } {
  const ids = new Set<string>();
  if (!coach) return { ids, normalizedName: '' };

  const cAny = coach as Record<string, any>;
  const rawCandidates = [
    cAny.id,
    cAny.coachDocId,
    cAny.coachId,
    cAny.userId,
    cAny.customId,
    cAny.linkedUser?.id,
    cAny.linkedUser?.coachId,
    cAny.linkedUser?.customId,
    cAny.linkedUser?.coachDocId,
  ];

  for (const val of rawCandidates) {
    const clean = String(val || '').trim().toLowerCase();
    if (clean) ids.add(clean);
  }

  const normalizedName = normalizeCoachComparableName(
    cAny.name || cAny.linkedUser?.name || ''
  );

  return { ids, normalizedName };
}

/**
 * Matches a raw Firestore/D1 `sessions` record against all known IDs and normalized names
 * of a coach (e.g. `coach.id`, `coach.coachId` `COACH-009`, `coach.userId`, `Ahmed Tarek`).
 */
export function sessionBelongsToCoach(
  rawSession: Record<string, any> | null | undefined,
  coach?: Partial<CoachIdentityLike> | Partial<Coach> | null
): boolean {
  if (!rawSession || !coach) return false;
  const { ids, normalizedName } = collectCoachIdentityTokens(coach);

  const sessionIds = [
    rawSession.coachId,
    rawSession.coachUid,
    rawSession.coachUserId,
    rawSession.coachDocId,
    rawSession.coachCustomId,
    rawSession.trainerId,
    rawSession.instructorId,
  ]
    .map((v) => String(v || '').trim().toLowerCase())
    .filter(Boolean);

  if (sessionIds.some((sid) => ids.has(sid))) {
    return true;
  }

  if (normalizedName) {
    const sessionCoachNames = [
      rawSession.coachName,
      rawSession.trainerName,
      rawSession.instructorName,
    ]
      .map((n) => normalizeCoachComparableName(n))
      .filter(Boolean);
    if (sessionCoachNames.includes(normalizedName)) {
      return true;
    }
  }

  return false;
}

/**
 * Matches whether a `Client` is assigned to `coach` across `assignedCoachId`, `coach.coachId` (e.g. `COACH-009`),
 * `coach.userId`, `assignedCoachCustomId`, `staffAssignments.coach`, active PT package coach fields,
 * and normalized `trainerName` / `assignedCoachName`.
 */
export function clientMatchesCoach(
  client: Client | null | undefined,
  coach?: Partial<CoachIdentityLike> | Partial<Coach> | null
): boolean {
  if (!client || !coach) return false;
  const { ids, normalizedName } = collectCoachIdentityTokens(coach);
  const cAny = client as Record<string, any>;

  const clientCoachIds = [
    client.assignedCoachId,
    client.assignedCoachCustomId,
    cAny.assignedCoachDocId,
    cAny.coachId,
    cAny.trainerId,
    cAny.ptCoachId,
    cAny.assignedTo,
    cAny.staffAssignments?.coach?.uid,
    cAny.staffAssignments?.coach?.staffId,
  ]
    .map((v) => String(v || '').trim().toLowerCase())
    .filter(Boolean);

  if (Array.isArray(client.packages)) {
    for (const pkg of client.packages as Array<Record<string, any>>) {
      if (String(pkg?.status || '').toLowerCase() !== 'active') continue;
      for (const pid of [pkg.coachId, pkg.trainerId, pkg.coachCustomId]) {
        const clean = String(pid || '').trim().toLowerCase();
        if (clean) clientCoachIds.push(clean);
      }
    }
  }

  if (clientCoachIds.some((cid) => ids.has(cid))) {
    return true;
  }

  if (normalizedName) {
    const clientCoachNames = [
      client.assignedCoachName,
      client.trainerName,
      client.coach,
      cAny.coachName,
      cAny.staffAssignments?.coach?.name,
      cAny.staffAssignments?.coach?.staffName,
    ]
      .map((n) => normalizeCoachComparableName(n))
      .filter(Boolean);

    if (Array.isArray(client.packages)) {
      for (const pkg of client.packages as Array<Record<string, any>>) {
        if (String(pkg?.status || '').toLowerCase() !== 'active') continue;
        for (const pname of [pkg.coachName, pkg.trainerName]) {
          const clean = normalizeCoachComparableName(pname);
          if (clean) clientCoachNames.push(clean);
        }
      }
    }

    if (clientCoachNames.includes(normalizedName)) {
      return true;
    }
  }

  return false;
}

export function computeClientPtRemainingInfo(client: Client): {
  ptSessionsRemaining: number;
  activePackageName?: string;
  ptBadgeLabel: string;
} {
  const cAny = client as Record<string, any>;
  const pkgs = Array.isArray(client.packages) ? client.packages : [];

  const activePtPkg = pkgs.find((p: any) => {
    if (String(p?.status || '').toLowerCase() !== 'active') return false;
    const isPt =
      /pt|private|trainer/i.test(`${p?.category || ''} ${p?.packageName || ''}`) ||
      String(p?.type || '').toLowerCase() === 'pt' ||
      String(p?.type || '').toLowerCase() === 'private';
    return isPt;
  });

  const activeAnyPkg =
    activePtPkg ||
    pkgs.find((p: any) => String(p?.status || '').toLowerCase() === 'active');

  const directPt = Number(client.ptSessionsRemaining);
  const pkgPt = Number(activePtPkg?.sessionsRemaining);
  const genericPt =
    typeof client.sessionsRemaining === 'number' &&
    /pt|private|trainer/i.test(String(client.packageType || ''))
      ? client.sessionsRemaining
      : NaN;

  const paidRemaining = Number.isFinite(directPt)
    ? Math.max(0, directPt)
    : Number.isFinite(pkgPt)
      ? Math.max(0, pkgPt)
      : Number.isFinite(genericPt)
        ? Math.max(0, genericPt)
        : 0;

  const freeRemaining = Math.max(0, Number(cAny.freePtSessionsRemaining || 0) || 0);
  const ptSessionsRemaining = paidRemaining + freeRemaining;
  const activePackageName =
    activeAnyPkg?.packageName ||
    (client.packageType && client.packageType !== 'N/A' ? client.packageType : undefined);

  const ptBadgeLabel =
    ptSessionsRemaining > 0
      ? `${ptSessionsRemaining} PT left`
      : activePackageName
        ? activePackageName
        : '0 PT left';

  return {
    ptSessionsRemaining,
    ...(activePackageName ? { activePackageName } : {}),
    ptBadgeLabel,
  };
}

function getInitials(name?: string): string {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const first = parts[0];
  if (!first) return 'M';
  if (parts.length === 1) return first.slice(0, 2).toUpperCase();
  const last = parts[parts.length - 1] || first;
  return `${first.charAt(0)}${last.charAt(0)}`.toUpperCase();
}

/**
 * Filters and enriches clients for the left Kanban draggable client sidebar:
 * - Matches coach's assigned roster (`scope === 'assigned'`) or all active members (`scope === 'all'`)
 * - Computes `ptSessionsRemaining`, `ptBadgeLabel`, `activePackageName`, and `scheduledCountInRange`
 * - Filters cleanly by name, phone (raw or core digits), or `#memberId` / barcode.
 */
export function filterClientsForCoachSidebar(
  allClients: Client[],
  coach: Partial<CoachIdentityLike> | Partial<Coach> | null | undefined,
  searchQuery: string,
  scope: 'assigned' | 'all',
  sessionsInRange: CoachCalendarSlotSession[] = []
): CoachSidebarClientItem[] {
  const scheduledCounts = new Map<string, number>();
  for (const s of sessionsInRange || []) {
    if (!s || !s.clientId || s.status === 'Cancelled') continue;
    scheduledCounts.set(s.clientId, (scheduledCounts.get(s.clientId) || 0) + 1);
  }

  const rawQuery = String(searchQuery || '').trim();
  const lowerQuery = rawQuery.toLowerCase();
  const idQuery = lowerQuery.replace(/^#/, '').trim();
  const queryDigits = getCorePhoneDigits(rawQuery);

  const items: CoachSidebarClientItem[] = [];

  for (const client of allClients || []) {
    if (!client || client.isDeleted) continue;
    const statusLower = String(client.status || '').trim().toLowerCase();
    if (statusLower === 'merged' || statusLower === 'lead') continue;

    const isAssigned = clientMatchesCoach(client, coach);
    if (scope === 'assigned' && !isAssigned) continue;

    const memberCode = getPreferredMemberCode(client) || String(client.memberId || '').replace(/^#/, '').trim();

    if (lowerQuery) {
      const cAny = client as Record<string, any>;
      const nameLower = String(client.name || '').toLowerCase();
      const phoneRaw = String(client.phone || '').toLowerCase();
      const backupPhoneRaw = String(client.backupPhone || '').toLowerCase();
      const memberCodeLower = memberCode.toLowerCase();
      const rawMemberIdLower = String(client.memberId || '').replace(/^#/, '').toLowerCase();
      const barcodeLower = String(client.barcode || '').toLowerCase();
      const accountNumLower = String(client.accountNumber || cAny.redgitsId || '').toLowerCase();

      const clientPhoneDigits = getCorePhoneDigits(client.phone);
      const backupPhoneDigits = getCorePhoneDigits(client.backupPhone);

      const matchesText =
        nameLower.includes(lowerQuery) ||
        phoneRaw.includes(lowerQuery) ||
        backupPhoneRaw.includes(lowerQuery) ||
        (idQuery.length > 0 &&
          (memberCodeLower.includes(idQuery) ||
            rawMemberIdLower.includes(idQuery) ||
            barcodeLower.includes(idQuery) ||
            accountNumLower.includes(idQuery))) ||
        (queryDigits.length >= 4 &&
          (clientPhoneDigits.includes(queryDigits) || backupPhoneDigits.includes(queryDigits)));

      if (!matchesText) continue;
    }

    const ptInfo = computeClientPtRemainingInfo(client);
    const scheduledCountInRange = scheduledCounts.get(client.id) || 0;

    items.push({
      client,
      id: client.id,
      name: client.name || 'Member',
      phone: client.phone || '',
      memberId: memberCode,
      ...(client.photoURL ? { photoURL: client.photoURL } : {}),
      initials: getInitials(client.name),
      isAssignedToCoach: isAssigned,
      ptSessionsRemaining: ptInfo.ptSessionsRemaining,
      ptBadgeLabel: ptInfo.ptBadgeLabel,
      ...(ptInfo.activePackageName ? { activePackageName: ptInfo.activePackageName } : {}),
      scheduledCountInRange,
    });
  }

  items.sort((a, b) => {
    if (scope === 'all' && a.isAssignedToCoach !== b.isAssignedToCoach) {
      return a.isAssignedToCoach ? -1 : 1;
    }
    if ((a.ptSessionsRemaining > 0) !== (b.ptSessionsRemaining > 0)) {
      return a.ptSessionsRemaining > 0 ? -1 : 1;
    }
    return a.name.localeCompare(b.name);
  });

  return items;
}
