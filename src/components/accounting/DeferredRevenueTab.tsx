import React, { useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { CalendarClock, Download, FileSpreadsheet, Search } from 'lucide-react';
import type { DeferredRevenueReport } from '../../types/accounting';
import { downloadCSV } from '../../utils/download';

interface DeferredRevenueTabProps {
  report: DeferredRevenueReport;
  canExport: boolean;
}

const fmt = (n: number) => `${Math.round(Number(n) || 0).toLocaleString()} LE`;

export function DeferredRevenueTab({ report, canExport }: DeferredRevenueTabProps) {
  const [search, setSearch] = useState('');

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return report.rows;
    return report.rows.filter(
      (r) =>
        r.clientName.toLowerCase().includes(q) ||
        r.packageName.toLowerCase().includes(q) ||
        r.paymentDate.includes(q)
    );
  }, [report.rows, search]);

  const handleExportCsv = () => {
    const header = [
      'Payment Date',
      'Start Month',
      'Member',
      'Package',
      'Months',
      'Total Collected (LE)',
      'Opening Deferred',
      'New Cash',
      'Recognized This Month',
      'Closing Deferred',
    ];
    const rows = filteredRows.map((r) => [
      r.paymentDate,
      r.startMonth,
      r.clientName,
      r.packageName,
      String(r.totalMonths),
      r.totalCollected.toFixed(2),
      r.openingDeferred.toFixed(2),
      r.newCashThisMonth.toFixed(2),
      r.recognizedThisMonth.toFixed(2),
      r.closingDeferred.toFixed(2),
    ]);
    const csv = `\uFEFF${[header, ...rows].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n')}`;
    downloadCSV(csv, `deferred_revenue_${report.month}.csv`);
  };

  const handleExportXlsx = async () => {
    const XLSX = await import('xlsx');
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(
      filteredRows.map((r) => ({
        Payment_Date: r.paymentDate,
        Start_Month: r.startMonth,
        Member: r.clientName,
        Package: r.packageName,
        Branch: r.branch,
        Months: r.totalMonths,
        Total_Collected_LE: r.totalCollected,
        Opening_Deferred_LE: r.openingDeferred,
        New_Cash_LE: r.newCashThisMonth,
        Recognized_This_Month_LE: r.recognizedThisMonth,
        Closing_Deferred_LE: r.closingDeferred,
      }))
    );
    XLSX.utils.book_append_sheet(wb, ws, 'Deferred Revenue');
    XLSX.writeFile(wb, `INZAN_Deferred_Revenue_${report.month}.xlsx`);
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card>
          <CardContent className="p-3">
            <div className="text-[11px] text-muted-foreground">Opening Deferred Liability</div>
            <div className="text-base font-black font-mono">{fmt(report.openingDeferred)}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3">
            <div className="text-[11px] text-muted-foreground">New Cash Collected ({report.month})</div>
            <div className="text-base font-black font-mono text-sky-600 dark:text-sky-400">{fmt(report.newCashCollected)}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3">
            <div className="text-[11px] text-muted-foreground">Recognized Revenue ({report.month})</div>
            <div className="text-base font-black font-mono text-emerald-600 dark:text-emerald-400">{fmt(report.recognizedThisMonth)}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3">
            <div className="text-[11px] text-muted-foreground">Closing Unearned Liability</div>
            <div className="text-base font-black font-mono text-amber-600 dark:text-amber-400">{fmt(report.closingDeferred)}</div>
          </CardContent>
        </Card>
      </div>

      <Card className="border-border/70">
        <CardHeader className="pb-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-sm font-bold flex items-center gap-2">
                <CalendarClock className="h-4 w-4 text-primary" /> Multi-Month Accrual &amp; Unearned Revenue Schedule
              </CardTitle>
              <CardDescription className="text-xs">
                Straight-line monthly revenue recognition across 2, 3, 6, and 12-month contracts
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-52">
                <Search className="h-3.5 w-3.5 absolute left-2.5 top-2.5 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter member or package..."
                  className="h-8 pl-8 text-xs"
                />
              </div>
              {canExport && (
                <>
                  <Button type="button" variant="outline" size="sm" onClick={handleExportCsv}>
                    <Download className="h-3.5 w-3.5 mr-1" /> CSV
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={handleExportXlsx}>
                    <FileSpreadsheet className="h-3.5 w-3.5 mr-1" /> Excel
                  </Button>
                </>
              )}
            </div>
          </div>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Member</TableHead>
                <TableHead>Package</TableHead>
                <TableHead className="text-right">Term</TableHead>
                <TableHead className="text-right">Collected</TableHead>
                <TableHead className="text-right">Opening</TableHead>
                <TableHead className="text-right">Recognized</TableHead>
                <TableHead className="text-right">Closing Deferred</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredRows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="text-center text-xs text-muted-foreground py-6">
                    No active or deferred membership schedules for {report.month}. (Load historical payments above to include prior months&apos; annual packages.)
                  </TableCell>
                </TableRow>
              ) : (
                filteredRows.slice(0, 150).map((r) => (
                  <TableRow key={r.paymentId}>
                    <TableCell className="text-xs font-mono">{r.paymentDate}</TableCell>
                    <TableCell className="text-xs font-medium">{r.clientName}</TableCell>
                    <TableCell className="text-xs">{r.packageName}</TableCell>
                    <TableCell className="text-xs text-right">
                      <Badge variant="outline" className="text-[10px]">{r.totalMonths} mo</Badge>
                    </TableCell>
                    <TableCell className="text-xs font-mono text-right">{fmt(r.totalCollected)}</TableCell>
                    <TableCell className="text-xs font-mono text-right">{fmt(r.openingDeferred)}</TableCell>
                    <TableCell className="text-xs font-mono font-bold text-right text-emerald-600 dark:text-emerald-400">
                      {fmt(r.recognizedThisMonth)}
                    </TableCell>
                    <TableCell className="text-xs font-mono font-bold text-right text-amber-600 dark:text-amber-400">
                      {fmt(r.closingDeferred)}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
