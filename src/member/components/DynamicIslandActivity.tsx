import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { CheckCircle2, Maximize2, Pause, Play, Plus, RotateCcw, Timer } from 'lucide-react';
import { useOptionalWorkoutTimer } from '../contexts/WorkoutTimerContext';
import { formatTimerClock } from '../../utils/workoutTimerEngine';
import { getCurrentIPhoneProfile } from '../../utils/iphoneDevice';
import { triggerHaptic } from '../../utils/haptics';

interface DynamicIslandActivityProps {
  onOpenTimer?: () => void;
}

/**
 * Interactive Apple Dynamic Island / Live Activity pill.
 * Anchors gracefully below the Dynamic Island hardware area on iPhone 14 Pro–16 Pro Max
 * or cleanly under the safe-area top bar on iPhone 7–13 / Android when a workout timer is active.
 */
export const DynamicIslandActivity: React.FC<DynamicIslandActivityProps> = ({ onOpenTimer }) => {
  const timer = useOptionalWorkoutTimer();
  const [expanded, setExpanded] = useState(false);

  const profile = useMemo(() => getCurrentIPhoneProfile(), []);

  if (typeof document === 'undefined' || !timer) return null;

  const hasTimerActivity = timer.status !== 'idle';
  const hasNotice = Boolean(timer.islandNotice);
  const visible = hasTimerActivity || hasNotice;

  const isCountdown = timer.status === 'countdown';
  const clockStr = isCountdown
    ? `00:0${timer.countdownSec}`
    : formatTimerClock(timer.snapshot.displayMs, { countUp: timer.snapshot.countUp });

  const phaseColor =
    timer.status === 'done' || timer.islandNotice?.tone === 'success'
      ? 'bg-emerald-400'
      : timer.snapshot.phase === 'rest'
      ? 'bg-amber-400'
      : timer.status === 'paused'
      ? 'bg-zinc-400'
      : 'bg-emerald-400 animate-pulse';

  const topAnchorClass =
    profile.hasDynamicIsland && profile.isStandalone
      ? 'top-[max(0.55rem,calc(var(--safe-top)-2.1rem))]'
      : 'top-[calc(var(--safe-top)+0.45rem)]';

  return createPortal(
    <AnimatePresence>
      {visible && (
        <div
          className={`fixed left-1/2 -translate-x-1/2 z-[85] pointer-events-none px-3 w-full flex justify-center ${topAnchorClass}`}
        >
          <motion.div
            layout
            initial={{ opacity: 0, transform: 'translate3d(0, -14px, 0) scale(0.86)' }}
            animate={{ opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' }}
            exit={{ opacity: 0, transform: 'translate3d(0, -14px, 0) scale(0.86)' }}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            className="pointer-events-auto bg-zinc-950 text-white border border-white/15 shadow-[0_14px_38px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.12)] overflow-hidden"
            style={{
              borderRadius: expanded ? 24 : 9999,
              minWidth: expanded ? 286 : undefined,
              maxWidth: 'calc(100vw - 1.5rem)',
            }}
          >
            {!expanded ? (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('selection');
                  if (hasTimerActivity) {
                    setExpanded(true);
                  } else {
                    onOpenTimer?.();
                  }
                }}
                className="flex items-center gap-2.5 px-3.5 py-1.5 h-9 touch-manipulation select-none active:scale-[0.97] transition-transform"
              >
                {hasNotice && !hasTimerActivity ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                    <span className="text-[11px] font-bold tracking-tight whitespace-nowrap">
                      {timer.islandNotice!.title}
                    </span>
                  </>
                ) : (
                  <>
                    <span className={`h-2 w-2 rounded-full shrink-0 ${phaseColor}`} />
                    <span className="text-[11px] font-bold tracking-tight text-zinc-200 whitespace-nowrap">
                      {isCountdown ? 'GET READY' : timer.snapshot.compactIslandLabel}
                    </span>
                    <span className="font-mono text-xs font-black tabular-nums text-white pl-1 border-l border-white/15">
                      {clockStr}
                    </span>
                  </>
                )}
              </button>
            ) : (
              <div className="p-3.5 space-y-3 w-[300px] max-w-[88vw]">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`h-2.5 w-2.5 rounded-full shrink-0 ${phaseColor}`} />
                    <div className="min-w-0">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 truncate">
                        {timer.snapshot.badgeText}
                      </p>
                      <p className="font-mono text-xl font-black tabular-nums leading-tight text-white">
                        {clockStr}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      setExpanded(false);
                    }}
                    className="h-7 px-2.5 rounded-full bg-white/10 hover:bg-white/20 text-[10px] font-bold text-zinc-200 touch-manipulation"
                  >
                    Hide
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  {timer.status === 'running' ? (
                    <button
                      type="button"
                      onClick={() => timer.pause()}
                      className="flex-1 h-9 rounded-xl bg-amber-500 text-black font-bold text-xs flex items-center justify-center gap-1 touch-manipulation active:scale-95 transition-transform"
                    >
                      <Pause className="h-3.5 w-3.5" /> Pause
                    </button>
                  ) : timer.status === 'paused' ? (
                    <button
                      type="button"
                      onClick={() => timer.resume()}
                      className="flex-1 h-9 rounded-xl bg-emerald-500 text-black font-bold text-xs flex items-center justify-center gap-1 touch-manipulation active:scale-95 transition-transform"
                    >
                      <Play className="h-3.5 w-3.5" /> Resume
                    </button>
                  ) : null}

                  {timer.mode === 'amrap' && timer.status === 'running' && (
                    <button
                      type="button"
                      onClick={() => timer.incrementRound()}
                      className="h-9 px-3 rounded-xl bg-white/15 hover:bg-white/25 text-white font-bold text-xs flex items-center gap-1 touch-manipulation active:scale-95 transition-transform"
                    >
                      <Plus className="h-3.5 w-3.5" /> 1 Rd
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      timer.reset();
                      setExpanded(false);
                    }}
                    aria-label="Reset timer"
                    className="h-9 w-9 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center text-zinc-300 touch-manipulation active:scale-95 transition-transform shrink-0"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                  </button>

                  {onOpenTimer && (
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('light');
                        setExpanded(false);
                        onOpenTimer();
                      }}
                      className="h-9 px-2.5 rounded-xl bg-white/10 hover:bg-white/20 flex items-center gap-1 text-[11px] font-bold text-zinc-100 touch-manipulation active:scale-95 transition-transform shrink-0"
                    >
                      <Maximize2 className="h-3 w-3" /> Open
                    </button>
                  )}
                </div>
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
};

export const DynamicIslandTimerBadgeHint: React.FC = () => (
  <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-emerald-500">
    <Timer className="h-3 w-3" /> Live Island Ready
  </span>
);

export default DynamicIslandActivity;
