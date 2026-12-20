import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, HelpCircle, RotateCcw, Sparkles, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  getTourStepsForTrack,
  TOUR_TRACK_LABELS,
  type RoleTourStep,
  type TourRoleTrack,
} from '../config/roleTourSteps';

interface RoleGuidedTourProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultTrack: TourRoleTrack;
  canSwitchTrack?: boolean;
  onComplete: (track: TourRoleTrack) => void;
  onNavigateStep?: (step: RoleTourStep) => void;
}

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export const RoleGuidedTour: React.FC<RoleGuidedTourProps> = ({
  open,
  onOpenChange,
  defaultTrack,
  canSwitchTrack = false,
  onComplete,
  onNavigateStep,
}) => {
  const [activeTrack, setActiveTrack] = useState<TourRoleTrack>(defaultTrack);
  const [stepIdx, setStepIdx] = useState(0);
  const [rect, setRect] = useState<SpotlightRect | null>(null);

  useEffect(() => {
    if (open) {
      setActiveTrack(defaultTrack);
      setStepIdx(0);
    }
  }, [open, defaultTrack]);

  const steps = useMemo(() => getTourStepsForTrack(activeTrack), [activeTrack]);
  const clampedIdx = Math.min(Math.max(stepIdx, 0), Math.max(0, steps.length - 1));
  const step = steps[clampedIdx];
  const isFirst = clampedIdx === 0;
  const isLast = clampedIdx >= steps.length - 1;

  // Trigger optional tab/section navigation when entering a step, then measure spotlight target.
  useEffect(() => {
    if (!open || !step) return;
    if (onNavigateStep && (step.tab || step.salesSection)) {
      onNavigateStep(step);
    }

    let cancelled = false;
    const measure = () => {
      if (cancelled) return;
      if (!step.selector) {
        setRect(null);
        return;
      }
      const el = document.querySelector(step.selector) as HTMLElement | null;
      if (!el) {
        setRect(null);
        return;
      }
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) {
        setRect(null);
        return;
      }
      // Keep target in view gently on smaller screens.
      const pad = 6;
      if (r.top < 0 || r.bottom > window.innerHeight || r.left < 0 || r.right > window.innerWidth) {
        try {
          el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
        } catch {}
      }
      setRect({
        top: Math.max(4, r.top - pad),
        left: Math.max(4, r.left - pad),
        width: Math.min(window.innerWidth - 8, r.width + pad * 2),
        height: Math.min(window.innerHeight - 8, r.height + pad * 2),
      });
    };

    measure();
    const t1 = window.setTimeout(measure, 180);
    const t2 = window.setTimeout(measure, 500);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);

    return () => {
      cancelled = true;
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [open, step, onNavigateStep]);

  // Keyboard navigation: Right/Enter = Next, Left = Back, Escape = Skip/Close
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onComplete(activeTrack);
        onOpenChange(false);
      } else if (e.key === 'ArrowRight' || (e.key === 'Enter' && (e.target as HTMLElement)?.tagName !== 'SELECT')) {
        e.preventDefault();
        if (isLast) {
          onComplete(activeTrack);
          onOpenChange(false);
        } else {
          setStepIdx((i) => i + 1);
        }
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (!isFirst) setStepIdx((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, isFirst, isLast, activeTrack, onComplete, onOpenChange]);

  if (!open || !step) return null;

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const cardWidth = Math.min(360, vw - 24);
  const useAnchored = Boolean(rect && vw >= 640);

  let cardStyle: React.CSSProperties = {
    position: 'fixed',
    top: '50%',
    left: '50%',
    transform: 'translate(-50%, -50%)',
    width: `${cardWidth}px`,
    maxHeight: 'calc(100dvh - 32px)',
  };

  if (useAnchored && rect) {
    const spaceBelow = vh - (rect.top + rect.height);
    const spaceRight = vw - (rect.left + rect.width);
    if (spaceBelow >= 240) {
      const top = Math.min(vh - 260, rect.top + rect.height + 12);
      const left = Math.max(12, Math.min(vw - cardWidth - 12, rect.left));
      cardStyle = { position: 'fixed', top: `${top}px`, left: `${left}px`, width: `${cardWidth}px` };
    } else if (rect.top >= 240) {
      const top = Math.max(12, rect.top - 220);
      const left = Math.max(12, Math.min(vw - cardWidth - 12, rect.left));
      cardStyle = { position: 'fixed', top: `${top}px`, left: `${left}px`, width: `${cardWidth}px` };
    } else if (spaceRight >= cardWidth + 24) {
      const top = Math.max(16, Math.min(vh - 250, rect.top));
      const left = rect.left + rect.width + 14;
      cardStyle = { position: 'fixed', top: `${top}px`, left: `${left}px`, width: `${cardWidth}px` };
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${TOUR_TRACK_LABELS[activeTrack]} — Step ${clampedIdx + 1} of ${steps.length}`}
      className="fixed inset-0 z-[120] overflow-hidden"
    >
      {/* Backdrop overlay */}
      {!rect && (
        <div
          className="fixed inset-0 bg-black/70 backdrop-blur-[2px] transition-opacity"
          onClick={() => {
            onComplete(activeTrack);
            onOpenChange(false);
          }}
        />
      )}

      {/* Cutout Spotlight Box */}
      {rect && (
        <div
          className="fixed rounded-xl ring-2 ring-emerald-400 pointer-events-none transition-all duration-200"
          style={{
            top: `${rect.top}px`,
            left: `${rect.left}px`,
            width: `${rect.width}px`,
            height: `${rect.height}px`,
            boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.72), 0 0 24px rgba(16, 185, 129, 0.45)',
          }}
        />
      )}

      {/* Anchored / Centered Guide Card */}
      <div
        style={cardStyle}
        className="z-[121] rounded-2xl border border-emerald-500/40 bg-card text-card-foreground shadow-2xl p-4 sm:p-5 space-y-3.5 overflow-y-auto"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/35 text-[10px] font-bold gap-1">
              <Sparkles className="h-3 w-3" />
              {TOUR_TRACK_LABELS[activeTrack]}
            </Badge>
            <span className="text-[11px] font-mono text-muted-foreground">
              {clampedIdx + 1} / {steps.length}
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              onComplete(activeTrack);
              onOpenChange(false);
            }}
            aria-label="Close guide"
            className="h-8 w-8 min-h-[36px] min-w-[36px] rounded-lg hover:bg-muted flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {canSwitchTrack && (
          <div className="flex items-center gap-2">
            <HelpCircle className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
            <select
              aria-label="Choose role walkthrough"
              value={activeTrack}
              onChange={(e) => {
                setActiveTrack(e.target.value as TourRoleTrack);
                setStepIdx(0);
              }}
              className="h-8 flex-1 rounded-lg border border-border bg-background px-2 text-xs font-semibold text-foreground"
            >
              {(Object.keys(TOUR_TRACK_LABELS) as TourRoleTrack[]).map((k) => (
                <option key={k} value={k}>
                  {TOUR_TRACK_LABELS[k]}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="space-y-1.5">
          <h3 className="text-base font-extrabold leading-snug text-foreground">
            {step.title}
          </h3>
          <p className="text-sm leading-relaxed text-muted-foreground">
            {step.body}
          </p>
          {step.actionHint && (
            <p className="text-xs font-semibold text-emerald-400 bg-emerald-500/10 border border-emerald-500/25 rounded-lg px-2.5 py-1.5">
              {step.actionHint}
            </p>
          )}
        </div>

        {/* Progress Dots */}
        <div className="flex items-center gap-1" aria-hidden="true">
          {steps.map((s, i) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setStepIdx(i)}
              className={`h-1.5 rounded-full transition-all cursor-pointer ${
                i === clampedIdx
                  ? 'w-5 bg-emerald-400'
                  : i < clampedIdx
                  ? 'w-2 bg-emerald-500/50'
                  : 'w-2 bg-muted'
              }`}
              title={`Go to step ${i + 1}`}
            />
          ))}
        </div>

        {/* Footer Controls (44px tap targets on mobile) */}
        <div className="flex items-center justify-between gap-2 pt-1 pb-[env(safe-area-inset-bottom,0px)]">
          <div className="flex items-center gap-1">
            {isFirst ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="min-h-[44px] sm:min-h-0 sm:h-9 text-xs text-muted-foreground"
                onClick={() => {
                  onComplete(activeTrack);
                  onOpenChange(false);
                }}
              >
                Skip Tour
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-[44px] sm:min-h-0 sm:h-9 text-xs font-bold gap-1"
                onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Back
              </Button>
            )}
            {isLast && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="min-h-[44px] sm:min-h-0 sm:h-9 text-xs gap-1"
                onClick={() => setStepIdx(0)}
              >
                <RotateCcw className="h-3 w-3" />
                Replay
              </Button>
            )}
          </div>
          <Button
            type="button"
            size="sm"
            className="min-h-[44px] sm:min-h-0 sm:h-9 px-4 text-xs font-extrabold bg-emerald-600 hover:bg-emerald-500 text-white gap-1"
            onClick={() => {
              if (isLast) {
                onComplete(activeTrack);
                onOpenChange(false);
              } else {
                setStepIdx((i) => i + 1);
              }
            }}
          >
            {isLast ? 'Finish Tour' : 'Next'}
            {!isLast && <ChevronRight className="h-3.5 w-3.5" />}
          </Button>
        </div>
      </div>
    </div>
  );
};

export default RoleGuidedTour;
