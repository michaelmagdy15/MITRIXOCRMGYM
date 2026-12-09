import { describe, expect, it } from 'vitest';
import { isPresenceActive, sanitizePresenceInput } from '../../shared/presence';

describe('live presence rules', () => {
  it('treats timestamps within 5 minutes as active and older ones as stale', () => {
    const now = Date.parse('2026-12-02T19:00:00.000Z');
    const twoMinAgo = '2026-12-02T18:58:00.000Z';
    const sevenMinAgo = '2026-12-02T18:53:00.000Z';

    expect(isPresenceActive(twoMinAgo, now)).toBe(true);
    expect(isPresenceActive(sevenMinAgo, now)).toBe(false);
    expect(isPresenceActive('not-a-date', now)).toBe(false);
    expect(isPresenceActive('', now)).toBe(false);
  });

  it('sanitizes activeView, entityTitle, and logOpen safely with length clamps', () => {
    const defaults = sanitizePresenceInput({});
    expect(defaults).toEqual({
      activeView: 'dashboard',
      entityTitle: '',
      logOpen: false,
    });

    const longView = 'v'.repeat(120);
    const longTitle = 't'.repeat(200);
    const sanitized = sanitizePresenceInput({
      activeView: `  ${longView}  `,
      entityTitle: `  ${longTitle}  `,
      logOpen: true,
    });
    expect(sanitized.activeView.length).toBe(80);
    expect(sanitized.entityTitle.length).toBe(140);
    expect(sanitized.logOpen).toBe(true);
  });
});
