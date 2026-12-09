import React from 'react';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { QUADRANT_META, computeSlaStatus, type Quadrant } from '@shared/eisenhower';
import { DEPARTMENT_META, type InzanDepartment } from '@shared/inzanOrg';
import type { ApprovalStatus } from '@shared/types';
import { X, ChevronDown, ChevronRight } from 'lucide-react';

export function cn(...inputs: Array<string | false | null | undefined>): string {
  return twMerge(clsx(inputs));
}

export function Card({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        'rounded-xl border border-[var(--border)] bg-[var(--card)] text-[var(--card-foreground)] shadow-sm min-w-0',
        className
      )}
    >
      {children}
    </div>
  );
}

export function Button({
  variant = 'primary',
  size = 'md',
  className,
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline';
  size?: 'xs' | 'sm' | 'md';
}) {
  const variants = {
    primary:
      'bg-[var(--primary)] text-[var(--primary-foreground)] hover:opacity-90 border border-transparent shadow-xs',
    secondary:
      'bg-[var(--secondary)] text-[var(--secondary-foreground)] hover:bg-[var(--muted)] border border-[var(--border)]',
    outline:
      'bg-transparent text-[var(--foreground)] border border-[var(--border)] hover:bg-[var(--secondary)]',
    ghost:
      'bg-transparent text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--secondary)] border border-transparent',
    danger:
      'bg-red-600 text-white hover:bg-red-700 border border-transparent shadow-xs',
  };
  const sizes = {
    xs: 'h-8 sm:h-7 px-2.5 text-xs rounded-md',
    sm: 'h-9 sm:h-8 px-3 text-xs rounded-lg',
    md: 'h-10 sm:h-9 px-3.5 text-sm rounded-lg',
  };
  return (
    <button
      {...props}
      className={cn(
        'inline-flex items-center justify-center gap-1.5 font-medium transition disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer',
        variants[variant],
        sizes[size],
        className
      )}
    >
      {children}
    </button>
  );
}

export function DepartmentBadge({ department }: { department: InzanDepartment }) {
  const meta = DEPARTMENT_META[department] ?? DEPARTMENT_META.Operations;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-full border shrink-0',
        meta.badgeClass
      )}
    >
      {department}
    </span>
  );
}

export function QuadrantBadge({ quadrant }: { quadrant: Quadrant }) {
  const meta = QUADRANT_META[quadrant];
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded-full border shrink-0',
        meta.badgeClass
      )}
    >
      <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: meta.dotColor }} />
      {meta.label}
    </span>
  );
}

