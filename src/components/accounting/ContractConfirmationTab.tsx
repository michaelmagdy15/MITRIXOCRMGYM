import React, { useMemo, useState } from 'react';
import type { Client, Package, Payment, User } from '../../types';
import {
  canAccountingConfirmPayment,
  getOfficialPackagePrice,
  getPaymentDateYmd,
  getPaymentIssueYmd,
  hasPaymentDiscount,
  isPaymentComplimentaryZero,
} from '../../utils/accountingWorkflow';
import { getEffectivePaymentCollected } from '../../utils/pricing';
import { isFinanceOrAccountantUser, isGeneralManagerOrCEO } from '../../utils/permissions';
import { getPreferredMemberCode } from '../../constants';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  CheckCircle2,
  Clock,
  Download,
  FileCheck2,
  Gift,
  Search,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';

interface ContractConfirmationTabProps {
  payments: Payment[];
  packages: Package[];
  clients: Client[];
  users: User[];
  currentUser: User | null | undefined;
  branch: string;
  month: string;
  onUpdatePayment: (id: string, updates: Partial<Payment>) => Promise<void>;
}

type DateBasis = 'issue' | 'payment';
type PeriodFilter = 'daily' | 'weekly' | 'monthly' | 'custom';
type StatusFilter =
  | 'all'
  | 'pending'
  | 'awaiting_gm'
  | 'confirmed'
  | 'complimentary'
  | 'rejected';

const formatEgp = (amount: number) => `${Math.round(Number(amount || 0)).toLocaleString()} EGP`;

function getTenderSplit(payment: Payment): { cash: number; card: number; instapay: number; other: number } {
  const isComp = isPaymentComplimentaryZero(payment);
  const collected = isComp ? 0 : getEffectivePaymentCollected(payment);
  const res = { cash: 0, card: 0, instapay: 0, other: 0 };
  if (isComp || collected <= 0) return res;

  if (Array.isArray(payment.paymentTenders) && payment.paymentTenders.length > 0) {
    for (const t of payment.paymentTenders) {
      const amt = Number(t.amount || 0);
      if (amt <= 0) continue;
      if (t.method === 'Cash') res.cash += amt;
      else if (t.method === 'Credit Card') res.card += amt;
      else if (t.method === 'Instapay') res.instapay += amt;
      else res.other += amt;
    }
    return res;
  }

  if (payment.method === 'Cash') res.cash += collected;
  else if (payment.method === 'Credit Card') res.card += collected;
  else if (payment.method === 'Instapay') res.instapay += collected;
  else res.other += collected;
  return res;
}

