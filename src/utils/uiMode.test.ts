import assert from 'node:assert/strict';
import {
  canUserAccessAdvancedMode,
  getEffectiveUiModePolicy,
  isDefaultAdvancedOwner,
  resolveEffectiveUiMode,
} from './uiMode';
import type { User } from '../types';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

test('Michael and Mr. Fady (CEO) default to Advanced Mode access', () => {
  const michael: User = {
    id: 'u-m',
    name: 'Michael',
    email: 'michaelmitry13@gmail.com',
    role: 'super_admin',
  };
  const fady: User = {
    id: 'u-f',
    name: 'Mr. Fady',
    email: 'fadi@inzan.com',
    role: 'manager',
    jobTitle: 'CEO',
  };
  assert.equal(isDefaultAdvancedOwner(michael), true);
  assert.equal(canUserAccessAdvancedMode(michael), true);
  assert.equal(canUserAccessAdvancedMode(fady), true);
  assert.equal(resolveEffectiveUiMode(fady, null), 'advanced');
  assert.equal(resolveEffectiveUiMode(fady, 'advanced'), 'advanced');
  assert.equal(resolveEffectiveUiMode(michael, undefined), 'advanced');
});

test('Standard staff and untoggled managers default strictly to Simple Mode only', () => {
  const fd: User = {
    id: 'u-fd',
    name: 'Nour Farid',
    email: 'nour@inzan.com',
    role: 'rep',
    jobTitle: 'Front Desk',
  };
  const opsMgr: User = {
    id: 'u-ops',
    name: 'Ops Manager',
    email: 'ops@inzan.com',
    role: 'manager',
    jobTitle: 'Operations Manager',
  };
  assert.equal(canUserAccessAdvancedMode(fd), false);
  assert.equal(canUserAccessAdvancedMode(opsMgr), false);
  assert.equal(getEffectiveUiModePolicy(fd), 'simple_only');
  assert.equal(resolveEffectiveUiMode(fd, 'advanced'), 'simple');
  assert.equal(resolveEffectiveUiMode(opsMgr, 'advanced'), 'simple');
});

test('Explicit Users & Roles toggle unlocks Advanced Mode for any staff member and revokes cleanly', () => {
  const unlockedRep: User = {
    id: 'u-sm',
    name: 'Sales Lead',
    email: 'sales@inzan.com',
    role: 'manager',
    jobTitle: 'Sales Manager',
    uiModePolicy: 'allow_advanced',
    preferredUiMode: 'advanced',
  };
  assert.equal(canUserAccessAdvancedMode(unlockedRep), true);
  assert.equal(resolveEffectiveUiMode(unlockedRep, null), 'advanced');

  const relocked: User = { ...unlockedRep, uiModePolicy: 'simple_only' };
  assert.equal(canUserAccessAdvancedMode(relocked), false);
  assert.equal(resolveEffectiveUiMode(relocked, 'advanced'), 'simple');
});

console.log(`ALL ${passed} UI MODE POLICY TESTS PASSED`);