export function ApprovalBadge({ status }: { status: ApprovalStatus }) {
  const map: Record<ApprovalStatus, { label: string; cls: string }> = {
    not_required: { label: 'No Sign-off Needed', cls: 'bg-zinc-500/10 text-zinc-500 border-zinc-500/20' },
    draft: { label: 'Draft', cls: 'bg-zinc-500/15 text-zinc-600 dark:text-zinc-300 border-zinc-500/30' },
    pending: { label: 'Pending Approval', cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30' },
    approved: { label: 'Approved', cls: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/30' },
    changes_requested: { label: 'Changes Requested', cls: 'bg-orange-500/15 text-orange-600 dark:text-orange-300 border-orange-500/30' },
    rejected: { label: 'Rejected', cls: 'bg-red-500/15 text-red-600 dark:text-red-300 border-red-500/30' },
  };
  const info = map[status] ?? map.draft;
  return (
    <span className={cn('inline-flex items-center px-2 py-0.5 text-[11px] font-medium rounded-full border shrink-0', info.cls)}>
      {info.label}
    </span>
  );
}

export function SlaBadge({
  deadlineAt,
  status,
  escalatedLevel = 0,
}: {
  deadlineAt: string | null;
  status: string;
  escalatedLevel?: number;
}) {
  const sla = computeSlaStatus(deadlineAt, status);
  if (sla === 'completed') {
    return (
      <span className="inline-flex items-center px-2 py-0.5 text-[11px] rounded-full bg-emerald-500/12 text-emerald-600 dark:text-emerald-300 border border-emerald-500/25 shrink-0">
        Done
      </span>
    );
  }
  if (sla === 'no_deadline' || !deadlineAt) return null;

  const formatted = new Date(deadlineAt).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  if (sla === 'overdue') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded-full bg-red-500/15 text-red-600 dark:text-red-300 border border-red-500/35 shrink-0">
        Overdue · {formatted}
        {escalatedLevel > 0 ? ` (L${escalatedLevel})` : ''}
      </span>
    );
  }
  if (sla === 'due_soon') {
    return (
      <span className="inline-flex items-center px-2 py-0.5 text-[11px] font-medium rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 shrink-0">
        Due Soon · {formatted}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center px-2 py-0.5 text-[11px] rounded-full bg-[var(--secondary)] text-[var(--muted-foreground)] border border-[var(--border)] shrink-0">
      Due {formatted}
    </span>
  );
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  maxWidth = 'max-w-2xl',
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidth?: string;
  children: React.ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/65 backdrop-blur-xs">
      <div
        className={cn(
          'w-full rounded-t-2xl sm:rounded-2xl border border-[var(--border)] bg-[var(--popover)] text-[var(--popover-foreground)] shadow-2xl overflow-hidden flex flex-col max-h-[92dvh]',
          maxWidth
        )}
      >
        <div className="sm:hidden flex justify-center pt-2">
          <div className="w-10 h-1 rounded-full bg-[var(--border)]" />
        </div>
        <div className="flex items-start justify-between gap-3 px-4 sm:px-5 py-3.5 sm:py-4 border-b border-[var(--border)]">
          <div className="min-w-0">
            <h2 className="text-base font-semibold leading-snug">{title}</h2>
            {subtitle && <p className="text-xs text-[var(--muted-foreground)] mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 -mr-1 rounded-lg text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--secondary)] cursor-pointer shrink-0"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 sm:p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] overflow-y-auto overscroll-contain">
          {children}
        </div>
      </div>
    </div>
  );
}

export function Input({
  className,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={cn(
        'w-full h-11 sm:h-9 px-3 rounded-lg border border-[var(--input)] bg-[var(--background)] text-base sm:text-sm text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]',
        className
      )}
    />
  );
}

export function Textarea({
  className,
  ...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      {...props}
      className={cn(
        'w-full px-3 py-2.5 sm:py-2 rounded-lg border border-[var(--input)] bg-[var(--background)] text-base sm:text-sm text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]',
        className
      )}
    />
  );
}

export function Select({
  className,
  children,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...props}
      className={cn(
        'w-full h-11 sm:h-9 px-3 rounded-lg border border-[var(--input)] bg-[var(--background)] text-base sm:text-sm text-[var(--foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]',
        className
      )}
    >
      {children}
    </select>
  );
}

/** Bracketed obsidian editorial eyebrow inspired by the Inzan Loyalty Program spec */
export function SectionEyebrow({
  children,
  accent = 'default',
  className,
}: {
  children: React.ReactNode;
  accent?: 'default' | 'gold' | 'silver' | 'bronze';
  className?: string;
}) {
  const colorMap: Record<'default' | 'gold' | 'silver' | 'bronze', string> = {
    default: 'text-[var(--muted-foreground)]',
    gold: 'text-[var(--inzan-gold)]',
    silver: 'text-[var(--inzan-silver)]',
    bronze: 'text-[var(--inzan-bronze)]',
  };
  return (
    <div
      className={cn(
        'inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.18em]',
        colorMap[accent],
        className
      )}
    >
      <span className="opacity-60">[</span>
      <span>{children}</span>
      <span className="opacity-60">]</span>
    </div>
  );
}

/** Three metallic signature dashes from the Inzan Loyalty Program specification */
export function InzanSignatureDashes({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1', className)} aria-hidden="true">
      <span className="w-3.5 h-[2px] rounded-full bg-[var(--inzan-gold)]" />
      <span className="w-3.5 h-[2px] rounded-full bg-[var(--inzan-silver)]" />
      <span className="w-3.5 h-[2px] rounded-full bg-[var(--inzan-bronze)]" />
    </span>
  );
}

