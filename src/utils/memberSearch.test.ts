import test from 'node:test';
import assert from 'node:assert/strict';
import { matchMemberIdOnly, matchMemberAccountInfo } from './memberSearch';

const memberWithId821 = {
  id: 'doc_1',
  memberId: '821',
  name: 'Karim Hassan',
  phone: '+201001112222',
  status: 'Active',
};

const leadWithLeadId821 = {
  id: 'doc_2',
  leadId: '821',
  name: 'Omar Tarek',
  phone: '+201223334444',
  status: 'Lead',
};

const memberWithPhone821 = {
  id: 'doc_3',
  memberId: '1405',
  name: 'Salma Adel',
  phone: '+201008219999',
  status: 'Active',
};

const memberWithEmail821 = {
  id: 'doc_4',
  memberId: '1406',
  name: 'Youssef Nabil',
  phone: '+201115556666',
  email: 'user821@example.com',
  status: 'Hold',
};

const memberWithP20 = {
  id: 'doc_5',
  memberId: 'P20',
  name: 'Ziad Samir',
  phone: '+201001234567',
  status: 'Active',
};

const memberWithEgyptPhone = {
  id: 'doc_6',
  memberId: '1500',
  name: 'Mona Ali',
  phone: '+201009998888',
  normalized_phone: '+201009998888',
  status: 'Active',
};

test('Inzan Dual Search Helpers (ID-Only vs Broad Account Info)', async (t) => {
  await t.test('1. ID-only search matches Member ID 821 and Lead ID 821, never phones/emails', () => {
    const idHit = matchMemberIdOnly(memberWithId821, '821');
    assert.equal(idHit.matched, true);
    assert.equal(idHit.exact, true);
    assert.equal(idHit.matchReason, 'Member ID');

    const leadHit = matchMemberIdOnly(leadWithLeadId821, '821');
    assert.equal(leadHit.matched, true);
    assert.equal(leadHit.exact, true);
    assert.equal(leadHit.matchReason, 'Lead ID');

    assert.equal(matchMemberIdOnly(memberWithPhone821, '821').matched, false);
    assert.equal(matchMemberIdOnly(memberWithEmail821, '821').matched, false);
  });

  await t.test('2. Broad account search for "821" matches ID 821, Lead 821, Phone +201008219999, and Email', () => {
    const m1 = matchMemberAccountInfo(memberWithId821, '821');
    assert.equal(m1.matched, true);
    assert.equal(m1.matchReason, 'Member ID');

    const m2 = matchMemberAccountInfo(leadWithLeadId821, '821');
    assert.equal(m2.matched, true);
    assert.equal(m2.matchReason, 'Lead ID');

    const m3 = matchMemberAccountInfo(memberWithPhone821, '821');
    assert.equal(m3.matched, true);
    assert.equal(m3.matchReason, 'Phone');

    const m4 = matchMemberAccountInfo(memberWithEmail821, '821');
    assert.equal(m4.matched, true);
    assert.equal(m4.matchReason, 'Email');
  });

  await t.test('3. Alphanumeric code "P20" matches Member ID P20 and NEVER false-matches +20 phone numbers', () => {
    assert.equal(matchMemberIdOnly(memberWithP20, 'P20').matched, true);
    assert.equal(matchMemberIdOnly(memberWithEgyptPhone, 'P20').matched, false);

    assert.equal(matchMemberAccountInfo(memberWithP20, 'P20').matched, true);
    assert.equal(matchMemberAccountInfo(memberWithEgyptPhone, 'P20').matched, false);
  });

  await t.test('4. Deleted and merged records are excluded from both search modes', () => {
    assert.equal(matchMemberIdOnly({ ...memberWithId821, isDeleted: true }, '821').matched, false);
    assert.equal(matchMemberIdOnly({ ...memberWithId821, mergedInto: 'doc_x' }, '821').matched, false);
    assert.equal(matchMemberIdOnly({ ...memberWithId821, status: 'Merged' }, '821').matched, false);

    assert.equal(matchMemberAccountInfo({ ...memberWithPhone821, isDeleted: true }, '821').matched, false);
    assert.equal(matchMemberAccountInfo({ ...memberWithPhone821, mergedInto: 'doc_x' }, '821').matched, false);
  });
});
