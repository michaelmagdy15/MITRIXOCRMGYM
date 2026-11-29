import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_BOOKING_WINDOW_CONFIG,
  getSessionStartTime,
  getBookingCutoffMinutes,
  isBookingCutoffExceeded,
  formatCutoffBadgeText,
} from './bookingCutoff';
import { generateStrikeClassesForDateRange } from '../constants/strikeSchedules';

test('Booking Cutoff & Strike Schedule 60-Minute Rule Test Suite', async (t) => {
  await t.test('1. Naive ISO startTime parses in Africa/Cairo regardless of server TZ', () => {
    // Nov 29, 2026 is winter time in Egypt (UTC+2), so 19:00 Cairo === 17:00 UTC
    const start = getSessionStartTime({ startTime: '2026-11-29T19:00:00' });
    assert.ok(start);
    assert.equal(start.toISOString(), '2026-11-29T17:00:00.000Z');
  });

  await t.test('2. Explicit Z and timezone-offset timestamps preserve exact instant', () => {
    const zStart = getSessionStartTime({ startTime: '2026-11-29T17:00:00.000Z' });
    const offsetStart = getSessionStartTime({ startTime: '2026-11-29T19:00:00+02:00' });
    assert.ok(zStart && offsetStart);
    assert.equal(zStart.toISOString(), '2026-11-29T17:00:00.000Z');
    assert.equal(offsetStart.toISOString(), '2026-11-29T17:00:00.000Z');
  });

  await t.test('3. 60-minute cutoff allows 60+ minutes before start and blocks inside final 60 minutes', () => {
    const session = { startTime: '2026-11-29T19:00:00', cutoffMinutes: 60 }; // 17:00 UTC

    // 65 minutes before start (15:55 UTC) -> allowed
    assert.equal(isBookingCutoffExceeded(session, 60, new Date('2026-11-29T15:55:00.000Z')), false);

    // Exactly 60 minutes before start (16:00 UTC) -> allowed
    assert.equal(isBookingCutoffExceeded(session, 60, new Date('2026-11-29T16:00:00.000Z')), false);

    // 59 minutes before start (16:01 UTC) -> blocked
    assert.equal(isBookingCutoffExceeded(session, 60, new Date('2026-11-29T16:01:00.000Z')), true);

    // 30 minutes before start (16:30 UTC) -> blocked
    assert.equal(isBookingCutoffExceeded(session, 60, new Date('2026-11-29T16:30:00.000Z')), true);

    // 15 minutes before start (16:45 UTC) -> blocked
    assert.equal(isBookingCutoffExceeded(session, 60, new Date('2026-11-29T16:45:00.000Z')), true);
  });

  await t.test('4. Hierarchy: session.cutoffMinutes -> bookingWindow.defaultCutoffMinutes -> default (60)', () => {
    assert.equal(DEFAULT_BOOKING_WINDOW_CONFIG.defaultCutoffMinutes, 60);
    assert.equal(getBookingCutoffMinutes({ cutoffMinutes: 90 }, { defaultCutoffMinutes: 60 }), 90);
    assert.equal(getBookingCutoffMinutes({}, { defaultCutoffMinutes: 45 }), 45);
    assert.equal(getBookingCutoffMinutes({}, {}), 60);
    assert.equal(formatCutoffBadgeText(60), '1h');
  });

  await t.test('5. Strike schedule generator sets cutoffMinutes=60 for all Adults, Juniors, and Kids sessions', () => {
    const generated = generateStrikeClassesForDateRange(new Date('2026-11-29T10:00:00.000Z'), 7);
    assert.ok(generated.length > 0);
    const categories = new Set(generated.map((c) => c.category));
    assert.ok(categories.has('Adults'));
    assert.ok(categories.has('Juniors'));
    assert.ok(categories.has('Kids'));
    const nonSixty = generated.filter((c) => c.cutoffMinutes !== 60);
    assert.equal(nonSixty.length, 0);
  });
});
