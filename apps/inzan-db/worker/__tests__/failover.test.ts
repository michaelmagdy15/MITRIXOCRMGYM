import { describe, expect, it, vi } from 'vitest';
import {
  executeReadWithFailover,
  executeWriteWithFailover,
  FailoverCircuitBreaker,
  mirrorOpsToSecondary,
} from '../../shared/failoverEngine';
import type { SecondaryStore } from '../../shared/secondaryStore';

describe('FailoverCircuitBreaker & failoverEngine', () => {
  it('opens after 3 consecutive primary failures and routes reads directly to Neon secondary', async () => {
    const breaker = new FailoverCircuitBreaker({
      failureThreshold: 3,
      cooldownMs: 60_000,
      timeoutMs: 200,
    });

    const primaryFail = vi.fn(async () => {
      throw new Error('D1_ERROR: internal error');
    });
    const secondaryOk = vi.fn(async () => ({ id: 'm1', active: true }));

    for (let i = 0; i < 3; i++) {
      const res = await executeReadWithFailover({
        breaker,
        primaryFn: primaryFail,
        secondaryFn: secondaryOk,
        nowMs: 1_000 + i,
      });
      expect(res.source).toBe('secondary');
      expect(res.failoverUsed).toBe(true);
    }

    expect(breaker.getStatus(1_003).state).toBe('OPEN');
    expect(primaryFail).toHaveBeenCalledTimes(3);

    // Next read bypasses degraded primary completely
    const startedAt = Date.now();
    const fastRes = await executeReadWithFailover({
      breaker,
      primaryFn: primaryFail,
      secondaryFn: secondaryOk,
      nowMs: 2_000,
    });
    expect(fastRes.source).toBe('secondary');
    expect(Date.now() - startedAt).toBeLessThan(150);
    expect(primaryFail).toHaveBeenCalledTimes(3);
  });

  it('recovers via HALF_OPEN -> CLOSED after cooldown elapsed', async () => {
    const breaker = new FailoverCircuitBreaker({
      failureThreshold: 2,
      cooldownMs: 5_000,
      timeoutMs: 200,
    });

    breaker.recordPrimaryFailure(1_000);
    breaker.recordPrimaryFailure(1_100);
    expect(breaker.getStatus(2_000).state).toBe('OPEN');
    expect(breaker.getStatus(7_000).state).toBe('HALF_OPEN');

    const res = await executeReadWithFailover({
      breaker,
      primaryFn: async () => ({ recovered: true }),
      secondaryFn: async () => ({ recovered: false }),
      nowMs: 7_000,
    });

    expect(res.source).toBe('primary');
    expect(res.failoverUsed).toBe(false);
    expect(breaker.getStatus(7_001).state).toBe('CLOSED');
  });

  it('fails over writes on D1 quota/timeout without dropping app validation 404s', async () => {
    const breaker = new FailoverCircuitBreaker({
      failureThreshold: 3,
      cooldownMs: 60_000,
      timeoutMs: 100,
    });

    const quotaWrite = await executeWriteWithFailover({
      breaker,
      primaryFn: async () => {
        throw new Error('D1_ERROR: maximum rows written per day exceeded');
      },
      secondaryFn: async () => ({ mirrored: true }),
      nowMs: 10_000,
    });
    expect(quotaWrite.source).toBe('secondary');
    expect(quotaWrite.failoverUsed).toBe(true);

    // Non-retryable 404 must NOT trigger secondary fallback
    const secondarySpy = vi.fn(async () => ({ mirrored: true }));
    await expect(
      executeWriteWithFailover({
        breaker,
        primaryFn: async () => {
          const err = new Error('No document to update: clients/missing') as Error & { status?: number };
          err.status = 404;
          throw err;
        },
        secondaryFn: secondarySpy,
        nowMs: 10_005,
      })
    ).rejects.toThrow('No document to update');
    expect(secondarySpy).not.toHaveBeenCalled();
  });

  it('never throws from async mirrorOpsToSecondary even if secondary errors', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const brokenStore = {
      provider: 'neon-postgres' as const,
      applyOps: async () => {
        throw new Error('temporary network glitch');
      },
    } as unknown as SecondaryStore;

    await expect(
      mirrorOpsToSecondary(brokenStore, [{ type: 'set', col: 'clients', id: 'c1', data: { name: 'Ali' } }])
    ).resolves.toBeUndefined();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    warnSpy.mockRestore();
  });
});
