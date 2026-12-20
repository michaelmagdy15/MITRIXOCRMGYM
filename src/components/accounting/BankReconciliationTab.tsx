import React, { useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { CheckCircle2, Landmark, Plus, Scale, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { Payment, User } from '../../types';
import type { BankBatchType, BankDepositBatch } from '../../types/accounting';
import { createBankBatch, deleteBankBatch } from '../../services/accountingService';
import { extractYearMonth, round2 } from '../../utils/accountingEngine';
import { getPaymentTenderColumns } from '../../utils/paymentTenders';
import { ShiftReconciliationView } from '../ShiftReconciliationView';

interface BankReconciliationTabProps {
  month: string;
  branch: string;
  branches: string[];
  currentUser: User;
  payments: Payment[];
  bankBatches: BankDepositBatch[];
  onRefresh: () => Promise<void>;
  onUpdatePayment: (id: string, updates: Partial<Payment>) => Promise<void>;
}

export function BankReconciliationTab({
  month,
  branch,
  branches,
  currentUser,
  payments,
  bankBatches,
  onRefresh,
  onUpdatePayment,
}: BankReconciliationTabProps) {
  const [subMode, setSubMode] = useState<'batches' | 'shift'>('batches');
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [batchType, setBatchType] = useState<BankBatchType>('Cash Safe Deposit');
  const [batchBranch, setBatchBranch] = useState(() => (branch === 'ALL' ? branches[0] || 'Main Branch' : branch));
  const [bankAccountName, setBankAccountName] = useState('CIB Main Corporate Account');
  const [slipOrTerminalRef, setSlipOrTerminalRef] = useState('');
  const [grossAmount, setGrossAmount] = useState('');
  const [mdrFeeAmount, setMdrFeeAmount] = useState('0');
  const [expectedSystemAmount, setExpectedSystemAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const monthBatches = useMemo(() => {
    return bankBatches.filter((b) => {
      if (extractYearMonth(b.date) !== month) return false;
      if (branch !== 'ALL' && b.branch !== branch && b.branch !== 'ALL') return false;
      return true;
    });
  }, [bankBatches, month, branch]);

  const unverifiedInstapay = useMemo(() => {
    return payments.filter((p) => {
      if (!p || p.deleted_at || String(p.status || 'paid').toLowerCase() !== 'paid') return false;
      if (extractYearMonth(p.date || p.created_at) !== month) return false;
      if (branch !== 'ALL' && p.branchId && p.branchId !== branch && p.branch !== branch) return false;
      const cols = getPaymentTenderColumns(p);
      return cols.hasInstapay && !p.instapayVerified;
    });
  }, [payments, month, branch]);

  const handleSaveBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    const gross = round2(Number(grossAmount) || 0);
    const fee = round2(Math.max(0, Number(mdrFeeAmount) || 0));
    const expected = round2(Number(expectedSystemAmount || gross) || 0);
    if (gross <= 0 || !slipOrTerminalRef.trim()) {
      toast.error('Enter positive gross amount and slip / terminal / IPN reference');
      return;
    }
    const netBank = round2(Math.max(0, gross - fee));
    const variance = round2(gross - expected);
    const status = Math.abs(variance) <= 1 ? 'Matched' : 'Variance';

    setSaving(true);
    try {
      await createBankBatch({
        date,
        batchType,
        branch: batchBranch,
        bankAccountName: bankAccountName.trim() || 'Bank Account',
        slipOrTerminalRef: slipOrTerminalRef.trim(),
        grossAmount: gross,
        mdrFeeAmount: fee,
        netBankAmount: netBank,
        expectedSystemAmount: expected,
        varianceAmount: variance,
        status,
        linkedPaymentIds: [],
        notes: notes.trim(),
        reconciledBy: currentUser.id,
        reconciledByName: currentUser.name || currentUser.email,
      });
      toast.success(`Logged ${batchType} (${status})`);
      setSlipOrTerminalRef('');
      setGrossAmount('');
      setExpectedSystemAmount('');
      setNotes('');
      await onRefresh();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to save bank batch');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant={subMode === 'batches' ? 'default' : 'outline'}
          size="sm"
          onClick={() => setSubMode('batches')}
        >
          <Landmark className="h-3.5 w-3.5 mr-1.5" /> Bank Deposits, POS &amp; InstaPay ({monthBatches.length})
        </Button>
        <Button
          type="button"
          variant={subMode === 'shift' ? 'default' : 'outline'}
          size="sm"
          onClick={() => setSubMode('shift')}
        >
          <Scale className="h-3.5 w-3.5 mr-1.5" /> Shift Cash Reconciliation
        </Button>
      </div>

      {subMode === 'shift' ? (
        <ShiftReconciliationView />
      ) : (
        <div className="space-y-4">
          <Card className="border-border/70">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-bold flex items-center gap-2">
                <Plus className="h-4 w-4 text-primary" /> Record Bank Deposit / POS Z-Report / InstaPay Batch
              </CardTitle>
              <CardDescription className="text-xs">
                Track Cash Safe deposits, POS terminal MDR fee deductions, and bank statement settlements
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSaveBatch} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs">Date</Label>
                  <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="h-9" />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Batch Type</Label>
                  <select
                    value={batchType}
                    onChange={(e) => setBatchType(e.target.value as BankBatchType)}
                    className="w-full h-9 rounded-md border bg-background px-2.5 text-xs font-medium"
                  >
                    <option value="Cash Safe Deposit">Cash Safe Deposit</option>
                    <option value="POS Settlement">POS Terminal Z-Report</option>
                    <option value="InstaPay Batch">InstaPay Bank Statement Batch</option>
                    <option value="BNPL Settlement">BNPL Settlement</option>
                    <option value="Bank Transfer">Direct Bank Transfer</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Branch</Label>
                  <select
                    value={batchBranch}
                    onChange={(e) => setBatchBranch(e.target.value)}
                    className="w-full h-9 rounded-md border bg-background px-2.5 text-xs font-medium"
                  >
                    <option value="ALL">All Branches</option>
                    {branches.map((b) => (
                      <option key={b} value={b}>{b}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Bank Account</Label>
                  <Input value={bankAccountName} onChange={(e) => setBankAccountName(e.target.value)} className="h-9" />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Slip / Terminal / Batch Ref *</Label>
                  <Input
                    value={slipOrTerminalRef}
                    onChange={(e) => setSlipOrTerminalRef(e.target.value)}
                    placeholder="e.g. Z-8841 or Slip #104"
                    className="h-9"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Gross Amount (LE) *</Label>
                  <Input type="number" step="0.01" value={grossAmount} onChange={(e) => setGrossAmount(e.target.value)} className="h-9" />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">MDR / Bank Fee (LE)</Label>
                  <Input type="number" step="0.01" value={mdrFeeAmount} onChange={(e) => setMdrFeeAmount(e.target.value)} className="h-9" />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Expected CRM System Total (LE)</Label>
                  <Input
                    type="number"
                    step="0.01"
                    value={expectedSystemAmount}
                    onChange={(e) => setExpectedSystemAmount(e.target.value)}
                    placeholder={grossAmount || 'Same as gross'}
                    className="h-9"
                  />
                </div>
                <div className="sm:col-span-2 lg:col-span-3 space-y-1">
                  <Label className="text-xs">Notes</Label>
                  <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional settlement note" className="h-9" />
                </div>
                <div className="flex items-end">
                  <Button type="submit" disabled={saving} className="w-full h-9">
                    {saving ? 'Saving...' : 'Save Settlement Batch'}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>

          {unverifiedInstapay.length > 0 && (
            <Card className="border-amber-500/40 bg-amber-500/5">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-bold text-amber-700 dark:text-amber-300">
                  Unverified InstaPay Transfers ({unverifiedInstapay.length})
                </CardTitle>
                <CardDescription className="text-xs">
                  Verify against bank IPN statements without altering original payment records
                </CardDescription>
              </CardHeader>
              <CardContent className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <TableHead>Member</TableHead>
                      <TableHead>IPN Ref</TableHead>
                      <TableHead className="text-right">InstaPay (LE)</TableHead>
                      <TableHead className="text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {unverifiedInstapay.slice(0, 25).map((p) => {
                      const t = getPaymentTenderColumns(p);
                      return (
                        <TableRow key={p.id}>
                          <TableCell className="text-xs font-mono">{String(p.date || '').slice(0, 10)}</TableCell>
                          <TableCell className="text-xs font-medium">{p.clientName || p.client_name}</TableCell>
                          <TableCell className="text-xs font-mono">{p.instapayRef || '—'}</TableCell>
                          <TableCell className="text-xs font-mono font-bold text-right">{t.instapay.toLocaleString()} LE</TableCell>
                          <TableCell className="text-right">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-7 text-xs text-emerald-600 border-emerald-500/40"
                              onClick={async () => {
                                await onUpdatePayment(p.id, {
                                  instapayVerified: true,
                                  instapayVerifiedBy: currentUser.name || currentUser.email,
                                  instapayVerifiedAt: new Date().toISOString(),
                                });
                                toast.success('InstaPay verified');
                              }}
                            >
                              <CheckCircle2 className="h-3.5 w-3.5 mr-1" /> Verify IPN
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}

          <Card className="border-border/70">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-bold">Settlement &amp; Deposit Batches ({month})</CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Ref</TableHead>
                    <TableHead>Bank Account</TableHead>
                    <TableHead className="text-right">Gross</TableHead>
                    <TableHead className="text-right">MDR Fee</TableHead>
                    <TableHead className="text-right">Net Bank</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Delete</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {monthBatches.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={9} className="text-center text-xs text-muted-foreground py-6">
                        No settlement batches recorded for {month}.
                      </TableCell>
                    </TableRow>
                  ) : (
                    monthBatches.map((b) => (
                      <TableRow key={b.id}>
                        <TableCell className="text-xs font-mono">{b.date}</TableCell>
                        <TableCell className="text-xs font-medium">{b.batchType}</TableCell>
                        <TableCell className="text-xs font-mono">{b.slipOrTerminalRef}</TableCell>
                        <TableCell className="text-xs">{b.bankAccountName}</TableCell>
                        <TableCell className="text-xs font-mono text-right">{b.grossAmount.toLocaleString()}</TableCell>
                        <TableCell className="text-xs font-mono text-right text-rose-600">{b.mdrFeeAmount.toLocaleString()}</TableCell>
                        <TableCell className="text-xs font-mono font-bold text-right">{b.netBankAmount.toLocaleString()}</TableCell>
                        <TableCell>
                          <Badge variant={b.status === 'Matched' ? 'default' : 'destructive'} className="text-[10px]">
                            {b.status}{b.varianceAmount !== 0 ? ` (${b.varianceAmount > 0 ? '+' : ''}${b.varianceAmount})` : ''}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7 text-destructive"
                            onClick={async () => {
                              await deleteBankBatch(b.id, currentUser.name || currentUser.email);
                              await onRefresh();
                              toast.success('Batch removed');
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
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
