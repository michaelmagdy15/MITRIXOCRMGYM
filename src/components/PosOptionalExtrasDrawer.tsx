import React, { useEffect, useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ChevronDown, ChevronUp, CreditCard, Percent, Plus, Sparkles } from 'lucide-react';
import type { PaymentMethodType, PaymentTenderLeg } from '../types';
import { SplitTenderBuilder } from './SplitTenderBuilder';
import { formatActiveDiscountBadge, formatCleanSalesRepLabel } from '../utils/uiMode';

export { formatActiveDiscountBadge, formatCleanSalesRepLabel };

const CORE_SINGLE_METHODS = new Set<PaymentMethodType>(['Cash', 'Credit Card', 'Instapay']);

export interface PosDrawerBadge {
  label: string;
  tone?: 'emerald' | 'amber' | 'primary' | 'muted';
}

export interface PosOptionalExtrasDrawerProps {
  title: string;
  clickHint?: string;
  icon?: React.ReactNode;
  badges?: PosDrawerBadge[];
  /** When true, auto-opens the drawer so active discounts/corporate deals are never hidden. */
  isActive?: boolean;
  defaultOpen?: boolean;
  children: React.ReactNode;
  className?: string;
}

export const PosOptionalExtrasDrawer: React.FC<PosOptionalExtrasDrawerProps> = ({
  title,
  clickHint = 'Click here to open',
  icon,
  badges = [],
  isActive = false,
  defaultOpen = false,
  children,
  className = '',
}) => {
  const [open, setOpen] = useState<boolean>(() => Boolean(defaultOpen || isActive));
  const prevActiveRef = useRef<boolean>(Boolean(isActive));

  useEffect(() => {
    if (isActive && !prevActiveRef.current) {
      setOpen(true);
    }
    prevActiveRef.current = Boolean(isActive);
  }, [isActive]);

  const badgeToneClass = (tone: PosDrawerBadge['tone']) => {
    switch (tone) {
      case 'emerald':
        return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40';
      case 'amber':
        return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40';
      case 'primary':
        return 'bg-primary/15 text-primary border-primary/35';
      default:
        return 'bg-muted text-foreground/80 border-border';
    }
  };

  return (
    <div
      className={`rounded-2xl border transition-colors ${
        isActive
          ? 'border-amber-500/45 bg-amber-500/[0.04]'
          : open
            ? 'border-primary/35 bg-card'
            : 'border-border/80 bg-muted/20 hover:bg-muted/35'
      } ${className}`}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="w-full min-h-[54px] px-4 py-3 flex flex-wrap items-center justify-between gap-2.5 text-left cursor-pointer rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          {icon && <span className="text-primary shrink-0">{icon}</span>}
          <div className="min-w-0">
            <div className="text-sm sm:text-base font-extrabold text-foreground leading-snug">
              {title}
            </div>
            <div className="text-xs font-semibold text-primary">
              {open ? 'Click here to hide options' : clickHint}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 ml-auto">
          {badges.map((b, idx) => (
            <Badge
              key={`${b.label}-${idx}`}
              variant="outline"
              className={`text-[11px] font-bold px-2.5 py-0.5 ${badgeToneClass(b.tone)}`}
            >
              {b.label}
            </Badge>
          ))}
          <span className="inline-flex items-center gap-1 rounded-xl border border-border bg-background px-2.5 py-1.5 text-xs font-bold text-foreground shrink-0">
            {open ? (
              <>
                <span>Hide</span>
                <ChevronUp className="h-4 w-4" />
              </>
            ) : (
              <>
                <span>Open</span>
                <ChevronDown className="h-4 w-4" />
              </>
            )}
          </span>
        </div>
      </button>

      {open && (
        <div className="px-4 pb-4 pt-2 border-t border-border/60 space-y-4">
          {children}
        </div>
      )}
    </div>
  );
};

