export interface CountryCode {
  name: string;
  code: string; // ISO 3166-1 alpha-2
  dialCode: string; // e.g. "+20"
  flag: string;
  priority?: number;
  sample?: string;
  minLength?: number;
  maxLength?: number;
  mobileRegex?: string;
}

export const COUNTRY_CODES: CountryCode[] = [
  // Primary regional gym markets
  { name: 'Egypt', code: 'EG', dialCode: '+20', flag: '🇪🇬', priority: 1, sample: '10 1234 5678', minLength: 10, maxLength: 10, mobileRegex: '^1[0125]\\d{8}$' },
  { name: 'Saudi Arabia', code: 'SA', dialCode: '+966', flag: '🇸🇦', priority: 2, sample: '50 123 4567', minLength: 9, maxLength: 9, mobileRegex: '^5\\d{8}$' },
  { name: 'United Arab Emirates', code: 'AE', dialCode: '+971', flag: '🇦🇪', priority: 3, sample: '50 123 4567', minLength: 9, maxLength: 9, mobileRegex: '^5\\d{8}$' },
  { name: 'Kuwait', code: 'KW', dialCode: '+965', flag: '🇰🇼', priority: 4, sample: '5123 4567', minLength: 8, maxLength: 8, mobileRegex: '^[569]\\d{7}$' },
  { name: 'Qatar', code: 'QA', dialCode: '+974', flag: '🇶🇦', priority: 5, sample: '3312 3456', minLength: 8, maxLength: 8, mobileRegex: '^[3567]\\d{7}$' },
  { name: 'Bahrain', code: 'BH', dialCode: '+973', flag: '🇧🇭', priority: 6, sample: '3612 3456', minLength: 8, maxLength: 8, mobileRegex: '^[36]\\d{7}$' },
  { name: 'Oman', code: 'OM', dialCode: '+968', flag: '🇴🇲', priority: 7, sample: '9123 4567', minLength: 8, maxLength: 8, mobileRegex: '^[79]\\d{7}$' },
  { name: 'Jordan', code: 'JO', dialCode: '+962', flag: '🇯🇴', priority: 8, sample: '7 9123 4567', minLength: 9, maxLength: 9, mobileRegex: '^7[789]\\d{7}$' },
  { name: 'Lebanon', code: 'LB', dialCode: '+961', flag: '🇱🇧', priority: 9, sample: '70 123 456', minLength: 7, maxLength: 8, mobileRegex: '^(?:3\\d{6}|7[01689]\\d{6}|81\\d{6})$' },
  { name: 'United States', code: 'US', dialCode: '+1', flag: '🇺🇸', priority: 10, sample: '(555) 123-4567', minLength: 10, maxLength: 10, mobileRegex: '^[2-9]\\d{9}$' },
  { name: 'United Kingdom', code: 'GB', dialCode: '+44', flag: '🇬🇧', priority: 11, sample: '7911 123456', minLength: 10, maxLength: 10, mobileRegex: '^7\\d{9}$' },

  // Worldwide countries alphabetical
  { name: 'Algeria', code: 'DZ', dialCode: '+213', flag: '🇩🇿' },
  { name: 'Argentina', code: 'AR', dialCode: '+54', flag: '🇦🇷' },
  { name: 'Australia', code: 'AU', dialCode: '+61', flag: '🇦🇺' },
  { name: 'Austria', code: 'AT', dialCode: '+43', flag: '🇦🇹' },
  { name: 'Bangladesh', code: 'BD', dialCode: '+880', flag: '🇧🇩' },
  { name: 'Belgium', code: 'BE', dialCode: '+32', flag: '🇧🇪' },
  { name: 'Brazil', code: 'BR', dialCode: '+55', flag: '🇧🇷' },
  { name: 'Canada', code: 'CA', dialCode: '+1', flag: '🇨🇦' },
  { name: 'Chile', code: 'CL', dialCode: '+56', flag: '🇨🇱' },
  { name: 'China', code: 'CN', dialCode: '+86', flag: '🇨🇳' },
  { name: 'Colombia', code: 'CO', dialCode: '+57', flag: '🇨🇴' },
  { name: 'Cyprus', code: 'CY', dialCode: '+357', flag: '🇨🇾' },
  { name: 'Denmark', code: 'DK', dialCode: '+45', flag: '🇩🇰' },
  { name: 'Finland', code: 'FI', dialCode: '+358', flag: '🇫🇮' },
  { name: 'France', code: 'FR', dialCode: '+33', flag: '🇫🇷' },
  { name: 'Germany', code: 'DE', dialCode: '+49', flag: '🇩🇪' },
  { name: 'Greece', code: 'GR', dialCode: '+30', flag: '🇬🇷' },
  { name: 'India', code: 'IN', dialCode: '+91', flag: '🇮🇳' },
  { name: 'Indonesia', code: 'ID', dialCode: '+62', flag: '🇮🇩' },
  { name: 'Iraq', code: 'IQ', dialCode: '+964', flag: '🇮🇶' },
  { name: 'Ireland', code: 'IE', dialCode: '+353', flag: '🇮🇪' },
  { name: 'Italy', code: 'IT', dialCode: '+39', flag: '🇮🇹' },
  { name: 'Japan', code: 'JP', dialCode: '+81', flag: '🇯🇵' },
  { name: 'Kenya', code: 'KE', dialCode: '+254', flag: '🇰🇪' },
  { name: 'Libya', code: 'LY', dialCode: '+218', flag: '🇱🇾' },
  { name: 'Malaysia', code: 'MY', dialCode: '+60', flag: '🇲🇾' },
  { name: 'Mexico', code: 'MX', dialCode: '+52', flag: '🇲🇽' },
  { name: 'Morocco', code: 'MA', dialCode: '+212', flag: '🇲🇦' },
  { name: 'Netherlands', code: 'NL', dialCode: '+31', flag: '🇳🇱' },
  { name: 'New Zealand', code: 'NZ', dialCode: '+64', flag: '🇳🇿' },
  { name: 'Nigeria', code: 'NG', dialCode: '+234', flag: '🇳🇬' },
  { name: 'Norway', code: 'NO', dialCode: '+47', flag: '🇳🇴' },
  { name: 'Pakistan', code: 'PK', dialCode: '+92', flag: '🇵🇰' },
  { name: 'Palestine', code: 'PS', dialCode: '+970', flag: '🇵🇸' },
  { name: 'Philippines', code: 'PH', dialCode: '+63', flag: '🇵🇭' },
  { name: 'Poland', code: 'PL', dialCode: '+48', flag: '🇵🇱' },
  { name: 'Portugal', code: 'PT', dialCode: '+351', flag: '🇵🇹' },
  { name: 'Russia', code: 'RU', dialCode: '+7', flag: '🇷🇺' },
  { name: 'Singapore', code: 'SG', dialCode: '+65', flag: '🇸🇬' },
  { name: 'South Africa', code: 'ZA', dialCode: '+27', flag: '🇿🇦' },
  { name: 'South Korea', code: 'KR', dialCode: '+82', flag: '🇰🇷' },
  { name: 'Spain', code: 'ES', dialCode: '+34', flag: '🇪🇸' },
  { name: 'Sudan', code: 'SD', dialCode: '+249', flag: '🇸🇩' },
  { name: 'Sweden', code: 'SE', dialCode: '+46', flag: '🇸🇪' },
  { name: 'Switzerland', code: 'CH', dialCode: '+41', flag: '🇨🇭' },
  { name: 'Syria', code: 'SY', dialCode: '+963', flag: '🇸🇾' },
  { name: 'Tunisia', code: 'TN', dialCode: '+216', flag: '🇹🇳' },
  { name: 'Turkey', code: 'TR', dialCode: '+90', flag: '🇹🇷' },
  { name: 'Yemen', code: 'YE', dialCode: '+967', flag: '🇾🇪' }
];

