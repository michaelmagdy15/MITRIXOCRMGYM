import React, { useEffect, useMemo, useRef, useState } from 'react';
import { addDays, addMonths, format, parseISO, subDays, subMonths } from 'date-fns';
import {
  AlertTriangle,
  Calendar as CalendarIcon,
  CalendarCheck2,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Copy,
  Dumbbell,
  GripVertical,
  LayoutGrid,
  Loader2,
  MousePointerClick,
  Phone,
  Plus,
  Save,
  Search,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';

import type { Client, Coach } from '../../types';
import { getPreferredMemberCode } from '../../constants';
import {
  buildMonthGrid,
  buildTimeAxis,
  buildWeekDays,
  detectSlotConflict,
  filterClientsForCoachSidebar,
  isSlotWithinWorkingHours,
  pickNextAvailableTimeForDay,
  type CalendarViewMode,
  type CoachCalendarSlotSession,
} from '../../utils/coachScheduleCalendar';
import { useCoachScheduleSlots } from '../../hooks/useCoachScheduleSlots';

export interface CoachWorkingDayEntry {
  enabled: boolean;
  startTime: string;
  endTime: string;
}

export interface CoachScheduleCalendarBoardProps {
  coach: Coach;
  effectiveUserId?: string;
  effectiveCoachId?: string;
  effectiveEmail?: string;
  currentUserName?: string;
  currentUserId?: string;
  clients: Client[];
  workingHours: Record<string, CoachWorkingDayEntry>;
  loadingWorkingHours?: boolean;
  savingWorkingHours?: boolean;
  onUpdateWorkingDay: (
    dayKey: string,
    field: 'enabled' | 'startTime' | 'endTime',
    value: boolean | string
  ) => void;
  onSaveWorkingHours: () => void | Promise<void>;
}

type DragPayload =
  | { kind: 'client'; clientId: string; clientName: string }
  | { kind: 'session'; sessionId: string; clientName: string; fromDate: string; fromTime: string };

const DURATION_OPTIONS = [30, 45, 60, 90] as const;

const SHIFT_DAYS: Array<{ key: string; label: string; short: string }> = [
  { key: 'monday', label: 'Monday', short: 'Mon' },
  { key: 'tuesday', label: 'Tuesday', short: 'Tue' },
  { key: 'wednesday', label: 'Wednesday', short: 'Wed' },
  { key: 'thursday', label: 'Thursday', short: 'Thu' },
  { key: 'friday', label: 'Friday', short: 'Fri' },
  { key: 'saturday', label: 'Saturday', short: 'Sat' },
  { key: 'sunday', label: 'Sunday', short: 'Sun' },
];

const SESSION_STATUS_OPTIONS: Array<{
  value: CoachCalendarSlotSession['status'];
  label: string;
  pillClass: string;
}> = [
  {
    value: 'Scheduled',
    label: 'Scheduled',
    pillClass: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  },
  {
    value: 'Attended',
    label: 'Attended',
    pillClass: 'border-green-600/50 bg-green-600/20 text-green-800 dark:text-green-200',
  },
  {
    value: 'No-Show',
    label: 'No-Show',
    pillClass: 'border-amber-500/50 bg-amber-500/15 text-amber-800 dark:text-amber-300',
  },
  {
    value: 'Cancelled',
    label: 'Cancelled',
    pillClass: 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300',
  },
];

function format12HourShort(timeHHmm: string): string {
  const [hRaw = '9', mRaw = '00'] = String(timeHHmm || '09:00').split(':');
  const h = Number(hRaw);
  const m = Number(mRaw);
  if (!Number.isFinite(h)) return timeHHmm;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const mStr = String(Number.isFinite(m) ? m : 0).padStart(2, '0');
  return `${h12}:${mStr} ${suffix}`;
}

function formatCompactPillTime(timeHHmm: string): string {
  const [hRaw = '9', mRaw = '00'] = String(timeHHmm || '09:00').split(':');
  const h = Number(hRaw);
  const m = Number(mRaw);
  if (!Number.isFinite(h)) return timeHHmm;
  const suffix = h >= 12 ? 'p' : 'a';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return m > 0 ? `${h12}:${String(m).padStart(2, '0')}${suffix}` : `${h12}${suffix}`;
}

function getInitials(name?: string): string {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return (parts[0] || '?').slice(0, 2).toUpperCase();
  return `${(parts[0] || '')[0] || ''}${(parts[parts.length - 1] || '')[0] || ''}`.toUpperCase();
}

function formatShortClientName(name?: string): string {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length <= 1) return parts[0] || 'Member';
  return `${parts[0]} ${(parts[1] || '')[0] || ''}.`;
}

function formatReadableDate(dateIso: string): string {
  try {
    return format(parseISO(dateIso), 'EEE, dd MMM yyyy');
  } catch {
    return dateIso;
  }
}

