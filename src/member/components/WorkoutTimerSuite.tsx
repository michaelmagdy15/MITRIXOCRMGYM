import React from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  CheckCircle2,
  ClipboardPlus,
  Flag,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Timer,
  Volume2,
  VolumeX,
  Vibrate,
} from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  useOptionalWorkoutTimer,
  WorkoutTimerLogDraft,
  WorkoutTimerProvider,
} from '../contexts/WorkoutTimerContext';
import {
  formatTimerClock,
  WorkoutTimerMode,
} from '../../utils/workoutTimerEngine';
import { triggerHaptic } from '../../utils/haptics';

interface WorkoutTimerSuiteProps {
  onLogWorkout?: (draft: WorkoutTimerLogDraft) => void;
}

const MODE_OPTIONS: Array<{ id: WorkoutTimerMode; label: string; desc: string }> = [
  { id: 'emom', label: 'EMOM', desc: 'Every Min on Min' },
  { id: 'amrap', label: 'AMRAP', desc: 'As Many Rounds' },
  { id: 'tabata', label: 'Tabata', desc: 'Work / Rest HIIT' },
  { id: 'fortime', label: 'For Time', desc: 'Stopwatch + Cap' },
];

const TIMER_RING_RADIUS = 88;
const TIMER_RING_CIRCUMFERENCE = 2 * Math.PI * TIMER_RING_RADIUS;

