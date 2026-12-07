import assert from 'node:assert/strict';
import {
  isActualCoachRecord,
  isCoachStaffRow,
  normalizeCoachRecord,
  resolveCoachActiveStatus,
} from './coachFilters';

let passed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    console.log(`PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`FAIL: ${name}`);
    throw err;
  }
}

test('rejects non-coach staff imported from RedGITS (Sales, Reception, Management, Accountants, Marketing, Nutrition)', () => {
  const rejected = [
    { name: 'Abdelrahman Simary', department: 'Sales', specialty: 'SalesMan' },
    { name: 'Khaled Afifi', department: 'Sales Manager', specialty: 'Sales Manager' },
    { name: 'Nour Farid', department: 'Operation', specialty: 'Receptionist' },
    { name: 'Amr Hamdy', department: 'Accountants', specialty: 'Accountant Manager' },
    { name: 'Mr. Fady', department: 'Management', specialty: 'CEO' },
    { name: 'Simary', department: 'Management', specialty: 'GM' },
    { name: 'Habiba Wahdan', department: 'Marketing', specialty: 'Marketer' },
    { name: 'Melissia Magdy', department: 'Nutrition', specialty: 'Nutrition Doctor' },
  ];
  for (const row of rejected) {
    assert.equal(isActualCoachRecord(row), false, `Expected false for ${row.name} (${row.department})`);
    assert.equal(isCoachStaffRow(row.name, row.department, row.specialty), false);
  }
});

test('rejects garbage numeric IDs and non-person placeholders', () => {
  for (const name of ['28', '30', '33', '38', '42', '47', 'INZAN ATHLETICS', 'Black-List', 'Transfer', '']) {
    assert.equal(
      isActualCoachRecord({ name, department: 'Fitness', specialty: 'Trainer' }),
      false,
      `Expected false for placeholder/numeric "${name}"`
    );
  }
});

test('accepts legitimate Fitness Trainers, Assistant Trainers, Fitness Managers, and Strike Boxing coaches without department', () => {
  const accepted = [
    { name: 'Ahmed Tarek', department: 'Fitness Manager', specialty: 'Fitness Manager' },
    { name: 'Kareem Agina', department: 'Fitness', specialty: 'Trainer' },
    { name: 'Dr.Heba', department: 'Fitness', specialty: 'Assistant Trainer' },
    { name: 'Shady Youssef', specialty: 'Head Boxing Coach' },
    { name: 'Manual Coach' },
  ];
  for (const row of accepted) {
    assert.equal(isActualCoachRecord(row), true, `Expected true for ${row.name}`);
  }
});

test('resolveCoachActiveStatus prefers boolean active, falls back to status string, defaults true', () => {
  assert.equal(resolveCoachActiveStatus({ active: true, status: 'Inactive' }), true);
  assert.equal(resolveCoachActiveStatus({ active: false, status: 'Active' }), false);
  assert.equal(resolveCoachActiveStatus({ status: 'Active' }), true);
  assert.equal(resolveCoachActiveStatus({ status: 'working' }), true);
  assert.equal(resolveCoachActiveStatus({ status: 'Inactive' }), false);
  assert.equal(resolveCoachActiveStatus({ name: 'Manual' }), true);
});

test('normalizeCoachRecord hydrates active and isFitnessManager cleanly', () => {
  const norm = normalizeCoachRecord({
    id: 'c1',
    name: 'Ahmed Tarek',
    department: 'Fitness Manager',
    specialty: 'Fitness Manager',
    status: 'Active',
  });
  assert.equal(norm.active, true);
  assert.equal(norm.isFitnessManager, true);
});

console.log(`\nAll ${passed} coachFilters tests passed.`);
