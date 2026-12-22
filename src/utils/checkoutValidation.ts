export function sanitizePhoneDigits(raw: string): string {
  return String(raw || '').replace(/\D/g, '').slice(0, 12);
}

/**
 * Normalizes any Egyptian phone string (+201..., 201..., 1[0125]..., 01...)
 * into digits-only format suitable for prefilling a mobile input (01XXXXXXXXX).
 */
export function normalizeEgyptianPhoneForInput(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('201') && digits.length === 12) {
    return '0' + digits.slice(2);
  }
  if (/^1[0125]\d{8}$/.test(digits)) {
    return '0' + digits;
  }
  return digits.slice(0, 12);
}

export function validateCheckoutName(value: string): string | null {
  const trimmed = String(value || '').trim();
  const letterCount = (trimmed.match(/\p{L}/gu) || []).length;
  if (trimmed.length < 2 || letterCount < 2 || !/^[\p{L}\s'.-]+$/u.test(trimmed)) {
    return 'Please enter a valid full name (letters only, at least 2 characters).';
  }
  return null;
}

export function validateCheckoutEmail(value: string): string | null {
  const trimmed = String(value || '').trim();
  if (!trimmed) {
    return 'Email address is required.';
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed)) {
    return 'Please enter a valid email address (e.g. name@example.com).';
  }
  return null;
}

export function validateCheckoutPhone(value: string): string | null {
  const raw = String(value || '').trim();
  if (!raw) {
    return 'Phone number is required.';
  }
  if (/\D/.test(raw)) {
    return 'Phone number must contain digits only.';
  }
  if (!/^(01[0125]\d{8}|201[0125]\d{8})$/.test(raw)) {
    return 'Enter a valid Egyptian mobile number (11 digits starting with 010, 011, 012, or 015).';
  }
  return null;
}

export function buildOrderReference(tenantId: string, docId?: string, now: Date = new Date()): string {
  const prefix = String(tenantId || '').toLowerCase().includes('inzan') ? 'INZ' : 'STR';
  const yy = String(now.getFullYear()).slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const cleanDoc = String(docId || '').replace(/[^a-zA-Z0-9]/g, '');
  const suffix = cleanDoc.length >= 4
    ? cleanDoc.slice(-4).toUpperCase()
    : Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, '0');
  return `${prefix}-${yy}${mm}${dd}-${suffix}`;
}

export interface ClassifiedCheckoutError {
  category: 'validation' | 'network' | 'server';
  message: string;
}

export function classifyCheckoutError(err: any, isOnline: boolean = true): ClassifiedCheckoutError {
  if (err?.category === 'validation') {
    return {
      category: 'validation',
      message: `Validation error: ${err.message || 'Please check the highlighted fields.'}`,
    };
  }

  const code = String(err?.code || '').toLowerCase();
  const msg = String(err?.message || err || '');

  if (
    isOnline === false ||
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    /network|offline|failed to fetch|timed out|timeout|econnreset/i.test(msg)
  ) {
    return {
      category: 'network',
      message:
        'Network error: Unable to reach the server. Check your internet connection and try again. Your entered details have been kept.',
    };
  }

  const detailCode = code || 'request-failed';
  return {
    category: 'server',
    message: `Server error (${detailCode}): Could not submit your request. Your entered details have been kept—please try again.`,
  };
}
