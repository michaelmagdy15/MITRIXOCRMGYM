import { useEffect, useState } from 'react';
import { Award, CheckCircle2, ShieldCheck, Sparkles, Trophy, Users } from 'lucide-react';
import type { MasterDashboardPayload } from '@shared/types';
import { api } from '../lib/api';
import {
  Card,
  ExpandablePanel,
  InzanSignatureDashes,
  SectionEyebrow,
  TierBadge,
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

const EARNING_ACTIONS = [
  { action: 'Refer a Friend (Converted)', points: '+200 pts', owner: 'Sales / Front Desk' },
  { action: 'Yearly Membership Renewal', points: '+100 pts', owner: 'CRM Auto / Sales' },
  { action: 'Complete 20 Workouts Milestone', points: '+50 pts', owner: 'Attendance Gate' },
  { action: 'Verified Google Review', points: '+50 pts', owner: 'Experience / Marketing' },
  { action: 'Birthday Month Check-In', points: '+40 pts', owner: 'Experience' },
  { action: 'Complete Monthly Inzan Challenge', points: '+30 pts', owner: 'Fitness Coaches' },
  { action: 'Nutrition Consultation Session', points: '+25 pts', owner: 'Nutrition / Fitness' },
  { action: 'Personal Training Session', points: '+20 pts', owner: 'Coaches' },
  { action: 'Physiotherapy / Recovery Session', points: '+20 pts', owner: 'Recovery' },
  { action: 'Join Group Class Booking', points: '+20 pts', owner: 'Group Fitness' },
  { action: 'Attend Community Event', points: '+10 pts', owner: 'Experience' },
  { action: 'Attend Any Class / Facility Check-In', points: '+5 pts', owner: 'Access Gate' },
];

export function LoyaltyProgramView() {
  const [data, setData] = useState<MasterDashboardPayload['loyalty'] | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void api
      .getMasterDashboard()
      .then((res) => setData(res.loyalty))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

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
            Live CRM tier distribution, retention KPIs, and staff execution matrix
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--card)]">
          <Award className="w-4 h-4 text-[var(--inzan-gold)]" />
          3-Tier Habit & Tenure Framework
        </span>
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

      {/* 12 Earning Actions Matrix */}
      <Card className="p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <SectionEyebrow accent="gold">12 Earning Actions</SectionEyebrow>
            <h3 className="text-sm font-semibold mt-1">
              Point Allocation & Department Accountability
            </h3>
          </div>
          <Sparkles className="w-4 h-4 text-[var(--inzan-gold)]" />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {EARNING_ACTIONS.map((row) => (
            <div
              key={row.action}
              className="flex items-center justify-between gap-2 p-3 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/25 text-xs"
            >
              <div className="min-w-0">
                <p className="font-semibold truncate">{row.action}</p>
                <p className="text-[11px] text-[var(--muted-foreground)] truncate">{row.owner}</p>
              </div>
              <span className="font-bold text-[var(--inzan-gold)] shrink-0 tabular-nums">
                {row.points}
              </span>
            </div>
          ))}
        </div>
      </Card>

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
              Confirm tier eligibility in Member Profile before applying Resident/Resilient bring-a-friend passes or birthday perks.
            </p>
          </div>
          <div className="space-y-1.5">
            <p className="font-semibold flex items-center gap-1.5">
              <Award className="w-3.5 h-3.5 text-emerald-500" /> Coaches & Sales Team
            </p>
            <p className="text-[var(--muted-foreground)]">
              Surface the 5% / 10% / 20% PT & Nutrition discount during renewal conversations to increase cross-service uptake.
            </p>
          </div>
          <div className="space-y-1.5">
            <p className="font-semibold flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-blue-400" /> Fair-Play Rules
            </p>
            <p className="text-[var(--muted-foreground)]">
              Check-in points cap daily against duplicate gate scans. Referral +200 bonus credits only upon paid new membership activation.
            </p>
          </div>
        </div>
      </ExpandablePanel>
    </div>
  );
}