function WorkoutTimerSuiteInner({ onLogWorkout }: WorkoutTimerSuiteProps) {
  const timer = useOptionalWorkoutTimer()!;
  const {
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
    buildCompletedDraft,
  } = timer;

  const isIdle = status === 'idle';
  const isCountdown = status === 'countdown';
  const isRunning = status === 'running';
  const isPaused = status === 'paused';
  const isDone = status === 'done';

  const clockDisplay = isCountdown
    ? `00:0${countdownSec}`
    : formatTimerClock(snapshot.displayMs, { countUp: snapshot.countUp });

  const clampedProgress = Math.max(0, Math.min(1, isCountdown ? 0 : snapshot.progressRatio));
  const strokeDashoffset = TIMER_RING_CIRCUMFERENCE * (1 - clampedProgress);

  const ringStrokeClass = isCountdown
    ? 'stroke-amber-400'
    : isDone
    ? 'stroke-emerald-500'
    : snapshot.phase === 'rest'
    ? 'stroke-amber-400'
    : 'stroke-primary';

  return (
    <div className="space-y-4">
      {/* Mode Selector Bar */}
      <div className="grid grid-cols-4 gap-1 p-1 rounded-2xl bg-muted/70 border border-border/70">
        {MODE_OPTIONS.map((m) => {
          const active = mode === m.id;
          return (
            <button
              key={m.id}
              type="button"
              disabled={!isIdle && !isDone}
              onClick={() => setMode(m.id)}
              className={`relative overflow-hidden py-2 px-1 rounded-xl text-[11px] min-[390px]:text-xs font-extrabold transition-colors touch-manipulation select-none disabled:opacity-50 ${
                active ? 'text-primary-foreground' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="workout-timer-mode-pill"
                  transition={{ type: 'spring', bounce: 0, duration: 0.3 }}
                  className="absolute inset-0 rounded-xl bg-primary shadow-xs"
                />
              )}
              <span className="relative z-10 truncate block">{m.label}</span>
            </button>
          );
        })}
      </div>

      {/* Main Circular Dial Card */}
      <Card className="border border-border/70 bg-card rounded-3xl overflow-hidden shadow-sm">
        <CardContent className="p-4 min-[390px]:p-5 space-y-4">
          {/* Top Status + Audio / Haptic Switches */}
          <div className="flex items-center justify-between gap-2">
            <Badge
              variant="outline"
              className={`text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-1 ${
                snapshot.phase === 'rest'
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-500'
                  : isDone
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-500'
                  : 'border-primary/30 bg-primary/10 text-primary'
              }`}
            >
              {isCountdown ? 'Get Ready' : snapshot.badgeText}
            </Badge>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={toggleSound}
                aria-label={soundEnabled ? 'Mute timer sound' : 'Enable timer sound'}
                className={`h-8 px-2.5 rounded-full border text-[11px] font-bold flex items-center gap-1 touch-manipulation active:scale-95 transition-[transform,background-color] duration-150 ${
                  soundEnabled
                    ? 'bg-primary/10 text-primary border-primary/30'
                    : 'bg-muted/50 text-muted-foreground border-border/60'
                }`}
              >
                {soundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
                <span className="hidden min-[390px]:inline">Beep</span>
              </button>
              <button
                type="button"
                onClick={toggleHaptics}
                aria-label={hapticsEnabled ? 'Disable haptic pulse' : 'Enable haptic pulse'}
                className={`h-8 px-2.5 rounded-full border text-[11px] font-bold flex items-center gap-1 touch-manipulation active:scale-95 transition-[transform,background-color] duration-150 ${
                  hapticsEnabled
                    ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/30'
                    : 'bg-muted/50 text-muted-foreground border-border/60'
                }`}
              >
                <Vibrate className="h-3.5 w-3.5" />
                <span className="hidden min-[390px]:inline">Haptic</span>
              </button>
            </div>
          </div>

          {/* Dial Ring */}
          <div className="relative mx-auto w-[196px] h-[196px] min-[390px]:w-[220px] min-[390px]:h-[220px] flex items-center justify-center">
            <svg viewBox="0 0 204 204" className="w-full h-full -rotate-90">
              <circle
                cx="102"
                cy="102"
                r={TIMER_RING_RADIUS}
                strokeWidth="10"
                fill="none"
                className="stroke-muted/60"
              />
              <circle
                cx="102"
                cy="102"
                r={TIMER_RING_RADIUS}
                strokeWidth="10"
                fill="none"
                strokeLinecap="round"
                strokeDasharray={TIMER_RING_CIRCUMFERENCE}
                strokeDashoffset={strokeDashoffset}
                className={`${ringStrokeClass} transition-[stroke-dashoffset,stroke] duration-150 ease-linear`}
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-3">
              <span className="text-[10px] font-bold uppercase tracking-[0.2em] text-muted-foreground">
                {isCountdown ? 'STARTING IN' : mode.toUpperCase()}
              </span>
              <span className="font-mono text-[clamp(2.35rem,11.5vw,3.5rem)] font-black tracking-tight tabular-nums leading-none mt-1 text-foreground">
                {clockDisplay}
              </span>
              {mode === 'emom' && (
                <span className="text-[11px] font-semibold text-muted-foreground mt-1.5 tabular-nums">
                  {snapshot.currentRound} / {config.emomRounds} Rounds
                </span>
              )}
              {mode === 'tabata' && (
                <span className="text-[11px] font-semibold text-muted-foreground mt-1.5 tabular-nums">
                  R{snapshot.currentRound}/{config.tabataRounds} · {snapshot.phase === 'rest' ? 'Rest' : 'Work'}
                </span>
              )}
              {mode === 'amrap' && (
                <span className="text-[11px] font-bold text-emerald-500 mt-1.5 tabular-nums">
                  {amrapRounds} Rounds Complete
                </span>
              )}
            </div>
          </div>

          {/* Active Running Action Helpers: AMRAP Round Counter / For Time Split */}
          <AnimatePresence>
            {isRunning && mode === 'amrap' && (
              <motion.div
                initial={{ opacity: 0, transform: 'translate3d(0, 6px, 0) scale(0.97)' }}
                animate={{ opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' }}
                exit={{ opacity: 0, transform: 'translate3d(0, 6px, 0) scale(0.97)' }}
                transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
              >
                <Button
                  type="button"
                  onClick={incrementRound}
                  className="w-full h-14 rounded-2xl text-base font-black bg-emerald-600 hover:bg-emerald-700 text-white shadow-md gap-2"
                >
                  <Plus className="h-5 w-5" />
                  Tap Round Complete ({amrapRounds})
                </Button>
              </motion.div>
            )}
            {isRunning && mode === 'fortime' && (
              <motion.div
                initial={{ opacity: 0, transform: 'translate3d(0, 6px, 0) scale(0.97)' }}
                animate={{ opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' }}
                exit={{ opacity: 0, transform: 'translate3d(0, 6px, 0) scale(0.97)' }}
                transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
              >
                <Button
                  type="button"
                  variant="outline"
                  onClick={recordSplit}
                  className="w-full h-12 rounded-2xl text-sm font-bold gap-2"
                >
                  <Flag className="h-4 w-4 text-primary" />
                  Mark Split / Lap ({splits.length})
                </Button>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Primary Play / Pause / Reset Controls */}
          <div className="flex items-center gap-2">
            {isIdle || isDone ? (
              <Button
                type="button"
                onClick={start}
                className="flex-1 h-12 rounded-2xl text-sm min-[390px]:text-base font-extrabold gap-2 shadow-md"
              >
                <Play className="h-4.5 w-4.5" />
                {isDone ? `Restart ${mode.toUpperCase()}` : `Start ${mode.toUpperCase()}`}
              </Button>
            ) : isRunning ? (
              <>
                <Button
                  type="button"
                  onClick={pause}
                  variant="outline"
                  className="flex-1 h-12 rounded-2xl text-sm font-extrabold gap-2 border-amber-500/40 bg-amber-500/10 text-amber-500 hover:bg-amber-500/20"
                >
                  <Pause className="h-4.5 w-4.5" /> Pause
                </Button>
                <Button
                  type="button"
                  onClick={finishNow}
                  variant="secondary"
                  className="h-12 px-4 rounded-2xl text-xs font-extrabold gap-1.5"
                >
                  <CheckCircle2 className="h-4 w-4 text-emerald-500" /> Finish
                </Button>
              </>
            ) : (
              <>
                <Button
                  type="button"
                  onClick={isPaused ? resume : pause}
                  className="flex-1 h-12 rounded-2xl text-sm font-extrabold gap-2"
                >
                  <Play className="h-4.5 w-4.5" />
                  {isPaused ? 'Resume' : 'Cancel'}
                </Button>
                <Button
                  type="button"
                  onClick={reset}
                  variant="outline"
                  aria-label="Reset timer"
                  className="h-12 w-12 rounded-2xl shrink-0"
                >
                  <RotateCcw className="h-4.5 w-4.5" />
                </Button>
              </>
            )}

            {(isDone || (elapsedMs > 0 && isPaused)) && onLogWorkout && (
              <Button
                type="button"
                onClick={() => {
                  triggerHaptic('success');
                  onLogWorkout(buildCompletedDraft());
                }}
                className="h-12 px-4 rounded-2xl text-xs font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5 shrink-0"
              >
                <ClipboardPlus className="h-4 w-4" />
                <span>Log Workout</span>
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Presets & Custom Interval Configuration (Shown when idle/done) */}
      {(isIdle || isDone) && (
        <Card className="border border-border/70 bg-card rounded-2xl">
          <CardContent className="p-3.5 min-[390px]:p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <Timer className="h-3.5 w-3.5 text-primary" />
                {mode.toUpperCase()} Settings
              </span>
              <span className="text-xs font-bold text-foreground tabular-nums">
                {mode === 'emom'
                  ? `Total: ${Math.round((config.emomIntervalSec * config.emomRounds) / 60)}m ${(config.emomIntervalSec * config.emomRounds) % 60}s`
                  : mode === 'amrap'
                  ? `Total: ${config.amrapMinutes} min`
                  : mode === 'tabata'
                  ? `Total: ${Math.round(((config.tabataWorkSec + config.tabataRestSec) * config.tabataRounds) / 60)}m ${((config.tabataWorkSec + config.tabataRestSec) * config.tabataRounds) % 60}s`
                  : config.fortimeCapMinutes > 0
                  ? `Time Cap: ${config.fortimeCapMinutes} min`
                  : 'Open Stopwatch'}
              </span>
            </div>

            {mode === 'emom' && (
              <div className="grid grid-cols-2 gap-2.5">
                <StepperControl
                  label="Interval (sec)"
                  value={`${config.emomIntervalSec}s`}
                  onMinus={() =>
                    updateConfig({ emomIntervalSec: Math.max(15, config.emomIntervalSec - 15) })
                  }
                  onPlus={() =>
                    updateConfig({ emomIntervalSec: Math.min(300, config.emomIntervalSec + 15) })
                  }
                />
                <StepperControl
                  label="Total Rounds"
                  value={`${config.emomRounds}`}
                  onMinus={() => updateConfig({ emomRounds: Math.max(1, config.emomRounds - 1) })}
                  onPlus={() => updateConfig({ emomRounds: Math.min(40, config.emomRounds + 1) })}
                />
              </div>
            )}

            {mode === 'amrap' && (
              <div className="space-y-2.5">
                <div className="flex flex-wrap gap-1.5">
                  {[5, 8, 10, 12, 15, 20].map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      onClick={() => updateConfig({ amrapMinutes: mins })}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold border touch-manipulation active:scale-95 transition-transform ${
                        config.amrapMinutes === mins
                          ? 'bg-primary text-primary-foreground border-primary'
                          : 'bg-background text-muted-foreground border-border/70'
                      }`}
                    >
                      {mins} min
                    </button>
                  ))}
                </div>
                <StepperControl
                  label="Custom Duration (min)"
                  value={`${config.amrapMinutes}m`}
                  onMinus={() =>
                    updateConfig({ amrapMinutes: Math.max(1, config.amrapMinutes - 1) })
                  }
                  onPlus={() =>
                    updateConfig({ amrapMinutes: Math.min(90, config.amrapMinutes + 1) })
                  }
                />
              </div>
            )}

            {mode === 'tabata' && (
              <div className="grid grid-cols-3 gap-2">
                <StepperControl
                  label="Work"
                  value={`${config.tabataWorkSec}s`}
                  onMinus={() =>
                    updateConfig({ tabataWorkSec: Math.max(5, config.tabataWorkSec - 5) })
                  }
                  onPlus={() =>
                    updateConfig({ tabataWorkSec: Math.min(180, config.tabataWorkSec + 5) })
                  }
                />
                <StepperControl
                  label="Rest"
                  value={`${config.tabataRestSec}s`}
                  onMinus={() =>
                    updateConfig({ tabataRestSec: Math.max(0, config.tabataRestSec - 5) })
                  }
                  onPlus={() =>
                    updateConfig({ tabataRestSec: Math.min(120, config.tabataRestSec + 5) })
                  }
                />
                <StepperControl
                  label="Rounds"
                  value={`${config.tabataRounds}`}
                  onMinus={() =>
                    updateConfig({ tabataRounds: Math.max(1, config.tabataRounds - 1) })
                  }
                  onPlus={() =>
                    updateConfig({ tabataRounds: Math.min(30, config.tabataRounds + 1) })
                  }
                />
              </div>
            )}

            {mode === 'fortime' && (
              <StepperControl
                label="Time Cap (0 = No Cap)"
                value={config.fortimeCapMinutes === 0 ? 'None' : `${config.fortimeCapMinutes}m`}
                onMinus={() =>
                  updateConfig({ fortimeCapMinutes: Math.max(0, config.fortimeCapMinutes - 2) })
                }
                onPlus={() =>
                  updateConfig({ fortimeCapMinutes: Math.min(90, config.fortimeCapMinutes + 2) })
                }
              />
            )}
          </CardContent>
        </Card>
      )}

      {/* Recorded Splits / Rounds Log */}
      {splits.length > 0 && (
        <Card className="border border-border/60 bg-card/60 rounded-2xl">
          <CardContent className="p-3.5 space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              Recorded Splits ({splits.length})
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
              {splits.map((s) => (
                <div
                  key={s.id}
                  className="flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-muted/50 border border-border/50 text-xs"
                >
                  <span className="font-semibold text-foreground">{s.label}</span>
                  <span className="font-mono font-bold tabular-nums text-primary">
                    {formatTimerClock(s.elapsedMs, { countUp: true })}
                  </span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function StepperControl({
  label,
  value,
  onMinus,
  onPlus,
}: {
  label: string;
  value: string;
  onMinus: () => void;
  onPlus: () => void;
}) {
  return (
    <div className="rounded-xl border border-border/70 bg-background/60 p-2 flex flex-col gap-1.5">
      <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground text-center truncate">
        {label}
      </span>
      <div className="flex items-center justify-between gap-1">
        <button
          type="button"
          onClick={onMinus}
          className="h-8 w-8 rounded-lg bg-muted hover:bg-muted/80 flex items-center justify-center text-foreground touch-manipulation active:scale-95 transition-transform shrink-0"
          aria-label={`Decrease ${label}`}
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <span className="font-mono text-sm font-black tabular-nums text-foreground">{value}</span>
        <button
          type="button"
          onClick={onPlus}
          className="h-8 w-8 rounded-lg bg-muted hover:bg-muted/80 flex items-center justify-center text-foreground touch-manipulation active:scale-95 transition-transform shrink-0"
          aria-label={`Increase ${label}`}
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

export function WorkoutTimerSuite(props: WorkoutTimerSuiteProps) {
  const existing = useOptionalWorkoutTimer();
  if (existing) {
    return <WorkoutTimerSuiteInner {...props} />;
  }
  return (
    <WorkoutTimerProvider>
      <WorkoutTimerSuiteInner {...props} />
    </WorkoutTimerProvider>
  );
}

export default WorkoutTimerSuite;