/** Goal Gradient progress bar comparing current vs target + month pace marker */
export function GoalGradientBar({
  label,
  current,
  target,
  pacePct,
  unit = '',
  accent = 'gold',
  compact = false,
}: {
  label: string;
  current: number;
  target: number;
  pacePct?: number;
  unit?: string;
  accent?: 'gold' | 'emerald' | 'blue' | 'violet' | 'rose';
  compact?: boolean;
}) {
  const safeTarget = Math.max(1, target);
  const rawPct = Math.round((current / safeTarget) * 100);
  const fillPct = Math.min(100, Math.max(0, (current / safeTarget) * 100));
  const barColor: Record<'gold' | 'emerald' | 'blue' | 'violet' | 'rose', string> = {
    gold: 'bg-gradient-to-r from-[#b88730] via-[#d4a95b] to-[#f0cd86]',
    emerald: 'bg-emerald-500',
    blue: 'bg-blue-500',
    violet: 'bg-violet-500',
    rose: 'bg-rose-500',
  };

  return (
    <div className={cn('space-y-1.5', compact && 'space-y-1')}>
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-medium text-[var(--muted-foreground)] truncate">{label}</span>
        <span className="font-semibold tabular-nums whitespace-nowrap">
          {current.toLocaleString()}
          {unit}
          <span className="text-[var(--muted-foreground)] font-normal">
            {' '}
            / {target.toLocaleString()}
            {unit}
          </span>
          <span
            className={cn(
              'ml-1.5 text-[11px] font-bold',
              rawPct >= 100
                ? 'text-emerald-500'
                : pacePct != null && rawPct >= pacePct
                  ? 'text-[var(--inzan-gold)]'
                  : 'text-[var(--muted-foreground)]'
            )}
          >
            ({rawPct}%)
          </span>
        </span>
      </div>
      <div className="relative h-2 w-full rounded-full bg-[var(--secondary)] overflow-hidden">
        <div
          className={cn('h-full rounded-full transition-all duration-500', barColor[accent])}
          style={{ width: `${fillPct}%` }}
        />
        {pacePct != null && pacePct > 0 && pacePct < 100 && (
          <div
            title={`Month pace benchmark: ${pacePct}%`}
            className="absolute top-0 bottom-0 w-0.5 bg-[var(--foreground)]/50"
            style={{ left: `${pacePct}%` }}
          />
        )}
      </div>
    </div>
  );
}

/** Option-minimized disclosure panel for progressive detail reveal */
export function ExpandablePanel({
  title,
  summary,
  defaultOpen = false,
  action,
  children,
  className,
}: {
  title: string;
  summary?: string;
  defaultOpen?: boolean;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  const [open, setOpen] = React.useState(defaultOpen);
  return (
    <div className={cn('rounded-xl border border-[var(--border)] bg-[var(--card)] overflow-hidden', className)}>
      <div className="flex items-center justify-between gap-2 px-4 py-3">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex items-center gap-2 min-w-0 text-left cursor-pointer flex-1"
        >
          {open ? (
            <ChevronDown className="w-4 h-4 text-[var(--muted-foreground)] shrink-0" />
          ) : (
            <ChevronRight className="w-4 h-4 text-[var(--muted-foreground)] shrink-0" />
          )}
          <span className="text-xs font-semibold truncate">{title}</span>
          {summary && (
            <span className="text-[11px] text-[var(--muted-foreground)] truncate hidden sm:inline">
              · {summary}
            </span>
          )}
        </button>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      {open && <div className="border-t border-[var(--border)] px-4 py-3">{children}</div>}
    </div>
  );
}

/** Tier pill for Regular / Resilient / Resident / Building loyalty tiers */
export function TierBadge({
  tier,
}: {
  tier: 'resident' | 'resilient' | 'regular' | 'building';
}) {
  const map = {
    resident: {
      label: 'Resident',
      style: 'border-[#d4a95b]/50 bg-[#d4a95b]/12 text-[#d4a95b]',
    },
    resilient: {
      label: 'Resilient',
      style: 'border-[#c8d1dc]/50 bg-[#c8d1dc]/12 text-[#9aa5b4] dark:text-[#c8d1dc]',
    },
    regular: {
      label: 'Regular',
      style: 'border-[#c47b4b]/50 bg-[#c47b4b]/12 text-[#c47b4b]',
    },
    building: {
      label: 'Building',
      style: 'border-[var(--border)] bg-[var(--secondary)] text-[var(--muted-foreground)]',
    },
  };
  const meta = map[tier];
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.1em]',
        meta.style
      )}
    >
      {meta.label}
    </span>
  );
}
