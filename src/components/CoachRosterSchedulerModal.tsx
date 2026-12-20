import React, { useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  addDoc,
  updateDoc,
  deleteDoc,
  getDocs,
  query,
  where,
} from 'firebase/firestore';
import { db } from '../firebase';
import { Client, Session, SessionType } from '../types';
import { getPreferredMemberCode } from '../constants';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Dumbbell,
  Plus,
  Search,
  Trash2,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { toast } from 'sonner';

export interface CoachTargetRef {
  id: string;
  userId?: string;
  coachDocId?: string;
  coachId?: string;
  name: string;
  email?: string;
  phone?: string;
}

export function clientBelongsToCoach(client: Client, coach: CoachTargetRef): boolean {
  const cAny = client as any;
  const candidateIds = new Set(
    [coach.id, coach.userId, coach.coachDocId, coach.coachId]
      .filter(Boolean)
      .map((v) => String(v).trim())
  );
  const clientIds = [
    client.assignedCoachId,
    cAny.assignedTo,
    cAny.assignedCoachDocId,
    cAny.assignedCoachCustomId,
    cAny.staffAssignments?.coach?.uid,
    cAny.staffAssignments?.coach?.staffId,
  ]
    .filter(Boolean)
    .map((v) => String(v).trim());

  if (clientIds.some((id) => candidateIds.has(id))) {
    return true;
  }

  const coachNameLower = coach.name.trim().toLowerCase();
  if (coachNameLower) {
    const names = [
      client.assignedCoachName,
      cAny.trainerName,
      cAny.coach,
      cAny.staffAssignments?.coach?.name,
      cAny.staffAssignments?.coach?.staffName,
    ]
      .filter(Boolean)
      .map((n) => String(n).trim().toLowerCase());
    if (names.includes(coachNameLower)) {
      return true;
    }
  }

  return false;
}

