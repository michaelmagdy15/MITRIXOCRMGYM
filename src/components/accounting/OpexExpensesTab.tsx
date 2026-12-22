import React, { useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Check, Download, FileSpreadsheet, Plus, Receipt, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { User } from '../../types';
import type { ExpensePaymentStatus, OpexCategory, OperatingExpense, VendorPaymentMethod } from '../../types/accounting';
import { OPEX_CATEGORIES } from '../../types/accounting';
import { createOperatingExpense, deleteOperatingExpense, updateOperatingExpense } from '../../services/accountingService';
import { computeOperatingExpenseTotals, extractYearMonth } from '../../utils/accountingEngine';
import { downloadCSV } from '../../utils/download';
import { PettyCashRegister } from '../PettyCashRegister';
import { checkDuplicateExpense } from '../../utils/duplicateEntryValidation';
import {
  DuplicateEntryWarning,
  isDuplicateGateSatisfied,
  logDuplicateOverrideAudit,
} from '../DuplicateEntryWarning';

interface OpexExpensesTabProps {
  month: string;
  branch: string;
  branches: string[];
  currentUser: User;
  opexExpenses: OperatingExpense[];
  onRefresh: () => Promise<void>;
  canExport: boolean;
}

export function OpexExpensesTab({
  month,
  branch,
  branches,
  currentUser,
  opexExpenses,
  onRefresh,
  canExport,
}: OpexExpensesTabProps) {
  const [subMode, setSubMode] = useState<'opex' | 'petty_cash'>('opex');
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [dueDate, setDueDate] = useState('');
  const [category, setCategory] = useState<OpexCategory>('Rent');
  const [vendorName, setVendorName] = useState('');
  const [vendorTaxId, setVendorTaxId] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [description, setDescription] = useState('');
  const [billBranch, setBillBranch] = useState(() => (branch === 'ALL' ? 'ALL' : branch));
  const [subtotal, setSubtotal] = useState('');
  const [vatRate, setVatRate] = useState('14');
  const [whtRate, setWhtRate] = useState('0');
  const [paymentStatus, setPaymentStatus] = useState<ExpensePaymentStatus>('Unpaid');
  const [paymentMethod, setPaymentMethod] = useState<VendorPaymentMethod>('Bank Transfer');
  const [saving, setSaving] = useState(false);
  const [dupOverrideReason, setDupOverrideReason] = useState('');

  const previewTotals = useMemo(
    () =>
      computeOperatingExpenseTotals({
        subtotal: Number(subtotal) || 0,
        vatRate: Number(vatRate) || 0,
        withholdingTaxRate: Number(whtRate) || 0,
      }),
    [subtotal, vatRate, whtRate]
  );

  const duplicateMatches = useMemo(
    () =>
      checkDuplicateExpense(
        {
          date,
          amount: previewTotals.grossInvoiceTotal || previewTotals.subtotal,
          vendorName,
          invoiceNumber,
        },
        opexExpenses
      ),
    [date, previewTotals.grossInvoiceTotal, previewTotals.subtotal, vendorName, invoiceNumber, opexExpenses]
  );
  const hasHardBlockDup = duplicateMatches.some((m) => m.severity === 'block');
  const dupOverrideMode = hasHardBlockDup ? 'hard_block' : 'warn_with_reason';
  const dupGateOpen = isDuplicateGateSatisfied({
    matches: duplicateMatches,
    overrideMode: dupOverrideMode,
    overrideReason: dupOverrideReason,
  });

  const monthBills = useMemo(() => {
    return opexExpenses.filter((e) => {
      if (extractYearMonth(e.date) !== month) return false;
      if (branch !== 'ALL' && e.branch !== branch && e.branch !== 'ALL') return false;
      return true;
    });
  }, [opexExpenses, month, branch]);

  const unpaidApTotal = useMemo(
    () => monthBills.filter((b) => b.paymentStatus === 'Unpaid').reduce((s, b) => s + b.netPayableToVendor, 0),
    [monthBills]
  );

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vendorName.trim() || previewTotals.subtotal <= 0) {
      toast.error('Enter vendor name and positive subtotal');
      return;
    }
    if (!dupGateOpen) {
      toast.error(
        hasHardBlockDup
          ? 'Blocked: invoice number already exists.'
          : 'Enter an override reason to save a duplicate expense.'
      );
      return;
    }
    setSaving(true);
    try {
      const createdId = await createOperatingExpense({
        date,
        dueDate: dueDate || undefined,
        category,
        vendorName: vendorName.trim(),
        vendorTaxId: vendorTaxId.trim() || undefined,
        invoiceNumber: invoiceNumber.trim() || undefined,
        description: description.trim() || `${category} bill`,
        branch: billBranch,
        subtotal: previewTotals.subtotal,
        vatRate: previewTotals.vatRate,
        vatAmount: previewTotals.vatAmount,
        withholdingTaxRate: previewTotals.withholdingTaxRate,
        withholdingTaxAmount: previewTotals.withholdingTaxAmount,
        grossInvoiceTotal: previewTotals.grossInvoiceTotal,
        netPayableToVendor: previewTotals.netPayableToVendor,
        paymentStatus,
        paymentMethod: paymentStatus === 'Paid' ? paymentMethod : undefined,
        paidAt: paymentStatus === 'Paid' ? new Date().toISOString() : undefined,
        recordedBy: currentUser.id,
        recordedByName: currentUser.name || currentUser.email,
      });
      if (duplicateMatches.length > 0) {
        await logDuplicateOverrideAudit({
          entityType: 'expense',
          entityId: typeof createdId === 'string' ? createdId : `${invoiceNumber || vendorName}-${date}`,
          staffId: currentUser.id,
          staffName: currentUser.name || currentUser.email,
          reason: dupOverrideReason.trim(),
          matches: duplicateMatches,
        });
      }
      toast.success('OPEX bill recorded');
      setVendorName('');
      setInvoiceNumber('');
      setDescription('');
      setSubtotal('');
      setDupOverrideReason('');
      await onRefresh();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to record bill');
    } finally {
      setSaving(false);
    }
  };

  const handleExportCsv = () => {
    const header = ['Date', 'Category', 'Vendor', 'Invoice #', 'Branch', 'Subtotal', 'VAT', 'WHT', 'Gross Total', 'Net Payable', 'Status'];
    const rows = monthBills.map((b) => [
      b.date,
      b.category,
      b.vendorName,
      b.invoiceNumber || '',
      b.branch,
      b.subtotal.toFixed(2),
      b.vatAmount.toFixed(2),
      b.withholdingTaxAmount.toFixed(2),
      b.grossInvoiceTotal.toFixed(2),
      b.netPayableToVendor.toFixed(2),
      b.paymentStatus,
    ]);
    const csv = `\uFEFF${[header, ...rows].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n')}`;
    downloadCSV(csv, `opex_bills_${month}.csv`);
  };

  const handleExportXlsx = async () => {
    const XLSX = await import('xlsx');
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(
      monthBills.map((b) => ({
        Date: b.date,
        Category: b.category,
        Vendor: b.vendorName,
        Tax_ID: b.vendorTaxId || '',
        Invoice: b.invoiceNumber || '',
        Branch: b.branch,
        Subtotal_LE: b.subtotal,
        VAT_LE: b.vatAmount,
        WHT_LE: b.withholdingTaxAmount,
        Gross_Total_LE: b.grossInvoiceTotal,
        Net_Payable_LE: b.netPayableToVendor,
        Status: b.paymentStatus,
      }))
    );
    XLSX.utils.book_append_sheet(wb, ws, 'OPEX Bills');
    XLSX.writeFile(wb, `INZAN_OPEX_${month}.xlsx`);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant={subMode === 'opex' ? 'default' : 'outline'}
            size="sm"
            onClick={() => setSubMode('opex')}
          >
            <Receipt className="h-3.5 w-3.5 mr-1.5" /> Operating Expenses &amp; AP ({monthBills.length})
          </Button>
          <Button
            type="button"
            variant={subMode === 'petty_cash' ? 'default' : 'outline'}
            size="sm"
            onClick={() => setSubMode('petty_cash')}
          >
            Front-Desk Petty Cash Register
          </Button>
        </div>
        {subMode === 'opex' && canExport && (
          <div className="flex gap-2">
            <Button type="button" variant="outline" size="sm" onClick={handleExportCsv}>
              <Download className="h-3.5 w-3.5 mr-1.5" /> CSV
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={handleExportXlsx}>
              <FileSpreadsheet className="h-3.5 w-3.5 mr-1.5" /> Excel
            </Button>
          </div>
        )}
      </div>

      {subMode === 'petty_cash' ? (
        <PettyCashRegister onExpenseLogged={() => { void onRefresh(); }} />
      ) : (
        <div className="space-y-4">
          <Card className="border-border/70">
            <CardHeader className="pb-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-sm font-bold flex items-center gap-2">
                    <Plus className="h-4 w-4 text-primary" /> Record Vendor Bill / Operating Expense (OPEX)
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Includes 14% VAT input tax &amp; 1%/3%/5% withholding tax calculation
                  </CardDescription>
                </div>
                <Badge variant="outline" className="font-mono text-xs">
                  Open Unpaid AP ({month}): {Math.round(unpaidApTotal).toLocaleString()} LE
                </Badge>
              </div>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleCreate} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs">Bill Date</Label>
                  <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="h-9" />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Category</Label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as OpexCategory)}
                    className="w-full h-9 rounded-md border bg-background px-2.5 text-xs font-medium"
                  >
                    {OPEX_CATEGORIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Vendor / Payee *</Label>
                  <Input value={vendorName} onChange={(e) => setVendorName(e.target.value)} placeholder="Vendor company or landlord" className="h-9" />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Branch</Label>
                  <select
                    value={billBranch}
                    onChange={(e) => setBillBranch(e.target.value)}
                    className="w-full h-9 rounded-md border bg-background px-2.5 text-xs font-medium"
                  >
                    <option value="ALL">Shared / All Branches</option>
                    {branches.map((b) => (
                      <option key={b} value={b}>{b}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Subtotal Ex-VAT (LE) *</Label>
                  <Input type="number" step="0.01" value={subtotal} onChange={(e) => setSubtotal(e.target.value)} className="h-9" />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Input VAT Rate</Label>
                  <select
                    value={vatRate}
                    onChange={(e) => setVatRate(e.target.value)}
                    className="w-full h-9 rounded-md border bg-background px-2.5 text-xs font-medium"
                  >
                    <option value="14">14% (Tax Invoice)</option>
                    <option value="0">0% (Exempt / Rent / Receipt)</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Withholding Tax</Label>
                  <select
                    value={whtRate}
                    onChange={(e) => setWhtRate(e.target.value)}
                    className="w-full h-9 rounded-md border bg-background px-2.5 text-xs font-medium"
                  >
                    <option value="0">0% (None)</option>
                    <option value="1">1% (Supply / Goods)</option>
                    <option value="3">3% (Contract / Services)</option>
                    <option value="5">5% (Consulting / Professional)</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Status &amp; Method</Label>
                  <div className="flex gap-1.5">
                    <select
                      value={paymentStatus}
                      onChange={(e) => setPaymentStatus(e.target.value as ExpensePaymentStatus)}
                      className="w-1/2 h-9 rounded-md border bg-background px-2 text-xs font-medium"
                    >
                      <option value="Unpaid">Unpaid AP</option>
                      <option value="Paid">Paid</option>
                    </select>
                    {paymentStatus === 'Paid' ? (
                      <select
                        value={paymentMethod}
                        onChange={(e) => setPaymentMethod(e.target.value as VendorPaymentMethod)}
                        className="w-1/2 h-9 rounded-md border bg-background px-2 text-xs font-medium"
                      >
                        <option value="Bank Transfer">Bank</option>
                        <option value="Cash">Cash</option>
                        <option value="Cheque">Cheque</option>
                        <option value="Instapay">InstaPay</option>
                      </select>
                    ) : (
                      <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="w-1/2 h-9 text-xs" />
                    )}
                  </div>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Invoice # / Vendor Tax ID</Label>
                  <div className="flex gap-1.5">
                    <Input value={invoiceNumber} onChange={(e) => setInvoiceNumber(e.target.value)} placeholder="Inv #" className="h-9" />
                    <Input value={vendorTaxId} onChange={(e) => setVendorTaxId(e.target.value)} placeholder="Tax Reg #" className="h-9" />
                  </div>
                </div>
                <div className="sm:col-span-2 space-y-1">
                  <Label className="text-xs">Description</Label>
                  <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Details..." className="h-9" />
                </div>
                <div className="sm:col-span-2 lg:col-span-4">
                  <DuplicateEntryWarning
                    matches={duplicateMatches}
                    overrideMode={dupOverrideMode}
                    overrideReason={dupOverrideReason}
                    onOverrideReasonChange={setDupOverrideReason}
                  />
                </div>
                <div className="flex flex-col justify-end gap-1">
                  <div className="text-[11px] font-mono text-muted-foreground">
                    Gross {previewTotals.grossInvoiceTotal.toLocaleString()} · Net Pay {previewTotals.netPayableToVendor.toLocaleString()} LE
                  </div>
                  <Button type="submit" disabled={saving || !dupGateOpen} className="h-9">
                    {saving ? 'Saving...' : 'Save OPEX Bill'}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>

          <Card className="border-border/70">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-bold">Vendor Bills &amp; OPEX Ledger ({month})</CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Vendor / Desc</TableHead>
                    <TableHead>Category</TableHead>
                    <TableHead className="text-right">Subtotal</TableHead>
                    <TableHead className="text-right">VAT</TableHead>
                    <TableHead className="text-right">WHT</TableHead>
                    <TableHead className="text-right">Net Payable</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {monthBills.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={9} className="text-center text-xs text-muted-foreground py-6">
                        No operating expense bills logged for {month}.
                      </TableCell>
                    </TableRow>
                  ) : (
                    monthBills.map((b) => (
                      <TableRow key={b.id}>
                        <TableCell className="text-xs font-mono">{b.date}</TableCell>
                        <TableCell className="text-xs">
                          <div className="font-semibold">{b.vendorName}</div>
                          <div className="text-[11px] text-muted-foreground">
                            {b.description} {b.invoiceNumber ? `· #${b.invoiceNumber}` : ''}
                          </div>
                        </TableCell>
                        <TableCell className="text-xs">{b.category}</TableCell>
                        <TableCell className="text-xs font-mono text-right">{b.subtotal.toLocaleString()}</TableCell>
                        <TableCell className="text-xs font-mono text-right">{b.vatAmount.toLocaleString()}</TableCell>
                        <TableCell className="text-xs font-mono text-right">{b.withholdingTaxAmount.toLocaleString()}</TableCell>
                        <TableCell className="text-xs font-mono font-bold text-right">{b.netPayableToVendor.toLocaleString()} LE</TableCell>
                        <TableCell>
                          <Badge variant={b.paymentStatus === 'Paid' ? 'default' : 'secondary'} className="text-[10px]">
                            {b.paymentStatus}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-1">
                            {b.paymentStatus === 'Unpaid' && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-7 text-[11px]"
                                onClick={async () => {
                                  await updateOperatingExpense(
                                    b.id,
                                    { paymentStatus: 'Paid', paymentMethod: 'Bank Transfer', paidAt: new Date().toISOString() },
                                    currentUser.name || currentUser.email
                                  );
                                  await onRefresh();
                                  toast.success('Marked bill Paid');
                                }}
                              >
                                <Check className="h-3 w-3 mr-1" /> Mark Paid
                              </Button>
                            )}
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="h-7 w-7 text-destructive"
                              onClick={async () => {
                                await deleteOperatingExpense(b.id, currentUser.name || currentUser.email);
                                await onRefresh();
                                toast.success('Bill deleted');
                              }}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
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
