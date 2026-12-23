import React from 'react';
import { cn } from '@/lib/utils';

export interface InzanPageHeaderProps {
  eyebrow: string;
  title: string;
  subtitle?: string;
  badge?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}

export function InzanPageHeader({
  eyebrow,
  title,
  subtitle,
  badge,
  actions,
  className,
}: InzanPageHeaderProps) {
  return (
    <div
      className={cn(
        'rounded-2xl border border-border/80 bg-card p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4',
        className
      )}
    >
      <div className="space-y-1 min-w-0">
        <p className="inzan-eyebrow text-muted-foreground">
          [ INZAN ATHLETICS · {eyebrow.toUpperCase()} ]
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="inzan-display text-xl sm:text-2xl text-foreground leading-tight">
            {title}
          </h1>
          {badge}
        </div>
        {subtitle && (
          <p className="text-sm text-muted-foreground max-w-2xl leading-snug">
            {subtitle}
          </p>
        )}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {actions}
        </div>
      )}
    </div>
  );
}

export function InzanKpiGrid({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'grid grid-cols-2 lg:grid-cols-4 gap-3',
        className
      )}
    >
      {children}
    </div>
  );
}

export interface InzanKpiCardProps {
  label: string;
  value: React.ReactNode;
  sublabel?: React.ReactNode;
  dotColor?: 'emerald' | 'amber' | 'rose' | 'neutral';
  icon?: React.ReactNode;
  onClick?: () => void;
  className?: string;
}

const DOT_COLOR_MAP = {
  emerald: 'bg-emerald-500',
  amber: 'bg-amber-500',
  rose: 'bg-rose-500',
  neutral: 'bg-muted-foreground/60',
};

export function InzanKpiCard({
  label,
  value,
  sublabel,
  dotColor,
  icon,
  onClick,
  className,
}: InzanKpiCardProps) {
  const interactive = typeof onClick === 'function';
  const inner = (
    <>
      <div className="flex items-center justify-between gap-2 w-full">
        <span className="inzan-eyebrow text-muted-foreground truncate">
          [ {label.toUpperCase()} ]
        </span>
        {dotColor ? (
          <span
            className={cn('h-2.5 w-2.5 rounded-full shrink-0', DOT_COLOR_MAP[dotColor])}
            aria-hidden="true"
          />
        ) : (
          icon && <span className="text-muted-foreground shrink-0">{icon}</span>
        )}
      </div>
      <div className="inzan-kpi-value text-foreground tabular-nums leading-none">
        {value}
      </div>
      {sublabel && (
        <p className="text-xs text-muted-foreground leading-snug truncate w-full">
          {sublabel}
        </p>
      )}
    </>
  );

  if (interactive) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={cn(
          'rounded-2xl border border-border/80 bg-card p-4 sm:p-5 text-left flex flex-col justify-between gap-2 min-h-[112px] transition-colors hover:border-foreground/45 hover:bg-muted/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground cursor-pointer',
          className
        )}
      >
        {inner}
      </button>
    );
  }

  return (
    <div
      className={cn(
        'rounded-2xl border border-border/80 bg-card p-4 sm:p-5 flex flex-col justify-between gap-2 min-h-[112px]',
        className
      )}
    >
      {inner}
    </div>
  );
}

export interface InzanSegmentedTabItem<T extends string> {
  id: T;
  label: string;
  count?: number;
  icon?: React.ReactNode;
}

export function InzanSegmentedTabs<T extends string>({
  items,
  activeId,
  onChange,
  className,
}: {
  items: InzanSegmentedTabItem<T>[];
  activeId: T;
  onChange: (id: T) => void;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'inline-flex flex-wrap items-center gap-1 rounded-2xl border border-border/80 bg-muted/40 p-1.5 max-w-full',
        className
      )}
    >
      {items.map((item) => {
        const active = item.id === activeId;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onChange(item.id)}
            className={cn(
              'h-11 px-4 rounded-xl text-sm font-bold transition-all cursor-pointer whitespace-nowrap inline-flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground',
              active
                ? 'bg-foreground text-background shadow-xs'
                : 'text-muted-foreground hover:text-foreground hover:bg-background/50'
            )}
          >
            {item.icon}
            <span>{item.label}</span>
            {typeof item.count === 'number' && (
              <span className="font-mono text-xs opacity-75">{item.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
