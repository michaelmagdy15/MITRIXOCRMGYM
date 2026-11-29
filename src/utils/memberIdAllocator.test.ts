import assert from 'node:assert/strict';
import { pickNextAvailableNumericId } from './memberIdAllocator';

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

console.log('✅ All Member ID Allocator Unit Tests Passed!');
