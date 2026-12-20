import React, { useEffect, useMemo, useState } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  calculatePricing,
  computeFixedDiscountFromTargetPrice,
  DiscountType,
  DiscountReason,
  DISCOUNT_REASONS,
  formatCurrencyAmount,
} from '../utils/pricing';
import { isTenantInzan } from '../utils/inzanOrg';
import { getTenantId } from '../firebase';

export interface PricingControlsState {
  discountType: DiscountType;
  discountValue: string;
  amountPaid: string;
  discountReason: DiscountReason;
  discountExplanation?: string;
  discountReasonText: string;
  corporateProofUrl: string;
  corporateCompanyId?: string;
  corporateCompanyName?: string;
  allowPartialPayment?: boolean;
}

export const DEFAULT_PRICING_STATE: PricingControlsState = {
  discountType: 'none',
  discountValue: '',
  amountPaid: '',
  discountReason: 'Standard',
  discountExplanation: '',
  discountReasonText: '',
  corporateProofUrl: '',
  corporateCompanyId: '',
  corporateCompanyName: '',
  allowPartialPayment: false,
};

export function validatePartialOrDiscountChoice(
  state: PricingControlsState,
  pricing: ReturnType<typeof calculatePricing>,
  currency: string = 'LE'
): { valid: boolean; error?: string } {
  const hasExplicitAmount = state?.amountPaid !== undefined && String(state.amountPaid).trim() !== '';
  if (!hasExplicitAmount) return { valid: true };
  const paidNum = Number(state.amountPaid);
  if (!Number.isFinite(paidNum)) return { valid: true };
  if (paidNum < pricing.netAmount && pricing.remainingBalance > 0 && !state.allowPartialPayment) {
    return {
      valid: false,
      error: `Amount paid (${formatCurrencyAmount(paidNum, currency)}) is ${formatCurrencyAmount(pricing.remainingBalance, currency)} less than Net Due (${formatCurrencyAmount(pricing.netAmount, currency)}). Either click "Apply as Discount" or confirm "Partial Payment (Unpaid Balance)".`,
    };
  }
  return { valid: true };
}

export const QUICK_DISCOUNT_REASONS = [
  'Corporate Deal',
  'Family / Sibling',
  'Management Discretion',
  'Promo / Campaign',
  'Retention / Renewal',
  'Other',
] as const;

export function validateDiscountJustification(state: PricingControlsState): { valid: boolean; error?: string } {
  if (!state || state.discountType === 'none' || !state.discountValue || Number(state.discountValue) <= 0) {
    return { valid: true };
  }
  const explanation = String(state.discountReasonText || state.discountExplanation || '').trim();
  if (explanation.length < 3) {
    return {
      valid: false,
      error: 'Discount reason is mandatory when applying a discount.',
    };
  }
  return { valid: true };
}

export interface PricingDiscountControlsProps {
  /** Catalogue/gross amount before discount. */
  grossAmount: number;
  /** Current control state (strings for inputs). */
  value: PricingControlsState;
  /** Called whenever state or computed pricing changes. */
  onChange: (state: PricingControlsState, pricing: ReturnType<typeof calculatePricing>) => void;
  /** Whether the current user may apply a custom discount. */
  canApplyDiscount: boolean;
  /** Currency label. */
  currency?: string;
  /** Credit already paid from a previous package (upgrade flow). */
  upgradeCredit?: number;
  /** Show the partial-payment "Amount Paid" input. */
  showAmountPaid?: boolean;
  /** Show discount reason selector. */
  showReason?: boolean;
  /** Show corporate proof upload for Inzan corporate discounts. */
  showCorporateProof?: boolean;
  /** Injected corporate proof upload UI (keeps this component free of storage logic). */
  corporateProofUploader?: React.ReactNode;
  /** Unique id prefix for labels/inputs. */
  idPrefix?: string;
  /** Hide the bottom 4-card summary strip (when parent already renders Paid/Unpaid cards). */
  hideSummaryCards?: boolean;
}

