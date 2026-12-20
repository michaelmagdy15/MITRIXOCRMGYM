import assert from 'node:assert/strict';
import { computeInzanRedFlags } from './inzanRedFlags';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

const NOW = new Date('2026-12-13T12:00:00Z');

test('Flags lockers out of order >= 7 days (warning) and >= 14 days (critical)', () => {
  const flags = computeInzanRedFlags({
    now: NOW,
    lockers: [
      { id: 'l1', lockerNumber: '12', status: 'maintenance', maintenanceSince: '2026-12-11T10:00:00Z' }, // 2 days -> ok
      { id: 'l2', lockerNumber: '24', status: 'maintenance', maintenanceSince: '2026-12-05T10:00:00Z' }, // 8 days -> warning
      { id: 'l3', lockerNumber: '47', status: 'out_of_order', maintenanceSince: '2026-11-20T10:00:00Z' }, // 23 days -> critical
    ],
  });
  assert.equal(flags.length, 2);
  assert.equal(flags[0]!.severity, 'critical');
  assert.ok(flags[0]!.title.includes('#47'));
  assert.equal(flags[1]!.severity, 'warning');
  assert.ok(flags[1]!.title.includes('#24'));
});

test('Flags HR/Accounting manager favoritism bias and stalled approvals (>48h)', () => {
  const flags = computeInzanRedFlags({
    now: NOW,
    approvals: [
      {
        id: 'ap-1',
        type: 'staff_leave',
        status: 'pending',
        requesterName: 'Coach Karim',
        createdAt: '2026-12-10T08:00:00Z', // 76h -> critical stall
        stages: [{ roleLabel: 'Accounting / HR', biasFlagged: true, biasNote: '3rd consecutive weekend approved while peers denied.' }],
      },
    ],
  });
  assert.equal(flags.some((f) => f.category === 'governance' && f.severity === 'critical'), true);
  assert.equal(flags.some((f) => f.category === 'approvals' && f.severity === 'critical'), true);
});

test('Flags new hire probation underperformance', () => {
  const flags = computeInzanRedFlags({
    now: NOW,
    probationRecords: [
      { id: 'pr-1', employeeName: 'Test Rep', department: 'Sales', currentMonth: 1, averageScore: 2.1, qualificationStatus: 'red_flag' },
      { id: 'pr-2', employeeName: 'Top Coach', department: 'Fitness', currentMonth: 2, averageScore: 4.5, qualificationStatus: 'on_track' },
    ],
  });
  assert.equal(flags.length, 1);
  assert.equal(flags[0]!.category, 'probation');
  assert.equal(flags[0]!.severity, 'critical');
});

console.log(`ALL ${passed} RED FLAG ENGINE TESTS PASSED`);
