import { describe, expect, it } from 'vitest';
import {
  INBODY_SLOT_DURATION_MINUTES,
  INBODY_TIME_SLOTS,
  addMinutesToTimeSlot,
  buildInBodyBookingId,
  formatInBodyTimeRange,
  formatInBodyTimeSlot,
  getAvailableInBodySlots,
  getMemberActiveBookingOnDate,
  hasInBodySlotOverlap,
  intervalsOverlap,
  isInBodyBookingDoc,
  normalizeInBodyStatus,
} from '../inbodyBooking';

describe('inbodyBooking helpers', () => {
  it('generates 20-minute slots from 09:00 through 21:40 (39 slots/day)', () => {
    expect(INBODY_SLOT_DURATION_MINUTES).toBe(20);
    expect(INBODY_TIME_SLOTS[0]).toBe('09:00');
    expect(INBODY_TIME_SLOTS[1]).toBe('09:20');
    expect(INBODY_TIME_SLOTS[2]).toBe('09:40');
    expect(INBODY_TIME_SLOTS[3]).toBe('10:00');
    expect(INBODY_TIME_SLOTS[INBODY_TIME_SLOTS.length - 1]).toBe('21:40');
    expect(INBODY_TIME_SLOTS).toHaveLength(39);
  });

  it('adds minutes and formats 24h slots and ranges cleanly', () => {
    expect(addMinutesToTimeSlot('09:00', 20)).toBe('09:20');
    expect(addMinutesToTimeSlot('09:40', 20)).toBe('10:00');
    expect(formatInBodyTimeSlot('09:00')).toBe('9:00 AM');
    expect(formatInBodyTimeSlot('12:20')).toBe('12:20 PM');
    expect(formatInBodyTimeSlot('18:40')).toBe('6:40 PM');
    expect(formatInBodyTimeRange('09:00', 20)).toBe('9:00 AM – 9:20 AM');
    expect(formatInBodyTimeRange('11:40', 20)).toBe('11:40 AM – 12:00 PM');
  });

  it('detects half-open interval overlaps accurately', () => {
    expect(intervalsOverlap(540, 560, 550, 570)).toBe(true);
    expect(intervalsOverlap(540, 560, 560, 580)).toBe(false);
    expect(intervalsOverlap(540, 570, 560, 580)).toBe(true);
  });

  it('builds deterministic booking IDs per branch, date, slot, and client', () => {
    expect(buildInBodyBookingId('c123', '2026-12-22', '14:20', 'Garden 8')).toBe(
      'inbody_garden-8_2026-12-22_1420_c123'
    );
  });

  it('identifies InBody booking documents by type, bookingType, or id prefix', () => {
    expect(isInBodyBookingDoc({ bookingType: 'inbody' })).toBe(true);
    expect(isInBodyBookingDoc({ type: 'InBody' })).toBe(true);
    expect(isInBodyBookingDoc({ id: 'inbody_garden-8_2026-12-22_1000_abc' })).toBe(true);
    expect(isInBodyBookingDoc({ id: 'class_123', type: 'group' })).toBe(false);
    expect(isInBodyBookingDoc(null)).toBe(false);
  });

  it('blocks overlapping intervals (including legacy 30-min bookings) and reopens cancelled/no-show', () => {
    const now = new Date(2026, 11, 21, 13, 30, 0); // 13:30 local
    const existing = [
      {
        id: 'legacy_30m',
        bookingType: 'inbody' as const,
        date: '2026-12-21',
        branch: 'Garden 8',
        timeSlot: '14:00',
        durationMinutes: 30, // 14:00–14:30 overlaps BOTH 14:00–14:20 and 14:20–14:40!
        status: 'booked' as const,
      },
      {
        id: 'cancelled_slot',
        bookingType: 'inbody' as const,
        date: '2026-12-21',
        branch: 'Garden 8',
        timeSlot: '15:00',
        status: 'cancelled' as const,
      },
      {
        id: 'noshow_slot',
        bookingType: 'inbody' as const,
        date: '2026-12-21',
        branch: 'Garden 8',
        timeSlot: '15:20',
        status: 'no-show' as const,
      },
      {
        id: 'other_branch',
        bookingType: 'inbody' as const,
        date: '2026-12-21',
        branch: 'Maxim',
        timeSlot: '15:40',
        status: 'booked' as const,
      },
    ];

    expect(
      hasInBodySlotOverlap({
        date: '2026-12-21',
        timeSlot: '14:20',
        branch: 'Garden 8',
        existingBookings: existing,
      })
    ).toBe(true);

    const slots = getAvailableInBodySlots({
      date: '2026-12-21',
      branch: 'Garden 8',
      now,
      existingBookings: existing,
    });

    const bySlot = new Map(slots.map((s) => [s.timeSlot, s]));
    expect(bySlot.get('13:40')?.available).toBe(false);
    expect(bySlot.get('13:40')?.reason).toBe('past'); // 13:30 + 15m = 13:45
    expect(bySlot.get('14:00')?.available).toBe(false);
    expect(bySlot.get('14:00')?.reason).toBe('booked');
    expect(bySlot.get('14:20')?.available).toBe(false);
    expect(bySlot.get('14:20')?.reason).toBe('booked'); // overlapped by legacy 30-min scan!
    expect(bySlot.get('14:40')?.available).toBe(true);
    expect(bySlot.get('14:40')?.rangeLabel).toBe('2:40 PM – 3:00 PM');
    expect(bySlot.get('15:00')?.available).toBe(true); // cancelled reopened
    expect(bySlot.get('15:20')?.available).toBe(true); // no-show reopened
    expect(bySlot.get('15:40')?.available).toBe(true); // different branch
  });

  it('prevents same member from double-booking on the same day', () => {
    const existing = [
      {
        id: 'b1',
        bookingType: 'inbody' as const,
        clientId: 'client-1',
        memberId: 'M-101',
        date: '2026-12-22',
        timeSlot: '10:00',
        branch: 'Garden 8',
        status: 'booked' as const,
      },
      {
        id: 'b2',
        bookingType: 'inbody' as const,
        clientId: 'client-1',
        date: '2026-12-23',
        timeSlot: '11:00',
        branch: 'Garden 8',
        status: 'cancelled' as const,
      },
    ];

    expect(
      getMemberActiveBookingOnDate({
        date: '2026-12-22',
        clientIds: ['client-1'],
        existingBookings: existing,
      })?.id
    ).toBe('b1');

    expect(
      getMemberActiveBookingOnDate({
        date: '2026-12-22',
        clientIds: ['M-101'],
        existingBookings: existing,
      })?.id
    ).toBe('b1');

    expect(
      getMemberActiveBookingOnDate({
        date: '2026-12-23',
        clientIds: ['client-1'],
        existingBookings: existing,
      })
    ).toBeNull();
  });

  it('normalizes booking statuses safely', () => {
    expect(normalizeInBodyStatus('completed')).toBe('completed');
    expect(normalizeInBodyStatus('Attended')).toBe('completed');
    expect(normalizeInBodyStatus('cancelled')).toBe('cancelled');
    expect(normalizeInBodyStatus('No Show')).toBe('no-show');
    expect(normalizeInBodyStatus('booked')).toBe('booked');
    expect(normalizeInBodyStatus(undefined)).toBe('booked');
  });
});
