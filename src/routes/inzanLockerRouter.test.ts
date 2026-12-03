import assert from 'node:assert/strict';
import {
  normalizeFrontdeskSnapshot,
  isHardwareLockerUsable,
  isHardwareLockerAssignable,
  buildMemberGroupsSummary,
  extractLockerConfigFromSettingsDoc,
  canCallerAccessClientLocker,
  upsertInMemoryLockerDoc,
  findLockerDocInMemoryOrBackup,
  shouldSkipHardwareSettingsSync,
  normalizeFrontdeskAreas,
  normalizeFrontdeskLogsPayload,
} from './inzanLockerRouter.js';

console.log('--- Running Inzan Locker Helper Unit Tests ---');

// 1. isHardwareLockerUsable rejects maintenance, Auto-discovered, spare, relay, and reader entries
assert.equal(isHardwareLockerUsable(null), false);
assert.equal(isHardwareLockerUsable({ id: 511, name: 'F06', location: 'Female1', status: 'maintenance' }), false);
assert.equal(
  isHardwareLockerUsable({ id: 387, name: "Women's Locker Room Reader", location: 'Auto-discovered', status: 'available' }),
  false
);
assert.equal(isHardwareLockerUsable({ id: 385, name: 'M33A', location: 'Auto-discovered', status: 'available' }), false);
assert.equal(isHardwareLockerUsable({ id: 508, name: 'FSpare1', location: 'Female2', status: 'available' }), false);
assert.equal(isHardwareLockerUsable({ id: 441, name: 'Mspare1', location: 'Male2', status: 'available' }), false);
assert.equal(isHardwareLockerUsable({ id: 449, name: 'Relay 3', location: 'Male3', status: 'available' }), false);
assert.equal(isHardwareLockerUsable({ id: 424, name: 'M01', location: 'Male1', status: 'occupied', has_assignment: true }), true);
assert.equal(isHardwareLockerUsable({ id: 461, name: 'F04', location: 'Female1', status: 'available', is_online: 1 }), true);

// 2. isHardwareLockerAssignable checks usable + available + online + assignment_available != 0 + !has_assignment
assert.equal(
  isHardwareLockerAssignable({
    id: 461,
    name: 'F04',
    location: 'Female1',
    status: 'available',
    is_online: 1,
    assignment_available: 1,
    has_assignment: false,
  }),
  true
);
assert.equal(
  isHardwareLockerAssignable({
    id: 424,
    name: 'M01',
    location: 'Male1',
    status: 'occupied',
    is_online: 1,
    assignment_available: 0,
    has_assignment: true,
  }),
  false
);
assert.equal(
  isHardwareLockerAssignable({
    id: 999,
    name: 'M02',
    location: 'Male1',
    status: 'available',
    is_online: 1,
    assignment_available: 0,
    has_assignment: false,
  }),
  false
);
assert.equal(
  isHardwareLockerAssignable({
    id: 998,
    name: 'M03',
    location: 'Male1',
    status: 'available',
    is_online: 0,
    assignment_available: 1,
    has_assignment: false,
  }),
  false
);
assert.equal(
  isHardwareLockerAssignable({
    id: 997,
    name: 'M04',
    location: 'Male1',
    status: 'available',
    is_online: 1,
    assignment_available: 1,
    has_assignment: true,
  }),
  false
);

