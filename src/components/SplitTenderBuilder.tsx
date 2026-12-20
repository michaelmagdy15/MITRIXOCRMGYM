import React from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  Banknote,
  CreditCard,
  Plus,
  Smartphone,
  Split,
  Trash2,
  Calendar,
} from 'lucide-react';
import type { PaymentMethodType, PaymentTenderLeg } from '../types';
import { splitAmountEvenlyAcrossMethods, formatMethodShortLabel } from '../utils/paymentTenders';
import { splitInstallmentsEvenly } from '../utils/installmentSplitter';

export const ALL_PAYMENT_METHODS: Array<{ value: PaymentMethodType; label: string }> = [
  { value: 'Cash', label: 'Cash' },
  { value: 'Credit Card', label: 'Credit Card / Visa' },
  { value: 'Instapay', label: 'InstaPay' },
  { value: 'Wallet Balance', label: 'Wallet Cash Balance' },
  { value: 'Bank Transfer', label: 'Bank Transfer' },
  { value: 'ValU', label: 'ValU (BNPL)' },
  { value: 'Sympl', label: 'Sympl (Pay Later)' },
  { value: 'Souhoola', label: 'Souhoola (BNPL)' },
  { value: 'Fawry', label: 'Fawry Reference' },
  { value: 'Other', label: 'Other' },
];

export interface SplitTenderBuilderProps {
  totalDue: number;
  paidNow: number;
  onPaidNowChange?: (nextPaidNow: number) => void;
  tenders: PaymentTenderLeg[];
  onTendersChange: (next: PaymentTenderLeg[]) => void;
  installmentCount?: number;
  onInstallmentCountChange?: (count: number) => void;
  firstInstallmentDueDate?: string;
  onFirstInstallmentDueDateChange?: (iso: string) => void;
  showInstallments?: boolean;
  compact?: boolean;
  walletBalance?: number;
  allowExtendedMethods?: boolean;
  autoSyncPaidFromTenders?: boolean;
}

