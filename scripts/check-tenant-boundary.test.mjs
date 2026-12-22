import assert from 'node:assert/strict';
import { evaluateTenantBoundary } from './check-tenant-boundary.mjs';

// 1. INZAN-only PR passes
const r1 = evaluateTenantBoundary(['apps/inzan-db/worker/index.ts', 'src/utils/sgfScope.ts']);
assert.equal(r1.ok, true);
assert.equal(r1.scope, 'INZAN-only');

// 2. Strike-only PR passes
const r2 = evaluateTenantBoundary(['mobile/App.js', 'firestore-tenant.rules', 'server.ts']);
assert.equal(r2.ok, true);
assert.equal(r2.scope, 'Strike-only');

// 3. INZAN + shared passes
const r3 = evaluateTenantBoundary(['apps/inzan-db/worker/pgPrimaryStore.ts', 'src/Payments.tsx']);
assert.equal(r3.ok, true);
assert.equal(r3.scope, 'INZAN-only');

// 4. Strike + shared passes
const r4 = evaluateTenantBoundary(['firestore-tenant.rules', 'src/Payments.tsx']);
assert.equal(r4.ok, true);
assert.equal(r4.scope, 'Strike-only');

// 5. Shared-only passes
const r5 = evaluateTenantBoundary(['src/utils/pricing.ts', 'MASTER.md']);
assert.equal(r5.ok, true);
assert.equal(r5.scope, 'Shared Core');

// 6. Mixed INZAN + Strike FAILS without cross-tenant label
const r6 = evaluateTenantBoundary(['apps/inzan-db/worker/index.ts', 'mobile/App.js']);
assert.equal(r6.ok, false);
assert.equal(r6.scope, 'mixed-blocked');
assert.ok(r6.message.includes('cross-tenant'));

// 7. Mixed INZAN + server.ts / firestore-tenant.rules FAILS without label
const r7 = evaluateTenantBoundary(['src/components/SgfOwnerDashboard.tsx', 'firestore-tenant.rules', 'server.ts']);
assert.equal(r7.ok, false);

// 8. Mixed INZAN + Strike PASSES with cross-tenant label (array & JSON string)
const r8 = evaluateTenantBoundary(['apps/inzan-db/worker/index.ts', 'server.ts'], ['enhancement', 'Cross-Tenant']);
assert.equal(r8.ok, true);
assert.equal(r8.scope, 'Cross-Tenant (approved via label)');

const r9 = evaluateTenantBoundary(['apps/inzan-db/worker/index.ts', 'mobile/app.json'], '["cross-tenant"]');
assert.equal(r9.ok, true);
assert.equal(r9.scope, 'Cross-Tenant (approved via label)');

console.log('ALL check-tenant-boundary tests PASSED (9/9)!');
