import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { toast } from 'sonner';
import { db } from '../firebase';
import type { Client } from '../types';
import { getPreferredMemberCode } from '../constants';
import { updatePTSessionStatus } from '../services/ptSessionService';
import {
  addMinutesToHHmm,
  buildMonthGrid,
  buildTimeAxis,
  buildWeekDays,
  computeClientPtRemainingInfo,
  detectSlotConflict,
  formatTime12h,
  isSlotWithinWorkingHours,
  normalizeCalendarSessionStatus,
  normalizeCoachWorkingHours,
  normalizeRawSessionToCalendarSlot,
  normalizeTimeHHmm,
  parseDateIsoLocal,
  parseTimeToMinutes,
  sessionBelongsToCoach,
  toDateIsoLocal,
  toFirestoreSessionStatus,
  type CalendarViewMode,
  type CoachCalendarSessionStatus,
  type CoachCalendarSlotSession,
  type CoachIdentityLike,
  type CoachSidebarClientItem,
  type CoachWorkingHoursInput,
  type CoachWorkingHoursMap,
  type MonthGridDayCell,
  type TimeAxisSlot,
  type WeekDayDescriptor,
} from '../utils/coachScheduleCalendar';

export type PlaceableClientInput =
  | Client
  | CoachSidebarClientItem
  | {
      id: string;
      name: string;
      phone?: string;
      memberId?: string;
      branch?: string;
      packageName?: string;
      activePackageName?: string;
      client?: Client;
    };

export interface PlaceClientInSlotInput {
  client: PlaceableClientInput;
  dateIso: string;
  timeHHmm: string;
  durationMinutes?: number;
  notes?: string;
  packageName?: string;
  allowOverlap?: boolean;
}

export interface MoveSessionToSlotInput {
  sessionId: string;
  targetDateIso: string;
  targetTimeHHmm: string;
  durationMinutes?: number;
  allowOverlap?: boolean;
}

export interface UpdateSessionDetailsInput {
  sessionId: string;
  status?: CoachCalendarSessionStatus | 'No Show' | 'Completed';
  dateIso?: string;
  timeHHmm?: string;
  durationMinutes?: number;
  notes?: string;
}

export interface UseCoachScheduleSlotsParams {
  coach: CoachIdentityLike | null | undefined;
  anchorDate: Date;
  viewMode: CalendarViewMode;
  weekStartsOn?: 0 | 1;
  workingHoursOverride?: CoachWorkingHoursInput;
  authorName?: string;
  authorId?: string;
}

export interface UseCoachScheduleSlotsResult {
  sessions: CoachCalendarSlotSession[];
  allLoadedSessions: CoachCalendarSlotSession[];
  sessionsByDate: Record<string, CoachCalendarSlotSession[]>;
  sessionsBySlotKey: Record<string, CoachCalendarSlotSession[]>;
  weekDays: WeekDayDescriptor[];
  monthGrid: MonthGridDayCell[];
  timeAxis: TimeAxisSlot[];
  workingHours: CoachWorkingHoursMap;
  rawScheduleDoc: Record<string, any> | null;
  rangeStartIso: string;
  rangeEndIso: string;
  loading: boolean;
  savingSessionId: string | null;
  error: string | null;
  placeClientInSlot: (input: PlaceClientInSlotInput) => Promise<CoachCalendarSlotSession | null>;
  moveSessionToSlot: (input: MoveSessionToSlotInput) => Promise<CoachCalendarSlotSession | null>;
  updateSessionDetails: (
    input: UpdateSessionDetailsInput
  ) => Promise<CoachCalendarSlotSession | null>;
  deleteScheduledSession: (sessionId: string) => Promise<boolean>;
}

function shiftDateIso(dateIso: string, deltaDays: number): string {
  const base = parseDateIsoLocal(dateIso);
  const shifted = new Date(
    base.getFullYear(),
    base.getMonth(),
    base.getDate() + deltaDays,
    12,
    0,
    0,
    0
  );
  return toDateIsoLocal(shifted);
}

