import assert from 'node:assert/strict';
import type { Payment, User } from '../types';
import {
  canViewAllSalesRepNumbers,
  canViewFullGymAndTeamSalesRevenue,
  filterPaymentsToUser,
  isDedicatedSalesWorkspaceUser,
  isGeneralManagerOrCEO,
  isSgfAcademyOwnerUser,
} from './permissions';

const gymOwner: User = {
  id: 'owner-1',
  name: 'Fady',
  email: 'fady@inzanathletics.com',
  role: 'admin',
  jobTitle: 'Gym Owner',
  createdAt: '2026-01-01T00:00:00Z',
};

const generalManager: User = {
  id: 'gm-1',
  name: 'General Manager',
  email: 'gm@inzanathletics.com',
  role: 'manager',
  jobTitle: 'General Manager',
  createdAt: '2026-01-01T00:00:00Z',
};

const salesManager: User = {
  id: 'sm-1',
  name: 'Tariq Sales Mgr',
  email: 'tariq@inzanathletics.com',
  role: 'manager',
  jobTitle: 'Sales Manager',
  department: 'Sales',
  createdAt: '2026-01-01T00:00:00Z',
};

const salesRep: User = {
  id: 'rep-1',
  name: 'Hazem',
  email: 'hazem@inzanathletics.com',
  role: 'rep',
  jobTitle: 'Sales Consultant',
  createdAt: '2026-01-01T00:00:00Z',
};

const sgfOwner: User = {
  id: 'sgf-1',
  name: 'Coach Omar',
  email: 'sgf@inzanathletics.com',
  role: 'coach',
  jobTitle: 'SGF Academy Owner',
  createdAt: '2026-01-01T00:00:00Z',
};

// 1. Gym Owner & General Manager keep full system & full revenue visibility
assert.equal(isGeneralManagerOrCEO(gymOwner), true);
assert.equal(isGeneralManagerOrCEO(generalManager), true);
assert.equal(isDedicatedSalesWorkspaceUser(gymOwner), false);
assert.equal(isDedicatedSalesWorkspaceUser(generalManager), false);
assert.equal(canViewFullGymAndTeamSalesRevenue(gymOwner), true);
assert.equal(canViewFullGymAndTeamSalesRevenue(generalManager), true);

// 2. Sales Rep & Sales Manager use the dedicated Sales sidebar and CANNOT see full gym or colleague revenue
assert.equal(isDedicatedSalesWorkspaceUser(salesRep), true);
assert.equal(isDedicatedSalesWorkspaceUser(salesManager), true);
assert.equal(canViewAllSalesRepNumbers(salesManager), true);
assert.equal(canViewAllSalesRepNumbers(salesRep), false);
assert.equal(canViewFullGymAndTeamSalesRevenue(salesManager), false);
assert.equal(canViewFullGymAndTeamSalesRevenue(salesRep), false);

// 3. SGF Academy Owner is isolated strictly to SGF Academy
assert.equal(isSgfAcademyOwnerUser(sgfOwner), true);
assert.equal(isGeneralManagerOrCEO(sgfOwner), false);
assert.equal(isDedicatedSalesWorkspaceUser(sgfOwner), false);
assert.equal(canViewFullGymAndTeamSalesRevenue(sgfOwner), false);

// 4. Preview modes override role views cleanly
assert.equal(isDedicatedSalesWorkspaceUser(gymOwner, 'rep'), true);
assert.equal(isDedicatedSalesWorkspaceUser(gymOwner, 'sales_manager'), true);
assert.equal(canViewFullGymAndTeamSalesRevenue(gymOwner, 'rep'), false);
assert.equal(canViewFullGymAndTeamSalesRevenue(gymOwner, 'sales_manager'), false);
assert.equal(canViewFullGymAndTeamSalesRevenue(gymOwner, 'sgf_owner'), false);
assert.equal(canViewFullGymAndTeamSalesRevenue(gymOwner, 'owner'), true);

// 5. Payment isolation strictly returns only the signed-in rep's own revenue
const samplePayments: Payment[] = [
  { id: 'p1', clientId: 'c1', amount: 15000, amount_paid: 15000, date: '2026-12-10', method: 'Card', packageType: 'Annual', sales_rep_id: 'rep-1', salesName: 'Hazem' },
  { id: 'p2', clientId: 'c2', amount: 22000, amount_paid: 22000, date: '2026-12-11', method: 'Cash', packageType: 'Annual', sales_rep_id: 'rep-2', salesName: 'Another Rep' },
  { id: 'p3', clientId: 'c3', amount: 18000, amount_paid: 18000, date: '2026-12-12', method: 'InstaPay', packageType: '6M', sales_rep_id: 'sm-1', salesName: 'Tariq Sales Mgr' },
];
assert.deepEqual(filterPaymentsToUser(samplePayments, salesRep).map((p) => p.id), ['p1']);
assert.deepEqual(filterPaymentsToUser(samplePayments, salesManager).map((p) => p.id), ['p3']);

console.log('salesWorkspaceAccess tests passed (5/5).');
