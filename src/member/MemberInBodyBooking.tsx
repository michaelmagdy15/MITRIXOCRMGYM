import React, { useEffect, useMemo, useState } from 'react';
import { addDays, format, parseISO } from 'date-fns';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Info,
  Loader2,
  MapPin,
  Scale,
  XCircle,
} from 'lucide-react';
import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { toast } from 'sonner';
import { db } from '../firebase';
import { Client } from '../types';
import { useSettings } from '../contexts/SettingsContext';
import { useLanguage } from '../contexts/LanguageContext';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { triggerHaptic } from '../utils/haptics';
import {
  INBODY_SLOT_DURATION_MINUTES,
  InBodyBookingRecord,
  addMinutesToTimeSlot,
  buildInBodyBookingId,
  formatInBodyTimeRange,
  formatInBodyTimeSlot,
  getAvailableInBodySlots,
  getMemberActiveBookingOnDate,
  hasInBodySlotOverlap,
  isInBodyBookingDoc,
  normalizeInBodyBranchKey,
  normalizeInBodyStatus,
} from '../utils/inbodyBooking';

interface MemberInBodyBookingProps {
  client: Client | null;
}

const STATUS_BADGE_STYLES: Record<string, string> = {
  booked: 'bg-cyan-500/15 text-cyan-600 dark:text-cyan-300 border-cyan-500/30',
  completed: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/30',
  cancelled: 'bg-zinc-500/15 text-zinc-500 dark:text-zinc-400 border-zinc-500/30',
  'no-show': 'bg-rose-500/15 text-rose-600 dark:text-rose-300 border-rose-500/30',
};

