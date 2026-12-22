import React, { useEffect, useMemo, useState } from 'react';
import { downloadFile } from './utils/download';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useAppContext } from './context';
import { getTenantId } from './firebase';
import { useAuditLogs } from './hooks/useAuditLogs';
import { useAuth } from './contexts/AuthContext';
import { useLanguage } from './contexts/LanguageContext';
import { useSettings } from './contexts/SettingsContext';
import { format, parseISO, isAfter, isBefore, differenceInDays, subDays } from 'date-fns';
import { Download, Star, Users, DollarSign, TrendingUp, UserPlus, Activity, Award, Globe, Briefcase, BarChart3, ShieldAlert, Camera, Search, ArrowUpDown, ArrowUp, ArrowDown, RefreshCw, MessageSquarePlus, CheckCircle2, Clock, AlertCircle, PauseCircle, X, ChevronLeft, ChevronRight, PhoneOff } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell, PieChart, Pie, Legend } from 'recharts';
import { findSimilarPhoneClusters } from './utils/phoneSimilarity';
import { computeMemberGlobalStatus, GlobalMemberLifecycleStatus } from './utils/memberLifecycle';
import { getEffectivePaymentCollected } from './utils/pricing';
import { MemberReferralsDirectory } from './components/MemberReferralsDirectory';
import {
  isD1AdapterActive,
  fetchGuestConversionReportD1,
  type GuestConversionReportResponse,
} from './lib/d1FirestoreAdapter';

function inferPackageClassification(
  name: string,
  explicitCategory?: string,
  explicitHierarchy?: 'primary' | 'secondary'
): { packageCategory: string; packageHierarchy: 'primary' | 'secondary' } {
  const n = (name || '').toLowerCase();
  let cat = explicitCategory || 'Membership';
  if (!explicitCategory) {
    if (/\b(pt|personal\s*train|private\s*session|coach)\b/i.test(n)) cat = 'Personal Training';
    else if (/\b(recovery|ice\s*bath|sauna|jacuzzi|massage|cryo)\b/i.test(n)) cat = 'Recovery';
    else if (/\b(physio|rehab)\b/i.test(n)) cat = 'Physiotherapy';
    else if (/\b(nutrition|inbody|diet)\b/i.test(n)) cat = 'Nutrition';
    else if (/\b(boxing)\b/i.test(n)) cat = 'Boxing';
    else if (/\b(mma|kickboxing|bjj|grappling|muay\s*thai)\b/i.test(n)) cat = 'MMA';
    else if (/\b(class|group|spinning|yoga|pilates|crossfit|aerobics|zumba)\b/i.test(n)) cat = 'Group Classes';
    else if (/\b(assessment|fitness\s*test)\b/i.test(n)) cat = 'Assessment';
    else cat = 'Membership';
  }
  const hierarchy: 'primary' | 'secondary' =
    explicitHierarchy || (cat === 'Membership' ? 'primary' : 'secondary');
  return { packageCategory: cat, packageHierarchy: hierarchy };
}

const CHART_COLORS = ['#10b981', '#3b82f6', '#f59e0b', '#8b5cf6', '#ef4444', '#06b6d4', '#ec4899', '#14b8a6', '#f97316', '#6366f1'];

export type ReportId =
  | 'expired-members'
  | 'package-members'
  | 'income-by-service'
  | 'staff-invitations'
  | 'not-active-members'
  | 'guest-members'
  | 'marketing-report'
  | 'marketing-by-package'
  | 'package-upgrades'
  | 'trainer-exercise'
  | 'top-activity'
  | 'member-attendance'
  | 'member-points'
  | 'referrals'
  | 'national-members'
  | 'staff-logs'
  | 'similarity-mobile'
  | 'missing-photos';

interface ReportTab {
  id: ReportId;
  label: string;
  icon: React.ElementType;
}

