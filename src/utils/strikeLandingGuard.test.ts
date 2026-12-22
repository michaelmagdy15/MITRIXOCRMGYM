import assert from 'node:assert/strict';
import {
  captureStrikeAttribution,
  getStoredStrikeAttribution,
  shouldShowStrikeLandingPage,
  trackStrikeEvent,
} from './strikeAnalytics';

// --- 1. shouldShowStrikeLandingPage guard tests ---

const baseWebStrike = {
  isStrike: true,
  isNativeApp: false,
  isStandalonePwa: false,
  isAuthenticated: false,
  search: '',
  pathname: '/',
};

// Shows ONLY for unauthenticated web browser visitors on Strike
assert.equal(shouldShowStrikeLandingPage(baseWebStrike), true);
assert.equal(shouldShowStrikeLandingPage({ ...baseWebStrike, search: '?trial=confirmed' }), true);
assert.equal(
  shouldShowStrikeLandingPage({ ...baseWebStrike, search: '?utm_source=instagram&fbclid=fb123' }),
  true
);
assert.equal(shouldShowStrikeLandingPage({ ...baseWebStrike, pathname: '/welcome' }), true);

// NEVER shows for INZAN
assert.equal(shouldShowStrikeLandingPage({ ...baseWebStrike, isStrike: false }), false);
assert.equal(
  shouldShowStrikeLandingPage({ ...baseWebStrike, isStrike: false, search: '?trial=confirmed' }),
  false
);

// NEVER shows for native apps / Capacitor / React Native WebView
assert.equal(shouldShowStrikeLandingPage({ ...baseWebStrike, isNativeApp: true }), false);

// NEVER shows for standalone installed PWA
assert.equal(shouldShowStrikeLandingPage({ ...baseWebStrike, isStandalonePwa: true }), false);

// NEVER shows for authenticated users
assert.equal(shouldShowStrikeLandingPage({ ...baseWebStrike, isAuthenticated: true }), false);

// NEVER shows when explicit app/portal/login query bypass params are present
for (const bypass of ['?app=1', '?portal=1', '?login=1', '?source=app', '?utm_source=ig&app=1', '?source=APP']) {
  assert.equal(
    shouldShowStrikeLandingPage({ ...baseWebStrike, search: bypass }),
    false,
    `Expected landing page to be hidden for search="${bypass}"`
  );
}

// NEVER shows on /login path
assert.equal(shouldShowStrikeLandingPage({ ...baseWebStrike, pathname: '/login' }), false);
assert.equal(shouldShowStrikeLandingPage({ ...baseWebStrike, pathname: '/login/' }), false);

// --- 2. captureStrikeAttribution & getStoredStrikeAttribution tests ---

const memoryStore = new Map<string, string>();
const mockWindow = {
  sessionStorage: {
    getItem: (k: string) => (memoryStore.has(k) ? memoryStore.get(k)! : null),
    setItem: (k: string, v: string) => {
      memoryStore.set(k, v);
    },
    removeItem: (k: string) => {
      memoryStore.delete(k);
    },
    clear: () => {
      memoryStore.clear();
    },
    key: () => null,
    length: 0,
  },
  location: {
    search: '',
    pathname: '/',
  },
  fbq: undefined as unknown as ((...args: unknown[]) => void) | undefined,
  gtag: undefined as unknown as ((...args: unknown[]) => void) | undefined,
};

(globalThis as Record<string, unknown>).window = mockWindow;

assert.equal(getStoredStrikeAttribution(), null);

const captured = captureStrikeAttribution(
  '?utm_source=meta&utm_medium=paid_social&utm_campaign=summer_boxing&utm_content=reel_1&utm_term=new_cairo&fbclid=fb_abc123&gclid=gc_xyz789',
  '/'
);

assert.ok(captured);
assert.equal(captured.utm_source, 'meta');
assert.equal(captured.utm_medium, 'paid_social');
assert.equal(captured.utm_campaign, 'summer_boxing');
assert.equal(captured.utm_content, 'reel_1');
assert.equal(captured.utm_term, 'new_cairo');
assert.equal(captured.fbclid, 'fb_abc123');
assert.equal(captured.gclid, 'gc_xyz789');
assert.equal(captured.landingPath, '/');
assert.ok(captured.capturedAt);

// Subsequent navigation without UTMs (e.g. ?trial=confirmed) preserves existing attribution
const preserved = captureStrikeAttribution('?trial=confirmed', '/');
assert.ok(preserved);
assert.equal(preserved.utm_source, 'meta');
assert.equal(preserved.fbclid, 'fb_abc123');
assert.equal(preserved.gclid, 'gc_xyz789');

// Stored getter returns the same attribution
const fromStorage = getStoredStrikeAttribution();
assert.equal(fromStorage?.utm_campaign, 'summer_boxing');

// Fresh attribution merges/overrides
const updated = captureStrikeAttribution('?utm_source=google&gclid=new_gclid', '/');
assert.equal(updated?.utm_source, 'google');
assert.equal(updated?.gclid, 'new_gclid');
assert.equal(updated?.utm_campaign, 'summer_boxing');

// --- 3. trackStrikeEvent tests ---

const fbqCalls: unknown[][] = [];
const gtagCalls: unknown[][] = [];
mockWindow.fbq = (...args: unknown[]) => fbqCalls.push(args);
mockWindow.gtag = (...args: unknown[]) => gtagCalls.push(args);

trackStrikeEvent('Lead', { content_name: 'Adults Boxing', branch: 'Maxim Compound' }, 'lead_42');
trackStrikeEvent('ClickAppDownload', { platform: 'ios' });

assert.deepEqual(fbqCalls[0], [
  'track',
  'Lead',
  { content_name: 'Adults Boxing', branch: 'Maxim Compound' },
  { eventID: 'lead_42' },
]);
assert.deepEqual(fbqCalls[1], ['trackCustom', 'ClickAppDownload', { platform: 'ios' }]);
assert.deepEqual(gtagCalls[0], [
  'event',
  'Lead',
  { content_name: 'Adults Boxing', branch: 'Maxim Compound' },
]);
assert.deepEqual(gtagCalls[1], ['event', 'ClickAppDownload', { platform: 'ios' }]);

console.log('ALL strikeLandingGuard tests passed!');