export default function MemberInBodyBooking({ client }: MemberInBodyBookingProps) {
  const { branches } = useSettings();
  const { language } = useLanguage();
  const isAr = language === 'ar';

  const todayYmd = useMemo(() => format(new Date(), 'yyyy-MM-dd'), []);
  const maxDateYmd = useMemo(() => format(addDays(new Date(), 60), 'yyyy-MM-dd'), []);

  const branchOptions = useMemo(() => {
    const names = (branches || [])
      .map((b: any) => (typeof b === 'string' ? b : String(b?.name || b?.id || '')))
      .map((s) => s.trim())
      .filter(Boolean);
    const unique = Array.from(new Set(names));
    if (unique.length > 0) return unique;
    if (client?.branch) return [String(client.branch)];
    return ['Garden 8'];
  }, [branches, client?.branch]);

  const [selectedBranch, setSelectedBranch] = useState<string>('');
  const [selectedDate, setSelectedDate] = useState<string>(todayYmd);
  const [selectedSlot, setSelectedSlot] = useState<string>('');
  const [note, setNote] = useState<string>('');
  const [allInBodyBookings, setAllInBodyBookings] = useState<InBodyBookingRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  useEffect(() => {
    if (selectedBranch) return;
    const preferred =
      branchOptions.find(
        (b) => normalizeInBodyBranchKey(b) === normalizeInBodyBranchKey(String(client?.branch || ''))
      ) || branchOptions[0];
    if (preferred) setSelectedBranch(preferred);
  }, [branchOptions, client?.branch, selectedBranch]);

  useEffect(() => {
    const q = query(collection(db, 'bookings'), limit(350));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter(isInBodyBookingDoc)
          .map((row) => ({
            ...row,
            status: normalizeInBodyStatus(row.status),
          })) as InBodyBookingRecord[];
        setAllInBodyBookings(list);
        setLoading(false);
      },
      (err) => {
        console.warn('[MemberInBodyBooking] Failed to load bookings:', err);
        setLoading(false);
      }
    );
    return () => unsub();
  }, []);

  const memberIds = useMemo(
    () => [client?.id, client?.memberId, (client as any)?.portalUserId].filter(Boolean).map(String),
    [client]
  );

  // 7-day quick-select strip centered/anchored around selectedDate, clamped to [today, maxDate]
  const quickDateOptions = useMemo(() => {
    let base: Date;
    try {
      base = parseISO(selectedDate);
      if (isNaN(base.getTime())) base = new Date();
    } catch {
      base = new Date();
    }
    const minDate = parseISO(todayYmd);
    const maxDate = parseISO(maxDateYmd);
    let start = addDays(base, -2);
    if (start < minDate) start = minDate;
    const maxStart = addDays(maxDate, -6);
    if (start > maxStart) start = maxStart;
    return Array.from({ length: 7 }, (_, i) => addDays(start, i)).filter(
      (d) => d >= minDate && d <= maxDate
    );
  }, [selectedDate, todayYmd, maxDateYmd]);

  const bookedDatesByMember = useMemo(() => {
    const idSet = new Set(memberIds);
    const set = new Set<string>();
    for (const b of allInBodyBookings) {
      if (b.status !== 'booked') continue;
      const matches = (b.clientId && idSet.has(String(b.clientId))) || (b.memberId && idSet.has(String(b.memberId)));
      if (matches && b.date) set.add(b.date);
    }
    return set;
  }, [allInBodyBookings, memberIds]);

  const activeBookingOnSelectedDate = useMemo(
    () =>
      getMemberActiveBookingOnDate({
        date: selectedDate,
        clientIds: memberIds,
        existingBookings: allInBodyBookings,
      }),
    [selectedDate, memberIds, allInBodyBookings]
  );

  const slots = useMemo(
    () =>
      getAvailableInBodySlots({
        date: selectedDate,
        branch: selectedBranch || branchOptions[0],
        existingBookings: allInBodyBookings,
      }),
    [selectedDate, selectedBranch, branchOptions, allInBodyBookings]
  );

  useEffect(() => {
    if (!selectedSlot) return;
    const match = slots.find((s) => s.timeSlot === selectedSlot);
    if (!match || !match.available) setSelectedSlot('');
  }, [slots, selectedSlot]);

  const myBookings = useMemo(() => {
    if (memberIds.length === 0) return [];
    const targetIds = new Set(memberIds);
    return allInBodyBookings
      .filter((b) => targetIds.has(String(b.clientId || '')) || (b.memberId && targetIds.has(String(b.memberId))))
      .sort((a, b) => {
        const ka = `${a.date || ''}T${a.timeSlot || '00:00'}`;
        const kb = `${b.date || ''}T${b.timeSlot || '00:00'}`;
        return kb.localeCompare(ka);
      });
  }, [allInBodyBookings, memberIds]);

  const activeUpcomingCount = useMemo(
    () => myBookings.filter((b) => b.status === 'booked' && (b.date || '') >= todayYmd).length,
    [myBookings, todayYmd]
  );

  const clampDate = (ymd: string): string => {
    if (!ymd) return todayYmd;
    if (ymd < todayYmd) return todayYmd;
    if (ymd > maxDateYmd) return maxDateYmd;
    return ymd;
  };

  const shiftSelectedDate = (deltaDays: number) => {
    let base: Date;
    try {
      base = parseISO(selectedDate);
      if (isNaN(base.getTime())) base = new Date();
    } catch {
      base = new Date();
    }
    const nextYmd = clampDate(format(addDays(base, deltaDays), 'yyyy-MM-dd'));
    if (nextYmd !== selectedDate) {
      triggerHaptic('light');
      setSelectedDate(nextYmd);
      setSelectedSlot('');
    }
  };

  const handleConfirmBooking = async () => {
    if (!client?.id) {
      toast.error(isAr ? 'الرجاء تسجيل الدخول أولاً' : 'Please sign in to book an InBody scan.');
      return;
    }
    const branch = selectedBranch || branchOptions[0];
    if (!branch || !selectedDate || !selectedSlot) {
      toast.error(isAr ? 'اختر الفرع واليوم والموعد' : 'Please select a branch, date, and time slot.');
      return;
    }
    if (activeBookingOnSelectedDate) {
      toast.error(
        isAr
          ? 'لديك حجز InBody في نفس اليوم بالفعل. ألغه أولاً لتغيير الموعد.'
          : 'You already have an InBody booking on this day. Cancel it first to pick another time.'
      );
      return;
    }

    const slotState = slots.find((s) => s.timeSlot === selectedSlot);
    if (!slotState?.available) {
      toast.error(isAr ? 'هذا الموعد غير متاح الآن' : 'That time slot is no longer available.');
      return;
    }

    setSubmitting(true);
    try {
      // Fresh server re-check right before writing so concurrent taps cannot overlap
      let latestForDate: Partial<InBodyBookingRecord>[] = allInBodyBookings;
      try {
        const freshSnap = await getDocs(
          query(collection(db, 'bookings'), where('date', '==', selectedDate))
        );
        latestForDate = freshSnap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter(isInBodyBookingDoc);
      } catch {
        // Fallback to live snapshot state if scoped query fails
      }

      const duplicateOnDay = getMemberActiveBookingOnDate({
        date: selectedDate,
        clientIds: memberIds,
        existingBookings: latestForDate,
      });
      if (duplicateOnDay) {
        toast.error(
          isAr
            ? 'لديك حجز InBody آخر في هذا اليوم بالفعل.'
            : `You already have a scan booked on ${selectedDate} (${formatInBodyTimeRange(duplicateOnDay.timeSlot, duplicateOnDay.durationMinutes)}).`
        );
        return;
      }

      if (
        hasInBodySlotOverlap({
          date: selectedDate,
          timeSlot: selectedSlot,
          durationMinutes: INBODY_SLOT_DURATION_MINUTES,
          branch,
          existingBookings: latestForDate,
        })
      ) {
        toast.error(
          isAr
            ? 'عذراً، هذا الموعد تم حجزه للتو. اختر موعداً آخر.'
            : 'That slot was just booked by another member. Please choose another time.'
        );
        setSelectedSlot('');
        return;
      }

      const nowIso = new Date().toISOString();
      const endTimeSlot = addMinutesToTimeSlot(selectedSlot, INBODY_SLOT_DURATION_MINUTES);
      const bookingId = buildInBodyBookingId(client.id, selectedDate, selectedSlot, branch);
      const record: InBodyBookingRecord = {
        id: bookingId,
        bookingType: 'inbody',
        type: 'inbody',
        clientId: client.id,
        memberId: client.memberId || '',
        memberName: client.name || 'Member',
        memberPhone: client.phone || '',
        branch,
        date: selectedDate,
        timeSlot: selectedSlot,
        endTimeSlot,
        durationMinutes: INBODY_SLOT_DURATION_MINUTES,
        status: 'booked',
        notes: note.trim() || undefined,
        source: 'member_app',
        bookedAt: nowIso,
        updatedAt: nowIso,
        completedAt: null,
        cancelledAt: null,
      };

      await setDoc(doc(db, 'bookings', bookingId), record, { merge: false });

      // Best-effort front desk notification (non-blocking)
      try {
        await setDoc(doc(db, 'notifications', `notif_${bookingId}`), {
          type: 'inbody_booking',
          title: 'New InBody Booking',
          message: `${record.memberName} booked an InBody / Visbody scan on ${selectedDate} (${formatInBodyTimeRange(selectedSlot, INBODY_SLOT_DURATION_MINUTES)}) at ${branch}.`,
          clientId: client.id,
          bookingId,
          read: false,
          createdAt: nowIso,
        });
      } catch {
        // Non-blocking
      }

      triggerHaptic('success');
      toast.success(
        isAr
          ? `تم حجز فحص InBody يوم ${selectedDate} (${formatInBodyTimeRange(selectedSlot, INBODY_SLOT_DURATION_MINUTES)})`
          : `InBody scan booked for ${selectedDate} (${formatInBodyTimeRange(selectedSlot, INBODY_SLOT_DURATION_MINUTES)})!`
      );
      setSelectedSlot('');
      setNote('');
    } catch (err: any) {
      console.error('[MemberInBodyBooking] Failed to save booking:', err);
      toast.error(err?.message || (isAr ? 'تعذر إتمام الحجز' : 'Could not confirm your InBody booking.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelBooking = async (booking: InBodyBookingRecord) => {
    setCancellingId(booking.id);
    try {
      const nowIso = new Date().toISOString();
      await updateDoc(doc(db, 'bookings', booking.id), {
        status: 'cancelled',
        cancelledAt: nowIso,
        updatedAt: nowIso,
      });
      triggerHaptic('light');
      toast.info(isAr ? 'تم إلغاء حجز InBody' : 'InBody booking cancelled.');
    } catch (err: any) {
      console.error('[MemberInBodyBooking] Failed to cancel booking:', err);
      toast.error(err?.message || (isAr ? 'تعذر إلغاء الحجز' : 'Could not cancel this booking.'));
    } finally {
      setCancellingId(null);
    }
  };

  return (
    <div className="space-y-4 animate-in fade-in slide-in-from-bottom-3 duration-250">
      {/* Header & Prep Tip */}
      <div className="rounded-2xl bg-gradient-to-br from-cyan-500/15 via-cyan-500/5 to-transparent border border-cyan-500/25 p-4 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="p-2.5 bg-cyan-500/15 rounded-xl border border-cyan-500/20 shrink-0">
              <Scale className="h-5 w-5 text-cyan-500 dark:text-cyan-400" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-black uppercase tracking-tight text-foreground">
                {isAr ? 'حجز فحص InBody / Visbody' : 'Book InBody / Visbody Scan'}
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5 leading-snug">
                {isAr
                  ? 'احجز موعد 20 دقيقة مخصص لك بدون أي تعارض مع مواعيد أخرى.'
                  : 'Reserve your private 20-minute scan slot with automatic overlap protection.'}
              </p>
            </div>
          </div>
          {activeUpcomingCount > 0 && (
            <Badge
              variant="outline"
              className="text-[10px] font-bold border-cyan-500/40 bg-cyan-500/10 text-cyan-600 dark:text-cyan-300 whitespace-nowrap shrink-0"
            >
              {activeUpcomingCount} {isAr ? 'قادم' : 'Booked'}
            </Badge>
          )}
        </div>

        <div className="flex items-start gap-2 rounded-xl bg-background/70 border border-border/70 px-3 py-2 text-[11px] text-muted-foreground leading-relaxed">
          <Info className="h-3.5 w-3.5 text-cyan-500 shrink-0 mt-0.5" />
          <span>
            {isAr
              ? 'لأدق نتيجة: يُفضل الفحص قبل التمرين وعلى معدة فارغة لمدة 2-3 ساعات مع شرب الماء بشكل طبيعي.'
              : 'Pre-scan prep: scan before training, avoid food for 2–3 hrs, stay normally hydrated, and wear light clothing.'}
          </span>
        </div>
      </div>

      {/* Booking Form Card */}
      <Card className="border-border/80 bg-card/60 rounded-2xl">
        <CardContent className="p-4 space-y-4">
          {/* Branch Selector */}
          {branchOptions.length > 1 && (
            <div className="space-y-1.5">
              <Label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5" />
                {isAr ? 'الفرع' : 'Branch'}
              </Label>
              <div className="flex flex-wrap gap-2">
                {branchOptions.map((branch) => {
                  const active = (selectedBranch || branchOptions[0]) === branch;
                  return (
                    <button
                      key={branch}
                      type="button"
                      onClick={() => {
                        triggerHaptic('light');
                        setSelectedBranch(branch);
                        setSelectedSlot('');
                      }}
                      className={`min-h-[38px] px-3.5 rounded-xl text-xs font-bold border transition-colors ${
                        active
                          ? 'bg-cyan-500/15 border-cyan-500/50 text-cyan-600 dark:text-cyan-300'
                          : 'bg-background border-border/70 text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {branch}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Calendar Date Picker + Prev/Next + 7-Day Quick Strip */}
          <div className="space-y-2.5">
            <Label
              htmlFor="inbody-date-picker"
              className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5"
            >
              <Calendar className="h-3.5 w-3.5" />
              {isAr ? 'اختر اليوم' : 'Select Date'}
            </Label>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="icon"
                disabled={selectedDate <= todayYmd}
                onClick={() => shiftSelectedDate(-1)}
                aria-label="Previous day"
                className="h-10 w-10 rounded-xl shrink-0"
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <Input
                id="inbody-date-picker"
                type="date"
                min={todayYmd}
                max={maxDateYmd}
                value={selectedDate}
                onChange={(e) => {
                  const next = clampDate(e.target.value);
                  setSelectedDate(next);
                  setSelectedSlot('');
                }}
                className="h-10 min-w-0 w-full flex-1 rounded-xl bg-background text-xs font-bold tabular-nums"
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                disabled={selectedDate >= maxDateYmd}
                onClick={() => shiftSelectedDate(1)}
                aria-label="Next day"
                className="h-10 w-10 rounded-xl shrink-0"
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>

            <div className="grid grid-cols-7 gap-1.5">
              {quickDateOptions.map((dateObj) => {
                const ymd = format(dateObj, 'yyyy-MM-dd');
                const active = selectedDate === ymd;
                const hasMemberBooking = bookedDatesByMember.has(ymd);
                return (
                  <button
                    key={ymd}
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      setSelectedDate(ymd);
                      setSelectedSlot('');
                    }}
                    className={`relative py-2 px-1 rounded-xl border flex flex-col items-center justify-center gap-0.5 transition-all min-w-0 ${
                      active
                        ? 'bg-cyan-500 text-zinc-950 border-cyan-500 shadow-sm font-black'
                        : 'bg-background border-border/70 text-foreground hover:border-cyan-500/40'
                    }`}
                  >
                    <span
                      className={`text-[9px] uppercase font-bold leading-none ${
                        active ? 'text-zinc-900' : 'text-muted-foreground'
                      }`}
                    >
                      {format(dateObj, 'EEE')}
                    </span>
                    <span className="text-sm font-black leading-tight tabular-nums">
                      {format(dateObj, 'd')}
                    </span>
                    {hasMemberBooking && (
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          active ? 'bg-zinc-950' : 'bg-cyan-500'
                        }`}
                        title={isAr ? 'لديك حجز في هذا اليوم' : 'You have a booking this day'}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Same-day duplicate booking notice */}
          {activeBookingOnSelectedDate && (
            <div className="flex items-start gap-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 px-3 py-2.5 text-xs text-amber-700 dark:text-amber-300">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-amber-500" />
              <div className="space-y-0.5 min-w-0">
                <p className="font-bold">
                  {isAr ? 'لديك حجز في هذا اليوم بالفعل' : 'Already booked on this day'}
                </p>
                <p className="text-[11px] opacity-90">
                  {isAr
                    ? `موعدك: ${formatInBodyTimeRange(activeBookingOnSelectedDate.timeSlot, activeBookingOnSelectedDate.durationMinutes)} (${activeBookingOnSelectedDate.branch}). ألغِ الحجز أدناه لاختيار وقت آخر.`
                    : `Your slot: ${formatInBodyTimeRange(activeBookingOnSelectedDate.timeSlot, activeBookingOnSelectedDate.durationMinutes)} (${activeBookingOnSelectedDate.branch}). Cancel it below to reschedule.`}
                </p>
              </div>
            </div>
          )}

          {/* 20-min Slot Grid (:00, :20, :40 per row) */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5" />
                {isAr ? 'اختر الموعد' : 'Select Time Slot'}
              </Label>
              <div className="flex items-center gap-1.5">
                <Badge
                  variant="outline"
                  className="text-[10px] font-bold border-cyan-500/35 bg-cyan-500/10 text-cyan-600 dark:text-cyan-300 whitespace-nowrap"
                >
                  {INBODY_SLOT_DURATION_MINUTES} min · No overlaps
                </Badge>
                <span className="text-[10px] text-muted-foreground font-semibold whitespace-nowrap">
                  {slots.filter((s) => s.available).length} {isAr ? 'متاح' : 'open'}
                </span>
              </div>
            </div>

            {loading ? (
              <div className="flex items-center justify-center py-6">
                <Loader2 className="h-5 w-5 animate-spin text-cyan-500" />
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-2">
                {slots.map((slot) => {
                  const isSelected = selectedSlot === slot.timeSlot;
                  const disabled = !slot.available || Boolean(activeBookingOnSelectedDate);
                  return (
                    <button
                      key={slot.timeSlot}
                      type="button"
                      disabled={disabled}
                      onClick={() => {
                        triggerHaptic('light');
                        setSelectedSlot(slot.timeSlot);
                      }}
                      className={`min-h-[44px] px-1.5 py-1.5 rounded-xl border text-[11px] font-bold tabular-nums flex flex-col items-center justify-center leading-tight transition-all ${
                        isSelected
                          ? 'bg-cyan-500 text-zinc-950 border-cyan-500 shadow-sm'
                          : slot.available && !activeBookingOnSelectedDate
                          ? 'bg-background border-border/80 text-foreground hover:border-cyan-500/50 hover:bg-cyan-500/5'
                          : 'bg-muted/40 border-border/40 text-muted-foreground/55 cursor-not-allowed'
                      }`}
                      title={
                        slot.reason === 'booked'
                          ? 'Already booked'
                          : slot.reason === 'past'
                          ? 'Time passed'
                          : slot.rangeLabel
                      }
                    >
                      <span className={slot.reason === 'past' ? 'line-through' : ''}>{slot.label}</span>
                      {slot.reason === 'booked' && (
                        <span className="text-[9px] font-semibold uppercase tracking-wider text-rose-400">
                          {isAr ? 'محجوز' : 'Booked'}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Optional Note */}
          <div className="space-y-1.5">
            <Label htmlFor="inbody-note" className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              {isAr ? 'ملاحظات (اختياري)' : 'Notes (Optional)'}
            </Label>
            <Input
              id="inbody-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={isAr ? 'مثلاً: أول فحص أو متابعة مع كوتش...' : 'e.g. First scan, follow-up with coach...'}
              className="h-10 text-xs bg-background rounded-xl"
            />
          </div>

          {/* Confirm Button */}
          <Button
            type="button"
            disabled={submitting || !selectedSlot || !client?.id || Boolean(activeBookingOnSelectedDate)}
            onClick={handleConfirmBooking}
            className="w-full min-h-[44px] rounded-xl text-xs font-black bg-cyan-500 hover:bg-cyan-400 text-zinc-950"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
                {isAr ? 'جارٍ التأكيد...' : 'Confirming...'}
              </>
            ) : activeBookingOnSelectedDate ? (
              isAr ? (
                'لديك حجز نشط في هذا اليوم'
              ) : (
                'Already Booked on Selected Day'
              )
            ) : selectedSlot ? (
              <>
                <CheckCircle2 className="h-4 w-4 mr-1.5" />
                {isAr
                  ? `تأكيد · ${formatInBodyTimeRange(selectedSlot, INBODY_SLOT_DURATION_MINUTES)}`
                  : `Confirm · ${formatInBodyTimeRange(selectedSlot, INBODY_SLOT_DURATION_MINUTES)}`}
              </>
            ) : isAr ? (
              'اختر موعداً للتأكيد'
            ) : (
              'Select a Time Slot to Confirm'
            )}
          </Button>
        </CardContent>
      </Card>

      {/* My InBody Bookings */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-extrabold uppercase tracking-wider text-muted-foreground">
            {isAr ? `حجوزاتي (${myBookings.length})` : `My InBody Bookings (${myBookings.length})`}
          </h4>
        </div>

        {myBookings.length === 0 ? (
          <Card className="border-dashed bg-card/40 rounded-2xl">
            <CardContent className="p-5 text-center text-xs text-muted-foreground">
              {isAr
                ? 'لا توجد حجوزات InBody بعد. اختر يوماً وموعداً بالأعلى لحجز أول فحص لك.'
                : 'No InBody scans booked yet. Pick a date and 20-minute slot above to reserve your scan.'}
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-2">
            {myBookings.map((booking) => {
              const dateLabel = (() => {
                try {
                  return format(parseISO(booking.date), 'EEE, dd MMM yyyy');
                } catch {
                  return booking.date;
                }
              })();
              const canCancel = booking.status === 'booked';
              const rangeLabel = booking.endTimeSlot
                ? `${formatInBodyTimeSlot(booking.timeSlot)} – ${formatInBodyTimeSlot(booking.endTimeSlot)}`
                : formatInBodyTimeRange(booking.timeSlot, booking.durationMinutes);
              return (
                <Card key={booking.id} className="border-border/75 bg-card/60 rounded-2xl">
                  <CardContent className="p-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-black text-foreground">{dateLabel}</span>
                        <Badge
                          variant="outline"
                          className={`text-[10px] font-bold uppercase ${STATUS_BADGE_STYLES[booking.status] || STATUS_BADGE_STYLES.booked}`}
                        >
                          {booking.status}
                        </Badge>
                      </div>
                      <p className="text-[11px] text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="inline-flex items-center gap-1 font-semibold tabular-nums">
                          <Clock className="h-3 w-3" />
                          {rangeLabel}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="h-3 w-3" />
                          {booking.branch}
                        </span>
                      </p>
                      {booking.notes && (
                        <p className="text-[11px] text-muted-foreground/85 truncate">{booking.notes}</p>
                      )}
                    </div>
                    {canCancel && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={cancellingId === booking.id}
                        onClick={() => handleCancelBooking(booking)}
                        className="min-h-[34px] px-2.5 text-[11px] font-bold border-rose-500/35 text-rose-500 hover:bg-rose-500/10 shrink-0"
                      >
                        {cancellingId === booking.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <>
                            <XCircle className="h-3.5 w-3.5 mr-1" />
                            {isAr ? 'إلغاء' : 'Cancel'}
                          </>
                        )}
                      </Button>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
