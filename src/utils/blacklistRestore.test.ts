import assert from 'node:assert/strict';
import type { User } from '../types';
import {
  BLACKLIST_MISCLICK_WINDOW_MS,
  canApproveBlacklistRestore,
  getRestoreRequestType,
  isWithinMisclickWindow,
  sortRestoreRequests,
} from './blacklistRestore';

const now = Date.parse('2026-12-20T15:00:00.000Z');
const iso = (msAgo: number) => new Date(now - msAgo).toISOString();

// 15-minute misclick window
assert.equal(isWithinMisclickWindow(iso(0), now), true);
assert.equal(isWithinMisclickWindow(iso(5 * 60_000), now), true);
assert.equal(isWithinMisclickWindow(iso(BLACKLIST_MISCLICK_WINDOW_MS), now), true, 'exactly 15 min is inclusive');
assert.equal(isWithinMisclickWindow(iso(BLACKLIST_MISCLICK_WINDOW_MS + 1), now), false);
assert.equal(isWithinMisclickWindow(iso(2 * 60 * 60_000), now), false);
assert.equal(isWithinMisclickWindow(now - 60_000, now), true, 'numeric ms supported');
assert.equal(isWithinMisclickWindow({ toMillis: () => now - 60_000 }, now), true, 'Timestamp-like supported');
assert.equal(isWithinMisclickWindow(null, now), false);
assert.equal(isWithinMisclickWindow('', now), false);
assert.equal(isWithinMisclickWindow('not-a-date', now), false);
assert.equal(isWithinMisclickWindow(iso(-10 * 60_000), now), false, 'far-future timestamps are not trusted');
assert.equal(getRestoreRequestType(iso(60_000), now), 'misclick');
assert.equal(getRestoreRequestType(iso(16 * 60_000), now), 'standard');
assert.equal(getRestoreRequestType(undefined, now), 'standard');

// Approvers
const u = (over: Partial<User>) => ({ id: 'u', name: 'U', email: 'u@x', role: 'rep', ...over }) as User;
assert.equal(canApproveBlacklistRestore(null), false);
assert.equal(canApproveBlacklistRestore(undefined), false);
for (const role of ['super_admin', 'admin', 'crm_admin', 'owner']) {
  assert.equal(canApproveBlacklistRestore(u({ role: role as any })), true, role);
}
assert.equal(canApproveBlacklistRestore(u({ role: 'manager' as any, jobTitle: 'General Manager' } as any)), true);
assert.equal(canApproveBlacklistRestore(u({ role: 'manager' as any, jobTitle: 'CEO' } as any)), true);
assert.equal(canApproveBlacklistRestore(u({ role: 'sales_manager' as any, jobTitle: 'Sales Manager' } as any)), false);
assert.equal(canApproveBlacklistRestore(u({ role: 'rep' as any })), false);
assert.equal(canApproveBlacklistRestore(u({ role: 'front_desk' as any })), false);

// Sorting: misclick first, then oldest
const sorted = sortRestoreRequests([
  { id: 'a', type: 'standard' as const, requestedAt: iso(10_000) },
  { id: 'b', type: 'misclick' as const, requestedAt: iso(1_000) },
  { id: 'c', type: 'standard' as const, requestedAt: iso(50_000) },
  { id: 'd', type: 'misclick' as const, requestedAt: iso(5_000) },
]);
assert.deepEqual(sorted.map((r) => r.id), ['d', 'b', 'c', 'a']);

console.log('blacklistRestore tests passed');
