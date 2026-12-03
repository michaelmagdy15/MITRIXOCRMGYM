import { db, getTenantId, auth } from '../firebase';
import { doc, getDoc, updateDoc, setDoc, collection, query, where, getDocs } from 'firebase/firestore';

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

function withAudibleDefaults(message: Record<string, any>) {
  return {
    priority: 'high',
    sound: 'default',
    channelId: MEMBER_ALERTS_CHANNEL_ID,
    ...message,
    data: {
      ...(message.data || {}),
      channelId: message.channelId || MEMBER_ALERTS_CHANNEL_ID,
      sound: message.sound || 'default',
    },
  };
}

/**
 * Saves the Expo Push Token to the user's account and client record in Firestore.
 */
export async function saveExpoPushToken(userId: string, token: string, clientRecordId?: string) {
  if (!userId || !token) return;
  try {
    // 1. Save to users collection
    const userRef = doc(db, 'users', userId);
    await setDoc(userRef, {
      expoPushToken: token,
      fcmToken: token,
      lastTokenUpdate: new Date().toISOString()
    }, { merge: true });
    console.log('[Push Service] Token saved to user profile:', token);

    // 2. Save to clients collection if clientRecordId is provided
    if (clientRecordId) {
      const clientRef = doc(db, 'clients', clientRecordId);
      await setDoc(clientRef, {
        expoPushToken: token,
        fcmToken: token
      }, { merge: true });
      console.log('[Push Service] Token saved to client profile:', token);
    }
  } catch (err) {
    console.error('[Push Service] Error saving push token:', err);
  }
}

/**
 * Sends a push notification to a single Expo push token.
 */
export async function sendPushNotification(expoPushToken: string, title: string, body: string, data?: any) {
  if (!expoPushToken || !expoPushToken.startsWith('ExponentPushToken')) {
    console.warn('[Push Service] Invalid Expo push token:', expoPushToken);
    return;
  }

  try {
    const brandedName = getTenantBrandedName();
    const finalTitle = brandedName ? `${brandedName}: ${title}` : title;

    const authHeaders = await getAuthHeader();
    const response = await fetch('/api/proxy-push', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders,
      },
      body: JSON.stringify({
        messages: [withAudibleDefaults({
          to: expoPushToken,
          title: finalTitle,
          body,
          data,
          categoryId: data?.categoryId || undefined
        })]
      }),
    });
    const resData = await response.json();
    console.log('[Push Service] Sent single push notification:', resData);
    return resData;
  } catch (err) {
    console.error('[Push Service] Error sending push notification:', err);
  }
}

/**
 * Sends a push notification to all staff and admins who have registered an Expo push token.
 */
export async function notifyAdmins(title: string, body: string, data?: any) {
  try {
    const q = query(
      collection(db, 'users'), 
      where('role', 'in', ['admin', 'crm_admin', 'super_admin', 'manager', 'rep'])
    );
    const snap = await getDocs(q);
    const tokens = snap.docs
      .map(doc => doc.data().expoPushToken)
      .filter((t): t is string => typeof t === 'string' && t.startsWith('ExponentPushToken'));

    if (tokens.length === 0) {
      console.log('[Push Service] No admin/staff tokens found to notify.');
      return;
    }

    const messages = tokens.map(token => withAudibleDefaults({
      to: token,
      title,
      body,
      data,
      categoryId: data?.categoryId || undefined
    }));

    // Route through the authenticated /api/proxy-push relay (consistent with all other
    // sends) instead of calling exp.host directly from the browser. The proxy requires a
    // Firebase ID token, and Expo accepts a single message object OR an array.
    const authHeaders = await getAuthHeader();
    const response = await fetch('/api/proxy-push', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders,
      },
      body: JSON.stringify(messages),
    });
    const resData = await response.json();
    console.log('[Push Service] Bulk Admin Push response:', resData);
  } catch (err) {
    console.error('[Push Service] Error notifying admins:', err);
  }
}

/**
 * Sends a push notification to a specific client/member.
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
    const token = clientData.expoPushToken;
    if (token) {
      await sendPushNotification(token, title, body, data);
    } else {
      console.log(`[Push Service] No push token registered for client: ${clientId}`);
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

    // 3. Collect mobile app Expo push tokens (query ONLY docs with a registered token)
    const clientsSnap = await getDocs(
      query(collection(db, 'clients'), where('expoPushToken', '>', ''))
    );
    const usersSnap = await getDocs(
      query(collection(db, 'users'), where('expoPushToken', '>', ''))
    );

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

    const uniqueTokens = Array.from(tokensSet);

    if (uniqueTokens.length === 0) {
      console.log('[Push Service] No mobile push tokens found, but announcement saved in-app.');
      return { successCount: 0, totalCount: 0, announcementId };
    }

    const chunks: string[][] = [];
    for (let i = 0; i < uniqueTokens.length; i += 100) {
      chunks.push(uniqueTokens.slice(i, i + 100));
    }

    let successCount = 0;
    const authHeaders = await getAuthHeader();
    for (const chunk of chunks) {
      const messages = chunk.map(token => withAudibleDefaults({
        to: token,
        title,
        body,
        data: { ...data, announcementId },
        categoryId: data?.categoryId || undefined
      }));

      const response = await fetch('/api/proxy-push', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
        },
        body: JSON.stringify({ messages }),
      });
      const resData = await response.json();
      console.log('[Push Service] Sent batch notifications:', resData);
      successCount += chunk.length;
    }

    return { successCount, totalCount: uniqueTokens.length, announcementId };
  } catch (err) {
    console.error('[Push Service] Error sending push to all members:', err);
    throw err;
  }
}
