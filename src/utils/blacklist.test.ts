import assert from 'node:assert/strict';
import type { User } from '../types';
import { BLACKLIST_REP_ID, BLACKLIST_REP_NAME, isBlacklistRepValue, isClientBlacklisted } from './blacklist';
import { hasPermission } from './permissions';

// 1. Blacklist rep value detection
assert.equal(isBlacklistRepValue(BLACKLIST_REP_ID), true);
assert.equal(isBlacklistRepValue(BLACKLIST_REP_NAME), true);
assert.equal(isBlacklistRepValue('Blacklist'), true);
assert.equal(isBlacklistRepValue('Ramo'), false);

// 2. Client blacklist detection (RedGITS account vs explicit flag vs normal client)
assert.equal(isClientBlacklisted({ salesName: 'Black-List', status: 'Lead' }), true);
assert.equal(isClientBlacklisted({ assignedTo: 'redgits-rep-black-list', status: 'Expired' }), true);
assert.equal(isClientBlacklisted({ isBlacklisted: true, salesName: 'Nadine Amr' }), true);
assert.equal(isClientBlacklisted({ status: 'Blacklisted' }), true);
assert.equal(isClientBlacklisted({ status: 'Active', salesName: 'Nadine Amr' }), false);

// 3. Default per-role permissions for leads.transfer & members.blacklist
const standardRep: User = {
  id: 'u-rep',
  name: 'Rep One',
  email: 'rep@inzan.com',
  role: 'rep',
};
assert.equal(hasPermission(standardRep, 'leads.transfer'), false);
assert.equal(hasPermission(standardRep, 'members.blacklist'), false);

const standardManager: User = {
  id: 'u-mgr',
  name: 'Manager One',
  email: 'mgr@inzan.com',
  role: 'manager',
};
assert.equal(hasPermission(standardManager, 'leads.transfer'), true);
assert.equal(hasPermission(standardManager, 'members.blacklist'), true);

// 4. Enabling toggles for a rep grants access
const repWithToggles: User = {
  ...standardRep,
  can_transfer_leads: true,
  can_blacklist_members: true,
};
assert.equal(hasPermission(repWithToggles, 'leads.transfer'), true);
assert.equal(hasPermission(repWithToggles, 'members.blacklist'), true);

const repWithCustomOverrides: User = {
  ...standardRep,
  customPermissions: {
    'leads.transfer': true,
    'members.blacklist': true,
  },
};
assert.equal(hasPermission(repWithCustomOverrides, 'leads.transfer'), true);
assert.equal(hasPermission(repWithCustomOverrides, 'members.blacklist'), true);

// 5. Explicitly disabling toggles on a manager revokes access cleanly
const disabledManager: User = {
  ...standardManager,
  can_transfer_leads: false,
  can_blacklist_members: false,
};
assert.equal(hasPermission(disabledManager, 'leads.transfer'), false);
assert.equal(hasPermission(disabledManager, 'members.blacklist'), false);

console.log('blacklist & per-user permissions tests passed (5/5).');
