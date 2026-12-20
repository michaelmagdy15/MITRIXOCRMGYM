import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Download,
  Target,
  AlertOctagon,
  Zap,
  Users,
  ArrowUpDown,
  Eye,
  Edit3,
  Save,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Cell,
  Legend,
} from 'recharts';
import { toast } from 'sonner';
import { filterPaymentsToUser } from '../../utils/permissions';
import type { Client, Payment, SalesTarget, User, UserSalesTarget } from '../../types';
import { downloadFile } from '../../utils/download';
import {
  computeCategoryQuotaBreakdown,
  computeIndividualTargetTrackers,
  computeMoMKpiDeltas,
  computeMonthlyOwnerHeatmap,
  computeMonthlySourceHeatmap,
  computeMultiMonthTrends,
  computePipelineProbabilityHistogram,
  computeQuotaWhatIf,
  computeRepComparisonMatrix,
  computeSalesDeepAnalytics,
  computeSpeedToLeadSla,
  RepPerformanceRow,
  SalesAnalyticsRange,
} from '../../utils/salesAnalyticsEngine';
import {
  ActivityHeatmapGrid,
  IndividualTargetTrackerBars,
  MoMKpiHeaderStrip,
  NewVsRenewalArcGauge,
  ProbabilityHistogramChart,
  TargetSpeedometerGauge,
  TrapezoidStageFunnel,
  ZohoSalesComparatorGrid,
} from './ZohoExecutiveWidgets';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

interface SalesAnalyticsPanelProps {
  scopedLeads: Client[];
  allClients: Client[];
  payments: Payment[];
  repUser?: User | null;
  monthlyTargetLe: number;
  allLeads?: Client[];
  users?: User[];
  userTargets?: UserSalesTarget[];
  salesTarget?: SalesTarget;
  isManagerView?: boolean;
  canViewFullRevenue?: boolean;
  currentUser?: User | null;
  onUpdateUserTarget?: (
    userId: string,
    month: string,
    total: number,
    ptTarget?: number,
    classesTarget?: number,
    membershipsTarget?: number
  ) => Promise<void>;
  onInspectRep?: (repId: string) => void;
}

const RANGE_OPTIONS: Array<{ id: SalesAnalyticsRange; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: '7d', label: '7 Days' },
  { id: 'month', label: 'This Month' },
  { id: '30d', label: '30 Days' },
  { id: 'quarter', label: 'Quarter' },
  { id: 'all', label: 'All Time' },
];

type RepSortKey =
  | 'totalRevenueLe'
  | 'convertedCount'
  | 'conversionRatePct'
  | 'callsInRange'
  | 'answerRatePct'
  | 'untouched24h'
  | 'avgTicketLe'
  | 'memberDebtLe';

const PACKAGE_COLORS = ['#d4af37', '#10b981', '#3b82f6', '#a855f7', '#06b6d4', '#f59e0b', '#64748b'];

