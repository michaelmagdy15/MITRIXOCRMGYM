/**
 * PT Session Attendance and Token Balance Rules
 * Conforming to Inzan Athletics PRD Sections 6, 12, 17, 21.
 */

export interface PTPackageSnapshot {
  id?: string;
  packageId?: string;
  name?: string;
  packageName?: string;
  type?: string;
  isPT?: boolean;
  sessionsTotal?: number | 'unlimited';
  sessionsRemaining?: number;
  usedSessions?: number;
  status?: string;
  endDate?: string;
}

export interface ClientPTSnapshot {
  id: string;
  name: string;
  sessionsRemaining?: number | 'unlimited';
  usedSessions?: number;
  freePtSessions?: number;
  freePtSessionsUsed?: number;
  membershipExpiry?: string;
  benefits?: Record<string, any>;
  packages?: PTPackageSnapshot[];
  strikes?: number;
  noShowStrikes?: number;
}

export interface PTSessionSnapshot {
  id: string;
  clientId: string;
  date: string;
  time?: string;
  startTime?: string;
  status: 'Scheduled' | 'Attended' | 'Completed' | 'No Show' | 'Coach No Show' | 'Cancelled' | 'Rescheduled';
  deductedOnBook?: boolean;
  isFreePtSession?: boolean;
  coachNoShowCompensatedDays?: number;
}

export interface SessionDeductionResult {
  clientUpdates: Partial<ClientPTSnapshot>;
  actionTaken: 'deducted' | 'restored' | 'unchanged' | 'forfeited_late_cancel';
  action: 'deducted' | 'restored' | 'unchanged' | 'forfeited_late_cancel';
  compensateExpiryDays: number;
  reason: string;
}

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

function shiftYmdDate(rawDate: string | undefined, days: number, now: Date): string {
  const todayYmd = now.toISOString().slice(0, 10);
  let baseYmd = todayYmd;
  if (rawDate) {
    const clean = String(rawDate).trim().slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
      baseYmd = days > 0 && clean < todayYmd ? todayYmd : clean;
    }
  }
  const [y = 2026, m = 1, d = 1] = baseYmd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function parseSessionStartMs(dateStr: string, timeStr?: string, startTimeIso?: string): number {
  if (startTimeIso) {
    const parsed = new Date(startTimeIso).getTime();
    if (!isNaN(parsed)) return parsed;
  }
  if (dateStr) {
    const parsed = new Date(`${dateStr}T${timeStr || '10:00'}:00`).getTime();
    if (!isNaN(parsed)) return parsed;
  }
  return NaN;
}

/**
 * Calculates updated package and client balances when a PT session changes status.
 */