export function ContractConfirmationTab({
  payments,
  packages,
  clients,
  users,
  currentUser,
  branch,
  month,
  onUpdatePayment,
}: ContractConfirmationTabProps) {
  const todayYmd = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const weekStartYmd = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - 6);
    return d.toISOString().slice(0, 10);
  }, []);

  const [dateBasis, setDateBasis] = useState<DateBasis>('issue');
  const [periodFilter, setPeriodFilter] = useState<PeriodFilter>('monthly');
  const [customFrom, setCustomFrom] = useState(() => `${month}-01`);
  const [customTo, setCustomTo] = useState(todayYmd);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [methodFilter, setMethodFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const canConfirmAccounting =
    isFinanceOrAccountantUser(currentUser) ||
    isGeneralManagerOrCEO(currentUser) ||
    currentUser?.role === 'super_admin' ||
    currentUser?.role === 'crm_admin';
  const canGmApproveDiscount =
    isGeneralManagerOrCEO(currentUser) || currentUser?.role === 'super_admin';

  const clientById = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients]);
  const userById = useMemo(() => new Map(users.map((u) => [u.id, u.name || u.email])), [users]);

  const filteredPayments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return payments
      .filter((p) => {
        if ((p as any).deleted_at || p.status === 'failed') return false;
        if (branch !== 'ALL' && p.branch && p.branch !== branch) return false;

        const ymd = dateBasis === 'issue' ? getPaymentIssueYmd(p) : getPaymentDateYmd(p);
        if (!ymd) return false;

        if (periodFilter === 'daily' && ymd !== todayYmd) return false;
        if (periodFilter === 'weekly' && (ymd < weekStartYmd || ymd > todayYmd)) return false;
        if (periodFilter === 'monthly' && !ymd.startsWith(month)) return false;
        if (periodFilter === 'custom') {
          if (customFrom && ymd < customFrom) return false;
          if (customTo && ymd > customTo) return false;
        }

        if (methodFilter !== 'ALL') {
          const hasTender =
            p.method === methodFilter ||
            (Array.isArray(p.paymentTenders) && p.paymentTenders.some((t) => t.method === methodFilter));
          if (!hasTender) return false;
        }

        const isComp = isPaymentComplimentaryZero(p);
        const isPendingGm = p.discountApprovalStatus === 'pending_gm';
        const isRejected = p.discountApprovalStatus === 'rejected';

        if (statusFilter === 'pending' && p.accountingConfirmed) return false;
        if (statusFilter === 'awaiting_gm' && !isPendingGm) return false;
        if (statusFilter === 'confirmed' && !p.accountingConfirmed) return false;
        if (statusFilter === 'complimentary' && !isComp) return false;
        if (statusFilter === 'rejected' && !isRejected) return false;

        if (q) {
          const clientObj = clientById.get(p.client_id);
          const safeCode = clientObj
            ? getPreferredMemberCode(clientObj)
            : String(p.memberId || '').trim();
          const repName =
            p.salesName ||
            (p.sales_rep_id ? userById.get(p.sales_rep_id) : '') ||
            '';
          const hay = [
            p.client_name,
            safeCode,
            p.packageType,
            repName,
            p.coachName || p.coach_name || '',
            p.transactionRef || '',
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }

        return true;
      })
      .sort((a, b) => getPaymentIssueYmd(b).localeCompare(getPaymentIssueYmd(a)));
  }, [
    payments,
    branch,
    dateBasis,
    periodFilter,
    todayYmd,
    weekStartYmd,
    month,
    customFrom,
    customTo,
    methodFilter,
    statusFilter,
    searchQuery,
    clientById,
    userById,
  ]);

  const kpis = useMemo(() => {
    let cash = 0;
    let card = 0;
    let instapay = 0;
    let other = 0;
    let pendingCount = 0;
    let awaitingGmCount = 0;
    let complimentaryCount = 0;
    let confirmedCount = 0;

    for (const p of filteredPayments) {
      const split = getTenderSplit(p);
      cash += split.cash;
      card += split.card;
      instapay += split.instapay;
      other += split.other;

      if (p.accountingConfirmed) confirmedCount += 1;
      else pendingCount += 1;

      if (p.discountApprovalStatus === 'pending_gm') awaitingGmCount += 1;
      if (isPaymentComplimentaryZero(p)) complimentaryCount += 1;
    }

    return {
      cash,
      card,
      instapay,
      other,
      total: cash + card + instapay + other,
      pendingCount,
      awaitingGmCount,
      complimentaryCount,
      confirmedCount,
    };
  }, [filteredPayments]);

  const handleConfirmToggle = async (p: Payment) => {
    setActionError(null);
    if (!canConfirmAccounting) {
      setActionError('Only Accounting / Finance staff or GM can confirm contracts.');
      return;
    }

    if (!p.accountingConfirmed) {
      const check = canAccountingConfirmPayment(p);
      if (!check.allowed) {
        setActionError(check.reason || 'Discounted contract requires GM approval first.');
        return;
      }
    }

    setBusyId(p.id);
    try {
      const nextConfirmed = !p.accountingConfirmed;
      await onUpdatePayment(p.id, {
        accountingConfirmed: nextConfirmed,
        accountingConfirmedBy: nextConfirmed ? currentUser?.name || currentUser?.email || 'Accounting' : null,
        accountingConfirmedAt: nextConfirmed ? new Date().toISOString() : null,
      });
    } catch (err: any) {
      setActionError(err?.message || 'Failed to update confirmation status.');
    } finally {
      setBusyId(null);
    }
  };

  const handleGmDiscountDecision = async (p: Payment, decision: 'approved' | 'rejected') => {
    setActionError(null);
    if (!canGmApproveDiscount) {
      setActionError('Only the General Manager or CEO can approve or reject contract discounts.');
      return;
    }

    let reasonText: string | null = null;
    if (decision === 'rejected') {
      reasonText = window.prompt('Enter GM rejection reason (shown to Accounting & Sales):', 'Discount not authorized');
      if (reasonText === null) return;
    }

    setBusyId(p.id);
    try {
      await onUpdatePayment(p.id, {
        discountApprovalStatus: decision,
        discountApprovedBy: currentUser?.name || currentUser?.email || 'GM',
        discountApprovedAt: new Date().toISOString(),
        discountRejectionReason: decision === 'rejected' ? reasonText || 'Rejected by GM' : null,
        ...(decision === 'rejected' ? { accountingConfirmed: false } : {}),
      });
    } catch (err: any) {
      setActionError(err?.message || 'Failed to record GM discount decision.');
    } finally {
      setBusyId(null);
    }
  };

  const handleExportExcel = async () => {
    const XLSX = await import('xlsx');
    const rows = filteredPayments.map((p) => {
      const clientObj = clientById.get(p.client_id);
      const memberCode = clientObj
        ? getPreferredMemberCode(clientObj)
        : String(p.memberId || '').replace(/^#/, '');
      const officialPrice = getOfficialPackagePrice(p, packages);
      const collected = isPaymentComplimentaryZero(p) ? 0 : getEffectivePaymentCollected(p);
      const variance = Math.max(0, officialPrice - collected);
      const repName = p.salesName || (p.sales_rep_id ? userById.get(p.sales_rep_id) : '') || '';
      const split = getTenderSplit(p);

      return {
        'Issue Date': getPaymentIssueYmd(p),
        'Payment Date': getPaymentDateYmd(p),
        'Member ID': memberCode,
        'Member Name': p.client_name,
        Package: p.packageType,
        Branch: p.branch || '',
        'Sales Rep': repName,
        Coach: p.coachName || p.coach_name || '',
        'Official Price (EGP)': officialPrice,
        'Recorded Paid (EGP)': collected,
        'Discount Variance (EGP)': variance,
        'Cash (EGP)': split.cash,
        'Credit Card (EGP)': split.card,
        'InstaPay (EGP)': split.instapay,
        'Other (EGP)': split.other,
        Method: p.method,
        'GM Discount Gate': p.discountApprovalStatus || 'not_required',
        'Accounting Confirmed': p.accountingConfirmed ? 'YES' : 'PENDING',
        'Confirmed By': p.accountingConfirmedBy || '',
        Notes: p.notes || '',
      };
    });

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, 'Contract Queue');
    XLSX.writeFile(wb, `INZAN_Contract_Confirmations_${month}.xlsx`);
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        <Card className="bg-emerald-500/5 border-emerald-500/20">
          <CardContent className="p-3.5">
            <p className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">Cash</p>
            <p className="text-lg font-bold mt-1">{formatEgp(kpis.cash)}</p>
          </CardContent>
        </Card>
        <Card className="bg-blue-500/5 border-blue-500/20">
          <CardContent className="p-3.5">
            <p className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">Credit Card</p>
            <p className="text-lg font-bold mt-1">{formatEgp(kpis.card)}</p>
          </CardContent>
        </Card>
        <Card className="bg-violet-500/5 border-violet-500/20">
          <CardContent className="p-3.5">
            <p className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">InstaPay</p>
            <p className="text-lg font-bold mt-1">{formatEgp(kpis.instapay)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5">
            <p className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">Pending Confirm</p>
            <p className="text-lg font-bold mt-1 text-amber-500">{kpis.pendingCount}</p>
            <p className="text-[11px] text-muted-foreground">{kpis.confirmedCount} confirmed</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5">
            <p className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">GM Discount Wait</p>
            <p className="text-lg font-bold mt-1 text-orange-500">{kpis.awaitingGmCount}</p>
            <p className="text-[11px] text-muted-foreground">Blocked until GM ok</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5">
            <p className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">Complimentary (0 LE)</p>
            <p className="text-lg font-bold mt-1">{kpis.complimentaryCount}</p>
            <p className="text-[11px] text-muted-foreground">Total: {formatEgp(kpis.total)}</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                <FileCheck2 className="w-4 h-4 text-primary" />
                Contract Confirmation & Daily Income Queue
              </CardTitle>
              <CardDescription>
                Sorted by contract issue date. Discounted and complimentary deals require GM approval before Accounting confirmation.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" onClick={handleExportExcel}>
                <Download className="w-3.5 h-3.5 mr-1.5" />
                Export Queue (.xlsx)
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-md border p-0.5 bg-muted/40 text-xs">
              <button
                type="button"
                onClick={() => setDateBasis('issue')}
                className={`px-2.5 py-1 rounded ${dateBasis === 'issue' ? 'bg-background shadow font-semibold' : 'text-muted-foreground'}`}
              >
                Issue Date (Default)
              </button>
              <button
                type="button"
                onClick={() => setDateBasis('payment')}
                className={`px-2.5 py-1 rounded ${dateBasis === 'payment' ? 'bg-background shadow font-semibold' : 'text-muted-foreground'}`}
              >
                Payment Date
              </button>
            </div>

            <div className="inline-flex rounded-md border p-0.5 bg-muted/40 text-xs">
              {(['daily', 'weekly', 'monthly', 'custom'] as PeriodFilter[]).map((pf) => (
                <button
                  key={pf}
                  type="button"
                  onClick={() => setPeriodFilter(pf)}
                  className={`px-2.5 py-1 rounded capitalize ${periodFilter === pf ? 'bg-background shadow font-semibold' : 'text-muted-foreground'}`}
                >
                  {pf}
                </button>
              ))}
            </div>

            {periodFilter === 'custom' && (
              <div className="flex items-center gap-1.5 text-xs">
                <Input
                  type="date"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  className="h-8 w-36 text-xs"
                />
                <span className="text-muted-foreground">to</span>
                <Input
                  type="date"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                  className="h-8 w-36 text-xs"
                />
              </div>
            )}

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
              className="h-8 rounded-md border bg-background px-2.5 text-xs"
            >
              <option value="all">All Statuses</option>
              <option value="pending">Pending Confirmation</option>
              <option value="awaiting_gm">Awaiting GM Discount Approval</option>
              <option value="confirmed">Accounting Confirmed</option>
              <option value="complimentary">Complimentary (0 LE)</option>
              <option value="rejected">GM Rejected</option>
            </select>

            <select
              value={methodFilter}
              onChange={(e) => setMethodFilter(e.target.value)}
              className="h-8 rounded-md border bg-background px-2.5 text-xs"
            >
              <option value="ALL">All Methods</option>
              <option value="Cash">Cash</option>
              <option value="Credit Card">Credit Card</option>
              <option value="Instapay">InstaPay</option>
              <option value="Bank Transfer">Bank Transfer</option>
              <option value="ValU">ValU</option>
            </select>

            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-2.5" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search member, ID, package, sales rep..."
                className="h-8 pl-8 text-xs"
              />
            </div>
          </div>

          {actionError && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>{actionError}</span>
            </div>
          )}

          <div className="rounded-md border overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-muted/50 text-muted-foreground">
                <tr>
                  <th className="text-left px-2 py-2 font-semibold whitespace-nowrap">Issue / Pay Date</th>
                  <th className="text-left px-2 py-2 font-semibold">Member</th>
                  <th className="text-left px-2 py-2 font-semibold">Package &amp; Rep</th>
                  <th className="hidden xl:table-cell text-right px-2 py-2 font-semibold whitespace-nowrap">Official</th>
                  <th className="text-right px-2 py-2 font-semibold whitespace-nowrap">Recorded</th>
                  <th className="text-left px-2 py-2 font-semibold whitespace-nowrap">Tender Split</th>
                  <th className="text-left px-2 py-2 font-semibold">Discount / Gate</th>
                  <th className="text-right px-2 py-2 font-semibold whitespace-nowrap">Confirm</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {filteredPayments.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="p-6 text-center text-muted-foreground">
                      No contracts match the selected period and filters.
                    </td>
                  </tr>
                ) : (
                  filteredPayments.map((p) => {
                    const issueYmd = getPaymentIssueYmd(p);
                    const payYmd = getPaymentDateYmd(p);
                    const isBackdated = Boolean(issueYmd && payYmd && issueYmd !== payYmd);
                    const clientObj = clientById.get(p.client_id);
                    const memberCode = clientObj
                      ? getPreferredMemberCode(clientObj)
                      : String(p.memberId || '').replace(/^#/, '');
                    const officialPrice = getOfficialPackagePrice(p, packages);
                    const isComp = isPaymentComplimentaryZero(p);
                    const collected = isComp ? 0 : getEffectivePaymentCollected(p);
                    const discounted = hasPaymentDiscount(p);
                    const variance = Math.max(0, officialPrice - collected);
                    const repName =
                      p.salesName ||
                      (p.sales_rep_id ? userById.get(p.sales_rep_id) : '') ||
                      'Unassigned';
                    const split = getTenderSplit(p);
                    const confirmGuard = canAccountingConfirmPayment(p);

                    return (
                      <tr key={p.id} className="hover:bg-muted/30">
                        <td className="px-2 py-2 whitespace-nowrap">
                          <div className="font-medium">{issueYmd || '—'}</div>
                          {isBackdated && (
                            <Badge variant="outline" className="text-[10px] mt-0.5 border-amber-500/40 text-amber-500">
                              Paid {payYmd}
                            </Badge>
                          )}
                        </td>
                        <td className="px-2 py-2">
                          <div className="font-semibold">{p.client_name}</div>
                          {memberCode && (
                            <div className="text-[11px] text-muted-foreground font-mono">#{memberCode}</div>
                          )}
                        </td>
                        <td className="px-2 py-2">
                          <div className="font-medium">{p.packageType}</div>
                          <div className="text-[11px] text-muted-foreground">
                            Rep: {repName}
                            {(p.coachName || p.coach_name) ? ` • Coach: ${p.coachName || p.coach_name}` : ''}
                          </div>
                        </td>
                        <td className="hidden xl:table-cell px-2 py-2 text-right whitespace-nowrap text-muted-foreground">
                          {formatEgp(officialPrice)}
                        </td>
                        <td className="px-2 py-2 text-right whitespace-nowrap font-bold">
                          {isComp ? (
                            <Badge className="bg-emerald-500/15 text-emerald-500 border-emerald-500/30">
                              <Gift className="w-3 h-3 mr-1" /> 0 EGP
                            </Badge>
                          ) : (
                            <span>{formatEgp(collected)}</span>
                          )}
                          <div className="xl:hidden text-[10px] text-muted-foreground font-normal">
                            List: {formatEgp(officialPrice)}
                          </div>
                          {variance > 0 && !isComp && (
                            <div className="text-[10px] text-amber-500 font-normal">-{formatEgp(variance)}</div>
                          )}
                        </td>
                        <td className="px-2 py-2 whitespace-nowrap">
                          {isComp ? (
                            <span className="text-muted-foreground">Complimentary</span>
                          ) : (
                            <div className="space-y-0.5 text-[11px]">
                              {split.cash > 0 && <div>Cash: {formatEgp(split.cash)}</div>}
                              {split.card > 0 && <div>Card: {formatEgp(split.card)}</div>}
                              {split.instapay > 0 && <div>InstaPay: {formatEgp(split.instapay)}</div>}
                              {split.other > 0 && <div>{p.method}: {formatEgp(split.other)}</div>}
                            </div>
                          )}
                        </td>
                        <td className="px-2 py-2">
                          {!discounted ? (
                            <span className="text-muted-foreground text-[11px]">Standard Rate</span>
                          ) : p.discountApprovalStatus === 'pending_gm' ? (
                            <div className="space-y-1">
                              <Badge variant="outline" className="border-orange-500/50 text-orange-500 text-[10px]">
                                <Clock className="w-3 h-3 mr-1" /> Pending GM Approval
                              </Badge>
                              {p.discountReason && (
                                <div className="text-[10px] text-muted-foreground max-w-[180px] truncate" title={p.discountReason}>
                                  {p.discountReason}
                                </div>
                              )}
                              {canGmApproveDiscount && (
                                <div className="flex items-center gap-1 pt-0.5">
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="h-6 px-2 text-[10px] border-emerald-500/40 text-emerald-500"
                                    disabled={busyId === p.id}
                                    onClick={() => handleGmDiscountDecision(p, 'approved')}
                                  >
                                    <ShieldCheck className="w-3 h-3 mr-1" /> GM Approve
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="h-6 px-2 text-[10px] border-destructive/40 text-destructive"
                                    disabled={busyId === p.id}
                                    onClick={() => handleGmDiscountDecision(p, 'rejected')}
                                  >
                                    <XCircle className="w-3 h-3 mr-1" /> Reject
                                  </Button>
                                </div>
                              )}
                            </div>
                          ) : p.discountApprovalStatus === 'rejected' ? (
                            <div>
                              <Badge variant="outline" className="border-destructive/50 text-destructive text-[10px]">
                                GM Rejected
                              </Badge>
                              {p.discountRejectionReason && (
                                <div className="text-[10px] text-destructive mt-0.5">{p.discountRejectionReason}</div>
                              )}
                            </div>
                          ) : (
                            <div>
                              <Badge variant="outline" className="border-emerald-500/40 text-emerald-500 text-[10px]">
                                GM Approved
                              </Badge>
                              {p.discountApprovedBy && (
                                <div className="text-[10px] text-muted-foreground mt-0.5">By {p.discountApprovedBy}</div>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="px-2 py-2 text-right whitespace-nowrap">
                          <div className="flex flex-col items-end gap-1">
                            <Button
                              type="button"
                              size="sm"
                              variant={p.accountingConfirmed ? 'default' : 'outline'}
                              disabled={
                                busyId === p.id ||
                                !canConfirmAccounting ||
                                (!p.accountingConfirmed && !confirmGuard.allowed)
                              }
                              title={
                                !p.accountingConfirmed && !confirmGuard.allowed
                                  ? confirmGuard.reason
                                  : undefined
                              }
                              onClick={() => handleConfirmToggle(p)}
                              className="h-7 px-2.5 text-[11px]"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                              {p.accountingConfirmed ? 'Confirmed' : 'Confirm Contract'}
                            </Button>
                            {p.accountingConfirmed && p.accountingConfirmedBy && (
                              <span className="text-[10px] text-muted-foreground">
                                {p.accountingConfirmedBy}
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