export const DEFAULT_COUNTRY = COUNTRY_CODES[0]!; // Egypt +20

/**
 * Parses an arbitrary phone string into country and national number.
 */
export function parsePhoneNumber(phone?: string | null, fallbackCountryCode: string = 'EG'): {
  country: CountryCode;
  nationalNumber: string;
} {
  const defaultCountry = COUNTRY_CODES.find(c => c.code === fallbackCountryCode) || DEFAULT_COUNTRY;
  if (!phone) {
    return { country: defaultCountry, nationalNumber: '' };
  }

  const raw = phone.toString().trim();
  const digits = raw.replace(/\D/g, '');

  // 1. Check if string starts with + or 00
  if (raw.startsWith('+') || raw.startsWith('00')) {
    const cleanDigits = raw.startsWith('00') ? digits.slice(2) : digits;

    // Match longest dial code first
    const sortedByDial = [...COUNTRY_CODES].sort((a, b) => b.dialCode.length - a.dialCode.length);
    for (const c of sortedByDial) {
      const dialDigits = c.dialCode.replace(/\D/g, '');
      if (cleanDigits.startsWith(dialDigits)) {
        let nat = cleanDigits.slice(dialDigits.length);
        // Strip leading trunk zero if present (e.g. +20010 -> 10)
        if (nat.startsWith('0') && (c.code === 'EG' || c.code === 'GB' || c.code === 'SA')) {
          nat = nat.replace(/^0+/, '');
        }
        return { country: c, nationalNumber: nat };
      }
    }
  }

  // 2. Egyptian special handling (since 95%+ of platform users are in Egypt)
  if (fallbackCountryCode === 'EG') {
    if (digits.startsWith('20') && digits.length >= 11) {
      let nat = digits.slice(2);
      if (nat.startsWith('0')) nat = nat.slice(1);
      return { country: DEFAULT_COUNTRY, nationalNumber: nat };
    }
    if (digits.startsWith('01') && digits.length === 11) {
      return { country: DEFAULT_COUNTRY, nationalNumber: digits.slice(1) };
    }
    if (digits.startsWith('1') && digits.length === 10) {
      return { country: DEFAULT_COUNTRY, nationalNumber: digits };
    }
  }

  return { country: defaultCountry, nationalNumber: digits };
}

