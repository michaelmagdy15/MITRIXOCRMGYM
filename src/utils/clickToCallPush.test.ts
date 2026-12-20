import assert from 'node:assert/strict';
import {
  extractValidExpoTokens,
  extractValidWebPushSubscriptions,
  withAudibleDefaults,
} from '../services/pushService';
import { parseClickToCallUrlParams } from '../services/clickToCallService';

// 1. Token extraction & deduplication across strings + arrays (rejects invalid strings)
const tokens = extractValidExpoTokens(
  'ExponentPushToken[ios-token-111]',
  ['ExponentPushToken[ios-token-111]', 'ExpoPushToken[android-token-222]', '', 'invalid-token', null],
  'ExponentPushToken[ios-token-111]'
);
assert.deepEqual(tokens, [
  'ExponentPushToken[ios-token-111]',
  'ExpoPushToken[android-token-222]',
]);

// Empty / garbage yields []
assert.deepEqual(extractValidExpoTokens('', null, undefined, 'fcm-raw-string'), []);

// 2. CLICK_TO_CALL payload uses 'active' iOS interruptionLevel (no time-sensitive entitlement required),
// omits non-standard _displayInForeground, and sets Android high-priority heads-up channel
const callPayload = withAudibleDefaults({
  to: 'ExponentPushToken[ios-token-111]',
  title: 'INZAN ATHLETICS: 📞 Call Ahmed',
  body: 'Tap to dial +201012345678 now',
  data: {
    type: 'CLICK_TO_CALL',
    phoneNumber: '+201012345678',
    leadName: 'Ahmed',
  },
});

assert.equal(callPayload.priority, 'high');
assert.equal(callPayload.sound, 'default');
assert.equal(callPayload.channelId, 'member-alerts');
assert.equal(callPayload.interruptionLevel, 'active');
assert.equal(callPayload.categoryId, 'click_to_call');
assert.equal(callPayload.ttl, 120);
assert.equal('_displayInForeground' in callPayload, false);
assert.equal(callPayload.data.channelId, 'member-alerts');
assert.equal(callPayload.data.sound, 'default');

// 3. Regular notification preserves active interruptionLevel
const regularPayload = withAudibleDefaults({
  to: 'ExponentPushToken[android-token-222]',
  title: 'Class Reminder',
  body: 'Boxing starts in 30m',
  data: { type: 'class_reminder' },
});
assert.equal(regularPayload.priority, 'high');
assert.equal(regularPayload.interruptionLevel, 'active');
assert.equal(regularPayload.channelId, 'member-alerts');

// 4. Web Push subscription validation & deduplication for Android/iOS Home Screen PWAs
const validP256dh = 'BOr7jK2sA3vX9mP0wQ1rT4yU6iO8pL2kJ5hG7fD9sA3zX1cV4bN6mM8qW2eR5tY7uI9oP0aS3dF6gH8jK';
const validAuth = 'aBcDeFgHiJkLmNoPqRsTuV';
const webSubs = extractValidWebPushSubscriptions(
  [
    {
      endpoint: 'https://fcm.googleapis.com/fcm/send/android-pwa-1',
      keys: { p256dh: validP256dh, auth: validAuth },
      platform: 'android-pwa',
    },
    {
      endpoint: 'https://fcm.googleapis.com/fcm/send/android-pwa-1',
      keys: { p256dh: validP256dh, auth: validAuth },
      platform: 'android-pwa',
    },
    {
      endpoint: 'http://insecure-endpoint.local/push',
      keys: { p256dh: validP256dh, auth: validAuth },
    },
    {
      endpoint: 'https://web.push.apple.com/Qtest-ios-pwa-2',
      keys: { p256dh: 'short', auth: validAuth },
    },
    null,
    'bad-entry',
  ],
  {
    endpoint: 'https://web.push.apple.com/Qtest-ios-pwa-2',
    keys: { p256dh: validP256dh, auth: validAuth },
    platform: 'ios-pwa',
  }
);
assert.equal(webSubs.length, 2);
assert.equal(webSubs[0].endpoint, 'https://fcm.googleapis.com/fcm/send/android-pwa-1');
assert.equal(webSubs[0].platform, 'android-pwa');
assert.equal(webSubs[1].endpoint, 'https://web.push.apple.com/Qtest-ios-pwa-2');
assert.equal(webSubs[1].platform, 'ios-pwa');

// 5. Cold-start Click-to-Call URL parameter parser (from SW notificationclick)
const parsedDial = parseClickToCallUrlParams(
  '?clickToCallDial=01012345678&ctcLead=Omar%20Ali&ctcReq=call_rep1&ctcNotif=ctc_123'
);
assert.deepEqual(parsedDial, {
  phoneNumber: '+201012345678',
  leadName: 'Omar Ali',
  requestId: 'call_rep1',
  notificationId: 'ctc_123',
});
assert.equal(parseClickToCallUrlParams('?tab=dashboard'), null);
assert.equal(parseClickToCallUrlParams(''), null);

console.log('clickToCallPush.test.ts passed all assertions');
