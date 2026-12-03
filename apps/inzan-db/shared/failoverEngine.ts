import { isD1WriteLimitError } from './overlay';
import type { SecondaryMutationOp, SecondaryStore } from './secondaryStore';

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface CircuitBreakerOptions {
  failureThreshold?: number;
  cooldownMs?: number;
  timeoutMs?: number;
}

export class FailoverCircuitBreaker {
  readonly failureThreshold: number;
  readonly cooldownMs: number;
  readonly timeoutMs: number;

  private state: CircuitState = 'CLOSED';
  private consecutiveFailures = 0;
  private openedAt = 0;

  constructor(options: CircuitBreakerOptions = {}) {
    this.failureThreshold = options.failureThreshold ?? 3;
    this.cooldownMs = options.cooldownMs ?? 60_000;
    this.timeoutMs = options.timeoutMs ?? 2_500;
  }

  shouldUsePrimary(nowMs = Date.now()): boolean {
    if (this.state === 'CLOSED') return true;
    if (this.state === 'OPEN') {
      if (nowMs - this.openedAt >= this.cooldownMs) {
        this.state = 'HALF_OPEN';
        return true;
      }
      return false;
    }
    // HALF_OPEN: allow probe
    return true;
  }

  recordPrimarySuccess(): void {
    this.consecutiveFailures = 0;
    this.openedAt = 0;
    this.state = 'CLOSED';
  }

  recordPrimaryFailure(nowMs = Date.now()): void {
    this.consecutiveFailures += 1;
    if (this.state === 'HALF_OPEN' || this.consecutiveFailures >= this.failureThreshold) {
      this.state = 'OPEN';
      this.openedAt = nowMs;
    }
  }

  getStatus(nowMs = Date.now()): {
    state: CircuitState;
    failures: number;
    openedAt: number;
    cooldownRemainingMs: number;
  } {
    if (this.state === 'OPEN' && nowMs - this.openedAt >= this.cooldownMs) {
      return {
        state: 'HALF_OPEN',
        failures: this.consecutiveFailures,
        openedAt: this.openedAt,
        cooldownRemainingMs: 0,
      };
    }
    return {
      state: this.state,
      failures: this.consecutiveFailures,
      openedAt: this.openedAt,
      cooldownRemainingMs:
        this.state === 'OPEN' ? Math.max(0, this.cooldownMs - (nowMs - this.openedAt)) : 0,
    };
  }

  reset(): void {
    this.state = 'CLOSED';
    this.consecutiveFailures = 0;
    this.openedAt = 0;
  }
}

export function isNonRetryableAppError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const anyErr = err as { status?: number; code?: string; message?: string };
  if (
    anyErr.status === 400 ||
    anyErr.status === 401 ||
    anyErr.status === 403 ||
    anyErr.status === 404 ||
    anyErr.code === 'not-found'
  ) {
    return true;
  }
  const msg = String(anyErr.message || '');
  return (
    msg.includes('No document to update') ||
    msg.includes('Unauthorized') ||
    msg.includes('Forbidden')
  );
}

export function isTransientOrQuotaError(err: unknown): boolean {
  if (isNonRetryableAppError(err)) return false;
  if (isD1WriteLimitError(err)) return true;
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  if (
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('abort') ||
    msg.includes('sqlite') ||
    msg.includes('d1_') ||
    msg.includes('network') ||
    msg.includes('overloaded') ||
    msg.includes('unavailable') ||
    msg.includes('internal') ||
    msg.includes('exceeded')
  ) {
    return true;
  }
  return true;
}

export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label = 'operation'
): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return promise;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`${label} timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export async function executeReadWithFailover<T>(options: {
  breaker: FailoverCircuitBreaker;
  primaryFn: () => Promise<T>;
  secondaryFn?: (() => Promise<T>) | null;
  nowMs?: number;
  label?: string;
}): Promise<{ value: T; source: 'primary' | 'secondary'; failoverUsed: boolean }> {
  const { breaker, primaryFn, secondaryFn, nowMs = Date.now(), label = 'D1 read' } = options;

  if (breaker.shouldUsePrimary(nowMs) || !secondaryFn) {
    try {
      const value = await withTimeout(primaryFn(), breaker.timeoutMs, label);
      breaker.recordPrimarySuccess();
      return { value, source: 'primary', failoverUsed: false };
    } catch (err) {
      if (!isTransientOrQuotaError(err) || !secondaryFn) {
        throw err;
      }
      breaker.recordPrimaryFailure(nowMs);
      const value = await secondaryFn();
      return { value, source: 'secondary', failoverUsed: true };
    }
  }

  // Circuit breaker is OPEN: bypass degraded primary and go straight to Secondary
  try {
    const value = await secondaryFn();
    return { value, source: 'secondary', failoverUsed: true };
  } catch (secErr) {
    // Last-ditch attempt against primary if secondary also errored
    try {
      const value = await withTimeout(primaryFn(), breaker.timeoutMs, label);
      breaker.recordPrimarySuccess();
      return { value, source: 'primary', failoverUsed: false };
    } catch {
      throw secErr;
    }
  }
}

export async function executeWriteWithFailover<T>(options: {
  breaker: FailoverCircuitBreaker;
  primaryFn: () => Promise<T>;
  secondaryFn?: (() => Promise<T>) | null;
  nowMs?: number;
  label?: string;
}): Promise<{ value: T; source: 'primary' | 'secondary'; failoverUsed: boolean }> {
  const { breaker, primaryFn, secondaryFn, nowMs = Date.now(), label = 'D1 write' } = options;

  if (breaker.shouldUsePrimary(nowMs) || !secondaryFn) {
    try {
      const value = await withTimeout(primaryFn(), breaker.timeoutMs, label);
      breaker.recordPrimarySuccess();
      return { value, source: 'primary', failoverUsed: false };
    } catch (err) {
      if (isNonRetryableAppError(err)) {
        throw err;
      }
      if (!secondaryFn) {
        breaker.recordPrimaryFailure(nowMs);
        throw err;
      }
      breaker.recordPrimaryFailure(nowMs);
      const value = await secondaryFn();
      return { value, source: 'secondary', failoverUsed: true };
    }
  }

  const value = await secondaryFn();
  return { value, source: 'secondary', failoverUsed: true };
}

export async function mirrorOpsToSecondary(
  secondary: SecondaryStore | null | undefined,
  ops: SecondaryMutationOp[],
  nowMs = Date.now()
): Promise<void> {
  if (!secondary || ops.length === 0) return;
  try {
    await secondary.applyOps(ops, nowMs);
  } catch (err) {
    console.warn(
      '[inzan-db] Secondary async write mirror failed:',
      err instanceof Error ? err.message : String(err)
    );
  }
}
