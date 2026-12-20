import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Flame,
  HeartHandshake,
  MessageCircle,
  RefreshCw,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import type { Attendance, Client, User } from '../../types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { normalizeEgyptPhone } from '../../utils/phoneUtils';
import { buildMemberProfileHref, handleSpaAnchorClick } from '../../utils/memberLink';
import {
  computeRetentionRadarLanes,
  DEFAULT_SALES_POLICY_SETTINGS,
  RetentionRadarMemberRow,
  SalesPolicySettings,
} from '../../utils/salesPolicyEngine';

interface RetentionRadarPanelProps {
  allClients: Client[];
  attendances: Attendance[];
  repUser?: User | null;
  policy?: SalesPolicySettings;
  onOpenProfile: (clientId: string) => void;
}

function buildRetentionWaUrl(
  client: Partial<Client>,
  kind: 'ghost' | 'month1' | 'renewal' | 'upsell' | 'referral',
  upsellHint?: string
): string | null {
  const digits = normalizeEgyptPhone(client.phone || '').replace(/\D/g, '');
  if (!digits || digits.length < 10) return null;
  const first = String(client.name || 'Champion').trim().split(/\s+/)[0] || 'Champion';
  const msg =
    kind === 'ghost'
      ? `أهلاً يا ${first}! وحشتنا في INZAN Athletics 💪 لاحظنا إن بقالك فترة مش موجود في النادي — كل تمام؟ تحب نحجزلك سيشن تقييم أو استشفاء الأسبوع ده؟`
      : kind === 'month1'
      ? `أهلاً يا ${first}! طمنا أخبار أول شهر معانا في INZAN إيه؟ لو محتاج أي مساعدة في جدول التمرين أو التغذية إحنا معاك.`
      : kind === 'renewal'
      ? `أهلاً يا ${first} 🌟 اشتراكك في INZAN قرب يجدد! حابب نجهزلك أولوية التجديد ونراجع أهدافك للمرحلة الجاية؟`
      : kind === 'referral'
      ? `يا ${first} عاش على التزامك القوي 🔥 عندك دعوة VIP مجانية لصاحبك/قريبك يجرب الـ 11 زون في INZAN — ابعتلي اسمه ورقمه نجهزله الاستقبال!`
      : `يا ${first} مستواك ما شاء الله ثابت جداً! بناءً على تمرينك رشحنالك ${upsellHint || 'برنامج إضافي'} يضاعف نتيجتك. تحب تفاصيله؟`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(msg)}`;
}

export const RetentionRadarPanel: React.FC<RetentionRadarPanelProps> = ({
  allClients,
  attendances,
  repUser,
  policy = DEFAULT_SALES_POLICY_SETTINGS,
  onOpenProfile,
}) => {
  const radar = useMemo(
    () => computeRetentionRadarLanes(allClients, attendances, policy, repUser),
    [allClients, attendances, policy, repUser]
  );

  const [selectedRenewalWindow, setSelectedRenewalWindow] = useState<number>(
    policy.renewalOutreachWindowsDays[0] || 30
  );

  const activeRenewalRows = useMemo(() => {
    return (
      radar.renewalWindows.find((w) => w.windowDays === selectedRenewalWindow)?.rows || []
    );
  }, [radar.renewalWindows, selectedRenewalWindow]);

  const renderMemberActionRow = (
    row: RetentionRadarMemberRow,
    tone: 'red' | 'amber' | 'emerald',
    waKind: 'ghost' | 'month1' | 'renewal' | 'upsell'
  ) => {
    const waUrl = buildRetentionWaUrl(row.client, waKind, row.recommendedUpsells[0]);
    const refUrl = tone === 'emerald' ? buildRetentionWaUrl(row.client, 'referral') : null;

    return (
      <div
        key={row.client.id}
        className={`rounded-xl border p-3 flex flex-col justify-between gap-2 ${
          tone === 'red'
            ? 'border-rose-500/45 bg-rose-500/10'
            : tone === 'amber'
            ? 'border-amber-500/40 bg-amber-500/10'
            : 'border-emerald-500/40 bg-emerald-500/10'
        }`}
      >
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <a
              href={buildMemberProfileHref(row.client.id)}
              onClick={(e) => handleSpaAnchorClick(e, () => onOpenProfile(row.client.id))}
              title="Open member profile (Ctrl+Click for new tab)"
              className="text-xs font-black text-foreground hover:underline text-left truncate cursor-pointer no-underline"
            >
              {row.client.name}
            </a>
            <a
              href={buildMemberProfileHref(row.client.id)}
              onClick={(e) => handleSpaAnchorClick(e, () => onOpenProfile(row.client.id))}
              title="Open member profile (Ctrl+Click for new tab)"
              className="shrink-0 no-underline"
            >
              <Badge
                className={`text-[10px] cursor-pointer hover:opacity-90 ${
                  tone === 'red'
                    ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                    : tone === 'amber'
                    ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                    : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                }`}
              >
                {row.reasonBadge}
              </Badge>
            </a>
          </div>
          <div className="text-[11px] text-muted-foreground font-mono">
            {row.client.phone || 'No phone'} · {row.client.packageType || row.client.primaryPackageName || 'Membership'}
          </div>
          {tone === 'emerald' && row.recommendedUpsells.length > 0 && (
            <div className="flex flex-wrap gap-1 pt-0.5">
              {row.recommendedUpsells.map((u) => (
                <Badge key={u} variant="outline" className="text-[9px] border-emerald-500/40 text-emerald-300">
                  + {u}
                </Badge>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 pt-1">
          {waUrl && (
            <a
              href={waUrl}
              target="_blank"
              rel="noreferrer"
              className={`flex-1 inline-flex items-center justify-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-bold ${
                tone === 'red'
                  ? 'bg-rose-600 hover:bg-rose-700 text-white'
                  : tone === 'amber'
                  ? 'bg-amber-500 hover:bg-amber-600 text-black'
                  : 'bg-emerald-600 hover:bg-emerald-700 text-white'
              }`}
            >
              <MessageCircle className="h-3 w-3" />
              {tone === 'red' ? 'Ghost Check-In WA' : tone === 'amber' ? 'Renewal WA' : 'Upsell WA'}
            </a>
          )}
          {refUrl && (
            <a
              href={refUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center justify-center gap-1 rounded-lg border border-cyan-500/50 bg-cyan-500/15 px-2.5 py-1.5 text-[11px] font-bold text-cyan-300"
            >
              <HeartHandshake className="h-3 w-3" />
              Referral Invite
            </a>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onOpenProfile(row.client.id)}
            className="h-7 px-2 text-[10px]"
          >
            Profile
          </Button>
        </div>
      </div>
    );
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      {/* Lane 1: Month-1 Onboarding & Ghost Athletes */}
      <div className="rounded-2xl border border-rose-500/35 bg-muted/20 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-rose-400" />
            <h4 className="text-xs font-black uppercase tracking-wider">
              Month-1 &amp; Ghost Athletes
            </h4>
          </div>
          <Badge className="bg-rose-500/20 text-rose-300 border-rose-500/40 text-[10px]">
            {radar.ghostAthletes.length} Ghost ({policy.ghostAthleteInactiveDays}d+)
          </Badge>
        </div>
        <p className="text-[11px] text-muted-foreground">
          Members inactive &ge;{policy.ghostAthleteInactiveDays} days + 0–30 day onboarding pulse.
        </p>
        <div className="space-y-2 max-h-[380px] overflow-y-auto draggable-scrollbar pr-1">
          {radar.ghostAthletes.length === 0 && radar.month1Onboarding.length === 0 ? (
            <div className="text-xs text-muted-foreground py-6 text-center">
              Zero inactive Ghost Athletes right now.
            </div>
          ) : (
            <>
              {radar.ghostAthletes.slice(0, 10).map((r) => renderMemberActionRow(r, 'red', 'ghost'))}
              {radar.month1Onboarding
                .filter((m) => !radar.ghostAthletes.some((g) => g.client.id === m.client.id))
                .slice(0, 6)
                .map((r) => renderMemberActionRow(r, 'amber', 'month1'))}
            </>
          )}
        </div>
      </div>

      {/* Lane 2: Configurable Renewal Windows (30 / 14 / 7d) */}
      <div className="rounded-2xl border border-amber-500/35 bg-muted/20 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <RefreshCw className="h-4 w-4 text-amber-400" />
            <h4 className="text-xs font-black uppercase tracking-wider">
              Pre-Expiry Renewal Radar
            </h4>
          </div>
          <div className="flex items-center gap-1">
            {radar.renewalWindows.map((w) => (
              <button
                key={w.windowDays}
                type="button"
                onClick={() => setSelectedRenewalWindow(w.windowDays)}
                className={`px-2 py-0.5 rounded-md border text-[10px] font-bold cursor-pointer ${
                  selectedRenewalWindow === w.windowDays
                    ? 'bg-amber-500 text-black border-amber-400'
                    : 'bg-background border-border text-muted-foreground'
                }`}
              >
                {w.windowDays}d ({w.rows.length})
              </button>
            ))}
          </div>
        </div>
        <p className="text-[11px] text-muted-foreground">
          Configurable pre-expiry renewal queue ({policy.renewalOutreachWindowsDays.join(' / ')} days).
        </p>
        <div className="space-y-2 max-h-[380px] overflow-y-auto draggable-scrollbar pr-1">
          {activeRenewalRows.length === 0 ? (
            <div className="text-xs text-muted-foreground py-6 text-center">
              No renewals inside the {selectedRenewalWindow}-day window.
            </div>
          ) : (
            activeRenewalRows.slice(0, 15).map((r) => renderMemberActionRow(r, 'amber', 'renewal'))
          )}
        </div>
      </div>

      {/* Lane 3: Advocate Streaks & 4-Pillar Cross-Sell Ready */}
      <div className="rounded-2xl border border-emerald-500/35 bg-muted/20 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Flame className="h-4 w-4 text-emerald-400" />
            <h4 className="text-xs font-black uppercase tracking-wider">
              Advocates &amp; Cross-Sell Streaks
            </h4>
          </div>
          <Badge className="bg-emerald-500/20 text-emerald-300 border-emerald-500/40 text-[10px]">
            {radar.advocateUpsellReady.length} Ready ({policy.advocateStreakCheckins30d}+ visits/30d)
          </Badge>
        </div>
        <p className="text-[11px] text-muted-foreground">
          Consistent athletes ready for PT, Boxing/Gymnastics, Recovery, Nutrition, or Referral Invite.
        </p>
        <div className="space-y-2 max-h-[380px] overflow-y-auto draggable-scrollbar pr-1">
          {radar.advocateUpsellReady.length === 0 ? (
            <div className="text-xs text-muted-foreground py-6 text-center flex flex-col items-center gap-1">
              <UserCheck className="h-5 w-5 opacity-50" />
              <span>No members hit {policy.advocateStreakCheckins30d}+ check-ins in the last 30d yet.</span>
            </div>
          ) : (
            radar.advocateUpsellReady.slice(0, 15).map((r) => (
              <React.Fragment key={r.client.id}>
                {renderMemberActionRow(r, 'emerald', 'upsell')}
              </React.Fragment>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
