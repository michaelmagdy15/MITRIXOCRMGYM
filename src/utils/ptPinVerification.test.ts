import assert from 'node:assert/strict';
import { resolveMemberPtPin, verifyMemberPtPin } from './ptPinVerification';

// 1. Custom PIN takes priority over phone last 4
{
  const res = resolveMemberPtPin({
    ptVerificationPin: '4829',
    phone: '01012345678',
    memberId: '32319',
  });
  assert.equal(res.source, 'custom_pin');
  assert.equal(res.pin, '4829');
  assert.equal(verifyMemberPtPin({ ptVerificationPin: '4829', phone: '01012345678' }, '٤٨٢٩').valid, true);
  assert.equal(verifyMemberPtPin({ ptVerificationPin: '4829', phone: '01012345678' }, '5678').valid, false);
}

// 2. Falls back to phone last 4 then memberId last 4
{
  const phoneRes = resolveMemberPtPin({ phone: '01012345678', memberId: '32319' });
  assert.equal(phoneRes.source, 'phone_last4');
  assert.equal(phoneRes.pin, '5678');
  assert.equal(verifyMemberPtPin({ phone: '01012345678' }, '5678').valid, true);

  const idRes = resolveMemberPtPin({ memberId: 'INZ-32319' });
  assert.equal(idRes.source, 'member_id_last4');
  assert.equal(idRes.pin, '2319');
}

// 3. No valid digits -> none
{
  const noneRes = resolveMemberPtPin({ name: 'Walk-in' } as any);
  assert.equal(noneRes.source, 'none');
  assert.equal(verifyMemberPtPin({} as any, '1234').valid, false);
}

console.log('All ptPinVerification tests passed.');
