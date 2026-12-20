import { doc, getDoc, setDoc } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { fetchVapidPublicKeyD1, isD1AdapterActive, sendExpoPushD1 } from '../lib/d1FirestoreAdapter';
import { isRunningInNativeApp } from '../utils/nativeBridge';

export type WebPushPlatform = 'android-pwa' | 'ios-pwa' | 'android-web' | 'ios-web' | 'desktop-web';

export interface WebPushSubscriptionRecord {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  platform: WebPushPlatform;
  userAgent?: string;
  updatedAt: string;
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(fallback);
      }
    }, ms);
    promise
      .then((val) => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve(val);
        }
      })
      .catch(() => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve(fallback);
        }
      });
  });
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const clean = base64String.trim();
  const padding = '='.repeat((4 - (clean.length % 4)) % 4);
  const base64 = (clean + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function detectWebPushPlatform(): WebPushPlatform {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return 'desktop-web';
  }
  const ua = navigator.userAgent || '';
  const isStandalone =
    window.matchMedia?.('(display-mode: standalone)')?.matches === true ||
    window.matchMedia?.('(display-mode: fullscreen)')?.matches === true ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true;
  const isIOS =
    /iPhone|iPad|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);

  if (isAndroid) return isStandalone ? 'android-pwa' : 'android-web';
  if (isIOS) return isStandalone ? 'ios-pwa' : 'ios-web';
  return 'desktop-web';
}

export function isWebPushSupported(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  if (isRunningInNativeApp()) return false;
  return (
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window &&
    (window.isSecureContext || window.location.hostname === 'localhost')
  );
}

/**
 * Validates and deduplicates Web Push subscriptions (keeping newest entry per endpoint).
 */
export function extractValidWebPushSubscriptions(...sources: unknown[]): WebPushSubscriptionRecord[] {
  const byEndpoint = new Map<string, WebPushSubscriptionRecord>();

  const consider = (val: unknown) => {
    if (!val || typeof val !== 'object') return;
    const item = val as {
      endpoint?: unknown;
      keys?: { p256dh?: unknown; auth?: unknown } | null;
      platform?: unknown;
      userAgent?: unknown;
      updatedAt?: unknown;
    };
    if (typeof item.endpoint !== 'string') return;
    const endpoint = item.endpoint.trim();
    if (!endpoint.startsWith('https://')) return;
    try {
      new URL(endpoint);
    } catch {
      return;
    }
    if (!item.keys || typeof item.keys !== 'object') return;
    const p256dh = typeof item.keys.p256dh === 'string' ? item.keys.p256dh.trim() : '';
    const authKey = typeof item.keys.auth === 'string' ? item.keys.auth.trim() : '';
    if (p256dh.length < 20 || authKey.length < 10) return;

    if (!byEndpoint.has(endpoint)) {
      const platform =
        item.platform === 'android-pwa' ||
        item.platform === 'ios-pwa' ||
        item.platform === 'android-web' ||
        item.platform === 'ios-web' ||
        item.platform === 'desktop-web'
          ? item.platform
          : 'desktop-web';
      byEndpoint.set(endpoint, {
        endpoint,
        keys: { p256dh, auth: authKey },
        platform,
        ...(typeof item.userAgent === 'string' ? { userAgent: item.userAgent } : {}),
        updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : new Date().toISOString(),
      });
    }
  };

  for (const src of sources) {
    if (Array.isArray(src)) {
      for (const item of src) consider(item);
    } else {
      consider(src);
    }
  }

  return Array.from(byEndpoint.values());
}

/**
 * Persists a browser/PWA PushSubscription into `users/{userId}` (and mirrored authUid / client doc).
 */
export async function saveWebPushSubscriptionRecord(params: {
  userId: string;
  subscription: PushSubscriptionJSON | WebPushSubscriptionRecord;
  clientRecordId?: string;
}): Promise<boolean> {
  if (!params.userId) return false;
  const normalizedList = extractValidWebPushSubscriptions({
    endpoint: params.subscription.endpoint,
    keys: params.subscription.keys,
    platform:
      'platform' in params.subscription && params.subscription.platform
        ? params.subscription.platform
        : detectWebPushPlatform(),
    userAgent:
      'userAgent' in params.subscription && params.subscription.userAgent
        ? params.subscription.userAgent
        : typeof navigator !== 'undefined'
        ? (navigator.userAgent || '').slice(0, 180)
        : '',
    updatedAt: new Date().toISOString(),
  });
  const record = normalizedList[0];
  if (!record) return false;

  const mergeDoc = async (colName: 'users' | 'clients', docId: string) => {
    const ref = doc(db, colName, docId);
    let existing: WebPushSubscriptionRecord[] = [];
    try {
      const snap = await getDoc(ref);
      if (snap.exists()) {
        existing = extractValidWebPushSubscriptions(snap.data()?.webPushSubscriptions);
      }
    } catch {
      // ignore read failures
    }
    const merged = extractValidWebPushSubscriptions(record, existing).slice(0, 8);
    await setDoc(
      ref,
      {
        webPushSubscriptions: merged,
        lastWebPushUpdate: record.updatedAt,
      },
      { merge: true }
    );
  };

  await mergeDoc('users', params.userId);
  const authUid = auth.currentUser?.uid;
  if (authUid && authUid !== params.userId) {
    await mergeDoc('users', authUid).catch(() => {});
  }
  if (params.clientRecordId) {
    await mergeDoc('clients', params.clientRecordId).catch(() => {});
  }
  return true;
}

