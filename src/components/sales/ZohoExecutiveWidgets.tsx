import React, { useState } from 'react';
import {
  TrendingUp,
  TrendingDown,
  Gauge,
  PieChart as PieIcon,
  Target,
  Filter,
  BarChart2,
  Users,
  Grid,
  Eye,
} from 'lucide-react';
import {
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  LabelList,
} from 'recharts';
import type {
  FunnelStep,
  IndividualTargetRow,
  MoMKpiSummary,
  OwnerHeatmapData,
  ProbabilityBandRow,
  RepPerformanceRow,
  SourceHeatmapData,
} from '../../utils/salesAnalyticsEngine';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

/* ============================================================================
 * 1. Zoho Top MoM KPI Header Strip (with ▲/▼ Month-over-Month deltas)
 * ========================================================================== */
interface MoMKpiHeaderStripProps {
  mom: MoMKpiSummary;
  avgDealSizeLe: number;
  avgDaysToConvert: number;
  newRevenueLe: number;
  renewalRevenueLe: number;
  revenueLabelPrefix?: string;
}

export const MoMKpiHeaderStrip: React.FC<MoMKpiHeaderStripProps> = ({
  mom,
  avgDealSizeLe,
  avgDaysToConvert,
  newRevenueLe,
  renewalRevenueLe,
  revenueLabelPrefix = 'Sales',
}) => {
  const DeltaPill: React.FC<{ value: number; suffix?: string }> = ({ value, suffix = '%' }) => {
    const isUp = value >= 0;
    return (
      <span
        className={`inline-flex items-center gap-0.5 text-[11px] font-extrabold font-mono ${
          isUp ? 'text-emerald-400' : 'text-rose-400'
        }`}
      >
        {isUp ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
        {isUp ? '+' : ''}
        {value}
        {suffix}
      </span>
    );
  };

  return (
    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
      <Card className="border-emerald-500/30 bg-emerald-500/5">
        <CardContent className="p-3.5 space-y-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
            {revenueLabelPrefix} ({mom.thisMonthLabel})
          </div>
          <div className="flex items-baseline justify-between gap-1.5">
            <span className="text-xl font-black text-emerald-400 tabular-nums">
              {mom.revenueThisMonthLe.toLocaleString()} <span className="text-[11px]">LE</span>
            </span>
            <DeltaPill value={mom.revenueDeltaPct} />
          </div>
          <div className="text-[10px] text-muted-foreground">
            {mom.lastMonthLabel}: {mom.revenueLastMonthLe.toLocaleString()} LE
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-3.5 space-y-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
            Deals Closed
          </div>
          <div className="flex items-baseline justify-between gap-1.5">
            <span className="text-xl font-black tabular-nums">{mom.dealsThisMonth}</span>
            <DeltaPill value={mom.dealsDeltaPct} />
          </div>
          <div className="text-[10px] text-muted-foreground">
            {mom.lastMonthLabel}: {mom.dealsLastMonth} · Leads: {mom.leadsThisMonth}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-3.5 space-y-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
            Win Rate ({mom.thisMonthLabel})
          </div>
          <div className="flex items-baseline justify-between gap-1.5">
            <span className="text-xl font-black text-sky-400 tabular-nums">
              {mom.winRateThisMonthPct}%
            </span>
            <DeltaPill value={mom.winRateDeltaPts} suffix=" pts" />
          </div>
          <div className="text-[10px] text-muted-foreground">
            {mom.lastMonthLabel}: {mom.winRateLastMonthPct}%
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-3.5 space-y-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
            Avg Deal Size
          </div>
          <div className="text-xl font-black text-amber-400 tabular-nums">
            {avgDealSizeLe.toLocaleString()} <span className="text-[11px]">LE</span>
          </div>
          <div className="text-[10px] text-muted-foreground">
            New: {newRevenueLe.toLocaleString()} · Ren: {renewalRevenueLe.toLocaleString()}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-3.5 space-y-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
            Avg Sales Cycle
          </div>
          <div className="text-xl font-black text-purple-400 tabular-nums">
            {avgDaysToConvert} <span className="text-xs font-bold">days</span>
          </div>
          <div className="text-[10px] text-muted-foreground">
            From lead capture to paid
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-3.5 space-y-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
            Avg Activity / Lead
          </div>
          <div className="text-xl font-black tabular-nums">{mom.avgActivityPerLead}</div>
          <div className="text-[10px] text-muted-foreground">
            Calls, WhatsApp &amp; notes/lead
          </div>
        </CardContent>
      </Card>
    </div>
  );
};

/* ============================================================================
 * 2. Zoho Monthly Revenue Speedometer Gauge (180° SVG Dial + Needle)
 * ========================================================================== */
interface TargetSpeedometerGaugeProps {
  title?: string;
  actualLe: number;
  targetLe: number;
}

export const TargetSpeedometerGauge: React.FC<TargetSpeedometerGaugeProps> = ({
  title = 'Monthly Revenue Target',
  actualLe,
  targetLe,
}) => {
  const safeTarget = Math.max(1, targetLe);
  const rawPct = Math.round((actualLe / safeTarget) * 100);
  const clampedForAngle = Math.max(0, Math.min(120, (actualLe / safeTarget) * 100));
  // Map 0..120% onto -90deg..+90deg
  const needleDeg = -90 + (clampedForAngle / 120) * 180;
  const remainingLe = Math.max(0, safeTarget - actualLe);
  const progressFraction = Math.min(1, actualLe / safeTarget);
  const arcLen = 220; // approx semicircle circumference for r=70 -> pi*70 = 219.91

  return (
    <Card className="border-amber-500/30">
      <CardHeader className="pb-1">
        <CardTitle className="text-sm flex items-center gap-2">
          <Gauge className="h-4 w-4 text-amber-400" />
          {title}
        </CardTitle>
        <CardDescription className="text-xs">
          Live target speedometer ({rawPct}% achieved)
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col items-center pt-2 pb-4">
        <svg viewBox="0 0 200 120" className="w-56 h-32 overflow-visible">
          {/* Background track arc */}
          <path
            d="M 30 100 A 70 70 0 0 1 170 100"
            fill="none"
            stroke="rgba(255,255,255,0.10)"
            strokeWidth="14"
            strokeLinecap="round"
          />
          {/* Progress colored arc */}
          <path
            d="M 30 100 A 70 70 0 0 1 170 100"
            fill="none"
            stroke={rawPct >= 100 ? '#10b981' : rawPct >= 65 ? '#f59e0b' : '#3b82f6'}
            strokeWidth="14"
            strokeLinecap="round"
            strokeDasharray={`${Math.round(arcLen * progressFraction)} ${arcLen}`}
          />
          {/* Needle */}
          <g transform={`translate(100,100) rotate(${needleDeg})`}>
            <polygon points="-4,0 0,-62 4,0" fill="#f43f5e" />
            <circle cx="0" cy="0" r="7" fill="#e2e8f0" />
          </g>
          <text x="20" y="116" fill="#94a3b8" fontSize="9" textAnchor="middle">
            0
          </text>
          <text x="174" y="116" fill="#94a3b8" fontSize="9" textAnchor="middle">
            {Math.round(safeTarget / 1000)}k
          </text>
        </svg>

        <div className="text-center space-y-0.5 -mt-2">
          <div className="text-lg font-black text-amber-400 font-mono">
            {Math.round(actualLe).toLocaleString()} LE
          </div>
          <div className="text-[11px] text-muted-foreground">
            {remainingLe > 0
              ? `Remaining: ${remainingLe.toLocaleString()} LE to ${safeTarget.toLocaleString()} LE`
              : `Target Cleared! (+${Math.round(actualLe - safeTarget).toLocaleString()} LE over)`}
          </div>
        </div>
      </CardContent>
    </Card>
  );
};

/* ============================================================================
 * 3. Zoho Semi-Circle Gauge: New Memberships vs Renewals Revenue Share
 * ========================================================================== */
interface NewVsRenewalArcGaugeProps {
  newRevenueLe: number;
  renewalRevenueLe: number;
}

export const NewVsRenewalArcGauge: React.FC<NewVsRenewalArcGaugeProps> = ({
  newRevenueLe,
  renewalRevenueLe,
}) => {
  const total = newRevenueLe + renewalRevenueLe;
  const newPct = total > 0 ? Math.round((newRevenueLe / total) * 1000) / 10 : 0;
  const renPct = total > 0 ? Math.round((100 - newPct) * 10) / 10 : 0;
  const chartData =
    total > 0
      ? [
          { name: 'New Sales', value: newRevenueLe, color: '#10b981' },
          { name: 'Renewals', value: renewalRevenueLe, color: '#3b82f6' },
        ]
      : [{ name: 'No Revenue', value: 1, color: '#334155' }];

  return (
    <Card>
      <CardHeader className="pb-1">
        <CardTitle className="text-sm flex items-center gap-2">
          <PieIcon className="h-4 w-4 text-emerald-400" />
          New Sales vs Renewals Mix
        </CardTitle>
        <CardDescription className="text-xs">
          Revenue split between brand-new signups &amp; recurring renewals
        </CardDescription>
      </CardHeader>
      <CardContent className="pt-1 pb-3">
        <div className="relative h-36">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={chartData}
                dataKey="value"
                nameKey="name"
                cx="50%"
                cy="82%"
                startAngle={180}
                endAngle={0}
                innerRadius="64%"
                outerRadius="95%"
                paddingAngle={2}
                stroke="none"
              >
                {chartData.map((entry) => (
                  <Cell key={entry.name} fill={entry.color} />
                ))}
              </Pie>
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
            </PieChart>
          </ResponsiveContainer>
          <div className="absolute inset-x-0 bottom-3 text-center pointer-events-none">
            <div className="text-xl font-black font-mono text-foreground">
              {Math.round(total).toLocaleString()} LE
            </div>
            <div className="text-[10px] text-muted-foreground">Settled Revenue</div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 pt-1 text-xs">
          <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 flex items-center justify-between">
            <span className="font-semibold text-emerald-300">New ({newPct}%)</span>
            <span className="font-mono font-bold">{Math.round(newRevenueLe).toLocaleString()}</span>
          </div>
          <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 py-1.5 flex items-center justify-between">
            <span className="font-semibold text-sky-300">Renew ({renPct}%)</span>
            <span className="font-mono font-bold">{Math.round(renewalRevenueLe).toLocaleString()}</span>
          </div>
        </div>
      </CardContent>
    </Card>
  );
};

/* ============================================================================
 * 4. Zoho Individual Target Tracker Bars (Bullet bars with Vertical Target Line)
 * ========================================================================== */
interface IndividualTargetTrackerBarsProps {
  trackers: IndividualTargetRow[];
  onInspectRep?: (repId: string) => void;
}

export const IndividualTargetTrackerBars: React.FC<IndividualTargetTrackerBarsProps> = ({
  trackers,
  onInspectRep,
}) => {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm flex items-center gap-2">
          <Target className="h-4 w-4 text-sky-400" />
          Individual Target Tracker
        </CardTitle>
        <CardDescription className="text-xs">
          Per-rep monthly progress vs official quota marker line
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 max-h-56 overflow-y-auto pr-1">
        {trackers.length === 0 ? (
          <div className="py-8 text-center text-xs text-muted-foreground">
            No active sales reps found.
          </div>
        ) : (
          trackers.map((row) => {
            const initials = row.repName
              .split(/\s+/)
              .slice(0, 2)
              .map((w) => w[0]?.toUpperCase() || '')
              .join('');
            const maxScale = Math.max(row.targetLe * 1.15, row.actualLe * 1.05, 1);
            const barWidthPct = Math.min(100, Math.round((row.actualLe / maxScale) * 100));
            const targetLinePct = Math.min(96, Math.round((row.targetLe / maxScale) * 100));

            return (
              <div key={row.repId} className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <button
                    type="button"
                    onClick={() => onInspectRep?.(row.repId)}
                    className={`inline-flex items-center gap-1.5 font-bold min-w-0 ${
                      onInspectRep ? 'hover:text-emerald-400 cursor-pointer' : ''
                    }`}
                  >
                    <span className="h-5 w-5 rounded-full bg-sky-500/20 border border-sky-500/40 text-sky-300 text-[9px] font-black inline-flex items-center justify-center shrink-0">
                      {initials || 'R'}
                    </span>
                    <span className="truncate max-w-[125px]">{row.repName}</span>
                  </button>
                  <span className="font-mono text-muted-foreground shrink-0">
                    <strong className="text-foreground">{row.actualLe.toLocaleString()}</strong> / {row.targetLe.toLocaleString()} LE ({row.pct}%)
                  </span>
                </div>

                <div className="relative h-3.5 w-full rounded-full bg-muted/60 overflow-hidden flex items-center">
                  <div
                    className={`h-full rounded-full transition-all ${
                      row.pct >= 100
                        ? 'bg-emerald-500'
                        : row.pct >= 65
                        ? 'bg-sky-500'
                        : 'bg-amber-500'
                    }`}
                    style={{ width: `${Math.max(row.actualLe > 0 ? 4 : 0, barWidthPct)}%` }}
                  />
                  {/* Vertical Target Marker */}
                  <div
                    className="absolute top-0 bottom-0 w-0.5 bg-white/90 shadow"
                    style={{ left: `${targetLinePct}%` }}
                    title={`Target: ${row.targetLe.toLocaleString()} LE`}
                  />
                </div>
              </div>
            );
          })
        )}
      </CardContent>
    </Card>
  );
};

