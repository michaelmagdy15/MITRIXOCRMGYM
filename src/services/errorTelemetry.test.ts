import assert from 'node:assert/strict';
import {
  buildTelemetryFingerprint,
  shouldEmitTelemetryEvent,
  type TelemetryRateState,
} from './errorTelemetry';

function freshState(): TelemetryRateState {
  return { windowStartMs: 0, windowCount: 0, lastByFingerprint: new Map() };
}

// 1. Fingerprints deduplicate identical messages+top frames
{
  const fp1 = buildTelemetryFingerprint('Cannot read x', 'Error: Cannot read x\n  at Foo.tsx:10:5\n  at Bar.tsx:22:1');
  const fp2 = buildTelemetryFingerprint('cannot read x', 'Error: Cannot read x\n  at Foo.tsx:10:5\n  at Baz.tsx:99:1');
  assert.equal(fp1, fp2);
}

// 2. Deduplicates same fingerprint within 5 min & enforces max 5/min cap
{
  const state = freshState();
  const base = 1_800_000_000_000;
  assert.equal(shouldEmitTelemetryEvent('err-a::line1', base, state), true);
  assert.equal(shouldEmitTelemetryEvent('err-a::line1', base + 10_000, state), false);
  assert.equal(shouldEmitTelemetryEvent('err-b::line1', base + 10_000, state), true);
  assert.equal(shouldEmitTelemetryEvent('err-c::line1', base + 10_000, state), true);
  assert.equal(shouldEmitTelemetryEvent('err-d::line1', base + 10_000, state), true);
  assert.equal(shouldEmitTelemetryEvent('err-e::line1', base + 10_000, state), true);
  // 6th distinct event in same 60s window is throttled
  assert.equal(shouldEmitTelemetryEvent('err-f::line1', base + 10_000, state), false);
  // New window allows again
  assert.equal(shouldEmitTelemetryEvent('err-f::line1', base + 65_000, state), true);
}

console.log('All errorTelemetry tests passed.');
