import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  computeTimerSnapshot,
  DEFAULT_WORKOUT_TIMER_CONFIG,
  formatTimerClock,
  WorkoutTimerConfig,
  WorkoutTimerMode,
  WorkoutTimerSnapshot,
} from '../../utils/workoutTimerEngine';
import { playTimerCue, triggerHaptic, unlockTimerAudio } from '../../utils/haptics';

export type TimerRunStatus = 'idle' | 'countdown' | 'running' | 'paused' | 'done';

export interface TimerSplitEntry {
  id: string;
  label: string;
  elapsedMs: number;
}

export interface IslandNotice {
  id: string;
  title: string;
  tone: 'success' | 'info';
}

export interface WorkoutTimerLogDraft {
  title: string;
  styleTag: string;
  durationSec: number;
  roundsCompleted: number;
  notes: string;
}

interface WorkoutTimerContextValue {
  mode: WorkoutTimerMode;
  config: WorkoutTimerConfig;
  status: TimerRunStatus;
  elapsedMs: number;
  countdownSec: number;
  amrapRounds: number;
  splits: TimerSplitEntry[];
  soundEnabled: boolean;
  hapticsEnabled: boolean;
  snapshot: WorkoutTimerSnapshot;
  islandNotice: IslandNotice | null;
  setMode: (mode: WorkoutTimerMode) => void;
  updateConfig: (patch: Partial<WorkoutTimerConfig>) => void;
  start: () => void;
  pause: () => void;
  resume: () => void;
  reset: () => void;
  finishNow: () => void;
  incrementRound: () => void;
  recordSplit: () => void;
  toggleSound: () => void;
  toggleHaptics: () => void;
  flashIslandNotice: (title: string, tone?: 'success' | 'info') => void;
  buildCompletedDraft: () => WorkoutTimerLogDraft;
}

const WorkoutTimerContext = createContext<WorkoutTimerContextValue | null>(null);

