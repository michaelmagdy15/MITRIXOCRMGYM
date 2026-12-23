import React, { useState, useMemo, useEffect } from 'react';
import { downloadFile } from './utils/download';
import { useAppContext } from './context';
import { getTenantId } from './firebase';
import { fetchDebtorsPageD1, isD1AdapterActive, type DebtorsPageD1Response } from './lib/d1FirestoreAdapter';
import { useLanguage } from './contexts/LanguageContext';
import { resolveUserDisplay } from './utils/resolveUserDisplay';
import { matchesFuzzyNameSearch } from './utils/fuzzyNameSearch';
import { format, parseISO } from 'date-fns';
import { Payment } from './types';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Search, DollarSign, Download, User, Calendar, Phone, MapPin, CreditCard, ArrowUpDown, Plus, Calculator } from 'lucide-react';
import { BlacklistQuickButton } from './components/BlacklistActionTools';
import {
  splitInstallmentsEvenly,
  addInstallmentRowAndResplit,
  calculateCorporateVatInvoice,
  InstallmentRow,
} from './utils/installmentSplitter';

const LOCALES = {
  en: {
    title: "Debtors List",
    searchPlaceholder: "Search by member name, ID, or phone...",
    startDate: "Start Date",
    endDate: "End Date",
    exportCsv: "Export CSV",
    memberName: "Member Name",
    memberId: "Member ID",
    mobile: "Mobile",
    salesRep: "Sales Rep",
    paymentDate: "Payment Date",
    lastSeen: "Last Seen",
    packageName: "Package Name",
    total: "Total",
    paid: "Paid",
    remaining: "Remaining",
    actions: "Actions",
    pay: "Pay",
    noDebtors: "No debtors found matching the filters.",
    payDebtTitle: "Pay Remaining Debt",
    paymentMethod: "Payment Method",
    amountToPay: "Amount to Pay",
    notes: "Notes",
    cancel: "Cancel",
    confirmPayment: "Confirm Payment",
    successAlert: "Payment updated successfully!",
    invalidAmount: "Please enter a valid amount.",
    remainingDebt: "Remaining Debt",
    allBranches: "All Branches",
    branch: "Branch",
    totalDebtorsCount: "Total Debtors",
    totalRemainingAmount: "Total Outstanding Debt",
    loading: "Loading payments...",
    cash: "Cash",
    creditCard: "Credit Card",
    bankTransfer: "Bank Transfer",
    instapay: "Instapay",
    other: "Other",
    instapayRef: "Instapay Reference (12 digits)",
    instapayRefRequired: "Instapay reference is required and must be 12 digits.",
  },
  ar: {
    title: "قائمة المدينين",
    searchPlaceholder: "البحث باسم العضو، الرقم التعريفي، أو الهاتف...",
    startDate: "تاريخ البدء",
    endDate: "تاريخ الانتهاء",
    exportCsv: "تصدير CSV",
    memberName: "اسم العضو",
    memberId: "رقم العضو",
    mobile: "رقم الموبايل",
    salesRep: "مندوب المبيعات",
    paymentDate: "تاريخ الدفع",
    lastSeen: "آخر حضور",
    packageName: "اسم الباقة",
    total: "الإجمالي",
    paid: "المدفوع",
    remaining: "المتبقي",
    actions: "الإجراءات",
    pay: "دفع",
    noDebtors: "لا يوجد مدينين يطابقون الفلاتر.",
    payDebtTitle: "دفع الدين المتبقي",
    paymentMethod: "طريقة الدفع",
    amountToPay: "المبلغ المراد دفعه",
    notes: "ملاحظات",
    cancel: "إلغاء",
    confirmPayment: "تأكيد الدفع",
    successAlert: "تم تحديث الدفع بنجاح!",
    invalidAmount: "يرجى إدخال مبلغ صحيح.",
    remainingDebt: "الدين المتبقي",
    allBranches: "كل الفروع",
    branch: "الفرع",
    totalDebtorsCount: "إجمالي المدينين",
    totalRemainingAmount: "إجمالي الديون المعلقة",
    loading: "جاري تحميل المدفوعات...",
    cash: "نقدي",
    creditCard: "بطاقة ائتمان",
    bankTransfer: "تحويل بنكي",
    instapay: "إنستاباي",
    other: "أخرى",
    instapayRef: "مرجع إنستاباي (12 رقم)",
    instapayRefRequired: "مرجع إنستاباي مطلوب ويجب أن يتكون من 12 رقمًا.",
  }
};

