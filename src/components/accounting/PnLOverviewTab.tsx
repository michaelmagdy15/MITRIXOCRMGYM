import React from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Download, FileSpreadsheet, TrendingDown, TrendingUp, Wallet } from 'lucide-react';
import type { MonthlyPnLReport, OpexCategory } from '../../types/accounting';
import { OPEX_CATEGORIES } from '../../types/accounting';
import { downloadCSV } from '../../utils/download';

interface PnLOverviewTabProps {
  month: string;
  branch: string;
  pnl: MonthlyPnLReport;
  canExport: boolean;
}

const fmt = (n: number) => `${Math.round(Number(n) || 0).toLocaleString()} LE`;

export function PnLOverviewTab({ month, branch, pnl, canExport }: PnLOverviewTabProps) {
  const handleExportCsv = () => {
    const lines = [
      ['Section', 'Line Item', 'Amount (LE)'],
      ['Revenue', 'Memberships', pnl.revenueByStream.memberships.toFixed(2)],
      ['Revenue', 'Personal Training (PT)', pnl.revenueByStream.personalTraining.toFixed(2)],
      ['Revenue', 'SGF / Combat Academy', pnl.revenueByStream.sgf.toFixed(2)],
      ['Revenue', 'Group Classes', pnl.revenueByStream.classes.toFixed(2)],
      ['Revenue', 'Juice Bar & Other', pnl.revenueByStream.juiceBarAndOther.toFixed(2)],
      ['Revenue', 'Gross Collections', pnl.grossCollections.toFixed(2)],
      ['Revenue', 'Less: Refunds & Credit Notes', (-pnl.refundsAndCreditNotes).toFixed(2)],
      ['Revenue', 'Net Revenue / Collections', pnl.netCollections.toFixed(2)],
      ['Expenses', 'POS & BNPL MDR Fees', pnl.estimatedAndActualMdrFees.toFixed(2)],
      ['Expenses', 'Front-Desk Petty Cash', pnl.pettyCashTotal.toFixed(2)],
      ...OPEX_CATEGORIES.filter((c) => pnl.opexByCategory[c] > 0).map((c) => [
        'Expenses',
        `OPEX - ${c}`,
        pnl.opexByCategory[c].toFixed(2),
      ]),
      ['Expenses', 'Total Operating Expenses (OPEX)', pnl.opexTotal.toFixed(2)],
      ['Expenses', 'Staff Payroll, PT Payouts & Commissions', pnl.payrollTotal.toFixed(2)],
      ['Expenses', 'Total Expenses', pnl.totalExpenses.toFixed(2)],
      ['Summary', 'Net Operating Profit / EBITDA', pnl.netOperatingProfit.toFixed(2)],
      ['Summary', 'Net Margin %', `${pnl.netMarginPercent.toFixed(2)}%`],
      ['Cash Flow', 'Cash Flow In', pnl.cashFlowIn.toFixed(2)],
      ['Cash Flow', 'Cash Flow Out (Paid)', pnl.cashFlowOut.toFixed(2)],
      ['Cash Flow', 'Net Cash Flow', pnl.cashFlowNet.toFixed(2)],
    ];
    const csv = `\uFEFF${lines.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n')}`;
    downloadCSV(csv, `pnl_${month}_${branch}.csv`);
  };

  const handleExportXlsx = async () => {
    const XLSX = await import('xlsx');
    const summaryRows = [
      { Category: 'Revenue', Item: 'Memberships', Amount_LE: pnl.revenueByStream.memberships },
      { Category: 'Revenue', Item: 'Personal Training', Amount_LE: pnl.revenueByStream.personalTraining },
      { Category: 'Revenue', Item: 'SGF / Combat Academy', Amount_LE: pnl.revenueByStream.sgf },
      { Category: 'Revenue', Item: 'Classes', Amount_LE: pnl.revenueByStream.classes },
      { Category: 'Revenue', Item: 'Juice Bar & Other', Amount_LE: pnl.revenueByStream.juiceBarAndOther },
      { Category: 'Revenue', Item: 'Less Refunds & Credit Notes', Amount_LE: -pnl.refundsAndCreditNotes },
      { Category: 'Total', Item: 'Net Collections', Amount_LE: pnl.netCollections },
      { Category: 'Expense', Item: 'POS / BNPL MDR Fees', Amount_LE: pnl.estimatedAndActualMdrFees },
      { Category: 'Expense', Item: 'Petty Cash', Amount_LE: pnl.pettyCashTotal },
      { Category: 'Expense', Item: 'OPEX Bills', Amount_LE: pnl.opexTotal },
      { Category: 'Expense', Item: 'Payroll & Commissions', Amount_LE: pnl.payrollTotal },
      { Category: 'Profit', Item: 'Net Operating Profit', Amount_LE: pnl.netOperatingProfit },
    ];
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(summaryRows);
    XLSX.utils.book_append_sheet(wb, ws, 'Monthly P&L');
    XLSX.writeFile(wb, `INZAN_PnL_${month}_${branch}.xlsx`);
  };

  const activeOpexCats = OPEX_CATEGORIES.filter((cat: OpexCategory) => (pnl.opexByCategory[cat] || 0) > 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-bold">Monthly Income Statement (P&amp;L) — {month}</h3>
          <p className="text-xs text-muted-foreground">
            {pnl.paymentCount} collected payments · Unpaid vendor AP excluded from cash out: {fmt(pnl.opexUnpaidTotal)}
          </p>
        </div>
        {canExport && (
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={handleExportCsv}>
              <Download className="h-3.5 w-3.5 mr-1.5" /> CSV
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={handleExportXlsx}>
              <FileSpreadsheet className="h-3.5 w-3.5 mr-1.5" /> Excel (.xlsx)
            </Button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="border-border/70">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-bold flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-emerald-500" /> Revenue &amp; Tender Mix
            </CardTitle>
            <CardDescription className="text-xs">Breakdown by service line and payment channel</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="space-y-1.5">
              {[
                ['Memberships', pnl.revenueByStream.memberships],
                ['Personal Training (PT)', pnl.revenueByStream.personalTraining],
                ['SGF / Combat Academy', pnl.revenueByStream.sgf],
                ['Group Classes', pnl.revenueByStream.classes],
                ['Juice Bar & Ancillary', pnl.revenueByStream.juiceBarAndOther],
              ].map(([label, val]) => {
                const n = Number(val) || 0;
                const pct = pnl.grossCollections > 0 ? Math.min(100, Math.round((n / pnl.grossCollections) * 100)) : 0;
                return (
                  <div key={String(label)} className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-muted-foreground">{label}</span>
                      <span className="font-mono font-semibold">{fmt(n)} ({pct}%)</span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                      <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="pt-2 border-t space-y-1 text-xs">
              <div className="flex justify-between">
                <span>Gross Collections</span>
                <span className="font-mono font-bold">{fmt(pnl.grossCollections)}</span>
              </div>
              <div className="flex justify-between text-rose-600 dark:text-rose-400">
                <span>Less: Refunds &amp; Credit Notes</span>
                <span className="font-mono font-bold">-{fmt(pnl.refundsAndCreditNotes)}</span>
              </div>
              <div className="flex justify-between pt-1 border-t font-bold text-sm">
                <span>Net Revenue</span>
                <span className="font-mono text-emerald-600 dark:text-emerald-400">{fmt(pnl.netCollections)}</span>
              </div>
            </div>

            <div className="pt-2 border-t">
              <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground mb-1.5">Tender Mix</p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                {[
                  ['Cash', pnl.collectionsByTender.cash],
                  ['Visa / Card', pnl.collectionsByTender.card],
                  ['InstaPay', pnl.collectionsByTender.instapay],
                  ['Bank Transfer', pnl.collectionsByTender.bankTransfer],
                  ['BNPL', pnl.collectionsByTender.bnpl],
                  ['Other / Wallet', pnl.collectionsByTender.other],
                ].map(([label, val]) => (
                  <div key={String(label)} className="p-2 rounded-lg border bg-muted/25">
                    <div className="text-[10px] text-muted-foreground">{label}</div>
                    <div className="font-mono font-bold">{fmt(Number(val))}</div>
                  </div>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-border/70">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-bold flex items-center gap-2">
              <TrendingDown className="h-4 w-4 text-rose-500" /> Operating Costs &amp; Net Profit
            </CardTitle>
            <CardDescription className="text-xs">Expenses, cash flow, and EBITDA bottom line</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="space-y-1.5 text-xs">
              <div className="flex justify-between">
                <span className="text-muted-foreground">POS &amp; BNPL Merchant Fees</span>
                <span className="font-mono font-semibold">{fmt(pnl.estimatedAndActualMdrFees)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Front-Desk Petty Cash</span>
                <span className="font-mono font-semibold">{fmt(pnl.pettyCashTotal)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Payroll, PT Payouts &amp; Commissions</span>
                <span className="font-mono font-semibold">{fmt(pnl.payrollTotal)}</span>
              </div>
              <div className="flex justify-between font-semibold">
                <span>Operating Expenses (OPEX)</span>
                <span className="font-mono">{fmt(pnl.opexTotal)}</span>
              </div>
              {activeOpexCats.length > 0 && (
                <div className="pl-3 space-y-1 border-l-2 border-muted">
                  {activeOpexCats.map((cat) => (
                    <div key={cat} className="flex justify-between text-[11px] text-muted-foreground">
                      <span>{cat}</span>
                      <span className="font-mono">{fmt(pnl.opexByCategory[cat])}</span>
                    </div>
                  ))}
                </div>
              )}
              <div className="flex justify-between pt-2 border-t font-bold">
                <span>Total Expenses</span>
                <span className="font-mono text-rose-600 dark:text-rose-400">{fmt(pnl.totalExpenses)}</span>
              </div>
            </div>

            <div className="p-3 rounded-xl border bg-muted/30 flex items-center justify-between">
              <div>
                <div className="text-xs font-bold uppercase text-muted-foreground">Net Operating Profit</div>
                <Badge variant={pnl.netOperatingProfit >= 0 ? 'default' : 'destructive'} className="mt-1">
                  Margin {pnl.netMarginPercent.toFixed(1)}%
                </Badge>
              </div>
              <div
                className={`text-xl font-black font-mono ${
                  pnl.netOperatingProfit >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {fmt(pnl.netOperatingProfit)}
              </div>
            </div>

            <div className="p-3 rounded-xl border bg-background space-y-1.5 text-xs">
              <div className="font-bold flex items-center gap-1.5">
                <Wallet className="h-3.5 w-3.5 text-primary" /> Cash-Flow Summary (Paid Outflows)
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Cash &amp; Bank Inflows (Excl. BNPL Receivable)</span>
                <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">+{fmt(pnl.cashFlowIn)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Cash Outflows (Paid OPEX + Payroll + Petty Cash + Refunds)</span>
                <span className="font-mono font-semibold text-rose-600 dark:text-rose-400">-{fmt(pnl.cashFlowOut)}</span>
              </div>
              <div className="flex justify-between pt-1 border-t font-bold">
                <span>Net Cash Flow</span>
                <span className="font-mono">{fmt(pnl.cashFlowNet)}</span>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
