import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Award,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Flame,
  Gem,
  RotateCcw,
  Save,
  Settings2,
  ShieldAlert,
  Sliders,
  Sunrise,
  Sunset,
  TrendingUp,
} from 'lucide-react';
import { toast } from 'sonner';
import type { Client, Payment, User } from '../../types';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { OBJECTION_SCRIPTS } from '../../utils/salesIntelligence';
import {
  computeSalesManualCompliance,
  INZAN_ROLE_PROGRESSION,
} from '../../utils/salesManualEngine';
import {
  AUTO_UNASSIGN_SOURCE_OPTIONS,
  computeObjectionAnalytics,
  computePolicyNetVatCommission,
  computeThreeMonthStreakMatrix,
  DEFAULT_SALES_POLICY_SETTINGS,
  normalizeSalesPolicy,
  SalesPolicySettings,
  validateEodCloseout,
} from '../../utils/salesPolicyEngine';

interface ShiftCockpitAndManagerPanelProps {
  scopedLeads: Client[];
  allClients: Client[];
  users: User[];
  payments: Payment[];
  userTargets: Record<string, any>;
  currentUser: User | null;
  activeRepUser: User | null;
  callsToday: number;
  conversionPct: number;
  collectedThisMonthLe: number;
  monthlyTargetLe: number;
  isManagerView: boolean;
  canViewFullRevenue?: boolean;
  canEditPolicy: boolean;
  policy: SalesPolicySettings;
  onUpdatePolicy: (updates: Partial<SalesPolicySettings>) => Promise<void>;
  onOpenCopilot: (lead: Client) => void;
}

const RadialPaceRing: React.FC<{
  label: string;
  valueText: string;
  targetText: string;
  pct: number;
  color: string;
}> = ({ label, valueText, targetText, pct, color }) => {
  const r = 24;
  const c = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  const offset = c * (1 - clamped / 100);
  return (
    <div className="rounded-xl border border-border bg-muted/20 p-3 flex items-center gap-3">
      <div className="relative h-14 w-14 shrink-0 flex items-center justify-center">
        <svg className="h-14 w-14 -rotate-90" viewBox="0 0 60 60">
          <circle cx="30" cy="30" r={r} fill="none" stroke="currentColor" className="text-muted/40" strokeWidth="5" />
          <circle
            cx="30"
            cy="30"
            r={r}
            fill="none"
            stroke={color}
            strokeWidth="5"
            strokeDasharray={c}
            strokeDashoffset={offset}
            strokeLinecap="round"
          />
        </svg>
        <span className="absolute text-[10px] font-black tabular-nums">{clamped}%</span>
      </div>
      <div className="min-w-0">
        <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">{label}</div>
        <div className="text-base font-black text-foreground tabular-nums">{valueText}</div>
        <div className="text-[10px] text-muted-foreground">{targetText}</div>
      </div>
    </div>
  );
};

