import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Award,
  CalendarRange,
  CheckCircle2,
  ClipboardCheck,
  DollarSign,
  Dumbbell,
  ExternalLink,
  FileText,
  Flame,
  GitBranch,
  Lock,
  MessageSquareWarning,
  Radio,
  RefreshCw,
  Search,
  Settings2,
  ShieldAlert,
  Stamp,
  TrendingDown,
  TrendingUp,
  Trophy,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { QUADRANT_META } from '@shared/eisenhower';
import type { LiveActivityItem, PresenceRecord } from '@shared/presence';
import type {
  DashboardSummary,
  DrilldownKind,
  MasterDashboardPayload,
  MonthlyTargets,
  RevenueBreakdownSlice,
} from '@shared/types';
import { type NavSection, useAuth } from '../context/AuthContext';
import type { OpsDeskTab } from '../components/OpsSpotlightModal';
import { ExecutiveBriefModal } from '../components/ExecutiveBriefModal';
import { MasterDrilldownDrawer } from '../components/MasterDrilldownDrawer';
import { api } from '../lib/api';
import {
  Button,
  Card,
  DepartmentBadge,
  ExpandablePanel,
  GoalGradientBar,
  Input,
  InzanSignatureDashes,
  Modal,
  QuadrantBadge,
  SectionEyebrow,
  SlaBadge,
  TierBadge,
  cn,
} from '../components/ui';

type DashboardLens = 'all' | 'sales' | 'fitness' | 'operations';

function formatEgp(amount: number): string {
  return `${Math.round(amount).toLocaleString()} EGP`;
}

function getRecentMonthOptions(currentMonth: string): Array<{ key: string; label: string }> {
  const [y, m] = currentMonth.split('-').map((v) => parseInt(v, 10));
  const baseYear = Number.isFinite(y) ? y : 2026;
  const baseMonth = Number.isFinite(m) ? m : 1;
  const out: Array<{ key: string; label: string }> = [];
  for (let i = 0; i < 6; i++) {
    const dt = new Date(Date.UTC(baseYear, baseMonth - 1 - i, 1));
    const key = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
    const label = dt.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
    out.push({ key, label });
  }
  return out;
}

function RevenueStreamCard({
  title,
  eyebrow,
  totalAmount,
  txCount,
  targetAmount,
  pacePct,
  slices,
  onSelectSlice,
}: {
  title: string;
  eyebrow: string;
  totalAmount: number;
  txCount: number;
  targetAmount: number;
  pacePct: number;
  slices: RevenueBreakdownSlice[];
  onSelectSlice: (sliceKey: string) => void;
}) {
  return (
    <Card className="p-4 sm:p-5 flex flex-col justify-between gap-4">
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <SectionEyebrow accent="gold">{eyebrow}</SectionEyebrow>
            <h3 className="text-sm font-semibold mt-1">{title}</h3>
          </div>
          <button
            type="button"
            onClick={() => onSelectSlice('')}
            className="text-[11px] font-medium px-2 py-0.5 rounded-md border border-[var(--border)] bg-[var(--secondary)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer"
          >
            {txCount} txns · Inspect
          </button>
        </div>

        <div>
          <p className="text-2xl font-bold tracking-tight tabular-nums">{formatEgp(totalAmount)}</p>
          <div className="mt-2">
            <GoalGradientBar
              label="MTD Revenue Goal"
              current={Math.round(totalAmount)}
              target={targetAmount}
              pacePct={pacePct}
              unit=" EGP"
              accent="gold"
              compact
            />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center pt-1">
        <div className="sm:col-span-5 h-36 min-w-0">
          {slices.length === 0 ? (
            <div className="h-full rounded-xl border border-dashed border-[var(--border)] flex items-center justify-center text-[11px] text-[var(--muted-foreground)]">
              No MTD txns
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={slices}
                  dataKey="amount"
                  nameKey="label"
                  innerRadius={32}
                  outerRadius={54}
                  paddingAngle={2}
                  stroke="none"
                  className="cursor-pointer"
                  onClick={(entry) => {
                    const k = (entry as { key?: string })?.key;
                    if (k) onSelectSlice(k);
                  }}
                >
                  {slices.map((s) => (
                    <Cell key={s.key} fill={s.color} />
                  ))}
                </Pie>
                <Tooltip
                  formatter={(value: unknown) => formatEgp(Number(value ?? 0))}
                  contentStyle={{
                    backgroundColor: '#101014',
                    borderColor: '#24242c',
                    borderRadius: '8px',
                    fontSize: '11px',
                    color: '#f4f4f5',
                  }}
                />
              </PieChart>
            </ResponsiveContainer>
          )}
        </div>

        <div className="sm:col-span-7 space-y-1 min-w-0">
          {slices.slice(0, 5).map((s) => (
            <button
              key={s.key}
              type="button"
              onClick={() => onSelectSlice(s.key)}
              className="w-full flex items-center justify-between gap-2 text-xs px-2 py-1 rounded-lg hover:bg-[var(--secondary)]/70 transition text-left cursor-pointer"
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: s.color }}
                />
                <span className="truncate font-medium">{s.label}</span>
              </div>
              <div className="text-right shrink-0 tabular-nums">
                <span className="font-semibold">{Math.round(s.amount).toLocaleString()}</span>
                <span className="text-[11px] text-[var(--muted-foreground)] ml-1">({s.pct}%)</span>
              </div>
            </button>
          ))}
        </div>
      </div>
    </Card>
  );
}

