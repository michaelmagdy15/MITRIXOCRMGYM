import assert from 'node:assert/strict';
import {
  buildDashboardHref,
  buildMemberProfileHref,
  buildMemberProfileSectionHref,
  buildTabHref,
  isModifiedNewTabClick,
} from './memberLink';

// 1. Dashboard href preserves tenant & lite query flags while clearing member/section/kpi
const dashHref = buildDashboardHref('?tab=leads&member=m123&section=notes&kpi=rev&tenant=inzanathletics&lite=1', '/');
const dashParams = new URLSearchParams(dashHref.split('?')[1]);
assert.equal(dashHref.startsWith('/?'), true);
assert.equal(dashParams.get('tab'), 'dashboard');
assert.equal(dashParams.get('tenant'), 'inzanathletics');
assert.equal(dashParams.get('lite'), '1');
assert.equal(dashParams.get('member'), null);
assert.equal(dashParams.get('section'), null);
assert.equal(dashParams.get('kpi'), null);

// 2. Member profile href targets ?tab=clients&member=<id> cleanly
const profileHref = buildMemberProfileHref('cli-999', '?tab=leads&kpi=x&lite=1', '/');
const profParams = new URLSearchParams(profileHref.split('?')[1]);
assert.equal(profParams.get('tab'), 'clients');
assert.equal(profParams.get('member'), 'cli-999');
assert.equal(profParams.get('lite'), '1');
assert.equal(profParams.get('kpi'), null);

// 2b. Tab href supports Sales Hub section & clears unrelated entity params
const salesHref = buildTabHref('leads', { salesSection: 'kanban' }, '?tab=clients&member=m1&section=inbody&kpi=rev&tenant=inzanathletics', '/');
const salesParams = new URLSearchParams(salesHref.split('?')[1]);
assert.equal(salesParams.get('tab'), 'leads');
assert.equal(salesParams.get('salesSection'), 'kanban');
assert.equal(salesParams.get('tenant'), 'inzanathletics');
assert.equal(salesParams.get('member'), null);
assert.equal(salesParams.get('section'), null);
assert.equal(salesParams.get('kpi'), null);

// 2c. Non-sales tab href clears salesSection
const payHref = buildTabHref('payments', undefined, '?tab=leads&salesSection=rates&tenant=inzanathletics', '/');
const payParams = new URLSearchParams(payHref.split('?')[1]);
assert.equal(payParams.get('tab'), 'payments');
assert.equal(payParams.get('salesSection'), null);
assert.equal(payParams.get('tenant'), 'inzanathletics');

// 2d. Member profile section href targets ?tab=clients&member=<id>&section=<sec>
const secHref = buildMemberProfileSectionHref('redgits-34748', 'package_data', '?tab=leads&salesSection=queue&lite=1', '/');
const secParams = new URLSearchParams(secHref.split('?')[1]);
assert.equal(secParams.get('tab'), 'clients');
assert.equal(secParams.get('member'), 'redgits-34748');
assert.equal(secParams.get('section'), 'package_data');
assert.equal(secParams.get('salesSection'), null);
assert.equal(secParams.get('lite'), '1');

// 3. Modified clicks (Ctrl, Cmd, Shift, Middle button) trigger native new tab
assert.equal(isModifiedNewTabClick({ ctrlKey: true, button: 0 }), true);
assert.equal(isModifiedNewTabClick({ metaKey: true, button: 0 }), true);
assert.equal(isModifiedNewTabClick({ shiftKey: true, button: 0 }), true);
assert.equal(isModifiedNewTabClick({ altKey: true, button: 0 }), true);
assert.equal(isModifiedNewTabClick({ button: 1 }), true);
assert.equal(isModifiedNewTabClick({ ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, button: 0 }), false);

console.log('memberLink.test.ts passed all assertions');
