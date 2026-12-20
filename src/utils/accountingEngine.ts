import { Payment, Package } from '../types';
import { Expense } from '../types/expense';
import {
  AccountingConfig,
  AgingBucket,
  BankDepositBatch,
  ChartOfAccountEntry,
  CreditNote,
  DEFAULT_ACCOUNTING_CONFIG,
  DEFAULT_CHART_OF_ACCOUNTS,
  DeferredRevenueReport,
  DeferredRevenueRow,
  EgyptianVatSummary,
  JournalEntryLine,
  MonthlyPnLReport,
  OPEX_CATEGORIES,
  OpexCategory,
  OperatingExpense,
  PayrollRun,
  ReceivableAgingReport,
  ReceivableAgingRow,
} from '../types/accounting';
import { normalizePaymentTenders } from './paymentTenders';
import { getEffectivePaymentCollected } from './pricing';
import { resolvePaymentCategory } from './paymentCategories';

export function round2(value: number): number {
  const n = Number(value);
  if (!Number.isFinite(n) || Number.isNaN(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function extractYmdDate(dateInput?: string | null): string {
  if (!dateInput) return '';
  const str = String(dateInput).trim();
  const match = str.match(/^(\d{4}-\d{2}-\d{2})/);
  if (match?.[1]) return match[1];
  const parsed = Date.parse(str);
  if (!Number.isFinite(parsed)) return '';
  return new Date(parsed).toISOString().slice(0, 10);
}

export function extractYearMonth(dateInput?: string | null): string {
  const ymd = extractYmdDate(dateInput);
  return ymd ? ymd.slice(0, 7) : '';
}

function addMonthsToYm(ym: string, offset: number): string {
  const [yStr, mStr] = ym.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  if (!Number.isFinite(y) || !Number.isFinite(m)) return ym;
  const totalMonths = y * 12 + (m - 1) + offset;
  const outY = Math.floor(totalMonths / 12);
  const outM = (totalMonths % 12) + 1;
  return `${outY}-${String(outM).padStart(2, '0')}`;
}

function diffMonthsYm(startYm: string, endYm: string): number {
  const [sy = NaN, sm = NaN] = startYm.split('-').map(Number);
  const [ey = NaN, em = NaN] = endYm.split('-').map(Number);
  if (![sy, sm, ey, em].every(Number.isFinite)) return 0;
  return (ey - sy) * 12 + (em - sm);
}

/**
 * Returns true if `dateInput` falls on or before `lockedThroughDate` (inclusive).
 */
export function isDateInLockedPeriod(
  dateInput?: string | null,
  lockedThroughDate?: string | null
): boolean {
  const lockedYmd = extractYmdDate(lockedThroughDate);
  if (!lockedYmd) return false;
  const targetYmd = extractYmdDate(dateInput);
  if (!targetYmd) return false;
  return targetYmd <= lockedYmd;
}

const RECONCILIATION_ONLY_FIELDS = new Set([
  'instapayVerified',
  'instapayVerifiedBy',
  'instapayVerifiedAt',
  'reconciled',
  'reconciledAt',
  'reconciledBy',
  'bankBatchId',
  'settlementFee',
  'accountingConfirmed',
  'accountingConfirmedBy',
  'accountingConfirmedByName',
  'accountingConfirmedAt',
  'discountApprovalStatus',
  'discountApprovedBy',
  'discountApprovedByName',
  'discountApprovedAt',
  'discountRejectionReason',
]);

/**
 * Returns true when an update payload ONLY touches verification/reconciliation metadata
 * (never amount, method, package, dates, or deletion fields).
 */
export function isReconciliationOnlyPaymentUpdate(updates: Record<string, any> | null | undefined): boolean {
  if (!updates || typeof updates !== 'object') return false;
  const definedKeys = Object.keys(updates).filter((k) => updates[k] !== undefined);
  if (definedKeys.length === 0) return false;
  return definedKeys.every((k) => RECONCILIATION_ONLY_FIELDS.has(k));
}

export function computeOperatingExpenseTotals(input: {
  subtotal: number;
  vatRate?: number;
  withholdingTaxRate?: number;
}): {
  subtotal: number;
  vatRate: number;
  vatAmount: number;
  withholdingTaxRate: number;
  withholdingTaxAmount: number;
  grossInvoiceTotal: number;
  netPayableToVendor: number;
} {
  const subtotal = round2(Math.max(0, Number(input.subtotal) || 0));
  const vatRate = round2(Math.max(0, Number(input.vatRate ?? 0) || 0));
  const withholdingTaxRate = round2(Math.max(0, Number(input.withholdingTaxRate ?? 0) || 0));
  const vatAmount = round2(subtotal * (vatRate / 100));
  const withholdingTaxAmount = round2(subtotal * (withholdingTaxRate / 100));
  const grossInvoiceTotal = round2(subtotal + vatAmount);
  const netPayableToVendor = round2(Math.max(0, grossInvoiceTotal - withholdingTaxAmount));
  return {
    subtotal,
    vatRate,
    vatAmount,
    withholdingTaxRate,
    withholdingTaxAmount,
    grossInvoiceTotal,
    netPayableToVendor,
  };
}

export function inferPackageDurationMonths(packageName?: string, durationDays?: number): number {
  if (durationDays && Number.isFinite(durationDays) && durationDays > 0) {
    if (durationDays >= 330) return 12;
    if (durationDays >= 165 && durationDays <= 195) return 6;
    if (durationDays >= 80 && durationDays <= 100) return 3;
    if (durationDays >= 50 && durationDays <= 70) return 2;
    if (durationDays <= 45) return 1;
    return Math.max(1, Math.round(durationDays / 30));
  }
  const n = String(packageName || '').toLowerCase();
  if (!n) return 1;
  const monthMatch = n.match(/(\d+)\s*(?:month|months|mo|m\b)/i);
  if (monthMatch) {
    const val = Number(monthMatch[1]);
    if (Number.isFinite(val) && val >= 1 && val <= 36) return val;
  }
  if (/\b(?:annual|yearly|1\s*year|12\s*m)\b/i.test(n)) return 12;
  if (/\b(?:half\s*year|6\s*m)\b/i.test(n)) return 6;
  if (/\b(?:quarter|quarterly|3\s*m)\b/i.test(n)) return 3;
  return 1;
}

function resolveRevenueStream(payment: Partial<Payment>): keyof MonthlyPnLReport['revenueByStream'] {
  const pkg = String(payment.packageType || '').toLowerCase();
  const cat = String(payment.package_category_type || resolvePaymentCategory(payment.packageType || '')).toLowerCase();
  if (/\bsgf\b|martial|mma|bjj|boxing|kickbox|grappling|sparring/i.test(pkg) || cat === 'sgf') {
    return 'sgf';
  }
  if (/\bpt\b|personal\s*train|private|partner|small\s*group\s*pt/i.test(pkg) || cat === 'pt') {
    return 'personalTraining';
  }
  if (/juice|water|protein|cafe|coffee|towel|locker|merch|retail|guest/i.test(pkg) || cat === 'juice_bar' || cat === 'other') {
    return 'juiceBarAndOther';
  }
  if (/class|yoga|pilates|zumba|spinning|crossfit|session/i.test(pkg) || cat === 'classes') {
    return 'classes';
  }
  return 'memberships';
}

function classifyTenderBucket(method: string): keyof MonthlyPnLReport['collectionsByTender'] {
  const m = String(method || '').toLowerCase().trim();
  if (m === 'cash') return 'cash';
  if (m === 'credit card' || m === 'card' || m === 'visa') return 'card';
  if (m === 'instapay') return 'instapay';
  if (m === 'bank transfer') return 'bankTransfer';
  if (m === 'valu' || m === 'sympl' || m === 'souhoola' || m.includes('bnpl')) return 'bnpl';
  return 'other';
}

export function isBnplMethod(method: unknown): method is 'ValU' | 'Sympl' | 'Souhoola' {
  return method === 'ValU' || method === 'Sympl' || method === 'Souhoola';
}

export function computeMonthlyPnL(params: {
  month: string; // YYYY-MM
  branch?: string;
  payments: Payment[];
  pettyCashExpenses: Expense[];
  opexExpenses: OperatingExpense[];
  bankBatches: BankDepositBatch[];
  creditNotes?: CreditNote[];
  payrollRuns?: PayrollRun[];
  fallbackCoachPayroll?: number;
  fallbackSalesCommissions?: number;
  config?: AccountingConfig;
}): MonthlyPnLReport {
  const {
    month,
    branch = 'ALL',
    payments = [],
    pettyCashExpenses = [],
    opexExpenses = [],
    bankBatches = [],
    creditNotes = [],
    payrollRuns = [],
    fallbackCoachPayroll = 0,
    fallbackSalesCommissions = 0,
    config = DEFAULT_ACCOUNTING_CONFIG,
  } = params;

  const branchNorm = branch && branch !== 'ALL' && branch !== 'all' ? branch : '';
  const matchesBranch = (recBranch?: string) =>
    !branchNorm || !recBranch || recBranch === 'ALL' || recBranch === 'all' || recBranch === branchNorm;

  const opexByCategory = OPEX_CATEGORIES.reduce((acc, cat) => {
    acc[cat] = 0;
    return acc;
  }, {} as Record<OpexCategory, number>);

  const revenueByStream: MonthlyPnLReport['revenueByStream'] = {
    memberships: 0,
    personalTraining: 0,
    sgf: 0,
    classes: 0,
    juiceBarAndOther: 0,
  };

  const collectionsByTender: MonthlyPnLReport['collectionsByTender'] = {
    cash: 0,
    card: 0,
    instapay: 0,
    bankTransfer: 0,
    bnpl: 0,
    other: 0,
  };

  let paymentCount = 0;
  let grossCollections = 0;
  let directPaymentRefunds = 0;
  let unmatchedCardTotal = 0;
  let unmatchedBnplEstimatedFee = 0;

  for (const p of payments) {
    if (!p || p.deleted_at) continue;
    if (extractYearMonth(p.date || p.created_at) !== month) continue;
    if (!matchesBranch(p.branchId || p.branch)) continue;

    const status = String(p.status || 'paid').toLowerCase();
    if (status === 'failed') continue;

    if (status === 'refunded') {
      const refAmt = round2(Math.abs(Number(p.refundAmount ?? getEffectivePaymentCollected(p)) || 0));
      directPaymentRefunds = round2(directPaymentRefunds + refAmt);
      continue;
    }

    const collected = round2(Math.max(0, getEffectivePaymentCollected(p)));
    if (collected <= 0) continue;

    paymentCount++;
    grossCollections = round2(grossCollections + collected);

    const stream = resolveRevenueStream(p);
    revenueByStream[stream] = round2(revenueByStream[stream] + collected);

    const legs = normalizePaymentTenders(p);
    const hasSettlementBatch = Boolean(p.bankBatchId);
    for (const leg of legs) {
      const bucket = classifyTenderBucket(leg.method);
      collectionsByTender[bucket] = round2(collectionsByTender[bucket] + leg.amount);
      if (!hasSettlementBatch) {
        if (bucket === 'card') {
          unmatchedCardTotal = round2(unmatchedCardTotal + leg.amount);
        } else if (isBnplMethod(leg.method)) {
          const feePct = config.bnplFeePercents?.[leg.method] ?? 4.0;
          unmatchedBnplEstimatedFee = round2(unmatchedBnplEstimatedFee + leg.amount * (feePct / 100));
        }
      }
    }
  }

  // Credit Notes: avoid double-counting if credit note references a payment already marked 'refunded' in this month
  const refundedPaymentIdsInMonth = new Set(
    payments
      .filter(
        (p) =>
          p &&
          !p.deleted_at &&
          String(p.status || '').toLowerCase() === 'refunded' &&
          extractYearMonth(p.date || p.created_at) === month
      )
      .map((p) => p.id)
  );

  let additionalCreditNotes = 0;
  for (const cn of creditNotes) {
    if (!cn) continue;
    if (cn.status !== 'Approved' && cn.status !== 'Disbursed') continue;
    if (extractYearMonth(cn.date || cn.createdAt) !== month) continue;
    if (!matchesBranch(cn.branch)) continue;
    if (cn.paymentId && refundedPaymentIdsInMonth.has(cn.paymentId)) continue;
    additionalCreditNotes = round2(additionalCreditNotes + Math.max(0, Number(cn.grossCreditAmount) || 0));
  }

  const refundsAndCreditNotes = round2(directPaymentRefunds + additionalCreditNotes);
  const netCollections = round2(grossCollections - refundsAndCreditNotes);

  // Actual MDR fees from reconciled POS / BNPL batches + estimated fees on unmatched card/BNPL swipes
  let actualBatchFees = 0;
  for (const b of bankBatches) {
    if (!b || extractYearMonth(b.date) !== month || !matchesBranch(b.branch)) continue;
    actualBatchFees = round2(actualBatchFees + Math.max(0, Number(b.mdrFeeAmount) || 0));
  }
  const estimatedPosFees = round2(unmatchedCardTotal * ((config.posMdrPercent || 0) / 100));
  const estimatedAndActualMdrFees = round2(actualBatchFees + estimatedPosFees + unmatchedBnplEstimatedFee);

  let pettyCashTotal = 0;
  for (const e of pettyCashExpenses) {
    if (!e || extractYearMonth(e.date) !== month || !matchesBranch(e.branch)) continue;
    pettyCashTotal = round2(pettyCashTotal + Math.max(0, Number(e.amount) || 0));
  }

  let opexTotal = 0;
  let opexPaidTotal = 0;
  let opexUnpaidTotal = 0;
  for (const o of opexExpenses) {
    if (!o || extractYearMonth(o.date) !== month || !matchesBranch(o.branch)) continue;
    const total = round2(Math.max(0, Number(o.grossInvoiceTotal ?? o.subtotal) || 0));
    opexTotal = round2(opexTotal + total);
    opexByCategory[o.category] = round2((opexByCategory[o.category] || 0) + total);
    if (o.paymentStatus === 'Paid') {
      opexPaidTotal = round2(opexPaidTotal + Math.max(0, Number(o.netPayableToVendor ?? total) || 0));
    } else {
      opexUnpaidTotal = round2(opexUnpaidTotal + Math.max(0, Number(o.netPayableToVendor ?? total) || 0));
    }
  }

  // Saved Payroll Run overrides fallback coach/sales calculation if one exists for month + branch
  const matchingRuns = payrollRuns.filter(
    (r) => r && r.month === month && (!branchNorm || r.branch === branchNorm || r.branch === 'ALL')
  );
  const payrollTotal =
    matchingRuns.length > 0
      ? round2(matchingRuns.reduce((sum, r) => sum + (Number(r.totalGross) || 0), 0))
      : round2(Math.max(0, fallbackCoachPayroll) + Math.max(0, fallbackSalesCommissions));

  const paidPayrollCash =
    matchingRuns.length > 0
      ? round2(
          matchingRuns
            .filter((r) => r.status === 'Paid')
            .reduce((sum, r) => sum + (Number(r.totalNetPayable) || 0), 0)
        )
      : payrollTotal;

  const totalExpenses = round2(estimatedAndActualMdrFees + pettyCashTotal + opexTotal + payrollTotal);
  const netOperatingProfit = round2(netCollections - totalExpenses);
  const netMarginPercent =
    netCollections > 0 ? round2((netOperatingProfit / netCollections) * 100) : 0;

  const cashFlowIn = round2(
    collectionsByTender.cash +
      collectionsByTender.card +
      collectionsByTender.instapay +
      collectionsByTender.bankTransfer +
      collectionsByTender.other
  );
  const cashFlowOut = round2(refundsAndCreditNotes + estimatedAndActualMdrFees + pettyCashTotal + opexPaidTotal + paidPayrollCash);
  const cashFlowNet = round2(cashFlowIn - cashFlowOut);

  return {
    month,
    paymentCount,
    grossCollections,
    refundsAndCreditNotes,
    netCollections,
    revenueByStream,
    collectionsByTender,
    estimatedAndActualMdrFees,
    pettyCashTotal,
    opexTotal,
    opexUnpaidTotal,
    opexByCategory,
    payrollTotal,
    totalExpenses,
    netOperatingProfit,
    netMarginPercent,
    cashFlowIn,
    cashFlowOut,
    cashFlowNet,
  };
}

export function computeDeferredRevenueSchedule(params: {
  month: string; // YYYY-MM
  branch?: string;
  payments: Payment[];
  packages?: Package[];
}): DeferredRevenueReport {
  const { month, branch = 'ALL', payments = [], packages = [] } = params;
  const branchNorm = branch && branch !== 'ALL' && branch !== 'all' ? branch : '';
  const pkgDurationByName = new Map<string, number>();
  for (const pkg of packages) {
    if (pkg?.name && pkg.expiryDays) {
      pkgDurationByName.set(String(pkg.name).trim().toLowerCase(), Number(pkg.expiryDays));
    }
  }

  let openingDeferred = 0;
  let newCashCollected = 0;
  let recognizedThisMonth = 0;
  let closingDeferred = 0;
  const rows: DeferredRevenueRow[] = [];

  for (const p of payments) {
    if (!p || p.deleted_at || String(p.status || 'paid').toLowerCase() !== 'paid') continue;
    if (branchNorm && p.branchId && p.branchId !== branchNorm && p.branch !== branchNorm) continue;
    const collected = round2(Math.max(0, getEffectivePaymentCollected(p)));
    if (collected <= 0) continue;

    const startMonth = extractYearMonth(p.date || p.created_at);
    if (!startMonth || startMonth > month) continue;

    const pkgKey = String(p.packageType || '').trim().toLowerCase();
    const totalMonths = inferPackageDurationMonths(p.packageType, pkgDurationByName.get(pkgKey));
    const endMonth = addMonthsToYm(startMonth, totalMonths - 1);

    // Only keep items that are active in or still carry balance entering `month`
    if (endMonth < month && startMonth < month) continue;

    const monthsBeforeTarget = Math.max(0, Math.min(totalMonths, diffMonthsYm(startMonth, month)));
    const monthlyBase = round2(collected / totalMonths);
    const recognizedPreviously =
      monthsBeforeTarget >= totalMonths ? collected : round2(monthlyBase * monthsBeforeTarget);

    const openBal = startMonth < month ? round2(Math.max(0, collected - recognizedPreviously)) : 0;
    const newCash = startMonth === month ? collected : 0;

    let recThisMonth = 0;
    if (month >= startMonth && month <= endMonth) {
      recThisMonth =
        month === endMonth
          ? round2(Math.max(0, collected - recognizedPreviously))
          : Math.min(monthlyBase, round2(openBal + newCash));
    }
    const closeBal = round2(Math.max(0, openBal + newCash - recThisMonth));

    if (openBal === 0 && newCash === 0 && recThisMonth === 0 && closeBal === 0) continue;

    openingDeferred = round2(openingDeferred + openBal);
    newCashCollected = round2(newCashCollected + newCash);
    recognizedThisMonth = round2(recognizedThisMonth + recThisMonth);
    closingDeferred = round2(closingDeferred + closeBal);

    rows.push({
      paymentId: p.id,
      clientId: p.clientId,
      clientName: p.clientName || p.client_name || p.clientId,
      packageName: p.packageType || 'Membership',
      branch: p.branch || 'MAIN',
      paymentDate: extractYmdDate(p.date || p.created_at),
      startMonth,
      totalMonths,
      totalCollected: collected,
      monthlyRecognition: monthlyBase,
      openingDeferred: openBal,
      newCashThisMonth: newCash,
      recognizedThisMonth: recThisMonth,
      closingDeferred: closeBal,
    });
  }

  rows.sort((a, b) => b.closingDeferred - a.closingDeferred || b.recognizedThisMonth - a.recognizedThisMonth);

  return {
    month,
    openingDeferred,
    newCashCollected,
    recognizedThisMonth,
    closingDeferred,
    rows,
  };
}

export function computeEgyptianVatSummary(params: {
  month: string;
  branch?: string;
  payments: Payment[];
  creditNotes: CreditNote[];
  opexExpenses: OperatingExpense[];
  defaultVatRate?: number;
  pricesIncludeVat?: boolean;
}): EgyptianVatSummary {
  const {
    month,
    branch = 'ALL',
    payments = [],
    creditNotes = [],
    opexExpenses = [],
    defaultVatRate = 14,
    pricesIncludeVat = true,
  } = params;

  const branchNorm = branch && branch !== 'ALL' && branch !== 'all' ? branch : '';
  const matchesBranch = (b?: string) => !branchNorm || !b || b === 'ALL' || b === 'all' || b === branchNorm;

  let taxableSalesGross = 0;
  for (const p of payments) {
    if (!p || p.deleted_at) continue;
    const status = String(p.status || 'paid').toLowerCase();
    if (status !== 'paid') continue;
    if (extractYearMonth(p.date || p.created_at) !== month) continue;
    if (!matchesBranch(p.branchId || p.branch)) continue;
    taxableSalesGross = round2(taxableSalesGross + Math.max(0, getEffectivePaymentCollected(p)));
  }

  const rate = Math.max(0, Number(defaultVatRate) || 0);
  const outputVat = pricesIncludeVat
    ? round2(taxableSalesGross * (rate / (100 + rate)))
    : round2(taxableSalesGross * (rate / 100));
  const taxableSalesNetExVat = pricesIncludeVat
    ? round2(taxableSalesGross - outputVat)
    : taxableSalesGross;

  let creditNotesGross = 0;
  let creditNotesVatReduction = 0;
  for (const cn of creditNotes) {
    if (!cn || (cn.status !== 'Approved' && cn.status !== 'Disbursed')) continue;
    if (extractYearMonth(cn.date || cn.createdAt) !== month) continue;
    if (!matchesBranch(cn.branch)) continue;
    creditNotesGross = round2(creditNotesGross + Math.max(0, Number(cn.grossCreditAmount) || 0));
    creditNotesVatReduction = round2(creditNotesVatReduction + Math.max(0, Number(cn.vatAmount) || 0));
  }

  let inputVat = 0;
  let withholdingTaxPayable = 0;
  for (const exp of opexExpenses) {
    if (!exp || extractYearMonth(exp.date) !== month) continue;
    if (!matchesBranch(exp.branch)) continue;
    inputVat = round2(inputVat + Math.max(0, Number(exp.vatAmount) || 0));
    withholdingTaxPayable = round2(withholdingTaxPayable + Math.max(0, Number(exp.withholdingTaxAmount) || 0));
  }

  const netVatPayable = round2(outputVat - creditNotesVatReduction - inputVat);

  return {
    month,
    vatRate: rate,
    pricesIncludeVat,
    taxableSalesGross,
    taxableSalesNetExVat,
    outputVat,
    creditNotesGross,
    creditNotesVatReduction,
    inputVat,
    withholdingTaxPayable,
    netVatPayable,
  };
}

function getAgingBucket(days: number): AgingBucket {
  if (days <= 30) return '0-30';
  if (days <= 60) return '31-60';
  if (days <= 90) return '61-90';
  return '90+';
}

export function computeBnplAndCorporateAR(params: {
  payments: Payment[];
  bankBatches: BankDepositBatch[];
  config?: AccountingConfig;
  asOfDate?: string;
  branch?: string;
}): ReceivableAgingReport {
  const {
    payments = [],
    bankBatches = [],
    config = DEFAULT_ACCOUNTING_CONFIG,
    asOfDate = new Date().toISOString().slice(0, 10),
    branch = 'ALL',
  } = params;

  const branchNorm = branch && branch !== 'ALL' && branch !== 'all' ? branch : '';
  const settledPaymentIds = new Set<string>();
  for (const b of bankBatches) {
    if (b?.status === 'Matched' && Array.isArray(b.linkedPaymentIds)) {
      for (const pid of b.linkedPaymentIds) settledPaymentIds.add(pid);
    }
  }

  const asOfMs = Date.parse(`${asOfDate}T23:59:59Z`) || Date.now();
  const rows: ReceivableAgingRow[] = [];
  const byBucket: Record<AgingBucket, number> = { '0-30': 0, '31-60': 0, '61-90': 0, '90+': 0 };
  const byType = { memberInstallment: 0, bnpl: 0, corporate: 0 };
  let totalOpenReceivables = 0;
  let totalNetExpected = 0;

  for (const p of payments) {
    if (!p || p.deleted_at || String(p.status || 'paid').toLowerCase() === 'refunded') continue;
    if (branchNorm && p.branchId && p.branchId !== branchNorm && p.branch !== branchNorm) continue;

    const pYmd = extractYmdDate(p.date || p.created_at) || asOfDate;
    const pMs = Date.parse(`${pYmd}T00:00:00Z`) || asOfMs;
    const daysOutstanding = Math.max(0, Math.floor((asOfMs - pMs) / (24 * 60 * 60 * 1000)));
    const bucket = getAgingBucket(daysOutstanding);

    const pushRow = (row: Omit<ReceivableAgingRow, 'daysOutstanding' | 'bucket'>) => {
      const fullRow: ReceivableAgingRow = { ...row, daysOutstanding, bucket };
      rows.push(fullRow);
      if (!row.settled) {
        totalOpenReceivables = round2(totalOpenReceivables + row.grossAmount);
        totalNetExpected = round2(totalNetExpected + row.netReceivable);
        byBucket[bucket] = round2(byBucket[bucket] + row.grossAmount);
        if (row.type === 'Member Installment') byType.memberInstallment = round2(byType.memberInstallment + row.grossAmount);
        if (row.type === 'BNPL Settlement') byType.bnpl = round2(byType.bnpl + row.grossAmount);
        if (row.type === 'Corporate Deal') byType.corporate = round2(byType.corporate + row.grossAmount);
      }
    };

    const unpaid = round2(Math.max(0, Number(p.remainingBalance ?? (p as any).unpaidAmount) || 0));
    if (unpaid > 0) {
      pushRow({
        paymentId: p.id,
        date: pYmd,
        clientId: p.clientId,
        clientName: p.clientName || p.client_name || p.clientId,
        branch: p.branch || 'MAIN',
        type: p.corporateCompanyName ? 'Corporate Deal' : 'Member Installment',
        channelOrCompany: p.corporateCompanyName || p.packageType || 'Installment',
        grossAmount: unpaid,
        feeDeduction: 0,
        netReceivable: unpaid,
        settled: false,
      });
    }

    const legs = normalizePaymentTenders(p);
    for (const leg of legs) {
      if (isBnplMethod(leg.method)) {
        const feePct = config.bnplFeePercents?.[leg.method] ?? 4.0;
        const feeAmt = round2(leg.amount * (feePct / 100));
        const isSettled = Boolean(p.bankBatchId) || settledPaymentIds.has(p.id);
        pushRow({
          paymentId: p.id,
          date: pYmd,
          clientId: p.clientId,
          clientName: p.clientName || p.client_name || p.clientId,
          branch: p.branch || 'MAIN',
          type: 'BNPL Settlement',
          channelOrCompany: leg.method,
          grossAmount: leg.amount,
          feeDeduction: feeAmt,
          netReceivable: round2(leg.amount - feeAmt),
          settled: isSettled,
        });
      }
    }
  }

  rows.sort((a, b) => Number(a.settled) - Number(b.settled) || b.daysOutstanding - a.daysOutstanding);

  return {
    asOfDate,
    totalOpenReceivables,
    totalNetExpected,
    byBucket,
    byType,
    rows,
  };
}

function getCoa(accounts: ChartOfAccountEntry[], key: ChartOfAccountEntry['key']): ChartOfAccountEntry {
  return (
    accounts.find((a) => a.key === key) ??
    DEFAULT_CHART_OF_ACCOUNTS.find((a) => a.key === key) ?? {
      key,
      code: '9999',
      name: String(key),
      type: 'Expense',
    }
  );
}

/**
 * Generates self-balancing double-entry accounting journal lines for the selected month.
 */
export function generateJournalEntries(params: {
  month: string;
  branch?: string;
  pnl: MonthlyPnLReport;
  vatSummary: EgyptianVatSummary;
  opexExpenses: OperatingExpense[];
  creditNotes: CreditNote[];
  chartOfAccounts?: ChartOfAccountEntry[];
}): {
  lines: JournalEntryLine[];
  totalDebits: number;
  totalCredits: number;
  isBalanced: boolean;
} {
  const {
    month,
    branch = 'ALL',
    pnl,
    vatSummary,
    opexExpenses = [],
    creditNotes = [],
    chartOfAccounts = DEFAULT_CHART_OF_ACCOUNTS,
  } = params;

  const entryDate = `${month}-28`;
  const lines: JournalEntryLine[] = [];

  const pushBalanced = (
    date: string,
    reference: string,
    description: string,
    branchName: string,
    debits: Array<{ key: ChartOfAccountEntry['key']; amount: number }>,
    credits: Array<{ key: ChartOfAccountEntry['key']; amount: number }>
  ) => {
    const cleanDebits = debits.filter((d) => round2(d.amount) > 0).map((d) => ({ ...d, amount: round2(d.amount) }));
    const cleanCredits = credits.filter((c) => round2(c.amount) > 0).map((c) => ({ ...c, amount: round2(c.amount) }));
    if (cleanDebits.length === 0 || cleanCredits.length === 0) return;

    const sumD = round2(cleanDebits.reduce((s, x) => s + x.amount, 0));
    const sumC = round2(cleanCredits.reduce((s, x) => s + x.amount, 0));
    const diff = round2(sumD - sumC);
    const firstCredit = cleanCredits[0];
    if (firstCredit && Math.abs(diff) > 0 && Math.abs(diff) <= 5) {
      firstCredit.amount = round2(firstCredit.amount + diff);
    }

    for (const d of cleanDebits) {
      const acct = getCoa(chartOfAccounts, d.key);
      lines.push({
        date,
        reference,
        accountCode: acct.code,
        accountName: acct.name,
        description,
        branch: branchName,
        debit: d.amount,
        credit: 0,
      });
    }
    for (const c of cleanCredits) {
      const acct = getCoa(chartOfAccounts, c.key);
      lines.push({
        date,
        reference,
        accountCode: acct.code,
        accountName: acct.name,
        description,
        branch: branchName,
        debit: 0,
        credit: c.amount,
      });
    }
  };

  // 1. Gross Monthly Revenue & Tender Collections
  if (pnl.grossCollections > 0) {
    const vatShare = vatSummary.outputVat;
    const revFactor =
      pnl.grossCollections > 0 && vatShare > 0
        ? Math.max(0, (pnl.grossCollections - vatShare) / pnl.grossCollections)
        : 1;

    pushBalanced(
      entryDate,
      `REV-${month}`,
      `Monthly member & POS collections (${month})`,
      branch,
      [
        { key: 'cashSafe', amount: pnl.collectionsByTender.cash },
        { key: 'posClearing', amount: pnl.collectionsByTender.card },
        { key: 'instapayClearing', amount: pnl.collectionsByTender.instapay + pnl.collectionsByTender.bankTransfer },
        { key: 'accountsReceivable', amount: pnl.collectionsByTender.bnpl + pnl.collectionsByTender.other },
      ],
      [
        { key: 'membershipRevenue', amount: pnl.revenueByStream.memberships * revFactor },
        { key: 'ptRevenue', amount: pnl.revenueByStream.personalTraining * revFactor },
        { key: 'sgfRevenue', amount: pnl.revenueByStream.sgf * revFactor },
        { key: 'classesRevenue', amount: pnl.revenueByStream.classes * revFactor },
        { key: 'juiceBarRevenue', amount: pnl.revenueByStream.juiceBarAndOther * revFactor },
        { key: 'vatPayable', amount: vatShare },
      ]
    );
  }

  // 2. Refunds & Credit Notes
  if (pnl.refundsAndCreditNotes > 0) {
    const monthCnVat = round2(
      creditNotes
        .filter((cn) => (cn.status === 'Approved' || cn.status === 'Disbursed') && extractYearMonth(cn.date) === month)
        .reduce((s, cn) => s + (Number(cn.vatAmount) || 0), 0)
    );
    const netContra = round2(Math.max(0, pnl.refundsAndCreditNotes - monthCnVat));
    pushBalanced(
      entryDate,
      `CN-${month}`,
      `Approved refunds & credit notes (${month})`,
      branch,
      [
        { key: 'refundsContra', amount: netContra },
        { key: 'vatPayable', amount: monthCnVat },
      ],
      [{ key: 'bankMain', amount: pnl.refundsAndCreditNotes }]
    );
  }

  // 3. POS / BNPL Merchant Processing Fees
  if (pnl.estimatedAndActualMdrFees > 0) {
    pushBalanced(
      entryDate,
      `MDR-${month}`,
      `POS & BNPL merchant settlement fees (${month})`,
      branch,
      [{ key: 'posFeesExpense', amount: pnl.estimatedAndActualMdrFees }],
      [{ key: 'posClearing', amount: pnl.estimatedAndActualMdrFees }]
    );
  }

  // 4. Petty Cash Outflows
  if (pnl.pettyCashTotal > 0) {
    pushBalanced(
      entryDate,
      `PETTY-${month}`,
      `Front-desk petty cash disbursements (${month})`,
      branch,
      [{ key: 'pettyCashExpense', amount: pnl.pettyCashTotal }],
      [{ key: 'cashSafe', amount: pnl.pettyCashTotal }]
    );
  }

  // 5. Operating Expenses & Vendor Bills
  for (const exp of opexExpenses) {
    if (!exp || extractYearMonth(exp.date) !== month) continue;
    const branchFilterOk = !branch || branch === 'ALL' || !exp.branch || exp.branch === branch || exp.branch === 'ALL';
    if (!branchFilterOk) continue;

    const creditKey: ChartOfAccountEntry['key'] =
      exp.paymentStatus === 'Paid'
        ? exp.paymentMethod === 'Cash'
          ? 'cashSafe'
          : 'bankMain'
        : 'accountsPayable';

    pushBalanced(
      exp.date,
      exp.invoiceNumber || `OPEX-${exp.id.slice(0, 6)}`,
      `${exp.category}: ${exp.vendorName} (${exp.description})`,
      exp.branch || branch,
      [
        { key: 'opexGeneralExpense', amount: exp.subtotal },
        { key: 'vatPayable', amount: exp.vatAmount },
      ],
      [
        { key: creditKey, amount: exp.netPayableToVendor },
        { key: 'withholdingTaxPayable', amount: exp.withholdingTaxAmount },
      ]
    );
  }

  // 6. Staff Payroll, Coach Payouts & Commissions
  if (pnl.payrollTotal > 0) {
    pushBalanced(
      entryDate,
      `PAYROLL-${month}`,
      `Staff salaries, PT payouts & commissions (${month})`,
      branch,
      [{ key: 'payrollExpense', amount: pnl.payrollTotal }],
      [{ key: 'bankMain', amount: pnl.payrollTotal }]
    );
  }

  const totalDebits = round2(lines.reduce((s, l) => s + l.debit, 0));
  const totalCredits = round2(lines.reduce((s, l) => s + l.credit, 0));
  const isBalanced = Math.abs(totalDebits - totalCredits) < 0.02;

  return { lines, totalDebits, totalCredits, isBalanced };
}

export function formatJournalEntriesCsv(lines: JournalEntryLine[]): string {
  const esc = (val: unknown) => {
    const s = String(val ?? '');
    if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  const header = ['Date', 'Reference', 'Account Code', 'Account Name', 'Description', 'Branch', 'Debit (LE)', 'Credit (LE)'];
  const rows = lines.map((l) =>
    [
      l.date,
      l.reference,
      l.accountCode,
      l.accountName,
      l.description,
      l.branch,
      l.debit.toFixed(2),
      l.credit.toFixed(2),
    ]
      .map(esc)
      .join(',')
  );
  return `\uFEFF${[header.join(','), ...rows].join('\n')}`;
}