function addMinutesToTime(timeStr: string, minutesToAdd: number): string {
  const [hStr = '12', mStr = '0'] = String(timeStr || '12:00').split(':');
  const total = Math.min(23 * 60 + 59, Math.max(0, (parseInt(hStr, 10) || 12) * 60 + (parseInt(mStr, 10) || 0) + minutesToAdd));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function getClientPtRemaining(c: Client): number {
  const cAny = c as any;
  const pkgs: any[] = Array.isArray(c.packages) ? c.packages : [];
  const activePtPkg = pkgs.find(
    (p) =>
      p?.status === 'Active' &&
      (/pt|private|trainer/i.test(`${p?.category || ''} ${p?.packageName || ''}`) || p?.type === 'pt') &&
      Number(p?.sessionsRemaining || 0) > 0
  );
  const paid =
    Number(c.ptSessionsRemaining ?? activePtPkg?.sessionsRemaining ?? 0) ||
    (typeof c.sessionsRemaining === 'number' && /pt|private/i.test(c.packageType || '') ? c.sessionsRemaining : 0);
  const free = Number(cAny.freePtSessionsRemaining ?? 0);
  return Math.max(0, paid + free);
}

const WEEKDAY_OPTIONS = [
  { day: 0, label: 'Sun' },
  { day: 1, label: 'Mon' },
  { day: 2, label: 'Tue' },
  { day: 3, label: 'Wed' },
  { day: 4, label: 'Thu' },
  { day: 5, label: 'Fri' },
  { day: 6, label: 'Sat' },
];

export interface CoachRosterSchedulerPanelProps {
  coach: CoachTargetRef;
  clients: Client[];
  sessions?: Session[];
  initialTab?: 'assign' | 'schedule';
  currentUserName?: string;
  onChanged?: () => void;
}

export function CoachRosterSchedulerPanel({
  coach,
  clients,
  sessions: externalSessions,
  initialTab = 'assign',
  currentUserName = 'Fitness Manager',
  onChanged,
}: CoachRosterSchedulerPanelProps) {
  const [activeTab, setActiveTab] = useState<'assign' | 'schedule'>(initialTab);
  const [localAssignedIds, setLocalAssignedIds] = useState<Set<string>>(() => new Set());
  const [localRemovedIds, setLocalRemovedIds] = useState<Set<string>>(() => new Set());

  // Bulk assign picker state
  const [memberSearch, setMemberSearch] = useState('');
  const [memberFilter, setMemberFilter] = useState<'unassigned' | 'pt' | 'all'>('unassigned');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [isAssigning, setIsAssigning] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);

  // Schedule form state
  const [scheduleClientId, setScheduleClientId] = useState('');
  const [scheduleDate, setScheduleDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [scheduleTime, setScheduleTime] = useState('14:00');
  const [scheduleDuration, setScheduleDuration] = useState(60);
  const [scheduleType, setScheduleType] = useState<SessionType>('1-on-1');
  const [scheduleNotes, setScheduleNotes] = useState('');
  const [repeatWeekly, setRepeatWeekly] = useState(false);
  const [repeatDays, setRepeatDays] = useState<number[]>(() => [new Date().getDay()]);
  const [repeatWeeks, setRepeatWeeks] = useState(2);
  const [isScheduling, setIsScheduling] = useState(false);

  // Coach sessions state (use externalSessions if passed, otherwise fetch on demand)
  const [fetchedSessions, setFetchedSessions] = useState<Session[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(false);

  const primaryCoachUid = coach.userId || coach.id;

  useEffect(() => {
    setActiveTab(initialTab);
    setSelectedIds(new Set());
    setLocalAssignedIds(new Set());
    setLocalRemovedIds(new Set());
  }, [coach.id, initialTab]);

  const loadCoachSessions = async () => {
    if (externalSessions) return;
    setLoadingSessions(true);
    try {
      const queries = [getDocs(query(collection(db, 'sessions'), where('coachId', '==', primaryCoachUid)))];
      if (coach.id !== primaryCoachUid) {
        queries.push(getDocs(query(collection(db, 'sessions'), where('coachId', '==', coach.id))));
      }
      const snaps = await Promise.all(queries);
      const map = new Map<string, Session>();
      snaps.forEach((s) =>
        s.docs.forEach((d) => map.set(d.id, { ...(d.data() as Session), id: d.id }))
      );
      setFetchedSessions(Array.from(map.values()));
    } catch (err) {
      console.warn('Could not load coach sessions:', err);
    } finally {
      setLoadingSessions(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'schedule' && !externalSessions) {
      void loadCoachSessions();
    }
  }, [activeTab, coach.id, Boolean(externalSessions)]);

  const activeClients = useMemo(
    () =>
      clients.filter((c) => {
        const st = String(c.status || '').toLowerCase();
        return !c.isDeleted && st !== 'merged' && st !== 'lead';
      }),
    [clients]
  );

  const assignedRoster = useMemo(() => {
    return activeClients
      .filter((c) => {
        if (localRemovedIds.has(c.id)) return false;
        if (localAssignedIds.has(c.id)) return true;
        return clientBelongsToCoach(c, coach);
      })
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  }, [activeClients, coach, localAssignedIds, localRemovedIds]);

  const assignedRosterIds = useMemo(() => new Set(assignedRoster.map((c) => c.id)), [assignedRoster]);

  useEffect(() => {
    if (!scheduleClientId && assignedRoster[0]) {
      setScheduleClientId(assignedRoster[0].id);
    }
  }, [assignedRoster, scheduleClientId]);

  const candidateMembers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    return activeClients
      .filter((c) => {
        if (assignedRosterIds.has(c.id)) return false;
        if (memberFilter === 'unassigned') {
          const hasCoach = Boolean(
            c.assignedCoachId ||
              c.assignedCoachName ||
              (c as any).trainerName ||
              (c as any).coach
          );
          if (hasCoach && !q) return false;
        } else if (memberFilter === 'pt') {
          const ptRem = getClientPtRemaining(c);
          const hasPtPkg = Array.isArray(c.packages) && c.packages.some((p: any) => /pt|private/i.test(`${p?.category || ''} ${p?.packageName || ''}`));
          if (ptRem <= 0 && !hasPtPkg) return false;
        }
        if (q) {
          const code = getPreferredMemberCode(c) || '';
          const hay = `${c.name || ''} ${code} ${c.memberId || ''} ${c.phone || ''} ${c.email || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .slice(0, 50);
  }, [activeClients, assignedRosterIds, memberFilter, memberSearch]);

  const coachUpcomingSessions = useMemo(() => {
    const src = externalSessions || fetchedSessions;
    const candidateIds = new Set(
      [coach.id, coach.userId, coach.coachDocId, coach.coachId].filter(Boolean).map((v) => String(v))
    );
    const coachNameLower = coach.name.trim().toLowerCase();
    const todayStr = new Date().toISOString().slice(0, 10);
    return src
      .filter((s: any) => {
        const matchCoach =
          (s.coachId && candidateIds.has(String(s.coachId))) ||
          (s.trainerId && candidateIds.has(String(s.trainerId))) ||
          (coachNameLower && String(s.coachName || '').trim().toLowerCase() === coachNameLower);
        return matchCoach && String(s.date || '') >= todayStr && s.status !== 'Cancelled';
      })
      .sort((a: any, b: any) => `${a.date} ${a.startTime || ''}`.localeCompare(`${b.date} ${b.startTime || ''}`));
  }, [externalSessions, fetchedSessions, coach]);

  const plannedDates = useMemo(() => {
    if (!scheduleDate) return [];
    if (!repeatWeekly) return [scheduleDate];
    const daysSet = new Set(repeatDays);
    if (daysSet.size === 0) return [scheduleDate];
    const dates: string[] = [];
    const base = new Date(`${scheduleDate}T12:00:00Z`);
    if (isNaN(base.getTime())) return [scheduleDate];
    const totalDays = Math.min(8, Math.max(1, repeatWeeks)) * 7;
    for (let i = 0; i < totalDays; i++) {
      const d = new Date(base.getTime() + i * 86400_000);
      if (daysSet.has(d.getUTCDay())) {
        dates.push(d.toISOString().slice(0, 10));
      }
    }
    return dates.length > 0 ? dates : [scheduleDate];
  }, [scheduleDate, repeatWeekly, repeatDays, repeatWeeks]);

  const assignClientsToCoach = async (targetClients: Client[]) => {
    if (targetClients.length === 0) return;
    setIsAssigning(true);
    try {
      const nowIso = new Date().toISOString();
      const targetUid = coach.userId || coach.id;
      const targetDocId = coach.coachDocId || coach.id;
      const targetCustomId = coach.coachId || '';

      // Process in safe parallel chunks of 8
      for (let i = 0; i < targetClients.length; i += 8) {
        const chunk = targetClients.slice(i, i + 8);
        await Promise.all(
          chunk.map(async (client) => {
            const pkgs = Array.isArray(client.packages)
              ? client.packages.map((p: any) => {
                  const isPt =
                    /pt|private|trainer/i.test(`${p?.category || ''} ${p?.packageName || ''}`) ||
                    p?.type === 'pt' ||
                    p?.type === 'Private';
                  if (isPt && p?.status === 'Active' && !p?.coachId) {
                    return { ...p, coachId: targetUid, coachName: coach.name };
                  }
                  return p;
                })
              : undefined;

            await updateDoc(doc(db, 'clients', client.id), {
              assignedCoachId: targetUid,
              assignedTo: targetUid,
              assignedCoachDocId: targetDocId,
              assignedCoachCustomId: targetCustomId,
              assignedCoachName: coach.name,
              assignedCoachEmail: coach.email || '',
              assignedCoachUpdatedAt: nowIso,
              trainerName: coach.name,
              coach: coach.name,
              ...(pkgs ? { packages: pkgs } : {}),
              staffAssignments: {
                ...((client as any).staffAssignments || {}),
                coach: {
                  uid: targetUid,
                  staffId: targetDocId,
                  name: coach.name,
                  staffName: coach.name,
                  assignedAt: nowIso,
                },
              },
              ptAssessmentStatus: 'AssignedToCoach',
              assignedByFitnessManagerAt: nowIso,
              updatedAt: nowIso,
            });
          })
        );
      }

      // Notify coach once with member summary
      const summaryNames = targetClients
        .slice(0, 4)
        .map((c) => c.name)
        .join(', ');
      const extraCount = targetClients.length > 4 ? ` +${targetClients.length - 4} more` : '';
      await addDoc(collection(db, 'notifications'), {
        type: 'coach_client_assigned',
        title: `${targetClients.length} Member${targetClients.length === 1 ? '' : 's'} Assigned to You`,
        body: `${currentUserName} assigned ${summaryNames}${extraCount} to your coaching roster.`,
        recipientUid: targetUid,
        recipientId: targetUid,
        coachId: targetUid,
        coachCustomId: targetCustomId,
        coachName: coach.name,
        read: false,
        createdAt: nowIso,
      }).catch(() => {});

      setLocalAssignedIds((prev) => {
        const next = new Set(prev);
        targetClients.forEach((c) => next.add(c.id));
        return next;
      });
      setLocalRemovedIds((prev) => {
        const next = new Set(prev);
        targetClients.forEach((c) => next.delete(c.id));
        return next;
      });
      setSelectedIds(new Set());
      if (!scheduleClientId && targetClients[0]) {
        setScheduleClientId(targetClients[0].id);
      }
      toast.success(`Added ${targetClients.length} member${targetClients.length === 1 ? '' : 's'} to Coach ${coach.name}!`);
      onChanged?.();
    } catch (err: any) {
      console.error('Failed assigning members to coach:', err);
      toast.error(err?.message || 'Could not assign members to coach.');
    } finally {
      setIsAssigning(false);
    }
  };

  const handleBulkAssignSelected = () => {
    const chosen = candidateMembers.filter((c) => selectedIds.has(c.id));
    void assignClientsToCoach(chosen);
  };

  const handleRemoveFromCoach = async (client: Client) => {
    setRemovingId(client.id);
    try {
      const nowIso = new Date().toISOString();
      const prevAssignments = { ...((client as any).staffAssignments || {}) };
      delete prevAssignments.coach;

      await updateDoc(doc(db, 'clients', client.id), {
        assignedCoachId: '',
        assignedTo: '',
        assignedCoachDocId: '',
        assignedCoachCustomId: '',
        assignedCoachName: '',
        assignedCoachEmail: '',
        trainerName: '',
        coach: '',
        staffAssignments: prevAssignments,
        updatedAt: nowIso,
      });

      setLocalRemovedIds((prev) => new Set(prev).add(client.id));
      setLocalAssignedIds((prev) => {
        const next = new Set(prev);
        next.delete(client.id);
        return next;
      });
      if (scheduleClientId === client.id) setScheduleClientId('');
      toast.success(`Removed ${client.name} from Coach ${coach.name}`);
      onChanged?.();
    } catch (err: any) {
      toast.error(err?.message || 'Failed removing member');
    } finally {
      setRemovingId(null);
    }
  };

  const handleQuickScheduleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetClient = activeClients.find((c) => c.id === scheduleClientId);
    if (!targetClient) {
      toast.error('Please pick a member to schedule.');
      return;
    }
    if (!scheduleDate || !scheduleTime) {
      toast.error('Please pick a date and start time.');
      return;
    }

    setIsScheduling(true);
    try {
      // Ensure client is assigned to this coach too if picked from All Members
      if (!assignedRosterIds.has(targetClient.id)) {
        await assignClientsToCoach([targetClient]);
      }

      const endTime = addMinutesToTime(scheduleTime, scheduleDuration);
      const nowIso = new Date().toISOString();
      const createdSessions: Session[] = [];

      for (const dateStr of plannedDates) {
        const docPayload = {
          clientId: targetClient.id,
          clientName: targetClient.name || 'Member',
          coachId: primaryCoachUid,
          trainerId: primaryCoachUid,
          coachDocId: coach.coachDocId || coach.id,
          coachName: coach.name,
          date: dateStr,
          startTime: scheduleTime,
          endTime,
          duration: scheduleDuration,
          type: scheduleType,
          status: 'Scheduled',
          notes: scheduleNotes.trim(),
          branch: (targetClient as any).branch || 'Garden 8',
          createdBy: currentUserName,
          createdAt: nowIso,
        };
        const ref = await addDoc(collection(db, 'sessions'), docPayload);
        createdSessions.push({ ...(docPayload as any), id: ref.id });
      }

      setFetchedSessions((prev) => [...createdSessions, ...prev]);
      setScheduleNotes('');
      toast.success(
        `Scheduled ${plannedDates.length} ${scheduleType} session${plannedDates.length === 1 ? '' : 's'} for ${targetClient.name} with ${coach.name}!`
      );
      onChanged?.();
    } catch (err: any) {
      console.error('Failed scheduling session:', err);
      toast.error(err?.message || 'Failed to schedule session');
    } finally {
      setIsScheduling(false);
    }
  };

  const handleDeleteSession = async (sessId: string) => {
    try {
      await deleteDoc(doc(db, 'sessions', sessId));
      setFetchedSessions((prev) => prev.filter((s) => s.id !== sessId));
      toast.success('Session removed.');
      onChanged?.();
    } catch (err: any) {
      toast.error(err?.message || 'Could not remove session');
    }
  };

  return (
    <div className="space-y-4">
      {/* Big 2-Step Segmented Switch */}
      <div className="grid grid-cols-2 gap-2 p-1.5 rounded-2xl bg-muted/60 border">
        <button
          type="button"
          onClick={() => setActiveTab('assign')}
          className={`min-h-[46px] px-3 py-2 rounded-xl text-xs sm:text-sm font-black transition-all flex items-center justify-center gap-2 cursor-pointer ${
            activeTab === 'assign'
              ? 'bg-primary text-primary-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          <UserPlus className="h-4 w-4 shrink-0" />
          <span>1. Add Members ({assignedRoster.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('schedule')}
          className={`min-h-[46px] px-3 py-2 rounded-xl text-xs sm:text-sm font-black transition-all flex items-center justify-center gap-2 cursor-pointer ${
            activeTab === 'schedule'
              ? 'bg-primary text-primary-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          <Calendar className="h-4 w-4 shrink-0" />
          <span>2. Schedule Client ({coachUpcomingSessions.length})</span>
        </button>
      </div>

      {activeTab === 'assign' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left: Current Roster */}
          <Card className="lg:col-span-5 border bg-card/70">
            <CardContent className="p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Users className="h-4 w-4 text-primary" />
                  <h4 className="text-sm font-black">Coach&apos;s Members ({assignedRoster.length})</h4>
                </div>
                <Badge variant="outline" className="text-[10px] font-bold">
                  {coach.name}
                </Badge>
              </div>

              {assignedRoster.length === 0 ? (
                <div className="p-6 text-center border border-dashed rounded-xl text-xs text-muted-foreground space-y-1">
                  <p className="font-bold text-foreground">No members assigned yet</p>
                  <p>Pick members on the right and tap &ldquo;Assign to Coach&rdquo; — they appear immediately.</p>
                </div>
              ) : (
                <div className="max-h-[340px] overflow-y-auto space-y-2 pr-1">
                  {assignedRoster.map((c) => {
                    const code = getPreferredMemberCode(c);
                    const ptRem = getClientPtRemaining(c);
                    return (
                      <div
                        key={c.id}
                        className="p-2.5 rounded-xl border bg-background flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <p className="text-xs font-extrabold truncate">{c.name}</p>
                            {code && (
                              <Badge variant="outline" className="text-[10px] font-mono px-1.5 py-0">
                                #{code}
                              </Badge>
                            )}
                          </div>
                          <p className="text-[11px] text-muted-foreground mt-0.5">
                            {c.phone || 'No phone'} •{' '}
                            <span className="font-bold text-primary">{ptRem} PT left</span>
                          </p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setScheduleClientId(c.id);
                              setActiveTab('schedule');
                            }}
                            className="h-8 px-2.5 text-[11px] font-bold gap-1 rounded-lg border-primary/40 text-primary hover:bg-primary/10"
                          >
                            <Calendar className="h-3 w-3" />
                            Schedule
                          </Button>
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            disabled={removingId === c.id}
                            onClick={() => handleRemoveFromCoach(c)}
                            title="Remove member from this coach"
                            className="h-8 w-8 text-muted-foreground hover:text-destructive"
                          >
                            <UserMinus className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Right: Bulk Add Members */}
          <Card className="lg:col-span-7 border-2 border-primary/25 bg-card">
            <CardContent className="p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-black flex items-center gap-1.5">
                    <UserCheck className="h-4 w-4 text-emerald-500" />
                    Select Members to Add to {coach.name}
                  </h4>
                  <p className="text-[11px] text-muted-foreground">
                    Tap to check one or multiple members, then click the big Assign button below.
                  </p>
                </div>
                {selectedIds.size > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setSelectedIds(new Set())}
                    className="h-7 text-xs gap-1"
                  >
                    <X className="h-3 w-3" /> Clear ({selectedIds.size})
                  </Button>
                )}
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                  <Input
                    value={memberSearch}
                    onChange={(e) => setMemberSearch(e.target.value)}
                    placeholder="Search member by name, #ID, or phone..."
                    className="pl-9 h-10 text-xs rounded-xl"
                  />
                </div>
                <div className="flex items-center gap-1 bg-muted p-1 rounded-xl shrink-0">
                  {(
                    [
                      { id: 'unassigned', label: 'No Coach' },
                      { id: 'pt', label: 'PT Packages' },
                      { id: 'all', label: 'All' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setMemberFilter(f.id)}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                        memberFilter === f.id
                          ? 'bg-background text-foreground shadow-xs'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="max-h-[260px] overflow-y-auto border rounded-xl divide-y">
                {candidateMembers.length === 0 ? (
                  <div className="py-10 text-center text-xs text-muted-foreground">
                    No matching members found. Try switching filter to &ldquo;All&rdquo; or clearing search.
                  </div>
                ) : (
                  candidateMembers.map((m) => {
                    const checked = selectedIds.has(m.id);
                    const code = getPreferredMemberCode(m);
                    const ptRem = getClientPtRemaining(m);
                    const prevCoach = m.assignedCoachName || (m as any).trainerName;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() =>
                          setSelectedIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(m.id)) next.delete(m.id);
                            else next.add(m.id);
                            return next;
                          })
                        }
                        className={`w-full text-left px-3 py-2.5 flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                          checked ? 'bg-primary/10' : 'hover:bg-muted/40'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div
                            className={`h-5 w-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                              checked
                                ? 'bg-primary border-primary text-primary-foreground'
                                : 'border-border bg-background'
                            }`}
                          >
                            {checked && <Check className="h-3.5 w-3.5 stroke-[3]" />}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-xs font-extrabold truncate">{m.name}</span>
                              {code && (
                                <Badge variant="outline" className="text-[10px] font-mono px-1.5 py-0">
                                  #{code}
                                </Badge>
                              )}
                              {prevCoach && (
                                <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                                  Now: {prevCoach}
                                </Badge>
                              )}
                            </div>
                            <p className="text-[11px] text-muted-foreground">
                              {m.phone || 'No phone'} • {m.packageType || m.status || 'Active'}
                            </p>
                          </div>
                        </div>
                        <Badge
                          variant={ptRem > 0 ? 'default' : 'outline'}
                          className={`text-[10px] shrink-0 ${ptRem > 0 ? 'bg-emerald-600 text-white' : ''}`}
                        >
                          {ptRem > 0 ? `${ptRem} PT` : m.status || 'Active'}
                        </Badge>
                      </button>
                    );
                  })
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                {candidateMembers.length > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setSelectedIds(new Set(candidateMembers.map((c) => c.id)))}
                    className="h-11 text-xs font-bold rounded-xl"
                  >
                    Select Visible ({candidateMembers.length})
                  </Button>
                )}
                <Button
                  type="button"
                  disabled={selectedIds.size === 0 || isAssigning}
                  onClick={handleBulkAssignSelected}
                  className="flex-1 h-11 text-sm font-black rounded-xl gap-2 bg-emerald-600 hover:bg-emerald-500 text-white"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  {isAssigning
                    ? 'Assigning Members...'
                    : `Assign ${selectedIds.size || ''} Member${selectedIds.size === 1 ? '' : 's'} to ${coach.name}`}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      ) : (
        /* Tab 2: Quick Schedule Sessions */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <Card className="lg:col-span-7 border-2 border-primary/25 bg-card">
            <CardContent className="p-4">
              <form onSubmit={handleQuickScheduleSubmit} className="space-y-4">
                <div>
                  <h4 className="text-sm font-black flex items-center gap-1.5">
                    <Dumbbell className="h-4 w-4 text-primary" />
                    Book Session for Coach {coach.name}
                  </h4>
                  <p className="text-[11px] text-muted-foreground">
                    Instantly creates sessions on {coach.name}&apos;s Coach Portal timetable.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-bold">Select Member *</Label>
                  <Select value={scheduleClientId} onValueChange={(v) => setScheduleClientId(v || '')}>
                    <SelectTrigger className="h-11 text-sm rounded-xl bg-background">
                      <SelectValue placeholder="Choose member..." />
                    </SelectTrigger>
                    <SelectContent className="max-h-64">
                      {assignedRoster.length > 0 && (
                        <>
                          {assignedRoster.map((c) => (
                            <SelectItem key={c.id} value={c.id}>
                              ★ {c.name} ({getClientPtRemaining(c)} PT left)
                            </SelectItem>
                          ))}
                        </>
                      )}
                      {activeClients
                        .filter((c) => !assignedRosterIds.has(c.id))
                        .slice(0, 80)
                        .map((c) => (
                          <SelectItem key={c.id} value={c.id}>
                            {c.name} {getPreferredMemberCode(c) ? `#${getPreferredMemberCode(c)}` : ''} (Auto-assign to coach)
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div className="space-y-1 col-span-2 sm:col-span-1">
                    <Label className="text-[11px] font-bold">Date *</Label>
                    <Input
                      type="date"
                      value={scheduleDate}
                      onChange={(e) => setScheduleDate(e.target.value)}
                      className="h-10 text-xs rounded-xl"
                      required
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-bold">Time *</Label>
                    <Input
                      type="time"
                      value={scheduleTime}
                      onChange={(e) => setScheduleTime(e.target.value)}
                      className="h-10 text-xs rounded-xl"
                      required
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-bold">Duration</Label>
                    <Select
                      value={String(scheduleDuration)}
                      onValueChange={(v) => setScheduleDuration(Number(v) || 60)}
                    >
                      <SelectTrigger className="h-10 text-xs rounded-xl">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="45">45 min</SelectItem>
                        <SelectItem value="60">60 min</SelectItem>
                        <SelectItem value="90">90 min</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-bold">Session Type</Label>
                    <Select
                      value={scheduleType}
                      onValueChange={(v) => setScheduleType((v as SessionType) || '1-on-1')}
                    >
                      <SelectTrigger className="h-10 text-xs rounded-xl">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="1-on-1">1-on-1 PT</SelectItem>
                        <SelectItem value="Partner">Partner</SelectItem>
                        <SelectItem value="Small Group">Small Group</SelectItem>
                        <SelectItem value="Nutrition">Assessment / Intro</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {/* Repeat Weekly Toggle */}
                <div className="p-3 rounded-xl border bg-muted/30 space-y-3">
                  <label className="flex items-center justify-between gap-3 cursor-pointer">
                    <div>
                      <span className="text-xs font-extrabold block">Repeat Every Week</span>
                      <span className="text-[11px] text-muted-foreground">
                        Schedule multiple weekly recurring days at the same time in 1 click.
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={repeatWeekly}
                      onChange={(e) => setRepeatWeekly(e.target.checked)}
                      className="h-5 w-5 accent-primary"
                    />
                  </label>

                  {repeatWeekly && (
                    <div className="space-y-2.5 pt-2 border-t border-border/50">
                      <div className="flex flex-wrap gap-1.5">
                        {WEEKDAY_OPTIONS.map((w) => {
                          const on = repeatDays.includes(w.day);
                          return (
                            <button
                              key={w.day}
                              type="button"
                              onClick={() =>
                                setRepeatDays((prev) =>
                                  prev.includes(w.day) ? prev.filter((d) => d !== w.day) : [...prev, w.day]
                                )
                              }
                              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                                on
                                  ? 'bg-primary text-primary-foreground border-primary'
                                  : 'bg-background text-muted-foreground hover:text-foreground'
                              }`}
                            >
                              {w.label}
                            </button>
                          );
                        })}
                      </div>
                      <div className="flex items-center gap-3">
                        <Label className="text-xs font-bold">Repeat for</Label>
                        <Select value={String(repeatWeeks)} onValueChange={(v) => setRepeatWeeks(Number(v) || 2)}>
                          <SelectTrigger className="h-8 w-28 text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="1">1 Week</SelectItem>
                            <SelectItem value="2">2 Weeks</SelectItem>
                            <SelectItem value="4">4 Weeks</SelectItem>
                            <SelectItem value="6">6 Weeks</SelectItem>
                            <SelectItem value="8">8 Weeks</SelectItem>
                          </SelectContent>
                        </Select>
                        <Badge variant="outline" className="text-[11px] font-bold">
                          {plannedDates.length} session{plannedDates.length === 1 ? '' : 's'} queued
                        </Badge>
                      </div>
                    </div>
                  )}
                </div>

                <div className="space-y-1">
                  <Label className="text-[11px] font-bold">Notes (optional)</Label>
                  <Input
                    value={scheduleNotes}
                    onChange={(e) => setScheduleNotes(e.target.value)}
                    placeholder="e.g. Initial onboarding, upper body focus..."
                    className="h-9 text-xs rounded-xl"
                  />
                </div>

                <Button
                  type="submit"
                  disabled={!scheduleClientId || isScheduling}
                  className="w-full h-12 text-sm font-black rounded-xl gap-2 bg-primary hover:bg-primary/90"
                >
                  <Plus className="h-4 w-4" />
                  {isScheduling
                    ? 'Creating Sessions...'
                    : `Schedule ${plannedDates.length} Session${plannedDates.length === 1 ? '' : 's'} Now`}
                </Button>
              </form>
            </CardContent>
          </Card>

          {/* Upcoming Sessions for this Coach */}
          <Card className="lg:col-span-5 border bg-card/70">
            <CardContent className="p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-black flex items-center gap-1.5">
                  <Clock className="h-4 w-4 text-primary" />
                  Upcoming Sessions ({coachUpcomingSessions.length})
                </h4>
              </div>

              {loadingSessions ? (
                <p className="text-xs text-muted-foreground py-8 text-center">Loading timetable...</p>
              ) : coachUpcomingSessions.length === 0 ? (
                <div className="p-6 text-center border border-dashed rounded-xl text-xs text-muted-foreground">
                  No upcoming sessions scheduled for {coach.name} yet.
                </div>
              ) : (
                <div className="max-h-[340px] overflow-y-auto space-y-2 pr-1">
                  {coachUpcomingSessions.slice(0, 30).map((s: any) => (
                    <div
                      key={s.id}
                      className="p-2.5 rounded-xl border bg-background flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-extrabold truncate">{s.clientName || 'Member'}</p>
                        <p className="text-[11px] text-muted-foreground">
                          {s.date} • {s.startTime || ''}{s.endTime ? `-${s.endTime}` : ''} • {s.type || '1-on-1'}
                        </p>
                      </div>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        onClick={() => handleDeleteSession(s.id)}
                        className="h-7 w-7 text-muted-foreground hover:text-destructive shrink-0"
                        title="Remove session"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}

export interface CoachRosterSchedulerModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  coach: CoachTargetRef | null;
  clients: Client[];
  sessions?: Session[];
  initialTab?: 'assign' | 'schedule';
  currentUserName?: string;
  onChanged?: () => void;
}

export function CoachRosterSchedulerModal({
  open,
  onOpenChange,
  coach,
  clients,
  sessions,
  initialTab = 'assign',
  currentUserName,
  onChanged,
}: CoachRosterSchedulerModalProps) {
  if (!coach) return null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[96vw] sm:max-w-4xl max-h-[92vh] overflow-y-auto rounded-3xl p-4 sm:p-6">
        <DialogHeader>
          <DialogTitle className="text-lg sm:text-xl font-black flex items-center gap-2 flex-wrap">
            <Users className="h-5 w-5 text-primary" />
            <span>{coach.name}</span>
            {coach.coachId && (
              <Badge variant="outline" className="font-mono text-xs">
                {coach.coachId}
              </Badge>
            )}
          </DialogTitle>
          <DialogDescription className="text-xs">
            Assign members directly to {coach.name} in one click and schedule their training sessions.
          </DialogDescription>
        </DialogHeader>

        <CoachRosterSchedulerPanel
          coach={coach}
          clients={clients}
          sessions={sessions}
          initialTab={initialTab}
          currentUserName={currentUserName}
          onChanged={onChanged}
        />

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} className="rounded-xl font-bold">
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
