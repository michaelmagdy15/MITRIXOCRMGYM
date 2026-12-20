/**
 * Note meta formatting ("20 Dec · Samir") with Africa/Cairo calendar-day boundaries.
 * Pure + dependency-free so it can be unit tested with `node --test`.
 */

export const CAIRO_TZ = 'Africa/Cairo';

/** Placeholder authors written by legacy code paths when the real author was unknown. */
const PLACEHOLDER_AUTHORS = new Set(['', 'sales rep', 'staff', 'unknown', 'system', 'n/a', '-', '—']);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function toDate(value: unknown): Date | null {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return isNaN(value.getTime()) ? null : value;
  if (typeof value === 'number') {
    const d = new Date(value);
    return isNaN(d.getTime()) ? null : d;
  }
  if (typeof value === 'object' && value && typeof (value as { toDate?: unknown }).toDate === 'function') {
    try {
      return toDate((value as { toDate: () => Date }).toDate());
    } catch {
      return null;
    }
  }
  const s = String(value).trim();
  if (!s) return null;
  // Date-only strings are calendar days already: anchor at Cairo noon so the day never shifts.
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const d = new Date(`${s}T12:00:00+02:00`);
    return isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}

/** Calendar day key (YYYY-MM-DD) of an instant in Africa/Cairo. */
export function cairoDayKey(value: unknown): string {
  const d = toDate(value);
  if (!d) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: CAIRO_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function dayKeyToUtcMs(key: string): number {
  const [y, m, d] = key.split('-').map(Number);
  return Date.UTC(y!, (m || 1) - 1, d || 1);
}

/** Whole Cairo calendar days between `value` and `now` (0 = same Cairo day, 1 = yesterday). */
export function cairoDaysAgo(value: unknown, now: Date = new Date()): number | null {
  const a = cairoDayKey(value);
  const b = cairoDayKey(now);
  if (!a || !b) return null;
  return Math.round((dayKeyToUtcMs(b) - dayKeyToUtcMs(a)) / 86_400_000);
}

/** Absolute Cairo date label: "20 Dec" (adds year when not the current Cairo year: "20 Dec 2025"). */
export function formatCairoNoteDate(value: unknown, now: Date = new Date()): string {
  const key = cairoDayKey(value);
  if (!key) return '';
  const [y, m, d] = key.split('-');
  const base = `${Number(d)} ${MONTHS[Number(m) - 1]}`;
  return y === cairoDayKey(now).slice(0, 4) ? base : `${base} ${y}`;
}

/** Short relative hint based on Cairo days; '' when older than a week or in the future. */
export function cairoRelativeHint(value: unknown, now: Date = new Date()): string {
  const diff = cairoDaysAgo(value, now);
  if (diff === null || diff < 0) return '';
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  if (diff < 7) return `${diff}d ago`;
  return '';
}

/** Display author or '' when missing/legacy placeholder. */
export function resolveNoteAuthor(author: unknown): string {
  const s = String(author ?? '').trim();
  return PLACEHOLDER_AUTHORS.has(s.toLowerCase()) ? '' : s;
}

export interface NoteMeta {
  /** Absolute date, e.g. "20 Dec" ('' if no date). */
  date: string;
  /** Relative hint ("Today", "Yesterday", "3d ago") or ''. */
  relative: string;
  /** Author display name or '—' for legacy notes without one. */
  author: string;
  /** Single line: "20 Dec · Samir" (or "— · Samir" / "20 Dec · —"). */
  line: string;
  /** Tooltip text with the relative hint included. */
  title: string;
}

export function formatNoteMeta(input: { date?: unknown; author?: unknown }, now: Date = new Date()): NoteMeta {
  const date = formatCairoNoteDate(input.date, now);
  const relative = cairoRelativeHint(input.date, now);
  const author = resolveNoteAuthor(input.author) || '—';
  const line = `${date || '—'} · ${author}`;
  const title = [date ? `${date}${relative ? ` (${relative})` : ''}` : 'No date', author === '—' ? 'Author unknown' : `by ${author}`].join(' · ');
  return { date, relative, author, line, title };
}

const FULL_MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** Current calendar month key ("YYYY-MM") in Africa/Cairo. */
export function cairoCurrentMonthKey(now: Date = new Date()): string {
  return cairoDayKey(now).slice(0, 7);
}

/** Inclusive YYYY-MM-DD bounds and human label ("December 2026") for a "YYYY-MM" key. */
export function monthBounds(monthKey: string): { from: string; to: string; label: string } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(String(monthKey || '').trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12) return null;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const mm = String(month).padStart(2, '0');
  const dd = String(lastDay).padStart(2, '0');
  return {
    from: `${year}-${mm}-01`,
    to: `${year}-${mm}-${dd}`,
    label: `${FULL_MONTHS[month - 1]} ${year}`,
  };
}
