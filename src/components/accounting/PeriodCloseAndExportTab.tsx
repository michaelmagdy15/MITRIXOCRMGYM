import React, { useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { CheckCircle2, Clock, Download, FileSpreadsheet, Lock, Save, ShieldCheck, Unlock } from 'lucide-react';
import { toast } from 'sonner';
import type { User } from '../../types';
import type {
  AccountingConfig,
  ChartOfAccountEntry,
  CreditNote,
  EgyptianVatSummary,
  MonthlyPnLReport,
  OperatingExpense,
} from '../../types/accounting';
import { grantGraceUnlockOverride, saveAccountingConfig } from '../../services/accountingService';
import { isGeneralManagerOrCEO } from '../../utils/permissions';
import { formatJournalEntriesCsv, generateJournalEntries } from '../../utils/accountingEngine';
import { downloadCSV } from '../../utils/download';

interface PeriodCloseAndExportTabProps {
  month: string;
  branch: string;
  currentUser: User;
  users?: User[];
  config: AccountingConfig;
  pnl: MonthlyPnLReport;
  vatSummary: EgyptianVatSummary;
  opexExpenses: OperatingExpense[];
  creditNotes: CreditNote[];
  canLockPeriod: boolean;
  canExportJournals: boolean;
  onConfigUpdated: (cfg: AccountingConfig) => void;
}

export function PeriodCloseAndExportTab({
  month,
  branch,
  currentUser,
  users = [],
  config,
  pnl,
  vatSummary,
  opexExpenses,
  creditNotes,
  canLockPeriod,
  canExportJournals,
  onConfigUpdated,
}: PeriodCloseAndExportTabProps) {
  const [lockDateInput, setLockDateInput] = useState(
    () => config.lockedThroughDate || `${month}-28`
  );
  const [graceDaysInput, setGraceDaysInput] = useState(String(config.gracePeriodDays ?? 2));
  const [overrideMonth, setOverrideMonth] = useState(() => month);
  const [overrideUserId, setOverrideUserId] = useState('ALL');
  const [overrideDurationDays, setOverrideDurationDays] = useState<'2' | '3'>('2');
  const [overrideReason, setOverrideReason] = useState('');
  const [vatRate, setVatRate] = useState(String(config.defaultVatRate ?? 14));
  const [posMdr, setPosMdr] = useState(String(config.posMdrPercent ?? 2));
  const [valuFee, setValuFee] = useState(String(config.bnplFeePercents?.ValU ?? 4.5));
  const [symplFee, setSymplFee] = useState(String(config.bnplFeePercents?.Sympl ?? 3.5));
  const [souhoolaFee, setSouhoolaFee] = useState(String(config.bnplFeePercents?.Souhoola ?? 4.0));
  const [coaDraft, setCoaDraft] = useState<ChartOfAccountEntry[]>(config.chartOfAccounts);
  const [saving, setSaving] = useState(false);

  const canToggleErpMode =
    isGeneralManagerOrCEO(currentUser) || currentUser?.role === 'super_admin';
  const canGrantOverride = canLockPeriod || canToggleErpMode;
  const isFullErpMode = Boolean(config.enableFullErpMode);
  const activeOverrides = useMemo(() => {
    const nowMs = Date.now();
    return (config.graceUnlockOverrides || []).filter(
      (ov) => ov.expiresAt && new Date(ov.expiresAt).getTime() > nowMs
    );
  }, [config.graceUnlockOverrides]);

  const handleSaveGraceDays = async () => {
    setSaving(true);
    try {
      const days = Math.max(0, Math.min(15, Number(graceDaysInput) || 0));
      const updated = await saveAccountingConfig(
        { gracePeriodDays: days },
        { id: currentUser.id, name: currentUser.name || currentUser.email },
        `Updated month-end grace window to ${days} day(s)`
      );
      onConfigUpdated(updated);
      toast.success(`Grace window set to ${days} day(s) after month-end`);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to update grace period');
    } finally {
      setSaving(false);
    }
  };

  const handleGrantOverride = async () => {
    const trimmed = overrideReason.trim();
    if (!trimmed) {
      toast.error('Please enter a reason for the temporary Grace Unlock Override.');
      return;
    }
    setSaving(true);
    try {
      const daysNum = Number(overrideDurationDays) === 3 ? 3 : 2;
      const expiresAt = new Date(Date.now() + daysNum * 86_400_000).toISOString();
      const targetUser = users.find((u) => u.id === overrideUserId);
      const updated = await grantGraceUnlockOverride(
        {
          month: overrideMonth,
          grantedToUserId: targetUser?.id,
          grantedToName: targetUser?.name || targetUser?.email || 'All Staff',
          branch,
          expiresAt,
          grantedBy: currentUser.id,
          grantedByName: currentUser.name || currentUser.email,
          reason: trimmed,
        },
        { id: currentUser.id, name: currentUser.name || currentUser.email }
      );
      onConfigUpdated(updated);
      setOverrideReason('');
      toast.success(`Granted ${daysNum}-day unlock override for ${overrideMonth}`);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to grant Grace Unlock Override');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleErpMode = async () => {
    if (!canToggleErpMode) return;
    setSaving(true);
    try {
      const nextMode = !config.enableFullErpMode;
      const updated = await saveAccountingConfig(
        { enableFullErpMode: nextMode },
        { id: currentUser.id, name: currentUser.name || currentUser.email },
        nextMode ? 'Enabled Full ERP Mode (OPEX, P&L, 14% VAT)' : 'Switched to CRM Finance Mode'
      );
      onConfigUpdated(updated);
      toast.success(
        nextMode
          ? 'Full ERP Mode enabled (OPEX, P&L, 14% VAT, Payroll now visible)'
          : 'CRM Finance Mode enabled (OPEX, P&L, and Tax modules hidden)'
      );
    } catch (err: any) {
      toast.error(err?.message || 'Failed to toggle Accounting Scope Mode');
    } finally {
      setSaving(false);
    }
  };

  const journal = useMemo(
    () =>
      generateJournalEntries({
        month,
        branch,
        pnl,
        vatSummary,
        opexExpenses,
        creditNotes,
        chartOfAccounts: coaDraft,
      }),
    [month, branch, pnl, vatSummary, opexExpenses, creditNotes, coaDraft]
  );

  const handleSetLockDate = async (nextLock: string | null) => {
    setSaving(true);
    try {
      const updated = await saveAccountingConfig(
        {
          lockedThroughDate: nextLock,
          lockedBy: nextLock ? currentUser.id : '',
          lockedByName: nextLock ? currentUser.name || currentUser.email : '',
          lockedAt: nextLock ? new Date().toISOString() : '',
        },
        { id: currentUser.id, name: currentUser.name || currentUser.email },
        nextLock ? `Locked accounting period through ${nextLock}` : 'Unlocked accounting period'
      );
      onConfigUpdated(updated);
      toast.success(nextLock ? `Books locked through ${nextLock}` : 'Accounting period unlocked');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to update period lock');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveRatesAndCoa = async () => {
    setSaving(true);
    try {
      const updated = await saveAccountingConfig(
        {
          defaultVatRate: Number(vatRate) || 14,
          posMdrPercent: Number(posMdr) || 0,
          bnplFeePercents: {
            ValU: Number(valuFee) || 0,
            Sympl: Number(symplFee) || 0,
            Souhoola: Number(souhoolaFee) || 0,
          },
          chartOfAccounts: coaDraft,
        },
        { id: currentUser.id, name: currentUser.name || currentUser.email },
        'Updated Chart of Accounts and MDR/VAT rates'
      );
      onConfigUpdated(updated);
      toast.success('Chart of Accounts & fee settings saved');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to save config');
    } finally {
      setSaving(false);
    }
  };

  const handleExportJournalCsv = () => {
    downloadCSV(formatJournalEntriesCsv(journal.lines), `erp_journal_${month}_${branch}.csv`);
  };

  const handleExportJournalXlsx = async () => {
    const XLSX = await import('xlsx');
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(
      journal.lines.map((l) => ({
        Date: l.date,
        Reference: l.reference,
        Account_Code: l.accountCode,
        Account_Name: l.accountName,
        Description: l.description,
        Branch: l.branch,
        Debit_LE: l.debit,
        Credit_LE: l.credit,
      }))
    );
    XLSX.utils.book_append_sheet(wb, ws, `Journal ${month}`);
    XLSX.writeFile(wb, `INZAN_ERP_Journal_${month}.xlsx`);
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="border-border/70">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-bold flex items-center gap-2">
              {config.lockedThroughDate ? <Lock className="h-4 w-4 text-rose-500" /> : <Unlock className="h-4 w-4 text-emerald-500" />}
              Month-End Accounting Period Lock
            </CardTitle>
            <CardDescription className="text-xs">
              Prevents staff from backdating, editing, or deleting transactions on or before the closed date (InstaPay/POS reconciliation remains allowed).
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="p-3 rounded-xl border bg-muted/30 flex items-center justify-between text-xs">
              <span>Current Lock Status</span>
              {config.lockedThroughDate ? (
                <Badge variant="destructive">Locked through {config.lockedThroughDate}</Badge>
              ) : (
                <Badge variant="outline">Unlocked</Badge>
              )}
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <div className="space-y-1 flex-1 min-w-[160px]">
                <Label className="text-xs">Lock Books Through Date (Inclusive)</Label>
                <Input type="date" value={lockDateInput} onChange={(e) => setLockDateInput(e.target.value)} className="h-9" />
              </div>
              <Button
                type="button"
                disabled={!canLockPeriod || saving}
                onClick={() => handleSetLockDate(lockDateInput)}
                className="h-9"
              >
                <Lock className="h-3.5 w-3.5 mr-1.5" /> Close Period
              </Button>
              {config.lockedThroughDate && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={!canLockPeriod || saving}
                  onClick={() => handleSetLockDate(null)}
                  className="h-9"
                >
                  <Unlock className="h-3.5 w-3.5 mr-1.5" /> Unlock
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        <Card className="border-border/70">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-bold flex items-center gap-2">
              <Clock className="h-4 w-4 text-primary" />
              Month-End Grace Window &amp; Manager Unlock Override
            </CardTitle>
            <CardDescription className="text-xs">
              Non-Finance/non-GM staff can only enter or modify prior-month transactions within the grace days unless granted a 2–3 day Manager/GM override.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-end gap-2">
              <div className="space-y-1 w-40">
                <Label className="text-xs">Grace Period (Days)</Label>
                <Input
                  type="number"
                  min={0}
                  max={15}
                  value={graceDaysInput}
                  onChange={(e) => setGraceDaysInput(e.target.value)}
                  className="h-8 text-xs font-mono"
                />
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!canGrantOverride || saving}
                onClick={handleSaveGraceDays}
                className="h-8"
              >
                <Save className="h-3.5 w-3.5 mr-1" /> Save Grace Days
              </Button>
            </div>

            <div className="border-t pt-3 space-y-2">
              <div className="text-xs font-semibold">Grant Temporary Unlock Override</div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <Input
                  type="month"
                  value={overrideMonth}
                  onChange={(e) => setOverrideMonth(e.target.value)}
                  className="h-8 text-xs font-mono"
                />
                <select
                  value={overrideUserId}
                  onChange={(e) => setOverrideUserId(e.target.value)}
                  className="h-8 rounded-md border bg-background px-2 text-xs"
                >
                  <option value="ALL">All Staff</option>
                  {users.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name || u.email}
                    </option>
                  ))}
                </select>
                <select
                  value={overrideDurationDays}
                  onChange={(e) => setOverrideDurationDays(e.target.value === '3' ? '3' : '2')}
                  className="h-8 rounded-md border bg-background px-2 text-xs"
                >
                  <option value="2">2 Days Override</option>
                  <option value="3">3 Days Override</option>
                </select>
              </div>
              <div className="flex flex-wrap gap-2">
                <Input
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                  placeholder="Mandatory reason (e.g. Late corporate invoice verification)"
                  className="h-8 text-xs flex-1 min-w-[200px]"
                />
                <Button
                  type="button"
                  size="sm"
                  disabled={!canGrantOverride || saving}
                  onClick={handleGrantOverride}
                  className="h-8"
                >
                  <ShieldCheck className="h-3.5 w-3.5 mr-1" /> Grant Unlock
                </Button>
              </div>
            </div>

            {activeOverrides.length > 0 && (
              <div className="space-y-1 pt-1">
                <div className="text-[11px] font-semibold text-muted-foreground">Active Overrides</div>
                <div className="flex flex-wrap gap-1.5">
                  {activeOverrides.map((ov) => (
                    <Badge key={ov.id} variant="outline" className="text-[10px] border-emerald-500/40 text-emerald-500">
                      {ov.month} · {ov.grantedToName || 'All Staff'} · exp {String(ov.expiresAt).slice(0, 10)} ({ov.reason})
                    </Badge>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Card className="border-border/70">
        <CardHeader className="pb-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-sm font-bold flex items-center gap-2">
                Accounting Scope Mode
                <Badge variant={isFullErpMode ? 'default' : 'outline'} className="text-[10px]">
                  {isFullErpMode ? 'Full ERP Enabled' : 'CRM Finance Only (Default)'}
                </Badge>
              </CardTitle>
              <CardDescription className="text-xs">
                Per Accounting scope, Expenses (OPEX), Monthly P&amp;L, 14% VAT, Deferred Revenue, and Payroll remain hidden unless GM/SuperAdmin enables Full ERP Mode.
              </CardDescription>
            </div>
            {canToggleErpMode && (
              <Button
                type="button"
                size="sm"
                variant={isFullErpMode ? 'outline' : 'default'}
                disabled={saving}
                onClick={handleToggleErpMode}
              >
                {isFullErpMode ? 'Hide Full ERP Modules' : 'Enable Full ERP Mode'}
              </Button>
            )}
          </div>
        </CardHeader>
      </Card>

      {isFullErpMode && (
        <>
        <Card className="border-border/70">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-bold">Tax &amp; Merchant Fee Rates</CardTitle>
            <CardDescription className="text-xs">Used across P&amp;L MDR deductions, VAT return &amp; BNPL net settlement estimates</CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            <div className="space-y-1">
              <Label className="text-[11px]">Egypt VAT %</Label>
              <Input type="number" step="0.1" value={vatRate} onChange={(e) => setVatRate(e.target.value)} className="h-8 text-xs font-mono" />
            </div>
            <div className="space-y-1">
              <Label className="text-[11px]">POS Visa MDR %</Label>
              <Input type="number" step="0.1" value={posMdr} onChange={(e) => setPosMdr(e.target.value)} className="h-8 text-xs font-mono" />
            </div>
            <div className="space-y-1">
              <Label className="text-[11px]">ValU Fee %</Label>
              <Input type="number" step="0.1" value={valuFee} onChange={(e) => setValuFee(e.target.value)} className="h-8 text-xs font-mono" />
            </div>
            <div className="space-y-1">
              <Label className="text-[11px]">Sympl Fee %</Label>
              <Input type="number" step="0.1" value={symplFee} onChange={(e) => setSymplFee(e.target.value)} className="h-8 text-xs font-mono" />
            </div>
            <div className="space-y-1">
              <Label className="text-[11px]">Souhoola Fee %</Label>
              <Input type="number" step="0.1" value={souhoolaFee} onChange={(e) => setSouhoolaFee(e.target.value)} className="h-8 text-xs font-mono" />
            </div>
            <div className="flex items-end">
              <Button type="button" size="sm" onClick={handleSaveRatesAndCoa} disabled={saving} className="w-full h-8">
                <Save className="h-3.5 w-3.5 mr-1" /> Save Rates &amp; COA
              </Button>
            </div>
          </CardContent>
        </Card>

      <Card className="border-border/70">
        <CardHeader className="pb-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-sm font-bold flex items-center gap-2">
                Double-Entry ERP Journal Export ({month})
                <Badge variant={journal.isBalanced ? 'default' : 'destructive'} className="text-[10px]">
                  <CheckCircle2 className="h-3 w-3 mr-1" />
                  {journal.isBalanced ? 'Balanced' : 'Out of Balance'}
                </Badge>
              </CardTitle>
              <CardDescription className="text-xs font-mono">
                Total Debits: {journal.totalDebits.toLocaleString()} LE · Total Credits: {journal.totalCredits.toLocaleString()} LE
              </CardDescription>
            </div>
            {canExportJournals && (
              <div className="flex gap-2">
                <Button type="button" variant="outline" size="sm" onClick={handleExportJournalCsv}>
                  <Download className="h-3.5 w-3.5 mr-1" /> Export CSV
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={handleExportJournalXlsx}>
                  <FileSpreadsheet className="h-3.5 w-3.5 mr-1" /> Export Excel
                </Button>
              </div>
            )}
          </div>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Ref</TableHead>
                <TableHead>Code</TableHead>
                <TableHead>Account</TableHead>
                <TableHead>Description</TableHead>
                <TableHead className="text-right">Debit</TableHead>
                <TableHead className="text-right">Credit</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {journal.lines.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center text-xs text-muted-foreground py-6">
                    No journal entries generated for {month}.
                  </TableCell>
                </TableRow>
              ) : (
                journal.lines.slice(0, 120).map((line, i) => (
                  <TableRow key={`${line.reference}_${line.accountCode}_${i}`}>
                    <TableCell className="text-xs font-mono">{line.date}</TableCell>
                    <TableCell className="text-xs font-mono">{line.reference}</TableCell>
                    <TableCell className="text-xs font-mono font-bold">{line.accountCode}</TableCell>
                    <TableCell className="text-xs">{line.accountName}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{line.description}</TableCell>
                    <TableCell className="text-xs font-mono text-right">{line.debit > 0 ? line.debit.toLocaleString() : '—'}</TableCell>
                    <TableCell className="text-xs font-mono text-right">{line.credit > 0 ? line.credit.toLocaleString() : '—'}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card className="border-border/70">
        <CardHeader className="pb-2">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-sm font-bold">Chart of Accounts Mapping (QuickBooks / Xero / Odoo / Zoho / Daftra)</CardTitle>
            <Button type="button" size="sm" variant="outline" onClick={handleSaveRatesAndCoa} disabled={saving}>
              <Save className="h-3.5 w-3.5 mr-1" /> Save Account Codes
            </Button>
          </div>
        </CardHeader>
        <CardContent className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
          {coaDraft.map((acct, idx) => (
            <div key={acct.key} className="p-2 rounded-lg border flex items-center gap-2 text-xs">
              <Input
                value={acct.code}
                onChange={(e) => {
                  const val = e.target.value;
                  setCoaDraft((prev) => prev.map((row, rIdx) => (rIdx === idx ? { ...row, code: val } : row)));
                }}
                className="h-7 w-16 font-mono text-xs"
              />
              <Input
                value={acct.name}
                onChange={(e) => {
                  const val = e.target.value;
                  setCoaDraft((prev) => prev.map((row, rIdx) => (rIdx === idx ? { ...row, name: val } : row)));
                }}
                className="h-7 flex-1 text-xs"
              />
              <Badge variant="outline" className="text-[10px] shrink-0">{acct.type}</Badge>
            </div>
          ))}
        </CardContent>
      </Card>
        </>
      )}
    </div>
  );
}