// 3. normalizeFrontdeskSnapshot prunes phantom/deleted locker_ids
const mockLockers = [
  ...Array.from({ length: 17 }, (_, i) => ({
    id: 100 + i,
    name: `M${i + 1}`,
    location: 'Male1',
    status: 'available',
    is_online: 1,
    assignment_available: 1,
    has_assignment: false,
  })),
  ...Array.from({ length: 3 }, (_, i) => ({
    id: 120 + i,
    name: `M_occ_${i + 1}`,
    location: 'Male1',
    status: 'occupied',
    is_online: 1,
    assignment_available: 0,
    has_assignment: true,
  })),
  ...Array.from({ length: 20 }, (_, i) => ({
    id: 130 + i,
    name: i < 6 ? `M_maint_${i}` : `Mspare${i}`,
    location: 'Male2',
    status: 'maintenance',
    is_online: 1,
    assignment_available: 0,
    has_assignment: false,
  })),
  ...Array.from({ length: 13 }, (_, i) => ({
    id: 200 + i,
    name: `F${i + 1}`,
    location: 'Female1',
    status: 'available',
    is_online: 1,
    assignment_available: 1,
    has_assignment: false,
  })),
  ...Array.from({ length: 13 }, (_, i) => ({
    id: 220 + i,
    name: `F_occ_${i + 1}`,
    location: 'Female1',
    status: 'occupied',
    is_online: 1,
    assignment_available: 0,
    has_assignment: true,
  })),
  ...Array.from({ length: 14 }, (_, i) => ({
    id: 240 + i,
    name: i < 8 ? `F_maint_${i}` : `FSpare${i}`,
    location: 'Female2',
    status: 'maintenance',
    is_online: 1,
    assignment_available: 0,
    has_assignment: false,
  })),
  {
    id: 387,
    name: "Women's Locker Room Reader",
    location: 'Auto-discovered',
    status: 'available',
    is_online: 1,
    assignment_available: 1,
    has_assignment: false,
  },
];

const menIdsWithPhantoms = [
  ...mockLockers.filter((l) => l.id >= 100 && l.id < 200).map((l) => l.id),
  ...Array.from({ length: 40 }, (_, i) => 9000 + i),
];
const womenIds = mockLockers.filter((l) => l.id >= 200 && l.id < 300).map((l) => l.id);

const snap = normalizeFrontdeskSnapshot({
  lockers: mockLockers,
  groups: [
    { id: 40, name: 'Men', slug: 'men', locker_ids: menIdsWithPhantoms },
    { id: 41, name: 'Women', slug: 'women', locker_ids: womenIds },
  ],
  controllers: [],
});

assert.equal(snap.groups[0].locker_ids.length, 40, 'Should prune 40 phantom IDs from Men group');
assert.equal(snap.groups[1].locker_ids.length, 40, 'Should keep all 40 valid IDs in Women group');

// 4. buildMemberGroupsSummary accurately computes usable totals and available/occupied/maintenance counts
const summary = buildMemberGroupsSummary(snap.groups, snap.lockers);
assert.equal(summary.length, 2);
assert.deepEqual(
  {
    id: summary[0].id,
    availableOnline: summary[0].availableOnline,
    total: summary[0].total,
    occupiedCount: summary[0].occupiedCount,
    maintenanceCount: summary[0].maintenanceCount,
  },
  {
    id: 40,
    availableOnline: 17,
    total: 20,
    occupiedCount: 3,
    maintenanceCount: 20,
  }
);
assert.deepEqual(
  {
    id: summary[1].id,
    availableOnline: summary[1].availableOnline,
    total: summary[1].total,
    occupiedCount: summary[1].occupiedCount,
    maintenanceCount: summary[1].maintenanceCount,
  },
  {
    id: 41,
    availableOnline: 13,
    total: 26,
    occupiedCount: 13,
    maintenanceCount: 14,
  }
);

// 5. extractLockerConfigFromSettingsDoc cleanly parses KV backup settings
const parsedCfg = extractLockerConfigFromSettingsDoc({
  baseUrl: ' https://inzan.tailaf3d90.ts.net/ ',
  username: ' frontdesk ',
  password: 'secret-pass',
  bridgeKey: ' bridge-key-123 ',
});
assert.deepEqual(parsedCfg, {
  baseUrl: 'https://inzan.tailaf3d90.ts.net',
  username: 'frontdesk',
  password: 'secret-pass',
  bridgeKey: 'bridge-key-123',
});

