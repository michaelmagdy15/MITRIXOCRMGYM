import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Award,
  Calendar,
  CheckCircle2,
  CheckSquare,
  ClipboardCheck,
  Clock,
  CreditCard,
  DollarSign,
  Dumbbell,
  Flame,
  KeyRound,
  Lock,
  MessageCircle,
  MessageSquareWarning,
  Plus,
  Scan,
  ShieldAlert,
  Stamp,
  TrendingUp,
  Trophy,
  UserCheck,
  UserPlus,
  Users,
  Copy,
  Sparkles,
} from 'lucide-react';
import { collection, doc, getDoc, getDocs, limit, query, setDoc, updateDoc, addDoc, orderBy } from 'firebase/firestore';
import { db, getTenantId } from '../../firebase';
import { useAppData } from '../../context';
import { useSettings } from '../../contexts/SettingsContext';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';
import { getEffectivePaymentCollected } from '../../utils/pricing';
import { resolvePaymentCategory } from '../../utils/paymentCategories';
import {
  canViewAllSalesRepNumbers,
  getRevenueScopeForUser,
  isGeneralManagerOrCEO,
  isPaymentInRevenueScope,
} from '../../utils/permissions';
import { INZAN_DEPARTMENTS } from '../../utils/inzanOrg';
import { isEligibleFitnessLeaderboardUser, isEligibleSalesLeaderboardUser } from '../../utils/inzanLeaderboardRules';
import { InzanExecutiveRedFlags } from '../dashboard/InzanExecutiveRedFlags';
import { InzanVipComplimentaryDispatch } from '../dashboard/InzanVipComplimentaryDispatch';
import { InzanDailyRevenueSummary } from '../dashboard/InzanDailyRevenueSummary';
import InzanMultiStageApprovals from '../InzanMultiStageApprovals';
import { Switch } from '@/components/ui/switch';
import SimpleSaleWizardModal from './SimpleSaleWizardModal';
import { buildTabHref, handleSpaAnchorClick } from '../../utils/memberLink';
import { InzanPageHeader, InzanKpiGrid, InzanKpiCard } from '../inzan/InzanPageShell';
import type { Payment } from '../../types';

interface InzanMasterDashboardViewProps {
  onNavigateTab: (tab: string) => void;
  onSelectClient: (clientId: string) => void;
  onOpenLoyaltyForMember?: (clientId?: string) => void;
  onOpenRecordPayment?: () => void;
  isSimpleMode?: boolean;
}

interface MasterTargetsDoc {
  totalRevenueTarget: number;
  salesRevenueTarget: number;
  fitnessRevenueTarget: number;
  activeMembersTarget: number;
  monthlyCheckinsTarget: number;
  dailyCheckinsTarget: number;
}

const DEFAULT_MASTER_TARGETS: MasterTargetsDoc = {
  totalRevenueTarget: 1500000,
  salesRevenueTarget: 950000,
  fitnessRevenueTarget: 550000,
  activeMembersTarget: 1200,
  monthlyCheckinsTarget: 14000,
  dailyCheckinsTarget: 500,
};

interface BreakdownSlice {
  key: string;
  label: string;
  amount: number;
  count: number;
  color: string;
  items: Payment[];
}

interface WeeklyPlanGoalDoc {
  id: string;
  weekKey: string;
  department: string;
  title: string;
  ownerName: string;
  progress: number;
  status: 'on_track' | 'at_risk' | 'done';
}

interface ChecklistTaskItem {
  id: string;
  label: string;
  done: boolean;
  shift: 'Opening' | 'Mid-Shift' | 'Closing';
}

interface IncidentItemDoc {
  id: string;
  title: string;
  zone: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  status: 'open' | 'resolved';
  reportedBy: string;
  createdAt: string;
}

const DEFAULT_CHECKLIST_ITEMS: ChecklistTaskItem[] = [
  { id: 'chk_open_doors', label: 'Unlock main doors, HVAC & studio music on by 6:00 AM', done: false, shift: 'Opening' },
  { id: 'chk_open_lockers', label: 'Inspect lockers, towels & sanitization stations', done: false, shift: 'Opening' },
  { id: 'chk_mid_cash', label: 'Mid-shift POS drawer count & unconfirmed membership check', done: false, shift: 'Mid-Shift' },
  { id: 'chk_mid_floor', label: 'Floor equipment reset & hydration bar restock', done: false, shift: 'Mid-Shift' },
  { id: 'chk_close_handover', label: 'End-of-day shift handover & RedGITS reconciliation', done: false, shift: 'Closing' },
];

const SALES_SLICE_COLORS_DARK = ['#FFFFFF', '#C4C4CC', '#8A8A94', '#4A4A52'];
const FITNESS_SLICE_COLORS_DARK = ['#FFFFFF', '#B8B8C0', '#7E7E88', '#3F3F46'];
const SALES_SLICE_COLORS_LIGHT = ['#000000', '#2B2B2B', '#686872', '#A8A8B0'];
const FITNESS_SLICE_COLORS_LIGHT = ['#000000', '#38383E', '#74747C', '#B4B4BC'];

function getCairoTodayAndMonth() {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Cairo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === 'year')?.value || '2026';
    const m = parts.find((p) => p.type === 'month')?.value || '12';
    const d = parts.find((p) => p.type === 'day')?.value || '12';
    return { todayIso: `${y}-${m}-${d}`, monthKey: `${y}-${m}`, dayNum: Number(d) || 1 };
  } catch {
    const iso = new Date().toISOString();
    return { todayIso: iso.slice(0, 10), monthKey: iso.slice(0, 7), dayNum: Number(iso.slice(8, 10)) || 1 };
  }
}

function LightweightDonutChart({
  slices,
  txCount,
  onSliceClick,
}: {
  slices: BreakdownSlice[];
  txCount: number;
  onSliceClick: (slice: BreakdownSlice) => void;
}) {
  const total = slices.reduce((sum, s) => sum + Math.max(0, s.amount), 0);
  const radius = 42;
  const circumference = 2 * Math.PI * radius;
  let accumOffset = 0;

  return (
    <div className="relative w-32 h-32 mx-auto flex items-center justify-center">
      <svg viewBox="0 0 120 120" className="w-32 h-32 -rotate-90 overflow-visible" aria-label="Revenue breakdown">
        {total > 0 &&
          slices.map((s) => {
            const frac = Math.max(0, s.amount) / total;
            const segLen = Math.max(0, frac * circumference);
            const gap = slices.length > 1 ? Math.min(2.5, segLen * 0.25) : 0;
            const dashLen = Math.max(0.5, segLen - gap);
            const dashOffset = -accumOffset;
            accumOffset += segLen;
            return (
              <circle
                key={s.key}
                cx={60}
                cy={60}
                r={radius}
                fill="none"
                stroke={s.color}
                strokeWidth={18}
                strokeDasharray={`${dashLen} ${circumference}`}
                strokeDashoffset={dashOffset}
                className="cursor-pointer transition-opacity hover:opacity-80"
                onClick={() => onSliceClick(s)}
              >
                <title>{`${s.label}: ${Math.round(s.amount).toLocaleString()} EGP (${s.count})`}</title>
              </circle>
            );
          })}
      </svg>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="text-xs font-black tabular-nums leading-none">{txCount}</span>
        <span className="text-[9px] font-semibold uppercase tracking-wider text-muted-foreground mt-0.5">txns</span>
      </div>
    </div>
  );
}

