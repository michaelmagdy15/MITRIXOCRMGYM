import React, { useMemo, useState } from 'react';
import {
  Calendar,
  Download,
  FileSpreadsheet,
  Search,
  Users,
  PieChart,
  CheckCircle2,
  UserCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { Client, Payment, User } from '../../types';
import { isAssignableSalesUser } from '../../constants';
import { downloadFile } from '../../utils/download';
import { cairoCurrentMonthKey, cairoDayKey } from '../../utils/noteMeta';
import {
  buildSalesPaymentSheetReport,
  type SheetCategoryFilter,
} from '../../utils/salesPaymentSheet';
import { canReassignMemberSalesRep, isStrictlyScopedSalesRep } from '../../utils/permissions';

interface SalesPaymentSheetPanelProps {
  payments: Payment[];
  clients: Client[];
  users: User[];
  userTargets?: Record<string, number>;
  branches?: string[];
  currentUser?: User | null;
  currencySymbol?: string;
  onReassignPaymentRep?: (paymentId: string, newRep: User) => Promise<void>;
}

export const SalesPaymentSheetPanel: React.FC<SalesPaymentSheetPanelProps> = ({
  payments,
  clients,
  users,
  userTargets = {},
  branches = [],
  currentUser,
  currencySymbol = 'LE',
  onReassignPaymentRep,
}) => {
  const [mode, setMode] = useState<'monthly' | 'daily'>('monthly');
  const [selectedMonth, setSelectedMonth] = useState<string>(() => cairoCurrentMonthKey());
  const [selectedDate, setSelectedDate] = useState<string>(() => cairoDayKey(Date.now()));
  const [categoryFilter, setCategoryFilter] = useState<SheetCategoryFilter>('Memberships');
  const [branchFilter, setBranchFilter] = useState<string>('All');
  const [search, setSearch] = useState<string>('');
  const [reassigningId, setReassigningId] = useState<string | null>(null);

  const canReassign =
    Boolean(onReassignPaymentRep) &&
    !isStrictlyScopedSalesRep(currentUser) &&
    (canReassignMemberSalesRep(currentUser) ||
      ['manager', 'admin', 'super_admin', 'crm_admin'].includes(String(currentUser?.role || '').toLowerCase()));

  const assignableReps = useMemo(
    () =>
      (users || [])
        .filter((u) => isAssignableSalesUser(u) && !u.excludeFromSalesLeaderboard)
        .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''))),
    [users]
  );

  const dateFilter = mode === 'daily' ? selectedDate : selectedMonth;

  const report = useMemo(
    () =>
      buildSalesPaymentSheetReport({
        payments,
        clients,
        users,
        userTargets,
        categoryFilter,
        dateFilter,
        branchFilter,
        search,
      }),
    [payments, clients, users, userTargets, categoryFilter, dateFilter, branchFilter, search]
  );

  const handleExportCsv = () => {
    const headers = [
      'Date',
      'ID',
      'Rec',
      'Name',
      'Mobile',
      'Source',
      'Gender',
      'Age',
      'Type',
      'Package',
      'Cash',
      'Visa',
      'Instapay',
      'Other',
      'Dis%',
      'Received by',
      'Target',
      'Total',
      'Note',
    ];
    const rows = report.rows.map((r) => [
      r.date,
      r.memberId,
      r.receiptNumber,
      r.name,
      r.mobile,
      r.source,
      r.gender,
      r.age ?? '',
      r.type,
      r.packageName,
      r.cash || '',
      r.visa || '',
      r.instapay || '',
      r.other || '',
      r.discountPercent !== null ? `${r.discountPercent}%` : '',
      r.receivedBy,
      r.targetRep,
      r.total,
      r.note,
    ]);
    const csv = [headers, ...rows]
      .map((line) => line.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    downloadFile(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), `INZAN_Sales_Payment_Sheet_${dateFilter}.csv`);
    toast.success(`Exported CSV (${report.rows.length} rows)`);
  };

  const handleExportXlsx = async () => {
    const XLSX = await import('xlsx');
    const wb = XLSX.utils.book_new();

    const sheetRows = report.rows.map((r) => ({
      Date: r.date,
      ID: r.memberId,
      Rec: r.receiptNumber,
      Name: r.name,
      'Mobile Number': r.mobile,
      Source: r.source,
      Gender: r.gender,
      Age: r.age ?? '',
      Type: r.type,
      Package: r.packageName,
      Cash: r.cash || 0,
      Visa: r.visa || 0,
      Instapay: r.instapay || 0,
      Other: r.other || 0,
      'Dis %': r.discountPercent !== null ? `${r.discountPercent}%` : '',
      'Received by': r.receivedBy,
      Target: r.targetRep,
      Total: r.total,
      Note: r.note,
    }));
    const ws1 = XLSX.utils.json_to_sheet(sheetRows);
    XLSX.utils.book_append_sheet(wb, ws1, 'Payment Sheet');

    const repRows = report.repSummaries.map((s) => ({
      Name: s.name,
      Deals: s.dealCount,
      Achieved: s.achieved,
      Target: s.target,
      '%': s.target > 0 ? Number((s.percent * 100).toFixed(2)) : '',
      'VAT (12.25%)': s.vat,
      'After VAT': s.afterVat,
      'Commission %': Number((s.commissionRate * 100).toFixed(2)),
      Commission: s.commission,
    }));
    repRows.push({
      Name: 'Grand Total',
      Deals: report.rows.length,
      Achieved: report.grandTotal,
      Target: report.grandTarget,
      '%': report.grandTarget > 0 ? Number((report.grandPercent * 100).toFixed(2)) : '',
      'VAT (12.25%)': report.grandVat,
      'After VAT': report.grandAfterVat,
      'Commission %': 0,
      Commission: report.grandCommission,
    });
    const ws2 = XLSX.utils.json_to_sheet(repRows);
    XLSX.utils.book_append_sheet(wb, ws2, 'Rep Summary & Commission');

    const demoRows = [
      ...report.bySource.map((b) => ({ Dimension: 'Source', Segment: b.label, Count: b.count, Total: b.total })),
      ...report.byGender.map((b) => ({ Dimension: 'Gender', Segment: b.label, Count: b.count, Total: b.total })),
      ...report.byAgeGroup.map((b) => ({ Dimension: 'Age Group', Segment: b.label, Count: b.count, Total: b.total })),
    ];
    const ws3 = XLSX.utils.json_to_sheet(demoRows);
    XLSX.utils.book_append_sheet(wb, ws3, 'Source Gender Age');

    XLSX.writeFile(wb, `INZAN_Sales_Payment_Sheet_${categoryFilter}_${dateFilter}.xlsx`);
    toast.success(`Exported Excel workbook (${report.rows.length} rows)`);
  };

  const handleReassign = async (paymentId: string, newRepId: string) => {
    if (!onReassignPaymentRep || !newRepId) return;
    const rep = assignableReps.find((u) => u.id === newRepId) || users.find((u) => u.id === newRepId);
    if (!rep) return;
    setReassigningId(paymentId);
    try {
      await onReassignPaymentRep(paymentId, rep);
      toast.success(`Reassigned payment closer to ${rep.name}`);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to reassign closer');
    } finally {
      setReassigningId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Controls */}
      <Card>
        <CardContent className="p-3 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border bg-muted/40 p-0.5">
              <button
                type="button"
                onClick={() => setMode('monthly')}
                className={`px-3 py-1.5 text-xs font-bold rounded-md cursor-pointer ${
                  mode === 'monthly' ? 'bg-background shadow-xs text-foreground' : 'text-muted-foreground'
                }`}
              >
                Monthly Sheet
              </button>
              <button
                type="button"
                onClick={() => setMode('daily')}
                className={`px-3 py-1.5 text-xs font-bold rounded-md cursor-pointer ${
                  mode === 'daily' ? 'bg-background shadow-xs text-foreground' : 'text-muted-foreground'
                }`}
              >
                Daily Sheet
              </button>
            </div>

            <div className="relative">
              <Calendar className="h-3.5 w-3.5 absolute left-2.5 top-2.5 text-muted-foreground" />
              {mode === 'monthly' ? (
                <Input
                  type="month"
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(e.target.value)}
                  className="h-8 pl-8 text-xs w-[150px]"
                />
              ) : (
                <Input
                  type="date"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  className="h-8 pl-8 text-xs w-[150px]"
                />
              )}
            </div>

            <Select value={categoryFilter} onValueChange={(v) => setCategoryFilter((v as SheetCategoryFilter) || 'Memberships')}>
              <SelectTrigger className="h-8 text-xs w-[155px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="Memberships">Memberships Only</SelectItem>
                <SelectItem value="PT">PT Only</SelectItem>
                <SelectItem value="MMA_SGF">MMA / SGF Only</SelectItem>
                <SelectItem value="Classes">Classes Only</SelectItem>
                <SelectItem value="All">All Revenue Types</SelectItem>
              </SelectContent>
            </Select>

            {branches.length > 1 && (
              <Select value={branchFilter} onValueChange={(v) => setBranchFilter(v || 'All')}>
                <SelectTrigger className="h-8 text-xs w-[135px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="All">All Branches</SelectItem>
                  {branches.map((b) => (
                    <SelectItem key={b} value={b}>
                      {b}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}

            <div className="relative min-w-[200px]">
              <Search className="h-3.5 w-3.5 absolute left-2.5 top-2.5 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search ID, rec, name, rep, source..."
                className="h-8 pl-8 text-xs"
              />
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <Button type="button" variant="outline" size="sm" onClick={handleExportCsv} className="h-8 text-xs gap-1">
              <Download className="h-3.5 w-3.5" /> CSV
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={handleExportXlsx}
              className="h-8 text-xs gap-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" /> Export Excel (.xlsx)
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Top Tender Totals */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
        <Card className="bg-muted/20">
          <CardContent className="p-3">
            <div className="text-[10px] font-bold uppercase text-muted-foreground">Rows</div>
            <div className="text-xl font-black tabular-nums">{report.rows.length}</div>
          </CardContent>
        </Card>
        <Card className="bg-emerald-500/5 border-emerald-500/30">
          <CardContent className="p-3">
            <div className="text-[10px] font-bold uppercase text-emerald-500">Grand Total</div>
            <div className="text-xl font-black tabular-nums text-emerald-500">
              {report.grandTotal.toLocaleString()} <span className="text-xs">{currencySymbol}</span>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3">
            <div className="text-[10px] font-bold uppercase text-muted-foreground">Cash</div>
            <div className="text-lg font-bold tabular-nums">{report.grandCash.toLocaleString()}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3">
            <div className="text-[10px] font-bold uppercase text-muted-foreground">Visa / Card</div>
            <div className="text-lg font-bold tabular-nums">{report.grandVisa.toLocaleString()}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3">
            <div className="text-[10px] font-bold uppercase text-muted-foreground">Instapay</div>
            <div className="text-lg font-bold tabular-nums">{report.grandInstapay.toLocaleString()}</div>
          </CardContent>
        </Card>
      </div>

      {/* Sales Rep Achievement, VAT (12.25%) & Commission Table */}
      <Card>
        <CardHeader className="py-3 px-4">
          <CardTitle className="text-sm flex items-center gap-2">
            <Users className="h-4 w-4 text-primary" />
            Sales Rep Achievement, VAT (12.25%) &amp; Tiered Commission ({dateFilter})
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow className="text-[11px]">
                <TableHead>Name</TableHead>
                <TableHead className="text-right">Deals</TableHead>
                <TableHead className="text-right">Achieved</TableHead>
                <TableHead className="text-right">Target</TableHead>
                <TableHead className="text-right">%</TableHead>
                <TableHead className="text-right">VAT (12.25%)</TableHead>
                <TableHead className="text-right">After VAT</TableHead>
                <TableHead className="text-right">Comm %</TableHead>
                <TableHead className="text-right">Commission</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {report.repSummaries.map((s) => (
                <TableRow
                  key={s.repKey}
                  className={s.isGreen ? 'bg-emerald-500/10 hover:bg-emerald-500/15' : ''}
                >
                  <TableCell className="font-bold text-xs flex items-center gap-1.5">
                    {s.isGreen && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0" />}
                    {s.name}
                  </TableCell>
                  <TableCell className="text-right text-xs font-mono">{s.dealCount}</TableCell>
                  <TableCell className="text-right text-xs font-mono font-bold">{s.achieved.toLocaleString()}</TableCell>
                  <TableCell className="text-right text-xs font-mono text-muted-foreground">
                    {s.target > 0 ? s.target.toLocaleString() : '—'}
                  </TableCell>
                  <TableCell className="text-right text-xs font-mono font-bold">
                    {s.target > 0 ? (
                      <Badge
                        variant="outline"
                        className={`text-[10px] font-mono ${
                          s.isGreen ? 'border-emerald-500/50 text-emerald-500 bg-emerald-500/10' : ''
                        }`}
                      >
                        {(s.percent * 100).toFixed(1)}%
                      </Badge>
                    ) : (
                      '—'
                    )}
                  </TableCell>
                  <TableCell className="text-right text-xs font-mono text-muted-foreground">{s.vat.toLocaleString()}</TableCell>
                  <TableCell className="text-right text-xs font-mono">{s.afterVat.toLocaleString()}</TableCell>
                  <TableCell className="text-right text-xs font-mono">{(s.commissionRate * 100).toFixed(1)}%</TableCell>
                  <TableCell className="text-right text-xs font-mono font-bold text-emerald-500">
                    {s.commission.toLocaleString()} {currencySymbol}
                  </TableCell>
                </TableRow>
              ))}
              {report.repSummaries.length > 0 && (
                <TableRow className="bg-muted/40 font-black border-t-2">
                  <TableCell className="text-xs">Grand Total</TableCell>
                  <TableCell className="text-right text-xs font-mono">{report.rows.length}</TableCell>
                  <TableCell className="text-right text-xs font-mono">{report.grandTotal.toLocaleString()}</TableCell>
                  <TableCell className="text-right text-xs font-mono">{report.grandTarget.toLocaleString()}</TableCell>
                  <TableCell className="text-right text-xs font-mono">
                    {report.grandTarget > 0 ? `${(report.grandPercent * 100).toFixed(1)}%` : '—'}
                  </TableCell>
                  <TableCell className="text-right text-xs font-mono">{report.grandVat.toLocaleString()}</TableCell>
                  <TableCell className="text-right text-xs font-mono">{report.grandAfterVat.toLocaleString()}</TableCell>
                  <TableCell />
                  <TableCell className="text-right text-xs font-mono text-emerald-500">
                    {report.grandCommission.toLocaleString()} {currencySymbol}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Demographic & Source Breakdown (Source, Gender, Age Group) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {[
          { title: 'By Lead Source', items: report.bySource },
          { title: 'By Gender', items: report.byGender },
          { title: 'By Age Group', items: report.byAgeGroup },
        ].map((group) => (
          <Card key={group.title}>
            <CardHeader className="py-2.5 px-3.5">
              <CardTitle className="text-xs flex items-center gap-1.5">
                <PieChart className="h-3.5 w-3.5 text-sky-400" />
                {group.title}
              </CardTitle>
            </CardHeader>
            <CardContent className="px-3.5 pb-3 space-y-1.5">
              {group.items.length === 0 ? (
                <div className="text-[11px] text-muted-foreground">No rows in range</div>
              ) : (
                group.items.slice(0, 8).map((b) => (
                  <div key={b.label} className="flex items-center justify-between text-xs gap-2">
                    <span className="truncate font-medium">
                      {b.label} <span className="text-muted-foreground">({b.count})</span>
                    </span>
                    <span className="font-mono font-bold tabular-nums">{b.total.toLocaleString()}</span>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Main Transactions Sheet */}
      <Card>
        <CardHeader className="py-3 px-4 flex flex-row items-center justify-between">
          <CardTitle className="text-sm flex items-center gap-2">
            <FileSpreadsheet className="h-4 w-4 text-emerald-500" />
            Transactions — {categoryFilter} ({dateFilter})
          </CardTitle>
          {canReassign && (
            <span className="text-[11px] text-muted-foreground flex items-center gap-1">
              <UserCheck className="h-3.5 w-3.5 text-primary" /> Click Target rep dropdown to reassign closer attribution
            </span>
          )}
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow className="text-[10px] uppercase">
                <TableHead>Date</TableHead>
                <TableHead>ID</TableHead>
                <TableHead>Rec</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Mobile</TableHead>
                <TableHead>Source</TableHead>
                <TableHead>Gender</TableHead>
                <TableHead className="text-right">Age</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Package</TableHead>
                <TableHead className="text-right">Cash</TableHead>
                <TableHead className="text-right">Visa</TableHead>
                <TableHead className="text-right">Instapay</TableHead>
                <TableHead className="text-right">Dis%</TableHead>
                <TableHead>Received by</TableHead>
                <TableHead>Target (Closer)</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead>Note</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {report.rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={18} className="text-center py-8 text-xs text-muted-foreground">
                    No matching transactions for {dateFilter}.
                  </TableCell>
                </TableRow>
              ) : (
                report.rows.map((r) => (
                  <TableRow key={r.paymentId} className="text-[11px]">
                    <TableCell className="font-mono whitespace-nowrap">{r.date}</TableCell>
                    <TableCell className="font-mono whitespace-nowrap">{r.memberId || '—'}</TableCell>
                    <TableCell className="font-mono whitespace-nowrap">{r.receiptNumber || '—'}</TableCell>
                    <TableCell className="font-semibold whitespace-nowrap">{r.name}</TableCell>
                    <TableCell className="font-mono whitespace-nowrap">{r.mobile || '—'}</TableCell>
                    <TableCell className="whitespace-nowrap">{r.source}</TableCell>
                    <TableCell className="whitespace-nowrap">{r.gender}</TableCell>
                    <TableCell className="text-right font-mono">{r.age ?? '—'}</TableCell>
                    <TableCell className="whitespace-nowrap">{r.type}</TableCell>
                    <TableCell className="whitespace-nowrap max-w-[180px] truncate" title={r.packageName}>
                      {r.packageName}
                    </TableCell>
                    <TableCell className="text-right font-mono">{r.cash ? r.cash.toLocaleString() : ''}</TableCell>
                    <TableCell className="text-right font-mono">{r.visa ? r.visa.toLocaleString() : ''}</TableCell>
                    <TableCell className="text-right font-mono">{r.instapay ? r.instapay.toLocaleString() : ''}</TableCell>
                    <TableCell className="text-right font-mono">
                      {r.discountPercent !== null ? `${r.discountPercent}%` : ''}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{r.receivedBy || '—'}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      {canReassign ? (
                        <select
                          disabled={reassigningId === r.paymentId}
                          value={r.salesRepId || ''}
                          onChange={(e) => handleReassign(r.paymentId, e.target.value)}
                          className="h-7 rounded border border-border bg-background px-1.5 text-[11px] font-medium"
                        >
                          <option value={r.salesRepId || ''}>{r.targetRep}</option>
                          {assignableReps
                            .filter((u) => u.id !== r.salesRepId)
                            .map((u) => (
                              <option key={u.id} value={u.id}>
                                {u.name}
                              </option>
                            ))}
                        </select>
                      ) : (
                        <span className="font-semibold">{r.targetRep}</span>
                      )}
                    </TableCell>
                    <TableCell className="text-right font-mono font-bold">{r.total.toLocaleString()}</TableCell>
                    <TableCell className="max-w-[140px] truncate text-muted-foreground" title={r.note}>
                      {r.note}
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
};

export default SalesPaymentSheetPanel;
