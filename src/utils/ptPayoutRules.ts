/**
 * Pure PT Payout Eligibility, 24h Cancellation Forfeiture, and Unscheduled Expired
 * Session Retention Rules for Inzan Athletics.
 *
 * Policy Summary:
 * 1. Coaches ARE paid for:
 *    - Attended / Completed PT sessions.
 *    - Scheduled client No-Show sessions (coach blocked the slot).
 *    - Scheduled sessions cancelled < 24h before start (forfeited late cancellation).
 * 2. Coaches are NOT paid (0 EGP coach payout) for:
 *    - Sessions cancelled >= 24h in advance (floating session returned to client).
 *    - Coach No-Show sessions (member receives refund + 7-day extension).
 *    - Scheduled / Rescheduled sessions not yet completed.
 *    - Unscheduled expired sessions remaining on expired PT packages (100% Gym-retained).
 */

import { parseSessionStartMs } from './ptAttendance';

export const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_PT_CANCELLATION_CUTOFF_HOURS = 24;

export interface InzanCommissionTier {
  level: number;
  title: string;
  commissionPct: number;
  notes?: string;
}

/**
 * Official 7-level Inzan Athletics Fitness Department Commission Ladder
 * extracted from `I _ A Fitness Manual.pdf` (Page 6).
 */
export const INZAN_FITNESS_COMMISSION_LADDER: InzanCommissionTier[] = [
  { level: 1, title: 'Trainee', commissionPct: 20, notes: 'Assessment phase' },
  { level: 2, title: 'Junior Coach', commissionPct: 30 },
  { level: 3, title: 'Coach', commissionPct: 35 },
  { level: 4, title: 'Senior Coach', commissionPct: 40 },
  { level: 5, title: 'Asst. Fitness Mgr', commissionPct: 45 },
  { level: 6, title: 'Fitness Manager', commissionPct: 50, notes: 'Variable package' },
  { level: 7, title: 'Studio Manager', commissionPct: 60 },
];

export type PtSessionPayoutClassification =
  | 'payable_attended'
  | 'payable_noshow'
  | 'payable_late_cancel'
  | 'non_payable_advance_cancel'
  | 'non_payable_coach_noshow'
  | 'non_payable_pending';

export interface PtSessionPayoutEvaluation {
  classification: PtSessionPayoutClassification;
  payoutEligible: boolean;
  noticeHours: number | null;
  reason: string;
}

export interface PtPayoutSessionInput {
  id?: string;
  coachId?: string;
  trainerId?: string;
  coachName?: string;
  clientId?: string;
  clientName?: string;
  date?: string;
  time?: string;
  startTime?: string;
  status?: string;
  cancelledAt?: string;
  statusChangedAt?: string;
  forfeitedLateCancel?: boolean;
  payoutEligible?: boolean;
  price?: number;
}

export interface PtPayoutPackageInput {
  id?: string;
  packageId?: string;
  name?: string;
  packageName?: string;
  type?: string;
  isPT?: boolean;
  sessionsTotal?: number | 'unlimited' | string;
  sessionsRemaining?: number | 'unlimited' | string;
  usedSessions?: number;
  status?: string;
  endDate?: string;
  price?: number;
  amount?: number;
  coachId?: string;
  trainerId?: string;
  coachName?: string;
}

export interface PtPayoutClientInput {
  id: string;
  name?: string;
  status?: string;
  assignedCoachId?: string;
  assignedCoachCustomId?: string;
  assignedCoachName?: string;
  trainerName?: string;
  assignedTo?: string;
  packages?: PtPayoutPackageInput[];
}

export interface CoachIdentifiers {
  id: string;
  customId?: string;
  name?: string;
}

export interface UnscheduledExpiredPackageDetail {
  clientId: string;
  clientName: string;
  packageId: string;
  packageName: string;
  endDate: string;
  sessionsTotal: number;
  sessionsRemaining: number;
  estimatedPerSessionValue: number;
  gymRetainedValue: number;
}

