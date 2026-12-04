import assert from 'node:assert/strict';
import { resolveReferralTargetClient } from './referralLinkHelpers';
import type { Client } from '../types';

const makeClient = (overrides: Partial<Client>): Client => ({
  id: 'c-1',
  name: 'Test Member',
  phone: '01000000000',
  status: 'Lead',
  branch: 'Garden 8',
  ...overrides,
});

const clients: Client[] = [
  makeClient({
    id: 'xhaVaGuzdwTYSYXHuADl',
    name: 'omar shahen',
    phone: '31640232026',
    status: 'Active',
    memberId: '5718',
    leadId: 'REF-558600',
  }),
  makeClient({
    id: 'lead-2',
    name: 'Ahmed Mostafa',
    phone: '+201012345678',
    status: 'Lead',
    leadId: 'REF-991122',
  }),
];

// 1. Matches by leadClientId
const resById = resolveReferralTargetClient(
  { leadClientId: 'xhaVaGuzdwTYSYXHuADl', leadCode: 'REF-558600', phone: '31640232026' },
  clients
);
assert.equal(resById.targetClientId, 'xhaVaGuzdwTYSYXHuADl');
assert.equal(resById.matchedClient?.memberId, '5718');

// 2. Matches by leadCode when leadClientId is omitted (legacy referral rows)
const resByCode = resolveReferralTargetClient(
  { leadCode: 'REF-991122', phone: '01099999999' },
  clients
);
assert.equal(resByCode.targetClientId, 'lead-2');
assert.equal(resByCode.matchedClient?.name, 'Ahmed Mostafa');

// 3. Matches by normalized Egypt phone format
const resByPhone = resolveReferralTargetClient(
  { phone: '01012345678' },
  clients
);
assert.equal(resByPhone.targetClientId, 'lead-2');

// 4. Falls back to stored leadClientId / guestClientId even before local client list refreshes
const resFallback = resolveReferralTargetClient(
  { guestClientId: 'fresh-lead-99', guestPhone: '01100000000' },
  clients
);
assert.equal(resFallback.targetClientId, 'fresh-lead-99');
assert.equal(resFallback.matchedClient, null);

console.log('✅ All Referral Link Helper Unit Tests Passed!');
