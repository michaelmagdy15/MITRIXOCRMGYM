import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { X } from 'lucide-react';
import { triggerHaptic } from '../../utils/haptics';

interface AppleBottomSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  maxHeightClass?: string;
}

function rubberband(overshoot: number, dimension = 240, constant = 0.35): number {
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));
}

function projectMomentum(velocityPxPerSec: number, decelerationRate = 0.99): number {
  return (velocityPxPerSec / 1000) * decelerationRate / (1 - decelerationRate);
}

/**
 * Native iOS-style bottom sheet with Motion spring enter/exit,
 * 1:1 Pointer Events drag tracking, upward rubber-banding,
 * momentum projection on release, and safe-area insets.
 */
export const AppleBottomSheet: React.FC<AppleBottomSheetProps> = ({
  open,
  onOpenChange,
  title,
  subtitle,
  children,
  footer,
  maxHeightClass = 'max-h-[86dvh]',
}) => {
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    active: boolean;
    startY: number;
    currentOffset: number;
    history: Array<{ y: number; t: number }>;
  }>({
    active: false,
    startY: 0,
    currentOffset: 0,
    history: [],
  });

  useEffect(() => {
    dragStateRef.current.active = false;
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onOpenChange(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onOpenChange]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const now = performance.now();
    dragStateRef.current = {
      active: true,
      startY: e.clientY,
      currentOffset: 0,
      history: [{ y: e.clientY, t: now }],
    };
    if (sheetRef.current) {
      sheetRef.current.style.transition = 'none';
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = dragStateRef.current;
    if (!state.active) return;

    const rawDelta = e.clientY - state.startY;
    const appliedOffset =
      rawDelta < 0 ? -rubberband(Math.abs(rawDelta), 240, 0.35) : rawDelta;

    state.currentOffset = appliedOffset;
    const now = performance.now();
    state.history.push({ y: e.clientY, t: now });
    if (state.history.length > 5) {
      state.history.shift();
    }

    if (sheetRef.current) {
      sheetRef.current.style.transform = `translate3d(0, ${appliedOffset.toFixed(1)}px, 0)`;
    }
    if (backdropRef.current && appliedOffset > 0) {
      const fadeRatio = Math.max(0.25, 1 - appliedOffset / 420);
      backdropRef.current.style.opacity = String(fadeRatio);
    }
  };

  const handlePointerUpOrCancel = () => {
    const state = dragStateRef.current;
    if (!state.active) return;
    state.active = false;

    let velocityY = 0;
    const hist = state.history;
    if (hist.length >= 2) {
      const first = hist[0];
      const last = hist[hist.length - 1];
      if (first && last) {
        const dtSec = Math.max(0.01, (last.t - first.t) / 1000);
        velocityY = (last.y - first.y) / dtSec;
      }
    }

    const projected = state.currentOffset + projectMomentum(velocityY, 0.99);
    const shouldDismiss = projected > 110 || state.currentOffset > 120;

    if (backdropRef.current) {
      backdropRef.current.style.opacity = '';
    }

    if (sheetRef.current) {
      sheetRef.current.style.transition = 'transform 280ms cubic-bezier(0.32, 0.72, 0, 1)';
      if (shouldDismiss) {
        sheetRef.current.style.transform = 'translate3d(0, 100%, 0)';
        triggerHaptic('light');
        window.setTimeout(() => {
          onOpenChange(false);
          if (sheetRef.current) {
            sheetRef.current.style.transform = '';
            sheetRef.current.style.transition = '';
          }
        }, 180);
      } else {
        sheetRef.current.style.transform = 'translate3d(0, 0, 0)';
        window.setTimeout(() => {
          if (sheetRef.current) {
            sheetRef.current.style.transition = '';
          }
        }, 280);
      }
    } else if (shouldDismiss) {
      onOpenChange(false);
    }
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[90] flex items-end justify-center">
          {/* Dimmed Scrim */}
          <motion.div
            ref={backdropRef}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
            onClick={() => onOpenChange(false)}
            className="fixed inset-0 bg-black/55 backdrop-blur-md touch-none"
          />

          {/* Interactive Spring Sheet Container */}
          <motion.div
            ref={sheetRef}
            role="dialog"
            aria-modal="true"
            initial={{ transform: 'translate3d(0, 100%, 0)' }}
            animate={{ transform: 'translate3d(0, 0%, 0)' }}
            exit={{ transform: 'translate3d(0, 100%, 0)' }}
            transition={{ type: 'spring', bounce: 0, duration: 0.38 }}
            className={`relative z-10 w-full max-w-md ${maxHeightClass} rounded-t-[28px] border-t border-x border-border/70 bg-card shadow-[0_-16px_48px_rgba(0,0,0,0.45)] dark:shadow-[0_-16px_48px_rgba(0,0,0,0.75),inset_0_1px_0_0_rgba(255,255,255,0.08)] flex flex-col overflow-hidden pb-[max(1rem,var(--safe-bottom))]`}
          >
            {/* 1:1 Pointer Drag Handle Zone */}
            <div
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUpOrCancel}
              onPointerCancel={handlePointerUpOrCancel}
              className="pt-3 pb-2 px-5 flex flex-col items-center cursor-grab active:cursor-grabbing select-none shrink-0"
              style={{ touchAction: 'pan-x' }}
            >
              <div className="h-1.5 w-10 rounded-full bg-muted-foreground/35 mb-2.5" />
              {(title || subtitle) && (
                <div className="w-full flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    {title && (
                      <div className="text-base font-extrabold tracking-tight text-foreground">
                        {title}
                      </div>
                    )}
                    {subtitle && (
                      <div className="text-xs text-muted-foreground mt-0.5">{subtitle}</div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      triggerHaptic('light');
                      onOpenChange(false);
                    }}
                    aria-label="Close"
                    className="h-8 w-8 rounded-full bg-muted/60 hover:bg-muted flex items-center justify-center text-muted-foreground hover:text-foreground touch-manipulation active:scale-95 transition-[transform,background-color] duration-150 shrink-0"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              )}
            </div>

            {/* Scrollable Sheet Body */}
            <div className="flex-1 min-h-0 overflow-y-auto apple-overscroll-contain px-5 py-2">
              {children}
            </div>

            {footer && (
              <div className="px-5 pt-3 pb-1 border-t border-border/60 shrink-0">
                {footer}
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
};

export default AppleBottomSheet;
