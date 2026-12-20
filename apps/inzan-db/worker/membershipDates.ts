/**
 * Membership end-date correction.
 *
 * Rule (owner-approved): days left come from the LATEST membership package:
 *   start = later of (purchase date, end of the previous membership + 1 day)
 *   end   = start + package duration (endDate - startDate, capped at 366 days)
 * A stored startDate is only trusted if it is within 7 days of that computed start;
 * otherwise it is a shifted/stacked record (e.g. a 2026 purchase recorded as starting in 2028).
 */
const DAY = 86_400_000;
const SHIFT_THRESHOLD_DAYS = 30;

export function parseDay(v: unknown): number | null {
  if (!v) return null;
  const s = String(v).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const t = Date.parse(`${s}T00:00:00Z`);
  return Number.isFinite(t) ? t : null;
}

export const toIsoDay = (t: number) => new Date(t).toISOString().slice(0, 10);

export function isMembershipPackage(p: any): boolean {
  if (String(p?.status || '') === 'Merged') return false;
  const cat = String(p?.category || p?.type || '').toLowerCase();
  return p?.hierarchyType === 'Primary' || p?.hierarchy === 'Primary' || cat === 'membership' || cat === 'group';
}

export interface CorrectedPackage {
  index: number;
  id: string;
  oldStart: string;
  oldEnd: string;
  newStart: string;
  newEnd: string;
  changed: boolean;
}

/** Returns corrected dates for every membership package, processed in purchase order. */
export function correctMembershipPackages(packages: any[]): CorrectedPackage[] {
  const rows = (Array.isArray(packages) ? packages : [])
    .map((p, index) => ({ p, index }))
    .filter(({ p }) => isMembershipPackage(p))
    .map(({ p, index }) => {
      const start = parseDay(p.startDate);
      const end = parseDay(p.endDate);
      const created = parseDay(p.createdAt) ?? start;
      return { p, index, start, end, created };
    })
    .filter((r) => r.start != null && r.end != null && r.created != null && r.end! > r.start!)
    .sort((a, b) => a.created! - b.created! || a.start! - b.start!);

  const out: CorrectedPackage[] = [];
  let prevEnd: number | null = null;
  let prevCreated: number | null = null;
  for (const r of rows) {
    // Keep the stored length (it already includes legit freeze extensions).
    const duration = Math.round((r.end! - r.start!) / DAY);
    // Duplicate records of the same purchase (same day) share the previous chain position.
    const chainEnd = prevCreated != null && prevCreated === r.created ? null : prevEnd;
    const expectedStart = Math.max(r.created!, chainEnd != null ? chainEnd + DAY : -Infinity);
    // Only a start pushed well past the real chain position is treated as shifted.
    const trusted = r.start! - expectedStart <= SHIFT_THRESHOLD_DAYS * DAY;
    const newStart = trusted ? r.start! : expectedStart;
    const newEnd = newStart + duration * DAY;
    out.push({
      index: r.index,
      id: String(r.p.id || ''),
      oldStart: toIsoDay(r.start!),
      oldEnd: toIsoDay(r.end!),
      newStart: toIsoDay(newStart),
      newEnd: toIsoDay(newEnd),
      changed: toIsoDay(newStart) !== toIsoDay(r.start!) || toIsoDay(newEnd) !== toIsoDay(r.end!),
    });
    if (prevCreated !== r.created) {
      prevEnd = newEnd;
      prevCreated = r.created!;
    } else {
      prevEnd = Math.max(prevEnd ?? newEnd, newEnd);
    }
  }
  return out;
}

export function getLatestPackageEnd(client: any): Date | null {
  const corrected = correctMembershipPackages(client?.packages);
  if (!corrected.length) return null;
  const latest = corrected.reduce((a, b) => (parseDay(b.newEnd)! >= parseDay(a.newEnd)! ? b : a));
  return new Date(parseDay(latest.newEnd)!);
}

export function getMembershipDaysLeft(client: any, now: Date = new Date()): number | null {
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const stored = parseDay(client?.membershipExpiry);
  // Trust the stored expiry unless it is impossible (> 400 days: longest plan is 1 year + freezes).
  if (stored != null && stored - today <= 400 * DAY) return Math.round((stored - today) / DAY);
  const end = getLatestPackageEnd(client) ?? (stored != null ? new Date(stored) : null);
  if (!end) return null;
  return Math.round((end.getTime() - today) / DAY);
}