export function SplitTenderBuilder({
  totalDue,
  paidNow,
  onPaidNowChange,
  tenders,
  onTendersChange,
  installmentCount = 2,
  onInstallmentCountChange,
  firstInstallmentDueDate,
  onFirstInstallmentDueDateChange,
  showInstallments = true,
  compact = false,
  walletBalance = 0,
  allowExtendedMethods = true,
  autoSyncPaidFromTenders = false,
}: SplitTenderBuilderProps) {
  const safeTotalDue = Math.max(0, Math.round((Number(totalDue) || 0) * 100) / 100);
  const safePaidNow = Math.max(0, Math.round((Number(paidNow) || 0) * 100) / 100);
  const remainingDebt = Math.max(0, Math.round((safeTotalDue - safePaidNow) * 100) / 100);

  const activeTenders: PaymentTenderLeg[] =
    tenders.length > 0 ? tenders : [{ method: 'Cash', amount: safePaidNow }];
  const isSplitMode = activeTenders.length >= 2;
  const allocatedSum = Math.round(
    activeTenders.reduce((sum, l) => sum + Math.max(0, Number(l.amount) || 0), 0) * 100
  ) / 100;
  const diff = Math.round((safePaidNow - allocatedSum) * 100) / 100;

  const setSingleMethod = (m: PaymentMethodType) => {
    const existingRef = activeTenders.find((l) => l.method === 'Instapay')?.instapayRef;
    onTendersChange([
      {
        method: m,
        amount: safePaidNow,
        ...(m === 'Instapay' && existingRef ? { instapayRef: existingRef } : {}),
      },
    ]);
  };

  const applyPresetSplit = (methods: PaymentMethodType[]) => {
    onTendersChange(splitAmountEvenlyAcrossMethods(safePaidNow, methods));
  };

  const syncPaidFromLegsIfEnabled = (next: PaymentTenderLeg[]) => {
    if (!autoSyncPaidFromTenders || !onPaidNowChange) return;
    const nextSum =
      Math.round(next.reduce((s, l) => s + Math.max(0, Number(l.amount) || 0), 0) * 100) / 100;
    if (nextSum <= safeTotalDue + 0.01) {
      onPaidNowChange(Math.min(safeTotalDue, nextSum));
    }
  };

  const handleEnableSplit = () => {
    const firstMethod = activeTenders[0]?.method || 'Cash';
    const secondMethod: PaymentMethodType =
      firstMethod === 'Cash'
        ? 'Credit Card'
        : firstMethod === 'Instapay'
          ? 'Credit Card'
          : 'Cash';
    applyPresetSplit([firstMethod, secondMethod]);
  };

  const handleAddLeg = () => {
    const usedMethods = new Set(activeTenders.map((l) => l.method));
    const candidateOrder: PaymentMethodType[] = ['Credit Card', 'Instapay', 'Cash', 'Bank Transfer', 'Wallet Balance', 'Other'];
    const nextMethod = candidateOrder.find((m) => !usedMethods.has(m)) || 'Other';
    const rem = Math.max(0, safePaidNow - allocatedSum);
    const next = [...activeTenders, { method: nextMethod, amount: rem }];
    onTendersChange(next);
    syncPaidFromLegsIfEnabled(next);
  };

  const handleUpdateLeg = (idx: number, patch: Partial<PaymentTenderLeg>) => {
    const next = activeTenders.map((leg, i) => (i === idx ? { ...leg, ...patch } : leg));
    onTendersChange(next);
    syncPaidFromLegsIfEnabled(next);
  };

  const handleRemoveLeg = (idx: number) => {
    const remaining = activeTenders.filter((_, i) => i !== idx);
    if (remaining.length === 1) {
      if (autoSyncPaidFromTenders) {
        onTendersChange(remaining);
        syncPaidFromLegsIfEnabled(remaining);
      } else {
        onTendersChange([{ ...remaining[0]!, amount: safePaidNow }]);
      }
      return;
    }
    onTendersChange(remaining);
    syncPaidFromLegsIfEnabled(remaining);
  };

  const handleFillRemainder = () => {
    if (activeTenders.length === 0) return;
    const otherSum = activeTenders
      .slice(0, -1)
      .reduce((sum, l) => sum + Math.max(0, Number(l.amount) || 0), 0);
    const rem = Math.max(0, Math.round((safePaidNow - otherSum) * 100) / 100);
    handleUpdateLeg(activeTenders.length - 1, { amount: rem });
  };

  const singleMethod = activeTenders[0]?.method || 'Cash';
  const singleInstapayRef = activeTenders[0]?.instapayRef || '';

  return (
    <div className="space-y-3">
      {/* Header + Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
          {isSplitMode ? `Split Payment (${activeTenders.length} Methods)` : 'Payment Method'}
        </Label>
        <div className="flex items-center gap-1.5">
          {isSplitMode ? (
            <button
              type="button"
              onClick={() => setSingleMethod(activeTenders[0]?.method || 'Cash')}
              className="text-[11px] font-bold px-2.5 py-1 rounded-full border border-border bg-muted/50 hover:bg-muted text-muted-foreground hover:text-foreground transition cursor-pointer"
            >
              Single Method
            </button>
          ) : (
            <button
              type="button"
              onClick={handleEnableSplit}
              className="text-[11px] font-bold px-2.5 py-1 rounded-full border border-primary/40 bg-primary/10 text-primary hover:bg-primary/20 transition inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="h-3 w-3" /> More (2+ Methods)
            </button>
          )}
        </div>
      </div>

      {/* Single-Method Quick Buttons */}
      {!isSplitMode && (
        <div className="space-y-2.5">
          <div className="grid grid-cols-3 gap-2">
            {([
              { value: 'Cash', label: 'Cash', icon: Banknote },
              { value: 'Credit Card', label: 'Visa / Card', icon: CreditCard },
              { value: 'Instapay', label: 'InstaPay', icon: Smartphone },
            ] as const).map((m) => {
              const Icon = m.icon;
              const active = singleMethod === m.value;
              return (
                <button
                  key={m.value}
                  type="button"
                  onClick={() => setSingleMethod(m.value)}
                  className={`${compact ? 'h-12' : 'h-12 md:h-13'} rounded-xl font-bold text-xs sm:text-sm border transition flex items-center justify-center gap-1.5 cursor-pointer ${
                    active
                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                      : 'bg-card border-border hover:bg-muted/60 text-foreground'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{m.label}</span>
                </button>
              );
            })}
          </div>

          {allowExtendedMethods && (
            <div className="flex flex-wrap items-center gap-1.5">
              {ALL_PAYMENT_METHODS.filter((m) => !['Cash', 'Credit Card', 'Instapay'].includes(m.value)).map((m) => (
                <button
                  key={m.value}
                  type="button"
                  onClick={() => setSingleMethod(m.value)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                    singleMethod === m.value
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'bg-muted/40 text-muted-foreground border-border/60 hover:text-foreground'
                  }`}
                >
                  {m.value === 'Wallet Balance' && walletBalance > 0
                    ? `Wallet (${walletBalance.toLocaleString()} LE)`
                    : m.label}
                </button>
              ))}
            </div>
          )}

          {/* 1-Tap "+ More" Split Payment CTA */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleEnableSplit}
              className="flex-1 min-w-[170px] h-9 rounded-xl border border-dashed border-primary/50 bg-primary/5 hover:bg-primary/15 text-primary text-xs font-bold inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" /> More: Add 2nd Payment Method
            </button>
            <button
              type="button"
              onClick={() => applyPresetSplit(['Cash', 'Credit Card'])}
              className="h-9 px-3 rounded-xl border border-border bg-muted/40 hover:bg-muted text-foreground text-xs font-bold inline-flex items-center gap-1 transition cursor-pointer"
            >
              <Split className="h-3.5 w-3.5 text-emerald-500" /> 50/50 Cash + Visa
            </button>
          </div>

          {singleMethod === 'Instapay' && (
            <div className="space-y-1">
              <Label className="text-xs font-bold">InstaPay Reference # (optional or 12 digits)</Label>
              <Input
                value={singleInstapayRef}
                onChange={(e) =>
                  onTendersChange([{ method: 'Instapay', amount: safePaidNow, instapayRef: e.target.value }])
                }
                placeholder="e.g. 123456789012"
                className="h-10 font-mono text-sm"
              />
            </div>
          )}

          {walletBalance > 0 && walletBalance < safePaidNow && singleMethod !== 'Wallet Balance' && (
            <button
              type="button"
              onClick={() =>
                onTendersChange([
                  { method: 'Wallet Balance', amount: walletBalance },
                  { method: 'Cash', amount: Math.max(0, safePaidNow - walletBalance) },
                ])
              }
              className="w-full text-left px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs font-bold text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/15 cursor-pointer"
            >
              💳 Use Member Wallet ({walletBalance.toLocaleString()} LE) + Split Remainder
            </button>
          )}
        </div>
      )}

      {/* Multi-Method Split Builder (2, 3, 4+ Methods) */}
      {isSplitMode && (
        <div className="p-3.5 rounded-2xl border border-primary/30 bg-primary/5 space-y-3">
          {/* 1-Tap Quick Split Combos */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] font-bold uppercase text-muted-foreground mr-1">Quick Split:</span>
            <button
              type="button"
              onClick={() => applyPresetSplit(['Instapay', 'Credit Card'])}
              className="px-2 py-1 rounded-lg text-[11px] font-bold border border-border bg-background hover:bg-muted cursor-pointer"
            >
              InstaPay + Visa
            </button>
            <button
              type="button"
              onClick={() => applyPresetSplit(['Instapay', 'Cash'])}
              className="px-2 py-1 rounded-lg text-[11px] font-bold border border-border bg-background hover:bg-muted cursor-pointer"
            >
              InstaPay + Cash
            </button>
            <button
              type="button"
              onClick={() => applyPresetSplit(['Cash', 'Credit Card'])}
              className="px-2 py-1 rounded-lg text-[11px] font-bold border border-border bg-background hover:bg-muted cursor-pointer"
            >
              Cash + Visa
            </button>
            <button
              type="button"
              onClick={() => applyPresetSplit(['Cash', 'Credit Card', 'Instapay'])}
              className="px-2 py-1 rounded-lg text-[11px] font-bold border border-border bg-background hover:bg-muted cursor-pointer"
            >
              Cash + Visa + InstaPay
            </button>
          </div>

          {/* Dynamic Tender Rows */}
          <div className="space-y-2">
            {activeTenders.map((leg, idx) => (
              <div key={idx} className="p-2.5 rounded-xl bg-background border border-border/80 space-y-2">
                <div className="flex items-center gap-2">
                  <Badge variant="outline" className="text-[10px] font-mono shrink-0">
                    #{idx + 1}
                  </Badge>
                  <select
                    value={leg.method}
                    onChange={(e) => handleUpdateLeg(idx, { method: e.target.value as PaymentMethodType })}
                    className="flex-1 min-w-0 h-9 rounded-lg border bg-background px-2 text-xs font-bold"
                  >
                    {ALL_PAYMENT_METHODS.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                  <Input
                    type="number"
                    min={0}
                    step="any"
                    value={leg.amount === 0 ? '' : leg.amount}
                    placeholder="0"
                    onChange={(e) => handleUpdateLeg(idx, { amount: Math.max(0, Number(e.target.value) || 0) })}
                    className="w-28 h-9 font-mono text-xs font-extrabold text-right"
                  />
                  <span className="text-[11px] font-bold text-muted-foreground shrink-0">LE</span>
                  <button
                    type="button"
                    onClick={() => handleRemoveLeg(idx)}
                    className="h-8 w-8 rounded-lg inline-flex items-center justify-center text-muted-foreground hover:text-destructive hover:bg-destructive/10 shrink-0 cursor-pointer"
                    title="Remove payment method"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                {leg.method === 'Instapay' && (
                  <Input
                    value={leg.instapayRef || ''}
                    onChange={(e) => handleUpdateLeg(idx, { instapayRef: e.target.value })}
                    placeholder="InstaPay Reference # (optional or 12 digits)"
                    className="h-8 font-mono text-xs"
                  />
                )}
              </div>
            ))}
          </div>

          {/* Actions & Allocation Check */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleAddLeg}
                className="h-8 text-xs font-bold gap-1"
              >
                <Plus className="h-3.5 w-3.5" /> More (Add Payment Method)
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => applyPresetSplit(activeTenders.map((l) => l.method))}
                className="h-8 text-xs font-semibold"
              >
                Split Evenly
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span
                className={`font-mono font-bold ${
                  allocatedSum > safeTotalDue + 0.5
                    ? 'text-rose-600 dark:text-rose-400'
                    : Math.abs(diff) <= 0.5
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                Allocated: {allocatedSum.toLocaleString()} / {safePaidNow.toLocaleString()} LE
              </span>
              {allocatedSum > safeTotalDue + 0.5 && (
                <Badge variant="destructive" className="text-[10px] font-bold">
                  Total exceeds Package Cost ({safeTotalDue.toLocaleString()} LE)
                </Badge>
              )}
              {Math.abs(diff) > 0.5 && (
                <button
                  type="button"
                  onClick={handleFillRemainder}
                  className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/40 text-amber-700 dark:text-amber-300 font-bold text-[11px] hover:bg-amber-500/25 cursor-pointer"
                >
                  {diff > 0 ? `Fill +${diff.toLocaleString()} LE` : 'Fix Over-allocation'}
                </button>
              )}
              {onPaidNowChange && Math.abs(diff) > 0.5 && allocatedSum > 0 && allocatedSum <= safeTotalDue && (
                <button
                  type="button"
                  onClick={() => onPaidNowChange(allocatedSum)}
                  className="px-2 py-0.5 rounded bg-primary/15 border border-primary/30 text-primary font-bold text-[11px] hover:bg-primary/25 cursor-pointer"
                >
                  Set Paid = {allocatedSum.toLocaleString()} LE
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5 pt-1 border-t border-primary/15 text-[11px] text-muted-foreground">
            {activeTenders
              .filter((l) => l.amount > 0)
              .map((l, idx) => (
                <Badge key={idx} variant="secondary" className="text-[10px] font-semibold">
                  {formatMethodShortLabel(l.method)}: {l.amount.toLocaleString()} LE
                </Badge>
              ))}
          </div>
        </div>
      )}

      {/* N-Installments Remaining Balance Schedule */}
      {showInstallments && remainingDebt > 0.5 && onInstallmentCountChange && (
        <div className="p-3.5 rounded-2xl border border-amber-500/35 bg-amber-500/5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-amber-700 dark:text-amber-300">
              <Calendar className="h-3.5 w-3.5" />
              <span>Remaining Balance: {remainingDebt.toLocaleString()} LE</span>
            </div>
            <div className="flex items-center gap-1">
              {[2, 3, 4, 6].map((cnt) => (
                <button
                  key={cnt}
                  type="button"
                  onClick={() => onInstallmentCountChange(cnt)}
                  className={`px-2 py-0.5 rounded-md text-[11px] font-bold border transition cursor-pointer ${
                    installmentCount === cnt
                      ? 'bg-amber-600 text-white border-amber-600'
                      : 'bg-background border-border hover:bg-muted'
                  }`}
                >
                  {cnt}x
                </button>
              ))}
              <button
                type="button"
                onClick={() => onInstallmentCountChange(Math.max(1, installmentCount - 1))}
                className="w-6 h-6 rounded-md border bg-background text-xs font-bold hover:bg-muted cursor-pointer"
              >
                -
              </button>
              <span className="text-xs font-mono font-bold px-1">{installmentCount}</span>
              <button
                type="button"
                onClick={() => onInstallmentCountChange(Math.min(12, installmentCount + 1))}
                className="w-6 h-6 rounded-md border bg-background text-xs font-bold hover:bg-muted cursor-pointer"
              >
                +
              </button>
            </div>
          </div>

          {onFirstInstallmentDueDateChange && (
            <div className="flex items-center justify-between gap-2">
              <Label className="text-[11px] text-muted-foreground">First Installment Due Date</Label>
              <Input
                type="date"
                value={firstInstallmentDueDate || ''}
                onChange={(e) => onFirstInstallmentDueDateChange(e.target.value)}
                className="w-40 h-8 text-xs"
              />
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            {splitInstallmentsEvenly(remainingDebt, installmentCount, firstInstallmentDueDate, 30).map((inst) => (
              <div key={inst.index} className="px-2 py-1.5 rounded-lg bg-background border text-[10px]">
                <div className="font-bold text-foreground">
                  #{inst.index}: {inst.amount.toLocaleString()} LE
                </div>
                <div className="text-muted-foreground font-mono">{inst.dueDate}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
export default SplitTenderBuilder;
