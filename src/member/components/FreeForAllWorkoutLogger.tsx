import React, { useEffect, useMemo, useState } from 'react';
import { addDoc, collection, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '../../firebase';
import { Client } from '../../types';
import { FULL_EXERCISE_CATALOG } from '../../data/exerciseLibraryData';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  BookmarkPlus,
  Check,
  Clock,
  Dumbbell,
  Flame,
  History,
  Plus,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Trophy,
} from 'lucide-react';
import { toast } from 'sonner';
import { triggerHaptic } from '../../utils/haptics';
import {
  useOptionalWorkoutTimer,
  WorkoutTimerLogDraft,
} from '../contexts/WorkoutTimerContext';

export type ExerciseTrackingMode = 'weight_reps' | 'reps_only' | 'time' | 'distance';

export interface FreestyleSetEntry {
  setNumber: number;
  type: 'Working';
  weightKg: number;
  reps: number;
  durationSec?: number;
  distanceMeters?: number;
  completed: boolean;
}

export interface FreestyleExerciseEntry {
  id: string;
  name: string;
  category: string;
  trackingMode: ExerciseTrackingMode;
  sets: FreestyleSetEntry[];
}

interface SavedFreestyleTemplate {
  id: string;
  title: string;
  styleTag: string;
  exercises: Array<{
    name: string;
    category: string;
    trackingMode: ExerciseTrackingMode;
    setsCount: number;
    defaultWeightKg: number;
    defaultReps: number;
    defaultDurationSec: number;
    defaultDistanceMeters: number;
  }>;
}

const WORKOUT_STYLES = [
  'Free-For-All',
  'Strength',
  'Hypertrophy',
  'EMOM',
  'AMRAP',
  'Tabata',
  'Boxing / MMA',
  'Cardio / Run',
  'Conditioning',
  'Mobility',
];

const TRACKING_MODES: Array<{ id: ExerciseTrackingMode; label: string }> = [
  { id: 'weight_reps', label: 'kg × reps' },
  { id: 'reps_only', label: 'Reps only' },
  { id: 'time', label: 'Time (sec)' },
  { id: 'distance', label: 'Distance (m)' },
];

interface FreeForAllWorkoutLoggerProps {
  client: Client | null;
  initialDraft?: WorkoutTimerLogDraft | null;
  onConsumeDraft?: () => void;
}

