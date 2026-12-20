import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isDateInLockedPeriod,
  isReconciliationOnlyPaymentUpdate,
  computeOperatingExpenseTotals,
  computeMonthlyPnL,
  computeDeferredRevenueSchedule,
  computeEgyptianVatSummary,
  computeBnplAndCorporateAR,
  generateJournalEntries,
} from './accountingEngine';
import type { Payment } from '../types';
import type { OperatingExpense, BankDepositBatch, CreditNote } from '../types/accounting';

function makePayment(overrides: Partial<Payment>): Payment {
  return {
    id: 'pay-1',
    clientId: 'c-1',
    client_name: 'Member 1',
    amount: 1000,
    amount_paid: 1000,
    date: '2026-12-10',
    method: 'Cash',
    packageType: '1 Month Membership',
    package_category_type: 'Membership',
    sales_rep_id: 'rep-1',
    branch: 'Maadi',
    created_at: '2026-12-10T10:00:00Z',
    status: 'paid',
    ...overrides,
  };
}

test('accountingEngine calculations and invariants', async (t) => {
  await t.test('1. Period lock and reconciliation-only bypass checks', () => {
    assert.equal(isDateInLockedPeriod('2026-11-30', '2026-11-30'), true);
    assert.equal(isDateInLockedPeriod('2026-11-15T14:00:00Z', '2026-11-30'), true);
    assert.equal(isDateInLockedPeriod('2026-12-01', '2026-11-30'), false);
    assert.equal(isDateInLockedPeriod('2026-11-15', null), false);

    assert.equal(
      isReconciliationOnlyPaymentUpdate({
        instapayVerified: true,
        instapayVerifiedBy: 'Accountant',
        instapayVerifiedAt: '2026-12-14T10:00:00Z',
        bankBatchId: 'batch-1',
      }),
      true
    );
    assert.equal(isReconciliationOnlyPaymentUpdate({ instapayVerified: true, amount: 500 }), false);
    assert.equal(isReconciliationOnlyPaymentUpdate({}), false);
  });

  await t.test('2. OPEX 14% VAT + Withholding Tax math', () => {
    const totals = computeOperatingExpenseTotals({ subtotal: 10000, vatRate: 14, withholdingTaxRate: 3 });
    assert.equal(totals.vatAmount, 1400);
    assert.equal(totals.withholdingTaxAmount, 300);
    assert.equal(totals.grossInvoiceTotal, 11400);
    assert.equal(totals.netPayableToVendor, 11100);
  });

  await t.test('3. Monthly P&L handles split-tender payments, refunds, OPEX, petty cash & payroll', () => {
    const p1 = makePayment({
      id: 'p1',
      amount: 10000,
      amount_paid: 10000,
      method: 'Cash',
      paymentTenders: [
        { method: 'Cash', amount: 4000 },
        { method: 'Credit Card', amount: 6000 },
      ],
    });
    const p2 = makePayment({
      id: 'p2',
      amount: 5000,
      amount_paid: 5000,
      status: 'refunded',
      refundAmount: 2000,
      packageType: 'PT 10 Sessions',
    });

    const opex: OperatingExpense[] = [
      {
        id: 'op1',
        date: '2026-12-05',
        category: 'Rent',
        vendorName: 'Landlord LLC',
        description: 'December Club Rent',
        branch: 'Maadi',
        subtotal: 2000,
        vatRate: 0,
        vatAmount: 0,
        withholdingTaxRate: 0,
        withholdingTaxAmount: 0,
        grossInvoiceTotal: 2000,
        netPayableToVendor: 2000,
        paymentStatus: 'Paid',
        recordedBy: 'acc-1',
        recordedByName: 'Accountant',
        createdAt: '2026-12-05T10:00:00Z',
      },
    ];

    const pnl = computeMonthlyPnL({
      month: '2026-12',
      payments: [p1, p2],
      pettyCashExpenses: [
        {
          id: 'pc1',
          date: '2026-12-06',
          amount: 500,
          category: 'Utilities',
          description: 'Water',
          branch: 'Maadi',
          recordedBy: 'fd-1',
          recordedByName: 'Front Desk',
          createdAt: '2026-12-06T10:00:00Z',
        },
      ],
      opexExpenses: opex,
      bankBatches: [],
      fallbackCoachPayroll: 1000,
      fallbackSalesCommissions: 500,
    });

    assert.equal(pnl.grossCollections, 10000);
    assert.equal(pnl.refundsAndCreditNotes, 2000);
    assert.equal(pnl.netCollections, 8000);
    assert.equal(pnl.collectionsByTender.cash, 4000);
    assert.equal(pnl.collectionsByTender.card, 6000);
    assert.equal(pnl.estimatedAndActualMdrFees, 120); // 2% of 6000
    assert.equal(pnl.pettyCashTotal, 500);
    assert.equal(pnl.opexTotal, 2000);
    assert.equal(pnl.payrollTotal, 1500);
    assert.equal(pnl.totalExpenses, 4120);
    assert.equal(pnl.netOperatingProfit, 3880);
  });

  await t.test('4. Deferred revenue splits 3-month 12,000 LE package evenly across Dec, Jan, Feb', () => {
    const p3m = makePayment({
      id: 'p3m',
      date: '2026-12-02',
      amount: 12000,
      amount_paid: 12000,
      packageType: '3 Months Membership',
    });

    const dec = computeDeferredRevenueSchedule({ month: '2026-12', payments: [p3m] });
    assert.equal(dec.openingDeferred, 0);
    assert.equal(dec.newCashCollected, 12000);
    assert.equal(dec.recognizedThisMonth, 4000);
    assert.equal(dec.closingDeferred, 8000);

    const jan = computeDeferredRevenueSchedule({ month: '2027-01', payments: [p3m] });
    assert.equal(jan.openingDeferred, 8000);
    assert.equal(jan.newCashCollected, 0);
    assert.equal(jan.recognizedThisMonth, 4000);
    assert.equal(jan.closingDeferred, 4000);
  });

  await t.test('5. Egyptian VAT summary & double-entry journal balance invariant', () => {
    const p = makePayment({ id: 'pv', date: '2026-12-10', amount: 11400, amount_paid: 11400, method: 'Credit Card' });
    const opex: OperatingExpense[] = [
      {
        id: 'opv',
        date: '2026-12-08',
        category: 'Marketing & Advertising',
        vendorName: 'Agency',
        description: 'Meta Ads',
        branch: 'Maadi',
        subtotal: 5000,
        vatRate: 14,
        vatAmount: 700,
        withholdingTaxRate: 3,
        withholdingTaxAmount: 150,
        grossInvoiceTotal: 5700,
        netPayableToVendor: 5550,
        paymentStatus: 'Unpaid',
        recordedBy: 'acc-1',
        recordedByName: 'Accountant',
        createdAt: '2026-12-08T10:00:00Z',
      },
    ];
    const cn: CreditNote[] = [
      {
        id: 'cn1',
        creditNoteNumber: 'CN-2026-0001',
        date: '2026-12-12',
        paymentId: 'other-p',
        clientName: 'Client',
        branch: 'Maadi',
        originalAmount: 1140,
        refundSubtotal: 1000,
        vatRate: 14,
        vatAmount: 140,
        grossCreditAmount: 1140,
        refundMethod: 'Cash',
        reason: 'Duplicate charge',
        status: 'Approved',
        requestedBy: 'acc-1',
        requestedByName: 'Accountant',
        createdAt: '2026-12-12T10:00:00Z',
      },
    ];

    const vat = computeEgyptianVatSummary({
      month: '2026-12',
      payments: [p],
      creditNotes: cn,
      opexExpenses: opex,
    });
    assert.equal(vat.outputVat, 1400);
    assert.equal(vat.creditNotesVatReduction, 140);
    assert.equal(vat.inputVat, 700);
    assert.equal(vat.withholdingTaxPayable, 150);
    assert.equal(vat.netVatPayable, 560);

    const pnl = computeMonthlyPnL({
      month: '2026-12',
      payments: [p],
      pettyCashExpenses: [],
      opexExpenses: opex,
      bankBatches: [],
      creditNotes: cn,
    });
    const journal = generateJournalEntries({
      month: '2026-12',
      pnl,
      vatSummary: vat,
      opexExpenses: opex,
      creditNotes: cn,
    });
    assert.ok(journal.lines.length > 0);
    assert.equal(journal.isBalanced, true);
    assert.ok(Math.abs(journal.totalDebits - journal.totalCredits) < 0.01);
  });

  await t.test('6. BNPL & Corporate AR aging tracks unsettled ValU fee deductions', () => {
    const pBnpl = makePayment({
      id: 'p-valu',
      date: '2026-11-20',
      amount: 10000,
      amount_paid: 10000,
      method: 'ValU',
      remainingBalance: 2000,
    });
    const batches: BankDepositBatch[] = [];
    const ar = computeBnplAndCorporateAR({
      payments: [pBnpl],
      bankBatches: batches,
      asOfDate: '2026-12-14',
    });
    assert.equal(ar.rows.length, 2); // 2000 installment + 10000 ValU
    assert.equal(ar.totalOpenReceivables, 12000);
    assert.equal(ar.byType.memberInstallment, 2000);
    assert.equal(ar.byType.bnpl, 10000);
    assert.equal(ar.totalNetExpected, 11550); // 2000 + (10000 - 4.5% fee 450)
  });
});
