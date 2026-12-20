import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  HelpCircle,
  Loader2,
  MapPin,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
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
  brandName?: string;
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
  brandName,
  canSwitchTrack = false,
  onComplete,
  onNavigateStep,
}) => {
  const [activeTrack, setActiveTrack] = useState<TourRoleTrack>(defaultTrack);
  const [stepIdx, setStepIdx] = useState(0);
  const [rect, setRect] = useState<SpotlightRect | null>(null);
  const [isLocating, setIsLocating] = useState(false);

  const onNavigateRef = useRef(onNavigateStep);
  useEffect(() => {
    onNavigateRef.current = onNavigateStep;
  }, [onNavigateStep]);

  useEffect(() => {
    if (open) {
      setActiveTrack(defaultTrack);
      setStepIdx(0);
    }
  }, [open, defaultTrack]);

  const steps = useMemo(() => getTourStepsForTrack(activeTrack, brandName), [activeTrack, brandName]);
  const clampedIdx = Math.min(Math.max(stepIdx, 0), Math.max(0, steps.length - 1));
  const step = steps[clampedIdx];
  const isFirst = clampedIdx === 0;
  const isLast = clampedIdx >= steps.length - 1;

  // Navigate to the step's target page/section once per step transition,
  // then retry-poll up to 2.8s so lazy-loaded chunks mount cleanly before spotlighting.
  useEffect(() => {
    if (!open || !step) return;

    if (onNavigateRef.current && (step.tab || step.salesSection || step.openMobileSidebar !== undefined)) {
      onNavigateRef.current(step);
    }

    let cancelled = false;
    let scrolledOnce = false;
    let pollTimer: number | null = null;
    const startedAt = Date.now();
    const MAX_WAIT_MS = 2800;

    const resolveVisibleElement = (sel?: string): HTMLElement | null => {
      if (!sel) return null;
      const matches = Array.from(document.querySelectorAll(sel)) as HTMLElement[];
      for (const el of matches) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) return el;
      }
      return null;
    };

    const measure = () => {
      if (cancelled) return false;
      if (!step.selector && !step.fallbackSelector) {
        setRect(null);
        setIsLocating(false);
        return true;
      }

      const primary = resolveVisibleElement(step.selector);
      const elapsed = Date.now() - startedAt;
      const el = primary || (elapsed >= 650 ? resolveVisibleElement(step.fallbackSelector) : null);

      if (!el) {
        setRect(null);
        setIsLocating(elapsed < MAX_WAIT_MS);
        return false;
      }

      if (!scrolledOnce) {
        const r0 = el.getBoundingClientRect();
        if (
          r0.top < 0 ||
          r0.bottom > window.innerHeight ||
          r0.left < 0 ||
          r0.right > window.innerWidth
        ) {
          try {
            el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
          } catch {}
        }
        scrolledOnce = true;
      }

      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) {
        setRect(null);
        return false;
      }

      const pad = 6;
      setRect({
        top: Math.max(4, r.top - pad),
        left: Math.max(4, r.left - pad),
        width: Math.min(window.innerWidth - 8, r.width + pad * 2),
        height: Math.min(window.innerHeight - 8, r.height + pad * 2),
      });
      setIsLocating(false);
      return Boolean(primary);
    };

    setRect(null);
    setIsLocating(Boolean(step.selector));
    measure();

    const tick = () => {
      if (cancelled) return;
      const hitPrimary = measure();
      if (Date.now() - startedAt < MAX_WAIT_MS && !hitPrimary) {
        pollTimer = window.setTimeout(tick, 120);
      } else {
        setIsLocating(false);
      }
    };
    pollTimer = window.setTimeout(tick, 120);

    const onViewportChange = () => {
      if (!cancelled) measure();
    };
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);

    return () => {
      cancelled = true;
      if (pollTimer !== null) window.clearTimeout(pollTimer);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
    };
  }, [open, activeTrack, step]);

  // Keyboard navigation: Right/Enter = Next, Left = Back, Escape = Skip/Close
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onComplete(activeTrack);
        onOpenChange(false);
      } else if (
        e.key === 'ArrowRight' ||
        (e.key === 'Enter' && (e.target as HTMLElement)?.tagName !== 'SELECT')
      ) {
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
  const cardWidth = Math.min(380, vw - 24);
  const isMobile = vw < 640;

  let cardStyle: React.CSSProperties = {
    position: 'fixed',
    top: '50%',
    left: '50%',
    transform: 'translate(-50%, -50%)',
    width: `${cardWidth}px`,
    maxHeight: 'calc(100dvh - 32px)',
  };

  if (rect) {
    if (isMobile) {
      const targetCenterY = rect.top + rect.height / 2;
      const dockTop = targetCenterY > vh * 0.55;
      cardStyle = dockTop
        ? {
            position: 'fixed',
            top: 'calc(env(safe-area-inset-top, 0px) + 56px)',
            left: '50%',
            transform: 'translateX(-50%)',
            width: `${cardWidth}px`,
            maxHeight: 'min(52dvh, 420px)',
          }
        : {
            position: 'fixed',
            bottom: 'max(12px, env(safe-area-inset-bottom, 12px))',
            left: '50%',
            transform: 'translateX(-50%)',
            width: `${cardWidth}px`,
            maxHeight: 'min(52dvh, 420px)',
          };
    } else {
      const estCardH = 265;
      const spaceBelow = vh - (rect.top + rect.height);
      const spaceAbove = rect.top;
      const spaceRight = vw - (rect.left + rect.width);
      const spaceLeft = rect.left;

      if (spaceRight >= cardWidth + 24 && rect.width < vw * 0.45) {
        const top = Math.max(16, Math.min(vh - estCardH - 16, rect.top));
        const left = Math.min(vw - cardWidth - 12, rect.left + rect.width + 14);
        cardStyle = {
          position: 'fixed',
          top: `${top}px`,
          left: `${left}px`,
          width: `${cardWidth}px`,
          maxHeight: 'calc(100dvh - 32px)',
        };
      } else if (spaceBelow >= estCardH) {
        const top = Math.min(vh - estCardH - 12, rect.top + rect.height + 14);
        const left = Math.max(12, Math.min(vw - cardWidth - 12, rect.left));
        cardStyle = {
          position: 'fixed',
          top: `${top}px`,
          left: `${left}px`,
          width: `${cardWidth}px`,
          maxHeight: 'calc(100dvh - 32px)',
        };
      } else if (spaceAbove >= estCardH) {
        const top = Math.max(12, rect.top - estCardH - 14);
        const left = Math.max(12, Math.min(vw - cardWidth - 12, rect.left));
        cardStyle = {
          position: 'fixed',
          top: `${top}px`,
          left: `${left}px`,
          width: `${cardWidth}px`,
          maxHeight: 'calc(100dvh - 32px)',
        };
      } else if (spaceLeft >= cardWidth + 24) {
        const top = Math.max(16, Math.min(vh - estCardH - 16, rect.top));
        const left = Math.max(12, rect.left - cardWidth - 14);
        cardStyle = {
          position: 'fixed',
          top: `${top}px`,
          left: `${left}px`,
          width: `${cardWidth}px`,
          maxHeight: 'calc(100dvh - 32px)',
        };
      } else {
        // Large page container target: dock cleanly in bottom-right corner so the user can see the whole page.
        cardStyle = {
          position: 'fixed',
          bottom: '20px',
          right: '20px',
          width: `${cardWidth}px`,
          maxHeight: 'calc(100dvh - 40px)',
        };
      }
    }
  }

  const badgeAbove = rect && rect.top >= 28;
  const progressPct = Math.round(((clampedIdx + 1) / Math.max(1, steps.length)) * 100);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${TOUR_TRACK_LABELS[activeTrack]} — Step ${clampedIdx + 1} of ${steps.length}`}
      className="fixed inset-0 z-[120] overflow-hidden"
    >
      {/* Backdrop overlay when no spotlight target is active yet */}
      {!rect && (
        <div
          className="fixed inset-0 bg-black/70 backdrop-blur-[2px] transition-opacity"
          onClick={() => {
            onComplete(activeTrack);
            onOpenChange(false);
          }}
        />
      )}

      {/* Animated Cutout Spotlight Box */}
      {rect && (
        <div
          className="fixed rounded-xl ring-2 ring-emerald-400 pointer-events-none transition-all duration-300 ease-out"
          style={{
            top: `${rect.top}px`,
            left: `${rect.left}px`,
            width: `${rect.width}px`,
            height: `${rect.height}px`,
            boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.68), 0 0 28px rgba(16, 185, 129, 0.55)',
          }}
        >
          <span
            className={`absolute left-2 max-w-[calc(100vw-24px)] inline-flex items-center gap-1 rounded-full bg-emerald-500 px-2 py-0.5 text-[10px] font-black tracking-wider text-white shadow-lg animate-pulse ${
              badgeAbove ? '-top-6' : 'top-2'
            }`}
          >
            HERE
          </span>
        </div>
      )}

      {/* Anchored / Centered Guide Card — pinned header & footer, scrollable body */}
      <div
        style={cardStyle}
        className="z-[121] flex flex-col rounded-2xl border border-emerald-500/45 bg-card text-card-foreground shadow-2xl overflow-hidden transition-all duration-200"
      >
        <div className="shrink-0 flex items-center justify-between gap-2 px-4 pt-3.5 pb-2">
          <div className="flex items-center gap-2 flex-wrap min-w-0">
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
            data-compact="true"
            onClick={() => {
              onComplete(activeTrack);
              onOpenChange(false);
            }}
            aria-label="Close guide"
            className="h-9 w-9 shrink-0 rounded-lg hover:bg-muted flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 pb-3 space-y-2.5">
          {/* Page Breadcrumb */}
          {(step.pageLabel || isLocating) && (
            <div className="flex items-center gap-2 flex-wrap">
              {step.pageLabel && (
                <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-[11px] font-semibold text-foreground">
                  <MapPin className="h-3 w-3 text-emerald-400 shrink-0" />
                  {step.pageLabel}
                </span>
              )}
              {isLocating && (
                <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400 font-medium">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  Opening page…
                </span>
              )}
            </div>
          )}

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
                className="h-9 flex-1 min-w-0 rounded-lg border border-border bg-background px-2 text-xs font-semibold text-foreground"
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

          {/* Sleek linear progress bar (avoids iOS coarse-pointer 44px button dot blowout) */}
          <div
            className="h-1.5 w-full rounded-full bg-muted overflow-hidden"
            role="progressbar"
            aria-valuenow={clampedIdx + 1}
            aria-valuemin={1}
            aria-valuemax={steps.length}
          >
            <div
              className="h-full rounded-full bg-emerald-400 transition-all duration-300 ease-out"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        {/* Pinned Footer Controls (always visible, 44px tap targets on mobile) */}
        <div className="shrink-0 flex items-center justify-between gap-2 px-4 py-3 border-t border-border/60 bg-card/95">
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
