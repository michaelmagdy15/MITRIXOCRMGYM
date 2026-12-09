import { describe, expect, it } from 'vitest';
import {
  BULLY_INTERVAL_MINUTES,
  getCairoDateParts,
  shouldSendMonthlyBullyPing,
} from '../../shared/monthlyBully';

describe('Monthly Plan & Report 3-Hour Bully Engine', () => {
  it('triggers initial ping on 1st of month when Plan or Report is missing', () => {
    const dec1Morning = new Date('2026-12-01T06:05:00Z'); // 08:05 Cairo on Dec 1
    const res = shouldSendMonthlyBullyPing({
      cycleMonth: '2026-12',
      now: dec1Morning,
      planSubmittedAt: null,
      reportSubmittedAt: null,
      lastBullyPingAt: null,
    });
    expect(getCairoDateParts(dec1Morning).cycleMonth).toBe('2026-12');
    expect(res.shouldPing).toBe(true);
    expect(res.missingItems).toEqual(['Monthly Plan', 'Prior Month Report']);
  });

  it('respects exact 180-minute (3-hour) cooldown and re-fires at >= 180 minutes', () => {
    const lastPing = '2026-12-01T06:00:00Z';
    const at179m = new Date('2026-12-01T08:59:00Z');
    const at180m = new Date('2026-12-01T09:00:00Z');

    const skip = shouldSendMonthlyBullyPing({
      cycleMonth: '2026-12',
      now: at179m,
      planSubmittedAt: '2026-12-01T07:00:00Z',
      reportSubmittedAt: null,
      lastBullyPingAt: lastPing,
    });
    expect(BULLY_INTERVAL_MINUTES).toBe(180);
    expect(skip.shouldPing).toBe(false);
    expect(skip.missingItems).toEqual(['Prior Month Report']);

    const fire = shouldSendMonthlyBullyPing({
      cycleMonth: '2026-12',
      now: at180m,
      planSubmittedAt: '2026-12-01T07:00:00Z',
      reportSubmittedAt: null,
      lastBullyPingAt: lastPing,
    });
    expect(fire.shouldPing).toBe(true);
    expect(fire.missingItems).toEqual(['Prior Month Report']);
  });

  it('stops permanently once both Plan and Report are submitted', () => {
    const done = shouldSendMonthlyBullyPing({
      cycleMonth: '2026-12',
      now: new Date('2026-12-02T12:00:00Z'),
      planSubmittedAt: '2026-12-01T10:00:00Z',
      reportSubmittedAt: '2026-12-01T11:00:00Z',
      lastBullyPingAt: '2026-12-01T06:00:00Z',
    });
    expect(done.shouldPing).toBe(false);
    expect(done.missingItems).toEqual([]);
  });

  it('does not fire early for a future cycle month', () => {
    const beforeJan = new Date('2026-12-31T20:59:00Z'); // 22:59 Dec 31 Cairo
    const res = shouldSendMonthlyBullyPing({
      cycleMonth: '2027-01',
      now: beforeJan,
      planSubmittedAt: null,
      reportSubmittedAt: null,
      lastBullyPingAt: null,
    });
    expect(res.shouldPing).toBe(false);
  });
});
