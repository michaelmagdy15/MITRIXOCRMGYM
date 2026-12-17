import assert from 'node:assert/strict';
import {
  INZAN_PRELOADER_FACTS,
  INZAN_PRELOADER_MIN_HOLD_MS,
  pickNextInzanPreloaderFact,
} from './inzanPreloaderFacts';

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
  };
}

assert.equal(INZAN_PRELOADER_MIN_HOLD_MS, 5500, 'Minimum hold must be 5.5s (between 5s and 10s)');
assert.equal(INZAN_PRELOADER_FACTS.length, 36, 'Must include 36 INZAN & fitness facts');

// Verify zero hyphens or dashes in any fact tag, title, or body copy
for (const fact of INZAN_PRELOADER_FACTS) {
  const combined = `${fact.tag} ${fact.title} ${fact.text}`;
  assert.equal(/[-\u2013\u2014]/.test(combined), false, `Found disallowed dash in fact: ${combined}`);
}

// Verify full 36-item non-repeating cycle and automatic reshuffle on draw 37
const storage = createMemoryStorage();
const seenIndices = new Set<number>();
for (let i = 1; i <= 36; i++) {
  const picked = pickNextInzanPreloaderFact(storage);
  assert.equal(picked.position, i);
  assert.equal(picked.total, 36);
  assert.equal(seenIndices.has(picked.index), false, `Repeated fact index ${picked.index} before deck completed`);
  seenIndices.add(picked.index);
}
assert.equal(seenIndices.size, 36);

const cycleRestart = pickNextInzanPreloaderFact(storage);
assert.equal(cycleRestart.position, 1);

console.log('inzanPreloaderFacts tests passed (36/36 hyphen-free facts, non-repeating deck verified).');
