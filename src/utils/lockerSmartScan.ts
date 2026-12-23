import {
  convertRfidUid,
  type InzanHardwareLocker,
  type InzanLockerUser,
} from './inzanLockerClient';

export type LockerScanKind = 'empty' | 'rfid' | 'locker_code' | 'member_query';

function extractLastTrimmedLine(raw: string): string {
  return String(raw || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .pop() || '';
}

/**
 * Distinguishes what a front-desk user tapped or typed into the unified Smart Scan bar:
 * - `'locker_code'`: e.g. `M12`, `F04`, `M 5`
 * - `'rfid'`: USB RFID decimal UID (8-14 digits, excluding Egyptian phones) or 8-char hex / `0x...`
 * - `'member_query'`: Egyptian phone numbers, short Member IDs (`821`, `5760`, `Q1812`), or names
 */
export function classifyLockerScanInput(raw: string): LockerScanKind {
  const cleaned = extractLastTrimmedLine(raw);
  if (!cleaned) return 'empty';

  if (/^[MF]\s*\d{1,3}$/i.test(cleaned)) {
    return 'locker_code';
  }

  const compactPhone = cleaned.replace(/[\s\-()]/g, '');
  if (/^(?:\+?20)?0?1[0125]\d{8}$/.test(compactPhone)) {
    return 'member_query';
  }

  if (/^(?:0x)?[0-9A-F]{8}$/i.test(cleaned) && /[A-F]/i.test(cleaned)) {
    return 'rfid';
  }

  if (/^\d{8,14}$/.test(cleaned)) {
    return 'rfid';
  }

  return 'member_query';
}

export interface LockerRfidLookupResult {
  locker: InzanHardwareLocker | null;
  user: InzanLockerUser | null;
  convertedUid: string;
  rawClean: string;
}

/**
 * Instant local lookup matching either the raw UID or ESP-reversed 8-char hex UID
 * against both active locker records (`occupant.rfid_tag` / `crmRfidTag`) and the
 * hardware users list (`user.rfid_tag` -> `user.locker_id`).
 */
export function findLockerByRfidUid(
  lockers: InzanHardwareLocker[],
  users: InzanLockerUser[],
  rawUid: string
): LockerRfidLookupResult {
  const rawClean = extractLastTrimmedLine(rawUid).toUpperCase();
  const convertedUid = rawClean ? convertRfidUid(rawClean).toUpperCase() : '';
  const candidates = new Set<string>([rawClean, convertedUid].filter(Boolean));

  if (candidates.size === 0) {
    return { locker: null, user: null, convertedUid: '', rawClean: '' };
  }

  const matchedLocker =
    lockers.find((l) => {
      const occTag = String(l.occupant?.rfid_tag || '').trim().toUpperCase();
      const crmTag = String(l.crmRfidTag || '').trim().toUpperCase();
      return (occTag && candidates.has(occTag)) || (crmTag && candidates.has(crmTag));
    }) || null;

  if (matchedLocker) {
    return {
      locker: matchedLocker,
      user: matchedLocker.occupant || null,
      convertedUid,
      rawClean,
    };
  }

  const matchedUser =
    users.find((u) => {
      const tag = String(u.rfid_tag || '').trim().toUpperCase();
      return Boolean(tag && candidates.has(tag));
    }) || null;

  if (matchedUser) {
    const linkedLocker = matchedUser.locker_id
      ? lockers.find((l) => l.id === matchedUser.locker_id) || null
      : null;
    return {
      locker: linkedLocker,
      user: matchedUser,
      convertedUid,
      rawClean,
    };
  }

  return { locker: null, user: null, convertedUid, rawClean };
}

/**
 * Finds a locker by short code such as `M12`, `f4`, or `F04`.
 */
export function findLockerByCode(
  lockers: InzanHardwareLocker[],
  rawCode: string
): InzanHardwareLocker | null {
  const norm = extractLastTrimmedLine(rawCode).replace(/\s+/g, '').toUpperCase();
  if (!norm) return null;
  const unpaddedMatch = norm.match(/^([MF])0*(\d+)$/);
  const unpadded = unpaddedMatch ? `${unpaddedMatch[1]}${unpaddedMatch[2]}` : norm;

  return (
    lockers.find((l) => {
      const nameNorm = String(l.name || '').replace(/\s+/g, '').toUpperCase();
      const idNorm = String(l.locker_id || '').replace(/\s+/g, '').toUpperCase();
      if (nameNorm === norm || idNorm === norm) return true;
      const nameMatch = nameNorm.match(/^([MF])0*(\d+)$/);
      const nameUnpadded = nameMatch ? `${nameMatch[1]}${nameMatch[2]}` : nameNorm;
      return nameUnpadded === unpadded;
    }) || null
  );
}
