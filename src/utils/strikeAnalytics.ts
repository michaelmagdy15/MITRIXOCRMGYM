/**
 * Strike Boxing Club — Landing Page Guard, Attribution, Analytics & Runtime SEO
 *
 * Strictly scoped to Strike web visitors. Never affects INZAN or native mobile apps.
 * Safe to import in Node/test environments (no top-level window/document access).
 */

import { isRunningInNativeApp } from './nativeBridge';
import {
  initMetaPixel,
  isMetaPixelLoaded,
  trackMetaPixelEvent,
  type MetaPixelEventName,
} from '../services/metaPixelService';

export interface StrikeLandingGuardInput {
  isStrike: boolean;
  isNativeApp: boolean;
  isStandalonePwa: boolean;
  isAuthenticated: boolean;
  search?: string;
  pathname?: string;
}

export interface StrikeAttribution {
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_content?: string;
  utm_term?: string;
  fbclid?: string;
  gclid?: string;
  capturedAt?: string;
  landingPath?: string;
}

export interface StrikeTrackingConfig {
  metaPixelId?: string;
  ga4MeasurementId?: string;
}

const ATTRIBUTION_STORAGE_KEY = 'strike_landing_attribution_v1';
const GA4_SCRIPT_ID = 'strike-ga4-script';
const SEO_JSONLD_ID = 'strike-landing-jsonld';

const ATTRIBUTION_KEYS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
  'utm_term',
  'fbclid',
  'gclid',
] as const;

const META_STANDARD_EVENTS = new Set<MetaPixelEventName>([
  'PageView',
  'ViewContent',
  'AddToCart',
  'InitiateCheckout',
  'Lead',
  'CompleteRegistration',
  'Purchase',
]);

let initializedGa4Id: string | null = null;

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
    Capacitor?: {
      isNativePlatform?: () => boolean;
    };
  }
}

/**
 * Returns true when running inside a native wrapper (React Native WebView, Expo, or Capacitor).
 * Safe in SSR/Node.
 */
export function detectNativeApp(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (isRunningInNativeApp()) return true;
    if (typeof window.Capacitor?.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) {
      return true;
    }
  } catch {
    // ignore bridge detection errors
  }
  return false;
}

/**
 * Returns true when running as an installed standalone PWA.
 * Safe in SSR/Node.
 */
export function detectStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.matchMedia?.('(display-mode: standalone)').matches) return true;
    if (typeof navigator !== 'undefined' && (navigator as { standalone?: boolean }).standalone === true) {
      return true;
    }
  } catch {
    // ignore matchMedia errors
  }
  return false;
}

/**
 * Pure guard determining whether the public Strike web landing page should be shown.
 *
 * Returns `true` ONLY for unauthenticated web browser visitors on Strike who are:
 * - NOT inside a native app / Capacitor / React Native WebView
 * - NOT inside a standalone installed PWA
 * - NOT passing `?app=1`, `?portal=1`, `?login=1`, or `?source=app`
 * - NOT on `/login`
 *
 * NEVER returns `true` for INZAN (`isStrike === false`).
 */
export function shouldShowStrikeLandingPage({
  isStrike,
  isNativeApp,
  isStandalonePwa,
  isAuthenticated,
  search = '',
  pathname = '/',
}: StrikeLandingGuardInput): boolean {
  if (!isStrike) return false;
  if (isAuthenticated) return false;
  if (isNativeApp) return false;
  if (isStandalonePwa) return false;

  const normalizedPath = String(pathname || '/').trim().toLowerCase().replace(/\/+$/, '') || '/';
  if (normalizedPath === '/login') return false;

  const rawSearch = String(search || '').trim();
  if (rawSearch) {
    const params = new URLSearchParams(rawSearch.startsWith('?') ? rawSearch.slice(1) : rawSearch);
    const appParam = (params.get('app') || '').trim().toLowerCase();
    const portalParam = (params.get('portal') || '').trim().toLowerCase();
    const loginParam = (params.get('login') || '').trim().toLowerCase();
    const sourceParam = (params.get('source') || '').trim().toLowerCase();

    if (appParam === '1' || appParam === 'true') return false;
    if (portalParam === '1' || portalParam === 'true') return false;
    if (loginParam === '1' || loginParam === 'true') return false;
    if (sourceParam === 'app') return false;
  }

  return true;
}

function getSafeSessionStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage;
    }
  } catch {
    // ignore storage access errors
  }
  return null;
}

/**
 * Reads persisted UTM & ad click-ID attribution from sessionStorage.
 */
export function getStoredStrikeAttribution(): StrikeAttribution | null {
  const storage = getSafeSessionStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(ATTRIBUTION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StrikeAttribution;
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Captures UTM & ad click-ID params from the current URL (or override search string)
 * and persists them into sessionStorage. Existing attribution is preserved if the
 * current URL has no new attribution parameters (e.g. after navigating to `?trial=confirmed`).
 */
export function captureStrikeAttribution(searchOverride?: string, pathnameOverride?: string): StrikeAttribution | null {
  const rawSearch =
    searchOverride !== undefined
      ? searchOverride
      : typeof window !== 'undefined'
        ? window.location.search
        : '';

  const params = new URLSearchParams(rawSearch.startsWith('?') ? rawSearch.slice(1) : rawSearch);
  const incoming: StrikeAttribution = {};
  let hasIncoming = false;

  for (const key of ATTRIBUTION_KEYS) {
    const val = (params.get(key) || '').trim();
    if (val) {
      incoming[key] = val.slice(0, 200);
      hasIncoming = true;
    }
  }

  const existing = getStoredStrikeAttribution();
  if (!hasIncoming) {
    return existing;
  }

  const merged: StrikeAttribution = {
    ...(existing || {}),
    ...incoming,
    capturedAt: new Date().toISOString(),
    landingPath:
      pathnameOverride !== undefined
        ? pathnameOverride
        : typeof window !== 'undefined'
          ? window.location.pathname
          : '/',
  };

  const storage = getSafeSessionStorage();
  if (storage) {
    try {
      storage.setItem(ATTRIBUTION_STORAGE_KEY, JSON.stringify(merged));
    } catch {
      // ignore quota/private mode errors
    }
  }

  return merged;
}

function isValidGa4MeasurementId(id?: string | null): boolean {
  const clean = String(id || '').trim();
  return /^G-[A-Z0-9]{6,15}$/i.test(clean);
}

/**
 * Initializes Strike runtime tracking (Meta Pixel and/or GA4) idempotently.
 * Safe to call multiple times or with missing IDs.
 */
export function initStrikeTracking(config: StrikeTrackingConfig = {}): {
  metaPixelReady: boolean;
  ga4Ready: boolean;
} {
  let metaPixelReady = false;
  let ga4Ready = false;

  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { metaPixelReady, ga4Ready };
  }

  if (config.metaPixelId) {
    try {
      metaPixelReady = initMetaPixel(config.metaPixelId);
    } catch {
      metaPixelReady = false;
    }
  } else {
    metaPixelReady = isMetaPixelLoaded();
  }

  const ga4Id = String(config.ga4MeasurementId || '').trim();
  if (isValidGa4MeasurementId(ga4Id)) {
    try {
      if (!document.getElementById(GA4_SCRIPT_ID)) {
        const script = document.createElement('script');
        script.id = GA4_SCRIPT_ID;
        script.async = true;
        script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(ga4Id)}`;
        document.head?.appendChild(script);
      }

      if (!Array.isArray(window.dataLayer)) {
        window.dataLayer = [];
      }
      if (typeof window.gtag !== 'function') {
        window.gtag = function gtag(...args: unknown[]) {
          window.dataLayer?.push(args);
        };
      }

      if (initializedGa4Id !== ga4Id) {
        window.gtag('js', new Date());
        window.gtag('config', ga4Id, { send_page_view: true });
        initializedGa4Id = ga4Id;
      }
      ga4Ready = true;
    } catch {
      ga4Ready = false;
    }
  } else if (initializedGa4Id && typeof window.gtag === 'function') {
    ga4Ready = true;
  }

  return { metaPixelReady, ga4Ready };
}

/**
 * Tracks a Strike landing page event across Meta Pixel and GA4 (when initialized).
 * Standard Meta events use `trackMetaPixelEvent`; custom events use `fbq('trackCustom', ...)`.
 */
export function trackStrikeEvent(
  eventName: string,
  payload?: Record<string, unknown>,
  eventId?: string
): void {
  if (typeof window === 'undefined') return;
  const cleanName = String(eventName || '').trim();
  if (!cleanName) return;

  try {
    if (META_STANDARD_EVENTS.has(cleanName as MetaPixelEventName)) {
      if (isMetaPixelLoaded()) {
        trackMetaPixelEvent(cleanName as MetaPixelEventName, payload, eventId);
      } else if (typeof window.fbq === 'function') {
        if (eventId) {
          window.fbq('track', cleanName, payload || {}, { eventID: eventId });
        } else if (payload) {
          window.fbq('track', cleanName, payload);
        } else {
          window.fbq('track', cleanName);
        }
      }
    } else if (typeof window.fbq === 'function') {
      if (eventId) {
        window.fbq('trackCustom', cleanName, payload || {}, { eventID: eventId });
      } else if (payload) {
        window.fbq('trackCustom', cleanName, payload);
      } else {
        window.fbq('trackCustom', cleanName);
      }
    }
  } catch {
    // ignore pixel errors
  }

  try {
    if (typeof window.gtag === 'function') {
      window.gtag('event', cleanName, payload || {});
    }
  } catch {
    // ignore GA4 errors
  }
}

function upsertMetaTag(attr: 'name' | 'property', key: string, content: string): void {
  if (typeof document === 'undefined' || !document.head) return;
  let el = document.head.querySelector(`meta[${attr}="${key}"]`) as HTMLMetaElement | null;
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

/**
 * Injects Strike Boxing Club SEO metadata (title, description, OpenGraph, and JSON-LD
 * `SportsActivityLocation`) strictly at runtime so `index.html` and INZAN remain untouched.
 */
export function injectStrikeLandingSeo(): void {
  if (typeof document === 'undefined' || !document.head) return;

  const title = 'Strike Boxing Club — Adults, Juniors & Kids Boxing in New Cairo';
  const description =
    'Train at Strike Boxing Club in Maxim Compound, Mivida Compound, and Impact by Strike (Maxim Mall). Book your free trial session for Adults, Juniors, or Kids Boxing.';
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://strike-egy.com';
  const ogImage = `${origin}/strike_slide_outdoor.png`;

  document.title = title;
  upsertMetaTag('name', 'description', description);
  upsertMetaTag('property', 'og:title', title);
  upsertMetaTag('property', 'og:description', description);
  upsertMetaTag('property', 'og:type', 'website');
  upsertMetaTag('property', 'og:site_name', 'Strike Boxing Club');
  upsertMetaTag('property', 'og:image', ogImage);

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'SportsActivityLocation',
    name: 'Strike Boxing Club',
    description,
    url: origin,
    logo: `${origin}/strikelogo.png`,
    image: ogImage,
    sport: 'Boxing',
    location: [
      {
        '@type': 'Place',
        name: 'Strike Boxing Club - Maxim Compound',
        geo: { '@type': 'GeoCoordinates', latitude: 30.031929, longitude: 31.498683 },
      },
      {
        '@type': 'Place',
        name: 'Strike Kickboxing - Mivida Compound',
        geo: { '@type': 'GeoCoordinates', latitude: 30.0070573, longitude: 31.5357816 },
      },
      {
        '@type': 'Place',
        name: 'Impact by Strike - Maxim Mall',
        geo: { '@type': 'GeoCoordinates', latitude: 30.0295773, longitude: 31.496699 },
      },
    ],
  };

  let script = document.getElementById(SEO_JSONLD_ID) as HTMLScriptElement | null;
  if (!script) {
    script = document.createElement('script');
    script.id = SEO_JSONLD_ID;
    script.type = 'application/ld+json';
    document.head.appendChild(script);
  }
  script.textContent = JSON.stringify(jsonLd);
}
