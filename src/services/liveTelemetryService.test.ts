import assert from 'node:assert/strict';
import {
  canAccessLiveTelemetry,
  getLiveTelemetryOwnerLabel,
  aggregateTelemetrySnapshot,
  getCairoDayKey,
  resolveTelemetryAudience,
  type LiveTelemetrySession,
  type LiveTelemetryEventBatch,
} from './liveTelemetryService';

// 1. Strict owner-only access gate & cross-tenant isolation
// INZAN: ONLY Michael & Fady allowed
assert.equal(canAccessLiveTelemetry('michaelmitry13@gmail.com', 'inzan'), true);
assert.equal(canAccessLiveTelemetry('MICHAELMITRY13@GMAIL.COM', 'inzanathletics'), true);
assert.equal(canAccessLiveTelemetry('fady@inzanathletics.com', 'inzan'), true);
assert.equal(canAccessLiveTelemetry('  fady@inzanathletics.com  ', 'inzan'), true);
assert.equal(canAccessLiveTelemetry('magd.gallab@gmail.com', 'inzan'), false);
assert.equal(canAccessLiveTelemetry('khaled@inzan.com', 'inzan'), false);
assert.equal(canAccessLiveTelemetry('khaled-afifi@inzanathletics.com', 'inzan'), false);
assert.equal(canAccessLiveTelemetry('simary@inzan.com', 'inzan'), false);
assert.equal(canAccessLiveTelemetry('', 'inzan'), false);
assert.equal(canAccessLiveTelemetry(null, 'inzan'), false);
assert.equal(canAccessLiveTelemetry(undefined, 'inzan'), false);

// STRIKE: ONLY Michael & Magd Gallab allowed (Fady MUST be denied!)
assert.equal(canAccessLiveTelemetry('michaelmitry13@gmail.com', 'strike'), true);
assert.equal(canAccessLiveTelemetry('magd.gallab@gmail.com', 'strike'), true);
assert.equal(canAccessLiveTelemetry('  MAGD.GALLAB@GMAIL.COM ', 'strikeboxing'), true);
assert.equal(canAccessLiveTelemetry('fady@inzanathletics.com', 'strike'), false);
assert.equal(canAccessLiveTelemetry('khaled@inzan.com', 'strike'), false);
assert.equal(canAccessLiveTelemetry('coach@strike-egy.com', 'strike'), false);
assert.equal(canAccessLiveTelemetry('', 'strike'), false);

// Unknown tenant denies everyone
assert.equal(canAccessLiveTelemetry('michaelmitry13@gmail.com', 'other-gym'), false);
assert.equal(canAccessLiveTelemetry('magd.gallab@gmail.com', 'unknown'), false);
assert.equal(canAccessLiveTelemetry('fady@inzanathletics.com', ''), false);

// Owner badge labels
assert.equal(getLiveTelemetryOwnerLabel('strike'), 'Magd & Michael Only');
assert.equal(getLiveTelemetryOwnerLabel('inzan'), 'Fadi & Michael Only');

// 2. Audience resolver
assert.equal(resolveTelemetryAudience('client'), 'member');
assert.equal(resolveTelemetryAudience('coach'), 'coach');
assert.equal(resolveTelemetryAudience('fitness_manager'), 'coach');
assert.equal(resolveTelemetryAudience('rep'), 'staff');
assert.equal(resolveTelemetryAudience('crm_admin'), 'staff');

// 3. Aggregation snapshot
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
    currentScreen: 'member-home',
    lastSeenAt: nowMs - 30_000, // online
    sessionStartedAt: nowMs - 300_000,
    actionsCount: 8,
    errorsCount: 1,
    avgLoadMs: 1200,
    dayKey: todayKey,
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
    lastSeenAt: nowMs - 60_000, // online
    sessionStartedAt: nowMs - 600_000,
    actionsCount: 24,
    errorsCount: 0,
    avgLoadMs: 650,
    dayKey: todayKey,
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
    lastSeenAt: nowMs - 10 * 60_000, // active today, not online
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
    events: [
      { type: 'screen_view', label: 'member-home', screen: 'member-home', ts: nowMs - 90_000 },
      { type: 'screen_view', label: 'member-classes', screen: 'member-classes', ts: nowMs - 60_000 },
      { type: 'button_click', label: 'Book Class', screen: 'member-classes', ts: nowMs - 50_000 },
      { type: 'button_click', label: 'Book Class', screen: 'member-classes', ts: nowMs - 40_000 },
      { type: 'perf_sample', label: 'initial_load', screen: 'member-home', ts: nowMs - 85_000, loadMs: 1200 },
      { type: 'app_error', label: 'js_error', screen: 'member-classes', ts: nowMs - 30_000, errorMsg: 'Network timeout' },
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

const staffDirectory = [
  { id: 'u2', name: 'Abdelrahman Simary', email: 'simary@inzan.com', role: 'rep' },
  { id: 'u4', name: 'Inactive Staff', email: 'idle@inzan.com', role: 'front_desk' },
];

const snap = aggregateTelemetrySnapshot(sessions, batches, nowMs, staffDirectory);

assert.equal(snap.onlineNow, 2);
assert.equal(snap.activeToday, 3);
assert.equal(snap.mobileCount, 2);
assert.equal(snap.desktopCount, 1);
assert.equal(snap.byAudience.member, 1);
assert.equal(snap.byAudience.coach, 1);
assert.equal(snap.byAudience.staff, 1);
assert.equal(snap.topFeatures[0].label, 'leads');
assert.equal(snap.topFeatures[0].count, 3);
assert.equal(snap.leastUsedFeatures[0].count, 1);
assert.equal(snap.topButtons[0].label, 'Book Class');
assert.equal(snap.topButtons[0].count, 2);
assert.equal(snap.totalErrors, 1);
assert.equal(snap.recentErrors[0].message, 'Network timeout');
assert.equal(snap.avgLoadMs, 900);
assert.equal(snap.avgMobileLoadMs, 1200);
assert.equal(snap.avgDesktopLoadMs, 600);
assert.equal(snap.staffActivityRows.length, 2);
assert.equal(snap.staffActivityRows[0].userId, 'u2');
assert.equal(snap.staffActivityRows[0].isOnline, true);
assert.equal(snap.staffActivityRows[1].userId, 'u4');
assert.equal(snap.staffActivityRows[1].activeToday, false);

console.log('liveTelemetryService tests passed (all assertions green).');

// 4. Tenant-aware Guided Tour branding check
import { getTourStepsForTrack } from '../config/roleTourSteps';
const strikeTour = getTourStepsForTrack('manager_admin', 'Strike');
assert.equal(strikeTour[0].title, 'Welcome to Strike CRM');
assert.equal(
  strikeTour.some((s) => /inzan/i.test(s.title) || /inzan/i.test(s.body)),
  false,
  'Strike guided tour must not contain hardcoded INZAN copy'
);
const inzanTour = getTourStepsForTrack('manager_admin', 'INZAN Athletics');
assert.equal(inzanTour[0].title, 'Welcome to INZAN Athletics CRM');
console.log('roleTourSteps tenant branding tests passed.');
