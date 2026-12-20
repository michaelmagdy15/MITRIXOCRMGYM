import assert from 'node:assert/strict';
import {
  computeTimerSnapshot,
  DEFAULT_WORKOUT_TIMER_CONFIG,
  formatTimerClock,
} from './workoutTimerEngine';
import { detectIPhoneProfile } from './iphoneDevice';

// 1. EMOM round transitions and completion
{
  const cfg = { ...DEFAULT_WORKOUT_TIMER_CONFIG, emomIntervalSec: 60, emomRounds: 3 };
  const r1 = computeTimerSnapshot('emom', cfg, 1000, 0);
  assert.equal(r1.currentRound, 1);
  assert.equal(r1.phase, 'work');
  assert.equal(r1.displayMs, 59000);

  const r2 = computeTimerSnapshot('emom', cfg, 60500, 0);
  assert.equal(r2.currentRound, 2);
  assert.equal(r2.isFinished, false);

  const done = computeTimerSnapshot('emom', cfg, 180000, 0);
  assert.equal(done.isFinished, true);
  assert.equal(done.phase, 'done');
  assert.equal(done.currentRound, 3);
}

// 2. AMRAP countdown and completed rounds
{
  const cfg = { ...DEFAULT_WORKOUT_TIMER_CONFIG, amrapMinutes: 10 };
  const mid = computeTimerSnapshot('amrap', cfg, 120000, 4);
  assert.equal(formatTimerClock(mid.displayMs), '08:00');
  assert.equal(mid.currentRound, 4);
  assert.equal(mid.isFinished, false);

  const done = computeTimerSnapshot('amrap', cfg, 600000, 7);
  assert.equal(done.isFinished, true);
  assert.equal(done.currentRound, 7);
}

// 3. Tabata work -> rest alternation
{
  const cfg = { ...DEFAULT_WORKOUT_TIMER_CONFIG, tabataWorkSec: 20, tabataRestSec: 10, tabataRounds: 8 };
  const work = computeTimerSnapshot('tabata', cfg, 5000, 0);
  assert.equal(work.phase, 'work');
  assert.equal(work.currentRound, 1);

  const rest = computeTimerSnapshot('tabata', cfg, 22000, 0);
  assert.equal(rest.phase, 'rest');
  assert.equal(rest.currentRound, 1);
  assert.equal(formatTimerClock(rest.displayMs), '00:08');

  const round2 = computeTimerSnapshot('tabata', cfg, 31000, 0);
  assert.equal(round2.phase, 'work');
  assert.equal(round2.currentRound, 2);
}

// 4. For Time stopwatch + cap
{
  const uncapped = computeTimerSnapshot('fortime', { ...DEFAULT_WORKOUT_TIMER_CONFIG, fortimeCapMinutes: 0 }, 95400, 0);
  assert.equal(formatTimerClock(uncapped.displayMs, { countUp: true }), '01:35');
  assert.equal(uncapped.isFinished, false);

  const cappedDone = computeTimerSnapshot('fortime', { ...DEFAULT_WORKOUT_TIMER_CONFIG, fortimeCapMinutes: 5 }, 300000, 0);
  assert.equal(cappedDone.isFinished, true);
  assert.equal(cappedDone.phase, 'done');
}

// 5. iPhone 7 through iPhone 16 Pro Max detection
{
  const ip7 = detectIPhoneProfile({ width: 375, height: 667, dpr: 2, ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 15_8 like Mac OS X)' });
  assert.equal(ip7.formFactor, 'classic-compact');
  assert.equal(ip7.isCompactWidth, true);
  assert.equal(ip7.isShortHeight, true);

  const ip11 = detectIPhoneProfile({ width: 414, height: 896, dpr: 2, ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)' });
  assert.equal(ip11.formFactor, 'notch');
  assert.equal(ip11.hasDynamicIsland, false);

  const ip13 = detectIPhoneProfile({ width: 390, height: 844, dpr: 3, ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)' });
  assert.equal(ip13.formFactor, 'notch');

  const ip15Pro = detectIPhoneProfile({ width: 393, height: 852, dpr: 3, ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' });
  assert.equal(ip15Pro.formFactor, 'dynamic-island');
  assert.equal(ip15Pro.hasDynamicIsland, true);

  const ip16Max = detectIPhoneProfile({ width: 440, height: 956, dpr: 3, ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X)' });
  assert.equal(ip16Max.formFactor, 'dynamic-island');
  assert.equal(ip16Max.hasDynamicIsland, true);
}

console.log('workoutTimerEngine & iPhone profile tests passed (5/5).');
