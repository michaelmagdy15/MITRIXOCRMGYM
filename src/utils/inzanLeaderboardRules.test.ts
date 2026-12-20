import assert from 'node:assert/strict';
import {
  isEligibleFitnessLeaderboardUser,
  isEligibleSalesLeaderboardUser,
  isGhostOrUnassignedTeamMember,
} from './inzanLeaderboardRules';
import type { User } from '../types';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

test('Non-sales staff recording payments (e.g., Nour Farid / Front Desk / Super Admin) are excluded from Sales Leaderboard', () => {
  const nourFrontDesk: User = {
    id: 'u-nour',
    name: 'Nour Farid',
    email: 'nour@inzan.com',
    role: 'rep',
    department: 'Experience',
    jobTitle: 'Front Desk',
  };
  const nourUnassigned: User = {
    id: 'u-nour-2',
    name: 'Nour Farid',
    email: 'nour2@inzan.com',
    role: 'admin',
  };
  const ceo: User = {
    id: 'u-fadi',
    name: 'Fadi',
    email: 'fadi@inzan.com',
    role: 'manager',
    department: 'Executive',
    jobTitle: 'CEO',
  };
  const nourOpsManager: User = {
    id: 'u-nour-ops',
    name: 'Nour Farid',
    email: 'nour3@inzan.com',
    role: 'rep',
    department: 'Operations',
    jobTitle: 'Operations Manager',
  };
  assert.equal(isEligibleSalesLeaderboardUser(nourFrontDesk), false);
  assert.equal(isEligibleSalesLeaderboardUser(nourUnassigned), false);
  assert.equal(isEligibleSalesLeaderboardUser(nourOpsManager), false);
  assert.equal(isEligibleSalesLeaderboardUser(ceo), false);
});

test('Active Sales department users and Client Relationship Managers appear on Sales Leaderboard', () => {
  const crmRep: User = {
    id: 'u-crm',
    name: 'Ahmed Sales',
    email: 'ahmed@inzan.com',
    role: 'rep',
    department: 'Sales',
    jobTitle: 'Client Relationship Manager',
    status: 'working',
  };
  const salesMgr: User = {
    id: 'u-sm',
    name: 'Karim Sales',
    email: 'karim@inzan.com',
    role: 'manager',
    department: 'Sales',
    jobTitle: 'Sales Manager',
    status: 'working',
  };
  const archivedRep: User = {
    ...crmRep,
    id: 'u-old',
    status: 'nonworking',
  };

  assert.equal(isEligibleSalesLeaderboardUser(crmRep), true);
  assert.equal(isEligibleSalesLeaderboardUser(salesMgr), true);
  assert.equal(isEligibleSalesLeaderboardUser(archivedRep), false);
});

test('Fitness Leaderboard only includes active Fitness / Coach users', () => {
  const trainer: User = {
    id: 'u-coach',
    name: 'Coach Omar',
    email: 'omar@inzan.com',
    role: 'coach',
    department: 'Fitness',
    jobTitle: 'Full-Time Trainer',
  };
  const salesRep: User = {
    id: 'u-sales',
    name: 'Sara Sales',
    email: 'sara@inzan.com',
    role: 'rep',
    department: 'Sales',
    jobTitle: 'Client Relationship Manager',
  };

  assert.equal(isEligibleFitnessLeaderboardUser(trainer), true);
  assert.equal(isEligibleFitnessLeaderboardUser(salesRep), false);
});

test('Detects ghost / unassigned staff accounts cleanly while preserving platform developer', () => {
  const ghost: User = { id: 'u-g', name: 'Test User', email: 'test@inzan.com', role: 'rep' };
  const assigned: User = {
    id: 'u-a',
    name: 'Real Staff',
    email: 'real@inzan.com',
    role: 'rep',
    department: 'Sales',
    jobTitle: 'Client Relationship Manager',
  };
  const michael: User = {
    id: 'u-m',
    name: 'Michael',
    email: 'michaelmitry13@gmail.com',
    role: 'super_admin',
  };
  assert.equal(isGhostOrUnassignedTeamMember(ghost), true);
  assert.equal(isGhostOrUnassignedTeamMember(assigned), false);
  assert.equal(isGhostOrUnassignedTeamMember(michael), false);
});

console.log(`ALL ${passed} INZAN LEADERBOARD RULE TESTS PASSED`);
