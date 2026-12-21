export type SmartWodMode = 'emom' | 'amrap' | 'tabata' | 'for_time' | 'rest';

export interface LiveWorkoutSet {
  id: string;
  setNumber: number;
  type: 'Normal' | 'Warmup' | 'Drop' | 'Failure';
  weightKg: number;
  reps: number;
  rpe?: number;
  completed: boolean;
}

export interface LiveWorkoutExercise {
  id: string;
  name: string;
  category: string;
  equipment?: string;
  gifUrl?: string;
  previousBest?: { weight: number; reps: number; date: string };
  sets: LiveWorkoutSet[];
}

export interface SmartWodTimerConfig {
  workSec: number;
  restSec: number;
  totalRounds: number;
  durationMin: number;
}

export interface SmartWodTimerSnapshot {
  mode: SmartWodMode;
  phase: 'WORK' | 'REST' | 'DONE';
  displaySeconds: number;
  currentRound: number;
  totalRounds: number;
  amrapRoundsCompleted?: number;
  running: boolean;
  updatedAt: string;
}

export interface LiveWorkoutSessionDoc {
  kind: 'live_floor_session';
  status: 'active' | 'completed';
  clientId: string;
  clientName: string;
  coachId: string;
  coachName: string;
  startedAt: string;
  endedAt?: string;
  sessionId?: string;
  isWalkIn: boolean;
  exercises: LiveWorkoutExercise[];
  timerState?: SmartWodTimerSnapshot | null;
  updatedAt: string;
  updatedBy: 'coach' | 'member';
}

export function getLiveWorkoutDocId(clientId: string): string {
  return `live_${String(clientId || '').trim()}`;
}

export function stepWeightKg(current: number, delta: number): number {
  const base = Number.isFinite(current) ? current : 0;
  const next = Math.round((base + delta) * 2) / 2;
  return Math.max(0, next);
}

export function stepReps(current: number, delta: number): number {
  const base = Number.isFinite(current) ? Math.round(current) : 1;
  return Math.max(1, base + Math.round(delta));
}

export function computeSmartWodDisplay(
  mode: SmartWodMode,
  config: Partial<SmartWodTimerConfig>,
  elapsedSec: number
): {
  phase: 'WORK' | 'REST' | 'DONE';
  displaySeconds: number;
  currentRound: number;
  totalRounds: number;
  progressPct: number;
} {
  const elapsed = Math.max(0, Math.floor(Number.isFinite(elapsedSec) ? elapsedSec : 0));
  const workSec = Math.max(1, Math.floor(config.workSec ?? (mode === 'tabata' ? 20 : 60)));
  const restSec = Math.max(0, Math.floor(config.restSec ?? (mode === 'tabata' ? 10 : 60)));
  const totalRounds = Math.max(1, Math.floor(config.totalRounds ?? (mode === 'tabata' ? 8 : 10)));
  const durationMin = Math.max(1, Math.floor(config.durationMin ?? 12));

  if (mode === 'emom') {
    const totalSec = workSec * totalRounds;
    if (elapsed >= totalSec) {
      return { phase: 'DONE', displaySeconds: 0, currentRound: totalRounds, totalRounds, progressPct: 100 };
    }
    const currentRound = Math.min(totalRounds, Math.floor(elapsed / workSec) + 1);
    const inInterval = elapsed % workSec;
    return {
      phase: 'WORK',
      displaySeconds: workSec - inInterval,
      currentRound,
      totalRounds,
      progressPct: Math.min(100, Math.round((elapsed / totalSec) * 100)),
    };
  }

  if (mode === 'amrap') {
    const totalSec = durationMin * 60;
    if (elapsed >= totalSec) {
      return { phase: 'DONE', displaySeconds: 0, currentRound: 1, totalRounds: 1, progressPct: 100 };
    }
    return {
      phase: 'WORK',
      displaySeconds: totalSec - elapsed,
      currentRound: 1,
      totalRounds: 1,
      progressPct: Math.min(100, Math.round((elapsed / totalSec) * 100)),
    };
  }

  if (mode === 'tabata') {
    const cycle = Math.max(1, workSec + restSec);
    const totalSec = cycle * totalRounds;
    if (elapsed >= totalSec) {
      return { phase: 'DONE', displaySeconds: 0, currentRound: totalRounds, totalRounds, progressPct: 100 };
    }
    const currentRound = Math.min(totalRounds, Math.floor(elapsed / cycle) + 1);
    const inCycle = elapsed % cycle;
    const isWork = inCycle < workSec;
    return {
      phase: isWork ? 'WORK' : 'REST',
      displaySeconds: isWork ? workSec - inCycle : cycle - inCycle,
      currentRound,
      totalRounds,
      progressPct: Math.min(100, Math.round((elapsed / totalSec) * 100)),
    };
  }

  if (mode === 'rest') {
    const total = Math.max(1, restSec);
    if (elapsed >= total) {
      return { phase: 'DONE', displaySeconds: 0, currentRound: 1, totalRounds: 1, progressPct: 100 };
    }
    return {
      phase: 'REST',
      displaySeconds: total - elapsed,
      currentRound: 1,
      totalRounds: 1,
      progressPct: Math.min(100, Math.round((elapsed / total) * 100)),
    };
  }

  // for_time (counts up)
  const cap = durationMin * 60;
  return {
    phase: 'WORK',
    displaySeconds: elapsed,
    currentRound: 1,
    totalRounds: 1,
    progressPct: cap > 0 ? Math.min(100, Math.round((elapsed / cap) * 100)) : 0,
  };
}