export const ShiftCockpitAndManagerPanel: React.FC<ShiftCockpitAndManagerPanelProps> = ({
  scopedLeads,
  allClients,
  users,
  payments,
  userTargets,
  currentUser,
  activeRepUser,
  callsToday,
  conversionPct,
  collectedThisMonthLe,
  monthlyTargetLe,
  isManagerView,
  canViewFullRevenue = false,
  canEditPolicy,
  policy,
  onUpdatePolicy,
  onOpenCopilot,
}) => {
  const [shiftPhase, setShiftPhase] = useState<'opening' | 'live' | 'eod'>('live');
  const [refundedLe, setRefundedLe] = useState<number>(0);
  const [whatIfDeals, setWhatIfDeals] = useState<number>(2);
  const [avgDealLe, setAvgDealLe] = useState<number>(11400);
  const [eodSignedOffAt, setEodSignedOffAt] = useState<string | null>(null);

  const [policyDraft, setPolicyDraft] = useState<SalesPolicySettings>(() => normalizeSalesPolicy(policy));
  const [savingPolicy, setSavingPolicy] = useState(false);

  const compliance = useMemo(
    () => computeSalesManualCompliance(scopedLeads, allClients, activeRepUser),
    [scopedLeads, allClients, activeRepUser]
  );

  const eodGate = useMemo(() => validateEodCloseout(scopedLeads), [scopedLeads]);

  const commissionSim = useMemo(
    () =>
      computePolicyNetVatCommission({
        grossCollectedLe: collectedThisMonthLe,
        refundedOrCancelledLe: refundedLe,
        monthlyTargetLe,
        whatIfExtraDeals: whatIfDeals,
        avgDealValueLe: avgDealLe,
        policy,
      }),
    [collectedThisMonthLe, refundedLe, monthlyTargetLe, whatIfDeals, avgDealLe, policy]
  );

  const objectionStats = useMemo(() => computeObjectionAnalytics(scopedLeads), [scopedLeads]);

  const streakMatrix = useMemo(
    () =>
      computeThreeMonthStreakMatrix(
        canViewFullRevenue ? users : currentUser ? [currentUser] : [],
        payments,
        userTargets,
        policy
      ),
    [canViewFullRevenue, users, currentUser, payments, userTargets, policy]
  );

  const handleSavePolicy = async () => {
    setSavingPolicy(true);
    try {
      await onUpdatePolicy(policyDraft);
      toast.success('INZAN Sales Policy settings saved to live D1 settings.');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to save Sales Policy settings');
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleResetPolicyDefaults = () => {
    setPolicyDraft(DEFAULT_SALES_POLICY_SETTINGS);
  };

  const handleEodSignOff = () => {
    if (!eodGate.ready) return;
    const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    setEodSignedOffAt(stamp);
    const report = [
      `INZAN EOD Sales Report — ${currentUser?.name || 'Consultant'} (${new Date().toLocaleDateString()})`,
      `Calls Today: ${callsToday}/${policy.dailyCallsTarget} | Tours (7d): ${compliance.weeklyToursBooked}/${policy.weeklyToursTarget} | Conv: ${conversionPct}%`,
      `Touched Leads Verified 100% CRM Complete: ${eodGate.completeCount}/${eodGate.totalTouchedToday}`,
      `Net Ex-VAT Collected: ${commissionSim.netExVatLe.toLocaleString()} LE (${commissionSim.achievementPct}% of Target · ${commissionSim.effectiveRatePct}% Tier)`,
    ].join('\n');
    void navigator.clipboard.writeText(report);
    toast.success('100% CRM EOD Closeout signed off & copied to clipboard!');
  };

  return (
    <div className="space-y-5">
      {/* 1. SHIFT LIFECYCLE COCKPIT */}
      <Card className="border-amber-500/35">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                <Activity className="h-4 w-4 text-amber-400" />
                Shift Lifecycle Cockpit &amp; Pace Rings
              </CardTitle>
              <CardDescription className="text-xs">
                10:00 AM Opening Briefing &rarr; Live Floor Pace Rings &rarr; 12:00 AM EOD 100% CRM Closeout Gate
              </CardDescription>
            </div>
            <div className="inline-flex rounded-xl border bg-muted/60 p-1 gap-1">
              <button
                type="button"
                onClick={() => setShiftPhase('opening')}
                className={`px-3 py-1 rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer ${
                  shiftPhase === 'opening' ? 'bg-amber-500 text-black' : 'text-muted-foreground'
                }`}
              >
                <Sunrise className="h-3.5 w-3.5" /> Opening
              </button>
              <button
                type="button"
                onClick={() => setShiftPhase('live')}
                className={`px-3 py-1 rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer ${
                  shiftPhase === 'live' ? 'bg-emerald-600 text-white' : 'text-muted-foreground'
                }`}
              >
                <Activity className="h-3.5 w-3.5" /> Live Floor
              </button>
              <button
                type="button"
                onClick={() => setShiftPhase('eod')}
                className={`px-3 py-1 rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer ${
                  shiftPhase === 'eod' ? 'bg-purple-600 text-white' : 'text-muted-foreground'
                }`}
              >
                <Sunset className="h-3.5 w-3.5" /> EOD Closeout
              </button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {shiftPhase === 'opening' && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3.5 space-y-1">
                <div className="font-black text-amber-400 uppercase">Overdue 5-Touch Actions</div>
                <div className="text-2xl font-black">{compliance.overdueTouchLeads.length}</div>
                <div className="text-muted-foreground">Leads past scheduled cadence offset</div>
              </div>
              <div className="rounded-xl border border-purple-500/35 bg-purple-500/10 p-3.5 space-y-1">
                <div className="font-black text-purple-400 uppercase">7d Tours Booked</div>
                <div className="text-2xl font-black">
                  {compliance.weeklyToursBooked} / {policy.weeklyToursTarget}+
                </div>
                <div className="text-muted-foreground">Weekly physical facility tour pace</div>
              </div>
              <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3.5 space-y-1">
                <div className="font-black text-rose-400 uppercase">Overdue New Leads</div>
                <div className="text-2xl font-black">{compliance.slaBreachedLeads.length}</div>
                <div className="text-muted-foreground">Immediate opening-shift priority</div>
              </div>
            </div>
          )}

          {shiftPhase === 'live' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <RadialPaceRing
                label="Daily Contacts"
                valueText={`${callsToday}`}
                targetText={`Target: ${policy.dailyCallsTarget}+ / day`}
                pct={(callsToday / policy.dailyCallsTarget) * 100}
                color="#10b981"
              />
              <RadialPaceRing
                label="Weekly Tours"
                valueText={`${compliance.weeklyToursBooked}`}
                targetText={`Target: ${policy.weeklyToursTarget}+ / wk`}
                pct={(compliance.weeklyToursBooked / policy.weeklyToursTarget) * 100}
                color="#a855f7"
              />
              <RadialPaceRing
                label="Lead Conversion"
                valueText={`${conversionPct}%`}
                targetText={`Benchmark: ${policy.conversionRateTarget}%`}
                pct={(conversionPct / policy.conversionRateTarget) * 100}
                color="#f59e0b"
              />
              <RadialPaceRing
                label="CRM Completeness"
                valueText={`${compliance.crmAccuracyPct}%`}
                targetText="Standard: 100% 5-Field"
                pct={compliance.crmAccuracyPct}
                color="#06b6d4"
              />
            </div>
          )}

          {shiftPhase === 'eod' && (
            <div className="rounded-xl border border-border bg-muted/20 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-black uppercase tracking-wider flex items-center gap-1.5">
                    {eodGate.ready ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                    ) : (
                      <AlertTriangle className="h-4 w-4 text-rose-400" />
                    )}
                    EOD Sign-Off 100% CRM Gate ({eodGate.completeCount}/{eodGate.totalTouchedToday} touched today complete)
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    Sign-off is blocked if any lead called today misses any of the 5 mandatory fields.
                  </p>
                </div>
                <Button
                  type="button"
                  disabled={!eodGate.ready}
                  onClick={handleEodSignOff}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold gap-1.5"
                >
                  <Copy className="h-3.5 w-3.5" />
                  {eodSignedOffAt ? `Signed Off (${eodSignedOffAt})` : 'Copy & Submit EOD Report'}
                </Button>
              </div>

              {!eodGate.ready && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {eodGate.incompleteItems.map(({ lead, missingFields }) => (
                    <div
                      key={lead.id}
                      className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-bold truncate">{lead.name}</div>
                        <div className="text-[10px] text-rose-300 truncate">
                          Missing: {missingFields.join(', ')}
                        </div>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => onOpenCopilot(lead)}
                        className="h-7 text-[10px] font-bold shrink-0"
                      >
                        Fix Now
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 2. NET-VAT COMMISSION SIMULATOR & OBJECTION HEATMAP */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Card className="lg:col-span-7 border-emerald-500/35">
          <CardHeader className="pb-2">
            <CardTitle className="text-base flex items-center gap-2">
              <Gem className="h-4 w-4 text-emerald-400" />
              Live Net-{policy.vatDeductionPercent}% VAT Commission Simulator
            </CardTitle>
            <CardDescription className="text-xs">
              Deducts refunds/uncollected balances first, strips {policy.vatDeductionPercent}% VAT, then models What-If tier jumps.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="text-[10px] font-bold uppercase text-muted-foreground">Gross Collected (LE)</label>
                <div className="h-9 rounded-md border border-border bg-muted/30 px-2.5 flex items-center font-mono text-xs font-bold mt-0.5">
                  {commissionSim.grossCollectedLe.toLocaleString()} LE
                </div>
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-muted-foreground">Refunds / Uncollected (LE)</label>
                <Input
                  type="number"
                  min={0}
                  value={refundedLe}
                  onChange={(e) => setRefundedLe(Math.max(0, Number(e.target.value) || 0))}
                  className="h-9 text-xs font-mono mt-0.5"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-muted-foreground">
                  Net Ex-{policy.vatDeductionPercent}% VAT
                </label>
                <div className="h-9 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 flex items-center font-mono text-xs font-black text-emerald-400 mt-0.5">
                  {commissionSim.netExVatLe.toLocaleString()} LE
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-border bg-muted/25 p-3.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Badge className="bg-amber-500/20 text-amber-300 border-amber-500/40 font-bold">
                  {commissionSim.tierLabel}
                </Badge>
                {commissionSim.quarterlyBonusEligible && (
                  <Badge className="bg-emerald-500/20 text-emerald-300 border-emerald-500/40 font-bold">
                    +{policy.quarterlyBonusThresholdPercent}% Quarterly Bonus Unlocked!
                  </Badge>
                )}
                <span className="text-xl font-black text-emerald-400 tabular-nums">
                  {commissionSim.projectedPayoutLe.toLocaleString()} LE Payout
                </span>
              </div>

              {/* What-If Slider */}
              <div className="pt-2 border-t border-border/60 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-bold flex items-center gap-1.5 text-sky-400">
                    <Sliders className="h-3.5 w-3.5" />
                    What-If Deal Simulator: +{whatIfDeals} Deals @ {avgDealLe.toLocaleString()} LE
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] text-muted-foreground">Avg Deal LE:</span>
                    <Input
                      type="number"
                      min={1000}
                      step={500}
                      value={avgDealLe}
                      onChange={(e) => setAvgDealLe(Math.max(500, Number(e.target.value) || 0))}
                      className="h-7 w-24 text-xs font-mono"
                    />
                  </div>
                </div>
                <input
                  type="range"
                  min={0}
                  max={15}
                  value={whatIfDeals}
                  onChange={(e) => setWhatIfDeals(Number(e.target.value))}
                  className="w-full accent-sky-500 cursor-pointer"
                />
                {commissionSim.simulated && (
                  <div className="rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span>
                      Closing <strong>+{whatIfDeals}</strong> deals puts you at{' '}
                      <strong>{commissionSim.simulated.achievementPct}%</strong> ({commissionSim.simulated.tierLabel})
                    </span>
                    <span className="font-black text-sky-300 tabular-nums">
                      New Payout: {commissionSim.simulated.projectedPayoutLe.toLocaleString()} LE
                    </span>
                  </div>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Objection Heatmap */}
        <Card className="lg:col-span-5">
          <CardHeader className="pb-2">
            <CardTitle className="text-base flex items-center gap-2">
              <Flame className="h-4 w-4 text-rose-400" />
              Objection Analytics Heatmap
            </CardTitle>
            <CardDescription className="text-xs">
              Live frequency from Copilot &amp; Power Dialer logs ({objectionStats.totalTagged} tagged)
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {objectionStats.rows.map((row) => {
              const meta = OBJECTION_SCRIPTS.find((o) => o.id === row.id);
              return (
                <div key={row.id} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold truncate">{meta?.titleEn || row.id}</span>
                    <span className="font-mono font-bold text-muted-foreground">
                      {row.count} ({row.pct}%)
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-amber-500 to-rose-500 rounded-full"
                      style={{ width: `${Math.max(row.count > 0 ? 6 : 0, row.pct)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      </div>

      {/* 3. MANAGER COMMAND CENTER: 3-MONTH STREAK MATRIX, ROLE ROSTER & POLICY SETTINGS */}
      {isManagerView && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* 3-Month Streak Matrix */}
            <Card className="lg:col-span-8">
              <CardHeader className="pb-2">
                <CardTitle className="text-base flex items-center gap-2">
                  <TrendingUp className="h-4 w-4 text-sky-400" />
                  3-Month Target Streak Matrix
                </CardTitle>
                <CardDescription className="text-xs">
                  Flags Promotion Ready (3 consecutive months &ge;90%) vs Termination Risk (3 consecutive months &lt;80%)
                </CardDescription>
              </CardHeader>
              <CardContent className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-border text-muted-foreground text-left">
                      <th className="py-2 pr-3 font-bold">Consultant</th>
                      <th className="py-2 pr-3 font-bold">Role</th>
                      {streakMatrix[0]?.months.map((m) => (
                        <th key={m.ym} className="py-2 px-2 font-bold">
                          {m.label} Ex-VAT %
                        </th>
                      ))}
                      <th className="py-2 pl-2 font-bold">Policy Flag</th>
                    </tr>
                  </thead>
                  <tbody>
                    {streakMatrix.map((row) => (
                      <tr key={row.repId} className="border-b border-border/50">
                        <td className="py-2 pr-3 font-bold">{row.repName}</td>
                        <td className="py-2 pr-3 text-muted-foreground">{row.roleTitle}</td>
                        {row.months.map((m) => (
                          <td key={m.ym} className="py-2 px-2 font-mono">
                            <span
                              className={
                                m.pct >= 100
                                  ? 'text-emerald-400 font-bold'
                                  : m.pct >= 80
                                  ? 'text-amber-400 font-bold'
                                  : 'text-rose-400 font-bold'
                              }
                            >
                              {m.pct}%
                            </span>
                          </td>
                        ))}
                        <td className="py-2 pl-2">
                          {row.status === 'promotion_ready' ? (
                            <Badge className="bg-emerald-500/20 text-emerald-300 border-emerald-500/40 text-[10px]">
                              Promotion Eligible (3x 90%+)
                            </Badge>
                          ) : row.status === 'termination_risk' ? (
                            <Badge className="bg-rose-500/20 text-rose-300 border-rose-500/40 text-[10px]">
                              <ShieldAlert className="h-3 w-3 mr-1" />
                              3-Month Miss Risk
                            </Badge>
                          ) : row.status === 'warning' ? (
                            <Badge className="bg-amber-500/20 text-amber-300 border-amber-500/40 text-[10px]">
                              2x Miss Warning
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="text-[10px]">
                              On Track
                            </Badge>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>

            {/* Role Progression Roster */}
            <Card className="lg:col-span-4">
              <CardHeader className="pb-2">
                <CardTitle className="text-base flex items-center gap-2">
                  <Award className="h-4 w-4 text-amber-400" />
                  INZAN Sales Role Ladder
                </CardTitle>
                <CardDescription className="text-xs">
                  Supervisor Role Label: <strong>{policy.supervisorRoleLabel}</strong>
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2">
                {INZAN_ROLE_PROGRESSION.map((r, i) => (
                  <div key={r.role} className="rounded-lg border border-border/70 bg-muted/20 p-2.5 text-xs">
                    <div className="font-black text-amber-400">
                      {i + 1}. {i === 1 ? policy.supervisorRoleLabel : r.role}
                    </div>
                    <div className="text-[11px] text-muted-foreground mt-0.5">{r.requirement}</div>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>

          {/* Manager Editable Policy Settings Control Panel */}
          <Card className="border-sky-500/35">
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-base flex items-center gap-2">
                    <Settings2 className="h-4 w-4 text-sky-400" />
                    Configurable Sales Policy Settings (`sales_policy_settings`)
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Zero hardcoded management assumptions — adjust SLAs, cadences, targets, VAT %, and role titles live.
                  </CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={handleResetPolicyDefaults}
                    disabled={!canEditPolicy}
                    className="h-8 text-xs gap-1"
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Reset Defaults
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => void handleSavePolicy()}
                    disabled={!canEditPolicy || savingPolicy}
                    className="h-8 text-xs font-bold bg-sky-600 hover:bg-sky-700 text-white gap-1"
                  >
                    <Save className="h-3.5 w-3.5" /> {savingPolicy ? 'Saving...' : 'Save Policy Live'}
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="text-[10px] font-bold uppercase text-muted-foreground">New Lead Timer (min)</label>
                <Input
                  type="number"
                  value={policyDraft.inboundSlaMinutes}
                  onChange={(e) => setPolicyDraft((p) => ({ ...p, inboundSlaMinutes: Number(e.target.value) || 15 }))}
                  disabled={!canEditPolicy}
                  className="h-8 text-xs font-mono mt-0.5"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-muted-foreground">Walk-In Timer (min)</label>
                <Input
                  type="number"
                  value={policyDraft.walkinSlaMinutes}
                  onChange={(e) => setPolicyDraft((p) => ({ ...p, walkinSlaMinutes: Number(e.target.value) || 3 }))}
                  disabled={!canEditPolicy}
                  className="h-8 text-xs font-mono mt-0.5"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-muted-foreground">Claim Lock Timeout (min)</label>
                <Input
                  type="number"
                  value={policyDraft.ownershipClaimTimeoutMinutes}
                  onChange={(e) =>
                    setPolicyDraft((p) => ({ ...p, ownershipClaimTimeoutMinutes: Number(e.target.value) || 15 }))
                  }
                  disabled={!canEditPolicy}
                  className="h-8 text-xs font-mono mt-0.5"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-muted-foreground">Overdue Pool Release (hrs)</label>
                <Input
                  type="number"
                  value={policyDraft.overdueReleaseHours}
                  onChange={(e) => setPolicyDraft((p) => ({ ...p, overdueReleaseHours: Number(e.target.value) || 24 }))}
                  disabled={!canEditPolicy}
                  className="h-8 text-xs font-mono mt-0.5"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-muted-foreground">Daily Calls Target</label>
                <Input
                  type="number"
                  value={policyDraft.dailyCallsTarget}
                  onChange={(e) => setPolicyDraft((p) => ({ ...p, dailyCallsTarget: Number(e.target.value) || 45 }))}
                  disabled={!canEditPolicy}
                  className="h-8 text-xs font-mono mt-0.5"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-muted-foreground">Weekly Tours Target</label>
                <Input
                  type="number"
                  value={policyDraft.weeklyToursTarget}
                  onChange={(e) => setPolicyDraft((p) => ({ ...p, weeklyToursTarget: Number(e.target.value) || 12 }))}
                  disabled={!canEditPolicy}
                  className="h-8 text-xs font-mono mt-0.5"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-muted-foreground">Conversion Target (%)</label>
                <Input
                  type="number"
                  value={policyDraft.conversionRateTarget}
                  onChange={(e) =>
                    setPolicyDraft((p) => ({ ...p, conversionRateTarget: Number(e.target.value) || 40 }))
                  }
                  disabled={!canEditPolicy}
                  className="h-8 text-xs font-mono mt-0.5"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-muted-foreground">VAT Deduction (%)</label>
                <Input
                  type="number"
                  value={policyDraft.vatDeductionPercent}
                  onChange={(e) =>
                    setPolicyDraft((p) => ({ ...p, vatDeductionPercent: Number(e.target.value) || 14 }))
                  }
                  disabled={!canEditPolicy}
                  className="h-8 text-xs font-mono mt-0.5"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-muted-foreground">Lead Expiry Days</label>
                <Input
                  type="number"
                  value={policyDraft.leadExpiryDays}
                  onChange={(e) => setPolicyDraft((p) => ({ ...p, leadExpiryDays: Number(e.target.value) || 60 }))}
                  disabled={!canEditPolicy}
                  className="h-8 text-xs font-mono mt-0.5"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-muted-foreground">Quarterly Bonus (%)</label>
                <Input
                  type="number"
                  value={policyDraft.quarterlyBonusThresholdPercent}
                  onChange={(e) =>
                    setPolicyDraft((p) => ({ ...p, quarterlyBonusThresholdPercent: Number(e.target.value) || 120 }))
                  }
                  disabled={!canEditPolicy}
                  className="h-8 text-xs font-mono mt-0.5"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-muted-foreground">
                  5-Touch Offsets (comma days)
                </label>
                <Input
                  value={policyDraft.followupCadenceDays.join(',')}
                  onChange={(e) => {
                    const parts = e.target.value
                      .split(',')
                      .map((x) => Math.max(0, Math.round(Number(x.trim()) || 0)));
                    if (parts.length === 5) {
                      setPolicyDraft((p) => ({
                        ...p,
                        followupCadenceDays: parts as [number, number, number, number, number],
                      }));
                    }
                  }}
                  disabled={!canEditPolicy}
                  className="h-8 text-xs font-mono mt-0.5"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase text-muted-foreground">Supervisor Role Title</label>
                <Input
                  value={policyDraft.supervisorRoleLabel}
                  onChange={(e) => setPolicyDraft((p) => ({ ...p, supervisorRoleLabel: e.target.value }))}
                  disabled={!canEditPolicy}
                  className="h-8 text-xs mt-0.5"
                />
              </div>
            </CardContent>

            {/* Khaled & Abqar 1.5-Month Warning + 2-Month No-Comment Auto-Unassign & Operation Day Safeguard */}
            <CardContent className="pt-0 border-t border-border/60 mt-2 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 pt-3">
                <div className="space-y-0.5">
                  <div className="text-xs font-extrabold flex items-center gap-1.5 text-amber-400">
                    <ShieldAlert className="h-3.5 w-3.5" />
                    2-Month No-Comment Auto-Unassign &amp; 1.5-Month Warning Alarm
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Clock starts strictly from Official Operation Day so existing imported leads are never stripped retroactively before reps receive the 1.5-month warning alarm.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/35 text-[10px] font-bold">
                    Active / Hold / Frozen Members Always Excluded
                  </Badge>
                  <button
                    type="button"
                    disabled={!canEditPolicy}
                    onClick={() =>
                      setPolicyDraft((p) => ({ ...p, autoUnassignEnabled: !p.autoUnassignEnabled }))
                    }
                    className={`h-7 px-2.5 rounded-md border text-[11px] font-bold transition cursor-pointer ${
                      policyDraft.autoUnassignEnabled
                        ? 'bg-emerald-500/20 border-emerald-500/45 text-emerald-300'
                        : 'bg-muted/40 border-border text-muted-foreground'
                    }`}
                  >
                    {policyDraft.autoUnassignEnabled ? 'Auto-Unassign: ON' : 'Auto-Unassign: PAUSED'}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                <div>
                  <label className="text-[10px] font-bold uppercase text-amber-400">
                    Official Operation Start Date
                  </label>
                  <Input
                    type="date"
                    value={policyDraft.operationStartDate}
                    onChange={(e) =>
                      setPolicyDraft((p) => ({
                        ...p,
                        operationStartDate: e.target.value || DEFAULT_SALES_POLICY_SETTINGS.operationStartDate,
                      }))
                    }
                    disabled={!canEditPolicy}
                    className="h-8 text-xs font-mono mt-0.5 border-amber-500/40"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold uppercase text-muted-foreground">
                    Warning Alarm (Days · 1.5m = 45)
                  </label>
                  <Input
                    type="number"
                    value={policyDraft.leadWarningDays}
                    onChange={(e) =>
                      setPolicyDraft((p) => ({
                        ...p,
                        leadWarningDays: Math.max(1, Number(e.target.value) || 45),
                      }))
                    }
                    disabled={!canEditPolicy}
                    className="h-8 text-xs font-mono mt-0.5"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold uppercase text-muted-foreground">
                    Auto-Unassign Cutoff (Days · 2m = 60)
                  </label>
                  <Input
                    type="number"
                    value={policyDraft.leadExpiryDays}
                    onChange={(e) =>
                      setPolicyDraft((p) => ({
                        ...p,
                        leadExpiryDays: Math.max(7, Number(e.target.value) || 60),
                      }))
                    }
                    disabled={!canEditPolicy}
                    className="h-8 text-xs font-mono mt-0.5"
                  />
                </div>
                <div className="flex items-end">
                  <button
                    type="button"
                    disabled={!canEditPolicy}
                    onClick={() =>
                      setPolicyDraft((p) => ({
                        ...p,
                        exemptReferralsFromAutoUnassign: !p.exemptReferralsFromAutoUnassign,
                      }))
                    }
                    className={`h-8 w-full px-2.5 rounded-md border text-[11px] font-bold transition cursor-pointer ${
                      policyDraft.exemptReferralsFromAutoUnassign
                        ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300'
                        : 'bg-muted/40 border-border text-muted-foreground'
                    }`}
                  >
                    {policyDraft.exemptReferralsFromAutoUnassign
                      ? '∞ Exempt Referrals & Invites: YES'
                      : 'Exempt Referrals & Invites: NO'}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-[10px] font-bold uppercase text-muted-foreground">
                  Data Sources Subject to 60-Day Auto-Unassign (Active Members Never Unassigned)
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {AUTO_UNASSIGN_SOURCE_OPTIONS.map((src) => {
                    const isAll = policyDraft.autoUnassignSources.includes('ALL');
                    const selected = src === 'ALL' ? isAll : !isAll && policyDraft.autoUnassignSources.includes(src);
                    return (
                      <button
                        key={src}
                        type="button"
                        disabled={!canEditPolicy}
                        onClick={() => {
                          if (src === 'ALL') {
                            setPolicyDraft((p) => ({ ...p, autoUnassignSources: ['ALL'] }));
                            return;
                          }
                          setPolicyDraft((p) => {
                            const current = p.autoUnassignSources.filter((s) => s !== 'ALL');
                            const next = current.includes(src)
                              ? current.filter((s) => s !== src)
                              : [...current, src];
                            return {
                              ...p,
                              autoUnassignSources: next.length > 0 ? next : ['ALL'],
                            };
                          });
                        }}
                        className={`px-2.5 py-1 rounded-full border text-[11px] font-bold transition cursor-pointer ${
                          selected
                            ? 'bg-amber-500/20 border-amber-500/50 text-amber-300'
                            : 'bg-muted/30 border-border text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        {src === 'ALL' ? 'All Non-Active Sources' : src}
                      </button>
                    );
                  })}
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
};
