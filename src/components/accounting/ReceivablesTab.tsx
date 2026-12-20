import React, { Suspense, useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Building2, CheckCircle2, Download, Users } from 'lucide-react';
import { toast } from 'sonner';
import type { Payment, User } from '../../types';
import type { BankDepositBatch, ReceivableAgingReport } from '../../types/accounting';
import { createBankBatch } from '../../services/accountingService';
import { downloadCSV } from '../../utils/download';

const LazyDebtors = React.lazy(() => import('../../Debtors'));

interface ReceivablesTabProps {
  currentUser: User;
  arReport: ReceivableAgingReport;
  bankBatches: BankDepositBatch[];
  onUpdatePayment: (id: string, updates: Partial<Payment>) => Promise<void>;
  onRefresh: () => Promise<void>;
}

export function ReceivablesTab({
  currentUser,
  arReport,
  onUpdatePayment,
  onRefresh,
}: ReceivablesTabProps) {
  const [subMode, setSubMode] = useState<'bnpl' | 'debtors'>('bnpl');
  const [settlingId, setSettlingId] = useState<string | null>(null);

  const openRows = useMemo(() => arReport.rows.slice(0, 120), [arReport.rows]);

  const handleExportCsv = () => {
    const header = ['Date', 'Type', 'Channel / Package', 'Member', 'Branch', 'Days', 'Bucket', 'Gross (LE)', 'Fee (LE)', 'Net Expected (LE)', 'Settled'];
    const rows = arReport.rows.map((r) => [
      r.date,
      r.type,
      r.channelOrCompany,
      r.clientName,
      r.branch,
      String(r.daysOutstanding),
      r.bucket,
      r.grossAmount.toFixed(2),
      r.feeDeduction.toFixed(2),
      r.netReceivable.toFixed(2),
      r.settled ? 'Yes' : 'Open',
    ]);
    const csv = `\uFEFF${[header, ...rows].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n')}`;
    downloadCSV(csv, `ar_aging_${arReport.asOfDate}.csv`);
  };

  const handleSettleBnpl = async (row: ReceivableAgingReport['rows'][number]) => {
    setSettlingId(row.paymentId);
    try {
      const batch = await createBankBatch({
        date: new Date().toISOString().slice(0, 10),
        batchType: 'BNPL Settlement',
        branch: row.branch,
        bankAccountName: `${row.channelOrCompany} Settlement`,
        slipOrTerminalRef: `BNPL-${row.paymentId.slice(0, 8)}`,
        grossAmount: row.grossAmount,
        mdrFeeAmount: row.feeDeduction,
        netBankAmount: row.netReceivable,
        expectedSystemAmount: row.grossAmount,
        varianceAmount: 0,
        status: 'Matched',
        linkedPaymentIds: [row.paymentId],
        notes: `Settled ${row.channelOrCompany} receivable for ${row.clientName}`,
        reconciledBy: currentUser.id,
        reconciledByName: currentUser.name || currentUser.email,
      });
      await onUpdatePayment(row.paymentId, {
        reconciled: true,
        reconciledAt: new Date().toISOString(),
        reconciledBy: currentUser.name || currentUser.email,
        bankBatchId: batch.id,
        settlementFee: row.feeDeduction,
      });
      toast.success(`Settled ${row.channelOrCompany} receivable`);
      await onRefresh();
    } catch (err: any) {
      toast.error(err?.message || 'Settlement failed');
    } finally {
      setSettlingId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant={subMode === 'bnpl' ? 'default' : 'outline'}
            size="sm"
            onClick={() => setSubMode('bnpl')}
          >
            <Building2 className="h-3.5 w-3.5 mr-1.5" /> BNPL &amp; Corporate AR Aging
          </Button>
          <Button
            type="button"
            variant={subMode === 'debtors' ? 'default' : 'outline'}
            size="sm"
            onClick={() => setSubMode('debtors')}
          >
            <Users className="h-3.5 w-3.5 mr-1.5" /> Member Debtors &amp; 14% VAT Calc
          </Button>
        </div>
        {subMode === 'bnpl' && (
          <Button type="button" variant="outline" size="sm" onClick={handleExportCsv}>
            <Download className="h-3.5 w-3.5 mr-1.5" /> Export Aging CSV
          </Button>
        )}
      </div>

      {subMode === 'debtors' ? (
        <Suspense fallback={<div className="py-8 text-center text-xs text-muted-foreground">Loading Debtors workspace...</div>}>
          <LazyDebtors />
        </Suspense>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <Card>
              <CardContent className="p-3">
                <div className="text-[11px] text-muted-foreground">Open AR Gross / Net</div>
                <div className="font-mono font-bold text-sm">
                  {Math.round(arReport.totalOpenReceivables).toLocaleString()} LE
                </div>
                <div className="text-[10px] text-emerald-600 font-mono">
                  Net: {Math.round(arReport.totalNetExpected).toLocaleString()} LE
                </div>
              </CardContent>
            </Card>
            {(['0-30', '31-60', '61-90', '90+'] as const).map((b) => (
              <Card key={b}>
                <CardContent className="p-3">
                  <div className="text-[11px] text-muted-foreground">{b} Days</div>
                  <div className={`font-mono font-bold text-sm ${b === '90+' && arReport.byBucket[b] > 0 ? 'text-rose-600' : ''}`}>
                    {Math.round(arReport.byBucket[b]).toLocaleString()} LE
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>

          <Card className="border-border/70">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-bold">Receivables Aging Detail (Member Installments, BNPL, Corporate)</CardTitle>
              <CardDescription className="text-xs">
                BNPL fee deductions reflect configured ValU / Sympl / Souhoola merchant rates
              </CardDescription>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Member</TableHead>
                    <TableHead>Type / Channel</TableHead>
                    <TableHead>Bucket</TableHead>
                    <TableHead className="text-right">Gross Due</TableHead>
                    <TableHead className="text-right">Fee</TableHead>
                    <TableHead className="text-right">Net Expected</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {openRows.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={9} className="text-center text-xs text-muted-foreground py-6">
                        No open member installments, BNPL settlements, or corporate receivables found.
                      </TableCell>
                    </TableRow>
                  ) : (
                    openRows.map((r, idx) => (
                      <TableRow key={`${r.paymentId}_${r.type}_${idx}`}>
                        <TableCell className="text-xs font-mono">{r.date}</TableCell>
                        <TableCell className="text-xs font-medium">{r.clientName}</TableCell>
                        <TableCell className="text-xs">
                          <div>{r.type}</div>
                          <div className="text-[10px] text-muted-foreground">{r.channelOrCompany}</div>
                        </TableCell>
                        <TableCell>
                          <Badge variant={r.bucket === '90+' ? 'destructive' : 'outline'} className="text-[10px]">
                            {r.bucket}d ({r.daysOutstanding}d)
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs font-mono text-right">{r.grossAmount.toLocaleString()}</TableCell>
                        <TableCell className="text-xs font-mono text-right text-rose-600">{r.feeDeduction.toLocaleString()}</TableCell>
                        <TableCell className="text-xs font-mono font-bold text-right">{r.netReceivable.toLocaleString()} LE</TableCell>
                        <TableCell>
                          <Badge variant={r.settled ? 'default' : 'secondary'} className="text-[10px]">
                            {r.settled ? 'Settled' : 'Open'}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          {r.type === 'BNPL Settlement' && !r.settled ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={settlingId === r.paymentId}
                              className="h-7 text-[11px]"
                              onClick={() => handleSettleBnpl(r)}
                            >
                              <CheckCircle2 className="h-3 w-3 mr-1" /> Mark Settled
                            </Button>
                          ) : (
                            <span className="text-[11px] text-muted-foreground">—</span>
                          )}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