export function formatTimerClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export interface AthleteQuickBrief {
  latestInBody: {
    weightKg: number | null;
    muscleMassKg: number | null;
    bodyFatPct: number | null;
    score: number | null;
    date: string;
  } | null;
  latestWorkout: {
    date: string;
    coachName: string;
    durationMinutes: number;
    totalVolumeKg: number;
    exercises: Array<{ name: string; bestWeightKg: number; bestReps: number; setsCount: number }>;
  } | null;
  ptSummary: {
    sessionsRemaining: number;
    packageName: string;
    expiryDate: string;
    lastVisitDate: string;
  };
}

function parseSortableTime(raw?: unknown): number {
  if (!raw) return 0;
  const t = Date.parse(String(raw));
  return Number.isFinite(t) ? t : 0;
}

export function buildAthleteQuickBrief(client: any, perfLogs: any[] = []): AthleteQuickBrief {
  // 1. Latest InBody / Visbody scan
  const rawScans = Array.isArray(client?.inbodyScans) ? [...client.inbodyScans] : [];
  rawScans.sort((a, b) => parseSortableTime(b?.date || b?.recordedAt) - parseSortableTime(a?.date || a?.recordedAt));
  const topScan = rawScans[0];
  const latestInBody = topScan
    ? {
        weightKg: Number.isFinite(Number(topScan.weightKg ?? topScan.weight))
          ? Number(topScan.weightKg ?? topScan.weight)
          : null,
        muscleMassKg: Number.isFinite(Number(topScan.muscleMassKg ?? topScan.smm ?? topScan.muscleMass))
          ? Number(topScan.muscleMassKg ?? topScan.smm ?? topScan.muscleMass)
          : null,
        bodyFatPct: Number.isFinite(Number(topScan.bodyFatPct ?? topScan.pbf ?? topScan.bodyFatPercent))
          ? Number(topScan.bodyFatPct ?? topScan.pbf ?? topScan.bodyFatPercent)
          : null,
        score: Number.isFinite(Number(topScan.score ?? topScan.inbodyScore))
          ? Number(topScan.score ?? topScan.inbodyScore)
          : null,
        date: String(topScan.date || topScan.recordedAt || '').slice(0, 10),
      }
    : null;

  // 2. Latest workout log
  const sortedLogs = Array.isArray(perfLogs)
    ? [...perfLogs].sort((a, b) => parseSortableTime(b?.date) - parseSortableTime(a?.date))
    : [];
  const topLog = sortedLogs[0];
  const latestWorkout = topLog
    ? {
        date: String(topLog.date || '').slice(0, 10),
        coachName: String(topLog.coachName || 'Coach'),
        durationMinutes: Number(topLog.durationMinutes || 0),
        totalVolumeKg: Number(topLog.totalVolumeKg || 0),
        exercises: (Array.isArray(topLog.exercises) ? topLog.exercises : []).map((ex: any) => {
          const sets = Array.isArray(ex?.sets) ? ex.sets : [];
          let bestWeightKg = 0;
          let bestReps = 0;
          for (const s of sets) {
            const w = Number(s?.weightKg || 0);
            const r = Number(s?.reps || 0);
            if (w > bestWeightKg || (w === bestWeightKg && r > bestReps)) {
              bestWeightKg = w;
              bestReps = r;
            }
          }
          return {
            name: String(ex?.name || 'Exercise'),
            bestWeightKg,
            bestReps,
            setsCount: sets.length,
          };
        }),
      }
    : null;

  // 3. Active PT summary
  const pkgs = Array.isArray(client?.packages) ? client.packages : [];
  const activePtPkg = pkgs.find((p: any) => {
    const st = String(p?.status || '').toLowerCase();
    const isActive = st === 'active' || st === 'nearly expired' || st === 'nearly_expired' || !st;
    const isWrong = p?.isWrongEntry === true || p?.wrongEntry === true || st === 'wrong entry';
    const label = `${p?.type || ''} ${p?.category || ''} ${p?.packageName || p?.name || ''}`;
    return isActive && !isWrong && /\b(pt|private|trainer|group\s*pt|partner\s*pt)\b/i.test(label);
  });

  const sessionsRemaining = Number(
    activePtPkg?.sessionsRemaining ??
      client?.ptSessionsRemaining ??
      client?.sessionsRemaining ??
      0
  );

  return {
    latestInBody,
    latestWorkout,
    ptSummary: {
      sessionsRemaining: Number.isFinite(sessionsRemaining) ? Math.max(0, sessionsRemaining) : 0,
      packageName: String(activePtPkg?.packageName || activePtPkg?.name || client?.secondaryPackageName || client?.packageType || 'PT Package'),
      expiryDate: String(activePtPkg?.endDate || client?.membershipExpiry || '').slice(0, 10),
      lastVisitDate: String(client?.lastWorkoutAt || client?.lastVisit || '').slice(0, 10),
    },
  };
}

