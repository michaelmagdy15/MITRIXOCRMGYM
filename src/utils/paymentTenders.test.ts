import { describe, it, expect } from 'vitest';
import type { Payment } from '../types';
import {
  aggregateTenderTotals,
  buildPaymentTenderPayload,
  getPaymentTenderColumns,
  normalizePaymentTenders,
  paymentIncludesMethod,
  splitAmountEvenlyAcrossMethods,
} from './paymentTenders';
import { reconcileShiftDrawer } from './shiftHandover';
import { generateEgyptianEtaTaxCsv } from './egyptianPayments';

function makePayment(overrides: Partial<Payment>): Payment {
  return {
    id: 'p1',
    clientId: 'c1',
    client_name: 'Member One',
    amount: 5000,
    amount_paid: 5000,
    date: '2026-12-13',
    method: 'Cash',
    packageType: '3 Months Membership',
    package_category_type: 'Memberships',
    sales_rep_id: 'r1',
    status: 'paid',
    ...overrides,
  };
}

describe('paymentTenders N-way split helpers', () => {
  it('breaks down single payment into exact column', () => {
    const p = makePayment({ method: 'Instapay', amount: 3000, amount_paid: 3000, instapayRef: '123456789012' });
    const cols = getPaymentTenderColumns(p);
    expect(cols.cash).toBe(0);
    expect(cols.card).toBe(0);
    expect(cols.instapay).toBe(3000);
    expect(cols.other).toBe(0);
    expect(cols.total).toBe(3000);
    expect(cols.hasInstapay).toBe(true);
  });

  it('supports legacy 2-way split (InstaPay + Visa)', () => {
    const p = makePayment({
      method: 'Instapay',
      secondaryMethod: 'Credit Card',
      primaryTenderAmount: 2000,
      secondaryTenderAmount: 3000,
      amount: 5000,
      amount_paid: 5000,
    });
    const cols = getPaymentTenderColumns(p);
    expect(cols.instapay).toBe(2000);
    expect(cols.card).toBe(3000);
    expect(cols.cash).toBe(0);
    expect(cols.total).toBe(5000);
    expect(paymentIncludesMethod(p, 'Credit Card')).toBe(true);
    expect(paymentIncludesMethod(p, 'Instapay')).toBe(true);
    expect(paymentIncludesMethod(p, 'Cash')).toBe(false);
  });

  it('supports 3-way and 4-way split payments cleanly into Cash, Credit Card, InstaPay, Other columns', () => {
    const payload = buildPaymentTenderPayload(
      [
        { method: 'Cash', amount: 1000 },
        { method: 'Credit Card', amount: 1500 },
        { method: 'Instapay', amount: 2000, instapayRef: '998877665544' },
        { method: 'Wallet Balance', amount: 500 },
      ],
      'Cash',
      5000
    );

    expect(payload.cashAmount).toBe(1000);
    expect(payload.cardAmount).toBe(1500);
    expect(payload.instapayAmount).toBe(2000);
    expect(payload.otherTenderAmount).toBe(500);
    expect(payload.instapayRef).toBe('998877665544');
    expect(payload.paymentTenders).toHaveLength(4);

    const p = makePayment({
      method: payload.method,
      secondaryMethod: payload.secondaryMethod,
      primaryTenderAmount: payload.primaryTenderAmount,
      secondaryTenderAmount: payload.secondaryTenderAmount,
      paymentTenders: payload.paymentTenders,
      instapayRef: payload.instapayRef,
    });

    const cols = getPaymentTenderColumns(p);
    expect(cols.cash).toBe(1000);
    expect(cols.card).toBe(1500);
    expect(cols.instapay).toBe(2000);
    expect(cols.other).toBe(500);
    expect(cols.total).toBe(5000);
    expect(paymentIncludesMethod(p, 'Wallet Balance')).toBe(true);
  });

  it('aggregates multiple payments excluding refunded/deleted into Cash/Card/InstaPay/Other totals', () => {
    const p1 = makePayment({
      id: 'p1',
      paymentTenders: [
        { method: 'Cash', amount: 1200 },
        { method: 'Instapay', amount: 800, instapayRef: '111122223333' },
      ],
      amount: 2000,
      amount_paid: 2000,
    });
    const p2 = makePayment({
      id: 'p2',
      paymentTenders: [
        { method: 'Credit Card', amount: 2500 },
        { method: 'Cash', amount: 500 },
      ],
      amount: 3000,
      amount_paid: 3000,
    });
    const pRefunded = makePayment({
      id: 'p3',
      status: 'refunded',
      method: 'Cash',
      amount: 9999,
      amount_paid: 9999,
    });

    const totals = aggregateTenderTotals([p1, p2, pRefunded]);
    expect(totals.count).toBe(2);
    expect(totals.cash).toBe(1700);
    expect(totals.card).toBe(2500);
    expect(totals.instapay).toBe(800);
    expect(totals.total).toBe(5000);
  });

  it('integrates N-way splits cleanly into shiftHandover and ETA VAT CSV', () => {
    const p = makePayment({
      id: 'p-multi',
      paymentTenders: [
        { method: 'Cash', amount: 1000 },
        { method: 'Credit Card', amount: 2000 },
        { method: 'Instapay', amount: 1500, instapayRef: '123456789012' },
      ],
      amount: 4500,
      amount_paid: 4500,
      method: 'Cash',
    });

    const handover = reconcileShiftDrawer({
      payments: [p],
      shiftDate: '2026-12-13',
      openingFloat: 500,
      countedCash: 1500,
      countedCard: 2000,
      countedInstapay: 1500,
    });
    expect(handover.cashSales).toBe(1000);
    expect(handover.card.expected).toBe(2000);
    expect(handover.instapay.expected).toBe(1500);
    expect(handover.overallStatus).toBe('BALANCED');

    const eta = generateEgyptianEtaTaxCsv([p], []);
    expect(eta.rows).toHaveLength(1);
    expect(eta.rows[0]!.cashEgp).toBe(1000);
    expect(eta.rows[0]!.cardEgp).toBe(2000);
    expect(eta.rows[0]!.instapayEgp).toBe(1500);
    expect(eta.csv).toContain('Cash (EGP),Credit / Visa (EGP),InstaPay (EGP)');
  });

  it('splits amount evenly across 3 methods preserving exact sum', () => {
    const legs = splitAmountEvenlyAcrossMethods(1000, ['Cash', 'Credit Card', 'Instapay']);
    expect(legs.reduce((s, l) => s + l.amount, 0)).toBe(1000);
    expect(normalizePaymentTenders({ paymentTenders: legs })).toHaveLength(3);
  });

  it('supports 50/50 half Cash + half Credit Card split renewal', () => {
    const legs = splitAmountEvenlyAcrossMethods(6000, ['Cash', 'Credit Card']);
    const payload = buildPaymentTenderPayload(legs, 'Cash', 6000);
    expect(payload.cashAmount).toBe(3000);
    expect(payload.cardAmount).toBe(3000);
    expect(payload.instapayAmount).toBe(0);
    expect(payload.paymentTenders).toHaveLength(2);
    expect(payload.splitNoteSuffix).toContain('Cash');
    expect(payload.splitNoteSuffix).toContain('Visa');
  });

  it('supports partial multi-tender renewal (2,000 Cash + 1,500 Credit Card on 5,000 LE)', () => {
    const payload = buildPaymentTenderPayload(
      [
        { method: 'Cash', amount: 2000 },
        { method: 'Credit Card', amount: 1500 },
      ],
      'Cash',
      3500
    );
    expect(payload.cashAmount).toBe(2000);
    expect(payload.cardAmount).toBe(1500);
    expect(payload.instapayAmount).toBe(0);
    const cols = getPaymentTenderColumns(
      makePayment({
        method: payload.method,
        secondaryMethod: payload.secondaryMethod,
        primaryTenderAmount: payload.primaryTenderAmount,
        secondaryTenderAmount: payload.secondaryTenderAmount,
        paymentTenders: payload.paymentTenders,
        amount: 5000,
        amount_paid: 3500,
      })
    );
    expect(cols.cash).toBe(2000);
    expect(cols.card).toBe(1500);
    expect(cols.total).toBe(3500);
  });
});