export function calculatePTBalanceTransition(
  session: PTSessionSnapshot,
  newStatus: 'Scheduled' | 'Attended' | 'No Show' | 'Coach No Show' | 'Cancelled' | 'Rescheduled',
  client: ClientPTSnapshot,
  now: Date = new Date()
): SessionDeductionResult {
  const oldStatus = session.status;
  const isCurrentlyDeducted =
    oldStatus === 'Attended' ||
    oldStatus === 'Completed' ||
    oldStatus === 'No Show' ||
    (oldStatus === 'Scheduled' && Boolean(session.deductedOnBook));

  const priorCompDays = Number(session.coachNoShowCompensatedDays ?? (oldStatus === 'Coach No Show' ? 7 : 0));
  const wasCoachNoShow = oldStatus === 'Coach No Show' || priorCompDays > 0;

  // Session start time calculation
  const sessionStartMs = parseSessionStartMs(session.date, session.time, session.startTime);
  const isLateCancellation = !isNaN(sessionStartMs) && (sessionStartMs - now.getTime() < TWENTY_FOUR_HOURS_MS);

  let targetShouldBeDeducted = false;
  let action: 'deducted' | 'restored' | 'unchanged' | 'forfeited_late_cancel' = 'unchanged';
  let compensateExpiryDays = 0;
  let reason = '';

  if (newStatus === 'Attended') {
    targetShouldBeDeducted = true;
    action = isCurrentlyDeducted ? 'unchanged' : 'deducted';
    reason = 'Attended private personal training session.';
  } else if (newStatus === 'No Show') {
    targetShouldBeDeducted = true;
    action = isCurrentlyDeducted ? 'unchanged' : 'deducted';
    reason = 'Member was no-show; session token deducted per gym policy.';
  } else if (newStatus === 'Coach No Show') {
    targetShouldBeDeducted = false;
    action = isCurrentlyDeducted ? 'restored' : 'unchanged';
    compensateExpiryDays = wasCoachNoShow ? 0 : 7;
    reason = isCurrentlyDeducted
      ? 'Coach no-show: session token refunded and package extended by +7 days.'
      : 'Coach no-show: session preserved (not deducted) and package extended by +7 days.';
  } else if (newStatus === 'Cancelled') {
    if (isLateCancellation) {
      targetShouldBeDeducted = true;
      action = isCurrentlyDeducted ? 'unchanged' : 'forfeited_late_cancel';
      reason = 'Late cancellation (<24h notice); session token forfeited per gym policy.';
    } else {
      targetShouldBeDeducted = false;
      action = isCurrentlyDeducted ? 'restored' : 'unchanged';
      reason = 'Session cancelled in advance (>24h notice); token preserved/restored.';
    }
  } else if (newStatus === 'Scheduled' || newStatus === 'Rescheduled') {
    targetShouldBeDeducted = Boolean(session.deductedOnBook);
    action = isCurrentlyDeducted && !targetShouldBeDeducted ? 'restored' : 'unchanged';
    reason = newStatus === 'Rescheduled' ? 'Session rescheduled; token preserved.' : 'Session reset to scheduled; token restored.';
  }

  if (newStatus !== 'Coach No Show' && wasCoachNoShow) {
    compensateExpiryDays = -Math.max(1, priorCompDays);
  }

  // If neither token balance nor expiry compensation changed, return unchanged
  if (isCurrentlyDeducted === targetShouldBeDeducted && compensateExpiryDays === 0) {
    return {
      clientUpdates: {},
      actionTaken: 'unchanged',
      action: 'unchanged',
      compensateExpiryDays: 0,
      reason: `No token balance adjustment needed (${oldStatus} -> ${newStatus}).`
    };
  }

  // Clone packages
  const packages: PTPackageSnapshot[] = Array.isArray(client.packages)
    ? client.packages.map((p) => ({ ...p }))
    : [];

  const tokenChanged = isCurrentlyDeducted !== targetShouldBeDeducted;
  const delta = tokenChanged ? (targetShouldBeDeducted ? -1 : 1) : 0; // -1 deducts 1, +1 restores 1

  // Find target PT package
  let matchedPackageIndex = -1;
  for (let i = 0; i < packages.length; i++) {
    const pkg = packages[i]!;
    if (
      (pkg as any).isWrongEntry === true ||
      String(pkg.status || '').toLowerCase() === 'wrong entry' ||
      String((pkg as any).subscriptionType || '').toLowerCase() === 'wrongentry'
    ) {
      continue;
    }
    const isPt =
      pkg.isPT === true ||
      pkg.type === 'pt' ||
      (pkg.name || '').toLowerCase().includes('pt') ||
      (pkg.packageName || '').toLowerCase().includes('pt');

    if (isPt && pkg.sessionsTotal !== 'unlimited') {
      matchedPackageIndex = i;
      break;
    }
  }

  if (matchedPackageIndex >= 0 && delta !== 0) {
    const pkg = packages[matchedPackageIndex]!;
    const curRem = pkg.sessionsRemaining ?? 0;
    const curUsed = pkg.usedSessions ?? 0;

    if (delta < 0) {
      pkg.sessionsRemaining = Math.max(0, curRem - 1);
      pkg.usedSessions = curUsed + 1;
    } else {
      pkg.sessionsRemaining = curRem + 1;
      pkg.usedSessions = Math.max(0, curUsed - 1);
    }
  }

  let updatedMembershipExpiry: string | undefined;
  if (compensateExpiryDays !== 0) {
    updatedMembershipExpiry = shiftYmdDate(client.membershipExpiry, compensateExpiryDays, now);
    if (matchedPackageIndex >= 0) {
      const pkg = packages[matchedPackageIndex]!;
      pkg.endDate = shiftYmdDate(pkg.endDate || client.membershipExpiry, compensateExpiryDays, now);
    }
  }

  // Update client root balance
  let updatedRemaining = client.sessionsRemaining;
  let updatedUsed = client.usedSessions ?? 0;

  const freePtTotal = Number(client.freePtSessions ?? client.benefits?.freePtSessions ?? 0);
  const currentFreePtUsed = Number(client.freePtSessionsUsed ?? client.benefits?.freePtSessionsUsed ?? 0);
  const isUsingFreePt = delta !== 0 && (
    Boolean(session.isFreePtSession) || (matchedPackageIndex < 0 && (!client.sessionsRemaining || client.sessionsRemaining === 0) && freePtTotal > 0)
  );

  if (isUsingFreePt) {
    const nextFreePtUsed = delta < 0
      ? Math.min(freePtTotal > 0 ? freePtTotal : currentFreePtUsed + 1, currentFreePtUsed + 1)
      : Math.max(0, currentFreePtUsed - 1);
    return {
      clientUpdates: {
        packages,
        ...(updatedMembershipExpiry ? { membershipExpiry: updatedMembershipExpiry } : {}),
        freePtSessionsUsed: nextFreePtUsed,
        benefits: {
          ...(client.benefits || {}),
          freePtSessions: freePtTotal,
          freePtSessionsUsed: nextFreePtUsed,
        }
      },
      actionTaken: action,
      action,
      compensateExpiryDays,
      reason: `${reason} (Free PT Quota: ${nextFreePtUsed}/${freePtTotal} used)`
    };
  }

  if (delta !== 0) {
    if (typeof client.sessionsRemaining === 'number') {
      if (delta < 0) {
        updatedRemaining = Math.max(0, client.sessionsRemaining - 1);
        updatedUsed = updatedUsed + 1;
      } else {
        updatedRemaining = client.sessionsRemaining + 1;
        updatedUsed = Math.max(0, updatedUsed - 1);
      }
    } else if (client.sessionsRemaining === 'unlimited') {
      if (delta < 0) {
        updatedUsed = updatedUsed + 1;
      } else {
        updatedUsed = Math.max(0, updatedUsed - 1);
      }
    }
  }

  const syncedPtRem = typeof updatedRemaining === 'number' ? Math.max(0, updatedRemaining) : undefined;
  return {
    clientUpdates: {
      ...(packages.length > 0 ? { packages } : {}),
      ...(delta !== 0
        ? {
            sessionsRemaining: updatedRemaining,
            usedSessions: updatedUsed,
            ...(syncedPtRem !== undefined
              ? {
                  ptSessionsRemaining: syncedPtRem,
                  paidPtSessionsRemaining: syncedPtRem,
                }
              : {}),
          }
        : {}),
      ...(updatedMembershipExpiry ? { membershipExpiry: updatedMembershipExpiry } : {}),
    },
    actionTaken: action,
    action,
    compensateExpiryDays,
    reason
  };
}