export type CoachLiveAvailability = 'available' | 'on_break' | 'in_session' | 'offline';

export const COACH_AVAILABILITY_STATUSES: Array<{
  key: CoachLiveAvailability;
  label: string;
  dotClass: string;
  pillClass: string;
}> = [
  { key: 'available', label: 'Available', dotClass: 'bg-emerald-500', pillClass: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-500' },
  { key: 'in_session', label: 'In Session', dotClass: 'bg-blue-500', pillClass: 'border-blue-500/40 bg-blue-500/10 text-blue-500' },
  { key: 'on_break', label: 'On Break', dotClass: 'bg-amber-500', pillClass: 'border-amber-500/40 bg-amber-500/10 text-amber-500' },
  { key: 'offline', label: 'Offline', dotClass: 'bg-zinc-500', pillClass: 'border-zinc-500/40 bg-zinc-500/10 text-zinc-400' },
];

export const COACH_BLOCK_PRESETS: Array<{
  id: string;
  label: string;
  shortLabel: string;
  startTime: string;
  emoji: string;
}> = [
  { id: 'dhuhr', label: 'Prayer Time — Dhuhr (صلاة الظهر)', shortLabel: 'Dhuhr 12:00', startTime: '12:00', emoji: '🕌' },
  { id: 'asr', label: 'Prayer Time — Asr (صلاة العصر)', shortLabel: 'Asr 15:00', startTime: '15:00', emoji: '🕌' },
  { id: 'maghrib', label: 'Prayer Time — Maghrib (صلاة المغرب)', shortLabel: 'Maghrib 17:00', startTime: '17:00', emoji: '🕌' },
  { id: 'isha', label: 'Prayer Time — Isha (صلاة العشاء)', shortLabel: 'Isha 19:00', startTime: '19:00', emoji: '🕌' },
  { id: 'meal', label: 'Meal Break (استراحة غداء)', shortLabel: 'Meal Break 14:00', startTime: '14:00', emoji: '🍽️' },
  { id: 'rest', label: 'Rest / Personal Block (راحة)', shortLabel: 'Rest Block 16:00', startTime: '16:00', emoji: '☕' },
];

/**
 * RedGITS-verified `trasnfer` (Staff ID #141) Sales Management account preset
 * requested exclusively by Abdelrahman Adel (Akar).
 * Matches RedGITS sales transfer, rep reassignment, package/freeze, reports, and
 * task management capabilities while blocking destructive admin/financial deletes.
 */
export const TRANSFER_ACCOUNT_PRESET = {
  name: 'Transfer',
  email: 'transfer@inzan.com',
  role: 'manager' as const,
  department: 'Sales' as const,
  jobTitle: 'Sales Manager' as const,
  permissionTemplateId: 'sys-sales-manager',
  uiModePolicy: 'allow_advanced' as const,
  excludeFromSalesLeaderboard: true,
  managedBy: 'Abdelrahman Adel (Akar)',
  customPermissions: {
    'dashboard.view': true,
    'dashboard.view_financials': true,
    'dashboard.view_rep_breakdown': true,
    'dashboard.view_attendance_trends': true,
    'dashboard.view_retention_metrics': true,
    'dashboard.view_global': true,
    'payments.view': true,
    'payments.view_all_branches': true,
    'payments.view_debtors': true,
    'payments.create': true,
    'payments.create_guest': true,
    'payments.edit': true,
    'payments.apply_discount': true,
    'payments.print_receipt': true,
    'payments.view_branch_totals': true,
    'payments.export': true,
    'payments.hold_freeze': true,
    'payments.release_hold': true,
    'payments.upgrade': true,
    'payments.delete': false,
    'payments.refund': false,
    'members.view': true,
    'members.view_all_branches': true,
    'members.view_contact_info': true,
    'members.create': true,
    'members.edit_profile': true,
    'members.edit_status': true,
    'members.manage_packages': true,
    'members.reassign_sales_rep': true,
    'members.adjust_balances': true,
    'members.freeze': true,
    'members.log_interactions': true,
    'members.export': true,
    'members.blacklist': true,
    'members.create_portal_account': true,
    'members.reset_password': true,
    'members.assign_rfid': true,
    'members.delete': false,
    'leads.view_all': true,
    'leads.view_contact_info': true,
    'leads.create': true,
    'leads.import_bulk': true,
    'leads.edit': true,
    'leads.assign': true,
    'leads.transfer': true,
    'leads.convert': true,
    'leads.export': true,
    'attendance.view': true,
    'attendance.checkin': true,
    'attendance.checkin_guests': true,
    'attendance.export': true,
    'packages.view': true,
    'packages.edit': true,
    'reports.view_basic': true,
    'reports.view_advanced': true,
    'reports.view_user_performance': true,
    'reports.view_audit_logs': true,
    'reports.export_csv': true,
    'reports.export_pdf': true,
    'reports.export_excel': true,
    'operations.call_center': true,
    'operations.quotes': true,
    'operations.guest_invites': true,
    'operations.complaints': true,
    'tasks.view': true,
    'tasks.assign': true,
    'tasks.manage_templates': true,
    'finance.lock_period': false,
    'settings.manage_users': false,
    'settings.system_tools': false,
    'settings.manage_permissions': false,
  } as Record<string, boolean>,
};
