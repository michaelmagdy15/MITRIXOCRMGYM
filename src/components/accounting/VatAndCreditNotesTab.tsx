import React, { useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Check, FileText, Printer, Plus, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import type { Payment, User } from '../../types';
import type { CreditNote, EgyptianVatSummary } from '../../types/accounting';
import { createCreditNote, updateCreditNoteStatus } from '../../services/accountingService';
import { getEffectivePaymentCollected } from '../../utils/pricing';
import { round2 } from '../../utils/accountingEngine';

interface VatAndCreditNotesTabProps {
  month: string;
  branch: string;
  currentUser: User;
  payments: Payment[];
  creditNotes: CreditNote[];
  vatSummary: EgyptianVatSummary;
  canApproveRefund: boolean;
  onRefresh: () => Promise<void>;
}

const fmt = (n: number) => `${round2(n).toLocaleString()} LE`;

export function VatAndCreditNotesTab({
  month,
  branch,
  currentUser,
  payments,
  creditNotes,
  vatSummary,
  canApproveRefund,
  onRefresh,
}: VatAndCreditNotesTabProps) {
  const [paySearch, setPaySearch] = useState('');
  const [selectedPaymentId, setSelectedPaymentId] = useState('');
  const [grossRefund, setGrossRefund] = useState('');
  const [refundMethod, setRefundMethod] = useState<CreditNote['refundMethod']>('Bank Transfer');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  const searchablePayments = useMemo(() => {
    const q = paySearch.trim().toLowerCase();
    return payments
      .filter((p) => {
        if (!p || p.deleted_at || String(p.status || 'paid').toLowerCase() === 'refunded') return false;
        if (q) {
          const name = String(p.clientName || p.client_name || '').toLowerCase();
          const pkg = String(p.packageType || '').toLowerCase();
          const id = String(p.id || '').toLowerCase();
          return name.includes(q) || pkg.includes(q) || id.includes(q);
        }
        return true;
      })
      .slice(0, 30);
  }, [payments, paySearch]);

  const selectedPayment = useMemo(
    () => payments.find((p) => p.id === selectedPaymentId) || null,
    [payments, selectedPaymentId]
  );

  const handleRequestCreditNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPayment) {
      toast.error('Select an original payment first');
      return;
    }
    const gross = round2(Number(grossRefund) || 0);
    if (gross <= 0 || !reason.trim()) {
      toast.error('Enter positive refund amount and reason');
      return;
    }
    const rate = vatSummary.vatRate || 14;
    const vatAmount = vatSummary.pricesIncludeVat ? round2(gross * (rate / (100 + rate))) : round2(gross * (rate / 100));
    const refundSubtotal = round2(gross - vatAmount);

    setSaving(true);
    try {
      const created = await createCreditNote(
        {
          date: new Date().toISOString().slice(0, 10),
          paymentId: selectedPayment.id,
          clientId: selectedPayment.clientId,
          clientName: selectedPayment.clientName || selectedPayment.client_name || selectedPayment.clientId,
          branch: selectedPayment.branch || (branch === 'ALL' ? 'MAIN' : branch),
          originalAmount: getEffectivePaymentCollected(selectedPayment),
          refundSubtotal,
          vatRate: rate,
          vatAmount,
          grossCreditAmount: gross,
          refundMethod,
          reason: reason.trim(),
          status: 'Pending',
          requestedBy: currentUser.id,
          requestedByName: currentUser.name || currentUser.email,
        },
        creditNotes.length
      );
      toast.success(`Issued Credit Note ${created.creditNoteNumber} (Pending Approval)`);
      setSelectedPaymentId('');
      setGrossRefund('');
      setReason('');
      await onRefresh();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to request credit note');
    } finally {
      setSaving(false);
    }
  };

  const handlePrintCreditNote = (cn: CreditNote) => {
    const win = window.open('', '_blank', 'width=760,height=680');
    if (!win) {
      toast.error('Please allow popups to print credit notes');
      return;
    }
    win.document.write(`
      <!doctype html>
      <html><head><title>${cn.creditNoteNumber}</title>
      <style>
        body { font-family: system-ui, sans-serif; padding: 32px; color: #111; }
        .box { border: 1px solid #d1d5db; border-radius: 10px; padding: 20px; }
        h1 { margin: 0 0 6px 0; font-size: 20px; }
        table { width: 100%; border-collapse: collapse; margin-top: 16px; }
        td, th { border-bottom: 1px solid #e5e7eb; padding: 8px; text-align: left; font-size: 13px; }
        .right { text-align: right; font-family: monospace; }
      </style></head>
      <body>
        <div class="box">
          <h1>CREDIT NOTE — ${cn.creditNoteNumber}</h1>
          <div>Date: ${cn.date} · Status: <strong>${cn.status}</strong> · Branch: ${cn.branch}</div>
          <div>Member: <strong>${cn.clientName}</strong> · Refund Method: ${cn.refundMethod}</div>
          <div>Reason: ${cn.reason}</div>
          <table>
            <thead><tr><th>Item</th><th class="right">Amount (LE)</th></tr></thead>
            <tbody>
              <tr><td>Original Payment Ref (${cn.paymentId})</td><td class="right">${cn.originalAmount.toLocaleString()}</td></tr>
              <tr><td>Refund Subtotal (Ex-VAT)</td><td class="right">${cn.refundSubtotal.toLocaleString()}</td></tr>
              <tr><td>VAT Reduction (${cn.vatRate}%)</td><td class="right">${cn.vatAmount.toLocaleString()}</td></tr>
              <tr><td><strong>Gross Credit Amount</strong></td><td class="right"><strong>${cn.grossCreditAmount.toLocaleString()} LE</strong></td></tr>
            </tbody>
          </table>
          <p style="margin-top:20px;font-size:12px;color:#555;">
            Requested by: ${cn.requestedByName}${cn.approvedByName ? ` · Approved by: ${cn.approvedByName}` : ''}
          </p>
        </div>
        <script>window.print();</script>
      </body></html>
    `);
    win.document.close();
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="border-border/70">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-bold flex items-center gap-2">
              <FileText className="h-4 w-4 text-primary" /> Egyptian 14% VAT &amp; Withholding Summary ({month})
            </CardTitle>
            <CardDescription className="text-xs">
              ETA monthly VAT position ({vatSummary.pricesIncludeVat ? 'Gym prices VAT-inclusive' : 'VAT-exclusive'})
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Taxable Sales Gross (Paid)</span>
              <span className="font-mono font-semibold">{fmt(vatSummary.taxableSalesGross)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Taxable Sales Ex-VAT</span>
              <span className="font-mono font-semibold">{fmt(vatSummary.taxableSalesNetExVat)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Output VAT ({vatSummary.vatRate}%)</span>
              <span className="font-mono font-bold text-rose-600">{fmt(vatSummary.outputVat)}</span>
            </div>
            <div className="flex justify-between text-emerald-600 dark:text-emerald-400">
              <span>Less: Credit Note VAT Reduction</span>
              <span className="font-mono font-semibold">-{fmt(vatSummary.creditNotesVatReduction)}</span>
            </div>
            <div className="flex justify-between text-emerald-600 dark:text-emerald-400">
              <span>Less: Input VAT from Vendor OPEX Invoices</span>
              <span className="font-mono font-semibold">-{fmt(vatSummary.inputVat)}</span>
            </div>
            <div className="flex justify-between pt-2 border-t text-sm font-bold">
              <span>Net VAT Payable to ETA</span>
              <span className="font-mono">{fmt(vatSummary.netVatPayable)}</span>
            </div>
            <div className="flex justify-between pt-1 text-xs">
              <span className="text-muted-foreground">Withholding Tax Payable (خصم وتحصيل 1%/3%/5%)</span>
              <span className="font-mono font-bold">{fmt(vatSummary.withholdingTaxPayable)}</span>
            </div>
          </CardContent>
        </Card>

        <Card className="border-border/70">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-bold flex items-center gap-2">
              <Plus className="h-4 w-4 text-primary" /> Request Immutable Credit Note (Maker-Checker Refund)
            </CardTitle>
            <CardDescription className="text-xs">
              Replaces destructive deletion with an auditable credit note approved by Financial Manager / GM
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleRequestCreditNote} className="space-y-3">
              <div className="space-y-1">
                <Label className="text-xs">Search Payment to Credit</Label>
                <Input
                  value={paySearch}
                  onChange={(e) => setPaySearch(e.target.value)}
                  placeholder="Type member name, package, or payment ID..."
                  className="h-9"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Select Payment</Label>
                <select
                  value={selectedPaymentId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSelectedPaymentId(id);
                    const found = payments.find((p) => p.id === id);
                    if (found) setGrossRefund(String(getEffectivePaymentCollected(found)));
                  }}
                  className="w-full h-9 rounded-md border bg-background px-2.5 text-xs font-medium"
                >
                  <option value="">-- Select payment ({searchablePayments.length}) --</option>
                  {searchablePayments.map((p) => (
                    <option key={p.id} value={p.id}>
                      {String(p.date || '').slice(0, 10)} · {p.clientName || p.client_name} · {p.packageType} ({getEffectivePaymentCollected(p)} LE)
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label className="text-xs">Gross Credit Amount (LE)</Label>
                  <Input type="number" step="0.01" value={grossRefund} onChange={(e) => setGrossRefund(e.target.value)} className="h-9" />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Refund Channel</Label>
                  <select
                    value={refundMethod}
                    onChange={(e) => setRefundMethod(e.target.value as CreditNote['refundMethod'])}
                    className="w-full h-9 rounded-md border bg-background px-2.5 text-xs font-medium"
                  >
                    <option value="Bank Transfer">Bank Transfer</option>
                    <option value="Instapay">InstaPay</option>
                    <option value="Cash">Cash</option>
                    <option value="Credit Card Reversal">Card Reversal</option>
                  </select>
                </div>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Audit Reason *</Label>
                <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Medical freeze cancellation / Duplicate charge" className="h-9" />
              </div>
              <Button type="submit" disabled={saving} className="w-full h-9">
                {saving ? 'Submitting...' : 'Submit Credit Note Request'}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>

      <Card className="border-border/70">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-bold">Credit Notes Registry ({creditNotes.length})</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Credit Note #</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Member &amp; Reason</TableHead>
                <TableHead className="text-right">VAT (14%)</TableHead>
                <TableHead className="text-right">Gross Credit</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {creditNotes.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center text-xs text-muted-foreground py-6">
                    No credit notes issued yet.
                  </TableCell>
                </TableRow>
              ) : (
                creditNotes.map((cn) => (
                  <TableRow key={cn.id}>
                    <TableCell className="text-xs font-mono font-bold">{cn.creditNoteNumber}</TableCell>
                    <TableCell className="text-xs font-mono">{cn.date}</TableCell>
                    <TableCell className="text-xs">
                      <div className="font-semibold">{cn.clientName}</div>
                      <div className="text-[11px] text-muted-foreground">{cn.reason}</div>
                    </TableCell>
                    <TableCell className="text-xs font-mono text-right">{cn.vatAmount.toLocaleString()}</TableCell>
                    <TableCell className="text-xs font-mono font-bold text-right">{cn.grossCreditAmount.toLocaleString()} LE</TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          cn.status === 'Approved' || cn.status === 'Disbursed'
                            ? 'default'
                            : cn.status === 'Rejected'
                              ? 'destructive'
                              : 'secondary'
                        }
                        className="text-[10px]"
                      >
                        {cn.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        {cn.status === 'Pending' && canApproveRefund && (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-7 text-[11px] text-emerald-600"
                              onClick={async () => {
                                await updateCreditNoteStatus(
                                  cn.id,
                                  {
                                    status: 'Approved',
                                    approvedBy: currentUser.id,
                                    approvedByName: currentUser.name || currentUser.email,
                                    approvedAt: new Date().toISOString(),
                                  },
                                  currentUser.name || currentUser.email
                                );
                                await onRefresh();
                                toast.success(`${cn.creditNoteNumber} approved`);
                              }}
                            >
                              <Check className="h-3 w-3 mr-1" /> Approve
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-7 text-[11px] text-destructive"
                              onClick={async () => {
                                await updateCreditNoteStatus(
                                  cn.id,
                                  { status: 'Rejected' },
                                  currentUser.name || currentUser.email
                                );
                                await onRefresh();
                              }}
                            >
                              <XCircle className="h-3 w-3" />
                            </Button>
                          </>
                        )}
                        {cn.status === 'Approved' && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 text-[11px]"
                            onClick={async () => {
                              await updateCreditNoteStatus(
                                cn.id,
                                { status: 'Disbursed', disbursedAt: new Date().toISOString() },
                                currentUser.name || currentUser.email
                              );
                              await onRefresh();
                              toast.success('Marked Disbursed');
                            }}
                          >
                            Mark Paid
                          </Button>
                        )}
                        <Button type="button" size="icon" variant="ghost" className="h-7 w-7" onClick={() => handlePrintCreditNote(cn)}>
                          <Printer className="h-3.5 w-3.5" />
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
  );
}
