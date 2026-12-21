import { useState, useMemo } from 'react';
import { useAppContext } from '../context';


import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { format, parseISO, isBefore, addDays, differenceInDays, startOfDay } from 'date-fns';
import { Client, Payment, PaymentMethodType, PaymentTenderLeg } from '../types';
import { resolveUserDisplay } from '../utils/resolveUserDisplay';
import { isStrictlyScopedSalesRep, isClientOwnedBySalesRep } from '../utils/permissions';
import { AlertTriangle, Clock, Phone, DollarSign, User, Calendar, RotateCcw } from 'lucide-react';
import { computeMemberGlobalStatus } from '../utils/memberLifecycle';
import { SplitTenderBuilder } from './SplitTenderBuilder';
import CascadingPackageSelector from './CascadingPackageSelector';
import { buildPaymentTenderPayload } from '../utils/paymentTenders';
import { splitInstallmentsEvenly } from '../utils/installmentSplitter';
import { SalesSmartFiltersBar } from './sales/SalesSmartFiltersBar';
import {
  EMPTY_SALES_SMART_FILTERS,
  extractUniqueSourcesAndBranches,
  hasActiveExpiryFilter,
  matchesSalesSmartFilters,
  type SalesSmartFilterState,
} from '../utils/salesSmartFilters';

