import type { Payment, PaymentMethodType, PaymentTenderLeg } from '../types';
import { getEffectivePaymentCollected } from './pricing';

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export interface PaymentTenderColumns {
  cash: number;
  card: number;
  instapay: number;
  other: number;
  total: number;
  hasInstapay: boolean;
  legs: PaymentTenderLeg[];
}

export function normalizePaymentTenders(payment: Partial<Payment>): PaymentTenderLeg[] {
  const rawLegs = Array.isArray((payment as any).paymentTenders)
    ? ((payment as any).paymentTenders as Array<Partial<PaymentTenderLeg>>)
    : [];

  if (rawLegs.length > 0) {
    const cleaned = rawLegs
      .map((l) => ({
        method: (l.method || payment.method || 'Cash') as PaymentMethodType,
        amount: round2(Math.max(0, Number(l.amount) || 0)),
        ...(l.instapayRef ? { instapayRef: String(l.instapayRef).trim() } : {}),
        ...(l.notes ? { notes: String(l.notes).trim() } : {}),
      }))
      .filter((l) => l.amount > 0);
    if (cleaned.length > 0) return cleaned;
  }

  const totalCollected = round2(Math.max(0, getEffectivePaymentCollected(payment)));
  const secMethod = (payment as any).secondaryMethod as PaymentMethodType | undefined;
  const secAmt = round2(Math.max(0, Number((payment as any).secondaryTenderAmount) || 0));

  if (secMethod && secAmt > 0) {
    const hasExplicitPrimary = (payment as any).primaryTenderAmount !== undefined && (payment as any).primaryTenderAmount !== null;
    const priAmt = round2(
      Math.max(
        0,
        hasExplicitPrimary ? Number((payment as any).primaryTenderAmount) || 0 : Math.max(0, totalCollected - secAmt)
      )
    );
    const legs: PaymentTenderLeg[] = [];
    if (priAmt > 0) {
      legs.push({
        method: (payment.method || 'Cash') as PaymentMethodType,
        amount: priAmt,
        ...(payment.method === 'Instapay' && payment.instapayRef ? { instapayRef: payment.instapayRef } : {}),
      });
    }
    legs.push({
      method: secMethod,
      amount: secAmt,
      ...(secMethod === 'Instapay' && payment.instapayRef ? { instapayRef: payment.instapayRef } : {}),
    });
    return legs;
  }

  if (totalCollected <= 0) {
    return [];
  }

  return [
    {
      method: (payment.method || 'Cash') as PaymentMethodType,
      amount: totalCollected,
      ...(payment.instapayRef ? { instapayRef: payment.instapayRef } : {}),
    },
  ];
}

export function getPaymentTenderColumns(payment: Partial<Payment>): PaymentTenderColumns {
  const legs = normalizePaymentTenders(payment);
  let cash = 0;
  let card = 0;
  let instapay = 0;
  let other = 0;
  let hasInstapay = payment.method === 'Instapay' || (payment as any).secondaryMethod === 'Instapay';

  for (const leg of legs) {
    const amt = Math.max(0, Number(leg.amount) || 0);
    if (amt <= 0) continue;
    if (leg.method === 'Cash') {
      cash += amt;
    } else if (leg.method === 'Credit Card') {
      card += amt;
    } else if (leg.method === 'Instapay') {
      instapay += amt;
      hasInstapay = true;
    } else {
      other += amt;
    }
  }

  cash = round2(cash);
  card = round2(card);
  instapay = round2(instapay);
  other = round2(other);
  const total = round2(cash + card + instapay + other);

  return { cash, card, instapay, other, total, hasInstapay, legs };
}

export function aggregateTenderTotals(payments: Partial<Payment>[]): {
  cash: number;
  card: number;
  instapay: number;
  other: number;
  total: number;
  count: number;
} {
  let cash = 0;
  let card = 0;
  let instapay = 0;
  let other = 0;
  let count = 0;

  for (const p of payments) {
    if (p.deleted_at || p.status === 'refunded') continue;
    const cols = getPaymentTenderColumns(p);
    cash += cols.cash;
    card += cols.card;
    instapay += cols.instapay;
    other += cols.other;
    count += 1;
  }

  cash = round2(cash);
  card = round2(card);
  instapay = round2(instapay);
  other = round2(other);

  return {
    cash,
    card,
    instapay,
    other,
    total: round2(cash + card + instapay + other),
    count,
  };
}

export function paymentIncludesMethod(payment: Partial<Payment>, targetMethod: string): boolean {
  if (!targetMethod || targetMethod === 'All') return true;
  if (payment.method === targetMethod || (payment as any).secondaryMethod === targetMethod) {
    return true;
  }
  const legs = normalizePaymentTenders(payment);
  return legs.some((l) => l.method === targetMethod);
}

