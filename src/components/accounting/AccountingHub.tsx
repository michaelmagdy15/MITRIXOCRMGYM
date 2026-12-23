import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Activity,
  Award,
  Building2,
  Calculator,
  CalendarClock,
  Dumbbell,
  FileCheck2,
  FileText,
  History,
  Landmark,
  Lock,
  Receipt,
  RefreshCw,
  TrendingUp,
  Users,
} from 'lucide-react';
import { collection, getDocs } from 'firebase/firestore';
import { db, getTenantId } from '../../firebase';
import { useAppContext } from '../../context';
import { getPaymentIssueYmd, hasPaymentDiscount } from '../../utils/accountingWorkflow';
import { fetchExpenses } from '../../services/expenseService';
import {
  fetchAccountingConfig,
  fetchBankBatches,
  fetchCreditNotes,
  fetchOperatingExpenses,
  fetchPayrollRuns,
  fetchStaffSalaries,
} from '../../services/accountingService';
import {
  computeBnplAndCorporateAR,
  computeDeferredRevenueSchedule,
  computeEgyptianVatSummary,
  computeMonthlyPnL,
} from '../../utils/accountingEngine';
import {
  AccountingConfig,
  BankDepositBatch,
  CreditNote,
  DEFAULT_ACCOUNTING_CONFIG,
  OperatingExpense,
  PayrollRun,
  StaffSalaryRecord,
} from '../../types/accounting';
import type { Expense } from '../../types/expense';
import { PnLOverviewTab } from './PnLOverviewTab';
import { BankReconciliationTab } from './BankReconciliationTab';
import { OpexExpensesTab } from './OpexExpensesTab';
import { ReceivablesTab } from './ReceivablesTab';
import { DeferredRevenueTab } from './DeferredRevenueTab';
import { VatAndCreditNotesTab } from './VatAndCreditNotesTab';
import { UnifiedPayrollTab } from './UnifiedPayrollTab';
import { PeriodCloseAndExportTab } from './PeriodCloseAndExportTab';
import { ContractConfirmationTab } from './ContractConfirmationTab';
import { SalesCoachProductionTab } from './SalesCoachProductionTab';
import { PtSessionControlTab } from './PtSessionControlTab';
import { ZonesInstructorAuditTab } from './ZonesInstructorAuditTab';

type AccountingTabId =
  | 'confirmations'
  | 'sales_production'
  | 'pt_control'
  | 'zones_audit'
  | 'pnl'
  | 'bank_recon'
  | 'opex'
  | 'receivables'
  | 'deferred'
  | 'vat_credit'
  | 'payroll'
  | 'period_close';

