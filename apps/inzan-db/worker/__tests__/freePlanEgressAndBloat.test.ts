import { describe, expect, it } from 'vitest';
import { capUserNotificationBloat } from '../pgPrimaryStore';

describe('capUserNotificationBloat', () => {
  it('passes through non-users collections unchanged', () => {
    const input = {
      dismissedNotifications: Array.from({ length: 200 }, (_, i) => `n-${i}`),
      readNotifications: Array.from({ length: 200 }, (_, i) => `r-${i}`),
    };
    const result = capUserNotificationBloat('clients', input);
    expect(result).toBe(input);
  });

  it('returns the exact same reference when users doc is already within caps', () => {
    const input = {
      name: 'Coach',
      dismissedNotifications: ['a', 'b'],
      readNotifications: ['c'],
      dismissedNotificationHistory: [{ id: 'h1', dismissedAt: '2026-12-01T00:00:00.000Z' }],
    };
    const result = capUserNotificationBloat('users', input);
    expect(result).toBe(input);
  });

  it('dedupes and caps dismissedNotifications and readNotifications to last 100 unique IDs without mutating input', () => {
    const dismissed = [
      ...Array.from({ length: 120 }, (_, i) => `d-${i}`),
      'd-5', // duplicate re-added at the tail should survive
    ];
    const read = Array.from({ length: 130 }, (_, i) => `r-${i}`);
    const input = {
      uid: 'u1',
      dismissedNotifications: dismissed,
      readNotifications: read,
    };
    const result = capUserNotificationBloat('users', input);

    expect(result).not.toBe(input);
    expect(input.dismissedNotifications.length).toBe(121);
    expect(input.readNotifications.length).toBe(130);

    const nextDismissed = result.dismissedNotifications as string[];
    const nextRead = result.readNotifications as string[];
    expect(nextDismissed.length).toBe(100);
    expect(nextDismissed[nextDismissed.length - 1]).toBe('d-5');
    expect(nextDismissed.filter((x) => x === 'd-5').length).toBe(1);
    expect(nextRead.length).toBe(100);
    expect(nextRead[0]).toBe('r-30');
    expect(nextRead[99]).toBe('r-129');
  });

  it('sorts newest-first, dedupes by id, and caps dismissedNotificationHistory to 30 entries', () => {
    const history = [
      ...Array.from({ length: 45 }, (_, i) => ({
        id: `h-${i}`,
        dismissedAt: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString(),
        title: `Notice ${i}`,
      })),
      // Duplicate older copy of h-44 should be dropped in favor of the newer one
      {
        id: 'h-44',
        dismissedAt: new Date(Date.UTC(2026, 10, 1)).toISOString(),
        title: 'Old Notice 44',
      },
      // Item with empty id should be ignored
      { id: '', dismissedAt: '2026-12-30T00:00:00.000Z', title: 'Invalid' },
    ];
    const result = capUserNotificationBloat('users', { dismissedNotificationHistory: history });
    const nextHistory = result.dismissedNotificationHistory as Array<{ id: string; title: string }>;

    expect(nextHistory.length).toBe(30);
    expect(nextHistory[0].id).toBe('h-44');
    expect(nextHistory[0].title).toBe('Notice 44');
    expect(nextHistory[29].id).toBe('h-15');
  });
});