export function ExecutiveDashboard({
  onNavigate,
  onNavigateOpsDesk,
  onOpenSpotlight,
}: {
  onNavigate: (section: NavSection) => void;
  onNavigateOpsDesk?: (tab: OpsDeskTab) => void;
  onOpenSpotlight?: () => void;
}) {
  const { user, refreshSession } = useAuth();
  const [selectedMonth, setSelectedMonth] = useState<string>('');
  const [master, setMaster] = useState<MasterDashboardPayload | null>(null);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [runningScan, setRunningScan] = useState(false);
  const [runningRenewalSweep, setRunningRenewalSweep] = useState(false);
  const [activeStaff, setActiveStaff] = useState<PresenceRecord[]>([]);
  const [liveFeed, setLiveFeed] = useState<LiveActivityItem[]>([]);
  const [leaderboardTab, setLeaderboardTab] = useState<'sales' | 'fitness' | 'zones'>('sales');
  const [trendMode, setTrendMode] = useState<'revenue' | 'velocity'>('revenue');

  // Role-Tailored Smart Default Lens
  const defaultLens: DashboardLens = useMemo(() => {
    if (!user || user.roleLevel === 'executive') return 'all';
    if (user.department === 'Sales') return 'sales';
    if (user.department === 'Fitness') return 'fitness';
    if (user.department === 'Operations' || user.department === 'Experience') return 'operations';
    return 'all';
  }, [user]);
  const [lens, setLens] = useState<DashboardLens>(defaultLens);
  useEffect(() => {
    setLens(defaultLens);
    if (defaultLens === 'fitness') setLeaderboardTab('fitness');
    else if (defaultLens === 'sales') setLeaderboardTab('sales');
  }, [defaultLens]);

  // Drilldown, Brief & Targets Modals
  const [drilldown, setDrilldown] = useState<{ kind: DrilldownKind; key?: string } | null>(null);
  const [briefOpen, setBriefOpen] = useState(false);
  const [targetsOpen, setTargetsOpen] = useState(false);
  const [targetForm, setTargetForm] = useState<Partial<MonthlyTargets>>({});
  const [savingTargets, setSavingTargets] = useState(false);

  const canEditTargets = user
    ? user.roleLevel === 'executive' || user.roleLevel === 'manager'
    : false;

  const load = useCallback(async (monthOverride?: string, forceRefresh = false) => {
    if (forceRefresh) setRefreshing(true);
    else setLoading(true);
    try {
      const targetMonth = monthOverride ?? selectedMonth;
      const [masterData, dashData, live] = await Promise.all([
        api.getMasterDashboard(targetMonth || undefined, forceRefresh),
        api.getDashboard(),
        api.getLivePresence().catch(() => ({ activeStaff: [], recentActivity: [], serverTime: '' })),
      ]);
      setMaster(masterData);
      if (!selectedMonth) {
        setSelectedMonth(masterData.monthKey);
      }
      setTargetForm(masterData.targets);
      setSummary(dashData);
      setActiveStaff(live.activeStaff || []);
      setLiveFeed(live.recentActivity || []);
      if (forceRefresh) toast.success('Master Dashboard refreshed directly from CRM');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed loading Master Dashboard');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [selectedMonth]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void api
      .sendPresenceHeartbeat({
        activeView: 'master_dashboard',
        entityTitle: 'INZAN Master Dashboard',
        logOpen: true,
      })
      .catch(() => {});

    const timer = window.setInterval(() => {
      void api
        .sendPresenceHeartbeat({
          activeView: 'master_dashboard',
          entityTitle: 'INZAN Master Dashboard',
        })
        .catch(() => {});
      void api
        .getLivePresence()
        .then((live) => {
          setActiveStaff(live.activeStaff || []);
          setLiveFeed(live.recentActivity || []);
        })
        .catch(() => {});
    }, 25_000);

    return () => window.clearInterval(timer);
  }, []);

  const monthOptions = useMemo(() => {
    const base = master?.monthKey || selectedMonth || '2026-12';
    return getRecentMonthOptions(base);
  }, [master?.monthKey, selectedMonth]);

  const handleAcceptDelegation = async (taskId: string, response: 'accepted' | 'clarification_needed') => {
    try {
      await api.respondDelegation(taskId, { response });
      toast.success(response === 'accepted' ? 'Delegation accepted' : 'Clarification requested');
      await Promise.all([load(undefined, true), refreshSession()]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Action failed');
    }
  };

  const handleRunEscalationScan = async () => {
    setRunningScan(true);
    try {
      const res = await api.runEscalationsNow();
      toast.success(
        `Escalation scan complete: ${res.taskEscalations} task(s), ${res.approvalEscalations} approval(s) escalated`
      );
      await Promise.all([load(undefined, true), refreshSession()]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not run escalation scan');
    } finally {
      setRunningScan(false);
    }
  };

  const handleRunRenewalSweep = async () => {
    setRunningRenewalSweep(true);
    try {
      const { sweep } = await api.runRenewalSweep();
      toast.success(
        sweep.tasksCreated > 0
          ? `Assigned ${sweep.tasksCreated} renewal follow-up task(s) (${sweep.candidatesFound} expiring within 30d)`
          : `Renewal queue clean (${sweep.candidatesFound} expiring, ${sweep.skippedExisting} already tracked)`
      );
      await Promise.all([load(undefined, true), refreshSession()]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Renewal sweep failed');
    } finally {
      setRunningRenewalSweep(false);
    }
  };

  const handleSaveTargets = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingTargets(true);
    try {
      const res = await api.updateMonthlyTargets({
        ...targetForm,
        monthKey: master?.monthKey || selectedMonth,
      });
      setMaster((prev) => (prev ? { ...prev, targets: res.targets } : prev));
      toast.success('Monthly KPI targets updated');
      setTargetsOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save targets');
    } finally {
      setSavingTargets(false);
    }
  };

  if (loading || !summary || !master) {
    return (
      <div className="space-y-4">
        <div className="h-1.5 w-full rounded-full bg-[var(--secondary)] overflow-hidden">
          <div className="h-full w-1/2 bg-[var(--inzan-gold)] animate-pulse" />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <Card key={i} className="p-5 h-32 animate-pulse bg-[var(--secondary)]/30">
              <div />
            </Card>
          ))}
        </div>
      </div>
    );
  }

  const { financials, memberships, fitnessPerformance, leaderboards, checkIns, lockers, workflows, loyalty, billingIntegrity, retentionRadar, targets, historicalTrends } = master;
  const { kpis, productivityBalance, departmentHealth } = summary;
  const salesSharePct =
    financials.totalMtdRevenue > 0
      ? Math.round((financials.salesMtdRevenue / financials.totalMtdRevenue) * 100)
      : 50;
  const fitnessSharePct = 100 - salesSharePct;

  const chartData = [
    { name: 'Q1', fullName: 'Q1 Do First', count: productivityBalance.Q1, pct: productivityBalance.q1Pct, color: QUADRANT_META.Q1.dotColor },
    { name: 'Q2', fullName: 'Q2 Schedule', count: productivityBalance.Q2, pct: productivityBalance.q2Pct, color: QUADRANT_META.Q2.dotColor },
    { name: 'Q3', fullName: 'Q3 Delegate', count: productivityBalance.Q3, pct: productivityBalance.q3Pct, color: QUADRANT_META.Q3.dotColor },
    { name: 'Q4', fullName: 'Q4 Backlog', count: productivityBalance.Q4, pct: productivityBalance.q4Pct, color: QUADRANT_META.Q4.dotColor },
  ];

  const healthColors = {
    strategic_execution: 'border-emerald-500/35 bg-emerald-500/8 text-emerald-600 dark:text-emerald-300',
    balanced: 'border-blue-500/35 bg-blue-500/8 text-blue-600 dark:text-blue-300',
    firefighting_alert: 'border-red-500/35 bg-red-500/8 text-red-600 dark:text-red-300',
    empty: 'border-[var(--border)] bg-[var(--secondary)] text-[var(--muted-foreground)]',
  };

  const jumpOpsDesk = (tab: OpsDeskTab) => {
    if (onNavigateOpsDesk) onNavigateOpsDesk(tab);
    else onNavigate('ops_desk');
  };

  const showFinancialBand = lens === 'all' || lens === 'sales' || lens === 'fitness';
  const showFitnessBand = lens === 'all' || lens === 'fitness' || lens === 'sales';
  const showOpsBand = lens === 'all' || lens === 'operations';

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 pb-3 border-b border-[var(--border)]">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <SectionEyebrow accent="gold">INZAN Master Dashboard</SectionEyebrow>
            <InzanSignatureDashes />
            <span
              className={cn(
                'text-[10px] font-semibold px-2 py-0.5 rounded-md border',
                master.crmConnected
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-500'
                  : 'border-amber-500/30 bg-amber-500/10 text-amber-500'
              )}
            >
              {master.crmConnected ? (master.fromCache ? 'CRM Cached (<2m)' : 'CRM Live D1') : 'CRM Preview'}
            </span>
          </div>
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight mt-1">
            I | A G8 Operations & Revenue Command
          </h2>
          <p className="text-xs text-[var(--muted-foreground)] mt-0.5">
            Cairo date: {master.todayIso} · Month pace benchmark: {master.monthElapsedPct}% elapsed · Click any KPI or slice to drill down
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Role-Tailored Smart Default Lens */}
          <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--card)] p-0.5">
            {([
              { id: 'all', label: 'All' },
              { id: 'sales', label: 'Sales' },
              { id: 'fitness', label: 'Fitness' },
              { id: 'operations', label: 'Ops' },
            ] as const).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setLens(item.id)}
                className={cn(
                  'px-2.5 py-1 rounded-md text-xs font-medium transition cursor-pointer',
                  lens === item.id
                    ? 'bg-[var(--primary)] text-[var(--primary-foreground)]'
                    : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                )}
              >
                {item.label}
              </button>
            ))}
          </div>

          <select
            aria-label="Select dashboard month"
            value={selectedMonth || master.monthKey}
            onChange={(e) => {
              setSelectedMonth(e.target.value);
              void load(e.target.value);
            }}
            className="h-9 px-3 rounded-lg border border-[var(--border)] bg-[var(--card)] text-xs font-medium"
          >
            {monthOptions.map((m) => (
              <option key={m.key} value={m.key}>
                {m.label}
              </option>
            ))}
          </select>

          <Button
            variant="outline"
            size="sm"
            onClick={() => void load(selectedMonth, true)}
            disabled={refreshing}
          >
            <RefreshCw className={cn('w-3.5 h-3.5', refreshing && 'animate-spin')} />
            {refreshing ? 'Syncing...' : 'Refresh'}
          </Button>

          <Button variant="outline" size="sm" onClick={() => setBriefOpen(true)}>
            <FileText className="w-3.5 h-3.5 text-[var(--inzan-gold)]" />
            Morning Brief
          </Button>

          {onOpenSpotlight && (
            <Button variant="outline" size="sm" onClick={onOpenSpotlight}>
              <Search className="w-3.5 h-3.5 text-[var(--inzan-gold)]" />
              Search
            </Button>
          )}

          {canEditTargets && (
            <Button variant="outline" size="sm" onClick={() => setTargetsOpen(true)}>
              <Settings2 className="w-3.5 h-3.5" /> Targets
            </Button>
          )}

          <Button
            variant="outline"
            size="sm"
            onClick={() => void handleRunEscalationScan()}
            disabled={runningScan}
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            {runningScan ? 'Scanning...' : 'Escalation Scan'}
          </Button>
        </div>
      </div>

      {/* BAND 1: TOTAL MTD REVENUE + SALES & FITNESS BREAKDOWNS */}
      {showFinancialBand && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <Card className="xl:col-span-4 p-5 flex flex-col justify-between gap-4 bg-gradient-to-b from-[var(--card)] to-[var(--secondary)]/30">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <SectionEyebrow accent="gold">Total MTD Revenue</SectionEyebrow>
                <span
                  className={cn(
                    'inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-md border',
                    financials.momDeltaPct >= 0
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-500'
                      : 'border-rose-500/30 bg-rose-500/10 text-rose-500'
                  )}
                >
                  {financials.momDeltaPct >= 0 ? (
                    <TrendingUp className="w-3 h-3" />
                  ) : (
                    <TrendingDown className="w-3 h-3" />
                  )}
                  {financials.momDeltaPct >= 0 ? '+' : ''}
                  {financials.momDeltaPct}% MoM
                </span>
              </div>

              <div>
                <p className="text-3xl sm:text-4xl font-bold tracking-tight tabular-nums">
                  {formatEgp(financials.totalMtdRevenue)}
                </p>
                <p className="text-xs text-[var(--muted-foreground)] mt-1">
                  Previous month: {formatEgp(financials.previousMonthRevenue)} · Total txns:{' '}
                  {financials.salesMtdCount + financials.fitnessMtdCount}
                </p>
              </div>

              <GoalGradientBar
                label="Monthly Revenue Target"
                current={Math.round(financials.totalMtdRevenue)}
                target={targets.totalRevenueTarget}
                pacePct={master.monthElapsedPct}
                unit=" EGP"
                accent="gold"
              />
            </div>

            <div className="space-y-2 pt-3 border-t border-[var(--border)]">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[var(--muted-foreground)]">Sales vs Fitness Mix</span>
                <span className="font-semibold tabular-nums">
                  {salesSharePct}% Sales · {fitnessSharePct}% Fitness
                </span>
              </div>
              <div className="h-2.5 w-full rounded-full overflow-hidden flex bg-[var(--secondary)]">
                <div className="h-full bg-[#d4a95b]" style={{ width: `${salesSharePct}%` }} />
                <div className="h-full bg-[#38bdf8]" style={{ width: `${fitnessSharePct}%` }} />
              </div>
              <div className="grid grid-cols-2 gap-2 pt-1 text-xs">
                <button
                  type="button"
                  onClick={() => setDrilldown({ kind: 'sales_slice', key: '' })}
                  className="p-2.5 rounded-lg border border-[var(--border)] bg-[var(--background)]/60 hover:border-[var(--inzan-gold)]/50 text-left cursor-pointer transition"
                >
                  <p className="text-[10px] uppercase tracking-wider text-[var(--muted-foreground)]">
                    Sales Stream →
                  </p>
                  <p className="font-bold tabular-nums mt-0.5">
                    {formatEgp(financials.salesMtdRevenue)}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => setDrilldown({ kind: 'fitness_slice', key: '' })}
                  className="p-2.5 rounded-lg border border-[var(--border)] bg-[var(--background)]/60 hover:border-[#38bdf8]/50 text-left cursor-pointer transition"
                >
                  <p className="text-[10px] uppercase tracking-wider text-[var(--muted-foreground)]">
                    Fitness Stream →
                  </p>
                  <p className="font-bold tabular-nums mt-0.5">
                    {formatEgp(financials.fitnessMtdRevenue)}
                  </p>
                </button>
              </div>
            </div>
          </Card>

          <div className="xl:col-span-4 min-w-0">
            <RevenueStreamCard
              title="Sales MTD Breakdown"
              eyebrow="Sales Stream"
              totalAmount={financials.salesMtdRevenue}
              txCount={financials.salesMtdCount}
              targetAmount={targets.salesRevenueTarget}
              pacePct={master.monthElapsedPct}
              slices={financials.salesBreakdown}
              onSelectSlice={(key) => setDrilldown({ kind: 'sales_slice', key })}
            />
          </div>

          <div className="xl:col-span-4 min-w-0">
            <RevenueStreamCard
              title="Fitness MTD Breakdown"
              eyebrow="Fitness Stream"
              totalAmount={financials.fitnessMtdRevenue}
              txCount={financials.fitnessMtdCount}
              targetAmount={targets.fitnessRevenueTarget}
              pacePct={master.monthElapsedPct}
              slices={financials.fitnessBreakdown}
              onSelectSlice={(key) => setDrilldown({ kind: 'fitness_slice', key })}
            />
          </div>
        </div>
      )}

      {/* BAND 1B: BILLING & DISCOUNT INTEGRITY RADAR */}
      {(lens === 'all' || lens === 'sales') && (
        <Card
          className={cn(
            'p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3',
            billingIntegrity.totalFlagged > 0
              ? 'border-amber-500/40 bg-amber-500/5'
              : 'border-emerald-500/30 bg-emerald-500/5'
          )}
        >
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div
              className={cn(
                'w-9 h-9 rounded-xl flex items-center justify-center shrink-0',
                billingIntegrity.totalFlagged > 0
                  ? 'bg-amber-500/15 text-amber-500'
                  : 'bg-emerald-500/15 text-emerald-500'
              )}
            >
              {billingIntegrity.totalFlagged > 0 ? (
                <ShieldAlert className="w-5 h-5" />
              ) : (
                <CheckCircle2 className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <SectionEyebrow accent="gold">Billing &amp; Discount Integrity</SectionEyebrow>
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-[var(--secondary)]">
                  {billingIntegrity.totalFlagged} flagged
                </span>
                {billingIntegrity.totalAtRiskEgp > 0 && (
                  <span className="text-[11px] font-semibold text-amber-500 tabular-nums">
                    {formatEgp(billingIntegrity.totalAtRiskEgp)} at risk
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--muted-foreground)] mt-1">
                <span>Discounts ({billingIntegrity.highDiscountCount})</span>
                <span>·</span>
                <span>Upgrade Pricing ({billingIntegrity.upgradeFullChargeCount})</span>
                <span>·</span>
                <span>Unapproved Refunds ({billingIntegrity.unapprovedRefundCount})</span>
              </div>
            </div>
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={() => setDrilldown({ kind: 'billing_anomalies' })}
            className="shrink-0"
          >
            Review Anomalies <ArrowRight className="w-3.5 h-3.5" />
          </Button>
        </Card>
      )}

      {/* BAND 1C: 6-MONTH EXECUTIVE TREND CHART */}
      {lens === 'all' && historicalTrends.length > 0 && (
        <Card className="p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <SectionEyebrow accent="gold">6-Month Trajectory</SectionEyebrow>
              <h3 className="text-sm font-semibold mt-1">
                Multi-Month Revenue & Club Growth Velocity
              </h3>
            </div>
            <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--secondary)] p-0.5">
              <button
                type="button"
                onClick={() => setTrendMode('revenue')}
                className={cn(
                  'px-3 py-1 rounded-md text-xs font-medium cursor-pointer transition',
                  trendMode === 'revenue'
                    ? 'bg-[var(--card)] text-[var(--foreground)] shadow-xs'
                    : 'text-[var(--muted-foreground)]'
                )}
              >
                Revenue (Sales vs Fitness)
              </button>
              <button
                type="button"
                onClick={() => setTrendMode('velocity')}
                className={cn(
                  'px-3 py-1 rounded-md text-xs font-medium cursor-pointer transition',
                  trendMode === 'velocity'
                    ? 'bg-[var(--card)] text-[var(--foreground)] shadow-xs'
                    : 'text-[var(--muted-foreground)]'
                )}
              >
                Check-ins & Growth
              </button>
            </div>
          </div>

          <div className="h-52 w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              {trendMode === 'revenue' ? (
                <AreaChart data={historicalTrends} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#9ca3af' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#9ca3af' }} />
                  <Tooltip
                    formatter={(val: unknown) => formatEgp(Number(val ?? 0))}
                    contentStyle={{
                      backgroundColor: '#101014',
                      borderColor: '#24242c',
                      borderRadius: '8px',
                      fontSize: '12px',
                      color: '#f4f4f5',
                    }}
                  />
                  <Area type="monotone" dataKey="salesRevenue" name="Sales Revenue" stroke="#d4a95b" fill="#d4a95b" fillOpacity={0.22} />
                  <Area type="monotone" dataKey="fitnessRevenue" name="Fitness Revenue" stroke="#38bdf8" fill="#38bdf8" fillOpacity={0.18} />
                </AreaChart>
              ) : (
                <AreaChart data={historicalTrends} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#9ca3af' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#9ca3af' }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#101014',
                      borderColor: '#24242c',
                      borderRadius: '8px',
                      fontSize: '12px',
                      color: '#f4f4f5',
                    }}
                  />
                  <Area type="monotone" dataKey="checkIns" name="Monthly Check-ins" stroke="#a78bfa" fill="#a78bfa" fillOpacity={0.2} />
                  <Area type="monotone" dataKey="acquisitions" name="Acquisitions" stroke="#34d399" fill="#34d399" fillOpacity={0.18} />
                  <Area type="monotone" dataKey="renewals" name="Renewals" stroke="#60a5fa" fill="#60a5fa" fillOpacity={0.18} />
                </AreaChart>
              )}
            </ResponsiveContainer>
          </div>
        </Card>
      )}

      {/* BAND 2: ACTIVE MEMBERS, ACQUISITIONS, RENEWALS, MONTHLY & DAILY CHECK-INS */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3.5">
        <Card className="p-4 space-y-2.5">
          <div className="flex items-center justify-between text-xs text-[var(--muted-foreground)]">
            <span>Active Members</span>
            <Users className="w-4 h-4 text-[var(--inzan-gold)]" />
          </div>
          <p className="text-2xl font-bold tabular-nums">{memberships.activeMembers.toLocaleString()}</p>
          <GoalGradientBar
            label="Member Goal"
            current={memberships.activeMembers}
            target={targets.activeMembersTarget}
            accent="gold"
            compact
          />
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--muted-foreground)] pt-1">
            <span>{memberships.frozenMembers} frozen</span>
            <span>·</span>
            <button
              type="button"
              onClick={() => setDrilldown({ kind: 'expiring_7d' })}
              className="text-amber-500 font-semibold hover:underline cursor-pointer"
            >
              {memberships.expiringIn7Days} exp 7d →
            </button>
            <span>·</span>
            <span>{memberships.leadsCount} leads</span>
          </div>
        </Card>

        <Card className="p-4 space-y-2.5">
          <div className="flex items-center justify-between text-xs text-[var(--muted-foreground)]">
            <span>Acquisitions</span>
            <UserPlus className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="flex items-baseline justify-between">
            <p className="text-2xl font-bold tabular-nums">{memberships.acquisitionsCount}</p>
            <button
              type="button"
              onClick={() => setDrilldown({ kind: 'acquisitions' })}
              className="text-[11px] text-[var(--inzan-gold)] hover:underline cursor-pointer"
            >
              View list →
            </button>
          </div>
          <GoalGradientBar
            label="MTD Acquisitions"
            current={memberships.acquisitionsCount}
            target={targets.acquisitionsTarget}
            pacePct={master.monthElapsedPct}
            accent="emerald"
            compact
          />
          <p className="text-[11px] text-[var(--muted-foreground)]">
            New revenue: {formatEgp(memberships.acquisitionsRevenue)}
          </p>
        </Card>

        <Card className="p-4 space-y-2.5">
          <div className="flex items-center justify-between text-xs text-[var(--muted-foreground)]">
            <span>Renewals</span>
            <UserCheck className="w-4 h-4 text-blue-500" />
          </div>
          <div className="flex items-baseline justify-between">
            <p className="text-2xl font-bold tabular-nums">{memberships.renewalsCount}</p>
            <button
              type="button"
              onClick={() => setDrilldown({ kind: 'renewals' })}
              className="text-[11px] text-[var(--inzan-gold)] hover:underline cursor-pointer"
            >
              View list →
            </button>
          </div>
          <GoalGradientBar
            label="MTD Renewals"
            current={memberships.renewalsCount}
            target={targets.renewalsTarget}
            pacePct={master.monthElapsedPct}
            accent="blue"
            compact
          />
          <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--muted-foreground)]">
            <span className="truncate">
              {formatEgp(memberships.renewalsRevenue)} · Churn {memberships.churnRatePct}%
            </span>
            {canEditTargets && (
              <button
                type="button"
                disabled={runningRenewalSweep}
                onClick={() => void handleRunRenewalSweep()}
                className="text-[11px] font-medium text-[var(--inzan-gold)] hover:underline disabled:opacity-50 shrink-0 cursor-pointer"
              >
                {runningRenewalSweep ? 'Assigning...' : 'Auto-Assign Tasks'}
              </button>
            )}
          </div>
        </Card>

        <Card className="p-4 space-y-2.5">
          <div className="flex items-center justify-between text-xs text-[var(--muted-foreground)]">
            <span>Monthly Check-ins</span>
            <Activity className="w-4 h-4 text-violet-400" />
          </div>
          <p className="text-2xl font-bold tabular-nums">{checkIns.monthlyCount.toLocaleString()}</p>
          <GoalGradientBar
            label="Check-in Goal"
            current={checkIns.monthlyCount}
            target={targets.monthlyCheckinsTarget}
            pacePct={master.monthElapsedPct}
            accent="violet"
            compact
          />
          <p className="text-[11px] text-[var(--muted-foreground)]">
            Avg {checkIns.avgVisitsPerActiveMember} visits/member · Prev {checkIns.prevMonthlyCount}
          </p>
        </Card>

        <Card className="p-4 space-y-2.5 sm:col-span-2 xl:col-span-1">
          <div className="flex items-center justify-between text-xs text-[var(--muted-foreground)]">
            <span>Daily Check-ins</span>
            <DollarSign className="w-4 h-4 text-amber-400" />
          </div>
          <p className="text-2xl font-bold tabular-nums">{checkIns.dailyCount.toLocaleString()}</p>
          <GoalGradientBar
            label="Today Target"
            current={checkIns.dailyCount}
            target={targets.dailyCheckinsTarget}
            accent="gold"
            compact
          />
          <p className="text-[11px] text-[var(--muted-foreground)]">
            Peak window: <span className="font-semibold text-[var(--foreground)]">{checkIns.peakHourLabel}</span>
          </p>
        </Card>
      </div>

      {/* BAND 2B: RETENTION & PT INTELLIGENCE (WAVES 1.2, 1.3, 1.5) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
        <Card className="p-4 flex flex-col justify-between gap-2.5">
          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs text-[var(--muted-foreground)]">
              <span>Attendance-Drop Early Warning</span>
              <TrendingDown className="w-4 h-4 text-amber-500" />
            </div>
            <div className="flex items-baseline gap-2">
              <p className="text-2xl font-bold tabular-nums">{retentionRadar.attendanceDropCount}</p>
              <span className="text-[11px] text-amber-500 font-medium">
                {retentionRadar.attendanceDropCount > 0
                  ? `Avg -${retentionRadar.avgAttendanceDropPct}% visits (3w)`
                  : 'All active steady'}
              </span>
            </div>
            <p className="text-[11px] text-[var(--muted-foreground)]">
              Active members down 50%+ visits vs prior 3 weeks
            </p>
          </div>
          <Button
            variant="outline"
            size="xs"
            onClick={() => setDrilldown({ kind: 'attendance_drop' })}
            className="w-full justify-between"
          >
            <span>Assign Coach / Experience Check-In</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Button>
        </Card>

        <Card className="p-4 flex flex-col justify-between gap-2.5">
          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs text-[var(--muted-foreground)]">
              <span>Win-Back Call List (30–90d)</span>
              <UserCheck className="w-4 h-4 text-[var(--inzan-gold)]" />
            </div>
            <div className="flex items-baseline gap-2">
              <p className="text-2xl font-bold tabular-nums">{retentionRadar.winBackCount}</p>
              {retentionRadar.winBackVipCount > 0 && (
                <span className="text-[11px] text-[var(--inzan-gold)] font-medium">
                  {retentionRadar.winBackVipCount} Regular+ tier
                </span>
              )}
            </div>
            <p className="text-[11px] text-[var(--muted-foreground)]">
              Recently expired members without a renewal payment
            </p>
          </div>
          <Button
            variant="outline"
            size="xs"
            onClick={() => setDrilldown({ kind: 'win_back' })}
            className="w-full justify-between"
          >
            <span>Open Win-Back List</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Button>
        </Card>

        <Card className="p-4 flex flex-col justify-between gap-2.5">
          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs text-[var(--muted-foreground)]">
              <span>PT Package Utilisation</span>
              <Dumbbell className="w-4 h-4 text-sky-400" />
            </div>
            <div className="flex items-baseline gap-2">
              <p className="text-2xl font-bold tabular-nums">{retentionRadar.ptAlertsCount}</p>
              <span className="text-[11px] text-sky-400 font-medium tabular-nums">
                {retentionRadar.ptUnusedSessionsAtRisk} sessions at risk
              </span>
            </div>
            <p className="text-[11px] text-[var(--muted-foreground)]">
              {retentionRadar.ptUnused14dCount} idle 14d+ · {retentionRadar.ptExpiringBalanceCount} expiring w/ balance
            </p>
          </div>
          <Button
            variant="outline"
            size="xs"
            onClick={() => setDrilldown({ kind: 'pt_utilisation' })}
            className="w-full justify-between"
          >
            <span>Inspect Stalled PT Packs</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Button>
        </Card>
      </div>

      {/* Expandable Check-in Traffic Strip */}
      <ExpandablePanel
        title="Check-in Velocity & Hourly Peak Analytics"
        summary={`Today ${checkIns.dailyCount} check-ins (${checkIns.peakHourLabel}) · Month ${checkIns.monthlyCount} total`}
      >
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="space-y-2 min-w-0">
            <p className="text-xs font-semibold">Today Hourly Check-in Distribution</p>
            <div className="h-40 w-full min-w-0">
              {checkIns.dailyHourlyBins.length === 0 ? (
                <div className="h-full rounded-lg border border-dashed border-[var(--border)] flex items-center justify-center text-xs text-[var(--muted-foreground)]">
                  No check-ins recorded yet today
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={checkIns.dailyHourlyBins}>
                    <XAxis dataKey="hour" tick={{ fontSize: 10, fill: '#9ca3af' }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: '#9ca3af' }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#101014',
                        borderColor: '#24242c',
                        borderRadius: '8px',
                        fontSize: '11px',
                        color: '#f4f4f5',
                      }}
                    />
                    <Bar dataKey="count" fill="#d4a95b" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>

          <div className="space-y-2 min-w-0">
            <p className="text-xs font-semibold">Monthly Daily Check-in Trend</p>
            <div className="h-40 w-full min-w-0">
              {checkIns.monthlyDailyTrend.length === 0 ? (
                <div className="h-full rounded-lg border border-dashed border-[var(--border)] flex items-center justify-center text-xs text-[var(--muted-foreground)]">
                  No monthly attendance logs
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={checkIns.monthlyDailyTrend}>
                    <XAxis dataKey="day" tick={{ fontSize: 10, fill: '#9ca3af' }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: '#9ca3af' }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#101014',
                        borderColor: '#24242c',
                        borderRadius: '8px',
                        fontSize: '11px',
                        color: '#f4f4f5',
                      }}
                    />
                    <Bar dataKey="count" fill="#38bdf8" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>
        </div>
      </ExpandablePanel>

      {/* BAND 3: FITNESS MONTHLY PERFORMANCE + LEADERBOARDS (SALES / FITNESS / ZONES) */}
      {showFitnessBand && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <Card className="xl:col-span-5 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <SectionEyebrow accent="gold">Fitness Monthly Performance</SectionEyebrow>
                <h3 className="text-sm font-semibold mt-1">
                  PT Trainers, Instructors, Sessions & Attendance
                </h3>
              </div>
              <Dumbbell className="w-5 h-5 text-[var(--inzan-gold)]" />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              <div className="p-3 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/30">
                <p className="text-[11px] text-[var(--muted-foreground)]">Active Trainers</p>
                <p className="text-xl font-bold mt-0.5 tabular-nums">{fitnessPerformance.activeTrainers}</p>
              </div>
              <div className="p-3 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/30">
                <p className="text-[11px] text-[var(--muted-foreground)]">PT Clients</p>
                <p className="text-xl font-bold mt-0.5 tabular-nums">{fitnessPerformance.ptClients}</p>
              </div>
              <div className="p-3 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/30">
                <p className="text-[11px] text-[var(--muted-foreground)]">PT Sessions</p>
                <p className="text-xl font-bold mt-0.5 tabular-nums">{fitnessPerformance.ptSessions}</p>
              </div>
              <div className="p-3 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/30">
                <p className="text-[11px] text-[var(--muted-foreground)]">Instructors</p>
                <p className="text-xl font-bold mt-0.5 tabular-nums">{fitnessPerformance.instructors}</p>
              </div>
              <div className="p-3 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/30">
                <p className="text-[11px] text-[var(--muted-foreground)]">Class Sessions</p>
                <p className="text-xl font-bold mt-0.5 tabular-nums">{fitnessPerformance.classSessions}</p>
              </div>
              <div className="p-3 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/30">
                <p className="text-[11px] text-[var(--muted-foreground)]">Class Attendance</p>
                <p className="text-xl font-bold mt-0.5 tabular-nums">{fitnessPerformance.classAttendance}</p>
              </div>
            </div>

            <GoalGradientBar
              label="Group Class Capacity Utilization"
              current={fitnessPerformance.avgClassUtilizationPct}
              target={100}
              unit="%"
              accent="emerald"
            />
          </Card>

          <Card className="xl:col-span-7 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <SectionEyebrow accent="gold">Leaderboards</SectionEyebrow>
                <h3 className="text-sm font-semibold mt-1">Sales · Fitness · Zones (Click to inspect deals)</h3>
              </div>
              <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--secondary)] p-0.5">
                {(['sales', 'fitness', 'zones'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setLeaderboardTab(tab)}
                    className={cn(
                      'px-3 py-1 rounded-md text-xs font-medium capitalize transition cursor-pointer',
                      leaderboardTab === tab
                        ? 'bg-[var(--card)] text-[var(--foreground)] shadow-xs'
                        : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                    )}
                  >
                    {tab}
                  </button>
                ))}
              </div>
            </div>

            {leaderboardTab === 'zones' ? (
              leaderboards.zones.length === 0 ? (
                <p className="text-xs text-[var(--muted-foreground)] py-6 text-center">
                  No zone check-in or package utilization logged yet for {master.monthKey}.
                </p>
              ) : (
                <div className="space-y-2">
                  {leaderboards.zones.map((z, idx) => (
                    <div
                      key={z.zone}
                      className="flex items-center justify-between gap-3 p-3 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/20"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={cn(
                            'w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold shrink-0',
                            idx === 0
                              ? 'bg-[#d4a95b]/20 text-[#d4a95b]'
                              : idx === 1
                                ? 'bg-[#c8d1dc]/20 text-[#9aa5b4]'
                                : 'bg-[var(--secondary)] text-[var(--muted-foreground)]'
                          )}
                        >
                          {idx + 1}
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs sm:text-sm font-semibold truncate">{z.zone}</p>
                          <p className="text-[11px] text-[var(--muted-foreground)]">
                            {z.utilizationCount} visits/sessions
                          </p>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-xs font-bold tabular-nums">{z.sharePct}% share</p>
                        {z.revenue > 0 && (
                          <p className="text-[11px] text-[var(--muted-foreground)]">
                            {formatEgp(z.revenue)}
                          </p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )
            ) : (
              (() => {
                const rows =
                  leaderboardTab === 'sales' ? leaderboards.sales : leaderboards.fitness;
                if (rows.length === 0) {
                  return (
                    <p className="text-xs text-[var(--muted-foreground)] py-6 text-center">
                      No {leaderboardTab} attribution records for {master.monthKey}.
                    </p>
                  );
                }
                return (
                  <div className="space-y-2">
                    {rows.slice(0, 6).map((row, idx) => (
                      <button
                        key={row.id}
                        type="button"
                        onClick={() =>
                          setDrilldown({
                            kind: leaderboardTab === 'sales' ? 'sales_rep' : 'fitness_coach',
                            key: row.name,
                          })
                        }
                        className="w-full flex items-center justify-between gap-3 p-3 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/20 hover:border-[var(--inzan-gold)]/50 text-left transition cursor-pointer"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span
                            className={cn(
                              'w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold shrink-0',
                              idx === 0
                                ? 'bg-[#d4a95b]/20 text-[#d4a95b]'
                                : idx === 1
                                  ? 'bg-[#c8d1dc]/20 text-[#9aa5b4]'
                                  : idx === 2
                                    ? 'bg-[#c47b4b]/20 text-[#c47b4b]'
                                    : 'bg-[var(--secondary)] text-[var(--muted-foreground)]'
                            )}
                          >
                            {idx === 0 ? <Trophy className="w-3.5 h-3.5" /> : idx + 1}
                          </span>
                          <div className="min-w-0">
                            <p className="text-xs sm:text-sm font-semibold truncate">{row.name}</p>
                            <p className="text-[11px] text-[var(--muted-foreground)] truncate">
                              {row.subtitle
                                ? row.subtitle
                                : `${leaderboardTab === 'sales' ? 'Sales Specialist' : 'Fitness Lead'} · ${row.dealsOrSessions} ${leaderboardTab === 'sales' ? 'deals' : 'sessions/packages'}`}
                            </p>
                          </div>
                        </div>
                        <div className="text-right shrink-0 tabular-nums">
                          <p className="text-xs sm:text-sm font-bold">{formatEgp(row.revenue)}</p>
                          <p className="text-[10px] text-[var(--inzan-gold)]">Inspect deals →</p>
                        </div>
                      </button>
                    ))}
                  </div>
                );
              })()
            )}
          </Card>
        </div>
      )}

      {/* BAND 4: LOCKERS, CHECKLISTS, OPEN CASES, INCIDENT LOG */}
      {showOpsBand && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5">
          <Card className="p-4 space-y-3 flex flex-col justify-between">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <SectionEyebrow>Lockers</SectionEyebrow>
                <Lock className="w-4 h-4 text-[var(--inzan-gold)]" />
              </div>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="p-2 rounded-lg bg-[var(--secondary)]/40">
                  <p className="text-[10px] text-[var(--muted-foreground)]">Assigned</p>
                  <p className="text-lg font-bold tabular-nums">{lockers.assigned}</p>
                </div>
                <div className="p-2 rounded-lg bg-[var(--secondary)]/40">
                  <p className="text-[10px] text-[var(--muted-foreground)]">Available</p>
                  <p className="text-lg font-bold tabular-nums">{lockers.available}</p>
                </div>
                <div className="p-2 rounded-lg bg-[var(--secondary)]/40">
                  <p className="text-[10px] text-[var(--muted-foreground)]">Issues</p>
                  <p
                    className={cn(
                      'text-lg font-bold tabular-nums',
                      lockers.issuesCount > 0 ? 'text-rose-500' : 'text-emerald-500'
                    )}
                  >
                    {lockers.issuesCount}
                  </p>
                </div>
              </div>
              <GoalGradientBar
                label="Locker Occupancy"
                current={lockers.occupancyPct}
                target={100}
                unit="%"
                accent="blue"
                compact
              />
            </div>
            {lockers.issuesCount > 0 && (
              <Button
                variant="outline"
                size="xs"
                onClick={() => setDrilldown({ kind: 'lockers_issues' })}
              >
                Inspect {lockers.issuesCount} Locker Issues <ArrowRight className="w-3.5 h-3.5" />
              </Button>
            )}
          </Card>

          <Card className="p-4 space-y-3 flex flex-col justify-between">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <SectionEyebrow>Checklists</SectionEyebrow>
                <ClipboardCheck className="w-4 h-4 text-emerald-500" />
              </div>
              <p className="text-2xl font-bold tabular-nums">
                {workflows.todayChecklistCompletionPct}%
              </p>
              <GoalGradientBar
                label="Today Zone Verification"
                current={workflows.todayChecklistCompletedCount}
                target={Math.max(1, workflows.todayChecklistTotalCount)}
                accent="emerald"
                compact
              />
            </div>
            <Button variant="outline" size="xs" onClick={() => jumpOpsDesk('checklists')}>
              Open Checklists <ArrowRight className="w-3.5 h-3.5" />
            </Button>
          </Card>

          <Card className="p-4 space-y-3 flex flex-col justify-between">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <SectionEyebrow>Open Cases</SectionEyebrow>
                <MessageSquareWarning className="w-4 h-4 text-orange-400" />
              </div>
              <div className="flex items-baseline justify-between">
                <p className="text-2xl font-bold tabular-nums">{workflows.openCasesTotal}</p>
                <span className="text-[11px] text-[var(--muted-foreground)]">
                  Avg res: {workflows.avgCaseResolutionHours}h
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5 text-center text-xs">
                <div className="p-1.5 rounded bg-[var(--secondary)]/40">
                  <p className="text-[10px] text-[var(--muted-foreground)]">Complaints</p>
                  <p className="font-bold">{workflows.casesByType.complaints}</p>
                </div>
                <div className="p-1.5 rounded bg-[var(--secondary)]/40">
                  <p className="text-[10px] text-[var(--muted-foreground)]">Concerns</p>
                  <p className="font-bold">{workflows.casesByType.concerns}</p>
                </div>
                <div className="p-1.5 rounded bg-[var(--secondary)]/40">
                  <p className="text-[10px] text-[var(--muted-foreground)]">Refunds</p>
                  <p className="font-bold">{workflows.casesByType.refunds}</p>
                </div>
              </div>
            </div>
            <Button variant="outline" size="xs" onClick={() => jumpOpsDesk('cases')}>
              Manage Open Cases <ArrowRight className="w-3.5 h-3.5" />
            </Button>
          </Card>

          <Card className="p-4 space-y-3 flex flex-col justify-between">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <SectionEyebrow>Incident Log</SectionEyebrow>
                <AlertTriangle className="w-4 h-4 text-rose-500" />
              </div>
              <div className="flex items-baseline justify-between">
                <p className="text-2xl font-bold tabular-nums">{workflows.openIncidentsCount}</p>
                <span className="text-[11px] font-semibold text-rose-500">
                  {workflows.criticalIncidentsCount} high/critical
                </span>
              </div>
              <div className="space-y-1">
                {workflows.latestIncidents.length === 0 ? (
                  <p className="text-xs text-[var(--muted-foreground)]">No open incidents.</p>
                ) : (
                  workflows.latestIncidents.slice(0, 2).map((inc) => (
                    <p key={inc.id} className="text-[11px] truncate text-[var(--muted-foreground)]">
                      <span className="font-semibold text-[var(--foreground)]">[{inc.zone}]</span>{' '}
                      {inc.title}
                    </p>
                  ))
                )}
              </div>
            </div>
            <Button variant="outline" size="xs" onClick={() => jumpOpsDesk('incidents')}>
              Open Incident Log <ArrowRight className="w-3.5 h-3.5" />
            </Button>
          </Card>
        </div>
      )}

      {/* BAND 5: WEEKLY PLAN, TASKS, REQUESTS, APPROVALS & LOYALTY PROGRAM PULSE */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <Card className="p-4 flex items-center justify-between gap-3">
          <div>
            <SectionEyebrow>Weekly Plan</SectionEyebrow>
            <p className="text-xl font-bold mt-1">{workflows.weeklyPlansCount} Active Plans</p>
            <p className="text-xs text-[var(--muted-foreground)]">
              Avg completion: {workflows.weeklyPlanAvgProgressPct}%
            </p>
          </div>
          <Button variant="secondary" size="xs" onClick={() => jumpOpsDesk('weekly_plans')}>
            <CalendarRange className="w-3.5 h-3.5" /> Plans
          </Button>
        </Card>

        <Card className="p-4 flex items-center justify-between gap-3">
          <div>
            <SectionEyebrow>Tasks</SectionEyebrow>
            <p className="text-xl font-bold mt-1">{workflows.openTasksCount} Open</p>
            <p className="text-xs text-[var(--muted-foreground)]">
              {workflows.q1TasksCount} Q1 urgent · {workflows.overdueTasksCount} overdue
            </p>
          </div>
          <Button variant="secondary" size="xs" onClick={() => onNavigate('tasks')}>
            <Flame className="w-3.5 h-3.5 text-rose-500" /> Matrix
          </Button>
        </Card>

        <Card className="p-4 flex items-center justify-between gap-3">
          <div>
            <SectionEyebrow>Requests</SectionEyebrow>
            <p className="text-xl font-bold mt-1">{workflows.openRequestsCount} Handoffs</p>
            <p className="text-xs text-[var(--muted-foreground)]">Cross-department requests</p>
          </div>
          <Button variant="secondary" size="xs" onClick={() => onNavigate('coordination')}>
            <GitBranch className="w-3.5 h-3.5 text-violet-400" /> View
          </Button>
        </Card>

        <Card className="p-4 flex items-center justify-between gap-3">
          <div>
            <SectionEyebrow>Approvals</SectionEyebrow>
            <p className="text-xl font-bold mt-1">{workflows.pendingApprovalsCount} Pending</p>
            <p className="text-xs text-amber-500 font-medium">
              {kpis.pendingMyApprovals} waiting on you
            </p>
          </div>
          <Button variant="secondary" size="xs" onClick={() => onNavigate('approvals')}>
            <Stamp className="w-3.5 h-3.5 text-amber-500" /> Review
          </Button>
        </Card>
      </div>

      {/* Loyalty Program Pulse + Immediate Action Inbox */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <Card className="xl:col-span-5 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <SectionEyebrow accent="gold">Inzan Loyalty Program</SectionEyebrow>
              <h3 className="text-sm font-semibold mt-1">Tier Distribution & Retention KPIs</h3>
            </div>
            <Button variant="ghost" size="xs" onClick={() => onNavigate('loyalty')}>
              Program Spec & Radar <Award className="w-3.5 h-3.5 text-[var(--inzan-gold)]" />
            </Button>
          </div>

          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="p-3 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/25 flex items-center justify-between">
              <TierBadge tier="resident" />
              <span className="text-lg font-bold tabular-nums">{loyalty.tiers.resident}</span>
            </div>
            <div className="p-3 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/25 flex items-center justify-between">
              <TierBadge tier="resilient" />
              <span className="text-lg font-bold tabular-nums">{loyalty.tiers.resilient}</span>
            </div>
            <div className="p-3 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/25 flex items-center justify-between">
              <TierBadge tier="regular" />
              <span className="text-lg font-bold tabular-nums">{loyalty.tiers.regular}</span>
            </div>
            <div className="p-3 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/25 flex items-center justify-between">
              <TierBadge tier="building" />
              <span className="text-lg font-bold tabular-nums">{loyalty.tiers.building}</span>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-center text-xs">
            <div className="p-2 rounded-lg bg-[var(--secondary)]/40">
              <p className="text-[10px] text-[var(--muted-foreground)]">Retention</p>
              <p className="font-bold">{loyalty.kpis.retentionRatePct}%</p>
            </div>
            <div className="p-2 rounded-lg bg-[var(--secondary)]/40">
              <p className="text-[10px] text-[var(--muted-foreground)]">Visits / Wk</p>
              <p className="font-bold">{loyalty.kpis.weeklyAttendanceFreq}</p>
            </div>
            <div className="p-2 rounded-lg bg-[var(--secondary)]/40">
              <p className="text-[10px] text-[var(--muted-foreground)]">Referrals</p>
              <p className="font-bold">{loyalty.kpis.referralRatePct}%</p>
            </div>
            <div className="p-2 rounded-lg bg-[var(--secondary)]/40">
              <p className="text-[10px] text-[var(--muted-foreground)]">Service Uptake</p>
              <p className="font-bold">{loyalty.kpis.serviceUptakePct}%</p>
            </div>
          </div>
        </Card>

        <Card className="xl:col-span-7 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <SectionEyebrow>Immediate Actions</SectionEyebrow>
              <h3 className="text-sm font-semibold mt-1">
                Approvals, Delegations & Q1 Executive Priorities
              </h3>
            </div>
            <Button variant="ghost" size="xs" onClick={() => onNavigate('approvals')}>
              View Approvals
            </Button>
          </div>

          {summary.myPendingApprovals.length > 0 && (
            <div className="space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-500">
                Needs Your Approval ({summary.myPendingApprovals.length})
              </p>
              {summary.myPendingApprovals.map((apr) => (
                <div
                  key={apr.id}
                  className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border border-amber-500/30 bg-amber-500/5"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-500">
                        {apr.entityType}
                      </span>
                      <DepartmentBadge department={apr.department} />
                    </div>
                    <p className="text-sm font-semibold mt-1 truncate">{apr.entityTitle}</p>
                  </div>
                  <Button size="xs" onClick={() => onNavigate('approvals')}>
                    Review & Decide
                  </Button>
                </div>
              ))}
            </div>
          )}

          {summary.myDelegationsToConfirm.length > 0 && (
            <div className="space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-blue-500">
                Delegated to You ({summary.myDelegationsToConfirm.length})
              </p>
              {summary.myDelegationsToConfirm.map((t) => (
                <div
                  key={t.id}
                  className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border border-blue-500/30 bg-blue-500/5"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <QuadrantBadge quadrant={t.quadrant} />
                      <span className="text-xs text-[var(--muted-foreground)]">
                        From {t.delegatedByName}
                      </span>
                    </div>
                    <p className="text-sm font-semibold mt-1">{t.title}</p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button size="xs" onClick={() => void handleAcceptDelegation(t.id, 'accepted')}>
                      Accept
                    </Button>
                    <Button
                      variant="secondary"
                      size="xs"
                      onClick={() => void handleAcceptDelegation(t.id, 'clarification_needed')}
                    >
                      Clarify
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-rose-500">
              Active Q1 Do-First Priorities ({summary.myQ1Tasks.length})
            </p>
            {summary.myQ1Tasks.length === 0 ? (
              <div className="p-4 rounded-xl border border-dashed border-[var(--border)] text-center text-xs text-[var(--muted-foreground)]">
                No open Q1 crises right now — Q2 strategic systems protected.
              </div>
            ) : (
              summary.myQ1Tasks.slice(0, 4).map((t) => (
                <div
                  key={t.id}
                  className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/30"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <DepartmentBadge department={t.department} />
                      <SlaBadge
                        deadlineAt={t.deadlineAt}
                        status={t.status}
                        escalatedLevel={t.escalatedLevel}
                      />
                    </div>
                    <p className="text-sm font-medium mt-1 truncate">{t.title}</p>
                    <p className="text-xs text-[var(--muted-foreground)]">
                      Owner: {t.ownerName} · Progress {t.progress}%
                    </p>
                  </div>
                  <Button variant="outline" size="xs" onClick={() => onNavigate('tasks')}>
                    Open
                  </Button>
                </div>
              ))
            )}
          </div>
        </Card>
      </div>

      {/* Option-Minimized Expandable Eisenhower Focus, Department Health & Live Presence */}
      <ExpandablePanel
        title="Eisenhower Focus Balance & Department Health Matrix"
        summary={`Q2 Strategy ${productivityBalance.q2Pct}% · Q1 Firefighting ${productivityBalance.q1Pct}% · ${departmentHealth.length} Departments`}
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 space-y-3 min-w-0">
            <div className={cn('p-3 rounded-xl border text-xs leading-relaxed', healthColors[productivityBalance.healthMode])}>
              {productivityBalance.healthNote}
            </div>
            <div className="h-44 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                  <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#9ca3af' }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#9ca3af' }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#101014',
                      borderColor: '#24242c',
                      borderRadius: '8px',
                      fontSize: '12px',
                      color: '#f4f4f5',
                    }}
                  />
                  <Bar dataKey="count" radius={[6, 6, 0, 0]}>
                    {chartData.map((entry) => (
                      <Cell key={entry.name} fill={entry.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="lg:col-span-7 space-y-2.5">
            {departmentHealth.map((dept) => {
              const onTrackPct =
                dept.openTasks === 0
                  ? 100
                  : Math.max(12, Math.round(((dept.openTasks - dept.overdueTasks) / dept.openTasks) * 100));
              return (
                <div key={dept.department} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2">
                      <DepartmentBadge department={dept.department} />
                      <span className="text-[var(--muted-foreground)]">
                        {dept.openTasks} open · {dept.activeMilestones} milestones
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-[11px]">
                      {dept.q1Urgent > 0 && (
                        <span className="text-amber-500 font-semibold">{dept.q1Urgent} Q1</span>
                      )}
                      {dept.overdueTasks > 0 && (
                        <span className="text-rose-500 font-semibold">{dept.overdueTasks} overdue</span>
                      )}
                      <span className="font-semibold">{onTrackPct}% on-track</span>
                    </div>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-[var(--secondary)] overflow-hidden">
                    <div
                      className="h-full bg-[var(--inzan-gold)] transition-all"
                      style={{ width: `${onTrackPct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </ExpandablePanel>

      {/* Live Now (God's-Eye Presence & Audit Trail) */}
      <Card className="p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="relative flex h-2.5 w-2.5">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500" />
            </span>
            <h3 className="text-sm font-semibold flex items-center gap-1.5">
              <Radio className="w-4 h-4 text-emerald-500" />
              Live Staff Presence & Audit Pulse
            </h3>
          </div>
          <span className="text-[11px] text-[var(--muted-foreground)]">
            {activeStaff.length} active in last 5 min ·{' '}
            <a
              href="https://admin.inzanathletics.com"
              target="_blank"
              rel="noreferrer"
              className="text-[var(--inzan-gold)] hover:underline inline-flex items-center gap-0.5"
            >
              CRM Admin <ExternalLink className="w-3 h-3" />
            </a>
          </span>
        </div>

        <div className="flex flex-wrap gap-2">
          {activeStaff.length === 0 ? (
            <p className="text-xs text-[var(--muted-foreground)]">
              No other staff sessions active right now.
            </p>
          ) : (
            activeStaff.map((st) => (
              <div
                key={st.staffId}
                className="flex items-center gap-2 px-3 py-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 text-xs"
              >
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                <span className="font-semibold">{st.fullName}</span>
                <span className="text-[var(--muted-foreground)]">
                  ({st.department}) · {st.entityTitle || st.activeView}
                </span>
              </div>
            ))
          )}
        </div>

        {liveFeed.length > 0 && (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-1">
            {liveFeed.slice(0, 3).map((item) => (
              <div
                key={item.id}
                className="p-2.5 rounded-lg border border-[var(--border)] bg-[var(--secondary)]/30 text-xs flex items-start gap-2"
              >
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <p className="font-medium truncate">
                    {item.actorName}{' '}
                    <span className="text-[var(--muted-foreground)] font-normal">
                      {item.action.replace(/_/g, ' ')} {String(item.details?.entityTitle || item.entityType)}
                    </span>
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Edit Monthly Targets Modal */}
      <Modal
        open={targetsOpen}
        onClose={() => setTargetsOpen(false)}
        title={`Monthly KPI Targets · ${master.monthKey}`}
        subtitle="Powers Goal Gradient benchmarks on the Master Dashboard"
      >
        <form onSubmit={(e) => void handleSaveTargets(e)} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs font-medium">Total MTD Revenue Target (EGP)</span>
              <Input
                type="number"
                value={targetForm.totalRevenueTarget ?? 0}
                onChange={(e) =>
                  setTargetForm((f) => ({ ...f, totalRevenueTarget: Number(e.target.value) }))
                }
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium">Sales MTD Revenue Target (EGP)</span>
              <Input
                type="number"
                value={targetForm.salesRevenueTarget ?? 0}
                onChange={(e) =>
                  setTargetForm((f) => ({ ...f, salesRevenueTarget: Number(e.target.value) }))
                }
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium">Fitness MTD Revenue Target (EGP)</span>
              <Input
                type="number"
                value={targetForm.fitnessRevenueTarget ?? 0}
                onChange={(e) =>
                  setTargetForm((f) => ({ ...f, fitnessRevenueTarget: Number(e.target.value) }))
                }
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium">Active Members Target</span>
              <Input
                type="number"
                value={targetForm.activeMembersTarget ?? 0}
                onChange={(e) =>
                  setTargetForm((f) => ({ ...f, activeMembersTarget: Number(e.target.value) }))
                }
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium">MTD Acquisitions Target</span>
              <Input
                type="number"
                value={targetForm.acquisitionsTarget ?? 0}
                onChange={(e) =>
                  setTargetForm((f) => ({ ...f, acquisitionsTarget: Number(e.target.value) }))
                }
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium">MTD Renewals Target</span>
              <Input
                type="number"
                value={targetForm.renewalsTarget ?? 0}
                onChange={(e) =>
                  setTargetForm((f) => ({ ...f, renewalsTarget: Number(e.target.value) }))
                }
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium">Monthly Check-ins Target</span>
              <Input
                type="number"
                value={targetForm.monthlyCheckinsTarget ?? 0}
                onChange={(e) =>
                  setTargetForm((f) => ({ ...f, monthlyCheckinsTarget: Number(e.target.value) }))
                }
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium">Daily Check-ins Target</span>
              <Input
                type="number"
                value={targetForm.dailyCheckinsTarget ?? 0}
                onChange={(e) =>
                  setTargetForm((f) => ({ ...f, dailyCheckinsTarget: Number(e.target.value) }))
                }
              />
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setTargetsOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={savingTargets}>
              {savingTargets ? 'Saving...' : 'Save Targets'}
            </Button>
          </div>
        </form>
      </Modal>

      <MasterDrilldownDrawer
        open={Boolean(drilldown)}
        onClose={() => setDrilldown(null)}
        monthKey={selectedMonth || master.monthKey}
        kind={drilldown?.kind ?? null}
        filterKey={drilldown?.key}
        onCreatedAction={() => void load(undefined, true)}
      />

      <ExecutiveBriefModal open={briefOpen} onClose={() => setBriefOpen(false)} />
    </div>
  );
}
