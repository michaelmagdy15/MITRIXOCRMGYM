import React, { useEffect, useState } from 'react';
import { Dumbbell, CalendarCheck, Package, AlertCircle, Loader2, ShieldCheck } from 'lucide-react';
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { auth, db } from '../firebase';
import { isD1AdapterActive } from '../lib/d1FirestoreAdapter';

export interface TrainingContextSet {
  reps: number;
  weightKg: number;
  rpe?: number | null;
}

export interface TrainingContextExercise {
  name: string;
  setsCount: number;
  sets: TrainingContextSet[];
}

export interface TrainingContextData {
  clientId: string;
  memberId?: string;
  name?: string;
  sessionsRemaining: number;
  activePackageName?: string;
  lastCheckIn: string | null;
  lastSession: {
    date: string | null;
    coachName: string;
    durationMinutes?: number;
    totalVolumeKg?: number;
    exercises: TrainingContextExercise[];
  } | null;
}

interface ClientTrainingContextPanelProps {
  clientId: string;
  compact?: boolean;
  className?: string;
}

function getWorkerBaseUrl(): string {
  const envUrl =
    (import.meta as any).env?.VITE_INZAN_DB_URL ||
    (import.meta as any).env?.VITE_INZAN_D1_API_URL ||
    (isD1AdapterActive() ? 'https://db.inzanathletics.com' : '');
  return String(envUrl || '').replace(/\/+$/, '');
}

