import assert from 'node:assert/strict';
import { computeContiguousMaxMemberId, pickNextAvailableNumericId } from './memberIdAllocator';

console.log('--- Running Member ID Allocator Unit Tests ---');

// 1. Skips RedGITS-occupied 5617..5638 range and picks 5639
const occupiedInzan = new Set(Array.from({ length: 22 }, (_, i) => String(5617 + i)));
assert.equal(pickNextAvailableNumericId(5616, occupiedInzan), 5639);

// 2. Skips single outlier without losing sequence
assert.equal(pickNextAvailableNumericId(5670, new Set(['5671'])), 5672);

// 3. Respects default minimum start (112) when counter is 0 or negative
assert.equal(pickNextAvailableNumericId(0, new Set()), 112);
assert.equal(pickNextAvailableNumericId(-5, new Set(['112', '113'])), 114);

// 4. Plain numeric output with no MEM- prefix
const out = String(pickNextAvailableNumericId(5638, new Set(['5639'])));
assert.equal(out, '5640');
assert.ok(/^\d+$/.test(out) && !out.startsWith('MEM-'), 'Output must be plain numeric without MEM- prefix');

// 5. Ignores sparse outlier IDs / tiny clusters (e.g. 6317, 7962, 8895..8897) after contiguous range 112..5717
const contiguousRange = Array.from({ length: 200 }, (_, i) => 5518 + i); // 5518..5717
const withOutliers = [...contiguousRange, '6317', '6339', '6356', '7226', '7962', '8452', '8895', '8896', '8897', 'Q1681', 'P20', null];
assert.equal(computeContiguousMaxMemberId(withOutliers), 5717);
assert.equal(pickNextAvailableNumericId(5717, new Set()), 5718);

// 6. Accepts a real contiguous new block (>= 5 nearby IDs) after a gap
const withNewBlock = [...contiguousRange, '6001', '6002', '6003', '6004', '6005'];
assert.equal(computeContiguousMaxMemberId(withNewBlock), 6005);

// 7. Returns 0 cleanly when no valid numeric IDs exist
assert.equal(computeContiguousMaxMemberId(['Q10', 'REF-558600', '', null, undefined, '999999']), 0);

console.log('✅ All Member ID Allocator Unit Tests Passed!');
