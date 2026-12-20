import React, { useEffect, useMemo, useState } from 'react';
import { Flame, Lock, ShieldAlert, Timer, Unlock, Users } from 'lucide-react';
import type { Client, User } from '../../types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DEFAULT_SALES_POLICY_SETTINGS,
  evaluateSlaPulse,
  SalesPolicySettings,
  SlaPulseEvaluation,
} from '../../utils/salesPolicyEngine';
import { isConvertedLead, isExpiredMemberForSales, isOutOfSelectionLead } from '../../utils/salesPipelineBuckets';
import { isClientBlacklisted } from '../../utils/blacklist';
import { isLitePerfActive } from '../../utils/lowSpecPerf';
import { isOwnedByAnotherSalesRep } from '../../utils/permissions';

interface LiveSlaPulseBarProps {
  leads: Client[];
  policy?: SalesPolicySettings;
  currentUser: User | null;
  canSeeAllSalesNumbers?: boolean;
  onClaimLead: (lead: Client) => Promise<void> | void;
  onInspectLead: (lead: Client) => void;
  sharkTankFilterActive: boolean;
  onToggleSharkTankFilter: () => void;
}

function formatMmSs(totalSec: number): string {
  const clamped = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(clamped / 3600);
  const m = Math.floor((clamped % 3600) / 60);
  const s = clamped % 60;
  if (h > 0) {
    return `${h}h ${String(m).padStart(2, '0')}m`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const LiveSlaPulseBar: React.FC<LiveSlaPulseBarProps> = ({
  leads,
  policy = DEFAULT_SALES_POLICY_SETTINGS,
  currentUser,
  canSeeAllSalesNumbers = true,
  onClaimLead,
  onInspectLead,
  sharkTankFilterActive,
  onToggleSharkTankFilter,
}) => {
  const litePerf = isLitePerfActive();
  const [tickNow, setTickNow] = useState(() => new Date());

  // Pre-filter only open unblacklisted/unconverted leads so timer ticks never re-scan 30K+ records
  const candidateLeads = useMemo(() => {
    const out: Client[] = [];
    for (const lead of leads || []) {
      if (
        !lead ||
        lead.isDeleted ||
        isConvertedLead(lead) ||
        isExpiredMemberForSales(lead) ||
        isOutOfSelectionLead(lead) ||
        isClientBlacklisted(lead)
      ) {
        continue;
      }
      if (String(lead.status || '').trim().toLowerCase() !== 'lead') continue;
      out.push(lead);
    }
    return out;
  }, [leads]);

  const { urgentItems, sharkTankCount, hasFastCountdown } = useMemo(() => {
    const evaluated: Array<{ lead: Client; pulse: SlaPulseEvaluation }> = [];
    let poolCount = 0;
    let fastUrgent = false;

    for (const lead of candidateLeads) {
      const pulse = evaluateSlaPulse(lead, policy, tickNow);
      if (pulse.claimState === 'logged') continue;
      if (pulse.claimState === 'shark_tank_pool') {
        poolCount += 1;
      } else if (!canSeeAllSalesNumbers && isOwnedByAnotherSalesRep(lead, currentUser)) {
        continue;
      }
      if (pulse.secondsRemaining > 0 && pulse.secondsRemaining < 300) {
        fastUrgent = true;
      }
      evaluated.push({ lead, pulse });
    }

    evaluated.sort((a, b) => {
      const rank = (u: SlaPulseEvaluation['urgency']) =>
        u === 'breached' ? 0 : u === 'red' ? 1 : u === 'amber' ? 2 : 3;
      const diff = rank(a.pulse.urgency) - rank(b.pulse.urgency);
      if (diff !== 0) return diff;
      return a.pulse.secondsRemaining - b.pulse.secondsRemaining;
    });

    return {
      urgentItems: evaluated.slice(0, 6),
      sharkTankCount: poolCount,
      hasFastCountdown: fastUrgent,
    };
  }, [candidateLeads, policy, tickNow, canSeeAllSalesNumbers, currentUser]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (candidateLeads.length === 0) return;

    const intervalMs = litePerf || !hasFastCountdown ? 15_000 : 1_000;
    let id: number | null = null;

    const startTicker = () => {
      if (id !== null) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      id = window.setInterval(() => setTickNow(new Date()), intervalMs);
    };

    const stopTicker = () => {
      if (id !== null) {
        window.clearInterval(id);
        id = null;
      }
    };

    const onVisChange = () => {
      if (document.visibilityState === 'hidden') {
        stopTicker();
      } else {
        setTickNow(new Date());
        startTicker();
      }
    };

    startTicker();
    document.addEventListener('visibilitychange', onVisChange);
    return () => {
      stopTicker();
      document.removeEventListener('visibilitychange', onVisChange);
    };
  }, [candidateLeads.length, litePerf, hasFastCountdown]);

  if (urgentItems.length === 0 && sharkTankCount === 0) {
    return null;
  }

  return (
    <div className="relative z-10 rounded-2xl border border-amber-500/35 bg-card shadow-sm px-3 py-2 sm:px-3.5 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="inline-flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-amber-400">
            <Timer className={`h-4 w-4 ${litePerf ? '' : 'animate-pulse'}`} />
            Live Response Timer
          </span>
          <span className="hidden sm:inline text-[11px] text-muted-foreground">
            {policy.walkinSlaMinutes}m Walk-In · {policy.inboundSlaMinutes}m New Lead ·{' '}
            {Math.round(policy.missedCallSlaMinutes / 60)}h Missed Call · Log a Call to Keep Ownership
          </span>
        </div>

        <Button
          type="button"
          size="sm"
          variant={sharkTankFilterActive ? 'default' : 'outline'}
          onClick={onToggleSharkTankFilter}
          className={`h-7 text-xs font-bold gap-1.5 cursor-pointer ${
            sharkTankFilterActive
              ? 'bg-rose-600 hover:bg-rose-700 text-white'
              : sharkTankCount > 0
              ? 'border-rose-500/45 text-rose-400 hover:bg-rose-500/10'
              : ''
          }`}
        >
          <Flame className="h-3.5 w-3.5" />
          Up-for-Grabs Pool ({sharkTankCount})
        </Button>
      </div>

      {urgentItems.length > 0 && (
        <div className="flex items-stretch gap-2 overflow-x-auto pb-1">
          {urgentItems.map(({ lead, pulse }) => {
            const isClaimedByMe = Boolean(currentUser?.id && lead.claimedBy === currentUser.id && pulse.claimState === 'claimed_active');
            const isClaimedOther = Boolean(lead.claimedBy && !isClaimedByMe && pulse.claimState === 'claimed_active');

            const strokeColor =
              pulse.urgency === 'breached' || pulse.urgency === 'red'
                ? '#f43f5e'
                : pulse.urgency === 'amber'
                ? '#f59e0b'
                : '#10b981';

            const radius = 14;
            const circumference = 2 * Math.PI * radius;
            const dashOffset = circumference * (1 - pulse.pctRemaining / 100);

            return (
              <div
                key={lead.id}
                className={`min-w-[230px] max-w-[265px] shrink-0 rounded-xl border p-2.5 flex items-center justify-between gap-2.5 transition-all ${
                  pulse.urgency === 'breached'
                    ? 'border-rose-500/50 bg-rose-500/10'
                    : pulse.urgency === 'red'
                    ? 'border-rose-500/35 bg-rose-500/5 animate-pulse'
                    : pulse.urgency === 'amber'
                    ? 'border-amber-500/35 bg-amber-500/5'
                    : 'border-emerald-500/35 bg-emerald-500/5'
                }`}
              >
                {/* SVG Ring */}
                <div className="relative h-9 w-9 shrink-0 flex items-center justify-center">
                  <svg className="h-9 w-9 -rotate-90" viewBox="0 0 36 36">
                    <circle
                      cx="18"
                      cy="18"
                      r={radius}
                      fill="none"
                      stroke="currentColor"
                      className="text-muted/40"
                      strokeWidth="3"
                    />
                    <circle
                      cx="18"
                      cy="18"
                      r={radius}
                      fill="none"
                      stroke={strokeColor}
                      strokeWidth="3"
                      strokeDasharray={circumference}
                      strokeDashoffset={dashOffset}
                      strokeLinecap="round"
                    />
                  </svg>
                  <span className="absolute text-[9px] font-mono font-black">
                    {pulse.urgency === 'breached' ? '0s' : `${pulse.pctRemaining}%`}
                  </span>
                </div>

                {/* Details */}
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-extrabold truncate">{lead.name || 'New Lead'}</div>
                  <div className="flex items-center gap-1 flex-wrap mt-0.5">
                    <Badge variant="outline" className="text-[9px] px-1 py-0">
                      {pulse.channelLabel}
                    </Badge>
                    <span
                      className={`text-[10px] font-mono font-bold ${
                        pulse.urgency === 'breached' || pulse.urgency === 'red'
                          ? 'text-rose-400'
                          : pulse.urgency === 'amber'
                          ? 'text-amber-400'
                          : 'text-emerald-400'
                      }`}
                    >
                      {pulse.isOverdueRelease
                        ? '24h Overdue'
                        : pulse.urgency === 'breached'
                        ? "Time's Up · Call Now"
                        : `${formatMmSs(pulse.secondsRemaining)}`}
                    </span>
                  </div>
                </div>

                {/* Claim / Open Button */}
                {isClaimedByMe ? (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => onInspectLead(lead)}
                    className="h-7 px-2 text-[10px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white shrink-0"
                  >
                    <Lock className="h-3 w-3 mr-1" />
                    Log ({formatMmSs(pulse.claimSecondsLeft)})
                  </Button>
                ) : isClaimedOther ? (
                  <Badge variant="secondary" className="text-[9px] shrink-0">
                    <Users className="h-2.5 w-2.5 mr-1" />
                    {lead.claimedByName || 'Claimed'}
                  </Badge>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => void onClaimLead(lead)}
                    className={`h-7 px-2 text-[10px] font-bold shrink-0 cursor-pointer ${
                      pulse.claimState === 'shark_tank_pool'
                        ? 'bg-rose-600 hover:bg-rose-700 text-white'
                        : 'bg-amber-500 hover:bg-amber-600 text-black'
                    }`}
                  >
                    {pulse.claimState === 'shark_tank_pool' ? (
                      <>
                        <Unlock className="h-3 w-3 mr-1" />
                        Claim Pool
                      </>
                    ) : (
                      <>
                        <ShieldAlert className="h-3 w-3 mr-1" />
                        Claim {policy.ownershipClaimTimeoutMinutes}m
                      </>
                    )}
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