export interface CoachPtPayoutBreakdown {
  attendedCount: number;
  noShowPayableCount: number;
  lateCancelPayableCount: number;
  totalPayableSessions: number;
  advanceCancelCount: number;
  coachNoShowCount: number;
  pendingCount: number;
  unscheduledExpiredSessions: number;
  unscheduledExpiredDetails: UnscheduledExpiredPackageDetail[];
  gymRetainedValue: number;
  ptRevenue: number;
  ptPayout: number;
}

/**
 * Normalizes a date/timestamp string into YYYY-MM-DD when possible.
 */
export function normalizeYmd(val: unknown): string {
  if (!val) return '';
  const str = String(val).trim();
  const match = str.match(/^(\d{4}-\d{2}-\d{2})/);
  if (match && match[1]) return match[1];
  const d = new Date(str);
  if (isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

/**
 * Computes how many hours before the scheduled session start the cancellation occurred.
 * Negative values mean cancelled after the session start time.
 * Returns null if either timestamp cannot be parsed.
 */
export function computeCancellationNoticeHours(
  sessionDateStr?: string,
  sessionTimeStr?: string,
  cancelledAtIso?: string,
  startTimeIso?: string
): number | null {
  if (!cancelledAtIso) return null;
  const cancelledMs = new Date(cancelledAtIso).getTime();
  if (isNaN(cancelledMs)) return null;

  const startMs = parseSessionStartMs(sessionDateStr || '', sessionTimeStr, startTimeIso);
  if (isNaN(startMs)) return null;

  return (startMs - cancelledMs) / (60 * 60 * 1000);
}

/**
 * Classifies a single PT session for coach payout eligibility.
 */
export function classifyPtSessionForPayout(
  session: PtPayoutSessionInput,
  cutoffHours: number = DEFAULT_PT_CANCELLATION_CUTOFF_HOURS
): PtSessionPayoutEvaluation {
  const status = String(session.status || '').trim().toLowerCase();

  if (status === 'completed' || status === 'attended') {
    return {
      classification: 'payable_attended',
      payoutEligible: true,
      noticeHours: null,
      reason: 'Completed/attended PT session.',
    };
  }

  if (status === 'no show' || status === 'noshow' || status === 'no_show') {
    return {
      classification: 'payable_noshow',
      payoutEligible: true,
      noticeHours: null,
      reason: 'Client No-Show (scheduled slot was blocked by coach).',
    };
  }

  if (status === 'coach no show' || status === 'coach_no_show' || status === 'coach_noshow') {
    return {
      classification: 'non_payable_coach_noshow',
      payoutEligible: false,
      noticeHours: null,
      reason: 'Coach No-Show (not paid; member refunded +7 days).',
    };
  }

  if (status === 'cancelled' || status === 'canceled') {
    const cancelTimestamp = session.cancelledAt || session.statusChangedAt;
    const noticeHours = computeCancellationNoticeHours(
      session.date,
      session.time,
      cancelTimestamp,
      session.startTime
    );

    if (
      session.forfeitedLateCancel === true ||
      session.payoutEligible === true ||
      (noticeHours !== null && noticeHours < cutoffHours)
    ) {
      return {
        classification: 'payable_late_cancel',
        payoutEligible: true,
        noticeHours,
        reason:
          noticeHours !== null
            ? `Late cancellation (${noticeHours.toFixed(1)}h < ${cutoffHours}h notice; slot blocked).`
            : `Late cancellation (<${cutoffHours}h notice; slot blocked).`,
      };
    }

    return {
      classification: 'non_payable_advance_cancel',
      payoutEligible: false,
      noticeHours,
      reason:
        noticeHours !== null
          ? `Advance cancellation (${noticeHours.toFixed(1)}h >= ${cutoffHours}h notice; floating session retained by member).`
          : `Advance cancellation (>=${cutoffHours}h notice; coach not paid).`,
    };
  }

  return {
    classification: 'non_payable_pending',
    payoutEligible: false,
    noticeHours: null,
    reason: `Session status "${session.status || 'Scheduled'}" is not yet delivered or forfeited.`,
  };
}

function matchesCoach(
  fields: { coachId?: string; trainerId?: string; assignedCoachId?: string; assignedCoachCustomId?: string; assignedTo?: string; coachName?: string; assignedCoachName?: string; trainerName?: string },
  coach: CoachIdentifiers
): boolean {
  const coachId = String(coach.id || '').trim();
  const customId = String(coach.customId || '').trim();
  const coachNameLower = String(coach.name || '').trim().toLowerCase();

  const idCandidates = [
    fields.coachId,
    fields.trainerId,
    fields.assignedCoachId,
    fields.assignedCoachCustomId,
    fields.assignedTo,
  ]
    .map((v) => String(v || '').trim())
    .filter(Boolean);

  if (coachId && idCandidates.includes(coachId)) return true;
  if (customId && idCandidates.includes(customId)) return true;

  if (coachNameLower) {
    const nameCandidates = [fields.coachName, fields.assignedCoachName, fields.trainerName]
      .map((v) => String(v || '').trim().toLowerCase())
      .filter(Boolean);
    if (nameCandidates.includes(coachNameLower)) return true;
  }

  return false;
}

function isPtPackage(pkg: PtPayoutPackageInput): boolean {
  if (pkg.isPT === true) return true;
  const typeLower = String(pkg.type || '').trim().toLowerCase();
  if (typeLower === 'pt' || typeLower === 'personal_training') return true;
  const label = `${pkg.packageName || ''} ${pkg.name || ''}`.trim();
  return /\bpt\b|personal\s*train|private\s*session/i.test(label);
}

/**
 * Finds PT packages belonging to a coach's clients whose expiry falls in the target period
 * (and has already passed relative to `referenceDate`) while still having unscheduled remaining sessions.
 * Per policy, coach payout for these unscheduled expired sessions is 0 EGP (100% Gym-retained).
 */
export function findUnscheduledExpiredPtPackages(
  clients: PtPayoutClientInput[],
  coachIdentifiers: CoachIdentifiers,
  periodStartYmd: string,
  periodEndYmd: string,
  defaultPerSessionValue: number = 0,
  referenceDate: Date = new Date()
): UnscheduledExpiredPackageDetail[] {
  const details: UnscheduledExpiredPackageDetail[] = [];
  const todayYmd = normalizeYmd(referenceDate.toISOString());
  const startYmd = normalizeYmd(periodStartYmd);
  const endYmd = normalizeYmd(periodEndYmd);

  for (const client of clients) {
    const packages = Array.isArray(client.packages) ? client.packages : [];
    const clientMatchesCoach = matchesCoach(client, coachIdentifiers);

    for (const pkg of packages) {
      if (!isPtPackage(pkg)) continue;

      const pkgHasOwnCoach = Boolean(pkg.coachId || pkg.trainerId || pkg.coachName);
      const pkgMatchesCoach = pkgHasOwnCoach
        ? matchesCoach(pkg, coachIdentifiers)
        : clientMatchesCoach;
      if (!pkgMatchesCoach) continue;

      if (pkg.sessionsTotal === 'unlimited' || pkg.sessionsRemaining === 'unlimited') {
        continue;
      }

      const remaining = Number(pkg.sessionsRemaining ?? 0);
      if (!Number.isFinite(remaining) || remaining <= 0) continue;

      const pkgStatus = String(pkg.status || '').trim().toLowerCase();
      if (pkgStatus === 'cancelled' || pkgStatus === 'inactive' || pkgStatus === 'transferred') {
        continue;
      }

      const endYmdPkg = normalizeYmd(pkg.endDate);
      if (!endYmdPkg) continue;

      if (startYmd && endYmdPkg < startYmd) continue;
      if (endYmd && endYmdPkg > endYmd) continue;

      const isExpired = pkgStatus === 'expired' || (todayYmd !== '' && endYmdPkg < todayYmd);
      if (!isExpired) continue;

      const totalNum = Number(pkg.sessionsTotal ?? 0);
      const pkgPrice = Number(pkg.price ?? pkg.amount ?? 0);
      const estimatedPerSessionValue =
        Number.isFinite(pkgPrice) && pkgPrice > 0 && Number.isFinite(totalNum) && totalNum > 0
          ? pkgPrice / totalNum
          : Math.max(0, Number(defaultPerSessionValue) || 0);

      details.push({
        clientId: client.id,
        clientName: client.name || client.id,
        packageId: pkg.id || pkg.packageId || `${client.id}_pt`,
        packageName: pkg.packageName || pkg.name || 'PT Package',
        endDate: endYmdPkg,
        sessionsTotal: Number.isFinite(totalNum) && totalNum > 0 ? totalNum : remaining,
        sessionsRemaining: remaining,
        estimatedPerSessionValue,
        gymRetainedValue: remaining * estimatedPerSessionValue,
      });
    }
  }

  return details;
}

export interface EvaluateCoachPtPayoutsInput {
  sessions: PtPayoutSessionInput[];
  clients?: PtPayoutClientInput[];
  coachIdentifiers: CoachIdentifiers;
  periodStartYmd: string;
  periodEndYmd: string;
  ptRateType?: 'fixed' | 'percentage';
  ptFixedRate?: number;
  ptPercentage?: number;
  avgSessionValue?: number;
  cutoffHours?: number;
  referenceDate?: Date;
}

/**
 * Evaluates all PT sessions and expired PT packages for a single coach within `[periodStartYmd, periodEndYmd]`.
 */
export function evaluateCoachPtPayouts(input: EvaluateCoachPtPayoutsInput): CoachPtPayoutBreakdown {
  const startYmd = normalizeYmd(input.periodStartYmd);
  const endYmd = normalizeYmd(input.periodEndYmd);
  const cutoffHours = input.cutoffHours ?? DEFAULT_PT_CANCELLATION_CUTOFF_HOURS;

  let attendedCount = 0;
  let noShowPayableCount = 0;
  let lateCancelPayableCount = 0;
  let advanceCancelCount = 0;
  let coachNoShowCount = 0;
  let pendingCount = 0;
  let ptRevenue = 0;
  let ptPayout = 0;

  const fixedRate = Math.max(0, Number(input.ptFixedRate ?? 0) || 0);
  const pctRate = Math.max(0, Number(input.ptPercentage ?? 0) || 0);
  const avgValue = Math.max(0, Number(input.avgSessionValue ?? 0) || 0);
  const usePercentageMode =
    input.ptRateType === 'percentage' || (!fixedRate && pctRate > 0);

  for (const s of input.sessions) {
    if (!matchesCoach(s, input.coachIdentifiers)) continue;
    const sYmd = normalizeYmd(s.date || s.startTime);
    if (!sYmd) continue;
    if (startYmd && sYmd < startYmd) continue;
    if (endYmd && sYmd > endYmd) continue;

    const evalResult = classifyPtSessionForPayout(s, cutoffHours);
    switch (evalResult.classification) {
      case 'payable_attended':
        attendedCount++;
        break;
      case 'payable_noshow':
        noShowPayableCount++;
        break;
      case 'payable_late_cancel':
        lateCancelPayableCount++;
        break;
      case 'non_payable_advance_cancel':
        advanceCancelCount++;
        break;
      case 'non_payable_coach_noshow':
        coachNoShowCount++;
        break;
      case 'non_payable_pending':
        pendingCount++;
        break;
    }

    if (evalResult.payoutEligible) {
      const sessionVal = Number(s.price ?? 0) > 0 ? Number(s.price) : avgValue;
      ptRevenue += sessionVal;
      if (usePercentageMode) {
        ptPayout += sessionVal * (pctRate / 100);
      } else {
        ptPayout += fixedRate;
      }
    }
  }

  const totalPayableSessions = attendedCount + noShowPayableCount + lateCancelPayableCount;
  const unscheduledExpiredDetails = findUnscheduledExpiredPtPackages(
    input.clients || [],
    input.coachIdentifiers,
    startYmd,
    endYmd,
    avgValue,
    input.referenceDate
  );

  let unscheduledExpiredSessions = 0;
  let gymRetainedValue = 0;
  for (const item of unscheduledExpiredDetails) {
    unscheduledExpiredSessions += item.sessionsRemaining;
    gymRetainedValue += item.gymRetainedValue;
  }

  return {
    attendedCount,
    noShowPayableCount,
    lateCancelPayableCount,
    totalPayableSessions,
    advanceCancelCount,
    coachNoShowCount,
    pendingCount,
    unscheduledExpiredSessions,
    unscheduledExpiredDetails,
    gymRetainedValue,
    ptRevenue,
    ptPayout,
  };
}
