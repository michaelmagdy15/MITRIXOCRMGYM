export const BULLY_INTERVAL_MINUTES = 180; // Remind every 3 hours until Plan + Report are submitted

export interface CairoDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  cycleMonth: string;
}

export function getCairoDateParts(now: Date = new Date()): CairoDateParts {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Cairo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hour12: false,
    }).formatToParts(now);
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value || '0');
    const year = get('year');
    const month = get('month');
    const day = get('day');
    const hour = get('hour') % 24;
    const cycleMonth = `${year}-${String(month).padStart(2, '0')}`;
    return { year, month, day, hour, cycleMonth };
  } catch {
    const y = now.getUTCFullYear();
    const m = now.getUTCMonth() + 1;
    return {
      year: y,
      month: m,
      day: now.getUTCDate(),
      hour: now.getUTCHours(),
      cycleMonth: `${y}-${String(m).padStart(2, '0')}`,
    };
  }
}

export interface EvaluateBullyPingInput {
  cycleMonth: string;
  now?: Date;
  planSubmittedAt?: string | null;
  reportSubmittedAt?: string | null;
  lastBullyPingAt?: string | null;
  intervalMinutes?: number;
}

export interface EvaluateBullyPingResult {
  shouldPing: boolean;
  missingItems: Array<'Monthly Plan' | 'Prior Month Report'>;
  reason: string;
}

/**
 * Evaluates whether a department head should receive a 3-hour monthly reminder ping.
 */
export function shouldSendMonthlyBullyPing(
  input: EvaluateBullyPingInput
): EvaluateBullyPingResult {
  const now = input.now ?? new Date();
  const intervalMin = input.intervalMinutes ?? BULLY_INTERVAL_MINUTES;
  const cairo = getCairoDateParts(now);

  const missingItems: Array<'Monthly Plan' | 'Prior Month Report'> = [];
  if (!input.planSubmittedAt) missingItems.push('Monthly Plan');
  if (!input.reportSubmittedAt) missingItems.push('Prior Month Report');

  if (missingItems.length === 0) {
    return {
      shouldPing: false,
      missingItems: [],
      reason: 'Both Plan and Report submitted for this monthly cycle.',
    };
  }

  // Do not fire for future months that have not reached their 1st day in Cairo yet
  if (cairo.cycleMonth < input.cycleMonth) {
    return {
      shouldPing: false,
      missingItems,
      reason: `Cycle ${input.cycleMonth} has not opened in Africa/Cairo yet.`,
    };
  }

  if (!input.lastBullyPingAt) {
    return {
      shouldPing: true,
      missingItems,
      reason: `Cycle open (day ${cairo.day}): initial reminder due for ${missingItems.join(' + ')}.`,
    };
  }

  const lastPingMs = Date.parse(input.lastBullyPingAt);
  if (Number.isNaN(lastPingMs)) {
    return {
      shouldPing: true,
      missingItems,
      reason: 'Invalid prior timestamp; sending reminder.',
    };
  }

  const elapsedMinutes = (now.getTime() - lastPingMs) / 60000;
  if (elapsedMinutes >= intervalMin) {
    return {
      shouldPing: true,
      missingItems,
      reason: `${Math.floor(elapsedMinutes)}m elapsed (>= ${intervalMin}m cadence) since last reminder.`,
    };
  }

  return {
    shouldPing: false,
    missingItems,
    reason: `Cooldown active (${Math.floor(elapsedMinutes)}m / ${intervalMin}m).`,
  };
}
