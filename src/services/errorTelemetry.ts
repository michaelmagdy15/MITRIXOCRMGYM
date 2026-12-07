import { addDoc, collection } from 'firebase/firestore';
import { auth, db } from '../firebase';

export interface TelemetryRateState {
  windowStartMs: number;
  windowCount: number;
  lastByFingerprint: Map<string, number>;
}

const MAX_EVENTS_PER_MIN = 5;
const WINDOW_MS = 60_000;
const DEDUP_TTL_MS = 5 * 60_000;

const telemetryState: TelemetryRateState = {
  windowStartMs: 0,
  windowCount: 0,
  lastByFingerprint: new Map<string, number>(),
};

let globalListenersInitialized = false;

export function buildTelemetryFingerprint(message: string, stack?: string): string {
  const cleanMsg = String(message || 'Unknown error')
    .trim()
    .slice(0, 120)
    .toLowerCase();
  const topFrame = String(stack || '')
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.length > 0 && !l.toLowerCase().includes(cleanMsg.slice(0, 20))) || '';
  return `${cleanMsg}::${topFrame.slice(0, 80)}`;
}

export function shouldEmitTelemetryEvent(
  fingerprint: string,
  nowMs: number,
  state: TelemetryRateState = telemetryState
): boolean {
  if (!fingerprint) return false;

  if (nowMs - state.windowStartMs > WINDOW_MS) {
    state.windowStartMs = nowMs;
    state.windowCount = 0;
  }

  const lastSeen = state.lastByFingerprint.get(fingerprint);
  if (lastSeen !== undefined && nowMs - lastSeen < DEDUP_TTL_MS) {
    return false;
  }

  if (state.windowCount >= MAX_EVENTS_PER_MIN) {
    return false;
  }

  state.windowCount += 1;
  state.lastByFingerprint.set(fingerprint, nowMs);
  if (state.lastByFingerprint.size > 100) {
    const oldestKey = state.lastByFingerprint.keys().next().value;
    if (oldestKey) state.lastByFingerprint.delete(oldestKey);
  }
  return true;
}

export interface ClientErrorContext {
  source?: string;
  componentStack?: string;
  extra?: Record<string, unknown>;
}

export async function reportClientError(
  error: unknown,
  context: ClientErrorContext = {}
): Promise<boolean> {
  try {
    if (typeof window === 'undefined' || navigator?.onLine === false) return false;
    const currentUser = auth?.currentUser;
    if (!currentUser) return false;

    const errObj = error instanceof Error ? error : new Error(String(error ?? 'Unknown error'));
    const message = String(errObj.message || 'Unknown error').slice(0, 400);
    const stack = errObj.stack ? String(errObj.stack).slice(0, 1500) : '';

    if (
      /ResizeObserver loop|Script error\.|AbortError|The user aborted a request/i.test(message)
    ) {
      return false;
    }

    const fingerprint = buildTelemetryFingerprint(message, stack);
    if (!shouldEmitTelemetryEvent(fingerprint, Date.now())) {
      return false;
    }

    let buildId = 'unknown';
    try {
      buildId =
        typeof (globalThis as any).__APP_BUILD_ID__ === 'string'
          ? (globalThis as any).__APP_BUILD_ID__
          : 'unknown';
    } catch {
      // ignore
    }

    await addDoc(collection(db, 'clientErrorLogs'), {
      message,
      stack,
      componentStack: context.componentStack ? String(context.componentStack).slice(0, 1000) : undefined,
      source: context.source || 'window',
      fingerprint,
      buildId,
      path: `${window.location.pathname}${window.location.search}`.slice(0, 200),
      userId: currentUser.uid,
      userEmail: currentUser.email || null,
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 220) : null,
      extra: context.extra || null,
      createdAt: new Date().toISOString(),
    });
    return true;
  } catch {
    return false;
  }
}

export function initGlobalErrorTelemetry(): void {
  if (globalListenersInitialized || typeof window === 'undefined') return;
  globalListenersInitialized = true;

  window.addEventListener('error', (event) => {
    void reportClientError(event.error || event.message || 'Uncaught window error', {
      source: 'window.error',
      extra: {
        filename: event.filename ? String(event.filename).slice(0, 150) : undefined,
        lineno: event.lineno,
        colno: event.colno,
      },
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    void reportClientError(event.reason || 'Unhandled promise rejection', {
      source: 'window.unhandledrejection',
    });
  });
}
