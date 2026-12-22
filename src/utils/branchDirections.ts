export interface BranchCoordinates {
  lat: number;
  lng: number;
  pinLabel: string;
  displayName: string;
  address: string;
}

export const STRIKE_BRANCH_COORDINATES: Record<'maxim' | 'mivida' | 'impact', BranchCoordinates> = {
  maxim: {
    lat: 30.031929,
    lng: 31.498683,
    pinLabel: 'Strike Boxing Club - Maxim Compound',
    displayName: 'Maxim Compound Branch',
    address: 'Maxim Country Club',
  },
  mivida: {
    lat: 30.0070573,
    lng: 31.5357816,
    pinLabel: 'Strike Kickboxing - Mivida Compound',
    displayName: 'Mivida Compound Branch',
    address: 'Lake District',
  },
  impact: {
    lat: 30.0295773,
    lng: 31.496699,
    pinLabel: 'Impact by Strike - Maxim Mall',
    displayName: 'Impact by Strike',
    address: 'Maxim Mall',
  },
};

export function resolveBranchCoordinates(branchName: string): BranchCoordinates | null {
  const nameLower = String(branchName || '').toLowerCase();
  if (nameLower.includes('complex') || nameLower.includes('maxim compound') || nameLower.includes('maxim country')) {
    return STRIKE_BRANCH_COORDINATES.maxim;
  }
  if (nameLower.includes('mivida') || nameLower.includes('mvida')) {
    return STRIKE_BRANCH_COORDINATES.mivida;
  }
  if (nameLower.includes('impact')) {
    return STRIKE_BRANCH_COORDINATES.impact;
  }
  return null;
}

export function isIosUserAgent(
  ua: string = typeof navigator !== 'undefined' ? navigator.userAgent : '',
  platform: string = typeof navigator !== 'undefined' ? navigator.platform : '',
  maxTouchPoints: number = typeof navigator !== 'undefined' ? navigator.maxTouchPoints || 0 : 0
): boolean {
  return /iPhone|iPad|iPod/i.test(ua) || (platform === 'MacIntel' && maxTouchPoints > 1);
}

/**
 * Generates a pin-anchored maps deep link:
 * - Apple Maps on iOS: https://maps.apple.com/?ll=LAT,LNG&q=LABEL
 * - Google Maps elsewhere: https://maps.google.com/?q=LAT,LNG
 */
export function buildBranchDirectionsUrl(
  coords: { lat: number; lng: number; pinLabel: string },
  isIos: boolean = isIosUserAgent()
): string {
  if (isIos) {
    return `https://maps.apple.com/?ll=${coords.lat},${coords.lng}&q=${encodeURIComponent(coords.pinLabel)}`;
  }
  return `https://maps.google.com/?q=${coords.lat},${coords.lng}`;
}

export function openBranchDirections(url: string, isNativeApp: boolean): void {
  if (!url || typeof window === 'undefined') return;
  if (isNativeApp) {
    // Triggers onShouldStartLoadWithRequest -> 'external' -> Linking.openURL(url) in native WebView
    window.location.href = url;
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}