export function formatMethodShortLabel(method: PaymentMethodType | string): string {
  if (method === 'Credit Card') return 'Visa';
  if (method === 'Wallet Balance') return 'Wallet';
  if (method === 'Bank Transfer') return 'Bank';
  return String(method || 'Cash');
}

export function formatTenderSummary(legs: PaymentTenderLeg[]): string {
  return legs
    .filter((l) => Number(l.amount) > 0)
    .map((l) => `${formatMethodShortLabel(l.method)} ${Math.round(Number(l.amount) * 100) / 100} LE`)
    .join(' + ');
}

export function splitAmountEvenlyAcrossMethods(
  totalAmount: number,
  methods: PaymentMethodType[]
): PaymentTenderLeg[] {
  if (methods.length === 0) return [];
  const safeTotal = round2(Math.max(0, Number(totalAmount) || 0));
  const perLegFloor = Math.floor(safeTotal / methods.length);
  const remainder = round2(safeTotal - perLegFloor * methods.length);
  return methods.map((m, idx) => ({
    method: m,
    amount: idx === 0 ? round2(perLegFloor + remainder) : perLegFloor,
  }));
}

export function buildPaymentTenderPayload(
  rawLegs: PaymentTenderLeg[] | undefined,
  fallbackMethod: PaymentMethodType,
  totalCollected: number,
  fallbackInstapayRef?: string
): {
  method: PaymentMethodType;
  secondaryMethod?: PaymentMethodType;
  primaryTenderAmount?: number;
  secondaryTenderAmount?: number;
  paymentTenders?: PaymentTenderLeg[];
  cashAmount: number;
  cardAmount: number;
  instapayAmount: number;
  otherTenderAmount: number;
  instapayRef?: string;
  splitNoteSuffix: string;
} {
  const safeTotal = round2(Math.max(0, Number(totalCollected) || 0));
  const cleaned: PaymentTenderLeg[] = Array.isArray(rawLegs)
    ? rawLegs
        .map((l) => ({
          method: (l.method || fallbackMethod || 'Cash') as PaymentMethodType,
          amount: round2(Math.max(0, Number(l.amount) || 0)),
          ...(l.instapayRef?.trim() ? { instapayRef: l.instapayRef.trim() } : {}),
          ...(l.notes?.trim() ? { notes: l.notes.trim() } : {}),
        }))
        .filter((l) => l.amount > 0)
    : [];

  const legs: PaymentTenderLeg[] =
    cleaned.length > 0
      ? cleaned
      : [
          {
            method: fallbackMethod,
            amount: safeTotal,
            ...(fallbackMethod === 'Instapay' && fallbackInstapayRef?.trim()
              ? { instapayRef: fallbackInstapayRef.trim() }
              : {}),
          },
        ];

  let cashAmount = 0;
  let cardAmount = 0;
  let instapayAmount = 0;
  let otherTenderAmount = 0;

  for (const leg of legs) {
    if (leg.method === 'Cash') cashAmount += leg.amount;
    else if (leg.method === 'Credit Card') cardAmount += leg.amount;
    else if (leg.method === 'Instapay') instapayAmount += leg.amount;
    else otherTenderAmount += leg.amount;
  }

  cashAmount = round2(cashAmount);
  cardAmount = round2(cardAmount);
  instapayAmount = round2(instapayAmount);
  otherTenderAmount = round2(otherTenderAmount);

  const primaryLeg = legs[0]!;
  const secondaryLeg = legs.length >= 2 ? legs[1] : undefined;
  const firstInstapayRef =
    legs.find((l) => l.method === 'Instapay' && l.instapayRef)?.instapayRef ||
    fallbackInstapayRef?.trim() ||
    undefined;

  const isMulti = legs.length >= 2;
  const splitNoteSuffix = isMulti ? ` [Split (${legs.length}): ${formatTenderSummary(legs)}]` : '';

  return {
    method: primaryLeg.method,
    secondaryMethod: legs.length === 2 ? secondaryLeg?.method : legs.length > 2 ? secondaryLeg?.method : undefined,
    primaryTenderAmount: isMulti ? primaryLeg.amount : undefined,
    secondaryTenderAmount: isMulti && secondaryLeg ? secondaryLeg.amount : undefined,
    paymentTenders: isMulti ? legs : undefined,
    cashAmount,
    cardAmount,
    instapayAmount,
    otherTenderAmount,
    instapayRef: firstInstapayRef,
    splitNoteSuffix,
  };
}
