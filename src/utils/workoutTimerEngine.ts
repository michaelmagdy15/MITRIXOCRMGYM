export type WorkoutTimerMode = 'emom' | 'amrap' | 'tabata' | 'fortime';

export interface WorkoutTimerConfig {
  emomIntervalSec: number; // e.g., 60 for Every Minute on the Minute, or 45/90/120
  emomRounds: number;      // e.g., 10
  amrapMinutes: number;    // e.g., 12
  tabataWorkSec: number;   // e.g., 20
  tabataRestSec: number;   // e.g., 10
  tabataRounds: number;    // e.g., 8
  fortimeCapMinutes: number; // 0 = uncapped stopwatch
}

export const DEFAULT_WORKOUT_TIMER_CONFIG: WorkoutTimerConfig = {
  emomIntervalSec: 60,
  emomRounds: 10,
  amrapMinutes: 12,
  tabataWorkSec: 20,
  tabataRestSec: 10,
  tabataRounds: 8,
  fortimeCapMinutes: 0,
};

export type TimerPhase = 'ready' | 'work' | 'rest' | 'done';

export interface WorkoutTimerSnapshot {
  mode: WorkoutTimerMode;
  phase: TimerPhase;
  displayMs: number;
  countUp: boolean;
  progressRatio: number; // 0..1 within current round or session
  overallProgressRatio: number; // 0..1 overall session
  currentRound: number;
  totalRounds: number;
  secondsRemainingInPhase: number;
  isFinished: boolean;
  totalSessionMs: number;
  badgeText: string;
  compactIslandLabel: string;
}

