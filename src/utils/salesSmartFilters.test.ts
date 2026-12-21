import assert from 'node:assert/strict';
import type { Client } from '../types';
import {
  buildExpiryMonthOptions,
  countActiveSmartFilters,
  EMPTY_SALES_SMART_FILTERS,
  matchesSalesSmartFilters,
} from './salesSmartFilters';

const janExpiringMember = {
  id: 'm1',
  name: 'Ahmed Jan',
  status: 'Active',
  source: 'Walk-in',
  branch: 'Garden 8',
  membershipExpiry: '2027-01-18',
  createdAt: '2026-12-10T10:00:00Z',
  comments: [{ id: 'c1', text: 'Interested in 6 months', author: 'Rep', date: '2026-12-11' }],
} as unknown as Client;

const junExpiringMember = {
  id: 'm2',
  name: 'Sara June',
  status: 'Active',
  source: 'Instagram',
  branch: 'Garden 8',
  membershipExpiry: '2027-06-15',
  createdAt: '2026-12-01T10:00:00Z',
  comments: [],
} as unknown as Client;

// 1. Month options builder
const opts = buildExpiryMonthOptions('2026-12', 0, 12);
assert.equal(opts.length, 13);
assert.equal(opts[0]?.value, '2026-12');
assert.equal(opts[1]?.value, '2027-01');
assert.equal(opts[1]?.from, '2027-01-01');
assert.equal(opts[1]?.to, '2027-01-31');
assert.equal(opts[6]?.value, '2027-06');

// 2. Expiry month jump (e.g. Jan 2027 vs Jun 2027)
assert.equal(
  matchesSalesSmartFilters(janExpiringMember, { ...EMPTY_SALES_SMART_FILTERS, expiryMonth: '2027-01' }),
  true
);
assert.equal(
  matchesSalesSmartFilters(junExpiringMember, { ...EMPTY_SALES_SMART_FILTERS, expiryMonth: '2027-01' }),
  false
);
assert.equal(
  matchesSalesSmartFilters(junExpiringMember, { ...EMPTY_SALES_SMART_FILTERS, expiryFrom: '2027-06-01', expiryTo: '2027-06-30' }),
  true
);

// 3. Source + notes + date range
assert.equal(
  matchesSalesSmartFilters(janExpiringMember, { ...EMPTY_SALES_SMART_FILTERS, source: 'walk-in', notes: 'has_notes' }),
  true
);
assert.equal(
  matchesSalesSmartFilters(junExpiringMember, { ...EMPTY_SALES_SMART_FILTERS, notes: 'has_notes' }),
  false
);
assert.equal(
  matchesSalesSmartFilters(janExpiringMember, { ...EMPTY_SALES_SMART_FILTERS, fromDate: '2026-12-09', toDate: '2026-12-11' }),
  true
);

// 4. Active filter counter
assert.equal(countActiveSmartFilters(EMPTY_SALES_SMART_FILTERS), 0);
assert.equal(
  countActiveSmartFilters({ ...EMPTY_SALES_SMART_FILTERS, source: 'Walk-in', expiryMonth: '2027-01', fromDate: '2026-12-01' }),
  3
);

console.log('salesSmartFilters.test.ts passed all assertions');
