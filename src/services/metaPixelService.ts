/**
 * Tenant-safe Meta Pixel (Facebook / Instagram Pixel) service.
 * Loads fbevents.js idempotently only when a valid numeric Pixel ID is enabled
 * in the tenant's StorefrontConfig.marketing settings.
 */

export type MetaPixelEventName =
  | 'PageView'
  | 'ViewContent'
  | 'AddToCart'
  | 'InitiateCheckout'
  | 'Lead'
  | 'CompleteRegistration'
  | 'Purchase';

type FbqFn = ((...args: unknown[]) => void) & {
  callMethod?: (...args: unknown[]) => void;
  queue?: unknown[];
  push?: (...args: unknown[]) => number;
  loaded?: boolean;
  version?: string;
};

declare global {
  interface Window {
    fbq?: FbqFn;
    _fbq?: FbqFn;
  }
}

let activePixelId: string | null = null;
let activeTestEventCode: string | null = null;
const initializedPixelIds = new Set<string>();

export function isValidMetaPixelId(pixelId?: string | null): boolean {
  const clean = String(pixelId || '').trim();
  return /^\d{8,20}$/.test(clean);
}

export function getActiveMetaPixelId(): string | null {
  return activePixelId;
}

export function isMetaPixelLoaded(): boolean {
  return Boolean(activePixelId && typeof window !== 'undefined' && typeof window.fbq === 'function');
}

function ensureFbqStub(): FbqFn | null {
  if (typeof window === 'undefined') return null;
  if (typeof window.fbq === 'function') return window.fbq;

  const fbqStub: FbqFn = function (...args: unknown[]) {
    if (fbqStub.callMethod) {
      fbqStub.callMethod(...args);
    } else if (Array.isArray(fbqStub.queue)) {
      fbqStub.queue.push(args);
    }
  };
  fbqStub.push = (...args: unknown[]) => {
    if (!Array.isArray(fbqStub.queue)) fbqStub.queue = [];
    return fbqStub.queue.push(args);
  };
  fbqStub.loaded = true;
  fbqStub.version = '2.0';
  fbqStub.queue = [];

  window.fbq = fbqStub;
  if (!window._fbq) window._fbq = fbqStub;

  if (typeof document !== 'undefined' && !document.getElementById('mitrixo-meta-pixel-script')) {
    const script = document.createElement('script');
    script.id = 'mitrixo-meta-pixel-script';
    script.async = true;
    script.src = 'https://connect.facebook.net/en_US/fbevents.js';
    const firstScript = document.getElementsByTagName('script')[0];
    if (firstScript?.parentNode) {
      firstScript.parentNode.insertBefore(script, firstScript);
    } else {
      document.head?.appendChild(script);
    }
  }

  return fbqStub;
}

export function initMetaPixel(
  pixelId: string,
  options?: { testEventCode?: string; skipInitialPageView?: boolean }
): boolean {
  const cleanId = String(pixelId || '').trim();
  if (!isValidMetaPixelId(cleanId)) return false;
  if (typeof window === 'undefined') return false;

  const fbq = ensureFbqStub();
  if (!fbq) return false;

  activePixelId = cleanId;
  activeTestEventCode = options?.testEventCode ? String(options.testEventCode).trim() || null : null;

  if (!initializedPixelIds.has(cleanId)) {
    fbq('init', cleanId);
    initializedPixelIds.add(cleanId);
    if (!options?.skipInitialPageView) {
      const payload = activeTestEventCode ? { test_event_code: activeTestEventCode } : undefined;
      if (payload) {
        fbq('track', 'PageView', payload);
      } else {
        fbq('track', 'PageView');
      }
    }
  }

  return true;
}

export function disableMetaPixel(): void {
  activePixelId = null;
  activeTestEventCode = null;
}

export function trackMetaPixelEvent(
  eventName: MetaPixelEventName,
  params?: Record<string, unknown>,
  eventId?: string
): boolean {
  if (!activePixelId || typeof window === 'undefined' || typeof window.fbq !== 'function') {
    return false;
  }

  const cleanParams: Record<string, unknown> = {};
  if (params && typeof params === 'object') {
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== '') {
        cleanParams[key] = value;
      }
    }
  }
  if (activeTestEventCode) {
    cleanParams.test_event_code = activeTestEventCode;
  }

  const eventOptions = eventId ? { eventID: String(eventId) } : undefined;

  if (Object.keys(cleanParams).length > 0 && eventOptions) {
    window.fbq('track', eventName, cleanParams, eventOptions);
  } else if (Object.keys(cleanParams).length > 0) {
    window.fbq('track', eventName, cleanParams);
  } else if (eventOptions) {
    window.fbq('track', eventName, {}, eventOptions);
  } else {
    window.fbq('track', eventName);
  }

  return true;
}

export function sendMetaPixelTestEvent(
  pixelId: string,
  testEventCode?: string
): { sent: boolean; eventId: string } {
  const eventId = `test_lead_${Date.now()}`;
  const cleanId = String(pixelId || '').trim();
  if (!isValidMetaPixelId(cleanId)) {
    return { sent: false, eventId };
  }
  const ok = initMetaPixel(cleanId, { testEventCode, skipInitialPageView: true });
  if (!ok) return { sent: false, eventId };

  const sent = trackMetaPixelEvent(
    'Lead',
    {
      content_name: 'Meta Pixel Verification Test',
      content_category: 'Diagnostic',
      ...(testEventCode ? { test_event_code: String(testEventCode).trim() } : {}),
    },
    eventId
  );

  return { sent, eventId };
}

/** Test-only reset helper. */
export function __resetMetaPixelForTests(): void {
  activePixelId = null;
  activeTestEventCode = null;
  initializedPixelIds.clear();
}
