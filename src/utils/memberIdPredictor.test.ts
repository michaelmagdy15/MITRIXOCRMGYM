import assert from 'node:assert/strict';
import { computePredictedMemberIdFromData, PREFIX_FLOORS } from './memberIdPredictor';

// 1. Standard numeric ID prediction uses max(counter, highest valid numeric memberId) + 1
assert.equal(
  computePredictedMemberIdFromData('', 5800, [
    { memberId: '5840' },
    { memberId: 'Q1950' },
    { memberId: '5841' },
  ]),
  '5842'
);

// 2. Falls back to counter + 1 when no higher clients exist
assert.equal(computePredictedMemberIdFromData('', 6100, [{ memberId: '5900' }]), '6101');

// 3. Prefixed Q-ID prediction scans memberId + barcode + floor
assert.equal(
  computePredictedMemberIdFromData('Q', 1938, [
    { memberId: '5800', barcode: 'Q1939' },
    { memberId: 'Q1940' },
  ]),
  'Q1941'
);

// 4. Prefixed O/C/P defaults obey documented floors when no clients/counter exist
assert.equal(computePredictedMemberIdFromData('O', null, []), `O${PREFIX_FLOORS.O + 1}`);
assert.equal(computePredictedMemberIdFromData('C', null, []), `C${PREFIX_FLOORS.C + 1}`);
assert.equal(computePredictedMemberIdFromData('P', null, []), `P${PREFIX_FLOORS.P + 1}`);

console.log('memberIdPredictor tests passed (4/4).');
