import assert from 'node:assert/strict';
import type { User } from '../types';
import { canViewAllSalesRepNumbers, isOwnedByAnotherSalesRep } from './permissions';

const repStandard = {
  id: 'rep-1',
  name: 'Marwan Emad',
  email: 'marwan@inzan.com',
  role: 'rep',
  jobTitle: 'Membership Advisor',
} as User;

const repFrontDeskTemplate = {
  id: 'rep-2',
  name: 'Ramo',
  email: 'ramo@inzan.com',
  role: 'rep',
  jobTitle: 'Sales Consultant',
  permissionTemplateId: 'sys-sales-rep-front-desk',
  can_view_global_dashboard: true,
} as User;

const salesManagerByTitle = {
  id: 'mgr-sales',
  name: 'Sherif Ramadan',
  email: 'sherif@inzan.com',
  role: 'manager',
  jobTitle: 'Sales Manager',
} as User;

const assistantSalesManager = {
  id: 'mgr-asst',
  name: 'Nadine Amr',
  email: 'nadine@inzan.com',
  role: 'manager',
  jobTitle: 'Assistant Sales Manager',
} as User;

const headOfSales = {
  id: 'mgr-head',
  name: 'Head Of Sales',
  email: 'hos@inzan.com',
  role: 'manager',
  jobTitle: 'Head of Sales',
} as User;

const gmUser = {
  id: 'gm-1',
  name: 'General Manager',
  email: 'gm@inzan.com',
  role: 'admin',
  jobTitle: 'General Manager',
} as User;

const superAdmin = {
  id: 'sa-1',
  name: 'Micheal Magdy',
  email: 'admin@inzan.com',
  role: 'super_admin',
} as User;

const unrelatedOpsManager = {
  id: 'ops-1',
  name: 'Ops Manager',
  email: 'ops@inzan.com',
  role: 'manager',
  department: 'operations',
  jobTitle: 'Operations Manager',
} as User;

// 1. Regular sales reps (even with can_view_global_dashboard / front desk template) CANNOT see all reps' numbers
assert.equal(canViewAllSalesRepNumbers(repStandard), false);
assert.equal(canViewAllSalesRepNumbers(repFrontDeskTemplate), false);
assert.equal(canViewAllSalesRepNumbers(unrelatedOpsManager), false);
assert.equal(canViewAllSalesRepNumbers(null), false);

// 2. Sales Manager, Assistant Sales Manager, Head of Sales, GM, Super Admin CAN see all reps' numbers
assert.equal(canViewAllSalesRepNumbers(salesManagerByTitle), true);
assert.equal(canViewAllSalesRepNumbers(assistantSalesManager), true);
assert.equal(canViewAllSalesRepNumbers(headOfSales), true);
assert.equal(canViewAllSalesRepNumbers(gmUser), true);
assert.equal(canViewAllSalesRepNumbers(superAdmin), true);

// 3. Lead ownership privacy check
assert.equal(isOwnedByAnotherSalesRep({ assignedTo: '', salesName: '' }, repStandard), false);
assert.equal(isOwnedByAnotherSalesRep({ assignedTo: 'Unassigned', salesName: 'Unassigned' }, repStandard), false);
assert.equal(isOwnedByAnotherSalesRep({ assignedTo: 'rep-1', salesName: 'Marwan Emad' }, repStandard), false);
assert.equal(isOwnedByAnotherSalesRep({ assignedTo: '', salesName: 'marwan emad' }, repStandard), false);
assert.equal(isOwnedByAnotherSalesRep({ assignedTo: 'rep-2', salesName: 'Ramo' }, repStandard), true);

console.log('salesRepPrivacy.test.ts passed all assertions');
