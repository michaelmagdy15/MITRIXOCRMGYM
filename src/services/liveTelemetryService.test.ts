import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  canAccessLiveTelemetry,
  getLiveTelemetryOwnerLabel,
  getOrCreateVisitorId,
  mapAttributionToLeadSource,
  parseAttributionFromUrl,
  aggregateTelemetrySnapshot,
  buildGoogleOfflineConversionsCsv,
  buildMetaCapiPayload,
  getCairoDayKey,
  resolveTelemetryAudience,
  type LiveTelemetrySession,
  type LiveTelemetryEventBatch,
  type CrmAuditLogInput,
} from './liveTelemetryService';
import { getTourStepsForTrack } from '../config/roleTourSteps';

// 1. Strict owner-only access gate & cross-tenant isolation
assert.equal(canAccessLiveTelemetry('michaelmitry13@gmail.com', 'inzan'), true);
assert.equal(canAccessLiveTelemetry('MICHAELMITRY13@GMAIL.COM', 'inzanathletics'), true);
assert.equal(canAccessLiveTelemetry('fady@inzanathletics.com', 'inzan'), true);
assert.equal(canAccessLiveTelemetry('magd.gallab@gmail.com', 'inzan'), false);
assert.equal(canAccessLiveTelemetry('khaled@inzan.com', 'inzan'), false);
assert.equal(canAccessLiveTelemetry('simary@inzan.com', 'inzan'), false);

assert.equal(canAccessLiveTelemetry('michaelmitry13@gmail.com', 'strike'), true);
assert.equal(canAccessLiveTelemetry('magd.gallab@gmail.com', 'strike'), true);
assert.equal(canAccessLiveTelemetry('  MAGD.GALLAB@GMAIL.COM ', 'strikeboxing'), true);
assert.equal(canAccessLiveTelemetry('fady@inzanathletics.com', 'strike'), false);
assert.equal(canAccessLiveTelemetry('coach@strike-egy.com', 'strike'), false);

assert.equal(canAccessLiveTelemetry('michaelmitry13@gmail.com', 'other-gym'), false);
assert.equal(getLiveTelemetryOwnerLabel('strike'), 'Magd & Michael Only');
assert.equal(getLiveTelemetryOwnerLabel('inzan'), 'Fadi & Michael Only');

// 2. Audience resolver
assert.equal(resolveTelemetryAudience('client'), 'member');
assert.equal(resolveTelemetryAudience('coach'), 'coach');
assert.equal(resolveTelemetryAudience('rep'), 'staff');

// 3. Media Buying UTM / Click-ID Attribution parser
const metaAttr = parseAttributionFromUrl(
  '?utm_source=instagram&utm_medium=paid&utm_campaign=ramadan_annual&utm_content=reel_v2&fbclid=IwAR123',
  '/packages',
  'https://l.instagram.com/',
  1000
);
assert.equal(metaAttr.channel, 'Meta / IG Ads');
assert.equal(metaAttr.utmCampaign, 'ramadan_annual');
assert.equal(metaAttr.utmContent, 'reel_v2');
assert.equal(metaAttr.hasClickId, true);

const googleAttr = parseAttributionFromUrl('?gclid=EAIaIQob', '/', '', 1000);
assert.equal(googleAttr.channel, 'Google Ads');
assert.equal(googleAttr.hasClickId, true);

const ttAttr = parseAttributionFromUrl('?ttclid=TT999&utm_campaign=boxing_trial', '/', '', 1000);
assert.equal(ttAttr.channel, 'TikTok Ads');
assert.equal(ttAttr.hasClickId, true);

const directAttr = parseAttributionFromUrl('', '/', '', 1000);
assert.equal(directAttr.channel, 'Direct / App');
assert.equal(directAttr.hasClickId, false);

// 3b. Visitor ID format & attribution -> CRM leadSource mapping
assert.match(getOrCreateVisitorId(), /^visitor_[a-zA-Z0-9_-]{8,40}$/);
assert.equal(mapAttributionToLeadSource(metaAttr), 'Instagram');
assert.equal(mapAttributionToLeadSource(googleAttr), 'Google');
assert.equal(mapAttributionToLeadSource(ttAttr), 'TikTok');
assert.equal(mapAttributionToLeadSource(directAttr), 'Website');
assert.equal(resolveTelemetryAudience('visitor'), 'visitor');

