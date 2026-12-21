import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, Plus, RotateCcw, Timer, Volume2, VolumeX } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  computeSmartWodDisplay,
  formatTimerClock,
  type SmartWodMode,
  type SmartWodTimerConfig,
  type SmartWodTimerSnapshot,
} from '../utils/liveWorkoutSync';

interface SmartWodTimerProps {
  onStateChange?: (snap: SmartWodTimerSnapshot) => void;
  compact?: boolean;
}

const MODE_LABELS: Array<{ key: SmartWodMode; label: string; hint: string }> = [
  { key: 'emom', label: 'EMOM', hint: 'Every Min on Min' },
  { key: 'amrap', label: 'AMRAP', hint: 'As Many Rounds' },
  { key: 'tabata', label: 'Tabata', hint: 'Work / Rest' },
  { key: 'for_time', label: 'For Time', hint: 'Count Up' },
  { key: 'rest', label: 'Rest', hint: 'Recovery' },
];

const DEFAULT_CONFIGS: Record<SmartWodMode, SmartWodTimerConfig> = {
  emom: { workSec: 60, restSec: 0, totalRounds: 10, durationMin: 10 },
  amrap: { workSec: 60, restSec: 0, totalRounds: 1, durationMin: 12 },
  tabata: { workSec: 20, restSec: 10, totalRounds: 8, durationMin: 4 },
  for_time: { workSec: 60, restSec: 0, totalRounds: 1, durationMin: 20 },
  rest: { workSec: 60, restSec: 90, totalRounds: 1, durationMin: 2 },
};

function playBeep(freq = 880, durationMs = 140) {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + durationMs / 1000);
    setTimeout(() => ctx.close().catch(() => {}), durationMs + 60);
  } catch {
    // ignore audio restrictions
  }
}