export default function RenewalPipeline() {
  const {
    clients,
    updateClient,
    addComment,
    currentUser,
    addPayment,
    users,
    branding, coaches, packages,
    setActiveClientId
  } = useAppContext();


  const activePackages = useMemo(
    () =>
      packages.filter(
        (p) =>
          p.status !== 'Hold' &&
          (p.status as string) !== 'Inactive' &&
          p.isActive !== false &&
          (p.isActive as any) !== 0 &&
          p.is_active !== false &&
          (p.is_active as any) !== 0 &&
          !p.archivedAt
      ),
    [packages]
  );

  // Dialog states
  const [paymentDialogOpen, setPaymentDialogOpen] = useState(false);
  const [selectedClient, setSelectedClient] = useState<Client | null>(null);
  
  // Payment form states
  const [smartFilters, setSmartFilters] = useState<SalesSmartFilterState>(EMPTY_SALES_SMART_FILTERS);
  const [showSmartFilters, setShowSmartFilters] = useState(false);
  const [amount, setAmount] = useState('');
  const [paidAmount, setPaidAmount] = useState('');
  const [method, setMethod] = useState<Payment['method']>('Cash');
  const [instapayRef, setInstapayRef] = useState('');
  const [tenders, setTenders] = useState<PaymentTenderLeg[]>([{ method: 'Cash', amount: 0 }]);
  const [installmentCount, setInstallmentCount] = useState(2);
  const [firstDueDate, setFirstDueDate] = useState(() => format(addDays(new Date(), 30), 'yyyy-MM-dd'));
  const [packageType, setPackageType] = useState('');
  const [coachName, setCoachName] = useState('');
  const [notes, setNotes] = useState('');
  const [startDate, setStartDate] = useState(format(new Date(), 'yyyy-MM-dd'));

  const findMatchingPipelinePkg = (rawName?: string | null) => {
    const clean = String(rawName || '').trim().toLowerCase();
    if (!clean) return undefined;
    return (
      packages.find((p) => p.name === rawName) ||
      packages.find((p) => String(p.name || '').trim().toLowerCase() === clean) ||
      packages.find((p) => String((p as any).legacyName || '').trim().toLowerCase() === clean) ||
      packages.find(
        (p) =>
          Array.isArray((p as any).searchAliases) &&
          (p as any).searchAliases.some((a: any) => String(a || '').trim().toLowerCase() === clean)
      )
    );
  };

  const now = startOfDay(new Date());

  const safeParseISO = (dateStr: string | undefined): Date | null => {
    if (!dateStr) return null;
    try {
      const d = parseISO(dateStr);
      return isNaN(d.getTime()) ? null : d;
    } catch {
      return null;
    }
  };

  const filterMeta = useMemo(
    () => extractUniqueSourcesAndBranches(clients || []),
    [clients]
  );

  const { expired, urgent, upcoming, expiryWindow } = useMemo(() => {
    const today = startOfDay(new Date());
    const expArr: Client[] = [];
    const urgArr: Client[] = [];
    const upcArr: Client[] = [];
    const winArr: Client[] = [];
    const winActive = hasActiveExpiryFilter(smartFilters);

    for (const c of clients) {
      if (isStrictlyScopedSalesRep(currentUser) && !isClientOwnedBySalesRep(c, currentUser)) continue;
      if (!matchesSalesSmartFilters(c, smartFilters)) continue;
      const s = (c.status || '').toLowerCase().trim();
      if (s === 'merged' || (c as any).mergedInto) continue;
      const lifecycle = computeMemberGlobalStatus(c); if (lifecycle.globalStatus === 'GUEST' || lifecycle.globalStatus === 'HOLD') continue;
      if (winActive) {
        winArr.push(c);
      }
      const expiry = safeParseISO(lifecycle.latestPackageEndDate || c.membershipExpiry);
      if (!expiry) {
        if (c.status === 'Expired') expArr.push(c);
        continue;
      }
      if (isBefore(expiry, today) && !lifecycle.hasActiveOrUpcomingPackage) {
        expArr.push(c);
      } else {
        const diff = differenceInDays(expiry, today);
        if (diff >= 0 && diff <= 7) urgArr.push(c);
        else if (diff > 7 && diff <= 30) upcArr.push(c);
      }
    }

    winArr.sort((a, b) => String(a.membershipExpiry || '').localeCompare(String(b.membershipExpiry || '')));
    return { expired: expArr, urgent: urgArr, upcoming: upcArr, expiryWindow: winArr };
  }, [clients, currentUser, smartFilters]);

  const handleMarkContacted = async (client: Client) => {
    await addComment(client.id, "Contacted regarding renewal", currentUser?.name || 'System');
    await updateClient(client.id, {
      lastContactDate: new Date().toISOString()
    });
  };

  const handleOpenPayment = (client: Client) => {
    setSelectedClient(client);
    const pkg = findMatchingPipelinePkg(client.packageType);
    const resolvedName = pkg?.name || client.packageType || '';
    const pkgPrice = Number(pkg?.price || 0);
    setPackageType(resolvedName);
    setAmount(pkg ? pkgPrice.toString() : '');
    setPaidAmount(pkg ? pkgPrice.toString() : '');
    setMethod('Cash');
    setInstapayRef('');
    setTenders([{ method: 'Cash', amount: pkgPrice }]);
    setInstallmentCount(2);
    setFirstDueDate(format(addDays(new Date(), 30), 'yyyy-MM-dd'));
    setStartDate(format(new Date(), 'yyyy-MM-dd'));
    setPaymentDialogOpen(true);
  };

  const handlePackageChange = (val: string) => {
    const pkg = findMatchingPipelinePkg(val) || activePackages.find(p => p.name === val);
    setPackageType(pkg?.name || val);
    if (pkg) {
      const priceStr = pkg.price.toString();
      setAmount(priceStr);
      setPaidAmount(priceStr);
      setTenders([{ method: (tenders[0]?.method || 'Cash') as PaymentMethodType, amount: pkg.price }]);
    }
  };

  const handleRecordPayment = async () => {
    if (!selectedClient || !packageType) return;

    const netCost = Math.max(0, parseFloat(amount || '0') || 0);
    const paidNow = Math.max(0, Math.min(netCost, parseFloat(paidAmount !== '' ? paidAmount : String(netCost)) || 0));
    if (isNaN(netCost) || netCost <= 0) {
      alert('Invalid Package Cost: Package cost must be greater than zero.');
      return;
    }

    if (tenders.length >= 2) {
      for (const leg of tenders) {
        if (leg.method === 'Instapay' && leg.instapayRef && !/^\d{12}$/.test(leg.instapayRef)) {
          alert('Invalid Reference: Please enter a valid 12-digit Instapay reference number.');
          return;
        }
      }
    } else if (method === 'Instapay' && instapayRef && !/^\d{12}$/.test(instapayRef)) {
      alert('Invalid Reference: Please enter a valid 12-digit Instapay reference number.');
      return;
    }

    const mappedFallbackMethod: PaymentMethodType =
      (method as string) === 'Visa' ? 'Credit Card' : ((method || 'Cash') as PaymentMethodType);

    const effectiveLegs: PaymentTenderLeg[] =
      tenders.length >= 2
        ? tenders.filter((l) => Number(l.amount) > 0)
        : [
            {
              method: (tenders[0]?.method || mappedFallbackMethod || 'Cash') as PaymentMethodType,
              amount: paidNow,
              instapayRef: tenders[0]?.instapayRef || instapayRef || undefined,
            },
          ];

    if (tenders.length >= 2) {
      const splitSum = effectiveLegs.reduce((s, l) => s + Number(l.amount || 0), 0);
      if (Math.abs(splitSum - paidNow) > 0.5) {
        alert(
          `Split payment methods total (${splitSum.toLocaleString()} LE) must equal Paid Amount (${paidNow.toLocaleString()} LE).`
        );
        return;
      }
    }

    const tenderPayload = buildPaymentTenderPayload(
      effectiveLegs,
      effectiveLegs[0]?.method || mappedFallbackMethod || 'Cash',
      paidNow,
      instapayRef
    );

    const unpaidBalance = Math.max(0, Math.round((netCost - paidNow) * 100) / 100);
    const generatedInstallments =
      unpaidBalance > 0.5
        ? splitInstallmentsEvenly(unpaidBalance, installmentCount, firstDueDate, 30).map((inst) => ({
            id: `inst_${inst.index}_${Date.now()}`,
            amount: inst.amount,
            dueDate: inst.dueDate,
            status: 'pending' as const,
          }))
        : undefined;

    const finalPackageType = packageType;
    const isPT = /\bpt\b/i.test(finalPackageType);
    
    if (isPT && !coachName) {
      alert('Missing Information: Please select a coach for this PT package.');
      return;
    }

    const installmentNoteSuffix =
      unpaidBalance > 0.5 && generatedInstallments
        ? ` [Unpaid: ${unpaidBalance.toLocaleString()} LE in ${generatedInstallments.length}x from ${firstDueDate}]`
        : '';

    await addPayment({
      clientId: selectedClient.id,
      amount: paidNow,
      originalAmount: netCost,
      discountedAmount: netCost,
      remainingBalance: unpaidBalance,
      isPartialPayment: unpaidBalance > 0.5,
      date: new Date(startDate).toISOString(),
      method: tenderPayload.method,
      secondaryMethod: tenderPayload.secondaryMethod,
      primaryTenderAmount: tenderPayload.primaryTenderAmount,
      secondaryTenderAmount: tenderPayload.secondaryTenderAmount,
      paymentTenders: tenderPayload.paymentTenders,
      cashAmount: tenderPayload.cashAmount,
      cardAmount: tenderPayload.cardAmount,
      instapayAmount: tenderPayload.instapayAmount,
      otherTenderAmount: tenderPayload.otherTenderAmount,
      instapayRef: tenderPayload.instapayRef,
      packageType: finalPackageType,
      coachName: isPT ? coachName : undefined,
      notes: `${notes || ''}${tenderPayload.splitNoteSuffix || ''}${installmentNoteSuffix}`.trim() || undefined,
      recordedBy: currentUser?.id,
      salesName: selectedClient.assignedTo || undefined,
      sales_rep_id: selectedClient.assignedTo || currentUser?.id || ''
    });

    // Update client membership — wrapped so a failure here doesn't silently lose the payment
    try {
      const pkg = findMatchingPipelinePkg(packageType) || packages.find(p => p.name === packageType);
      if (pkg) {
        const pkgStartDate = new Date(startDate);
        const isUnlimited = pkg.sessions === 0;
        await updateClient(selectedClient.id, {
          packageType: pkg.name,
          sessionsRemaining: isUnlimited ? ('unlimited' as any) : pkg.sessions,
          membershipExpiry: addDays(pkgStartDate, pkg.expiryDays).toISOString(),
          startDate: pkgStartDate.toISOString(),
          status: 'Active'
        });
      } else {
        await updateClient(selectedClient.id, {
          packageType: finalPackageType,
          startDate: new Date(startDate).toISOString(),
          status: 'Active'
        });
      }
    } catch (err) {
      console.error('Payment saved but member update failed:', err);
      await addComment(
        selectedClient.id,
        `⚠️ Payment recorded but membership was NOT updated automatically. Please update manually: package="${packageType}", start=${startDate}.`,
        'System'
      );
    }

    setPaymentDialogOpen(false);
    // Reset form
    setSelectedClient(null);
    setAmount('');
    setPaidAmount('');
    setMethod('Cash');
    setInstapayRef('');
    setTenders([{ method: 'Cash', amount: 0 }]);
    setInstallmentCount(2);
    setPackageType('');
    setCoachName('');
    setNotes('');
  };

  const renderPipelineTable = (title: string, members: Client[], Icon: any, colorClass: string) => (
    <Card className="mb-6 overflow-hidden">
      <CardHeader className={`bg-gradient-to-r ${colorClass} text-white`}>
        <div className="flex items-center gap-2">
          <Icon className="w-5 h-5" />
          <CardTitle className="text-lg">{title} ({members.length})</CardTitle>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-6">Member</TableHead>
              <TableHead>Expiry Status</TableHead>
              <TableHead>Last Contact</TableHead>
              <TableHead>Assigned To</TableHead>
              <TableHead className="text-right pr-6">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {members.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="text-center py-8 text-muted-foreground">
                  No members in this category
                </TableCell>
              </TableRow>
            ) : (
              members.map((client) => {
                const expiryDate = safeParseISO(client.membershipExpiry);
                const daysLeft = expiryDate ? differenceInDays(expiryDate, now) : 0;
                const lastContactDate = safeParseISO(client.lastContactDate);

                const targetProfileId = (client as any).mergedInto || client.id;

                return (
                  <TableRow
                    key={client.id}
                    onClick={() => setActiveClientId(targetProfileId)}
                    className="hover:bg-muted/40 transition-colors cursor-pointer group"
                    title="Click to open member profile"
                  >
                    <TableCell className="pl-6">
                      <div className="font-medium text-foreground group-hover:text-primary transition-colors">{client.name}</div>
                      <div className="text-xs text-muted-foreground">#{client.memberId || 'N/A'}</div>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col gap-1">
                        <Badge variant={daysLeft < 0 ? 'destructive' : 'outline'} className={daysLeft >= 0 && daysLeft <= 7 ? 'w-fit text-orange-600 dark:text-orange-400 border-orange-200 dark:border-orange-500/30 bg-orange-50 dark:bg-orange-500/10' : 'w-fit'}>
                          {daysLeft < 0
                            ? `Expired ${Math.abs(daysLeft)}d ago`
                            : daysLeft === 0
                              ? 'Expires today'
                              : `${daysLeft} days left`}
                        </Badge>
                        <div className="text-xs text-muted-foreground">
                          {expiryDate ? format(expiryDate, 'MMM d, yyyy') : 'N/A'}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col">
                        <span className="text-sm text-foreground">
                          {lastContactDate ? format(lastContactDate, 'MMM d, yyyy') : 'Never'}
                        </span>
                        {lastContactDate && (
                          <span className="text-xs text-muted-foreground">
                            {differenceInDays(now, lastContactDate)} days ago
                          </span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
                        <User className="w-3.5 h-3.5" />
                        {resolveUserDisplay(client.assignedTo, users, client.salesName || 'Unassigned')}
                      </div>
                    </TableCell>
                    <TableCell className="text-right pr-6" onClick={(e) => e.stopPropagation()}>
                      <div className="flex justify-end gap-2">
                        <Button 
                          variant="outline" 
                          size="sm" 
                          className="h-8 gap-1.5 text-blue-600 dark:text-blue-400 border-blue-200 dark:border-blue-500/30 hover:bg-blue-50 dark:hover:bg-blue-500/10"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleMarkContacted(client);
                          }}
                        >
                          <Phone className="w-3.5 h-3.5" />
                          Mark Contacted
                        </Button>
                        <Button 
                          variant="default" 
                          size="sm" 
                          className="h-8 gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenPayment(client);
                          }}
                        >
                          <DollarSign className="w-3.5 h-3.5" />
                          Renew
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );

  return (
    <div className="space-y-6 p-4">
      <div className="flex flex-col gap-1 mb-2">
        <h2 className="text-2xl font-bold text-foreground">Renewal Pipeline</h2>
        <p className="text-muted-foreground">Manage upcoming and expired memberships to prevent churn.</p>
      </div>

      <SalesSmartFiltersBar
        filters={smartFilters}
        onChange={setSmartFilters}
        sources={filterMeta.sources}
        branches={filterMeta.branches}
        statuses={filterMeta.statuses}
        showExpiryFilter={true}
        collapsible={true}
        open={showSmartFilters}
        onToggleOpen={() => setShowSmartFilters((v) => !v)}
      />

      {hasActiveExpiryFilter(smartFilters) ? (
        renderPipelineTable(
          `Expiring in Selected Window (${smartFilters.expiryMonth || `${smartFilters.expiryFrom || 'Start'} → ${smartFilters.expiryTo || 'End'}`})`,
          expiryWindow,
          Calendar,
          "from-amber-500 to-orange-600"
        )
      ) : (
        <>
          {renderPipelineTable("Already Expired", expired, AlertTriangle, "from-rose-500 to-red-600")}
          {renderPipelineTable("Expiring Soon (1-7 Days)", urgent, Clock, "from-orange-400 to-amber-600")}
          {renderPipelineTable("Upcoming (8-30 Days)", upcoming, Calendar, "from-blue-500 to-indigo-600")}
        </>
      )}

      {/* Record Renewal Payment Dialog (Full Parity: Quick Filters + Cost/Paid/Unpaid + + More Split Payments) */}
      <Dialog open={paymentDialogOpen} onOpenChange={setPaymentDialogOpen}>
        <DialogContent className="w-[95vw] sm:max-w-3xl max-h-[90vh] overflow-y-auto rounded-3xl p-6">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-xl font-bold">
              <RotateCcw className="w-5 h-5 text-emerald-600" />
              Record Renewal Payment
            </DialogTitle>
          </DialogHeader>

          {selectedClient && (() => {
            const matchedCurrentPkg = findMatchingPipelinePkg(selectedClient.packageType);
            const lastExpiry = selectedClient.membershipExpiry
              ? format(parseISO(selectedClient.membershipExpiry), 'dd MMM yyyy')
              : 'N/A';
            const netCost = Math.max(0, parseFloat(amount || '0') || 0);
            const paidNow = Math.max(
              0,
              Math.min(netCost, parseFloat(paidAmount !== '' ? paidAmount : String(netCost)) || 0)
            );
            const unpaidNow = Math.max(0, Math.round((netCost - paidNow) * 100) / 100);
            const currency = branding.currencySymbol || 'LE';
            const todayIso = format(new Date(), 'yyyy-MM-dd');
            const expIso = selectedClient.membershipExpiry
              ? String(selectedClient.membershipExpiry).slice(0, 10)
              : '';
            const isExpFuture = Boolean(expIso && expIso > todayIso);

            const activeTenders: PaymentTenderLeg[] =
              tenders.length >= 2
                ? tenders
                : [
                    {
                      method: (tenders[0]?.method || ((method as string) === 'Visa' ? 'Credit Card' : method) || 'Cash') as PaymentMethodType,
                      amount: paidNow,
                      ...(tenders[0]?.instapayRef
                        ? { instapayRef: tenders[0].instapayRef }
                        : instapayRef
                          ? { instapayRef }
                          : {}),
                    },
                  ];

            const updatePaidValue = (nextVal: number) => {
              const clamped = Math.max(0, Math.min(netCost, Math.round(nextVal * 100) / 100));
              setPaidAmount(String(clamped));
              if (tenders.length < 2) {
                setTenders((prev) => [{
                  method: (prev[0]?.method || 'Cash') as PaymentMethodType,
                  amount: clamped,
                  ...(prev[0]?.instapayRef ? { instapayRef: prev[0].instapayRef } : {}),
                }]);
              }
            };

            return (
              <div className="space-y-4 py-2">
                {/* Member Header */}
                <div className="p-3.5 bg-muted/40 rounded-2xl border border-border/60 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                      <span>Account: <strong className="text-foreground font-bold">{selectedClient.name}</strong> (#{selectedClient.memberId || 'N/A'})</span>
                      <span>Last Expire: <strong className="text-rose-500 font-bold">{lastExpiry}</strong></span>
                    </div>
                    {selectedClient.packageType && (
                      <div className="text-[11px] text-muted-foreground">
                        Current Package: <strong className="text-foreground">{selectedClient.packageType}</strong>
                      </div>
                    )}
                  </div>
                  {matchedCurrentPkg && packageType !== matchedCurrentPkg.name && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => handlePackageChange(matchedCurrentPkg.name)}
                      className="h-8 text-xs font-bold border-emerald-500/40 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 rounded-xl"
                    >
                      <RotateCcw className="h-3.5 w-3.5 mr-1.5" />
                      Quick Renew Same ({matchedCurrentPkg.price.toLocaleString()} {currency})
                    </Button>
                  )}
                </div>

                {/* RedGITS-Filtered Package Selector */}
                <CascadingPackageSelector
                  compact
                  packages={activePackages}
                  selectedPackageName={packageType}
                  initialCategory={selectedClient.memberCategory || selectedClient.category || 'Adults'}
                  initialBranch={selectedClient.branch || 'All Branches'}
                  branches={Array.from(new Set(activePackages.map(p => p.branch).filter(Boolean))) as string[]}
                  onPackageSelect={(pkg) => {
                    if (pkg) handlePackageChange(pkg.name);
                  }}
                />

                {/* Redgits-Style Live Cost / Paid / Unpaid Summary */}
                <div className="grid grid-cols-3 gap-2.5">
                  <div className="rounded-xl bg-muted/30 border border-border/70 p-2.5">
                    <Label htmlFor="pipeline-cost" className="text-[10px] font-bold uppercase text-muted-foreground block">
                      Package Cost ({currency})
                    </Label>
                    <Input
                      id="pipeline-cost"
                      type="number"
                      min={0}
                      step="any"
                      value={amount}
                      onChange={(e) => {
                        setAmount(e.target.value);
                        if (paidAmount === amount) setPaidAmount(e.target.value);
                      }}
                      className="h-8 mt-1 font-mono text-sm font-black text-right px-2"
                    />
                  </div>
                  <div className="rounded-xl bg-muted/30 border border-emerald-500/40 p-2.5">
                    <Label htmlFor="pipeline-paid" className="text-[10px] font-bold uppercase text-emerald-600 dark:text-emerald-400 block">
                      Paid Amount ({currency})
                    </Label>
                    <Input
                      id="pipeline-paid"
                      type="number"
                      min={0}
                      max={netCost}
                      step="any"
                      value={paidAmount !== '' ? paidAmount : String(netCost)}
                      onChange={(e) => updatePaidValue(Number(e.target.value) || 0)}
                      className="h-8 mt-1 font-mono text-sm font-black text-right px-2"
                    />
                    <div className="flex gap-1 mt-1">
                      <button
                        type="button"
                        onClick={() => updatePaidValue(netCost)}
                        className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 cursor-pointer"
                      >
                        Full
                      </button>
                      <button
                        type="button"
                        onClick={() => updatePaidValue(Math.round(netCost / 2))}
                        className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-muted text-muted-foreground cursor-pointer"
                      >
                        50%
                      </button>
                    </div>
                  </div>
                  <div
                    className={`rounded-xl border p-2.5 ${
                      unpaidNow > 0.5
                        ? 'bg-rose-500/10 border-rose-500 text-rose-600 dark:text-rose-400'
                        : 'bg-emerald-500/10 border-emerald-500/40 text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    <span className="text-[10px] font-bold uppercase block">Unpaid</span>
                    <div className="text-base font-black font-mono mt-1">
                      {unpaidNow.toLocaleString()} {currency}
                    </div>
                    <span className="text-[10px] font-semibold">
                      {unpaidNow > 0.5 ? 'Balance Due' : 'Paid in Full'}
                    </span>
                  </div>
                </div>

                {/* + More Multi-Method Split Payment Builder */}
                <SplitTenderBuilder
                  totalDue={netCost}
                  paidNow={paidNow}
                  autoSyncPaidFromTenders
                  onPaidNowChange={(nextPaid) => setPaidAmount(String(nextPaid))}
                  tenders={activeTenders}
                  onTendersChange={(nextLegs) => {
                    setTenders(nextLegs);
                    const first = nextLegs[0]?.method || 'Cash';
                    setMethod((first === 'Credit Card' ? 'Credit Card' : first) as any);
                    setInstapayRef(nextLegs.find((l) => l.method === 'Instapay')?.instapayRef || '');
                  }}
                  installmentCount={installmentCount}
                  onInstallmentCountChange={setInstallmentCount}
                  firstInstallmentDueDate={firstDueDate}
                  onFirstInstallmentDueDateChange={setFirstDueDate}
                  showInstallments
                  walletBalance={Number(selectedClient.walletBalance || 0)}
                />

                {/\bpt\b/i.test(packageType) && (
                  <div className="grid gap-1.5">
                    <Label htmlFor="coach" className="text-xs font-semibold">Coach</Label>
                    <Select value={coachName} onValueChange={(val) => val && setCoachName(val)}>
                      <SelectTrigger className="h-10 rounded-xl">
                        <SelectValue placeholder="Select coach" />
                      </SelectTrigger>
                      <SelectContent>
                        {coaches.map((coach) => (
                          <SelectItem key={coach.id} value={coach.name}>
                            {coach.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <Label htmlFor="startDate" className="text-xs font-semibold">Start Date</Label>
                      <div className="flex gap-1">
                        <button
                          type="button"
                          onClick={() => setStartDate(todayIso)}
                          className="text-[10px] px-1.5 py-0.5 rounded border font-bold bg-background hover:bg-muted cursor-pointer"
                        >
                          Today
                        </button>
                        {isExpFuture && (
                          <button
                            type="button"
                            onClick={() => setStartDate(expIso)}
                            className="text-[10px] px-1.5 py-0.5 rounded border border-emerald-500/40 font-bold text-emerald-600 dark:text-emerald-400 cursor-pointer"
                          >
                            After Expiry
                          </button>
                        )}
                      </div>
                    </div>
                    <Input
                      id="startDate"
                      type="date"
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                      className="h-10 rounded-xl"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="notes" className="text-xs font-semibold">Receipt Serial / Notes</Label>
                    <Input
                      id="notes"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Optional receipt # or notes"
                      className="h-10 rounded-xl"
                    />
                  </div>
                </div>
              </div>
            );
          })()}

          <DialogFooter>
            <Button variant="outline" onClick={() => setPaymentDialogOpen(false)}>Cancel</Button>
            <Button onClick={handleRecordPayment} className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold">
              Record &amp; Activate
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
