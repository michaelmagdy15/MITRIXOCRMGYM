import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import {
  Award,
  CheckCircle2,
  Gift,
  MessageCircle,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trophy,
  Users,
} from 'lucide-react';
import type {
  CrmMemberMatch,
  LoyaltyActionSpec,
  LoyaltyLedgerEntry,
  LoyaltyProgramMetrics,
} from '@shared/types';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';
import {
  Button,
  Card,
  ExpandablePanel,
  Input,
  InzanSignatureDashes,
  Modal,
  SectionEyebrow,
  Select,
  TierBadge,
  cn,
} from '../components/ui';

const LOYALTY_TIERS = [
  {
    key: 'regular' as const,
    name: 'Regular',
    qualification: '1 Year Active Membership + 1,000 Points',
    accentBorder: 'border-[#c47b4b]/40',
    rewards: [
      '5% member discount on Personal Training & Nutrition packages',
      'Signature Birthday Month Reward & point multiplier',
      'Member-only priority notification on seasonal community challenges',
    ],
  },
  {
    key: 'resilient' as const,
    name: 'Resilient',
    qualification: '2 Years Active Membership + 2,000 Points',
    accentBorder: 'border-[#c8d1dc]/45',
    rewards: [
      '10% member discount on PT, Nutrition & Physiotherapy services',
      'Monthly complimentary Group Class + 1 Bring-a-Friend pass',
      'Quarterly member giveaways & apparel drops',
    ],
  },
  {
    key: 'resident' as const,
    name: 'Resident',
    qualification: '3 Years Active Membership + 3,000 Points',
    accentBorder: 'border-[#d4a95b]/60',
    rewards: [
      '20% member discount on PT & Nutrition + 15% on Physiotherapy',
      'Complimentary workshops, VIP community events & premium giveaways',
      'Dedicated Experience Lead concierge & priority locker allocation',
    ],
  },
];