export const ClientTrainingContextPanel: React.FC<ClientTrainingContextPanelProps> = ({
  clientId,
  compact = false,
  className = '',
}) => {
  const [data, setData] = useState<TrainingContextData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (!clientId) {
        setData(null);
        setLoading(false);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const baseUrl = getWorkerBaseUrl();
        if (isD1AdapterActive() && baseUrl) {
          const token = await auth.currentUser?.getIdToken().catch(() => null);
          if (token) {
            const res = await fetch(`${baseUrl}/v1/coach/clients/${encodeURIComponent(clientId)}/training-context`, {
              headers: { Authorization: `Bearer ${token}` },
            });
            if (res.ok) {
              const json = (await res.json()) as TrainingContextData;
              if (!cancelled) {
                setData(json);
                setLoading(false);
              }
              return;
            }
          }
        }

        // Firestore fallback (read-only)
        const clientSnap = await getDoc(doc(db, 'clients', clientId));
        const cd = clientSnap.exists() ? (clientSnap.data() as Record<string, any>) : {};
        const pkgs = Array.isArray(cd.packages) ? cd.packages : [];
        const activePt = pkgs.find((p: any) => String(p?.status || '').toLowerCase() === 'active' && /pt|private|personal/i.test(String(p?.packageName || p?.category || '')));
        const activePkg = activePt || pkgs.find((p: any) => String(p?.status || '').toLowerCase() === 'active');
        const sessionsRemaining = Number(cd.ptSessionsRemaining ?? cd.paidPtSessionsRemaining ?? activePt?.sessionsRemaining ?? cd.sessionsRemaining ?? 0);

        const [wSnap, pSnap] = await Promise.all([
          getDocs(query(collection(db, 'workoutLogs'), where('clientId', '==', clientId))).catch(() => null),
          getDocs(query(collection(db, 'clientPerformance'), where('clientId', '==', clientId))).catch(() => null),
        ]);

        const wLogs = (wSnap?.docs || [])
          .filter((d) => !d.id.startsWith('live_') && d.data()?.status !== 'in_progress')
          .map((d) => d.data() as Record<string, any>)
          .sort((a, b) => String(b.completedAt || b.date || '').localeCompare(String(a.completedAt || a.date || '')));
        const pLogs = (pSnap?.docs || [])
          .map((d) => d.data() as Record<string, any>)
          .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));

        const src = wLogs[0] || pLogs[0] || null;
        const lastSession = src
          ? {
              date: String(src.date || src.completedAt || '').slice(0, 10) || null,
              coachName: String(src.coachName || src.trainerName || src.loggedByName || 'Coach'),
              durationMinutes: Number(src.durationMinutes || 0),
              totalVolumeKg: Number(src.totalVolumeKg || 0),
              exercises: (Array.isArray(src.exercises) ? src.exercises : []).map((ex: any) => {
                const sets = Array.isArray(ex.sets) ? ex.sets : [];
                return {
                  name: String(ex.name || ex.exerciseName || 'Exercise'),
                  setsCount: sets.length || Number(ex.setsCount || ex.targetSets || 0),
                  sets: sets.map((st: any) => ({
                    reps: Number(st.reps ?? st.targetReps ?? 0),
                    weightKg: Number(st.weightKg ?? st.weight ?? 0),
                    rpe: st.rpe != null ? Number(st.rpe) : null,
                  })),
                };
              }),
            }
          : null;

        if (!cancelled) {
          setData({
            clientId,
            memberId: String(cd.memberId || cd.barcode || ''),
            name: String(cd.name || ''),
            sessionsRemaining: Number.isFinite(sessionsRemaining) ? sessionsRemaining : 0,
            activePackageName: String(activePkg?.packageName || cd.packageType || 'No active package'),
            lastCheckIn: typeof cd.lastVisit === 'string' ? cd.lastVisit : null,
            lastSession,
          });
        }
      } catch (err: any) {
        if (!cancelled) setError(err?.message || 'Unable to load training context');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [clientId]);

  if (loading) {
    return (
      <Card className={`border-primary/20 bg-card/80 ${className}`}>
        <CardContent className="p-4 flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading training context...
        </CardContent>
      </Card>
    );
  }

  if (error || !data) {
    return (
      <Card className={`border-border bg-card/80 ${className}`}>
        <CardContent className="p-4 flex items-center gap-2 text-xs text-muted-foreground">
          <AlertCircle className="h-4 w-4 text-amber-500" /> {error || 'No training context available.'}
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className={`border-primary/25 bg-card ${className}`}>
      <CardHeader className={compact ? 'p-3 pb-2' : 'p-4 pb-2'}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-sm font-bold flex items-center gap-2">
            <Dumbbell className="h-4 w-4 text-primary" />
            Training Context
            <Badge variant="outline" className="text-[10px] font-semibold gap-1">
              <ShieldCheck className="h-3 w-3" /> Read-Only
            </Badge>
          </CardTitle>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Badge variant="secondary" className="gap-1 font-semibold">
              <CalendarCheck className="h-3 w-3" />
              Last Check-In: {data.lastCheckIn ? data.lastCheckIn.slice(0, 10) : 'None'}
            </Badge>
            <Badge variant="secondary" className="gap-1 font-semibold">
              <Package className="h-3 w-3" />
              Sessions Left: {data.sessionsRemaining}
            </Badge>
          </div>
        </div>
      </CardHeader>
      <CardContent className={compact ? 'p-3 pt-1' : 'p-4 pt-1'}>
        {!data.lastSession ? (
          <div className="rounded-lg border border-dashed border-muted-foreground/30 bg-muted/20 p-3 text-xs text-muted-foreground font-medium">
            No sessions logged
          </div>
        ) : (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>
                Last session: <strong className="text-foreground">{data.lastSession.date || 'Unknown date'}</strong> · Coach{' '}
                <strong className="text-foreground">{data.lastSession.coachName}</strong>
              </span>
              {Number(data.lastSession.totalVolumeKg || 0) > 0 && (
                <span>Volume: <strong className="text-foreground">{Math.round(data.lastSession.totalVolumeKg || 0)} kg</strong></span>
              )}
            </div>
            {data.lastSession.exercises.length === 0 ? (
              <div className="text-xs text-muted-foreground italic">No exercises recorded in the last session.</div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {data.lastSession.exercises.map((ex, idx) => (
                  <div key={`${ex.name}-${idx}`} className="rounded-lg border bg-muted/20 p-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="font-bold text-foreground truncate">{ex.name}</span>
                      <Badge variant="outline" className="text-[10px] shrink-0">
                        {ex.setsCount} set{ex.setsCount === 1 ? '' : 's'}
                      </Badge>
                    </div>
                    {ex.sets.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {ex.sets.map((st, sIdx) => (
                          <span key={sIdx} className="inline-block rounded bg-background border px-1.5 py-0.5 font-mono text-[10px]">
                            {st.weightKg > 0 ? `${st.weightKg}kg × ${st.reps}` : `${st.reps} reps`}
                            {st.rpe != null ? ` @${st.rpe}` : ''}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <span className="text-[10px] text-muted-foreground">Sets logged without per-set weight detail</span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
};