export const SalesAnalyticsPanel: React.FC<SalesAnalyticsPanelProps> = ({
  scopedLeads,
  allClients,
  payments,
  repUser,
  monthlyTargetLe,
  allLeads,
  users = [],
  userTargets = [],
  salesTarget,
  isManagerView = false,
  canViewFullRevenue = false,
  currentUser = null,
  onUpdateUserTarget,
  onInspectRep,
}) => {
  const [range, setRange] = useState<SalesAnalyticsRange>('month');
  const [analyticsTab, setAnalyticsTab] = useState<'overview' | 'team' | 'pipeline'>('overview');

  useEffect(() => {
    const onTourTab = (e: Event) => {
      const detail = (e as CustomEvent<'overview' | 'team' | 'pipeline'>).detail;
      if (detail === 'overview' || detail === 'team' || detail === 'pipeline') {
        setAnalyticsTab(detail);
      }
    };
    window.addEventListener('inzan-tour-analytics-tab', onTourTab as EventListener);
    return () => window.removeEventListener('inzan-tour-analytics-tab', onTourTab as EventListener);
  }, []);
  const [repSortKey, setRepSortKey] = useState<RepSortKey>(
    canViewFullRevenue ? 'totalRevenueLe' : 'convertedCount'
  );
  const [repSortAsc, setRepSortAsc] = useState(false);

  // Persisted Target Editing State (Manager -> Rep)
  const [editingTarget, setEditingTarget] = useState(false);
  const [savingTarget, setSavingTarget] = useState(false);

  // Strict revenue isolation: sales team members (including sales manager) see ONLY their own revenue;
  // only Gym Owner / General Manager / Super Admin can view team-wide or gym-wide monthly revenue.
  const revenueScopedPayments = useMemo(
    () => (canViewFullRevenue ? payments : filterPaymentsToUser(payments, currentUser)),
    [canViewFullRevenue, payments, currentUser]
  );
  const revenueScopeUser = useMemo(
    () => (canViewFullRevenue ? repUser : currentUser || repUser),
    [canViewFullRevenue, repUser, currentUser]
  );

  const categoryQuota = useMemo(
    () => computeCategoryQuotaBreakdown(revenueScopedPayments, revenueScopeUser),
    [revenueScopedPayments, revenueScopeUser]
  );

  const resolvedTargets = useMemo(() => {
    const monthKey = categoryQuota.monthKey;
    const monthTargets = (userTargets || []).filter(
      (t) => t.month === monthKey || t.month_year === monthKey
    );

    if (repUser) {
      const match = monthTargets.find(
        (t) => t.userId === repUser.id || t.sales_rep_id === repUser.id
      );
      if (match) {
        return {
          total: Number(match.targetAmount) || monthlyTargetLe,
          memberships: Number(match.membershipsTarget) || 0,
          pt: Number(match.ptTarget) || 0,
          classes: Number(match.classesTarget) || 0,
          source: 'Official Rep Quota',
        };
      }
      return {
        total: monthlyTargetLe,
        memberships: 0,
        pt: 0,
        classes: 0,
        source: 'Personal Target',
      };
    }

    if (monthTargets.length > 0 && canViewFullRevenue) {
      const sumTotal = monthTargets.reduce((s, t) => s + (Number(t.targetAmount) || 0), 0);
      const sumMem = monthTargets.reduce((s, t) => s + (Number(t.membershipsTarget) || 0), 0);
      const sumPt = monthTargets.reduce((s, t) => s + (Number(t.ptTarget) || 0), 0);
      const sumClasses = monthTargets.reduce((s, t) => s + (Number(t.classesTarget) || 0), 0);
      if (sumTotal > 0) {
        return {
          total: sumTotal,
          memberships: sumMem,
          pt: sumPt,
          classes: sumClasses,
          source: `Team Sum (${monthTargets.length} ${monthTargets.length === 1 ? 'rep' : 'reps'})`,
        };
      }
    }

    if (!canViewFullRevenue) {
      const myTarget = currentUser
        ? monthTargets.find((t) => t.userId === currentUser.id || t.sales_rep_id === currentUser.id)
        : null;
      return {
        total: Number(myTarget?.targetAmount) || monthlyTargetLe,
        memberships: Number(myTarget?.membershipsTarget) || 0,
        pt: Number(myTarget?.ptTarget) || 0,
        classes: Number(myTarget?.classesTarget) || 0,
        source: 'My Personal Target',
      };
    }

    return {
      total: Number(salesTarget?.targetAmount) || monthlyTargetLe,
      memberships: Number(salesTarget?.membershipsTarget) || 0,
      pt: Number(salesTarget?.ptTarget) || 0,
      classes: Number(salesTarget?.classesTarget) || 0,
      source: salesTarget?.targetAmount ? 'Club Target' : 'Default Target',
    };
  }, [categoryQuota.monthKey, userTargets, repUser, monthlyTargetLe, salesTarget, canViewFullRevenue, currentUser]);

  const [targetTotalDraft, setTargetTotalDraft] = useState<string>(String(resolvedTargets.total));
  const [targetMemDraft, setTargetMemDraft] = useState<string>(String(resolvedTargets.memberships));
  const [targetPtDraft, setTargetPtDraft] = useState<string>(String(resolvedTargets.pt));
  const [targetClassesDraft, setTargetClassesDraft] = useState<string>(String(resolvedTargets.classes));

  useEffect(() => {
    setTargetTotalDraft(String(resolvedTargets.total));
    setTargetMemDraft(String(resolvedTargets.memberships));
    setTargetPtDraft(String(resolvedTargets.pt));
    setTargetClassesDraft(String(resolvedTargets.classes));
    setEditingTarget(false);
  }, [resolvedTargets.total, resolvedTargets.memberships, resolvedTargets.pt, resolvedTargets.classes, repUser?.id]);

  const analytics = useMemo(
    () =>
      computeSalesDeepAnalytics(
        scopedLeads,
        allClients,
        revenueScopedPayments,
        revenueScopeUser,
        range,
        resolvedTargets.total
      ),
    [scopedLeads, allClients, revenueScopedPayments, revenueScopeUser, range, resolvedTargets.total]
  );

  const quotaWhatIf = useMemo(
    () =>
      computeQuotaWhatIf(categoryQuota.totalLe, resolvedTargets.total, new Date(), {
        annualLe: 18000,
        sixMonthLe: 11000,
        ptPackLe: 7500,
      }),
    [categoryQuota.totalLe, resolvedTargets.total]
  );

  const speedSla = useMemo(() => computeSpeedToLeadSla(scopedLeads), [scopedLeads]);

  const multiMonthTrends = useMemo(
    () => computeMultiMonthTrends(scopedLeads, revenueScopedPayments, revenueScopeUser, 6),
    [scopedLeads, revenueScopedPayments, revenueScopeUser]
  );

  const repMatrix = useMemo(() => {
    const raw = computeRepComparisonMatrix(
      allLeads || scopedLeads,
      allClients,
      revenueScopedPayments,
      users,
      range
    );
    return [...raw].sort((a, b) => {
      const safeSortKey: RepSortKey =
        !canViewFullRevenue && (repSortKey === 'totalRevenueLe' || repSortKey === 'avgTicketLe' || repSortKey === 'memberDebtLe')
          ? 'convertedCount'
          : repSortKey;
      const diff = Number(a[safeSortKey]) - Number(b[safeSortKey]);
      return repSortAsc ? diff : -diff;
    });
  }, [allLeads, scopedLeads, allClients, revenueScopedPayments, users, range, repSortKey, repSortAsc, canViewFullRevenue]);

  const momSummary = useMemo(
    () => computeMoMKpiDeltas(scopedLeads, revenueScopedPayments, revenueScopeUser),
    [scopedLeads, revenueScopedPayments, revenueScopeUser]
  );

  const probHistogram = useMemo(
    () => computePipelineProbabilityHistogram(scopedLeads, analytics.avgDealSizeLe || 6500),
    [scopedLeads, analytics.avgDealSizeLe]
  );

  const matchesOwnUser = (row: { repId?: string; repName?: string }) => {
    const targetUser = canViewFullRevenue ? repUser : currentUser || repUser;
    if (!targetUser) return false;
    const myId = String(targetUser.id || '').trim().toLowerCase();
    const myName = String(targetUser.name || '').trim().toLowerCase();
    const rId = String(row.repId || '').trim().toLowerCase();
    const rName = String(row.repName || '').trim().toLowerCase();
    return Boolean((myId && rId === myId) || (myName && rName === myName));
  };

  const ownerHeatmap = useMemo(() => {
    const raw = computeMonthlyOwnerHeatmap(allLeads || scopedLeads, revenueScopedPayments, users, 4);
    if (isManagerView) return raw;
    return {
      ...raw,
      rows: raw.rows.filter((r) => matchesOwnUser(r)),
    };
  }, [allLeads, scopedLeads, revenueScopedPayments, users, isManagerView, canViewFullRevenue, repUser?.id, repUser?.name, currentUser?.id, currentUser?.name]);

  const sourceHeatmap = useMemo(
    () => computeMonthlySourceHeatmap(scopedLeads, 4),
    [scopedLeads]
  );

  const individualTrackers = useMemo(() => {
    const raw = computeIndividualTargetTrackers(revenueScopedPayments, users, userTargets, monthlyTargetLe);
    if (canViewFullRevenue && isManagerView) return raw;
    return raw.filter((r) => matchesOwnUser(r));
  }, [revenueScopedPayments, users, userTargets, monthlyTargetLe, canViewFullRevenue, isManagerView, repUser?.id, repUser?.name, currentUser?.id, currentUser?.name]);

  const bestCallHour = useMemo(() => {
    const activeHours = analytics.hourlyPickupStats.filter((h) => h.totalCalls > 0);
    if (activeHours.length === 0) return null;
    return activeHours.reduce((best, cur) =>
      cur.answerRatePct > best.answerRatePct ? cur : best
    );
  }, [analytics.hourlyPickupStats]);

  const handleSortRepCol = (key: RepSortKey) => {
    if (repSortKey === key) {
      setRepSortAsc((v) => !v);
    } else {
      setRepSortKey(key);
      setRepSortAsc(false);
    }
  };

  const handleSaveOfficialTarget = async () => {
    if (!repUser || !onUpdateUserTarget) return;
    const total = Math.max(1000, Number(targetTotalDraft) || 0);
    const memberships = Math.max(0, Number(targetMemDraft) || 0);
    const pt = Math.max(0, Number(targetPtDraft) || 0);
    const classes = Math.max(0, Number(targetClassesDraft) || 0);

    setSavingTarget(true);
    try {
      await onUpdateUserTarget(
        repUser.id,
        categoryQuota.monthKey,
        total,
        pt || undefined,
        classes || undefined,
        memberships || undefined
      );
      toast.success(`Saved ${categoryQuota.monthKey} official quota for ${repUser.name}`);
      setEditingTarget(false);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to save quota target.');
    } finally {
      setSavingTarget(false);
    }
  };

  const handleExportCsv = () => {
    const rows = [
      ['Source', 'Leads', 'Contacted', 'Converted', 'Conversion %', 'Revenue (LE)', 'Revenue/Lead (LE)'],
      ...analytics.sourceRoi.map((r) => [
        r.source,
        String(r.leads),
        String(r.contacted),
        String(r.converted),
        `${r.conversionRatePct}%`,
        String(r.revenueLe),
        String(r.revenuePerLeadLe),
      ]),
    ];
    const csv = rows
      .map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    downloadFile(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `INZAN_Sales_ROI_${range}.csv`);
  };

  const handleExportRepMatrixCsv = () => {
    const rows = [
      [
        'Rep',
        'Assigned Leads',
        'Untouched >24h',
        'Calls Today',
        'Calls in Period',
        'Answer %',
        'Trials Booked',
        'Converted',
        'Conv %',
        ...(canViewFullRevenue
          ? [
              'New Revenue (LE)',
              'Renewal Revenue (LE)',
              'Total Revenue (LE)',
              'Avg Ticket (LE)',
              'Member Debt (LE)',
            ]
          : []),
        'Avg First Response (hrs)',
      ],
      ...repMatrix.map((r: RepPerformanceRow) => [
        r.repName,
        String(r.assignedLeads),
        String(r.untouched24h),
        String(r.callsToday),
        String(r.callsInRange),
        `${r.answerRatePct}%`,
        String(r.trialsBooked),
        String(r.convertedCount),
        `${r.conversionRatePct}%`,
        ...(canViewFullRevenue
          ? [
              String(r.newRevenueLe),
              String(r.renewalRevenueLe),
              String(r.totalRevenueLe),
              String(r.avgTicketLe),
              String(r.memberDebtLe),
            ]
          : []),
        String(r.avgFirstResponseHours),
      ]),
    ];
    const csv = rows
      .map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    downloadFile(
      new Blob([csv], { type: 'text/csv;charset=utf-8' }),
      `INZAN_Rep_Performance_${range}.csv`
    );
  };

  const quotaBars: Array<{
    label: string;
    actual: number;
    target: number;
    colorClass: string;
  }> = [
    {
      label: 'Total Revenue',
      actual: categoryQuota.totalLe,
      target: resolvedTargets.total,
      colorClass: 'bg-emerald-500',
    },
    {
      label: 'Memberships',
      actual: categoryQuota.membershipsLe,
      target: resolvedTargets.memberships,
      colorClass: 'bg-sky-500',
    },
    {
      label: 'Personal Training (PT)',
      actual: categoryQuota.ptLe,
      target: resolvedTargets.pt,
      colorClass: 'bg-amber-500',
    },
    {
      label: 'Classes & SGF / MMA',
      actual: categoryQuota.classesLe,
      target: resolvedTargets.classes,
      colorClass: 'bg-purple-500',
    },
  ];

  return (
    <div className="space-y-4">
      {/* Range Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex flex-wrap rounded-xl border bg-muted/50 p-1 gap-0.5">
          {RANGE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setRange(opt.id)}
              className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer transition ${
                range === opt.id
                  ? 'bg-emerald-600 text-white'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <Button type="button" variant="outline" size="sm" onClick={handleExportCsv}>
          <Download className="h-3.5 w-3.5 mr-1.5" />
          Export Source ROI CSV
        </Button>
      </div>

      {/* 3-Tab Sub-Navigation (keeps each Analytics view calm and scannable) */}
      <div data-tour="sales-analytics-tabs" className="inline-flex flex-wrap rounded-xl border border-border bg-muted/40 p-1 gap-1">
        {(
          [
            { id: 'overview', label: 'Overview' },
            { id: 'team', label: 'Team & Reps' },
            { id: 'pipeline', label: 'Pipeline & Sources' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setAnalyticsTab(tab.id)}
            className={`px-3.5 py-2 min-h-[38px] rounded-lg text-xs font-bold cursor-pointer transition-colors ${
              analyticsTab === tab.id
                ? 'bg-background text-foreground shadow-sm border border-border/80'
                : 'text-muted-foreground hover:text-foreground border border-transparent'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {analyticsTab === 'overview' && (
      <div className="space-y-4">
      {/* Executive KPI Header Strip */}
      <MoMKpiHeaderStrip
        mom={momSummary}
        avgDealSizeLe={analytics.avgDealSizeLe}
        avgDaysToConvert={analytics.avgDaysToConvert}
        newRevenueLe={analytics.newRevenueLe}
        renewalRevenueLe={analytics.renewalRevenueLe}
        revenueLabelPrefix={canViewFullRevenue ? 'Sales' : 'My Revenue'}
      />

      {/* Visual Gauges & Individual Target Trackers */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <TargetSpeedometerGauge
          title={canViewFullRevenue ? (repUser ? `${repUser.name} Monthly Target` : 'Club Monthly Target') : 'My Personal Monthly Target'}
          actualLe={categoryQuota.totalLe}
          targetLe={resolvedTargets.total}
        />
        <NewVsRenewalArcGauge
          newRevenueLe={analytics.newRevenueLe}
          renewalRevenueLe={analytics.renewalRevenueLe}
        />
        <IndividualTargetTrackerBars
          trackers={individualTrackers}
          onInspectRep={onInspectRep}
        />
      </div>

      {/* Persisted Monthly Quota Scoreboard + What-If Simulator + Speed-to-Lead SLA */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Card className="lg:col-span-8 border-emerald-500/30">
          <CardHeader className="pb-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-sm flex items-center gap-2">
                  <Target className="h-4 w-4 text-emerald-400" />
                  Monthly Quota Scoreboard ({categoryQuota.monthKey})
                  <Badge variant="outline" className="text-[10px]">
                    {resolvedTargets.source}
                  </Badge>
                </CardTitle>
                <CardDescription className="text-xs">
                  Category quota breakdown &amp; live What-If Deal Simulator to hit 100% and 120% bonus
                </CardDescription>
              </div>

              {isManagerView && repUser && onUpdateUserTarget && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setEditingTarget((v) => !v)}
                  className="h-7 text-xs"
                >
                  <Edit3 className="h-3 w-3 mr-1" />
                  {editingTarget ? 'Cancel' : 'Set Official Target'}
                </Button>
              )}
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {editingTarget && repUser && (
              <div className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-3 space-y-2.5">
                <div className="text-xs font-bold text-amber-400">
                  Set Official Monthly Quota for {repUser.name} ({categoryQuota.monthKey})
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div>
                    <label className="text-[10px] font-bold text-muted-foreground">Total (LE)</label>
                    <Input
                      type="number"
                      value={targetTotalDraft}
                      onChange={(e) => setTargetTotalDraft(e.target.value)}
                      className="h-8 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-muted-foreground">Memberships</label>
                    <Input
                      type="number"
                      value={targetMemDraft}
                      onChange={(e) => setTargetMemDraft(e.target.value)}
                      className="h-8 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-muted-foreground">PT Target</label>
                    <Input
                      type="number"
                      value={targetPtDraft}
                      onChange={(e) => setTargetPtDraft(e.target.value)}
                      className="h-8 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-muted-foreground">Classes/SGF</label>
                    <Input
                      type="number"
                      value={targetClassesDraft}
                      onChange={(e) => setTargetClassesDraft(e.target.value)}
                      className="h-8 text-xs font-mono"
                    />
                  </div>
                </div>
                <div className="flex justify-end">
                  <Button
                    type="button"
                    size="sm"
                    disabled={savingTarget}
                    onClick={() => void handleSaveOfficialTarget()}
                    className="h-8 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
                  >
                    <Save className="h-3.5 w-3.5 mr-1" />
                    {savingTarget ? 'Saving...' : 'Save Quota to Database'}
                  </Button>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
              <div className="md:col-span-7 space-y-2.5">
                {quotaBars.map((bar) => {
                  const pct =
                    bar.target > 0 ? Math.min(100, Math.round((bar.actual / bar.target) * 100)) : 0;
                  return (
                    <div key={bar.label} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold">{bar.label}</span>
                        <span className="font-mono text-[11px]">
                          <strong>{bar.actual.toLocaleString()}</strong>
                          {bar.target > 0 ? ` / ${bar.target.toLocaleString()} LE (${pct}%)` : ' LE'}
                        </span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${bar.colorClass}`}
                          style={{
                            width: `${bar.target > 0 ? Math.max(bar.actual > 0 ? 3 : 0, pct) : bar.actual > 0 ? 100 : 0}%`,
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="md:col-span-5 rounded-xl border border-border bg-muted/30 p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    What-If Deal Simulator
                  </span>
                  <Badge
                    className={`text-[10px] font-bold ${
                      quotaWhatIf.paceStatus === 'ahead'
                        ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40'
                        : quotaWhatIf.paceStatus === 'on_track'
                        ? 'bg-sky-500/20 text-sky-400 border-sky-500/40'
                        : 'bg-rose-500/20 text-rose-400 border-rose-500/40'
                    }`}
                  >
                    {quotaWhatIf.paceStatus === 'ahead'
                      ? 'Ahead of Pace'
                      : quotaWhatIf.paceStatus === 'on_track'
                      ? 'On Track'
                      : 'Behind Pace'}{' '}
                    ({quotaWhatIf.achievementPct}% vs {quotaWhatIf.expectedPctToday}%)
                  </Badge>
                </div>

                {quotaWhatIf.remainingTo100Le > 0 ? (
                  <>
                    <div className="text-xs text-muted-foreground">
                      Gap to 100%:{' '}
                      <strong className="text-amber-400 font-mono">
                        {quotaWhatIf.remainingTo100Le.toLocaleString()} LE
                      </strong>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5 text-center">
                      <div className="rounded-lg border border-border bg-background/80 p-1.5">
                        <div className="text-sm font-black text-emerald-400 font-mono">
                          {quotaWhatIf.annualsNeeded}
                        </div>
                        <div className="text-[10px] text-muted-foreground">Annuals (18k)</div>
                      </div>
                      <div className="rounded-lg border border-border bg-background/80 p-1.5">
                        <div className="text-sm font-black text-sky-400 font-mono">
                          {quotaWhatIf.sixMonthsNeeded}
                        </div>
                        <div className="text-[10px] text-muted-foreground">6-Month (11k)</div>
                      </div>
                      <div className="rounded-lg border border-border bg-background/80 p-1.5">
                        <div className="text-sm font-black text-amber-400 font-mono">
                          {quotaWhatIf.ptPacksNeeded}
                        </div>
                        <div className="text-[10px] text-muted-foreground">PT Packs (7.5k)</div>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="text-xs font-bold text-emerald-400">
                    100% Quota Achieved! Remaining for 120% Elite Bonus:{' '}
                    {quotaWhatIf.remainingTo120Le.toLocaleString()} LE
                  </div>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        {/* First-Call Response Speed Card */}
        <Card className="lg:col-span-4 border-sky-500/30">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <Zap className="h-4 w-4 text-sky-400" />
              First-Call Speed
            </CardTitle>
            <CardDescription className="text-xs">
              First response speed from lead capture to first call attempt
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-xl border border-border bg-muted/30 p-2.5">
                <div className="text-[10px] uppercase font-bold text-muted-foreground">Avg First Call</div>
                <div className="text-xl font-black text-sky-400 font-mono">
                  {speedSla.avgFirstResponseHours}h
                </div>
                <div className="text-[10px] text-muted-foreground">
                  Median: {speedSla.medianFirstResponseHours}h
                </div>
              </div>
              <div className="rounded-xl border border-border bg-muted/30 p-2.5">
                <div className="text-[10px] uppercase font-bold text-muted-foreground">Called &lt; 1 Hour</div>
                <div className="text-xl font-black text-emerald-400 font-mono">
                  {speedSla.pctUnder1Hour}%
                </div>
                <div className="text-[10px] text-muted-foreground">
                  &lt; 24h: {speedSla.pctUnder24Hours}% ({speedSla.measuredCount} leads)
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 flex items-center justify-between text-xs">
              <span className="font-semibold text-rose-300">Open Untouched &gt; 24h</span>
              <Badge className="bg-rose-500/20 text-rose-300 border-rose-500/40 font-mono">
                {speedSla.untouchedOver24hCount} leads
              </Badge>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 6-Month Historical Cohort & Revenue Trends */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">6-Month Revenue Mix (New Sales vs Renewals)</CardTitle>
            <CardDescription className="text-xs">
              Real cash collected across the last 6 calendar months
            </CardDescription>
          </CardHeader>
          <CardContent className="h-64 px-2">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={multiMonthTrends}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis
                  tick={{ fontSize: 10 }}
                  width={52}
                  tickFormatter={(v: number) =>
                    v >= 1_000_000
                      ? `${(v / 1_000_000).toFixed(1)}M`
                      : v >= 1_000
                      ? `${Math.round(v / 1_000)}k`
                      : String(Math.round(v))
                  }
                />
                <Tooltip
                  formatter={(value: unknown, name: unknown) => [
                    `${Math.round(Number(value) || 0).toLocaleString()} LE`,
                    String(name ?? ''),
                  ]}
                  contentStyle={{
                    backgroundColor: '#121212',
                    border: '1px solid #2a2a2a',
                    borderRadius: '10px',
                    fontSize: '12px',
                    color: '#f5f5f5',
                  }}
                  itemStyle={{ color: '#f5f5f5' }}
                  labelStyle={{ color: '#e2e8f0', fontWeight: 700 }}
                />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Bar dataKey="newRevenueLe" name="New Sales (LE)" stackId="rev" fill="#10b981" radius={[0, 0, 0, 0]} />
                <Bar dataKey="renewalRevenueLe" name="Renewals (LE)" stackId="rev" fill="#f59e0b" radius={[5, 5, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">6-Month Lead Volume vs Conversions</CardTitle>
            <CardDescription className="text-xs">
              Monthly lead generation compared against closed memberships
            </CardDescription>
          </CardHeader>
          <CardContent className="h-64 px-2">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={multiMonthTrends}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 10 }} width={36} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#121212',
                    border: '1px solid #2a2a2a',
                    borderRadius: '10px',
                    fontSize: '12px',
                    color: '#f5f5f5',
                  }}
                  itemStyle={{ color: '#f5f5f5' }}
                  labelStyle={{ color: '#e2e8f0', fontWeight: 700 }}
                />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Bar dataKey="leadsCreated" name="Leads Created" fill="#3b82f6" radius={[5, 5, 0, 0]} />
                <Bar dataKey="leadsConverted" name="Converted" fill="#22c55e" radius={[5, 5, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      </div>
      </div>
      )}

      {analyticsTab === 'team' && (
      <div className="space-y-4">
      {isManagerView ? (
        <>
          {/* Transposed Sales Comparator */}
          <ZohoSalesComparatorGrid
            reps={repMatrix}
            onInspectRep={onInspectRep}
            canViewRevenueBreakdown={canViewFullRevenue}
          />

          {/* Rep-vs-Rep Side-by-Side Performance Matrix */}
          {repMatrix.length > 0 && (
            <Card>
              <CardHeader className="pb-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle className="text-sm flex items-center gap-2">
                      <Users className="h-4 w-4 text-emerald-400" />
                      Rep-vs-Rep Side-by-Side Performance Matrix ({range.toUpperCase()})
                    </CardTitle>
                    <CardDescription className="text-xs">
                      Click any column header to sort · Click Inspect to open that rep&apos;s pipeline &amp; calls
                    </CardDescription>
                  </div>
                  <Button type="button" variant="outline" size="sm" onClick={handleExportRepMatrixCsv}>
                    <Download className="h-3.5 w-3.5 mr-1.5" />
                    Export Rep Matrix CSV
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="p-0 max-h-96 overflow-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="text-xs">Sales Rep</TableHead>
                      <TableHead className="text-xs text-right">Open Leads</TableHead>
                      <TableHead
                        className="text-xs text-right cursor-pointer select-none"
                        onClick={() => handleSortRepCol('untouched24h')}
                      >
                        <span className="inline-flex items-center gap-1">
                          Untouched &gt;24h <ArrowUpDown className="h-3 w-3" />
                        </span>
                      </TableHead>
                      <TableHead className="text-xs text-right">Calls Today</TableHead>
                      <TableHead
                        className="text-xs text-right cursor-pointer select-none"
                        onClick={() => handleSortRepCol('callsInRange')}
                      >
                        <span className="inline-flex items-center gap-1">
                          Calls Period <ArrowUpDown className="h-3 w-3" />
                        </span>
                      </TableHead>
                      <TableHead
                        className="text-xs text-right cursor-pointer select-none"
                        onClick={() => handleSortRepCol('answerRatePct')}
                      >
                        <span className="inline-flex items-center gap-1">
                          Answer % <ArrowUpDown className="h-3 w-3" />
                        </span>
                      </TableHead>
                      <TableHead
                        className="text-xs text-right cursor-pointer select-none"
                        onClick={() => handleSortRepCol('convertedCount')}
                      >
                        <span className="inline-flex items-center gap-1">
                          Converted <ArrowUpDown className="h-3 w-3" />
                        </span>
                      </TableHead>
                      <TableHead
                        className="text-xs text-right cursor-pointer select-none"
                        onClick={() => handleSortRepCol('conversionRatePct')}
                      >
                        <span className="inline-flex items-center gap-1">
                          Conv % <ArrowUpDown className="h-3 w-3" />
                        </span>
                      </TableHead>
                      {canViewFullRevenue && (
                        <>
                          <TableHead
                            className="text-xs text-right cursor-pointer select-none"
                            onClick={() => handleSortRepCol('totalRevenueLe')}
                          >
                            <span className="inline-flex items-center gap-1">
                              Total Rev (LE) <ArrowUpDown className="h-3 w-3" />
                            </span>
                          </TableHead>
                          <TableHead
                            className="text-xs text-right cursor-pointer select-none"
                            onClick={() => handleSortRepCol('avgTicketLe')}
                          >
                            <span className="inline-flex items-center gap-1">
                              Avg Ticket <ArrowUpDown className="h-3 w-3" />
                            </span>
                          </TableHead>
                          <TableHead
                            className="text-xs text-right cursor-pointer select-none"
                            onClick={() => handleSortRepCol('memberDebtLe')}
                          >
                            <span className="inline-flex items-center gap-1">
                              Debt Due <ArrowUpDown className="h-3 w-3" />
                            </span>
                          </TableHead>
                        </>
                      )}
                      {onInspectRep && <TableHead className="text-xs text-right">Action</TableHead>}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {repMatrix.map((row) => (
                      <TableRow key={row.repId}>
                        <TableCell className="text-xs font-bold">{row.repName}</TableCell>
                        <TableCell className="text-xs text-right font-mono">{row.assignedLeads}</TableCell>
                        <TableCell className="text-xs text-right font-mono">
                          {row.untouched24h > 0 ? (
                            <Badge className="bg-rose-500/15 text-rose-400 border-rose-500/35 text-[10px]">
                              {row.untouched24h}
                            </Badge>
                          ) : (
                            <span className="text-emerald-400">0</span>
                          )}
                        </TableCell>
                        <TableCell className="text-xs text-right font-mono">{row.callsToday}</TableCell>
                        <TableCell className="text-xs text-right font-mono">{row.callsInRange}</TableCell>
                        <TableCell className="text-xs text-right font-mono">{row.answerRatePct}%</TableCell>
                        <TableCell className="text-xs text-right font-mono font-bold text-emerald-400">
                          {row.convertedCount}
                        </TableCell>
                        <TableCell className="text-xs text-right font-mono">{row.conversionRatePct}%</TableCell>
                        {canViewFullRevenue && (
                          <>
                            <TableCell className="text-xs text-right font-mono font-black text-amber-400">
                              {row.totalRevenueLe.toLocaleString()}
                            </TableCell>
                            <TableCell className="text-xs text-right font-mono">
                              {row.avgTicketLe.toLocaleString()}
                            </TableCell>
                            <TableCell className="text-xs text-right font-mono text-orange-400">
                              {row.memberDebtLe.toLocaleString()}
                            </TableCell>
                          </>
                        )}
                        {onInspectRep && (
                          <TableCell className="text-right">
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="h-7 px-2 text-[11px]"
                              onClick={() => onInspectRep(row.repId)}
                            >
                              <Eye className="h-3 w-3 mr-1" /> Inspect
                            </Button>
                          </TableCell>
                        )}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}
        </>
      ) : (
        <Card className="border-border/70 bg-muted/20">
          <CardContent className="p-3.5 text-xs text-muted-foreground flex items-center gap-2">
            <Users className="h-4 w-4 text-amber-400 shrink-0" />
            <span>Team comparison &amp; other sales reps&apos; numbers are restricted to the Sales Manager.</span>
          </CardContent>
        </Card>
      )}
      </div>
      )}

      {analyticsTab === 'pipeline' && (
      <div className="space-y-4">
      {/* Pipeline Funnel & Open Pipeline Probability Histogram */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <TrapezoidStageFunnel steps={analytics.funnelSteps} />
        <ProbabilityHistogramChart data={probHistogram} />
      </div>

      {/* Color-Intensity Monthly Activity Heatmaps */}
      <ActivityHeatmapGrid ownerHeatmap={ownerHeatmap} sourceHeatmap={sourceHeatmap} />

      {/* Lead Source ROI Table + Chart */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Card className="lg:col-span-7">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-amber-400" />
              Lead Source ROI Matrix
            </CardTitle>
            <CardDescription className="text-xs">
              Which marketing channels produce real cash and conversions (not just raw clicks)
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0 max-h-80 overflow-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-xs">Source</TableHead>
                  <TableHead className="text-xs text-right">Leads</TableHead>
                  <TableHead className="text-xs text-right">Contacted</TableHead>
                  <TableHead className="text-xs text-right">Converted</TableHead>
                  <TableHead className="text-xs text-right">Conv %</TableHead>
                  <TableHead className="text-xs text-right">Revenue (LE)</TableHead>
                  <TableHead className="text-xs text-right">LE / Lead</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {analytics.sourceRoi.map((row) => (
                  <TableRow key={row.source}>
                    <TableCell className="text-xs font-bold">{row.source}</TableCell>
                    <TableCell className="text-xs text-right font-mono">{row.leads}</TableCell>
                    <TableCell className="text-xs text-right font-mono">{row.contacted}</TableCell>
                    <TableCell className="text-xs text-right font-mono text-emerald-400 font-bold">
                      {row.converted}
                    </TableCell>
                    <TableCell className="text-xs text-right font-mono">
                      {row.conversionRatePct}%
                    </TableCell>
                    <TableCell className="text-xs text-right font-black text-amber-400 font-mono">
                      {row.revenueLe.toLocaleString()}
                    </TableCell>
                    <TableCell className="text-xs text-right font-mono text-muted-foreground">
                      {row.revenuePerLeadLe.toLocaleString()}
                    </TableCell>
                  </TableRow>
                ))}
                {analytics.sourceRoi.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={7} className="text-center text-xs text-muted-foreground py-8">
                      No leads in this period.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        {/* Best Calling Hours Answer Rate */}
        <Card className="lg:col-span-5">
          <CardHeader className="pb-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-sm">Best Calling Hours (Pickup %)</CardTitle>
                <CardDescription className="text-xs">
                  Hours of the day when leads answer your calls the most
                </CardDescription>
              </div>
              {bestCallHour && (
                <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/35 text-[10px] font-mono">
                  Peak: {bestCallHour.hourLabel} ({bestCallHour.answerRatePct}%)
                </Badge>
              )}
            </div>
          </CardHeader>
          <CardContent className="h-72 px-2">
            {analytics.hourlyPickupStats.every((h) => !h.totalCalls) ? (
              <div className="h-full flex items-center justify-center text-xs text-muted-foreground text-center px-4">
                No calling-hour data recorded in this period.
              </div>
            ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={analytics.hourlyPickupStats}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                <XAxis dataKey="hourLabel" tick={{ fontSize: 10 }} />
                <YAxis unit="%" domain={[0, 100]} tick={{ fontSize: 10 }} width={38} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#121212',
                    border: '1px solid #2a2a2a',
                    borderRadius: '10px',
                    fontSize: '12px',
                    color: '#f5f5f5',
                  }}
                  itemStyle={{ color: '#f5f5f5' }}
                  labelStyle={{ color: '#e2e8f0', fontWeight: 700 }}
                />
                <Bar dataKey="answerRatePct" name="Answer Rate %" fill="#10b981" radius={[5, 5, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Package Mix & Out of Selection Loss Reasons */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Revenue by Package Tier</CardTitle>
            <CardDescription className="text-xs">
              Annual vs 6-Month vs PT vs SGF breakdown
            </CardDescription>
          </CardHeader>
          <CardContent className="h-60 px-2">
            {analytics.packageMix.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-muted-foreground">
                No settled payments in this date range.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={analytics.packageMix}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                  <XAxis dataKey="tier" tick={{ fontSize: 11 }} />
                  <YAxis
                    tick={{ fontSize: 10 }}
                    width={52}
                    tickFormatter={(v: number) =>
                      v >= 1_000_000
                        ? `${(v / 1_000_000).toFixed(1)}M`
                        : v >= 1_000
                        ? `${Math.round(v / 1_000)}k`
                        : String(Math.round(v))
                    }
                  />
                  <Tooltip
                    formatter={(value: unknown, name: unknown) => [
                      `${Math.round(Number(value) || 0).toLocaleString()} LE`,
                      String(name ?? ''),
                    ]}
                    contentStyle={{
                      backgroundColor: '#121212',
                      border: '1px solid #2a2a2a',
                      borderRadius: '10px',
                      fontSize: '12px',
                      color: '#f5f5f5',
                    }}
                    itemStyle={{ color: '#f5f5f5' }}
                    labelStyle={{ color: '#e2e8f0', fontWeight: 700 }}
                  />
                  <Bar dataKey="revenueLe" name="Revenue (LE)" radius={[6, 6, 0, 0]}>
                    {analytics.packageMix.map((entry, idx) => (
                      <Cell key={entry.tier} fill={PACKAGE_COLORS[idx % PACKAGE_COLORS.length]} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <AlertOctagon className="h-4 w-4 text-rose-400" />
              Why Leads Moved to Out of Selection / Lost
            </CardTitle>
            <CardDescription className="text-xs">
              Track objection &amp; disqualification drivers across this period
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5 max-h-60 overflow-auto">
            {analytics.lossReasons.length === 0 ? (
              <div className="py-12 text-center text-xs text-muted-foreground">
                No Out of Selection / Lost leads recorded in this period.
              </div>
            ) : (
              analytics.lossReasons.map((item) => (
                <div key={item.reason} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold">{item.reason}</span>
                    <span className="font-mono text-muted-foreground">
                      {item.count} ({item.pct}%)
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                    <div
                      className="h-full bg-slate-500 rounded-full"
                      style={{ width: `${item.pct}%` }}
                    />
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
      </div>
      )}
    </div>
  );
};

export default SalesAnalyticsPanel;