export const PricingDiscountControls: React.FC<PricingDiscountControlsProps> = ({
  grossAmount,
  value,
  onChange,
  canApplyDiscount,
  currency = 'LE',
  upgradeCredit = 0,
  showAmountPaid = true,
  showReason = true,
  showCorporateProof = false,
  corporateProofUploader,
  idPrefix = 'pricing',
  hideSummaryCards,
}) => {
  const effectiveHideSummaryCards = hideSummaryCards ?? !showAmountPaid;
  const isInzan = isTenantInzan() || getTenantId().toLowerCase().includes('inzan');
  const [inputMode, setInputMode] = useState<'none' | 'percentage' | 'amount' | 'target_price'>(
    () => value.discountType || 'none'
  );
  const [targetPriceStr, setTargetPriceStr] = useState<string>('');
  const [lastAmountEditSource, setLastAmountEditSource] = useState<'discount' | 'target'>('discount');

  useEffect(() => {
    if (value.discountType === 'none') {
      setInputMode('none');
      setTargetPriceStr('');
      setLastAmountEditSource('discount');
    } else if (value.discountType === 'percentage') {
      setInputMode('percentage');
      setTargetPriceStr('');
      setLastAmountEditSource('discount');
    } else if (value.discountType === 'amount' && inputMode === 'none') {
      setInputMode('amount');
    }
  }, [value.discountType, inputMode]);

  const pricing = useMemo(() => {
    return calculatePricing({
      grossAmount,
      upgradeCredit,
      discountType: value.discountType,
      discountValue: value.discountValue ? Number(value.discountValue) : undefined,
      amountPaid: value.amountPaid ? Number(value.amountPaid) : undefined,
      discountReasonText: value.discountReasonText || value.discountExplanation,
    });
  }, [grossAmount, upgradeCredit, value.discountType, value.discountValue, value.amountPaid, value.discountReasonText, value.discountExplanation]);

  // Sync pricing to parent if external grossAmount or upgradeCredit changes
  useEffect(() => {
    onChange(value, pricing);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grossAmount, upgradeCredit]);

  const updateState = (next: PricingControlsState) => {
    const nextPricing = calculatePricing({
      grossAmount,
      upgradeCredit,
      discountType: next.discountType,
      discountValue: next.discountValue ? Number(next.discountValue) : undefined,
      amountPaid: next.amountPaid ? Number(next.amountPaid) : undefined,
      discountReasonText: next.discountReasonText || next.discountExplanation,
    });
    onChange(next, nextPricing);
  };

  const applyTargetPriceChange = (rawTarget: string) => {
    setLastAmountEditSource('target');
    setTargetPriceStr(rawTarget);
    const trimmed = rawTarget.trim();
    if (trimmed === '') {
      updateState({
        ...value,
        discountType: 'amount',
        discountValue: '',
        amountPaid: '',
        allowPartialPayment: false,
      });
      return;
    }
    const parsedTarget = Number(trimmed);
    if (!Number.isFinite(parsedTarget) || parsedTarget < 0) return;
    const { discountAmount } = computeFixedDiscountFromTargetPrice(
      pricing.chargeBeforeDiscount,
      parsedTarget
    );
    updateState({
      ...value,
      discountType: 'amount',
      discountValue: String(discountAmount),
      amountPaid: '',
      allowPartialPayment: false,
    });
  };

  const derivedTargetPriceStr =
    value.discountValue !== '' && Number.isFinite(Number(value.discountValue))
      ? String(pricing.netAmount)
      : '';
  const displayedTargetPriceStr =
    lastAmountEditSource === 'target' ? targetPriceStr : derivedTargetPriceStr;

  const handleChipClick = (chip: string) => {
    const current = (value.discountReasonText || value.discountExplanation || '').trim();
    let nextText = '';
    if (!current) {
      nextText = chip;
    } else {
      const existingChip = QUICK_DISCOUNT_REASONS.find(
        (c) => current === c || current.startsWith(`${c} - `) || current.startsWith(`${c}: `)
      );
      if (existingChip) {
        if (existingChip === chip) return;
        if (current === existingChip) {
          nextText = chip;
        } else if (current.startsWith(`${existingChip} - `)) {
          nextText = `${chip} - ${current.slice(existingChip.length + 3)}`;
        } else if (current.startsWith(`${existingChip}: `)) {
          nextText = `${chip}: ${current.slice(existingChip.length + 2)}`;
        } else {
          nextText = `${chip} - ${current}`;
        }
      } else {
        nextText = `${chip} - ${current}`;
      }
    }
    updateState({
      ...value,
      discountReasonText: nextText,
      discountExplanation: nextText,
    });
  };

  const setField = <K extends keyof PricingControlsState>(field: K, fieldValue: PricingControlsState[K]) => {
    updateState({ ...value, [field]: fieldValue });
  };

  const discountTypeId = `${idPrefix}-discount-type`;
  const discountValueId = `${idPrefix}-discount-value`;
  const amountPaidId = `${idPrefix}-amount-paid`;
  const discountReasonId = `${idPrefix}-discount-reason`;

  return (
    <div className="space-y-3 rounded-2xl border border-border/50 bg-muted/20 p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Price Breakdown</span>
        {pricing.upgradeCredit > 0 ? (
          <div className="flex items-center gap-2 text-xs sm:text-sm font-mono">
            <span className="line-through text-muted-foreground">{formatCurrencyAmount(grossAmount, currency)}</span>
            <span className="font-bold text-emerald-600 dark:text-emerald-400">
              After Credit: {formatCurrencyAmount(pricing.chargeBeforeDiscount, currency)}
            </span>
          </div>
        ) : (
          <span className="text-sm font-semibold font-mono text-emerald-600 dark:text-emerald-400">
            {formatCurrencyAmount(grossAmount, currency)}
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <Label htmlFor={discountTypeId} className="text-xs font-semibold">Discount Type</Label>
          <Select
            value={inputMode}
            onValueChange={(v) => {
              const mode = v as 'none' | 'percentage' | 'amount' | 'target_price';
              setInputMode(mode);
              setLastAmountEditSource(mode === 'target_price' ? 'target' : 'discount');
              if (mode === 'target_price') {
                setTargetPriceStr(
                  value.discountType === 'amount' && value.discountValue !== '' ? String(pricing.netAmount) : ''
                );
              } else {
                setTargetPriceStr('');
              }
              const dt: DiscountType = mode === 'target_price' ? 'amount' : mode;
              const next: PricingControlsState = {
                ...value,
                discountType: dt,
                discountValue: dt === 'none' ? '' : mode === 'percentage' ? '' : value.discountValue,
                discountReason: dt === 'none' ? 'Standard' : value.discountReason,
                discountReasonText: dt === 'none' ? '' : value.discountReasonText,
                discountExplanation: dt === 'none' ? '' : value.discountExplanation,
              };
              updateState(next);
            }}
            disabled={!canApplyDiscount}
          >
            <SelectTrigger id={discountTypeId} className="h-10 rounded-xl bg-background/80">
              <SelectValue placeholder="No Discount" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">No Discount</SelectItem>
              <SelectItem value="target_price">Set Final Price / Net to Pay ({currency})</SelectItem>
              <SelectItem value="amount">Fixed Discount Amount ({currency})</SelectItem>
              <SelectItem value="percentage">Percentage (%)</SelectItem>
            </SelectContent>
          </Select>
          {!canApplyDiscount && (
            <p className="text-[10px] text-muted-foreground">You do not have permission to apply discounts.</p>
          )}
        </div>

        {inputMode === 'percentage' && (
          <div className="space-y-1.5">
            <Label htmlFor={discountValueId} className="text-xs font-semibold">
              Discount %
            </Label>
            <Input
              id={discountValueId}
              type="number"
              min={0}
              max={100}
              step={1}
              placeholder="e.g. 15"
              className="h-10 rounded-xl bg-background/80 font-mono"
              value={value.discountValue}
              onChange={(e) => {
                setLastAmountEditSource('discount');
                setField('discountValue', e.target.value);
              }}
              disabled={!canApplyDiscount}
            />
          </div>
        )}

        {inputMode === 'target_price' && (
          <div className="space-y-1.5">
            <Label htmlFor={`${idPrefix}-target-final-price`} className="text-xs font-semibold">
              Final Price / Net to Pay ({currency})
            </Label>
            <Input
              id={`${idPrefix}-target-final-price`}
              type="number"
              min={0}
              max={pricing.chargeBeforeDiscount}
              step={0.01}
              placeholder={pricing.chargeBeforeDiscount > 0 ? 'e.g. 4550' : '0'}
              className="h-10 rounded-xl bg-background/80 font-mono font-bold text-emerald-600 dark:text-emerald-400"
              value={targetPriceStr}
              onChange={(e) => applyTargetPriceChange(e.target.value)}
              disabled={!canApplyDiscount}
            />
            {targetPriceStr.trim() !== '' && pricing.discountAmount > 0 && (
              <p className="text-[11px] font-semibold text-rose-500">
                Auto-Discount: -{formatCurrencyAmount(pricing.discountAmount, currency)} (
                {pricing.chargeBeforeDiscount > 0
                  ? ((pricing.discountAmount / pricing.chargeBeforeDiscount) * 100).toFixed(1)
                  : '0'}
                % off) • Net Due: {formatCurrencyAmount(pricing.netAmount, currency)}
              </p>
            )}
          </div>
        )}

        {inputMode === 'amount' && (
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1.5">
              <Label htmlFor={discountValueId} className="text-xs font-semibold">
                Discount ({currency})
              </Label>
              <Input
                id={discountValueId}
                type="number"
                min={0}
                max={pricing.chargeBeforeDiscount}
                step={0.01}
                placeholder="e.g. 500"
                className="h-10 rounded-xl bg-background/80 font-mono"
                value={value.discountValue}
                onChange={(e) => {
                  setLastAmountEditSource('discount');
                  setTargetPriceStr('');
                  setField('discountValue', e.target.value);
                }}
                disabled={!canApplyDiscount}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${idPrefix}-target-final-price`} className="text-xs font-semibold">
                Or Final Price ({currency})
              </Label>
              <Input
                id={`${idPrefix}-target-final-price`}
                type="number"
                min={0}
                max={pricing.chargeBeforeDiscount}
                step={0.01}
                placeholder="e.g. 4550"
                className="h-10 rounded-xl bg-background/80 font-mono font-bold text-emerald-600 dark:text-emerald-400"
                value={displayedTargetPriceStr}
                onChange={(e) => applyTargetPriceChange(e.target.value)}
                disabled={!canApplyDiscount}
              />
            </div>
          </div>
        )}
      </div>

      {showAmountPaid && (
        <div className="space-y-1.5">
          <Label htmlFor={amountPaidId} className="text-xs font-semibold">Amount Paid Now ({currency})</Label>
          <Input
            id={amountPaidId}
            type="number"
            min={0}
            step={0.01}
            placeholder={pricing.netAmount.toFixed(2)}
            className="h-10 rounded-xl bg-background/80 font-mono font-bold"
            value={value.amountPaid}
            onChange={(e) => {
              const nextVal = e.target.value;
              updateState({
                ...value,
                amountPaid: nextVal,
                allowPartialPayment: !nextVal ? false : value.allowPartialPayment,
              });
            }}
          />
          {value.amountPaid && Number(value.amountPaid) < pricing.netAmount && pricing.remainingBalance > 0 && (
            <div className="rounded-xl border border-amber-500/50 bg-amber-500/10 p-3 space-y-2">
              <p className="text-xs font-bold text-amber-800 dark:text-amber-300">
                Difference detected: {formatCurrencyAmount(pricing.remainingBalance, currency)} less than Net Due ({formatCurrencyAmount(pricing.netAmount, currency)})
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {canApplyDiscount && (
                  <button
                    type="button"
                    onClick={() => {
                      const totalFixedDiscount = Math.round((pricing.discountAmount + pricing.remainingBalance) * 100) / 100;
                      setInputMode('amount');
                      setLastAmountEditSource('discount');
                      setTargetPriceStr('');
                      updateState({
                        ...value,
                        discountType: 'amount',
                        discountValue: String(totalFixedDiscount),
                        amountPaid: '',
                        allowPartialPayment: false,
                      });
                    }}
                    className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-extrabold shadow-xs transition-colors cursor-pointer"
                  >
                    Set Final Price to {formatCurrencyAmount(pricing.amountPaid, currency)} (Discount {formatCurrencyAmount(pricing.remainingBalance, currency)} — 0 Debt)
                  </button>
                )}
                <label className="flex items-center gap-1.5 text-[11px] font-semibold text-foreground cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={Boolean(value.allowPartialPayment)}
                    onChange={(e) => setField('allowPartialPayment', e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-amber-500 accent-amber-600"
                  />
                  <span>Keep Net Due as {formatCurrencyAmount(pricing.netAmount, currency)} &amp; record {formatCurrencyAmount(pricing.remainingBalance, currency)} as Unpaid Debt (Partial Payment)</span>
                </label>
              </div>
              {!value.allowPartialPayment && (
                <p className="text-[10px] font-semibold text-rose-600 dark:text-rose-400">
                  * Choose either &ldquo;Apply as Discount&rdquo; or check Partial Payment before saving.
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {showReason && value.discountType !== 'none' && (
        <div className="space-y-1.5">
          <Label htmlFor={discountReasonId} className="text-xs font-semibold">Discount Category</Label>
          <Select
            value={value.discountReason}
            onValueChange={(v) => setField('discountReason', v as DiscountReason)}
          >
            <SelectTrigger id={discountReasonId} className="h-10 rounded-xl bg-background/80">
              <SelectValue placeholder="Select reason" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="Standard">Standard</SelectItem>
              {DISCOUNT_REASONS.map((reason) => (
                <SelectItem key={reason} value={reason}>{reason}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {value.discountType !== 'none' && Number(value.discountValue) > 0 && (
        <div className="space-y-2.5 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3">
          <div className="flex items-center justify-between">
            <Label htmlFor={`${idPrefix}-discount-reason-text`} className="text-xs font-semibold flex items-center gap-1.5">
              <span>Discount Reason / Justification</span>
              <span className="text-destructive font-bold text-xs">* Required</span>
            </Label>
            {(value.discountReasonText || value.discountExplanation || '').trim().length >= 3 ? (
              <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-1">
                ✓ Validated
              </span>
            ) : (
              <span className="text-[10px] text-destructive font-semibold">
                * Required
              </span>
            )}
          </div>

          {/* Quick-select chips/tags */}
          <div className="space-y-1">
            <span className="text-[10px] uppercase font-bold tracking-wider text-muted-foreground block">Quick Select:</span>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_DISCOUNT_REASONS.map((chip) => {
                const text = (value.discountReasonText || value.discountExplanation || '').trim();
                const isSelected = text === chip || text.startsWith(`${chip} - `) || text.startsWith(`${chip}: `);
                return (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => handleChipClick(chip)}
                    className={`text-[11px] px-2.5 py-1 rounded-full border transition-all font-medium cursor-pointer ${
                      isSelected
                        ? 'bg-amber-500 text-white border-amber-600 shadow-sm font-semibold'
                        : 'bg-background/90 hover:bg-muted border-border/70 text-foreground/80 hover:text-foreground'
                    }`}
                  >
                    {chip}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Text input / textarea for specific explanation */}
          <div className="space-y-1">
            <Input
              id={`${idPrefix}-discount-reason-text`}
              type="text"
              placeholder="e.g. Approved by GM for CIB employee"
              className={`h-10 rounded-xl bg-background/90 text-xs ${
                (!value.discountReasonText && !value.discountExplanation) ||
                (value.discountReasonText || value.discountExplanation || '').trim().length < 3
                  ? 'border-destructive/70 ring-1 ring-destructive/30'
                  : 'border-emerald-500/50'
              }`}
              value={value.discountReasonText || value.discountExplanation || ''}
              onChange={(e) => {
                const val = e.target.value;
                updateState({
                  ...value,
                  discountReasonText: val,
                  discountExplanation: val,
                });
              }}
            />
            {((!value.discountReasonText && !value.discountExplanation) ||
              (value.discountReasonText || value.discountExplanation || '').trim().length < 3) && (
              <p className="text-[11px] font-medium text-destructive">
                * Discount reason is mandatory when applying a discount (minimum 3 characters).
              </p>
            )}
          </div>
        </div>
      )}

      {showCorporateProof && value.discountReason === 'Corporate' && (
        <div className="space-y-1.5">
          <span className="text-xs font-semibold">Corporate Proof Document</span>
          {corporateProofUploader ? (
            corporateProofUploader
          ) : (
            <p className="text-[10px] text-muted-foreground">Attach corporate proof using the upload control provided by the caller.</p>
          )}
          {!value.corporateProofUrl && (
            <p className="text-[10px] text-destructive">Corporate discounts require a proof document.</p>
          )}
        </div>
      )}

      {/* Visual Summary: Package Cost | Discount | Paid Amount | Unpaid (hidden when parent already shows top summary + SplitTenderBuilder) */}
      {!effectiveHideSummaryCards && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center pt-1">
          <div className="p-2.5 rounded-xl bg-background/80 border border-border/50">
            <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider block">Package Cost</span>
            <span className="text-sm sm:text-base font-bold font-mono">{formatCurrencyAmount(pricing.grossAmount, currency)}</span>
          </div>
          <div className="p-2.5 rounded-xl bg-background/80 border border-border/50">
            <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider block">Discount</span>
            <span className="text-sm sm:text-base font-bold font-mono text-rose-500">
              {pricing.discountAmount > 0 ? `-${formatCurrencyAmount(pricing.discountAmount, currency)}` : `0 ${currency}`}
            </span>
          </div>
          <div className="p-2.5 rounded-xl bg-background/80 border border-border/50">
            <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider block">Paid Amount *</span>
            <span className="text-sm sm:text-base font-bold font-mono text-emerald-600 dark:text-emerald-400">
              {formatCurrencyAmount(pricing.amountPaid, currency)}
            </span>
          </div>
          <div className="p-2.5 rounded-xl border-2 border-rose-500/80 bg-rose-500/5 shadow-sm ring-1 ring-rose-500/20">
            <span className="text-[10px] text-rose-500 uppercase font-bold tracking-wider block">Unpaid</span>
            <span className="text-sm sm:text-base font-bold font-mono text-rose-600 dark:text-rose-400">
              {formatCurrencyAmount(pricing.remainingBalance, currency)}
            </span>
          </div>
        </div>
      )}

      {(!effectiveHideSummaryCards || pricing.discountAmount > 0 || pricing.upgradeCredit > 0) && (
        <div className="rounded-xl bg-background/60 border border-border/40 p-3 text-sm space-y-1.5">
          <div className="flex justify-between text-xs">
            <span className="text-muted-foreground">Original Price:</span>
            <span className="font-mono">{formatCurrencyAmount(pricing.grossAmount, currency)}</span>
          </div>
          {pricing.upgradeCredit > 0 && (
            <div className="flex justify-between text-xs">
              <span className="text-muted-foreground">Upgrade Credit:</span>
              <span className="font-mono text-amber-600">-{formatCurrencyAmount(pricing.upgradeCredit, currency)}</span>
            </div>
          )}
          {pricing.discountAmount > 0 && (
            <div className="flex justify-between text-xs">
              <span className="text-muted-foreground">Discount:</span>
              <span className="font-mono text-rose-600">-{formatCurrencyAmount(pricing.discountAmount, currency)}</span>
            </div>
          )}
          <div className="flex justify-between border-t border-border/40 pt-1.5">
            <span className="font-semibold">Net Due:</span>
            <span className="font-bold font-mono text-emerald-600 dark:text-emerald-400">{formatCurrencyAmount(pricing.netAmount, currency)}</span>
          </div>
          {showAmountPaid && (
            <div className="flex justify-between text-xs">
              <span className="text-muted-foreground">Paid Now:</span>
              <span className="font-mono">{formatCurrencyAmount(pricing.amountPaid, currency)}</span>
            </div>
          )}
          <div className="flex justify-between text-xs">
            <span className="text-muted-foreground">Remaining Balance (Unpaid):</span>
            <span className="font-mono font-bold text-rose-600 dark:text-rose-400">{formatCurrencyAmount(pricing.remainingBalance, currency)}</span>
          </div>
        </div>
      )}

      {!pricing.valid && pricing.error && (
        <p className="text-xs text-destructive">{pricing.error}</p>
      )}
    </div>
  );
};

export default PricingDiscountControls;
