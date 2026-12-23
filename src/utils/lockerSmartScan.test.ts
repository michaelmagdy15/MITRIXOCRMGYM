import { describe, expect, it } from 'vitest';
import {
  classifyLockerScanInput,
  findLockerByCode,
  findLockerByRfidUid,
} from './lockerSmartScan';
import { convertRfidUid, type InzanHardwareLocker, type InzanLockerUser } from './inzanLockerClient';

function makeLocker(overrides: Partial<InzanHardwareLocker>): InzanHardwareLocker {
  return {
    id: 1,
    locker_id: 'M01',
    name: 'M01',
    location: 'Men',
    status: 'available',
    ip_address: null,
    topic: null,
    num_locks: 1,
    controller_type: null,
    last_heartbeat: null,
    uptime: null,
    is_online: 1,
    user_id: null,
    last_used: null,
    controller_id: 1,
    channel: 1,
    protocol: 'aywana',
    unique_id: null,
    state_topic: null,
    command_topic: null,
    relay_state: 'OFF',
    gender: 'men',
    gender_locked: 0,
    ...overrides,
  };
}

function makeUser(overrides: Partial<InzanLockerUser>): InzanLockerUser {
  return {
    id: 100,
    username: 'user100',
    email: null,
    role: 'user',
    first_name: 'Ahmed',
    last_name: 'Ali',
    phone: null,
    is_active: 1,
    gym_id: 'inzan',
    rfid_tag: null,
    locker_id: null,
    valid_until: null,
    ...overrides,
  };
}

describe('classifyLockerScanInput', () => {
  it('detects USB decimal RFID reader UIDs', () => {
    expect(classifyLockerScanInput('0012345678')).toBe('rfid');
    expect(classifyLockerScanInput('3847192841')).toBe('rfid');
    expect(classifyLockerScanInput('000987654321')).toBe('rfid');
  });

  it('detects 8-char hex and 0x-prefixed RFID UIDs', () => {
    expect(classifyLockerScanInput('4E61BC00')).toBe('rfid');
    expect(classifyLockerScanInput('0xA1B2C3D4')).toBe('rfid');
    expect(classifyLockerScanInput('abcd1234')).toBe('rfid');
  });

  it('NEVER mistakes Egyptian phone numbers for RFID cards', () => {
    expect(classifyLockerScanInput('01090198803')).toBe('member_query');
    expect(classifyLockerScanInput('+201226455118')).toBe('member_query');
    expect(classifyLockerScanInput('201112345678')).toBe('member_query');
    expect(classifyLockerScanInput('01551234567')).toBe('member_query');
  });

  it('detects member IDs and names as member_query', () => {
    expect(classifyLockerScanInput('821')).toBe('member_query');
    expect(classifyLockerScanInput('5760')).toBe('member_query');
    expect(classifyLockerScanInput('#5760')).toBe('member_query');
    expect(classifyLockerScanInput('Q1812')).toBe('member_query');
    expect(classifyLockerScanInput('mahmoud sabry')).toBe('member_query');
  });

  it('detects locker codes', () => {
    expect(classifyLockerScanInput('M12')).toBe('locker_code');
    expect(classifyLockerScanInput('f04')).toBe('locker_code');
    expect(classifyLockerScanInput('M 5')).toBe('locker_code');
  });

  it('returns empty for blank input', () => {
    expect(classifyLockerScanInput('')).toBe('empty');
    expect(classifyLockerScanInput('   ')).toBe('empty');
  });
});

describe('findLockerByRfidUid', () => {
  it('matches locker using converted ESP hex from raw decimal USB scan', () => {
    const rawDecimal = '3847192841';
    const espHex = convertRfidUid(rawDecimal);
    const locker = makeLocker({
      id: 14,
      name: 'M14',
      status: 'occupied',
      occupant: makeUser({ id: 201, rfid_tag: espHex, locker_id: 14 }),
    });
    const res = findLockerByRfidUid([locker], [], rawDecimal);
    expect(res.locker?.name).toBe('M14');
    expect(res.convertedUid).toBe(espHex);
    expect(res.user?.id).toBe(201);
  });

  it('matches direct hex UID on crmRfidTag', () => {
    const locker = makeLocker({
      id: 22,
      name: 'F04',
      gender: 'women',
      status: 'occupied',
      crmRfidTag: '4E61BC00',
    });
    const res = findLockerByRfidUid([locker], [], '4e61bc00');
    expect(res.locker?.name).toBe('F04');
  });

  it('resolves locker via overview.users fallback when locker object omits rfid_tag', () => {
    const locker = makeLocker({ id: 7, name: 'M07', status: 'occupied' });
    const user = makeUser({ id: 303, rfid_tag: 'DEADBEEF', locker_id: 7 });
    const res = findLockerByRfidUid([locker], [user], 'DEADBEEF');
    expect(res.locker?.name).toBe('M07');
    expect(res.user?.id).toBe(303);
  });

  it('returns null locker and user when card is free', () => {
    const locker = makeLocker({ id: 1, name: 'M01', status: 'available' });
    const res = findLockerByRfidUid([locker], [], '00112233');
    expect(res.locker).toBeNull();
    expect(res.user).toBeNull();
  });
});

describe('findLockerByCode', () => {
  it('matches padded and unpadded locker names case-insensitively', () => {
    const m12 = makeLocker({ id: 12, name: 'M12', locker_id: 'M12' });
    const f04 = makeLocker({ id: 44, name: 'F04', locker_id: 'F04', gender: 'women' });
    expect(findLockerByCode([m12, f04], 'm12')?.id).toBe(12);
    expect(findLockerByCode([m12, f04], 'f4')?.id).toBe(44);
    expect(findLockerByCode([m12, f04], 'F 04')?.id).toBe(44);
    expect(findLockerByCode([m12, f04], 'M99')).toBeNull();
  });
});
