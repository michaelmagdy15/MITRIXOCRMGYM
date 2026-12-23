import assert from 'node:assert/strict';
import {
  DEFAULT_ROLE_PERMISSIONS,
  DEFAULT_SYSTEM_TEMPLATES,
  PERMISSION_DEFINITIONS,
  getRecommendedTemplateIdForJobTitle,
  getSystemTemplateId,
  hasPermission,
  isGeneralManagerOrCEO,
} from './permissions';
import { INZAN_DEPARTMENTS, INZAN_JOB_TITLES, getSystemRoleForJobTitle } from './inzanOrg';
import type { User } from '../types';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

const VALID_KEYS = new Set(PERMISSION_DEFINITIONS.map((d) => d.key));

test('All DEFAULT_SYSTEM_TEMPLATES only reference defined permission keys', () => {
  for (const tpl of DEFAULT_SYSTEM_TEMPLATES) {
    for (const key of Object.keys(tpl.permissions)) {
      assert.equal(VALID_KEYS.has(key), true, `Unknown key "${key}" in template "${tpl.name}"`);
    }
  }
});

test('P0-1: Accountant template uses non-admin baseRole and legacy role=admin Accountant is blocked from admin/delete keys', () => {
  const accTpl = DEFAULT_SYSTEM_TEMPLATES.find((t) => t.name === 'Accountant / Finance Officer');
  assert.ok(accTpl);
  assert.notEqual(accTpl.baseRole, 'admin');

  const legacyAccountant: User = {
    id: 'u-acc',
    name: 'Test Accountant',
    email: 'acc@inzan.com',
    role: 'admin',
    department: 'Finance',
    jobTitle: 'Accountant',
    permissionTemplateId: getSystemTemplateId('Accountant / Finance Officer'),
  };
  assert.equal(isGeneralManagerOrCEO(legacyAccountant), false);
  assert.equal(hasPermission(legacyAccountant, 'payments.view'), true);
  assert.equal(hasPermission(legacyAccountant, 'reports.view_advanced'), true);
  assert.equal(hasPermission(legacyAccountant, 'payments.delete'), false);
  assert.equal(hasPermission(legacyAccountant, 'members.delete'), false);
  assert.equal(hasPermission(legacyAccountant, 'settings.system_tools'), false);
  assert.equal(hasPermission(legacyAccountant, 'settings.manage_permissions'), false);
});

test('P0-2: Untemplated manager baseRole blocks destructive payments, member delete, payout edits, and settings permission admin', () => {
  assert.equal(DEFAULT_ROLE_PERMISSIONS.manager['payments.delete'], false);
  assert.equal(DEFAULT_ROLE_PERMISSIONS.manager['payments.refund'], false);
  assert.equal(DEFAULT_ROLE_PERMISSIONS.manager['settings.manage_permissions'], false);

  const opsMgr: User = {
    id: 'u-ops',
    name: 'Ops Lead',
    email: 'ops@inzan.com',
    role: 'manager',
    department: 'Operations',
    jobTitle: 'Operations Manager',
  };
  assert.equal(hasPermission(opsMgr, 'operations.lockers'), true);
  assert.equal(hasPermission(opsMgr, 'tasks.assign'), true);
  assert.equal(hasPermission(opsMgr, 'payments.delete'), false);
  assert.equal(hasPermission(opsMgr, 'payments.refund'), false);
  assert.equal(hasPermission(opsMgr, 'settings.manage_permissions'), false);
});

test('P0-4 & P1-1: Facility & Marketing staff receive least-privilege auto templates with zero member PII or POS access', () => {
  const maintUser: User = {
    id: 'u-maint',
    name: 'Tech 1',
    email: 'maint@inzan.com',
    role: 'rep',
    department: 'Operations',
    jobTitle: 'Maintenance',
  };
  assert.equal(getRecommendedTemplateIdForJobTitle('Maintenance'), 'sys-facility-maintenance-housekeeping');
  assert.equal(hasPermission(maintUser, 'operations.lockers'), true);
  assert.equal(hasPermission(maintUser, 'tasks.view'), true);
  assert.equal(hasPermission(maintUser, 'payments.create'), false);
  assert.equal(hasPermission(maintUser, 'members.view_contact_info'), false);
  assert.equal(hasPermission(maintUser, 'leads.view_all'), false);

  const designerUser: User = {
    id: 'u-design',
    name: 'Graphic Designer',
    email: 'design@inzan.com',
    role: 'rep',
    department: 'Marketing',
    jobTitle: 'Graphic Designer',
  };
  assert.equal(hasPermission(designerUser, 'operations.quotes'), true);
  assert.equal(hasPermission(designerUser, 'payments.create'), false);
  assert.equal(hasPermission(designerUser, 'members.view_contact_info'), false);
});

