import { db, getTenantId, auth } from '../firebase';
import { doc, getDoc, updateDoc, setDoc, collection, query, where, getDocs } from 'firebase/firestore';
import { isD1AdapterActive, sendExpoPushD1 } from '../lib/d1FirestoreAdapter';
import { extractValidWebPushSubscriptions, type WebPushSubscriptionRecord } from './webPushService';

export { extractValidWebPushSubscriptions, type WebPushSubscriptionRecord };

/**
 * Returns the current user's Firebase ID token, or null if unavailable.
 * Attached to /api/proxy-push requests now that the endpoint requires auth.
 */
async function getAuthHeader(): Promise<Record<string, string>> {
  try {
    const token = await auth.currentUser?.getIdToken();
    if (!token) return {};
    return { Authorization: `Bearer ${token}` };
  } catch {
    return {};
  }
}

function getTenantBrandedName(): string {
  try {
    const tenantId = getTenantId();
    if (!tenantId || tenantId === 'default') {
      return '';
    }
    if (tenantId.toLowerCase() === 'strike') {
      return 'STRIKE';
    }
    if (tenantId.toLowerCase().includes('inzan')) {
      return 'INZAN ATHLETICS';
    }
    return tenantId.charAt(0).toUpperCase() + tenantId.slice(1);
  } catch {
    return '';
  }
}

const MEMBER_ALERTS_CHANNEL_ID = 'member-alerts';
const EXPO_PUSH_TOKEN_RE = /^Expo(?:nent)?PushToken\[[^\]]+\]$/;

/**
 * Extracts and deduplicates valid Expo Push tokens from strings or token arrays.
 */
export function extractValidExpoTokens(...sources: unknown[]): string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];
  const pushIfValid = (val: unknown) => {
    if (typeof val !== 'string') return;
    const trimmed = val.trim();
    if (!EXPO_PUSH_TOKEN_RE.test(trimmed) || seen.has(trimmed)) return;
    seen.add(trimmed);
    ordered.push(trimmed);
  };

  for (const src of sources) {
    if (Array.isArray(src)) {
      for (const item of src) pushIfValid(item);
    } else {
      pushIfValid(src);
    }
  }
  return ordered;
}

export function withAudibleDefaults(message: Record<string, any>) {
  const msgData = message.data && typeof message.data === 'object' ? message.data : {};
  const isClickToCall = msgData.type === 'CLICK_TO_CALL';
  const channelId = message.channelId || MEMBER_ALERTS_CHANNEL_ID;
  const sound = message.sound || 'default';
  return {
    priority: 'high',
    sound,
    channelId,
    interruptionLevel: 'active',
    ...(isClickToCall ? { ttl: 120, categoryId: message.categoryId || 'click_to_call' } : {}),
    ...message,
    data: {
      ...msgData,
      channelId,
      sound,
    },
  };
}

