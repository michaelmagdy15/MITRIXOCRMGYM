import React, { useEffect, useMemo, useState } from 'react';
import {
  Award,
  BookOpen,
  CheckCircle2,
  Coins,
  Gift,
  HelpCircle,
  MessageCircle,
  Plus,
  Search,
  ShieldAlert,
  Sparkles,
  Trophy,
  UserCheck,
  Users,
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { toast } from 'sonner';
import { useAppContext } from '../context';
import { getPreferredMemberCode } from '../constants';
import { matchesPhoneSearch } from '../utils/phoneUtils';
import { scoreNameMatch } from '../utils/fuzzyNameSearch';
import {
  creditPoints,
  debitPoints,
  getAllRecentWalletTransactions,
  getOrCreateWallet,
  getTransactionHistory,
  type PointsTransaction,
} from '../services/pointsService';
import {
  INZAN_LOYALTY_FAQ,
  INZAN_LOYALTY_TIERS,
  INZAN_OFFICIAL_EARNING_ACTIONS,
  computeMemberTenureYears,
  evaluateInzanLoyaltyStatus,
  validateLoyaltyActionEligibility,
  type InzanLoyaltyActionSpec,
} from '../utils/inzanLoyaltyProgram';
import { isGeneralManagerOrCEO, isSalesManagerUser, isFitnessManagerUser } from '../utils/permissions';

interface InzanLoyaltyHubProps {
  initialMemberId?: string | null;
  onSelectClientProfile?: (clientId: string) => void;
}

export default function InzanLoyaltyHub({
  initialMemberId,
  onSelectClientProfile,
}: InzanLoyaltyHubProps) {
  const { clients, payments, currentUser } = useAppContext();

  const [memberQuery, setMemberQuery] = useState('');
  const [selectedClientId, setSelectedClientId] = useState<string | null>(initialMemberId || null);
  const [walletBalance, setWalletBalance] = useState<number>(0);
  const [memberTxns, setMemberTxns] = useState<PointsTransaction[]>([]);
  const [recentLedger, setRecentLedger] = useState<PointsTransaction[]>([]);
  const [awardingAction, setAwardingAction] = useState<string | null>(null);
  const [upgradeBanner, setUpgradeBanner] = useState<string | null>(null);

  // Manager manual adjustment modal state
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [adjustMode, setAdjustMode] = useState<'credit' | 'debit'>('credit');
  const [adjustAmount, setAdjustAmount] = useState('');
  const [adjustReason, setAdjustReason] = useState('');
  const [adjusting, setAdjusting] = useState(false);

  // Staff playbook & tier reference modal
  const [playbookOpen, setPlaybookOpen] = useState(false);

  useEffect(() => {
    if (initialMemberId) {
      setSelectedClientId(initialMemberId);
    }
  }, [initialMemberId]);

  const canManualAdjust = useMemo(() => {
    if (!currentUser) return false;
    return (
      isGeneralManagerOrCEO(currentUser) ||
      isSalesManagerUser(currentUser) ||
      isFitnessManagerUser(currentUser) ||
      currentUser.role === 'manager' ||
      currentUser.role === 'admin' ||
      currentUser.role === 'super_admin' ||
      currentUser.role === 'crm_admin'
    );
  }, [currentUser]);

  const activeMembers = useMemo(
    () =>
      clients.filter(
        (c) =>
          c &&
          !(c as any).isDeleted &&
          String(c.status || '').toLowerCase() !== 'merged' &&
          !(c as any).mergedInto &&
          String(c.status || '').toLowerCase() !== 'lead'
      ),
    [clients]
  );

  // Compute tier distribution across enrolled members
  const programSummary = useMemo(() => {
    const counts = { building: 0, regular: 0, resilient: 0, resident: 0 };
    const closeToUpgrade: Array<{
      client: (typeof clients)[number];
      evalResult: ReturnType<typeof evaluateInzanLoyaltyStatus>;
    }> = [];

    const paymentsByClient = new Map<string, typeof payments>();
    for (const p of payments) {
      if (!p.clientId) continue;
      const arr = paymentsByClient.get(p.clientId) || [];
      arr.push(p);
      paymentsByClient.set(p.clientId, arr);
    }

    for (const c of activeMembers) {
      const tenure = computeMemberTenureYears(c, paymentsByClient.get(c.id));
      const pts = Number((c as any).points || 0);
      const ev = evaluateInzanLoyaltyStatus(tenure, pts);
      counts[ev.tierKey] += 1;

      if (ev.nextTierSpec && (ev.overallProgressPct >= 75 || (ev.pointsRemaining <= 150 && ev.monthsRemaining <= 2))) {
        closeToUpgrade.push({ client: c, evalResult: ev });
      }
    }

    closeToUpgrade.sort((a, b) => b.evalResult.overallProgressPct - a.evalResult.overallProgressPct);
    return {
      totalEnrolled: activeMembers.length,
      counts,
      closeToUpgrade: closeToUpgrade.slice(0, 8),
    };
  }, [activeMembers, payments]);

  const matchingMembers = useMemo(() => {
    const q = memberQuery.trim();
    if (!q) return activeMembers.slice(0, 6);
    const qLower = q.toLowerCase().replace(/^#/, '');
    return activeMembers
      .map((c) => {
        const code = String(getPreferredMemberCode(c) || c.memberId || c.id).toLowerCase();
        if (code === qLower) return { c, score: 1000 };
        if (code.includes(qLower)) return { c, score: 600 };
        const nameRes = scoreNameMatch(c.name, qLower);
        if (nameRes.matched) return { c, score: nameRes.score };
        if (matchesPhoneSearch(c.phone, qLower)) return { c, score: 150 };
        return null;
      })
      .filter((x): x is { c: (typeof clients)[number]; score: number } => Boolean(x))
      .sort((a, b) => b.score - a.score)
      .slice(0, 8)
      .map((x) => x.c);
  }, [activeMembers, memberQuery]);

  const selectedClient = useMemo(
    () => clients.find((c) => c.id === selectedClientId) || null,
    [clients, selectedClientId]
  );

  const selectedMemberPayments = useMemo(
    () => (selectedClient ? payments.filter((p) => p.clientId === selectedClient.id) : []),
    [payments, selectedClient]
  );

  useEffect(() => {
    let cancelled = false;
    getAllRecentWalletTransactions(30)
      .then((txns) => {
        if (!cancelled) setRecentLedger(txns.filter((t) => (t.walletType || 'points') === 'points').slice(0, 12));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!selectedClient?.id) {
      setWalletBalance(0);
      setMemberTxns([]);
      return;
    }
    let cancelled = false;
    Promise.all([
      getOrCreateWallet(selectedClient.id).catch(() => null),
      getTransactionHistory(selectedClient.id, 40).catch(() => []),
    ]).then(([w, txns]) => {
      if (cancelled) return;
      const fallbackPts = Number((selectedClient as any).points || 0);
      setWalletBalance(w ? w.balance : fallbackPts);
      setMemberTxns(txns as any);
    });
    return () => {
      cancelled = true;
    };
  }, [selectedClient]);

  const selectedEvaluation = useMemo(() => {
    if (!selectedClient) return null;
    const tenure = computeMemberTenureYears(selectedClient, selectedMemberPayments);
    const pts = Math.max(walletBalance, Number((selectedClient as any).points || 0));
    return evaluateInzanLoyaltyStatus(tenure, pts);
  }, [selectedClient, selectedMemberPayments, walletBalance]);

  const handleAwardAction = async (action: InzanLoyaltyActionSpec) => {
    if (!selectedClient || !currentUser) return;
    const check = validateLoyaltyActionEligibility({
      actionKey: action.key,
      existingTransactions: memberTxns,
      actorEmail: currentUser.email,
      actorPhone: currentUser.phone,
      memberEmail: selectedClient.email,
      memberPhone: selectedClient.phone,
    });
    if (!check.allowed) {
      toast.error(check.reason || 'Action blocked by fair-play policy.');
      return;
    }

    setAwardingAction(action.key);
    setUpgradeBanner(null);
    const prevTier = selectedEvaluation?.tierKey || 'building';

    try {
      const reasonKind =
        action.key === 'refer_friend'
          ? 'referral'
          : action.key === 'google_review' || action.key === 'birthday_month'
            ? 'promo_bonus'
            : 'purchase';
      const txn = await creditPoints(
        selectedClient.id,
        action.points,
        reasonKind,
        `${action.label} [action:${action.key}]`,
        currentUser.name || currentUser.email || 'staff'
      );
      setWalletBalance(txn.balanceAfter);
      setMemberTxns((prev) => [txn, ...prev]);
      setRecentLedger((prev) => [{ ...txn, memberName: selectedClient.name }, ...prev].slice(0, 12));

      const tenure = computeMemberTenureYears(selectedClient, selectedMemberPayments);
      const nextEval = evaluateInzanLoyaltyStatus(tenure, txn.balanceAfter);
      if (nextEval.tierKey !== prevTier && nextEval.tierSpec) {
        setUpgradeBanner(
          `${selectedClient.name} just unlocked ${nextEval.tierSpec.name.toUpperCase()} tier (${nextEval.discounts.ptPct}% PT / ${nextEval.discounts.nutritionPct}% Nutrition / ${nextEval.discounts.physioPct}% Physio)!`
        );
      }
      toast.success(`+${action.points} pts credited to ${selectedClient.name} (${action.shortLabel})`);
    } catch (err: any) {
      toast.error(err?.message || 'Could not credit points.');
    } finally {
      setAwardingAction(null);
    }
  };

  const handleManualAdjustment = async () => {
    if (!selectedClient || !currentUser || !canManualAdjust) return;
    const num = Math.floor(Number(adjustAmount) || 0);
    if (num <= 0) {
      toast.error('Enter a positive point amount.');
      return;
    }
    if (adjustReason.trim().length < 5) {
      toast.error('Enter a brief audit reason (minimum 5 characters).');
      return;
    }
    setAdjusting(true);
    try {
      const note = `Manual adjustment by ${currentUser.name}: ${adjustReason.trim()}`;
      const txn =
        adjustMode === 'credit'
          ? await creditPoints(selectedClient.id, num, 'admin_adjustment', note, currentUser.email || currentUser.id)
          : await debitPoints(selectedClient.id, num, 'admin_adjustment', note, currentUser.email || currentUser.id);
      setWalletBalance(txn.balanceAfter);
      setMemberTxns((prev) => [txn, ...prev]);
      toast.success(`${adjustMode === 'credit' ? '+' : '-'}${num} pts logged for ${selectedClient.name}`);
      setAdjustOpen(false);
      setAdjustAmount('');
      setAdjustReason('');
    } catch (err: any) {
      toast.error(err?.message || 'Adjustment failed.');
    } finally {
      setAdjusting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Hero Header */}
      <div className="rounded-2xl border border-border/80 bg-card p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <p className="inzan-eyebrow text-muted-foreground">[ INZAN ATHLETICS · LOYALTY ]</p>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="inzan-display text-xl sm:text-2xl text-foreground">INZAN Loyalty</h1>
            <Badge variant="outline" className="border-border bg-muted/40 text-foreground font-mono text-[11px]">
              Regular · Resilient · Resident
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            Rewarding consistency and building community. Select any member below for 1-tap point awards, tier discounts, and fair-play checks.
          </p>
        </div>

        <div className="flex flex-wrap gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            onClick={() => setPlaybookOpen(true)}
            className="h-12 px-5 rounded-2xl text-sm font-bold gap-2"
          >
            <BookOpen className="h-4 w-4" />
            Staff Playbook &amp; Tier Rules
          </Button>
        </div>
      </div>

      {/* Tier Distribution KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <Card className="p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Auto-Enrolled</p>
          <p className="text-2xl font-bold mt-1 tabular-nums">{programSummary.totalEnrolled}</p>
          <p className="text-xs text-muted-foreground mt-0.5">Active &amp; recent members</p>
        </Card>
        {INZAN_LOYALTY_TIERS.map((t) => {
          const count = programSummary.counts[t.key];
          const pct = programSummary.totalEnrolled > 0 ? Math.round((count / programSummary.totalEnrolled) * 100) : 0;
          return (
            <Card key={t.key} className="p-4 border-l-4" style={{ borderLeftColor: t.accentHex }}>
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold uppercase tracking-wider">{t.name}</p>
                <span className="text-xs font-semibold text-muted-foreground">{pct}%</span>
              </div>
              <p className="text-2xl font-bold mt-1 tabular-nums">{count}</p>
              <p className="text-xs text-muted-foreground mt-0.5">
                {t.minYears}yr + {t.minPoints.toLocaleString()} pts ({t.discounts.ptPct}% PT)
              </p>
            </Card>
          );
        })}
        <Card className="p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Building Tier</p>
          <p className="text-2xl font-bold mt-1 tabular-nums">{programSummary.counts.building}</p>
          <p className="text-xs text-muted-foreground mt-0.5">Progressing to Year 1</p>
        </Card>
      </div>

      {/* Main Split: Member Search & 1-Tap 12-Action Pad */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left 8 cols: Calculator-Simple Award Points Desk */}
        <Card className="xl:col-span-8">
          <CardHeader className="pb-3">
            <CardTitle className="text-lg flex items-center gap-2">
              <Coins className="h-5 w-5 text-amber-500" />
              1-Tap Loyalty Desk — Award Points &amp; Check Discounts
            </CardTitle>
            <CardDescription>
              Step 1: Pick a member. Step 2: Tap any of the 12 official actions to log points safely.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            {/* Step 1: Member Finder */}
            <div className="space-y-2.5">
              <div className="relative">
                <Search className="h-4 w-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2" />
                <Input
                  value={memberQuery}
                  onChange={(e) => setMemberQuery(e.target.value)}
                  placeholder="Search member by name, phone, or ID..."
                  className="h-12 pl-10 text-base rounded-xl"
                />
              </div>

              <div className="flex flex-wrap gap-2">
                {matchingMembers.map((m) => {
                  const active = m.id === selectedClientId;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setSelectedClientId(m.id)}
                      className={`px-3.5 py-2 rounded-xl border text-left transition-all cursor-pointer flex items-center gap-2 min-h-[44px] ${
                        active
                          ? 'bg-primary text-primary-foreground border-primary shadow-sm'
                          : 'bg-muted/40 hover:bg-muted border-border text-foreground'
                      }`}
                    >
                      <span className="font-semibold text-sm">{m.name}</span>
                      <span className={`text-xs font-mono ${active ? 'opacity-90' : 'text-muted-foreground'}`}>
                        #{getPreferredMemberCode(m) || m.memberId || m.id.slice(0, 6)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {upgradeBanner && (
              <div className="p-4 rounded-xl border border-amber-500/40 bg-amber-500/10 flex items-center gap-3">
                <Sparkles className="h-5 w-5 text-amber-500 shrink-0" />
                <p className="text-sm font-semibold text-amber-700 dark:text-amber-300">{upgradeBanner}</p>
              </div>
            )}

            {/* Selected Member Status & Discounts */}
            {selectedClient && selectedEvaluation ? (
              <div className="space-y-5 pt-2 border-t">
                <div className="p-4 rounded-2xl bg-muted/35 border space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-xl font-bold">{selectedClient.name}</h3>
                        <Badge
                          variant="outline"
                          className={
                            selectedEvaluation.tierSpec
                              ? selectedEvaluation.tierSpec.badgeClass
                              : 'border-border bg-background text-muted-foreground'
                          }
                        >
                          {selectedEvaluation.tierSpec ? selectedEvaluation.tierSpec.name.toUpperCase() : 'BUILDING'}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground mt-1">
                        Tenure: <strong>{selectedEvaluation.tenureYears.toFixed(1)} yrs</strong> · Points:{' '}
                        <strong>{selectedEvaluation.points.toLocaleString()} pts</strong>
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {onSelectClientProfile && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-10 rounded-xl"
                          onClick={() => onSelectClientProfile(selectedClient.id)}
                        >
                          Open Member Profile
                        </Button>
                      )}
                      {canManualAdjust && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          className="h-10 rounded-xl"
                          onClick={() => setAdjustOpen(true)}
                        >
                          Manager Adjust
                        </Button>
                      )}
                    </div>
                  </div>

                  {/* Eligible Discounts Strip */}
                  <div className="grid grid-cols-3 gap-2.5">
                    <div className="p-3 rounded-xl bg-background border text-center">
                      <p className="text-[11px] text-muted-foreground uppercase font-semibold">PT Discount</p>
                      <p className="text-xl font-bold text-primary mt-0.5">{selectedEvaluation.discounts.ptPct}%</p>
                    </div>
                    <div className="p-3 rounded-xl bg-background border text-center">
                      <p className="text-[11px] text-muted-foreground uppercase font-semibold">Nutrition</p>
                      <p className="text-xl font-bold text-primary mt-0.5">{selectedEvaluation.discounts.nutritionPct}%</p>
                    </div>
                    <div className="p-3 rounded-xl bg-background border text-center">
                      <p className="text-[11px] text-muted-foreground uppercase font-semibold">Physiotherapy</p>
                      <p className="text-xl font-bold text-primary mt-0.5">{selectedEvaluation.discounts.physioPct}%</p>
                    </div>
                  </div>

                  {/* Dual Goal Gradient Bars to Next Tier */}
                  {selectedEvaluation.nextTierSpec ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                      <div className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="font-medium">Points toward {selectedEvaluation.nextTierSpec.name}</span>
                          <span className="font-semibold tabular-nums">
                            {selectedEvaluation.points.toLocaleString()} / {selectedEvaluation.nextTierSpec.minPoints.toLocaleString()} pts
                          </span>
                        </div>
                        <div className="h-2.5 rounded-full bg-background border overflow-hidden">
                          <div
                            className="h-full bg-amber-500 transition-all"
                            style={{ width: `${selectedEvaluation.pointsProgressPct}%` }}
                          />
                        </div>
                      </div>
                      <div className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="font-medium">Tenure toward {selectedEvaluation.nextTierSpec.name}</span>
                          <span className="font-semibold tabular-nums">
                            {selectedEvaluation.tenureYears.toFixed(1)} / {selectedEvaluation.nextTierSpec.minYears} yrs
                          </span>
                        </div>
                        <div className="h-2.5 rounded-full bg-background border overflow-hidden">
                          <div
                            className="h-full bg-emerald-500 transition-all"
                            style={{ width: `${selectedEvaluation.tenureProgressPct}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs font-semibold text-amber-600 dark:text-amber-300 flex items-center gap-1.5">
                      <Trophy className="h-4 w-4" /> Highest Resident Tier unlocked! Apply 20% PT / 20% Nutrition / 15% Physio automatically.
                    </p>
                  )}
                </div>

                {/* Step 2: 12 Giant Touch Action Buttons */}
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground mb-3">
                    Step 2: Tap an Official Action to Credit Points Immediately
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {INZAN_OFFICIAL_EARNING_ACTIONS.map((action) => (
                      <button
                        key={action.key}
                        type="button"
                        disabled={awardingAction === action.key}
                        onClick={() => handleAwardAction(action)}
                        className="p-3.5 rounded-xl border bg-card hover:bg-muted/70 hover:border-amber-500/50 transition-all text-left flex items-center justify-between gap-2 min-h-[64px] cursor-pointer active:scale-[0.99] disabled:opacity-60"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-foreground truncate">{action.shortLabel}</p>
                          <p className="text-[11px] text-muted-foreground truncate">{action.category} · {action.frequencyLabel}</p>
                        </div>
                        <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30 text-xs font-bold shrink-0 px-2.5 py-1">
                          +{action.points}
                        </Badge>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-8 rounded-2xl border border-dashed text-center space-y-2 text-muted-foreground">
                <Users className="h-8 w-8 mx-auto opacity-60" />
                <p className="text-sm font-medium text-foreground">Pick a member above to start awarding points or checking discounts</p>
                <p className="text-xs">Self-award, duplicate Google reviews, and duplicate same-year birthday bonuses are blocked automatically.</p>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Right 4 cols: Upgrade Radar + Recent Ledger */}
        <div className="xl:col-span-4 space-y-5">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-amber-500" />
                Close to Tier Upgrade
              </CardTitle>
              <CardDescription>Celebrate upgrades at the desk or via WhatsApp</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {programSummary.closeToUpgrade.length === 0 ? (
                <p className="text-xs text-muted-foreground py-4 text-center">No members within 150 pts of a tier jump yet.</p>
              ) : (
                programSummary.closeToUpgrade.map(({ client, evalResult }) => (
                  <div
                    key={client.id}
                    className="p-3 rounded-xl border bg-muted/25 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => setSelectedClientId(client.id)}
                        className="text-sm font-semibold hover:underline truncate block text-left"
                      >
                        {client.name}
                      </button>
                      <p className="text-[11px] text-muted-foreground">
                        Needs {evalResult.pointsRemaining} pts · {evalResult.monthsRemaining} mo → {evalResult.nextTierSpec?.name}
                      </p>
                    </div>
                    <Badge variant="outline" className="text-[11px] shrink-0">
                      {evalResult.overallProgressPct}%
                    </Badge>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Recent Points Activity</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {recentLedger.length === 0 ? (
                <p className="text-xs text-muted-foreground py-3 text-center">No recent point transactions logged.</p>
              ) : (
                recentLedger.map((t, i) => (
                  <div key={t.id || i} className="text-xs p-2.5 rounded-lg bg-muted/30 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold truncate">{t.memberName || t.memberId}</p>
                      <p className="text-[11px] text-muted-foreground truncate">{t.description}</p>
                    </div>
                    <Badge variant={t.type === 'credit' ? 'default' : 'destructive'} className="shrink-0">
                      {t.type === 'credit' ? '+' : '-'}{t.amount}
                    </Badge>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Manager Adjustment Dialog */}
      <Dialog open={adjustOpen} onOpenChange={setAdjustOpen}>
        <DialogContent className="max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle>Manager Points Adjustment</DialogTitle>
            <DialogDescription>
              Logged to permanent ledger with your name and audit reason ({selectedClient?.name}).
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="grid grid-cols-2 gap-2">
              <Button
                type="button"
                variant={adjustMode === 'credit' ? 'default' : 'outline'}
                onClick={() => setAdjustMode('credit')}
              >
                + Add Points
              </Button>
              <Button
                type="button"
                variant={adjustMode === 'debit' ? 'destructive' : 'outline'}
                onClick={() => setAdjustMode('debit')}
              >
                − Remove Points
              </Button>
            </div>
            <div className="space-y-1.5">
              <Label>Points Amount</Label>
              <Input type="number" min={1} value={adjustAmount} onChange={(e) => setAdjustAmount(e.target.value)} placeholder="e.g. 200" />
            </div>
            <div className="space-y-1.5">
              <Label>Audit Reason *</Label>
              <Input value={adjustReason} onChange={(e) => setAdjustReason(e.target.value)} placeholder="e.g. Forgotten referral within 30 days" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAdjustOpen(false)}>Cancel</Button>
            <Button onClick={handleManualAdjustment} disabled={adjusting}>
              {adjusting ? 'Saving...' : 'Confirm Adjustment'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Playbook & FAQ Reference Dialog */}
      <Dialog open={playbookOpen} onOpenChange={setPlaybookOpen}>
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto rounded-2xl">
          <DialogHeader>
            <DialogTitle>INZAN Loyalty Program — Staff Playbook &amp; FAQ</DialogTitle>
            <DialogDescription>
              Tone of voice: Calm, confident, intentional. Never push a sale — celebrate consistency.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-5 text-sm">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {INZAN_LOYALTY_TIERS.map((tier) => (
                <div key={tier.key} className="p-3.5 rounded-xl border space-y-2" style={{ borderColor: tier.accentHex }}>
                  <p className="font-bold uppercase tracking-wider">{tier.name}</p>
                  <p className="text-xs text-muted-foreground">{tier.minYears} yr+ &amp; {tier.minPoints.toLocaleString()}+ pts</p>
                  <ul className="text-xs space-y-1">
                    {tier.perks.map((p) => (
                      <li key={p}>• {p}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            <div className="space-y-2">
              <h4 className="font-bold text-xs uppercase tracking-wider text-muted-foreground">Member FAQ &amp; Policy</h4>
              {INZAN_LOYALTY_FAQ.map((item) => (
                <div key={item.q} className="p-3 rounded-xl bg-muted/40 border">
                  <p className="font-semibold text-xs">{item.q}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">{item.a}</p>
                </div>
              ))}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
