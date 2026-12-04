import React from 'react';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

interface ActionProgressBarProps {
  active: boolean;
  label?: string;
  sublabel?: string;
  className?: string;
  compact?: boolean;
}

/**
 * Unmistakable animated progress bar + status indicator shown during async CRM writes
 * so front-desk staff on slower connections immediately see background progress
 * and don't double-submit.
 */
export const ActionProgressBar: React.FC<ActionProgressBarProps> = ({
  active,
  label = 'Processing… Please wait',
  sublabel,
  className,
  compact = false,
}) => {
  if (!active) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      className={cn(
        'w-full rounded-xl border border-primary/35 bg-primary/10 overflow-hidden shadow-sm',
        compact ? 'px-3 py-2' : 'px-4 py-3',
        className
      )}
    >
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <div className="flex items-center gap-2 min-w-0">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" />
          <span className="text-xs sm:text-sm font-bold text-foreground truncate">
            {label}
          </span>
        </div>
        {sublabel && (
          <span className="text-[11px] font-medium text-muted-foreground shrink-0">
            {sublabel}
          </span>
        )}
      </div>
      <div className="relative h-2 w-full overflow-hidden rounded-full bg-primary/20">
        <div
          className="h-full w-2/5 rounded-full bg-gradient-to-r from-primary/60 via-primary to-primary/60"
          style={{
            animation: 'indeterminate-progress 1.15s cubic-bezier(0.4, 0, 0.2, 1) infinite',
          }}
        />
      </div>
    </div>
  );
};

export default ActionProgressBar;