async function dispatchExpoPushMessages(
  messages: Record<string, any>[],
  webPush?: {
    subscriptions?: WebPushSubscriptionRecord[];
    payload?: Record<string, unknown>;
    userId?: string;
    tag?: string;
    url?: string;
    ttl?: number;
  }
): Promise<{
  ok: boolean;
  sentCount: number;
  expoSentCount?: number;
  webPushSentCount?: number;
  data?: any;
  error?: string;
}> {
  const validMessages = messages.filter(
    (m) => m && typeof m.to === 'string' && EXPO_PUSH_TOKEN_RE.test(m.to.trim())
  );
  const validWebSubs = extractValidWebPushSubscriptions(webPush?.subscriptions);

  if (validMessages.length === 0 && validWebSubs.length === 0) {
    return { ok: false, sentCount: 0, error: 'No valid Expo push tokens or web push subscriptions' };
  }

  if (isD1AdapterActive()) {
    try {
      const res = await sendExpoPushD1({
        messages: validMessages,
        ...(validWebSubs.length > 0
          ? { webPushSubscriptions: validWebSubs as unknown as Array<Record<string, unknown>> }
          : {}),
        ...(webPush?.payload ? { webPushPayload: webPush.payload } : {}),
        ...(webPush?.userId ? { userId: webPush.userId } : {}),
        ...(webPush?.tag ? { tag: webPush.tag } : {}),
        ...(webPush?.url ? { url: webPush.url } : {}),
        ...(webPush?.ttl !== undefined ? { ttl: webPush.ttl } : {}),
      });
      const ok = Boolean(res?.ok && res.sentCount > 0);
      const firstErr = res?.errors?.[0];
      return {
        ok,
        sentCount: Number(res?.sentCount || 0),
        expoSentCount: Number(res?.expoSentCount || 0),
        webPushSentCount: Number(res?.webPushSentCount || 0),
        data: res?.data,
        ...(!ok && firstErr
          ? { error: firstErr.message || firstErr.error || 'Push delivery failed' }
          : {}),
      };
    } catch (err: any) {
      console.error('[Push Service] D1 Worker push relay error:', err);
      return {
        ok: false,
        sentCount: 0,
        error: err?.message || 'Push relay failed',
      };
    }
  }

  if (validMessages.length === 0) {
    return { ok: false, sentCount: 0, error: 'Web push requires active D1 relay' };
  }

  const authHeaders = await getAuthHeader();
  const response = await fetch('/api/proxy-push', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders,
    },
    body: JSON.stringify({ messages: validMessages }),
  });
  const resData = await response.json().catch(() => null);
  return {
    ok: response.ok,
    sentCount: response.ok ? validMessages.length : 0,
    data: resData,
    ...(!response.ok ? { error: `HTTP ${response.status}` } : {}),
  };
}

/**
 * Saves the Expo Push Token to the user's account (merging up to 5 device tokens so both Android & iOS receive alerts)
 * and optionally to their client record in Firestore/D1.
 */
export async function saveExpoPushToken(userId: string, token: string, clientRecordId?: string) {
  if (!userId || !token) return;
  const cleanToken = token.trim();
  try {
    const mergeTokensForDoc = async (colName: 'users' | 'clients', docId: string) => {
      const docRef = doc(db, colName, docId);
      let existingTokens: unknown[] = [];
      try {
        const snap = await getDoc(docRef);
        if (snap.exists()) {
          const d = snap.data();
          existingTokens = extractValidExpoTokens(d?.expoPushToken, d?.fcmToken, d?.expoPushTokens);
        }
      } catch {
        // Ignore read error and overwrite cleanly
      }
      const mergedTokens = extractValidExpoTokens(cleanToken, existingTokens).slice(0, 5);
      await setDoc(
        docRef,
        {
          expoPushToken: cleanToken,
          fcmToken: cleanToken,
          expoPushTokens: mergedTokens,
          lastTokenUpdate: new Date().toISOString(),
        },
        { merge: true }
      );
    };

    // 1. Save to users collection (CRM user ID)
    await mergeTokensForDoc('users', userId);
    console.log('[Push Service] Token saved to user profile:', cleanToken);

    // 1b. If Firebase Auth UID differs from CRM user ID, mirror there too so lookup by either ID succeeds
    const authUid = auth.currentUser?.uid;
    if (authUid && authUid !== userId) {
      await mergeTokensForDoc('users', authUid).catch(() => {});
    }

    // 2. Save to clients collection if clientRecordId is provided
    if (clientRecordId) {
      await mergeTokensForDoc('clients', clientRecordId);
      console.log('[Push Service] Token saved to client profile:', cleanToken);
    }
  } catch (err) {
    console.error('[Push Service] Error saving push token:', err);
  }
}

/**
 * Sends a push notification to native Expo push token(s) AND/OR Web Push PWA subscriptions.
 */