export default function AccountingHub() {
  const {
    currentUser,
    branches,
    payments,
    packages,
    clients,
    users,
    coaches,
    attendances,
    updatePayment,
    fetchHistoricalPayments,
    historicalPaymentsLoaded,
    loadingHistoricalPayments,
    can,
  } = useAppContext();

  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [branch, setBranch] = useState('ALL');
  const [activeSubTab, setActiveSubTab] = useState<AccountingTabId>('confirmations');
  const [loadingData, setLoadingData] = useState(true);

  const [config, setConfig] = useState<AccountingConfig>(DEFAULT_ACCOUNTING_CONFIG);
  const [pettyCash, setPettyCash] = useState<Expense[]>([]);
  const [opexExpenses, setOpexExpenses] = useState<OperatingExpense[]>([]);
  const [bankBatches, setBankBatches] = useState<BankDepositBatch[]>([]);
  const [creditNotes, setCreditNotes] = useState<CreditNote[]>([]);
  const [staffSalaries, setStaffSalaries] = useState<StaffSalaryRecord[]>([]);
  const [payrollRuns, setPayrollRuns] = useState<PayrollRun[]>([]);
  const [classBookings, setClassBookings] = useState<any[]>([]);

  const loadAccountingData = useCallback(async () => {
    setLoadingData(true);
    try {
      const [cfg, pc, opex, batches, cns, salaries, runs, bookingsSnap] = await Promise.all([
        fetchAccountingConfig(true),
        fetchExpenses(),
        fetchOperatingExpenses(),
        fetchBankBatches(),
        fetchCreditNotes(),
        fetchStaffSalaries(),
        fetchPayrollRuns(),
        getDocs(collection(db, 'classBookings')).catch(() => null),
      ]);
      setConfig(cfg);
      setPettyCash(pc);
      setOpexExpenses(opex);
      setBankBatches(batches);
      setCreditNotes(cns);
      setStaffSalaries(salaries);
      setPayrollRuns(runs);
      setClassBookings(
        bookingsSnap ? bookingsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) : []
      );
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    void loadAccountingData();
  }, [loadAccountingData]);

  const currentYm = useMemo(() => new Date().toISOString().slice(0, 7), []);
  const needsHistoricalLoad = !historicalPaymentsLoaded && month < currentYm;

  const pnl = useMemo(
    () =>
      computeMonthlyPnL({
        month,
        branch,
        payments,
        pettyCashExpenses: pettyCash,
        opexExpenses,
        bankBatches,
        creditNotes,
        payrollRuns,
        config,
      }),
    [month, branch, payments, pettyCash, opexExpenses, bankBatches, creditNotes, payrollRuns, config]
  );

  const deferredReport = useMemo(
    () => computeDeferredRevenueSchedule({ month, branch, payments, packages }),
    [month, branch, payments, packages]
  );

  const vatSummary = useMemo(
    () =>
      computeEgyptianVatSummary({
        month,
        branch,
        payments,
        creditNotes,
        opexExpenses,
        defaultVatRate: config.defaultVatRate,
        pricesIncludeVat: config.pricesIncludeVat,
      }),
    [month, branch, payments, creditNotes, opexExpenses, config.defaultVatRate, config.pricesIncludeVat]
  );

  const arReport = useMemo(
    () => computeBnplAndCorporateAR({ payments, bankBatches, config, branch }),
    [payments, bankBatches, config, branch]
  );

  const isFullErpMode = Boolean(config.enableFullErpMode);

  const monthContractStats = useMemo(() => {
    let confirmed = 0;
    let pending = 0;
    let gmWait = 0;
    for (const p of payments) {
      if ((p as any).deleted_at || p.status === 'failed' || p.status === 'refunded') continue;
      if (branch !== 'ALL' && p.branch && p.branch !== branch) continue;
      if (!getPaymentIssueYmd(p).startsWith(month)) continue;
      if (p.accountingConfirmed) confirmed += 1;
      else pending += 1;
      if (hasPaymentDiscount(p) && p.discountApprovalStatus === 'pending_gm') gmWait += 1;
    }
    return { confirmed, pending, gmWait };
  }, [payments, branch, month]);

  const tabs: Array<{ id: AccountingTabId; label: string; icon: React.ElementType; visible: boolean }> = [
    {
      id: 'confirmations',
      label: 'Contract Confirmations',
      icon: FileCheck2,
      visible: can('finance.view_hub') || can('finance.bank_reconciliation') || can('payments.reconcile') || can('payments.view'),
    },
    {
      id: 'sales_production',
      label: 'Sales & Coach Reports',
      icon: Award,
      visible: can('finance.view_hub') || can('reports.view') || can('reports.export_excel') || can('payments.view'),
    },
    {
      id: 'pt_control',
      label: 'PT Session Control',
      icon: Activity,
      visible: can('finance.view_hub') || can('coaches.view_payouts') || can('members.view') || can('payments.view'),
    },
    {
      id: 'zones_audit',
      label: 'Zones & Instructors',
      icon: Dumbbell,
      visible: can('finance.view_hub') || can('coaches.view_payouts') || can('bookings.view') || can('payments.view'),
    },
    { id: 'bank_recon', label: 'Bank, POS & Shift Recon', icon: Landmark, visible: can('finance.bank_reconciliation') || can('payments.reconcile') || can('operations.shift_handover') },
    { id: 'receivables', label: 'Debtors, BNPL & AR', icon: Building2, visible: can('finance.manage_ar_bnpl') || can('payments.view_debtors') },
    {
      id: 'period_close',
      label: isFullErpMode ? 'Period Close & ERP Export' : 'Period Lock & Grace',
      icon: Lock,
      visible: can('finance.export_journals') || can('finance.lock_period') || can('finance.view_hub'),
    },
    { id: 'pnl', label: 'Monthly P&L', icon: TrendingUp, visible: isFullErpMode && (can('finance.view_pnl') || can('finance.view_hub')) },
    { id: 'opex', label: 'OPEX & Petty Cash', icon: Receipt, visible: isFullErpMode && (can('finance.manage_expenses') || can('operations.petty_cash')) },
    { id: 'deferred', label: 'Deferred Revenue', icon: CalendarClock, visible: isFullErpMode && (can('finance.view_deferred_revenue') || can('finance.view_hub')) },
    { id: 'vat_credit', label: '14% VAT & Credit Notes', icon: FileText, visible: isFullErpMode && (can('finance.manage_vat_credit_notes') || can('payments.refund')) },
    { id: 'payroll', label: 'Payroll & Commissions', icon: Users, visible: isFullErpMode && (can('finance.view_payroll') || can('coaches.view_payouts')) },
  ];

  const visibleTabs = tabs.filter((t) => t.visible);
  const effectiveTab = visibleTabs.some((t) => t.id === activeSubTab) ? activeSubTab : visibleTabs[0]?.id || 'confirmations';

  if (!currentUser) return null;

  const canExport = can('reports.export_excel') || can('reports.export_csv') || can('finance.export_journals');
  const canApproveRefund =
    can('payments.refund') ||
    ['super_admin', 'crm_admin', 'admin', 'manager'].includes(currentUser.role);
  const canLockPeriod =
    can('finance.lock_period') ||
    ['super_admin', 'crm_admin', 'admin', 'manager'].includes(currentUser.role);

  return (
    <div className="space-y-4">
      {/* Header & Controls */}
      <div className={getTenantId().toLowerCase().includes('inzan') ? 'rounded-2xl border border-border/80 bg-card p-5 sm:p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-4' : 'flex flex-col md:flex-row md:items-center md:justify-between gap-3'}>
        <div className="space-y-1">
          {getTenantId().toLowerCase().includes('inzan') && (
            <p className="inzan-eyebrow text-muted-foreground">[ INZAN ATHLETICS · ACCOUNTING ]</p>
          )}
          <h1 className={getTenantId().toLowerCase().includes('inzan') ? 'inzan-display text-xl sm:text-2xl flex flex-wrap items-center gap-2.5' : 'text-2xl font-black tracking-tight flex items-center gap-2'}>
            {!getTenantId().toLowerCase().includes('inzan') && <Calculator className="h-6 w-6 text-primary" />}
            Accounting &amp; Finance
            {config.lockedThroughDate && (
              <Badge variant="destructive" className="text-[10px] font-mono">
                <Lock className="h-3 w-3 mr-1" /> Locked &le; {config.lockedThroughDate}
              </Badge>
            )}
          </h1>
          <p className="text-xs text-muted-foreground">
            {isFullErpMode
              ? 'Contract Confirmations, Sales/Coach Reports, PT Control, Zones, P&L, Bank Recon, OPEX, Deferred Revenue, 14% VAT & Payroll'
              : 'Daily Contract Confirmations, Issue-Date Income, Sales/Coach Excel Exports, PT Session Control, External Zones & Grace Lock'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="h-9 w-36 text-xs font-mono"
          />
          <select
            value={branch}
            onChange={(e) => setBranch(e.target.value)}
            className="h-9 rounded-md border bg-background px-2.5 text-xs font-medium"
          >
            <option value="ALL">All Branches</option>
            {branches.map((b) => (
              <option key={b} value={b}>{b}</option>
            ))}
          </select>
          <Button type="button" variant="outline" size="sm" onClick={() => loadAccountingData()} disabled={loadingData} className="h-9">
            <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${loadingData ? 'animate-spin' : ''}`} /> Refresh
          </Button>
          {!historicalPaymentsLoaded && (
            <Button
              type="button"
              variant={needsHistoricalLoad ? 'default' : 'outline'}
              size="sm"
              onClick={() => fetchHistoricalPayments()}
              disabled={loadingHistoricalPayments}
              className="h-9"
            >
              <History className="h-3.5 w-3.5 mr-1.5" />
              {loadingHistoricalPayments ? 'Loading History...' : 'Load Older History'}
            </Button>
          )}
        </div>
      </div>

      {/* Top KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card>
          <CardContent className="p-3.5">
            <div className="text-[11px] font-semibold text-muted-foreground">Net Collections ({month})</div>
            <div className="text-lg font-black font-mono text-emerald-600 dark:text-emerald-400">
              {Math.round(pnl.netCollections).toLocaleString()} LE
            </div>
            <div className="text-[10px] text-muted-foreground">
              Gross {Math.round(pnl.grossCollections).toLocaleString()} · Refunds -{Math.round(pnl.refundsAndCreditNotes).toLocaleString()}
            </div>
          </CardContent>
        </Card>
        {isFullErpMode ? (
          <>
            <Card>
              <CardContent className="p-3.5">
                <div className="text-[11px] font-semibold text-muted-foreground">Total Expenses ({month})</div>
                <div className="text-lg font-black font-mono text-rose-600 dark:text-rose-400">
                  {Math.round(pnl.totalExpenses).toLocaleString()} LE
                </div>
                <div className="text-[10px] text-muted-foreground">
                  OPEX {Math.round(pnl.opexTotal).toLocaleString()} · Payroll {Math.round(pnl.payrollTotal).toLocaleString()}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-3.5">
                <div className="text-[11px] font-semibold text-muted-foreground">Net Operating Profit</div>
                <div className={`text-lg font-black font-mono ${pnl.netOperatingProfit >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                  {Math.round(pnl.netOperatingProfit).toLocaleString()} LE
                </div>
                <div className="text-[10px] text-muted-foreground">Net Margin {pnl.netMarginPercent.toFixed(1)}%</div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-3.5">
                <div className="text-[11px] font-semibold text-muted-foreground">Open AR &amp; Unpaid AP</div>
                <div className="text-lg font-black font-mono">{Math.round(arReport.totalOpenReceivables).toLocaleString()} LE</div>
                <div className="text-[10px] text-muted-foreground">Unpaid Vendor Bills: {Math.round(pnl.opexUnpaidTotal).toLocaleString()} LE</div>
              </CardContent>
            </Card>
          </>
        ) : (
          <>
            <Card>
              <CardContent className="p-3.5">
                <div className="text-[11px] font-semibold text-muted-foreground">Contract Confirmation ({month})</div>
                <div className="text-lg font-black font-mono text-amber-500">
                  {monthContractStats.pending} Pending · {monthContractStats.confirmed} Confirmed
                </div>
                <div className="text-[10px] text-muted-foreground">
                  {monthContractStats.gmWait} waiting GM discount sign-off
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-3.5">
                <div className="text-[11px] font-semibold text-muted-foreground">Open AR &amp; BNPL</div>
                <div className="text-lg font-black font-mono">{Math.round(arReport.totalOpenReceivables).toLocaleString()} LE</div>
                <div className="text-[10px] text-muted-foreground">Installments &amp; corporate balances</div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-3.5">
                <div className="text-[11px] font-semibold text-muted-foreground">Month-End Grace Window</div>
                <div className="text-lg font-black font-mono">{config.gracePeriodDays ?? 2} Days</div>
                <div className="text-[10px] text-muted-foreground">
                  {config.lockedThroughDate ? `Locked <= ${config.lockedThroughDate}` : 'Auto cutoff after grace'}
                </div>
              </CardContent>
            </Card>
          </>
        )}
      </div>

      {/* Scrollable Tab Bar */}
      <div className="flex flex-wrap gap-1.5 p-1.5 rounded-2xl border bg-muted/35">
        {visibleTabs.map((tab) => {
          const Icon = tab.icon;
          const active = effectiveTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveSubTab(tab.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
                active
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground hover:bg-background/70'
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Active Sub-Tab Body */}
      {effectiveTab === 'confirmations' && (
        <ContractConfirmationTab
          payments={payments}
          packages={packages}
          clients={clients}
          users={users}
          currentUser={currentUser}
          branch={branch}
          month={month}
          onUpdatePayment={updatePayment}
        />
      )}
      {effectiveTab === 'sales_production' && (
        <SalesCoachProductionTab
          payments={payments}
          users={users}
          coaches={coaches}
          packages={packages}
          branch={branch}
          month={month}
        />
      )}
      {effectiveTab === 'pt_control' && (
        <PtSessionControlTab
          clients={clients}
          packages={packages}
          coaches={coaches}
        />
      )}
      {effectiveTab === 'zones_audit' && (
        <ZonesInstructorAuditTab
          classBookings={classBookings}
          attendances={attendances}
          clients={clients}
          coaches={coaches}
          month={month}
        />
      )}
      {effectiveTab === 'pnl' && (
        <PnLOverviewTab month={month} branch={branch} pnl={pnl} canExport={canExport} />
      )}
      {effectiveTab === 'bank_recon' && (
        <BankReconciliationTab
          month={month}
          branch={branch}
          branches={branches}
          currentUser={currentUser}
          payments={payments}
          bankBatches={bankBatches}
          onRefresh={loadAccountingData}
          onUpdatePayment={updatePayment}
        />
      )}
      {effectiveTab === 'opex' && (
        <OpexExpensesTab
          month={month}
          branch={branch}
          branches={branches}
          currentUser={currentUser}
          opexExpenses={opexExpenses}
          onRefresh={loadAccountingData}
          canExport={canExport}
        />
      )}
      {effectiveTab === 'receivables' && (
        <ReceivablesTab
          currentUser={currentUser}
          arReport={arReport}
          bankBatches={bankBatches}
          onUpdatePayment={updatePayment}
          onRefresh={loadAccountingData}
        />
      )}
      {effectiveTab === 'deferred' && (
        <DeferredRevenueTab report={deferredReport} canExport={canExport} />
      )}
      {effectiveTab === 'vat_credit' && (
        <VatAndCreditNotesTab
          month={month}
          branch={branch}
          currentUser={currentUser}
          payments={payments}
          creditNotes={creditNotes}
          vatSummary={vatSummary}
          canApproveRefund={canApproveRefund}
          onRefresh={loadAccountingData}
        />
      )}
      {effectiveTab === 'payroll' && (
        <UnifiedPayrollTab
          month={month}
          branch={branch}
          staffSalaries={staffSalaries}
          payrollRuns={payrollRuns}
          canApprovePayroll={canApproveRefund}
          onRefresh={loadAccountingData}
        />
      )}
      {effectiveTab === 'period_close' && (
        <PeriodCloseAndExportTab
          month={month}
          branch={branch}
          currentUser={currentUser}
          users={users}
          config={config}
          pnl={pnl}
          vatSummary={vatSummary}
          opexExpenses={opexExpenses}
          creditNotes={creditNotes}
          canLockPeriod={canLockPeriod}
          canExportJournals={canExport}
          onConfigUpdated={setConfig}
        />
      )}
    </div>
  );
}
