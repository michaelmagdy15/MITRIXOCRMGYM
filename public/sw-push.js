/* global self, clients */
// Service Worker Web Push & Notification Click Handler for INZAN Athletics / Strike PWAs
// Loaded via Workbox importScripts in sw.js so Android & iOS Home Screen PWAs receive
// background/lock-screen notifications even when the app tab is closed or suspended.

self.addEventListener('push', function (event) {
  var payload = {};
  if (event && event.data) {
    try {
      payload = event.data.json() || {};
    } catch (_) {
      try {
        var rawText = event.data.text();
        payload = { title: 'INZAN Athletics', body: rawText || 'New notification' };
      } catch (_) {
        payload = { title: 'INZAN Athletics', body: 'New notification' };
      }
    }
  }

  var data = payload && typeof payload.data === 'object' && payload.data ? payload.data : {};
  var isClickToCall = data.type === 'CLICK_TO_CALL';
  var title =
    typeof payload.title === 'string' && payload.title.trim()
      ? payload.title.trim()
      : isClickToCall
      ? 'Call ' + (data.leadName || 'Member')
      : 'INZAN Athletics';
  var body =
    typeof payload.body === 'string' && payload.body.trim()
      ? payload.body.trim()
      : isClickToCall && data.phoneNumber
      ? 'Tap to dial ' + data.phoneNumber + ' now'
      : 'Tap to open INZAN Athletics';

  var tag =
    typeof payload.tag === 'string' && payload.tag.trim()
      ? payload.tag.trim()
      : isClickToCall
      ? 'click_to_call_' + (data.requestId || 'latest')
      : 'inzan_push_' + Date.now();

  var options = {
    body: body,
    icon: typeof payload.icon === 'string' && payload.icon ? payload.icon : '/inzan-pwa-icon.png',
    badge: typeof payload.badge === 'string' && payload.badge ? payload.badge : '/inzan-favicon.png',
    vibrate: Array.isArray(payload.vibrate)
      ? payload.vibrate
      : isClickToCall
      ? [280, 100, 280, 100, 280]
      : [180, 80, 180],
    requireInteraction: Boolean(isClickToCall || payload.requireInteraction),
    renotify: payload.renotify !== undefined ? Boolean(payload.renotify) : true,
    tag: tag,
    data: {
      ...data,
      url: typeof payload.url === 'string' && payload.url ? payload.url : data.url || '/?pwa=1',
    },
  };

  if (Array.isArray(payload.actions) && payload.actions.length > 0) {
    options.actions = payload.actions;
  } else if (isClickToCall) {
    options.actions = [
      { action: 'dial_now', title: 'Call Now' },
      { action: 'dismiss', title: 'Dismiss' },
    ];
  }

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  if (event.action === 'dismiss') {
    return;
  }

  var data = (event.notification && event.notification.data) || {};
  var isClickToCall = data.type === 'CLICK_TO_CALL' && Boolean(data.phoneNumber);
  var targetUrl = isClickToCall
    ? '/?clickToCallDial=' +
      encodeURIComponent(String(data.phoneNumber)) +
      '&ctcLead=' +
      encodeURIComponent(String(data.leadName || 'Member')) +
      '&ctcReq=' +
      encodeURIComponent(String(data.requestId || '')) +
      '&ctcNotif=' +
      encodeURIComponent(String(data.notificationId || ''))
    : typeof data.url === 'string' && data.url
    ? data.url
    : '/?pwa=1';

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(function (clientList) {
        var origin = self.location.origin;
        for (var i = 0; i < clientList.length; i++) {
          var client = clientList[i];
          if (client && typeof client.url === 'string' && client.url.indexOf(origin) === 0) {
            var postMsg = isClickToCall
              ? {
                  type: 'SW_CLICK_TO_CALL',
                  phoneNumber: String(data.phoneNumber),
                  leadName: String(data.leadName || 'Member'),
                  requestId: String(data.requestId || ''),
                  notificationId: String(data.notificationId || ''),
                }
              : {
                  type: 'SW_NOTIFICATION_CLICK',
                  url: targetUrl,
                  data: data,
                };
            try {
              client.postMessage(postMsg);
            } catch (_) {
              // ignore postMessage failure
            }
            if (typeof client.focus === 'function') {
              return client.focus();
            }
            return client;
          }
        }
        if (typeof self.clients.openWindow === 'function') {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      })
      .catch(function () {
        if (typeof self.clients.openWindow === 'function') {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      })
  );
});

self.addEventListener('pushsubscriptionchange', function (event) {
  var oldSub = event && event.oldSubscription;
  var options = (oldSub && oldSub.options) || { userVisibleOnly: true };
  event.waitUntil(
    self.registration.pushManager
      .subscribe(options)
      .then(function (newSub) {
        var subJson = newSub && typeof newSub.toJSON === 'function' ? newSub.toJSON() : null;
        if (!subJson) return undefined;
        return self.clients
          .matchAll({ type: 'window', includeUncontrolled: true })
          .then(function (clientList) {
            for (var i = 0; i < clientList.length; i++) {
              try {
                clientList[i].postMessage({
                  type: 'SW_PUSH_SUBSCRIPTION_CHANGED',
                  subscription: subJson,
                });
              } catch (_) {
                // ignore
              }
            }
          });
      })
      .catch(function () {
        // Subscription renewal requires re-registering when the app opens next
      })
  );
});
