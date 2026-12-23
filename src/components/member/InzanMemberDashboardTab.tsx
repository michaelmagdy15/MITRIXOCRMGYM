import React, { useState } from 'react';
import {
  Activity,
  Calendar,
  CheckCircle2,
  CreditCard,
  Gift,
  Key,
  Lock,
  MessageCircle,
  MessageSquare,
  Phone,
  RefreshCw,
  Scale,
  Snowflake,
  Unlock,
  UserCheck,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { Attendance, Client, Package, User } from '../../types';
import { safeFormatDate, toValidDate } from '../../utils/dateUtils';
import { computeActiveSessionSummary } from '../../utils/inzanNote2Helpers';
import { openWhatsAppChat } from '../../utils/whatsappTemplates';
import { openClickToCallModal } from '../../services/clickToCallService';
import { BlacklistQuickButton } from '../BlacklistActionTools';

export interface MemberDashboardMetrics {
  membershipStatus: 'Active' | 'Expired' | 'Frozen' | 'Lead';
  memberSince: string | null;
  branch: string;
  primaryPkg: any | null;
  activeSecondaryPkg: any | null;
  daysLeft: number;
  expiryDate: string | null;
  startDate: string | null;
  sessionsRemaining: number;
  checkInsThisMonth: number;
  totalVisits: number;
  checkedInToday: boolean;
  paidPtRemaining: number;
  paidPtTotal: number;
  freePtRemaining: number;
  invitesRemaining: number;
  freezeDaysRemaining: number;
  latestNote: { text: string; author?: string; date?: string } | null;
  totalNotesCount: number;
}

export interface ComputeMemberDashboardMetricsInput {
  client: Client;
  attendances: Attendance[];
  isSecondaryPackageItem: (pkg: any) => boolean;
  getDaysRemainingToRenew: (endDateStr?: string | null, startDateStr?: string | null, pkgNameStr?: string | null) => number;
  resolvePackageBenefits: (pkg: any) => {
    invTotal: number;
    invUsed: number;
    freezeTotal: number;
    freezeUsed: number;
    freePtTotal: number;
    freePtUsed: number;
  };
  mergedTimeline?: Array<{ text?: string; note?: string; author?: string; staff?: string; date?: string; timestamp?: string }>;
  now?: Date;
}

export function computeMemberDashboardMetrics({
  client,
  attendances,
  isSecondaryPackageItem,
  getDaysRemainingToRenew,
  resolvePackageBenefits,
  mergedTimeline = [],
  now = new Date(),
}: ComputeMemberDashboardMetricsInput): MemberDashboardMetrics {
  const rawC = client as any;
  const allPkgs = Array.isArray(client.packages) ? client.packages : [];
  const todayIso = now.toISOString().slice(0, 10);
  const monthPrefix = todayIso.slice(0, 7);

  const sessionSummary = computeActiveSessionSummary(allPkgs, now.getTime(), isSecondaryPackageItem);
  const dedupedPkgs = sessionSummary.dedupedPackages;

  const primaryPkg =
    dedupedPkgs.find(
      (p) =>
        !isSecondaryPackageItem(p) &&
        p.status === 'Active' &&
        !(p as any).isQueuedRenewal &&
        (!p.startDate || String(p.startDate).slice(0, 10) <= todayIso)
    ) ||
    dedupedPkgs.find(
      (p) => !isSecondaryPackageItem(p) && (p.status === 'Active' || (p.status as any) === 'Frozen' || p.status === 'Hold')
    ) ||
    dedupedPkgs.find((p) => !isSecondaryPackageItem(p)) ||
    null;

  const secondaryPkgs = dedupedPkgs.filter((p) => isSecondaryPackageItem(p));
  const activeSecondaryPkgs = sessionSummary.activeSecondaryPaidPkgs;
  const activeSecondaryPkg =
    activeSecondaryPkgs[0] || secondaryPkgs.find((p) => p.status === 'Active') || secondaryPkgs[0] || null;

  const expiryDate = primaryPkg?.endDate || client.membershipExpiry || rawC.expiryDate || null;
  const startDate = primaryPkg?.startDate || client.startDate || rawC.joinDate || null;
  const daysLeft = getDaysRemainingToRenew(expiryDate, startDate, primaryPkg?.packageName || client.packageType);

  const statusLower = String(client.status || '').trim().toLowerCase();
  const membershipStatus: MemberDashboardMetrics['membershipStatus'] =
    statusLower === 'lead'
      ? 'Lead'
      : statusLower === 'frozen' || statusLower === 'hold' || Boolean(rawC.isFrozen)
      ? 'Frozen'
      : statusLower === 'active'
      ? 'Active'
      : 'Expired';

  const matchIds = new Set(
    [client.id, client.memberId, rawC.redgitsId, rawC.barcode]
      .filter(Boolean)
      .map((v) => String(v).trim().toLowerCase())
  );
  const clientCheckIns = (attendances || []).filter((a: any) => {
    const aCid = String(a?.clientId || a?.memberId || '').trim().toLowerCase();
    return Boolean(aCid && matchIds.has(aCid));
  });

  const checkInsThisMonth = clientCheckIns.filter((a: any) => {
    const dt = String(a?.timestamp || a?.date || a?.checkedInAt || '');
    return dt.startsWith(monthPrefix);
  }).length;

  const checkedInToday = clientCheckIns.some((a: any) => {
    const dt = String(a?.timestamp || a?.date || a?.checkedInAt || '');
    return dt.startsWith(todayIso);
  });

  const totalVisits = Math.max(clientCheckIns.length, Number(rawC.totalVisitsCount || 0));

  const b = resolvePackageBenefits(primaryPkg || dedupedPkgs[0] || {});
  const hasSummedSecondary = activeSecondaryPkgs.length > 0 && sessionSummary.paidPtTotal > 0;
  const paidPtTotal = hasSummedSecondary
    ? sessionSummary.paidPtTotal
    : Number(rawC.paidPtSessionsTotal || (activeSecondaryPkg as any)?.totalSessions || (activeSecondaryPkg as any)?.sessionsTotal || 0);
  const paidPtRemaining = hasSummedSecondary
    ? sessionSummary.paidPtRemaining
    : Number(rawC.paidPtSessionsRemaining || activeSecondaryPkg?.sessionsRemaining || 0);

  const freePtTotal = Math.max(Number(rawC.freePtSessionsTotal ?? b.freePtTotal ?? 0), Number(rawC.freePtSessionsRemaining ?? 0));
  const freePtUsed = Number(rawC.freePtSessionsUsed ?? b.freePtUsed ?? 0);
  const freePtRemaining = Number(rawC.freePtSessionsRemaining ?? Math.max(0, freePtTotal - freePtUsed));

  const invTotal = Math.max(Number(rawC.invitationsTotal ?? b.invTotal ?? 0), Number(rawC.invitationsRemaining ?? 0));
  const invUsed = Number(rawC.invitationsUsed ?? b.invUsed ?? 0);
  const invitesRemaining = Number(
    rawC.invitationsRemaining ?? client.guestInvitesRemaining ?? Math.max(0, invTotal - invUsed)
  );

  const freezeTotal = Math.max(
    Number(rawC.freezeAllowanceDays ?? b.freezeTotal ?? 0),
    Number(rawC.freezeDaysRemaining ?? 0)
  );
  const freezeUsed = Number(rawC.freezeDaysUsed ?? b.freezeUsed ?? 0);
  const freezeDaysRemaining = Number(rawC.freezeDaysRemaining ?? Math.max(0, freezeTotal - freezeUsed));

  const rawSessionsRem = primaryPkg?.sessionsRemaining ?? rawC.sessionsRemaining;
  const sessionsRemaining =
    typeof rawSessionsRem === 'number'
      ? rawSessionsRem
      : Number(rawSessionsRem || (membershipStatus === 'Active' ? daysLeft : 0));

  const newestTimeline = mergedTimeline[0];
  const latestNote = newestTimeline
    ? {
        text: String(newestTimeline.text || newestTimeline.note || '').trim(),
        author: newestTimeline.author || newestTimeline.staff,
        date: newestTimeline.date || newestTimeline.timestamp,
      }
    : rawC.frontDeskNote
    ? {
        text: String(rawC.frontDeskNote).trim(),
        author: rawC.lastFeedbackBy,
        date: rawC.lastFeedbackAt,
      }
    : null;

  const memberSinceDt = toValidDate(client.createdAt || startDate || undefined);
  const memberSince = memberSinceDt ? memberSinceDt.toISOString() : (client.createdAt || startDate || null);

  return {
    membershipStatus,
    memberSince,
    branch: client.branch || 'Garden 8',
    primaryPkg,
    activeSecondaryPkg,
    daysLeft,
    expiryDate,
    startDate,
    sessionsRemaining,
    checkInsThisMonth,
    totalVisits,
    checkedInToday,
    paidPtRemaining,
    paidPtTotal,
    freePtRemaining,
    invitesRemaining,
    freezeDaysRemaining,
    latestNote: latestNote && latestNote.text ? latestNote : null,
    totalNotesCount: Math.max(mergedTimeline.length, Array.isArray(client.comments) ? client.comments.length : 0),
  };
}

interface InzanMemberDashboardTabProps {
  client: Client;
  metrics: MemberDashboardMetrics;
  assignableCoaches: User[];
  isClientSgfScoped: boolean;
  isQuickAssigningCoach: boolean;
  onQuickAssignCoach: (coachId: string) => void;
  lockerName?: string | null;
  lockerPin?: string | null;
  isOperatingLocker: boolean;
  isFemaleClient: boolean;
  onLockerAction: () => void;
  isCheckingIn: boolean;
  onQuickCheckIn: () => void;
  isResettingPortalPassword: boolean;
  onPortalPasswordAction: () => void;
  onAddPackageClick: () => void;
  onRenewClick: () => void;
  onNavigateTab: (tab: any) => void;
  onQuickSaveNote: (noteText: string) => Promise<void>;
  users: User[];
}

export const InzanMemberDashboardTab: React.FC<InzanMemberDashboardTabProps> = ({
  client,
  metrics,
  assignableCoaches,
  isClientSgfScoped,
  isQuickAssigningCoach,
  onQuickAssignCoach,
  lockerName,
  lockerPin,
  isOperatingLocker,
  isFemaleClient,
  onLockerAction,
  isCheckingIn,
  onQuickCheckIn,
  isResettingPortalPassword,
  onPortalPasswordAction,
  onAddPackageClick,
  onRenewClick,
  onNavigateTab,
  onQuickSaveNote,
  users,
}) => {
  const [noteDraft, setNoteDraft] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  const statusTone =
    metrics.membershipStatus === 'Active'
      ? { dot: 'bg-emerald-500', text: 'text-emerald-600 dark:text-emerald-400', badge: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30' }
      : metrics.membershipStatus === 'Frozen' || metrics.membershipStatus === 'Lead'
      ? { dot: 'bg-amber-500', text: 'text-amber-600 dark:text-amber-400', badge: 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30' }
      : { dot: 'bg-rose-500', text: 'text-rose-600 dark:text-rose-400', badge: 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30' };

  const expiryWarning = metrics.membershipStatus === 'Active' && metrics.daysLeft <= 7;

  const selectedCoachId =
    client.assignedCoachId && assignableCoaches.some((u) => u.id === client.assignedCoachId)
      ? client.assignedCoachId
      : assignableCoaches.find(
          (u) =>
            u.name?.toLowerCase() ===
            (client.assignedCoachName || (client as any).trainerName || '').toLowerCase()
        )?.id || 'unassigned';

  const handleNoteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = noteDraft.trim();
    if (!clean || savingNote) return;
    setSavingNote(true);
    try {
      await onQuickSaveNote(clean);
      setNoteDraft('');
    } finally {
      setSavingNote(false);
    }
  };

  return (
    <div className="space-y-5 text-left">
      {/* ZONE 1 — 4 Big Scannable KPI Cards (RedGITS-style Dashboard) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl border border-border bg-card p-4 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inzan-eyebrow text-muted-foreground text-[10px]">[ Membership ]</span>
            <span className={`h-2.5 w-2.5 rounded-full ${statusTone.dot}`} />
          </div>
          <div className={`inzan-kpi-value text-lg sm:text-xl ${statusTone.text}`}>
            {metrics.membershipStatus}
          </div>
          <p className="text-xs text-muted-foreground truncate">
            {metrics.memberSince ? `Since ${safeFormatDate(metrics.memberSince, 'dd MMM yyyy')}` : 'Member Profile'} · {metrics.branch}
          </p>
        </div>

        <div className="rounded-2xl border border-border bg-card p-4 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inzan-eyebrow text-muted-foreground text-[10px]">[ Expiry ]</span>
            <Calendar className="h-4 w-4 text-muted-foreground" />
          </div>
          <div
            className={`inzan-kpi-value text-lg sm:text-xl ${
              metrics.membershipStatus === 'Expired'
                ? 'text-rose-600 dark:text-rose-400'
                : expiryWarning
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-foreground'
            }`}
          >
            {metrics.membershipStatus === 'Active' || metrics.membershipStatus === 'Frozen'
              ? `${metrics.daysLeft} Days`
              : 'Expired'}
          </div>
          <p className="text-xs text-muted-foreground truncate">
            {metrics.expiryDate ? `Ends ${safeFormatDate(metrics.expiryDate, 'dd MMM yyyy')}` : 'No expiry set'}
          </p>
        </div>

        <div className="rounded-2xl border border-border bg-card p-4 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inzan-eyebrow text-muted-foreground text-[10px]">[ Check-Ins ]</span>
            <Activity className="h-4 w-4 text-muted-foreground" />
          </div>
          <div className="inzan-kpi-value text-lg sm:text-xl text-foreground">
            {metrics.checkInsThisMonth}
          </div>
          <p className="text-xs text-muted-foreground truncate">
            This Month · {metrics.totalVisits} Total Visits
          </p>
        </div>

        <div className="rounded-2xl border border-border bg-card p-4 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inzan-eyebrow text-muted-foreground text-[10px]">[ PT &amp; Quotas ]</span>
            <UserCheck className="h-4 w-4 text-muted-foreground" />
          </div>
          <div className="inzan-kpi-value text-lg sm:text-xl text-foreground">
            {metrics.paidPtTotal > 0 ? `${metrics.paidPtRemaining} PT` : `${metrics.freePtRemaining} Free`}
          </div>
          <p className="text-xs text-muted-foreground truncate">
            {metrics.invitesRemaining} Invites · {metrics.freezeDaysRemaining}d Freeze
          </p>
        </div>
      </div>

      {/* ZONE 2 — 3-Column Bento Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* Column 1: My Package Summary */}
        <div className="lg:col-span-4 rounded-2xl border border-border bg-card p-5 flex flex-col justify-between gap-4">
          <div className="space-y-3.5">
            <div className="flex items-center justify-between gap-2 border-b border-border pb-2.5">
              <span className="inzan-eyebrow text-foreground">[ My Package ]</span>
              <Badge variant="outline" className={`text-[10px] font-bold ${statusTone.badge}`}>
                {metrics.membershipStatus}
              </Badge>
            </div>

            <div>
              <p className="text-base font-bold text-foreground leading-snug">
                {metrics.primaryPkg?.packageName || client.packageType || 'No Active Membership'}
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">
                Primary Membership
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3 rounded-xl border border-border bg-muted/40 p-3 text-xs">
              <div>
                <span className="text-[10px] uppercase tracking-wider text-muted-foreground block">Start Date</span>
                <span className="font-bold text-foreground">{safeFormatDate(metrics.startDate, 'dd MMM yyyy', '—')}</span>
              </div>
              <div>
                <span className="text-[10px] uppercase tracking-wider text-muted-foreground block">End Date</span>
                <span className="font-bold text-foreground">{safeFormatDate(metrics.expiryDate, 'dd MMM yyyy', '—')}</span>
              </div>
              <div>
                <span className="text-[10px] uppercase tracking-wider text-muted-foreground block">Remaining</span>
                <span className={`font-bold ${expiryWarning || metrics.membershipStatus === 'Expired' ? 'text-amber-600 dark:text-amber-400' : 'text-foreground'}`}>
                  {metrics.membershipStatus === 'Expired' ? '0 Days' : `${metrics.daysLeft} Days`}
                </span>
              </div>
              <div>
                <span className="text-[10px] uppercase tracking-wider text-muted-foreground block">Sessions Left</span>
                <span className="font-bold text-foreground font-mono">{metrics.sessionsRemaining}</span>
              </div>
            </div>

            {metrics.activeSecondaryPkg && (
              <div className="rounded-xl border border-border bg-background p-3 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    PT / Add-On
                  </span>
                  <span className="text-[11px] font-mono font-bold text-foreground">
                    {metrics.paidPtRemaining} / {metrics.paidPtTotal || metrics.activeSecondaryPkg.sessionsRemaining || 0} Left
                  </span>
                </div>
                <p className="text-xs font-bold text-foreground truncate">
                  {metrics.activeSecondaryPkg.packageName}
                </p>
                <p className="text-[11px] text-muted-foreground truncate">
                  Coach:{' '}
                  {(metrics.activeSecondaryPkg as any)?.coachName ||
                    (client as any).trainerName ||
                    client.assignedCoachName ||
                    users.find((u) => u.id === client.assignedTo)?.name ||
                    'Unassigned'}
                </p>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2 pt-1">
            <Button
              type="button"
              variant="outline"
              onClick={() => onNavigateTab('package_data')}
              className="h-10 rounded-xl text-xs font-bold"
            >
              View Details
            </Button>
            <Button
              type="button"
              onClick={onRenewClick}
              className="h-10 rounded-xl text-xs font-bold gap-1.5"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Renew
            </Button>
          </div>
        </div>

        {/* Column 2: 2×3 Giant Grandma-Proof Quick Actions */}
        <div className="lg:col-span-4 rounded-2xl border border-border bg-card p-5 flex flex-col gap-3.5">
          <div className="flex items-center justify-between gap-2 border-b border-border pb-2.5">
            <span className="inzan-eyebrow text-foreground">[ Quick Actions ]</span>
            <span className="text-[11px] text-muted-foreground">1-Tap Desk Tools</span>
          </div>

          <div className="grid grid-cols-2 gap-2.5 flex-1">
            <button
              type="button"
              disabled={isCheckingIn}
              onClick={onQuickCheckIn}
              className="min-h-[88px] rounded-xl border border-border bg-background hover:bg-muted/70 active:scale-[0.98] transition-all p-3 flex flex-col items-center justify-center text-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <CheckCircle2 className={`h-5 w-5 ${metrics.checkedInToday ? 'text-emerald-600 dark:text-emerald-400' : 'text-foreground'}`} />
              <span className="text-xs font-bold text-foreground">
                {isCheckingIn ? 'Checking In...' : 'Add Check-In'}
              </span>
              <span className={`text-[10px] font-medium ${metrics.checkedInToday ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground'}`}>
                {metrics.checkedInToday ? 'Checked In Today' : 'Tap to Check In'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => onNavigateTab('freezing')}
              className="min-h-[88px] rounded-xl border border-border bg-background hover:bg-muted/70 active:scale-[0.98] transition-all p-3 flex flex-col items-center justify-center text-center gap-1.5 cursor-pointer"
            >
              <Snowflake className="h-5 w-5 text-foreground" />
              <span className="text-xs font-bold text-foreground">Add Freeze</span>
              <span className="text-[10px] text-muted-foreground font-medium">
                {metrics.freezeDaysRemaining}d Left
              </span>
            </button>

            <button
              type="button"
              onClick={() => onNavigateTab('invitations')}
              className="min-h-[88px] rounded-xl border border-border bg-background hover:bg-muted/70 active:scale-[0.98] transition-all p-3 flex flex-col items-center justify-center text-center gap-1.5 cursor-pointer"
            >
              <Gift className="h-5 w-5 text-foreground" />
              <span className="text-xs font-bold text-foreground">Add Invitation</span>
              <span className="text-[10px] text-muted-foreground font-medium">
                {metrics.invitesRemaining} Passes Left
              </span>
            </button>

            <button
              type="button"
              disabled={isOperatingLocker}
              onClick={onLockerAction}
              className="min-h-[88px] rounded-xl border border-border bg-background hover:bg-muted/70 active:scale-[0.98] transition-all p-3 flex flex-col items-center justify-center text-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {lockerName ? (
                <Unlock className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <Lock className="h-5 w-5 text-foreground" />
              )}
              <span className="text-xs font-bold text-foreground truncate max-w-full">
                {isOperatingLocker
                  ? 'Working...'
                  : lockerName
                  ? `Open ${lockerName}`
                  : 'Smart Locker'}
              </span>
              <span className="text-[10px] text-muted-foreground font-medium truncate max-w-full">
                {lockerName
                  ? lockerPin
                    ? `PIN ${lockerPin}`
                    : 'Assigned'
                  : `Assign ${isFemaleClient ? "Women's" : "Men's"}`}
              </span>
            </button>

            <button
              type="button"
              onClick={onAddPackageClick}
              className="min-h-[88px] rounded-xl border border-primary bg-primary text-primary-foreground hover:opacity-90 active:scale-[0.98] transition-all p-3 flex flex-col items-center justify-center text-center gap-1.5 cursor-pointer"
            >
              <CreditCard className="h-5 w-5" />
              <span className="text-xs font-bold">Add Package / Pay</span>
              <span className="text-[10px] opacity-80 font-medium">New, Renew or PT</span>
            </button>

            <div className="min-h-[88px] rounded-xl border border-border bg-background p-2.5 flex flex-col items-stretch justify-center gap-1.5">
              <button
                type="button"
                onClick={() => openWhatsAppChat({ phone: client.phone })}
                className="flex-1 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <MessageCircle className="h-3.5 w-3.5" />
                WhatsApp
              </button>
              <button
                type="button"
                onClick={() =>
                  openClickToCallModal({
                    clientId: client.id,
                    memberId: client.memberId,
                    name: client.name,
                    phone: client.phone,
                    backupPhone: client.backupPhone,
                    status: client.status,
                    branch: client.branch,
                    packageType: client.packageType,
                    source: client.source,
                  })
                }
                className="flex-1 rounded-lg bg-muted hover:bg-muted/80 text-foreground border border-border text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Phone className="h-3.5 w-3.5" />
                Call
              </button>
            </div>
          </div>
        </div>

        {/* Column 3: Call Center Notes + Quick Controls */}
        <div className="lg:col-span-4 rounded-2xl border border-border bg-card p-5 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2 border-b border-border pb-2.5">
              <span className="inzan-eyebrow text-foreground">[ Call Center ]</span>
              <button
                type="button"
                onClick={() => onNavigateTab('comments')}
                className="text-xs font-bold text-foreground hover:underline cursor-pointer"
              >
                {metrics.totalNotesCount} Notes →
              </button>
            </div>

            {metrics.latestNote ? (
              <div className="rounded-xl border border-border bg-muted/40 p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                  <span className="font-bold text-foreground truncate">
                    {metrics.latestNote.author || 'Staff Note'}
                  </span>
                  <span className="shrink-0 font-mono">
                    {metrics.latestNote.date ? safeFormatDate(metrics.latestNote.date, 'dd MMM') : ''}
                  </span>
                </div>
                <p className="text-xs text-foreground/90 leading-relaxed line-clamp-3">
                  {metrics.latestNote.text}
                </p>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                <MessageSquare className="h-4 w-4 mx-auto mb-1 opacity-60" />
                No call center notes yet.
              </div>
            )}

            <form onSubmit={handleNoteSubmit} className="flex items-center gap-2">
              <Input
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                placeholder="Write a quick note..."
                className="h-9 text-xs rounded-xl bg-background"
              />
              <Button
                type="submit"
                size="sm"
                disabled={!noteDraft.trim() || savingNote}
                className="h-9 px-3 rounded-xl text-xs font-bold shrink-0"
              >
                {savingNote ? '...' : 'Save'}
              </Button>
            </form>
          </div>

          {/* Clean Bottom Quick Controls */}
          <div className="space-y-2.5 pt-3 border-t border-border">
            <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-background px-3 h-10">
              <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground shrink-0">
                {isClientSgfScoped ? 'SGF Coach' : 'Coach'}
              </span>
              <select
                className="bg-transparent text-xs font-bold text-foreground focus:outline-none cursor-pointer disabled:opacity-50 max-w-[180px] text-right"
                value={selectedCoachId}
                disabled={isQuickAssigningCoach}
                onChange={(e) => onQuickAssignCoach(e.target.value)}
              >
                <option value="unassigned" className="bg-card text-foreground">Unassigned</option>
                {assignableCoaches.map((coach) => (
                  <option key={coach.id} value={coach.id} className="bg-card text-foreground">
                    {coach.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={isResettingPortalPassword}
                onClick={onPortalPasswordAction}
                className="h-8 flex-1 text-[11px] font-bold gap-1.5 rounded-xl"
                title="Enable / Reset member mobile app password to 12345678"
              >
                <Key className="h-3.5 w-3.5" />
                {isResettingPortalPassword
                  ? 'Resetting...'
                  : client.portalUserId
                  ? 'Reset App Pass'
                  : 'Activate App'}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onNavigateTab('inbody')}
                className="h-8 text-[11px] font-bold gap-1.5 rounded-xl"
              >
                <Scale className="h-3.5 w-3.5" />
                InBody
              </Button>
              <BlacklistQuickButton client={client} size="xs" className="h-8 rounded-xl" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
