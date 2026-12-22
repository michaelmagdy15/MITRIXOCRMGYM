import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Clock,
  Lock,
  LogOut,
  MapPin,
  Phone,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Users,
  XCircle,
  DoorOpen,
} from 'lucide-react';
import { collection, doc, getDoc, getDocs, query, updateDoc, where } from 'firebase/firestore';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { toast } from 'sonner';
import { auth, db, getTenantId } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { useSettings } from '../contexts/SettingsContext';
import { isD1AdapterActive } from '../lib/d1FirestoreAdapter';
import { InzanLogo } from '../components/InzanLogo';
import {
  computeSessionTotals,
  deriveRosterPaymentStatus,
  getBoundedInstructorDateRange,
  isWithinAttendanceWindow,
  sessionBelongsToInstructor,
  toCairoYmd,
  type InstructorScheduleRange,
  type RosterBookingStatus,
  type RosterPaymentStatus,
} from '../utils/instructorPortal';
import { safeFormatDate } from '../utils/dateUtils';

interface InstructorSessionSummary {
  id: string;
  name: string;
  category?: string;
  date: string;
  startTime: string;
  endTime: string;
  branch: string;
  room: string;
  capacity: number;
  bookedCount: number;
  attendedCount: number;
  noShowCount: number;
  price: number;
  classType: 'Free' | 'Paid';
  status: string;
  attendanceWindowOpen: boolean;
  attendanceWindowReason: string | null;
}

interface InstructorRosterRow {
  memberId: string;
  bookingId: string | null;
  name: string;
  phone: string;
  bookingStatus: RosterBookingStatus;
  paymentStatus: RosterPaymentStatus;
  amountPaid: number;
}

interface InstructorSessionDetail {
  session: {
    id: string;
    name: string;
    category?: string;
    date: string;
    startTime: string;
    endTime: string;
    branch: string;
    room: string;
    capacity: number;
    price: number;
    classType: 'Free' | 'Paid';
    status: string;
    sessionCollected: number;
    attendanceWindowOpen: boolean;
    attendanceWindowReason: string | null;
    opensAtIso: string | null;
    closesAtIso: string | null;
  };
  totals: {
    booked: number;
    attended: number;
    noShows: number;
    cancelled: number;
    paid: number;
    unpaid: number;
  };
  roster: InstructorRosterRow[];
}

function getWorkerBaseUrl(): string {
  const envUrl =
    (import.meta as any).env?.VITE_INZAN_DB_URL ||
    (import.meta as any).env?.VITE_INZAN_D1_API_URL ||
    'https://db.inzanathletics.com';
  return String(envUrl || '').replace(/\/+$/, '');
}

function readInitialSessionIdFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const pathMatch = window.location.pathname.match(/^\/(?:instructor|coach)\/sessions\/([^/?#]+)/i);
  if (pathMatch?.[1]) return decodeURIComponent(pathMatch[1]);
  const params = new URLSearchParams(window.location.search);
  const qp = params.get('session');
  return qp ? qp.trim() : null;
}

const BOOKING_BADGE: Record<RosterBookingStatus, { label: string; className: string }> = {
  booked: { label: 'Booked', className: 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/30' },
  attended: { label: 'Attended', className: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/35 font-bold' },
  'no-show': { label: 'No-Show', className: 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30' },
  cancelled: { label: 'Cancelled', className: 'bg-muted text-muted-foreground border-border line-through' },
};

const PAYMENT_BADGE: Record<RosterPaymentStatus, { label: string; className: string }> = {
  paid: { label: 'Paid', className: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30' },
  covered_by_package: { label: 'Covered by Package', className: 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/30' },
  partially_paid: { label: 'Partially Paid', className: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30' },
  unpaid: { label: 'Unpaid', className: 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30' },
};

export interface InstructorPortalProps {
  /** True when rendered standalone for role='instructor'; false when embedded inside CoachPortal. */
  standalone?: boolean;
}

export default function InstructorPortal({ standalone = true }: InstructorPortalProps) {
  const { currentUser, logout } = useAuth();
  const { branding } = useSettings();
  const isInzan = getTenantId().toLowerCase().includes('inzan');

  const [range, setRange] = useState<InstructorScheduleRange>('week');
  const [dateBounds, setDateBounds] = useState<{ from: string; to: string }>(() =>
    getBoundedInstructorDateRange('week')
  );
  const [sessions, setSessions] = useState<InstructorSessionSummary[]>([]);
  const [loadingSchedule, setLoadingSchedule] = useState(true);
  const [scheduleError, setScheduleError] = useState<string | null>(null);

  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(() =>
    readInitialSessionIdFromUrl()
  );
  const [detail, setDetail] = useState<InstructorSessionDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<{ status?: number; message: string } | null>(null);
  const [rosterSearch, setRosterSearch] = useState('');
  const [updatingMemberId, setUpdatingMemberId] = useState<string | null>(null);

  const identity = useMemo(
    () => ({ uid: currentUser?.id || '', coachId: currentUser?.coachId || '' }),
    [currentUser?.id, currentUser?.coachId]
  );

  const pushSessionUrl = useCallback(
    (sessionId: string | null) => {
      if (typeof window === 'undefined') return;
      if (standalone) {
        const nextPath = sessionId
          ? `/instructor/sessions/${encodeURIComponent(sessionId)}`
          : '/instructor';
        if (window.location.pathname !== nextPath) {
          window.history.pushState({}, '', nextPath);
        }
      } else {
        const url = new URL(window.location.href);
        if (sessionId) url.searchParams.set('session', sessionId);
        else url.searchParams.delete('session');
        window.history.pushState({}, '', url.pathname + url.search);
      }
    },
    [standalone]
  );

  // Sync browser back/forward button
  useEffect(() => {
    const onPop = () => setSelectedSessionId(readInitialSessionIdFromUrl());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const loadSchedule = useCallback(async () => {
    if (!currentUser?.id) return;
    setLoadingSchedule(true);
    setScheduleError(null);
    const bounds = getBoundedInstructorDateRange(range);
    setDateBounds(bounds);

    try {
      const baseUrl = getWorkerBaseUrl();
      if (isD1AdapterActive() && baseUrl) {
        const token = await auth.currentUser?.getIdToken().catch(() => null);
        if (!token) throw new Error('Please sign in again.');
        const res = await fetch(`${baseUrl}/v1/instructor/schedule?range=${encodeURIComponent(range)}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data?.error || `Failed to load schedule (HTTP ${res.status})`);
        setSessions(Array.isArray(data.sessions) ? data.sessions : []);
        if (data.from && data.to) setDateBounds({ from: data.from, to: data.to });
        return;
      }

      // Firebase / Strike backend-scoped query (firestore-tenant.rules also enforces instructorId ownership!)
      const ownerIds = Array.from(new Set([identity.uid, identity.coachId].filter(Boolean)));
      const q = query(
        collection(db, 'classSchedules'),
        where('instructorId', 'in', ownerIds.slice(0, 10))
      );
      const snap = await getDocs(q);
      const mapped: InstructorSessionSummary[] = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as any) }))
        .filter((s) => sessionBelongsToInstructor(s, identity))
        .map((s) => {
          const ymd =
            typeof s.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.date)
              ? s.date
              : s.startTime
              ? toCairoYmd(new Date(s.startTime))
              : '';
          const attendees = Array.isArray(s.attendees) ? s.attendees : [];
          const checkedIn = Array.isArray(s.checkedIn) ? s.checkedIn : [];
          const noShows = Array.isArray(s.noShows) ? s.noShows : [];
          const win = isWithinAttendanceWindow(s);
          const price = Number(s.price || 0);
          return {
            id: s.id,
            name: String(s.name || 'Class'),
            category: String(s.category || ''),
            date: ymd,
            startTime: String(s.startTime || ''),
            endTime: String(s.endTime || ''),
            branch: String(s.branch || 'Main'),
            room: String(s.room || 'Studio'),
            capacity: Number(s.capacity || 0),
            bookedCount: attendees.length,
            attendedCount: checkedIn.length,
            noShowCount: noShows.length,
            price,
            classType: price === 0 || String(s.classType || '').toLowerCase() === 'free' ? 'Free' : 'Paid',
            status: String(s.status || 'active'),
            attendanceWindowOpen: win.allowed,
            attendanceWindowReason: win.reason || null,
          } as InstructorSessionSummary;
        })
        .filter((s) => s.date >= bounds.from && s.date <= bounds.to)
        .sort((a, b) => String(a.startTime || a.date).localeCompare(String(b.startTime || b.date)));
      setSessions(mapped);
    } catch (err: any) {
      setScheduleError(err?.message || 'Unable to load your schedule.');
      setSessions([]);
    } finally {
      setLoadingSchedule(false);
    }
  }, [currentUser?.id, identity, range]);

  const loadSessionDetail = useCallback(
    async (sessionId: string) => {
      if (!currentUser?.id) return;
      setLoadingDetail(true);
      setDetailError(null);
      setDetail(null);
      setRosterSearch('');

      try {
        const baseUrl = getWorkerBaseUrl();
        if (isD1AdapterActive() && baseUrl) {
          const token = await auth.currentUser?.getIdToken().catch(() => null);
          if (!token) throw new Error('Please sign in again.');
          const res = await fetch(`${baseUrl}/v1/instructor/sessions/${encodeURIComponent(sessionId)}`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            setDetailError({
              status: res.status,
              message: data?.error || (res.status === 403 ? 'You do not have access to this session.' : 'Session not found.'),
            });
            return;
          }
          setDetail(data as InstructorSessionDetail);
          return;
        }

        // Firestore fallback: strict ownership check before loading ANY roster data
        const schedSnap = await getDoc(doc(db, 'classSchedules', sessionId));
        if (!schedSnap.exists()) {
          setDetailError({ status: 404, message: 'Session not found.' });
          return;
        }
        const s = { id: schedSnap.id, ...(schedSnap.data() as any) };
        if (!sessionBelongsToInstructor(s, identity)) {
          setDetailError({
            status: 403,
            message: 'Access denied. You can only open sessions assigned to your account.',
          });
          return;
        }

        const bookingsSnap = await getDocs(
          query(collection(db, 'classBookings'), where('classId', '==', sessionId))
        );
        const bookings = bookingsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) }));
        const attendees: string[] = Array.isArray(s.attendees) ? s.attendees.map(String) : [];
        const checkedInSet = new Set<string>(Array.isArray(s.checkedIn) ? s.checkedIn.map(String) : []);
        const noShowSet = new Set<string>(Array.isArray(s.noShows) ? s.noShows.map(String) : []);
        const rosterIds = new Set<string>(attendees);
        for (const b of bookings) {
          const mid = String(b.clientId || b.memberId || '');
          if (mid) rosterIds.add(mid);
        }

        const sessionPrice = Number(s.price || 0);
        const sessionClassType: 'Free' | 'Paid' =
          sessionPrice === 0 || String(s.classType || '').toLowerCase() === 'free' ? 'Free' : 'Paid';
        const rosterRows: InstructorRosterRow[] = Array.from(rosterIds).map((mid) => {
          const b = bookings.find((bk) => String(bk.clientId || bk.memberId || '') === mid);
          const rawSt = String(b?.status || '').toLowerCase();
          let bookingStatus: RosterBookingStatus = 'booked';
          if (rawSt === 'cancelled') bookingStatus = 'cancelled';
          else if (checkedInSet.has(mid) || rawSt === 'attended') bookingStatus = 'attended';
          else if (noShowSet.has(mid) || rawSt === 'no-show') bookingStatus = 'no-show';
          const paymentStatus = deriveRosterPaymentStatus({
            sessionPrice,
            classType: sessionClassType,
            bookingPaymentStatus: b?.paymentStatus,
            amountPaid: Number(b?.amountPaid || 0),
          });
          return {
            memberId: mid,
            bookingId: b?.id || null,
            name: String(b?.memberName || `Member #${mid}`),
            phone: String(b?.memberPhone || '—'),
            bookingStatus,
            paymentStatus,
            amountPaid: Number(b?.amountPaid || (paymentStatus === 'paid' ? sessionPrice : 0)),
          };
        });

        const win = isWithinAttendanceWindow(s);
        const totals = computeSessionTotals(rosterRows);
        const sessionCollected = rosterRows
          .filter((r) => r.bookingStatus !== 'cancelled')
          .reduce((sum, r) => sum + (r.paymentStatus === 'paid' ? Math.max(r.amountPaid, sessionPrice) : r.amountPaid), 0);

        setDetail({
          session: {
            id: s.id,
            name: String(s.name || 'Class'),
            category: String(s.category || ''),
            date: s.date || (s.startTime ? toCairoYmd(new Date(s.startTime)) : ''),
            startTime: String(s.startTime || ''),
            endTime: String(s.endTime || ''),
            branch: String(s.branch || 'Main'),
            room: String(s.room || 'Studio'),
            capacity: Number(s.capacity || 0),
            price: sessionPrice,
            classType: sessionClassType,
            status: String(s.status || 'active'),
            sessionCollected,
            attendanceWindowOpen: win.allowed,
            attendanceWindowReason: win.reason || null,
            opensAtIso: win.opensAtMs ? new Date(win.opensAtMs).toISOString() : null,
            closesAtIso: win.closesAtMs ? new Date(win.closesAtMs).toISOString() : null,
          },
          totals,
          roster: rosterRows,
        });
      } catch (err: any) {
        setDetailError({
          status: 403,
          message: err?.message || 'Unable to load this session.',
        });
      } finally {
        setLoadingDetail(false);
      }
    },
    [currentUser?.id, identity]
  );

  useEffect(() => {
    void loadSchedule();
  }, [loadSchedule]);

  useEffect(() => {
    if (selectedSessionId) {
      void loadSessionDetail(selectedSessionId);
    } else {
      setDetail(null);
      setDetailError(null);
    }
  }, [selectedSessionId, loadSessionDetail]);

  const handleOpenSession = (sessionId: string) => {
    setSelectedSessionId(sessionId);
    pushSessionUrl(sessionId);
  };

  const handleBackToSchedule = () => {
    setSelectedSessionId(null);
    pushSessionUrl(null);
  };

  const handleMarkAttendance = async (memberId: string, nextStatus: 'booked' | 'attended' | 'no-show') => {
    if (!detail) return;
    if (!detail.session.attendanceWindowOpen) {
      toast.error(detail.session.attendanceWindowReason || 'Outside attendance time window.');
      return;
    }
    setUpdatingMemberId(memberId);
    try {
      const baseUrl = getWorkerBaseUrl();
      if (isD1AdapterActive() && baseUrl) {
        const token = await auth.currentUser?.getIdToken().catch(() => null);
        if (!token) throw new Error('Please sign in again.');
        const res = await fetch(
          `${baseUrl}/v1/instructor/sessions/${encodeURIComponent(detail.session.id)}/attendance`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ memberId, status: nextStatus }),
          }
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data?.error || 'Could not update attendance');
      } else {
        const winCheck = isWithinAttendanceWindow(detail.session);
        if (!winCheck.allowed) throw new Error(winCheck.reason || 'Outside attendance time window.');
        const schedRef = doc(db, 'classSchedules', detail.session.id);
        const snap = await getDoc(schedRef);
        const cur = snap.data() as any;
        const checkedIn = new Set<string>(Array.isArray(cur?.checkedIn) ? cur.checkedIn.map(String) : []);
        const noShows = new Set<string>(Array.isArray(cur?.noShows) ? cur.noShows.map(String) : []);
        if (nextStatus === 'attended') {
          checkedIn.add(memberId);
          noShows.delete(memberId);
        } else if (nextStatus === 'no-show') {
          noShows.add(memberId);
          checkedIn.delete(memberId);
        } else {
          checkedIn.delete(memberId);
          noShows.delete(memberId);
        }
        await updateDoc(schedRef, {
          checkedIn: Array.from(checkedIn),
          noShows: Array.from(noShows),
          updatedAt: new Date().toISOString(),
        });
      }

      // Optimistically refresh totals & row state
      setDetail((prev) => {
        if (!prev) return prev;
        const nextRoster = prev.roster.map((r) =>
          r.memberId === memberId ? { ...r, bookingStatus: nextStatus } : r
        );
        return {
          ...prev,
          roster: nextRoster,
          totals: computeSessionTotals(nextRoster),
        };
      });
      toast.success(
        nextStatus === 'attended'
          ? 'Marked as Attended'
          : nextStatus === 'no-show'
          ? 'Marked as No-Show'
          : 'Attendance reset to Booked'
      );
    } catch (err: any) {
      toast.error(err?.message || 'Failed to mark attendance.');
    } finally {
      setUpdatingMemberId(null);
    }
  };

  // Group schedule sessions day by day
  const sessionsByDay = useMemo(() => {
    const map = new Map<string, InstructorSessionSummary[]>();
    for (const s of sessions) {
      const key = s.date || 'Unscheduled';
      const list = map.get(key) || [];
      list.push(s);
      map.set(key, list);
    }
    return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [sessions]);

  const filteredRoster = useMemo(() => {
    if (!detail) return [];
    const q = rosterSearch.trim().toLowerCase();
    if (!q) return detail.roster;
    return detail.roster.filter(
      (r) => r.name.toLowerCase().includes(q) || r.phone.toLowerCase().includes(q)
    );
  }, [detail, rosterSearch]);

  const content = (
    <div className="space-y-4">
      {selectedSessionId ? (
        /* ── SESSION DETAIL VIEW ── */
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button variant="outline" size="sm" onClick={handleBackToSchedule} className="gap-1.5">
              <ArrowLeft className="h-4 w-4" /> Back to My Schedule
            </Button>
            <Button variant="ghost" size="sm" onClick={() => void loadSessionDetail(selectedSessionId)} className="gap-1.5">
              <RefreshCw className={`h-3.5 w-3.5 ${loadingDetail ? 'animate-spin' : ''}`} /> Refresh
            </Button>
          </div>

          {loadingDetail ? (
            <Card>
              <CardContent className="py-16 flex items-center justify-center gap-2 text-muted-foreground text-sm">
                <RefreshCw className="h-4 w-4 animate-spin" /> Loading session roster…
              </CardContent>
            </Card>
          ) : detailError ? (
            <Card className="border-destructive/40 bg-destructive/5">
              <CardContent className="py-14 flex flex-col items-center text-center gap-3">
                <ShieldAlert className="h-10 w-10 text-destructive" />
                <div className="space-y-1 max-w-md">
                  <h3 className="text-lg font-bold text-foreground">
                    {detailError.status === 403 ? 'Access Denied (403)' : 'Session Unavailable'}
                  </h3>
                  <p className="text-sm text-muted-foreground">{detailError.message}</p>
                </div>
                <Button variant="outline" onClick={handleBackToSchedule}>Return to My Schedule</Button>
              </CardContent>
            </Card>
          ) : detail ? (
            <>
              {/* Session Header */}
              <Card className="border-primary/25 bg-card">
                <CardContent className="p-4 sm:p-5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight">{detail.session.name}</h2>
                        <Badge variant="outline" className="text-xs font-bold">
                          {detail.session.classType === 'Free' ? 'Free Class' : `${detail.session.price.toLocaleString()} EGP`}
                        </Badge>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs sm:text-sm text-muted-foreground">
                        <span className="inline-flex items-center gap-1.5">
                          <Calendar className="h-3.5 w-3.5" />
                          {safeFormatDate(detail.session.startTime || detail.session.date, 'EEEE, MMM d, yyyy')}
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <Clock className="h-3.5 w-3.5" />
                          {safeFormatDate(detail.session.startTime, 'h:mm a')} – {safeFormatDate(detail.session.endTime, 'h:mm a')}
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <MapPin className="h-3.5 w-3.5" /> {detail.session.branch}
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <DoorOpen className="h-3.5 w-3.5" /> {detail.session.room}
                        </span>
                      </div>
                    </div>
                    {detail.session.classType === 'Paid' && (
                      <div className="text-right rounded-lg border border-border bg-muted/30 px-3 py-2">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Session Payments (Read-only)</p>
                        <p className="text-base font-extrabold tabular-nums text-emerald-600 dark:text-emerald-400">
                          {detail.session.sessionCollected.toLocaleString()} EGP
                        </p>
                      </div>
                    )}
                  </div>

                  {/* Attendance Window Indicator */}
                  <div
                    className={`rounded-lg border px-3 py-2 text-xs font-semibold flex items-center gap-2 ${
                      detail.session.attendanceWindowOpen
                        ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    {detail.session.attendanceWindowOpen ? (
                      <>
                        <CheckCircle2 className="h-4 w-4 shrink-0" />
                        <span>Attendance marking is <strong>OPEN</strong> for this session.</span>
                      </>
                    ) : (
                      <>
                        <Lock className="h-4 w-4 shrink-0" />
                        <span>{detail.session.attendanceWindowReason || 'Attendance marking is currently locked.'}</span>
                      </>
                    )}
                  </div>
                </CardContent>
              </Card>

              {/* Totals Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                <Card><CardContent className="p-3 text-center"><p className="text-[10px] font-bold uppercase text-muted-foreground">Booked</p><p className="text-2xl font-black tabular-nums">{detail.totals.booked}<span className="text-xs text-muted-foreground font-semibold">/{detail.session.capacity}</span></p></CardContent></Card>
                <Card><CardContent className="p-3 text-center"><p className="text-[10px] font-bold uppercase text-emerald-600">Attended</p><p className="text-2xl font-black tabular-nums text-emerald-600">{detail.totals.attended}</p></CardContent></Card>
                <Card><CardContent className="p-3 text-center"><p className="text-[10px] font-bold uppercase text-rose-500">No-Shows</p><p className="text-2xl font-black tabular-nums text-rose-500">{detail.totals.noShows}</p></CardContent></Card>
                <Card><CardContent className="p-3 text-center"><p className="text-[10px] font-bold uppercase text-indigo-500">Paid / Covered</p><p className="text-2xl font-black tabular-nums text-indigo-500">{detail.totals.paid}</p></CardContent></Card>
                <Card><CardContent className="p-3 text-center"><p className="text-[10px] font-bold uppercase text-amber-500">Unpaid</p><p className="text-2xl font-black tabular-nums text-amber-500">{detail.totals.unpaid}</p></CardContent></Card>
              </div>

              {/* Roster-Only Filter */}
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  value={rosterSearch}
                  onChange={(e) => setRosterSearch(e.target.value)}
                  placeholder="Filter this session's roster by name or phone…"
                  className="pl-9 h-10"
                />
              </div>

              {/* Roster Table / Cards */}
              <Card>
                <CardHeader className="py-3 px-4 border-b">
                  <CardTitle className="text-sm font-bold flex items-center gap-2">
                    <Users className="h-4 w-4 text-primary" /> Session Roster ({filteredRoster.length})
                  </CardTitle>
                </CardHeader>
                <CardContent className="p-0 divide-y">
                  {filteredRoster.length === 0 ? (
                    <div className="py-12 text-center text-sm text-muted-foreground">
                      {detail.roster.length === 0
                        ? 'No members have booked this session yet.'
                        : 'No roster members match your filter.'}
                    </div>
                  ) : (
                    filteredRoster.map((row) => {
                      const bStyle = BOOKING_BADGE[row.bookingStatus];
                      const pStyle = PAYMENT_BADGE[row.paymentStatus];
                      const busy = updatingMemberId === row.memberId;
                      const canMark = detail.session.attendanceWindowOpen && row.bookingStatus !== 'cancelled';
                      return (
                        <div key={row.memberId} className="p-3.5 sm:px-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-bold text-sm text-foreground">{row.name}</span>
                              <Badge variant="outline" className={`text-[10px] ${bStyle.className}`}>{bStyle.label}</Badge>
                              <Badge variant="outline" className={`text-[10px] ${pStyle.className}`}>{pStyle.label}</Badge>
                            </div>
                            <div className="flex items-center gap-1.5 text-xs font-mono text-muted-foreground">
                              <Phone className="h-3 w-3" /> {row.phone}
                            </div>
                          </div>
                          {row.bookingStatus !== 'cancelled' && (
                            <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                              {row.bookingStatus !== 'attended' && (
                                <Button
                                  size="sm"
                                  disabled={!canMark || busy}
                                  onClick={() => void handleMarkAttendance(row.memberId, 'attended')}
                                  className="h-8 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white gap-1"
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" /> Attended
                                </Button>
                              )}
                              {row.bookingStatus !== 'no-show' && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={!canMark || busy}
                                  onClick={() => void handleMarkAttendance(row.memberId, 'no-show')}
                                  className="h-8 text-xs font-semibold text-rose-600 border-rose-500/35 hover:bg-rose-500/10 gap-1"
                                >
                                  <XCircle className="h-3.5 w-3.5" /> No-Show
                                </Button>
                              )}
                              {(row.bookingStatus === 'attended' || row.bookingStatus === 'no-show') && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  disabled={!canMark || busy}
                                  onClick={() => void handleMarkAttendance(row.memberId, 'booked')}
                                  className="h-8 text-xs gap-1"
                                >
                                  <RotateCcw className="h-3 w-3" /> Reset
                                </Button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </CardContent>
              </Card>
            </>
          ) : null}
        </div>
      ) : (
        /* ── MY SCHEDULE VIEW ── */
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-2xl font-extrabold tracking-tight flex items-center gap-2">
                <Calendar className="h-6 w-6 text-primary" /> My Schedule
              </h2>
              <p className="text-xs sm:text-sm text-muted-foreground mt-0.5">
                Showing only your assigned classes from <strong>{dateBounds.from}</strong> to <strong>{dateBounds.to}</strong>.
              </p>
            </div>
            <div className="flex items-center gap-1.5 rounded-xl border border-border bg-muted/40 p-1 w-fit">
              {([
                { id: 'today', label: 'Today' },
                { id: 'week', label: 'This Week' },
                { id: 'next_week', label: 'Next Week' },
              ] as const).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setRange(opt.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                    range === opt.id
                      ? 'bg-primary text-primary-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {scheduleError && (
            <Card className="border-destructive/40 bg-destructive/5">
              <CardContent className="p-4 text-sm text-destructive font-medium">{scheduleError}</CardContent>
            </Card>
          )}

          {loadingSchedule ? (
            <Card>
              <CardContent className="py-16 flex items-center justify-center gap-2 text-sm text-muted-foreground">
                <RefreshCw className="h-4 w-4 animate-spin" /> Loading your schedule…
              </CardContent>
            </Card>
          ) : sessionsByDay.length === 0 ? (
            <Card>
              <CardContent className="py-16 flex flex-col items-center justify-center text-center gap-2 text-muted-foreground">
                <Calendar className="h-10 w-10 opacity-25" />
                <p className="font-semibold text-foreground">No sessions scheduled</p>
                <p className="text-xs max-w-sm">
                  You have no assigned classes for {range === 'today' ? 'today' : range === 'week' ? 'this week' : 'next week'}.
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-4">
              {sessionsByDay.map(([ymd, daySessions]) => (
                <div key={ymd} className="space-y-2">
                  <div className="flex items-center gap-2">
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-muted-foreground">
                      {safeFormatDate(ymd, 'EEEE, MMM d, yyyy', ymd)}
                    </h3>
                    {ymd === toCairoYmd(new Date()) && (
                      <Badge className="bg-primary/15 text-primary border border-primary/30 text-[10px]">Today</Badge>
                    )}
                  </div>
                  <div className="grid gap-2.5">
                    {daySessions.map((s) => (
                      <Card
                        key={s.id}
                        onClick={() => handleOpenSession(s.id)}
                        className="cursor-pointer hover:border-primary/50 hover:shadow-sm transition-all"
                      >
                        <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="space-y-1.5 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <h4 className="font-extrabold text-base text-foreground">{s.name}</h4>
                              <Badge variant="outline" className="text-[10px] font-bold">
                                {s.classType === 'Free' ? 'Free' : `${s.price} EGP`}
                              </Badge>
                              {s.attendanceWindowOpen && (
                                <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30 text-[10px]">
                                  Check-in Open
                                </Badge>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                              <span className="inline-flex items-center gap-1 font-medium text-foreground">
                                <Clock className="h-3.5 w-3.5 text-primary" />
                                {safeFormatDate(s.startTime, 'h:mm a')} – {safeFormatDate(s.endTime, 'h:mm a')}
                              </span>
                              <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5" /> {s.branch}</span>
                              <span className="inline-flex items-center gap-1"><DoorOpen className="h-3.5 w-3.5" /> {s.room}</span>
                            </div>
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            <div className="text-right">
                              <p className="text-[10px] font-bold uppercase text-muted-foreground">Booked</p>
                              <p className="text-lg font-black tabular-nums text-foreground">
                                {s.bookedCount} <span className="text-xs font-semibold text-muted-foreground">/ {s.capacity}</span>
                              </p>
                            </div>
                            <Button size="sm" variant="outline" className="h-8 text-xs font-bold">Open Roster</Button>
                          </div>
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );

  if (!standalone) return content;

  return (
    <div className="min-h-[100dvh] bg-background text-foreground flex flex-col">
      <header className="sticky top-0 z-30 border-b bg-card/90 backdrop-blur-xl px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          {isInzan ? (
            <InzanLogo variant="primary" className="h-4 w-auto shrink-0" />
          ) : (
            <span className="font-extrabold tracking-wide uppercase text-sm">{branding?.companyName || 'CRM'}</span>
          )}
          <Badge variant="outline" className="text-[10px] font-bold uppercase tracking-wider shrink-0">
            Instructor Portal
          </Badge>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="hidden sm:inline text-xs font-semibold text-muted-foreground truncate max-w-[160px]">
            {currentUser?.name || currentUser?.email}
          </span>
          <Button variant="ghost" size="sm" onClick={logout} className="gap-1.5 text-xs">
            <LogOut className="h-4 w-4" /> Sign Out
          </Button>
        </div>
      </header>
      <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 py-6">
        {content}
      </main>
    </div>
  );
}