// 4. Full enterprise aggregation (media buying, shared-account anomalies, rage clicks, audit merge)
const nowMs = Date.UTC(2026, 11, 20, 19, 0, 0);
const todayKey = getCairoDayKey(nowMs);

const sessions: LiveTelemetrySession[] = [
  {
    id: 'u1_mobile',
    userId: 'u1',
    userName: 'Salma Member',
    email: 'salma@example.com',
    role: 'client',
    audience: 'member',
    deviceType: 'mobile',
    os: 'iOS',
    browser: 'Safari',
    isPwa: true,
    isNativeApp: false,
    currentScreen: 'packages',
    lastSeenAt: nowMs - 30_000,
    sessionStartedAt: nowMs - 300_000,
    actionsCount: 8,
    errorsCount: 1,
    rageClicksCount: 1,
    avgLoadMs: 1200,
    dayKey: todayKey,
    attribution: metaAttr,
  },
  {
    id: 'u2_desktop',
    userId: 'u2',
    userName: 'Abdelrahman Simary',
    email: 'simary@inzan.com',
    role: 'rep',
    audience: 'staff',
    deviceType: 'desktop',
    os: 'Windows',
    browser: 'Chrome',
    isPwa: false,
    isNativeApp: false,
    currentScreen: 'leads',
    lastSeenAt: nowMs - 60_000,
    sessionStartedAt: nowMs - 600_000,
    actionsCount: 24,
    errorsCount: 0,
    avgLoadMs: 650,
    dayKey: todayKey,
    attribution: directAttr,
  },
  {
    // Same staff user u2 active from a second device within 15 min -> shared-account alert!
    id: 'u2_mobile',
    userId: 'u2',
    userName: 'Abdelrahman Simary',
    email: 'simary@inzan.com',
    role: 'rep',
    audience: 'staff',
    deviceType: 'mobile',
    os: 'Android',
    browser: 'Chrome',
    isPwa: false,
    isNativeApp: false,
    currentScreen: 'payments',
    lastSeenAt: nowMs - 180_000,
    sessionStartedAt: nowMs - 360_000,
    actionsCount: 4,
    errorsCount: 0,
    avgLoadMs: 900,
    dayKey: todayKey,
    attribution: directAttr,
  },
  {
    id: 'u3_mobile',
    userId: 'u3',
    userName: 'Coach Karim',
    email: 'karim@inzan.com',
    role: 'coach',
    audience: 'coach',
    deviceType: 'mobile',
    os: 'Android',
    browser: 'Chrome',
    isPwa: true,
    isNativeApp: false,
    currentScreen: 'coach-portal',
    lastSeenAt: nowMs - 10 * 60_000,
    sessionStartedAt: nowMs - 900_000,
    actionsCount: 5,
    errorsCount: 0,
    avgLoadMs: 1000,
    dayKey: todayKey,
  },
];

const batches: LiveTelemetryEventBatch[] = [
  {
    id: 'b1',
    sessionId: 'u1_mobile',
    userId: 'u1',
    userName: 'Salma Member',
    role: 'client',
    audience: 'member',
    deviceType: 'mobile',
    os: 'iOS',
    dayKey: todayKey,
    createdAt: nowMs - 20_000,
    attribution: metaAttr,
    events: [
      { type: 'screen_view', label: 'member-home', screen: 'member-home', ts: nowMs - 90_000, dwellMs: 15_000 },
      { type: 'screen_view', label: 'packages', screen: 'packages', ts: nowMs - 60_000, dwellMs: 42_000 },
      { type: 'button_click', label: 'Book Class', screen: 'packages', ts: nowMs - 50_000 },
      { type: 'button_click', label: 'Book Class', screen: 'packages', ts: nowMs - 40_000 },
      { type: 'rage_click', label: 'Book Class', screen: 'packages', ts: nowMs - 39_000 },
      { type: 'perf_sample', label: 'initial_load', screen: 'member-home', ts: nowMs - 85_000, loadMs: 1200 },
      { type: 'app_error', label: 'js_error', screen: 'packages', ts: nowMs - 30_000, errorMsg: 'Network timeout' },
    ],
  },
  {
    id: 'b2',
    sessionId: 'u2_desktop',
    userId: 'u2',
    userName: 'Abdelrahman Simary',
    role: 'rep',
    audience: 'staff',
    deviceType: 'desktop',
    os: 'Windows',
    dayKey: todayKey,
    createdAt: nowMs - 10_000,
    events: [
      { type: 'screen_view', label: 'leads', screen: 'leads', ts: nowMs - 70_000 },
      { type: 'screen_view', label: 'leads', screen: 'leads', ts: nowMs - 55_000 },
      { type: 'screen_view', label: 'leads', screen: 'leads', ts: nowMs - 35_000 },
      { type: 'button_click', label: 'Start Calling', screen: 'leads', ts: nowMs - 25_000 },
      { type: 'perf_sample', label: 'initial_load', screen: 'leads', ts: nowMs - 65_000, loadMs: 600 },
    ],
  },
];