export interface DadProofStepCardProps {
  stepNumber: number;
  title: string;
  subtitle?: string;
  accent?: 'default' | 'amber' | 'emerald';
  rightSlot?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

export const DadProofStepCard: React.FC<DadProofStepCardProps> = ({
  stepNumber,
  title,
  subtitle,
  accent = 'default',
  rightSlot,
  children,
  className = '',
}) => {
  const frameClass =
    accent === 'amber'
      ? 'border-2 border-amber-500/45 bg-amber-500/[0.06]'
      : accent === 'emerald'
        ? 'border-2 border-emerald-500/35 bg-emerald-500/[0.04]'
        : 'border border-border/80 bg-card/90';

  const badgeClass =
    accent === 'amber'
      ? 'bg-amber-500 text-black'
      : accent === 'emerald'
        ? 'bg-emerald-600 text-white'
        : 'bg-primary text-primary-foreground';

  return (
    <div className={`rounded-2xl p-4 sm:p-5 space-y-4 shadow-xs ${frameClass} ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-3 min-w-0">
          <span
            className={`h-9 w-9 rounded-xl font-black text-base inline-flex items-center justify-center shrink-0 shadow-xs ${badgeClass}`}
          >
            {stepNumber}
          </span>
          <div className="min-w-0">
            <h3 className="text-base sm:text-lg font-extrabold text-foreground leading-tight">
              {title}
            </h3>
            {subtitle && (
              <p className="text-xs text-muted-foreground mt-0.5">{subtitle}</p>
            )}
          </div>
        </div>
        {rightSlot && <div className="shrink-0">{rightSlot}</div>}
      </div>
      {children}
    </div>
  );
};

export interface DadProofPaymentSummaryAndMethodsProps {
  grossAmount: number;
  netAmount: number;
  discountAmount: number;
  paidNow: number;
  paidInputValue: string | number;
  remainingBalance: number;
  onPaidNowChange: (nextPaid: number) => void;
  tenders: PaymentTenderLeg[];
  onTendersChange: (nextLegs: PaymentTenderLeg[]) => void;
  installmentCount?: number;
  onInstallmentCountChange?: (count: number) => void;
  firstInstallmentDueDate?: string;
  onFirstInstallmentDueDateChange?: (iso: string) => void;
  showInstallments?: boolean;
  walletBalance?: number;
  autoSyncPaidFromTenders?: boolean;
  sessionsLabel?: string;
  endDateLabel?: string;
  canApplyDiscount?: boolean;
  onConvertRemainingToDiscount?: () => void;
  currency?: string;
  paidInputId?: string;
  extraMethodFooter?: React.ReactNode;
}

export const DadProofPaymentSummaryAndMethods: React.FC<DadProofPaymentSummaryAndMethodsProps> = ({
  grossAmount,
  netAmount,
  discountAmount,
  paidNow,
  paidInputValue,
  remainingBalance,
  onPaidNowChange,
  tenders,
  onTendersChange,
  installmentCount = 2,
  onInstallmentCountChange,
  firstInstallmentDueDate,
  onFirstInstallmentDueDateChange,
  showInstallments = true,
  walletBalance = 0,
  autoSyncPaidFromTenders = true,
  sessionsLabel,
  endDateLabel,
  canApplyDiscount = false,
  onConvertRemainingToDiscount,
  currency = 'LE',
  paidInputId = 'dad-proof-paid-input',
  extraMethodFooter,
}) => {
  const activeTenders: PaymentTenderLeg[] =
    tenders.length > 0 ? tenders : [{ method: 'Cash', amount: paidNow }];
  const isSplitMode = activeTenders.length >= 2;
  const singleMethod = activeTenders[0]?.method || 'Cash';
  const isExtendedMethodSelected = !isSplitMode && !CORE_SINGLE_METHODS.has(singleMethod);
  const [showMoreMethods, setShowMoreMethods] = useState<boolean>(isExtendedMethodSelected);

  useEffect(() => {
    if (isExtendedMethodSelected) {
      setShowMoreMethods(true);
    }
  }, [isExtendedMethodSelected]);

  const safeNet = Math.max(0, Math.round((Number(netAmount) || 0) * 100) / 100);
  const halfAmount = Math.round(safeNet / 2);
  const isPaidFull = Math.abs(paidNow - safeNet) <= 0.5 && safeNet > 0;
  const isHalfPaid = safeNet > 0 && Math.abs(paidNow - halfAmount) <= 0.5 && halfAmount < safeNet;

  return (
    <div className="space-y-4">
      {/* Big High-Contrast Cost / Paid Today / Remaining Cards */}
      <div className="rounded-2xl bg-muted/30 border border-border/70 p-3.5 sm:p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {/* Card 1: Package Cost */}
          <div className="rounded-xl bg-background border border-border/80 p-3.5 flex flex-col justify-between">
            <span className="text-xs font-extrabold uppercase tracking-wider text-muted-foreground">
              Package Cost
            </span>
            <div className="mt-1">
              <div className="text-xl sm:text-2xl font-black font-mono text-foreground">
                {safeNet.toLocaleString()} {currency}
              </div>
              {discountAmount > 0 && grossAmount > safeNet && (
                <span className="text-xs line-through text-muted-foreground font-mono">
                  Was {Math.round(grossAmount).toLocaleString()} {currency}
                </span>
              )}
            </div>
          </div>

          {/* Card 2: Paid Today */}
          <div className="rounded-xl bg-background border-2 border-emerald-500/50 p-3.5 space-y-2">
            <Label
              htmlFor={paidInputId}
              className="text-xs font-extrabold uppercase tracking-wider text-emerald-600 dark:text-emerald-400 block"
            >
              Paid Today ({currency})
            </Label>
            <Input
              id={paidInputId}
              type="number"
              min={0}
              max={safeNet > 0 ? safeNet : undefined}
              step="any"
              value={paidInputValue}
              onChange={(e) => {
                const raw = e.target.value;
                if (raw === '') {
                  onPaidNowChange(0);
                  return;
                }
                onPaidNowChange(Math.max(0, Number(raw) || 0));
              }}
              className="h-12 font-mono text-lg sm:text-xl font-black text-right px-3 rounded-xl"
            />
          </div>

          {/* Card 3: Remaining Balance */}
          <div
            className={`rounded-xl border-2 p-3.5 flex flex-col justify-between ${
              remainingBalance > 0.5
                ? 'bg-amber-500/10 border-amber-500/60 text-amber-700 dark:text-amber-300'
                : 'bg-emerald-500/10 border-emerald-500/50 text-emerald-700 dark:text-emerald-300'
            }`}
          >
            <span className="text-xs font-extrabold uppercase tracking-wider">
              Remaining
            </span>
            <div className="mt-1">
              <div className="text-xl sm:text-2xl font-black font-mono">
                {Math.max(0, Math.round(remainingBalance * 100) / 100).toLocaleString()} {currency}
              </div>
              <span className="text-xs font-bold block mt-0.5">
                {remainingBalance > 0.5 ? 'Balance Due (Installments)' : '✓ Paid in Full'}
              </span>
            </div>
          </div>
        </div>

        {/* Big 1-Tap "Paid in Full" & "50% Deposit" Buttons */}
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={safeNet <= 0}
            onClick={() => onPaidNowChange(safeNet)}
            className={`min-h-[46px] px-3 py-2 rounded-xl font-extrabold text-xs sm:text-sm border transition flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:pointer-events-none ${
              isPaidFull
                ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                : 'bg-background hover:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/40'
            }`}
          >
            <Sparkles className="h-4 w-4 shrink-0" />
            <span>Paid in Full ({safeNet.toLocaleString()} {currency})</span>
          </button>
          <button
            type="button"
            disabled={safeNet <= 0}
            onClick={() => onPaidNowChange(halfAmount)}
            className={`min-h-[46px] px-3 py-2 rounded-xl font-extrabold text-xs sm:text-sm border transition flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:pointer-events-none ${
              isHalfPaid
                ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                : 'bg-background hover:bg-muted text-foreground border-border'
            }`}
          >
            <CreditCard className="h-4 w-4 shrink-0 text-amber-500" />
            <span>50% Deposit ({halfAmount.toLocaleString()} {currency})</span>
          </button>
        </div>

        {(sessionsLabel || endDateLabel) && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-2 border-t border-border/50">
            {sessionsLabel && (
              <span>
                Sessions: <strong className="font-bold text-foreground">{sessionsLabel}</strong>
              </span>
            )}
            {endDateLabel && (
              <span>
                New End Date: <strong className="font-bold text-foreground">{endDateLabel}</strong>
              </span>
            )}
          </div>
        )}

        {remainingBalance > 0.5 && canApplyDiscount && onConvertRemainingToDiscount && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs">
            <span className="font-semibold text-amber-800 dark:text-amber-200">
              {Math.round(remainingBalance).toLocaleString()} {currency} will be scheduled as Remaining Balance.
            </span>
            <button
              type="button"
              onClick={onConvertRemainingToDiscount}
              className="min-h-[36px] px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-extrabold text-xs inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              <Percent className="h-3.5 w-3.5" />
              <span>Give {Math.round(remainingBalance).toLocaleString()} {currency} as Discount Instead</span>
            </button>
          </div>
        )}
      </div>

      {/* Payment Method Buttons + Split Tender + Auto Installment Schedule */}
      <div className="space-y-2.5">
        <SplitTenderBuilder
          totalDue={safeNet}
          paidNow={paidNow}
          autoSyncPaidFromTenders={autoSyncPaidFromTenders}
          onPaidNowChange={onPaidNowChange}
          tenders={activeTenders}
          onTendersChange={onTendersChange}
          installmentCount={installmentCount}
          onInstallmentCountChange={onInstallmentCountChange}
          firstInstallmentDueDate={firstInstallmentDueDate}
          onFirstInstallmentDueDateChange={onFirstInstallmentDueDateChange}
          showInstallments={showInstallments}
          walletBalance={walletBalance}
          allowExtendedMethods={showMoreMethods || isExtendedMethodSelected}
        />

        {!isSplitMode && (
          <button
            type="button"
            onClick={() => setShowMoreMethods((v) => !v)}
            className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-border/80 bg-muted/30 hover:bg-muted/60 text-xs font-bold text-muted-foreground hover:text-foreground inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>
              {showMoreMethods
                ? 'Hide Extra Payment Methods (Bank Transfer, Wallet, ValU, Fawry)'
                : 'More Payment Methods (Bank Transfer, Wallet, ValU, Sympl, Fawry) — Click here'}
            </span>
          </button>
        )}

        {extraMethodFooter}
      </div>
    </div>
  );
};

export default PosOptionalExtrasDrawer;