function GoalBar({
  label,
  current,
  target,
  unit = '',
  barColor = 'bg-primary',
}: {
  label: string;
  current: number;
  target: number;
  unit?: string;
  barColor?: string;
}) {
  const safeTarget = Math.max(1, target);
  const pct = Math.min(100, Math.round((current / safeTarget) * 100));
  const remaining = Math.max(0, safeTarget - current);
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px] text-muted-foreground">
        <span className="font-medium truncate">{label}</span>
        <span className="font-semibold text-foreground tabular-nums">
          {pct}% ({remaining > 0 ? `${remaining.toLocaleString()}${unit} left` : 'Target hit!'})
        </span>
      </div>
      <div className="h-2 rounded-full bg-muted overflow-hidden">
        <div className={`h-full rounded-full transition-all ${barColor}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function isFitnessStreamPayment(p: Payment): boolean {
  const pkg = String(p.packageType || '').toLowerCase();
  const cat = String(resolvePaymentCategory(p.packageType, (p as any).packageCategory) || '').toLowerCase();
  return (
    cat.includes('pt') ||
    cat.includes('personal') ||
    cat.includes('class') ||
    cat.includes('nutrition') ||
    cat.includes('physio') ||
    /\b(pt|gt|group|class|sgf|mma|nutrition|physio)\b/i.test(pkg)
  );
}

const MASTER_DASH_CACHE_TTL_MS = 60_000;
let masterDashboardCache: {
  todayIso: string;
  fetchedAt: number;
  targets: MasterTargetsDoc;
  complaintsList: any[];
  lockersList: any[];
  requestsCount: number;
  approvalsCount: number;
  weeklyPlans: WeeklyPlanGoalDoc[];
  checklistItems: ChecklistTaskItem[];
  incidents: IncidentItemDoc[];
} | null = null;

function InzanMasterDashboardView({
  onNavigateTab,
  onSelectClient,
  onOpenLoyaltyForMember,
  onOpenRecordPayment,
  isSimpleMode = true,
}: InzanMasterDashboardViewProps) {
  const {
    currentUser,
    clients,
    payments,
    attendances,
    tasks,
    coaches,
    ptPackageRecords,
    users,
    can,
    addTask,
    updateTask,
  } = useAppData();
  const { features } = useSettings();

  const { todayIso, monthKey, dayNum } = useMemo(() => getCairoTodayAndMonth(), []);
  const warmCache = masterDashboardCache && masterDashboardCache.todayIso === todayIso ? masterDashboardCache : null;
  const [selectedMonth, setSelectedMonth] = useState(monthKey);
  const [targets, setTargets] = useState<MasterTargetsDoc>(() => warmCache?.targets ?? DEFAULT_MASTER_TARGETS);
  const [leaderboardTab, setLeaderboardTab] = useState<'sales' | 'fitness' | 'zones'>('sales');

  // External CRM / Ops Firestore collections loaded lightly in background (SWR cached for instant tab return)
  const [complaintsList, setComplaintsList] = useState<any[]>(() => warmCache?.complaintsList ?? []);
  const [lockersList, setLockersList] = useState<any[]>(() => warmCache?.lockersList ?? []);
  const [requestsCount, setRequestsCount] = useState<number>(() => warmCache?.requestsCount ?? 0);
  const [approvalsCount, setApprovalsCount] = useState<number>(() => warmCache?.approvalsCount ?? 0);
  const [weeklyPlans, setWeeklyPlans] = useState<WeeklyPlanGoalDoc[]>(() => warmCache?.weeklyPlans ?? []);
  const [checklistItems, setChecklistItems] = useState<ChecklistTaskItem[]>(() => warmCache?.checklistItems ?? DEFAULT_CHECKLIST_ITEMS);
  const [incidents, setIncidents] = useState<IncidentItemDoc[]>(() => warmCache?.incidents ?? []);

  // Interactive Drilldown & Quick Creation Modals
  const [breakdownModal, setBreakdownModal] = useState<{ title: string; slices: BreakdownSlice[] } | null>(null);
  const [kpiDrilldown, setKpiDrilldown] = useState<{
    title: string;
    subtitle: string;
    rows: Array<{ id?: string; clientId?: string; primary: string; secondary: string; badge?: string }>;
  } | null>(null);
  const [targetsModalOpen, setTargetsModalOpen] = useState(false);
  const [targetDraft, setTargetDraft] = useState<MasterTargetsDoc>(DEFAULT_MASTER_TARGETS);

  const [newTaskOpen, setNewTaskOpen] = useState(false);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskUrgent, setNewTaskUrgent] = useState(false);
  const [newTaskImportant, setNewTaskImportant] = useState(true);
  const [newTaskTop3, setNewTaskTop3] = useState(true);
  const [newTaskAssignee, setNewTaskAssignee] = useState('');

  const [newPlanOpen, setNewPlanOpen] = useState(false);
  const [newPlanDept, setNewPlanDept] = useState('Operations');
  const [newPlanTitle, setNewPlanTitle] = useState('');

  const [newIncidentOpen, setNewIncidentOpen] = useState(false);
  const [newIncidentTitle, setNewIncidentTitle] = useState('');
  const [newIncidentZone, setNewIncidentZone] = useState('Main Floor');
  const [newIncidentSeverity, setNewIncidentSeverity] = useState<'low' | 'medium' | 'high' | 'critical'>('medium');

  const [newCaseOpen, setNewCaseOpen] = useState(false);
  const [newCaseSubject, setNewCaseSubject] = useState('');
  const [newCaseKind, setNewCaseKind] = useState<'complaint' | 'concern' | 'refund'>('complaint');
  const [saleWizardOpen, setSaleWizardOpen] = useState(false);
  const [showDetailedModules, setShowDetailedModules] = useState(false);
  const [showVipDispatchPanel, setShowVipDispatchPanel] = useState(false);
  const [showApprovalsQueuePanel, setShowApprovalsQueuePanel] = useState(false);

  const isExec = isGeneralManagerOrCEO(currentUser);
  const tenantId = getTenantId();
  const revenueScope = useMemo(() => getRevenueScopeForUser(currentUser, tenantId), [currentUser, tenantId]);

  useEffect(() => {
    if (
      masterDashboardCache &&
      masterDashboardCache.todayIso === todayIso &&
      Date.now() - masterDashboardCache.fetchedAt < MASTER_DASH_CACHE_TTL_MS
    ) {
      return;
    }
    let cancelled = false;
    // Fetch only lightweight collections needed for the default Dashboard bento
    Promise.all([
      getDoc(doc(db, 'settings', 'inzanMasterTargets')).catch(() => null),
      getDocs(query(collection(db, 'complaints'), limit(60))).catch(() => null),
      getDocs(query(collection(db, 'lockers'), limit(200))).catch(() => null),
      getDocs(query(collection(db, 'walletRefundRequests'), limit(60))).catch(() => null),
    ]).then(([tSnap, cSnap, lSnap, refSnap]) => {
      if (cancelled) return;
      const nextTargets = tSnap?.exists()
        ? { ...DEFAULT_MASTER_TARGETS, ...(tSnap.data() as any) }
        : targets;
      if (tSnap?.exists()) {
        setTargets(nextTargets);
        setTargetDraft(nextTargets);
      }
      const nextComplaints = cSnap ? cSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) : complaintsList;
      if (cSnap) setComplaintsList(nextComplaints);
      const nextLockers = lSnap ? lSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) : lockersList;
      if (lSnap) setLockersList(nextLockers);
      const nextAppCount = refSnap
        ? refSnap.docs.filter((d) => String((d.data() as any).status || 'pending') === 'pending').length
        : approvalsCount;
      if (refSnap) setApprovalsCount(nextAppCount);

      masterDashboardCache = {
        todayIso,
        fetchedAt: Date.now(),
        targets: nextTargets,
        complaintsList: nextComplaints,
        lockersList: nextLockers,
        requestsCount: masterDashboardCache?.requestsCount ?? requestsCount,
        approvalsCount: nextAppCount,
        weeklyPlans: masterDashboardCache?.weeklyPlans ?? weeklyPlans,
        checklistItems: masterDashboardCache?.checklistItems ?? checklistItems,
        incidents: masterDashboardCache?.incidents ?? incidents,
      };
    });
    return () => {
      cancelled = true;
    };
  }, [todayIso]);

  // Defer detailed-only collections until user opens Detailed Analytics & Daily Operations
  const [detailedLoadedForToday, setDetailedLoadedForToday] = useState(false);
  useEffect(() => {
    if (!showDetailedModules || detailedLoadedForToday) return;
    let cancelled = false;
    setDetailedLoadedForToday(true);
    Promise.all([
      getDocs(query(collection(db, 'adminRequests'), limit(60))).catch(() => null),
      getDocs(query(collection(db, 'inzanWeeklyPlans'), limit(30))).catch(() => null),
      getDoc(doc(db, 'inzanChecklistRuns', todayIso)).catch(() => null),
      getDocs(query(collection(db, 'inzanIncidents'), orderBy('createdAt', 'desc'), limit(20))).catch(() => null),
    ]).then(([reqSnap, wpSnap, chkSnap, incSnap]) => {
      if (cancelled) return;
      const nextReqCount = reqSnap
        ? reqSnap.docs.filter((d) => String((d.data() as any).status || 'pending') === 'pending').length
        : requestsCount;
      if (reqSnap) setRequestsCount(nextReqCount);
      const nextPlans = wpSnap ? wpSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) } as WeeklyPlanGoalDoc)) : weeklyPlans;
      if (wpSnap) setWeeklyPlans(nextPlans);
      const nextChecklist =
        chkSnap?.exists() && Array.isArray((chkSnap.data() as any)?.items)
          ? ((chkSnap.data() as any).items as ChecklistTaskItem[])
          : checklistItems;
      if (chkSnap?.exists() && Array.isArray((chkSnap.data() as any)?.items)) {
        setChecklistItems(nextChecklist);
      }
      const nextIncidents = incSnap
        ? incSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) } as IncidentItemDoc))
        : incidents;
      if (incSnap) setIncidents(nextIncidents);

      if (masterDashboardCache && masterDashboardCache.todayIso === todayIso) {
        masterDashboardCache = {
          ...masterDashboardCache,
          requestsCount: nextReqCount,
          weeklyPlans: nextPlans,
          checklistItems: nextChecklist,
          incidents: nextIncidents,
        };
      }
    });
    return () => {
      cancelled = true;
    };
  }, [showDetailedModules, detailedLoadedForToday, todayIso]);

  // Core MTD Revenue & Breakdown Computation
  const metrics = useMemo(() => {
    const validMtdPayments = payments.filter((p) => {
      if (
        p.deleted_at ||
        (p as any).excludeFromTotals === true ||
        (p as any).isDuplicate === true ||
        (p.status && p.status !== 'paid')
      ) {
        return false;
      }
      const dateStr = String(p.date || p.created_at || '');
      if (!dateStr.startsWith(selectedMonth)) return false;
      return isPaymentInRevenueScope(p, revenueScope);
    });

    const salesItems: Payment[] = [];
    const fitnessItems: Payment[] = [];

    for (const p of validMtdPayments) {
      if (isFitnessStreamPayment(p)) fitnessItems.push(p);
      else salesItems.push(p);
    }

    const salesBuckets = new Map<string, { label: string; amount: number; count: number; items: Payment[] }>([
      ['memberships', { label: 'Memberships', amount: 0, count: 0, items: [] }],
      ['corporate', { label: 'Corporate Deals', amount: 0, count: 0, items: [] }],
      ['day_passes', { label: 'Day Passes / Drop-In', amount: 0, count: 0, items: [] }],
      ['upgrades_other', { label: 'Upgrades & Other', amount: 0, count: 0, items: [] }],
    ]);

    for (const p of salesItems) {
      const amt = getEffectivePaymentCollected(p);
      const pkg = String(p.packageType || '').toLowerCase();
      let bucketKey = 'memberships';
      if (pkg.includes('corp') || (p as any).corporateCompanyId) bucketKey = 'corporate';
      else if (pkg.includes('drop') || pkg.includes('day') || pkg.includes('guest')) bucketKey = 'day_passes';
      else if ((p as any).isUpgrade || pkg.includes('upgrade') || pkg.includes('freeze')) bucketKey = 'upgrades_other';
      const entry = salesBuckets.get(bucketKey)!;
      entry.amount += amt;
      entry.count += 1;
      entry.items.push(p);
    }

    const fitnessBuckets = new Map<string, { label: string; amount: number; count: number; items: Payment[] }>([
      ['pt', { label: 'Personal Training (PT)', amount: 0, count: 0, items: [] }],
      ['classes', { label: 'Group Classes & SGF', amount: 0, count: 0, items: [] }],
      ['wellness', { label: 'Nutrition & Recovery', amount: 0, count: 0, items: [] }],
      ['other', { label: 'Other Services', amount: 0, count: 0, items: [] }],
    ]);

    for (const p of fitnessItems) {
      const amt = getEffectivePaymentCollected(p);
      const pkg = String(p.packageType || '').toLowerCase();
      let bucketKey = 'other';
      if (pkg.includes('nutrition') || pkg.includes('diet') || pkg.includes('physio') || pkg.includes('inbody')) bucketKey = 'wellness';
      else if (pkg.includes('class') || pkg.includes('sgf') || pkg.includes('mma') || pkg.includes('gt') || pkg.includes('group pt')) bucketKey = 'classes';
      else if (/\bpt\b/i.test(pkg) || pkg.includes('personal') || pkg.includes('private')) bucketKey = 'pt';
      const entry = fitnessBuckets.get(bucketKey)!;
      entry.amount += amt;
      entry.count += 1;
      entry.items.push(p);
    }

    const isDarkActive = typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
    const salesPalette = isDarkActive ? SALES_SLICE_COLORS_DARK : SALES_SLICE_COLORS_LIGHT;
    const fitnessPalette = isDarkActive ? FITNESS_SLICE_COLORS_DARK : FITNESS_SLICE_COLORS_LIGHT;

    const salesSlices: BreakdownSlice[] = Array.from(salesBuckets.entries())
      .map(([key, b], i) => ({ key, ...b, color: salesPalette[i % salesPalette.length] ?? '#2B2B2B' }))
      .filter((s) => s.amount > 0);
    const fitnessSlices: BreakdownSlice[] = Array.from(fitnessBuckets.entries())
      .map(([key, b], i) => ({ key, ...b, color: fitnessPalette[i % fitnessPalette.length] ?? '#686872' }))
      .filter((s) => s.amount > 0);

    const salesRevenue = salesSlices.reduce((sum, s) => sum + s.amount, 0);
    const fitnessRevenue = fitnessSlices.reduce((sum, s) => sum + s.amount, 0);
    const totalRevenue = salesRevenue + fitnessRevenue;

    // Active Members, Acquisitions & Expiring Renewals
    const validClients = clients.filter(
      (c) => c && !(c as any).isDeleted && String(c.status || '').toLowerCase() !== 'merged' && !(c as any).mergedInto
    );
    const activeMembers = validClients.filter((c) => c.status === 'Active' || c.status === 'Nearly Expired');
    const acquisitions = validClients.filter((c) => String(c.startDate || (c as any).createdAt || '').startsWith(selectedMonth));

    const renewedPayments = validMtdPayments.filter((p) => {
      const n = String(p.packageType || '').toLowerCase() + ' ' + String(p.notes || '').toLowerCase();
      return (p as any).isRenewal || n.includes('renew');
    });

    const todayMs = new Date(`${todayIso}T00:00:00Z`).getTime();
    const in14DaysMs = todayMs + 14 * 86400000;
    const expiringSoon = activeMembers
      .filter((c) => {
        if (!c.membershipExpiry) return false;
        const ms = new Date(c.membershipExpiry).getTime();
        return Number.isFinite(ms) && ms >= todayMs && ms <= in14DaysMs;
      })
      .slice(0, 12);

    // Check-Ins Stats (Daily & Monthly)
    const monthlyCheckins = attendances.filter((a) => String(a.date || '').startsWith(selectedMonth));
    const dailyCheckins = attendances.filter((a) => String(a.date || '').startsWith(todayIso));

    // Fitness Monthly Performance
    const mtdPt = ptPackageRecords.filter((s) => String(s.date || '').startsWith(selectedMonth));
    const completedPt = mtdPt.filter((s) => s.status === 'Attended' || String(s.status) === 'Completed');
    const ptClientIds = new Set(mtdPt.map((s) => s.clientId).filter(Boolean));
    const activeTrainers = coaches.filter((c) => c.active !== false);

    // Leaderboards & Velocity (skip expensive scans until Detailed Modules are opened)
    let salesLeaderboard: Array<{ name: string; amount: number; deals: number }> = [];
    let fitnessLeaderboard: Array<{ name: string; sessions: number; revenue: number }> = [];
    let zoneLeaderboard: Array<{ name: string; count: number }> = [];
    let velocityDailyDone = 0;
    let velocityWeeklyDone = 0;
    let velocityMonthlyDone = 0;
    let managerVelocityRows: Array<{ userId: string; name: string; department: string; dailyDone: number; weeklyDone: number; monthlyDone: number }> = [];
    let unassignedDepartments: string[] = [];

    if (showDetailedModules) {
      const eligibleSalesUsers = users.filter((u) => isEligibleSalesLeaderboardUser(u));
      const findMatchedSalesRep = (p: Payment) => {
        const repId = String(p.sales_rep_id || p.recordedBy || '').trim();
        const repNameLower = String((p as any).salesRepName || p.salesName || (p as any).recordedByName || '').trim().toLowerCase();
        return eligibleSalesUsers.find(
          (u) =>
            (repId && (u.id === repId || u.email === repId)) ||
            (repNameLower && String(u.name || '').trim().toLowerCase() === repNameLower)
        );
      };

      const salesByRep = new Map<string, { name: string; amount: number; deals: number }>();
      for (const u of eligibleSalesUsers) {
        salesByRep.set(u.id, { name: u.name || u.email || 'Sales Rep', amount: 0, deals: 0 });
      }
      for (const p of validMtdPayments) {
        const matched = findMatchedSalesRep(p);
        if (!matched) continue;
        const cur = salesByRep.get(matched.id) || { name: matched.name || 'Sales Rep', amount: 0, deals: 0 };
        cur.amount += getEffectivePaymentCollected(p);
        cur.deals += 1;
        salesByRep.set(matched.id, cur);
      }
      salesLeaderboard = Array.from(salesByRep.values())
        .filter((r) => r.deals > 0 || r.amount > 0)
        .sort((a, b) => b.amount - a.amount)
        .slice(0, 6);

      const eligibleFitnessUsers = users.filter((u) => isEligibleFitnessLeaderboardUser(u));
      const fitnessByCoach = new Map<string, { name: string; sessions: number; revenue: number }>();
      for (const s of completedPt) {
        const coachObj = coaches.find((c) => (c.id === s.trainerId || c.userId === s.trainerId) && c.active !== false);
        const userObj = eligibleFitnessUsers.find((u) => u.id === s.trainerId || u.id === coachObj?.userId);
        if (!coachObj && !userObj) continue;
        const label = coachObj?.name || userObj?.name || s.trainerId || 'Coach';
        const cur = fitnessByCoach.get(label) || { name: label, sessions: 0, revenue: 0 };
        cur.sessions += 1;
        fitnessByCoach.set(label, cur);
      }
      fitnessLeaderboard = Array.from(fitnessByCoach.values()).sort((a, b) => b.sessions - a.sessions).slice(0, 6);

      const zonesMap = new Map<string, number>();
      for (const a of monthlyCheckins) {
        const zone = String((a as any).zone || (a as any).className || (a as any).branch || 'Main Gym Floor');
        zonesMap.set(zone, (zonesMap.get(zone) || 0) + 1);
      }
      zoneLeaderboard = Array.from(zonesMap.entries())
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 6);

      const sevenDaysAgoIso = new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10);
      const completedHighImpactTasks = tasks.filter(
        (t) =>
          ((t as any).completed === true || String(t.status || '').toLowerCase() === 'completed') &&
          ((t as any).isTop3Daily || (t as any).isImportant !== false)
      );
      velocityDailyDone = completedHighImpactTasks.filter((t) =>
        String((t as any).completedAt || t.dueDate || '').startsWith(todayIso)
      ).length;
      velocityWeeklyDone = completedHighImpactTasks.filter((t) => {
        const d = String((t as any).completedAt || t.dueDate || '').slice(0, 10);
        return d >= sevenDaysAgoIso && d <= todayIso;
      }).length;
      velocityMonthlyDone = completedHighImpactTasks.filter((t) =>
        String((t as any).completedAt || t.dueDate || '').startsWith(selectedMonth)
      ).length;

      managerVelocityRows = users
        .filter(
          (u) =>
            u.role !== 'client' &&
            u.status !== 'nonworking' &&
            (u.role === 'manager' ||
              u.role === 'fitness_manager' ||
              u.role === 'studio_manager' ||
              u.role === 'admin' ||
              u.role === 'crm_admin' ||
              /manager|head|director|ceo|supervisor/i.test(String(u.jobTitle || '')))
        )
        .map((u) => {
          const userTasks = completedHighImpactTasks.filter((t) => t.assignedTo === u.id || t.assignedTo === u.name);
          const daily = userTasks.filter((t) => String((t as any).completedAt || t.dueDate || '').startsWith(todayIso)).length;
          const weekly = userTasks.filter((t) => {
            const d = String((t as any).completedAt || t.dueDate || '').slice(0, 10);
            return d >= sevenDaysAgoIso && d <= todayIso;
          }).length;
          const monthly = userTasks.filter((t) => String((t as any).completedAt || t.dueDate || '').startsWith(selectedMonth)).length;
          return {
            userId: u.id,
            name: u.name || u.email || 'Manager',
            department: u.department || 'Operations',
            dailyDone: daily,
            weeklyDone: weekly,
            monthlyDone: monthly,
          };
        })
        .sort((a, b) => b.monthlyDone - a.monthlyDone);

      unassignedDepartments = INZAN_DEPARTMENTS.filter((dept) => {
        if (dept === 'Executive' || dept === 'Legal') return false;
        return !users.some(
          (u) =>
            u.role !== 'client' &&
            u.status !== 'nonworking' &&
            u.department === dept &&
            (String(u.jobTitle || '').toLowerCase().includes('manager') ||
              String(u.jobTitle || '').toLowerCase().includes('head'))
        );
      });
    }

    // Lockers summary (exclude readers, spares, relays & handle Firestore 'Assigned' status)
    const activeDeskLockers = lockersList.filter(
      (l) => !/reader|spare|relay/i.test(String(l.name || l.number || l.locker_id || l.id || ''))
    );
    const lockersOccupied = activeDeskLockers.filter((l) => {
      const st = String(l.status || '').toLowerCase();
      const hwSt = String(l.hardwareStatus || '').toLowerCase();
      return (
        st === 'occupied' ||
        st === 'assigned' ||
        st === 'in-use' ||
        hwSt === 'occupied' ||
        hwSt === 'in-use' ||
        Boolean(l.assignedTo || l.assignedClientId || l.assignedToName)
      );
    }).length;
    const lockersIssuesList = activeDeskLockers.filter(
      (l) =>
        String(l.status || '').toLowerCase() === 'maintenance' ||
        String(l.hardwareStatus || '').toLowerCase() === 'maintenance' ||
        l.issueReported
    );
    const lockersIssues = lockersIssuesList.length;

    // Open Cases & Tasks
    const openCases = complaintsList.filter((c) => String(c.status || 'open').toLowerCase() !== 'resolved' && String(c.status || '').toLowerCase() !== 'closed');
    const pendingTasks = tasks.filter((t) => !(t as any).completed && String(t.status || '') !== 'completed' && String(t.status || '') !== 'Completed');

    return {
      totalRevenue,
      salesRevenue,
      fitnessRevenue,
      salesSlices,
      fitnessSlices,
      salesCount: salesItems.length,
      fitnessCount: fitnessItems.length,
      activeMembers,
      activeMembersCount: activeMembers.length,
      acquisitions,
      acquisitionsCount: acquisitions.length,
      renewedPayments,
      renewalsCount: renewedPayments.length,
      expiringSoon,
      monthlyCheckins,
      monthlyCheckinsCount: monthlyCheckins.length,
      dailyCheckins,
      dailyCheckinsCount: dailyCheckins.length,
      avgDailyCheckins: Math.round(monthlyCheckins.length / Math.max(1, dayNum)),
      activeTrainers,
      activeTrainersCount: activeTrainers.length,
      completedPt,
      mtdPt,
      ptClientCount: ptClientIds.size,
      ptSessionsCompleted: completedPt.length,
      ptSessionsScheduled: mtdPt.length,
      salesLeaderboard,
      fitnessLeaderboard,
      zoneLeaderboard,
      lockersTotal: activeDeskLockers.length,
      lockersOccupied,
      lockersIssues,
      lockersIssuesList,
      openCases,
      pendingTasks,
      velocityDailyDone,
      velocityWeeklyDone,
      velocityMonthlyDone,
      managerVelocityRows,
      unassignedDepartments,
    };
  }, [attendances, clients, coaches, complaintsList, dayNum, lockersList, payments, ptPackageRecords, revenueScope, selectedMonth, showDetailedModules, tasks, todayIso, users]);

  const checklistCompleted = checklistItems.filter((c) => c.done).length;
  const todayRevenueEgp = useMemo(() => {
    return payments.reduce((sum, p) => {
      if (
        (p as any).deleted_at ||
        (p as any).excludeFromTotals === true ||
        (p as any).isDuplicate === true ||
        (p.status && p.status !== 'paid')
      ) {
        return sum;
      }
      const dStr = String(p.date || (p as any).paymentDate || '').slice(0, 10);
      if (dStr !== todayIso) return sum;
      return sum + getEffectivePaymentCollected(p);
    }, 0);
  }, [payments, todayIso]);

  const handleCopyDailyDigest = () => {
    const lines = [
      `*INZAN ATHLETICS — DAILY OWNER BRIEF (${todayIso})*`,
      `• Today Collected: ${Math.round(todayRevenueEgp).toLocaleString()} EGP`,
      `• MTD Revenue (${selectedMonth}): ${Math.round(metrics.totalRevenue).toLocaleString()} EGP (Sales: ${Math.round(metrics.salesRevenue).toLocaleString()} · Fitness: ${Math.round(metrics.fitnessRevenue).toLocaleString()})`,
      `• Active Members: ${metrics.activeMembersCount.toLocaleString()} | Signups MTD: ${metrics.acquisitionsCount} | Renewals MTD: ${metrics.renewalsCount}`,
      `• Check-Ins: Today ${metrics.dailyCheckinsCount} · MTD ${metrics.monthlyCheckinsCount.toLocaleString()}`,
      `• Lockers: ${metrics.lockersOccupied}/${metrics.lockersTotal} occupied${metrics.lockersIssues > 0 ? ` (${metrics.lockersIssues} maintenance)` : ''}`,
      `• Expiring Soon: ${metrics.expiringSoon.length} | Open Cases: ${metrics.openCases.length} | Pending Tasks: ${metrics.pendingTasks.length}`,
    ];
    navigator.clipboard.writeText(lines.join('\n')).then(
      () => toast.success('Copied WhatsApp Executive Summary!'),
      () => toast.error('Could not copy summary to clipboard')
    );
  };
  const recentMonthOptions = useMemo(() => {
    const out: string[] = [];
    const now = new Date();
    for (let i = 0; i < 6; i++) {
      const dt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
      out.push(`${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`);
    }
    return out;
  }, []);

  const handleToggleChecklistItem = async (id: string) => {
    const next = checklistItems.map((it) => (it.id === id ? { ...it, done: !it.done } : it));
    setChecklistItems(next);
    if (masterDashboardCache && masterDashboardCache.todayIso === todayIso) {
      masterDashboardCache.checklistItems = next;
    }
    try {
      await setDoc(doc(db, 'inzanChecklistRuns', todayIso), { date: todayIso, items: next, updatedAt: new Date().toISOString() }, { merge: true });
    } catch {
      toast.error('Could not sync checklist to cloud.');
    }
  };

  const handleSaveTargets = async () => {
    try {
      await setDoc(doc(db, 'settings', 'inzanMasterTargets'), targetDraft, { merge: true });
      setTargets(targetDraft);
      if (masterDashboardCache && masterDashboardCache.todayIso === todayIso) {
        masterDashboardCache.targets = targetDraft;
      }
      setTargetsModalOpen(false);
      toast.success('Master Dashboard monthly targets saved!');
    } catch {
      toast.error('Failed to save targets.');
    }
  };

  const handleCreateQuickTask = async () => {
    if (!newTaskTitle.trim()) return;
    const quadrant: 'Q1' | 'Q2' | 'Q3' | 'Q4' =
      newTaskUrgent && newTaskImportant
        ? 'Q1'
        : !newTaskUrgent && newTaskImportant
          ? 'Q2'
          : newTaskUrgent && !newTaskImportant
            ? 'Q3'
            : 'Q4';
    const eisenhowerQuadrant =
      quadrant === 'Q1' ? 'do_now' : quadrant === 'Q2' ? 'schedule' : quadrant === 'Q3' ? 'delegate' : 'eliminate';
    const priority = quadrant === 'Q1' ? 'High' : quadrant === 'Q2' ? 'Medium' : 'Low';
    const assigneeId = newTaskAssignee || currentUser?.id;
    try {
      await addTask({
        title: newTaskTitle.trim(),
        completed: false,
        status: 'Pending',
        assignedTo: assigneeId,
        dueDate: todayIso,
        priority,
        quadrant,
        eisenhowerQuadrant,
        isUrgent: newTaskUrgent,
        isImportant: newTaskImportant,
        isTop3Daily: newTaskTop3,
        delegatedBy: assigneeId !== currentUser?.id ? currentUser?.id : undefined,
        delegatedByName: assigneeId !== currentUser?.id ? currentUser?.name : undefined,
        delegationStatus: assigneeId !== currentUser?.id ? 'assigned' : undefined,
      } as any);
      setNewTaskTitle('');
      setNewTaskOpen(false);
      toast.success(`Task added [${quadrant} · ${newTaskTop3 ? 'Top 3 High-Impact' : 'Standard'}]`);
    } catch {
      toast.error('Could not add task.');
    }
  };

  const handleAddWeeklyPlan = async () => {
    if (!newPlanTitle.trim()) return;
    try {
      const ref = await addDoc(collection(db, 'inzanWeeklyPlans'), {
        weekKey: todayIso,
        department: newPlanDept,
        title: newPlanTitle.trim(),
        ownerName: currentUser?.name || 'Staff',
        progress: 0,
        status: 'on_track',
      });
      setWeeklyPlans((prev) => {
        const next = [{ id: ref.id, weekKey: todayIso, department: newPlanDept, title: newPlanTitle.trim(), ownerName: currentUser?.name || 'Staff', progress: 0, status: 'on_track' as const }, ...prev];
        if (masterDashboardCache && masterDashboardCache.todayIso === todayIso) {
          masterDashboardCache.weeklyPlans = next;
        }
        return next;
      });
      setNewPlanTitle('');
      setNewPlanOpen(false);
      toast.success('Weekly plan goal added.');
    } catch {
      toast.error('Could not save weekly plan.');
    }
  };

  const handleLogIncident = async () => {
    if (!newIncidentTitle.trim()) return;
    try {
      const payload = {
        title: newIncidentTitle.trim(),
        zone: newIncidentZone,
        severity: newIncidentSeverity,
        status: 'open' as const,
        reportedBy: currentUser?.name || 'Staff',
        createdAt: new Date().toISOString(),
      };
      const ref = await addDoc(collection(db, 'inzanIncidents'), payload);
      setIncidents((prev) => {
        const next = [{ id: ref.id, ...payload }, ...prev];
        if (masterDashboardCache && masterDashboardCache.todayIso === todayIso) {
          masterDashboardCache.incidents = next;
        }
        return next;
      });
      setNewIncidentTitle('');
      setNewIncidentOpen(false);
      toast.success('Incident logged to safety tracker.');
    } catch {
      toast.error('Could not log incident.');
    }
  };

  const handleLogOpenCase = async () => {
    if (!newCaseSubject.trim()) return;
    try {
      const payload = {
        subject: newCaseSubject.trim(),
        category: newCaseKind,
        status: 'open',
        createdByName: currentUser?.name || 'Staff',
        createdAt: new Date().toISOString(),
      };
      const ref = await addDoc(collection(db, 'complaints'), payload);
      setComplaintsList((prev) => {
        const next = [{ id: ref.id, ...payload }, ...prev];
        if (masterDashboardCache && masterDashboardCache.todayIso === todayIso) {
          masterDashboardCache.complaintsList = next;
        }
        return next;
      });
      setNewCaseSubject('');
      setNewCaseOpen(false);
      toast.success('Case logged!');
    } catch {
      toast.error('Could not create case.');
    }
  };

  // Calculator Quick Action Tiles (Option Minimization: Brandbook monochrome tactile tiles)
  const quickActionTiles = [
    { id: 'attendance', title: 'Check-In Member', sub: 'Scan QR / Admit Gate', icon: Scan, color: 'text-foreground bg-muted', show: can('attendance.view') },
    { id: 'clients', title: 'Members & Packages', sub: 'Profiles, Renew & Freeze', icon: Users, color: 'text-foreground bg-muted', show: can('members.view') },
    { id: 'guests-hub', title: 'Guests, Referrals & Invites', sub: 'Walk-Ins · Guest Passes · Referrals', icon: UserPlus, color: 'text-foreground bg-muted', show: can('members.view') || can('leads.view') || can('operations.guest_invites') || can('attendance.view') },
    { id: 'payments', title: 'Record Payment', sub: 'Checkout, Upgrade & POS', icon: CreditCard, color: 'text-foreground bg-muted', show: can('payments.view') },
    { id: 'calendar', title: 'Book Class / PT', sub: 'Schedule & Attendance', icon: Calendar, color: 'text-foreground bg-muted', show: can('classes.view') || can('coaches.schedule_pt') },
    { id: 'loyalty', title: 'INZAN Loyalty', sub: '1-Tap Points & Tiers', icon: Award, color: 'text-foreground bg-muted', show: true },
    { id: 'lockers', title: 'Smart Lockers', sub: '1-Tap Assign, Open & PIN', icon: KeyRound, color: 'text-foreground bg-muted', show: can('operations.lockers') || can('operations.shift_handover') },
  ].filter((t) => t.show);

  return (
    <div className="space-y-5 pb-10">
      {/* 1. Blocky Brandbook Hero Header (Member Profile Gold Standard) */}
      <InzanPageHeader
        eyebrow="DASHBOARD"
        title={`WELCOME, ${currentUser?.name?.split(' ')[0]?.toUpperCase() || 'TEAM'}`}
        subtitle="Everything reception, sales, and management need in big clear buttons."
        actions={
          <>
            <Select value={selectedMonth} onValueChange={setSelectedMonth}>
              <SelectTrigger className="w-[126px] h-12 rounded-2xl font-bold text-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {recentMonthOptions.map((m) => (
                  <SelectItem key={m} value={m}>{m}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              type="button"
              className="h-12 px-5 rounded-2xl text-sm font-extrabold gap-2"
              onClick={() => setSaleWizardOpen(true)}
            >
              <Plus className="h-4 w-4" /> Quick Sale
            </Button>
            <Button
              asChild
              variant="outline"
              className="h-12 px-5 rounded-2xl text-sm font-bold gap-2 border-foreground/30 hover:bg-foreground hover:text-background no-underline"
              title="Ctrl+Click to open in new tab"
            >
              <a
                href={buildTabHref('guests-hub')}
                onClick={(e) => handleSpaAnchorClick(e, () => onNavigateTab('guests-hub'))}
              >
                <UserPlus className="h-4 w-4" /> Guests &amp; Invites
              </a>
            </Button>
          </>
        }
      />

      {/* 2. 4 Blocky Brandbook KPI Cards */}
      <InzanKpiGrid>
        <InzanKpiCard
          label="TODAY COLLECTED"
          value={
            can('dashboard.view_financials') || isExec
              ? `${Math.round(todayRevenueEgp).toLocaleString()}`
              : '—'
          }
          sublabel={can('dashboard.view_financials') || isExec ? `EGP · ${todayIso}` : 'Restricted'}
          dotColor="emerald"
          onClick={
            can('dashboard.view_financials') || isExec
              ? () => onNavigateTab('payments')
              : undefined
          }
        />
        <InzanKpiCard
          label="ACTIVE MEMBERS"
          value={metrics.activeMembersCount.toLocaleString()}
          sublabel={`${metrics.acquisitionsCount} joined · ${metrics.renewalsCount} renewed MTD`}
          icon={<Users className="h-4 w-4" />}
          onClick={() =>
            setKpiDrilldown({
              title: `Active Members (${metrics.activeMembersCount})`,
              subtitle: 'Tap any member to inspect profile, packages, or attendance.',
              rows: metrics.activeMembers.slice(0, 80).map((c) => ({
                id: c.id,
                clientId: c.id,
                primary: c.name,
                secondary: `${c.packageType || 'Membership'} · Expires ${c.membershipExpiry || 'N/A'}`,
                badge: c.status,
              })),
            })
          }
        />
        <InzanKpiCard
          label="CHECK-INS TODAY"
          value={metrics.dailyCheckinsCount.toLocaleString()}
          sublabel={`${metrics.monthlyCheckinsCount.toLocaleString()} this month`}
          icon={<Scan className="h-4 w-4" />}
          onClick={() =>
            setKpiDrilldown({
              title: `Today's Check-Ins (${metrics.dailyCheckinsCount})`,
              subtitle: `Gate & club attendance recorded on ${todayIso}.`,
              rows: metrics.dailyCheckins.slice(0, 80).map((a: any) => ({
                id: a.id,
                clientId: a.clientId,
                primary: a.clientName || a.clientId || 'Member',
                secondary: `${a.branch || 'Club'} · ${String(a.date || '').slice(11, 16) || todayIso}`,
                badge: a.method || 'Check-In',
              })),
            })
          }
        />
        <InzanKpiCard
          label="SMART LOCKERS"
          value={`${metrics.lockersOccupied}/${metrics.lockersTotal}`}
          sublabel={
            metrics.lockersIssues > 0
              ? `${metrics.lockersIssues} maintenance · Tap to manage`
              : 'Occupied · Tap to open'
          }
          dotColor={metrics.lockersIssues > 0 ? 'amber' : 'neutral'}
          onClick={() => onNavigateTab('lockers')}
        />
      </InzanKpiGrid>

      {/* 3. 3-Column Blocky Bento (Matches Member Profile Gold Standard) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-stretch">
        {/* COL 1: MONTHLY REVENUE */}
        <Card className="rounded-2xl border border-border/80 bg-card p-5 flex flex-col justify-between gap-4">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <span className="inzan-eyebrow text-muted-foreground">[ MONTHLY REVENUE ]</span>
              <span className="text-[11px] font-mono text-muted-foreground">{selectedMonth}</span>
            </div>
            {can('dashboard.view_financials') || isExec ? (
              <>
                <div>
                  <p className="inzan-kpi-value text-foreground">
                    {Math.round(metrics.totalRevenue).toLocaleString()}{' '}
                    <span className="text-sm font-bold text-muted-foreground">EGP</span>
                  </p>
                  <p className="text-xs text-muted-foreground mt-1">
                    Collected month-to-date
                  </p>
                </div>
                <GoalBar
                  label={`Goal ${targets.totalRevenueTarget.toLocaleString()} EGP`}
                  current={Math.round(metrics.totalRevenue)}
                  target={targets.totalRevenueTarget}
                  unit=" EGP"
                  barColor="bg-foreground"
                />
                <div className="grid grid-cols-2 gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setBreakdownModal({ title: 'Sales MTD Revenue & Breakdown', slices: metrics.salesSlices })}
                    className="rounded-xl border border-border/70 bg-muted/25 hover:bg-muted/60 p-3 text-left transition-colors cursor-pointer"
                  >
                    <p className="text-[10px] font-mono uppercase tracking-[0.12em] text-muted-foreground">Sales</p>
                    <p className="text-base font-extrabold tabular-nums text-foreground mt-0.5">
                      {Math.round(metrics.salesRevenue).toLocaleString()}
                    </p>
                    <p className="text-[11px] text-muted-foreground">{metrics.salesCount} txns</p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setBreakdownModal({ title: 'Fitness MTD Revenue & Breakdown', slices: metrics.fitnessSlices })}
                    className="rounded-xl border border-border/70 bg-muted/25 hover:bg-muted/60 p-3 text-left transition-colors cursor-pointer"
                  >
                    <p className="text-[10px] font-mono uppercase tracking-[0.12em] text-muted-foreground">Fitness</p>
                    <p className="text-base font-extrabold tabular-nums text-foreground mt-0.5">
                      {Math.round(metrics.fitnessRevenue).toLocaleString()}
                    </p>
                    <p className="text-[11px] text-muted-foreground">{metrics.fitnessCount} txns</p>
                  </button>
                </div>
              </>
            ) : (
              <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
                Financial totals are visible to management only. Use Quick Actions to check in members, manage lockers, or book sessions.
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-2">
            {(can('dashboard.view_financials') || isExec) && (
              <Button
                type="button"
                variant="outline"
                className="h-11 rounded-xl font-bold text-xs gap-2"
                onClick={handleCopyDailyDigest}
              >
                <Copy className="h-4 w-4" /> Copy WhatsApp Summary
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              className="h-11 rounded-xl font-bold text-xs gap-2"
              onClick={() => setShowDetailedModules(true)}
            >
              <TrendingUp className="h-4 w-4" /> Inspect Full Breakdown
            </Button>
          </div>
        </Card>

        {/* COL 2: QUICK ACTIONS (Giant 2x3 Tiles — Exact Member Profile Rhythm) */}
        <Card className="rounded-2xl border border-border/80 bg-card p-5 flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between gap-2">
            <span className="inzan-eyebrow text-muted-foreground">[ QUICK ACTIONS ]</span>
            <span className="text-[11px] font-mono text-muted-foreground">1-Tap Desk</span>
          </div>

          <div className="grid grid-cols-2 gap-2.5 flex-1">
            <a
              href={buildTabHref('attendance')}
              onClick={(e) => handleSpaAnchorClick(e, () => onNavigateTab('attendance'))}
              title="Check-In Member (Ctrl+Click for new tab)"
              className="rounded-2xl border border-border/80 bg-muted/25 hover:bg-muted/65 hover:border-foreground/45 p-3.5 flex flex-col items-center justify-center text-center gap-1.5 min-h-[76px] transition-colors no-underline"
            >
              <Scan className="h-5 w-5 text-foreground" />
              <span className="text-xs font-extrabold text-foreground">Check-In</span>
              <span className="text-[10px] text-muted-foreground">Scan or Admit</span>
            </a>

            <a
              href={buildTabHref('clients')}
              onClick={(e) => handleSpaAnchorClick(e, () => onNavigateTab('clients'))}
              title="Members (Ctrl+Click for new tab)"
              className="rounded-2xl border border-border/80 bg-muted/25 hover:bg-muted/65 hover:border-foreground/45 p-3.5 flex flex-col items-center justify-center text-center gap-1.5 min-h-[76px] transition-colors no-underline"
            >
              <Users className="h-5 w-5 text-foreground" />
              <span className="text-xs font-extrabold text-foreground">Members</span>
              <span className="text-[10px] text-muted-foreground">Profiles &amp; Renew</span>
            </a>

            <a
              href={buildTabHref('lockers')}
              onClick={(e) => handleSpaAnchorClick(e, () => onNavigateTab('lockers'))}
              title="Smart Lockers (Ctrl+Click for new tab)"
              className="rounded-2xl border border-border/80 bg-muted/25 hover:bg-muted/65 hover:border-foreground/45 p-3.5 flex flex-col items-center justify-center text-center gap-1.5 min-h-[76px] transition-colors no-underline"
            >
              <KeyRound className="h-5 w-5 text-foreground" />
              <span className="text-xs font-extrabold text-foreground">Smart Lockers</span>
              <span className="text-[10px] text-muted-foreground">Scan &amp; Assign</span>
            </a>

            <a
              href={buildTabHref('guests-hub')}
              onClick={(e) => handleSpaAnchorClick(e, () => onNavigateTab('guests-hub'))}
              title="Guests & Invites (Ctrl+Click for new tab)"
              className="rounded-2xl border border-border/80 bg-muted/25 hover:bg-muted/65 hover:border-foreground/45 p-3.5 flex flex-col items-center justify-center text-center gap-1.5 min-h-[76px] transition-colors no-underline"
            >
              <UserPlus className="h-5 w-5 text-foreground" />
              <span className="text-xs font-extrabold text-foreground">Guests</span>
              <span className="text-[10px] text-muted-foreground">Passes &amp; Referrals</span>
            </a>

            <a
              href={`${buildTabHref('payments')}&action=record-payment`}
              onClick={(e) => handleSpaAnchorClick(e, () => (onOpenRecordPayment ? onOpenRecordPayment() : onNavigateTab('payments')))}
              title="Record Payment (Ctrl+Click for new tab)"
              className="rounded-2xl bg-foreground text-background hover:opacity-90 p-3.5 flex flex-col items-center justify-center text-center gap-1 min-h-[76px] transition-opacity no-underline"
            >
              <CreditCard className="h-5 w-5" />
              <span className="text-xs font-black">Record Payment</span>
              <span className="text-[10px] opacity-75">Checkout &amp; Renew</span>
            </a>

            <div className="grid grid-rows-2 gap-1.5">
              <a
                href={buildTabHref('leads')}
                onClick={(e) => handleSpaAnchorClick(e, () => onNavigateTab('leads'))}
                title="Sales (Ctrl+Click for new tab)"
                className="rounded-xl border border-border/80 bg-muted/30 hover:bg-muted/70 px-3 flex items-center justify-center gap-1.5 text-xs font-extrabold text-foreground no-underline transition-colors"
              >
                <Sparkles className="h-3.5 w-3.5" /> Sales
              </a>
              <a
                href={buildTabHref('calendar')}
                onClick={(e) => handleSpaAnchorClick(e, () => onNavigateTab('calendar'))}
                title="Book Class / PT (Ctrl+Click for new tab)"
                className="rounded-xl border border-border/80 bg-muted/30 hover:bg-muted/70 px-3 flex items-center justify-center gap-1.5 text-xs font-extrabold text-foreground no-underline transition-colors"
              >
                <Calendar className="h-3.5 w-3.5" /> Book Class
              </a>
            </div>
          </div>
        </Card>

        {/* COL 3: DESK & ALERTS (Replaces empty banner walls) */}
        <Card className="rounded-2xl border border-border/80 bg-card p-5 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inzan-eyebrow text-muted-foreground">[ DESK &amp; ALERTS ]</span>
              <span className="text-[11px] font-mono text-muted-foreground">Live Queue</span>
            </div>

            <div className="space-y-2">
              <button
                type="button"
                onClick={() =>
                  setKpiDrilldown({
                    title: `Expiring in 14 Days (${metrics.expiringSoon.length})`,
                    subtitle: 'Members needing renewal follow-up soon.',
                    rows: metrics.expiringSoon.slice(0, 60).map((m) => ({
                      id: m.id,
                      clientId: m.id,
                      primary: m.name,
                      secondary: `Expires ${m.membershipExpiry || 'N/A'}`,
                      badge: 'Renew',
                    })),
                  })
                }
                className="w-full h-12 px-4 rounded-xl border border-border/70 bg-muted/25 hover:bg-muted/60 flex items-center justify-between text-sm transition-colors cursor-pointer"
              >
                <span className="font-bold text-foreground">Expiring (14 Days)</span>
                <Badge variant="outline" className="font-mono font-bold">
                  {metrics.expiringSoon.length}
                </Badge>
              </button>

              <button
                type="button"
                onClick={() => onNavigateTab('complaints')}
                className="w-full h-12 px-4 rounded-xl border border-border/70 bg-muted/25 hover:bg-muted/60 flex items-center justify-between text-sm transition-colors cursor-pointer"
              >
                <span className="font-bold text-foreground">Open Cases</span>
                <Badge variant="outline" className="font-mono font-bold">
                  {metrics.openCases.length}
                </Badge>
              </button>

              <button
                type="button"
                onClick={() => onNavigateTab('pending-approvals')}
                className="w-full h-12 px-4 rounded-xl border border-border/70 bg-muted/25 hover:bg-muted/60 flex items-center justify-between text-sm transition-colors cursor-pointer"
              >
                <span className="font-bold text-foreground">Pending Approvals</span>
                <Badge
                  variant="outline"
                  className={`font-mono font-bold ${approvalsCount > 0 ? 'border-amber-500/50 text-amber-500' : ''}`}
                >
                  {approvalsCount}
                </Badge>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <Button
              type="button"
              variant="outline"
              className="h-11 rounded-xl text-xs font-bold gap-1.5"
              onClick={() => setShowVipDispatchPanel((v) => !v)}
            >
              <Award className="h-3.5 w-3.5" />
              {showVipDispatchPanel ? 'Hide VIP Grant' : 'VIP Grant'}
            </Button>
            {isExec ? (
              <Button
                type="button"
                variant="outline"
                className="h-11 rounded-xl text-xs font-bold gap-1.5"
                onClick={() => setTargetsModalOpen(true)}
              >
                <TrendingUp className="h-3.5 w-3.5" /> Set Targets
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                className="h-11 rounded-xl text-xs font-bold gap-1.5"
                onClick={() => onNavigateTab('tasks')}
              >
                <CheckSquare className="h-3.5 w-3.5" /> Tasks ({metrics.pendingTasks.length})
              </Button>
            )}
          </div>
        </Card>
      </div>

      {/* Conditional Executive Feeds (Zero empty banner walls by default) */}
      {features?.executiveRedFlags === true && (
        <InzanExecutiveRedFlags onNavigateTab={onNavigateTab} lockers={lockersList} />
      )}
      {showVipDispatchPanel && (
        <InzanVipComplimentaryDispatch onSelectClient={onSelectClient} />
      )}
      {isExec && (approvalsCount > 0 || showApprovalsQueuePanel) && (
        <InzanMultiStageApprovals
          compactMorningView
          onOpenFullQueue={() => onNavigateTab('pending-approvals')}
        />
      )}

      {/* Tucked-Away Toggle for All Detailed Analytics, Leaderboards & Daily Operations */}
      <button
        type="button"
        onClick={() => setShowDetailedModules((v) => !v)}
        className="w-full h-14 rounded-2xl border-2 border-dashed border-border/80 bg-card/60 hover:bg-muted/40 hover:border-foreground/40 text-sm font-extrabold text-foreground flex items-center justify-center gap-2 transition-colors cursor-pointer"
      >
        <Activity className="h-4 w-4 text-muted-foreground" />
        {showDetailedModules
          ? 'Hide Detailed Analytics, Leaderboards & Daily Operations'
          : 'Show Detailed Analytics, Leaderboards & Daily Operations'}
      </button>

      {showDetailedModules && (
        <div className="space-y-5">
      {/* 1–3. MASTER REVENUE ROW: Total MTD -> Sales MTD [List + Pie] & Fitness MTD [List + Pie] */}
      {can('dashboard.view_financials') || isExec ? (
        <div className="space-y-4">
          {/* 1. Total MTD Revenue Hero */}
          <Card className="p-5 border-border bg-card">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <p className="inzan-eyebrow text-muted-foreground">[ TOTAL MTD REVENUE · {selectedMonth} ]</p>
                <p className="text-3xl sm:text-4xl font-black tracking-tight mt-1 tabular-nums">
                  {Math.round(metrics.totalRevenue).toLocaleString()} <span className="text-base font-semibold text-muted-foreground">EGP</span>
                </p>
              </div>
              <div className="w-full md:max-w-sm">
                <GoalBar
                  label={`Monthly Goal [${targets.totalRevenueTarget.toLocaleString()} EGP]`}
                  current={Math.round(metrics.totalRevenue)}
                  target={targets.totalRevenueTarget}
                  unit=" EGP"
                  barColor="bg-primary"
                />
              </div>
            </div>
          </Card>

          {/* 2 & 3. Sales MTD & Fitness MTD Breakdowns (List + Pie Chart) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {[
              {
                title: 'Sales MTD Revenue & Breakdown',
                total: metrics.salesRevenue,
                target: targets.salesRevenueTarget,
                slices: metrics.salesSlices,
                txCount: metrics.salesCount,
              },
              {
                title: 'Fitness MTD Revenue & Breakdown',
                total: metrics.fitnessRevenue,
                target: targets.fitnessRevenueTarget,
                slices: metrics.fitnessSlices,
                txCount: metrics.fitnessCount,
              },
            ].map((stream) => (
              <Card key={stream.title} className="p-4 sm:p-5 space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">{stream.title}</p>
                    <p className="text-2xl font-bold mt-1 tabular-nums">{Math.round(stream.total).toLocaleString()} EGP</p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-9 rounded-xl text-xs"
                    onClick={() => setBreakdownModal({ title: stream.title, slices: stream.slices })}
                  >
                    {stream.txCount} txns · Inspect List
                  </Button>
                </div>
                <GoalBar label="Stream Target Pace" current={Math.round(stream.total)} target={stream.target} unit=" EGP" />
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                  <div className="sm:col-span-5 h-36 min-w-0">
                    {stream.slices.length === 0 ? (
                      <div className="h-full rounded-xl border border-dashed flex items-center justify-center text-xs text-muted-foreground">
                        No MTD payments
                      </div>
                    ) : (
                      <LightweightDonutChart
                        slices={stream.slices}
                        txCount={stream.txCount}
                        onSliceClick={(s) => setBreakdownModal({ title: `${stream.title} — ${s.label}`, slices: [s] })}
                      />
                    )}
                  </div>
                  <div className="sm:col-span-7 space-y-1.5">
                    {stream.slices.map((s) => (
                      <button
                        key={s.key}
                        type="button"
                        onClick={() => setBreakdownModal({ title: `${stream.title} — ${s.label}`, slices: [s] })}
                        className="w-full p-2 rounded-lg bg-muted/35 hover:bg-muted flex items-center justify-between text-xs cursor-pointer"
                      >
                        <span className="flex items-center gap-2 font-medium truncate">
                          <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: s.color }} />
                          {s.label} ({s.count})
                        </span>
                        <span className="font-bold tabular-nums">{Math.round(s.amount).toLocaleString()} EGP</span>
                      </button>
                    ))}
                  </div>
                </div>
              </Card>
            ))}
          </div>

          {/* 3b. Daily Revenue & 7-Day Google Sheet Reconciliation */}
          <InzanDailyRevenueSummary payments={payments} users={users} onSelectMember={onSelectClient} />
        </div>
      ) : null}

      {/* 4, 7, 8, 9, 10: ACTIVE MEMBERS, ACQUISITIONS, RENEWALS, DAILY CHECK-INS, MONTHLY CHECK-INS (ALL CLICKABLE DRILLDOWNS) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <Card
          role="button"
          tabIndex={0}
          onClick={() =>
            setKpiDrilldown({
              title: `Active Members (${metrics.activeMembersCount})`,
              subtitle: 'Tap any member to inspect profile, packages, or attendance.',
              rows: metrics.activeMembers.slice(0, 80).map((c) => ({
                id: c.id,
                clientId: c.id,
                primary: c.name,
                secondary: `${c.packageType || 'Membership'} · Expires ${c.membershipExpiry || 'N/A'}`,
                badge: c.status,
              })),
            })
          }
          className="p-4 space-y-2 cursor-pointer hover:border-primary/50 transition-colors"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase text-muted-foreground">Active Members</span>
            <Users className="h-4 w-4 text-emerald-500" />
          </div>
          <p className="text-2xl font-bold tabular-nums">{metrics.activeMembersCount}</p>
          <GoalBar label="Capacity Goal" current={metrics.activeMembersCount} target={targets.activeMembersTarget} />
        </Card>

        <Card
          role="button"
          tabIndex={0}
          onClick={() =>
            setKpiDrilldown({
              title: `Acquisitions — ${selectedMonth} (${metrics.acquisitionsCount})`,
              subtitle: 'New members joined in the selected month.',
              rows: metrics.acquisitions.slice(0, 80).map((c) => ({
                id: c.id,
                clientId: c.id,
                primary: c.name,
                secondary: `Joined ${String(c.startDate || (c as any).createdAt || '').slice(0, 10)} · ${c.packageType || 'Membership'}`,
                badge: c.salesName || 'Sales',
              })),
            })
          }
          className="p-4 space-y-2 cursor-pointer hover:border-primary/50 transition-colors"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase text-muted-foreground">Acquisitions (MTD)</span>
            <UserPlus className="h-4 w-4 text-blue-500" />
          </div>
          <p className="text-2xl font-bold tabular-nums">{metrics.acquisitionsCount}</p>
          <p className="text-xs text-primary font-medium">Tap to inspect joins ({selectedMonth}) →</p>
        </Card>

        <Card
          role="button"
          tabIndex={0}
          onClick={() =>
            setKpiDrilldown({
              title: `Renewals — ${selectedMonth} (${metrics.renewalsCount})`,
              subtitle: 'Completed renewal transactions in the selected month.',
              rows: metrics.renewedPayments.slice(0, 80).map((p) => ({
                id: p.id,
                clientId: p.clientId,
                primary: p.client_name || p.clientName || 'Member',
                secondary: `${p.packageType || 'Renewal'} · ${String(p.date || '').slice(0, 10)}`,
                badge: `${Math.round(getEffectivePaymentCollected(p)).toLocaleString()} EGP`,
              })),
            })
          }
          className="p-4 space-y-2 cursor-pointer hover:border-primary/50 transition-colors"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase text-muted-foreground">Renewals (MTD)</span>
            <UserCheck className="h-4 w-4 text-amber-500" />
          </div>
          <p className="text-2xl font-bold tabular-nums">{metrics.renewalsCount}</p>
          <p className="text-xs text-amber-600 dark:text-amber-400 font-medium">
            {metrics.expiringSoon.length} expiring in 14d · Tap list →
          </p>
        </Card>

        <Card
          role="button"
          tabIndex={0}
          onClick={() =>
            setKpiDrilldown({
              title: `Today's Check-Ins (${metrics.dailyCheckinsCount})`,
              subtitle: `Gate & club attendance recorded on ${todayIso}.`,
              rows: metrics.dailyCheckins.slice(0, 80).map((a: any) => ({
                id: a.id,
                clientId: a.clientId,
                primary: a.clientName || a.clientId || 'Member',
                secondary: `${a.branch || 'Club'} · ${String(a.date || '').slice(11, 16) || todayIso}`,
                badge: a.method || 'Check-In',
              })),
            })
          }
          className="p-4 space-y-2 cursor-pointer hover:border-primary/50 transition-colors"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase text-muted-foreground">Daily Check-Ins</span>
            <Scan className="h-4 w-4 text-emerald-500" />
          </div>
          <p className="text-2xl font-bold tabular-nums">{metrics.dailyCheckinsCount}</p>
          <GoalBar label={`Daily Avg: ${metrics.avgDailyCheckins}`} current={metrics.dailyCheckinsCount} target={targets.dailyCheckinsTarget} />
        </Card>

        <Card
          role="button"
          tabIndex={0}
          onClick={() =>
            setKpiDrilldown({
              title: `Monthly Check-Ins (${metrics.monthlyCheckinsCount})`,
              subtitle: `Latest attendance logs across ${selectedMonth}.`,
              rows: metrics.monthlyCheckins.slice(0, 80).map((a: any) => ({
                id: a.id,
                clientId: a.clientId,
                primary: a.clientName || a.clientId || 'Member',
                secondary: `${String(a.date || '').slice(0, 16)} · ${a.branch || 'Club'}`,
                badge: a.className || 'Gym Gate',
              })),
            })
          }
          className="p-4 space-y-2 cursor-pointer hover:border-primary/50 transition-colors"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase text-muted-foreground">Monthly Check-Ins</span>
            <Activity className="h-4 w-4 text-purple-500" />
          </div>
          <p className="text-2xl font-bold tabular-nums">{metrics.monthlyCheckinsCount}</p>
          <GoalBar label="Monthly Traffic Goal" current={metrics.monthlyCheckinsCount} target={targets.monthlyCheckinsTarget} barColor="bg-primary" />
        </Card>
      </div>

      {/* 5 & 6: FITNESS MONTHLY PERFORMANCE + LEADERBOARDS (Sales / Fitness / Zones) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Card className="lg:col-span-5 p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-bold text-base flex items-center gap-2">
                <Dumbbell className="h-4 w-4 text-foreground" /> Fitness Monthly Performance
              </h3>
              <p className="text-xs text-muted-foreground">Tap Active Trainers, PT Clients, or Sessions to inspect details</p>
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            <button
              type="button"
              onClick={() =>
                setKpiDrilldown({
                  title: `Active Trainers [${metrics.activeTrainersCount}]`,
                  subtitle: 'Active coaches & fitness staff across INZAN.',
                  rows: metrics.activeTrainers.map((c) => ({
                    id: c.id,
                    primary: c.name,
                    secondary: `${(c.specialties || ['Personal Training']).join(', ')}`,
                    badge: c.coachId || 'Active',
                  })),
                })
              }
              className="p-3 rounded-xl bg-muted/35 hover:bg-muted/70 border text-left cursor-pointer transition-colors"
            >
              <p className="text-[11px] text-muted-foreground">Active Trainers</p>
              <p className="text-xl font-bold tabular-nums mt-0.5">{metrics.activeTrainersCount}</p>
            </button>
            <button
              type="button"
              onClick={() =>
                setKpiDrilldown({
                  title: `PT Clients [${metrics.ptClientCount}]`,
                  subtitle: `Members with Personal Training sessions scheduled in ${selectedMonth}.`,
                  rows: Array.from(new Set(metrics.mtdPt.map((s) => s.clientId).filter(Boolean))).map((cid) => {
                    const cl = clients.find((c) => c.id === cid);
                    return {
                      id: cid,
                      clientId: cid,
                      primary: cl?.name || cid,
                      secondary: cl?.packageType || 'Personal Training',
                      badge: 'PT Client',
                    };
                  }),
                })
              }
              className="p-3 rounded-xl bg-muted/35 hover:bg-muted/70 border text-left cursor-pointer transition-colors"
            >
              <p className="text-[11px] text-muted-foreground">PT Clients</p>
              <p className="text-xl font-bold tabular-nums mt-0.5">{metrics.ptClientCount}</p>
            </button>
            <button
              type="button"
              onClick={() =>
                setKpiDrilldown({
                  title: `PT Sessions [${metrics.ptSessionsCompleted}/${metrics.ptSessionsScheduled}]`,
                  subtitle: `Scheduled & completed sessions for ${selectedMonth}.`,
                  rows: metrics.mtdPt.slice(0, 60).map((s) => {
                    const cl = clients.find((c) => c.id === s.clientId);
                    const tr = coaches.find((c) => c.id === s.trainerId || c.userId === s.trainerId) || users.find((u) => u.id === s.trainerId);
                    return {
                      id: s.id,
                      clientId: s.clientId,
                      primary: `${cl?.name || (s as any).clientName || s.clientId} · ${tr?.name || (s as any).trainerName || s.trainerId || 'Coach'}`,
                      secondary: `${s.date || ''} ${(s as any).time || ''}`.trim(),
                      badge: s.status || 'Scheduled',
                    };
                  }),
                })
              }
              className="p-3 rounded-xl bg-muted/35 hover:bg-muted/70 border text-left cursor-pointer transition-colors"
            >
              <p className="text-[11px] text-muted-foreground">PT Sessions</p>
              <p className="text-xl font-bold tabular-nums mt-0.5">{metrics.ptSessionsCompleted} <span className="text-xs font-normal text-muted-foreground">/ {metrics.ptSessionsScheduled}</span></p>
            </button>
            <div className="p-3 rounded-xl bg-muted/35 border">
              <p className="text-[11px] text-muted-foreground">Instructors</p>
              <p className="text-xl font-bold tabular-nums mt-0.5">{users.filter((u) => u.role === 'coach' || u.role === 'fitness_manager').length}</p>
            </div>
            <div className="p-3 rounded-xl bg-muted/35 border">
              <p className="text-[11px] text-muted-foreground">MTD Attendance</p>
              <p className="text-xl font-bold tabular-nums mt-0.5">{metrics.monthlyCheckinsCount}</p>
            </div>
            <div className="p-3 rounded-xl bg-muted/35 border">
              <p className="text-[11px] text-muted-foreground">Today Check-Ins</p>
              <p className="text-xl font-bold tabular-nums mt-0.5">{metrics.dailyCheckinsCount}</p>
            </div>
          </div>
        </Card>

        <Card className="lg:col-span-7 p-4 sm:p-5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h3 className="font-bold text-base flex items-center gap-2">
              <Trophy className="h-4 w-4 text-amber-500" /> Leaderboards (Sales · Fitness · Zones)
            </h3>
            <div className="inline-flex rounded-xl p-1 bg-muted">
              {(['sales', 'fitness', 'zones'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setLeaderboardTab(tab)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize cursor-pointer ${
                    leaderboardTab === tab ? 'bg-background shadow-xs text-foreground' : 'text-muted-foreground'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            {leaderboardTab === 'sales' && (() => {
              const canSeeAllSales = canViewAllSalesRepNumbers(currentUser);
              const myNameLow = String(currentUser?.name || '').trim().toLowerCase();
              const visibleSalesRows = canSeeAllSales
                ? metrics.salesLeaderboard
                : metrics.salesLeaderboard.filter(
                    (row) => myNameLow && row.name.trim().toLowerCase() === myNameLow
                  );
              return visibleSalesRows.length === 0 ? (
                <p className="text-xs text-muted-foreground py-4 text-center">
                  {canSeeAllSales
                    ? 'No MTD sales recorded yet.'
                    : 'No personal MTD sales recorded yet. (Other reps’ numbers are visible to the Sales Manager only.)'}
                </p>
              ) : (
                <>
                  {visibleSalesRows.map((row, idx) => (
                    <div key={row.name} className="p-2.5 rounded-xl bg-muted/35 flex items-center justify-between text-xs">
                      <span className="font-semibold">
                        {canSeeAllSales ? `#${idx + 1}` : 'You'} · {row.name}{' '}
                        <span className="text-muted-foreground font-normal">({row.deals} deals)</span>
                      </span>
                      <span className="font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                        {Math.round(row.amount).toLocaleString()} EGP
                      </span>
                    </div>
                  ))}
                  {!canSeeAllSales && (
                    <p className="text-[10px] text-muted-foreground text-center pt-1">
                      Private: Only your own sales numbers are shown (full team leaderboard is Sales Manager only).
                    </p>
                  )}
                </>
              );
            })()}

            {leaderboardTab === 'fitness' &&
              (metrics.fitnessLeaderboard.length === 0 ? (
                <p className="text-xs text-muted-foreground py-4 text-center">No completed PT sessions logged for {selectedMonth}.</p>
              ) : (
                metrics.fitnessLeaderboard.map((row, idx) => (
                  <div key={row.name} className="p-2.5 rounded-xl bg-muted/35 flex items-center justify-between text-xs">
                    <span className="font-semibold">#{idx + 1} · {row.name}</span>
                    <span className="font-bold tabular-nums text-amber-600 dark:text-amber-400">{row.sessions} sessions</span>
                  </div>
                ))
              ))}

            {leaderboardTab === 'zones' &&
              (metrics.zoneLeaderboard.length === 0 ? (
                <p className="text-xs text-muted-foreground py-4 text-center">No zone traffic logged for {selectedMonth}.</p>
              ) : (
                metrics.zoneLeaderboard.map((row, idx) => (
                  <div key={row.name} className="p-2.5 rounded-xl bg-muted/35 flex items-center justify-between text-xs">
                    <span className="font-semibold">#{idx + 1} · {row.name}</span>
                    <span className="font-bold tabular-nums">{row.count} visits</span>
                  </div>
                ))
              ))}
          </div>
        </Card>
      </div>

      {/* 8b. EXPIRING RENEWALS + 11. LOCKERS + 15–16 REQUESTS & APPROVALS */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Renewals Expiring Soon */}
        <Card className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-sm">Renewals Expiring (Next 14 Days)</h3>
            <Badge variant="outline">{metrics.expiringSoon.length}</Badge>
          </div>
          <div className="space-y-2 max-h-56 overflow-y-auto">
            {metrics.expiringSoon.length === 0 ? (
              <p className="text-xs text-muted-foreground py-4 text-center">No memberships expiring in the next 14 days.</p>
            ) : (
              metrics.expiringSoon.map((m) => (
                <div key={m.id} className="p-2.5 rounded-xl bg-muted/35 flex items-center justify-between gap-2 text-xs">
                  <button type="button" onClick={() => onSelectClient(m.id)} className="text-left min-w-0 hover:underline cursor-pointer">
                    <p className="font-semibold truncate">{m.name}</p>
                    <p className="text-[11px] text-muted-foreground">Expires {m.membershipExpiry}</p>
                  </button>
                  <Button size="sm" variant="outline" className="h-8 text-xs shrink-0" onClick={() => onSelectClient(m.id)}>
                    Renew
                  </Button>
                </div>
              ))
            )}
          </div>
        </Card>

        {/* 11. Lockers [Status, Assigned, Issues] */}
        <Card className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-sm flex items-center gap-1.5">
              <KeyRound className="h-4 w-4 text-teal-500" /> Lockers [Status, Assigned, Issues]
            </h3>
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => onNavigateTab('lockers')}>
              Manage <ArrowRight className="h-3 w-3 ml-1" />
            </Button>
          </div>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="p-3 rounded-xl bg-muted/35 border">
              <p className="text-[11px] text-muted-foreground">Total</p>
              <p className="text-xl font-bold tabular-nums">{metrics.lockersTotal}</p>
            </div>
            <div className="p-3 rounded-xl bg-muted/35 border">
              <p className="text-[11px] text-muted-foreground">Assigned</p>
              <p className="text-xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">{metrics.lockersOccupied}</p>
            </div>
            <button
              type="button"
              onClick={() =>
                setKpiDrilldown({
                  title: `Lockers Under Maintenance / Issues [${metrics.lockersIssues}]`,
                  subtitle: 'Out-of-order lockers reported from floor or hardware.',
                  rows: metrics.lockersIssuesList.map((l: any) => {
                    const since = l.outOfOrderSince || l.updatedAt || '';
                    const days = since ? Math.max(0, Math.floor((Date.now() - new Date(since).getTime()) / 86400000)) : null;
                    return {
                      id: l.id,
                      primary: `Locker ${l.name || l.locker_id || l.id}`,
                      secondary: l.issueNote || (days !== null ? `Down ${days} day(s)` : 'Marked Maintenance'),
                      badge: 'Maintenance',
                    };
                  }),
                })
              }
              className="p-3 rounded-xl bg-muted/35 hover:bg-muted/70 border text-center cursor-pointer transition-colors"
            >
              <p className="text-[11px] text-muted-foreground">Issues</p>
              <p className="text-xl font-bold tabular-nums text-rose-600 dark:text-rose-400">{metrics.lockersIssues}</p>
            </button>
          </div>
          <GoalBar label="Locker Occupancy" current={metrics.lockersOccupied} target={Math.max(1, metrics.lockersTotal)} barColor="bg-primary" />
        </Card>

        {/* 15 & 16. Requests + Approvals */}
        <Card className="p-4 space-y-3">
          <h3 className="font-bold text-sm flex items-center gap-1.5">
            <Stamp className="h-4 w-4 text-amber-500" /> Requests &amp; Approvals Queue
          </h3>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => onNavigateTab('requests')}
              className="p-4 rounded-xl border bg-muted/35 hover:bg-muted text-left cursor-pointer"
            >
              <p className="text-[11px] text-muted-foreground uppercase font-semibold">Pending Requests</p>
              <p className="text-2xl font-bold mt-1 tabular-nums">{requestsCount}</p>
              <p className="text-[11px] text-primary mt-1 font-medium">Open Requests →</p>
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('pending-approvals')}
              className="p-4 rounded-xl border bg-muted/35 hover:bg-muted text-left cursor-pointer"
            >
              <p className="text-[11px] text-muted-foreground uppercase font-semibold">Pending Approvals</p>
              <p className="text-2xl font-bold mt-1 tabular-nums">{approvalsCount}</p>
              <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-1 font-medium">Review Queue →</p>
            </button>
          </div>
        </Card>
      </div>

      {/* 12, 13, 14: 3/15/60 VELOCITY · WEEKLY PLAN · TASKS · DAILY CHECKLISTS */}
      <Card className="p-4 border-border bg-card">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="space-y-1">
            <p className="inzan-eyebrow text-muted-foreground">[ EXECUTION VELOCITY ENGINE · STRATEGIC HABIT ]</p>
            <h3 className="font-bold text-sm sm:text-base flex items-center gap-2 flex-wrap">
              <Flame className="h-4 w-4 text-foreground" />
              3/Day · 15/Week · 60/Month High-Impact Deliverables
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2.5 text-[11px] font-semibold"
                onClick={() =>
                  setKpiDrilldown({
                    title: `Per-Manager Velocity Breakdown [${metrics.managerVelocityRows.length}]`,
                    subtitle: 'Target: 3 high-impact tasks daily · 15 weekly · 60 monthly.',
                    rows: metrics.managerVelocityRows.map((m) => ({
                      id: m.userId,
                      primary: `${m.name} [${m.department}]`,
                      secondary: `Today ${m.dailyDone}/3 · Week ${m.weeklyDone}/15 · Month ${m.monthlyDone}/60`,
                      badge: `${m.monthlyDone}/60 MTD`,
                    })),
                  })
                }
              >
                Inspect Per-Manager [{metrics.managerVelocityRows.length}]
              </Button>
            </h3>
            {metrics.unassignedDepartments.length > 0 && (
              <p className="text-[11px] text-amber-500 font-semibold">
                [ACTING GM OVERSIGHT · KHALED / BIZO]: {metrics.unassignedDepartments.join(', ')} (No assigned Dept Manager yet)
              </p>
            )}
          </div>
          <div className="grid grid-cols-3 gap-2.5 shrink-0">
            <div className="rounded-xl border border-border bg-muted/30 px-3 py-2 text-center min-w-[82px]">
              <p className="text-[10px] uppercase text-muted-foreground font-bold">Daily</p>
              <p className="text-lg font-black tabular-nums">{metrics.velocityDailyDone}/3</p>
            </div>
            <div className="rounded-xl border border-border bg-muted/30 px-3 py-2 text-center min-w-[82px]">
              <p className="text-[10px] uppercase text-muted-foreground font-bold">Weekly</p>
              <p className="text-lg font-black tabular-nums">{metrics.velocityWeeklyDone}/15</p>
            </div>
            <div className="rounded-xl border border-border bg-muted/30 px-3 py-2 text-center min-w-[82px]">
              <p className="text-[10px] uppercase text-muted-foreground font-bold">Monthly</p>
              <p className="text-lg font-black tabular-nums">{metrics.velocityMonthlyDone}/60</p>
            </div>
          </div>
        </div>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* 12. Weekly Plan */}
        <Card className="p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-bold text-sm">Weekly Plan</h3>
            <div className="flex items-center gap-1">
              <Button size="sm" variant="ghost" className="h-8 px-2 text-xs text-primary" onClick={() => onNavigateTab('inzan-ops')}>
                Flowchart →
              </Button>
              <Button size="sm" variant="outline" className="h-8 rounded-lg text-xs" onClick={() => setNewPlanOpen(true)}>
                <Plus className="h-3.5 w-3.5 mr-1" /> Goal
              </Button>
            </div>
          </div>
          <div className="space-y-2 max-h-56 overflow-y-auto">
            {weeklyPlans.length === 0 ? (
              <p className="text-xs text-muted-foreground py-4 text-center">No weekly plan goals added yet.</p>
            ) : (
              weeklyPlans.slice(0, 6).map((wp) => (
                <div key={wp.id} className="p-2.5 rounded-xl bg-muted/35 text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <Badge variant="outline" className="text-[10px]">{wp.department}</Badge>
                    <span className="text-[11px] text-muted-foreground">{wp.ownerName}</span>
                  </div>
                  <p className="font-semibold">{wp.title}</p>
                </div>
              ))
            )}
          </div>
        </Card>

        {/* 13. Tasks */}
        <Card className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-sm flex items-center gap-1.5">
              <CheckSquare className="h-4 w-4 text-blue-500" /> Open Tasks ({metrics.pendingTasks.length})
            </h3>
            <div className="flex gap-1.5">
              <Button size="sm" variant="outline" className="h-8 rounded-lg text-xs" onClick={() => setNewTaskOpen(true)}>
                <Plus className="h-3.5 w-3.5 mr-1" /> Task
              </Button>
              <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => onNavigateTab('tasks')}>All</Button>
            </div>
          </div>
          <div className="space-y-2 max-h-56 overflow-y-auto">
            {metrics.pendingTasks.slice(0, 6).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => updateTask(t.id, { completed: true, status: 'completed' } as any)}
                className="w-full p-2.5 rounded-xl bg-muted/35 hover:bg-muted text-left flex items-center gap-2.5 text-xs cursor-pointer"
              >
                <div className="h-5 w-5 rounded-md border border-border bg-background shrink-0 flex items-center justify-center" />
                <span className="font-medium truncate">{t.title}</span>
              </button>
            ))}
            {metrics.pendingTasks.length === 0 && (
              <p className="text-xs text-muted-foreground py-4 text-center">All caught up on tasks!</p>
            )}
          </div>
        </Card>

        {/* 14. Interactive Checklists */}
        <Card className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-sm flex items-center gap-1.5">
              <ClipboardCheck className="h-4 w-4 text-emerald-500" /> Today&rsquo;s Checklists ({todayIso})
            </h3>
            <span className="text-xs font-bold tabular-nums">{checklistCompleted}/{checklistItems.length}</span>
          </div>
          <GoalBar label="Shift Compliance" current={checklistCompleted} target={checklistItems.length} />
          <div className="space-y-1.5 max-h-48 overflow-y-auto">
            {checklistItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => handleToggleChecklistItem(item.id)}
                className="w-full p-2.5 rounded-xl border bg-background hover:bg-muted/50 text-left flex items-center gap-2.5 text-xs cursor-pointer"
              >
                <div className={`h-5 w-5 rounded-md flex items-center justify-center shrink-0 border ${item.done ? 'bg-emerald-500 border-emerald-500 text-white' : 'border-border'}`}>
                  {item.done && <CheckCircle2 className="h-3.5 w-3.5" />}
                </div>
                <span className={`flex-1 ${item.done ? 'line-through text-muted-foreground' : 'font-medium'}`}>{item.label}</span>
                <Badge variant="outline" className="text-[10px] shrink-0">{item.shift}</Badge>
              </button>
            ))}
          </div>
        </Card>
      </div>

      {/* 17. OPEN CASES [complaints, concerns, refund] & INCIDENT LOG */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-sm flex items-center gap-1.5">
              <MessageSquareWarning className="h-4 w-4 text-rose-500" />
              Open Cases [Complaints, Concerns, Refund] ({metrics.openCases.length})
            </h3>
            <div className="flex gap-1.5">
              <Button size="sm" variant="outline" className="h-8 rounded-lg text-xs" onClick={() => setNewCaseOpen(true)}>
                <Plus className="h-3.5 w-3.5 mr-1" /> Log Case
              </Button>
              <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => onNavigateTab('complaints')}>All</Button>
            </div>
          </div>
          <div className="space-y-2 max-h-52 overflow-y-auto">
            {metrics.openCases.length === 0 ? (
              <p className="text-xs text-muted-foreground py-4 text-center">Zero open complaints, concerns, or refund cases.</p>
            ) : (
              metrics.openCases.slice(0, 6).map((c) => (
                <div key={c.id} className="p-2.5 rounded-xl bg-muted/35 flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold truncate">{c.subject || c.title || c.description || 'Open Case'}</span>
                  <Badge variant="outline" className="text-[10px] uppercase shrink-0">{c.category || 'complaint'}</Badge>
                </div>
              ))
            )}
          </div>
        </Card>

        <Card className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-sm flex items-center gap-1.5">
              <ShieldAlert className="h-4 w-4 text-amber-500" />
              Incident Log ({incidents.filter((i) => i.status === 'open').length} open)
            </h3>
            <Button size="sm" variant="outline" className="h-8 rounded-lg text-xs" onClick={() => setNewIncidentOpen(true)}>
              <Plus className="h-3.5 w-3.5 mr-1" /> Log Incident
            </Button>
          </div>
          <div className="space-y-2 max-h-52 overflow-y-auto">
            {incidents.length === 0 ? (
              <p className="text-xs text-muted-foreground py-4 text-center">Zero safety or equipment incidents logged.</p>
            ) : (
              incidents.slice(0, 6).map((inc) => (
                <div key={inc.id} className="p-2.5 rounded-xl bg-muted/35 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <p className="font-semibold truncate">[{inc.zone}] {inc.title}</p>
                    <p className="text-[11px] text-muted-foreground">Reported by {inc.reportedBy}</p>
                  </div>
                  <Badge variant={inc.severity === 'critical' || inc.severity === 'high' ? 'destructive' : 'outline'} className="text-[10px] uppercase shrink-0">
                    {inc.severity}
                  </Badge>
                </div>
              ))
            )}
          </div>
        </Card>
      </div>
        </div>
      )}

      {/* KPI Drilldown Dialog */}
      <Dialog open={!!kpiDrilldown} onOpenChange={(v) => !v && setKpiDrilldown(null)}>
        <DialogContent className="max-w-xl max-h-[82vh] overflow-y-auto rounded-2xl">
          <DialogHeader>
            <DialogTitle>{kpiDrilldown?.title}</DialogTitle>
            <DialogDescription>{kpiDrilldown?.subtitle}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            {kpiDrilldown?.rows.length === 0 ? (
              <p className="text-xs text-muted-foreground py-6 text-center">No matching records for this period.</p>
            ) : (
              kpiDrilldown?.rows.map((r, i) => (
                <div
                  key={r.id || i}
                  onClick={() => {
                    if (r.clientId) {
                      setKpiDrilldown(null);
                      onSelectClient(r.clientId);
                    }
                  }}
                  className={`p-2.5 rounded-xl border bg-muted/25 flex items-center justify-between gap-2 text-xs ${
                    r.clientId ? 'cursor-pointer hover:bg-muted/60' : ''
                  }`}
                >
                  <div className="min-w-0">
                    <p className="font-bold truncate">{r.primary}</p>
                    <p className="text-[11px] text-muted-foreground truncate">{r.secondary}</p>
                  </div>
                  {r.badge && <Badge variant="outline" className="text-[10px] shrink-0">{r.badge}</Badge>}
                </div>
              ))
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Expandable Breakdown Modal */}
      <Dialog open={!!breakdownModal} onOpenChange={(v) => !v && setBreakdownModal(null)}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto rounded-2xl">
          <DialogHeader>
            <DialogTitle>{breakdownModal?.title}</DialogTitle>
            <DialogDescription>Detailed transaction breakdown for {selectedMonth}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {breakdownModal?.slices.map((s) => (
              <div key={s.key} className="space-y-2">
                <div className="flex items-center justify-between font-bold text-sm border-b pb-1">
                  <span>{s.label} ({s.count})</span>
                  <span>{Math.round(s.amount).toLocaleString()} EGP</span>
                </div>
                <div className="space-y-1.5 max-h-60 overflow-y-auto">
                  {s.items.slice(0, 25).map((p) => (
                    <div key={p.id} className="p-2 rounded-lg bg-muted/40 flex items-center justify-between text-xs">
                      <span className="truncate pr-2">{p.client_name || p.clientId} — {p.packageType}</span>
                      <span className="font-bold shrink-0">{Math.round(getEffectivePaymentCollected(p)).toLocaleString()} EGP</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      {/* Targets Editor Dialog */}
      <Dialog open={targetsModalOpen} onOpenChange={setTargetsModalOpen}>
        <DialogContent className="max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle>Edit Monthly Targets</DialogTitle>
            <DialogDescription>Sets Goal Gradient baselines on the Master Dashboard.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2 text-xs">
            <div className="space-y-1"><Label>Total Revenue Target (EGP)</Label><Input type="number" value={targetDraft.totalRevenueTarget} onChange={(e) => setTargetDraft({ ...targetDraft, totalRevenueTarget: Number(e.target.value) || 0 })} /></div>
            <div className="space-y-1"><Label>Sales Revenue Target (EGP)</Label><Input type="number" value={targetDraft.salesRevenueTarget} onChange={(e) => setTargetDraft({ ...targetDraft, salesRevenueTarget: Number(e.target.value) || 0 })} /></div>
            <div className="space-y-1"><Label>Fitness Revenue Target (EGP)</Label><Input type="number" value={targetDraft.fitnessRevenueTarget} onChange={(e) => setTargetDraft({ ...targetDraft, fitnessRevenueTarget: Number(e.target.value) || 0 })} /></div>
            <div className="space-y-1"><Label>Active Members Target</Label><Input type="number" value={targetDraft.activeMembersTarget} onChange={(e) => setTargetDraft({ ...targetDraft, activeMembersTarget: Number(e.target.value) || 0 })} /></div>
            <div className="space-y-1"><Label>Daily Check-Ins Target</Label><Input type="number" value={targetDraft.dailyCheckinsTarget} onChange={(e) => setTargetDraft({ ...targetDraft, dailyCheckinsTarget: Number(e.target.value) || 0 })} /></div>
            <div className="space-y-1"><Label>Monthly Check-Ins Target</Label><Input type="number" value={targetDraft.monthlyCheckinsTarget} onChange={(e) => setTargetDraft({ ...targetDraft, monthlyCheckinsTarget: Number(e.target.value) || 0 })} /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTargetsModalOpen(false)}>Cancel</Button>
            <Button onClick={handleSaveTargets}>Save Targets</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Quick Task Dialog with Zero-Training Eisenhower Switches */}
      <Dialog open={newTaskOpen} onOpenChange={setNewTaskOpen}>
        <DialogContent className="max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle>New Guided Task [Eisenhower]</DialogTitle>
            <DialogDescription className="text-xs">
              Answer Urgent &amp; Important — the system auto-prioritizes into Q1..Q4 and feeds your 3/Day score.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <Input
              value={newTaskTitle}
              onChange={(e) => setNewTaskTitle(e.target.value)}
              placeholder="e.g. Call expiring VIP member"
            />
            <div className="grid grid-cols-2 gap-2">
              <div className="flex items-center justify-between rounded-xl border p-2.5 bg-muted/20">
                <div>
                  <p className="text-xs font-bold">Urgent?</p>
                  <p className="text-[10px] text-muted-foreground">Time-sensitive today</p>
                </div>
                <Switch checked={newTaskUrgent} onCheckedChange={setNewTaskUrgent} />
              </div>
              <div className="flex items-center justify-between rounded-xl border p-2.5 bg-muted/20">
                <div>
                  <p className="text-xs font-bold">Important?</p>
                  <p className="text-[10px] text-muted-foreground">Drives 1.5x growth</p>
                </div>
                <Switch checked={newTaskImportant} onCheckedChange={setNewTaskImportant} />
              </div>
            </div>
            <div className="flex items-center justify-between rounded-xl border p-2.5 bg-amber-500/10 border-amber-500/30">
              <div>
                <p className="text-xs font-bold">Pin to Today&rsquo;s Top 3 High-Impact</p>
                <p className="text-[10px] text-muted-foreground">Auto-quadrant: {newTaskUrgent && newTaskImportant ? 'Q1 Do Now' : !newTaskUrgent && newTaskImportant ? 'Q2 Schedule' : newTaskUrgent ? 'Q3 Delegate' : 'Q4 Eliminate'}</p>
              </div>
              <Switch checked={newTaskTop3} onCheckedChange={setNewTaskTop3} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-semibold">Assign / Delegate To</Label>
              <Select value={newTaskAssignee || currentUser?.id || ''} onValueChange={setNewTaskAssignee}>
                <SelectTrigger className="h-9 text-xs"><SelectValue placeholder="Me (Self)" /></SelectTrigger>
                <SelectContent>
                  {users
                    .filter((u) => u.role !== 'client' && u.status !== 'nonworking')
                    .map((u) => (
                      <SelectItem key={u.id} value={u.id}>{u.name} {u.department ? `[${u.department}]` : ''}</SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter><Button onClick={handleCreateQuickTask}>Save Task</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Weekly Plan Goal Dialog */}
      <Dialog open={newPlanOpen} onOpenChange={setNewPlanOpen}>
        <DialogContent className="max-w-sm rounded-2xl">
          <DialogHeader><DialogTitle>Add Weekly Plan Goal</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <Select value={newPlanDept} onValueChange={setNewPlanDept}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{INZAN_DEPARTMENTS.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}</SelectContent>
            </Select>
            <Input value={newPlanTitle} onChange={(e) => setNewPlanTitle(e.target.value)} placeholder="Weekly goal title..." />
          </div>
          <DialogFooter><Button onClick={handleAddWeeklyPlan}>Add Goal</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Incident Log Dialog */}
      <Dialog open={newIncidentOpen} onOpenChange={setNewIncidentOpen}>
        <DialogContent className="max-w-sm rounded-2xl">
          <DialogHeader><DialogTitle>Log Facility / Safety Incident</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <Input value={newIncidentZone} onChange={(e) => setNewIncidentZone(e.target.value)} placeholder="Zone (e.g. Turf, Locker Room)" />
            <Select value={newIncidentSeverity} onValueChange={(v: any) => setNewIncidentSeverity(v)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="low">Low</SelectItem>
                <SelectItem value="medium">Medium</SelectItem>
                <SelectItem value="high">High</SelectItem>
                <SelectItem value="critical">Critical</SelectItem>
              </SelectContent>
            </Select>
            <Input value={newIncidentTitle} onChange={(e) => setNewIncidentTitle(e.target.value)} placeholder="What happened?" />
          </div>
          <DialogFooter><Button onClick={handleLogIncident}>Submit Incident</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Open Case Dialog */}
      <Dialog open={newCaseOpen} onOpenChange={setNewCaseOpen}>
        <DialogContent className="max-w-sm rounded-2xl">
          <DialogHeader><DialogTitle>Log Open Case</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <Select value={newCaseKind} onValueChange={(v: any) => setNewCaseKind(v)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="complaint">Complaint</SelectItem>
                <SelectItem value="concern">Concern</SelectItem>
                <SelectItem value="refund">Refund Request</SelectItem>
              </SelectContent>
            </Select>
            <Input value={newCaseSubject} onChange={(e) => setNewCaseSubject(e.target.value)} placeholder="Member name & summary..." />
          </div>
          <DialogFooter><Button onClick={handleLogOpenCase}>Log Case</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <SimpleSaleWizardModal
        open={saleWizardOpen}
        onOpenChange={setSaleWizardOpen}
        onSuccess={onSelectClient}
      />
    </div>
  );
}

export default React.memo(InzanMasterDashboardView);
