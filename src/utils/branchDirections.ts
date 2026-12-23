export interface BranchCoordinates {
  lat: number;
  lng: number;
  pinLabel: string;
  displayName: string;
  address: string;
  googleMapsUrl?: string;
}

export const MAXIM_OFFICIAL_MAP_URL = 'https://maps.app.goo.gl/2GL1a9skjnMza8VM8?g_st=ic';

export const DEPRECATED_MAXIM_MAP_URLS = new Set<string>([
  'https://maps.app.goo.gl/8BPj5eG8EtsZD66c8',
]);

export const STRIKE_BRANCH_COORDINATES: Record<'maxim' | 'mivida' | 'impact', BranchCoordinates> = {
  maxim: {
    lat: 30.031929,
    lng: 31.498683,
    pinLabel: 'Strike Boxing Club - Maxim Compound',
    displayName: 'Maxim Compound Branch',
    address: 'Maxim Country Club',
    googleMapsUrl: MAXIM_OFFICIAL_MAP_URL,
  },
  mivida: {
    lat: 30.0070573,
    lng: 31.5357816,
    pinLabel: 'Strike Kickboxing - Mivida Compound',
    displayName: 'Mivida Compound Branch',
    address: 'Lake District',
    googleMapsUrl: 'https://maps.app.goo.gl/hEM2eFL4fF2bqS8F7',
  },
  impact: {
    lat: 30.0295773,
    lng: 31.496699,
    pinLabel: 'Impact by Strike - Maxim Mall',
    displayName: 'Impact by Strike',
    address: 'Maxim Mall',
    googleMapsUrl: 'https://maps.app.goo.gl/4VnA5jAgiZx1RhjQ8',
  },
};

export function resolveBranchCoordinates(branchName: string): BranchCoordinates | null {
  const nameLower = String(branchName || '').toLowerCase();
  if (
    nameLower.includes('maxim') && !nameLower.includes('impact') && !nameLower.includes('mall') ||
    nameLower.includes('complex')
  ) {
    return STRIKE_BRANCH_COORDINATES.maxim;
  }
  if (nameLower.includes('mivida') || nameLower.includes('mvida')) {
    return STRIKE_BRANCH_COORDINATES.mivida;
  }
  if (nameLower.includes('impact') || nameLower.includes('maxim mall')) {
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
 * Generates a reliable Google Maps directions URL for all platforms
 * (iOS, Android, Safari, Chrome, and WebViews).
 */
export function buildBranchDirectionsUrl(
  coords: { lat: number; lng: number; pinLabel: string; googleMapsUrl?: string },
  _isIos: boolean = isIosUserAgent()
): string {
  if (coords.googleMapsUrl && /^https?:\/\//i.test(coords.googleMapsUrl.trim())) {
    return coords.googleMapsUrl.trim();
  }
  return `https://www.google.com/maps/search/?api=1&query=${coords.lat},${coords.lng}`;
}

/**
 * Resolves the best working directions URL for a branch, auto-upgrading any
 * deprecated Maxim shortlink stored in Firestore storefront settings.
 */
export function resolveBranchDirectionsUrl(
  branchNameOrId: string,
  customMapUrl?: string | null
): string | null {
  const trimmed = String(customMapUrl || '').trim();
  if (trimmed) {
    const normalized = trimmed.replace(/\/+$/, '');
    if (DEPRECATED_MAXIM_MAP_URLS.has(normalized) || DEPRECATED_MAXIM_MAP_URLS.has(trimmed)) {
      return MAXIM_OFFICIAL_MAP_URL;
    }
    if (/^https?:\/\//i.test(trimmed)) {
      return trimmed;
    }
  }

  const coords = resolveBranchCoordinates(branchNameOrId);
  if (coords) {
    return buildBranchDirectionsUrl(coords);
  }
  return null;
}

export function openBranchDirections(url: string, isNativeApp: boolean): void {
  if (!url || typeof window === 'undefined') return;
  if (isNativeApp) {
    // Triggers onShouldStartLoadWithRequest -> 'external' -> Linking.openURL(url) in native WebView
    window.location.href = url;
    return;
  }
  const win = window.open(url, '_blank', 'noopener,noreferrer');
  if (!win) {
    // Fallback when iOS Safari / standalone PWA blocks window.open
    window.location.href = url;
  }
}
