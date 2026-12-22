import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isArchivedStaff,
  isActiveStaff,
  getStaffStatusLabel,
  evaluateStaffDeleteEligibility,
  buildArchiveUserPayload,
  buildRestoreUserPayload,
  formatHistoricalUserLabel,
} from './staffLifecycle';
import { resolveUserDisplay } from './resolveUserDisplay';

test('bold working vs non-working and archived status helpers', () => {
  assert.equal(isActiveStaff({ id: 'u1', status: 'working' }), true);
  assert.equal(isArchivedStaff({ id: 'u1', status: 'working' }), false);
  assert.equal(getStaffStatusLabel({ id: 'u1', status: 'working' }), 'Working');

  assert.equal(isActiveStaff({ id: 'u2', status: 'nonworking' }), false);
  assert.equal(isArchivedStaff({ id: 'u2', status: 'nonworking' }), true);
  assert.equal(getStaffStatusLabel({ id: 'u2', status: 'nonworking' }), 'Non-Working');

  assert.equal(isArchivedStaff({ id: 'u3', status: 'working', archivedAt: '2026-12-20T10:00:00Z' }), true);
});

test('delete is allowed ONLY when Seen: Never and zero records exist', () => {
  const emptyCheck = evaluateStaffDeleteEligibility(
    { id: 'u-new', lastSeen: null },
    { attendance: 0, classSchedules: 0, sessions: 0, payments: 0, notes: 0, auditLogs: 0, assignedClients: 0, tasks: 0 }
  );
  assert.equal(emptyCheck.canDelete, true);
  assert.equal(emptyCheck.reasons.length, 0);

  const signedInCheck = evaluateStaffDeleteEligibility(
    { id: 'u-seen', lastSeen: '2026-12-19T12:00:00Z' },
    {}
  );
  assert.equal(signedInCheck.canDelete, false);
  assert.match(signedInCheck.reasons[0], /signed in/i);

  const historyCheck = evaluateStaffDeleteEligibility(
    { id: 'u-hist', lastSeen: null },
    { attendance: 4, auditLogs: 2 }
  );
  assert.equal(historyCheck.canDelete, false);
  assert.equal(historyCheck.totalRecords, 6);
  assert.ok(historyCheck.reasons.some((r) => r.includes('4 attendance')));
  assert.ok(historyCheck.reasons.some((r) => r.includes('2 audit log')));
});

test('archive/restore payloads preserve history and format historical label as (Archived)', () => {
  const arch = buildArchiveUserPayload({ id: 'gm1', name: 'Mr. Fady' }, 'Left club', '2026-12-21T10:00:00Z');
  assert.equal(arch.status, 'nonworking');
  assert.equal(arch.archivedAt, '2026-12-21T10:00:00Z');
  assert.equal(arch.archivedBy, 'gm1');
  assert.equal(arch.excludeFromSalesLeaderboard, true);

  const rest = buildRestoreUserPayload();
  assert.equal(rest.status, 'working');
  assert.equal(rest.archivedAt, null);
  assert.equal(rest.excludeFromSalesLeaderboard, false);

  const users = [
    { id: 'u1', name: 'Samir', status: 'working' },
    { id: 'u2', name: 'Ahmed', status: 'nonworking', archivedAt: '2026-12-21T10:00:00Z' },
  ];
  assert.equal(formatHistoricalUserLabel('u1', users), 'Samir');
  assert.equal(formatHistoricalUserLabel('u2', users), 'Ahmed (Archived)');
  assert.equal(formatHistoricalUserLabel('Ahmed', users), 'Ahmed (Archived)');
  assert.equal(formatHistoricalUserLabel('Legacy Rep', users), 'Legacy Rep');
  assert.equal(formatHistoricalUserLabel('Legacy Rep', undefined), 'Legacy Rep');

  // Regression: resolveUserDisplay previously called formatHistoricalUserLabel(user) with undefined users
  assert.equal(resolveUserDisplay('u1', users), 'Samir');
  assert.equal(resolveUserDisplay('u2', users), 'Ahmed (Archived)');
  assert.equal(resolveUserDisplay('Ahmed', users), 'Ahmed (Archived)');
  assert.equal(resolveUserDisplay('Legacy Rep', users), 'Legacy Rep');
  assert.equal(resolveUserDisplay('u1', undefined as any), 'u1');
});
