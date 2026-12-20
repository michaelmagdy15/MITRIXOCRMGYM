import assert from 'node:assert/strict';
import {
  createInitialNavHistory,
  formatNavEntryLabel,
  pushNavHistory,
  stepNavHistory,
} from './navHistoryStack';

// 1. Build stack and save outgoing scroll positions
let state = createInitialNavHistory('leads', null);
state = pushNavHistory(state, { activeTab: 'clients', activeClientId: 'm-101' }, 480);
assert.equal(state.entries.length, 2);
assert.equal(state.index, 1);
assert.equal(state.entries[0]?.scrollTop, 480);

// 2. Duplicate destination does not create redundant entry
const dup = pushNavHistory(state, { activeTab: 'clients', activeClientId: 'm-101' }, 200);
assert.equal(dup.entries.length, 2);
assert.equal(dup.index, 1);

state = pushNavHistory(state, { activeTab: 'payments', activeClientId: null }, 320);
assert.equal(state.entries.length, 3);
assert.equal(state.index, 2);
assert.equal(state.entries[1]?.scrollTop, 320);

// 3. Step backward restores saved scrollTop and saves current forward scrollTop
const back1 = stepNavHistory(state, -1, 150);
assert.equal(back1.target?.activeTab, 'clients');
assert.equal(back1.target?.activeClientId, 'm-101');
assert.equal(back1.target?.scrollTop, 320);
state = back1.nextState;

const back2 = stepNavHistory(state, -1, 290);
assert.equal(back2.target?.activeTab, 'leads');
assert.equal(back2.target?.scrollTop, 480);
state = back2.nextState;

// Out-of-bounds back returns null target
const backNone = stepNavHistory(state, -1, 10);
assert.equal(backNone.target, null);

// 4. Step forward restores forward page & scrollTop
const fwd1 = stepNavHistory(state, 1, 510);
assert.equal(fwd1.target?.activeTab, 'clients');
assert.equal(fwd1.target?.scrollTop, 290);
state = fwd1.nextState;

const fwd2 = stepNavHistory(state, 1, 300);
assert.equal(fwd2.target?.activeTab, 'payments');
assert.equal(fwd2.target?.scrollTop, 150);
state = fwd2.nextState;

// 5. Navigating after Back truncates forward branch cleanly
const steppedBack = stepNavHistory(state, -1, 150).nextState;
const branched = pushNavHistory(steppedBack, { activeTab: 'quotes', activeClientId: null }, 310);
assert.equal(branched.entries.length, 3);
assert.equal(branched.entries[2]?.activeTab, 'quotes');

// 6. Trimming stack respects maxEntries
let capped = createInitialNavHistory('dashboard', null);
for (let i = 1; i <= 10; i += 1) {
  capped = pushNavHistory(capped, { activeTab: `tab-${i}`, activeClientId: null }, i * 10, 5);
}
assert.equal(capped.entries.length, 5);
assert.equal(capped.index, 4);
assert.equal(capped.entries[4]?.activeTab, 'tab-10');

// 7. Human-readable tooltip labels
assert.equal(formatNavEntryLabel({ activeTab: 'leads', activeClientId: null }, true), 'Sales Hub');
assert.equal(formatNavEntryLabel({ activeTab: 'clients', activeClientId: 'm-1' }, true), 'Member Profile');
assert.equal(formatNavEntryLabel({ activeTab: 'clients', activeClientId: null }, true), 'Members');

console.log('navHistoryStack tests passed (7/7).');
