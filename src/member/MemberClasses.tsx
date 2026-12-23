import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Client } from '../types';
import { auth, db } from '../firebase';
import { collection, query, where, onSnapshot, getDocs, doc, writeBatch } from 'firebase/firestore';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Calendar, Clock, MapPin, Users as UsersIcon, CheckCircle2, AlertTriangle, Sparkles, ShoppingBag, Star } from 'lucide-react';
import { format, addDays, parseISO, isToday, isSameDay, startOfDay } from 'date-fns';
import { toast } from 'sonner';
import { triggerHaptic } from '../utils/haptics';
import { AnimatePresence, motion } from 'motion/react';

import { ClassSchedule } from '../types/class';
import { ClassBookingDialog } from './components/ClassBookingDialog';
import { SessionRatingDialog, ClassRatingTarget } from './components/SessionRatingDialog';
import { isSessionTierAllowed, isSessionBranchAllowed, getMemberCategory, normalizeBranchName } from '../utils/memberCategories';
import { getTenantId } from '../firebase';
import { useSettings } from '../contexts/SettingsContext';
import { useLanguage } from '../contexts/LanguageContext';
import StrikeWeeklyScheduleView from '../components/StrikeWeeklyScheduleView';
import { isBookingCutoffExceeded, getBookingCutoffMinutes, formatCutoffBadgeText } from '../utils/bookingCutoff';
import CalendarSyncButton from '../components/CalendarSyncButton';
import { canClientBookSgfClass, getClientSgfEnrollments, isSgfClassSchedule, isSgfOnlyClient } from '../utils/sgfScope';
import { isTenantInzan } from '../utils/inzanOrg';
import { safeFormatDate } from '../utils/dateUtils';