export function LoyaltyProgramView() {
  const { user } = useAuth();
  const [data, setData] = useState<LoyaltyProgramMetrics | null>(null);
  const [actions, setActions] = useState<LoyaltyActionSpec[]>([]);
  const [recentAwards, setRecentAwards] = useState<LoyaltyLedgerEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncingCrm, setSyncingCrm] = useState(false);

  // Award Points Modal
  const [awardOpen, setAwardOpen] = useState(false);
  const [memberSearch, setMemberSearch] = useState('');
  const [memberMatches, setMemberMatches] = useState<CrmMemberMatch[]>([]);
  const [searchingMembers, setSearchingMembers] = useState(false);
  const [selectedMemberId, setSelectedMemberId] = useState('');
  const [selectedMemberName, setSelectedMemberName] = useState('');
  const [selectedActionKey, setSelectedActionKey] = useState('refer_friend');
  const [awardNote, setAwardNote] = useState('');
  const [awarding, setAwarding] = useState(false);

  const canSyncCrm = user ? user.roleLevel === 'executive' || user.roleLevel === 'manager' : false;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getLoyaltyOverview();
      setData(res.loyalty);
      setActions(res.actions);
      setRecentAwards(res.recentAwards);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed loading Loyalty Program');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!awardOpen) return;
    const q = memberSearch.trim();
    if (q.length < 2) {
      setMemberMatches([]);
      return;
    }
    setSearchingMembers(true);
    const t = window.setTimeout(() => {
      void api
        .searchCrmMembers(q)
        .then((res) => setMemberMatches(res.members))
        .catch(() => setMemberMatches([]))
        .finally(() => setSearchingMembers(false));
    }, 150);
    return () => window.clearTimeout(t);
  }, [awardOpen, memberSearch]);

  const handleSyncCrmPoints = async () => {
    setSyncingCrm(true);
    try {
      const res = await api.syncLoyaltyCrm();
      toast.success(
        `Synced ${res.monthKey}: ${res.creditsApplied} new point credits across ${res.walletsUpdated} wallets`
      );
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Loyalty CRM sync failed');
    } finally {
      setSyncingCrm(false);
    }
  };

  const handleAwardSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMemberId.trim()) {
      toast.error('Select or enter a Member ID');
      return;
    }
    setAwarding(true);
    try {
      const res = await api.awardLoyaltyPoints({
        memberId: selectedMemberId.trim(),
        memberName: selectedMemberName.trim() || selectedMemberId.trim(),
        actionKey: selectedActionKey,
        note: awardNote.trim(),
      });
      toast.success(
        `+${res.points} pts credited to ${selectedMemberName || selectedMemberId} (wallet: ${res.newBalance} pts)`
      );
      setAwardOpen(false);
      setMemberSearch('');
      setSelectedMemberId('');
      setSelectedMemberName('');
      setAwardNote('');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed awarding points');
    } finally {
      setAwarding(false);
    }
  };

  const openQuickAward = (memberId: string, name: string) => {
    setSelectedMemberId(memberId);
    setSelectedMemberName(name);
    setMemberSearch(name);
    setAwardOpen(true);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-[var(--border)]">
        <div>
          <div className="flex items-center gap-2.5">
            <SectionEyebrow accent="gold">INZAN Loyalty Architecture</SectionEyebrow>
            <InzanSignatureDashes />
          </div>
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight mt-1">
            Regular · Resilient · Resident Loyalty Program
          </h2>
          <p className="text-xs text-[var(--muted-foreground)] mt-0.5">
            Live CRM wallets, Almost-There tier upgrade radar, and 12 automated earning rules
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canSyncCrm && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void handleSyncCrmPoints()}
              disabled={syncingCrm}
            >
              <RefreshCw className={cn('w-3.5 h-3.5', syncingCrm && 'animate-spin')} />
              {syncingCrm ? 'Syncing MTD...' : 'Sync MTD CRM Points'}
            </Button>
          )}
          <Button size="sm" onClick={() => setAwardOpen(true)}>
            <Plus className="w-4 h-4" /> Award Member Points
          </Button>
        </div>
      </div>

      {loading && (
        <div className="h-1.5 w-full rounded-full bg-[var(--secondary)] overflow-hidden">
          <div className="h-full w-1/2 bg-[var(--inzan-gold)] animate-pulse" />
        </div>
      )}

      {/* Live CRM KPIs */}
      {data && (
        <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
          <Card className="p-4">
            <p className="text-[11px] text-[var(--muted-foreground)]">Active Members Tracked</p>
            <p className="text-2xl font-bold tabular-nums mt-1">
              {data.enrolledActiveMembers.toLocaleString()}
            </p>
          </Card>
          <Card className="p-4">
            <p className="text-[11px] text-[var(--muted-foreground)]">Points Issued</p>
            <p className="text-2xl font-bold tabular-nums mt-1 text-[var(--inzan-gold)]">
              {data.totalPointsIssued.toLocaleString()}
            </p>
          </Card>
          <Card className="p-4">
            <p className="text-[11px] text-[var(--muted-foreground)]">Retention Rate</p>
            <p className="text-2xl font-bold tabular-nums mt-1">{data.kpis.retentionRatePct}%</p>
          </Card>
          <Card className="p-4">
            <p className="text-[11px] text-[var(--muted-foreground)]">Visits / Week</p>
            <p className="text-2xl font-bold tabular-nums mt-1">{data.kpis.weeklyAttendanceFreq}</p>
          </Card>
          <Card className="p-4">
            <p className="text-[11px] text-[var(--muted-foreground)]">Referral Rate</p>
            <p className="text-2xl font-bold tabular-nums mt-1">{data.kpis.referralRatePct}%</p>
          </Card>
          <Card className="p-4">
            <p className="text-[11px] text-[var(--muted-foreground)]">Service Uptake</p>
            <p className="text-2xl font-bold tabular-nums mt-1">{data.kpis.serviceUptakePct}%</p>
          </Card>
        </div>
      )}

      {/* 3 Tiers Comparison */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {LOYALTY_TIERS.map((tier) => {
          const count = data?.tiers[tier.key] ?? 0;
          return (
            <Card key={tier.key} className={`p-5 space-y-4 border ${tier.accentBorder}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="space-y-1.5">
                  <TierBadge tier={tier.key} />
                  <h3 className="text-lg font-bold">{tier.name}</h3>
                </div>
                <div className="text-right">
                  <p className="text-[10px] uppercase tracking-wider text-[var(--muted-foreground)]">
                    CRM Count
                  </p>
                  <p className="text-2xl font-bold tabular-nums">{count}</p>
                </div>
              </div>

              <div className="p-2.5 rounded-lg bg-[var(--secondary)]/50 text-xs font-medium flex items-center gap-2">
                <Trophy className="w-3.5 h-3.5 text-[var(--inzan-gold)] shrink-0" />
                {tier.qualification}
              </div>

              <ul className="space-y-2 text-xs">
                {tier.rewards.map((r) => (
                  <li key={r} className="flex items-start gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 mt-0.5 shrink-0" />
                    <span>{r}</span>
                  </li>
                ))}
              </ul>
            </Card>
          );
        })}
      </div>

      {/* Goal Gradient: Almost-There Tier Radar */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <SectionEyebrow accent="gold">Goal Gradient Tier Radar</SectionEyebrow>
            <h3 className="text-sm font-semibold mt-1">
              Members Closest to Unlocking Next Tier (1-Click Retention Nudge)
            </h3>
          </div>
          <span className="text-xs text-[var(--muted-foreground)]">
            {data?.radar?.length ?? 0} candidates tracked
          </span>
        </div>

        {!data?.radar?.length ? (
          <p className="text-xs text-[var(--muted-foreground)] py-4 text-center">
            Run Sync MTD CRM Points above or award initial points to populate tier proximity radar.
          </p>
        ) : (
          <div className="space-y-2.5">
            {data.radar.slice(0, 8).map((m) => (
              <div
                key={m.memberId}
                className="p-3.5 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/25 flex flex-col md:flex-row md:items-center justify-between gap-3"
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold truncate">{m.name}</span>
                    <TierBadge tier={m.currentTier} />
                    <span className="text-[11px] text-[var(--muted-foreground)]">→</span>
                    <TierBadge tier={m.nextTier} />
                    <span className="text-[11px] font-bold text-[var(--inzan-gold)]">
                      {m.proximityPct}% close
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-[var(--secondary)] overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-[#b88730] to-[#f0cd86]"
                      style={{ width: `${m.proximityPct}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-[var(--muted-foreground)]">
                    Current: {m.currentPoints.toLocaleString()} pts ({m.tenureDays}d tenure) · Needs{' '}
                    {m.pointsNeeded.toLocaleString()} pts{' '}
                    {m.daysToTenure > 0 ? `& ${m.daysToTenure}d tenure` : ' (tenure met!)'}
                  </p>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {m.whatsappUrl && (
                    <a
                      href={m.whatsappUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-500 text-xs font-medium hover:bg-emerald-500/20"
                    >
                      <MessageCircle className="w-3.5 h-3.5" /> WhatsApp
                    </a>
                  )}
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => openQuickAward(m.memberId, m.name)}
                  >
                    <Gift className="w-3.5 h-3.5" /> Credit
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* 12 Earning Actions Matrix & Recent Ledger */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <Card className="xl:col-span-7 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <SectionEyebrow accent="gold">12 Earning Actions</SectionEyebrow>
              <h3 className="text-sm font-semibold mt-1">
                Point Allocation & Department Accountability
              </h3>
            </div>
            <Sparkles className="w-4 h-4 text-[var(--inzan-gold)]" />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {actions.map((row) => (
              <div
                key={row.key}
                className="flex items-center justify-between gap-2 p-3 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/25 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-semibold truncate">{row.label}</p>
                  <p className="text-[11px] text-[var(--muted-foreground)] truncate">
                    {row.ownerDepartment} · {row.category}
                  </p>
                </div>
                <span className="font-bold text-[var(--inzan-gold)] shrink-0 tabular-nums">
                  +{row.points} pts
                </span>
              </div>
            ))}
          </div>
        </Card>

        <Card className="xl:col-span-5 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <SectionEyebrow accent="gold">Audit Ledger</SectionEyebrow>
              <h3 className="text-sm font-semibold mt-1">Recent Loyalty Point Credits</h3>
            </div>
            <Award className="w-4 h-4 text-[var(--inzan-gold)]" />
          </div>

          {recentAwards.length === 0 ? (
            <p className="text-xs text-[var(--muted-foreground)] py-6 text-center">
              No loyalty credits recorded in Ops Ledger yet.
            </p>
          ) : (
            <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
              {recentAwards.map((entry) => (
                <div
                  key={entry.id}
                  className="p-2.5 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/20 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-semibold truncate">{entry.memberName}</p>
                    <p className="text-[11px] text-[var(--muted-foreground)] truncate">
                      {entry.actionKey.replace(/_/g, ' ')} · by {entry.awardedByName}
                    </p>
                  </div>
                  <span className="font-bold text-emerald-500 shrink-0 tabular-nums">
                    +{entry.points}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Expandable Staff Playbook & Governance */}
      <ExpandablePanel
        title="Staff Execution Playbook & Fair-Play Point Governance"
        summary="Eligibility rules, discount verification, and fraud prevention"
      >
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div className="space-y-1.5">
            <p className="font-semibold flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-[var(--inzan-gold)]" /> Front Desk & Experience
            </p>
            <p className="text-[var(--muted-foreground)]">
              Confirm tier eligibility via CRM Member Search before applying Resident/Resilient bring-a-friend passes or birthday perks.
            </p>
          </div>
          <div className="space-y-1.5">
            <p className="font-semibold flex items-center gap-1.5">
              <Award className="w-3.5 h-3.5 text-emerald-500" /> Coaches & Sales Team
            </p>
            <p className="text-[var(--muted-foreground)]">
              Use the 5% / 10% / 20% PT & Nutrition discounts to move Regular/Resilient members into higher recurring service utilization.
            </p>
          </div>
          <div className="space-y-1.5">
            <p className="font-semibold flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-blue-400" /> Fair-Play Rules
            </p>
            <p className="text-[var(--muted-foreground)]">
              Automated Sync enforces a unique dedupe key per check-in day and per renewal payment so duplicate credits never occur.
            </p>
          </div>
        </div>
      </ExpandablePanel>

      {/* Award Loyalty Points Modal */}
      <Modal
        open={awardOpen}
        onClose={() => setAwardOpen(false)}
        title="Award Loyalty Points to CRM Member"
        subtitle="Writes atomically to Ops Audit Ledger + Live CRM pointsWallets"
      >
        <form onSubmit={(e) => void handleAwardSubmit(e)} className="space-y-3.5">
          <div className="space-y-1.5">
            <label className="block text-xs font-medium">Search CRM Member (name, phone, or ID)</label>
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3 top-3 text-[var(--muted-foreground)]" />
              <Input
                className="pl-9"
                placeholder="Type member name or phone..."
                value={memberSearch}
                onChange={(e) => setMemberSearch(e.target.value)}
              />
            </div>
            {searchingMembers && (
              <div className="h-0.5 w-full bg-[var(--secondary)] overflow-hidden">
                <div className="h-full w-1/2 bg-[var(--inzan-gold)] animate-pulse" />
              </div>
            )}
            {memberMatches.length > 0 && (
              <div className="max-h-36 overflow-y-auto rounded-lg border border-[var(--border)] divide-y divide-[var(--border)]">
                {memberMatches.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setSelectedMemberId(m.memberId);
                      setSelectedMemberName(m.name);
                      setMemberSearch(`${m.name} (${m.phone})`);
                      setMemberMatches([]);
                    }}
                    className="w-full px-3 py-2 text-left text-xs hover:bg-[var(--secondary)] flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="truncate">
                      <strong>{m.name}</strong> · {m.phone} · {m.points} pts
                    </span>
                    <TierBadge tier={m.loyaltyTier} />
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs font-medium">Selected Member ID *</span>
              <Input
                value={selectedMemberId}
                onChange={(e) => setSelectedMemberId(e.target.value)}
                required
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium">Member Name</span>
              <Input
                value={selectedMemberName}
                onChange={(e) => setSelectedMemberName(e.target.value)}
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-xs font-medium">Loyalty Action *</span>
            <Select
              value={selectedActionKey}
              onChange={(e) => setSelectedActionKey(e.target.value)}
            >
              {actions.map((a) => (
                <option key={a.key} value={a.key}>
                  {a.label} (+{a.points} pts)
                </option>
              ))}
            </Select>
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium">Verification Note</span>
            <Input
              placeholder="e.g., Google review verified by Experience Lead"
              value={awardNote}
              onChange={(e) => setAwardNote(e.target.value)}
            />
          </label>

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" onClick={() => setAwardOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={awarding}>
              {awarding ? 'Crediting...' : 'Credit Points'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