export function formatTimerClock(ms: number, opts?: { countUp?: boolean }): string {
  const safeMs = Math.max(0, ms);
  const totalSec = opts?.countUp
    ? Math.floor(safeMs / 1000)
    : Math.ceil(safeMs / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function getTotalSessionMs(mode: WorkoutTimerMode, config: WorkoutTimerConfig): number {
  switch (mode) {
    case 'emom':
      return Math.max(1000, config.emomIntervalSec * config.emomRounds * 1000);
    case 'amrap':
      return Math.max(1000, config.amrapMinutes * 60 * 1000);
    case 'tabata':
      return Math.max(
        1000,
        (Math.max(1, config.tabataWorkSec) + Math.max(0, config.tabataRestSec)) *
          Math.max(1, config.tabataRounds) *
          1000
      );
    case 'fortime':
      return config.fortimeCapMinutes > 0 ? config.fortimeCapMinutes * 60 * 1000 : 0;
  }
}

export function computeTimerSnapshot(
  mode: WorkoutTimerMode,
  config: WorkoutTimerConfig,
  elapsedMs: number,
  amrapRounds: number = 0
): WorkoutTimerSnapshot {
  const safeElapsed = Math.max(0, elapsedMs);
  const totalSessionMs = getTotalSessionMs(mode, config);

  if (mode === 'emom') {
    const intervalMs = Math.max(1000, config.emomIntervalSec * 1000);
    const totalRounds = Math.max(1, config.emomRounds);
    if (safeElapsed >= totalSessionMs) {
      return {
        mode,
        phase: 'done',
        displayMs: 0,
        countUp: false,
        progressRatio: 1,
        overallProgressRatio: 1,
        currentRound: totalRounds,
        totalRounds,
        secondsRemainingInPhase: 0,
        isFinished: true,
        totalSessionMs,
        badgeText: `EMOM Complete · ${totalRounds} Rds`,
        compactIslandLabel: `EMOM Done · ${totalRounds}R`,
      };
    }
    const roundIdx = Math.min(totalRounds - 1, Math.floor(safeElapsed / intervalMs));
    const offsetInRound = safeElapsed - roundIdx * intervalMs;
    const remainingMs = Math.max(0, intervalMs - offsetInRound);
    return {
      mode,
      phase: 'work',
      displayMs: remainingMs,
      countUp: false,
      progressRatio: offsetInRound / intervalMs,
      overallProgressRatio: safeElapsed / totalSessionMs,
      currentRound: roundIdx + 1,
      totalRounds,
      secondsRemainingInPhase: Math.ceil(remainingMs / 1000),
      isFinished: false,
      totalSessionMs,
      badgeText: `Round ${roundIdx + 1} of ${totalRounds}`,
      compactIslandLabel: `EMOM R${roundIdx + 1}/${totalRounds}`,
    };
  }

  if (mode === 'amrap') {
    if (safeElapsed >= totalSessionMs) {
      return {
        mode,
        phase: 'done',
        displayMs: 0,
        countUp: false,
        progressRatio: 1,
        overallProgressRatio: 1,
        currentRound: amrapRounds,
        totalRounds: 0,
        secondsRemainingInPhase: 0,
        isFinished: true,
        totalSessionMs,
        badgeText: `AMRAP Complete · ${amrapRounds} Rds`,
        compactIslandLabel: `AMRAP Done · ${amrapRounds}R`,
      };
    }
    const remainingMs = Math.max(0, totalSessionMs - safeElapsed);
    return {
      mode,
      phase: 'work',
      displayMs: remainingMs,
      countUp: false,
      progressRatio: safeElapsed / totalSessionMs,
      overallProgressRatio: safeElapsed / totalSessionMs,
      currentRound: amrapRounds,
      totalRounds: 0,
      secondsRemainingInPhase: Math.ceil(remainingMs / 1000),
      isFinished: false,
      totalSessionMs,
      badgeText: `${amrapRounds} ${amrapRounds === 1 ? 'Round' : 'Rounds'} Logged`,
      compactIslandLabel: `AMRAP · ${amrapRounds}R`,
    };
  }

  if (mode === 'tabata') {
    const workMs = Math.max(1000, config.tabataWorkSec * 1000);
    const restMs = Math.max(0, config.tabataRestSec * 1000);
    const cycleMs = workMs + restMs;
    const totalRounds = Math.max(1, config.tabataRounds);

    if (safeElapsed >= totalSessionMs) {
      return {
        mode,
        phase: 'done',
        displayMs: 0,
        countUp: false,
        progressRatio: 1,
        overallProgressRatio: 1,
        currentRound: totalRounds,
        totalRounds,
        secondsRemainingInPhase: 0,
        isFinished: true,
        totalSessionMs,
        badgeText: `Tabata Complete · ${totalRounds} Rds`,
        compactIslandLabel: `Tabata Done`,
      };
    }

    const roundIdx = Math.min(totalRounds - 1, Math.floor(safeElapsed / cycleMs));
    const offset = safeElapsed - roundIdx * cycleMs;
    const isWork = offset < workMs;

    if (isWork) {
      const rem = workMs - offset;
      return {
        mode,
        phase: 'work',
        displayMs: rem,
        countUp: false,
        progressRatio: offset / workMs,
        overallProgressRatio: safeElapsed / totalSessionMs,
        currentRound: roundIdx + 1,
        totalRounds,
        secondsRemainingInPhase: Math.ceil(rem / 1000),
        isFinished: false,
        totalSessionMs,
        badgeText: `WORK · Round ${roundIdx + 1}/${totalRounds}`,
        compactIslandLabel: `WORK R${roundIdx + 1}/${totalRounds}`,
      };
    }

    const restOffset = offset - workMs;
    const rem = Math.max(0, restMs - restOffset);
    return {
      mode,
      phase: 'rest',
      displayMs: rem,
      countUp: false,
      progressRatio: restMs > 0 ? restOffset / restMs : 1,
      overallProgressRatio: safeElapsed / totalSessionMs,
      currentRound: roundIdx + 1,
      totalRounds,
      secondsRemainingInPhase: Math.ceil(rem / 1000),
      isFinished: false,
      totalSessionMs,
      badgeText: `REST · Next R${Math.min(totalRounds, roundIdx + 2)}/${totalRounds}`,
      compactIslandLabel: `REST R${roundIdx + 1}/${totalRounds}`,
    };
  }

  // For Time (Stopwatch with optional cap)
  const isCapped = totalSessionMs > 0;
  if (isCapped && safeElapsed >= totalSessionMs) {
    return {
      mode,
      phase: 'done',
      displayMs: totalSessionMs,
      countUp: true,
      progressRatio: 1,
      overallProgressRatio: 1,
      currentRound: 1,
      totalRounds: 1,
      secondsRemainingInPhase: 0,
      isFinished: true,
      totalSessionMs,
      badgeText: `Time Cap Reached (${config.fortimeCapMinutes}m)`,
      compactIslandLabel: `Cap ${config.fortimeCapMinutes}m`,
    };
  }

  return {
    mode,
    phase: 'work',
    displayMs: safeElapsed,
    countUp: true,
    progressRatio: isCapped
      ? safeElapsed / totalSessionMs
      : ((safeElapsed % 60000) / 60000),
    overallProgressRatio: isCapped ? safeElapsed / totalSessionMs : 0,
    currentRound: 1,
    totalRounds: 1,
    secondsRemainingInPhase: Math.floor(safeElapsed / 1000),
    isFinished: false,
    totalSessionMs,
    badgeText: isCapped ? `For Time · Cap ${config.fortimeCapMinutes}m` : 'For Time Stopwatch',
    compactIslandLabel: 'FOR TIME',
  };
}
