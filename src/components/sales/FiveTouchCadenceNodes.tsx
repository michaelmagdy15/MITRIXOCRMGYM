import React from 'react';
import type { Client } from '../../types';
import { Badge } from '@/components/ui/badge';
import { INZAN_FOLLOWUP_SEQUENCE } from '../../utils/salesManualEngine';
import {
  buildPolicyCadenceSummary,
  DEFAULT_SALES_POLICY_SETTINGS,
  SalesPolicySettings,
} from '../../utils/salesPolicyEngine';

interface FiveTouchCadenceNodesProps {
  lead: Partial<Client>;
  policy?: SalesPolicySettings;
  compact?: boolean;
}

export const FiveTouchCadenceNodes: React.FC<FiveTouchCadenceNodesProps> = ({
  lead,
  policy = DEFAULT_SALES_POLICY_SETTINGS,
  compact = false,
}) => {
  const { touch, expiry } = buildPolicyCadenceSummary(lead, policy);
  const completedCount = Math.max(
    Array.isArray(lead.interactions) ? lead.interactions.length : 0,
    lead.lastContactDate || (lead as any).lastCalledAt || lead.lastCallText ? 1 : 0
  );

  const isExistingMember =
    String(lead.status || '').trim().toLowerCase() === 'active' ||
    String(lead.status || '').trim().toLowerCase() === 'expired';
  const isEvergreen = expiry.isReferralOrInvitation || isExistingMember;

  return (
    <div className={`flex flex-wrap items-center gap-2 ${compact ? 'text-[10px]' : 'text-[11px]'}`}>
      {/* 5-Node Visual Stepper: ●─●─◉─○─○ */}
      <div
        className="inline-flex items-center gap-1 rounded-lg border border-border/70 bg-muted/40 px-2 py-0.5"
        title={`Touch ${touch.touchNumber}/5 (${touch.timingLabel}): ${touch.objective}`}
      >
        {policy.followupCadenceDays.map((dayOffset, idx) => {
          const stepNum = idx + 1;
          const isDone = completedCount >= stepNum;
          const isCurrent = !isDone && touch.touchNumber === stepNum;
          const spec = INZAN_FOLLOWUP_SEQUENCE[idx];
          const dayLabel = dayOffset === 0 ? 'Day 0' : `Day ${dayOffset}`;

          return (
            <React.Fragment key={stepNum}>
              <span
                title={`Touch ${stepNum} (${dayLabel}): ${spec?.objective || ''}`}
                className={`inline-flex items-center justify-center rounded-full transition-all ${
                  compact ? 'w-2 h-2' : 'w-2.5 h-2.5'
                } ${
                  isDone
                    ? 'bg-emerald-500 shadow-[0_0_6px_rgba(16,185,129,0.7)]'
                    : isCurrent
                    ? touch.isOverdue
                      ? 'bg-rose-500 ring-2 ring-rose-500/40 animate-pulse'
                      : 'bg-amber-400 ring-2 ring-amber-400/40'
                    : 'bg-muted-foreground/30'
                }`}
              />
              {idx < 4 && (
                <span
                  className={`h-[1.5px] ${compact ? 'w-1.5' : 'w-2.5'} ${
                    completedCount > stepNum ? 'bg-emerald-500/70' : 'bg-border'
                  }`}
                />
              )}
            </React.Fragment>
          );
        })}
        <span
          className={`ml-1 font-bold tabular-nums ${
            touch.isOverdue ? 'text-rose-400' : 'text-muted-foreground'
          }`}
        >
          T{touch.touchNumber}/5 · {touch.timingLabel}
        </span>
      </div>

      {/* Evergreen Referral/Invitation/Member Lock vs 45d Warning / 60d Auto-Unassign Status */}
      {isEvergreen ? (
        <Badge
          title={
            expiry.isReminderDue
              ? `Referral / Invitation >${policy.leadExpiryDays}d without comment — stays locked to rep forever, follow-up reminder only`
              : 'Referrals, Invitations & Active Members never auto-unassign'
          }
          className={`font-bold ${compact ? 'text-[9px] px-1.5 py-0' : 'text-[10px]'} ${
            expiry.isReminderDue
              ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
              : 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40'
          }`}
        >
          ∞ Evergreen{expiry.isReminderDue ? ` · Reminder (${expiry.daysSinceLastComment}d)` : ''}
        </Badge>
      ) : expiry.status === 'ownership_expired' ? (
        <Badge
          title={`No comment logged for ${expiry.daysSinceLastComment} days — automatically unassigned / moved to Win-Back Vault`}
          className={`font-bold ${compact ? 'text-[9px] px-1.5 py-0' : 'text-[10px]'} bg-red-500/15 text-red-400 border-red-500/35`}
        >
          Auto-Unassign Due ({expiry.daysSinceLastComment}d)
        </Badge>
      ) : expiry.status === 'warning_due' ? (
        <Badge
          title={`No comment for ${expiry.daysSinceLastComment}d! Add a comment within ${expiry.daysRemaining}d before automatic unassignment`}
          className={`font-bold animate-pulse ${compact ? 'text-[9px] px-1.5 py-0' : 'text-[10px]'} bg-amber-500/20 text-amber-300 border-amber-500/50`}
        >
          ⚠️ 1.5m Alarm · {expiry.daysRemaining}d left
        </Badge>
      ) : expiry.status === 'pre_operation_grace' ? (
        <Badge
          variant="outline"
          title={`Clock starts on Official Operation Day (${expiry.operationStartDateIso}) — protected until then`}
          className={`font-semibold ${compact ? 'text-[9px] px-1.5 py-0' : 'text-[10px]'} border-emerald-500/35 text-emerald-400 bg-emerald-500/10`}
        >
          Grace → {expiry.operationStartDateIso}
        </Badge>
      ) : expiry.status === 'active' ? (
        <Badge
          variant="outline"
          title={`Every logged comment resets this ${policy.leadExpiryDays}-day clock`}
          className={`font-semibold ${compact ? 'text-[9px] px-1.5 py-0' : 'text-[10px]'} ${
            expiry.daysRemaining <= 15
              ? 'border-amber-500/45 text-amber-400 bg-amber-500/10'
              : 'border-border text-muted-foreground'
          }`}
        >
          {expiry.daysRemaining}d Lock Left
        </Badge>
      ) : null}
    </div>
  );
};