export default function MemberClasses({ client, onSwitchToStore }: { client: Client | null; onSwitchToStore?: (packageId?: string) => void }) {
  const { branding, bookingWindow, branches } = useSettings();
  const { language } = useLanguage();
  const isAr = language === 'ar';
  const [classes, setClasses] = useState<ClassSchedule[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionClassId, setActionClassId] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<Date>(startOfDay(new Date()));
  const [selectedBookingClass, setSelectedBookingClass] = useState<ClassSchedule | null>(null);
  const [isBookingDialogOpen, setIsBookingDialogOpen] = useState(false);
  const [ratingClassTarget, setRatingClassTarget] = useState<ClassRatingTarget | null>(null);
  const [ratedClassIds, setRatedClassIds] = useState<Record<string, number>>({});
  const [viewMode, setViewMode] = useState<'calendar' | 'timetable'>('calendar');
  const dateScrollRef = useRef<HTMLDivElement>(null);

  const isStrike = useMemo(() => {
    const tenantId = getTenantId();
    return tenantId.toLowerCase().includes('strike') || (branding?.companyName || '').toLowerCase().includes('strike');
  }, [branding?.companyName]);

  const isInzan = useMemo(() => {
    if (isStrike) return false;
    const tenantId = getTenantId();
    return isTenantInzan(branding?.companyName) || tenantId.toLowerCase().includes('inzan');
  }, [isStrike, branding?.companyName]);

  const availableBranches = useMemo(() => {
    const allLabel = isAr ? 'كل الفروع' : 'All Branches';
    if (branches && branches.length > 0) {
      return [
        { id: 'all', label: allLabel },
        ...branches.map((b: any) => {
          const name = typeof b === 'string' ? b : String(b?.name || b?.id || '');
          return {
            id: normalizeBranchName(name),
            label: name
          };
        })
      ];
    }
    if (isStrike) {
      return [
        { id: 'all', label: allLabel },
        { id: 'maxim', label: isAr ? 'ماكسيم' : 'Maxim' },
        { id: 'mivida', label: isAr ? 'ميفيدا' : 'Mivida' },
        { id: 'impact', label: isAr ? 'إمباكت' : 'Impact' },
      ];
    }
    return [{ id: 'all', label: allLabel }];
  }, [branches, isStrike, isAr]);

  // Generate date range: 7 days before and 14 days after today
  const dateRange = Array.from({ length: 21 }, (_, i) => addDays(new Date(), i - 7));

  useEffect(() => {
    let unsub: (() => void) | undefined;

    const init = async () => {
      // Cost Optimization: Query strictly within the active 21-day window instead of full historical collection
      const minDateStr = format(addDays(new Date(), -7), 'yyyy-MM-dd');
      const maxDateStr = format(addDays(new Date(), 14), 'yyyy-MM-dd');

      const q = query(
        collection(db, 'classSchedules'),
        where('date', '>=', minDateStr),
        where('date', '<=', maxDateStr)
      );

      unsub = onSnapshot(q, (snapshot) => {
        const list = snapshot.docs.map(doc => ({
          id: doc.id,
          ...doc.data()
        } as ClassSchedule));
        list.sort((a, b) => (a.startTime || '').localeCompare(b.startTime || ''));
        setClasses(list);
        setLoading(false);
      }, (err) => {
        console.error("Error loading classes:", err);
        setLoading(false);
      });
    };

    init().catch(err => {
      console.error("Failed to initialize MemberClasses:", err);
      setLoading(false);
    });

    return () => {
      if (unsub) unsub();
    };
  }, []);

  // Scroll to today on mount
  useEffect(() => {
    const el = dateScrollRef.current;
    if (el) {
      const todayBtn = el.querySelector('[data-today="true"]');
      if (todayBtn) {
        todayBtn.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
      }
    }
  }, []);

  const handleOpenBookingDialog = (gymClass: ClassSchedule) => {
    const cutoffMinutes = getBookingCutoffMinutes(gymClass, bookingWindow);
    if (isBookingCutoffExceeded(gymClass, cutoffMinutes)) {
      return;
    }
    setSelectedBookingClass(gymClass);
    setIsBookingDialogOpen(true);
  };

  const handleLeaveBooking = async (gymClass: ClassSchedule) => {
    if (!client || !client.id) return;
    setActionClassId(gymClass.id);

    try {
      const token = await auth.currentUser?.getIdToken();
      const tenantId = getTenantId();
      const res = await fetch('/api/classes/book', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-tenant-id': tenantId,
          ...(token ? { 'Authorization': `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          classId: gymClass.id,
          action: 'leave',
          clientId: client.id,
          tenantId,
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        triggerHaptic('error');
        toast.error(data.error || "Failed to cancel booking. Please try again.");
        return;
      }
    } catch (err) {
      console.error("Failed to leave class:", err);
      alert("Failed to cancel booking. Please try again.");
    } finally {
      setActionClassId(null);
    }
  };

  const handleSelectTimetableSlot = (slot: any, branchName: string) => {
    // Check branch access (Adults multi-branch, Youth home facility only)
    const isBranchAllowed = isSessionBranchAllowed(
      branchName,
      client?.branch || client?.homeBranch,
      Boolean(client?.has_multi_branch_access),
      memberCategory
    );

    if (!isBranchAllowed) {
      triggerHaptic('error');
      toast.error(`Youth memberships (${memberCategory}) are restricted to their registered facility (${client?.branch || client?.homeBranch || 'Maxim Compound'}).`);
      return;
    }

    const today = startOfDay(new Date());
    // Find the next upcoming occurrence of this class slot
    const matchingUpcoming = classes.filter(c => {
      try {
        const dateStr = getClassDateStr(c);
        if (!dateStr) return false;
        const classDate = parseISO(dateStr);
        if (classDate < today) return false;
        if (classDate.getDay() !== slot.dayOfWeek) return false;

        const branchMatches = isSessionBranchAllowed(c.branch, branchName, Boolean(client?.has_multi_branch_access), memberCategory);
        if (!branchMatches) return false;

        const sTime = c.startTime || '';
        const matchesTime = sTime.includes(`T${slot.startTime}`) || (c as any).time?.includes(slot.timeDisplay);
        if (!matchesTime) return false;
        return slot.tier ? isSessionTierAllowed(c as any, slot.tier) : true;
      } catch {
        return false;
      }
    });

    matchingUpcoming.sort((a, b) => (a.startTime || '').localeCompare(b.startTime || ''));

    if (matchingUpcoming.length > 0 && matchingUpcoming[0]) {
      handleOpenBookingDialog(matchingUpcoming[0]);
    } else {
      // Jump calendar to the next occurrence of this day of week
      const curDay = new Date().getDay();
      const daysUntil = (slot.dayOfWeek - curDay + 7) % 7;
      const targetDate = addDays(new Date(), daysUntil === 0 ? 0 : daysUntil);
      setSelectedDate(startOfDay(targetDate));
      setViewMode('calendar');
    }
  };

  const getClassDateStr = (c: ClassSchedule): string => {
    if ((c as any).date) return (c as any).date;
    if (c.startTime && c.startTime.length >= 10) return c.startTime.substring(0, 10);
    return '';
  };

  const getClassTimeDisplay = (c: ClassSchedule): string => {
    if ((c as any).time) return (c as any).time;
    if (c.startTime && c.endTime) {
      try {
        const s = new Date(c.startTime);
        const e = new Date(c.endTime);
        if (!isNaN(s.getTime()) && !isNaN(e.getTime())) {
          return `${s.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} - ${e.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
        }
      } catch { /* fallback */ }
      return `${c.startTime} - ${c.endTime}`;
    }
    return '10:00 - 11:15';
  };

  const [branchFilter, setBranchFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | 'mine' | 'booked' | 'Kids' | 'Juniors' | 'Adults'>('mine');

  const memberCategory = useMemo(() => getMemberCategory(client), [client]);

  const isClassBookedByClient = (c: ClassSchedule): boolean => {
    if (!client) return false;
    return (
      (c.attendees || []).includes(client.id) ||
      Boolean(client.memberId && (c.attendees || []).includes(client.memberId)) ||
      Boolean(client.portalUserId && (c.attendees || []).includes(client.portalUserId))
    );
  };

  const bookedClassesCount = useMemo(() => {
    return classes.filter(isClassBookedByClient).length;
  }, [classes, client]);

  const getClassEventDateTimes = (c: ClassSchedule) => {
    const dateStr = getClassDateStr(c) || format(new Date(), 'yyyy-MM-dd');
    let start = c.startTime;
    let end = c.endTime;

    if (!start || !start.includes('T')) {
      const timePart = start ? (start.length === 5 ? `${start}:00` : start) : '10:00:00';
      start = `${dateStr}T${timePart}`;
    }
    if (!end || !end.includes('T')) {
      const timePart = end ? (end.length === 5 ? `${end}:00` : end) : '11:15:00';
      end = `${dateStr}T${timePart}`;
    }
    return { start, end };
  };

  const sgfOnlyClient = useMemo(() => (isInzan ? isSgfOnlyClient(client) : false), [isInzan, client]);
  const sgfEnrollments = useMemo(() => (isInzan && sgfOnlyClient ? getClientSgfEnrollments(client) : []), [isInzan, sgfOnlyClient, client]);

  // Filter classes for selected date, client tier/category, and branch
  const filteredClasses = useMemo(() => {
    const scopedPool = sgfOnlyClient ? classes.filter((c) => isSgfClassSchedule(c)) : classes;
    if (categoryFilter === 'booked') {
      const booked = scopedPool.filter(c => isClassBookedByClient(c));
      booked.sort((a, b) => {
        const da = getClassDateStr(a) || '';
        const db = getClassDateStr(b) || '';
        if (da !== db) return da.localeCompare(db);
        return (a.startTime || '').localeCompare(b.startTime || '');
      });
      return booked;
    }

    return scopedPool.filter(c => {
      try {
        const dateStr = getClassDateStr(c);
        if (!dateStr) return false;
        const isDateMatch = isSameDay(parseISO(dateStr), selectedDate);
        if (!isDateMatch) return false;

        // Branch filter
        if (branchFilter !== 'all') {
          const bNorm = normalizeBranchName(c.branch);
          if (bNorm !== branchFilter) return false;
        }

        // Category filter
        if (categoryFilter === 'mine') {
          const isTierMatch = isSessionTierAllowed(
            c as any,
            memberCategory
          );
          if (!isTierMatch) return false;

          // RBAC Branch Gating: Youth restricted to home facility, Adults unrestricted
          const isBranchAllowed = isSessionBranchAllowed(
            c.branch,
            client?.branch || client?.homeBranch,
            Boolean(client?.has_multi_branch_access),
            memberCategory
          );
          if (!isBranchAllowed) return false;
        } else if (categoryFilter === 'Adults') {
          const t = ((c as any).tier || '').toLowerCase();
          const n = (c.name || '').toLowerCase();
          const cat = ((c as any).category || '').toLowerCase();
          return t.includes('adult') || n.includes('adult') || cat.includes('adult');
        } else if (categoryFilter === 'Kids') {
          const t = ((c as any).tier || '').toLowerCase();
          const n = (c.name || '').toLowerCase();
          const cat = ((c as any).category || '').toLowerCase();
          return t.includes('kid') || n.includes('kid') || cat.includes('kid');
        } else if (categoryFilter === 'Juniors') {
          const t = ((c as any).tier || '').toLowerCase();
          const n = (c.name || '').toLowerCase();
          const cat = ((c as any).category || '').toLowerCase();
          return t.includes('junior') || n.includes('junior') || cat.includes('junior');
        }

        return true;
      } catch { return false; }
    });
  }, [classes, selectedDate, branchFilter, categoryFilter, memberCategory, client?.branch, client?.homeBranch, client?.has_multi_branch_access]);

  // Count classes per date for dot indicators
  const classCountByDate = useMemo(() => {
    const map = new Map<string, number>();
    classes.forEach(c => {
      if (branchFilter !== 'all') {
        const bNorm = normalizeBranchName(c.branch);
        if (bNorm !== branchFilter) return;
      }

      if (categoryFilter === 'mine') {
        const isTierMatch = isSessionTierAllowed(
          c as any,
          memberCategory
        );
        if (!isTierMatch) return;

        const isBranchAllowed = isSessionBranchAllowed(
          c.branch,
          client?.branch || client?.homeBranch,
          Boolean(client?.has_multi_branch_access),
          memberCategory
        );
        if (!isBranchAllowed) return;
      } else if (categoryFilter === 'Adults') {
        const t = ((c as any).tier || '').toLowerCase();
        const n = (c.name || '').toLowerCase();
        const cat = ((c as any).category || '').toLowerCase();
        if (!t.includes('adult') && !n.includes('adult') && !cat.includes('adult')) return;
      } else if (categoryFilter === 'Kids') {
        const t = ((c as any).tier || '').toLowerCase();
        const n = (c.name || '').toLowerCase();
        const cat = ((c as any).category || '').toLowerCase();
        if (!t.includes('kid') && !n.includes('kid') && !cat.includes('kid')) return;
      } else if (categoryFilter === 'Juniors') {
        const t = ((c as any).tier || '').toLowerCase();
        const n = (c.name || '').toLowerCase();
        const cat = ((c as any).category || '').toLowerCase();
        if (!t.includes('junior') && !n.includes('junior') && !cat.includes('junior')) return;
      }

      const key = getClassDateStr(c);
      if (key) {
        map.set(key, (map.get(key) || 0) + 1);
      }
    });
    return map;
  }, [classes, branchFilter, categoryFilter, memberCategory]);

  // If currently selected date has 0 classes, but there are classes on other dates, find the next date with classes
  const nextDateWithClasses = useMemo(() => {
    const today = startOfDay(new Date());
    for (const c of classes) {
      const dStr = getClassDateStr(c);
      if (dStr) {
        try {
          const d = parseISO(dStr);
          if (d >= today && !isSameDay(d, selectedDate)) {
            return d;
          }
        } catch { /* ignore */ }
      }
    }
    return null;
  }, [classes, selectedDate]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    );
  }

  return (
    <div className="space-y-4 animate-in fade-in duration-200">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold tracking-tight text-foreground flex items-center gap-2">
            <Calendar className="h-4 w-4 text-primary" /> {isAr ? 'جدول الحصص' : 'Class Schedule'}
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">{isAr ? 'اختر يوماً لعرض وحجز الحصص' : 'Select a date to view and reserve sessions'}</p>
        </div>
        {onSwitchToStore && (
          <Button 
            onClick={() => onSwitchToStore?.()} 
            variant="outline" 
            size="sm" 
            className="h-8 text-xs font-semibold border-border rounded-xl flex items-center gap-1.5 shrink-0 bg-card shadow-xs"
          >
            <ShoppingBag className="h-3.5 w-3.5 text-muted-foreground" /> {isAr ? 'الباقات' : 'Packages'}
          </Button>
        )}
      </div>

      {/* View Switcher for Strike Gym */}
      {isStrike && (
        <div className="flex items-center gap-1.5 p-1 bg-muted/60 rounded-xl border border-border/60 w-fit">
          <button
            type="button"
            onClick={() => setViewMode('calendar')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all flex items-center gap-1.5 ${
              viewMode === 'calendar'
                ? 'bg-background text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <Calendar className="h-3.5 w-3.5" />
            {isAr ? 'يوم بيوم' : 'Day-by-Day'}
          </button>
          <button
            type="button"
            onClick={() => setViewMode('timetable')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all flex items-center gap-1.5 ${
              viewMode === 'timetable'
                ? 'bg-primary text-primary-foreground font-bold shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            {isAr ? 'الجدول الأسبوعي (ماكسيم، ميفيدا، إمباكت)' : 'Weekly Timetable (Maxim, Mivida, Impact)'}
          </button>
        </div>
      )}

      {viewMode === 'timetable' && isStrike ? (
        <StrikeWeeklyScheduleView
          initialBranch={
            (client?.branch || '').toLowerCase().includes('mivida') ? 'mivida' :
            (client?.branch || '').toLowerCase().includes('impact') ? 'impact' : 'maxim'
          }
          memberCategory={memberCategory}
          userRole="client"
          onSelectSlot={(slot, branchName) => {
            handleSelectTimetableSlot(slot, branchName);
          }}
        />
      ) : (
        <>
          {/* Branch & Program Filters for Strike */}
          <div className="space-y-2 pt-1">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider mr-1 shrink-0">
                {isAr ? 'الفرع:' : 'Location:'}
              </span>
              {availableBranches.map(b => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => setBranchFilter(b.id)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all shrink-0 border ${
                    branchFilter === b.id
                      ? 'bg-primary text-primary-foreground border-primary shadow-xs'
                      : 'bg-card text-muted-foreground hover:text-foreground border-border/80'
                  }`}
                >
                  {b.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider mr-1 shrink-0">
                {isAr ? 'البرامج:' : 'Programs:'}
              </span>
              {[
                { id: 'mine', label: isAr ? `باقتي (${memberCategory})` : `My Plan (${memberCategory})` },
                { id: 'booked', label: isAr ? `حجوزاتي${bookedClassesCount > 0 ? ` (${bookedClassesCount})` : ''}` : `My Bookings${bookedClassesCount > 0 ? ` (${bookedClassesCount})` : ''}` },
                { id: 'all', label: isAr ? 'كل الحصص' : 'All Classes' },
                { id: 'Juniors', label: isAr ? 'ناشئين' : 'Juniors' },
                { id: 'Kids', label: isAr ? 'أطفال' : 'Kids' },
                { id: 'Adults', label: isAr ? 'كبار' : 'Adults' },
              ].map(cat => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategoryFilter(cat.id as any)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all shrink-0 border ${
                    categoryFilter === cat.id
                      ? 'bg-foreground text-background border-foreground shadow-xs'
                      : 'bg-card text-muted-foreground hover:text-foreground border-border/80'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>
          </div>

          {/* ─── Horizontal Date Ribbon ─── */}
          <div className="relative">
            <div
              ref={dateScrollRef}
              className="flex gap-1.5 overflow-x-auto snap-x snap-mandatory touch-pan-x no-scrollbar py-1 px-0.5"
            >
              {dateRange.map((date, idx) => {
                const dateKey = format(date, 'yyyy-MM-dd');
                const isSelected = isSameDay(date, selectedDate);
                const today = isToday(date);
                const hasClasses = (classCountByDate.get(dateKey) || 0) > 0;

                return (
                  <button
                    key={idx}
                    data-today={today ? 'true' : undefined}
                    onClick={() => {
                      triggerHaptic('light');
                      setSelectedDate(startOfDay(date));
                    }}
                    className={`relative snap-center flex flex-col items-center min-w-[52px] py-2 px-1 rounded-xl touch-manipulation select-none active:scale-95 transition-[transform,color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] shrink-0 ${
                      isSelected
                        ? 'text-primary-foreground font-bold'
                        : today
                        ? 'bg-card text-foreground border border-border font-semibold'
                        : 'text-muted-foreground hover:bg-muted/50 font-medium'
                    }`}
                  >
                    {isSelected && (
                      <motion.span
                        layoutId="classes-active-day-pill"
                        transition={{ type: 'spring', bounce: 0, duration: 0.32 }}
                        className="absolute inset-0 rounded-xl bg-primary shadow-xs"
                      />
                    )}
                    <span className="relative z-10 flex flex-col items-center">
                      <span className="text-[10px] uppercase tracking-wider opacity-80">
                        {format(date, 'EEE')}
                      </span>
                      <span className="text-base font-bold leading-none mt-1 font-mono">
                        {format(date, 'd')}
                      </span>
                      <span className="text-[9px] mt-0.5 uppercase opacity-70">
                        {format(date, 'MMM')}
                      </span>
                      {/* Activity dot */}
                      {hasClasses && (
                        <div className={`h-1 w-1 rounded-full mt-1.5 ${
                          isSelected ? 'bg-primary-foreground' : 'bg-primary'
                        }`} />
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* ─── Selected Date Header ─── */}
          <div className="flex items-center justify-between pt-1">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              {categoryFilter === 'booked'
                ? (isAr ? 'حجوزاتي' : 'My Bookings')
                : isToday(selectedDate)
                ? (isAr ? 'اليوم' : 'Today')
                : format(selectedDate, 'EEEE, dd MMM')}
            </p>
            <span className="text-xs text-muted-foreground font-medium">
              {isAr
                ? `${filteredClasses.length} ${filteredClasses.length === 1 ? 'حصة' : 'حصص'}`
                : `${filteredClasses.length} ${filteredClasses.length === 1 ? 'class' : 'classes'}`}
            </span>
          </div>

          {/* SGF-Only Enrollment Banner */}
          {sgfOnlyClient && (
            <div className="mb-3 rounded-2xl border border-amber-500/35 bg-amber-500/10 p-3.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <Badge className="bg-amber-500 text-black font-black uppercase text-[10px]">
                  SGF Academy Access Only
                </Badge>
                <span className="text-[11px] font-semibold text-amber-600 dark:text-amber-300">
                  Single-class enrollment
                </span>
              </div>
              {sgfEnrollments.length > 0 ? (
                sgfEnrollments.map((en) => (
                  <div key={`${en.programKey}_${en.paidDate}`} className="text-xs text-foreground flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold">{en.programName}</span>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      Paid: {en.paidDate ? safeFormatDate(en.paidDate, 'dd MMM yyyy') : '—'} · Expires: {en.expiryDate ? safeFormatDate(en.expiryDate, 'dd MMM yyyy') : '—'}
                    </span>
                  </div>
                ))
              ) : (
                <p className="text-xs text-muted-foreground">No active SGF class enrollment found.</p>
              )}
            </div>
          )}

          {/* ─── Class Cards ─── */}
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.div
              key={format(selectedDate, 'yyyy-MM-dd')}
              initial={{ opacity: 0, transform: 'translateY(8px)' }}
              animate={{ opacity: 1, transform: 'translateY(0px)' }}
              exit={{ opacity: 0, transform: 'translateY(-6px)' }}
              transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
              className="space-y-2.5"
            >
            {filteredClasses.length === 0 ? (
              <Card className="border border-border/60 bg-card rounded-2xl">
                <CardContent className="py-10 text-center text-muted-foreground text-xs space-y-2">
                  <Calendar className="h-6 w-6 mx-auto opacity-30" />
                  <p className="font-semibold text-foreground">
                    {categoryFilter === 'booked'
                      ? (isAr ? 'لم تقم بحجز أي حصص بعد.' : "You haven't booked any classes yet.")
                      : (isAr
                          ? `لا توجد حصص مجدولة ليوم ${isToday(selectedDate) ? 'اليوم' : format(selectedDate, 'dd MMM')}.`
                          : `No classes scheduled for ${isToday(selectedDate) ? 'today' : format(selectedDate, 'dd MMM')}.`)}
                  </p>
                  {categoryFilter === 'booked' ? (
                    <div className="pt-2">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 text-xs font-semibold rounded-xl gap-1.5 text-primary border-primary/30 hover:bg-primary/10"
                        onClick={() => setCategoryFilter('mine')}
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        {isAr ? 'تصفح الحصص المتاحة' : 'Browse Available Classes'}
                      </Button>
                    </div>
                  ) : nextDateWithClasses ? (
                    <div className="pt-2">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 text-xs font-semibold rounded-xl gap-1.5 text-primary border-primary/30 hover:bg-primary/10"
                        onClick={() => setSelectedDate(nextDateWithClasses)}
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        {isAr ? `الانتقال للحصة القادمة (${format(nextDateWithClasses, 'EEEE, dd MMM')})` : `Jump to next class on ${format(nextDateWithClasses, 'EEEE, dd MMM')}`}
                      </Button>
                    </div>
                  ) : null}
                </CardContent>
              </Card>
            ) : (
              filteredClasses.map(gymClass => {
                const cutoffMinutes = getBookingCutoffMinutes(gymClass, bookingWindow);
                const isCutoff = isBookingCutoffExceeded(gymClass, cutoffMinutes);
                const isCancelled = gymClass.status === 'cancelled';

                const isBooked = client ? (
                  (gymClass.attendees || []).includes(client.id) ||
                  Boolean(client.memberId && (gymClass.attendees || []).includes(client.memberId)) ||
                  Boolean(client.portalUserId && (gymClass.attendees || []).includes(client.portalUserId))
                ) : false;
                const isWaitlisted = client ? (
                  (gymClass.waitlist || []).includes(client.id) ||
                  Boolean(client.memberId && (gymClass.waitlist || []).includes(client.memberId)) ||
                  Boolean(client.portalUserId && (gymClass.waitlist || []).includes(client.portalUserId))
                ) : false;
                const isFull = (gymClass.attendees || []).length >= gymClass.capacity;
                const spotsLeft = Math.max(0, gymClass.capacity - (gymClass.attendees || []).length);
                const sgfAccess = isInzan && isSgfClassSchedule(gymClass)
                  ? canClientBookSgfClass(client, gymClass)
                  : { allowed: true, allowedPrograms: [] as string[] };

                return (
                  <Card key={gymClass.id} className={`border rounded-2xl shadow-xs transition-all ${
                    isCancelled
                      ? 'border-rose-500/30 bg-rose-500/[0.03]'
                      : isBooked
                      ? 'border-primary/40 bg-primary/5'
                      : isWaitlisted
                      ? 'border-amber-500/40 bg-amber-500/5'
                      : isCutoff
                      ? 'border-border/40 bg-muted/20 opacity-75'
                      : 'border-border/60 bg-card'
                  }`}>
                    <CardContent className="p-4 space-y-3">
                      <div className="flex justify-between items-start">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <Badge variant="outline" className={`text-[9px] uppercase tracking-wider font-bold py-0.5 px-2 rounded-md ${
                              (gymClass.category || '').toLowerCase().includes('kid') ? 'bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-500/20' :
                              (gymClass.category || '').toLowerCase().includes('junior') ? 'bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/20' :
                              'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20'
                            }`}>
                              {(gymClass.category || 'Class')}
                            </Badge>
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${
                              (gymClass.branch || '').toLowerCase().includes('maxim') ? 'text-rose-600 bg-rose-500/10 border-rose-500/20' :
                              (gymClass.branch || '').toLowerCase().includes('mivida') ? 'text-sky-600 bg-sky-500/10 border-sky-500/20' :
                              'text-amber-600 bg-amber-500/10 border-amber-500/20'
                            }`}>
                              {gymClass.branch}
                            </span>
                            {isCancelled && (
                              <Badge variant="destructive" className="text-[9px] font-bold bg-rose-500/10 text-rose-500 border border-rose-500/30">
                                {isAr ? 'تم إلغاء الحصة' : 'Class Cancelled'}
                              </Badge>
                            )}
                            {!isCancelled && isCutoff && !isBooked && !isWaitlisted && (
                              <Badge variant="outline" className="text-[9px] font-bold text-destructive bg-destructive/10 border-destructive/30">
                                {isAr ? 'انتهى وقت الحجز' : 'Registration Closed'}
                              </Badge>
                            )}
                          </div>
                          <h4 className="text-sm font-bold text-foreground leading-snug tracking-tight">{gymClass.name}</h4>
                          {((gymClass as any).coachName || gymClass.instructorName) && (
                            <p className="text-xs text-muted-foreground font-medium">
                              {isAr ? 'كابتن' : 'Coach'} {(gymClass as any).coachName || gymClass.instructorName}
                            </p>
                          )}
                        </div>

                        <div className="text-right flex flex-col items-end">
                          <div className="flex items-center gap-1 text-xs font-mono font-semibold text-foreground">
                            <Clock className="h-3 w-3 text-muted-foreground" />
                            {getClassTimeDisplay(gymClass)}
                          </div>
                        </div>
                      </div>

                      {isCancelled && (
                        <div className="p-3.5 bg-rose-500/[0.08] border border-rose-500/20 rounded-2xl space-y-1.5 animate-in fade-in duration-200">
                          <div className="flex items-center gap-2 text-rose-600 dark:text-rose-400 font-bold text-xs">
                            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-500" />
                            <span>Class Cancelled by Gym</span>
                          </div>
                          <p className="text-xs text-muted-foreground leading-relaxed">
                            {(gymClass as any).cancelReason || "We regret to inform you that this session has been cancelled. We sincerely apologize for any inconvenience caused."}
                          </p>
                          {isBooked && (
                            <div className="pt-1 flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400 font-semibold border-t border-rose-500/20 mt-1">
                              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                              <span>Your session credit has been automatically refunded to your balance.</span>
                            </div>
                          )}
                        </div>
                      )}

                      {(gymClass as any).description && (
                        <p className="text-xs text-muted-foreground bg-muted/40 p-2.5 rounded-xl border border-border/40 leading-relaxed">
                          {(gymClass as any).description}
                        </p>
                      )}

                      <div className="flex items-center justify-between border-t border-border/60 pt-2.5 mt-1">
                        <div className="flex items-center gap-1.5 text-xs text-muted-foreground font-medium">
                          <UsersIcon className="h-3.5 w-3.5" />
                          <span>
                            {isAr
                              ? `${(gymClass.attendees || []).length} / ${gymClass.capacity} مشترك`
                              : `${(gymClass.attendees || []).length} / ${gymClass.capacity} Joined`}
                          </span>
                          {isWaitlisted && (
                            <Badge variant="outline" className="text-[9px] font-bold text-amber-500 border-amber-500/30 bg-amber-500/10 ml-1.5">
                              {isAr
                                ? `قائمة الانتظار (#${(gymClass.waitlist || []).indexOf(client?.id || '') + 1})`
                                : `Waitlisted (#${(gymClass.waitlist || []).indexOf(client?.id || '') + 1})`}
                            </Badge>
                          )}
                          {spotsLeft <= 3 && spotsLeft > 0 && !isBooked && !isWaitlisted && !isCutoff && (
                            <Badge className="bg-emerald-500/10 text-emerald-500 border-emerald-500/20 text-[9px] font-bold ml-1.5">
                              {isAr ? `متبقي ${spotsLeft} أماكن` : `${spotsLeft} spots left`}
                            </Badge>
                          )}
                        </div>

                        {isCancelled ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            className="h-8 text-xs font-semibold rounded-xl px-3.5 opacity-60 cursor-not-allowed text-muted-foreground bg-muted/60"
                            disabled={true}
                          >
                            {isAr ? 'ملغاة' : 'Class Cancelled'}
                          </Button>
                        ) : isBooked || isWaitlisted ? (
                          <div className="flex items-center gap-2">
                            {isBooked && (isCutoff || (gymClass.checkedIn || []).includes(client?.id || '')) && !ratedClassIds[gymClass.id] && (
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-8 text-xs font-bold rounded-xl border-amber-500/40 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 gap-1"
                                onClick={() => setRatingClassTarget({
                                  id: gymClass.id,
                                  name: gymClass.name,
                                  instructorId: gymClass.instructorId,
                                  instructorName: (gymClass as any).coachName || gymClass.instructorName,
                                  date: gymClass.date || String(gymClass.startTime || '').slice(0, 10),
                                })}
                              >
                                <Star className="h-3.5 w-3.5" /> {isAr ? 'تقييم' : 'Rate Class'}
                              </Button>
                            )}
                            {isBooked && ratedClassIds[gymClass.id] && (
                              <Badge variant="outline" className="text-[10px] border-amber-500/40 text-amber-500 gap-1 px-2 py-1">
                                <Star className="h-3 w-3 fill-amber-500" /> {ratedClassIds[gymClass.id]}/5 {isAr ? 'تم التقييم' : 'Rated'}
                              </Badge>
                            )}
                            {isBooked && (
                              <CalendarSyncButton
                                size="sm"
                                variant="outline"
                                className="h-8 text-xs font-semibold rounded-xl border-primary/30 hover:border-primary/60 text-primary bg-primary/5 hover:bg-primary/10"
                                event={{
                                  title: `${gymClass.name}${((gymClass as any).coachName || gymClass.instructorName) ? ` with ${(gymClass as any).coachName || gymClass.instructorName}` : ''}`,
                                  description: `${branding?.companyName || 'STRIKE'} Class: ${gymClass.name}\nInstructor: ${(gymClass as any).coachName || gymClass.instructorName || 'Coach'}\nBranch: ${gymClass.branch || ''}\nTime: ${getClassTimeDisplay(gymClass)}${(gymClass as any).description ? `\n\n${(gymClass as any).description}` : ''}`,
                                  location: gymClass.branch || branding?.companyName || 'STRIKE',
                                  startTime: getClassEventDateTimes(gymClass).start,
                                  endTime: getClassEventDateTimes(gymClass).end
                                }}
                              />
                            )}
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-8 border-border text-muted-foreground hover:text-foreground transition-all text-xs font-semibold rounded-xl"
                              onClick={() => handleLeaveBooking(gymClass)}
                              disabled={actionClassId === gymClass.id}
                            >
                              {isWaitlisted ? (isAr ? 'إلغاء الانتظار' : 'Leave Waitlist') : (isAr ? 'إلغاء الحجز' : 'Leave')}
                            </Button>
                          </div>
                        ) : isCutoff ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            className="h-8 text-xs font-semibold rounded-xl px-3.5 opacity-60 cursor-not-allowed text-muted-foreground"
                            disabled={true}
                          >
                            {isAr ? 'الحجز مغلق' : 'Booking Closed'}
                          </Button>
                        ) : !sgfAccess.allowed ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            className="h-8 text-[11px] font-semibold rounded-xl px-3 opacity-70 cursor-not-allowed text-amber-500 border border-amber-500/30 bg-amber-500/10"
                            disabled={true}
                            title={sgfAccess.reason}
                          >
                            {sgfAccess.allowedPrograms.length > 0 ? `${sgfAccess.allowedPrograms[0]} Only` : 'Locked (SGF)'}
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            className="h-8 text-xs font-semibold rounded-xl px-3.5"
                            onClick={() => handleOpenBookingDialog(gymClass)}
                            disabled={actionClassId === gymClass.id}
                          >
                            {isFull ? (isAr ? 'انضمام للانتظار' : 'Join Waitlist') : (isAr ? 'احجز الحصة' : 'Book Class')}
                          </Button>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                );
              })
            )}
            </motion.div>
          </AnimatePresence>
        </>
      )}

      {/* ─── Interactive Class Booking Dialog ─── */}
      <ClassBookingDialog
        open={isBookingDialogOpen}
        onOpenChange={setIsBookingDialogOpen}
        gymClass={selectedBookingClass}
        client={client}
        onSwitchToStore={onSwitchToStore}
      />

      {/* ─── Confidential Class Rating Dialog ─── */}
      <SessionRatingDialog
        classTarget={ratingClassTarget}
        client={client ? { id: client.id, name: client.name } : null}
        onSubmitted={(score) => {
          if (ratingClassTarget?.id) {
            setRatedClassIds((prev) => ({ ...prev, [ratingClassTarget.id]: score }));
          }
        }}
        onOpenChange={(open) => {
          if (!open) setRatingClassTarget(null);
        }}
      />
    </div>
  );
}