export default function Debtors() {
  const { language, isRtl } = useLanguage();
  const { payments, clients, users, attendances, updatePayment, branches, setActiveTab, setActiveClientId, fetchHistoricalPayments, historicalPaymentsLoaded, loadingHistoricalPayments } = useAppContext();

  const currentLoc = LOCALES[language as 'en' | 'ar'] || LOCALES.en;

  const [searchTerm, setSearchTerm] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [selectedBranch, setSelectedBranch] = useState('ALL');
  const [debtorPage, setDebtorPage] = useState(1);
  const debtorPageSize = 50;
  const [serverDebtorsPage, setServerDebtorsPage] = useState<DebtorsPageD1Response<Payment> | null>(null);
  const [loadingServerDebtors, setLoadingServerDebtors] = useState(false);

  const clientByIdMap = useMemo(() => new Map(clients.map(c => [c.id, c])), [clients]);
  const useServerDebtorsD1 = isD1AdapterActive() && !historicalPaymentsLoaded;

  useEffect(() => {
    setDebtorPage(1);
  }, [searchTerm, startDate, endDate, selectedBranch]);

  useEffect(() => {
    if (!useServerDebtorsD1) return;
    let cancelled = false;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    setLoadingServerDebtors(true);
    fetchDebtorsPageD1<Payment>(
      {
        page: debtorPage,
        pageSize: debtorPageSize,
        branch: selectedBranch,
        dateFrom: startDate || undefined,
        dateTo: endDate || undefined,
        q: searchTerm || undefined,
      },
      controller?.signal
    )
      .then((res) => {
        if (!cancelled && res) setServerDebtorsPage(res);
      })
      .finally(() => {
        if (!cancelled) setLoadingServerDebtors(false);
      });
    return () => {
      cancelled = true;
      controller?.abort();
    };
  }, [useServerDebtorsD1, debtorPage, debtorPageSize, selectedBranch, startDate, endDate, searchTerm]);

  useEffect(() => {
    if (useServerDebtorsD1) return;
    const isInzan = getTenantId() === 'inzanathletics';
    const thirtyDaysAgoStr = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const wantsHistorical = !isInzan || (Boolean(startDate) && startDate < thirtyDaysAgoStr);
    if (wantsHistorical && !historicalPaymentsLoaded && !loadingHistoricalPayments && typeof fetchHistoricalPayments === 'function') {
      fetchHistoricalPayments();
    }
  }, [useServerDebtorsD1, startDate, historicalPaymentsLoaded, loadingHistoricalPayments, fetchHistoricalPayments]);

  // Payment dialog state
  const [selectedPayment, setSelectedPayment] = useState<Payment | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<'Cash' | 'Credit Card' | 'Bank Transfer' | 'Instapay' | 'Other'>('Cash');
  const [instapayRef, setInstapayRef] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [installmentRows, setInstallmentRows] = useState<InstallmentRow[]>([]);
  const [showVatCalc, setShowVatCalc] = useState(false);
  const [vatSubtotal, setVatSubtotal] = useState('');
  const [vatCompany, setVatCompany] = useState('');
  const [vatTaxCode, setVatTaxCode] = useState('');

  const lastSeenByClient = useMemo(() => {
    const map = new Map<string, string>();
    (attendances || []).forEach((att) => {
      if (!att.clientId || !att.date) return;
      const existing = map.get(att.clientId);
      if (!existing || att.date > existing) {
        map.set(att.clientId, att.date);
      }
    });
    return map;
  }, [attendances]);

  const corporateVat = useMemo(
    () => calculateCorporateVatInvoice(Number(vatSubtotal) || 0, vatCompany, vatTaxCode, 14),
    [vatSubtotal, vatCompany, vatTaxCode]
  );

  // 1. Filter debtors where amount_paid < amount and deleted_at is null
  const allDebtors = useMemo(() => {
    return payments.filter(p => (p.amount_paid ?? 0) < (p.amount ?? 0) && !p.deleted_at);
  }, [payments]);

  // 2. Apply search and filter criteria
  const filteredDebtors = useMemo(() => {
    return allDebtors.filter(d => {
      const client = clientByIdMap.get(d.clientId);
      const q = searchTerm.toLowerCase();

      // Search filters
      const rawClientName = String(client?.name || d.client_name || '');
      const clientPhone = String(client?.phone || '').toLowerCase();
      const clientMemberId = String(client?.memberId || '').toLowerCase();
      const packageName = String(d.packageType || '').toLowerCase();
      
      const matchesSearch = !searchTerm || 
        matchesFuzzyNameSearch(rawClientName, q) || 
        clientPhone.includes(q) || 
        clientMemberId.includes(q) || 
        packageName.includes(q);

      // Date filters
      let matchesDate = true;
      const payDateOnly = d.date ? d.date.substring(0, 10) : '';
      if (startDate) {
        matchesDate = matchesDate && payDateOnly >= startDate;
      }
      if (endDate) {
        matchesDate = matchesDate && payDateOnly <= endDate;
      }

      // Branch filter (either payment branch or fallback to client branch)
      let matchesBranch = true;
      if (selectedBranch !== 'ALL') {
        const paymentBranch = d.branch || client?.branch;
        matchesBranch = paymentBranch === selectedBranch;
      }

      return matchesSearch && matchesDate && matchesBranch;
    });
    }, [allDebtors, clientByIdMap, searchTerm, startDate, endDate, selectedBranch]);

  const displayedDebtorsCount = useServerDebtorsD1 && serverDebtorsPage ? serverDebtorsPage.total : filteredDebtors.length;
  const displayedDebtors = useServerDebtorsD1 && serverDebtorsPage ? serverDebtorsPage.docs : filteredDebtors;

  // Stats calculation
  const totalOutstanding = useMemo(() => {
    if (useServerDebtorsD1 && serverDebtorsPage) return serverDebtorsPage.totalOutstanding;
    return filteredDebtors.reduce((sum, d) => sum + ((d.amount ?? 0) - (d.amount_paid ?? 0)), 0);
  }, [useServerDebtorsD1, serverDebtorsPage, filteredDebtors]);

  const formatDate = (dateStr?: string) => {
    if (!dateStr) return 'N/A';
    try {
      return format(parseISO(dateStr), 'dd MMM yyyy');
    } catch {
      return dateStr;
    }
  };

  // CSV export function with UTF-8 BOM for Arabic language support in Excel
  const exportToCSV = () => {
    const headers = [
      currentLoc.memberName,
      currentLoc.memberId,
      currentLoc.mobile,
      currentLoc.salesRep,
      currentLoc.paymentDate,
      currentLoc.packageName,
      currentLoc.total,
      currentLoc.paid,
      currentLoc.remaining
    ];

    const csvRows = [
      headers.join(','),
      ...displayedDebtors.map(d => {
        const client = clientByIdMap.get(d.clientId) || ((d as any).clientMeta as any);
        const resolvedSales = resolveUserDisplay(d.salesName, users, d.salesName || '');
        const remaining = (d.amount ?? 0) - (d.amount_paid ?? 0);
        return [
          `"${client?.name || d.client_name || ''}"`,
          `"${client?.memberId || 'N/A'}"`,
          `"${client?.phone || 'N/A'}"`,
          `"${resolvedSales}"`,
          `"${formatDate(d.date)}"`,
          `"${d.packageType || 'N/A'}"`,
          `"${d.amount}"`,
          `"${d.amount_paid}"`,
          `"${remaining}"`
        ].join(',');
      })
    ];

    const csvString = csvRows.join('\n');
    const blob = new Blob(['\uFEFF' + csvString], { type: 'text/csv;charset=utf-8;' });
    downloadFile(blob, `debtors_export_${format(new Date(), 'yyyy-MM-dd')}.csv`);
  };

  const handlePayClick = (payment: Payment) => {
    setSelectedPayment(payment);
    const remaining = (payment.amount ?? 0) - (payment.amount_paid ?? 0);
    setPayAmount(remaining.toString());
    setPayMethod('Cash');
    setInstapayRef('');
    setPayNotes('');
    setErrorMsg('');
    setInstallmentRows(splitInstallmentsEvenly(remaining, 2));
  };

  const handleConfirmPayment = async () => {
    if (!selectedPayment) return;
    setErrorMsg('');

    const parsedAmount = parseFloat(payAmount);
    const remaining = (selectedPayment.amount ?? 0) - (selectedPayment.amount_paid ?? 0);

    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      setErrorMsg(currentLoc.invalidAmount);
      return;
    }

    if (parsedAmount > remaining) {
      setErrorMsg(language === 'ar' ? 'المبلغ المدفوع لا يمكن أن يتجاوز الدين المتبقي.' : 'Paid amount cannot exceed remaining debt.');
      return;
    }

    if (payMethod === 'Instapay') {
      const refClean = instapayRef.trim();
      if (refClean && !/^\d{12}$/.test(refClean)) {
        setErrorMsg(currentLoc.instapayRefRequired);
        return;
      }
    }

    setIsSubmitting(true);
    try {
      const newAmountPaid = (selectedPayment.amount_paid ?? 0) + parsedAmount;
      const combinedNotes = selectedPayment.notes 
        ? `${selectedPayment.notes}\n[Paid ${parsedAmount} LE via ${payMethod} on ${new Date().toLocaleDateString()}]${payNotes ? ': ' + payNotes : ''}`
        : `[Paid ${parsedAmount} LE via ${payMethod} on ${new Date().toLocaleDateString()}]${payNotes ? ': ' + payNotes : ''}`;

      const updates: Partial<Payment> = {
        amount_paid: newAmountPaid,
        method: payMethod,
        notes: combinedNotes,
      };

      if (payMethod === 'Instapay') {
        updates.instapayRef = instapayRef.trim();
      }

      await updatePayment(selectedPayment.id, updates);
      setSelectedPayment(null);
    } catch (err: any) {
      setErrorMsg(err.message || 'An error occurred while updating the payment.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-6" dir={isRtl ? 'rtl' : 'ltr'}>
      {/* Upper Title Section */}
      <div className={getTenantId().toLowerCase().includes('inzan') ? 'rounded-2xl border border-border/80 bg-card p-5 sm:p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-4' : 'flex flex-col md:flex-row md:items-center md:justify-between gap-4'}>
        <div className="space-y-1">
          {getTenantId().toLowerCase().includes('inzan') && (
            <p className="inzan-eyebrow text-muted-foreground">[ INZAN ATHLETICS · DEBTORS &amp; AR ]</p>
          )}
          <h1 className={getTenantId().toLowerCase().includes('inzan') ? 'inzan-display text-xl sm:text-2xl text-foreground' : 'text-3xl font-bold tracking-tight bg-gradient-to-r from-primary to-primary/70 bg-clip-text text-transparent'}>
            {currentLoc.title}
          </h1>
          <p className="text-muted-foreground text-sm">
            {language === 'ar' ? 'إدارة وتحصيل المبالغ المستحقة من الأعضاء المشتركين.' : 'Manage and collect outstanding payments from gym members.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start md:self-auto">
          <Button
            variant="outline"
            onClick={() => setShowVatCalc((v) => !v)}
            className="rounded-xl border-primary/20 hover:border-primary/50 flex items-center gap-2 h-11"
          >
            <Calculator className="h-4 w-4 text-primary" />
            <span>14% VAT Corporate Invoice</span>
          </Button>
          <Button 
            variant="outline" 
            onClick={exportToCSV}
            className="rounded-xl border-primary/20 hover:border-primary/50 flex items-center gap-2 hover:bg-muted/40 transition-colors h-11"
          >
            <Download className="h-4 w-4" />
            <span>{currentLoc.exportCsv}</span>
          </Button>
        </div>
      </div>

      {/* Corporate Financial Request 14% Egyptian VAT Calculator (RedGITS /admin/incomes/financial_requests Parity) */}
      {showVatCalc && (
        <Card className="border border-primary/30 bg-primary/5 rounded-2xl shadow-sm">
          <CardHeader className="py-3 pb-1">
            <CardTitle className="text-sm font-bold flex items-center gap-2">
              <Calculator className="h-4 w-4 text-primary" />
              Corporate Financial Request — 14% Egyptian VAT Calculator (ETA Tax Invoice)
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4 pt-2 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
            <div className="space-y-1">
              <Label className="text-xs font-semibold">Company Name</Label>
              <Input
                value={vatCompany}
                onChange={(e) => setVatCompany(e.target.value)}
                placeholder="e.g. Vodafone Egypt"
                className="h-9 bg-background"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-semibold">ETA Tax Registration Code</Label>
              <Input
                value={vatTaxCode}
                onChange={(e) => setVatTaxCode(e.target.value)}
                placeholder="e.g. 100-200-300"
                className="h-9 bg-background font-mono"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-semibold">Package Subtotal (LE)</Label>
              <Input
                type="number"
                value={vatSubtotal}
                onChange={(e) => setVatSubtotal(e.target.value)}
                placeholder="0.00"
                className="h-9 bg-background font-semibold"
              />
            </div>
            <div className="p-2.5 rounded-xl bg-background border flex flex-col justify-center">
              <div className="flex justify-between text-xs text-muted-foreground">
                <span>14% VAT:</span>
                <span className="font-mono font-semibold">+{corporateVat.vatAmount.toLocaleString()} LE</span>
              </div>
              <div className="flex justify-between text-sm font-extrabold text-primary">
                <span>Grand Total:</span>
                <span className="font-mono">{corporateVat.grandTotal.toLocaleString()} LE</span>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Summary Stats Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Card className="border border-border/40 bg-gradient-to-br from-card to-muted/20 shadow-sm rounded-2xl overflow-hidden hover:shadow-md transition-shadow">
          <CardContent className="p-6 flex items-center justify-between">
            <div className="space-y-1">
              <p className="text-sm text-muted-foreground font-medium">{currentLoc.totalDebtorsCount}</p>
              <h3 className="text-3xl font-extrabold tracking-tight">{displayedDebtorsCount.toLocaleString()}</h3>
            </div>
            <div className="h-12 w-12 rounded-xl bg-amber-500/10 flex items-center justify-center text-amber-500">
              <User className="h-6 w-6" />
            </div>
          </CardContent>
        </Card>

        <Card className="border border-border/40 bg-gradient-to-br from-card to-muted/20 shadow-sm rounded-2xl overflow-hidden hover:shadow-md transition-shadow">
          <CardContent className="p-6 flex items-center justify-between">
            <div className="space-y-1">
              <p className="text-sm text-muted-foreground font-medium">{currentLoc.totalRemainingAmount}</p>
              <h3 className="text-3xl font-extrabold tracking-tight text-destructive">
                {totalOutstanding.toLocaleString()} <span className="text-lg font-semibold">LE</span>
              </h3>
            </div>
            <div className="h-12 w-12 rounded-xl bg-destructive/10 flex items-center justify-center text-destructive">
              <DollarSign className="h-6 w-6" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Search and Filters */}
      <Card className="border border-border/40 bg-card rounded-2xl shadow-sm overflow-hidden">
        <CardContent className="p-4 sm:p-6 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            {/* Search Input */}
            <div className="relative md:col-span-2">
              <Search className={`absolute ${isRtl ? 'right-3' : 'left-3'} top-3 h-5 w-5 text-muted-foreground`} />
              <Input
                type="search"
                placeholder={currentLoc.searchPlaceholder}
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                className={`pl-10 pr-4 h-11 rounded-xl bg-muted/30 border-border/60 focus-visible:ring-primary ${isRtl ? 'pr-10 pl-4' : 'pl-10 pr-4'}`}
              />
            </div>

            {/* Branch Filter */}
            <div>
              <Select value={selectedBranch} onValueChange={(val) => setSelectedBranch(val || 'ALL')}>
                <SelectTrigger className="h-11 rounded-xl bg-muted/30 border-border/60">
                  <SelectValue placeholder={currentLoc.branch} />
                </SelectTrigger>
                <SelectContent className="rounded-xl">
                  <SelectItem value="ALL">{currentLoc.allBranches}</SelectItem>
                  {branches.map(b => (
                    <SelectItem key={b} value={b}>{b}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Date Filters Toggle/Inputs */}
            <div className="flex gap-2">
              <div className="w-1/2">
                <Input
                  type="date"
                  title={currentLoc.startDate}
                  value={startDate}
                  onChange={e => setStartDate(e.target.value)}
                  className="h-11 rounded-xl bg-muted/30 border-border/60 text-xs px-2"
                />
              </div>
              <div className="w-1/2">
                <Input
                  type="date"
                  title={currentLoc.endDate}
                  value={endDate}
                  onChange={e => setEndDate(e.target.value)}
                  className="h-11 rounded-xl bg-muted/30 border-border/60 text-xs px-2"
                />
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Debtors Table */}
      <Card className="border border-border/40 bg-card rounded-2xl shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader className="bg-muted/40">
              <TableRow>
                <TableHead className={`sticky left-0 z-10 bg-muted/95 backdrop-blur min-w-[170px] ${isRtl ? 'text-right' : 'text-left'}`}>{currentLoc.memberName}</TableHead>
                <TableHead className={`min-w-[160px] ${isRtl ? 'text-right' : 'text-left'}`}>{currentLoc.packageName} &amp; Rep</TableHead>
                <TableHead className={`whitespace-nowrap ${isRtl ? 'text-right' : 'text-left'}`}>{currentLoc.paymentDate} / {currentLoc.lastSeen}</TableHead>
                <TableHead className={`whitespace-nowrap ${isRtl ? 'text-right' : 'text-left'}`}>{currentLoc.total}</TableHead>
                <TableHead className={`whitespace-nowrap ${isRtl ? 'text-right' : 'text-left'}`}>{currentLoc.paid}</TableHead>
                <TableHead className={`whitespace-nowrap ${isRtl ? 'text-right' : 'text-left'}`}>{currentLoc.remaining}</TableHead>
                <TableHead className="sticky right-0 z-10 bg-muted/95 backdrop-blur text-center w-24 shadow-[-2px_0_4px_-2px_rgba(0,0,0,0.2)]">{currentLoc.actions}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {displayedDebtors.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="h-32 text-center text-muted-foreground">
                    {loadingServerDebtors ? currentLoc.loading : currentLoc.noDebtors}
                  </TableCell>
                </TableRow>
              ) : (
                displayedDebtors.map(d => {
                  const client = clientByIdMap.get(d.clientId) || ((d as any).clientMeta ? { id: d.clientId, ...((d as any).clientMeta as any) } : undefined);
                  const remaining = (d.amount ?? 0) - (d.amount_paid ?? 0);
                  const resolvedRep = resolveUserDisplay(d.salesName, users, d.salesName || '');
                  const lastSeenIso = lastSeenByClient.get(d.clientId);
                  
                  return (
                    <TableRow key={d.id} className="group hover:bg-muted/20 transition-colors">
                      <TableCell className="sticky left-0 z-10 bg-card group-hover:bg-muted/40 py-2.5 align-top min-w-[170px]">
                        <div className="flex flex-col gap-0.5">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {client ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setActiveTab('clients');
                                  setActiveClientId(client.id);
                                }}
                                className="text-primary hover:underline font-semibold text-sm text-left"
                              >
                                {client.name}
                              </button>
                            ) : (
                              <span className="font-semibold text-sm">{d.client_name}</span>
                            )}
                            {client?.memberId && (
                              <Badge variant="outline" className="rounded-md font-mono text-[10px] px-1.5 py-0 bg-muted/30">
                                #{client.memberId}
                              </Badge>
                            )}
                            {client && <BlacklistQuickButton client={client} compact />}
                          </div>
                          {client?.phone ? (
                            <button
                              type="button"
                              onClick={() => {
                                setActiveTab('clients');
                                setActiveClientId(client.id);
                              }}
                              className="flex items-center gap-1 text-[11px] font-mono text-muted-foreground hover:text-primary hover:underline w-fit"
                            >
                              <Phone className="h-3 w-3 shrink-0" />
                              {client.phone}
                            </button>
                          ) : (
                            <span className="text-[11px] font-mono text-muted-foreground">N/A</span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="py-2.5 align-top text-xs max-w-[210px]">
                        <div className="font-medium text-foreground break-words leading-snug" title={d.packageType}>
                          {d.packageType || 'N/A'}
                        </div>
                        <div className="text-[11px] text-muted-foreground mt-0.5 truncate" title={resolvedRep}>
                          {resolvedRep || '—'}
                        </div>
                      </TableCell>
                      <TableCell className="py-2.5 align-top text-xs whitespace-nowrap">
                        <span className="flex items-center gap-1 font-mono text-foreground">
                          <Calendar className="h-3 w-3 text-muted-foreground shrink-0" />
                          {formatDate(d.date)}
                        </span>
                        <div className="text-[10px] font-mono text-muted-foreground mt-0.5">
                          Seen: {lastSeenIso ? formatDate(lastSeenIso) : '—'}
                        </div>
                      </TableCell>
                      <TableCell className="py-2.5 align-top text-xs font-semibold whitespace-nowrap tabular-nums">
                        {d.amount.toLocaleString()} LE
                      </TableCell>
                      <TableCell className="py-2.5 align-top text-xs text-emerald-600 font-semibold whitespace-nowrap tabular-nums">
                        {d.amount_paid.toLocaleString()} LE
                      </TableCell>
                      <TableCell className="py-2.5 align-top text-xs text-destructive font-bold whitespace-nowrap tabular-nums">
                        {remaining.toLocaleString()} LE
                      </TableCell>
                      <TableCell className="sticky right-0 z-10 bg-card group-hover:bg-muted/40 py-2.5 align-middle text-center shadow-[-2px_0_4px_-2px_rgba(0,0,0,0.2)]">
                        <Button
                          size="sm"
                          onClick={() => handlePayClick(d)}
                          className="h-8 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white font-medium text-xs px-3 shadow-sm flex items-center gap-1 mx-auto whitespace-nowrap"
                        >
                          <DollarSign className="h-3 w-3" />
                          <span>{currentLoc.pay}</span>
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
        {useServerDebtorsD1 && serverDebtorsPage && serverDebtorsPage.totalPages > 1 && (
          <div className="flex items-center justify-between px-4 py-3 border-t border-border/50 text-xs">
            <span className="text-muted-foreground">
              Page {serverDebtorsPage.page} of {serverDebtorsPage.totalPages} ({serverDebtorsPage.total.toLocaleString()} debtors)
            </span>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-3 text-xs"
                disabled={debtorPage <= 1 || loadingServerDebtors}
                onClick={() => setDebtorPage((p) => Math.max(1, p - 1))}
              >
                Prev
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-3 text-xs"
                disabled={debtorPage >= serverDebtorsPage.totalPages || loadingServerDebtors}
                onClick={() => setDebtorPage((p) => Math.min(serverDebtorsPage.totalPages, p + 1))}
              >
                Next
              </Button>
            </div>
          </div>
        )}
      </Card>

      {/* Pay Modal Dialog */}
      <Dialog open={selectedPayment !== null} onOpenChange={(open) => !open && setSelectedPayment(null)}>
        <DialogContent className="w-[95vw] sm:max-w-lg md:max-w-xl max-h-[90vh] overflow-y-auto rounded-3xl p-6 md:p-8" dir={isRtl ? 'rtl' : 'ltr'}>
          <DialogHeader>
            <DialogTitle className="text-xl font-bold flex items-center gap-2">
              <CreditCard className="h-5 w-5 text-emerald-500" />
              <span>{currentLoc.payDebtTitle}</span>
            </DialogTitle>
          </DialogHeader>

          {selectedPayment && (
            <div className="space-y-4 py-4">
              {/* Member details display */}
              <div className="rounded-xl bg-muted/40 p-3 text-xs space-y-2 border border-border/30">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">{currentLoc.memberName}:</span>
                  <span className="font-semibold">{selectedPayment.client_name}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">{currentLoc.packageName}:</span>
                  <span className="font-semibold">{selectedPayment.packageType || 'N/A'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">{currentLoc.remainingDebt}:</span>
                  <span className="font-bold text-destructive">
                    {((selectedPayment.amount ?? 0) - (selectedPayment.amount_paid ?? 0)).toLocaleString()} LE
                  </span>
                </div>
              </div>

              {/* Dynamic Installment Row Splitter (RedGITS v17.5 / v17.12 Parity) */}
              <div className="rounded-xl border bg-muted/20 p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    Installment Row Splitter ({installmentRows.length} rows)
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 text-xs gap-1 font-semibold"
                    onClick={() => {
                      const rem = (selectedPayment.amount ?? 0) - (selectedPayment.amount_paid ?? 0);
                      setInstallmentRows((prev) => addInstallmentRowAndResplit(prev, rem));
                    }}
                  >
                    <Plus className="h-3 w-3" />
                    Add Row & Split Evenly
                  </Button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {installmentRows.map((row) => (
                    <button
                      key={row.index}
                      type="button"
                      onClick={() => {
                        setPayAmount(String(row.amount));
                        setPayNotes(`Installment #${row.index}/${installmentRows.length} (Due ${row.dueDate})`);
                      }}
                      className="flex items-center justify-between p-2 rounded-lg border bg-background hover:border-primary text-xs transition-all"
                    >
                      <span className="font-semibold">
                        #{row.index} · {row.dueDate}
                      </span>
                      <Badge variant="secondary" className="font-mono font-bold">
                        {row.amount.toLocaleString()} LE
                      </Badge>
                    </button>
                  ))}
                </div>
              </div>

              {/* Error messages */}
              {errorMsg && (
                <div className="p-3 text-xs rounded-xl bg-destructive/10 text-destructive border border-destructive/20 font-medium">
                  {errorMsg}
                </div>
              )}

              {/* Amount input */}
              <div className="space-y-2">
                <Label htmlFor="pay-amount" className="text-xs font-semibold">
                  {currentLoc.amountToPay} (LE)
                </Label>
                <div className="relative">
                  <Input
                    id="pay-amount"
                    type="number"
                    step="any"
                    value={payAmount}
                    onChange={e => setPayAmount(e.target.value)}
                    className="h-11 rounded-xl bg-muted/30 focus-visible:ring-primary font-semibold"
                    placeholder="0.00"
                    max={(selectedPayment.amount ?? 0) - (selectedPayment.amount_paid ?? 0)}
                  />
                  <div className={`absolute ${isRtl ? 'left-3' : 'right-3'} top-3 text-xs text-muted-foreground font-mono`}>
                    LE
                  </div>
                </div>
              </div>

              {/* Method Select */}
              <div className="space-y-2">
                <Label htmlFor="pay-method" className="text-xs font-semibold">
                  {currentLoc.paymentMethod}
                </Label>
                <Select 
                  value={payMethod} 
                  onValueChange={(val: any) => {
                    setPayMethod(val);
                    setErrorMsg('');
                  }}
                >
                  <SelectTrigger id="pay-method" className="h-11 rounded-xl bg-muted/30 border-border/60">
                    <SelectValue placeholder={currentLoc.paymentMethod} />
                  </SelectTrigger>
                  <SelectContent className="rounded-xl">
                    <SelectItem value="Cash">{currentLoc.cash}</SelectItem>
                    <SelectItem value="Credit Card">{currentLoc.creditCard}</SelectItem>
                    <SelectItem value="Bank Transfer">{currentLoc.bankTransfer}</SelectItem>
                    <SelectItem value="Instapay">{currentLoc.instapay}</SelectItem>
                    <SelectItem value="Other">{currentLoc.other}</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Instapay Reference */}
              {payMethod === 'Instapay' && (
                <div className="space-y-2 animate-in slide-in-from-top-3 duration-200">
                  <Label htmlFor="instapay-ref" className="text-xs font-semibold flex items-center justify-between">
                    <span>{currentLoc.instapayRef}</span>
                    <span className="text-[10px] text-muted-foreground font-mono">({instapayRef.length}/12)</span>
                  </Label>
                  <Input
                    id="instapay-ref"
                    maxLength={12}
                    value={instapayRef}
                    onChange={e => setInstapayRef(e.target.value.replace(/\D/g, ''))}
                    placeholder="123456789012"
                    className="h-11 rounded-xl bg-muted/30 focus-visible:ring-primary font-mono text-center tracking-widest"
                  />
                </div>
              )}

              {/* Notes */}
              <div className="space-y-2">
                <Label htmlFor="pay-notes" className="text-xs font-semibold">
                  {currentLoc.notes}
                </Label>
                <Input
                  id="pay-notes"
                  value={payNotes}
                  onChange={e => setPayNotes(e.target.value)}
                  placeholder={language === 'ar' ? 'ملاحظات إضافية للدفع...' : 'Additional notes for the payment...'}
                  className="h-11 rounded-xl bg-muted/30 focus-visible:ring-primary"
                />
              </div>
            </div>
          )}

          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              variant="outline"
              onClick={() => setSelectedPayment(null)}
              className="rounded-xl h-11 font-semibold flex-1"
            >
              {currentLoc.cancel}
            </Button>
            <Button
              onClick={handleConfirmPayment}
              disabled={isSubmitting}
              className="rounded-xl h-11 bg-emerald-500 hover:bg-emerald-600 text-white font-semibold flex-1"
            >
              {isSubmitting ? (language === 'ar' ? 'جاري الدفع...' : 'Paying...') : currentLoc.confirmPayment}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