test('P1-3: Sales Manager drops settings.manage_users & packages.delete and gains payments.apply_discount; Sales Rep / Front Desk drops audit logs', () => {
  const salesMgr: User = {
    id: 'u-sm',
    name: 'Sales Manager',
    email: 'sm@inzan.com',
    role: 'manager',
    department: 'Sales',
    jobTitle: 'Sales Manager',
    permissionTemplateId: getSystemTemplateId('Sales Manager'),
  };
  assert.equal(hasPermission(salesMgr, 'payments.apply_discount'), true);
  assert.equal(hasPermission(salesMgr, 'settings.manage_users'), false);
  assert.equal(hasPermission(salesMgr, 'packages.delete'), false);

  const salesRepFd: User = {
    id: 'u-srfd',
    name: 'Desk Rep',
    email: 'desk@inzan.com',
    role: 'rep',
    permissionTemplateId: 'sys-sales-rep-front-desk',
  };
  assert.equal(hasPermission(salesRepFd, 'reports.view_audit_logs'), false);
  assert.equal(hasPermission(salesRepFd, 'reports.view_basic'), true);

  // Explicit false override on a templated Front Desk user stays false
  const restrictedFd: User = {
    id: 'u-rfd',
    name: 'Front Desk Restricted',
    email: 'rfd@inzan.com',
    role: 'rep',
    jobTitle: 'Front Desk',
    permissionTemplateId: getSystemTemplateId('Front Desk / Receptionist'),
    customPermissions: { 'payments.view_all_branches': false },
  };
  assert.equal(hasPermission(restrictedFd, 'payments.view_all_branches'), false);
});

test('P2-1: CRM org taxonomy includes Legal / Legal Counsel and Studio Manager in Fitness', () => {
  assert.equal(INZAN_DEPARTMENTS.includes('Legal'), true);
  assert.equal(INZAN_JOB_TITLES.Legal.includes('Legal Counsel'), true);
  assert.equal(INZAN_JOB_TITLES.Fitness.includes('Studio Manager'), true);
  assert.equal(getSystemRoleForJobTitle('Legal Counsel'), 'manager');
});

test('Executive CEO & GM preserve full defined access', () => {
  const ceo: User = {
    id: 'u-ceo',
    name: 'Mr. Fady',
    email: 'fadi@inzan.com',
    role: 'manager',
    department: 'Executive',
    jobTitle: 'CEO',
  };
  for (const def of PERMISSION_DEFINITIONS) {
    assert.equal(hasPermission(ceo, def.key), true, `CEO missing ${def.key}`);
  }
});

test('Fitness Manager (both templated and untemplated isFitnessManager coach) can add coaches, init portal logins, and assign members', () => {
  const templatedFm: User = {
    id: 'u-fm-tpl',
    name: 'Fitness Manager',
    email: 'fm@inzan.com',
    role: 'fitness_manager',
    department: 'Fitness',
    jobTitle: 'Fitness Manager',
    permissionTemplateId: getSystemTemplateId('Fitness Manager'),
  };
  const untemplatedCoachFm: User = {
    id: 'u-fm-coach',
    name: 'Coach FM',
    email: 'coachfm@inzan.com',
    role: 'coach',
    department: 'Fitness',
    isFitnessManager: true,
  };

  for (const fm of [templatedFm, untemplatedCoachFm]) {
    assert.equal(hasPermission(fm, 'coaches.manage_profiles'), true);
    assert.equal(hasPermission(fm, 'coaches.init_portal_login'), true);
    assert.equal(hasPermission(fm, 'coaches.assign_members'), true);
    assert.equal(hasPermission(fm, 'coaches.schedule_pt'), true);
    assert.equal(hasPermission(fm, 'members.edit_profile'), true);
  }
});

test('Front Desk users (Receptionist, Sales Rep / Front Desk, and untemplated) can view/create packages and manage member packages without deleting', () => {
  const fdReceptionist: User = {
    id: 'u-fd-rec',
    name: 'Front Desk Rec',
    email: 'rec@inzan.com',
    role: 'rep',
    jobTitle: 'Front Desk',
    permissionTemplateId: getSystemTemplateId('Front Desk / Receptionist'),
  };
  const fdSalesRep: User = {
    id: 'u-fd-sr',
    name: 'Front Desk SR',
    email: 'srfd@inzan.com',
    role: 'rep',
    jobTitle: 'Front Desk',
    permissionTemplateId: getSystemTemplateId('Sales Rep / Front Desk'),
  };
  const fdUntemplated: User = {
    id: 'u-fd-raw',
    name: 'Front Desk Raw',
    email: 'rawfd@inzan.com',
    role: 'rep',
    jobTitle: 'Front Desk',
  };

  for (const fd of [fdReceptionist, fdSalesRep, fdUntemplated]) {
    assert.equal(hasPermission(fd, 'packages.view'), true);
    assert.equal(hasPermission(fd, 'packages.create'), true);
    assert.equal(hasPermission(fd, 'members.manage_packages'), true);
    assert.equal(hasPermission(fd, 'packages.delete'), false);
  }
});

console.log(`ALL ${passed} PERMISSION HARDENING TESTS PASSED`);