export function WorkoutTimerProvider({ children }: { children: React.ReactNode }) {
  const [mode, setModeState] = useState<WorkoutTimerMode>('emom');
  const [config, setConfig] = useState<WorkoutTimerConfig>(DEFAULT_WORKOUT_TIMER_CONFIG);
  const [status, setStatus] = useState<TimerRunStatus>('idle');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [countdownSec, setCountdownSec] = useState(3);
  const [amrapRounds, setAmrapRounds] = useState(0);
  const [splits, setSplits] = useState<TimerSplitEntry[]>([]);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [hapticsEnabled, setHapticsEnabled] = useState(true);
  const [islandNotice, setIslandNotice] = useState<IslandNotice | null>(null);

  const accumulatedMsRef = useRef(0);
  const startedAtPerfRef = useRef(0);
  const prevPhaseRef = useRef<string>('work');
  const prevRoundRef = useRef<number>(1);
  const prevCountdownWarnRef = useRef<number>(-1);
  const wakeLockRef = useRef<any>(null);
  const noticeTimerRef = useRef<number | null>(null);

  const fireCue = useCallback(
    (haptic: Parameters<typeof triggerHaptic>[0], sound?: Parameters<typeof playTimerCue>[0]) => {
      if (hapticsEnabled) triggerHaptic(haptic);
      if (soundEnabled && sound) playTimerCue(sound);
    },
    [hapticsEnabled, soundEnabled]
  );

  const releaseWakeLock = useCallback(() => {
    try {
      if (wakeLockRef.current) {
        wakeLockRef.current.release?.().catch(() => {});
        wakeLockRef.current = null;
      }
    } catch {}
  }, []);

  const acquireWakeLock = useCallback(() => {
    try {
      if (typeof navigator !== 'undefined' && (navigator as any).wakeLock?.request) {
        (navigator as any).wakeLock
          .request('screen')
          .then((sentinel: any) => {
            wakeLockRef.current = sentinel;
          })
          .catch(() => {});
      }
    } catch {}
  }, []);

  const flashIslandNotice = useCallback((title: string, tone: 'success' | 'info' = 'success') => {
    if (noticeTimerRef.current) {
      window.clearTimeout(noticeTimerRef.current);
    }
    setIslandNotice({ id: `${Date.now()}`, title, tone });
    noticeTimerRef.current = window.setTimeout(() => {
      setIslandNotice(null);
    }, 3200);
  }, []);

  // 3-2-1 prep countdown before GO
  useEffect(() => {
    if (status !== 'countdown') return;
    fireCue('timer-tick', 'tick');
    const interval = window.setInterval(() => {
      setCountdownSec((prev) => {
        if (prev <= 1) {
          accumulatedMsRef.current = 0;
          startedAtPerfRef.current = performance.now();
          prevPhaseRef.current = 'work';
          prevRoundRef.current = 1;
          prevCountdownWarnRef.current = -1;
          setElapsedMs(0);
          setStatus('running');
          fireCue('timer-go', 'go');
          return 3;
        }
        fireCue('timer-tick', 'tick');
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [status, fireCue]);

  // Accurate wall-clock ticker while running
  useEffect(() => {
    if (status !== 'running') {
      releaseWakeLock();
      return;
    }
    acquireWakeLock();

    const tick = () => {
      const nextElapsed = accumulatedMsRef.current + (performance.now() - startedAtPerfRef.current);
      const snap = computeTimerSnapshot(mode, config, nextElapsed, amrapRounds);

      if (snap.isFinished) {
        accumulatedMsRef.current = snap.totalSessionMs || nextElapsed;
        setElapsedMs(accumulatedMsRef.current);
        setStatus('done');
        fireCue('timer-done', 'done');
        flashIslandNotice(`${mode.toUpperCase()} Complete!`, 'success');
        return;
      }

      // Phase transition cues (Tabata Work <-> Rest)
      if (snap.phase !== prevPhaseRef.current) {
        prevPhaseRef.current = snap.phase;
        if (snap.phase === 'rest') {
          fireCue('timer-rest', 'rest');
        } else if (snap.phase === 'work') {
          fireCue('timer-go', 'go');
        }
      } else if ((mode === 'emom' || mode === 'tabata') && snap.currentRound !== prevRoundRef.current) {
        prevRoundRef.current = snap.currentRound;
        fireCue('timer-go', 'go');
      }

      // 3-2-1 phase warning ticks for EMOM / AMRAP / Tabata
      if (mode !== 'fortime') {
        const secLeft = snap.secondsRemainingInPhase;
        if (secLeft >= 1 && secLeft <= 3 && secLeft !== prevCountdownWarnRef.current) {
          prevCountdownWarnRef.current = secLeft;
          fireCue('timer-tick', 'tick');
        } else if (secLeft > 3) {
          prevCountdownWarnRef.current = -1;
        }
      }

      setElapsedMs(nextElapsed);
    };

    const intervalId = window.setInterval(tick, 100);
    return () => {
      window.clearInterval(intervalId);
      releaseWakeLock();
    };
  }, [status, mode, config, amrapRounds, acquireWakeLock, releaseWakeLock, fireCue, flashIslandNotice]);

  const setMode = useCallback((nextMode: WorkoutTimerMode) => {
    triggerHaptic('selection');
    accumulatedMsRef.current = 0;
    setElapsedMs(0);
    setAmrapRounds(0);
    setSplits([]);
    setStatus('idle');
    setModeState(nextMode);
  }, []);

  const updateConfig = useCallback((patch: Partial<WorkoutTimerConfig>) => {
    triggerHaptic('selection');
    setConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const start = useCallback(() => {
    unlockTimerAudio();
    accumulatedMsRef.current = 0;
    setElapsedMs(0);
    setAmrapRounds(0);
    setSplits([]);
    setCountdownSec(3);
    setStatus('countdown');
  }, []);

  const pause = useCallback(() => {
    if (status === 'running') {
      accumulatedMsRef.current += performance.now() - startedAtPerfRef.current;
      setElapsedMs(accumulatedMsRef.current);
      setStatus('paused');
      triggerHaptic('medium');
    } else if (status === 'countdown') {
      setStatus('idle');
      triggerHaptic('light');
    }
  }, [status]);

  const resume = useCallback(() => {
    unlockTimerAudio();
    if (status === 'paused') {
      startedAtPerfRef.current = performance.now();
      setStatus('running');
      triggerHaptic('timer-go');
    }
  }, [status]);

  const reset = useCallback(() => {
    triggerHaptic('light');
    accumulatedMsRef.current = 0;
    setElapsedMs(0);
    setAmrapRounds(0);
    setSplits([]);
    setCountdownSec(3);
    setStatus('idle');
  }, []);

  const finishNow = useCallback(() => {
    const finalElapsed =
      status === 'running'
        ? accumulatedMsRef.current + (performance.now() - startedAtPerfRef.current)
        : elapsedMs;
    accumulatedMsRef.current = finalElapsed;
    setElapsedMs(finalElapsed);
    setStatus('done');
    fireCue('timer-done', 'done');
  }, [status, elapsedMs, fireCue]);

  const incrementRound = useCallback(() => {
    triggerHaptic('success');
    setAmrapRounds((r) => {
      const next = r + 1;
      setSplits((prev) => [
        ...prev,
        { id: `r-${next}-${Date.now()}`, label: `Round ${next}`, elapsedMs },
      ]);
      return next;
    });
  }, [elapsedMs]);

  const recordSplit = useCallback(() => {
    triggerHaptic('medium');
    setSplits((prev) => {
      const idx = prev.length + 1;
      return [...prev, { id: `lap-${idx}-${Date.now()}`, label: `Lap ${idx}`, elapsedMs }];
    });
  }, [elapsedMs]);

  const toggleSound = useCallback(() => {
    unlockTimerAudio();
    triggerHaptic('selection');
    setSoundEnabled((v) => !v);
  }, []);

  const toggleHaptics = useCallback(() => {
    triggerHaptic('selection');
    setHapticsEnabled((v) => !v);
  }, []);

  const snapshot = useMemo(
    () => computeTimerSnapshot(mode, config, elapsedMs, amrapRounds),
    [mode, config, elapsedMs, amrapRounds]
  );

  const buildCompletedDraft = useCallback((): WorkoutTimerLogDraft => {
    const durationSec = Math.max(1, Math.round(elapsedMs / 1000));
    const clock = formatTimerClock(elapsedMs, { countUp: true });
    const modeTitleMap: Record<WorkoutTimerMode, string> = {
      emom: `EMOM ${config.emomRounds}x${config.emomIntervalSec}s`,
      amrap: `${config.amrapMinutes}m AMRAP`,
      tabata: `Tabata ${config.tabataRounds}x(${config.tabataWorkSec}s/${config.tabataRestSec}s)`,
      fortime: 'For Time Conditioning',
    };
    const styleMap: Record<WorkoutTimerMode, string> = {
      emom: 'EMOM',
      amrap: 'AMRAP',
      tabata: 'Tabata',
      fortime: 'Conditioning',
    };
    const roundsCompleted =
      mode === 'amrap'
        ? amrapRounds
        : mode === 'fortime'
        ? Math.max(1, splits.length)
        : snapshot.currentRound;
    const notesParts = [`Timer: ${modeTitleMap[mode]} · Elapsed ${clock}`];
    if (mode === 'amrap') notesParts.push(`Completed Rounds: ${amrapRounds}`);
    if (splits.length > 0) {
      notesParts.push(
        `Splits: ${splits
          .slice(0, 8)
          .map((s) => `${s.label} (${formatTimerClock(s.elapsedMs, { countUp: true })})`)
          .join(', ')}`
      );
    }

    return {
      title: modeTitleMap[mode],
      styleTag: styleMap[mode],
      durationSec,
      roundsCompleted,
      notes: notesParts.join(' | '),
    };
  }, [mode, config, elapsedMs, amrapRounds, splits, snapshot.currentRound]);

  const value = useMemo<WorkoutTimerContextValue>(
    () => ({
      mode,
      config,
      status,
      elapsedMs,
      countdownSec,
      amrapRounds,
      splits,
      soundEnabled,
      hapticsEnabled,
      snapshot,
      islandNotice,
      setMode,
      updateConfig,
      start,
      pause,
      resume,
      reset,
      finishNow,
      incrementRound,
      recordSplit,
      toggleSound,
      toggleHaptics,
      flashIslandNotice,
      buildCompletedDraft,
    }),
    [
      mode,
      config,
      status,
      elapsedMs,
      countdownSec,
      amrapRounds,
      splits,
      soundEnabled,
      hapticsEnabled,
      snapshot,
      islandNotice,
      setMode,
      updateConfig,
      start,
      pause,
      resume,
      reset,
      finishNow,
      incrementRound,
      recordSplit,
      toggleSound,
      toggleHaptics,
      flashIslandNotice,
      buildCompletedDraft,
    ]
  );

  return <WorkoutTimerContext.Provider value={value}>{children}</WorkoutTimerContext.Provider>;
}

export function useOptionalWorkoutTimer(): WorkoutTimerContextValue | null {
  return useContext(WorkoutTimerContext);
}

export function useWorkoutTimer(): WorkoutTimerContextValue {
  const ctx = useContext(WorkoutTimerContext);
  if (!ctx) {
    throw new Error('useWorkoutTimer must be used inside WorkoutTimerProvider');
  }
  return ctx;
}