export default function AdvancedReports({
  initialReport,
  embedded = false,
}: {
  initialReport?: ReportId;
  embedded?: boolean;
} = {}) {
  const {
    clients,
    payments,
    ptPackageRecords,
    attendances,
    users,
    coaches,
    branches,
    packages,
    fetchExpiredMembers,
    expiredLoaded,
    loadingExpired,
    fetchHistoricalPayments,
    historicalPaymentsLoaded,
    loadingHistoricalPayments,
    setActiveTab: setNavTab,
    setActiveClientId,
    addComment,
    addInteraction,
  } = useAppContext();
  const { currentUser } = useAuth();
  const { branding } = useSettings();

  const [activeReport, setActiveReport] = useState<ReportId>(initialReport || 'expired-members');

  useEffect(() => {
    if (initialReport) {
      setActiveReport(initialReport);
    }
  }, [initialReport]);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [branchFilter, setBranchFilter] = useState('all');
  const [staffFilter, setStaffFilter] = useState('all');
  const [trainerFilter, setTrainerFilter] = useState('all');
  const [packageFilter, setPackageFilter] = useState('all');
  const [hierarchyFilter, setHierarchyFilter] = useState<'all' | 'primary' | 'secondary'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'Expired' | 'Active' | 'Hold'>('Expired');
  const [renewalFilter, setRenewalFilter] = useState<'all' | 'OFF' | 'ON'>('OFF');
  const [activeSubSegment, setActiveSubSegment] = useState<'all-active' | 'expiring-7d' | 'expiring-30d' | 'hold'>('all-active');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [genderFilter, setGenderFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<
    | 'package-asc'
    | 'package-desc'
    | 'expiry-desc'
    | 'expiry-asc'
    | 'name-asc'
    | 'name-desc'
    | 'id-desc'
    | 'id-asc'
    | 'sales-asc'
  >('expiry-desc');
  const [rowLimit, setRowLimit] = useState<number>(250);
  const [colFilters, setColFilters] = useState<Record<string, string>>({});
  const [quickNoteClient, setQuickNoteClient] = useState<{ id: string; name: string } | null>(null);
  const [quickNoteText, setQuickNoteText] = useState('');
  const [quickNoteOutcome, setQuickNoteOutcome] = useState<string>('Comment');
  const [quickNoteFollowUpDate, setQuickNoteFollowUpDate] = useState('');
  const [quickNoteSaving, setQuickNoteSaving] = useState(false);

  // Server-side D1 Global Database Totals & RedGITS Guest Conversion Report state
  const d1Active = isD1AdapterActive();
  const [d1GuestReport, setD1GuestReport] = useState<GuestConversionReportResponse | null>(null);
  const [loadingGuestReport, setLoadingGuestReport] = useState(false);
  const [guestComeFromFilter, setGuestComeFromFilter] = useState('all');
  const [guestOnlyNoCall, setGuestOnlyNoCall] = useState(false);
  const [guestPage, setGuestPage] = useState(1);
  const [guestReportRefreshTick, setGuestReportRefreshTick] = useState(0);
  const [exportingAllGuests, setExportingAllGuests] = useState(false);

  // Ensure expired members / historical payments are loaded when needed (avoid burning Spark quota on Inzan mount)
  useEffect(() => {
    const isInzan = getTenantId() === 'inzanathletics';
    const thirtyDaysAgoStr = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const needsExpired = !isInzan || d1Active || activeReport === 'expired-members' || activeReport === 'referrals';
    const needsHistorical = !isInzan || (Boolean(dateFrom) && dateFrom < thirtyDaysAgoStr);

    if (needsExpired && !expiredLoaded && !loadingExpired && typeof fetchExpiredMembers === 'function') {
      fetchExpiredMembers();
    }
    if (needsHistorical && !historicalPaymentsLoaded && !loadingHistoricalPayments && typeof fetchHistoricalPayments === 'function') {
      fetchHistoricalPayments();
    }
  }, [
    activeReport,
    dateFrom,
    d1Active,
    expiredLoaded,
    loadingExpired,
    fetchExpiredMembers,
    historicalPaymentsLoaded,
    loadingHistoricalPayments,
    fetchHistoricalPayments,
  ]);

  // Fetch global D1 totals on mount and full server-side Guest Conversion metrics when viewing guest-members
  useEffect(() => {
    if (!d1Active) return;
    let active = true;
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const isGuestView = activeReport === 'guest-members';
    const delayMs = isGuestView ? 200 : 0;
    const timer = setTimeout(async () => {
      if (isGuestView && active) setLoadingGuestReport(true);
      try {
        const res = await fetchGuestConversionReportD1(
          isGuestView
            ? {
                dateFrom: dateFrom || undefined,
                dateTo: dateTo || undefined,
                salesRep: staffFilter !== 'all' ? staffFilter : undefined,
                comeFrom: guestComeFromFilter !== 'all' ? guestComeFromFilter : undefined,
                search: searchQuery.trim() || undefined,
                onlyNoCall: guestOnlyNoCall,
                page: guestPage,
                pageSize: Math.min(2000, Math.max(20, rowLimit || 50)),
              }
            : { page: 1, pageSize: 20 },
          ctrl?.signal
        );
        if (active) setD1GuestReport(res);
      } catch (err) {
        if ((err as Error)?.name !== 'AbortError') {
          console.warn('[AdvancedReports] D1 guest conversion report fetch failed:', err);
        }
      } finally {
        if (active && isGuestView) setLoadingGuestReport(false);
      }
    }, delayMs);

    return () => {
      active = false;
      ctrl?.abort();
      clearTimeout(timer);
    };
  }, [
    d1Active,
    activeReport,
    dateFrom,
    dateTo,
    staffFilter,
    guestComeFromFilter,
    searchQuery,
    guestOnlyNoCall,
    guestPage,
    rowLimit,
    guestReportRefreshTick,
  ]);

  // Audit logs are fetched on-demand (this page mounts lazily). Pass the report's
  // selected date range so the backend filters server-side instead of loading all logs.
  const { auditLogs } = useAuditLogs(currentUser, { dateFrom, dateTo });

  const safeParseDate = (d: any): Date | null => {
    if (!d) return null;
    try {
      const p = parseISO(d);
      return isNaN(p.getTime()) ? null : p;
    } catch {
      return null;
    }
  };

  const exportToCSV = (data: any[], filename: string) => {
    if (data.length === 0) return;
    const headers = Object.keys(data[0]);
    const csvContent = [
      headers.join(','),
      ...data.map(row =>
        headers
          .map(h => {
            const val = row[h];
            return typeof val === 'string' ? `"${val.replace(/"/g, '""')}"` : val;
          })
          .join(',')
      ),
    ].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    downloadFile(blob, `${filename}.csv`);
  };

  const exportToPDF = async (data: any[], filename: string) => {
    if (data.length === 0) return;
    const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
      import('jspdf'),
      import('jspdf-autotable'),
    ]);
    const doc = new jsPDF();
    const headers = Object.keys(data[0]);
    const body = data.map(row => headers.map(h => row[h] == null ? '' : String(row[h])));
    autoTable(doc, {
      head: [headers],
      body: body,
    });
    doc.save(`${filename}.pdf`);
  };

  const exportToXLSX = async (data: any[], filename: string) => {
    if (data.length === 0) return;
    const XLSX = await import('xlsx');
    const worksheet = XLSX.utils.json_to_sheet(data);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Sheet1');
    XLSX.writeFile(workbook, `${filename}.xlsx`);
  };

  const ExportMenu = ({ data, filename, className, variant = 'outline', size = 'sm', children }: any) => (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant={variant} size={size} className={className} />}>
        {children}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => exportToCSV(data, filename)}>Export as CSV</DropdownMenuItem>
        <DropdownMenuItem onClick={() => exportToPDF(data, filename)}>Export as PDF</DropdownMenuItem>
        <DropdownMenuItem onClick={() => exportToXLSX(data, filename)}>Export as XLSX</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );


  const reportTabs: ReportTab[] = [
    { id: 'expired-members', label: 'Expired Members', icon: Users },
    { id: 'package-members', label: 'Package Members', icon: Briefcase },
    { id: 'income-by-service', label: 'Income by Service', icon: DollarSign },
    { id: 'staff-invitations', label: 'Staff Invitations', icon: UserPlus },
    { id: 'not-active-members', label: 'Not Active Members', icon: Activity },
    { id: 'guest-members', label: 'Guest Members', icon: Users },
    { id: 'marketing-report', label: 'Marketing Report', icon: TrendingUp },
    { id: 'marketing-by-package', label: 'Marketing by Package', icon: BarChart3 },
    { id: 'package-upgrades', label: 'Package Upgrades', icon: TrendingUp },
    { id: 'trainer-exercise', label: 'Trainer Exercise', icon: Activity },
    { id: 'top-activity', label: 'Top Activity', icon: BarChart3 },
    { id: 'member-attendance', label: 'Member Attendance', icon: Activity },
    { id: 'member-points', label: 'Member Points', icon: Award },
    { id: 'referrals', label: 'Referrals', icon: UserPlus },
    { id: 'national-members', label: 'National Members', icon: Globe },
    { id: 'staff-logs', label: 'Staff Logs', icon: Briefcase },
    { id: 'similarity-mobile', label: 'Phone Similarity (7-Digit)', icon: ShieldAlert },
    { id: 'missing-photos', label: 'Missing Member Photos', icon: Camera },
  ];

  // --- Unique branch list ---
  const branchList = useMemo(() => {
    const set = new Set<string>();
    (clients || []).forEach(c => { if (c.branch) set.add(c.branch); });
    (payments || []).forEach(p => { if (p.branch) set.add(p.branch); });
    return Array.from(set).sort();
  }, [clients, payments]);

  // --- Unique staff (Sales Man) list ---
  const staffList = useMemo(() => {
    const set = new Set<string>();
    (clients || []).forEach(c => {
      if (c.salesName) set.add(c.salesName);
      if (c.salesRep) set.add(c.salesRep);
    });
    (payments || []).forEach(p => { if (p.salesName) set.add(p.salesName); });
    (users || []).forEach(u => {
      const r = String(u.role || '');
      if (u.name && (r === 'rep' || r === 'sales_manager' || r === 'admin' || r === 'manager')) set.add(u.name);
    });
    return Array.from(set).filter(Boolean).sort();
  }, [clients, payments, users]);

  // --- Unique trainer list ---
  const trainerList = useMemo(() => {
    const set = new Set<string>();
    (coaches || []).forEach(c => { if (c.name) set.add(c.name); });
    (users || []).forEach(u => {
      const r = String(u.role || '');
      if (u.name && (r === 'coach' || r === 'trainer' || r === 'fitness_manager')) set.add(u.name);
    });
    (clients || []).forEach(c => {
      if (c.staffAssignments?.coach?.staffName) set.add(c.staffAssignments.coach.staffName);
      if (Array.isArray(c.packages)) {
        c.packages.forEach(p => { if (p.trainerName) set.add(p.trainerName); });
      }
    });
    return Array.from(set).filter(Boolean).sort();
  }, [coaches, users, clients]);

  // --- Unique package list ---
  const packageList = useMemo(() => {
    const set = new Set<string>();
    (packages || []).forEach(p => { if (p.name) set.add(p.name.trim()); });
    (clients || []).forEach(c => {
      if (c.packageType) set.add(c.packageType.trim());
      if (Array.isArray(c.packages)) {
        c.packages.forEach(p => { if (p.packageName) set.add(p.packageName.trim()); });
      }
    });
    return Array.from(set).filter(Boolean).sort((a, b) => a.localeCompare(b));
  }, [packages, clients]);

  // --- Categories list (matching RedGITS + Inzan package categories) ---
  const categoryList = [
    'Membership',
    'Personal Training',
    'Group Classes',
    'Boxing',
    'MMA',
    'Recovery',
    'Nutrition',
    'Physiotherapy',
    'Assessment',
  ];

  // --- Users map (id -> name) ---
  const usersMap = useMemo(() => {
    const map: Record<string, string> = {};
    (users || []).forEach(u => {
      if (u.id && u.name) map[u.id] = u.name;
    });
    return map;
  }, [users]);

  // --- Client map (id -> client) ---
  const clientsMap = useMemo(() => {
    const map: Record<string, any> = {};
    (clients || []).forEach(c => {
      if (c.id) map[c.id] = c;
    });
    return map;
  }, [clients]);

  // --- Helper: extract deterministic global status, effective primary package, renewal state, and latest comment/call note ---
  const getClientReportDetails = (c: any) => {
    const lifecycle = computeMemberGlobalStatus(c);
    const pkgs = Array.isArray(c.packages) ? c.packages : [];
    const primaryPkg = lifecycle.effectivePrimaryPackage;
    const secondaryPkg = lifecycle.effectiveSecondaryPackage;
    const pkgName = (primaryPkg?.packageName || c.packageType || c.primaryPackageName || '').trim();
    const rawHierarchy = String(primaryPkg?.hierarchyType || primaryPkg?.packageHierarchy || c.packageHierarchy || '').toLowerCase();
    const explicitHierarchy: 'primary' | 'secondary' | undefined =
      rawHierarchy === 'secondary' ? 'secondary' : rawHierarchy === 'primary' ? 'primary' : undefined;
    const inferred = inferPackageClassification(
      pkgName,
      primaryPkg?.packageCategory || primaryPkg?.category || c.packageCategory,
      explicitHierarchy
    );

    const trainerName =
      primaryPkg?.trainerName ||
      secondaryPkg?.trainerName ||
      pkgs.find((p: any) => p.trainerName)?.trainerName ||
      c.staffAssignments?.coach?.staffName ||
      (c as any).trainerName ||
      '';

    const salesRepName =
      c.salesName ||
      c.salesRep ||
      (c.assignedTo ? usersMap[c.assignedTo] || c.assignedTo : '') ||
      primaryPkg?.createdBy ||
      '';

    const lastNote = lifecycle.lastNote;
    const lastCallText = lastNote.text;
    const followUpStatus =
      lastNote.outcome ||
      (lastNote.source === 'comment'
        ? 'Comment'
        : lastNote.source === 'feedback'
        ? 'Feedback'
        : lastNote.source === 'frontDesk'
        ? 'Front Desk'
        : '');
    const lastCallMeta = [
      lastNote.date ? String(lastNote.date).slice(0, 10) : '',
      lastNote.author || '',
      lastNote.nextFollowUp ? `Next: ${String(lastNote.nextFollowUp).slice(0, 10)}` : '',
    ]
      .filter(Boolean)
      .join(' • ');

    return {
      pkgName: pkgName || '—',
      secondaryPkgName: secondaryPkg?.packageName || c.secondaryPackageName || '',
      packageHierarchy: inferred.packageHierarchy,
      packageCategory: inferred.packageCategory,
      trainerName,
      salesRepName,
      globalStatus: lifecycle.globalStatus,
      hasActiveOrUpcomingPackage: lifecycle.hasActiveOrUpcomingPackage,
      hasActiveRenewal: lifecycle.hasActiveRenewal,
      isRenewedFromExpired: lifecycle.isRenewedFromExpired,
      effectiveExpiry: lifecycle.latestPackageEndDate || c.membershipExpiry || '',
      effectiveStart: lifecycle.effectiveStartDate || c.startDate || '',
      daysRemaining: lifecycle.daysRemaining,
      lastCallText,
      lastCallMeta,
      followUpStatus,
      nextFollowUp: lastNote.nextFollowUp || c.nextReminderDate || '',
    };
  };

  // --- Helper: date within range ---
  const isInDateRange = (dateStr: any): boolean => {
    const parsed = safeParseDate(dateStr);
    if (!parsed) return !dateFrom && !dateTo;
    if (dateFrom) {
      const from = safeParseDate(dateFrom);
      if (from && isBefore(parsed, from)) return false;
    }
    if (dateTo) {
      const to = safeParseDate(dateTo);
      if (to && isAfter(parsed, to)) return false;
    }
    return true;
  };

  // --- Helper: branch match ---
  const matchBranch = (b: string | undefined): boolean => {
    if (branchFilter === 'all') return true;
    return (b || '') === branchFilter;
  };

  // --- Helper: staff match ---
  const matchStaff = (s: string | undefined, alt?: string): boolean => {
    if (staffFilter === 'all') return true;
    const target = staffFilter.toLowerCase();
    return (s || '').toLowerCase() === target || (alt || '').toLowerCase() === target;
  };

  // --- Helper: advanced client filter (Package, Trainer, Type, Category, Gender, Renewal, Search) ---
  const matchesAdvancedClientFilters = (
    c: any,
    details = getClientReportDetails(c),
    options?: { applyRenewalFilter?: boolean }
  ): boolean => {
    // Trainer filter
    if (trainerFilter !== 'all') {
      const tLower = trainerFilter.toLowerCase();
      const pkgs = Array.isArray(c.packages) ? c.packages : [];
      const matchesAnyPkgTrainer = pkgs.some((p: any) => (p.trainerName || '').toLowerCase() === tLower);
      if (details.trainerName.toLowerCase() !== tLower && !matchesAnyPkgTrainer) return false;
    }

    // Package filter
    if (packageFilter !== 'all') {
      const pLower = packageFilter.toLowerCase();
      const pkgs = Array.isArray(c.packages) ? c.packages : [];
      const matchesPkgArray = pkgs.some((p: any) => (p.packageName || '').trim().toLowerCase() === pLower);
      if (details.pkgName.toLowerCase() !== pLower && (c.packageType || '').trim().toLowerCase() !== pLower && !matchesPkgArray) return false;
    }

    // Hierarchy Type filter (Primary Membership vs Secondary Package)
    if (hierarchyFilter !== 'all') {
      const pkgs = Array.isArray(c.packages) ? c.packages : [];
      const matchesPkgHierarchy = pkgs.some((p: any) => {
        const inf = inferPackageClassification(p.packageName || '', p.packageCategory || p.category, p.packageHierarchy);
        return inf.packageHierarchy === hierarchyFilter;
      });
      if (details.packageHierarchy !== hierarchyFilter && !matchesPkgHierarchy) return false;
    }

    // Category filter (Membership, Personal Training, Group Classes, Recovery, etc.)
    if (categoryFilter !== 'all') {
      const pkgs = Array.isArray(c.packages) ? c.packages : [];
      const matchesPkgCat = pkgs.some((p: any) => {
        const inf = inferPackageClassification(p.packageName || '', p.packageCategory || p.category, p.packageHierarchy);
        return inf.packageCategory.toLowerCase() === categoryFilter.toLowerCase();
      });
      if (details.packageCategory.toLowerCase() !== categoryFilter.toLowerCase() && !matchesPkgCat) return false;
    }

    // Gender (Male / Female) filter
    if (genderFilter !== 'all') {
      if ((c.gender || '').toLowerCase() !== genderFilter.toLowerCase()) return false;
    }

    // Renewal filter (OFF = did not renew / purged of active renewals, ON = renewed after prior expiry)
    // Scoped strictly to Expired Members report so Active & Expiring Soon reports are never masked out
    if (options?.applyRenewalFilter && renewalFilter !== 'all') {
      if (renewalFilter === 'ON' && !details.hasActiveRenewal) return false;
      if (renewalFilter === 'OFF' && details.hasActiveRenewal) return false;
    }

    // Search query (Name, Member ID, Lead ID, Phone, Package, Sales Rep, Trainer, Last Call / Note, Status)
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      const hay = [
        c.name,
        c.memberId,
        c.leadId,
        c.redgitsId,
        c.phone,
        details.pkgName,
        details.salesRepName,
        details.trainerName,
        details.lastCallText,
        details.followUpStatus,
        details.globalStatus,
        c.branch,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }

    // Per-column inline filters (RedGITS style)
    if (colFilters.name && !(c.name || '').toLowerCase().includes(colFilters.name.toLowerCase())) return false;
    if (colFilters.memberId && !String(c.memberId || c.leadId || '').toLowerCase().includes(colFilters.memberId.toLowerCase())) return false;
    if (colFilters.phone && !String(c.phone || '').toLowerCase().includes(colFilters.phone.toLowerCase())) return false;
    if (colFilters.status && !`${details.globalStatus} ${details.followUpStatus}`.toLowerCase().includes(colFilters.status.toLowerCase())) return false;
    if (colFilters.package && !details.pkgName.toLowerCase().includes(colFilters.package.toLowerCase())) return false;
    if (colFilters.type && !`${details.packageHierarchy} ${details.packageCategory}`.toLowerCase().includes(colFilters.type.toLowerCase())) return false;
    if (colFilters.expiry && !String(details.effectiveExpiry || '').toLowerCase().includes(colFilters.expiry.toLowerCase())) return false;
    if (colFilters.sales && !details.salesRepName.toLowerCase().includes(colFilters.sales.toLowerCase())) return false;
    if (colFilters.trainer && !details.trainerName.toLowerCase().includes(colFilters.trainer.toLowerCase())) return false;
    if (colFilters.lastCall && !`${details.lastCallText} ${details.followUpStatus}`.toLowerCase().includes(colFilters.lastCall.toLowerCase())) return false;
    if (colFilters.branch && !String(c.branch || '').toLowerCase().includes(colFilters.branch.toLowerCase())) return false;

    return true;
  };

  // --- Helper: sort client rows by Package, Expiry Date, Name, Member ID, or Sales Rep ---
  const sortClientRows = <T extends any>(rows: T[]): T[] => {
    const copy = [...rows];
    copy.sort((a: any, b: any) => {
      if (sortBy === 'package-asc' || sortBy === 'package-desc') {
        const dA = getClientReportDetails(a);
        const dB = getClientReportDetails(b);
        const pkgA = (dA.pkgName || 'zzz').toLowerCase();
        const pkgB = (dB.pkgName || 'zzz').toLowerCase();
        const cmp = pkgA.localeCompare(pkgB);
        if (cmp !== 0) return sortBy === 'package-asc' ? cmp : -cmp;
      }
      if (sortBy === 'expiry-desc' || sortBy === 'expiry-asc') {
        const dA = safeParseDate(getClientReportDetails(a).effectiveExpiry || a.createdAt)?.getTime() || 0;
        const dB = safeParseDate(getClientReportDetails(b).effectiveExpiry || b.createdAt)?.getTime() || 0;
        if (dA !== dB) return sortBy === 'expiry-desc' ? dB - dA : dA - dB;
      }
      if (sortBy === 'name-asc' || sortBy === 'name-desc') {
        const cmp = (a.name || '').localeCompare(b.name || '');
        if (cmp !== 0) return sortBy === 'name-asc' ? cmp : -cmp;
      }
      if (sortBy === 'id-desc' || sortBy === 'id-asc') {
        const idA = Number(String(a.memberId || a.leadId || a.redgitsId || '0').replace(/\D/g, '')) || 0;
        const idB = Number(String(b.memberId || b.leadId || b.redgitsId || '0').replace(/\D/g, '')) || 0;
        if (idA !== idB) return sortBy === 'id-desc' ? idB - idA : idA - idB;
      }
      if (sortBy === 'sales-asc') {
        const sA = (a.salesName || a.salesRep || '').toLowerCase();
        const sB = (b.salesName || b.salesRep || '').toLowerCase();
        const cmp = sA.localeCompare(sB);
        if (cmp !== 0) return cmp;
      }
      return (a.name || '').localeCompare(b.name || '');
    });
    return copy;
  };

  const toggleColumnSort = (col: 'package' | 'expiry' | 'name' | 'id' | 'sales') => {
    if (col === 'package') {
      setSortBy(prev => (prev === 'package-asc' ? 'package-desc' : 'package-asc'));
    } else if (col === 'expiry') {
      setSortBy(prev => (prev === 'expiry-desc' ? 'expiry-asc' : 'expiry-desc'));
    } else if (col === 'name') {
      setSortBy(prev => (prev === 'name-asc' ? 'name-desc' : 'name-asc'));
    } else if (col === 'id') {
      setSortBy(prev => (prev === 'id-desc' ? 'id-asc' : 'id-desc'));
    } else if (col === 'sales') {
      setSortBy('sales-asc');
    }
  };

  // ============================================================
  // 1. Expired Members (Strictly Purged of Active Renewals by Global Status)
  // ============================================================
  const expiredMembersData = useMemo(() => {
    const todayStr = new Date().toISOString().slice(0, 10);
    const filtered = (clients || []).filter(c => {
      const details = getClientReportDetails(c);
      if (details.globalStatus === 'GUEST') return false;

      if (statusFilter === 'Expired') {
        if (renewalFilter === 'ON') {
          // Auditing historical expired members who have since renewed
          if (!details.isRenewedFromExpired && details.globalStatus !== 'EXPIRED') return false;
        } else if (renewalFilter === 'OFF') {
          // CRITICAL FIX: Strictly purge any member who holds an active, hold, or upcoming package!
          if (details.hasActiveOrUpcomingPackage || details.globalStatus !== 'EXPIRED') return false;
        } else {
          if (!details.isRenewedFromExpired && details.globalStatus !== 'EXPIRED') return false;
        }
      } else if (statusFilter === 'Active') {
        if (details.globalStatus !== 'ACTIVE' && details.globalStatus !== 'EXPIRING_SOON') return false;
      } else if (statusFilter === 'Hold') {
        if (details.globalStatus !== 'HOLD') return false;
      }

      // Evaluate date range against the member's MOST RECENT package expiry (`effectiveExpiry` = MAX(endDate))
      const expiryStr = details.effectiveExpiry ? String(details.effectiveExpiry).slice(0, 10) : '';
      if (statusFilter === 'Expired' && renewalFilter !== 'ON' && expiryStr) {
        const minBound = dateFrom || '2000-01-01';
        const maxBound = dateTo || todayStr;
        if (expiryStr < minBound || expiryStr > maxBound) return false;
      } else if (!isInDateRange(details.effectiveExpiry)) {
        return false;
      }

      if (!matchBranch(c.branch)) return false;
      if (!matchStaff(details.salesRepName, c.salesRep)) return false;
      if (!matchesAdvancedClientFilters(c, details, { applyRenewalFilter: statusFilter === 'Expired' })) return false;
      return true;
    });
    return sortClientRows(filtered);
  }, [
    clients,
    dateFrom,
    dateTo,
    branchFilter,
    staffFilter,
    trainerFilter,
    packageFilter,
    hierarchyFilter,
    statusFilter,
    renewalFilter,
    categoryFilter,
    genderFilter,
    searchQuery,
    sortBy,
    usersMap,
    colFilters,
  ]);

  const expiredByPackageChartData = useMemo(() => {
    const map: Record<string, number> = {};
    expiredMembersData.forEach(c => {
      const d = getClientReportDetails(c);
      const pkg = d.pkgName !== '—' ? d.pkgName : 'Unknown';
      map[pkg] = (map[pkg] || 0) + 1;
    });
    return Object.entries(map)
      .sort(([, a], [, b]) => b - a)
      .slice(0, 12)
      .map(([name, count]) => ({ name, count }));
  }, [expiredMembersData]);

  const expiredChartData = useMemo(() => {
    const map: Record<string, number> = {};
    expiredMembersData.forEach(c => {
      const d = safeParseDate(getClientReportDetails(c).effectiveExpiry);
      const key = d ? format(d, 'yyyy-MM') : 'Unknown';
      map[key] = (map[key] || 0) + 1;
    });
    return Object.entries(map)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, count]) => ({ month, count }));
  }, [expiredMembersData]);

  // ============================================================
  // 2. Package / Active Members (Evaluated by Global Status)
  // ============================================================
  const packageMembersData = useMemo(() => {
    const filtered = (clients || []).filter(c => {
      const details = getClientReportDetails(c);
      const isGlobalActiveOrHold =
        details.globalStatus === 'ACTIVE' ||
        details.globalStatus === 'EXPIRING_SOON' ||
        details.globalStatus === 'HOLD';
      if (!isGlobalActiveOrHold) return false;

      if (activeSubSegment === 'expiring-7d') {
        if (details.globalStatus !== 'EXPIRING_SOON') return false;
      } else if (activeSubSegment === 'expiring-30d') {
        if (details.globalStatus === 'HOLD' || !details.effectiveExpiry || details.daysRemaining < 0 || details.daysRemaining > 30) return false;
      } else if (activeSubSegment === 'hold') {
        if (details.globalStatus !== 'HOLD') return false;
      }

      if ((dateFrom || dateTo) && !isInDateRange(details.effectiveExpiry)) return false;
      if (!matchBranch(c.branch)) return false;
      if (!matchStaff(details.salesRepName, c.salesRep)) return false;
      // Never apply the Expired-tab renewalFilter ('OFF' = purge active renewals) to Active/Expiring members
      if (!matchesAdvancedClientFilters(c, details, { applyRenewalFilter: false })) return false;
      return true;
    });
    return sortClientRows(filtered);
  }, [
    clients,
    activeSubSegment,
    dateFrom,
    dateTo,
    branchFilter,
    staffFilter,
    trainerFilter,
    packageFilter,
    hierarchyFilter,
    categoryFilter,
    genderFilter,
    searchQuery,
    sortBy,
    usersMap,
    colFilters,
  ]);

  const packageChartData = useMemo(() => {
    const map: Record<string, number> = {};
    packageMembersData.forEach(c => {
      const d = getClientReportDetails(c);
      const pkg = d.pkgName !== '—' ? d.pkgName : 'Unknown';
      map[pkg] = (map[pkg] || 0) + 1;
    });
    return Object.entries(map)
      .sort(([, a], [, b]) => b - a)
      .map(([name, count]) => ({ name, count }));
  }, [packageMembersData]);

  // ============================================================
  // 3. Income by Service Category
  // ============================================================
  const incomeByServiceData = useMemo(() => {
    const validPayments = (payments || []).filter(p => !p.deleted_at && (p as any).excludeFromTotals !== true && (p as any).isDuplicate !== true && p.status !== 'refunded');
    const filtered = validPayments.filter(p => {
      if (!isInDateRange(p.date || p.created_at)) return false;
      if (!matchBranch(p.branch)) return false;
      return true;
    });
    const map: Record<string, number> = {};
    filtered.forEach(p => {
      const cat = p.package_category_type || 'Other';
      map[cat] = (map[cat] || 0) + getEffectivePaymentCollected(p);
    });
    return Object.entries(map).map(([name, value]) => ({ name, value }));
  }, [payments, dateFrom, dateTo, branchFilter]);

  // ============================================================
  // 4. Staff Invitations
  // ============================================================
  const staffInvitationsData = useMemo(() => {
    const filtered = (clients || []).filter(c => {
      if (!matchBranch(c.branch)) return false;
      return true;
    });
    const map: Record<string, { total: number; active: number; expired: number }> = {};
    filtered.forEach(c => {
      const rep = c.salesName || 'Unassigned';
      if (!map[rep]) map[rep] = { total: 0, active: 0, expired: 0 };
      map[rep].total++;
      if (c.status === 'Active') map[rep].active++;
      if (c.status === 'Expired') map[rep].expired++;
    });
    return Object.entries(map)
      .sort(([, a], [, b]) => b.total - a.total)
      .map(([salesRep, data]) => ({ salesRep, ...data }));
  }, [clients, branchFilter]);

  // ============================================================
  // 5. Not Active Members (No attendance in 30 days)
  // ============================================================
  const notActiveMembersData = useMemo(() => {
    const thirtyDaysAgo = subDays(new Date(), 30);
    const attendanceMap: Record<string, string> = {};
    (attendances || []).forEach(a => {
      if (!a.clientId) return;
      const d = safeParseDate(a.date);
      if (!d) return;
      const existing = attendanceMap[a.clientId];
      if (!existing || isAfter(d, safeParseDate(existing)!)) {
        attendanceMap[a.clientId] = a.date;
      }
    });
    return (clients || [])
      .filter(c => {
        if (c.status !== 'Active') return false;
        if (!matchBranch(c.branch)) return false;
        const lastAtt = attendanceMap[c.id];
        if (!lastAtt) return true; // never attended
        const lastDate = safeParseDate(lastAtt);
        if (!lastDate) return true;
        return isBefore(lastDate, thirtyDaysAgo);
      })
      .map(c => ({
        ...c,
        lastAttendance: attendanceMap[c.id] || null,
      }));
  }, [clients, attendances, branchFilter]);

  // ============================================================
  // 6. Guest Members (RedGITS REPORTS FOR GUEST + Leads)
  // ============================================================
  const guestMembersData = useMemo(() => {
    const filtered = (clients || []).filter(c => {
      const isGuestOrLead =
        c.status === 'Lead' ||
        (c.typeOfClient && c.typeOfClient.toLowerCase().includes('guest'));
      if (!isGuestOrLead) return false;
      if (!isInDateRange(c.createdAt)) return false;
      if (!matchBranch(c.branch)) return false;
      const details = getClientReportDetails(c);
      if (!matchStaff(details.salesRepName, c.salesRep)) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const hay = [
          c.name,
          c.leadId,
          c.redgitsId,
          c.phone,
          details.salesRepName,
          c.comeFromType,
          c.source,
          details.lastCallText,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return sortClientRows(filtered);
  }, [clients, dateFrom, dateTo, branchFilter, staffFilter, searchQuery, sortBy, usersMap]);

  // ============================================================
  // 7. Marketing Report
  // ============================================================
  const marketingReportData = useMemo(() => {
    const filtered = (clients || []).filter(c => matchBranch(c.branch));
    const map: Record<string, { total: number; active: number; expired: number }> = {};
    filtered.forEach(c => {
      const src = c.source || 'Unknown';
      if (!map[src]) map[src] = { total: 0, active: 0, expired: 0 };
      map[src].total++;
      if (c.status === 'Active') map[src].active++;
      if (c.status === 'Expired') map[src].expired++;
    });
    return Object.entries(map)
      .sort(([, a], [, b]) => b.total - a.total)
      .map(([source, data]) => ({
        source,
        ...data,
        conversionRate: data.total > 0 ? ((data.active / data.total) * 100).toFixed(1) + '%' : '0%',
      }));
  }, [clients, branchFilter]);

  const marketingChartData = useMemo(() => {
    return marketingReportData.map(d => ({ name: d.source, count: d.total }));
  }, [marketingReportData]);

  // ============================================================
  // 8. Marketing by Package
  // ============================================================
  const marketingByPackageData = useMemo(() => {
    const validPayments = (payments || []).filter(p => !p.deleted_at && (p as any).excludeFromTotals !== true && (p as any).isDuplicate !== true);
    const filtered = validPayments.filter(p => {
      if (!isInDateRange(p.date || p.created_at)) return false;
      if (!matchBranch(p.branch)) return false;
      return true;
    });
    const map: Record<string, { count: number; revenue: number }> = {};
    filtered.forEach(p => {
      const client = clientsMap[p.clientId];
      const src = client?.source || 'Unknown';
      const pkg = p.packageType || 'Unknown';
      const key = `${src}|||${pkg}`;
      if (!map[key]) map[key] = { count: 0, revenue: 0 };
      map[key].count++;
      map[key].revenue += getEffectivePaymentCollected(p);
    });
    return Object.entries(map)
      .sort(([, a], [, b]) => b.revenue - a.revenue)
      .map(([key, data]) => {
        const [source, packageType] = key.split('|||');
        return { source, packageType, ...data };
      });
  }, [payments, clientsMap, dateFrom, dateTo, branchFilter]);

  // ============================================================
  // 9. Package Upgrades
  // ============================================================
  const packageUpgradesData = useMemo(() => {
    return (payments || []).filter(p => {
      if (!p.isUpgradePayment) return false;
      if (p.deleted_at || (p as any).excludeFromTotals === true || (p as any).isDuplicate === true) return false;
      if (!isInDateRange(p.date || p.created_at)) return false;
      if (!matchBranch(p.branch)) return false;
      if (!matchStaff(p.salesName)) return false;
      return true;
    });
  }, [payments, dateFrom, dateTo, branchFilter, staffFilter]);

  // ============================================================
  // 10. Trainer Exercise
  // ============================================================
  const trainerExerciseData = useMemo(() => {
    const filtered = (ptPackageRecords || []).filter(r => {
      if (!isInDateRange(r.date)) return false;
      if (!matchBranch(r.branch)) return false;
      return true;
    });
    const map: Record<string, { total: number; attended: number; noShow: number; cancelled: number }> = {};
    filtered.forEach(r => {
      const tid = r.trainerId || 'Unknown';
      if (!map[tid]) map[tid] = { total: 0, attended: 0, noShow: 0, cancelled: 0 };
      map[tid].total++;
      if (r.status === 'Attended') map[tid].attended++;
      if (r.status === 'No Show') map[tid].noShow++;
      if (r.status === 'Cancelled') map[tid].cancelled++;
    });
    return Object.entries(map)
      .sort(([, a], [, b]) => b.total - a.total)
      .map(([trainerId, data]) => ({
        trainerId,
        trainerName: usersMap[trainerId] || trainerId,
        ...data,
      }));
  }, [ptPackageRecords, dateFrom, dateTo, branchFilter, usersMap]);

  const trainerChartData = useMemo(() => {
    return trainerExerciseData.map(d => ({ name: d.trainerName, attended: d.attended, noShow: d.noShow }));
  }, [trainerExerciseData]);

  // ============================================================
  // 11. Top Activity (Attendances by day of week)
  // ============================================================
  const topActivityData = useMemo(() => {
    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const counts = [0, 0, 0, 0, 0, 0, 0];
    const filtered = (attendances || []).filter(a => {
      if (!isInDateRange(a.date)) return false;
      if (!matchBranch(a.branch)) return false;
      return true;
    });
    filtered.forEach(a => {
      const d = safeParseDate(a.date);
      if (d) { const day = d.getDay(); counts[day] = (counts[day] ?? 0) + 1; }
    });
    // Reorder to Mon-Sun
    const reordered = [1, 2, 3, 4, 5, 6, 0].map(i => ({
      day: dayNames[i],
      checkIns: counts[i],
    }));
    return reordered;
  }, [attendances, dateFrom, dateTo, branchFilter]);

  // ============================================================
  // 12. Member Attendance
  // ============================================================
  const memberAttendanceData = useMemo(() => {
    const map: Record<string, { count: number; lastDate: string | null }> = {};
    const filtered = (attendances || []).filter(a => {
      if (!isInDateRange(a.date)) return false;
      if (!matchBranch(a.branch)) return false;
      return true;
    });
    filtered.forEach(a => {
      if (!a.clientId) return;
      if (!map[a.clientId]) map[a.clientId] = { count: 0, lastDate: null };
      map[a.clientId]!.count++;
      const d = safeParseDate(a.date);
      const existing = map[a.clientId]!.lastDate ? safeParseDate(map[a.clientId]!.lastDate) : null;
      if (d && (!existing || isAfter(d, existing))) {
        map[a.clientId]!.lastDate = a.date;
      }
    });
    return Object.entries(map)
      .map(([clientId, data]) => {
        const client = clientsMap[clientId];
        return {
          clientId,
          name: client?.name || 'Unknown',
          memberId: client?.memberId || '',
          totalAttendances: data.count,
          lastAttendance: data.lastDate,
        };
      })
      .sort((a, b) => b.totalAttendances - a.totalAttendances);
  }, [attendances, clientsMap, dateFrom, dateTo, branchFilter]);

  // ============================================================
  // 13. Member Points
  // ============================================================
  const memberPointsData = useMemo(() => {
    return (clients || [])
      .filter(c => matchBranch(c.branch))
      .sort((a, b) => (Number(b.points) || 0) - (Number(a.points) || 0))
      .map((c, i) => ({
        rank: i + 1,
        name: c.name,
        memberId: c.memberId,
        points: Number(c.points) || 0,
        packageType: c.packageType || '',
        branch: c.branch || '',
      }));
  }, [clients, branchFilter]);

  // ============================================================
  // 14. Referrals
  // ============================================================
  const referralsData = useMemo(() => {
    const directLeads = (clients || []).filter(c => {
      if (!c.referredBy && !c.referredByName) return false;
      if (!matchBranch(c.branch)) return false;
      return true;
    });
    const seenPhones = new Set(directLeads.map(c => String(c.phone || '').replace(/\D/g, '').slice(-10)));
    const embeddedRefs: any[] = [];
    (clients || []).forEach(host => {
      if (!matchBranch(host.branch)) return;
      const refs = Array.isArray((host as any).referrals) ? (host as any).referrals : [];
      refs.forEach((r: any) => {
        const cleanP = String(r.phone || '').replace(/\D/g, '').slice(-10);
        if (cleanP && seenPhones.has(cleanP)) return;
        if (cleanP) seenPhones.add(cleanP);
        embeddedRefs.push({
          id: r.leadClientId || r.id || `ref-${host.id}-${cleanP}`,
          name: r.name || 'Referred Friend',
          phone: r.phone || '—',
          status: 'Lead',
          stage: 'New',
          source: 'Referral',
          referredBy: host.id,
          referredByName: r.referredByName || host.name,
          branch: host.branch || branches?.[0] || ((branding?.companyName || '').toLowerCase().includes('inzan') ? 'Garden 8' : 'Maxim Compound'),
          createdAt: r.createdAt || host.createdAt,
        });
      });
    });
    return [...directLeads, ...embeddedRefs];
  }, [clients, branchFilter]);

  // ============================================================
  // 15. National Members
  // ============================================================
  const nationalMembersData = useMemo(() => {
    const filtered = (clients || []).filter(c => matchBranch(c.branch));
    const map: Record<string, number> = {};
    filtered.forEach(c => {
      const nat = c.nationality || 'Unknown';
      map[nat] = (map[nat] || 0) + 1;
    });
    const total = filtered.length;
    return Object.entries(map)
      .sort(([, a], [, b]) => b - a)
      .map(([nationality, count]) => ({
        nationality,
        count,
        percentage: total > 0 ? ((count / total) * 100).toFixed(1) + '%' : '0%',
      }));
  }, [clients, branchFilter]);

  const nationalPieData = useMemo(() => {
    return nationalMembersData.slice(0, 10).map(d => ({ name: d.nationality, value: d.count }));
  }, [nationalMembersData]);

  // ============================================================
  // 16. Staff Logs
  // ============================================================
  const staffLogsData = useMemo(() => {
    return (auditLogs || []).filter(l => {
      if (!isInDateRange(l.timestamp)) return false;
      if (!matchBranch(l.branch)) return false;
      if (staffFilter !== 'all' && l.userId !== staffFilter && l.userName !== staffFilter) return false;
      return true;
    });
  }, [auditLogs, dateFrom, dateTo, branchFilter, staffFilter]);

  // --- Unique users from audit logs for filter ---
  const auditUsersList = useMemo(() => {
    const set = new Set<string>();
    (auditLogs || []).forEach(l => {
      if (l.userName) set.add(l.userName);
    });
    return Array.from(set).sort();
  }, [auditLogs]);

  // ============================================================
  // Render helpers
  // ============================================================

  const formatDate = (d: any): string => {
    const parsed = safeParseDate(d);
    return parsed ? format(parsed, 'dd MMM yyyy') : '—';
  };

  const formatDateTime = (d: any): string => {
    const parsed = safeParseDate(d);
    return parsed ? format(parsed, 'dd MMM yyyy HH:mm') : '—';
  };

  const formatCurrency = (v: number): string => {
    return new Intl.NumberFormat('en-US', { style: 'decimal', minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(v);
  };

  const openAccountDetails = (clientId?: string) => {
    if (!clientId) return;
    if (typeof setActiveClientId === 'function' && typeof setNavTab === 'function') {
      setActiveClientId(clientId);
      setNavTab('clients');
    }
  };

  const resetAllFilters = () => {
    setDateFrom('');
    setDateTo('');
    setBranchFilter('all');
    setStaffFilter('all');
    setTrainerFilter('all');
    setPackageFilter('all');
    setHierarchyFilter('all');
    setStatusFilter(activeReport === 'package-members' ? 'Active' : 'Expired');
    setRenewalFilter('OFF');
    setActiveSubSegment('all-active');
    setCategoryFilter('all');
    setGenderFilter('all');
    setSearchQuery('');
    setSortBy('expiry-desc');
    setColFilters({});
    setGuestComeFromFilter('all');
    setGuestOnlyNoCall(false);
    setGuestPage(1);
  };

  const handleSaveQuickNote = async () => {
    if (!quickNoteClient || !quickNoteText.trim()) return;
    setQuickNoteSaving(true);
    try {
      const cleanText = quickNoteText.trim();
      if (quickNoteOutcome === 'Comment') {
        await addComment(quickNoteClient.id, cleanText, currentUser?.name);
      } else {
        await addInteraction(quickNoteClient.id, {
          type: 'Call',
          date: new Date().toISOString(),
          outcome: quickNoteOutcome as any,
          notes: cleanText,
          nextFollowUp: quickNoteFollowUpDate || undefined,
        });
        await addComment(
          quickNoteClient.id,
          `[${quickNoteOutcome}] ${cleanText}${quickNoteFollowUpDate ? ` (Follow-up: ${quickNoteFollowUpDate})` : ''}`,
          currentUser?.name
        );
      }
      setQuickNoteClient(null);
      setQuickNoteText('');
      setQuickNoteOutcome('Comment');
      setQuickNoteFollowUpDate('');
      setGuestReportRefreshTick(t => t + 1);
    } finally {
      setQuickNoteSaving(false);
    }
  };

  const renderGlobalStatusBadge = (globalStatus: GlobalMemberLifecycleStatus, daysRemaining?: number) => {
    if (globalStatus === 'EXPIRING_SOON') {
      return (
        <Badge className="bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 text-[10px] font-bold gap-1">
          <Clock className="h-3 w-3" /> Expiring ({daysRemaining ?? 0}d)
        </Badge>
      );
    }
    if (globalStatus === 'ACTIVE') {
      return (
        <Badge className="bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 text-[10px] font-bold gap-1">
          <CheckCircle2 className="h-3 w-3" /> Active{typeof daysRemaining === 'number' && daysRemaining > 0 ? ` (${daysRemaining}d)` : ''}
        </Badge>
      );
    }
    if (globalStatus === 'HOLD') {
      return (
        <Badge className="bg-blue-500/15 text-blue-600 dark:text-blue-400 border border-blue-500/30 text-[10px] font-bold gap-1">
          <PauseCircle className="h-3 w-3" /> On Hold
        </Badge>
      );
    }
    if (globalStatus === 'EXPIRED') {
      return (
        <Badge className="bg-red-500/15 text-red-600 dark:text-red-400 border border-red-500/30 text-[10px] font-bold gap-1">
          <AlertCircle className="h-3 w-3" /> Expired
        </Badge>
      );
    }
    return (
      <Badge variant="secondary" className="text-[10px] font-bold">
        Guest
      </Badge>
    );
  };

  const renderFollowUpBadge = (followUpStatus?: string) => {
    if (!followUpStatus) {
      return <span className="text-[10px] text-muted-foreground">No Note</span>;
    }
    const lower = followUpStatus.toLowerCase();
    const cls = lower.includes('not interested')
      ? 'bg-red-500/10 text-red-600 border-red-500/25'
      : lower.includes('interested') || lower.includes('booked') || lower.includes('paid')
      ? 'bg-emerald-500/10 text-emerald-600 border-emerald-500/25'
      : lower.includes('follow') || lower.includes('later') || lower.includes('answer')
      ? 'bg-amber-500/10 text-amber-600 border-amber-500/25'
      : 'bg-primary/10 text-primary border-primary/25';
    return (
      <Badge variant="outline" className={`text-[10px] font-semibold ${cls}`}>
        {followUpStatus}
      </Badge>
    );
  };

  const renderLastNoteCell = (c: any, d: ReturnType<typeof getClientReportDetails>) => (
    <div className="flex items-start justify-between gap-2 max-w-[260px]">
      <div className="min-w-0 flex-1">
        {d.lastCallText ? (
          <div className="flex flex-col" title={d.lastCallText}>
            <div className="flex items-center gap-1.5 mb-0.5">
              {d.followUpStatus && renderFollowUpBadge(d.followUpStatus)}
            </div>
            <span className="text-xs font-medium text-foreground truncate block">{d.lastCallText}</span>
            {d.lastCallMeta && <span className="text-[10px] text-muted-foreground truncate block">{d.lastCallMeta}</span>}
          </div>
        ) : (
          <span className="text-xs text-muted-foreground italic">No comment logged</span>
        )}
      </div>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => {
          setQuickNoteClient({ id: c.id, name: c.name });
          setQuickNoteText('');
          setQuickNoteOutcome('Comment');
          setQuickNoteFollowUpDate(d.nextFollowUp ? String(d.nextFollowUp).slice(0, 10) : '');
        }}
        title="Add Comment or Follow-Up Status Note"
        className="h-6 px-1.5 text-[10px] text-primary hover:bg-primary/10 shrink-0"
      >
        <MessageSquarePlus className="h-3.5 w-3.5 mr-0.5" /> Note
      </Button>
    </div>
  );

  // --- Filter Row component (SECTION 1 CARD: REPORTS FILTER & SEARCH CRITERIA) ---
  const FilterRow = ({
    showStaff = false,
    showDateRange = true,
    showAdvancedMemberFilters = false,
    showSearchAndSort = false,
    showStatusAndRenewal = false,
  }: {
    showStaff?: boolean;
    showDateRange?: boolean;
    showAdvancedMemberFilters?: boolean;
    showSearchAndSort?: boolean;
    showStatusAndRenewal?: boolean;
  }) => (
    <div className="rounded-2xl border-2 border-primary/25 bg-card shadow-md mb-6 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-primary/10 border-b border-primary/20 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <Badge className="bg-primary text-primary-foreground text-[10px] font-black uppercase tracking-wider">
            Section 1
          </Badge>
          <span className="text-xs font-black uppercase tracking-wider text-foreground">
            Reports — Filter &amp; Search Criteria
          </span>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="h-7 text-xs font-semibold"
          onClick={resetAllFilters}
        >
          Clear All Filters
        </Button>
      </div>
      <div className="p-4 space-y-3">
        <div className="flex flex-wrap items-end gap-3">
        {(showSearchAndSort || showAdvancedMemberFilters) && (
          <div className="space-y-1 flex-1 min-w-[220px]">
            <label className="text-xs font-medium text-muted-foreground">Search (Name, ID, Phone, Package, Call)</label>
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
              <Input
                type="text"
                placeholder="Search member name, ID, phone, package..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="pl-8 h-9 bg-background text-xs"
              />
            </div>
          </div>
        )}
        {showDateRange && (
          <>
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">From Date</label>
              <Input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} className="w-38 h-9 bg-background text-xs" />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">To Date</label>
              <Input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)} className="w-38 h-9 bg-background text-xs" />
            </div>
          </>
        )}
        {showStaff && (
          <div className="space-y-1">
            <label className="text-xs font-medium text-muted-foreground">Sales Man</label>
            <Select value={staffFilter} onValueChange={v => setStaffFilter(v || 'all')}>
              <SelectTrigger className="w-44 h-9 bg-background text-xs">
                <SelectValue placeholder="All Sales Reps" />
              </SelectTrigger>
              <SelectContent className="max-h-72">
                <SelectItem value="all">All</SelectItem>
                {staffList.map(s => (
                  <SelectItem key={s} value={s}>{s}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        {showAdvancedMemberFilters && (
          <>
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">Trainer Name</label>
              <Select value={trainerFilter} onValueChange={v => setTrainerFilter(v || 'all')}>
                <SelectTrigger className="w-44 h-9 bg-background text-xs">
                  <SelectValue placeholder="ALL" />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  <SelectItem value="all">ALL</SelectItem>
                  {trainerList.map(t => (
                    <SelectItem key={t} value={t}>{t}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">Package</label>
              <Select value={packageFilter} onValueChange={v => setPackageFilter(v || 'all')}>
                <SelectTrigger className="w-52 h-9 bg-background text-xs">
                  <SelectValue placeholder="ALL" />
                </SelectTrigger>
                <SelectContent className="max-h-80">
                  <SelectItem value="all">ALL Packages ({packageList.length})</SelectItem>
                  {packageList.map(p => (
                    <SelectItem key={p} value={p}>{p}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">Type</label>
              <Select value={hierarchyFilter} onValueChange={v => setHierarchyFilter((v as any) || 'all')}>
                <SelectTrigger className="w-44 h-9 bg-background text-xs">
                  <SelectValue placeholder="ALL" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">ALL (Primary & Secondary)</SelectItem>
                  <SelectItem value="primary">Primary Membership</SelectItem>
                  <SelectItem value="secondary">Secondary Package</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </>
        )}
        {showStatusAndRenewal && (
          <>
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">Status</label>
              <Select value={statusFilter} onValueChange={v => setStatusFilter((v as any) || 'all')}>
                <SelectTrigger className="w-36 h-9 bg-background text-xs">
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">ALL</SelectItem>
                  <SelectItem value="Expired">Expired</SelectItem>
                  <SelectItem value="Active">Active</SelectItem>
                  <SelectItem value="Hold">Hold / Frozen</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">Renewal</label>
              <Select value={renewalFilter} onValueChange={v => setRenewalFilter((v as any) || 'all')}>
                <SelectTrigger className="w-36 h-9 bg-background text-xs">
                  <SelectValue placeholder="ALL" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">ALL</SelectItem>
                  <SelectItem value="OFF">OFF (Did Not Renew)</SelectItem>
                  <SelectItem value="ON">ON (Renewed)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </>
        )}
        {showAdvancedMemberFilters && (
          <>
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">Categories</label>
              <Select value={categoryFilter} onValueChange={v => setCategoryFilter(v || 'all')}>
                <SelectTrigger className="w-44 h-9 bg-background text-xs">
                  <SelectValue placeholder="ALL" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">ALL</SelectItem>
                  {categoryList.map(cat => (
                    <SelectItem key={cat} value={cat}>{cat}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">Male / Female</label>
              <Select value={genderFilter} onValueChange={v => setGenderFilter(v || 'all')}>
                <SelectTrigger className="w-36 h-9 bg-background text-xs">
                  <SelectValue placeholder="ALL" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">ALL</SelectItem>
                  <SelectItem value="Male">Male</SelectItem>
                  <SelectItem value="Female">Female</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </>
        )}
        <div className="space-y-1">
          <label className="text-xs font-medium text-muted-foreground">Branch</label>
          <Select value={branchFilter} onValueChange={v => setBranchFilter(v || 'all')}>
            <SelectTrigger className="w-40 h-9 bg-background text-xs">
              <SelectValue placeholder="All Branches" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Branches</SelectItem>
              {branchList.map(b => (
                <SelectItem key={b} value={b}>{b}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {(showSearchAndSort || showAdvancedMemberFilters) && (
          <div className="space-y-1">
            <label className="text-xs font-medium text-muted-foreground">Sort By</label>
            <Select value={sortBy} onValueChange={v => setSortBy((v as any) || 'expiry-desc')}>
              <SelectTrigger className="w-48 h-9 bg-background text-xs font-semibold">
                <SelectValue placeholder="Sort By" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="package-asc">Package (A → Z)</SelectItem>
                <SelectItem value="package-desc">Package (Z → A)</SelectItem>
                <SelectItem value="expiry-desc">Expiry Date (Newest)</SelectItem>
                <SelectItem value="expiry-asc">Expiry Date (Oldest)</SelectItem>
                <SelectItem value="id-desc">Member ID (High → Low)</SelectItem>
                <SelectItem value="id-asc">Member ID (Low → High)</SelectItem>
                <SelectItem value="name-asc">Name (A → Z)</SelectItem>
                <SelectItem value="name-desc">Name (Z → A)</SelectItem>
                <SelectItem value="sales-asc">Sales Rep (A → Z)</SelectItem>
              </SelectContent>
            </Select>
          </div>
        )}
        <Button
          variant="outline"
          size="sm"
          className="h-9 text-xs"
          onClick={resetAllFilters}
        >
          Clear Filters
        </Button>
      </div>
      </div>
    </div>
  );

  // --- Empty state ---
  const EmptyState = ({ message }: { message: string }) => (
    <div className="flex flex-col items-center justify-center py-16 text-muted-foreground">
      <BarChart3 className="h-12 w-12 mb-3 opacity-30" />
      <p className="text-sm">{message}</p>
    </div>
  );

  // --- Table wrapper ---
  const TableWrapper = ({ children }: { children: React.ReactNode }) => (
    <div className="overflow-x-auto rounded-md border border-border">
      <table className="w-full text-sm">
        {children}
      </table>
    </div>
  );

  const Th = ({ children, className = '', onClick }: { children: React.ReactNode; className?: string; onClick?: () => void }) => (
    <th
      onClick={onClick}
      className={`px-3 py-2 text-left text-xs font-semibold text-muted-foreground bg-muted/50 whitespace-nowrap ${onClick ? 'cursor-pointer hover:text-foreground select-none' : ''} ${className}`}
    >
      {children}
    </th>
  );

  const SortIndicator = ({ activeAsc, activeDesc }: { activeAsc: boolean; activeDesc: boolean }) => {
    if (activeAsc) return <ArrowUp className="inline h-3 w-3 ml-1 text-primary" />;
    if (activeDesc) return <ArrowDown className="inline h-3 w-3 ml-1 text-primary" />;
    return <ArrowUpDown className="inline h-3 w-3 ml-1 opacity-40" />;
  };

  const Td = ({ children, className = '', title }: { children: React.ReactNode; className?: string; title?: string }) => (
    <td title={title} className={`px-3 py-2 whitespace-nowrap text-foreground ${className}`}>
      {children}
    </td>
  );

  // ============================================================
  // Report renderers
  // ============================================================

  const renderExpiredMembers = () => (
    <div className="space-y-6">
      <FilterRow
        showStaff
        showDateRange
        showAdvancedMemberFilters
        showSearchAndSort
        showStatusAndRenewal
      />

      {/* SECTION 2 CARD: REPORTS FOR EXPIRED MEMBERS (RESULTS TABLE & INLINE COLUMN FILTERS) */}
      <div className="rounded-2xl border-2 border-emerald-500/25 bg-card shadow-md overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 bg-emerald-500/10 border-b border-emerald-500/20 px-4 py-3">
          <div className="flex items-center gap-2 flex-wrap">
            <Badge className="bg-emerald-600 text-white text-[10px] font-black uppercase tracking-wider">
              Section 2
            </Badge>
            <h3 className="text-sm font-black uppercase tracking-wider text-foreground">
              Reports For Expired Members
            </h3>
            <Badge variant="secondary">
              {expiredMembersData.length} {statusFilter === 'all' ? 'matching members' : `${statusFilter.toLowerCase()} members`}
            </Badge>
            {statusFilter === 'Expired' && renewalFilter !== 'ON' && (
              <Badge className="bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 text-[10px] font-bold">
                Active Renewals Purged
              </Badge>
            )}
            {loadingExpired && (
              <Badge variant="outline" className="text-xs gap-1">
                <RefreshCw className="h-3 w-3 animate-spin" /> Loading full expired members archive...
              </Badge>
            )}
            {packageFilter !== 'all' && (
              <Badge variant="outline" className="text-xs border-primary/40 text-primary">
                Package: {packageFilter}
              </Badge>
            )}
            {categoryFilter !== 'all' && (
              <Badge variant="outline" className="text-xs">
                Category: {categoryFilter}
              </Badge>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Select value={String(rowLimit)} onValueChange={v => setRowLimit(Number(v) || 250)}>
              <SelectTrigger className="w-32 h-8 text-xs bg-background">
                <SelectValue placeholder="Rows" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="25">25 records</SelectItem>
                <SelectItem value="50">50 records</SelectItem>
                <SelectItem value="100">100 records</SelectItem>
                <SelectItem value="250">250 records</SelectItem>
                <SelectItem value="500">500 records</SelectItem>
                <SelectItem value="1000">1,000 records</SelectItem>
                <SelectItem value="10000">Show All</SelectItem>
              </SelectContent>
            </Select>
            <ExportMenu
              data={expiredMembersData.map(c => {
                const d = getClientReportDetails(c);
                return {
                  Name: c.name,
                  MemberId: c.memberId || '',
                  Phone: c.phone || '',
                  Gender: c.gender || '',
                  GlobalStatus: d.globalStatus,
                  Package: d.pkgName,
                  Category: d.packageCategory,
                  Type: d.packageHierarchy === 'primary' ? 'Primary Membership' : 'Secondary Package',
                  Renewal: d.hasActiveRenewal ? 'ON' : 'OFF',
                  ExpiryDate: formatDate(d.effectiveExpiry),
                  SalesRep: d.salesRepName,
                  Trainer: d.trainerName,
                  FollowUpStatus: d.followUpStatus || '',
                  LastCommentOrCall: d.lastCallText,
                  Branch: c.branch || '',
                };
              })}
              filename="expired_members"
            >
              <Download className="h-4 w-4 mr-1" /> Export ({expiredMembersData.length})
            </ExportMenu>
          </div>
        </div>

        <div className="p-4">
          {expiredMembersData.length === 0 ? <EmptyState message="No matching members found for the selected filters." /> : (
            <>
              <TableWrapper>
                <thead>
                  <tr>
                    <Th onClick={() => toggleColumnSort('name')}>
                      Member Name <SortIndicator activeAsc={sortBy === 'name-asc'} activeDesc={sortBy === 'name-desc'} />
                    </Th>
                    <Th onClick={() => toggleColumnSort('id')}>
                      Member ID <SortIndicator activeAsc={sortBy === 'id-asc'} activeDesc={sortBy === 'id-desc'} />
                    </Th>
                    <Th>Phone</Th>
                    <Th>Global Status</Th>
                    <Th onClick={() => toggleColumnSort('package')}>
                      Member Package <SortIndicator activeAsc={sortBy === 'package-asc'} activeDesc={sortBy === 'package-desc'} />
                    </Th>
                    <Th>Type / Category</Th>
                    <Th onClick={() => toggleColumnSort('expiry')}>
                      Latest Expire Date <SortIndicator activeAsc={sortBy === 'expiry-asc'} activeDesc={sortBy === 'expiry-desc'} />
                    </Th>
                    <Th onClick={() => toggleColumnSort('sales')}>
                      SalesMan <SortIndicator activeAsc={sortBy === 'sales-asc'} activeDesc={false} />
                    </Th>
                    <Th>Trainer</Th>
                    <Th>Last Comment / Call &amp; Status</Th>
                    <Th>Branch</Th>
                  </tr>
                  {/* Per-column inline filter row (RedGITS style) */}
                  <tr className="bg-muted/30 border-t border-border">
                    <th className="p-1.5">
                      <Input
                        value={colFilters.name || ''}
                        onChange={e => setColFilters(p => ({ ...p, name: e.target.value }))}
                        placeholder="Member Name"
                        className="h-7 text-[11px] bg-background"
                      />
                    </th>
                    <th className="p-1.5">
                      <Input
                        value={colFilters.memberId || ''}
                        onChange={e => setColFilters(p => ({ ...p, memberId: e.target.value }))}
                        placeholder="Member ID"
                        className="h-7 text-[11px] bg-background"
                      />
                    </th>
                    <th className="p-1.5">
                      <Input
                        value={colFilters.phone || ''}
                        onChange={e => setColFilters(p => ({ ...p, phone: e.target.value }))}
                        placeholder="Phone"
                        className="h-7 text-[11px] bg-background"
                      />
                    </th>
                    <th className="p-1.5">
                      <Input
                        value={colFilters.status || ''}
                        onChange={e => setColFilters(p => ({ ...p, status: e.target.value }))}
                        placeholder="Status"
                        className="h-7 text-[11px] bg-background"
                      />
                    </th>
                    <th className="p-1.5">
                      <Input
                        value={colFilters.package || ''}
                        onChange={e => setColFilters(p => ({ ...p, package: e.target.value }))}
                        placeholder="Member Package"
                        className="h-7 text-[11px] bg-background"
                      />
                    </th>
                    <th className="p-1.5">
                      <Input
                        value={colFilters.type || ''}
                        onChange={e => setColFilters(p => ({ ...p, type: e.target.value }))}
                        placeholder="Type"
                        className="h-7 text-[11px] bg-background"
                      />
                    </th>
                    <th className="p-1.5">
                      <Input
                        value={colFilters.expiry || ''}
                        onChange={e => setColFilters(p => ({ ...p, expiry: e.target.value }))}
                        placeholder="Expire Date"
                        className="h-7 text-[11px] bg-background"
                      />
                    </th>
                    <th className="p-1.5">
                      <Input
                        value={colFilters.sales || ''}
                        onChange={e => setColFilters(p => ({ ...p, sales: e.target.value }))}
                        placeholder="SalesMan"
                        className="h-7 text-[11px] bg-background"
                      />
                    </th>
                    <th className="p-1.5">
                      <Input
                        value={colFilters.trainer || ''}
                        onChange={e => setColFilters(p => ({ ...p, trainer: e.target.value }))}
                        placeholder="Trainer"
                        className="h-7 text-[11px] bg-background"
                      />
                    </th>
                    <th className="p-1.5">
                      <Input
                        value={colFilters.lastCall || ''}
                        onChange={e => setColFilters(p => ({ ...p, lastCall: e.target.value }))}
                        placeholder="Comment / Call / Disposition"
                        className="h-7 text-[11px] bg-background"
                      />
                    </th>
                    <th className="p-1.5">
                      <Input
                        value={colFilters.branch || ''}
                        onChange={e => setColFilters(p => ({ ...p, branch: e.target.value }))}
                        placeholder="Branch"
                        className="h-7 text-[11px] bg-background"
                      />
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {expiredMembersData.slice(0, rowLimit).map((c, i) => {
                    const d = getClientReportDetails(c);
                    return (
                      <tr key={c.id || i} className="border-t border-border hover:bg-muted/30 transition-colors">
                        <Td className="font-medium">
                          <button
                            type="button"
                            onClick={() => openAccountDetails(c.id)}
                            className="text-left font-semibold text-foreground hover:text-primary hover:underline cursor-pointer"
                          >
                            {c.name}
                          </button>
                          {c.gender && (
                            <span className="ml-1.5 text-[10px] text-muted-foreground">({c.gender})</span>
                          )}
                        </Td>
                        <Td>
                          <button
                            type="button"
                            onClick={() => openAccountDetails(c.id)}
                            className="font-mono text-xs text-primary hover:underline cursor-pointer"
                          >
                            {c.memberId || '—'}
                          </button>
                        </Td>
                        <Td>
                          <button
                            type="button"
                            onClick={() => openAccountDetails(c.id)}
                            className="hover:text-primary hover:underline cursor-pointer"
                          >
                            {c.phone || '—'}
                          </button>
                        </Td>
                        <Td>{renderGlobalStatusBadge(d.globalStatus, d.daysRemaining)}</Td>
                        <Td>
                          <Badge variant="outline" className="text-xs font-semibold">
                            {d.pkgName}
                          </Badge>
                        </Td>
                        <Td>
                          <div className="flex items-center gap-1">
                            <Badge variant="secondary" className="text-[10px]">
                              {d.packageHierarchy === 'primary' ? 'Primary' : 'Secondary'}
                            </Badge>
                            <span className="text-xs text-muted-foreground">{d.packageCategory}</span>
                          </div>
                        </Td>
                        <Td>{formatDate(d.effectiveExpiry)}</Td>
                        <Td>{d.salesRepName || '—'}</Td>
                        <Td>{d.trainerName || '—'}</Td>
                        <Td>{renderLastNoteCell(c, d)}</Td>
                        <Td>{c.branch || '—'}</Td>
                      </tr>
                    );
                  })}
                </tbody>
              </TableWrapper>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mt-6">
                {expiredByPackageChartData.length > 0 && (
                  <div>
                    <h3 className="text-sm font-semibold mb-2 text-foreground">Members by Package (Top 12)</h3>
                    <ResponsiveContainer width="100%" height={260}>
                      <BarChart data={expiredByPackageChartData}>
                        <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                        <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                        <Tooltip />
                        <Bar dataKey="count" radius={[4, 4, 0, 0]}>
                          {expiredByPackageChartData.map((_, i) => (
                            <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
                {expiredChartData.length > 0 && (
                  <div>
                    <h3 className="text-sm font-semibold mb-2 text-foreground">Expired Members by Month</h3>
                    <ResponsiveContainer width="100%" height={260}>
                      <BarChart data={expiredChartData}>
                        <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                        <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                        <Tooltip />
                        <Bar dataKey="count" radius={[4, 4, 0, 0]}>
                          {expiredChartData.map((_, i) => (
                            <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );

  const renderPackageMembers = () => (
    <div className="space-y-6">
      <FilterRow
        showStaff
        showDateRange
        showAdvancedMemberFilters
        showSearchAndSort
      />

      {/* Quick Sub-Segment Bar for Active Members */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            { id: 'all-active', label: 'All Active & Hold Members' },
            { id: 'expiring-7d', label: 'Expiring ≤ 7 Days (Urgent Follow-Up)' },
            { id: 'expiring-30d', label: 'Expiring ≤ 30 Days (Renewal Window)' },
            { id: 'hold', label: 'On Hold / Frozen' },
          ] as const
        ).map(seg => (
          <Button
            key={seg.id}
            type="button"
            size="sm"
            variant={activeSubSegment === seg.id ? 'default' : 'outline'}
            onClick={() => setActiveSubSegment(seg.id)}
            className="h-8 text-xs font-semibold"
          >
            {seg.label}
          </Button>
        ))}
      </div>

      {/* SECTION 2 CARD: ACTIVE / PACKAGE MEMBERS WITH SALES COMMENTS & STATUS */}
      <div className="rounded-2xl border-2 border-emerald-500/25 bg-card shadow-md overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 bg-emerald-500/10 border-b border-emerald-500/20 px-4 py-3">
          <div className="flex items-center gap-2 flex-wrap">
            <Badge className="bg-emerald-600 text-white text-[10px] font-black uppercase tracking-wider">
              Section 2
            </Badge>
            <h3 className="text-sm font-black uppercase tracking-wider text-foreground">
              Reports For Active &amp; Package Members
            </h3>
            <Badge variant="secondary">{packageMembersData.length} active members</Badge>
            {packageFilter !== 'all' && (
              <Badge variant="outline" className="text-xs border-primary/40 text-primary">
                Package: {packageFilter}
              </Badge>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Select value={String(rowLimit)} onValueChange={v => setRowLimit(Number(v) || 250)}>
              <SelectTrigger className="w-32 h-8 text-xs bg-background">
                <SelectValue placeholder="Rows" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="25">25 records</SelectItem>
                <SelectItem value="50">50 records</SelectItem>
                <SelectItem value="100">100 records</SelectItem>
                <SelectItem value="250">250 records</SelectItem>
                <SelectItem value="500">500 records</SelectItem>
                <SelectItem value="1000">1,000 records</SelectItem>
                <SelectItem value="10000">Show All</SelectItem>
              </SelectContent>
            </Select>
            <ExportMenu
              data={packageMembersData.map(c => {
                const d = getClientReportDetails(c);
                return {
                  Name: c.name,
                  MemberId: c.memberId,
                  Phone: c.phone,
                  GlobalStatus: d.globalStatus,
                  DaysRemaining: d.daysRemaining,
                  FollowUpStatus: d.followUpStatus || 'No Note',
                  LastCommentOrNote: d.lastCallText || '',
                  Package: d.pkgName,
                  SecondaryPackage: d.secondaryPkgName || '',
                  Category: d.packageCategory,
                  Type: d.packageHierarchy === 'primary' ? 'Primary Membership' : 'Secondary Package',
                  StartDate: formatDate(d.effectiveStart),
                  EndDate: formatDate(d.effectiveExpiry),
                  Sessions: c.sessionsRemaining,
                  SalesRep: d.salesRepName,
                  Trainer: d.trainerName,
                  Branch: c.branch,
                };
              })}
              filename="active_package_members"
            >
              <Download className="h-4 w-4 mr-1" /> Export ({packageMembersData.length})
            </ExportMenu>
          </div>
        </div>

        <div className="p-4">
          {packageMembersData.length === 0 ? (
            <EmptyState message="No active members found." />
          ) : (
            <>
              <TableWrapper>
                <thead>
                  <tr>
                    <Th onClick={() => toggleColumnSort('name')}>
                      Member Name <SortIndicator activeAsc={sortBy === 'name-asc'} activeDesc={sortBy === 'name-desc'} />
                    </Th>
                    <Th onClick={() => toggleColumnSort('id')}>
                      Member ID <SortIndicator activeAsc={sortBy === 'id-asc'} activeDesc={sortBy === 'id-desc'} />
                    </Th>
                    <Th>Phone</Th>
                    <Th>Status</Th>
                    <Th>Last Comment / Call &amp; Status</Th>
                    <Th onClick={() => toggleColumnSort('package')}>
                      Package <SortIndicator activeAsc={sortBy === 'package-asc'} activeDesc={sortBy === 'package-desc'} />
                    </Th>
                    <Th>Type / Category</Th>
                    <Th>Start</Th>
                    <Th onClick={() => toggleColumnSort('expiry')}>
                      Expire Date <SortIndicator activeAsc={sortBy === 'expiry-asc'} activeDesc={sortBy === 'expiry-desc'} />
                    </Th>
                    <Th>Sessions</Th>
                    <Th onClick={() => toggleColumnSort('sales')}>
                      Sales Rep <SortIndicator activeAsc={sortBy === 'sales-asc'} activeDesc={false} />
                    </Th>
                    <Th>Trainer</Th>
                    <Th>Branch</Th>
                  </tr>
                  <tr className="bg-muted/30 border-t border-border">
                    <th className="p-1.5">
                      <Input
                        value={colFilters.name || ''}
                        onChange={e => setColFilters(p => ({ ...p, name: e.target.value }))}
                        placeholder="Member Name"
                        className="h-7 text-[11px] bg-background"
                      />
                    </th>
                    <th className="p-1.5">
                      <Input
                        value={colFilters.memberId || ''}
                        onChange={e => setColFilters(p => ({ ...p, memberId: e.target.value }))}
                        placeholder="Member ID"
                        className="h-7 text-[11px] bg-background"
                      />
                    </th>
                    <th className="p-1.5">
                      <Input
                        value={colFilters.phone || ''}
                        onChange={e => setColFilters(p => ({ ...p, phone: e.target.value }))}
                        placeholder="Phone"
                        className="h-7 text-[11px] bg-background"
                      />
                    </th>
                    <th className="p-1.5">
                      <Input
                        value={colFilters.status || ''}
                        onChange={e => setColFilters(p => ({ ...p, status: e.target.value }))}
                        placeholder="Active / Hold / Expiring"
                        className="h-7 text-[11px] bg-background"
                      />
                    </th>
                    <th className="p-1.5">
                      <Input
                        value={colFilters.lastCall || ''}
                        onChange={e => setColFilters(p => ({ ...p, lastCall: e.target.value }))}
                        placeholder="Filter by comment / note..."
                        className="h-7 text-[11px] bg-background"
                      />
                    </th>
                    <th className="p-1.5">
                      <Input
                        value={colFilters.package || ''}
                        onChange={e => setColFilters(p => ({ ...p, package: e.target.value }))}
                        placeholder="Package"
                        className="h-7 text-[11px] bg-background"
                      />
                    </th>
                    <th className="p-1.5">
                      <Input
                        value={colFilters.type || ''}
                        onChange={e => setColFilters(p => ({ ...p, type: e.target.value }))}
                        placeholder="Type"
                        className="h-7 text-[11px] bg-background"
                      />
                    </th>
                    <th className="p-1.5" />
                    <th className="p-1.5">
                      <Input
                        value={colFilters.expiry || ''}
                        onChange={e => setColFilters(p => ({ ...p, expiry: e.target.value }))}
                        placeholder="Expire Date"
                        className="h-7 text-[11px] bg-background"
                      />
                    </th>
                    <th className="p-1.5" />
                    <th className="p-1.5">
                      <Input
                        value={colFilters.sales || ''}
                        onChange={e => setColFilters(p => ({ ...p, sales: e.target.value }))}
                        placeholder="Sales Rep"
                        className="h-7 text-[11px] bg-background"
                      />
                    </th>
                    <th className="p-1.5">
                      <Input
                        value={colFilters.trainer || ''}
                        onChange={e => setColFilters(p => ({ ...p, trainer: e.target.value }))}
                        placeholder="Trainer"
                        className="h-7 text-[11px] bg-background"
                      />
                    </th>
                    <th className="p-1.5">
                      <Input
                        value={colFilters.branch || ''}
                        onChange={e => setColFilters(p => ({ ...p, branch: e.target.value }))}
                        placeholder="Branch"
                        className="h-7 text-[11px] bg-background"
                      />
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {packageMembersData.slice(0, rowLimit).map((c, i) => {
                    const d = getClientReportDetails(c);
                    return (
                      <tr key={c.id || i} className="border-t border-border hover:bg-muted/30 transition-colors">
                        <Td className="font-medium">
                          <button
                            type="button"
                            onClick={() => openAccountDetails(c.id)}
                            className="text-left font-semibold text-foreground hover:text-primary hover:underline cursor-pointer"
                          >
                            {c.name}
                          </button>
                          {c.gender && (
                            <span className="ml-1.5 text-[10px] text-muted-foreground">({c.gender})</span>
                          )}
                        </Td>
                        <Td>
                          <button
                            type="button"
                            onClick={() => openAccountDetails(c.id)}
                            className="font-mono text-xs text-primary hover:underline cursor-pointer"
                          >
                            {c.memberId || '—'}
                          </button>
                        </Td>
                        <Td>{c.phone || '—'}</Td>
                        <Td>{renderGlobalStatusBadge(d.globalStatus, d.daysRemaining)}</Td>
                        <Td>{renderLastNoteCell(c, d)}</Td>
                        <Td>
                          <div className="flex flex-col gap-0.5">
                            <Badge variant="outline" className="text-xs w-fit">
                              {d.pkgName}
                            </Badge>
                            {d.secondaryPkgName && (
                              <span className="text-[10px] text-muted-foreground">+ {d.secondaryPkgName}</span>
                            )}
                          </div>
                        </Td>
                        <Td>
                          <div className="flex items-center gap-1">
                            <Badge variant="secondary" className="text-[10px]">
                              {d.packageHierarchy === 'primary' ? 'Primary' : 'Secondary'}
                            </Badge>
                            <span className="text-xs text-muted-foreground">{d.packageCategory}</span>
                          </div>
                        </Td>
                        <Td>{formatDate(d.effectiveStart)}</Td>
                        <Td>{formatDate(d.effectiveExpiry)}</Td>
                        <Td>{c.sessionsRemaining ?? '—'}</Td>
                        <Td>{d.salesRepName || '—'}</Td>
                        <Td>{d.trainerName || '—'}</Td>
                        <Td>{c.branch || '—'}</Td>
                      </tr>
                    );
                  })}
                </tbody>
              </TableWrapper>
              {packageChartData.length > 0 && (
                <div className="mt-6">
                  <h3 className="text-sm font-semibold mb-2 text-foreground">Members per Package</h3>
                  <ResponsiveContainer width="100%" height={260}>
                    <BarChart data={packageChartData}>
                      <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Bar dataKey="count" radius={[4, 4, 0, 0]}>
                        {packageChartData.map((_, i) => (
                          <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );

  const renderIncomeByService = () => {
    const total = incomeByServiceData.reduce((s, d) => s + d.value, 0);
    return (
      <>
        <FilterRow showDateRange />
        <div className="flex items-center justify-between mb-3">
          <Badge variant="secondary">Total: {formatCurrency(total)}</Badge>
          <ExportMenu data={
            incomeByServiceData.map(d => ({ Category: d.name, Revenue: d.value }))} filename="income_by_service"><Download className="h-4 w-4 mr-1" /> Export</ExportMenu>
        </div>
        {incomeByServiceData.length === 0 ? <EmptyState message="No payment data found." /> : (
          <>
            <TableWrapper>
              <thead><tr><Th>Service Category</Th><Th>Revenue</Th><Th>Share</Th></tr></thead>
              <tbody>
                {incomeByServiceData.map((d, i) => (
                  <tr key={i} className="border-t border-border hover:bg-muted/30 transition-colors">
                    <Td className="font-medium">{d.name}</Td>
                    <Td>{formatCurrency(d.value)}</Td>
                    <Td>{total > 0 ? ((d.value / total) * 100).toFixed(1) + '%' : '0%'}</Td>
                  </tr>
                ))}
              </tbody>
            </TableWrapper>
            <div className="mt-6 flex justify-center">
              <ResponsiveContainer width="100%" height={300}>
                <PieChart>
                  <Pie data={incomeByServiceData} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={100} label={({ name, percent }) => `${name} (${((percent || 0) * 100).toFixed(0)}%)`}>
                    {incomeByServiceData.map((_, i) => (
                      <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip formatter={(v: any) => formatCurrency(v)} />
                  <Legend />
                </PieChart>
              </ResponsiveContainer>
            </div>
          </>
        )}
      </>
    );
  };

  const renderStaffInvitations = () => (
    <>
      <FilterRow showDateRange={false} />
      <div className="flex items-center justify-between mb-3">
        <Badge variant="secondary">{staffInvitationsData.length} staff members</Badge>
        <ExportMenu data={
          staffInvitationsData.map(d => ({ SalesRep: d.salesRep, Total: d.total, Active: d.active, Expired: d.expired }))} filename="staff_invitations"><Download className="h-4 w-4 mr-1" /> Export</ExportMenu>
      </div>
      {staffInvitationsData.length === 0 ? <EmptyState message="No staff data found." /> : (
        <>
          <TableWrapper>
            <thead><tr><Th>Sales Rep</Th><Th>Total Members</Th><Th>Active</Th><Th>Expired</Th></tr></thead>
            <tbody>
              {staffInvitationsData.map((d, i) => (
                <tr key={i} className="border-t border-border hover:bg-muted/30 transition-colors">
                  <Td className="font-medium">{d.salesRep}</Td>
                  <Td>{d.total}</Td>
                  <Td><span className="text-emerald-500 font-medium">{d.active}</span></Td>
                  <Td><span className="text-red-500 font-medium">{d.expired}</span></Td>
                </tr>
              ))}
            </tbody>
          </TableWrapper>
          <div className="mt-6">
            <h3 className="text-sm font-semibold mb-2 text-foreground">Members by Staff</h3>
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={staffInvitationsData}>
                <XAxis dataKey="salesRep" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="total" radius={[4, 4, 0, 0]}>
                  {staffInvitationsData.map((_, i) => (
                    <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </>
      )}
    </>
  );

  const renderNotActiveMembers = () => (
    <>
      <FilterRow showDateRange={false} />
      <div className="flex items-center justify-between mb-3">
        <Badge variant="secondary">{notActiveMembersData.length} inactive members (30+ days)</Badge>
        <ExportMenu data={
          notActiveMembersData.map(c => ({
            Name: c.name, MemberId: c.memberId, Phone: c.phone, Package: c.packageType,
            LastAttendance: c.lastAttendance ? formatDate(c.lastAttendance) : 'Never', Branch: c.branch,
          }))} filename="not_active_members"><Download className="h-4 w-4 mr-1" /> Export</ExportMenu>
      </div>
      {notActiveMembersData.length === 0 ? <EmptyState message="All active members have recent attendance." /> : (
        <TableWrapper>
          <thead><tr>
            <Th>Name</Th><Th>Member ID</Th><Th>Phone</Th><Th>Package</Th><Th>Last Attendance</Th><Th>Branch</Th>
          </tr></thead>
          <tbody>
            {notActiveMembersData.slice(0, 200).map((c, i) => (
              <tr key={c.id || i} className="border-t border-border hover:bg-muted/30 transition-colors">
                <Td className="font-medium">
                  <button
                    type="button"
                    onClick={() => openAccountDetails(c.id)}
                    className="text-left font-semibold text-foreground hover:text-primary hover:underline cursor-pointer"
                  >
                    {c.name}
                  </button>
                </Td>
                <Td>{c.memberId || '—'}</Td>
                <Td>{c.phone || '—'}</Td>
                <Td>{c.packageType || '—'}</Td>
                <Td>{c.lastAttendance ? formatDate(c.lastAttendance) : <span className="text-red-500">Never</span>}</Td>
                <Td>{c.branch || '—'}</Td>
              </tr>
            ))}
          </tbody>
        </TableWrapper>
      )}
    </>
  );

  const handleExportAllMatchingGuestsCsv = async () => {
    if (exportingAllGuests) return;
    setExportingAllGuests(true);
    try {
      const res = await fetchGuestConversionReportD1({
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        salesRep: staffFilter !== 'all' ? staffFilter : undefined,
        comeFrom: guestComeFromFilter !== 'all' ? guestComeFromFilter : undefined,
        search: searchQuery.trim() || undefined,
        onlyNoCall: guestOnlyNoCall,
        page: 1,
        pageSize: 2000,
      });
      exportToCSV(
        res.rows.map(r => ({
          Code: r.code,
          MemberName: r.name,
          Phone: r.phone || '',
          SalesMan: r.salesName || 'Unassigned',
          ComeFrom: r.comeFrom || '',
          Source: r.source || '',
          Date: r.createdAt || '',
          LastCall: r.lastCallText || '',
          LastCallDate: r.lastCallDate || '',
          LastCallBy: r.lastCallAuthor || '',
        })),
        'guest_members_report'
      );
    } finally {
      setExportingAllGuests(false);
    }
  };

  const renderGuestMembers = () => {
    if (d1Active && d1GuestReport) {
      const { summary, bySalesperson, byLeadSource, noCallNewest, rows, totalMatchingGuests, salesOptions, comeFromOptions } = d1GuestReport;
      const totalFunnel = summary.stillGuests + summary.becameMembers;
      const guestSharePct = totalFunnel > 0 ? Math.max(0, 100 - summary.conversionPct) : 0;
      const pageSizeUsed = Math.min(2000, Math.max(20, rowLimit || 50));
      const totalPages = Math.max(1, Math.ceil(totalMatchingGuests / pageSizeUsed));
      const mergedSalesOptions = Array.from(new Set([...(salesOptions || []), ...staffList])).filter(Boolean).sort();

      return (
        <div className="space-y-6">
          {/* SECTION 1: GUEST CONVERSION & DIRECTORY FILTERS */}
          <div className="rounded-2xl border-2 border-primary/25 bg-card shadow-md overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 bg-primary/10 border-b border-primary/20 px-4 py-2.5">
              <div className="flex items-center gap-2">
                <Badge className="bg-primary text-primary-foreground text-[10px] font-black uppercase tracking-wider">
                  Live D1 Report
                </Badge>
                <span className="text-xs font-black uppercase tracking-wider text-foreground">
                  Guest Conversion &amp; Directory Filter Criteria
                </span>
                {loadingGuestReport && (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin text-primary" />
                )}
              </div>
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs font-semibold"
                onClick={resetAllFilters}
              >
                Clear All Filters
              </Button>
            </div>
            <div className="p-4 flex flex-wrap items-end gap-3">
              <div className="space-y-1 flex-1 min-w-[200px]">
                <label className="text-xs font-medium text-muted-foreground">Search (Name, Code, Phone, Call Note)</label>
                <div className="relative">
                  <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <Input
                    type="text"
                    placeholder="Search across all 25,621+ guests..."
                    value={searchQuery}
                    onChange={e => {
                      setSearchQuery(e.target.value);
                      setGuestPage(1);
                    }}
                    className="pl-8 h-9 bg-background text-xs"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-muted-foreground">From Date</label>
                <Input
                  type="date"
                  value={dateFrom}
                  onChange={e => {
                    setDateFrom(e.target.value);
                    setGuestPage(1);
                  }}
                  className="w-38 h-9 bg-background text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-muted-foreground">To Date</label>
                <Input
                  type="date"
                  value={dateTo}
                  onChange={e => {
                    setDateTo(e.target.value);
                    setGuestPage(1);
                  }}
                  className="w-38 h-9 bg-background text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-muted-foreground">Salesperson</label>
                <Select
                  value={staffFilter}
                  onValueChange={v => {
                    setStaffFilter(v || 'all');
                    setGuestPage(1);
                  }}
                >
                  <SelectTrigger className="w-44 h-9 bg-background text-xs">
                    <SelectValue placeholder="All Sales Reps" />
                  </SelectTrigger>
                  <SelectContent className="max-h-72">
                    <SelectItem value="all">All Sales Reps</SelectItem>
                    {mergedSalesOptions.map(s => (
                      <SelectItem key={s} value={s}>{s}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-muted-foreground">Come From (Source)</label>
                <Select
                  value={guestComeFromFilter}
                  onValueChange={v => {
                    setGuestComeFromFilter(v || 'all');
                    setGuestPage(1);
                  }}
                >
                  <SelectTrigger className="w-44 h-9 bg-background text-xs">
                    <SelectValue placeholder="All Sources" />
                  </SelectTrigger>
                  <SelectContent className="max-h-72">
                    <SelectItem value="all">All Lead Sources</SelectItem>
                    {(comeFromOptions || []).map(cf => (
                      <SelectItem key={cf} value={cf}>{cf}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button
                type="button"
                variant={guestOnlyNoCall ? 'default' : 'outline'}
                size="sm"
                className="h-9 text-xs font-semibold gap-1.5"
                onClick={() => {
                  setGuestOnlyNoCall(prev => !prev);
                  setGuestPage(1);
                }}
              >
                <PhoneOff className="h-3.5 w-3.5" />
                {guestOnlyNoCall ? 'Showing No-Call Only' : 'Filter: No Call on File'}
              </Button>
            </div>
          </div>

          {/* 4 SUMMARY KPI CARDS + CONVERSION PROGRESS BAR */}
          <div className="rounded-2xl border border-border bg-card p-4 space-y-4">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="p-3.5 rounded-xl border border-border bg-muted/15">
                <p className="text-2xl font-black text-foreground">{summary.stillGuests.toLocaleString()}</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Still guests{dateFrom || dateTo ? ` (${dateFrom || '...'} to ${dateTo || 'today'})` : ' (all-time)'}
                </p>
              </div>
              <div className="p-3.5 rounded-xl border border-emerald-500/25 bg-emerald-500/5">
                <p className="text-2xl font-black text-emerald-600 dark:text-emerald-400">{summary.becameMembers.toLocaleString()}</p>
                <p className="text-xs text-muted-foreground mt-0.5">Became members in selected scope</p>
              </div>
              <div className="p-3.5 rounded-xl border border-amber-500/25 bg-amber-500/5">
                <p className="text-2xl font-black text-amber-600 dark:text-amber-400">{summary.conversionPct}%</p>
                <p className="text-xs text-muted-foreground mt-0.5">Share that became members</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setGuestOnlyNoCall(prev => !prev);
                  setGuestPage(1);
                }}
                className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                  guestOnlyNoCall
                    ? 'border-red-500 bg-red-500/10'
                    : 'border-red-500/25 bg-red-500/5 hover:border-red-500/50'
                }`}
              >
                <p className="text-2xl font-black text-red-600 dark:text-red-400">{summary.guestsNoCall.toLocaleString()}</p>
                <p className="text-xs text-muted-foreground mt-0.5">Guests with no call on file</p>
              </button>
            </div>

            {totalFunnel > 0 && (
              <div className="space-y-1.5">
                <div className="h-2.5 w-full rounded-full overflow-hidden bg-muted flex">
                  <div
                    className="h-full bg-amber-500 transition-all"
                    style={{ width: `${guestSharePct}%` }}
                  />
                  <div
                    className="h-full bg-emerald-500 transition-all"
                    style={{ width: `${summary.conversionPct}%` }}
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  Still guests <span className="font-bold text-foreground">{summary.stillGuests.toLocaleString()}</span> ({guestSharePct}%), Became members{' '}
                  <span className="font-bold text-emerald-600 dark:text-emerald-400">{summary.becameMembers.toLocaleString()}</span> ({summary.conversionPct}%).{' '}
                  <span className="font-bold text-red-500">{summary.guestsNoCall.toLocaleString()}</span> guests have no call on file.
                </p>
              </div>
            )}
          </div>

          {/* BY SALESPERSON & BY LEAD SOURCE TABLES */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl border border-border bg-card overflow-hidden">
              <div className="px-4 py-2.5 border-b border-border bg-muted/20 flex items-center justify-between">
                <h4 className="text-xs font-black uppercase tracking-wider text-foreground">By Salesperson</h4>
                <span className="text-[11px] text-muted-foreground">Click row to filter</span>
              </div>
              <div className="max-h-72 overflow-y-auto">
                <TableWrapper>
                  <thead>
                    <tr>
                      <Th>Salesperson</Th>
                      <Th>Guests</Th>
                      <Th>Members</Th>
                      <Th>Became Members</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {bySalesperson.map(rep => (
                      <tr
                        key={rep.salesRep}
                        onClick={() => {
                          setStaffFilter(prev => (prev === rep.salesRep ? 'all' : rep.salesRep));
                          setGuestPage(1);
                        }}
                        className={`border-t border-border cursor-pointer transition-colors ${
                          staffFilter.toLowerCase() === rep.salesRep.toLowerCase()
                            ? 'bg-primary/15 font-semibold'
                            : 'hover:bg-muted/30'
                        }`}
                      >
                        <Td className="font-medium">{rep.salesRep}</Td>
                        <Td>{rep.guests.toLocaleString()}</Td>
                        <Td className="text-emerald-600 dark:text-emerald-400 font-semibold">{rep.members.toLocaleString()}</Td>
                        <Td><Badge variant="outline" className="text-[11px]">{rep.conversionPct}%</Badge></Td>
                      </tr>
                    ))}
                  </tbody>
                </TableWrapper>
              </div>
            </div>

            <div className="rounded-xl border border-border bg-card overflow-hidden">
              <div className="px-4 py-2.5 border-b border-border bg-muted/20 flex items-center justify-between">
                <h4 className="text-xs font-black uppercase tracking-wider text-foreground">By Lead Source (Come From)</h4>
                <span className="text-[11px] text-muted-foreground">Click row to filter</span>
              </div>
              <div className="max-h-72 overflow-y-auto">
                <TableWrapper>
                  <thead>
                    <tr>
                      <Th>Come From</Th>
                      <Th>Guests</Th>
                      <Th>Members</Th>
                      <Th>Became Members</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {byLeadSource.map(src => (
                      <tr
                        key={src.comeFrom}
                        onClick={() => {
                          setGuestComeFromFilter(prev => (prev === src.comeFrom ? 'all' : src.comeFrom));
                          setGuestPage(1);
                        }}
                        className={`border-t border-border cursor-pointer transition-colors ${
                          guestComeFromFilter.toLowerCase() === src.comeFrom.toLowerCase()
                            ? 'bg-primary/15 font-semibold'
                            : 'hover:bg-muted/30'
                        }`}
                      >
                        <Td className="font-medium">{src.comeFrom}</Td>
                        <Td>{src.guests.toLocaleString()}</Td>
                        <Td className="text-emerald-600 dark:text-emerald-400 font-semibold">{src.members.toLocaleString()}</Td>
                        <Td><Badge variant="outline" className="text-[11px]">{src.conversionPct}%</Badge></Td>
                      </tr>
                    ))}
                  </tbody>
                </TableWrapper>
              </div>
            </div>
          </div>

          {/* GUESTS WITH NO CALL, NEWEST FIRST */}
          <div className="rounded-xl border border-border bg-card overflow-hidden">
            <div className="px-4 py-2.5 border-b border-border bg-red-500/5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <PhoneOff className="h-4 w-4 text-red-500" />
                <h4 className="text-xs font-black uppercase tracking-wider text-foreground">
                  Guests With No Call, Newest First
                </h4>
              </div>
              <Badge variant="secondary">{summary.guestsNoCall.toLocaleString()} no call logged</Badge>
            </div>
            {noCallNewest.length === 0 ? (
              <div className="p-6 text-center text-xs text-muted-foreground">All matching guests have a call logged!</div>
            ) : (
              <div className="max-h-72 overflow-y-auto">
                <TableWrapper>
                  <thead>
                    <tr>
                      <Th>Member</Th>
                      <Th>Phone</Th>
                      <Th>Sales</Th>
                      <Th>Come From</Th>
                      <Th>Added</Th>
                      <Th>Reading / Action</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {noCallNewest.map(g => (
                      <tr key={g.id} className="border-t border-border hover:bg-muted/30 transition-colors">
                        <Td className="font-medium">
                          <button
                            type="button"
                            onClick={() => openAccountDetails(g.id)}
                            className="text-left font-semibold text-foreground hover:text-primary hover:underline cursor-pointer"
                          >
                            {g.name}
                          </button>
                        </Td>
                        <Td className="font-mono text-xs">{g.phone || '—'}</Td>
                        <Td>{g.salesName || 'Unassigned'}</Td>
                        <Td>{g.comeFrom || 'Other'}</Td>
                        <Td className="font-mono text-xs">{g.createdAt ? String(g.createdAt).slice(0, 10) : '—'}</Td>
                        <Td>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs text-muted-foreground">
                              Added on {g.createdAt ? String(g.createdAt).slice(0, 10) : 'unknown date'}. No call on file.
                            </span>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-6 px-1.5 text-[10px] text-primary hover:bg-primary/10 shrink-0"
                              onClick={() => {
                                setQuickNoteClient({ id: g.id, name: g.name });
                                setQuickNoteText('');
                                setQuickNoteOutcome('Follow Up');
                                setQuickNoteFollowUpDate('');
                              }}
                            >
                              <MessageSquarePlus className="h-3.5 w-3.5 mr-0.5" /> Note
                            </Button>
                          </div>
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </TableWrapper>
              </div>
            )}
          </div>

          {/* FULL SERVER-PAGINATED REPORTS FOR GUEST TABLE */}
          <div className="rounded-2xl border-2 border-blue-500/25 bg-card shadow-md overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 bg-blue-500/10 border-b border-blue-500/20 px-4 py-3">
              <div className="flex items-center gap-2 flex-wrap">
                <Badge className="bg-blue-600 text-white text-[10px] font-black uppercase tracking-wider">
                  Reports For Guest
                </Badge>
                <span className="text-sm font-black uppercase tracking-wider text-foreground">
                  Full Guest / Lead Directory
                </span>
                <Badge variant="secondary">{totalMatchingGuests.toLocaleString()} matching guests</Badge>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <Select
                  value={String(pageSizeUsed)}
                  onValueChange={v => {
                    setRowLimit(Number(v) || 50);
                    setGuestPage(1);
                  }}
                >
                  <SelectTrigger className="w-32 h-8 text-xs bg-background">
                    <SelectValue placeholder="Rows" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="25">25 / page</SelectItem>
                    <SelectItem value="50">50 / page</SelectItem>
                    <SelectItem value="100">100 / page</SelectItem>
                    <SelectItem value="250">250 / page</SelectItem>
                    <SelectItem value="500">500 / page</SelectItem>
                    <SelectItem value="1000">1,000 / page</SelectItem>
                    <SelectItem value="2000">2,000 / page</SelectItem>
                  </SelectContent>
                </Select>
                <ExportMenu
                  data={rows.map(r => ({
                    Code: r.code,
                    MemberName: r.name,
                    Phone: r.phone || '',
                    SalesMan: r.salesName || '',
                    ComeFrom: r.comeFrom || '',
                    Source: r.source || '',
                    Date: r.createdAt || '',
                    LastCall: r.lastCallText || '',
                    LastCallDate: r.lastCallDate || '',
                    LastCallBy: r.lastCallAuthor || '',
                  }))}
                  filename="guest_members_page"
                >
                  <Download className="h-4 w-4 mr-1" /> Export Page ({rows.length})
                </ExportMenu>
                {totalMatchingGuests > rows.length && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 text-xs"
                    disabled={exportingAllGuests}
                    onClick={handleExportAllMatchingGuestsCsv}
                  >
                    <Download className="h-3.5 w-3.5 mr-1" />
                    {exportingAllGuests ? 'Exporting...' : `Export ${Math.min(2000, totalMatchingGuests).toLocaleString()} CSV`}
                  </Button>
                )}
              </div>
            </div>

            <div className="p-4 space-y-4">
              {rows.length === 0 ? (
                <EmptyState message="No guest members match these filters." />
              ) : (
                <TableWrapper>
                  <thead>
                    <tr>
                      <Th>Code</Th>
                      <Th>Member Name</Th>
                      <Th>Phone</Th>
                      <Th>Sales Man</Th>
                      <Th>Come From</Th>
                      <Th>Source</Th>
                      <Th>Date</Th>
                      <Th>Last Call</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(r => {
                      const fakeDetails = {
                        lastCallText: r.lastCallText || '',
                        followUpStatus: r.lastCallOutcome || '',
                        lastCallMeta: [r.lastCallDate ? String(r.lastCallDate).slice(0, 16) : '', r.lastCallAuthor || '']
                          .filter(Boolean)
                          .join(' • '),
                        nextFollowUp: '',
                      } as any;
                      return (
                        <tr key={r.id} className="border-t border-border hover:bg-muted/30 transition-colors">
                          <Td>
                            <button
                              type="button"
                              onClick={() => openAccountDetails(r.id)}
                              className="font-mono text-xs text-primary hover:underline cursor-pointer"
                            >
                              {r.code || '—'}
                            </button>
                          </Td>
                          <Td className="font-medium">
                            <button
                              type="button"
                              onClick={() => openAccountDetails(r.id)}
                              className="text-left font-semibold text-foreground hover:text-primary hover:underline cursor-pointer"
                            >
                              {r.name}
                            </button>
                          </Td>
                          <Td>
                            <button
                              type="button"
                              onClick={() => openAccountDetails(r.id)}
                              className="font-mono text-xs hover:text-primary hover:underline cursor-pointer"
                            >
                              {r.phone || '—'}
                            </button>
                          </Td>
                          <Td>{r.salesName || 'Unassigned'}</Td>
                          <Td>{r.comeFrom || 'Other'}</Td>
                          <Td>{r.source || '—'}</Td>
                          <Td className="font-mono text-xs">{r.createdAt ? String(r.createdAt).slice(0, 16) : '—'}</Td>
                          <Td>{renderLastNoteCell({ id: r.id, name: r.name }, fakeDetails)}</Td>
                        </tr>
                      );
                    })}
                  </tbody>
                </TableWrapper>
              )}

              {totalPages > 1 && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border">
                  <span className="text-xs text-muted-foreground">
                    Page <span className="font-bold text-foreground">{guestPage}</span> of{' '}
                    <span className="font-bold text-foreground">{totalPages.toLocaleString()}</span> ({totalMatchingGuests.toLocaleString()} total matching guests)
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs"
                      disabled={guestPage <= 1 || loadingGuestReport}
                      onClick={() => setGuestPage(p => Math.max(1, p - 1))}
                    >
                      <ChevronLeft className="h-4 w-4 mr-1" /> Previous
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs"
                      disabled={guestPage >= totalPages || loadingGuestReport}
                      onClick={() => setGuestPage(p => Math.min(totalPages, p + 1))}
                    >
                      Next <ChevronRight className="h-4 w-4 ml-1" />
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      );
    }

    return (
    <>
      <FilterRow showStaff showDateRange showSearchAndSort />
      <div className="flex items-center justify-between mb-3">
        <Badge variant="secondary">{guestMembersData.length} guest / lead members</Badge>
        <ExportMenu
          data={guestMembersData.map(c => {
            const d = getClientReportDetails(c);
            return {
              Code: c.leadId || c.redgitsId || '',
              MemberName: c.name,
              Phone: c.phone || '',
              SalesMan: d.salesRepName,
              ComeFrom: c.comeFromType || '',
              Source: c.source || '',
              Date: formatDate(c.createdAt),
              LastCall: d.lastCallText,
              LastCallMeta: d.lastCallMeta,
            };
          })}
          filename="guest_members"
        >
          <Download className="h-4 w-4 mr-1" /> Export
        </ExportMenu>
      </div>
      {guestMembersData.length === 0 ? <EmptyState message="No guest members found." /> : (
        <TableWrapper>
          <thead>
            <tr>
              <Th onClick={() => toggleColumnSort('id')}>Code</Th>
              <Th onClick={() => toggleColumnSort('name')}>Member Name</Th>
              <Th>Phone</Th>
              <Th onClick={() => toggleColumnSort('sales')}>Sales Man</Th>
              <Th>Come From</Th>
              <Th>Source</Th>
              <Th onClick={() => toggleColumnSort('expiry')}>Date</Th>
              <Th>Last Call</Th>
            </tr>
          </thead>
          <tbody>
            {guestMembersData.slice(0, rowLimit).map((c, i) => {
              const d = getClientReportDetails(c);
              return (
                <tr key={c.id || i} className="border-t border-border hover:bg-muted/30 transition-colors">
                  <Td>
                    <button
                      type="button"
                      onClick={() => openAccountDetails(c.id)}
                      className="font-mono text-xs text-primary hover:underline cursor-pointer"
                    >
                      {c.leadId || c.redgitsId || '—'}
                    </button>
                  </Td>
                  <Td className="font-medium">
                    <button
                      type="button"
                      onClick={() => openAccountDetails(c.id)}
                      className="text-left font-semibold text-foreground hover:text-primary hover:underline cursor-pointer"
                    >
                      {c.name}
                    </button>
                  </Td>
                  <Td>
                    <button
                      type="button"
                      onClick={() => openAccountDetails(c.id)}
                      className="hover:text-primary hover:underline cursor-pointer"
                    >
                      {c.phone || '—'}
                    </button>
                  </Td>
                  <Td>{d.salesRepName || '—'}</Td>
                  <Td>{c.comeFromType || '—'}</Td>
                  <Td>{c.source || '—'}</Td>
                  <Td>{formatDate(c.createdAt)}</Td>
                  <Td>{renderLastNoteCell(c, d)}</Td>
                </tr>
              );
            })}
          </tbody>
        </TableWrapper>
      )}
    </>
    );
  };

  const renderMarketingReport = () => (
    <>
      <FilterRow showDateRange={false} />
      <div className="flex items-center justify-between mb-3">
        <Badge variant="secondary">{marketingReportData.length} lead sources</Badge>
        <ExportMenu data={
          marketingReportData.map(d => ({ Source: d.source, Total: d.total, Active: d.active, Expired: d.expired, ConversionRate: d.conversionRate }))} filename="marketing_report"><Download className="h-4 w-4 mr-1" /> Export</ExportMenu>
      </div>
      {marketingReportData.length === 0 ? <EmptyState message="No marketing data found." /> : (
        <>
          <TableWrapper>
            <thead><tr><Th>Source</Th><Th>Total</Th><Th>Active</Th><Th>Expired</Th><Th>Conversion Rate</Th></tr></thead>
            <tbody>
              {marketingReportData.map((d, i) => (
                <tr key={i} className="border-t border-border hover:bg-muted/30 transition-colors">
                  <Td className="font-medium">{d.source}</Td>
                  <Td>{d.total}</Td>
                  <Td><span className="text-emerald-500 font-medium">{d.active}</span></Td>
                  <Td><span className="text-red-500 font-medium">{d.expired}</span></Td>
                  <Td><Badge variant="outline" className="text-xs">{d.conversionRate}</Badge></Td>
                </tr>
              ))}
            </tbody>
          </TableWrapper>
          {marketingChartData.length > 0 && (
            <div className="mt-6">
              <h3 className="text-sm font-semibold mb-2 text-foreground">Members by Lead Source</h3>
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={marketingChartData}>
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="count" radius={[4, 4, 0, 0]}>
                    {marketingChartData.map((_, i) => (
                      <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </>
      )}
    </>
  );

  const renderMarketingByPackage = () => (
    <>
      <FilterRow showDateRange />
      <div className="flex items-center justify-between mb-3">
        <Badge variant="secondary">{marketingByPackageData.length} source-package combinations</Badge>
        <ExportMenu data={
          marketingByPackageData.map(d => ({ Source: d.source, Package: d.packageType, Count: d.count, Revenue: d.revenue }))} filename="marketing_by_package"><Download className="h-4 w-4 mr-1" /> Export</ExportMenu>
      </div>
      {marketingByPackageData.length === 0 ? <EmptyState message="No marketing-by-package data found." /> : (
        <TableWrapper>
          <thead><tr><Th>Source</Th><Th>Package</Th><Th>Count</Th><Th>Revenue</Th></tr></thead>
          <tbody>
            {marketingByPackageData.slice(0, 200).map((d, i) => (
              <tr key={i} className="border-t border-border hover:bg-muted/30 transition-colors">
                <Td className="font-medium">{d.source}</Td>
                <Td><Badge variant="outline" className="text-xs">{d.packageType}</Badge></Td>
                <Td>{d.count}</Td>
                <Td>{formatCurrency(d.revenue)}</Td>
              </tr>
            ))}
          </tbody>
        </TableWrapper>
      )}
    </>
  );

  const renderPackageUpgrades = () => (
    <>
      <FilterRow showStaff showDateRange />
      <div className="flex items-center justify-between mb-3">
        <Badge variant="secondary">{packageUpgradesData.length} upgrades</Badge>
        <ExportMenu data={
          packageUpgradesData.map(p => ({
            Client: p.client_name, PreviousPackage: p.previousPackageName, NewPackage: p.packageType,
            Amount: getEffectivePaymentCollected(p), Date: formatDate(p.date || p.created_at), SalesRep: p.salesName,
          }))} filename="package_upgrades"><Download className="h-4 w-4 mr-1" /> Export</ExportMenu>
      </div>
      {packageUpgradesData.length === 0 ? <EmptyState message="No package upgrades found." /> : (
        <TableWrapper>
          <thead><tr><Th>Client</Th><Th>Previous Package</Th><Th>New Package</Th><Th>Amount</Th><Th>Date</Th><Th>Sales Rep</Th></tr></thead>
          <tbody>
            {packageUpgradesData.slice(0, 200).map((p, i) => (
              <tr key={p.id || i} className="border-t border-border hover:bg-muted/30 transition-colors">
                <Td className="font-medium">{p.client_name || '—'}</Td>
                <Td><Badge variant="outline" className="text-xs text-red-400">{p.previousPackageName || '—'}</Badge></Td>
                <Td><Badge variant="outline" className="text-xs text-emerald-400">{p.packageType || '—'}</Badge></Td>
                <Td>{formatCurrency(getEffectivePaymentCollected(p))}</Td>
                <Td>{formatDate(p.date || p.created_at)}</Td>
                <Td>{p.salesName || '—'}</Td>
              </tr>
            ))}
          </tbody>
        </TableWrapper>
      )}
    </>
  );

  const renderTrainerExercise = () => (
    <>
      <FilterRow showDateRange />
      <div className="flex items-center justify-between mb-3">
        <Badge variant="secondary">{trainerExerciseData.length} trainers</Badge>
        <ExportMenu data={
          trainerExerciseData.map(d => ({ Trainer: d.trainerName, Total: d.total, Attended: d.attended, NoShow: d.noShow, Cancelled: d.cancelled }))} filename="trainer_exercise"><Download className="h-4 w-4 mr-1" /> Export</ExportMenu>
      </div>
      {trainerExerciseData.length === 0 ? <EmptyState message="No trainer session data found." /> : (
        <>
          <TableWrapper>
            <thead><tr><Th>Trainer</Th><Th>Total Sessions</Th><Th>Attended</Th><Th>No Show</Th><Th>Cancelled</Th></tr></thead>
            <tbody>
              {trainerExerciseData.map((d, i) => (
                <tr key={i} className="border-t border-border hover:bg-muted/30 transition-colors">
                  <Td className="font-medium">{d.trainerName}</Td>
                  <Td>{d.total}</Td>
                  <Td><span className="text-emerald-500 font-medium">{d.attended}</span></Td>
                  <Td><span className="text-red-500 font-medium">{d.noShow}</span></Td>
                  <Td><span className="text-amber-500 font-medium">{d.cancelled}</span></Td>
                </tr>
              ))}
            </tbody>
          </TableWrapper>
          {trainerChartData.length > 0 && (
            <div className="mt-6">
              <h3 className="text-sm font-semibold mb-2 text-foreground">Sessions by Trainer</h3>
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={trainerChartData}>
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="attended" fill="#10b981" name="Attended" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="noShow" fill="#ef4444" name="No Show" radius={[4, 4, 0, 0]} />
                  <Legend />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </>
      )}
    </>
  );

  const renderTopActivity = () => (
    <>
      <FilterRow showDateRange />
      <div className="flex items-center justify-between mb-3">
        <Badge variant="secondary">{topActivityData.reduce((s, d) => s + (d.checkIns || 0), 0)} total check-ins</Badge>
        <ExportMenu data={
          topActivityData.map(d => ({ Day: d.day, CheckIns: d.checkIns }))} filename="top_activity"><Download className="h-4 w-4 mr-1" /> Export</ExportMenu>
      </div>
      {topActivityData.every(d => d.checkIns === 0) ? <EmptyState message="No attendance data found." /> : (
        <>
          <TableWrapper>
            <thead><tr><Th>Day</Th><Th>Check-ins</Th></tr></thead>
            <tbody>
              {topActivityData.map((d, i) => (
                <tr key={i} className="border-t border-border hover:bg-muted/30 transition-colors">
                  <Td className="font-medium">{d.day}</Td>
                  <Td>{d.checkIns}</Td>
                </tr>
              ))}
            </tbody>
          </TableWrapper>
          <div className="mt-6">
            <h3 className="text-sm font-semibold mb-2 text-foreground">Check-ins by Day of Week</h3>
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={topActivityData}>
                <XAxis dataKey="day" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="checkIns" radius={[4, 4, 0, 0]}>
                  {topActivityData.map((_, i) => (
                    <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </>
      )}
    </>
  );

  const renderMemberAttendance = () => (
    <>
      <FilterRow showDateRange />
      <div className="flex items-center justify-between mb-3">
        <Badge variant="secondary">{memberAttendanceData.length} members with attendance</Badge>
        <ExportMenu data={
          memberAttendanceData.map(d => ({ Name: d.name, MemberId: d.memberId, TotalAttendances: d.totalAttendances, LastAttendance: d.lastAttendance ? formatDate(d.lastAttendance) : 'N/A' }))} filename="member_attendance"><Download className="h-4 w-4 mr-1" /> Export</ExportMenu>
      </div>
      {memberAttendanceData.length === 0 ? <EmptyState message="No attendance records found." /> : (
        <TableWrapper>
          <thead><tr><Th>Name</Th><Th>Member ID</Th><Th>Total Attendances</Th><Th>Last Attendance</Th></tr></thead>
          <tbody>
            {memberAttendanceData.slice(0, 200).map((d, i) => (
              <tr key={i} className="border-t border-border hover:bg-muted/30 transition-colors">
                <Td className="font-medium">{d.name}</Td>
                <Td>{d.memberId || '—'}</Td>
                <Td><Badge variant="secondary">{d.totalAttendances}</Badge></Td>
                <Td>{d.lastAttendance ? formatDate(d.lastAttendance) : '—'}</Td>
              </tr>
            ))}
          </tbody>
        </TableWrapper>
      )}
    </>
  );

  const renderMemberPoints = () => (
    <>
      <FilterRow showDateRange={false} />
      <div className="flex items-center justify-between mb-3">
        <Badge variant="secondary">{memberPointsData.length} members</Badge>
        <ExportMenu data={
          memberPointsData.map(d => ({ Rank: d.rank, Name: d.name, MemberId: d.memberId, Points: d.points, Package: d.packageType, Branch: d.branch }))} filename="member_points"><Download className="h-4 w-4 mr-1" /> Export</ExportMenu>
      </div>
      {memberPointsData.length === 0 ? <EmptyState message="No member points data found." /> : (
        <TableWrapper>
          <thead><tr><Th>Rank</Th><Th>Name</Th><Th>Member ID</Th><Th>Points</Th><Th>Package</Th><Th>Branch</Th></tr></thead>
          <tbody>
            {memberPointsData.slice(0, 200).map((d, i) => (
              <tr key={i} className="border-t border-border hover:bg-muted/30 transition-colors">
                <Td>
                  {d.rank <= 3 ? (
                    <span className={`inline-flex items-center justify-center w-6 h-6 rounded-full text-xs font-bold ${
                      d.rank === 1 ? 'bg-amber-500 text-white' : d.rank === 2 ? 'bg-slate-400 text-white' : 'bg-amber-700 text-white'
                    }`}>
                      {d.rank}
                    </span>
                  ) : d.rank}
                </Td>
                <Td className="font-medium">{d.name}</Td>
                <Td>{d.memberId || '—'}</Td>
                <Td><span className="font-bold text-amber-500">{d.points}</span></Td>
                <Td>{d.packageType || '—'}</Td>
                <Td>{d.branch || '—'}</Td>
              </tr>
            ))}
          </tbody>
        </TableWrapper>
      )}
    </>
  );

  const renderReferrals = () => (
    <MemberReferralsDirectory
      clients={clients}
      branches={branches}
      onOpenProfile={(id) => {
        setActiveClientId(id);
        setNavTab('clients');
      }}
    />
  );

  const renderNationalMembers = () => (
    <>
      <FilterRow showDateRange={false} />
      <div className="flex items-center justify-between mb-3">
        <Badge variant="secondary">{nationalMembersData.length} nationalities</Badge>
        <ExportMenu data={
          nationalMembersData.map(d => ({ Nationality: d.nationality, Count: d.count, Percentage: d.percentage }))} filename="national_members"><Download className="h-4 w-4 mr-1" /> Export</ExportMenu>
      </div>
      {nationalMembersData.length === 0 ? <EmptyState message="No nationality data found." /> : (
        <>
          <TableWrapper>
            <thead><tr><Th>Nationality</Th><Th>Count</Th><Th>Percentage</Th></tr></thead>
            <tbody>
              {nationalMembersData.map((d, i) => (
                <tr key={i} className="border-t border-border hover:bg-muted/30 transition-colors">
                  <Td className="font-medium">{d.nationality}</Td>
                  <Td>{d.count}</Td>
                  <Td><Badge variant="outline" className="text-xs">{d.percentage}</Badge></Td>
                </tr>
              ))}
            </tbody>
          </TableWrapper>
          {nationalPieData.length > 0 && (
            <div className="mt-6 flex justify-center">
              <ResponsiveContainer width="100%" height={300}>
                <PieChart>
                  <Pie data={nationalPieData} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={100} label={({ name, percent }) => `${name} (${((percent || 0) * 100).toFixed(0)}%)`}>
                    {nationalPieData.map((_, i) => (
                      <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip />
                  <Legend />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
        </>
      )}
    </>
  );

  const renderStaffLogs = () => (
    <>
      <FilterRow showDateRange />
      <div className="flex flex-wrap items-end gap-3 mb-4">
        <div className="space-y-1">
          <label className="text-xs font-medium text-muted-foreground">User</label>
          <Select value={staffFilter} onValueChange={v => setStaffFilter(v || '')}>
            <SelectTrigger className="w-44 h-9 bg-background">
              <SelectValue placeholder="All Users" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Users</SelectItem>
              {auditUsersList.map(u => (
                <SelectItem key={u} value={u}>{u}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="flex items-center justify-between mb-3">
        <Badge variant="secondary">{staffLogsData.length} log entries</Badge>
        <ExportMenu data={
          staffLogsData.map(l => ({ Date: formatDateTime(l.timestamp), User: l.userName, Action: l.action, EntityType: l.entityType, Details: l.details }))} filename="staff_logs"><Download className="h-4 w-4 mr-1" /> Export</ExportMenu>
      </div>
      {staffLogsData.length === 0 ? <EmptyState message="No audit logs found." /> : (
        <TableWrapper>
          <thead><tr><Th>Date</Th><Th>User</Th><Th>Action</Th><Th>Entity Type</Th><Th>Details</Th></tr></thead>
          <tbody>
            {staffLogsData.slice(0, 200).map((l, i) => (
              <tr key={l.id || i} className="border-t border-border hover:bg-muted/30 transition-colors">
                <Td className="text-xs">{formatDateTime(l.timestamp)}</Td>
                <Td className="font-medium">{l.userName || '—'}</Td>
                <Td><Badge variant="outline" className="text-xs">{l.action || '—'}</Badge></Td>
                <Td>{l.entityType || '—'}</Td>
                <Td className="max-w-xs truncate text-xs text-muted-foreground">{typeof l.details === 'string' ? l.details : JSON.stringify(l.details) || '—'}</Td>
              </tr>
            ))}
          </tbody>
        </TableWrapper>
      )}
    </>
  );

  const similarityClusters = useMemo(() => {
    const filteredClients = (clients || []).filter(c => matchBranch(c.branch));
    return findSimilarPhoneClusters(filteredClients, 7);
  }, [clients, branchFilter]);

  const missingPhotosData = useMemo(() => {
    return (clients || []).filter(c => {
      if (c.isDeleted) return false;
      if (!matchBranch(c.branch)) return false;
      const status = (c.status || '').toLowerCase();
      if (status === 'lead') return false;
      return !c.photoURL || !String(c.photoURL).trim();
    });
  }, [clients, branchFilter]);

  const renderSimilarityMobile = () => {
    const flattenedExport = similarityClusters.flatMap(cluster =>
      cluster.members.map(m => ({
        Shared7Digits: cluster.shared7Digits,
        MemberID: m.memberId,
        Name: m.name,
        Phone: m.phone,
        BackupPhone: m.backupPhone || '—',
        Status: m.status,
        Branch: m.branch || '—',
        SalesRep: m.salesRep || '—',
      }))
    );
    return (
      <>
        <FilterRow />
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <Badge variant="destructive">{similarityClusters.length} similar 7-digit clusters</Badge>
            <span className="text-xs text-muted-foreground">
              Flags distinct members sharing 7 consecutive digits across Mobile 1 or Mobile 2
            </span>
          </div>
          <ExportMenu data={flattenedExport} filename="phone_similarity_7digit">
            <Download className="h-4 w-4 mr-1" /> Export
          </ExportMenu>
        </div>
        {similarityClusters.length === 0 ? (
          <EmptyState message="No 7-digit consecutive phone similarity conflicts detected." />
        ) : (
          <TableWrapper>
            <thead>
              <tr>
                <Th>Shared 7 Digits</Th>
                <Th>Matched Accounts</Th>
                <Th>Phones (Primary / Backup)</Th>
                <Th>Status & Branch</Th>
              </tr>
            </thead>
            <tbody>
              {similarityClusters.map(cluster => (
                <tr key={cluster.clusterKey} className="border-t border-border hover:bg-muted/30 transition-colors">
                  <Td className="font-mono font-bold text-rose-600">*{cluster.shared7Digits}*</Td>
                  <Td>
                    <div className="space-y-1">
                      {cluster.members.map(m => (
                        <div key={m.id} className="text-xs font-semibold">
                          #{m.memberId} — {m.name}
                        </div>
                      ))}
                    </div>
                  </Td>
                  <Td>
                    <div className="space-y-1 font-mono text-xs">
                      {cluster.members.map(m => (
                        <div key={m.id}>
                          {m.phone} {m.backupPhone ? `/ ${m.backupPhone}` : ''}
                        </div>
                      ))}
                    </div>
                  </Td>
                  <Td>
                    <div className="space-y-1">
                      {cluster.members.map(m => (
                        <div key={m.id} className="flex items-center gap-1.5 text-xs">
                          <Badge variant="outline" className="text-[10px]">{m.status}</Badge>
                          <span className="text-muted-foreground">{m.branch || '—'}</span>
                        </div>
                      ))}
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </TableWrapper>
        )}
      </>
    );
  };

  const renderMissingPhotos = () => (
    <>
      <FilterRow />
      <div className="flex items-center justify-between mb-3">
        <Badge variant="secondary">{missingPhotosData.length} members missing profile photo</Badge>
        <ExportMenu
          data={missingPhotosData.map(c => ({
            MemberID: c.memberId || c.id,
            Name: c.name,
            Phone: c.phone,
            Status: c.status,
            Package: c.packageType || '—',
            Branch: c.branch || '—',
          }))}
          filename="missing_member_photos"
        >
          <Download className="h-4 w-4 mr-1" /> Export
        </ExportMenu>
      </div>
      {missingPhotosData.length === 0 ? (
        <EmptyState message="All members have profile photos uploaded!" />
      ) : (
        <TableWrapper>
          <thead>
            <tr>
              <Th>Member ID</Th>
              <Th>Name</Th>
              <Th>Phone</Th>
              <Th>Status</Th>
              <Th>Package</Th>
              <Th>Branch</Th>
            </tr>
          </thead>
          <tbody>
            {missingPhotosData.slice(0, 200).map(c => (
              <tr key={c.id} className="border-t border-border hover:bg-muted/30 transition-colors">
                <Td className="font-mono text-xs">#{c.memberId || c.id.slice(0, 6)}</Td>
                <Td className="font-medium">{c.name}</Td>
                <Td className="font-mono text-xs">{c.phone || '—'}</Td>
                <Td><Badge variant="outline" className="text-xs">{c.status}</Badge></Td>
                <Td>{c.packageType || '—'}</Td>
                <Td>{c.branch || '—'}</Td>
              </tr>
            ))}
          </tbody>
        </TableWrapper>
      )}
    </>
  );

  // ============================================================
  // Report router
  // ============================================================
  const renderActiveReport = () => {
    switch (activeReport) {
      case 'expired-members': return renderExpiredMembers();
      case 'package-members': return renderPackageMembers();
      case 'income-by-service': return renderIncomeByService();
      case 'staff-invitations': return renderStaffInvitations();
      case 'not-active-members': return renderNotActiveMembers();
      case 'guest-members': return renderGuestMembers();
      case 'marketing-report': return renderMarketingReport();
      case 'marketing-by-package': return renderMarketingByPackage();
      case 'package-upgrades': return renderPackageUpgrades();
      case 'trainer-exercise': return renderTrainerExercise();
      case 'top-activity': return renderTopActivity();
      case 'member-attendance': return renderMemberAttendance();
      case 'member-points': return renderMemberPoints();
      case 'referrals': return renderReferrals();
      case 'national-members': return renderNationalMembers();
      case 'staff-logs': return renderStaffLogs();
      case 'similarity-mobile': return renderSimilarityMobile();
      case 'missing-photos': return renderMissingPhotos();
      default: return <EmptyState message="Select a report from the sidebar." />;
    }
  };

  const activeTab = reportTabs.find(t => t.id === activeReport);

  // Compute global lifecycle segment counts for the Unified Member Lifecycle Hub bar
  const lifecycleCounts = useMemo(() => {
    let guests = 0;
    let active = 0;
    let expiringSoon = 0;
    let hold = 0;
    let expiredClean = 0;
    for (const c of clients || []) {
      const ev = computeMemberGlobalStatus(c);
      if (ev.globalStatus === 'GUEST') guests++;
      else if (ev.globalStatus === 'ACTIVE') active++;
      else if (ev.globalStatus === 'EXPIRING_SOON') {
        active++;
        expiringSoon++;
      } else if (ev.globalStatus === 'HOLD') {
        active++;
        hold++;
      } else if (ev.globalStatus === 'EXPIRED' && !ev.hasActiveOrUpcomingPackage) {
        expiredClean++;
      }
    }
    return { guests, active, expiringSoon, hold, expiredClean };
  }, [clients]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Star className="h-7 w-7 text-amber-500 fill-amber-500" />
          <div>
            <h1 className="text-2xl font-black uppercase tracking-tight text-foreground">Premium Reports</h1>
            <p className="text-sm text-muted-foreground">
              Unified Member Lifecycle Hub — Guest, Active &amp; Expired segments with live sales notes
            </p>
          </div>
        </div>
        {d1Active && d1GuestReport?.dbTotals && (
          <Badge variant="outline" className="text-xs font-bold px-3 py-1.5 border-primary/35 bg-primary/5">
            {d1GuestReport.dbTotals.totalAccounts.toLocaleString()} Total CRM Accounts •{' '}
            {d1GuestReport.dbTotals.leadCount.toLocaleString()} Leads •{' '}
            {d1GuestReport.dbTotals.activeCount.toLocaleString()} Active •{' '}
            {d1GuestReport.dbTotals.expiredCount.toLocaleString()} Expired
          </Badge>
        )}
      </div>

      {/* Unified Member Lifecycle Segment Switcher (Consolidates Guest, Active, and Expired into 1-click access) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => {
            setActiveReport('guest-members');
            setColFilters({});
            setGuestPage(1);
          }}
          className={`flex items-center justify-between p-3.5 rounded-xl border-2 text-left transition-all cursor-pointer ${
            activeReport === 'guest-members'
              ? 'border-blue-500 bg-blue-500/10 shadow-sm'
              : 'border-border bg-card hover:border-blue-500/40'
          }`}
        >
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">
              1. Guest Members (Unpaid)
            </p>
            <p className="text-2xl font-black text-foreground mt-0.5">
              {(d1Active && d1GuestReport?.dbTotals
                ? d1GuestReport.dbTotals.leadCount
                : lifecycleCounts.guests
              ).toLocaleString()}
            </p>
            <p className="text-[11px] text-muted-foreground">Registered leads &amp; walk-ins</p>
          </div>
          <UserPlus className="h-6 w-6 text-blue-500 opacity-80" />
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveReport('package-members');
            setActiveSubSegment('all-active');
            setStatusFilter('Active');
            setColFilters({});
          }}
          className={`flex items-center justify-between p-3.5 rounded-xl border-2 text-left transition-all cursor-pointer ${
            activeReport === 'package-members' && activeSubSegment !== 'expiring-7d'
              ? 'border-emerald-500 bg-emerald-500/10 shadow-sm'
              : 'border-border bg-card hover:border-emerald-500/40'
          }`}
        >
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
              2. Active Members (With Notes)
            </p>
            <p className="text-2xl font-black text-foreground mt-0.5">{lifecycleCounts.active.toLocaleString()}</p>
            <p className="text-[11px] text-muted-foreground">
              {lifecycleCounts.hold} on hold • Last comment visible
            </p>
          </div>
          <CheckCircle2 className="h-6 w-6 text-emerald-500 opacity-80" />
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveReport('package-members');
            setActiveSubSegment('expiring-7d');
            setStatusFilter('Active');
            setColFilters({});
          }}
          className={`flex items-center justify-between p-3.5 rounded-xl border-2 text-left transition-all cursor-pointer ${
            activeReport === 'package-members' && activeSubSegment === 'expiring-7d'
              ? 'border-amber-500 bg-amber-500/10 shadow-sm'
              : 'border-border bg-card hover:border-amber-500/40'
          }`}
        >
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
              3. Expiring Soon (≤ 7 Days)
            </p>
            <p className="text-2xl font-black text-foreground mt-0.5">{lifecycleCounts.expiringSoon.toLocaleString()}</p>
            <p className="text-[11px] text-muted-foreground">Proactive renewal call queue</p>
          </div>
          <Clock className="h-6 w-6 text-amber-500 opacity-80" />
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveReport('expired-members');
            setStatusFilter('Expired');
            setRenewalFilter('OFF');
            setColFilters({});
          }}
          className={`flex items-center justify-between p-3.5 rounded-xl border-2 text-left transition-all cursor-pointer ${
            activeReport === 'expired-members'
              ? 'border-red-500 bg-red-500/10 shadow-sm'
              : 'border-border bg-card hover:border-red-500/40'
          }`}
        >
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-red-600 dark:text-red-400">
              4. Expired Members (Clean)
            </p>
            <p className="text-2xl font-black text-foreground mt-0.5">{lifecycleCounts.expiredClean.toLocaleString()}</p>
            <p className="text-[11px] text-muted-foreground">Active renewals strictly purged</p>
          </div>
          <AlertCircle className="h-6 w-6 text-red-500 opacity-80" />
        </button>
      </div>

      {/* Layout: sidebar + content */}
      <div className="flex flex-col lg:flex-row gap-6">
        {/* Sidebar */}
        <aside className="w-full lg:w-56 space-y-1 flex-shrink-0">
          {reportTabs.map(tab => (
            <button
              key={tab.id}
              onClick={() => {
                setActiveReport(tab.id);
                setDateFrom('');
                setDateTo('');
                setBranchFilter('all');
                setStaffFilter('all');
                setGuestComeFromFilter('all');
                setGuestOnlyNoCall(false);
                setGuestPage(1);
                if (tab.id === 'package-members') {
                  setStatusFilter('Active');
                } else if (tab.id === 'expired-members') {
                  setStatusFilter('Expired');
                  setRenewalFilter('OFF');
                }
              }}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors text-left ${
                activeReport === tab.id
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              <tab.icon className="h-4 w-4 flex-shrink-0" />
              <span className="truncate">{tab.label}</span>
            </button>
          ))}
        </aside>

        {/* Main content */}
        <main className="flex-1 min-w-0">
          <Card className="bg-card border-border">
            <CardHeader className="pb-4">
              <CardTitle className="flex items-center gap-2 text-lg text-foreground">
                {activeTab && <activeTab.icon className="h-5 w-5 text-primary" />}
                {activeTab?.label || 'Report'}
              </CardTitle>
            </CardHeader>
            <CardContent>
              {renderActiveReport()}
            </CardContent>
          </Card>
        </main>
      </div>

      {/* Quick Inline Comment & Follow-Up Status Modal */}
      {quickNoteClient && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-md rounded-xl border border-border bg-card p-5 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-foreground">Log Sales Comment / Follow-Up Status</h3>
                <p className="text-xs text-muted-foreground">Member: {quickNoteClient.name}</p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setQuickNoteClient(null)}
                className="h-7 w-7 p-0"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>

            <div className="space-y-3">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-foreground">Follow-Up Disposition / Status</label>
                <Select value={quickNoteOutcome} onValueChange={v => setQuickNoteOutcome(v || 'Comment')}>
                  <SelectTrigger className="w-full h-9 text-xs bg-background">
                    <SelectValue placeholder="Disposition" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Comment">General Sales Note / Comment</SelectItem>
                    <SelectItem value="Follow Up">Follow Up Needed</SelectItem>
                    <SelectItem value="Interested">Interested in Renewal</SelectItem>
                    <SelectItem value="Not Interested">Not Interested / Traveling (Won&apos;t Renew)</SelectItem>
                    <SelectItem value="No Answer">No Answer / Left Message</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-foreground">Comment / Status Note</label>
                <Input
                  value={quickNoteText}
                  onChange={e => setQuickNoteText(e.target.value)}
                  placeholder="e.g. Member is traveling until next month and won't renew right now..."
                  className="h-9 text-xs bg-background"
                  autoFocus
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-foreground">Next Follow-Up Reminder Date (Optional)</label>
                <Input
                  type="date"
                  value={quickNoteFollowUpDate}
                  onChange={e => setQuickNoteFollowUpDate(e.target.value)}
                  className="h-9 text-xs bg-background"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setQuickNoteClient(null)}
                disabled={quickNoteSaving}
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={handleSaveQuickNote}
                disabled={quickNoteSaving || !quickNoteText.trim()}
              >
                {quickNoteSaving ? 'Saving...' : 'Save Note & Status'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
