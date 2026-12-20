/**
 * Rich multi-platform haptic & tactile audio feedback:
 * 1. Capacitor native Haptics plugin (if running in hybrid wrapper)
 * 2. iOS 17.4+ native Taptic Engine trigger via hidden `<input type="checkbox" switch />`
 * 3. Android / Chrome Vibration API (`navigator.vibrate`)
 * 4. Optional zero-latency Web Audio API tones for workout timers (EMOM / AMRAP / Tabata)
 */
export type HapticKind =
  | 'light'
  | 'medium'
  | 'heavy'
  | 'selection'
  | 'success'
  | 'warning'
  | 'error'
  | 'timer-tick'
  | 'timer-go'
  | 'timer-rest'
  | 'timer-done';

export type TimerCueKind = 'tick' | 'go' | 'rest' | 'done';

let iosSwitchLabel: HTMLLabelElement | null = null;
let sharedAudioCtx: AudioContext | null = null;

function isIOSDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return (
    /iPhone|iPod|iPad/i.test(navigator.userAgent || '') ||
    (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1)
  );
}

function isReducedMotion(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

function pulseIOSTapticSwitch(): void {
  if (typeof document === 'undefined' || !document.body) return;
  if (!iosSwitchLabel || !document.body.contains(iosSwitchLabel)) {
    const label = document.createElement('label');
    label.setAttribute('aria-hidden', 'true');
    label.style.cssText =
      'position:fixed;top:-9999px;left:-9999px;width:0;height:0;opacity:0;pointer-events:none;overflow:hidden;';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.setAttribute('switch', '');
    input.tabIndex = -1;
    input.setAttribute('aria-hidden', 'true');
    label.appendChild(input);
    document.body.appendChild(label);
    iosSwitchLabel = label;
  }
  iosSwitchLabel.click();
}

export function triggerHaptic(kind: HapticKind = 'light'): void {
  try {
    if (isReducedMotion()) return;

    // 1. Hybrid native Capacitor Haptics bridge if present
    const capHaptics = (window as any)?.Capacitor?.Plugins?.Haptics;
    if (capHaptics) {
      if (kind === 'success' || kind === 'timer-done' || kind === 'warning' || kind === 'error') {
        capHaptics.notification?.({
          type: kind === 'error' ? 'ERROR' : kind === 'warning' ? 'WARNING' : 'SUCCESS',
        });
      } else {
        capHaptics.impact?.({
          style: kind === 'heavy' || kind === 'timer-go' ? 'HEAVY' : kind === 'medium' ? 'MEDIUM' : 'LIGHT',
        });
      }
      return;
    }

    // 2. Android / Chromium Vibration API
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      switch (kind) {
        case 'selection':
        case 'light':
          navigator.vibrate(8);
          break;
        case 'timer-tick':
          navigator.vibrate(12);
          break;
        case 'medium':
        case 'timer-rest':
          navigator.vibrate(20);
          break;
        case 'heavy':
        case 'timer-go':
          navigator.vibrate([24, 30, 32]);
          break;
        case 'success':
          navigator.vibrate([12, 35, 18]);
          break;
        case 'warning':
          navigator.vibrate([18, 40, 18]);
          break;
        case 'error':
          navigator.vibrate([25, 40, 25, 40, 25]);
          break;
        case 'timer-done':
          navigator.vibrate([30, 50, 30, 50, 45]);
          break;
      }
    }

    // 3. iOS 17.4+ Safari / PWA Taptic Engine fallback via `<input type="checkbox" switch>`
    if (isIOSDevice()) {
      pulseIOSTapticSwitch();
      if (kind === 'success' || kind === 'warning' || kind === 'timer-go' || kind === 'heavy') {
        window.setTimeout(() => {
          try { pulseIOSTapticSwitch(); } catch {}
        }, 75);
      } else if (kind === 'error' || kind === 'timer-done') {
        window.setTimeout(() => {
          try { pulseIOSTapticSwitch(); } catch {}
        }, 70);
        window.setTimeout(() => {
          try { pulseIOSTapticSwitch(); } catch {}
        }, 150);
      }
    }
  } catch {
    // Non-fatal on unsupported browsers
  }
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor = (window as any).AudioContext || (window as any).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctor();
  }
  if (sharedAudioCtx && sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

/**
 * Call synchronously inside user Start/Resume tap so iOS Safari unlocks Web Audio for background countdown cues.
 */
export function unlockTimerAudio(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  } catch {
    // ignore
  }
}

/**
 * Synthesizes crisp zero-asset Apple Fitness / boxing timer tones via Web Audio API.
 */
export function playTimerCue(kind: TimerCueKind): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    const scheduleTone = (freq: number, startOffsetSec: number, durationSec: number, peakGain = 0.14) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, ctx.currentTime + startOffsetSec);
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + startOffsetSec);
      gain.gain.exponentialRampToValueAtTime(peakGain, ctx.currentTime + startOffsetSec + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + startOffsetSec + durationSec);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + startOffsetSec);
      osc.stop(ctx.currentTime + startOffsetSec + durationSec + 0.02);
    };

    switch (kind) {
      case 'tick':
        scheduleTone(660, 0, 0.09, 0.09);
        break;
      case 'go':
        scheduleTone(880, 0, 0.14, 0.14);
        scheduleTone(1174.66, 0.11, 0.22, 0.16);
        break;
      case 'rest':
        scheduleTone(523.25, 0, 0.18, 0.12);
        break;
      case 'done':
        scheduleTone(659.25, 0, 0.12, 0.14);
        scheduleTone(880, 0.13, 0.14, 0.15);
        scheduleTone(1318.5, 0.28, 0.34, 0.17);
        break;
    }
  } catch {
    // ignore audio blocks
  }
}