const auditLogs: CrmAuditLogInput[] = [
  {
    id: 'a1',
    userId: 'u2',
    userName: 'Abdelrahman Simary',
    action: 'DELETE_PAYMENT',
    entityType: 'payment',
    entityId: 'pay-9981',
    details: 'Removed duplicate payment entry',
    branch: 'Garden 8',
    timestamp: new Date(nowMs - 5_000).toISOString(),
  },
];

const staffDirectory = [
  { id: 'u2', name: 'Abdelrahman Simary', email: 'simary@inzan.com', role: 'rep' },
  { id: 'u4', name: 'Inactive Staff', email: 'idle@inzan.com', role: 'front_desk' },
];

const snap = aggregateTelemetrySnapshot(sessions, batches, nowMs, staffDirectory, auditLogs);

assert.equal(snap.onlineNow, 2);
assert.equal(snap.activeToday, 3);
assert.equal(snap.mobileCount, 2); // u1 & u3 mobile, u2 latest is desktop
assert.equal(snap.desktopCount, 1);
assert.equal(snap.byAudience.member, 1);
assert.equal(snap.byAudience.coach, 1);
assert.equal(snap.byAudience.staff, 1);
assert.equal(snap.topFeatures[0].label, 'leads');
assert.equal(snap.topFeatures[0].count, 3);
assert.equal(snap.topButtons[0].label, 'Book Class');
assert.equal(snap.totalErrors, 1);
assert.equal(snap.totalRageClicks, 1);
assert.equal(snap.rageClicks[0].label, 'Book Class');
assert.equal(snap.avgLoadMs, 900);
assert.equal(snap.avgMobileLoadMs, 1200);
assert.equal(snap.avgDesktopLoadMs, 600);
assert.equal(snap.featureDwell[0].screen, 'packages');
assert.equal(snap.featureDwell[0].avgSec, 42);

// Shared-account anomaly detected for u2
assert.equal(snap.sharedAccountAlerts.length, 1);
assert.equal(snap.sharedAccountAlerts[0].userId, 'u2');
assert.equal(snap.sharedAccountAlerts[0].deviceCount, 2);

// Media buying attribution assertions
assert.equal(snap.mediaBuying.clickIdCount, 1);
assert.equal(snap.mediaBuying.totalAttributedSessions, 1);
assert.equal(snap.mediaBuying.campaigns.some((c) => c.campaign === 'ramadan_annual'), true);
assert.equal(snap.mediaBuying.channels.some((c) => c.label === 'Meta / IG Ads'), true);
assert.equal(snap.mediaBuying.funnel.length, 5);
assert.equal(snap.mediaBuying.funnel[0].step, 'Visitors / App Opened');
assert.equal(snap.mediaBuying.funnel[0].count, 3);
assert.ok(Array.isArray(snap.mediaBuying.exitScreens));
assert.equal(snap.mediaBuying.exitScreens[0].label, 'packages');
assert.equal(snap.mediaBuying.peakHoursHeatmap.length, 7);
assert.ok(snap.mediaBuying.maxHeatmapCell > 0);

// Unified Logs include CRM audit log at the top (newest)
assert.equal(snap.unifiedLogs[0].kind, 'audit');
assert.equal(snap.unifiedLogs[0].summary, 'DELETE_PAYMENT');
assert.ok(snap.unifiedLogs.some((l) => l.kind === 'rage_click'));

