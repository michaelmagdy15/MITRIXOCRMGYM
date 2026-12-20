export type OpexCategory =
  | 'Rent'
  | 'Salaries & Wages'
  | 'Utilities & Electricity'
  | 'Equipment Lease & Maintenance'
  | 'Marketing & Advertising'
  | 'Partner Revenue Share (SGF)'
  | 'Cleaning & Facility Contracts'
  | 'Software & IT'
  | 'Insurance & Legal'
  | 'Bank & POS Charges'
  | 'Other OPEX';

export const OPEX_CATEGORIES: OpexCategory[] = [
  'Rent',
  'Salaries & Wages',
  'Utilities & Electricity',
  'Equipment Lease & Maintenance',
  'Marketing & Advertising',
  'Partner Revenue Share (SGF)',
  'Cleaning & Facility Contracts',
  'Software & IT',
  'Insurance & Legal',
  'Bank & POS Charges',
  'Other OPEX',
];

export type VendorPaymentMethod = 'Bank Transfer' | 'Cash' | 'Cheque' | 'Credit Card' | 'Instapay';
export type ExpensePaymentStatus = 'Paid' | 'Unpaid';

export interface OperatingExpense {
  id: string;
  date: string; // YYYY-MM-DD
  dueDate?: string; // YYYY-MM-DD
  category: OpexCategory;
  vendorName: string;
  vendorTaxId?: string;
  invoiceNumber?: string;
  description: string;
  branch: string;
  subtotal: number;
  vatRate: number; // 0 or 14 typically
  vatAmount: number;
  withholdingTaxRate: number; // 0, 1, 3, or 5
  withholdingTaxAmount: number;
  grossInvoiceTotal: number;
  netPayableToVendor: number;
  paymentStatus: ExpensePaymentStatus;
  paymentMethod?: VendorPaymentMethod;
  paidAt?: string;
  referenceNumber?: string;
  attachmentUrl?: string;
  recurringMonthly?: boolean;
  recordedBy: string;
  recordedByName: string;
  createdAt: string;
  updatedAt?: string;
}

export type BankBatchType = 'Cash Safe Deposit' | 'POS Settlement' | 'InstaPay Batch' | 'BNPL Settlement' | 'Bank Transfer';
export type BankBatchStatus = 'Pending' | 'Matched' | 'Variance';

export interface BankDepositBatch {
  id: string;
  date: string; // YYYY-MM-DD
  batchType: BankBatchType;
  branch: string;
  bankAccountName: string;
  slipOrTerminalRef: string;
  grossAmount: number;
  mdrFeeAmount: number;
  netBankAmount: number;
  expectedSystemAmount: number;
  varianceAmount: number;
  status: BankBatchStatus;
  linkedPaymentIds: string[];
  notes?: string;
  reconciledBy: string;
  reconciledByName: string;
  createdAt: string;
}

export type CreditNoteStatus = 'Pending' | 'Approved' | 'Disbursed' | 'Rejected';

export interface CreditNote {
  id: string;
  creditNoteNumber: string; // Sequential e.g. CN-2026-0001
  date: string; // YYYY-MM-DD
  paymentId: string;
  clientId?: string;
  clientName: string;
  branch: string;
  originalAmount: number;
  refundSubtotal: number;
  vatRate: number; // e.g. 14 or 0
  vatAmount: number;
  grossCreditAmount: number;
  refundMethod: 'Cash' | 'Bank Transfer' | 'Instapay' | 'Credit Card Reversal';
  reason: string;
  status: CreditNoteStatus;
  disbursementRef?: string;
  requestedBy: string;
  requestedByName: string;
  approvedBy?: string;
  approvedByName?: string;
  approvedAt?: string;
  disbursedAt?: string;
  createdAt: string;
}

export interface StaffSalaryRecord {
  userId: string;
  staffName: string;
  jobTitle?: string;
  department?: string;
  branch?: string;
  baseSalary: number;
  allowances: number;
  socialInsuranceDeduction: number;
  incomeTaxDeduction: number;
  otherDeductions: number;
  updatedAt: string;
  updatedBy?: string;
}

