import { getGymLocalToUtcIso, GYM_DEFAULT_TIMEZONE } from './dateUtils';

export interface BookingWindowConfig {
  defaultCutoffMinutes: number; // e.g., 60 minutes (1 hour)
  allowWalkInsViaAdminOnly: boolean; // true
}

export const DEFAULT_BOOKING_WINDOW_CONFIG: BookingWindowConfig = {
  defaultCutoffMinutes: 60, // 60 minutes (1 hour) default cutoff before session start
  allowWalkInsViaAdminOnly: true,
};

export class AppError extends Error {
  status: number;
  code: string;

  constructor(message: string, status: number = 400, code: string = 'APP_ERROR') {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    Object.setPrototypeOf(this, AppError.prototype);
  }
}

function parseSessionTimestamp(raw: string): Date | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Naive ISO datetime without timezone offset (e.g. "2026-11-29T19:00:00") must
  // be interpreted in the gym's local timezone (Africa/Cairo), never host/UTC time.
  const naiveMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{1,2}:\d{2})(?::(\d{2})(?:\.\d+)?)?$/);
  if (naiveMatch) {
    const [, datePart, hhmm, secPart] = naiveMatch;
    const utcIso = getGymLocalToUtcIso(datePart, hhmm, GYM_DEFAULT_TIMEZONE);
    const parsed = new Date(utcIso);
    if (!isNaN(parsed.getTime())) {
      const secs = secPart ? parseInt(secPart, 10) : 0;
      if (secs > 0) {
        parsed.setTime(parsed.getTime() + secs * 1000);
      }
      return parsed;
    }
  }

  const d = new Date(trimmed);
  return isNaN(d.getTime()) ? null : d;
}

/**
 * Extracts session start timestamp from diverse possible formats:
 * - session.startTime (ISO string, with or without timezone offset)
 * - session.date + session.time
 * - session.date + session.startTime
 */
export function getSessionStartTime(session: any): Date | null {
  if (!session) return null;

  if (typeof session.startTime === 'string' && session.startTime.trim()) {
    const d = parseSessionTimestamp(session.startTime);
    if (d) return d;
  } else if (session.startTime instanceof Date && !isNaN(session.startTime.getTime())) {
    return session.startTime;
  } else if (session.startTime && typeof session.startTime?.toDate === 'function') {
    const d = session.startTime.toDate();
    if (d instanceof Date && !isNaN(d.getTime())) return d;
  }

  const dateStr = session.date || (typeof session.startTime === 'string' ? session.startTime.substring(0, 10) : null);
  const timeStr = session.time || (typeof session.startTime === 'string' ? session.startTime.substring(11, 16) : null);

  if (dateStr && timeStr) {
    const hasExplicitTz = /Z$|[+-]\d{2}:?\d{2}$/i.test(String(timeStr).trim());
    if (!hasExplicitTz && /^\d{4}-\d{2}-\d{2}$/.test(String(dateStr).trim())) {
      const utcIso = getGymLocalToUtcIso(String(dateStr).trim(), String(timeStr).trim(), GYM_DEFAULT_TIMEZONE);
      const localParsed = new Date(utcIso);
      if (!isNaN(localParsed.getTime())) return localParsed;
    }
    const formattedTime = timeStr.length === 5 ? `${timeStr}:00` : timeStr;
    const combined = new Date(`${dateStr}T${formattedTime}`);
    if (!isNaN(combined.getTime())) return combined;
  }

  return null;
}

/**
 * Resolves cutoff minutes with hierarchical fallbacks:
 * 1. session.cutoffMinutes (per-class override)
 * 2. config.defaultCutoffMinutes (branch or tenant level setting)
 * 3. 60 minutes (default 1 hour)
 */
export function getBookingCutoffMinutes(
  session?: any,
  config?: Partial<BookingWindowConfig> | number | null
): number {
  if (typeof session === 'number' && !isNaN(session)) {
    return session;
  }

  if (session && typeof session === 'object' && session.cutoffMinutes !== undefined && session.cutoffMinutes !== null && !isNaN(Number(session.cutoffMinutes))) {
    return Number(session.cutoffMinutes);
  }

  if (typeof config === 'number' && !isNaN(config)) {
    return config;
  }

  if (config && typeof config === 'object' && config.defaultCutoffMinutes !== undefined && config.defaultCutoffMinutes !== null && !isNaN(Number(config.defaultCutoffMinutes))) {
    return Number(config.defaultCutoffMinutes);
  }

  return DEFAULT_BOOKING_WINDOW_CONFIG.defaultCutoffMinutes;
}

/**
 * Calculates cutoff deadline (sessionStartTime - cutoffMinutes)
 */
export function getBookingCutoffDeadline(sessionStartTime: Date, cutoffMinutes: number = 60): Date {
  return new Date(sessionStartTime.getTime() - cutoffMinutes * 60 * 1000);
}

/**
 * Checks if the current time has passed the booking cutoff deadline for a session.
 * Booking is allowed up to and including `cutoffMinutes` before start time, and blocked inside that window.
 */
export function isBookingCutoffExceeded(
  session: any,
  cutoffMinutes?: number,
  now: Date = new Date()
): boolean {
  const sessionStartTime = getSessionStartTime(session);
  if (!sessionStartTime) return false;

  const resolvedMinutes = cutoffMinutes !== undefined && !isNaN(cutoffMinutes)
    ? cutoffMinutes
    : getBookingCutoffMinutes(session);

  const cutoffDeadline = getBookingCutoffDeadline(sessionStartTime, resolvedMinutes);
  return now.getTime() > cutoffDeadline.getTime();
}

/**
 * Returns user-friendly text describing the cutoff window, e.g. "1h" or "90m"
 */
export function formatCutoffBadgeText(cutoffMinutes: number = 60): string {
  if (cutoffMinutes >= 60 && cutoffMinutes % 60 === 0) {
    return `${cutoffMinutes / 60}h`;
  }
  if (cutoffMinutes > 60) {
    const hours = Math.floor(cutoffMinutes / 60);
    const mins = cutoffMinutes % 60;
    return `${hours}h ${mins}m`;
  }
  return `${cutoffMinutes}m`;
}