export const CoachScheduleCalendarBoard: React.FC<CoachScheduleCalendarBoardProps> = ({
  coach,
  effectiveUserId,
  effectiveCoachId,
  effectiveEmail,
  currentUserName,
  currentUserId,
  clients,
  workingHours,
  loadingWorkingHours = false,
  savingWorkingHours = false,
  onUpdateWorkingDay,
  onSaveWorkingHours,
}) => {
  const [activeSubMode, setActiveSubMode] = useState<'week' | 'month' | 'shifts'>('week');
  const calendarViewMode: CalendarViewMode = activeSubMode === 'month' ? 'month' : 'week';
  const [anchorDate, setAnchorDate] = useState<Date>(() => new Date());
  const [shiftDrawerOpen, setShiftDrawerOpen] = useState(false);

  // Sidebar client filter state
  const [clientScope, setClientScope] = useState<'assigned' | 'all'>('assigned');
  const [clientSearch, setClientSearch] = useState('');
  const [railLimit, setRailLimit] = useState(60);

  // Placement & Drag-and-Drop state
  const [defaultDuration, setDefaultDuration] = useState<number>(60);
  const [selectedClientIdForTap, setSelectedClientIdForTap] = useState<string | null>(null);
  const [draggingPayload, setDraggingPayload] = useState<DragPayload | null>(null);
  const [dragOverSlotKey, setDragOverSlotKey] = useState<string | null>(null);
  const [justDroppedSlotKey, setJustDroppedSlotKey] = useState<string | null>(null);
  const [justDroppedSessionId, setJustDroppedSessionId] = useState<string | null>(null);
  const dropHighlightTimerRef = useRef<number | null>(null);

  // Quick-action & Picker Modals
  const [activeSessionModal, setActiveSessionModal] = useState<CoachCalendarSlotSession | null>(null);
  const [editDate, setEditDate] = useState('');
  const [editTime, setEditTime] = useState('09:00');
  const [editDuration, setEditDuration] = useState(60);
  const [editStatus, setEditStatus] = useState<CoachCalendarSlotSession['status']>('Scheduled');
  const [editNotes, setEditNotes] = useState('');
  const [isMutatingSession, setIsMutatingSession] = useState(false);

  // Empty slot inline client picker (clicking empty cell when no client is tapped)
  const [emptySlotPicker, setEmptySlotPicker] = useState<{
    dateIso: string;
    timeHHmm: string;
  } | null>(null);
  const [slotPickerSearch, setSlotPickerSearch] = useState('');
  const [slotPickerScope, setSlotPickerScope] = useState<'assigned' | 'all'>('assigned');
  const [slotPickerDuration, setSlotPickerDuration] = useState(60);
  const [slotPickerNotes, setSlotPickerNotes] = useState('');

  // Month View 1-click Time Slot Picker when dropping/tapping a client on a day cell
  const [monthTimePicker, setMonthTimePicker] = useState<{
    client: Client;
    dateIso: string;
    selectedTime: string;
    showOffShiftHours: boolean;
    durationMinutes: number;
    notes: string;
  } | null>(null);

  // Month View Day Agenda modal ("+N more" on busy day)
  const [monthDayAgendaDate, setMonthDayAgendaDate] = useState<string | null>(null);

  // Week grid auto-scroll to 09:00 AM
  const weekGridScrollRef = useRef<HTMLDivElement | null>(null);
  const nineAmRowRef = useRef<HTMLDivElement | null>(null);

  const normalizedWorkingHours = useMemo(() => {
    if (workingHours && Object.keys(workingHours).length > 0) {
      return workingHours;
    }
    const rawCoachHours = (coach as any)?.workingHours;
    if (rawCoachHours && typeof rawCoachHours === 'object') {
      return rawCoachHours as Record<string, CoachWorkingDayEntry>;
    }
    return {};
  }, [workingHours, coach]);

  const coachForEngine = useMemo(
    () =>
      ({
        ...coach,
        userId: effectiveUserId || coach.userId,
        coachId: effectiveCoachId || coach.coachId,
        email: effectiveEmail || coach.email,
        workingHours: normalizedWorkingHours,
      }) as Coach & { workingHours?: Record<string, CoachWorkingDayEntry> },
    [coach, effectiveUserId, effectiveCoachId, effectiveEmail, normalizedWorkingHours]
  );

  const {
    sessions,
    loading: loadingSessions,
    placeClientInSlot,
    moveSessionToSlot,
    updateSessionDetails,
    deleteScheduledSession,
  } = useCoachScheduleSlots({
    coach: coachForEngine,
    anchorDate,
    viewMode: calendarViewMode,
    weekStartsOn: 1,
    workingHoursOverride: normalizedWorkingHours,
    authorName: currentUserName,
    authorId: currentUserId,
  });

  const timeAxis = useMemo(() => buildTimeAxis(6, 22), []);

  const weekDays = useMemo(
    () => buildWeekDays(anchorDate, 1, normalizedWorkingHours),
    [anchorDate, normalizedWorkingHours]
  );

  const monthGrid = useMemo(
    () => buildMonthGrid(anchorDate, normalizedWorkingHours, sessions),
    [anchorDate, normalizedWorkingHours, sessions]
  );

  // Reset pagination when scope or search changes
  useEffect(() => {
    setRailLimit(60);
  }, [clientScope, clientSearch]);

  // ESC clears active tap-to-place client
  useEffect(() => {
    if (!selectedClientIdForTap) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedClientIdForTap(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedClientIdForTap]);

  // Auto-scroll Week Grid to 09:00 AM when entering Week view
  useEffect(() => {
    if (activeSubMode !== 'week') return;
    const timer = window.setTimeout(() => {
      const scroller = weekGridScrollRef.current;
      const row = nineAmRowRef.current;
      if (scroller && row) {
        scroller.scrollTop = Math.max(0, row.offsetTop - 76);
      }
    }, 50);
    return () => window.clearTimeout(timer);
  }, [activeSubMode, coach.id]);

  useEffect(() => {
    return () => {
      if (dropHighlightTimerRef.current) {
        window.clearTimeout(dropHighlightTimerRef.current);
      }
    };
  }, []);

  const triggerDropFeedback = (slotKey: string, sessionId?: string) => {
    setJustDroppedSlotKey(slotKey);
    if (sessionId) setJustDroppedSessionId(sessionId);
    if (dropHighlightTimerRef.current) {
      window.clearTimeout(dropHighlightTimerRef.current);
    }
    dropHighlightTimerRef.current = window.setTimeout(() => {
      setJustDroppedSlotKey(null);
      setJustDroppedSessionId(null);
    }, 1100);
  };

  // Count how many non-cancelled sessions each client has in the currently loaded range
  const scheduledCountByClientId = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of sessions) {
      if (s.status === 'Cancelled') continue;
      if (!s.clientId) continue;
      counts.set(s.clientId, (counts.get(s.clientId) || 0) + 1);
    }
    return counts;
  }, [sessions]);

  const assignedClientsAll = useMemo(
    () => filterClientsForCoachSidebar(clients, coachForEngine, '', 'assigned', sessions),
    [clients, coachForEngine, sessions]
  );

  const allMembersCount = useMemo(
    () =>
      clients.filter((c) => {
        const st = String(c.status || '').toLowerCase();
        return !c.isDeleted && st !== 'merged' && st !== 'lead';
      }).length,
    [clients]
  );

  const sidebarClientItems = useMemo(
    () => filterClientsForCoachSidebar(clients, coachForEngine, clientSearch, clientScope, sessions),
    [clients, coachForEngine, clientSearch, clientScope, sessions]
  );

  // Auto-switch to 'all' ONLY on initial mount if coach currently has 0 assigned clients
  const didAutoScopeRef = useRef<string | null>(null);
  useEffect(() => {
    if (didAutoScopeRef.current === coach.id) return;
    didAutoScopeRef.current = coach.id;
    if (assignedClientsAll.length === 0 && allMembersCount > 0) {
      setClientScope('all');
    } else {
      setClientScope('assigned');
    }
  }, [coach.id, assignedClientsAll.length, allMembersCount]);

  const selectedClientForTap = useMemo(
    () => (selectedClientIdForTap ? clients.find((c) => c.id === selectedClientIdForTap) || null : null),
    [clients, selectedClientIdForTap]
  );

  const slotPickerClients = useMemo(() => {
    if (!emptySlotPicker) return [];
    return filterClientsForCoachSidebar(
      clients,
      coachForEngine,
      slotPickerSearch,
      slotPickerScope,
      sessions
    ).slice(0, 40);
  }, [emptySlotPicker, clients, coachForEngine, slotPickerSearch, slotPickerScope, sessions]);

  // Index sessions by dateIso for fast grid lookup
  const sessionsByDate = useMemo(() => {
    const map = new Map<string, CoachCalendarSlotSession[]>();
    for (const s of sessions) {
      const list = map.get(s.date) || [];
      list.push(s);
      map.set(s.date, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => String(a.time || '').localeCompare(String(b.time || '')));
    }
    return map;
  }, [sessions]);

  const activeShiftDaysCount = useMemo(
    () => SHIFT_DAYS.filter((d) => normalizedWorkingHours[d.key]?.enabled).length,
    [normalizedWorkingHours]
  );

  const visibleBookedCount = useMemo(
    () => sessions.filter((s) => s.status !== 'Cancelled').length,
    [sessions]
  );

  const rangeHeaderLabel = useMemo(() => {
    if (calendarViewMode === 'month') {
      return format(anchorDate, 'MMMM yyyy');
    }
    const first = weekDays[0];
    const last = weekDays[weekDays.length - 1];
    if (!first || !last) return format(anchorDate, 'dd MMM yyyy');
    try {
      const d1 = parseISO(first.dateIso);
      const d2 = parseISO(last.dateIso);
      if (d1.getMonth() === d2.getMonth()) {
        return `${format(d1, 'd')} – ${format(d2, 'd MMM yyyy')}`;
      }
      return `${format(d1, 'd MMM')} – ${format(d2, 'd MMM yyyy')}`;
    } catch {
      return `${first.dateIso} – ${last.dateIso}`;
    }
  }, [calendarViewMode, anchorDate, weekDays]);

  const resetDragState = () => {
    setDraggingPayload(null);
    setDragOverSlotKey(null);
  };

  const parseDropPayload = (e: React.DragEvent): DragPayload | null => {
    const rawJson =
      e.dataTransfer.getData('application/json') || e.dataTransfer.getData('text/plain');
    if (rawJson) {
      try {
        const parsed = JSON.parse(rawJson);
        if (parsed && (parsed.kind === 'client' || parsed.kind === 'session')) {
          return parsed as DragPayload;
        }
      } catch {
        // Fallback to React state below
      }
    }
    return draggingPayload;
  };

  const openSessionEditor = (session: CoachCalendarSlotSession) => {
    setActiveSessionModal(session);
    setEditDate(session.date || '');
    setEditTime(session.time || '09:00');
    setEditDuration(session.durationMinutes || 60);
    setEditStatus(session.status || 'Scheduled');
    setEditNotes(session.notes || '');
  };

  const openMonthClientTimePicker = (client: Client, dateIso: string) => {
    const nextFree =
      pickNextAvailableTimeForDay(normalizedWorkingHours, sessions, dateIso, '09:00') || '09:00';
    const inShift = isSlotWithinWorkingHours(
      normalizedWorkingHours,
      dateIso,
      nextFree,
      defaultDuration
    );
    setMonthTimePicker({
      client,
      dateIso,
      selectedTime: nextFree,
      showOffShiftHours: !inShift,
      durationMinutes: defaultDuration,
      notes: '',
    });
  };

  const handleWeekSlotDrop = async (
    e: React.DragEvent<HTMLDivElement>,
    dateIso: string,
    timeHHmm: string
  ) => {
    e.preventDefault();
    const payload = parseDropPayload(e);
    resetDragState();
    if (!payload) return;

    const slotKey = `${dateIso}|${timeHHmm}`;

    if (payload.kind === 'client') {
      const targetClient = clients.find((c) => c.id === payload.clientId);
      if (!targetClient) return;
      const created = await placeClientInSlot({
        client: targetClient,
        dateIso,
        timeHHmm,
        durationMinutes: defaultDuration,
      });
      if (created) triggerDropFeedback(slotKey, created.id);
      return;
    }

    if (payload.kind === 'session') {
      if (payload.fromDate === dateIso && payload.fromTime.slice(0, 2) === timeHHmm.slice(0, 2)) {
        return;
      }
      const existing = sessions.find((s) => s.id === payload.sessionId);
      const dur = existing?.durationMinutes || 60;
      const moved = await moveSessionToSlot({
        sessionId: payload.sessionId,
        targetDateIso: dateIso,
        targetTimeHHmm: timeHHmm,
        durationMinutes: dur,
      });
      if (moved) triggerDropFeedback(slotKey, payload.sessionId);
    }
  };

  const handleWeekSlotClick = async (dateIso: string, timeHHmm: string) => {
    if (selectedClientForTap) {
      const client = selectedClientForTap;
      const slotKey = `${dateIso}|${timeHHmm}`;
      setSelectedClientIdForTap(null);
      await placeClientInSlot({
        client,
        dateIso,
        timeHHmm,
        durationMinutes: defaultDuration,
      });
      triggerDropFeedback(slotKey);
      return;
    }

    setSlotPickerSearch('');
    setSlotPickerScope(assignedClientsAll.length > 0 ? 'assigned' : 'all');
    setSlotPickerDuration(defaultDuration);
    setSlotPickerNotes('');
    setEmptySlotPicker({ dateIso, timeHHmm });
  };

  const handleMonthDayDrop = async (e: React.DragEvent<HTMLDivElement>, dateIso: string) => {
    e.preventDefault();
    const payload = parseDropPayload(e);
    resetDragState();
    if (!payload) return;

    if (payload.kind === 'client') {
      const targetClient = clients.find((c) => c.id === payload.clientId);
      if (!targetClient) return;
      openMonthClientTimePicker(targetClient, dateIso);
      return;
    }

    if (payload.kind === 'session') {
      if (payload.fromDate === dateIso) return;
      const existing = sessions.find((s) => s.id === payload.sessionId);
      const keepTime = existing?.time || payload.fromTime || '10:00';
      const dur = existing?.durationMinutes || 60;
      const moved = await moveSessionToSlot({
        sessionId: payload.sessionId,
        targetDateIso: dateIso,
        targetTimeHHmm: keepTime,
        durationMinutes: dur,
      });
      if (moved) triggerDropFeedback(`month|${dateIso}`, payload.sessionId);
    }
  };

  const handleMonthDayClick = (dateIso: string) => {
    if (selectedClientForTap) {
      const client = selectedClientForTap;
      setSelectedClientIdForTap(null);
      openMonthClientTimePicker(client, dateIso);
      return;
    }
    const nextFree =
      pickNextAvailableTimeForDay(normalizedWorkingHours, sessions, dateIso, '09:00') || '09:00';
    setSlotPickerSearch('');
    setSlotPickerScope(assignedClientsAll.length > 0 ? 'assigned' : 'all');
    setSlotPickerDuration(defaultDuration);
    setSlotPickerNotes('');
    setEmptySlotPicker({ dateIso, timeHHmm: nextFree });
  };

  const handleConfirmMonthTimePicker = async (overrideTime?: string) => {
    if (!monthTimePicker) return;
    const chosenTime = overrideTime || monthTimePicker.selectedTime;
    const { client, dateIso, durationMinutes, notes } = monthTimePicker;
    setMonthTimePicker(null);
    await placeClientInSlot({
      client,
      dateIso,
      timeHHmm: chosenTime,
      durationMinutes,
      notes: notes.trim() || undefined,
    });
    triggerDropFeedback(`month|${dateIso}`);
  };

  const handleSaveSessionEdit = async () => {
    if (!activeSessionModal) return;
    setIsMutatingSession(true);
    try {
      await updateSessionDetails({
        sessionId: activeSessionModal.id,
        status: editStatus,
        dateIso: editDate || activeSessionModal.date,
        timeHHmm: editTime,
        durationMinutes: editDuration,
        notes: editNotes,
      });
      setActiveSessionModal(null);
    } finally {
      setIsMutatingSession(false);
    }
  };

  const handleRemoveSession = async () => {
    if (!activeSessionModal) return;
    setIsMutatingSession(true);
    try {
      await deleteScheduledSession(activeSessionModal.id);
      setActiveSessionModal(null);
    } finally {
      setIsMutatingSession(false);
    }
  };

  const copyMondayToWorkingDays = () => {
    const mon = normalizedWorkingHours.monday || {
      enabled: true,
      startTime: '09:00',
      endTime: '21:00',
    };
    SHIFT_DAYS.forEach(({ key }) => {
      if (key === 'monday') return;
      if (key !== 'friday' && key !== 'sunday') {
        onUpdateWorkingDay(key, 'enabled', true);
      }
      onUpdateWorkingDay(key, 'startTime', mon.startTime || '09:00');
      onUpdateWorkingDay(key, 'endTime', mon.endTime || '21:00');
    });
    toast.success('Copied Monday shift hours across working days — click Save Schedule to persist.');
  };

  const visibleRailClients = sidebarClientItems.slice(0, railLimit);

  return (
    <div className="flex flex-col h-full min-h-0 gap-3">
      {/* Top Executive Toolbar: Segmented View Switcher + Date Nav + Shift Drawer Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-border/80 bg-muted/30 px-3 py-2.5 shrink-0">
        {/* Segmented Pills: Week Calendar | Month Calendar | Shift Hours */}
        <div className="inline-flex items-center gap-1 rounded-xl bg-background/80 p-1 border border-border/70">
          <button
            type="button"
            onClick={() => setActiveSubMode('week')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-all cursor-pointer ${
              activeSubMode === 'week'
                ? 'bg-primary text-primary-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground hover:bg-muted/60'
            }`}
          >
            <CalendarDays className="h-3.5 w-3.5" />
            <span>Week Calendar</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveSubMode('month')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-all cursor-pointer ${
              activeSubMode === 'month'
                ? 'bg-primary text-primary-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground hover:bg-muted/60'
            }`}
          >
            <LayoutGrid className="h-3.5 w-3.5" />
            <span>Month Calendar</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveSubMode('shifts')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-all cursor-pointer ${
              activeSubMode === 'shifts'
                ? 'bg-primary text-primary-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground hover:bg-muted/60'
            }`}
          >
            <Clock className="h-3.5 w-3.5" />
            <span>Shift Hours</span>
            <Badge
              variant="outline"
              className={`text-[10px] px-1.5 py-0 font-mono ${
                activeSubMode === 'shifts'
                  ? 'border-primary-foreground/40 text-primary-foreground'
                  : 'border-border text-muted-foreground'
              }`}
            >
              {activeShiftDaysCount}d
            </Badge>
          </button>
        </div>

        {/* Center Date Navigation (Week / Month) */}
        {activeSubMode !== 'shifts' && (
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 px-2.5 text-xs font-semibold gap-1"
              onClick={() =>
                setAnchorDate((curr) =>
                  calendarViewMode === 'month' ? subMonths(curr, 1) : subDays(curr, 7)
                )
              }
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Prev</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 px-3 text-xs font-bold"
              onClick={() => setAnchorDate(new Date())}
            >
              Today
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 px-2.5 text-xs font-semibold gap-1"
              onClick={() =>
                setAnchorDate((curr) =>
                  calendarViewMode === 'month' ? addMonths(curr, 1) : addDays(curr, 7)
                )
              }
            >
              <span className="hidden sm:inline">Next</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
            <span className="ml-1.5 text-xs sm:text-sm font-extrabold tracking-tight text-foreground">
              {rangeHeaderLabel}
            </span>
          </div>
        )}

        {/* Right Controls: Default Duration + Booked Count + Quick Collapsible Shift Drawer */}
        <div className="flex flex-wrap items-center gap-2">
          {activeSubMode !== 'shifts' && (
            <>
              <div className="hidden xl:flex items-center gap-1 rounded-lg border border-border/70 bg-background/70 p-0.5 text-[11px]">
                <span className="px-2 text-muted-foreground font-medium">Slot:</span>
                {DURATION_OPTIONS.map((dur) => (
                  <button
                    key={dur}
                    type="button"
                    onClick={() => setDefaultDuration(dur)}
                    className={`rounded-md px-2 py-0.5 font-mono font-bold transition-colors cursor-pointer ${
                      defaultDuration === dur
                        ? 'bg-emerald-600 text-white'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {dur}m
                  </button>
                ))}
              </div>

              <Badge
                variant="outline"
                className="border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-mono text-xs px-2.5 py-0.5 inline-flex items-center gap-1.5"
              >
                {loadingSessions ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <CalendarCheck2 className="h-3 w-3" />
                )}
                <span>
                  {visibleBookedCount} {calendarViewMode === 'month' ? 'this month' : 'this week'}
                </span>
              </Badge>

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setShiftDrawerOpen((v) => !v)}
                className="h-8 text-xs font-semibold gap-1 border-border/80"
              >
                <Clock className="h-3.5 w-3.5 text-primary" />
                <span className="hidden sm:inline">Weekly Shift &amp; Availability Hours</span>
                <span className="sm:hidden">Shifts</span>
                {shiftDrawerOpen ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Collapsible Inline Weekly Shift & Availability Hours Bar */}
      {shiftDrawerOpen && activeSubMode !== 'shifts' && (
        <div className="rounded-2xl border border-primary/30 bg-card/95 p-3.5 space-y-3 shadow-sm shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border/60">
            <div>
              <p className="text-xs font-extrabold uppercase tracking-wider text-primary flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5" />
                Weekly Shift &amp; Availability Hours — {coach.name}
              </p>
              <p className="text-[11px] text-muted-foreground">
                Toggle working days and From / To hours. Changes preview live on the calendar grid.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={copyMondayToWorkingDays}
                className="h-8 text-xs gap-1"
              >
                <Copy className="h-3 w-3" /> Copy Mon → Week
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={savingWorkingHours || loadingWorkingHours}
                onClick={() => void onSaveWorkingHours()}
                className="h-8 text-xs font-bold gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white"
              >
                <Save className="h-3.5 w-3.5" />
                {savingWorkingHours ? 'Saving...' : 'Save Schedule'}
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 gap-2">
            {SHIFT_DAYS.map(({ key, short }) => {
              const day = normalizedWorkingHours[key] || {
                enabled: false,
                startTime: '09:00',
                endTime: '21:00',
              };
              return (
                <div
                  key={key}
                  className={`rounded-xl border p-2.5 space-y-2 transition-all ${
                    day.enabled
                      ? 'border-emerald-500/35 bg-emerald-500/[0.04]'
                      : 'border-border/60 bg-muted/30 opacity-70'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-xs font-bold">{short}</span>
                    <Switch
                      checked={Boolean(day.enabled)}
                      onCheckedChange={(v) => onUpdateWorkingDay(key, 'enabled', v)}
                    />
                  </div>
                  {day.enabled ? (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[10px] text-muted-foreground">From</span>
                        <Input
                          type="time"
                          value={day.startTime || '09:00'}
                          onChange={(e) => onUpdateWorkingDay(key, 'startTime', e.target.value)}
                          className="h-7 w-[92px] text-[11px] px-1.5 font-mono"
                        />
                      </div>
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[10px] text-muted-foreground">To</span>
                        <Input
                          type="time"
                          value={day.endTime || '21:00'}
                          onChange={(e) => onUpdateWorkingDay(key, 'endTime', e.target.value)}
                          className="h-7 w-[92px] text-[11px] px-1.5 font-mono"
                        />
                      </div>
                    </div>
                  ) : (
                    <p className="text-[11px] italic text-muted-foreground py-2 text-center">
                      Day Off
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Active Dad-Proof Tap-to-Place Banner */}
      {selectedClientForTap && activeSubMode !== 'shifts' && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border-2 border-emerald-500 bg-emerald-500/15 px-3.5 py-2 text-xs shadow-sm shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white font-bold text-[11px]">
              <MousePointerClick className="h-3.5 w-3.5" />
            </span>
            <div className="min-w-0">
              <span className="font-extrabold text-emerald-950 dark:text-emerald-100">
                Placing: {selectedClientForTap.name}
              </span>
              {getPreferredMemberCode(selectedClientForTap) && (
                <Badge
                  variant="outline"
                  className="ml-1.5 font-mono text-[10px] border-emerald-600/40 text-emerald-800 dark:text-emerald-200"
                >
                  #{getPreferredMemberCode(selectedClientForTap)}
                </Badge>
              )}
              <span className="ml-2 text-emerald-900/90 dark:text-emerald-200/90 font-semibold">
                — click any {calendarViewMode === 'month' ? 'day cell' : 'time slot'} on the calendar →
              </span>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <div className="inline-flex items-center gap-0.5 rounded-lg bg-background/80 p-0.5 border border-emerald-500/40">
              {DURATION_OPTIONS.map((dur) => (
                <button
                  key={dur}
                  type="button"
                  onClick={() => setDefaultDuration(dur)}
                  className={`rounded px-2 py-0.5 text-[11px] font-mono font-bold cursor-pointer ${
                    defaultDuration === dur
                      ? 'bg-emerald-600 text-white'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {dur}m
                </button>
              ))}
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setSelectedClientIdForTap(null)}
              className="h-7 px-2.5 text-xs font-bold border-emerald-600/50 hover:bg-emerald-500/20"
            >
              <X className="h-3.5 w-3.5 mr-1" /> Clear
            </Button>
          </div>
        </div>
      )}

      {/* Full Shift Hours Dedicated View */}
      {activeSubMode === 'shifts' ? (
        <div className="flex-1 overflow-y-auto rounded-2xl border border-border bg-card p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-border">
            <div>
              <h3 className="text-base font-bold flex items-center gap-2">
                <Clock className="h-4 w-4 text-primary" />
                Weekly Shift &amp; Availability Hours
              </h3>
              <p className="text-xs text-muted-foreground">
                Set {coach.name}&apos;s regular Monday–Sunday working hours for floor availability and calendar shift shading.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={copyMondayToWorkingDays}
                className="h-9 text-xs font-semibold gap-1.5"
              >
                <Copy className="h-3.5 w-3.5" /> Copy Monday to Week
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={savingWorkingHours || loadingWorkingHours}
                onClick={() => void onSaveWorkingHours()}
                className="h-9 px-4 text-xs font-bold gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white"
              >
                <Save className="h-3.5 w-3.5" />
                {savingWorkingHours ? 'Saving...' : 'Save Schedule'}
              </Button>
            </div>
          </div>

          {loadingWorkingHours ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="h-7 w-7 animate-spin text-primary" />
            </div>
          ) : (
            <div className="space-y-2.5 max-w-3xl">
              {SHIFT_DAYS.map(({ key, label }) => {
                const day = normalizedWorkingHours[key] || {
                  enabled: false,
                  startTime: '09:00',
                  endTime: '21:00',
                };
                return (
                  <div
                    key={key}
                    className={`flex flex-wrap items-center justify-between gap-3 p-3.5 border rounded-xl bg-muted/20 transition-all ${
                      day.enabled ? 'border-emerald-500/30 bg-emerald-500/[0.03]' : 'opacity-65'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <Switch
                        checked={Boolean(day.enabled)}
                        onCheckedChange={(v) => onUpdateWorkingDay(key, 'enabled', v)}
                      />
                      <span className="text-sm font-bold">{label}</span>
                      {day.enabled && (
                        <Badge
                          variant="outline"
                          className="text-[10px] font-mono border-emerald-500/40 text-emerald-600 dark:text-emerald-400"
                        >
                          {format12HourShort(day.startTime || '09:00')} –{' '}
                          {format12HourShort(day.endTime || '21:00')}
                        </Badge>
                      )}
                    </div>

                    {day.enabled ? (
                      <div className="flex items-center gap-3">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs text-muted-foreground font-medium">From</span>
                          <Input
                            type="time"
                            value={day.startTime || '09:00'}
                            onChange={(e) => onUpdateWorkingDay(key, 'startTime', e.target.value)}
                            className="h-9 w-28 text-xs font-mono"
                          />
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs text-muted-foreground font-medium">To</span>
                          <Input
                            type="time"
                            value={day.endTime || '21:00'}
                            onChange={(e) => onUpdateWorkingDay(key, 'endTime', e.target.value)}
                            className="h-9 w-28 text-xs font-mono"
                          />
                        </div>
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground italic mr-2">
                        Unavailable / Day Off
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* Main Split Layout: Kanban Client Rail (Left) + Week/Month Calendar Grid (Right) */
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-3 overflow-hidden">
          {/* LEFT COLUMN: Kanban-Style Draggable Client Rail */}
          <div className="w-full lg:w-[295px] xl:w-[320px] shrink-0 rounded-2xl border border-border/80 bg-muted/20 flex flex-col max-h-[260px] lg:max-h-none min-h-0 overflow-hidden">
            <div className="p-3 space-y-2.5 border-b border-border/70 bg-card/90 shrink-0">
              {/* Toggle Pills: Coach's Clients (N) | All Members */}
              <div className="grid grid-cols-2 gap-1 rounded-xl bg-muted/70 p-1 border border-border/60">
                <button
                  type="button"
                  onClick={() => setClientScope('assigned')}
                  className={`flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-bold transition-all cursor-pointer truncate ${
                    clientScope === 'assigned'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <Users className="h-3 w-3 shrink-0" />
                  <span className="truncate">Coach&apos;s Clients ({assignedClientsAll.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setClientScope('all')}
                  className={`flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-bold transition-all cursor-pointer truncate ${
                    clientScope === 'all'
                      ? 'bg-primary text-primary-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <span className="truncate">All Members ({allMembersCount})</span>
                </button>
              </div>

              {/* Instant Search Input */}
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  value={clientSearch}
                  onChange={(e) => setClientSearch(e.target.value)}
                  placeholder="Search client name, #ID, phone..."
                  className="h-9 pl-8 pr-8 text-xs rounded-xl bg-background"
                />
                {clientSearch && (
                  <button
                    type="button"
                    onClick={() => setClientSearch('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="flex items-center justify-between text-[10px] text-muted-foreground px-0.5">
                <span className="inline-flex items-center gap-1">
                  <GripVertical className="h-3 w-3 text-emerald-500" />
                  Drag card to slot, or tap to place
                </span>
                <span className="font-mono">{sidebarClientItems.length} shown</span>
              </div>
            </div>

            {/* Draggable Kanban Client Cards */}
            <div className="flex-1 overflow-y-auto p-2.5 space-y-2 min-h-0">
              {visibleRailClients.length === 0 ? (
                <div className="py-8 px-3 text-center space-y-2">
                  <p className="text-xs text-muted-foreground italic">
                    {clientScope === 'assigned' && !clientSearch
                      ? `No members assigned directly to ${coach.name} yet.`
                      : 'No members match your search.'}
                  </p>
                  {clientScope === 'assigned' && allMembersCount > 0 && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setClientScope('all')}
                      className="h-8 text-xs font-semibold"
                    >
                      Browse All Members ({allMembersCount})
                    </Button>
                  )}
                </div>
              ) : (
                <>
                  {visibleRailClients.map((entry) => {
                    const c = entry.client;
                    const code = entry.memberId || getPreferredMemberCode(c);
                    const ptLeft = entry.ptSessionsRemaining;
                    const weekCount =
                      scheduledCountByClientId.get(c.id) ?? entry.scheduledCountInRange ?? 0;
                    const isDragging =
                      draggingPayload?.kind === 'client' && draggingPayload.clientId === c.id;
                    const isSelectedForTap = selectedClientIdForTap === c.id;

                    return (
                      <div
                        key={c.id}
                        draggable
                        onDragStart={(e) => {
                          const target = e.target as HTMLElement | null;
                          if (target?.closest('button, input, select')) {
                            e.preventDefault();
                            return;
                          }
                          const payload: DragPayload = {
                            kind: 'client',
                            clientId: c.id,
                            clientName: c.name || 'Member',
                          };
                          e.dataTransfer.effectAllowed = 'move';
                          const serialized = JSON.stringify(payload);
                          e.dataTransfer.setData('application/json', serialized);
                          e.dataTransfer.setData('text/plain', serialized);
                          setDraggingPayload(payload);
                        }}
                        onDragEnd={resetDragState}
                        onClick={() =>
                          setSelectedClientIdForTap((curr) => (curr === c.id ? null : c.id))
                        }
                        className={`group rounded-xl border p-2.5 transition-all duration-150 select-none cursor-grab active:cursor-grabbing ${
                          isSelectedForTap
                            ? 'border-emerald-500 bg-emerald-500/12 ring-2 ring-emerald-500/70 shadow-md'
                            : 'border-border/80 bg-background/95 hover:border-primary/50 hover:bg-accent/25'
                        } ${isDragging ? 'opacity-50 scale-[0.98] ring-2 ring-primary/50' : ''}`}
                      >
                        <div className="flex items-start gap-2">
                          <GripVertical
                            className="h-3.5 w-3.5 mt-1 shrink-0 text-muted-foreground/50 group-hover:text-foreground/80"
                            aria-hidden="true"
                          />
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/12 text-primary font-extrabold text-[11px] border border-primary/20">
                            {getInitials(c.name)}
                          </div>
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex items-center justify-between gap-1">
                              <p className="text-xs font-bold truncate text-foreground" title={c.name}>
                                {c.name || 'Unnamed Member'}
                              </p>
                              {code && (
                                <Badge
                                  variant="outline"
                                  className="text-[9px] font-mono px-1.5 py-0 shrink-0 border-border/80"
                                >
                                  #{code}
                                </Badge>
                              )}
                            </div>

                            {c.phone && (
                              <p className="text-[10px] font-mono text-muted-foreground truncate">
                                {c.phone}
                              </p>
                            )}

                            <div className="flex flex-wrap items-center gap-1 pt-0.5">
                              {ptLeft > 0 ? (
                                <Badge
                                  variant="outline"
                                  className="text-[9px] px-1.5 py-0 font-bold border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                                >
                                  <Dumbbell className="h-2.5 w-2.5 mr-0.5" />
                                  {entry.ptBadgeLabel || `${ptLeft} PT left`}
                                </Badge>
                              ) : entry.activePackageName ? (
                                <Badge
                                  variant="secondary"
                                  className="text-[9px] px-1.5 py-0 max-w-[130px] truncate"
                                >
                                  {entry.activePackageName}
                                </Badge>
                              ) : (
                                <Badge
                                  variant="outline"
                                  className="text-[9px] px-1.5 py-0 text-muted-foreground"
                                >
                                  {entry.ptBadgeLabel || 'Member'}
                                </Badge>
                              )}

                              {weekCount > 0 && (
                                <Badge
                                  variant="outline"
                                  className="text-[9px] px-1.5 py-0 font-mono font-bold border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-300"
                                >
                                  {weekCount}x {calendarViewMode === 'month' ? 'this mo' : 'this wk'}
                                </Badge>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}

                  {sidebarClientItems.length > railLimit && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setRailLimit((l) => l + 60)}
                      className="w-full h-8 text-xs text-muted-foreground hover:text-foreground"
                    >
                      Show more ({sidebarClientItems.length - railLimit} remaining)
                    </Button>
                  )}
                </>
              )}
            </div>
          </div>

          {/* RIGHT COLUMN: Week Calendar Grid OR Month Calendar Grid */}
          <div className="flex-1 min-w-0 min-h-0 rounded-2xl border border-border/80 bg-card flex flex-col overflow-hidden">
            {calendarViewMode === 'week' ? (
              /* ==================== WEEK GRID VIEW ==================== */
              <div
                ref={weekGridScrollRef}
                className="flex-1 overflow-auto min-h-0 relative"
              >
                <div className="min-w-[820px]">
                  {/* Sticky 7-Day Header */}
                  <div className="sticky top-0 z-20 grid grid-cols-[72px_repeat(7,minmax(106px,1fr))] border-b border-border bg-card/95 backdrop-blur-md">
                    <div className="p-2 border-r border-border/60 flex flex-col items-center justify-center text-[10px] font-mono text-muted-foreground">
                      <Clock className="h-3.5 w-3.5 mb-0.5 text-primary/70" />
                      <span>Hour</span>
                    </div>
                    {weekDays.map((day) => {
                      const daySessions = (sessionsByDate.get(day.dateIso) || []).filter(
                        (s) => s.status !== 'Cancelled'
                      );
                      return (
                        <div
                          key={day.dateIso}
                          className={`px-2 py-2 border-r last:border-r-0 border-border/60 space-y-1 ${
                            day.isToday ? 'bg-primary/[0.07]' : ''
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`text-xs font-extrabold uppercase tracking-wide ${
                                  day.isToday ? 'text-primary' : 'text-muted-foreground'
                                }`}
                              >
                                {day.shortLabel}
                              </span>
                              <span
                                className={`inline-flex h-6 min-w-6 px-1.5 items-center justify-center rounded-full text-xs font-extrabold ${
                                  day.isToday
                                    ? 'bg-primary text-primary-foreground shadow-xs'
                                    : 'text-foreground'
                                }`}
                              >
                                {day.dayNumber}
                              </span>
                            </div>
                            {daySessions.length > 0 && (
                              <Badge
                                variant="outline"
                                className="text-[9px] font-mono px-1.5 py-0 border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                              >
                                {daySessions.length}
                              </Badge>
                            )}
                          </div>
                          <div className="flex items-center justify-between gap-1">
                            <span
                              className={`text-[10px] font-mono truncate ${
                                day.shift.enabled
                                  ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                                  : 'text-muted-foreground/75 italic'
                              }`}
                              title={day.shift.label}
                            >
                              {day.shift.label}
                            </span>
                            {day.isToday && (
                              <span className="text-[9px] font-bold uppercase text-primary">
                                Today
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Time Rows: 06:00 AM -> 10:00 PM */}
                  {timeAxis.map((axis) => {
                    const axisHour = axis.hour;
                    const isNineAm = axis.time === '09:00';
                    return (
                      <div
                        key={axis.time}
                        ref={isNineAm ? nineAmRowRef : undefined}
                        className="grid grid-cols-[72px_repeat(7,minmax(106px,1fr))] border-b last:border-b-0 border-border/50 min-h-[66px]"
                      >
                        {/* Sticky Left Hour Label */}
                        <div className="sticky left-0 z-10 border-r border-border/60 bg-card/95 backdrop-blur-xs px-2 py-2 flex items-start justify-end">
                          <span className="text-[11px] font-mono font-semibold text-muted-foreground">
                            {axis.label}
                          </span>
                        </div>

                        {/* 7 Day Cells for this Hour */}
                        {weekDays.map((day) => {
                          const slotKey = `${day.dateIso}|${axis.time}`;
                          const isDragOver = dragOverSlotKey === slotKey;
                          const isJustDropped = justDroppedSlotKey === slotKey;
                          const inShift = isSlotWithinWorkingHours(
                            normalizedWorkingHours,
                            day.dateIso,
                            axis.time,
                            60
                          );
                          const dayList = sessionsByDate.get(day.dateIso) || [];
                          const slotSessions = dayList.filter((s) => {
                            const h = parseInt(String(s.time || '09:00').slice(0, 2), 10);
                            return h === axisHour;
                          });
                          const hasMultipleInCell =
                            slotSessions.filter((s) => s.status !== 'Cancelled').length > 1;
                          const dropPreviewConflict =
                            isDragOver && draggingPayload
                              ? detectSlotConflict(
                                  dayList,
                                  day.dateIso,
                                  axis.time,
                                  defaultDuration,
                                  draggingPayload.kind === 'session'
                                    ? draggingPayload.sessionId
                                    : undefined
                                ).hasConflict
                              : false;

                          return (
                            <div
                              key={slotKey}
                              onDragOver={(e) => {
                                e.preventDefault();
                                e.dataTransfer.dropEffect = 'move';
                                if (dragOverSlotKey !== slotKey) {
                                  setDragOverSlotKey(slotKey);
                                }
                              }}
                              onDragLeave={(e) => {
                                if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                                  setDragOverSlotKey((curr) => (curr === slotKey ? null : curr));
                                }
                              }}
                              onDrop={(e) => void handleWeekSlotDrop(e, day.dateIso, axis.time)}
                              onClick={() => void handleWeekSlotClick(day.dateIso, axis.time)}
                              style={
                                !inShift
                                  ? {
                                      backgroundImage:
                                        'repeating-linear-gradient(135deg, rgba(148,163,184,0.08) 0px, rgba(148,163,184,0.08) 6px, transparent 6px, transparent 12px)',
                                    }
                                  : undefined
                              }
                              className={`group/cell relative border-r last:border-r-0 border-border/50 p-1 transition-all duration-150 cursor-pointer ${
                                inShift
                                  ? day.isToday
                                    ? 'bg-primary/[0.025] hover:bg-emerald-500/[0.06]'
                                    : 'bg-background/70 hover:bg-emerald-500/[0.05]'
                                  : 'bg-muted/30 hover:bg-muted/50'
                              } ${
                                isDragOver
                                  ? 'ring-2 ring-inset ring-emerald-500 bg-emerald-500/12 z-10'
                                  : ''
                              } ${
                                isJustDropped
                                  ? 'ring-2 ring-inset ring-emerald-400 bg-emerald-500/10'
                                  : ''
                              }`}
                            >
                              {/* Hover Quick Add Hint when cell is empty */}
                              {slotSessions.length === 0 && !isDragOver && (
                                <div className="opacity-0 group-hover/cell:opacity-100 transition-opacity h-full min-h-[54px] flex items-center justify-between px-1.5 text-[10px] text-muted-foreground">
                                  <span className="inline-flex items-center gap-0.5 font-semibold text-emerald-600 dark:text-emerald-400">
                                    <Plus className="h-3 w-3" />
                                    {selectedClientForTap
                                      ? `Place ${formatShortClientName(selectedClientForTap.name)}`
                                      : axis.label}
                                  </span>
                                  {!inShift && (
                                    <span className="rounded bg-muted px-1 py-0.2 text-[9px] font-mono text-muted-foreground">
                                      Off-shift
                                    </span>
                                  )}
                                </div>
                              )}

                              {/* Active Kanban Drop Zone Indicator */}
                              {isDragOver && (
                                <div className="mb-1 rounded-lg border-2 border-dashed border-emerald-500 bg-emerald-500/15 px-1.5 py-1.5 text-center text-[10px] font-extrabold text-emerald-800 dark:text-emerald-200 shadow-xs">
                                  <div>
                                    {draggingPayload?.kind === 'session'
                                      ? `↻ Move to ${axis.label}`
                                      : `+ Drop to schedule at ${axis.label}`}
                                  </div>
                                  <div className="flex items-center justify-center gap-1 mt-0.5">
                                    {!inShift && (
                                      <span className="rounded bg-amber-500/20 px-1 text-[9px] text-amber-700 dark:text-amber-300">
                                        Off-shift
                                      </span>
                                    )}
                                    {dropPreviewConflict && (
                                      <span className="rounded bg-amber-500/25 px-1 text-[9px] text-amber-800 dark:text-amber-200">
                                        Overlap
                                      </span>
                                    )}
                                  </div>
                                </div>
                              )}

                              {/* Booked Draggable Session Cards (side-by-side when overlapping!) */}
                              {slotSessions.length > 0 && (
                                <div
                                  className={
                                    slotSessions.length > 1
                                      ? 'grid grid-cols-2 gap-1'
                                      : 'space-y-1'
                                  }
                                >
                                  {slotSessions.map((sess) => {
                                    const isDraggingSession =
                                      draggingPayload?.kind === 'session' &&
                                      draggingPayload.sessionId === sess.id;
                                    const isSessionJustDropped = justDroppedSessionId === sess.id;
                                    const conflictCheck = detectSlotConflict(
                                      dayList,
                                      day.dateIso,
                                      sess.time,
                                      sess.durationMinutes,
                                      sess.id
                                    );
                                    const isOverlapping =
                                      sess.status !== 'Cancelled' &&
                                      (hasMultipleInCell || conflictCheck.hasConflict);
                                    const sessInShift = isSlotWithinWorkingHours(
                                      normalizedWorkingHours,
                                      day.dateIso,
                                      sess.time,
                                      sess.durationMinutes
                                    );

                                    const cardStyle =
                                      sess.status === 'Attended'
                                        ? 'border-green-600/50 bg-green-500/15 text-green-950 dark:text-green-100'
                                        : sess.status === 'No-Show'
                                        ? 'border-amber-500/50 bg-amber-500/15 text-amber-950 dark:text-amber-100'
                                        : sess.status === 'Cancelled'
                                        ? 'border-border bg-muted/50 text-muted-foreground line-through opacity-70'
                                        : 'border-emerald-500/50 bg-emerald-500/12 text-foreground hover:border-emerald-500';

                                    return (
                                      <div
                                        key={sess.id}
                                        draggable
                                        onDragStart={(e) => {
                                          e.stopPropagation();
                                          const payload: DragPayload = {
                                            kind: 'session',
                                            sessionId: sess.id,
                                            clientName: sess.clientName,
                                            fromDate: sess.date,
                                            fromTime: sess.time,
                                          };
                                          e.dataTransfer.effectAllowed = 'move';
                                          const serialized = JSON.stringify(payload);
                                          e.dataTransfer.setData('application/json', serialized);
                                          e.dataTransfer.setData('text/plain', serialized);
                                          setDraggingPayload(payload);
                                        }}
                                        onDragEnd={resetDragState}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          openSessionEditor(sess);
                                        }}
                                        className={`rounded-lg border px-1.5 py-1 text-[11px] shadow-2xs transition-all cursor-grab active:cursor-grabbing ${cardStyle} ${
                                          isDraggingSession
                                            ? 'opacity-45 scale-[0.97] ring-2 ring-primary'
                                            : ''
                                        } ${
                                          isSessionJustDropped
                                            ? 'ring-2 ring-emerald-400 shadow-md'
                                            : ''
                                        }`}
                                      >
                                        <div className="flex items-start justify-between gap-1">
                                          <div className="flex items-center gap-0.5 min-w-0">
                                            <GripVertical className="h-3 w-3 shrink-0 opacity-50" />
                                            <span
                                              className="font-extrabold truncate"
                                              title={sess.clientName}
                                            >
                                              {sess.clientName}
                                            </span>
                                          </div>
                                          {sess.status === 'Attended' && (
                                            <CheckCircle2 className="h-3 w-3 shrink-0 text-green-600 dark:text-green-400" />
                                          )}
                                        </div>

                                        <div className="flex flex-wrap items-center gap-1 mt-0.5 text-[9px] font-mono opacity-85">
                                          <span>
                                            {format12HourShort(sess.time)} · {sess.durationMinutes}m
                                          </span>
                                          {sess.memberId && <span>#{sess.memberId}</span>}
                                        </div>

                                        {(isOverlapping || !sessInShift || sess.status === 'No-Show') && (
                                          <div className="flex flex-wrap items-center gap-1 mt-1">
                                            {isOverlapping && (
                                              <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/25 border border-amber-500/50 px-1 py-0 text-[8px] font-bold uppercase text-amber-800 dark:text-amber-200">
                                                <AlertTriangle className="h-2.5 w-2.5" />
                                                Overlap
                                              </span>
                                            )}
                                            {!sessInShift && (
                                              <span className="rounded bg-slate-500/20 px-1 py-0 text-[8px] font-semibold text-muted-foreground">
                                                Off-shift
                                              </span>
                                            )}
                                            {sess.status === 'No-Show' && (
                                              <span className="rounded bg-amber-500/25 px-1 py-0 text-[8px] font-bold text-amber-800 dark:text-amber-200">
                                                No-Show
                                              </span>
                                            )}
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              /* ==================== MONTH GRID VIEW ==================== */
              <div className="flex-1 overflow-auto min-h-0 flex flex-col">
                <div className="min-w-[720px] flex-1 flex flex-col">
                  {/* Weekday Headers */}
                  <div className="grid grid-cols-7 border-b border-border bg-muted/40 sticky top-0 z-10">
                    {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((wd) => (
                      <div
                        key={wd}
                        className="px-2.5 py-2 text-xs font-extrabold uppercase tracking-wider text-muted-foreground border-r last:border-r-0 border-border/60"
                      >
                        {wd}
                      </div>
                    ))}
                  </div>

                  {/* 5-6 Weeks Month Cells */}
                  <div className="grid grid-cols-7 flex-1 auto-rows-fr">
                    {monthGrid.map((cell) => {
                      const slotKey = `month|${cell.dateIso}`;
                      const isDragOver = dragOverSlotKey === slotKey;
                      const isJustDropped = justDroppedSlotKey === slotKey;
                      const activeDaySessions = cell.sessions.filter(
                        (s) => s.status !== 'Cancelled'
                      );
                      const visiblePills = cell.sessions.slice(0, 3);
                      const hiddenCount = Math.max(0, cell.sessions.length - visiblePills.length);

                      return (
                        <div
                          key={cell.dateIso}
                          onDragOver={(e) => {
                            e.preventDefault();
                            e.dataTransfer.dropEffect = 'move';
                            if (dragOverSlotKey !== slotKey) {
                              setDragOverSlotKey(slotKey);
                            }
                          }}
                          onDragLeave={(e) => {
                            if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                              setDragOverSlotKey((curr) => (curr === slotKey ? null : curr));
                            }
                          }}
                          onDrop={(e) => void handleMonthDayDrop(e, cell.dateIso)}
                          onClick={() => handleMonthDayClick(cell.dateIso)}
                          className={`group/mcell min-h-[112px] border-r border-b border-border/60 p-1.5 flex flex-col justify-between transition-all cursor-pointer ${
                            !cell.inCurrentMonth
                              ? 'bg-muted/35 opacity-65'
                              : cell.isToday
                              ? 'bg-primary/[0.06]'
                              : cell.isWorkingDay
                              ? 'bg-background/85 hover:bg-emerald-500/[0.05]'
                              : 'bg-muted/20 hover:bg-muted/40'
                          } ${
                            isDragOver
                              ? 'ring-2 ring-inset ring-emerald-500 bg-emerald-500/12 scale-[1.005] z-10'
                              : ''
                          } ${
                            isJustDropped
                              ? 'ring-2 ring-inset ring-emerald-400 bg-emerald-500/10'
                              : ''
                          }`}
                        >
                          <div className="space-y-1">
                            {/* Cell Top Bar: Day Number + Shift Dot + Session Count / +Add */}
                            <div className="flex items-center justify-between gap-1">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={`inline-flex h-6 min-w-6 px-1.5 items-center justify-center rounded-full text-xs font-extrabold ${
                                    cell.isToday
                                      ? 'bg-primary text-primary-foreground shadow-xs'
                                      : 'text-foreground'
                                  }`}
                                >
                                  {cell.dayNumber}
                                </span>
                                <span
                                  className={`h-2 w-2 rounded-full ${
                                    cell.isWorkingDay
                                      ? 'bg-emerald-500'
                                      : 'bg-muted-foreground/35'
                                  }`}
                                  title={
                                    cell.isWorkingDay
                                      ? `Shift: ${cell.shiftLabel}`
                                      : 'Day Off / Off-shift'
                                  }
                                />
                              </div>

                              <div className="flex items-center gap-1">
                                {activeDaySessions.length > 0 && (
                                  <Badge
                                    variant="outline"
                                    className="text-[9px] font-mono px-1.5 py-0 border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                                  >
                                    {activeDaySessions.length}
                                  </Badge>
                                )}
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleMonthDayClick(cell.dateIso);
                                  }}
                                  className="opacity-0 group-hover/mcell:opacity-100 focus:opacity-100 inline-flex items-center rounded px-1 py-0.5 text-[10px] font-bold text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/15 transition-opacity cursor-pointer"
                                  title="Schedule client on this day"
                                >
                                  + Add
                                </button>
                              </div>
                            </div>

                            {/* Drop Zone Indicator */}
                            {isDragOver && (
                              <div className="rounded-md border border-dashed border-emerald-500 bg-emerald-500/15 px-1.5 py-1 text-center text-[10px] font-extrabold text-emerald-800 dark:text-emerald-200">
                                {draggingPayload?.kind === 'session'
                                  ? `↻ Move session here`
                                  : `+ Drop to pick time`}
                              </div>
                            )}

                            {/* Draggable Compact Session Pills */}
                            <div className="space-y-1">
                              {visiblePills.map((sess) => {
                                const isDraggingPill =
                                  draggingPayload?.kind === 'session' &&
                                  draggingPayload.sessionId === sess.id;
                                const pillClass =
                                  sess.status === 'Attended'
                                    ? 'border-green-600/40 bg-green-500/15 text-green-900 dark:text-green-200'
                                    : sess.status === 'No-Show'
                                    ? 'border-amber-500/40 bg-amber-500/15 text-amber-900 dark:text-amber-200'
                                    : sess.status === 'Cancelled'
                                    ? 'border-border bg-muted/40 text-muted-foreground line-through opacity-65'
                                    : 'border-emerald-500/40 bg-emerald-500/12 text-foreground hover:border-emerald-500';

                                return (
                                  <div
                                    key={sess.id}
                                    draggable
                                    onDragStart={(e) => {
                                      e.stopPropagation();
                                      const payload: DragPayload = {
                                        kind: 'session',
                                        sessionId: sess.id,
                                        clientName: sess.clientName,
                                        fromDate: sess.date,
                                        fromTime: sess.time,
                                      };
                                      e.dataTransfer.effectAllowed = 'move';
                                      const serialized = JSON.stringify(payload);
                                      e.dataTransfer.setData('application/json', serialized);
                                      e.dataTransfer.setData('text/plain', serialized);
                                      setDraggingPayload(payload);
                                    }}
                                    onDragEnd={resetDragState}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      openSessionEditor(sess);
                                    }}
                                    className={`flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold truncate cursor-grab active:cursor-grabbing transition-all ${pillClass} ${
                                      isDraggingPill ? 'opacity-45 scale-[0.97]' : ''
                                    }`}
                                    title={`${format12HourShort(sess.time)} • ${sess.clientName} (${sess.status})`}
                                  >
                                    <span className="font-mono font-bold shrink-0">
                                      {formatCompactPillTime(sess.time)}
                                    </span>
                                    <span className="opacity-60">•</span>
                                    <span className="truncate">
                                      {formatShortClientName(sess.clientName)}
                                    </span>
                                  </div>
                                );
                              })}

                              {hiddenCount > 0 && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setMonthDayAgendaDate(cell.dateIso);
                                  }}
                                  className="w-full text-left rounded px-1.5 py-0.5 text-[10px] font-bold text-primary hover:bg-primary/10 transition-colors cursor-pointer"
                                >
                                  +{hiddenCount} more session{hiddenCount > 1 ? 's' : ''}
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== MODAL 1: MONTH VIEW 1-CLICK PICK TIME SLOT ==================== */}
      <Dialog
        open={Boolean(monthTimePicker)}
        onOpenChange={(open) => {
          if (!open) setMonthTimePicker(null);
        }}
      >
        <DialogContent className="w-[95vw] sm:max-w-xl rounded-2xl p-5 space-y-4">
          <DialogHeader>
            <DialogTitle className="text-lg font-extrabold flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-emerald-500" />
              <span>
                Pick Time Slot on{' '}
                {monthTimePicker ? formatReadableDate(monthTimePicker.dateIso) : ''}
              </span>
            </DialogTitle>
            <DialogDescription>
              Scheduling{' '}
              <strong className="text-foreground">{monthTimePicker?.client.name}</strong> with Coach{' '}
              <strong className="text-foreground">{coach.name}</strong>. Next free working hour is
              pre-selected!
            </DialogDescription>
          </DialogHeader>

          {monthTimePicker && (
            <div className="space-y-4">
              {/* Duration Selector */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  Session Duration
                </Label>
                <div className="inline-flex items-center gap-1 rounded-xl bg-muted/60 p-1 border border-border">
                  {DURATION_OPTIONS.map((dur) => (
                    <button
                      key={dur}
                      type="button"
                      onClick={() =>
                        setMonthTimePicker((prev) =>
                          prev ? { ...prev, durationMinutes: dur } : null
                        )
                      }
                      className={`rounded-lg px-3 py-1 text-xs font-mono font-bold transition-colors cursor-pointer ${
                        monthTimePicker.durationMinutes === dur
                          ? 'bg-primary text-primary-foreground'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {dur}m
                    </button>
                  ))}
                </div>
              </div>

              {/* Large Clickable Hour Pills */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    Click an Hour Pill
                  </Label>
                  <button
                    type="button"
                    onClick={() =>
                      setMonthTimePicker((prev) =>
                        prev ? { ...prev, showOffShiftHours: !prev.showOffShiftHours } : null
                      )
                    }
                    className="text-xs font-semibold text-primary hover:underline cursor-pointer"
                  >
                    {monthTimePicker.showOffShiftHours
                      ? 'Show shift hours only'
                      : 'Show all hours (6 AM – 10 PM)'}
                  </button>
                </div>

                {(() => {
                  const daySessions = sessionsByDate.get(monthTimePicker.dateIso) || [];
                  const candidateHours = timeAxis.filter((ax) => {
                    if (monthTimePicker.showOffShiftHours) return true;
                    return isSlotWithinWorkingHours(
                      normalizedWorkingHours,
                      monthTimePicker.dateIso,
                      ax.time,
                      monthTimePicker.durationMinutes
                    );
                  });
                  const effectiveHours =
                    candidateHours.length > 0 ? candidateHours : timeAxis;

                  return (
                    <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 max-h-[240px] overflow-y-auto p-0.5">
                      {effectiveHours.map((ax) => {
                        const isSelected = monthTimePicker.selectedTime === ax.time;
                        const conflict = detectSlotConflict(
                          daySessions,
                          monthTimePicker.dateIso,
                          ax.time,
                          monthTimePicker.durationMinutes
                        );
                        const inShift = isSlotWithinWorkingHours(
                          normalizedWorkingHours,
                          monthTimePicker.dateIso,
                          ax.time,
                          monthTimePicker.durationMinutes
                        );

                        return (
                          <button
                            key={ax.time}
                            type="button"
                            onClick={() =>
                              setMonthTimePicker((prev) =>
                                prev ? { ...prev, selectedTime: ax.time } : null
                              )
                            }
                            onDoubleClick={() => void handleConfirmMonthTimePicker(ax.time)}
                            className={`min-h-[46px] rounded-xl border px-2.5 py-2 text-center transition-all cursor-pointer flex flex-col items-center justify-center ${
                              isSelected
                                ? 'border-emerald-500 bg-emerald-600 text-white ring-2 ring-emerald-500/50 shadow-sm'
                                : conflict.hasConflict
                                ? 'border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200 hover:border-amber-500'
                                : inShift
                                ? 'border-border bg-background hover:border-emerald-500/60 hover:bg-emerald-500/10'
                                : 'border-dashed border-border/70 bg-muted/30 text-muted-foreground hover:text-foreground'
                            }`}
                          >
                            <span className="text-xs font-mono font-extrabold">{ax.label}</span>
                            {conflict.hasConflict ? (
                              <span
                                className={`text-[9px] font-bold ${
                                  isSelected ? 'text-amber-100' : 'text-amber-600 dark:text-amber-400'
                                }`}
                              >
                                Busy ({conflict.conflictingSessions.length})
                              </span>
                            ) : !inShift ? (
                              <span
                                className={`text-[9px] ${
                                  isSelected ? 'text-emerald-100' : 'text-muted-foreground'
                                }`}
                              >
                                Off-shift
                              </span>
                            ) : (
                              <span
                                className={`text-[9px] font-semibold ${
                                  isSelected
                                    ? 'text-emerald-100'
                                    : 'text-emerald-600 dark:text-emerald-400'
                                }`}
                              >
                                Free
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  );
                })()}
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold text-muted-foreground">
                  Notes (Optional)
                </Label>
                <Input
                  value={monthTimePicker.notes}
                  onChange={(e) =>
                    setMonthTimePicker((prev) =>
                      prev ? { ...prev, notes: e.target.value } : null
                    )
                  }
                  placeholder="e.g. Upper body PT / Assessment"
                  className="h-10 text-xs rounded-xl"
                />
              </div>
            </div>
          )}

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              className="h-11 rounded-xl font-semibold"
              onClick={() => setMonthTimePicker(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => void handleConfirmMonthTimePicker()}
              className="h-11 px-6 rounded-xl font-extrabold bg-emerald-600 hover:bg-emerald-500 text-white gap-1.5"
            >
              <Check className="h-4 w-4" />
              Confirm Slot ({monthTimePicker ? format12HourShort(monthTimePicker.selectedTime) : ''})
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ==================== MODAL 2: EMPTY SLOT QUICK CLIENT PICKER ==================== */}
      <Dialog
        open={Boolean(emptySlotPicker)}
        onOpenChange={(open) => {
          if (!open) setEmptySlotPicker(null);
        }}
      >
        <DialogContent className="w-[95vw] sm:max-w-lg rounded-2xl p-5 space-y-4">
          <DialogHeader>
            <DialogTitle className="text-lg font-extrabold flex items-center gap-2">
              <CalendarIcon className="h-5 w-5 text-emerald-500" />
              <span>
                Schedule Session —{' '}
                {emptySlotPicker
                  ? `${formatReadableDate(emptySlotPicker.dateIso)} at ${format12HourShort(
                      emptySlotPicker.timeHHmm
                    )}`
                  : ''}
              </span>
            </DialogTitle>
            <DialogDescription>
              Tap any member below to place them directly into this slot for Coach {coach.name}.
            </DialogDescription>
          </DialogHeader>

          {emptySlotPicker && (
            <div className="space-y-3">
              {/* Time & Duration Quick Adjust */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/70 bg-muted/30 p-2.5">
                <div className="flex items-center gap-2">
                  <Label className="text-xs font-semibold">Time:</Label>
                  <Input
                    type="time"
                    value={emptySlotPicker.timeHHmm}
                    onChange={(e) =>
                      setEmptySlotPicker((prev) =>
                        prev ? { ...prev, timeHHmm: e.target.value || '09:00' } : null
                      )
                    }
                    className="h-8 w-28 text-xs font-mono"
                  />
                </div>
                <div className="inline-flex items-center gap-1 rounded-lg bg-background p-0.5 border border-border">
                  {DURATION_OPTIONS.map((dur) => (
                    <button
                      key={dur}
                      type="button"
                      onClick={() => setSlotPickerDuration(dur)}
                      className={`rounded px-2 py-1 text-xs font-mono font-bold cursor-pointer ${
                        slotPickerDuration === dur
                          ? 'bg-emerald-600 text-white'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {dur}m
                    </button>
                  ))}
                </div>
              </div>

              {/* Scope Toggle + Search */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSlotPickerScope('assigned')}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-bold border transition-colors cursor-pointer ${
                    slotPickerScope === 'assigned'
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'border-border text-muted-foreground hover:text-foreground'
                  }`}
                >
                  Coach&apos;s Clients ({assignedClientsAll.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSlotPickerScope('all')}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-bold border transition-colors cursor-pointer ${
                    slotPickerScope === 'all'
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'border-border text-muted-foreground hover:text-foreground'
                  }`}
                >
                  All Members ({allMembersCount})
                </button>
              </div>

              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  autoFocus
                  value={slotPickerSearch}
                  onChange={(e) => setSlotPickerSearch(e.target.value)}
                  placeholder="Search member name, #ID, or phone..."
                  className="h-10 pl-9 text-xs rounded-xl"
                />
              </div>

              <div className="max-h-[240px] overflow-y-auto rounded-xl border border-border divide-y divide-border/60">
                {slotPickerClients.length === 0 ? (
                  <div className="py-8 text-center text-xs text-muted-foreground space-y-2">
                    <p>No matching members found.</p>
                    {slotPickerScope === 'assigned' && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setSlotPickerScope('all')}
                        className="h-8 text-xs"
                      >
                        Search All Members
                      </Button>
                    )}
                  </div>
                ) : (
                  slotPickerClients.map((entry) => {
                    const c = entry.client;
                    const code = entry.memberId || getPreferredMemberCode(c);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={async () => {
                          const target = emptySlotPicker;
                          setEmptySlotPicker(null);
                          await placeClientInSlot({
                            client: c,
                            dateIso: target.dateIso,
                            timeHHmm: target.timeHHmm,
                            durationMinutes: slotPickerDuration,
                            notes: slotPickerNotes.trim() || undefined,
                          });
                          triggerDropFeedback(`${target.dateIso}|${target.timeHHmm}`);
                        }}
                        className="w-full min-h-[48px] px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-emerald-500/10 transition-colors cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-bold truncate">{c.name}</span>
                            {code && (
                              <Badge variant="outline" className="text-[9px] font-mono px-1.5 py-0">
                                #{code}
                              </Badge>
                            )}
                          </div>
                          {c.phone && (
                            <p className="text-[10px] font-mono text-muted-foreground">{c.phone}</p>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {entry.ptSessionsRemaining > 0 && (
                            <Badge
                              variant="outline"
                              className="text-[9px] border-emerald-500/40 text-emerald-600 dark:text-emerald-400"
                            >
                              {entry.ptSessionsRemaining} PT
                            </Badge>
                          )}
                          <span className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white">
                            Schedule
                          </span>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* ==================== MODAL 3: BOOKED SESSION QUICK-ACTION EDITOR ==================== */}
      <Dialog
        open={Boolean(activeSessionModal)}
        onOpenChange={(open) => {
          if (!open) setActiveSessionModal(null);
        }}
      >
        <DialogContent className="w-[95vw] sm:max-w-md rounded-2xl p-5 space-y-4">
          <DialogHeader>
            <DialogTitle className="text-lg font-extrabold flex items-center justify-between gap-2 pr-6">
              <span className="truncate">{activeSessionModal?.clientName}</span>
              {activeSessionModal?.memberId && (
                <Badge variant="outline" className="font-mono text-xs shrink-0">
                  #{activeSessionModal.memberId}
                </Badge>
              )}
            </DialogTitle>
            <DialogDescription className="flex flex-wrap items-center gap-2 text-xs">
              <span>
                {activeSessionModal ? formatReadableDate(activeSessionModal.date) : ''}
              </span>
              {activeSessionModal?.clientPhone && (
                <span className="inline-flex items-center gap-1 font-mono">
                  · <Phone className="h-3 w-3" /> {activeSessionModal.clientPhone}
                </span>
              )}
            </DialogDescription>
          </DialogHeader>

          {activeSessionModal && (
            <div className="space-y-4">
              {/* Date, Time & Duration */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs font-bold">Date</Label>
                  <Input
                    type="date"
                    value={editDate}
                    onChange={(e) => setEditDate(e.target.value)}
                    className="h-10 font-mono text-xs rounded-xl"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs font-bold">Start Time</Label>
                  <Input
                    type="time"
                    value={editTime}
                    onChange={(e) => setEditTime(e.target.value)}
                    className="h-10 font-mono text-sm rounded-xl"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Duration</Label>
                <div className="grid grid-cols-4 gap-1 rounded-xl bg-muted/60 p-1 border border-border h-10">
                  {DURATION_OPTIONS.map((dur) => (
                    <button
                      key={dur}
                      type="button"
                      onClick={() => setEditDuration(dur)}
                      className={`rounded-lg text-xs font-mono font-bold transition-colors cursor-pointer ${
                        editDuration === dur
                          ? 'bg-primary text-primary-foreground'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {dur}m
                    </button>
                  ))}
                </div>
              </div>

              {/* Status Selector */}
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Session Status</Label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {SESSION_STATUS_OPTIONS.map((opt) => {
                    const active = editStatus === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setEditStatus(opt.value)}
                        className={`h-9 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                          active
                            ? `${opt.pillClass} ring-2 ring-primary/40`
                            : 'border-border bg-background text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Notes */}
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Session Notes</Label>
                <Input
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  placeholder="Optional focus, workout notes, or equipment..."
                  className="h-10 text-xs rounded-xl"
                />
              </div>
            </div>
          )}

          <DialogFooter className="flex flex-col-reverse sm:flex-row sm:justify-between gap-2 pt-2 border-t border-border/60">
            <Button
              type="button"
              variant="outline"
              disabled={isMutatingSession}
              onClick={() => void handleRemoveSession()}
              className="h-10 rounded-xl text-destructive border-destructive/40 hover:bg-destructive/10 font-bold gap-1.5"
            >
              <Trash2 className="h-4 w-4" />
              Remove Slot
            </Button>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                className="h-10 rounded-xl font-semibold"
                onClick={() => setActiveSessionModal(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                disabled={isMutatingSession}
                onClick={() => void handleSaveSessionEdit()}
                className="h-10 px-5 rounded-xl font-bold bg-emerald-600 hover:bg-emerald-500 text-white gap-1.5"
              >
                <Save className="h-4 w-4" />
                {isMutatingSession ? 'Saving...' : 'Save Changes'}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ==================== MODAL 4: MONTH DAY FULL AGENDA (+N MORE) ==================== */}
      <Dialog
        open={Boolean(monthDayAgendaDate)}
        onOpenChange={(open) => {
          if (!open) setMonthDayAgendaDate(null);
        }}
      >
        <DialogContent className="w-[95vw] sm:max-w-md rounded-2xl p-5 space-y-4">
          <DialogHeader>
            <DialogTitle className="text-base font-extrabold">
              {monthDayAgendaDate ? formatReadableDate(monthDayAgendaDate) : ''} — All Sessions
            </DialogTitle>
            <DialogDescription>
              Click any session to edit status/time, or add another client on this day.
            </DialogDescription>
          </DialogHeader>

          {monthDayAgendaDate && (
            <div className="space-y-2 max-h-[300px] overflow-y-auto">
              {(sessionsByDate.get(monthDayAgendaDate) || []).map((sess) => (
                <button
                  key={sess.id}
                  type="button"
                  onClick={() => {
                    setMonthDayAgendaDate(null);
                    openSessionEditor(sess);
                  }}
                  className="w-full rounded-xl border border-border p-3 flex items-center justify-between gap-2 text-left hover:bg-accent/40 transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold truncate">{sess.clientName}</p>
                    <p className="text-[11px] font-mono text-muted-foreground">
                      {format12HourShort(sess.time)} · {sess.durationMinutes}m
                      {sess.memberId ? ` · #${sess.memberId}` : ''}
                    </p>
                  </div>
                  <Badge variant="outline" className="text-[10px] shrink-0">
                    {sess.status}
                  </Badge>
                </button>
              ))}
            </div>
          )}

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setMonthDayAgendaDate(null)}
              className="h-10 rounded-xl"
            >
              Close
            </Button>
            {monthDayAgendaDate && (
              <Button
                type="button"
                onClick={() => {
                  const d = monthDayAgendaDate;
                  setMonthDayAgendaDate(null);
                  handleMonthDayClick(d);
                }}
                className="h-10 rounded-xl font-bold bg-emerald-600 hover:bg-emerald-500 text-white gap-1.5"
              >
                <Plus className="h-4 w-4" /> Add Session on This Day
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default CoachScheduleCalendarBoard;