export interface PayrollRunLine {
  userId: string;
  staffName: string;
  department?: string;
  jobTitle?: string;
  branch?: string;
  baseSalary: number;
  allowances: number;
  coachPtPayout: number;
  salesCommission: number;
  grossEarnings: number;
  socialInsuranceDeduction: number;
  incomeTaxDeduction: number;
  otherDeductions: number;
  netPayable: number;
}

export interface PayrollRun {
  id: string;
  month: string; // YYYY-MM
  branch: string;
  status: 'Draft' | 'Approved' | 'Paid';
  lines: PayrollRunLine[];
  totalGross: number;
  totalDeductions: number;
  totalNetPayable: number;
  preparedBy: string;
  preparedByName: string;
  approvedBy?: string;
  approvedByName?: string;
  paidAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChartOfAccountEntry {
  key:
    | 'cashSafe'
    | 'bankMain'
    | 'posClearing'
    | 'instapayClearing'
    | 'accountsReceivable'
    | 'unearnedRevenue'
    | 'vatPayable'
    | 'withholdingTaxPayable'
    | 'accountsPayable'
    | 'membershipRevenue'
    | 'ptRevenue'
    | 'sgfRevenue'
    | 'classesRevenue'
    | 'juiceBarRevenue'
    | 'refundsContra'
    | 'posFeesExpense'
    | 'payrollExpense'
    | 'pettyCashExpense'
    | 'opexGeneralExpense';
  code: string;
  name: string;
  type: 'Asset' | 'Liability' | 'Revenue' | 'Expense';
}

export interface GraceUnlockOverride {
  id: string;
  month: string; // YYYY-MM
  grantedToUserId?: string;
  grantedToName?: string;
  branch?: string;
  expiresAt: string; // ISO timestamp
  grantedBy: string;
  grantedByName?: string;
  reason: string;
  createdAt: string;
}

export interface AccountingConfig {
  lockedThroughDate: string | null; // YYYY-MM-DD inclusive
  lockedBy?: string;
  lockedByName?: string;
  lockedAt?: string;
  enableFullErpMode?: boolean; // Default false: CRM hides OPEX/VAT/P&L unless explicitly enabled
  gracePeriodDays?: number; // Default 2 days after month-end before non-Finance/non-GM staff are blocked
  graceUnlockOverrides?: GraceUnlockOverride[];
  defaultVatRate: number; // Egypt standard 14%
  pricesIncludeVat: boolean;
  posMdrPercent: number;
  bnplFeePercents: {
    ValU: number;
    Sympl: number;
    Souhoola: number;
  };
  chartOfAccounts: ChartOfAccountEntry[];
  updatedAt?: string;
}

export const DEFAULT_CHART_OF_ACCOUNTS: ChartOfAccountEntry[] = [
  { key: 'cashSafe', code: '1010', name: 'Cash on Hand / Safe', type: 'Asset' },
  { key: 'bankMain', code: '1020', name: 'Main Operating Bank Account', type: 'Asset' },
  { key: 'posClearing', code: '1030', name: 'POS Card Settlement Clearing', type: 'Asset' },
  { key: 'instapayClearing', code: '1040', name: 'InstaPay / Bank Transfer Clearing', type: 'Asset' },
  { key: 'accountsReceivable', code: '1100', name: 'Accounts Receivable (BNPL, Debtors & Corporate)', type: 'Asset' },
  { key: 'unearnedRevenue', code: '2010', name: 'Unearned / Deferred Membership Revenue', type: 'Liability' },
  { key: 'accountsPayable', code: '2020', name: 'Accounts Payable (Vendor Bills)', type: 'Liability' },
  { key: 'vatPayable', code: '2100', name: 'Net VAT Payable (14% Output - Input)', type: 'Liability' },
  { key: 'withholdingTaxPayable', code: '2110', name: 'Withholding Tax Payable', type: 'Liability' },
  { key: 'membershipRevenue', code: '4010', name: 'Gym Membership Revenue', type: 'Revenue' },
  { key: 'ptRevenue', code: '4020', name: 'Personal Training (PT) Revenue', type: 'Revenue' },
  { key: 'sgfRevenue', code: '4030', name: 'SGF / Combat Academy Revenue', type: 'Revenue' },
  { key: 'classesRevenue', code: '4040', name: 'Group Classes & Studio Revenue', type: 'Revenue' },
  { key: 'juiceBarRevenue', code: '4050', name: 'Juice Bar & Ancillary Revenue', type: 'Revenue' },
  { key: 'refundsContra', code: '4900', name: 'Sales Refunds & Credit Notes', type: 'Revenue' },
  { key: 'posFeesExpense', code: '5100', name: 'POS & BNPL Merchant Processing Fees', type: 'Expense' },
  { key: 'payrollExpense', code: '5200', name: 'Staff Payroll, PT Payouts & Commissions', type: 'Expense' },
  { key: 'pettyCashExpense', code: '5300', name: 'Front Desk Petty Cash Expenses', type: 'Expense' },
  { key: 'opexGeneralExpense', code: '5400', name: 'Operating Expenses (OPEX)', type: 'Expense' },
];

export const DEFAULT_ACCOUNTING_CONFIG: AccountingConfig = {
  lockedThroughDate: null,
  enableFullErpMode: false,
  gracePeriodDays: 2,
  graceUnlockOverrides: [],
  defaultVatRate: 14,
  pricesIncludeVat: true,
  posMdrPercent: 2.0,
  bnplFeePercents: {
    ValU: 4.5,
    Sympl: 3.5,
    Souhoola: 4.0,
  },
  chartOfAccounts: DEFAULT_CHART_OF_ACCOUNTS,
};

export interface MonthlyPnLReport {
  month: string;
  paymentCount: number;
  grossCollections: number;
  refundsAndCreditNotes: number;
  netCollections: number;
  revenueByStream: {
    memberships: number;
    personalTraining: number;
    sgf: number;
    classes: number;
    juiceBarAndOther: number;
  };
  collectionsByTender: {
    cash: number;
    card: number;
    instapay: number;
    bankTransfer: number;
    bnpl: number;
    other: number;
  };
  estimatedAndActualMdrFees: number;
  pettyCashTotal: number;
  opexTotal: number;
  opexUnpaidTotal: number;
  opexByCategory: Record<OpexCategory, number>;
  payrollTotal: number;
  totalExpenses: number;
  netOperatingProfit: number;
  netMarginPercent: number;
  cashFlowIn: number;
  cashFlowOut: number;
  cashFlowNet: number;
}

export interface DeferredRevenueRow {
  paymentId: string;
  clientId: string;
  clientName: string;
  packageName: string;
  branch: string;
  paymentDate: string;
  startMonth: string;
  totalMonths: number;
  totalCollected: number;
  monthlyRecognition: number;
  openingDeferred: number;
  newCashThisMonth: number;
  recognizedThisMonth: number;
  closingDeferred: number;
}

export interface DeferredRevenueReport {
  month: string;
  openingDeferred: number;
  newCashCollected: number;
  recognizedThisMonth: number;
  closingDeferred: number;
  rows: DeferredRevenueRow[];
}

export interface EgyptianVatSummary {
  month: string;
  vatRate: number;
  pricesIncludeVat: boolean;
  taxableSalesGross: number;
  taxableSalesNetExVat: number;
  outputVat: number;
  creditNotesGross: number;
  creditNotesVatReduction: number;
  inputVat: number;
  withholdingTaxPayable: number;
  netVatPayable: number;
}

export type AgingBucket = '0-30' | '31-60' | '61-90' | '90+';

export interface ReceivableAgingRow {
  paymentId: string;
  date: string;
  clientId: string;
  clientName: string;
  branch: string;
  type: 'Member Installment' | 'BNPL Settlement' | 'Corporate Deal';
  channelOrCompany: string;
  grossAmount: number;
  feeDeduction: number;
  netReceivable: number;
  daysOutstanding: number;
  bucket: AgingBucket;
  settled: boolean;
}

export interface ReceivableAgingReport {
  asOfDate: string;
  totalOpenReceivables: number;
  totalNetExpected: number;
  byBucket: Record<AgingBucket, number>;
  byType: {
    memberInstallment: number;
    bnpl: number;
    corporate: number;
  };
  rows: ReceivableAgingRow[];
}

export interface JournalEntryLine {
  date: string;
  reference: string;
  accountCode: string;
  accountName: string;
  description: string;
  branch: string;
  debit: number;
  credit: number;
}
