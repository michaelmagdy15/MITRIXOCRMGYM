import React, { useEffect, useState } from 'react';
import { doc, updateDoc } from 'firebase/firestore';
import { Check, ChevronDown, Dumbbell, Flame, Minus, Plus, Timer, X } from 'lucide-react';
import { toast } from 'sonner';
import { db } from '../firebase';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { Client } from '../types';
import {
  formatTimerClock,
  getLiveWorkoutDocId,
  stepReps,
  stepWeightKg,
  type LiveWorkoutExercise,
  type LiveWorkoutSessionDoc,
} from '../utils/liveWorkoutSync';

interface MemberLiveWorkoutProps {
  liveDoc: LiveWorkoutSessionDoc;
  client: Client;
  onMinimize: () => void;
}

export const MemberLiveWorkout: React.FC<MemberLiveWorkoutProps> = ({ liveDoc, client, onMinimize }) => {
  const [exercises, setExercises] = useState<LiveWorkoutExercise[]>(liveDoc.exercises || []);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [savingSetId, setSavingSetId] = useState<string | null>(null);

  useEffect(() => {
    setExercises(liveDoc.exercises || []);
  }, [liveDoc.updatedAt, liveDoc.exercises]);

  useEffect(() => {
    const computeElapsed = () => {
      const startMs = Date.parse(liveDoc.startedAt || '');
      if (!Number.isFinite(startMs)) return 0;
      return Math.max(0, Math.floor((Date.now() - startMs) / 1000));
    };
    setElapsedSec(computeElapsed());
    const id = window.setInterval(() => setElapsedSec(computeElapsed()), 1000);
    return () => window.clearInterval(id);
  }, [liveDoc.startedAt]);

  const persistExercises = async (nextExercises: LiveWorkoutExercise[], setKey?: string) => {
    setExercises(nextExercises);
    if (setKey) setSavingSetId(setKey);
    try {
      await updateDoc(doc(db, 'workoutLogs', getLiveWorkoutDocId(client.id)), {
        exercises: nextExercises,
        updatedAt: new Date().toISOString(),
        updatedBy: 'member',
      });
    } catch (err: any) {
      console.warn('[MemberLiveWorkout] Failed to sync set update:', err);
      toast.error('Could not sync set — check connection and try again.');
    } finally {
      if (setKey) setSavingSetId(null);
    }
  };

  const handleAdjust = (
    exId: string,
    setId: string,
    field: 'weightKg' | 'reps',
    delta: number
  ) => {
    const next = exercises.map((ex) => {
      if (ex.id !== exId) return ex;
      return {
        ...ex,
        sets: ex.sets.map((s) => {
          if (s.id !== setId) return s;
          return {
            ...s,
            [field]: field === 'weightKg' ? stepWeightKg(s.weightKg, delta) : stepReps(s.reps, delta),
          };
        }),
      };
    });
    void persistExercises(next);
  };

  const handleToggleDone = (exId: string, setId: string) => {
    const next = exercises.map((ex) => {
      if (ex.id !== exId) return ex;
      return {
        ...ex,
        sets: ex.sets.map((s) => (s.id === setId ? { ...s, completed: !s.completed } : s)),
      };
    });
    void persistExercises(next, setId);
  };

  const totalSets = exercises.reduce((acc, ex) => acc + (ex.sets?.length || 0), 0);
  const completedSets = exercises.reduce(
    (acc, ex) => acc + (ex.sets?.filter((s) => s.completed).length || 0),
    0
  );

  return (
    <div className="fixed inset-0 z-[80] bg-zinc-950 text-zinc-100 flex flex-col overflow-hidden">
      {/* Live Session Top Bar */}
      <div className="px-4 pt-[max(1rem,var(--safe-top))] pb-3 border-b border-zinc-800 bg-zinc-900/95 flex items-center justify-between gap-3 shrink-0">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-400 animate-pulse shrink-0" />
            <span className="text-[11px] font-black uppercase tracking-widest text-emerald-400">
              Live PT Session
            </span>
            <Badge variant="outline" className="border-zinc-700 text-zinc-300 font-mono text-[10px]">
              {formatTimerClock(elapsedSec)}
            </Badge>
          </div>
          <h2 className="text-base font-black truncate mt-0.5">
            Training with Coach {liveDoc.coachName || 'Coach'}
          </h2>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onMinimize}
          className="h-9 rounded-xl border-zinc-700 bg-zinc-800 text-zinc-100 hover:bg-zinc-700 text-xs font-bold shrink-0"
        >
          <ChevronDown className="h-4 w-4 mr-1" /> Pass / Apps
        </Button>
      </div>

      {/* Synced SmartWOD Timer Banner */}
      {liveDoc.timerState && liveDoc.timerState.running && (
        <div className="px-4 py-2.5 bg-emerald-500/15 border-b border-emerald-500/30 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2">
            <Timer className="h-4 w-4 text-emerald-400" />
            <span className="text-xs font-black uppercase text-emerald-300">
              {liveDoc.timerState.mode.toUpperCase()} · {liveDoc.timerState.phase}
            </span>
            <span className="text-[11px] text-zinc-300">
              Round {liveDoc.timerState.currentRound}/{liveDoc.timerState.totalRounds}
            </span>
          </div>
          <span className="text-xl font-mono font-black text-emerald-300 tabular-nums">
            {formatTimerClock(liveDoc.timerState.displaySeconds)}
          </span>
        </div>
      )}

      {/* Progress Summary */}
      <div className="px-4 py-2.5 border-b border-zinc-800/80 bg-zinc-950 flex items-center justify-between text-xs shrink-0">
        <span className="text-zinc-400 font-semibold flex items-center gap-1.5">
          <Flame className="h-3.5 w-3.5 text-amber-400" />
          Tap + / − and hit LOG SET (syncs live with your coach)
        </span>
        <span className="font-mono font-black text-emerald-400">
          {completedSets} / {totalSets} Sets
        </span>
      </div>

      {/* Exercise Calculator Cards */}
      <div className="flex-1 overflow-y-auto px-3.5 py-4 space-y-4 pb-[max(2rem,var(--safe-bottom))]">
        {exercises.length === 0 ? (
          <div className="rounded-3xl border border-zinc-800 bg-zinc-900/60 p-8 text-center space-y-2">
            <Dumbbell className="h-10 w-10 text-emerald-400 mx-auto" />
            <p className="text-base font-black">Coach is setting up your workout...</p>
            <p className="text-xs text-zinc-400">
              Exercises and calculator controls will appear here automatically the second your coach adds them.
            </p>
          </div>
        ) : (
          exercises.map((ex, idx) => (
            <div key={ex.id} className="rounded-3xl border border-zinc-800 bg-zinc-900/80 overflow-hidden">
              <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between gap-2 bg-zinc-900">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="h-7 w-7 rounded-xl bg-emerald-500/20 text-emerald-400 font-black text-xs flex items-center justify-center shrink-0">
                    {idx + 1}
                  </span>
                  <div className="min-w-0">
                    <div className="font-black text-sm truncate">{ex.name}</div>
                    <div className="text-[11px] text-zinc-400">
                      {ex.category}
                      {ex.previousBest
                        ? ` · Prev Best: ${ex.previousBest.weight}kg × ${ex.previousBest.reps}`
                        : ''}
                    </div>
                  </div>
                </div>
              </div>

              <div className="p-3 space-y-3">
                {ex.sets.map((s) => (
                  <div
                    key={s.id}
                    className={`rounded-2xl border p-3 space-y-2.5 transition-colors ${
                      s.completed
                        ? 'border-emerald-500/50 bg-emerald-500/10'
                        : 'border-zinc-800 bg-zinc-950/70'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-black uppercase tracking-wider text-zinc-300">
                        Set {s.setNumber} · {s.type}
                      </span>
                      {s.completed && (
                        <Badge className="bg-emerald-500 text-zinc-950 font-black text-[10px]">
                          LOGGED ✓
                        </Badge>
                      )}
                    </div>

                    {/* Weight Calculator Row */}
                    <div className="space-y-1">
                      <div className="text-[10px] font-bold uppercase text-zinc-400">Weight (kg)</div>
                      <div className="grid grid-cols-5 gap-1.5 items-center">
                        <button
                          type="button"
                          onClick={() => handleAdjust(ex.id, s.id, 'weightKg', -5)}
                          className="h-12 rounded-xl bg-zinc-800 active:scale-95 text-zinc-100 font-black text-sm"
                        >
                          -5
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAdjust(ex.id, s.id, 'weightKg', -2.5)}
                          className="h-12 rounded-xl bg-zinc-800 active:scale-95 text-zinc-100 font-black text-xs"
                        >
                          -2.5
                        </button>
                        <div className="h-12 rounded-xl bg-zinc-950 border border-zinc-700 flex items-center justify-center font-mono font-black text-lg text-white tabular-nums">
                          {s.weightKg}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleAdjust(ex.id, s.id, 'weightKg', 2.5)}
                          className="h-12 rounded-xl bg-zinc-800 active:scale-95 text-zinc-100 font-black text-xs"
                        >
                          +2.5
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAdjust(ex.id, s.id, 'weightKg', 5)}
                          className="h-12 rounded-xl bg-zinc-800 active:scale-95 text-zinc-100 font-black text-sm"
                        >
                          +5
                        </button>
                      </div>
                    </div>

                    {/* Reps Calculator Row + Big LOG SET Button */}
                    <div className="grid grid-cols-12 gap-2 items-end">
                      <div className="col-span-7 space-y-1">
                        <div className="text-[10px] font-bold uppercase text-zinc-400">Reps / Sec</div>
                        <div className="grid grid-cols-3 gap-1.5 items-center">
                          <button
                            type="button"
                            onClick={() => handleAdjust(ex.id, s.id, 'reps', -1)}
                            className="h-12 rounded-xl bg-zinc-800 active:scale-95 text-zinc-100 font-black flex items-center justify-center"
                          >
                            <Minus className="h-5 w-5" />
                          </button>
                          <div className="h-12 rounded-xl bg-zinc-950 border border-zinc-700 flex items-center justify-center font-mono font-black text-lg text-white tabular-nums">
                            {s.reps}
                          </div>
                          <button
                            type="button"
                            onClick={() => handleAdjust(ex.id, s.id, 'reps', 1)}
                            className="h-12 rounded-xl bg-zinc-800 active:scale-95 text-zinc-100 font-black flex items-center justify-center"
                          >
                            <Plus className="h-5 w-5" />
                          </button>
                        </div>
                      </div>

                      <div className="col-span-5">
                        <Button
                          type="button"
                          disabled={savingSetId === s.id}
                          onClick={() => handleToggleDone(ex.id, s.id)}
                          className={`w-full h-12 rounded-xl font-black text-xs uppercase tracking-wider active:scale-95 ${
                            s.completed
                              ? 'bg-zinc-800 hover:bg-zinc-700 text-zinc-200 border border-zinc-700'
                              : 'bg-emerald-500 hover:bg-emerald-400 text-zinc-950'
                          }`}
                        >
                          {s.completed ? (
                            <>
                              <X className="h-4 w-4 mr-1" /> Undo
                            </>
                          ) : (
                            <>
                              <Check className="h-4 w-4 mr-1" /> Log Set
                            </>
                          )}
                        </Button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};

export default MemberLiveWorkout;
