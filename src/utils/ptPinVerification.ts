export type PtPinSource = 'custom_pin' | 'phone_last4' | 'member_id_last4' | 'none';

export interface MemberPinResolution {
  pin: string;
  source: PtPinSource;
}

export function toAsciiPinDigits(raw: unknown): string {
  const str = String(raw ?? '');
  let ascii = '';
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code >= 0x0660 && code <= 0x0669) {
      ascii += String.fromCharCode(48 + (code - 0x0660));
    } else if (code >= 0x06f0 && code <= 0x06f9) {
      ascii += String.fromCharCode(48 + (code - 0x06f0));
    } else if (code >= 48 && code <= 57) {
      ascii += str[i];
    }
  }
  return ascii;
}

/**
 * Resolves the member verification PIN for PT session deduction:
 * 1) Explicit custom PIN if configured (`ptVerificationPin` / `checkInPin` / `pin`)
 * 2) Last 4 digits of member phone
 * 3) Last 4 digits of numeric memberId
 */
export function resolveMemberPtPin(client?: {
  ptVerificationPin?: unknown;
  checkInPin?: unknown;
  pin?: unknown;
  phone?: unknown;
  memberId?: unknown;
} | null): MemberPinResolution {
  if (!client) return { pin: '', source: 'none' };

  for (const cand of [client.ptVerificationPin, client.checkInPin, client.pin]) {
    const d = toAsciiPinDigits(cand);
    if (d.length >= 4 && d.length <= 6) {
      return { pin: d, source: 'custom_pin' };
    }
  }

  const phoneDigits = toAsciiPinDigits(client.phone);
  if (phoneDigits.length >= 4) {
    return { pin: phoneDigits.slice(-4), source: 'phone_last4' };
  }

  const memberDigits = toAsciiPinDigits(client.memberId);
  if (memberDigits.length >= 4) {
    return { pin: memberDigits.slice(-4), source: 'member_id_last4' };
  }

  return { pin: '', source: 'none' };
}

export function verifyMemberPtPin(
  client: Parameters<typeof resolveMemberPtPin>[0],
  enteredPin: string
): { valid: boolean; expectedSource: PtPinSource } {
  const expected = resolveMemberPtPin(client);
  const entered = toAsciiPinDigits(enteredPin);
  if (expected.source === 'none' || !expected.pin) {
    return { valid: false, expectedSource: 'none' };
  }
  return {
    valid: entered.length >= 4 && entered === expected.pin,
    expectedSource: expected.source,
  };
}