export const SmartWodTimer: React.FC<SmartWodTimerProps> = ({ onStateChange, compact = false }) => {
  const [mode, setMode] = useState<SmartWodMode>('tabata');
  const [config, setConfig] = useState<SmartWodTimerConfig>(DEFAULT_CONFIGS.tabata);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [running, setRunning] = useState(false);
  const [muted, setMuted] = useState(false);
  const [amrapRounds, setAmrapRounds] = useState(0);
  const lastBeepKeyRef = useRef<string>('');

  const display = useMemo(
    () => computeSmartWodDisplay(mode, config, elapsedSec),
    [mode, config, elapsedSec]
  );

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [running]);

  useEffect(() => {
    if (display.phase === 'DONE' && running) {
      setRunning(false);
      if (!muted) playBeep(1040, 380);
    } else if (running && !muted && mode !== 'for_time') {
      if (display.displaySeconds <= 3 && display.displaySeconds >= 1) {
        const key = `${mode}-${display.phase}-${display.currentRound}-${display.displaySeconds}`;
        if (lastBeepKeyRef.current !== key) {
          lastBeepKeyRef.current = key;
          playBeep(660, 100);
        }
      }
      if (
        (mode === 'tabata' && display.phase === 'WORK' && display.displaySeconds === config.workSec) ||
        (mode === 'emom' && display.displaySeconds === config.workSec && elapsedSec > 0)
      ) {
        const key = `go-${mode}-${display.currentRound}`;
        if (lastBeepKeyRef.current !== key) {
          lastBeepKeyRef.current = key;
          playBeep(980, 220);
        }
      }
    }
  }, [display, running, muted, mode, config.workSec, elapsedSec]);

  useEffect(() => {
    if (!onStateChange) return;
    onStateChange({
      mode,
      phase: display.phase,
      displaySeconds: display.displaySeconds,
      currentRound: display.currentRound,
      totalRounds: display.totalRounds,
      amrapRoundsCompleted: mode === 'amrap' ? amrapRounds : undefined,
      running,
      updatedAt: new Date().toISOString(),
    });
  }, [mode, display.phase, display.displaySeconds, display.currentRound, display.totalRounds, amrapRounds, running]);

  const handleModeChange = (next: SmartWodMode) => {
    setRunning(false);
    setElapsedSec(0);
    setAmrapRounds(0);
    setMode(next);
    setConfig(DEFAULT_CONFIGS[next]);
    lastBeepKeyRef.current = '';
  };

  const handleReset = () => {
    setRunning(false);
    setElapsedSec(0);
    setAmrapRounds(0);
    lastBeepKeyRef.current = '';
  };

  const phaseClasses =
    display.phase === 'WORK'
      ? 'text-emerald-400 border-emerald-500/40 bg-emerald-500/10'
      : display.phase === 'REST'
      ? 'text-amber-400 border-amber-500/40 bg-amber-500/10'
      : 'text-sky-400 border-sky-500/40 bg-sky-500/10';

  return (
    <div className={`rounded-2xl border bg-zinc-950 text-zinc-100 shadow-xl ${compact ? 'p-3 space-y-2.5' : 'p-4 space-y-3'}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Timer className="h-4 w-4 text-emerald-400" />
          <span className="text-xs font-black uppercase tracking-wider">SmartWOD Timer</span>
          <Badge variant="outline" className={`text-[10px] font-black uppercase ${phaseClasses}`}>
            {display.phase}
          </Badge>
        </div>
        <button
          type="button"
          onClick={() => setMuted((m) => !m)}
          className="h-7 w-7 rounded-lg bg-zinc-900 hover:bg-zinc-800 flex items-center justify-center text-zinc-300"
          title={muted ? 'Unmute countdown beeps' : 'Mute countdown beeps'}
        >
          {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
        </button>
      </div>

      {/* Mode Tabs */}
      <div className="grid grid-cols-5 gap-1">
        {MODE_LABELS.map((m) => (
          <button
            key={m.key}
            type="button"
            onClick={() => handleModeChange(m.key)}
            className={`rounded-lg py-1.5 px-1 text-[10px] font-black uppercase tracking-wide transition-colors ${
              mode === m.key
                ? 'bg-emerald-500 text-zinc-950'
                : 'bg-zinc-900 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100'
            }`}
            title={m.hint}
          >
            {m.label}
          </button>
        ))}
      </div>

      {/* Big Clock Display */}
      <div className="flex items-center justify-between gap-3 rounded-xl bg-zinc-900/90 border border-zinc-800 px-4 py-3">
        <div>
          <div className="text-4xl font-mono font-black tracking-tight tabular-nums leading-none">
            {formatTimerClock(display.displaySeconds)}
          </div>
          <div className="text-[11px] font-bold text-zinc-400 mt-1">
            {mode === 'emom' || mode === 'tabata'
              ? `Round ${display.currentRound} / ${display.totalRounds}`
              : mode === 'amrap'
              ? `AMRAP ${config.durationMin}m · ${amrapRounds} round(s)`
              : mode === 'rest'
              ? `Recovery (${config.restSec}s)`
              : `Elapsed (Cap ${config.durationMin}m)`}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {mode === 'amrap' && (
            <Button
              type="button"
              size="sm"
              onClick={() => setAmrapRounds((r) => r + 1)}
              className="h-10 px-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-black text-xs"
            >
              <Plus className="h-3.5 w-3.5 mr-1" /> Round
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            onClick={() => {
              if (display.phase === 'DONE') {
                setElapsedSec(0);
              }
              setRunning((r) => !r);
            }}
            className={`h-10 px-4 rounded-xl font-black text-xs ${
              running ? 'bg-amber-500 hover:bg-amber-400 text-zinc-950' : 'bg-emerald-500 hover:bg-emerald-400 text-zinc-950'
            }`}
          >
            {running ? <Pause className="h-4 w-4 mr-1" /> : <Play className="h-4 w-4 mr-1" />}
            {running ? 'Pause' : 'Start'}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={handleReset}
            className="h-10 w-10 rounded-xl border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-zinc-200"
            title="Reset timer"
          >
            <RotateCcw className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {/* Progress Bar */}
      <div className="h-1.5 w-full rounded-full bg-zinc-800 overflow-hidden">
        <div
          className={`h-full transition-all duration-300 ${display.phase === 'REST' ? 'bg-amber-400' : 'bg-emerald-400'}`}
          style={{ width: `${display.progressPct}%` }}
        />
      </div>

      {/* Quick Presets & Editable Fields */}
      <div className="flex flex-wrap items-center gap-2 text-[10px]">
        {mode === 'rest' &&
          [30, 60, 90, 120, 180].map((sec) => (
            <button
              key={sec}
              type="button"
              onClick={() => {
                setRunning(false);
                setElapsedSec(0);
                setConfig((c) => ({ ...c, restSec: sec }));
              }}
              className={`px-2 py-1 rounded-lg font-bold border ${
                config.restSec === sec
                  ? 'border-emerald-400 text-emerald-400 bg-emerald-500/10'
                  : 'border-zinc-700 text-zinc-400 hover:text-zinc-100'
              }`}
            >
              {sec >= 60 ? `${sec / 60}m` : `${sec}s`}
            </button>
          ))}

        {mode === 'tabata' && (
          <>
            <label className="flex items-center gap-1 text-zinc-400">
              Work(s)
              <Input
                type="number"
                value={config.workSec}
                onChange={(e) => setConfig((c) => ({ ...c, workSec: Math.max(5, parseInt(e.target.value, 10) || 20) }))}
                className="h-7 w-14 text-xs bg-zinc-900 border-zinc-700 text-zinc-100 text-center"
              />
            </label>
            <label className="flex items-center gap-1 text-zinc-400">
              Rest(s)
              <Input
                type="number"
                value={config.restSec}
                onChange={(e) => setConfig((c) => ({ ...c, restSec: Math.max(0, parseInt(e.target.value, 10) || 10) }))}
                className="h-7 w-14 text-xs bg-zinc-900 border-zinc-700 text-zinc-100 text-center"
              />
            </label>
            <label className="flex items-center gap-1 text-zinc-400">
              Rounds
              <Input
                type="number"
                value={config.totalRounds}
                onChange={(e) => setConfig((c) => ({ ...c, totalRounds: Math.max(1, parseInt(e.target.value, 10) || 8) }))}
                className="h-7 w-14 text-xs bg-zinc-900 border-zinc-700 text-zinc-100 text-center"
              />
            </label>
          </>
        )}

        {mode === 'emom' && (
          <>
            <label className="flex items-center gap-1 text-zinc-400">
              Interval(s)
              <Input
                type="number"
                value={config.workSec}
                onChange={(e) => setConfig((c) => ({ ...c, workSec: Math.max(10, parseInt(e.target.value, 10) || 60) }))}
                className="h-7 w-16 text-xs bg-zinc-900 border-zinc-700 text-zinc-100 text-center"
              />
            </label>
            <label className="flex items-center gap-1 text-zinc-400">
              Rounds
              <Input
                type="number"
                value={config.totalRounds}
                onChange={(e) => setConfig((c) => ({ ...c, totalRounds: Math.max(1, parseInt(e.target.value, 10) || 10) }))}
                className="h-7 w-14 text-xs bg-zinc-900 border-zinc-700 text-zinc-100 text-center"
              />
            </label>
          </>
        )}

        {(mode === 'amrap' || mode === 'for_time') && (
          <label className="flex items-center gap-1 text-zinc-400">
            Minutes
            <Input
              type="number"
              value={config.durationMin}
              onChange={(e) => setConfig((c) => ({ ...c, durationMin: Math.max(1, parseInt(e.target.value, 10) || 12) }))}
              className="h-7 w-16 text-xs bg-zinc-900 border-zinc-700 text-zinc-100 text-center"
            />
          </label>
        )}
      </div>
    </div>
  );
};

export default SmartWodTimer;
