import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  MAXIM_OFFICIAL_MAP_URL,
  STRIKE_BRANCH_COORDINATES,
  buildBranchDirectionsUrl,
  resolveBranchCoordinates,
  resolveBranchDirectionsUrl,
  openBranchDirections,
} from './branchDirections';

describe('branchDirections', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('resolves Maxim official Google Maps URL for Maxim Compound / Maxim', () => {
    expect(resolveBranchDirectionsUrl('Maxim Compound')).toBe(MAXIM_OFFICIAL_MAP_URL);
    expect(resolveBranchDirectionsUrl('Maxim')).toBe(MAXIM_OFFICIAL_MAP_URL);
    expect(buildBranchDirectionsUrl(STRIKE_BRANCH_COORDINATES.maxim, true)).toBe(MAXIM_OFFICIAL_MAP_URL);
    expect(buildBranchDirectionsUrl(STRIKE_BRANCH_COORDINATES.maxim, false)).toBe(MAXIM_OFFICIAL_MAP_URL);
  });

  it('auto-upgrades deprecated Maxim shortlink stored in Firestore', () => {
    expect(
      resolveBranchDirectionsUrl('Maxim Compound', 'https://maps.app.goo.gl/8BPj5eG8EtsZD66c8')
    ).toBe(MAXIM_OFFICIAL_MAP_URL);
  });

  it('resolves Mivida and Impact branches properly', () => {
    expect(resolveBranchCoordinates('Mivida Compound')?.googleMapsUrl).toBe(
      'https://maps.app.goo.gl/hEM2eFL4fF2bqS8F7'
    );
    expect(resolveBranchCoordinates('Impact by Strike')?.googleMapsUrl).toBe(
      'https://maps.app.goo.gl/4VnA5jAgiZx1RhjQ8'
    );
    expect(resolveBranchDirectionsUrl('Mivida')).toBe('https://maps.app.goo.gl/hEM2eFL4fF2bqS8F7');
    expect(resolveBranchDirectionsUrl('Impact by Strike')).toBe('https://maps.app.goo.gl/4VnA5jAgiZx1RhjQ8');
  });

  it('preserves valid custom non-deprecated map URLs', () => {
    expect(resolveBranchDirectionsUrl('Custom Branch', 'https://maps.app.goo.gl/custom123')).toBe(
      'https://maps.app.goo.gl/custom123'
    );
  });

  it('falls back to Google Maps search URL if coords have no googleMapsUrl', () => {
    expect(
      buildBranchDirectionsUrl({ lat: 30.1, lng: 31.5, pinLabel: 'Test Pin' }, true)
    ).toBe('https://www.google.com/maps/search/?api=1&query=30.1,31.5');
  });

  it('falls back to location.href when window.open is blocked (returns null)', () => {
    const originalWindow = (globalThis as any).window;
    const mockLocation = { href: '' };
    const mockOpen = vi.fn().mockReturnValue(null);
    (globalThis as any).window = {
      open: mockOpen,
      location: mockLocation,
    };

    try {
      openBranchDirections(MAXIM_OFFICIAL_MAP_URL, false);
      expect(mockOpen).toHaveBeenCalledWith(MAXIM_OFFICIAL_MAP_URL, '_blank', 'noopener,noreferrer');
      expect(mockLocation.href).toBe(MAXIM_OFFICIAL_MAP_URL);
    } finally {
      (globalThis as any).window = originalWindow;
    }
  });
});