// 6. canCallerAccessClientLocker binds a quotaDegraded member once and rejects mismatched IDs
const degradedMember = {
  uid: 'fb_uid_quota_test',
  email: 'member@inzan.com',
  name: 'Test Member',
  role: 'client',
  isStaff: false,
  clientDocId: null,
  clientRecordId: null,
  quotaDegraded: true,
};
assert.equal(canCallerAccessClientLocker(degradedMember, 'client_abc_123'), true);
assert.equal(canCallerAccessClientLocker(degradedMember, 'client_abc_123'), true);
assert.equal(canCallerAccessClientLocker(degradedMember, 'client_other_999'), false);

// 7. upsertInMemoryLockerDoc + findLockerDocInMemoryOrBackup resolve live PIN & token without Firestore
upsertInMemoryLockerDoc(424, {
  number: 'M01',
  assignedTo: 'client_abc_123',
  code: '987654',
  sessionToken: 'sess_tok_live_424',
});
const foundByClient = await findLockerDocInMemoryOrBackup({ clientId: 'client_abc_123' });
assert.ok(foundByClient);
assert.equal(foundByClient.id, 424);
assert.equal(foundByClient.data.code, '987654');
assert.equal(foundByClient.data.sessionToken, 'sess_tok_live_424');

// 8. shouldSkipHardwareSettingsSync skips hardware /api/settings calls in frontdesk mode or on 403/404
assert.equal(shouldSkipHardwareSettingsSync(true), true);
assert.equal(shouldSkipHardwareSettingsSync(false, 403), true);
assert.equal(shouldSkipHardwareSettingsSync(false, 404), true);
assert.equal(shouldSkipHardwareSettingsSync(false, 500), false);
assert.equal(shouldSkipHardwareSettingsSync(false), false);

// 9. normalizeFrontdeskAreas parses Men/Women room counts accurately and handles empty input
assert.deepEqual(normalizeFrontdeskAreas(null), []);
assert.deepEqual(
  normalizeFrontdeskAreas([
    { id: 40, name: 'Men', available: 15 },
    { id: 41, name: 'Women', available: 23 },
    { id: 99, name: 'VIP Studio', available: -2 },
  ]),
  [
    { id: 40, name: 'Men', slug: 'men', available: 15 },
    { id: 41, name: 'Women', slug: 'women', available: 23 },
    { id: 99, name: 'VIP Studio', slug: 'lockers', available: 0 },
  ]
);

// 10. normalizeFrontdeskLogsPayload extracts fleetSummary, services, and caps stories at 25
const manyStories = Array.from({ length: 30 }, (_, idx) => ({
  id: `story_${idx}`,
  title: `Incident ${idx}`,
}));
const normLogs = normalizeFrontdeskLogsPayload(
  {
    enabled: true,
    generatedAt: '2026-12-03T16:41:39.025Z',
    sampledAt: '2026-12-03T16:41:14.330Z',
    window: { period: '7d', timezone: 'Africa/Cairo' },
    fleetSummary: { boardsOnline: 6, boardsTotal: 6, readersOnline: 3, readersTotal: 3 },
    outages: {
      status: 'warning',
      headline: 'Power cycle on Female1',
      subline: 'Locker board reset',
      now: {
        state: 'degraded',
        headline: 'All boards online, but Female3 has weak Wi-Fi (-84 dBm).',
        detail: 'Lockers working.',
        services: [{ id: 'boards', label: 'Locker Boards & Readers', liveState: 'limited', liveBadge: 'Limited', liveText: '6/6 boards' }],
      },
      windowSummary: { counts: { ongoing: 1, recovered: 5, observed: 4, total: 10 } },
      stories: manyStories,
    },
  },
  '24h'
);
assert.equal(normLogs.period, '7d');
assert.equal(normLogs.timezone, 'Africa/Cairo');
assert.equal(normLogs.fleetSummary?.boardsOnline, 6);
assert.equal(normLogs.now?.services?.length, 1);
assert.equal(normLogs.stories.length, 25);

const emptyLogs = normalizeFrontdeskLogsPayload(null, '6h');
assert.equal(emptyLogs.period, '6h');
assert.equal(emptyLogs.status, 'ok');
assert.deepEqual(emptyLogs.stories, []);

console.log('✅ All Inzan Locker Helper Unit Tests Passed!');