function extractClientFields(input: PlaceableClientInput): {
  id: string;
  name: string;
  phone: string;
  memberId: string;
  branch: string;
  packageName: string;
} {
  const underlying: Client | undefined =
    'client' in input && input.client ? input.client : (input as Client);
  const id = String(input.id || underlying?.id || '').trim();
  const name = String(input.name || underlying?.name || 'Member').trim();
  const phone = String(input.phone || underlying?.phone || '').trim();

  const memberId =
    ('memberId' in input && input.memberId ? String(input.memberId).replace(/^#/, '').trim() : '') ||
    (underlying ? getPreferredMemberCode(underlying) : '');

  const branch = String(
    ('branch' in input && input.branch) || (underlying as any)?.branch || 'Main Studio'
  ).trim();

  let packageName = '';
  if ('packageName' in input && input.packageName) {
    packageName = String(input.packageName);
  } else if ('activePackageName' in input && input.activePackageName) {
    packageName = String(input.activePackageName);
  } else if (underlying) {
    packageName = computeClientPtRemainingInfo(underlying).activePackageName || '';
  }

  return { id, name, phone, memberId, branch, packageName };
}

export function useCoachScheduleSlots({
  coach,
  anchorDate,
  viewMode,
  weekStartsOn = 1,
  workingHoursOverride,
  authorName = 'Admin',
  authorId,
}: UseCoachScheduleSlotsParams): UseCoachScheduleSlotsResult {
  const [rawScheduleDoc, setRawScheduleDoc] = useState<Record<string, any> | null>(null);
  const [remoteSessions, setRemoteSessions] = useState<CoachCalendarSlotSession[]>([]);
  const [optimisticUpserts, setOptimisticUpserts] = useState<
    Record<string, CoachCalendarSlotSession>
  >({});
  const [optimisticDeletedIds, setOptimisticDeletedIds] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState<boolean>(Boolean(coach));
  const [savingSessionId, setSavingSessionId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const scheduleDocId = coach?.userId || coach?.id || '';
  const fallbackScheduleDocId =
    coach?.id && coach.id !== scheduleDocId ? coach.id : coach?.coachDocId || '';

  // 1. Live subscription to coachSchedules/{userId || id}
  useEffect(() => {
    if (!scheduleDocId) {
      setRawScheduleDoc(null);
      return;
    }

    let fallbackUnsub: (() => void) | null = null;
    const primaryRef = doc(db, 'coachSchedules', scheduleDocId);

    const unsub = onSnapshot(
      primaryRef,
      (snap) => {
        if (snap.exists()) {
          setRawScheduleDoc(snap.data() || null);
        } else if (fallbackScheduleDocId && !fallbackUnsub) {
          fallbackUnsub = onSnapshot(
            doc(db, 'coachSchedules', fallbackScheduleDocId),
            (fbSnap) => {
              setRawScheduleDoc(fbSnap.exists() ? fbSnap.data() || null : null);
            },
            () => {}
          );
        } else if (!fallbackScheduleDocId) {
          setRawScheduleDoc(null);
        }
      },
      () => {}
    );

    return () => {
      unsub();
      if (fallbackUnsub) fallbackUnsub();
    };
  }, [scheduleDocId, fallbackScheduleDocId]);

  const effectiveWorkingHoursInput: CoachWorkingHoursInput = useMemo(() => {
    if (workingHoursOverride && Object.keys(workingHoursOverride as object).length > 0) {
      if (rawScheduleDoc) {
        return {
          ...rawScheduleDoc,
          days:
            'days' in (workingHoursOverride as any)
              ? (workingHoursOverride as any).days
              : workingHoursOverride,
        };
      }
      return workingHoursOverride;
    }
    if (rawScheduleDoc) return rawScheduleDoc;
    return coach?.workingHours ?? null;
  }, [workingHoursOverride, rawScheduleDoc, coach?.workingHours]);

  const workingHours = useMemo(
    () => normalizeCoachWorkingHours(effectiveWorkingHoursInput),
    [effectiveWorkingHoursInput]
  );

  // Compute visible date range from anchorDate + viewMode
  const anchorIso = toDateIsoLocal(anchorDate);
  const { rangeStartIso, rangeEndIso, queryStartIso, queryEndIso } = useMemo(() => {
    if (viewMode === 'week') {
      const days = buildWeekDays(anchorIso, weekStartsOn, effectiveWorkingHoursInput);
      const start = days[0]?.dateIso || anchorIso;
      const end = days[days.length - 1]?.dateIso || anchorIso;
      return {
        rangeStartIso: start,
        rangeEndIso: end,
        queryStartIso: shiftDateIso(start, -7),
        queryEndIso: shiftDateIso(end, 7),
      };
    }
    const cells = buildMonthGrid(anchorIso, effectiveWorkingHoursInput, [], weekStartsOn);
    const start = cells[0]?.dateIso || anchorIso;
    const end = cells[cells.length - 1]?.dateIso || anchorIso;
    return {
      rangeStartIso: start,
      rangeEndIso: end,
      queryStartIso: shiftDateIso(start, -7),
      queryEndIso: shiftDateIso(end, 7),
    };
  }, [anchorIso, viewMode, weekStartsOn, effectiveWorkingHoursInput]);

  // Reset optimistic overlays whenever switching to a different coach
  useEffect(() => {
    setOptimisticUpserts({});
    setOptimisticDeletedIds({});
  }, [coach?.id, coach?.userId, coach?.coachId]);

  // 2. Live subscription to `sessions` across the visible date window
  useEffect(() => {
    if (!coach) {
      setRemoteSessions([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    let fallbackUnsub: (() => void) | null = null;

    const applySnapshotDocs = (docs: Array<{ id: string; data: () => Record<string, any> }>) => {
      const matched: CoachCalendarSlotSession[] = [];
      for (const d of docs) {
        const raw = d.data();
        if (!sessionBelongsToCoach(raw, coach)) continue;
        const normalized = normalizeRawSessionToCalendarSlot(d.id, raw, coach);
        if (!normalized.date) continue;
        if (normalized.date < queryStartIso || normalized.date > queryEndIso) continue;
        matched.push(normalized);
      }

      matched.sort((a, b) => {
        if (a.date !== b.date) return a.date.localeCompare(b.date);
        return (parseTimeToMinutes(a.time) ?? 0) - (parseTimeToMinutes(b.time) ?? 0);
      });

      setRemoteSessions(matched);

      // Prune optimistic entries that have now converged in Firestore/D1
      setOptimisticUpserts((prev) => {
        if (Object.keys(prev).length === 0) return prev;
        const remoteById = new Map(matched.map((s) => [s.id, s]));
        let changed = false;
        const next = { ...prev };
        for (const [id, opt] of Object.entries(prev)) {
          const rem = remoteById.get(id);
          if (
            rem &&
            rem.date === opt.date &&
            rem.time === opt.time &&
            rem.endTime === opt.endTime &&
            rem.status === opt.status &&
            (rem.notes || '') === (opt.notes || '')
          ) {
            delete next[id];
            changed = true;
          }
        }
        return changed ? next : prev;
      });

      setOptimisticDeletedIds((prev) => {
        if (Object.keys(prev).length === 0) return prev;
        const remoteIds = new Set(matched.map((s) => s.id));
        let changed = false;
        const next = { ...prev };
        for (const id of Object.keys(prev)) {
          if (!remoteIds.has(id)) {
            delete next[id];
            changed = true;
          }
        }
        return changed ? next : prev;
      });

      setLoading(false);
    };

    const rangedQuery = query(
      collection(db, 'sessions'),
      where('date', '>=', queryStartIso),
      where('date', '<=', queryEndIso)
    );

    const unsub = onSnapshot(
      rangedQuery,
      (snap) => applySnapshotDocs(snap.docs),
      (err) => {
        console.warn('[useCoachScheduleSlots] Falling back to collection listener:', err);
        if (!fallbackUnsub) {
          fallbackUnsub = onSnapshot(
            collection(db, 'sessions'),
            (fbSnap) => applySnapshotDocs(fbSnap.docs),
            (fbErr) => {
              console.error('[useCoachScheduleSlots] Sessions listener error:', fbErr);
              setError(fbErr?.message || 'Failed to load coach schedule slots.');
              setLoading(false);
            }
          );
        }
      }
    );

    return () => {
      unsub();
      if (fallbackUnsub) fallbackUnsub();
    };
  }, [
    coach?.id,
    coach?.userId,
    coach?.coachId,
    coach?.coachDocId,
    coach?.name,
    queryStartIso,
    queryEndIso,
  ]);

  const allLoadedSessions = useMemo(() => {
    const mergedMap = new Map<string, CoachCalendarSlotSession>();
    for (const s of remoteSessions) {
      if (optimisticDeletedIds[s.id]) continue;
      mergedMap.set(s.id, s);
    }
    for (const [id, opt] of Object.entries(optimisticUpserts)) {
      if (optimisticDeletedIds[id]) continue;
      mergedMap.set(id, opt);
    }
    return Array.from(mergedMap.values()).sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      return (parseTimeToMinutes(a.time) ?? 0) - (parseTimeToMinutes(b.time) ?? 0);
    });
  }, [remoteSessions, optimisticUpserts, optimisticDeletedIds]);

  const sessions = useMemo(
    () =>
      allLoadedSessions.filter(
        (s) => s.date >= rangeStartIso && s.date <= rangeEndIso
      ),
    [allLoadedSessions, rangeStartIso, rangeEndIso]
  );

  const sessionsByDate = useMemo(() => {
    const map: Record<string, CoachCalendarSlotSession[]> = {};
    for (const s of sessions) {
      const bucket = map[s.date] || (map[s.date] = []);
      bucket.push(s);
    }
    return map;
  }, [sessions]);

  const sessionsBySlotKey = useMemo(() => {
    const map: Record<string, CoachCalendarSlotSession[]> = {};
    for (const s of sessions) {
      const mins = parseTimeToMinutes(s.time) ?? 9 * 60;
      const hourBucket = `${String(Math.floor(mins / 60)).padStart(2, '0')}:00`;
      const key = `${s.date}_${hourBucket}`;
      const bucket = map[key] || (map[key] = []);
      bucket.push(s);
    }
    return map;
  }, [sessions]);

  const weekDays = useMemo(
    () => buildWeekDays(anchorIso, weekStartsOn, effectiveWorkingHoursInput),
    [anchorIso, weekStartsOn, effectiveWorkingHoursInput]
  );

  const monthGrid = useMemo(
    () => buildMonthGrid(anchorIso, effectiveWorkingHoursInput, allLoadedSessions, weekStartsOn),
    [anchorIso, effectiveWorkingHoursInput, allLoadedSessions, weekStartsOn]
  );

  const timeAxis = useMemo(() => buildTimeAxis(6, 22), []);

  const placeClientInSlot = useCallback(
    async ({
      client,
      dateIso,
      timeHHmm,
      durationMinutes = 60,
      notes = '',
      packageName,
      allowOverlap = true,
    }: PlaceClientInSlotInput): Promise<CoachCalendarSlotSession | null> => {
      if (!coach) {
        toast.error('Select a coach before scheduling a session.');
        return null;
      }

      const clientFields = extractClientFields(client);
      if (!clientFields.id) {
        toast.error('Invalid client selected.');
        return null;
      }

      const cleanDate = toDateIsoLocal(dateIso);
      const cleanTime = normalizeTimeHHmm(timeHHmm, '09:00');
      const dur = Math.max(15, Math.round(durationMinutes || 60));
      const endTime = addMinutesToHHmm(cleanTime, dur);

      if (!cleanDate) {
        toast.error('Invalid target date.');
        return null;
      }

      const conflict = detectSlotConflict(allLoadedSessions, cleanDate, cleanTime, dur);
      if (!allowOverlap && conflict.hasConflict) {
        const names = conflict.conflictingSessions.map((s) => s.clientName).join(', ');
        toast.error(`Slot conflict with ${names} on ${cleanDate} at ${formatTime12h(cleanTime)}.`);
        return null;
      }

      const withinShift = isSlotWithinWorkingHours(
        effectiveWorkingHoursInput,
        cleanDate,
        cleanTime,
        dur
      );

      const newSessionRef = doc(collection(db, 'sessions'));
      const sessionId = newSessionRef.id;
      const primaryCoachId = coach.userId || coach.id;
      const resolvedPkgName = packageName ?? clientFields.packageName;
      const cleanNotes = notes.trim();
      const nowIso = new Date().toISOString();

      const optimisticSession: CoachCalendarSlotSession = {
        id: sessionId,
        coachId: primaryCoachId,
        coachName: coach.name,
        ...(coach.coachDocId || coach.id ? { coachDocId: coach.coachDocId || coach.id } : {}),
        ...(coach.userId ? { coachUserId: coach.userId } : {}),
        ...(coach.coachId ? { coachCustomId: coach.coachId } : {}),
        clientId: clientFields.id,
        clientName: clientFields.name,
        memberId: clientFields.memberId,
        ...(clientFields.phone ? { clientPhone: clientFields.phone } : {}),
        date: cleanDate,
        time: cleanTime,
        endTime,
        durationMinutes: dur,
        status: 'Scheduled',
        ...(cleanNotes ? { notes: cleanNotes } : {}),
        ...(resolvedPkgName ? { packageName: resolvedPkgName } : {}),
        branch: clientFields.branch,
        type: '1-on-1',
      };

      setOptimisticUpserts((prev) => ({ ...prev, [sessionId]: optimisticSession }));
      setSavingSessionId(sessionId);

      try {
        const firestorePayload: Record<string, any> = {
          coachId: primaryCoachId,
          coachUid: coach.userId || primaryCoachId,
          trainerId: primaryCoachId,
          coachDocId: coach.coachDocId || coach.id,
          coachCustomId: coach.coachId || '',
          coachUserId: coach.userId || '',
          coachName: coach.name,
          trainerName: coach.name,
          clientId: clientFields.id,
          clientName: clientFields.name,
          memberId: clientFields.memberId,
          clientPhone: clientFields.phone,
          date: cleanDate,
          time: cleanTime,
          startTime: cleanTime,
          endTime,
          duration: dur,
          durationMinutes: dur,
          status: 'Scheduled',
          type: '1-on-1',
          branch: clientFields.branch,
          notes: cleanNotes,
          ...(resolvedPkgName ? { packageName: resolvedPkgName } : {}),
          createdBy: authorName,
          skipConflictCheck: true,
          createdAt: nowIso,
          updatedAt: nowIso,
        };

        await setDoc(newSessionRef, firestorePayload);

        const timeLabel = formatTime12h(cleanTime);
        if (conflict.hasConflict) {
          const otherNames = conflict.conflictingSessions.map((s) => s.clientName).join(', ');
          toast.warning(
            `Scheduled ${clientFields.name} at ${timeLabel} (overlaps with ${otherNames})`
          );
        } else if (!withinShift) {
          toast.success(`Scheduled ${clientFields.name} at ${timeLabel} (off-shift slot)`);
        } else {
          toast.success(`Scheduled ${clientFields.name} on ${cleanDate} at ${timeLabel}`);
        }

        return optimisticSession;
      } catch (err: any) {
        console.error('[useCoachScheduleSlots] Failed placing client in slot:', err);
        setOptimisticUpserts((prev) => {
          const next = { ...prev };
          delete next[sessionId];
          return next;
        });
        toast.error(err?.message || 'Could not schedule session.');
        return null;
      } finally {
        setSavingSessionId(null);
      }
    },
    [coach, allLoadedSessions, effectiveWorkingHoursInput, authorName]
  );

  const moveSessionToSlot = useCallback(
    async ({
      sessionId,
      targetDateIso,
      targetTimeHHmm,
      durationMinutes,
      allowOverlap = true,
    }: MoveSessionToSlotInput): Promise<CoachCalendarSlotSession | null> => {
      const existing = allLoadedSessions.find((s) => s.id === sessionId);
      if (!existing) {
        toast.error('Session not found.');
        return null;
      }

      const cleanDate = toDateIsoLocal(targetDateIso);
      const cleanTime = normalizeTimeHHmm(targetTimeHHmm, existing.time);
      const dur = Math.max(15, Math.round(durationMinutes ?? existing.durationMinutes ?? 60));
      const endTime = addMinutesToHHmm(cleanTime, dur);

      if (
        cleanDate === existing.date &&
        cleanTime === existing.time &&
        dur === existing.durationMinutes
      ) {
        return existing;
      }

      const conflict = detectSlotConflict(allLoadedSessions, cleanDate, cleanTime, dur, sessionId);
      if (!allowOverlap && conflict.hasConflict) {
        const names = conflict.conflictingSessions.map((s) => s.clientName).join(', ');
        toast.error(`Cannot move: overlaps with ${names} at ${formatTime12h(cleanTime)}.`);
        return null;
      }

      const updatedSession: CoachCalendarSlotSession = {
        ...existing,
        date: cleanDate,
        time: cleanTime,
        endTime,
        durationMinutes: dur,
      };

      const prevOptimistic = optimisticUpserts[sessionId];
      setOptimisticUpserts((prev) => ({ ...prev, [sessionId]: updatedSession }));
      setSavingSessionId(sessionId);

      try {
        const nowIso = new Date().toISOString();
        await updateDoc(doc(db, 'sessions', sessionId), {
          date: cleanDate,
          time: cleanTime,
          startTime: cleanTime,
          endTime,
          duration: dur,
          durationMinutes: dur,
          skipConflictCheck: true,
          updatedAt: nowIso,
        });

        const timeLabel = formatTime12h(cleanTime);
        if (conflict.hasConflict) {
          const otherNames = conflict.conflictingSessions.map((s) => s.clientName).join(', ');
          toast.warning(
            `Moved ${existing.clientName} to ${cleanDate} at ${timeLabel} (overlaps with ${otherNames})`
          );
        } else {
          toast.success(`Rescheduled ${existing.clientName} to ${cleanDate} at ${timeLabel}`);
        }

        return updatedSession;
      } catch (err: any) {
        console.error('[useCoachScheduleSlots] Failed rescheduling session:', err);
        setOptimisticUpserts((prev) => {
          const next = { ...prev };
          if (prevOptimistic) {
            next[sessionId] = prevOptimistic;
          } else {
            delete next[sessionId];
          }
          return next;
        });
        toast.error(err?.message || 'Could not reschedule session.');
        return null;
      } finally {
        setSavingSessionId(null);
      }
    },
    [allLoadedSessions, optimisticUpserts]
  );

  const updateSessionDetails = useCallback(
    async ({
      sessionId,
      status,
      dateIso,
      timeHHmm,
      durationMinutes,
      notes,
    }: UpdateSessionDetailsInput): Promise<CoachCalendarSlotSession | null> => {
      const existing = allLoadedSessions.find((s) => s.id === sessionId);
      if (!existing) {
        toast.error('Session not found.');
        return null;
      }

      const nextDate = dateIso ? toDateIsoLocal(dateIso) : existing.date;
      const nextTime = timeHHmm ? normalizeTimeHHmm(timeHHmm, existing.time) : existing.time;
      const nextDuration = Math.max(
        15,
        Math.round(durationMinutes ?? existing.durationMinutes ?? 60)
      );
      const nextEndTime = addMinutesToHHmm(nextTime, nextDuration);
      const nextStatus = status ? normalizeCalendarSessionStatus(status) : existing.status;
      const nextNotes = notes !== undefined ? notes.trim() : existing.notes;

      const updatedSession: CoachCalendarSlotSession = {
        ...existing,
        date: nextDate,
        time: nextTime,
        endTime: nextEndTime,
        durationMinutes: nextDuration,
        status: nextStatus,
        ...(nextNotes ? { notes: nextNotes } : { notes: undefined }),
      };

      const prevOptimistic = optimisticUpserts[sessionId];
      setOptimisticUpserts((prev) => ({ ...prev, [sessionId]: updatedSession }));
      setSavingSessionId(sessionId);

      try {
        const nowIso = new Date().toISOString();
        const statusChanged = status !== undefined && nextStatus !== existing.status;
        const fieldsChanged =
          nextDate !== existing.date ||
          nextTime !== existing.time ||
          nextDuration !== existing.durationMinutes ||
          notes !== undefined;

        if (statusChanged) {
          const firestoreStatus = toFirestoreSessionStatus(nextStatus);
          try {
            await updatePTSessionStatus(sessionId, firestoreStatus, {
              authorName,
              authorId,
            });
          } catch (txErr) {
            console.warn(
              '[useCoachScheduleSlots] Falling back to direct session status update:',
              txErr
            );
            await updateDoc(doc(db, 'sessions', sessionId), {
              status: firestoreStatus,
              updatedAt: nowIso,
            });
          }
        }

        if (fieldsChanged) {
          const patch: Record<string, any> = {
            date: nextDate,
            time: nextTime,
            startTime: nextTime,
            endTime: nextEndTime,
            duration: nextDuration,
            durationMinutes: nextDuration,
            skipConflictCheck: true,
            updatedAt: nowIso,
          };
          if (notes !== undefined) {
            patch.notes = nextNotes || '';
          }
          await updateDoc(doc(db, 'sessions', sessionId), patch);
        }

        toast.success(`Updated session for ${existing.clientName}`);
        return updatedSession;
      } catch (err: any) {
        console.error('[useCoachScheduleSlots] Failed updating session details:', err);
        setOptimisticUpserts((prev) => {
          const next = { ...prev };
          if (prevOptimistic) {
            next[sessionId] = prevOptimistic;
          } else {
            delete next[sessionId];
          }
          return next;
        });
        toast.error(err?.message || 'Could not update session.');
        return null;
      } finally {
        setSavingSessionId(null);
      }
    },
    [allLoadedSessions, optimisticUpserts, authorName, authorId]
  );

  const deleteScheduledSession = useCallback(
    async (sessionId: string): Promise<boolean> => {
      const existing = allLoadedSessions.find((s) => s.id === sessionId);
      setOptimisticDeletedIds((prev) => ({ ...prev, [sessionId]: true }));
      setSavingSessionId(sessionId);

      try {
        await deleteDoc(doc(db, 'sessions', sessionId));
        toast.success(
          existing
            ? `Removed ${existing.clientName} from ${existing.date} (${formatTime12h(existing.time)})`
            : 'Removed scheduled slot'
        );
        return true;
      } catch (err: any) {
        console.error('[useCoachScheduleSlots] Failed deleting scheduled session:', err);
        setOptimisticDeletedIds((prev) => {
          const next = { ...prev };
          delete next[sessionId];
          return next;
        });
        toast.error(err?.message || 'Could not remove scheduled slot.');
        return false;
      } finally {
        setSavingSessionId(null);
      }
    },
    [allLoadedSessions]
  );

  return {
    sessions,
    allLoadedSessions,
    sessionsByDate,
    sessionsBySlotKey,
    weekDays,
    monthGrid,
    timeAxis,
    workingHours,
    rawScheduleDoc,
    rangeStartIso,
    rangeEndIso,
    loading,
    savingSessionId,
    error,
    placeClientInSlot,
    moveSessionToSlot,
    updateSessionDetails,
    deleteScheduledSession,
  };
}