export async function sendPushNotification(
  expoPushTokenOrTokens: string | string[],
  title: string,
  body: string,
  data?: any,
  options?: {
    webPushSubscriptions?: WebPushSubscriptionRecord[];
    userId?: string;
    tag?: string;
    url?: string;
    ttl?: number;
  }
): Promise<{
  ok: boolean;
  sentCount: number;
  expoSentCount?: number;
  webPushSentCount?: number;
  data?: any;
  error?: string;
}> {
  const tokens = extractValidExpoTokens(expoPushTokenOrTokens);
  const webSubs = extractValidWebPushSubscriptions(options?.webPushSubscriptions);

  if (tokens.length === 0 && webSubs.length === 0) {
    console.warn('[Push Service] No valid Expo token or Web Push subscription:', expoPushTokenOrTokens);
    return { ok: false, sentCount: 0, error: 'No valid push tokens or web push subscriptions' };
  }

  try {
    const brandedName = getTenantBrandedName();
    const finalTitle = brandedName ? `${brandedName}: ${title}` : title;

    const messages = tokens.map((to) =>
      withAudibleDefaults({
        to,
        title: finalTitle,
        body,
        data,
        categoryId: data?.categoryId || undefined,
      })
    );

    const res = await dispatchExpoPushMessages(messages, {
      subscriptions: webSubs,
      userId: options?.userId,
      tag: options?.tag,
      url: options?.url,
      ttl: options?.ttl,
      payload: {
        title: finalTitle,
        body,
        data: data || {},
        ...(options?.tag ? { tag: options.tag } : {}),
        ...(options?.url ? { url: options.url } : {}),
      },
    });
    console.log('[Push Service] Push dispatch result:', res);
    return res;
  } catch (err: any) {
    console.error('[Push Service] Error sending push notification:', err);
    return { ok: false, sentCount: 0, error: err?.message || 'Push send error' };
  }
}

/**
 * Sends a push notification to all staff and admins who have registered an Expo push token or PWA Web Push subscription.
 */
export async function notifyAdmins(title: string, body: string, data?: any) {
  try {
    const q = query(
      collection(db, 'users'), 
      where('role', 'in', ['admin', 'crm_admin', 'super_admin', 'manager', 'rep'])
    );
    const snap = await getDocs(q);
    const tokens = extractValidExpoTokens(
      snap.docs.flatMap((d) => [d.data().expoPushToken, d.data().expoPushTokens])
    );
    const webSubs = extractValidWebPushSubscriptions(
      snap.docs.flatMap((d) => d.data().webPushSubscriptions)
    );

    if (tokens.length === 0 && webSubs.length === 0) {
      console.log('[Push Service] No admin/staff push destinations found to notify.');
      return;
    }

    const messages = tokens.map(token => withAudibleDefaults({
      to: token,
      title,
      body,
      data,
      categoryId: data?.categoryId || undefined
    }));

    const resData = await dispatchExpoPushMessages(messages, {
      subscriptions: webSubs,
      payload: {
        title,
        body,
        data: data || {},
        url: '/?tab=notifications',
      },
    });
    console.log('[Push Service] Bulk Admin Push response:', resData);
  } catch (err) {
    console.error('[Push Service] Error notifying admins:', err);
  }
}

/**
 * Sends a push notification to a specific client/member (Expo Push + PWA Web Push).
 */
export async function notifyClient(clientId: string, title: string, body: string, data?: any) {
  if (!clientId) return;
  try {
    const clientRef = doc(db, 'clients', clientId);
    const clientSnap = await getDoc(clientRef);
    if (!clientSnap.exists()) {
      console.warn(`[Push Service] Client document not found: ${clientId}`);
      return;
    }
    const clientData = clientSnap.data();
    const tokens = extractValidExpoTokens(
      clientData.expoPushToken,
      clientData.fcmToken,
      clientData.expoPushTokens
    );
    const webSubs = extractValidWebPushSubscriptions(clientData.webPushSubscriptions);
    if (tokens.length > 0 || webSubs.length > 0) {
      await sendPushNotification(tokens, title, body, data, {
        webPushSubscriptions: webSubs,
        userId: clientData.portalUserId || clientId,
        url: '/?tab=dashboard',
      });
    } else {
      console.log(`[Push Service] No push token or web sub registered for client: ${clientId}`);
    }
  } catch (err) {
    console.error('[Push Service] Error notifying client:', err);
  }
}

