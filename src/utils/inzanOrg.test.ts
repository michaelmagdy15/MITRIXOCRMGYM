import assert from 'node:assert/strict';
import {
  canViewExecutivePayroll,
  getManagementTierForJobTitle,
  getScopedManagementHubCapabilities,
  INZAN_SUPERVISOR_TITLES,
  isPlatformDeveloper,
} from './inzanOrg';
import type { User } from '../types';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

test('Assistant Fitness Manager and Studio Manager sit in lower_management under Fitness Manager', () => {
  assert.equal(INZAN_SUPERVISOR_TITLES['Assistant Fitness Manager'], 'Fitness Manager');
  assert.equal(INZAN_SUPERVISOR_TITLES['Studio Manager'], 'Fitness Manager');
  assert.equal(getManagementTierForJobTitle('Fitness Manager'), 'middle_management');
  assert.equal(getManagementTierForJobTitle('Assistant Fitness Manager'), 'lower_management');
  assert.equal(getManagementTierForJobTitle('Studio Manager'), 'lower_management');
  assert.equal(getManagementTierForJobTitle('Chairman'), 'executive');
  assert.equal(getManagementTierForJobTitle('Executive Assistant / Business Development'), 'executive');
  assert.equal(getManagementTierForJobTitle('CEO'), 'executive');
  assert.equal(getManagementTierForJobTitle('General Manager'), 'upper_management');
});

test('Only Platform Developer can access Feature Admin Hub; Fadi sees Management Hub instead', () => {
  const michael: User = { id: 'm', name: 'Michael', email: 'michaelmitry13@gmail.com', role: 'super_admin' };
  const fadi: User = { id: 'f', name: 'Fadi', email: 'fadi@inzan.com', role: 'manager', jobTitle: 'CEO' };
  const gm: User = { id: 'g', name: 'GM', email: 'gm@inzan.com', role: 'manager', jobTitle: 'General Manager' };

  assert.equal(isPlatformDeveloper(michael), true);
  assert.equal(isPlatformDeveloper(fadi), false);

  const mCaps = getScopedManagementHubCapabilities(michael);
  const fCaps = getScopedManagementHubCapabilities(fadi);
  const gmCaps = getScopedManagementHubCapabilities(gm);

  assert.equal(mCaps.canAccessFeatureAdminHub, true);
  assert.equal(fCaps.canAccessFeatureAdminHub, false);
  assert.equal(fCaps.canAddAnyStaff, true);
  assert.equal(canViewExecutivePayroll(fadi), true);
  assert.equal(canViewExecutivePayroll(gm), false);
  assert.equal(gmCaps.canAddAnyStaff, true);
});

test('Fitness vs Assistant Fitness vs Studio vs Sales Manager scopes are strictly enforced', () => {
  const fm: User = { id: '1', name: 'FM', email: 'fm@inzan.com', role: 'fitness_manager', jobTitle: 'Fitness Manager' };
  const afm: User = { id: '2', name: 'AFM', email: 'afm@inzan.com', role: 'fitness_manager', jobTitle: 'Assistant Fitness Manager' };
  const sm: User = { id: '3', name: 'SM', email: 'sm@inzan.com', role: 'studio_manager', jobTitle: 'Studio Manager' };
  const salesMgr: User = { id: '4', name: 'SalesM', email: 'sales@inzan.com', role: 'manager', jobTitle: 'Sales Manager', department: 'Sales' };

  const fmCaps = getScopedManagementHubCapabilities(fm);
  assert.equal(fmCaps.canAddTrainers, true);
  assert.equal(fmCaps.canAddInstructors, true);
  assert.equal(fmCaps.canAddSalesTeam, false);

  const afmCaps = getScopedManagementHubCapabilities(afm);
  assert.equal(afmCaps.canAddTrainers, true);
  assert.equal(afmCaps.canAddInstructors, false);

  const smCaps = getScopedManagementHubCapabilities(sm);
  assert.equal(smCaps.canAddTrainers, false);
  assert.equal(smCaps.canAddInstructors, true);
  assert.equal(smCaps.canManageClasses, true);

  const salesCaps = getScopedManagementHubCapabilities(salesMgr);
  assert.equal(salesCaps.canAddSalesTeam, true);
  assert.equal(salesCaps.canAddTrainers, false);
  assert.equal(salesCaps.canManagePackages, false);
});

console.log(`ALL ${passed} INZAN ORG & SCOPED HUB TESTS PASSED`);