// 5. Tenant-aware Guided Tour branding check
const strikeTour = getTourStepsForTrack('manager_admin', 'Strike');
assert.equal(strikeTour[0].title, 'Welcome to Strike CRM');
assert.equal(strikeTour.some((s) => /inzan/i.test(s.title) || /inzan/i.test(s.body)), false);
const inzanTour = getTourStepsForTrack('manager_admin', 'INZAN Athletics');
assert.equal(inzanTour[0].title, 'Welcome to INZAN Athletics CRM');

// 6. Bravo (Strike) vs Sierra (INZAN) edition defaults stay isolated in SettingsContext
const settingsSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/contexts/SettingsContext.tsx'), 'utf8');
for (const flag of [
  'guidedTourWizard',
  'simpleModeOtherGymTools',
  'salesHubSuite',
  'blacklistApprovalGate',
  'exactMemberSearch',
  'simpleModeSwitcher',
  'accountingHub',
  'debtorsSidebarTab',
  'dailyRevenueAudit',
  'paymentsTenderBreakdown',
  'monthFilterMembers',
  'customMemberProfile',
  'corporateDiscounts',
]) {
  assert.match(settingsSrc, new RegExp(`${flag}:\\s*isDefaultInzan`), `Expected ${flag} to default to isDefaultInzan`);
}
assert.match(settingsSrc, /liveTelemetry:\s*true/, 'Expected liveTelemetry to remain enabled for owner-locked telemetry');

// 7. Deep telemetry layers (Web Vitals, API latency, dead clicks, form abandonment, silent-churn, shift scores, PWA, CAPI/Google exports)
const deepNow = Date.UTC(2026, 11, 20, 19, 0, 0);
const deepDay = getCairoDayKey(deepNow);
const deepSessions: LiveTelemetrySession[] = [
  {
    id: 'deep-m1',
    userId: 'client-meta-1',
    userName: 'Nour Paid',
    email: 'nour@example.com',
    role: 'client',
    audience: 'member',
    deviceType: 'mobile',
    os: 'iOS',
    browser: 'Safari',
    isPwa: true,
    isNativeApp: false,
    currentScreen: 'checkout',
    lastSeenAt: deepNow - 60_000,
    sessionStartedAt: deepNow - 600_000,
    actionsCount: 5,
    errorsCount: 0,
    offlineDropsCount: 2,
    networkType: '4g',
    networkRttMs: 120,
    viewport: '390x844',
    appVersion: 'a15c6f3',
    avgLoadMs: 1100,
    dayKey: deepDay,
    attribution: {
      utmSource: 'instagram',
      utmMedium: 'paid',
      utmCampaign: 'jan_offer',
      utmContent: 'reel_1',
      utmTerm: '',
      fbclid: 'IwAR_META_99',
      gclid: 'GCLID_88',
      ttclid: '',
      referrer: '',
      landingPath: '/',
      channel: 'Meta / IG Ads',
      hasClickId: true,
      capturedAt: deepNow - 3600_000,
    },
  },
  {
    id: 'deep-s1',
    userId: 'staff-1',
    userName: 'Samir Sales',
    email: 'samir@inzan.com',
    role: 'rep',
    audience: 'staff',
    deviceType: 'desktop',
    os: 'Windows',
    browser: 'Chrome',
    isPwa: false,
    isNativeApp: false,
    currentScreen: 'leads',
    lastSeenAt: deepNow - 30_000,
    sessionStartedAt: deepNow - 1800_000,
    actionsCount: 40,
    errorsCount: 0,
    activeMinutes: 25,
    idleMinutes: 5,
    avgLoadMs: 500,
    dayKey: deepDay,
  },
];
const deepBatches: LiveTelemetryEventBatch[] = [
  {
    id: 'db1',
    sessionId: 'deep-m1',
    userId: 'client-meta-1',
    userName: 'Nour Paid',
    role: 'client',
    audience: 'member',
    deviceType: 'mobile',
    os: 'iOS',
    dayKey: deepDay,
    createdAt: deepNow - 10_000,
    events: [
      { type: 'web_vital', label: 'LCP', screen: 'checkout', ts: deepNow - 9000, vitalName: 'LCP', vitalValue: 2100 },
      { type: 'web_vital', label: 'INP', screen: 'checkout', ts: deepNow - 8000, vitalName: 'INP', vitalValue: 180 },
      { type: 'web_vital', label: 'CLS', screen: 'checkout', ts: deepNow - 7000, vitalName: 'CLS', vitalValue: 0.04 },
      { type: 'api_sample', label: 'HTTP 500', endpoint: '/api/payments', httpStatus: 500, loadMs: 2400, screen: 'checkout', ts: deepNow - 6000 },
      { type: 'dead_click', label: 'Promo Badge', screen: 'checkout', ts: deepNow - 5000 },
      { type: 'form_abandon', label: 'Checkout Form', formName: 'Checkout Form', fieldName: 'card_number', screen: 'checkout', ts: deepNow - 4000 },
      { type: 'pwa_install', label: 'prompt_shown', screen: 'home', ts: deepNow - 3000 },
      { type: 'pwa_install', label: 'installed', screen: 'home', ts: deepNow - 2000 },
    ],
  },
  {
    id: 'db2',
    sessionId: 'deep-s1',
    userId: 'staff-1',
    userName: 'Samir Sales',
    role: 'rep',
    audience: 'staff',
    deviceType: 'desktop',
    os: 'Windows',
    dayKey: deepDay,
    createdAt: deepNow - 5000,
    events: [
      { type: 'button_click', label: 'Call Lead', screen: 'leads', ts: deepNow - 4000 },
    ],
  },
];
const deepSnap = aggregateTelemetrySnapshot(
  deepSessions,
  deepBatches,
  deepNow,
  [{ id: 'staff-1', name: 'Samir Sales', email: 'samir@inzan.com', role: 'rep' }],
  [],
  [
    { id: 'client-meta-1', name: 'Nour Paid', status: 'Active', packageType: 'Annual' },
    { id: 'client-churn-1', name: 'Silent Member', phone: '01000000000', status: 'Active', packageType: '6 Months' },
  ],
  [
    { id: 'pay-1', clientId: 'client-meta-1', amount: 12000, date: deepNow, recordedBy: 'staff-1', method: 'Instapay' },
  ]
);

