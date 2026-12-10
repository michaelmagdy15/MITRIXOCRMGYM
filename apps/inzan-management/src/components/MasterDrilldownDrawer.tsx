import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  ListPlus,
  MessageCircle,
  Search,
  X,
} from 'lucide-react';
import type { DrilldownKind, DrilldownResponse } from '@shared/types';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';
import { Button, Input, SectionEyebrow } from './ui';

export function MasterDrilldownDrawer({
  open,
  onClose,
  monthKey,
  kind,
  filterKey,
  onCreatedAction,
}: {
  open: boolean;
  onClose: () => void;
  monthKey: string;
  kind: DrilldownKind | null;
  filterKey?: string;
  onCreatedAction?: () => void;
}) {
  const { user, staff } = useAuth();
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<DrilldownResponse | null>(null);
  const [search, setSearch] = useState('');
  const [busyRowId, setBusyRowId] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !kind) {
      setData(null);
      setSearch('');
      return;
    }
    setLoading(true);
    void api
      .getMasterDrilldown({ month: monthKey, kind, key: filterKey })
      .then((res) => setData(res))
      .catch((err) => toast.error(err instanceof Error ? err.message : 'Failed loading drilldown'))
      .finally(() => setLoading(false));
  }, [open, monthKey, kind, filterKey]);

  if (!open || !kind) return null;

  const filteredRows = (data?.rows ?? []).filter((r) => {
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return Object.values(r).some((v) => String(v ?? '').toLowerCase().includes(q));
  });

  const handleAssignRenewalFollowup = async (row: Record<string, unknown>) => {
    const id = String(row.id);
    setBusyRowId(id);
    try {
      const salesRep =
        staff.find((s) => s.active && s.department === 'Sales') || user;
      await api.createTask({
        title: `Renewal Follow-Up: ${String(row.name)} (Exp ${String(row.expiryDate)})`,
        description: `Member ${String(row.name)} (${String(row.phone || 'no phone')}) on "${String(row.packageName)}" expires on ${String(row.expiryDate)}.`,
        department: 'Sales',
        quadrant: 'Q1',
        isUrgent: true,
        isImportant: true,
        ownerId: salesRep?.id,
      });
      toast.success(`Q1 renewal follow-up assigned to ${salesRep?.fullName || 'Sales'}`);
      onCreatedAction?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not create task');
    } finally {
      setBusyRowId(null);
    }
  };

  const handleEscalateLocker = async (row: Record<string, unknown>) => {
    const id = String(row.id);
    setBusyRowId(id);
    try {
      await api.createIncident({
        title: `Locker #${String(row.lockerNumber)} Hardware/Status Alert`,
        category: 'facility',
        severity: 'high',
        zone: String(row.groupName || 'Locker Room'),
        description: `Status: ${String(row.status)}, Hardware: ${String(row.hardwareStatus)}, Online: ${String(row.isOnline)}.`,
        createQ1Task: true,
      });
      toast.success(`Logged Incident & spawned 2h SLA Q1 task for Locker #${String(row.lockerNumber)}`);
      onCreatedAction?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not escalate locker');
    } finally {
      setBusyRowId(null);
    }
  };

  const handleOpenBillingAuditCase = async (row: Record<string, unknown>) => {
    const id = String(row.id);
    setBusyRowId(id);
    try {
      const anomalyLabel =
        row.anomalyType === 'upgrade_full_charge'
          ? 'Upgrade Pricing Audit'
          : row.anomalyType === 'unapproved_refund'
            ? 'Unapproved Refund Audit'
            : 'High Discount Audit';
      await api.createCase({
        caseType: 'concern',
        department: 'Finance',
        priority: 'high',
        memberName: String(row.clientName || ''),
        subject: `${anomalyLabel}: ${String(row.clientName)} (${String(row.packageName)})`,
        details: `${String(row.reason)} · CRM Staff: ${String(row.staffName)} · Date: ${String(row.date)} · Payment ID: ${String(row.paymentId)}`,
        amountEgp: Number(row.amountPaid ?? 0),
        autoRouteApproval: false,
      });
      toast.success(`Opened Finance Audit Case for ${String(row.clientName)}`);
      onCreatedAction?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not open audit case');
    } finally {
      setBusyRowId(null);
    }
  };

  const findStaffMatch = (
    rawCoach: string,
    preferredDepts: Array<'Sales' | 'Fitness' | 'Experience'>
  ) => {
    const active = staff.filter((s) => s.active);
    const q = rawCoach.trim().toLowerCase();
    if (q && q !== '—') {
      const matched = active.find((s) => {
        const full = s.fullName.toLowerCase();
        return full === q || full.includes(q) || q.includes(full);
      });
      if (matched) return matched;
    }
    for (const dept of preferredDepts) {
      const deptMatch = active.find((s) => s.department === dept);
      if (deptMatch) return deptMatch;
    }
    return user;
  };

  const handleAssignWinBack = async (row: Record<string, unknown>) => {
    const id = String(row.id);
    setBusyRowId(id);
    try {
      const owner = findStaffMatch('', ['Sales']);
      await api.createTask({
        title: `Win-Back Outreach: ${String(row.name)} (${String(row.daysSinceExpiry)}d expired)`,
        description: `Member ${String(row.name)} (${String(row.phone || 'no phone')}) expired on ${String(row.expiryDate)} from "${String(row.packageName)}". Last visit: ${String(row.lastVisitDate || 'N/A')}. Loyalty: ${String(row.loyaltyTier).toUpperCase()} (${String(row.loyaltyPoints)} pts).`,
        department: 'Sales',
        quadrant: 'Q2',
        isUrgent: false,
        isImportant: true,
        ownerId: owner?.id,
      });
      toast.success(`Win-back task assigned to ${owner?.fullName || 'Sales'}`);
      onCreatedAction?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not assign task');
    } finally {
      setBusyRowId(null);
    }
  };

  const handleAssignAttendanceDrop = async (row: Record<string, unknown>) => {
    const id = String(row.id);
    setBusyRowId(id);
    try {
      const coachRaw = String(row.coachName || '');
      const owner = findStaffMatch(coachRaw, ['Experience', 'Fitness']);
      const dropPct = Number(row.dropPct ?? 0);
      const isUrgent = dropPct >= 75;
      await api.createTask({
        title: `Attendance-Drop Check-In (-${dropPct}%): ${String(row.name)}`,
        description: `Visits dropped from ${String(row.priorVisits)} to ${String(row.recentVisits)} over the last 3 weeks. Package: "${String(row.packageName)}". Last visit: ${String(row.lastVisitDate || 'N/A')}.`,
        department: owner?.department === 'Fitness' ? 'Fitness' : 'Experience',
        quadrant: isUrgent ? 'Q1' : 'Q2',
        isUrgent,
        isImportant: true,
        ownerId: owner?.id,
      });
      toast.success(`Check-in task assigned to ${owner?.fullName || 'Experience'}`);
      onCreatedAction?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not assign task');
    } finally {
      setBusyRowId(null);
    }
  };

  const handleAssignPtFollowup = async (row: Record<string, unknown>) => {
    const id = String(row.id);
    setBusyRowId(id);
    try {
      const owner = findStaffMatch(String(row.coachName || ''), ['Fitness']);
      const isUrgent = row.alertKind === 'both' || row.alertKind === 'expiring_with_balance';
      await api.createTask({
        title: `PT Session Activation: ${String(row.name)} (${String(row.sessionsRemaining)} left)`,
        description: `${String(row.reason)}. Package: "${String(row.packageName)}". Coach: ${String(row.coachName)}. Contact ${String(row.phone || 'member')} to schedule next PT session.`,
        department: 'Fitness',
        quadrant: isUrgent ? 'Q1' : 'Q2',
        isUrgent,
        isImportant: true,
        ownerId: owner?.id,
      });
      toast.success(`PT coaching task assigned to ${owner?.fullName || 'Fitness'}`);
      onCreatedAction?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not assign task');
    } finally {
      setBusyRowId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label={data?.title || 'Master Dashboard Drilldown'}
    >
      <div className="flex-1" onClick={onClose} />
      <div className="w-full max-w-2xl bg-[var(--card)] border-l border-[var(--border)] h-full flex flex-col shadow-2xl">
        <div className="px-5 py-4 border-b border-[var(--border)] flex items-start justify-between gap-3">
          <div className="min-w-0">
            <SectionEyebrow accent="gold">Live CRM Drill-Down</SectionEyebrow>
            <h3 className="text-base sm:text-lg font-bold truncate mt-1">
              {data?.title || 'Loading details...'}
            </h3>
            {data && (
              <p className="text-xs text-[var(--muted-foreground)] mt-0.5">
                {data.subtitle}
                {data.totalAmountEgp !== undefined &&
                  ` · Total: ${data.totalAmountEgp.toLocaleString()} EGP`}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--secondary)] cursor-pointer shrink-0"
            aria-label="Close drilldown drawer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 border-b border-[var(--border)]">
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-3 sm:top-2.5 text-[var(--muted-foreground)]" />
            <Input
              className="pl-9"
              placeholder="Filter rows by name, package, phone, or staff..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>

        {loading && (
          <div className="h-1 w-full bg-[var(--secondary)] overflow-hidden">
            <div className="h-full w-1/2 bg-[var(--inzan-gold)] animate-pulse" />
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {!loading && filteredRows.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border)] p-8 text-center text-xs text-[var(--muted-foreground)]">
              No matching records found.
            </div>
          ) : kind === 'expiring_7d' ? (
            filteredRows.map((row) => (
              <div
                key={String(row.id)}
                className="p-3.5 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/25 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-semibold truncate">{String(row.name)}</p>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-500/15 text-amber-500 shrink-0">
                      {Number(row.daysLeft) === 0 ? 'Expires today' : `${String(row.daysLeft)}d left`}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--muted-foreground)] truncate mt-0.5">
                    {String(row.packageName)} · Exp: {String(row.expiryDate)}{' '}
                    {row.phone ? `· ${String(row.phone)}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {Boolean(row.whatsappUrl) && (
                    <a
                      href={String(row.whatsappUrl)}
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
                    disabled={busyRowId === String(row.id)}
                    onClick={() => void handleAssignRenewalFollowup(row)}
                  >
                    <ListPlus className="w-3.5 h-3.5" />
                    Assign Task
                  </Button>
                </div>
              </div>
            ))
          ) : kind === 'win_back' ? (
            filteredRows.map((row) => (
              <div
                key={String(row.id)}
                className="p-3.5 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/25 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="text-sm font-semibold truncate">{String(row.name)}</p>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-500/15 text-amber-500">
                      {String(row.daysSinceExpiry)}d expired
                    </span>
                    <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-[var(--inzan-gold)]/15 text-[var(--inzan-gold)]">
                      {String(row.loyaltyTier)} ({Number(row.loyaltyPoints ?? 0)} pts)
                    </span>
                  </div>
                  <p className="text-xs text-[var(--muted-foreground)] truncate">
                    {String(row.packageName)} · Exp: {String(row.expiryDate)}
                    {row.lastVisitDate ? ` · Last visit: ${String(row.lastVisitDate)}` : ''}
                    {String(row.coachName) !== '—' ? ` · Coach: ${String(row.coachName)}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {Boolean(row.whatsappUrl) && (
                    <a
                      href={String(row.whatsappUrl)}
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
                    disabled={busyRowId === String(row.id)}
                    onClick={() => void handleAssignWinBack(row)}
                  >
                    <ListPlus className="w-3.5 h-3.5" />
                    Assign Win-Back Task
                  </Button>
                </div>
              </div>
            ))
          ) : kind === 'attendance_drop' ? (
            filteredRows.map((row) => (
              <div
                key={String(row.id)}
                className="p-3.5 rounded-xl border border-amber-500/30 bg-amber-500/5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="text-sm font-semibold truncate">{String(row.name)}</p>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-rose-500/15 text-rose-500">
                      -{String(row.dropPct)}% drop
                    </span>
                    <span className="text-[11px] text-[var(--muted-foreground)] tabular-nums">
                      {String(row.recentVisits)} vs {String(row.priorVisits)} visits (3w)
                    </span>
                  </div>
                  <p className="text-xs text-[var(--muted-foreground)] truncate">
                    {String(row.packageName)}
                    {row.lastVisitDate ? ` · Last visit: ${String(row.lastVisitDate)}` : ''}
                    {String(row.coachName) !== '—' ? ` · Coach: ${String(row.coachName)}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {Boolean(row.whatsappUrl) && (
                    <a
                      href={String(row.whatsappUrl)}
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
                    disabled={busyRowId === String(row.id)}
                    onClick={() => void handleAssignAttendanceDrop(row)}
                  >
                    <ListPlus className="w-3.5 h-3.5" />
                    Assign Check-In Task
                  </Button>
                </div>
              </div>
            ))
          ) : kind === 'pt_utilisation' ? (
            filteredRows.map((row) => (
              <div
                key={String(row.id)}
                className="p-3.5 rounded-xl border border-sky-500/30 bg-sky-500/5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="text-sm font-semibold truncate">{String(row.name)}</p>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-sky-500/15 text-sky-400 tabular-nums">
                      {String(row.sessionsRemaining)} / {String(row.totalSessions)} left
                    </span>
                    <span
                      className={
                        row.alertKind === 'expiring_with_balance' || row.alertKind === 'both'
                          ? 'text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-rose-500/15 text-rose-500'
                          : 'text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-amber-500/15 text-amber-500'
                      }
                    >
                      {String(row.alertKind).replace(/_/g, ' ')}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--muted-foreground)] truncate">
                    {String(row.packageName)} · Coach: {String(row.coachName)}
                  </p>
                  <p className="text-[11px] text-[var(--foreground)]">{String(row.reason)}</p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {Boolean(row.whatsappUrl) && (
                    <a
                      href={String(row.whatsappUrl)}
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
                    disabled={busyRowId === String(row.id)}
                    onClick={() => void handleAssignPtFollowup(row)}
                  >
                    <ListPlus className="w-3.5 h-3.5" />
                    Assign Coach Task
                  </Button>
                </div>
              </div>
            ))
          ) : kind === 'billing_anomalies' ? (
            filteredRows.map((row) => (
              <div
                key={String(row.id)}
                className="p-3.5 rounded-xl border border-amber-500/35 bg-amber-500/5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={
                        row.severity === 'high'
                          ? 'text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-rose-500/15 text-rose-500'
                          : 'text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-amber-500/15 text-amber-500'
                      }
                    >
                      {String(row.anomalyType).replace(/_/g, ' ')}
                    </span>
                    <span className="text-[11px] font-medium text-[var(--muted-foreground)]">
                      {String(row.date)} · Staff: {String(row.staffName)}
                    </span>
                  </div>
                  <p className="text-sm font-semibold truncate">
                    {String(row.clientName)} — {String(row.packageName)}
                  </p>
                  <p className="text-xs text-[var(--muted-foreground)]">{String(row.reason)}</p>
                  <p className="text-[11px] tabular-nums text-[var(--foreground)]">
                    Paid: <strong>{Number(row.amountPaid ?? 0).toLocaleString()} EGP</strong> · Expected/Orig:{' '}
                    {Number(row.expectedOrOriginalAmount ?? 0).toLocaleString()} EGP
                  </p>
                </div>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busyRowId === String(row.id)}
                  onClick={() => void handleOpenBillingAuditCase(row)}
                  className="shrink-0"
                >
                  Open Audit Case
                </Button>
              </div>
            ))
          ) : kind === 'lockers_issues' ? (
            filteredRows.map((row) => (
              <div
                key={String(row.id)}
                className="p-3.5 rounded-xl border border-rose-500/30 bg-rose-500/5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div>
                  <p className="text-sm font-semibold flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-rose-500" />
                    Locker #{String(row.lockerNumber)} · {String(row.groupName)}
                  </p>
                  <p className="text-xs text-[var(--muted-foreground)] mt-0.5">
                    Status: {String(row.status)} · Hardware: {String(row.hardwareStatus)} ·{' '}
                    {row.isOnline ? 'Online' : 'Offline'}
                  </p>
                </div>
                <Button
                  size="xs"
                  disabled={busyRowId === String(row.id)}
                  onClick={() => void handleEscalateLocker(row)}
                >
                  Log Incident + Q1 Task
                </Button>
              </div>
            ))
          ) : (
            filteredRows.map((row) => (
              <div
                key={String(row.id)}
                className="p-3.5 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/25 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-xs sm:text-sm font-semibold truncate">
                    {String(row.clientName)} — {String(row.packageName)}
                  </p>
                  <p className="text-[11px] text-[var(--muted-foreground)] truncate mt-0.5">
                    {String(row.date)} · {String(row.paymentMethod)}
                    {String(row.salesName) !== '—' ? ` · Sales: ${String(row.salesName)}` : ''}
                    {String(row.coachName) !== '—' ? ` · Coach: ${String(row.coachName)}` : ''}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-xs sm:text-sm font-bold text-[var(--inzan-gold)] tabular-nums">
                    {Number(row.amount ?? 0).toLocaleString()} EGP
                  </p>
                  <span className="inline-flex items-center gap-1 text-[10px] text-emerald-500">
                    <CheckCircle2 className="w-3 h-3" /> Paid
                  </span>
                </div>
              </div>
            ))
          )}
        </div>

        <div className="px-5 py-3 border-t border-[var(--border)] flex items-center justify-between text-xs text-[var(--muted-foreground)]">
          <span>Showing {filteredRows.length} rows</span>
          <a
            href="https://admin.inzanathletics.com"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-[var(--inzan-gold)] hover:underline"
          >
            Open Full CRM Admin <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>
    </div>
  );
}