/* ============================================================================
 * 5. Zoho Tapered Trapezoid Pipeline Funnel (True Visual Funnel + Callout Lines)
 * ========================================================================== */
interface TrapezoidStageFunnelProps {
  steps: FunnelStep[];
}

const FUNNEL_PALETTE = ['#10b981', '#06b6d4', '#3b82f6', '#f59e0b', '#22c55e'];

export const TrapezoidStageFunnel: React.FC<TrapezoidStageFunnelProps> = ({ steps }) => {
  const topCount = Math.max(1, steps[0]?.count || 1);
  const svgHeight = Math.max(220, steps.length * 46);
  const centerX = 140;
  const maxHalfWidth = 115;

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm flex items-center gap-2">
          <Filter className="h-4 w-4 text-emerald-400" />
          Pipeline by Stage Funnel
        </CardTitle>
        <CardDescription className="text-xs">
          Stage drop-off from incoming lead to paying member
        </CardDescription>
      </CardHeader>
      <CardContent>
        {steps.length === 0 ? (
          <div className="py-12 text-center text-xs text-muted-foreground">No funnel data.</div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
            <div className="sm:col-span-7">
              <svg viewBox={`0 0 280 ${svgHeight}`} className="w-full max-h-64">
                {steps.map((step, idx) => {
                  const rowH = 40;
                  const gap = 4;
                  const y1 = idx * (rowH + gap) + 4;
                  const y2 = y1 + rowH;
                  const curRatio = Math.max(0.18, Math.sqrt(step.count / topCount));
                  const nextStep = steps[idx + 1];
                  const nextRatio = nextStep
                    ? Math.max(0.16, Math.sqrt(nextStep.count / topCount))
                    : Math.max(0.14, curRatio * 0.72);

                  const topW = maxHalfWidth * curRatio;
                  const botW = maxHalfWidth * nextRatio;
                  const fill = FUNNEL_PALETTE[idx % FUNNEL_PALETTE.length] || '#10b981';

                  const points = `${centerX - topW},${y1} ${centerX + topW},${y1} ${
                    centerX + botW
                  },${y2} ${centerX - botW},${y2}`;

                  return (
                    <g key={step.id}>
                      <polygon points={points} fill={fill} fillOpacity={0.88} rx={4} />
                      <text
                        x={centerX}
                        y={y1 + rowH / 2 + 4}
                        textAnchor="middle"
                        fill="#ffffff"
                        fontSize="12"
                        fontWeight="800"
                      >
                        {step.count.toLocaleString()}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>

            <div className="sm:col-span-5 space-y-2">
              {steps.map((step, idx) => {
                const color = FUNNEL_PALETTE[idx % FUNNEL_PALETTE.length] || '#10b981';
                return (
                  <div
                    key={step.id}
                    className="flex items-center justify-between gap-2 text-xs border-b border-border/40 pb-1 last:border-b-0"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="h-2.5 w-2.5 rounded-sm shrink-0"
                        style={{ backgroundColor: color }}
                      />
                      <span className="font-semibold truncate">{step.label}</span>
                    </div>
                    <div className="text-right shrink-0 font-mono">
                      <span className="font-black">{step.count}</span>
                      <span className="text-[10px] text-muted-foreground ml-1">
                        ({idx === 0 ? `${step.pctOfTotal}%` : `${step.stepConversionPct}%`})
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
};

/* ============================================================================
 * 6. Zoho Pipeline by Probability Histogram
 * ========================================================================== */
interface ProbabilityHistogramChartProps {
  data: ProbabilityBandRow[];
}

export const ProbabilityHistogramChart: React.FC<ProbabilityHistogramChartProps> = ({ data }) => {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm flex items-center gap-2">
          <BarChart2 className="h-4 w-4 text-cyan-400" />
          Open Pipeline by Close Probability (%)
        </CardTitle>
        <CardDescription className="text-xs">
          Distribution of active leads grouped by predicted close likelihood
        </CardDescription>
      </CardHeader>
      <CardContent className="h-64 px-2">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 20, right: 12, left: 0, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
            <XAxis dataKey="band" tick={{ fontSize: 11 }} />
            <YAxis allowDecimals={false} tick={{ fontSize: 10 }} width={32} />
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
            <Bar dataKey="count" name="Open Leads" radius={[6, 6, 0, 0]}>
              {data.map((entry) => (
                <Cell key={entry.band} fill={entry.color} />
              ))}
              <LabelList
                dataKey="count"
                position="top"
                fill="#e2e8f0"
                fontSize={11}
                fontWeight={700}
              />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </CardContent>
    </Card>
  );
};

/* ============================================================================
 * 7. Zoho Transposed "Sales Comparator" Side-by-Side Rep Grid
 * ========================================================================== */
interface ZohoSalesComparatorGridProps {
  reps: RepPerformanceRow[];
  onInspectRep?: (repId: string) => void;
  canViewRevenueBreakdown?: boolean;
}

export const ZohoSalesComparatorGrid: React.FC<ZohoSalesComparatorGridProps> = ({
  reps,
  onInspectRep,
  canViewRevenueBreakdown = true,
}) => {
  const topReps = reps.slice(0, 6);
  if (topReps.length === 0) return null;

  const allMetricRows: Array<{
    label: string;
    format: (r: RepPerformanceRow) => string;
    highlightBest?: 'high' | 'low';
    raw: (r: RepPerformanceRow) => number;
    isRevenue?: boolean;
  }> = [
    {
      label: 'Total Revenue (LE)',
      format: (r) => `${r.totalRevenueLe.toLocaleString()} LE`,
      highlightBest: 'high',
      raw: (r) => r.totalRevenueLe,
      isRevenue: true,
    },
    {
      label: 'New Sales Revenue',
      format: (r) => `${r.newRevenueLe.toLocaleString()} LE`,
      raw: (r) => r.newRevenueLe,
      isRevenue: true,
    },
    {
      label: 'Renewal Revenue',
      format: (r) => `${r.renewalRevenueLe.toLocaleString()} LE`,
      raw: (r) => r.renewalRevenueLe,
      isRevenue: true,
    },
    {
      label: 'Converted Members',
      format: (r) => String(r.convertedCount),
      highlightBest: 'high',
      raw: (r) => r.convertedCount,
    },
    {
      label: 'Conversion Rate',
      format: (r) => `${r.conversionRatePct}%`,
      highlightBest: 'high',
      raw: (r) => r.conversionRatePct,
    },
    {
      label: 'Open Assigned Leads',
      format: (r) => String(r.assignedLeads),
      raw: (r) => r.assignedLeads,
    },
    {
      label: 'Calls in Period',
      format: (r) => `${r.callsInRange} (${r.callsToday} today)`,
      highlightBest: 'high',
      raw: (r) => r.callsInRange,
    },
    {
      label: 'Answer Rate',
      format: (r) => `${r.answerRatePct}%`,
      highlightBest: 'high',
      raw: (r) => r.answerRatePct,
    },
    {
      label: 'Avg First Response',
      format: (r) => `${r.avgFirstResponseHours} hrs`,
      raw: (r) => r.avgFirstResponseHours,
    },
    {
      label: 'Untouched >24h',
      format: (r) => String(r.untouched24h),
      highlightBest: 'low',
      raw: (r) => r.untouched24h,
    },
    {
      label: 'Avg Ticket Size',
      format: (r) => `${r.avgTicketLe.toLocaleString()} LE`,
      raw: (r) => r.avgTicketLe,
      isRevenue: true,
    },
    {
      label: 'Member Debt Due',
      format: (r) => `${r.memberDebtLe.toLocaleString()} LE`,
      raw: (r) => r.memberDebtLe,
      isRevenue: true,
    },
  ];
  const metricRows = canViewRevenueBreakdown
    ? allMetricRows
    : allMetricRows.filter((row) => !row.isRevenue);

  return (
    <Card className="border-sky-500/30">
      <CardHeader className="pb-2">
        <CardTitle className="text-sm flex items-center gap-2">
          <Users className="h-4 w-4 text-sky-400" />
          Top Rep Comparison (Top {topReps.length} Reps)
        </CardTitle>
        <CardDescription className="text-xs">
          Transposed side-by-side comparison across revenue, call velocity, speed-to-lead &amp; collections
        </CardDescription>
      </CardHeader>
      <CardContent className="overflow-x-auto p-0">
        <table className="w-full text-xs border-collapse">
          <thead>
            <tr className="border-b border-border bg-muted/40">
              <th className="text-left font-bold px-3.5 py-2.5 text-muted-foreground min-w-[165px]">
                Performance Metric
              </th>
              {topReps.map((rep) => (
                <th key={rep.repId} className="text-center font-extrabold px-3 py-2.5 min-w-[130px]">
                  <div className="flex flex-col items-center gap-1">
                    <span className="truncate max-w-[120px]">{rep.repName}</span>
                    {onInspectRep && (
                      <button
                        type="button"
                        onClick={() => onInspectRep(rep.repId)}
                        className="inline-flex items-center gap-1 text-[10px] font-semibold text-sky-400 hover:underline cursor-pointer"
                      >
                        <Eye className="h-2.5 w-2.5" /> Inspect
                      </button>
                    )}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {metricRows.map((mRow, idx) => {
              const vals = topReps.map((r) => mRow.raw(r));
              const bestVal =
                mRow.highlightBest === 'high'
                  ? Math.max(...vals)
                  : mRow.highlightBest === 'low'
                  ? Math.min(...vals)
                  : null;

              return (
                <tr
                  key={mRow.label}
                  className={`border-b border-border/50 ${
                    idx % 2 === 0 ? 'bg-background' : 'bg-muted/15'
                  }`}
                >
                  <td className="px-3.5 py-2 font-semibold text-muted-foreground">
                    {mRow.label}
                  </td>
                  {topReps.map((rep) => {
                    const val = mRow.raw(rep);
                    const isWinner = bestVal !== null && val === bestVal && (mRow.highlightBest === 'low' || val > 0);
                    return (
                      <td
                        key={rep.repId}
                        className={`px-3 py-2 text-center font-mono ${
                          isWinner
                            ? 'text-emerald-400 font-black bg-emerald-500/10'
                            : 'text-foreground'
                        }`}
                      >
                        {mRow.format(rep)}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
};

/* ============================================================================
 * 8. Zoho Color-Intensity Monthly Activity Heatmaps (By Owner & By Source)
 * ========================================================================== */
interface ActivityHeatmapGridProps {
  ownerHeatmap: OwnerHeatmapData;
  sourceHeatmap: SourceHeatmapData;
}

function getHeatCellStyle(val: number, maxVal: number, tone: 'emerald' | 'cyan'): React.CSSProperties {
  if (val <= 0 || maxVal <= 0) {
    return { backgroundColor: 'rgba(148, 163, 184, 0.08)' };
  }
  const ratio = Math.min(1, Math.max(0.18, val / maxVal));
  const rgb = tone === 'emerald' ? '16, 185, 129' : '6, 182, 212';
  return {
    backgroundColor: `rgba(${rgb}, ${(0.15 + ratio * 0.55).toFixed(2)})`,
  };
}

export const ActivityHeatmapGrid: React.FC<ActivityHeatmapGridProps> = ({
  ownerHeatmap,
  sourceHeatmap,
}) => {
  const [ownerMetric, setOwnerMetric] = useState<'converted' | 'leads'>('converted');

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      {/* Monthly by Owner Heatmap */}
      <Card>
        <CardHeader className="pb-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-sm flex items-center gap-2">
                <Grid className="h-4 w-4 text-emerald-400" />
                Monthly Activity by Sales Rep
              </CardTitle>
              <CardDescription className="text-xs">
                Activity heatmap across the last {ownerHeatmap.months.length} months
              </CardDescription>
            </div>
            <div className="inline-flex rounded-lg border bg-muted/50 p-0.5 text-[11px]">
              <Button
                type="button"
                size="sm"
                variant={ownerMetric === 'converted' ? 'default' : 'ghost'}
                className="h-6 px-2 text-[10px] font-bold"
                onClick={() => setOwnerMetric('converted')}
              >
                Converted
              </Button>
              <Button
                type="button"
                size="sm"
                variant={ownerMetric === 'leads' ? 'default' : 'ghost'}
                className="h-6 px-2 text-[10px] font-bold"
                onClick={() => setOwnerMetric('leads')}
              >
                Assigned Leads
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {(() => {
            const activeOwnerRows = ownerHeatmap.rows.filter(
              (row) => (ownerMetric === 'converted' ? row.totalConverted : row.totalLeads) > 0
            );
            if (activeOwnerRows.length === 0) {
              return (
                <div className="py-8 text-center text-xs text-muted-foreground">
                  No attributed rep activity recorded in this period.
                </div>
              );
            }
            return (
            <table className="w-full text-xs border-separate border-spacing-1">
              <thead>
                <tr>
                  <th className="text-left text-[11px] font-bold text-muted-foreground px-2 py-1">
                    Sales Rep
                  </th>
                  {ownerHeatmap.months.map((m) => (
                    <th
                      key={m.key}
                      className="text-center text-[11px] font-bold text-muted-foreground px-2 py-1"
                    >
                      {m.label}
                    </th>
                  ))}
                  <th className="text-right text-[11px] font-bold text-muted-foreground px-2 py-1">
                    Total
                  </th>
                </tr>
              </thead>
              <tbody>
                {activeOwnerRows.map((row) => {
                  const rowTotal =
                    ownerMetric === 'converted' ? row.totalConverted : row.totalLeads;
                  return (
                    <tr key={row.repId}>
                      <td className="px-2 py-1.5 font-bold truncate max-w-[130px]">
                        {row.repName}
                      </td>
                      {row.cells.map((cell) => {
                        const val =
                          ownerMetric === 'converted' ? cell.convertedCount : cell.leadsCount;
                        const max =
                          ownerMetric === 'converted'
                            ? ownerHeatmap.maxConverted
                            : ownerHeatmap.maxLeads;
                        return (
                          <td
                            key={cell.monthKey}
                            style={getHeatCellStyle(val, max, 'emerald')}
                            className="text-center font-mono font-extrabold rounded-md py-2 px-2"
                            title={`${row.repName} (${cell.monthKey}): ${cell.convertedCount} converted / ${cell.leadsCount} leads · ${cell.revenueLe.toLocaleString()} LE`}
                          >
                            {val}
                          </td>
                        );
                      })}
                      <td className="px-2 py-1.5 text-right font-mono font-black text-emerald-400">
                        {rowTotal}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            );
          })()}
        </CardContent>
      </Card>

      {/* Monthly by Marketing Source Heatmap */}
      <Card>
        <CardHeader className="pb-2">
          <div className="flex items-center justify-between gap-2">
            <div>
              <CardTitle className="text-sm flex items-center gap-2">
                <Grid className="h-4 w-4 text-cyan-400" />
                Monthly Lead Intake by Source
              </CardTitle>
              <CardDescription className="text-xs">
                Channel volume intensity across the last {sourceHeatmap.months.length} months
              </CardDescription>
            </div>
            <Badge variant="outline" className="text-[10px]">
              Top {sourceHeatmap.rows.length} sources
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {sourceHeatmap.rows.length === 0 ? (
            <div className="py-8 text-center text-xs text-muted-foreground">
              No lead sources in period.
            </div>
          ) : (
            <table className="w-full text-xs border-separate border-spacing-1">
              <thead>
                <tr>
                  <th className="text-left text-[11px] font-bold text-muted-foreground px-2 py-1">
                    Source
                  </th>
                  {sourceHeatmap.months.map((m) => (
                    <th
                      key={m.key}
                      className="text-center text-[11px] font-bold text-muted-foreground px-2 py-1"
                    >
                      {m.label}
                    </th>
                  ))}
                  <th className="text-right text-[11px] font-bold text-muted-foreground px-2 py-1">
                    Total
                  </th>
                </tr>
              </thead>
              <tbody>
                {sourceHeatmap.rows.map((row) => (
                  <tr key={row.source}>
                    <td className="px-2 py-1.5 font-bold truncate max-w-[130px]">
                      {row.source}
                    </td>
                    {row.cells.map((cell) => (
                      <td
                        key={cell.monthKey}
                        style={getHeatCellStyle(cell.count, sourceHeatmap.maxCount, 'cyan')}
                        className="text-center font-mono font-extrabold rounded-md py-2 px-2"
                      >
                        {cell.count}
                      </td>
                    ))}
                    <td className="px-2 py-1.5 text-right font-mono font-black text-cyan-400">
                      {row.total}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  );
};