assert.equal(deepSnap.networkAndVitals.webVitals.lcpMs, 2100);
assert.equal(deepSnap.networkAndVitals.webVitals.inpMs, 180);
assert.equal(deepSnap.networkAndVitals.webVitals.cls, 0.04);
assert.equal(deepSnap.networkAndVitals.totalOfflineDrops, 2);
assert.equal(deepSnap.networkAndVitals.avgRttMs, 120);
assert.equal(deepSnap.networkAndVitals.apiErrorRatePct, 100);
assert.equal(deepSnap.networkAndVitals.slowApiCalls[0].endpoint, '/api/payments');
assert.equal(deepSnap.totalDeadClicks, 1);
assert.equal(deepSnap.deadClicks[0].label, 'Promo Badge');
assert.equal(deepSnap.formAbandonment[0].formName, 'Checkout Form');
assert.equal(deepSnap.formAbandonment[0].lastField, 'card_number');
assert.equal(deepSnap.memberStickiness.silentChurnMembers.length, 1);
assert.equal(deepSnap.memberStickiness.silentChurnMembers[0].clientId, 'client-churn-1');
assert.equal(deepSnap.staffShiftScores[0].paymentsLogged, 1);
assert.equal(deepSnap.staffShiftScores[0].callsLogged, 1);
assert.ok(deepSnap.staffShiftScores[0].efficiencyScore > 0);
assert.equal(deepSnap.environmentBreakdown.pwaFunnel.installRatePct, 100);
assert.equal(deepSnap.environmentBreakdown.viewports[0].label, '390x844');

const capi = buildMetaCapiPayload(deepSessions, [
  { id: 'pay-1', clientId: 'client-meta-1', amount: 12000, date: deepNow, method: 'Instapay' },
]);
assert.equal(capi.length, 1);
assert.equal(capi[0].custom_data.value, 12000);
assert.ok(capi[0].user_data.fbc?.includes('IwAR_META_99'));

const gCsv = buildGoogleOfflineConversionsCsv(deepSessions, [
  { id: 'pay-1', clientId: 'client-meta-1', amount: 12000, date: deepNow, method: 'Instapay' },
]);
assert.equal(gCsv.rowCount, 1);
assert.ok(gCsv.csv.includes('GCLID_88'));

console.log('enterprise liveTelemetryService + all 7 deep telemetry layers + CAPI/Google exports tests passed!');