export async function notifyAllMembers(title: string, body: string, data?: any) {
  try {
    const nowIso = new Date().toISOString();
    const twoWeeksLaterIso = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
    let announcementId = '';

    // 1. Persist announcement to Firestore announcements collection so 100% of members see it in-app and on the website
    try {
      const annRef = doc(collection(db, 'announcements'));
      announcementId = annRef.id;

      await setDoc(annRef, {
        id: annRef.id,
        title,
        body,
        createdAt: nowIso,
        startDate: nowIso,
        endDate: twoWeeksLaterIso,
        priority: 10,
        isActive: true,
        audience: 'all_members',
        createdByName: data?.createdByName || 'Strike Admin',
        createdById: data?.createdById || 'admin',
        branch: data?.branch || 'ALL',
        linkUrl: data?.linkUrl || '',
        imageUrl: data?.imageUrl || ''
      });
      console.log('[Push Service] Announcement saved to announcements collection:', announcementId);
    } catch (saveErr) {
      console.error('[Push Service] Error saving to announcements collection:', saveErr);
    }

    // 2. Persist to systemNotifications collection (for staff/member notification bell feeds)
    try {
      const notifRef = doc(collection(db, 'systemNotifications'));
      await setDoc(notifRef, {
        id: notifRef.id,
        title,
        body,
        type: 'club_announcement',
        audience: 'members',
        severity: 'info',
        createdAt: nowIso,
        announcementId,
        readBy: []
      });
      console.log('[Push Service] Saved to systemNotifications collection');
    } catch (sysErr) {
      console.error('[Push Service] Error saving to systemNotifications collection:', sysErr);
    }

    // 3. Collect mobile app Expo push tokens & PWA Web Push subscriptions
    const [clientsSnap, usersSnap, allUsersSnap] = await Promise.all([
      getDocs(query(collection(db, 'clients'), where('expoPushToken', '>', ''))),
      getDocs(query(collection(db, 'users'), where('expoPushToken', '>', ''))),
      getDocs(collection(db, 'users')).catch(() => null),
    ]);

    const tokensSet = new Set<string>();

    clientsSnap.docs.forEach(doc => {
      const token = doc.data().expoPushToken;
      if (typeof token === 'string' && token.startsWith('ExponentPushToken')) {
        tokensSet.add(token);
      }
    });

    usersSnap.docs.forEach(doc => {
      const token = doc.data().expoPushToken;
      if (typeof token === 'string' && token.startsWith('ExponentPushToken')) {
        tokensSet.add(token);
      }
    });

    const webSubs = extractValidWebPushSubscriptions(
      clientsSnap.docs.flatMap((d) => d.data().webPushSubscriptions),
      usersSnap.docs.flatMap((d) => d.data().webPushSubscriptions),
      allUsersSnap ? allUsersSnap.docs.flatMap((d) => d.data().webPushSubscriptions) : []
    );

    const uniqueTokens = Array.from(tokensSet);

    if (uniqueTokens.length === 0 && webSubs.length === 0) {
      console.log('[Push Service] No mobile push tokens or web subs found, but announcement saved in-app.');
      return { successCount: 0, totalCount: 0, announcementId };
    }

    const chunks: string[][] = [];
    for (let i = 0; i < uniqueTokens.length; i += 100) {
      chunks.push(uniqueTokens.slice(i, i + 100));
    }

    let successCount = 0;
    if (chunks.length > 0) {
      for (let idx = 0; idx < chunks.length; idx++) {
        const chunk = chunks[idx];
        if (!chunk) continue;
        const messages = chunk.map(token => withAudibleDefaults({
          to: token,
          title,
          body,
          data: { ...data, announcementId },
          categoryId: data?.categoryId || undefined
        }));

        const resData = await dispatchExpoPushMessages(
          messages,
          idx === 0 && webSubs.length > 0
            ? {
                subscriptions: webSubs,
                payload: {
                  title,
                  body,
                  data: { ...data, announcementId },
                  url: '/?tab=notifications',
                },
              }
            : undefined
        );
        console.log('[Push Service] Sent batch notifications:', resData);
        if (resData.ok) {
          successCount += resData.sentCount;
        }
      }
    } else if (webSubs.length > 0) {
      const resData = await dispatchExpoPushMessages([], {
        subscriptions: webSubs,
        payload: {
          title,
          body,
          data: { ...data, announcementId },
          url: '/?tab=notifications',
        },
      });
      if (resData.ok) {
        successCount += resData.sentCount;
      }
    }

    return { successCount, totalCount: uniqueTokens.length + webSubs.length, announcementId };
  } catch (err) {
    console.error('[Push Service] Error sending push to all members:', err);
    throw err;
  }
}