export const FreeForAllWorkoutLogger: React.FC<FreeForAllWorkoutLoggerProps> = ({
  client,
  initialDraft,
  onConsumeDraft,
}) => {
  const timerCtx = useOptionalWorkoutTimer();
  const storageScope = client?.id || 'guest';
  const templatesKey = `inzan_custom_workout_templates_${storageScope}`;
  const localLogsKey = `inzan_custom_workout_logs_${storageScope}`;

  const [title, setTitle] = useState('My Custom Session');
  const [styleTag, setStyleTag] = useState('Free-For-All');
  const [durationMinutes, setDurationMinutes] = useState('35');
  const [roundsCompleted, setRoundsCompleted] = useState('');
  const [rpe, setRpe] = useState(8);
  const [notes, setNotes] = useState('');
  const [exercises, setExercises] = useState<FreestyleExerciseEntry[]>([]);
  const [exerciseInput, setExerciseInput] = useState('');
  const [historyFilter, setHistoryFilter] = useState('');
  const [saving, setSaving] = useState(false);

  const [savedTemplates, setSavedTemplates] = useState<SavedFreestyleTemplate[]>(() => {
    try {
      const raw = localStorage.getItem(templatesKey);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  const [localHistory, setLocalHistory] = useState<any[]>(() => {
    try {
      const raw = localStorage.getItem(localLogsKey);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [remoteLogs, setRemoteLogs] = useState<any[]>([]);

  // Apply timer draft when arriving from WorkoutTimerSuite
  useEffect(() => {
    if (!initialDraft) return;
    setTitle(initialDraft.title);
    setStyleTag(initialDraft.styleTag || 'Conditioning');
    setDurationMinutes(String(Math.max(1, Math.round(initialDraft.durationSec / 60))));
    if (initialDraft.roundsCompleted > 0) {
      setRoundsCompleted(String(initialDraft.roundsCompleted));
    }
    setNotes((prev) =>
      prev ? `${initialDraft.notes}\n${prev}` : initialDraft.notes
    );
    onConsumeDraft?.();
  }, [initialDraft, onConsumeDraft]);

  // Listen to member performance history
  useEffect(() => {
    if (!client?.id) return;
    const q = query(collection(db, 'clientPerformance'), where('clientId', '==', client.id));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        rows.sort((a: any, b: any) =>
          String(b.createdAt || b.date || '').localeCompare(String(a.createdAt || a.date || ''))
        );
        setRemoteLogs(rows);
      },
      () => {}
    );
    return () => unsub();
  }, [client?.id]);

  const combinedLogs = useMemo(() => {
    const byId = new Map<string, any>();
    [...remoteLogs, ...localHistory].forEach((entry) => {
      if (entry?.id && !byId.has(entry.id)) {
        byId.set(entry.id, entry);
      }
    });
    return Array.from(byId.values()).sort((a, b) =>
      String(b.createdAt || b.date || '').localeCompare(String(a.createdAt || a.date || ''))
    );
  }, [remoteLogs, localHistory]);

  // Personal Record lookup across all logged sessions
  const personalBests = useMemo(() => {
    const map = new Map<string, { weightKg: number; reps: number }>();
    combinedLogs.forEach((log) => {
      if (!Array.isArray(log.exercises)) return;
      log.exercises.forEach((ex: any) => {
        const key = String(ex.name || '').trim().toLowerCase();
        if (!key || !Array.isArray(ex.sets)) return;
        ex.sets.forEach((s: any) => {
          const w = Number(s.weightKg) || 0;
          const r = Number(s.reps) || 0;
          const curr = map.get(key);
          if (!curr || w > curr.weightKg || (w === curr.weightKg && r > curr.reps)) {
            map.set(key, { weightKg: w, reps: r });
          }
        });
      });
    });
    return map;
  }, [combinedLogs]);

  const catalogMatches = useMemo(() => {
    const q = exerciseInput.trim().toLowerCase();
    if (!q) return [];
    return FULL_EXERCISE_CATALOG.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
    ).slice(0, 6);
  }, [exerciseInput]);

  const handleAddExercise = (
    name: string,
    category = 'Custom',
    defaultMode: ExerciseTrackingMode = 'weight_reps'
  ) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    triggerHaptic('selection');
    const prevPr = personalBests.get(trimmed.toLowerCase());
    const inferTimeOnly = /plank|hold|sprint|run|row|bike|skip|rope|hang|stretch/i.test(trimmed);
    const trackingMode: ExerciseTrackingMode =
      defaultMode !== 'weight_reps'
        ? defaultMode
        : inferTimeOnly
        ? 'time'
        : 'weight_reps';

    const newEntry: FreestyleExerciseEntry = {
      id: `ex-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: trimmed,
      category,
      trackingMode,
      sets: [
        {
          setNumber: 1,
          type: 'Working',
          weightKg: prevPr?.weightKg || (trackingMode === 'weight_reps' ? 20 : 0),
          reps: prevPr?.reps || (trackingMode === 'reps_only' || trackingMode === 'weight_reps' ? 10 : 0),
          durationSec: trackingMode === 'time' ? 60 : 0,
          distanceMeters: trackingMode === 'distance' ? 400 : 0,
          completed: true,
        },
        {
          setNumber: 2,
          type: 'Working',
          weightKg: prevPr?.weightKg || (trackingMode === 'weight_reps' ? 20 : 0),
          reps: prevPr?.reps || (trackingMode === 'reps_only' || trackingMode === 'weight_reps' ? 10 : 0),
          durationSec: trackingMode === 'time' ? 60 : 0,
          distanceMeters: trackingMode === 'distance' ? 400 : 0,
          completed: true,
        },
        {
          setNumber: 3,
          type: 'Working',
          weightKg: prevPr?.weightKg || (trackingMode === 'weight_reps' ? 20 : 0),
          reps: prevPr?.reps || (trackingMode === 'reps_only' || trackingMode === 'weight_reps' ? 10 : 0),
          durationSec: trackingMode === 'time' ? 60 : 0,
          distanceMeters: trackingMode === 'distance' ? 400 : 0,
          completed: false,
        },
      ],
    };
    setExercises((prev) => [...prev, newEntry]);
    setExerciseInput('');
  };

  const handleUpdateSet = (
    exId: string,
    setIdx: number,
    patch: Partial<FreestyleSetEntry>
  ) => {
    setExercises((prev) =>
      prev.map((ex) => {
        if (ex.id !== exId) return ex;
        const nextSets = ex.sets.map((s, idx) => (idx === setIdx ? { ...s, ...patch } : s));
        return { ...ex, sets: nextSets };
      })
    );
  };

  const handleAddSet = (exId: string) => {
    triggerHaptic('light');
    setExercises((prev) =>
      prev.map((ex) => {
        if (ex.id !== exId) return ex;
        const last = ex.sets[ex.sets.length - 1];
        return {
          ...ex,
          sets: [
            ...ex.sets,
            {
              setNumber: ex.sets.length + 1,
              type: 'Working',
              weightKg: last?.weightKg ?? 0,
              reps: last?.reps ?? 10,
              durationSec: last?.durationSec ?? 45,
              distanceMeters: last?.distanceMeters ?? 200,
              completed: true,
            },
          ],
        };
      })
    );
  };

  const handleRemoveSet = (exId: string, setIdx: number) => {
    triggerHaptic('light');
    setExercises((prev) =>
      prev.map((ex) => {
        if (ex.id !== exId) return ex;
        const filtered = ex.sets
          .filter((_, idx) => idx !== setIdx)
          .map((s, idx) => ({ ...s, setNumber: idx + 1 }));
        return { ...ex, sets: filtered };
      })
    );
  };

  const handleSaveTemplate = () => {
    if (exercises.length === 0) {
      toast.error('Add at least one exercise before saving a routine template.');
      return;
    }
    triggerHaptic('medium');
    const tpl: SavedFreestyleTemplate = {
      id: `tpl-${Date.now()}`,
      title: title.trim() || 'Custom Routine',
      styleTag,
      exercises: exercises.map((ex) => ({
        name: ex.name,
        category: ex.category,
        trackingMode: ex.trackingMode,
        setsCount: ex.sets.length,
        defaultWeightKg: ex.sets[0]?.weightKg ?? 0,
        defaultReps: ex.sets[0]?.reps ?? 10,
        defaultDurationSec: ex.sets[0]?.durationSec ?? 60,
        defaultDistanceMeters: ex.sets[0]?.distanceMeters ?? 200,
      })),
    };
    const next = [tpl, ...savedTemplates].slice(0, 12);
    setSavedTemplates(next);
    try {
      localStorage.setItem(templatesKey, JSON.stringify(next));
    } catch {}
    toast.success(`Saved routine "${tpl.title}" for 1-tap reuse.`);
  };

  const handleLoadTemplate = (tpl: SavedFreestyleTemplate) => {
    triggerHaptic('selection');
    setTitle(tpl.title);
    setStyleTag(tpl.styleTag);
    setExercises(
      tpl.exercises.map((ex, idx) => ({
        id: `ex-${Date.now()}-${idx}`,
        name: ex.name,
        category: ex.category,
        trackingMode: ex.trackingMode,
        sets: Array.from({ length: Math.max(1, ex.setsCount) }, (_, sIdx) => ({
          setNumber: sIdx + 1,
          type: 'Working',
          weightKg: ex.defaultWeightKg,
          reps: ex.defaultReps,
          durationSec: ex.defaultDurationSec,
          distanceMeters: ex.defaultDistanceMeters,
          completed: true,
        })),
      }))
    );
    toast.success(`Loaded "${tpl.title}"`);
  };

  const handleRepeatLog = (log: any) => {
    triggerHaptic('selection');
    setTitle(log.title || 'Repeated Workout');
    setStyleTag(log.styleTag || 'Free-For-All');
    if (Array.isArray(log.exercises)) {
      setExercises(
        log.exercises.map((ex: any, idx: number) => ({
          id: `ex-${Date.now()}-${idx}`,
          name: ex.name || 'Exercise',
          category: ex.category || 'Custom',
          trackingMode: ex.trackingMode || 'weight_reps',
          sets: (Array.isArray(ex.sets) ? ex.sets : []).map((s: any, sIdx: number) => ({
            setNumber: sIdx + 1,
            type: 'Working',
            weightKg: Number(s.weightKg) || 0,
            reps: Number(s.reps) || 0,
            durationSec: Number(s.durationSec) || 0,
            distanceMeters: Number(s.distanceMeters) || 0,
            completed: true,
          })),
        }))
      );
    }
    toast.success('Workout loaded into builder — beat your last numbers!');
  };

  const totals = useMemo(() => {
    let sets = 0;
    let reps = 0;
    let volumeKg = 0;
    exercises.forEach((ex) => {
      ex.sets.forEach((s) => {
        if (!s.completed) return;
        sets += 1;
        reps += Number(s.reps) || 0;
        volumeKg += (Number(s.weightKg) || 0) * (Number(s.reps) || 0);
      });
    });
    return { sets, reps, volumeKg: Math.round(volumeKg) };
  }, [exercises]);

  const handleSaveWorkout = async () => {
    if (exercises.length === 0 && !notes.trim() && !roundsCompleted) {
      toast.error('Add at least one exercise, round count, or note to log.');
      return;
    }
    setSaving(true);
    try {
      const nowIso = new Date().toISOString();
      const payload: any = {
        clientId: client?.id || 'guest',
        clientName: client?.name || 'Member',
        title: title.trim() || 'Free-For-All Workout',
        styleTag,
        date: nowIso.slice(0, 10),
        createdAt: nowIso,
        loggedBy: 'Member Self-Log',
        durationMinutes: Math.max(1, Number(durationMinutes) || 30),
        roundsCompleted: roundsCompleted ? Number(roundsCompleted) : null,
        rpe,
        totalVolumeKg: totals.volumeKg,
        totalSets: totals.sets,
        totalReps: totals.reps,
        notes: notes.trim(),
        exercises: exercises.map((ex) => ({
          id: ex.id,
          name: ex.name,
          category: ex.category,
          trackingMode: ex.trackingMode,
          sets: ex.sets.filter((s) => s.completed),
        })),
      };

      let docId = `local-${Date.now()}`;
      if (client?.id) {
        try {
          const ref = await addDoc(collection(db, 'clientPerformance'), payload);
          docId = ref.id;
        } catch {
          // Local cache persists seamlessly even offline
        }
      }

      const savedRow = { id: docId, ...payload };
      const nextLocal = [savedRow, ...localHistory].slice(0, 40);
      setLocalHistory(nextLocal);
      try {
        localStorage.setItem(localLogsKey, JSON.stringify(nextLocal));
      } catch {}

      triggerHaptic('success');
      timerCtx?.flashIslandNotice('Workout Saved!', 'success');
      toast.success('Workout logged to your personal progress history!');
      setNotes('');
    } finally {
      setSaving(false);
    }
  };

  const filteredLogs = useMemo(() => {
    const q = historyFilter.trim().toLowerCase();
    if (!q) return combinedLogs.slice(0, 15);
    return combinedLogs
      .filter((log) => {
        const t = String(log.title || '').toLowerCase();
        const s = String(log.styleTag || '').toLowerCase();
        const exNames = Array.isArray(log.exercises)
          ? log.exercises.map((e: any) => String(e.name || '').toLowerCase()).join(' ')
          : '';
        return t.includes(q) || s.includes(q) || exNames.includes(q);
      })
      .slice(0, 15);
  }, [combinedLogs, historyFilter]);

  return (
    <div className="space-y-4">
      {/* Free-For-All Builder Card */}
      <Card className="border border-border/70 bg-card rounded-3xl shadow-sm">
        <CardContent className="p-3.5 min-[390px]:p-5 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-base min-[390px]:text-lg font-black tracking-tight flex items-center gap-2">
                <Sparkles className="h-4.5 w-4.5 text-primary shrink-0" />
                Free-For-All Workout Log
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Build your own session, mix any exercise or style, and track every PR &amp; progress metric.
              </p>
            </div>
            {exercises.length > 0 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleSaveTemplate}
                className="h-8 px-2.5 rounded-xl text-[11px] font-bold gap-1 shrink-0"
              >
                <BookmarkPlus className="h-3.5 w-3.5" /> Save Routine
              </Button>
            )}
          </div>

          {/* Title + Duration + Rounds */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            <div className="sm:col-span-2">
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Workout title (e.g. Push Day + Finisher)"
                className="h-10 rounded-xl font-semibold text-sm"
              />
            </div>
            <div className="grid grid-cols-2 sm:col-span-2 gap-2">
              <div className="relative">
                <Input
                  type="number"
                  inputMode="numeric"
                  value={durationMinutes}
                  onChange={(e) => setDurationMinutes(e.target.value)}
                  placeholder="Min"
                  className="h-10 rounded-xl font-mono font-bold text-sm pr-10"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-bold text-muted-foreground">
                  MIN
                </span>
              </div>
              <div className="relative">
                <Input
                  type="number"
                  inputMode="numeric"
                  value={roundsCompleted}
                  onChange={(e) => setRoundsCompleted(e.target.value)}
                  placeholder="Rounds"
                  className="h-10 rounded-xl font-mono font-bold text-sm pr-11"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-bold text-muted-foreground">
                  RDS
                </span>
              </div>
            </div>
          </div>

          {/* Style Chips */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {WORKOUT_STYLES.map((style) => {
              const active = styleTag === style;
              return (
                <button
                  key={style}
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    setStyleTag(style);
                  }}
                  className={`px-3 py-1.5 rounded-full text-[11px] font-bold whitespace-nowrap border touch-manipulation active:scale-95 transition-[transform,background-color,color,border-color] duration-150 ${
                    active
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'bg-background text-muted-foreground border-border/70 hover:text-foreground'
                  }`}
                >
                  {style}
                </button>
              );
            })}
          </div>

          {/* Search Catalog OR Add Any Free Exercise */}
          <div className="space-y-2">
            <div className="flex gap-2">
              <div className="relative flex-1 min-w-0">
                <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <Input
                  value={exerciseInput}
                  onChange={(e) => setExerciseInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && exerciseInput.trim()) {
                      e.preventDefault();
                      handleAddExercise(exerciseInput);
                    }
                  }}
                  placeholder="Search library OR type any custom move..."
                  className="h-10 pl-9 rounded-xl text-sm"
                />
              </div>
              <Button
                type="button"
                disabled={!exerciseInput.trim()}
                onClick={() => handleAddExercise(exerciseInput)}
                className="h-10 px-3.5 rounded-xl font-bold text-xs gap-1 shrink-0"
              >
                <Plus className="h-4 w-4" /> Add
              </Button>
            </div>

            {catalogMatches.length > 0 && (
              <div className="flex flex-wrap gap-1.5 p-2 rounded-xl bg-muted/40 border border-border/60">
                {catalogMatches.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleAddExercise(item.name, item.category)}
                    className="px-2.5 py-1 rounded-lg bg-card border border-border/70 hover:border-primary/50 text-[11px] font-semibold text-foreground flex items-center gap-1 touch-manipulation active:scale-95 transition-transform"
                  >
                    <Plus className="h-3 w-3 text-primary" />
                    <span>{item.name}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Exercise Cards with Per-Set Inputs */}
          {exercises.length > 0 && (
            <div className="space-y-3">
              {exercises.map((ex) => {
                const best = personalBests.get(ex.name.toLowerCase());
                return (
                  <div
                    key={ex.id}
                    className="rounded-2xl border border-border/70 bg-background/60 p-3 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <h4 className="font-bold text-sm text-foreground truncate">{ex.name}</h4>
                          {best && best.weightKg > 0 && (
                            <Badge variant="outline" className="text-[10px] font-bold border-amber-500/40 text-amber-500">
                              PR {best.weightKg}kg × {best.reps}
                            </Badge>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-1 mt-1.5">
                          {TRACKING_MODES.map((m) => (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => {
                                triggerHaptic('selection');
                                setExercises((prev) =>
                                  prev.map((item) =>
                                    item.id === ex.id ? { ...item, trackingMode: m.id } : item
                                  )
                                );
                              }}
                              className={`px-2 py-0.5 rounded-md text-[10px] font-bold border transition-colors ${
                                ex.trackingMode === m.id
                                  ? 'bg-primary/15 text-primary border-primary/40'
                                  : 'bg-muted/50 text-muted-foreground border-transparent'
                              }`}
                            >
                              {m.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('light');
                          setExercises((prev) => prev.filter((item) => item.id !== ex.id));
                        }}
                        aria-label={`Remove ${ex.name}`}
                        className="h-7 w-7 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10 flex items-center justify-center shrink-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    {/* Sets Table */}
                    <div className="space-y-1.5">
                      {ex.sets.map((s, sIdx) => (
                        <div key={sIdx} className="flex items-center gap-1.5">
                          <span className="w-6 text-center font-mono text-xs font-bold text-muted-foreground shrink-0">
                            #{s.setNumber}
                          </span>

                          {ex.trackingMode === 'weight_reps' && (
                            <>
                              <div className="relative flex-1 min-w-0">
                                <Input
                                  type="number"
                                  inputMode="decimal"
                                  value={s.weightKg || ''}
                                  onChange={(e) =>
                                    handleUpdateSet(ex.id, sIdx, {
                                      weightKg: Number(e.target.value) || 0,
                                    })
                                  }
                                  placeholder="0"
                                  className="h-9 rounded-xl font-mono text-xs font-bold pr-7"
                                />
                                <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground">
                                  kg
                                </span>
                              </div>
                              <div className="relative flex-1 min-w-0">
                                <Input
                                  type="number"
                                  inputMode="numeric"
                                  value={s.reps || ''}
                                  onChange={(e) =>
                                    handleUpdateSet(ex.id, sIdx, {
                                      reps: Number(e.target.value) || 0,
                                    })
                                  }
                                  placeholder="0"
                                  className="h-9 rounded-xl font-mono text-xs font-bold pr-9"
                                />
                                <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground">
                                  reps
                                </span>
                              </div>
                            </>
                          )}

                          {ex.trackingMode === 'reps_only' && (
                            <div className="relative flex-1 min-w-0">
                              <Input
                                type="number"
                                inputMode="numeric"
                                value={s.reps || ''}
                                onChange={(e) =>
                                  handleUpdateSet(ex.id, sIdx, {
                                    reps: Number(e.target.value) || 0,
                                  })
                                }
                                placeholder="0"
                                className="h-9 rounded-xl font-mono text-xs font-bold pr-10"
                              />
                              <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground">
                                reps
                              </span>
                            </div>
                          )}

                          {ex.trackingMode === 'time' && (
                            <div className="relative flex-1 min-w-0">
                              <Input
                                type="number"
                                inputMode="numeric"
                                value={s.durationSec || ''}
                                onChange={(e) =>
                                  handleUpdateSet(ex.id, sIdx, {
                                    durationSec: Number(e.target.value) || 0,
                                  })
                                }
                                placeholder="60"
                                className="h-9 rounded-xl font-mono text-xs font-bold pr-9"
                              />
                              <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground">
                                sec
                              </span>
                            </div>
                          )}

                          {ex.trackingMode === 'distance' && (
                            <>
                              <div className="relative flex-1 min-w-0">
                                <Input
                                  type="number"
                                  inputMode="numeric"
                                  value={s.distanceMeters || ''}
                                  onChange={(e) =>
                                    handleUpdateSet(ex.id, sIdx, {
                                      distanceMeters: Number(e.target.value) || 0,
                                    })
                                  }
                                  placeholder="400"
                                  className="h-9 rounded-xl font-mono text-xs font-bold pr-6"
                                />
                                <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground">
                                  m
                                </span>
                              </div>
                              <div className="relative flex-1 min-w-0">
                                <Input
                                  type="number"
                                  inputMode="numeric"
                                  value={s.durationSec || ''}
                                  onChange={(e) =>
                                    handleUpdateSet(ex.id, sIdx, {
                                      durationSec: Number(e.target.value) || 0,
                                    })
                                  }
                                  placeholder="90"
                                  className="h-9 rounded-xl font-mono text-xs font-bold pr-7"
                                />
                                <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground">
                                  s
                                </span>
                              </div>
                            </>
                          )}

                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic(s.completed ? 'light' : 'success');
                              handleUpdateSet(ex.id, sIdx, { completed: !s.completed });
                            }}
                            aria-label="Toggle set completed"
                            className={`h-9 w-9 rounded-xl border flex items-center justify-center touch-manipulation active:scale-95 transition-all shrink-0 ${
                              s.completed
                                ? 'bg-emerald-600 text-white border-emerald-600'
                                : 'bg-muted/40 text-muted-foreground border-border/70'
                            }`}
                          >
                            <Check className="h-4 w-4" />
                          </button>

                          {ex.sets.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveSet(ex.id, sIdx)}
                              aria-label="Remove set"
                              className="h-8 w-7 rounded-lg text-muted-foreground hover:text-destructive flex items-center justify-center shrink-0"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() => handleAddSet(ex.id)}
                      className="text-xs font-bold text-primary hover:underline flex items-center gap-1 pt-0.5"
                    >
                      <Plus className="h-3.5 w-3.5" /> Add Set
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Notes + Intensity RPE */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-muted-foreground">Session Effort (RPE {rpe}/10)</span>
              <div className="flex items-center gap-1">
                {[6, 7, 8, 9, 10].map((val) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => {
                      triggerHaptic('selection');
                      setRpe(val);
                    }}
                    className={`h-7 w-7 rounded-lg text-xs font-bold border transition-colors ${
                      rpe === val
                        ? 'bg-primary text-primary-foreground border-primary'
                        : 'bg-background text-muted-foreground border-border/70'
                    }`}
                  >
                    {val}
                  </button>
                ))}
              </div>
            </div>
            <Input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional notes, PRs, intervals, or how you felt..."
              className="h-10 rounded-xl text-xs"
            />
          </div>

          {/* Live Totals + Submit CTA */}
          <div className="pt-2 border-t border-border/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3 text-xs tabular-nums">
              <span>
                <strong className="text-foreground">{totals.sets}</strong>{' '}
                <span className="text-muted-foreground">Sets</span>
              </span>
              <span>
                <strong className="text-foreground">{totals.reps}</strong>{' '}
                <span className="text-muted-foreground">Reps</span>
              </span>
              <span>
                <strong className="text-primary">{totals.volumeKg.toLocaleString()} kg</strong>{' '}
                <span className="text-muted-foreground">Volume</span>
              </span>
            </div>

            <Button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveWorkout()}
              className="h-11 px-5 rounded-2xl text-sm font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white gap-2 shadow-sm"
            >
              <Save className="h-4 w-4" />
              {saving ? 'Saving Log...' : 'Save Workout Log'}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Saved Personal Routines */}
      {savedTemplates.length > 0 && (
        <Card className="border border-border/60 bg-card rounded-2xl">
          <CardContent className="p-3.5 space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
              <Dumbbell className="h-3.5 w-3.5 text-primary" /> My Saved Routines
            </p>
            <div className="flex flex-wrap gap-1.5">
              {savedTemplates.map((tpl) => (
                <div
                  key={tpl.id}
                  className="inline-flex items-center rounded-xl border border-border/70 bg-muted/40 overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => handleLoadTemplate(tpl)}
                    className="px-3 py-1.5 text-xs font-bold text-foreground hover:bg-muted transition-colors"
                  >
                    {tpl.title} ({tpl.exercises.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const next = savedTemplates.filter((item) => item.id !== tpl.id);
                      setSavedTemplates(next);
                      try {
                        localStorage.setItem(templatesKey, JSON.stringify(next));
                      } catch {}
                    }}
                    aria-label={`Delete routine ${tpl.title}`}
                    className="px-2 py-1.5 text-muted-foreground hover:text-destructive border-l border-border/60"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Personal Workout History & Repeat */}
      <Card className="border border-border/60 bg-card rounded-2xl">
        <CardContent className="p-3.5 min-[390px]:p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h4 className="text-sm font-extrabold flex items-center gap-1.5">
              <History className="h-4 w-4 text-primary" />
              Personal Progress History ({combinedLogs.length})
            </h4>
            <div className="relative w-full sm:w-56">
              <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
              <Input
                value={historyFilter}
                onChange={(e) => setHistoryFilter(e.target.value)}
                placeholder="Filter by lift or style..."
                className="h-8 pl-8 rounded-xl text-xs"
              />
            </div>
          </div>

          {filteredLogs.length === 0 ? (
            <div className="text-center py-6 text-xs text-muted-foreground">
              No workouts logged yet. Log your first session above to start tracking PRs &amp; volume!
            </div>
          ) : (
            <div className="space-y-2">
              {filteredLogs.map((log) => (
                <div
                  key={log.id}
                  className="p-3 rounded-2xl border border-border/60 bg-background/50 flex flex-col gap-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <p className="font-bold text-xs min-[390px]:text-sm text-foreground truncate">
                          {log.title || 'Workout Session'}
                        </p>
                        {log.styleTag && (
                          <Badge variant="outline" className="text-[10px] font-bold">
                            {log.styleTag}
                          </Badge>
                        )}
                      </div>
                      <p className="text-[11px] text-muted-foreground mt-0.5 flex items-center gap-2 flex-wrap tabular-nums">
                        <span>{log.date || String(log.createdAt || '').slice(0, 10)}</span>
                        {log.durationMinutes && (
                          <span className="inline-flex items-center gap-0.5">
                            <Clock className="h-3 w-3" /> {log.durationMinutes}m
                          </span>
                        )}
                        {log.roundsCompleted && (
                          <span className="inline-flex items-center gap-0.5 text-emerald-500 font-semibold">
                            <Flame className="h-3 w-3" /> {log.roundsCompleted} rds
                          </span>
                        )}
                        {Number(log.totalVolumeKg) > 0 && (
                          <span className="inline-flex items-center gap-0.5 text-primary font-semibold">
                            <Trophy className="h-3 w-3" /> {Number(log.totalVolumeKg).toLocaleString()} kg
                          </span>
                        )}
                      </p>
                    </div>
                    {Array.isArray(log.exercises) && log.exercises.length > 0 && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => handleRepeatLog(log)}
                        className="h-7 px-2.5 rounded-lg text-[11px] font-bold gap-1 shrink-0"
                      >
                        <RotateCcw className="h-3 w-3" /> Repeat
                      </Button>
                    )}
                  </div>

                  {Array.isArray(log.exercises) && log.exercises.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {log.exercises.map((ex: any, idx: number) => (
                        <span
                          key={idx}
                          className="text-[10px] px-2 py-0.5 rounded-md bg-muted/60 text-muted-foreground font-medium"
                        >
                          {ex.name} ({Array.isArray(ex.sets) ? ex.sets.length : 0}s)
                        </span>
                      ))}
                    </div>
                  )}

                  {log.notes && (
                    <p className="text-[11px] text-muted-foreground italic">{log.notes}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default FreeForAllWorkoutLogger;
