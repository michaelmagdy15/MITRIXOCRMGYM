import assert from 'node:assert/strict';
import { isLowSpecDevice, resolveLitePerfMode } from './lowSpecPerf';

// 1. AMD E2-9000 (2 logical cores, 3.5-4 GB RAM) is detected as low-spec
assert.equal(
  isLowSpecDevice({ cores: 2, memoryGb: 4, prefersReducedMotion: false }),
  true
);

// 2. 4-core / 8 GB system still qualifies via core threshold
assert.equal(
  isLowSpecDevice({ cores: 4, memoryGb: 8, prefersReducedMotion: false }),
  true
);

// 3. Modern 8-core / 16 GB laptop is NOT flagged low-spec
assert.equal(
  isLowSpecDevice({ cores: 8, memoryGb: 16, prefersReducedMotion: false }),
  false
);

// 4. Precedence rules: ?lite=1 / ?lite=0 override saved pref & auto hardware
assert.deepEqual(
  resolveLitePerfMode({
    urlParam: '0',
    savedPref: '1',
    hardware: { cores: 2, memoryGb: 4, prefersReducedMotion: false },
  }),
  { enabled: false, reason: 'url' }
);

assert.deepEqual(
  resolveLitePerfMode({
    urlParam: '1',
    savedPref: '0',
    hardware: { cores: 8, memoryGb: 16, prefersReducedMotion: false },
  }),
  { enabled: true, reason: 'url' }
);

// 5. Saved user preference overrides auto-hardware
assert.deepEqual(
  resolveLitePerfMode({
    urlParam: null,
    savedPref: '0',
    hardware: { cores: 2, memoryGb: 4, prefersReducedMotion: false },
  }),
  { enabled: false, reason: 'saved' }
);

// 6. Auto-hardware enables lite mode automatically on 2-core / 3.5-4 GB laptop when unset
assert.deepEqual(
  resolveLitePerfMode({
    urlParam: null,
    savedPref: null,
    hardware: { cores: 2, memoryGb: 4, prefersReducedMotion: false },
  }),
  { enabled: true, reason: 'auto_hardware' }
);

// 7. High-spec mobile/non-desktop stays full visual mode by default
assert.deepEqual(
  resolveLitePerfMode({
    urlParam: null,
    savedPref: null,
    hardware: { cores: 8, memoryGb: 16, prefersReducedMotion: false, isDesktopPc: false },
  }),
  { enabled: false, reason: 'default_off' }
);

// 8. PC / Desktop browsers default to Turbo Lite ON regardless of core count
assert.deepEqual(
  resolveLitePerfMode({
    urlParam: null,
    savedPref: null,
    hardware: { cores: 24, memoryGb: 8, prefersReducedMotion: false, isDesktopPc: true },
  }),
  { enabled: true, reason: 'default_desktop' }
);

// 9. Explicit savedPref='0' still lets a PC user opt out of Turbo Lite
assert.deepEqual(
  resolveLitePerfMode({
    urlParam: null,
    savedPref: '0',
    hardware: { cores: 24, memoryGb: 8, prefersReducedMotion: false, isDesktopPc: true },
  }),
  { enabled: false, reason: 'saved' }
);

console.log('lowSpecPerf.test.ts passed all assertions');