/**
 * Subscribes the current Android/iOS/Desktop PWA browser to standard VAPID Web Push
 * and persists the subscription to D1 so background & lock-screen pushes work when closed.
 */
export async function subscribeAndSaveWebPush(params: {
  userId: string;
  clientRecordId?: string;
  requestPermission?: boolean;
}): Promise<{
  ok: boolean;
  permission: NotificationPermission | 'unsupported';
  subscribed: boolean;
  endpoint?: string;
  reason?: string;
}> {
  if (!isWebPushSupported()) {
    return {
      ok: false,
      permission: 'unsupported',
      subscribed: false,
      reason: 'Web Push not supported in this context',
    };
  }

  let permission: NotificationPermission = Notification.permission;
  if (params.requestPermission && permission === 'default') {
    permission = await withTimeout(
      Notification.requestPermission(),
      8000,
      Notification.permission || 'default'
    );
  }
  if (permission !== 'granted') {
    return {
      ok: false,
      permission,
      subscribed: false,
      reason: `Notification permission is ${permission}`,
    };
  }

  if (!isD1AdapterActive()) {
    return {
      ok: false,
      permission,
      subscribed: false,
      reason: 'D1 push relay is inactive in this mode',
    };
  }

  const vapidPublicKey = await fetchVapidPublicKeyD1();
  if (!vapidPublicKey) {
    return {
      ok: false,
      permission,
      subscribed: false,
      reason: 'VAPID public key unavailable',
    };
  }

  const reg = await withTimeout(navigator.serviceWorker.ready, 6000, undefined);
  if (!reg || !reg.pushManager) {
    return {
      ok: false,
      permission,
      subscribed: false,
      reason: 'Service Worker pushManager not ready',
    };
  }

  const appServerKeyBytes = urlBase64ToUint8Array(vapidPublicKey);
  let subscription = await reg.pushManager.getSubscription();

  // If existing subscription belongs to an older/different VAPID key, rotate cleanly
  if (subscription && subscription.options?.applicationServerKey) {
    const existingKeyBytes = new Uint8Array(subscription.options.applicationServerKey);
    if (!bytesEqual(existingKeyBytes, appServerKeyBytes)) {
      await subscription.unsubscribe().catch(() => {});
      subscription = null;
    }
  }

  if (!subscription) {
    subscription = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: appServerKeyBytes as BufferSource,
    });
  }

  const json = subscription.toJSON();
  const saved = await saveWebPushSubscriptionRecord({
    userId: params.userId,
    clientRecordId: params.clientRecordId,
    subscription: json,
  });

  return {
    ok: saved,
    permission,
    subscribed: saved,
    endpoint: json.endpoint,
    ...(!saved ? { reason: 'Could not persist subscription keys' } : {}),
  };
}

export async function getCurrentDeviceWebPushStatus(): Promise<{
  supported: boolean;
  permission: NotificationPermission | 'unsupported';
  subscribed: boolean;
  endpoint?: string;
}> {
  if (!isWebPushSupported()) {
    return { supported: false, permission: 'unsupported', subscribed: false };
  }
  const permission = Notification.permission;
  if (permission !== 'granted') {
    return { supported: true, permission, subscribed: false };
  }
  const reg = await withTimeout(navigator.serviceWorker.ready, 2500, undefined);
  if (!reg || !reg.pushManager) {
    return { supported: true, permission, subscribed: false };
  }
  const sub = await reg.pushManager.getSubscription().catch(() => null);
  return {
    supported: true,
    permission,
    subscribed: Boolean(sub?.endpoint),
    ...(sub?.endpoint ? { endpoint: sub.endpoint } : {}),
  };
}

export async function sendTestWebPushToSelf(
  userId: string
): Promise<{ ok: boolean; sentCount: number; error?: string }> {
  if (!isWebPushSupported()) {
    return { ok: false, sentCount: 0, error: 'Web Push is not supported on this browser.' };
  }
  const ensureRes = await subscribeAndSaveWebPush({
    userId,
    requestPermission: true,
  });
  if (!ensureRes.subscribed) {
    return { ok: false, sentCount: 0, error: ensureRes.reason || 'Push subscription failed' };
  }
  const reg = await withTimeout(navigator.serviceWorker.ready, 3000, undefined);
  const sub = await reg?.pushManager.getSubscription().catch(() => null);
  const subJson = sub?.toJSON();
  const validSubs = extractValidWebPushSubscriptions(subJson);
  if (validSubs.length === 0) {
    return { ok: false, sentCount: 0, error: 'No active device push subscription found' };
  }

  const res = await sendExpoPushD1({
    userId,
    webPushSubscriptions: validSubs as unknown as Array<Record<string, unknown>>,
    webPushPayload: {
      title: 'INZAN ATHLETICS: Home Screen Push Ready',
      body: 'Background & Click-to-Call alerts are active on this device.',
      url: '/?tab=notifications',
      tag: 'inzan_test_push',
      requireInteraction: false,
      data: { type: 'TEST_PUSH', ts: Date.now() },
    },
  });

  return {
    ok: Boolean(res.ok && res.sentCount > 0),
    sentCount: Number(res.sentCount || 0),
    ...(!res.ok ? { error: res.errors?.[0]?.message || 'Push delivery failed' } : {}),
  };
}
