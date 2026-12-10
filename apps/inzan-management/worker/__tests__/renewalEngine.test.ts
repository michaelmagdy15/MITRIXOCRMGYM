import { describe, expect, it } from 'vitest';
import { buildRenewalTaskMarker, classifyRenewalBucket } from '../renewalEngine';

describe('renewalEngine', () => {
  it('classifies expiry windows into Q1/Q2 renewal buckets', () => {
    expect(classifyRenewalBucket(0)?.bucket).toBe('d1');
    expect(classifyRenewalBucket(0)?.quadrant).toBe('Q1');
    expect(classifyRenewalBucket(1)?.bucket).toBe('d1');
    expect(classifyRenewalBucket(1)?.slaHours).toBe(24);

    expect(classifyRenewalBucket(5)?.bucket).toBe('d7');
    expect(classifyRenewalBucket(5)?.quadrant).toBe('Q1');
    expect(classifyRenewalBucket(5)?.slaHours).toBe(48);

    expect(classifyRenewalBucket(10)?.bucket).toBe('d14');
    expect(classifyRenewalBucket(10)?.quadrant).toBe('Q2');
    expect(classifyRenewalBucket(10)?.slaHours).toBe(96);

    expect(classifyRenewalBucket(25)?.bucket).toBe('d30');
    expect(classifyRenewalBucket(25)?.quadrant).toBe('Q2');
    expect(classifyRenewalBucket(25)?.slaHours).toBe(168);

    expect(classifyRenewalBucket(31)).toBeNull();
    expect(classifyRenewalBucket(-1)).toBeNull();
  });

  it('builds deterministic deduplication markers per member, expiry, and bucket', () => {
    expect(buildRenewalTaskMarker('1042', '2026-12-20', 'd7')).toBe(
      '[RENEWAL:1042:2026-12-20:d7]'
    );
  });
});