/**
 * Formats country and national number into canonical E.164 string.
 */
export function formatToE164(country: CountryCode, nationalNumber: string): string {
  let clean = nationalNumber.replace(/\D/g, '');
  if (!clean) return '';

  // If user typed leading 0 (trunk code) for Egypt, Saudi, UK, etc., strip it
  if (clean.startsWith('0') && (country.code === 'EG' || country.code === 'SA' || country.code === 'GB' || country.code === 'AE')) {
    clean = clean.replace(/^0+/, '');
  }

  return `${country.dialCode}${clean}`;
}

export interface CountryPhoneValidationResult {
  valid: boolean;
  error?: string;
  normalized?: string;
}

const OBVIOUS_FAKE_SEQUENCES = new Set([
  '0123456789',
  '9876543210',
  '123456789',
  '12345678',
]);

/**
 * Strictly validates a national phone number against its selected country rules:
 * - Exact length (minLength / maxLength)
 * - Operator/area mobile regex where defined
 * - Rejects obvious fake/placeholder numbers (all same digits, repeated 8-digit tails, simple sequences)
 */
export function validatePhoneForCountry(
  country: CountryCode,
  nationalNumber: string
): CountryPhoneValidationResult {
  const digits = String(nationalNumber || '')
    .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d).toString())
    .replace(/\D/g, '');

  let nat = digits;
  if (
    nat.startsWith('0') &&
    (country.code === 'EG' || country.code === 'SA' || country.code === 'GB' || country.code === 'AE' || country.code === 'JO')
  ) {
    nat = nat.replace(/^0+/, '');
  }

  if (!nat) {
    return { valid: false, error: 'Phone number is required.' };
  }

  const minLen = country.minLength ?? 7;
  const maxLen = country.maxLength ?? 15;

  if (nat.length < minLen || nat.length > maxLen) {
    const expected = minLen === maxLen ? `${minLen} digits` : `${minLen}–${maxLen} digits`;
    return {
      valid: false,
      error: `${country.name} numbers must be ${expected} (excluding ${country.dialCode}). Entered: ${nat.length}.`,
    };
  }

  if (country.mobileRegex && !new RegExp(country.mobileRegex).test(nat)) {
    if (country.code === 'EG') {
      return {
        valid: false,
        error: 'Invalid Egyptian mobile. Must start with 010, 011, 012, or 015 (11 digits local).',
      };
    }
    return {
      valid: false,
      error: `Invalid ${country.name} phone format${country.sample ? ` (e.g. ${country.sample})` : ''}.`,
    };
  }

  // Reject all-identical digits (e.g. 555555555, 0000000000) or repeated 8-digit suffix (e.g. 1011111111)
  if (/^(\d)\1+$/.test(nat) || /(\d)\1{6,}$/.test(nat)) {
    return {
      valid: false,
      error: 'Phone number appears to be fake (too many repeated digits).',
    };
  }

  if (OBVIOUS_FAKE_SEQUENCES.has(nat)) {
    return {
      valid: false,
      error: 'Phone number appears to be a sequential placeholder.',
    };
  }

  return {
    valid: true,
    normalized: `${country.dialCode}${nat}`,
  };
}
